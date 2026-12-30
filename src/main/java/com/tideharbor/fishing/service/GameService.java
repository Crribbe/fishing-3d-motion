package com.tideharbor.fishing.service;

import java.security.SecureRandom;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.domain.Fight;
import com.tideharbor.fishing.domain.FightResult;
import com.tideharbor.fishing.domain.FightRules;
import com.tideharbor.fishing.domain.FishGenerator;
import com.tideharbor.fishing.domain.HookedFish;
import com.tideharbor.fishing.domain.ItemDef;
import com.tideharbor.fishing.domain.LoadoutStats;
import com.tideharbor.fishing.domain.SpotDef;
import com.tideharbor.fishing.dto.CatchSettlement;
import com.tideharbor.fishing.dto.PlayerDto;
import com.tideharbor.fishing.pk.PkMode;
import com.tideharbor.fishing.pk.PkOutbound;
import com.tideharbor.fishing.pk.PkService;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.repo.PlayerProfile;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.ObjectProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

/**
 * V0.2 single-player, server-authoritative first-person fishing world.
 *
 * <p>A WebSocket session carries one angler's own cast/bite/fight flow; other anglers
 * are read asynchronously through {@code GET /api/anglers}. V0.4 adds PK rooms on top:
 * {@link PkService} owns the room and match state, this class only routes frames and
 * feeds landed fish into the running match. The browser measures the swing gesture and sends
 * its amplitude as per-mille with CAST; the server validates that value and uses it
 * to increase the rare-fish weighting (and to report the landing distance).</p>
 *
 * <p>All public entry points are synchronized on this bean so a tick, an inbound
 * command and a disconnect can never race each other. Database work is short and
 * local for the single-instance target.</p>
 */
@Service
public class GameService implements PkOutbound {

    private static final Logger log = LoggerFactory.getLogger(GameService.class);
    private static final int MAX_INCOMING_CHARS = 4096;

    private final GameRepository repository;
    private final AuthService authService;
    private final FishingProperties properties;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final ObjectProvider<PkService> pkServiceProvider;
    private final FishGenerator fishGenerator = new FishGenerator();
    private final SecureRandom random = new SecureRandom();

    /** Optional: the Netty PK transport is absent in unit tests. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.tideharbor.fishing.netty.NettySessions nettySessions;

    private final Map<String, LiveConnection> connections = new LinkedHashMap<>();
    private final Map<Long, PlayerRuntime> onlineByUser = new HashMap<>();
    /** Lock-free view used by PK broadcasts; never touched while holding the monitor. */
    private final Map<Long, ClientConnection> onlineClients = new ConcurrentHashMap<>();

    private long lastPlaytimeSweepAtMs;
    private volatile boolean shuttingDown = false;

    public GameService(GameRepository repository, AuthService authService, FishingProperties properties,
                       ObjectMapper mapper, Clock clock, ObjectProvider<PkService> pkServiceProvider) {
        this.repository = repository;
        this.authService = authService;
        this.properties = properties;
        this.mapper = mapper;
        this.clock = clock;
        this.pkServiceProvider = pkServiceProvider;
        this.lastPlaytimeSweepAtMs = clock.millis();
    }

    private PkService pk() {
        return pkServiceProvider.getObject();
    }

    /** Connected game sockets, used by the operations console. */
    public int onlineCount() {
        return onlineClients.size();
    }

    @Override
    public void sendToPlayer(long playerId, Map<String, Object> payload) {
        // PK arena traffic prefers the dedicated Netty channel and falls back to the
        // legacy Spring WebSocket when the player has no Netty connection.
        if (nettySessions != null && nettySessions.send(playerId, payload)) {
            return;
        }
        ClientConnection client = onlineClients.get(playerId);
        if (client != null) {
            client.send(payload);
        }
    }

    // ---------------------------------------------------------------------
    // WebSocket lifecycle and inbound protocol
    // ---------------------------------------------------------------------

