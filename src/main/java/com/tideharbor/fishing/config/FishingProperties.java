package com.tideharbor.fishing.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Tunable server-authoritative game rules. Production values live in application.yml;
 * tests override them with a fast profile. V0.2 is a single-player first-person game:
 * there are no rooms, chat or shared tide settings here any more.
 */
@ConfigurationProperties(prefix = "fishing")
public class FishingProperties {

    private long tickMs = 50;
    private long biteMinMs = 1200;
    private long biteMaxMs = 2800;
    private long castCooldownMs = 600;
    private long strikeWindowBaseMs = 1700;
    private double reelProgressBase = 12.0;
    private double reelSlackDecay = 1.2;
    private double tensionStart = 12.0;
    private double tensionGainBase = 23.0;
    private double tensionRecovery = 24.0;
    private long fightTimeoutMs = 45000;
    private int starterCoins = 60;
    private long tokenTtlHours = 168;
    private long playtimeFlushMs = 10000;

    /**
     * A swing shorter than this fraction of the browser's full gesture cannot cast.
     * The browser sends the gesture as per-mille (0..1000) so integer validation and
     * deterministic tests are straightforward.
     */
    private int castMinPowerPermille = 120;

    /** Extra rarity weighting granted by a full-amplitude cast (0..1 contributes linearly). */
    private double castRareBonusMax = 0.80;

    /** Client-side cast landing distance range, echoed in the catalog for previews. */
    private double castMinDistanceMeters = 5.0;
    private double castMaxDistanceMeters = 18.0;

    // --- V0.4 PK arena ---------------------------------------------------

    /** Length of the scored window of a PK match. */
    private long pkDurationMs = 30000;

    /** Short "3, 2, 1" countdown before the scored window opens. */
    private long pkCountdownMs = 3000;

    /** PK uses a faster bite so a 30 second match still produces fish. */
    private long pkBiteMinMs = 450;
    private long pkBiteMaxMs = 1100;

    // --- V1.0 Netty PK transport -----------------------------------------

    /** Port of the dedicated Netty endpoint used by the multiplayer PK arena. */
    private int nettyPort = 9001;

    /** Keep the Netty acceptor off in unit tests that only exercise HTTP/WS. */
    private boolean nettyEnabled = true;

    public int getNettyPort() {
        return nettyPort;
    }

    public void setNettyPort(int nettyPort) {
        this.nettyPort = nettyPort;
    }

    public boolean isNettyEnabled() {
        return nettyEnabled;
    }

    public void setNettyEnabled(boolean nettyEnabled) {
        this.nettyEnabled = nettyEnabled;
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

    public int getCastMinPowerPermille() {
        return castMinPowerPermille;
    }

    public void setCastMinPowerPermille(int castMinPowerPermille) {
        this.castMinPowerPermille = castMinPowerPermille;
    }

    public double getCastRareBonusMax() {
        return castRareBonusMax;
    }

    public void setCastRareBonusMax(double castRareBonusMax) {
        this.castRareBonusMax = castRareBonusMax;
    }

    public double getCastMinDistanceMeters() {
        return castMinDistanceMeters;
    }

    public void setCastMinDistanceMeters(double castMinDistanceMeters) {
        this.castMinDistanceMeters = castMinDistanceMeters;
    }

    public double getCastMaxDistanceMeters() {
        return castMaxDistanceMeters;
    }

    public void setCastMaxDistanceMeters(double castMaxDistanceMeters) {
        this.castMaxDistanceMeters = castMaxDistanceMeters;
    }

    public long getPkDurationMs() {
        return pkDurationMs;
    }

    public void setPkDurationMs(long pkDurationMs) {
        this.pkDurationMs = pkDurationMs;
    }

    public long getPkCountdownMs() {
        return pkCountdownMs;
    }

    public void setPkCountdownMs(long pkCountdownMs) {
        this.pkCountdownMs = pkCountdownMs;
    }

    public long getPkBiteMinMs() {
        return pkBiteMinMs;
    }

    public void setPkBiteMinMs(long pkBiteMinMs) {
        this.pkBiteMinMs = pkBiteMinMs;
    }

    public long getPkBiteMaxMs() {
        return pkBiteMaxMs;
    }

    public void setPkBiteMaxMs(long pkBiteMaxMs) {
        this.pkBiteMaxMs = pkBiteMaxMs;
    }
}
