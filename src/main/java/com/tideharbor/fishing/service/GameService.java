package com.tideharbor.fishing.service;

import java.security.SecureRandom;
import java.time.Clock;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.domain.CatalogData;
import com.tideharbor.fishing.domain.Fight;
import com.tideharbor.fishing.domain.FightResult;
import com.tideharbor.fishing.domain.FightRules;
import com.tideharbor.fishing.domain.FishGenerator;
import com.tideharbor.fishing.domain.HookedFish;
import com.tideharbor.fishing.domain.ItemDef;
import com.tideharbor.fishing.domain.LoadoutStats;
import com.tideharbor.fishing.domain.SpotDef;
import com.tideharbor.fishing.dto.CatchSettlement;
import com.tideharbor.fishing.dto.ChatEntry;
import com.tideharbor.fishing.dto.FeedEntry;
import com.tideharbor.fishing.dto.PlayerDto;
import com.tideharbor.fishing.repo.GameRepository;
import com.tideharbor.fishing.repo.PlayerProfile;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

/**
 * Owns the live, server-authoritative game world: authenticated connections, rooms,
 * per-player fishing state and the shared tide meter.
 *
 * <p>All public entry points are synchronized on this bean. This makes a tick, a
 * consumer message and a disconnect mutually exclusive, so for example a STRIKE can
 * never race a bite deadline in another thread. Database work is short and local for
 * the single-instance target described in the project proposal.</p>
 */
@Service
public class GameService {

