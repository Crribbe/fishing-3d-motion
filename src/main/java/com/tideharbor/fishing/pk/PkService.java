package com.tideharbor.fishing.pk;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicLong;

import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.config.FishingProperties;
import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.domain.FishGenerator;
import com.tideharbor.fishing.domain.HookedFish;
import com.tideharbor.fishing.domain.SpotDef;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * PK rooms and matches.
 *
 * <p>A room is created by one player and shared through a short code. When the host
 * starts it, empty slots are filled with bots (so 2v2 works with a single player),
 * teams are assigned, the match row is written and a 3 second countdown runs.
 * During the 30 second window every landed fish adds its coin value to the angler's
 * team; bots fish on their own timer. The higher total wins; an equal total is
 * decided by the single most valuable fish, and a full tie is a draw.</p>
 *
 * <p>All state is in memory and every public method is synchronized; the WebSocket
 * handler, the game loop and REST reads all come through here. Frames are pushed
 * through {@link PkOutbound}, which never takes the game-service monitor.</p>
 */
@Service
public class PkService {

    private static final Logger log = LoggerFactory.getLogger(PkService.class);
    private static final char[] CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".toCharArray();
    private static final List<String> BOT_NAMES = List.of("阿海", "老周", "小满", "阿鲣", "豆丁");

    private final PkOutbound outbound;
    private final PkRepository repository;
    private final FishingProperties properties;
    private final FishGenerator fishGenerator = new FishGenerator();
    private final SecureRandom random = new SecureRandom();
    private final AtomicLong botCounter = new AtomicLong();

    private final Map<String, PkRoom> roomsByCode = new LinkedHashMap<>();
    private final Map<Long, PkRoom> roomByPlayer = new LinkedHashMap<>();
    private long lastMatchId;

    public PkService(PkOutbound outbound, PkRepository repository, FishingProperties properties) {
        this.outbound = outbound;
        this.repository = repository;
        this.properties = properties;
    }

    // ---------------------------------------------------------------------
    // Lobby: create / join / leave / start
    // ---------------------------------------------------------------------

    public synchronized Map<String, Object> createRoom(long playerId, String playerName, PkMode mode) {
        leaveRoom(playerId);
        String code = newCode();
        PkRoom room = new PkRoom(code, mode, playerId, System.currentTimeMillis());
        PkMember host = new PkMember(playerId, playerName, false);
        host.team(PkTeam.A);
        room.addMember(host);
        roomsByCode.put(code, room);
        roomByPlayer.put(playerId, room);
        log.info("PK room {} created by {} ({})", code, playerName, mode);
        broadcastRoom(room);
        return room.toStatePayload();
    }

    public synchronized Map<String, Object> joinRoom(long playerId, String playerName, String rawCode) {
        String code = rawCode == null ? "" : rawCode.trim().toUpperCase(Locale.ROOT);
        if (code.isEmpty()) {
            throw new GameRuleException("PK_CODE_REQUIRED", "请输入房间码。");
        }
        PkRoom room = roomsByCode.get(code);
        if (room == null) {
            throw new GameRuleException("PK_ROOM_NOT_FOUND", "没有找到这个房间，核对一下房间码。");
        }
        if (room.phase() != PkRoom.Phase.WAITING) {
            throw new GameRuleException("PK_ROOM_STARTED", "这场 PK 已经开始了，等下一场吧。");
        }
        if (room.member(playerId) != null) {
            broadcastRoom(room);
            return room.toStatePayload();
        }
        if (room.isFull()) {
            throw new GameRuleException("PK_ROOM_FULL", "房间已经满了。");
        }
        leaveRoom(playerId);
        PkMember member = new PkMember(playerId, playerName, false);
        member.team(room.memberList().size() % 2 == 0 ? PkTeam.A : PkTeam.B);
        room.addMember(member);
        roomByPlayer.put(playerId, room);
        log.info("PK room {} joined by {}", code, playerName);
        broadcastRoom(room);
        return room.toStatePayload();
    }

    public synchronized void leaveRoom(long playerId) {
        PkRoom room = roomByPlayer.remove(playerId);
        if (room == null) {
            return;
        }
        boolean host = room.isHost(playerId);
        room.removeMember(playerId);
        if (room.phase() == PkRoom.Phase.WAITING) {
            if (host || room.memberList().isEmpty()) {
                dissolve(room, host ? "房主离开了房间，房间已解散。" : "房间已解散。");
                return;
            }
            broadcastRoom(room);
        }
    }

