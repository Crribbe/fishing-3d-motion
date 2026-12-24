package com.tideharbor.fishing.pk;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One PK room. It starts as a waiting lobby (code, host, members) and turns into a
 * running match once the host starts it; bots fill the empty slots of that match.
 */
public final class PkRoom {

    public enum Phase {
        WAITING,
        COUNTDOWN,
        RUNNING,
        FINISHED
    }

    private final String code;
    private final PkMode mode;
    private final long hostId;
    private final LinkedHashMap<Long, PkMember> members = new LinkedHashMap<>();
    private final long createdAtMs;
    private Phase phase = Phase.WAITING;
    private long matchId;
    private long startsAtMs;
    private long endsAtMs;
    private long nextTickAtMs;
    private long nextBotId = -1;

    PkRoom(String code, PkMode mode, long hostId, long createdAtMs) {
        this.code = code;
        this.mode = mode;
        this.hostId = hostId;
        this.createdAtMs = createdAtMs;
    }

    public String code() {
        return code;
    }

    public PkMode mode() {
        return mode;
    }

    public long hostId() {
        return hostId;
    }

    public long createdAtMs() {
        return createdAtMs;
    }

    public Phase phase() {
        return phase;
    }

    void phase(Phase phase) {
        this.phase = phase;
    }

    public long matchId() {
        return matchId;
    }

    void matchId(long matchId) {
        this.matchId = matchId;
    }

    public long startsAtMs() {
        return startsAtMs;
    }

    void startsAtMs(long startsAtMs) {
        this.startsAtMs = startsAtMs;
    }

    public long endsAtMs() {
        return endsAtMs;
    }

    void endsAtMs(long endsAtMs) {
        this.endsAtMs = endsAtMs;
    }

    long nextTickAtMs() {
        return nextTickAtMs;
    }

    void nextTickAtMs(long nextTickAtMs) {
        this.nextTickAtMs = nextTickAtMs;
    }

    Map<Long, PkMember> members() {
        return members;
    }

    List<PkMember> memberList() {
        return new ArrayList<>(members.values());
    }

    PkMember member(long playerId) {
        return members.get(playerId);
    }

    boolean isHost(long playerId) {
        return hostId == playerId;
    }

    boolean isFull() {
        return members.size() >= mode.players();
    }

    boolean canStart() {
        return phase == Phase.WAITING && !members.isEmpty();
    }

    void addMember(PkMember member) {
        members.put(member.playerId(), member);
    }

    PkMember removeMember(long playerId) {
        return members.remove(playerId);
    }

    /** Adds {@code count} bots (negative ids) to the room and returns them. */
    List<PkMember> fillWithBots(int count, List<String> botNames, long nowMs) {
        List<PkMember> added = new ArrayList<>();
        for (int index = 0; index < count; index += 1) {
            String label = botNames.isEmpty()
                    ? "机器人"
                    : "机器人·" + botNames.get(Math.floorMod(index + code.hashCode(), botNames.size()));
            PkMember bot = new PkMember(nextBotId--, label, true);
            bot.nextBotCatchAtMs(nowMs + 1500L + index * 400L);
            addMember(bot);
            added.add(bot);
        }
        return added;
    }

    int score(PkTeam team) {
        int total = 0;
        for (PkMember member : members.values()) {
            if (member.team() == team) {
                total += member.totalValue();
            }
        }
        return total;
    }

    int bestOf(PkTeam team) {
        int best = 0;
        for (PkMember member : members.values()) {
            if (member.team() == team) {
                best = Math.max(best, member.bestValue());
            }
        }
        return best;
    }

    /** Winner team, or {@code null} when the match is a draw. */
    PkTeam winner() {
        int scoreA = score(PkTeam.A);
        int scoreB = score(PkTeam.B);
        if (scoreA != scoreB) {
            return scoreA > scoreB ? PkTeam.A : PkTeam.B;
        }
        // Tie-breaker: the single most valuable fish decides, otherwise it is a draw.
        int bestA = bestOf(PkTeam.A);
        int bestB = bestOf(PkTeam.B);
        if (bestA != bestB) {
            return bestA > bestB ? PkTeam.A : PkTeam.B;
        }
        return null;
    }

    Map<String, Object> toStatePayload() {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PkMember member : members.values()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("name", member.name());
            row.put("bot", member.bot());
            row.put("host", member.playerId() == hostId);
            row.put("team", member.team() == null ? PkTeam.A.letter() : member.team().letter());
            row.put("connected", member.connected());
            rows.add(row);
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "PK_ROOM_STATE");
        payload.put("code", code);
        payload.put("mode", mode.name());
        payload.put("players", mode.players());
        payload.put("phase", phase.name());
        payload.put("hostName", members.containsKey(hostId) ? members.get(hostId).name() : null);
        payload.put("members", rows);
        payload.put("canStart", phase == Phase.WAITING);
        payload.put("inRoom", true);
        return payload;
    }
}