    public synchronized void onConnected(WebSocketSession session) {
        if (shuttingDown) {
            try {
                session.close(CloseStatus.SERVICE_RESTARTED);
            } catch (Exception ignored) {
                // The application is stopping; there is nothing else to do.
            }
            return;
        }
        ClientConnection client = new ClientConnection(session, mapper);
        connections.put(client.id(), new LiveConnection(client));
        Map<String, Object> hello = message("HELLO");
        hello.put("requiresAuth", true);
        hello.put("message", "欢迎来到潮汐渔港，请先登录。");
        client.send(hello);
    }

    public synchronized void onDisconnected(String sessionId) {
        LiveConnection live = connections.remove(sessionId);
        if (live == null || live.runtime == null) {
            return;
        }
        PlayerRuntime runtime = live.runtime;
        onlineByUser.remove(runtime.userId, runtime);
        onlineClients.remove(runtime.userId, runtime.client);
        pk().playerOffline(runtime.userId);
        runtime.phase = Phase.IDLE;
        clearFishingFields(runtime);
        finalizePlaytime(runtime, clock.millis());
    }

    public synchronized void onMessage(String sessionId, String text) {
        LiveConnection live = connections.get(sessionId);
        if (live == null) {
            return;
        }
        if (text == null || text.length() > MAX_INCOMING_CHARS) {
            sendError(live.client, "MESSAGE_TOO_LARGE", "消息太长了，操作没有发送成功。");
            return;
        }
        final JsonNode root;
        try {
            root = mapper.readTree(text);
        } catch (JsonProcessingException exception) {
            sendError(live.client, "INVALID_MESSAGE", "消息格式不正确。");
            return;
        }
        if (root == null || !root.isObject() || !root.path("type").isTextual()) {
            sendError(live.client, "INVALID_MESSAGE", "消息格式不正确。");
            return;
        }
        String type = root.path("type").asText("").toUpperCase(Locale.ROOT);
        try {
            if ("AUTH".equals(type)) {
                handleAuth(live, root);
                return;
            }
            if (live.runtime == null) {
                sendError(live.client, "AUTH_REQUIRED", "请先登录，再开始垂钓。");
                return;
            }
            switch (type) {
                case "CAST" -> handleCast(live.runtime, root);
                case "STRIKE" -> handleStrike(live.runtime);
                case "REEL_START" -> handleReel(live.runtime, true);
                case "REEL_STOP" -> handleReel(live.runtime, false);
                case "BUY" -> handleBuy(live.runtime, root);
                case "EQUIP" -> handleEquip(live.runtime, root);
                case "PK_ROOM_CREATE" -> handlePkCreate(live.runtime, root);
                case "PK_ROOM_JOIN" -> handlePkJoin(live.runtime, root);
                case "PK_ROOM_LEAVE" -> {
                    pk().leaveRoom(live.runtime.userId);
                    live.client.send(pkClosed("已离开 PK 房间。"));
                }
                case "PK_ROOM_START" -> handlePkStart(live.runtime);
                case "PK_ROOM_STATE" -> pk().roomState(live.runtime.userId).ifPresent(live.client::send);
                default -> sendError(live.client, "UNKNOWN_MESSAGE", "无法识别这个操作。");
            }
        } catch (GameRuleException exception) {
            sendError(live.client, exception.code(), exception.getMessage());
        } catch (RuntimeException exception) {
            log.error("Failed to process WebSocket message type={} for session={}", type, sessionId, exception);
            sendError(live.client, "INTERNAL_ERROR", "服务暂时开了个小差，请稍后再试。");
        }
    }