    /** Host starts the match: bots fill empty slots, teams are shuffled and the countdown begins. */
    public synchronized Map<String, Object> startRoom(long playerId) {
        PkRoom room = roomByPlayer.get(playerId);
        if (room == null) {
            throw new GameRuleException("PK_NOT_IN_ROOM", "你还没有加入 PK 房间。");
        }
        if (!room.isHost(playerId)) {
            throw new GameRuleException("PK_NOT_HOST", "只有房主可以开始比赛。");
        }
        if (room.phase() != PkRoom.Phase.WAITING) {
            throw new GameRuleException("PK_ALREADY_STARTED", "比赛已经开始了。");
        }
        long now = System.currentTimeMillis();
        int missing = room.mode().players() - room.memberList().size();
        if (missing > 0) {
            room.fillWithBots(missing, BOT_NAMES, now);
        }
        assignTeams(room);

        long countdownMs = Math.max(0L, properties.getPkCountdownMs());
        long durationMs = Math.max(5_000L, properties.getPkDurationMs());
        room.phase(PkRoom.Phase.COUNTDOWN);
        room.startsAtMs(now + countdownMs);
        room.endsAtMs(room.startsAtMs() + durationMs);
        room.nextTickAtMs(room.startsAtMs());
        try {
            long matchId = repository.createMatch(room.code(), room.mode(), room.startsAtMs(), durationMs);
            room.matchId(matchId);
            int slot = 0;
            for (PkMember member : room.memberList()) {
                repository.addParticipant(matchId, slot, member);
                if (member.bot()) {
                    member.nextBotCatchAtMs(room.startsAtMs() + 1200L + slot * 350L);
                }
                slot += 1;
            }
            lastMatchId = matchId;
        } catch (RuntimeException exception) {
            room.phase(PkRoom.Phase.WAITING);
            log.error("Could not open PK match for room {}", room.code(), exception);
            throw new GameRuleException("PK_STORE_FAILED", "比赛没能开局，请稍后再试。");
        }
        log.info("PK match {} starting in {} for room {}", room.matchId(), countdownMs, room.code());
        broadcastMatchStart(room);
        return room.toStatePayload();
    }

    private void assignTeams(PkRoom room) {
        List<PkMember> members = room.memberList();
        // Keep the host on team A, shuffle everyone else, then split in half.
        PkMember host = room.member(room.hostId());
        List<PkMember> rest = new ArrayList<>(members);
        rest.remove(host);
        Collections.shuffle(rest, random);
        List<PkMember> ordered = new ArrayList<>();
        if (host != null) {
            ordered.add(host);
        }
        ordered.addAll(rest);
        int teamSize = room.mode().teamSize();
        for (int index = 0; index < ordered.size(); index += 1) {
            ordered.get(index).team(index < teamSize ? PkTeam.A : PkTeam.B);
        }
    }

    // ---------------------------------------------------------------------
    // Match loop: countdown, scoring, settlement
    // ---------------------------------------------------------------------

    /** Called on every landed fish; only counts while the match is running. */
    public synchronized void recordCatch(long playerId, String fishId, int valueCoins) {
        PkRoom room = roomByPlayer.get(playerId);
        if (room == null || room.phase() != PkRoom.Phase.RUNNING) {
            return;
        }
        PkMember member = room.member(playerId);
        if (member == null) {
            return;
        }
        member.addCatch(valueCoins);
        log.debug("PK {} {} landed {} (+{}), team {} total {}",
                room.code(), member.name(), fishId, valueCoins, member.team(), room.score(member.team()));
    }

    public synchronized boolean inRunningMatch(long playerId) {
        PkRoom room = roomByPlayer.get(playerId);
        return room != null && room.phase() == PkRoom.Phase.RUNNING;
    }

    /** Lightweight counters for the operations console. */
    public synchronized Map<String, Object> stats() {
        int running = 0;
        for (PkRoom room : roomsByCode.values()) {
            if (room.phase() == PkRoom.Phase.RUNNING || room.phase() == PkRoom.Phase.COUNTDOWN) {
                running++;
            }
        }
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("rooms", roomsByCode.size());
        payload.put("running", running);
        payload.put("players", roomByPlayer.size());
        return payload;
    }

