package com.tideharbor.fishing.pk;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * One angler (or one bot) inside a PK room and match.
 *
 * <p>Instances are mutable on purpose: catches arrive from WebSocket threads and the
 * game loop, and every mutation happens while {@link PkService} holds its monitor.</p>
 */
public final class PkMember {

    private final long playerId;
    private final String name;
    private final boolean bot;
    private PkTeam team;
    private int catches;
    private int totalValue;
    private int bestValue;
    private boolean connected = true;
    private long nextBotCatchAtMs;

    PkMember(long playerId, String name, boolean bot) {
        this.playerId = playerId;
        this.name = name;
        this.bot = bot;
    }

    public long playerId() {
        return playerId;
    }

    public String name() {
        return name;
    }

    public boolean bot() {
        return bot;
    }

    public PkTeam team() {
        return team;
    }

    void team(PkTeam team) {
        this.team = team;
    }

    public int catches() {
        return catches;
    }

    public int totalValue() {
        return totalValue;
    }

    public int bestValue() {
        return bestValue;
    }

    public boolean connected() {
        return connected;
    }

    void connected(boolean connected) {
        this.connected = connected;
    }

    long nextBotCatchAtMs() {
        return nextBotCatchAtMs;
    }

    void nextBotCatchAtMs(long next) {
        this.nextBotCatchAtMs = next;
    }

    void addCatch(int value) {
        catches += 1;
        totalValue += Math.max(0, value);
        bestValue = Math.max(bestValue, Math.max(0, value));
    }

    void resetScore() {
        catches = 0;
        totalValue = 0;
        bestValue = 0;
    }

    Map<String, Object> toRow() {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("playerId", playerId > 0 ? playerId : null);
        row.put("name", name);
        row.put("team", team == null ? PkTeam.A.letter() : team.letter());
        row.put("bot", bot);
        row.put("catches", catches);
        row.put("value", totalValue);
        row.put("bestValue", bestValue);
        row.put("connected", connected);
        return row;
    }
}