    private void handleAuth(LiveConnection live, JsonNode root) {
        if (live.runtime != null) {
            sendError(live.client, "ALREADY_AUTHENTICATED", "你已经登录了。");
            return;
        }
        String token = root.path("token").asText("");
        Optional<Long> authenticated = authService.authenticate(token);
        if (authenticated.isEmpty()) {
            sendError(live.client, "AUTH_FAILED", "登录已失效，请重新登录。");
            return;
        }
        long now = clock.millis();
        long userId = authenticated.get();

        PlayerRuntime previous = onlineByUser.get(userId);
        if (previous != null) {
            Map<String, Object> kicked = message("KICKED");
            kicked.put("reason", "DUPLICATE_LOGIN");
            kicked.put("message", "你的账号在另一个窗口登录了，本窗口已断开。");
            previous.client.send(kicked);
            connections.remove(previous.client.id());
            previous.client.close(new CloseStatus(4001, "DUPLICATE_LOGIN"));
            onlineByUser.remove(previous.userId, previous);
            onlineClients.remove(previous.userId, previous.client);
            previous.phase = Phase.IDLE;
            clearFishingFields(previous);
            finalizePlaytime(previous, now);
        }

        PlayerRuntime runtime;
        try {
            PlayerProfile profile = repository.loadProfile(userId);
            long playSessionId = repository.startPlaySession(userId, now);
            runtime = new PlayerRuntime(live, profile, playSessionId, now);
        } catch (RuntimeException exception) {
            log.error("Could not start a session for user {}", userId, exception);
            sendError(live.client, "AUTH_FAILED", "暂时无法读取你的渔港档案，请稍后再试。");
            return;
        }

        live.runtime = runtime;
        onlineByUser.put(userId, runtime);
        onlineClients.put(userId, live.client);
        live.client.send(authOk(runtime));
        pk().playerOnline(userId);
    }

    // ---------------------------------------------------------------------
    // Single-player fishing actions
    // ---------------------------------------------------------------------

    /**
     * Starts a cast using the swing amplitude measured by the browser. A longer swing
     * gives a larger powerPermille; the value is clamped by validation and linearly
     * adds to the rare-fish weight bias when the fish is drawn at bite time.
     */
    private void handleCast(PlayerRuntime runtime, JsonNode root) {
        long now = clock.millis();
        if (runtime.phase != Phase.IDLE) {
            sendError(runtime.client, "BUSY", "这一竿还没结束，稳住，别急着再抛。");
            return;
        }
        if (now < runtime.readyAtMs) {
            Map<String, Object> error = error("COOLDOWN", "别急，先整理一下鱼线。");
            error.put("retryAfterMs", runtime.readyAtMs - now);
            runtime.client.send(error);
            return;
        }

        String spotId = root.path("spotId").asText("");
        SpotDef spot = Catalog.spot(spotId).orElse(null);
        if (spot == null) {
            sendError(runtime.client, "SPOT_NOT_FOUND", "没有找到这个钓点。");
            return;
        }
        if (runtime.profile.totalCatches() < spot.minCatches()) {
            sendError(runtime.client, "SPOT_LOCKED",
                    "累计钓到 " + spot.minCatches() + " 条鱼后解锁「" + spot.name() + "」。");
            return;
        }

        int powerPermille = root.path("powerPermille").asInt(-1);
        if (powerPermille < 0 || powerPermille > 1000) {
            sendError(runtime.client, "INVALID_CAST_POWER", "甩竿力度数据不正确，请重新挥竿。");
            return;
        }
        if (powerPermille < properties.getCastMinPowerPermille()) {
            sendError(runtime.client, "CAST_TOO_SOFT", "甩竿幅度太小，鱼线没能甩出去。按住左键再挥动得更大一些。");
            return;
        }

        LoadoutStats loadout = Catalog.loadout(runtime.profile.rodId(), runtime.profile.lineId(), runtime.profile.baitId());
        // A running PK match shortens the wait so a 30 second window still produces fish.
        boolean pkMatch = pk().inRunningMatch(runtime.userId);
        long biteMin = pkMatch ? properties.getPkBiteMinMs() : properties.getBiteMinMs();
        long biteMax = pkMatch ? properties.getPkBiteMaxMs() : properties.getBiteMaxMs();
        long low = Math.min(biteMin, biteMax);
        long high = Math.max(biteMin, biteMax);
        long baseWait = low + random.nextLong(Math.max(1L, high - low + 1L));
        long waitMs = Math.max(1L, Math.round(baseWait / Math.max(0.5, loadout.biteSpeed())));

        clearFishingFields(runtime);
        runtime.activeSpotId = spotId;
        runtime.castPowerPermille = powerPermille;
        runtime.castLoadout = loadout;
        runtime.phase = Phase.CASTING;
        runtime.castEndsAtMs = now + waitMs;

        Map<String, Object> state = message("STATE");
        state.put("phase", "CASTING");
        state.put("castEndsAtMs", runtime.castEndsAtMs);
        state.put("powerPermille", powerPermille);
        state.put("castDistanceMeters", castDistanceMeters(powerPermille));
        state.put("castRarityBonus", castRarityBonus(powerPermille));
        runtime.client.send(state);
    }