    public synchronized Optional<Map<String, Object>> roomState(long playerId) {
        PkRoom room = roomByPlayer.get(playerId);
        return room == null ? Optional.empty() : Optional.of(room.toStatePayload());
    }

    public synchronized void tick(long nowMs) {
        if (roomsByCode.isEmpty()) {
            return;
        }
        for (PkRoom room : new ArrayList<>(roomsByCode.values())) {
            try {
                tickRoom(room, nowMs);
            } catch (RuntimeException exception) {
                log.error("PK tick failed for room {}", room.code(), exception);
            }
        }
    }

    private void tickRoom(PkRoom room, long nowMs) {
        if (room.phase() == PkRoom.Phase.COUNTDOWN) {
            if (nowMs >= room.startsAtMs()) {
                room.phase(PkRoom.Phase.RUNNING);
                log.info("PK match {} is running until {}", room.matchId(), room.endsAtMs());
                broadcastMatchStart(room);
            }
            return;
        }
        if (room.phase() != PkRoom.Phase.RUNNING) {
            return;
        }
        runBots(room, nowMs);
        if (nowMs >= room.endsAtMs()) {
            settle(room, nowMs);
            return;
        }
        if (nowMs >= room.nextTickAtMs()) {
            room.nextTickAtMs(nowMs + 1_000L);
            broadcastTick(room, nowMs);
        }
    }

    private void runBots(PkRoom room, long nowMs) {
        for (PkMember member : room.memberList()) {
            if (!member.bot() || nowMs < member.nextBotCatchAtMs()) {
                continue;
            }
            HookedFish fish = rollBotFish(room, member);
            if (fish != null) {
                member.addCatch(fish.valueCoins());
            }
            // A bot should feel like a casual angler: roughly 2-4 fish per 30 s window.
            long gap = 6_000L + random.nextLong(5_000L);
            member.nextBotCatchAtMs(nowMs + gap);
        }
    }

    private HookedFish rollBotFish(PkRoom room, PkMember member) {
        List<SpotDef> spots = Catalog.spots();
        if (spots.isEmpty()) {
            return null;
        }
        long seed = Math.abs(member.playerId()) + room.code().hashCode() + botCounter.incrementAndGet();
        SpotDef spot = spots.get((int) Math.floorMod(seed, spots.size()));
        double luck = 0.2 + (Math.floorMod(seed, 5) / 10.0);
        return fishGenerator.roll(spot, luck, 0.1, random);
    }

    private void settle(PkRoom room, long nowMs) {
        room.phase(PkRoom.Phase.FINISHED);
        int scoreA = room.score(PkTeam.A);
        int scoreB = room.score(PkTeam.B);
        PkTeam winner = room.winner();
        try {
            repository.finishMatch(room.matchId(), room, nowMs);
        } catch (RuntimeException exception) {
            log.error("Could not persist PK match {}", room.matchId(), exception);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_RESULT");
        payload.put("matchId", room.matchId());
        payload.put("mode", room.mode().name());
        payload.put("code", room.code());
        payload.put("winner", winner == null ? null : winner.letter());
        payload.put("scoreA", scoreA);
        payload.put("scoreB", scoreB);
        payload.put("durationMs", Math.max(0L, room.endsAtMs() - room.startsAtMs()));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PkMember member : room.memberList()) {
            rows.add(member.toRow());
        }
        payload.put("rows", rows);
        log.info("PK match {} finished {}:{} winner={}", room.matchId(), scoreA, scoreB,
                winner == null ? "DRAW" : winner);
        broadcast(room, payload);
        roomsByCode.remove(room.code());
        for (PkMember member : room.memberList()) {
            if (member.playerId() > 0) {
                roomByPlayer.remove(member.playerId(), room);
            }
        }
    }

    // ---------------------------------------------------------------------
    // Connection lifecycle
    // ---------------------------------------------------------------------

    public synchronized void playerOnline(long playerId) {
        PkRoom room = roomByPlayer.get(playerId);
        if (room == null) {
            return;
        }
        PkMember member = room.member(playerId);
        if (member != null) {
            member.connected(true);
        }
        if (room.phase() == PkRoom.Phase.COUNTDOWN || room.phase() == PkRoom.Phase.RUNNING) {
            outbound.sendToPlayer(playerId, matchStartPayload(room, playerId));
        } else {
            outbound.sendToPlayer(playerId, room.toStatePayload());
        }
    }