    private static final Logger log = LoggerFactory.getLogger(GameService.class);
    private static final int MAX_INCOMING_CHARS = 4096;
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\p{Cntrl}&&[^\\r\\n\\t]]");
    private static final List<Pattern> BLOCKED_CHAT_WORDS = List.of("傻逼", "操你妈", "fuck", "shit", "bitch")
            .stream()
            .map(word -> Pattern.compile(Pattern.quote(word), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE))
            .toList();

    private final GameRepository repository;
    private final AuthService authService;
    private final FishingProperties properties;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final FishGenerator fishGenerator = new FishGenerator();
    private final SecureRandom random = new SecureRandom();

    private final Map<String, LiveConnection> connections = new LinkedHashMap<>();
    private final Map<Long, PlayerRuntime> onlineByUser = new HashMap<>();
    private final Map<String, RoomState> rooms = new LinkedHashMap<>();

    private long nextChatId = 0L;
    private long nextFeedId = 0L;
    private long lastPlaytimeSweepAtMs;
    private volatile boolean shuttingDown = false;

    public GameService(GameRepository repository, AuthService authService, FishingProperties properties,
                       ObjectMapper mapper, Clock clock) {
        this.repository = repository;
        this.authService = authService;
        this.properties = properties;
        this.mapper = mapper;
        this.clock = clock;
        this.lastPlaytimeSweepAtMs = clock.millis();
        for (SpotDef spot : Catalog.spots()) {
            rooms.put(spot.id(), new RoomState(spot, properties.getRoomCapacity(), properties.getTideThreshold()));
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
        String oldRoom = detachRuntime(runtime, clock.millis());
        if (oldRoom != null) {
            broadcastRoom(oldRoom);
        }
        broadcastLobby();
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
                case "JOIN_ROOM" -> handleJoinRoom(live.runtime, root);
                case "LEAVE_ROOM" -> handleLeaveRoom(live.runtime);
                case "CAST" -> handleCast(live.runtime);
                case "STRIKE" -> handleStrike(live.runtime);
                case "REEL_START" -> handleReel(live.runtime, true);
                case "REEL_STOP" -> handleReel(live.runtime, false);
                case "CHAT" -> handleChat(live.runtime, root);
                case "BUY" -> handleBuy(live.runtime, root);
                case "EQUIP" -> handleEquip(live.runtime, root);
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
        Set<String> dirtyRooms = new HashSet<>();

        PlayerRuntime previous = onlineByUser.get(userId);
        if (previous != null) {
            Map<String, Object> kicked = message("KICKED");
            kicked.put("reason", "DUPLICATE_LOGIN");
            kicked.put("message", "你的账号在另一个窗口登录了，本窗口已断开。");
            previous.client.send(kicked);
            connections.remove(previous.client.id());
            previous.client.close(new CloseStatus(4001, "DUPLICATE_LOGIN"));
            String dirtyRoom = detachRuntime(previous, now);
            if (dirtyRoom != null) {
                dirtyRooms.add(dirtyRoom);
            }
        }

        PlayerRuntime runtime;
        try {
            PlayerProfile profile = repository.loadProfile(userId);
            long playSessionId = repository.startPlaySession(userId, now);
            runtime = new PlayerRuntime(live, profile, playSessionId, now);
        } catch (RuntimeException exception) {
            log.error("Could not start a session for user {}", userId, exception);
            sendError(live.client, "AUTH_FAILED", "暂时无法读取你的渔港档案，请稍后再试。");
            dirtyRooms.forEach(this::broadcastRoom);
            broadcastLobby();
            return;
        }

        live.runtime = runtime;
        onlineByUser.put(userId, runtime);
        live.client.send(authOk(runtime));
        dirtyRooms.forEach(this::broadcastRoom);
        broadcastLobby();
    }

    // ---------------------------------------------------------------------
    // Room, cast, strike, reel and economy actions
    // ---------------------------------------------------------------------

    private void handleJoinRoom(PlayerRuntime runtime, JsonNode root) {
        if (runtime.phase != Phase.IDLE) {
            sendError(runtime.client, "BUSY", "先把这一竿收好，再换钓场吧。");
            return;
        }
        String roomId = root.path("roomId").asText("");
        SpotDef spot = Catalog.spot(roomId).orElse(null);
        if (spot == null) {
            sendError(runtime.client, "ROOM_NOT_FOUND", "没有找到这个钓场。");
            return;
        }
        if (runtime.profile.totalCatches() < spot.minCatches()) {
            sendError(runtime.client, "SPOT_LOCKED",
                    "累计钓到 " + spot.minCatches() + " 条鱼后解锁「" + spot.name() + "」。");
            return;
        }
        RoomState target = rooms.get(roomId);
        if (runtime.roomId != null && runtime.roomId.equals(roomId)) {
            runtime.client.send(roomState(target));
            return;
        }
        if (target.members.size() >= target.capacity) {
            sendError(runtime.client, "ROOM_FULL", "这个钓场已经满员了，换一片海试试吧。");
            return;
        }
        String previousRoom = runtime.roomId;
        if (previousRoom != null) {
            RoomState old = rooms.get(previousRoom);
            if (old != null) {
                old.members.remove(runtime.userId, runtime);
            }
        }
        target.members.put(runtime.userId, runtime);
        runtime.roomId = roomId;
        if (previousRoom != null) {
            broadcastRoom(previousRoom);
        }
        broadcastRoom(roomId);
        broadcastLobby();
    }

    private void handleLeaveRoom(PlayerRuntime runtime) {
        if (runtime.phase != Phase.IDLE) {
            sendError(runtime.client, "BUSY", "这一竿还没结束，暂时不能离开钓场。");
            return;
        }
        String oldRoomId = runtime.roomId;
        if (oldRoomId == null) {
            Map<String, Object> left = message("ROOM_LEFT");
            left.put("roomId", "");
            left.put("reason", "NOT_IN_ROOM");
            runtime.client.send(left);
            return;
        }
        RoomState room = rooms.get(oldRoomId);
        if (room != null) {
            room.members.remove(runtime.userId, runtime);
        }
        runtime.roomId = null;
        Map<String, Object> left = message("ROOM_LEFT");
        left.put("roomId", oldRoomId);
        left.put("reason", "LEFT");
        runtime.client.send(left);
        broadcastRoom(oldRoomId);
        broadcastLobby();
    }

    private void handleCast(PlayerRuntime runtime) {
        long now = clock.millis();
        if (runtime.roomId == null) {
            sendError(runtime.client, "NOT_IN_ROOM", "先选一个钓场，才能抛竿。");
            return;
        }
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
        RoomState room = rooms.get(runtime.roomId);
        if (room == null) {
            runtime.roomId = null;
            sendError(runtime.client, "NOT_IN_ROOM", "先选一个钓场，才能抛竿。");
            return;
        }

        LoadoutStats loadout = Catalog.loadout(runtime.profile.rodId(), runtime.profile.lineId(), runtime.profile.baitId());
        long low = Math.min(properties.getBiteMinMs(), properties.getBiteMaxMs());
        long high = Math.max(properties.getBiteMinMs(), properties.getBiteMaxMs());
        long baseWait = low + random.nextLong(Math.max(1L, high - low + 1L));
        long waitMs = Math.max(1L, Math.round(baseWait / Math.max(0.5, loadout.biteSpeed())));
        clearFishingFields(runtime);
        runtime.castLoadout = loadout;
        runtime.phase = Phase.CASTING;
        runtime.castEndsAtMs = now + waitMs;

        Map<String, Object> state = message("STATE");
        state.put("phase", "CASTING");
        state.put("castEndsAtMs", runtime.castEndsAtMs);
        runtime.client.send(state);
        broadcastRoom(room.id);
    }

    private void handleStrike(PlayerRuntime runtime) {
        long now = clock.millis();
        if (runtime.phase == Phase.CASTING) {
            sendError(runtime.client, "TOO_EARLY", "再等等，浮漂还没动呢。");
            return;
        }
        if (runtime.phase != Phase.BITE) {
            sendError(runtime.client, "NOT_READY", "现在没有鱼在咬钩，先抛一竿吧。");
            return;
        }
        RoomState room = rooms.get(runtime.roomId);
        if (room == null) {
            return;
        }
        if (now > runtime.biteDeadlineAtMs) {
            missBite(runtime, room, now);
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
        runtime.client.send(started);
        broadcastRoom(room.id);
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

    private void handleChat(PlayerRuntime runtime, JsonNode root) {
        long now = clock.millis();
        if (runtime.roomId == null) {
            sendError(runtime.client, "NOT_IN_ROOM", "进入钓场后才能和同场渔友聊天。");
            return;
        }
        String raw = root.path("text").asText("");
        String text = sanitizeChat(raw);
        if (text.isEmpty()) {
            sendError(runtime.client, "CHAT_EMPTY", "说点什么吧，消息不能是空的。");
            return;
        }
        int codePoints = text.codePointCount(0, text.length());
        if (codePoints > properties.getChatMaxLength()) {
            sendError(runtime.client, "CHAT_TOO_LONG", "消息太长了，最多 " + properties.getChatMaxLength() + " 个字。");
            return;
        }
        if (runtime.lastChatAtMs > 0 && now - runtime.lastChatAtMs < properties.getChatMinIntervalMs()) {
            sendError(runtime.client, "CHAT_TOO_FAST", "慢一点说，大家都能听见。");
            return;
        }
        RoomState room = rooms.get(runtime.roomId);
        if (room == null) {
            return;
        }
        runtime.lastChatAtMs = now;
        ChatEntry entry = new ChatEntry(nextChatId++, runtime.userId, runtime.username, text, now);
        room.messages.addLast(entry);
        trimHistory(room.messages, properties.getChatHistory());
        Map<String, Object> chat = message("CHAT");
        chat.put("id", entry.id());
        chat.put("userId", entry.userId());
        chat.put("username", entry.username());
        chat.put("text", entry.text());
        chat.put("sentAtMs", entry.sentAtMs());
        for (PlayerRuntime member : room.members.values()) {
            member.client.send(chat);
        }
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
    // Server tick: cast -> bite -> fight settlement -> tide expiry -> play time
    // ---------------------------------------------------------------------

    public synchronized void tick() {
        if (shuttingDown) {
            return;
        }
        long now = clock.millis();
        for (RoomState room : rooms.values()) {
            if (room.tideActive && now >= room.tideEndsAtMs) {
                room.tideActive = false;
                room.tideEndsAtMs = 0L;
                broadcastRoom(room.id);
            }
        }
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
        if (runtime.phase == Phase.IDLE) {
            return;
        }
        if (runtime.roomId == null) {
            clearFishingFields(runtime);
            runtime.phase = Phase.IDLE;
            return;
        }
        RoomState room = rooms.get(runtime.roomId);
        if (room == null) {
            runtime.roomId = null;
            clearFishingFields(runtime);
            runtime.phase = Phase.IDLE;
            return;
        }

        if (runtime.phase == Phase.CASTING && now >= runtime.castEndsAtMs) {
            SpotDef spot = Catalog.requireSpot(room.spotId);
            double rareBonus = spot.rareBonus() + (room.tideActive ? properties.getTideRareBonus() : 0.0);
            runtime.hooked = fishGenerator.roll(spot, runtime.castLoadout.luck(), rareBonus, random);
            runtime.phase = Phase.BITE;
            runtime.biteDeadlineAtMs = runtime.castEndsAtMs + Math.max(0L,
                    properties.getStrikeWindowBaseMs() + runtime.castLoadout.strikeBonusMs());
            Map<String, Object> bite = message("STATE");
            bite.put("phase", "BITE");
            bite.put("biteDeadlineAtMs", runtime.biteDeadlineAtMs);
            runtime.client.send(bite);
            broadcastRoom(room.id);
            return;
        }

        if (runtime.phase == Phase.BITE && now > runtime.biteDeadlineAtMs) {
            missBite(runtime, room, now);
            return;
        }

        if (runtime.phase == Phase.FIGHTING) {
            Fight fight = runtime.fight;
            if (fight == null) {
                runtime.phase = Phase.IDLE;
                return;
            }
            fight.update(now);
            if (fight.result() == FightResult.ONGOING) {
                if (now >= runtime.nextFightBroadcastAtMs) {
                    sendFightTick(runtime, now);
                }
            } else if (fight.result() == FightResult.CAUGHT) {
                finishCaught(runtime, room, now);
            } else {
                finishEscaped(runtime, room, fight.result(), now);
            }
        }
    }

    private void missBite(PlayerRuntime runtime, RoomState room, long now) {
        resetFishing(runtime, now);
        Map<String, Object> escaped = message("ESCAPED");
        escaped.put("reason", "STRIKE_MISSED");
        escaped.put("message", "慢了一步，鱼儿吐钩溜走了。");
        escaped.put("readyAtMs", runtime.readyAtMs);
        runtime.client.send(escaped);
        broadcastRoom(room.id);
    }

    private void finishEscaped(PlayerRuntime runtime, RoomState room, FightResult result, long now) {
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
        broadcastRoom(room.id);
    }

    private void finishCaught(PlayerRuntime runtime, RoomState room, long now) {
        Fight fight = runtime.fight;
        if (fight == null) {
            resetFishing(runtime, now);
            return;
        }
        HookedFish fish = fight.fish();
        CatchSettlement settlement = repository.recordCatch(runtime.userId, room.spotId, fish, now);
        runtime.profile = repository.loadProfile(runtime.userId);
        resetFishing(runtime, now);

        FeedEntry feedEntry = new FeedEntry(nextFeedId++, runtime.userId, runtime.username,
                fish.fishId(), fish.name(), fish.rarity().name(), fish.weightGrams(), fish.valueCoins(), now);
        room.feed.addLast(feedEntry);
        trimHistory(room.feed, properties.getFeedHistory());

        boolean tideTriggered = false;
        if (!room.tideActive) {
            int nextEnergy = Math.min(room.threshold, room.tideEnergy + fish.rarity().tideEnergy());
            if (nextEnergy >= room.threshold) {
                room.tideEnergy = 0;
                room.tideActive = true;
                room.tideEndsAtMs = now + properties.getTideDurationMs();
                tideTriggered = true;
            } else {
                room.tideEnergy = nextEnergy;
            }
        }

        Map<String, Object> caught = message("CAUGHT");
        caught.put("fish", fishPayload(fish));
        caught.put("valueCoins", fish.valueCoins());
        caught.put("coins", runtime.profile.coins());
        caught.put("personalBest", settlement.personalBest());
        caught.put("player", runtime.profile.toDto());
        caught.put("readyAtMs", runtime.readyAtMs);
        caught.put("tideTriggered", tideTriggered);
        runtime.client.send(caught);

        broadcastRoom(room.id);
        broadcastLobby();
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
        boolean anyChange = false;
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
                anyChange = true;
            } catch (RuntimeException exception) {
                log.error("Could not checkpoint play time for user {}", runtime.userId, exception);
            }
        }
        if (anyChange) {
            broadcastLobby();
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

    /** Detaches an online player from all live state; returns the room they left, if any. */
    private String detachRuntime(PlayerRuntime runtime, long now) {
        onlineByUser.remove(runtime.userId, runtime);
        String roomId = runtime.roomId;
        if (roomId != null) {
            RoomState room = rooms.get(roomId);
            if (room != null) {
                room.members.remove(runtime.userId, runtime);
            }
        }
        runtime.roomId = null;
        runtime.phase = Phase.IDLE;
        clearFishingFields(runtime);
        finalizePlaytime(runtime, now);
        return roomId;
    }

    // ---------------------------------------------------------------------
    // Outbound payloads and shared helpers
    // ---------------------------------------------------------------------

    private Map<String, Object> authOk(PlayerRuntime runtime) {
        Map<String, Object> payload = message("AUTH_OK");
        payload.put("player", runtime.profile.toDto());
        CatalogData catalog = Catalog.data(properties.getStrikeWindowBaseMs());
        payload.put("catalog", catalog);
        payload.put("onlineCount", onlineByUser.size());
        payload.put("rooms", roomSummaries());
        payload.put("leaderboard", repository.leaderboard(properties.getLeaderboardSize()));
        return payload;
    }

    private void broadcastLobby() {
        if (onlineByUser.isEmpty()) {
            return;
        }
        Map<String, Object> lobby = message("LOBBY");
        lobby.put("onlineCount", onlineByUser.size());
        lobby.put("rooms", roomSummaries());
        lobby.put("leaderboard", repository.leaderboard(properties.getLeaderboardSize()));
        for (PlayerRuntime runtime : new ArrayList<>(onlineByUser.values())) {
            runtime.client.send(lobby);
        }
    }

    private List<Map<String, Object>> roomSummaries() {
        List<Map<String, Object>> summaries = new ArrayList<>();
        for (RoomState room : rooms.values()) {
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("id", room.id);
            summary.put("occupancy", room.members.size());
            summary.put("capacity", room.capacity);
            summary.put("minCatches", room.minCatches);
            summaries.add(summary);
        }
        return summaries;
    }

    private void broadcastRoom(String roomId) {
        RoomState room = rooms.get(roomId);
        if (room == null || room.members.isEmpty()) {
            return;
        }
        Map<String, Object> state = roomState(room);
        for (PlayerRuntime member : new ArrayList<>(room.members.values())) {
            member.client.send(state);
        }
    }

    private Map<String, Object> roomState(RoomState room) {
        Map<String, Object> state = message("ROOM_STATE");
        state.put("roomId", room.id);
        state.put("capacity", room.capacity);
        List<Map<String, Object>> players = new ArrayList<>();
        for (PlayerRuntime member : room.members.values()) {
            Map<String, Object> player = new LinkedHashMap<>();
            player.put("userId", member.userId);
            player.put("username", member.username);
            player.put("phase", member.phase.name().toLowerCase(Locale.ROOT));
            players.add(player);
        }
        state.put("players", players);
        state.put("messages", new ArrayList<>(room.messages));
        state.put("feed", new ArrayList<>(room.feed));
        Map<String, Object> tide = new LinkedHashMap<>();
        tide.put("energy", room.tideEnergy);
        tide.put("threshold", room.threshold);
        tide.put("active", room.tideActive);
        tide.put("endsAtMs", room.tideEndsAtMs);
        tide.put("rareBonus", properties.getTideRareBonus());
        tide.put("durationMs", properties.getTideDurationMs());
        state.put("tide", tide);
        return state;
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

    private static String sanitizeChat(String raw) {
        if (raw == null) {
            return "";
        }
        String cleaned = CONTROL_CHARS.matcher(raw).replaceAll(" ");
        cleaned = cleaned.replaceAll("[\\r\\n\\t]+", " ").replaceAll(" {2,}", " ").trim();
        for (Pattern blocked : BLOCKED_CHAT_WORDS) {
            cleaned = blocked.matcher(cleaned).replaceAll("***");
        }
        return cleaned.trim();
    }

    private static <T> void trimHistory(Deque<T> history, int maxSize) {
        int limit = Math.max(0, maxSize);
        while (history.size() > limit) {
            history.pollFirst();
        }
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
            detachRuntime(runtime, now);
            runtime.client.close(CloseStatus.GOING_AWAY);
        }
        connections.clear();
        for (RoomState room : rooms.values()) {
            room.members.clear();
            room.tideEnergy = 0;
            room.tideActive = false;
            room.tideEndsAtMs = 0L;
        }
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
        private String roomId;
        private Phase phase = Phase.IDLE;
        private long readyAtMs;
        private long castEndsAtMs;
        private long biteDeadlineAtMs;
        private long nextFightBroadcastAtMs;
        private LoadoutStats castLoadout;
        private HookedFish hooked;
        private Fight fight;
        private long lastChatAtMs;

        private PlayerRuntime(LiveConnection live, PlayerProfile profile, long playSessionId, long nowMs) {
            this.userId = profile.id();
            this.username = profile.username();
            this.client = live.client;
            this.profile = profile;
            this.playSessionId = playSessionId;
            this.playLastAccountingMs = nowMs;
        }
    }

    private static final class RoomState {
        private final String id;
        private final String spotId;
        private final int capacity;
        private final int minCatches;
        private final int threshold;
        private final LinkedHashMap<Long, PlayerRuntime> members = new LinkedHashMap<>();
        private final Deque<ChatEntry> messages = new ArrayDeque<>();
        private final Deque<FeedEntry> feed = new ArrayDeque<>();
        private int tideEnergy;
        private boolean tideActive;
        private long tideEndsAtMs;

        private RoomState(SpotDef spot, int capacity, int threshold) {
            this.id = spot.id();
            this.spotId = spot.id();
            this.capacity = Math.max(1, capacity);
            this.minCatches = spot.minCatches();
            this.threshold = Math.max(1, threshold);
        }
    }
}
