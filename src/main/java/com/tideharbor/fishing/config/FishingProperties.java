package com.tideharbor.fishing.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Tunable server-authoritative game rules. Production values live in application.yml;
 * tests override them with a fast profile.
 */
@ConfigurationProperties(prefix = "fishing")
public class FishingProperties {

    private int roomCapacity = 12;
    private long tickMs = 50;
    private long biteMinMs = 1200;
    private long biteMaxMs = 2800;
    private long castCooldownMs = 600;
    private long strikeWindowBaseMs = 1700;
    private double reelProgressBase = 10.0;
    private double reelSlackDecay = 1.2;
    private double tensionStart = 12.0;
    private double tensionGainBase = 19.0;
    private double tensionRecovery = 24.0;
    private long fightTimeoutMs = 45000;
    private int starterCoins = 60;
    private long tokenTtlHours = 168;
    private long playtimeFlushMs = 10000;
    private int tideThreshold = 100;
    private long tideDurationMs = 30000;
    private double tideRareBonus = 0.6;
    private int leaderboardSize = 10;
    private int chatMaxLength = 120;
    private int chatHistory = 30;
    private int feedHistory = 20;
    private long chatMinIntervalMs = 700;

    public int getRoomCapacity() {
        return roomCapacity;
    }

    public void setRoomCapacity(int roomCapacity) {
        this.roomCapacity = roomCapacity;
    }

    public long getTickMs() {
        return tickMs;
    }

    public void setTickMs(long tickMs) {
        this.tickMs = tickMs;
    }

    public long getBiteMinMs() {
        return biteMinMs;
    }

    public void setBiteMinMs(long biteMinMs) {
        this.biteMinMs = biteMinMs;
    }

    public long getBiteMaxMs() {
        return biteMaxMs;
    }

    public void setBiteMaxMs(long biteMaxMs) {
        this.biteMaxMs = biteMaxMs;
    }

    public long getCastCooldownMs() {
        return castCooldownMs;
    }

    public void setCastCooldownMs(long castCooldownMs) {
        this.castCooldownMs = castCooldownMs;
    }

    public long getStrikeWindowBaseMs() {
        return strikeWindowBaseMs;
    }

    public void setStrikeWindowBaseMs(long strikeWindowBaseMs) {
        this.strikeWindowBaseMs = strikeWindowBaseMs;
    }

    public double getReelProgressBase() {
        return reelProgressBase;
    }

    public void setReelProgressBase(double reelProgressBase) {
        this.reelProgressBase = reelProgressBase;
    }

    public double getReelSlackDecay() {
        return reelSlackDecay;
    }

    public void setReelSlackDecay(double reelSlackDecay) {
        this.reelSlackDecay = reelSlackDecay;
    }

    public double getTensionStart() {
        return tensionStart;
    }

    public void setTensionStart(double tensionStart) {
        this.tensionStart = tensionStart;
    }

    public double getTensionGainBase() {
        return tensionGainBase;
    }

    public void setTensionGainBase(double tensionGainBase) {
        this.tensionGainBase = tensionGainBase;
    }

    public double getTensionRecovery() {
        return tensionRecovery;
    }

    public void setTensionRecovery(double tensionRecovery) {
        this.tensionRecovery = tensionRecovery;
    }

    public long getFightTimeoutMs() {
        return fightTimeoutMs;
    }

    public void setFightTimeoutMs(long fightTimeoutMs) {
        this.fightTimeoutMs = fightTimeoutMs;
    }

    public int getStarterCoins() {
        return starterCoins;
    }

    public void setStarterCoins(int starterCoins) {
        this.starterCoins = starterCoins;
    }

    public long getTokenTtlHours() {
        return tokenTtlHours;
    }

    public void setTokenTtlHours(long tokenTtlHours) {
        this.tokenTtlHours = tokenTtlHours;
    }

    public long getPlaytimeFlushMs() {
        return playtimeFlushMs;
    }

    public void setPlaytimeFlushMs(long playtimeFlushMs) {
        this.playtimeFlushMs = playtimeFlushMs;
    }

    public int getTideThreshold() {
        return tideThreshold;
    }

    public void setTideThreshold(int tideThreshold) {
        this.tideThreshold = tideThreshold;
    }

    public long getTideDurationMs() {
        return tideDurationMs;
    }

    public void setTideDurationMs(long tideDurationMs) {
        this.tideDurationMs = tideDurationMs;
    }

    public double getTideRareBonus() {
        return tideRareBonus;
    }

    public void setTideRareBonus(double tideRareBonus) {
        this.tideRareBonus = tideRareBonus;
    }

    public int getLeaderboardSize() {
        return leaderboardSize;
    }

    public void setLeaderboardSize(int leaderboardSize) {
        this.leaderboardSize = leaderboardSize;
    }

    public int getChatMaxLength() {
        return chatMaxLength;
    }

    public void setChatMaxLength(int chatMaxLength) {
        this.chatMaxLength = chatMaxLength;
    }

    public int getChatHistory() {
        return chatHistory;
    }

    public void setChatHistory(int chatHistory) {
        this.chatHistory = chatHistory;
    }

    public int getFeedHistory() {
        return feedHistory;
    }

    public void setFeedHistory(int feedHistory) {
        this.feedHistory = feedHistory;
    }

    public long getChatMinIntervalMs() {
        return chatMinIntervalMs;
    }

    public void setChatMinIntervalMs(long chatMinIntervalMs) {
        this.chatMinIntervalMs = chatMinIntervalMs;
    }
}