    private void handleStrike(PlayerRuntime runtime) {
        long now = clock.millis();
        if (runtime.phase == Phase.CASTING) {
            sendError(runtime.client, "TOO_EARLY", "再等等，浮漂还没动呢。");
            return;
        }
        if (runtime.phase != Phase.BITE) {
            sendError(runtime.client, "NOT_READY", "现在没有鱼在咬钩，先甩一竿吧。");
            return;
        }
        if (now > runtime.biteDeadlineAtMs) {
            missBite(runtime, now);
            return;
        }
        runtime.phase = Phase.FIGHTING;
        runtime.fight = new Fight(runtime.hooked, runtime.castLoadout, FightRules.from(properties), now);
        runtime.biteDeadlineAtMs = 0L;
        runtime.nextFightBroadcastAtMs = now;

        Map<String, Object> started = message("FIGHT_START");
        started.put("fish", fishPayload(runtime.hooked));
        started.put("tension", roundOne(runtime.fight.tension()));
        started.put("progress", 0.0);
        started.put("startedAtMs", now);
        started.put("fightTimeoutMs", properties.getFightTimeoutMs());
        started.put("powerPermille", runtime.castPowerPermille);
        started.put("castDistanceMeters", castDistanceMeters(runtime.castPowerPermille));
        started.put("castRarityBonus", castRarityBonus(runtime.castPowerPermille));
        runtime.client.send(started);
    }

    private void handleReel(PlayerRuntime runtime, boolean reeling) {
        if (runtime.phase != Phase.FIGHTING || runtime.fight == null) {
            // A release can arrive just after a catch or disconnect. It is harmless.
            return;
        }
        long now = clock.millis();
        runtime.fight.setReeling(reeling, now);
        runtime.nextFightBroadcastAtMs = now;
    }

    private void handleBuy(PlayerRuntime runtime, JsonNode root) {
        if (runtime.phase != Phase.IDLE) {
            sendError(runtime.client, "BUSY", "请先收好这一竿，再整理装备。");
            return;
        }
        String itemId = root.path("itemId").asText("");
        ItemDef item = Catalog.item(itemId).orElse(null);
        if (item == null) {
            sendError(runtime.client, "ITEM_NOT_FOUND", "商店里没有这件装备。");
            return;
        }
        PlayerDto updated = repository.purchaseItem(runtime.userId, itemId, clock.millis());
        runtime.profile = repository.loadProfile(runtime.userId);
        Map<String, Object> update = message("PLAYER_UPDATE");
        update.put("player", updated);
        update.put("notice", "已购入「" + item.name() + "」，已放进背包。");
        runtime.client.send(update);
    }

    private void handleEquip(PlayerRuntime runtime, JsonNode root) {
        if (runtime.phase != Phase.IDLE) {
            sendError(runtime.client, "BUSY", "请先收好这一竿，再更换装备。");
            return;
        }
        String itemId = root.path("itemId").asText("");
        ItemDef item = Catalog.item(itemId).orElse(null);
        if (item == null) {
            sendError(runtime.client, "ITEM_NOT_FOUND", "没有这件装备。");
            return;
        }
        PlayerDto updated = repository.equipItem(runtime.userId, itemId, clock.millis());
        runtime.profile = repository.loadProfile(runtime.userId);
        Map<String, Object> update = message("PLAYER_UPDATE");
        update.put("player", updated);
        update.put("notice", "已装备「" + item.name() + "」。");
        runtime.client.send(update);
    }

    // ---------------------------------------------------------------------
    // PK rooms (1v1 / 2v2, 30 second scored window)
    // ---------------------------------------------------------------------