    public synchronized void playerOffline(long playerId) {
        PkRoom room = roomByPlayer.get(playerId);
        if (room == null) {
            return;
        }
        if (room.phase() == PkRoom.Phase.WAITING) {
            leaveRoom(playerId);
            return;
        }
        PkMember member = room.member(playerId);
        if (member != null) {
            member.connected(false);
        }
    }

    // ---------------------------------------------------------------------
    // Queries
    // ---------------------------------------------------------------------

    public List<Map<String, Object>> history(int limit) {
        return repository.recentMatches(limit);
    }

    public Map<String, Object> stats(long playerId) {
        return repository.stats(playerId);
    }

    // ---------------------------------------------------------------------
    // Payload helpers
    // ---------------------------------------------------------------------

    private void broadcastRoom(PkRoom room) {
        Map<String, Object> payload = room.toStatePayload();
        broadcast(room, payload);
    }

    private void broadcastMatchStart(PkRoom room) {
        for (PkMember member : room.memberList()) {
            if (member.playerId() > 0) {
                outbound.sendToPlayer(member.playerId(), matchStartPayload(room, member.playerId()));
            }
        }
    }

    private Map<String, Object> matchStartPayload(PkRoom room, long playerId) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_MATCH_START");
        payload.put("matchId", room.matchId());
        payload.put("code", room.code());
        payload.put("mode", room.mode().name());
        payload.put("phase", room.phase().name());
        payload.put("startsAtMs", room.startsAtMs());
        payload.put("endsAtMs", room.endsAtMs());
        payload.put("myTeam", teamOf(room, playerId));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PkMember member : room.memberList()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", member.name());
            row.put("team", member.team() == null ? PkTeam.A.letter() : member.team().letter());
            row.put("bot", member.bot());
            row.put("me", member.playerId() == playerId);
            rows.add(row);
        }
        payload.put("rows", rows);
        return payload;
    }

    private static String teamOf(PkRoom room, long playerId) {
        PkMember member = room.member(playerId);
        return member == null || member.team() == null ? PkTeam.A.letter() : member.team().letter();
    }

    private void broadcastTick(PkRoom room, long nowMs) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_TICK");
        payload.put("matchId", room.matchId());
        payload.put("remainingMs", Math.max(0L, room.endsAtMs() - nowMs));
        payload.put("scoreA", room.score(PkTeam.A));
        payload.put("scoreB", room.score(PkTeam.B));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PkMember member : room.memberList()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", member.name());
            row.put("team", member.team() == null ? PkTeam.A.letter() : member.team().letter());
            row.put("bot", member.bot());
            row.put("catches", member.catches());
            row.put("value", member.totalValue());
            rows.add(row);
        }
        payload.put("rows", rows);
        broadcast(room, payload);
    }

    private void broadcast(PkRoom room, Map<String, Object> payload) {
        for (PkMember member : room.memberList()) {
            if (member.playerId() > 0) {
                outbound.sendToPlayer(member.playerId(), payload);
            }
        }
    }

    private void dissolve(PkRoom room, String reason) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_ROOM_CLOSED");
        payload.put("code", room.code());
        payload.put("message", reason);
        broadcast(room, payload);
        roomsByCode.remove(room.code());
        for (PkMember member : room.memberList()) {
            if (member.playerId() > 0) {
                roomByPlayer.remove(member.playerId(), room);
            }
        }
    }

    private String newCode() {
        for (int attempt = 0; attempt < 40; attempt += 1) {
            StringBuilder code = new StringBuilder(6);
            for (int index = 0; index < 6; index += 1) {
                code.append(CODE_ALPHABET[random.nextInt(CODE_ALPHABET.length)]);
            }
            String candidate = code.toString();
            if (!roomsByCode.containsKey(candidate)) {
                return candidate;
            }
        }
        throw new GameRuleException("PK_ROOM_BUSY", "房间创建太频繁，请稍后再试。");
    }

    /** Test/diagnostic helper. */
    public synchronized int roomCount() {
        return roomsByCode.size();
    }

    /** Test/diagnostic helper. */
    public synchronized long lastMatchId() {
        return lastMatchId;
    }
}