    private void handlePkCreate(PlayerRuntime runtime, JsonNode root) {
        PkMode mode;
        try {
            mode = PkMode.parse(root.path("mode").asText(""));
        } catch (IllegalArgumentException exception) {
            sendError(runtime.client, "PK_MODE_INVALID", "请选择 1v1 或 2v2。");
            return;
        }
        Map<String, Object> state = pk().createRoom(runtime.userId, runtime.username, mode);
        runtime.client.send(state);
    }

    private void handlePkJoin(PlayerRuntime runtime, JsonNode root) {
        Map<String, Object> state = pk().joinRoom(runtime.userId, runtime.username,
                root.path("code").asText(""));
        runtime.client.send(state);
    }

    private void handlePkStart(PlayerRuntime runtime) {
        Map<String, Object> state = pk().startRoom(runtime.userId);
        runtime.client.send(state);
    }

    private static Map<String, Object> pkClosed(String message) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_ROOM_CLOSED");
        payload.put("message", message);
        return payload;
    }

    // ---------------------------------------------------------------------
    // Server tick: cast -> bite -> fight settlement -> play-time checkpoints
    // ---------------------------------------------------------------------

    public synchronized void tick() {
        if (shuttingDown) {
            return;
        }
        long now = clock.millis();
        for (PlayerRuntime runtime : new ArrayList<>(onlineByUser.values())) {
            try {
                tickRuntime(runtime, now);
            } catch (RuntimeException exception) {
                log.error("Game tick failed for user {}", runtime.userId, exception);
            }
        }
        try {
            flushPlaytimeIfDue(now);
        } catch (RuntimeException exception) {
            log.error("Play-time checkpoint failed", exception);
        }
    }

    private void tickRuntime(PlayerRuntime runtime, long now) {
        if (runtime.phase == Phase.CASTING && now >= runtime.castEndsAtMs) {
            SpotDef spot = runtime.activeSpotId == null ? null : Catalog.spot(runtime.activeSpotId).orElse(null);
            if (spot == null || runtime.castLoadout == null) {
                resetFishing(runtime, now);
                return;
            }
            // Cast distance is translated into an additive rarity bias only now, when
            // the fish is actually drawn. A full-amplitude swing adds castRareBonusMax.
            double castBonus = (runtime.castPowerPermille / 1000.0) * properties.getCastRareBonusMax();
            double rareBonus = spot.rareBonus() + castBonus;
            runtime.hooked = fishGenerator.roll(spot, runtime.castLoadout.luck(), rareBonus, random);
            runtime.phase = Phase.BITE;
            runtime.biteDeadlineAtMs = runtime.castEndsAtMs + Math.max(0L,
                    properties.getStrikeWindowBaseMs() + runtime.castLoadout.strikeBonusMs());
            Map<String, Object> bite = message("STATE");
            bite.put("phase", "BITE");
            bite.put("biteDeadlineAtMs", runtime.biteDeadlineAtMs);
            runtime.client.send(bite);
            return;
        }

        if (runtime.phase == Phase.BITE && now > runtime.biteDeadlineAtMs) {
            missBite(runtime, now);
            return;
        }

        if (runtime.phase == Phase.FIGHTING) {
            Fight fight = runtime.fight;
            if (fight == null) {
                resetFishing(runtime, now);
                return;
            }
            fight.update(now);
            if (fight.result() == FightResult.ONGOING) {
                if (now >= runtime.nextFightBroadcastAtMs) {
                    sendFightTick(runtime, now);
                }
            } else if (fight.result() == FightResult.CAUGHT) {
                finishCaught(runtime, now);
            } else {
                finishEscaped(runtime, fight.result(), now);
            }
        }
    }

    private void missBite(PlayerRuntime runtime, long now) {
        resetFishing(runtime, now);
        Map<String, Object> escaped = message("ESCAPED");
        escaped.put("reason", "STRIKE_MISSED");
        escaped.put("message", "慢了一步，鱼儿吐钩溜走了。");
        escaped.put("readyAtMs", runtime.readyAtMs);
        runtime.client.send(escaped);
    }

    private void finishEscaped(PlayerRuntime runtime, FightResult result, long now) {
        String reason;
        String text;
        if (result == FightResult.BROKE_LINE) {
            reason = "TENSION";
            text = "鱼线绷得太紧，断线了！记得松一松再收。";
        } else {
            reason = "TIMEOUT";
            text = "溜得太久，鱼儿脱钩游走了。";
        }
        resetFishing(runtime, now);
        Map<String, Object> escaped = message("ESCAPED");
        escaped.put("reason", reason);
        escaped.put("message", text);
        escaped.put("readyAtMs", runtime.readyAtMs);
        runtime.client.send(escaped);
    }

    private void finishCaught(PlayerRuntime runtime, long now) {
        Fight fight = runtime.fight;
        if (fight == null) {
            resetFishing(runtime, now);
            return;
        }
        HookedFish fish = fight.fish();
        String spotId = runtime.activeSpotId == null ? "dawn_pier" : runtime.activeSpotId;
        int powerPermille = runtime.castPowerPermille;
        CatchSettlement settlement = repository.recordCatch(runtime.userId, spotId, fish, now);
        // Only a running PK match is affected; outside PK this is a no-op.
        pk().recordCatch(runtime.userId, fish.fishId(), fish.valueCoins());
        runtime.profile = repository.loadProfile(runtime.userId);
        resetFishing(runtime, now);

        Map<String, Object> caught = message("CAUGHT");
        caught.put("fish", fishPayload(fish));
        caught.put("valueCoins", fish.valueCoins());
        caught.put("coins", runtime.profile.coins());
        caught.put("personalBest", settlement.personalBest());
        caught.put("player", runtime.profile.toDto());
        caught.put("readyAtMs", runtime.readyAtMs);
        caught.put("spotId", spotId);
        caught.put("castPowerPermille", powerPermille);
        caught.put("castDistanceMeters", castDistanceMeters(powerPermille));
        caught.put("castRarityBonus", castRarityBonus(powerPermille));
        runtime.client.send(caught);
    }

    private void sendFightTick(PlayerRuntime runtime, long now) {
        Fight fight = runtime.fight;
        if (fight == null) {
            return;
        }
        Map<String, Object> tick = message("FIGHT_TICK");
        tick.put("tension", roundOne(fight.tension()));
        tick.put("progress", roundOne(fight.progress()));
        tick.put("reeling", fight.reeling());
        runtime.client.send(tick);
        runtime.nextFightBroadcastAtMs = now + Math.max(1L, properties.getTickMs());
    }

    private void resetFishing(PlayerRuntime runtime, long now) {
        clearFishingFields(runtime);
        runtime.phase = Phase.IDLE;
        runtime.readyAtMs = now + properties.getCastCooldownMs();
    }

    private void clearFishingFields(PlayerRuntime runtime) {
        runtime.fight = null;
        runtime.hooked = null;
        runtime.castLoadout = null;
        runtime.castEndsAtMs = 0L;
        runtime.biteDeadlineAtMs = 0L;
        runtime.nextFightBroadcastAtMs = 0L;
        runtime.activeSpotId = null;
        runtime.castPowerPermille = 0;
    }

    // ---------------------------------------------------------------------
    // Play-time accounting
    // ---------------------------------------------------------------------

    private void flushPlaytimeIfDue(long now) {
        long interval = Math.max(50L, properties.getPlaytimeFlushMs());
        if (now - lastPlaytimeSweepAtMs < interval) {
            return;
        }
        lastPlaytimeSweepAtMs = now;
        for (PlayerRuntime runtime : new ArrayList<>(onlineByUser.values())) {
            long seconds = (now - runtime.playLastAccountingMs) / 1000L;
            if (seconds <= 0) {
                continue;
            }
            try {
                repository.addPlayTime(runtime.userId, runtime.playSessionId, seconds, now);
                runtime.playLastAccountingMs += seconds * 1000L;
                runtime.profile = runtime.profile.withPlayTimeSeconds(runtime.profile.playTimeSeconds() + seconds);
                Map<String, Object> time = message("PLAY_TIME");
                time.put("playTimeSeconds", runtime.profile.playTimeSeconds());
                runtime.client.send(time);
            } catch (RuntimeException exception) {
                log.error("Could not checkpoint play time for user {}", runtime.userId, exception);
            }
        }
    }

    private void finalizePlaytime(PlayerRuntime runtime, long now) {
        long seconds = Math.max(0L, (now - runtime.playLastAccountingMs) / 1000L);
        try {
            repository.endPlaySession(runtime.userId, runtime.playSessionId, seconds, now);
            runtime.playLastAccountingMs += seconds * 1000L;
        } catch (RuntimeException exception) {
            log.error("Could not finalize play session {} for user {}", runtime.playSessionId, runtime.userId, exception);
        }
    }

    // ---------------------------------------------------------------------
    // Outbound payloads and helpers
    // ---------------------------------------------------------------------

    private Map<String, Object> authOk(PlayerRuntime runtime) {
        Map<String, Object> payload = message("AUTH_OK");
        payload.put("player", runtime.profile.toDto());
        payload.put("catalog", Catalog.data(properties));
        return payload;
    }

    private double castDistanceMeters(int powerPermille) {
        double normalized = Math.max(0.0, Math.min(1.0, powerPermille / 1000.0));
        double raw = properties.getCastMinDistanceMeters()
                + normalized * (properties.getCastMaxDistanceMeters() - properties.getCastMinDistanceMeters());
        return Math.round(raw * 100.0) / 100.0;
    }

    private double castRarityBonus(int powerPermille) {
        double normalized = Math.max(0.0, Math.min(1.0, powerPermille / 1000.0));
        return Math.round(normalized * properties.getCastRareBonusMax() * 1000.0) / 1000.0;
    }

    private Map<String, Object> fishPayload(HookedFish fish) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("fishId", fish.fishId());
        payload.put("name", fish.name());
        payload.put("rarity", fish.rarity());
        payload.put("weightGrams", fish.weightGrams());
        payload.put("valueCoins", fish.valueCoins());
        return payload;
    }

    private static void sendError(ClientConnection client, String code, String message) {
        client.send(error(code, message));
    }

    private static Map<String, Object> error(String code, String message) {
        Map<String, Object> payload = message("ERROR");
        payload.put("code", code);
        payload.put("message", message);
        return payload;
    }

    private static Map<String, Object> message(String type) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", type);
        return payload;
    }

    private static double roundOne(double value) {
        return Math.round(value * 10.0) / 10.0;
    }

    @PreDestroy
    public synchronized void shutdown() {
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;
        long now = clock.millis();
        for (PlayerRuntime runtime : new ArrayList<>(onlineByUser.values())) {
            onlineByUser.remove(runtime.userId, runtime);
            runtime.phase = Phase.IDLE;
            clearFishingFields(runtime);
            finalizePlaytime(runtime, now);
            runtime.client.close(CloseStatus.GOING_AWAY);
        }
        connections.clear();
    }

    // ---------------------------------------------------------------------
    // Live objects
    // ---------------------------------------------------------------------

    private enum Phase {
        IDLE,
        CASTING,
        BITE,
        FIGHTING
    }

    private static final class LiveConnection {
        private final ClientConnection client;
        private PlayerRuntime runtime;

        private LiveConnection(ClientConnection client) {
            this.client = client;
        }
    }

    private static final class PlayerRuntime {
        private final long userId;
        private final String username;
        private final ClientConnection client;
        private final long playSessionId;
        private PlayerProfile profile;
        private long playLastAccountingMs;
        private Phase phase = Phase.IDLE;
        private long readyAtMs;
        private long castEndsAtMs;
        private long biteDeadlineAtMs;
        private long nextFightBroadcastAtMs;
        private String activeSpotId;
        private int castPowerPermille;
        private LoadoutStats castLoadout;
        private HookedFish hooked;
        private Fight fight;

        private PlayerRuntime(LiveConnection live, PlayerProfile profile, long playSessionId, long nowMs) {
            this.userId = profile.id();
            this.username = profile.username();
            this.client = live.client;
            this.profile = profile;
            this.playSessionId = playSessionId;
            this.playLastAccountingMs = nowMs;
        }
    }
}
