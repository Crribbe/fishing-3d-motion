package com.tideharbor.fishing.domain;

/**
 * Server-side tug-of-war. Holding "reel" raises both progress and tension; releasing
 * lowers tension and slowly gives back progress. All durations are computed from the
 * supplied server timestamps, never from client-supplied values.
 */
public final class Fight {

    private static final double SUB_STEP_SECONDS = 0.02;

    private final HookedFish fish;
    private final LoadoutStats loadout;
    private final FightRules rules;
    private final long startedAtMs;

    private long lastUpdatedAtMs;
    private double progress;
    private double tension;
    private boolean reeling;
    private FightResult result = FightResult.ONGOING;

    public Fight(HookedFish fish, LoadoutStats loadout, FightRules rules, long startedAtMs) {
        this.fish = fish;
        this.loadout = loadout;
        this.rules = rules;
        this.startedAtMs = startedAtMs;
        this.lastUpdatedAtMs = startedAtMs;
        this.tension = clamp(rules.tensionStart(), 0.0, 100.0);
    }

    public void update(long nowMs) {
        if (result != FightResult.ONGOING) {
            lastUpdatedAtMs = Math.max(lastUpdatedAtMs, nowMs);
            return;
        }
        if (nowMs <= lastUpdatedAtMs) {
            return;
        }

        double seconds = (nowMs - lastUpdatedAtMs) / 1000.0;
        long deadlineMs = startedAtMs + rules.timeoutMs();
        double untilDeadline = Math.max(0.0, (deadlineMs - lastUpdatedAtMs) / 1000.0);
        boolean reachedDeadline = nowMs >= deadlineMs;
        double effectiveSeconds = Math.min(seconds, untilDeadline);
        double remaining = effectiveSeconds;
        double stability = clamp(loadout.stability(), 0.0, 0.85);

        while (remaining > 1e-9 && result == FightResult.ONGOING) {
            double step = Math.min(remaining, SUB_STEP_SECONDS);
            if (reeling) {
                progress = clamp(progress + rules.progressPerSecond() * Math.max(0.1, loadout.power()) * step, 0.0, 100.0);
                double gain = rules.tensionGainPerSecond() * Math.max(0.1, fish.difficulty())
                        * (1.0 - stability) * step;
                tension = clamp(tension + gain, 0.0, 100.0);
            } else {
                progress = clamp(progress - rules.slackDecayPerSecond() * step, 0.0, 100.0);
                tension = clamp(tension - rules.tensionRecoveryPerSecond() * step, 0.0, 100.0);
            }
            remaining -= step;

            if (tension >= 100.0) {
                result = FightResult.BROKE_LINE;
            } else if (progress >= 100.0) {
                result = FightResult.CAUGHT;
            }
        }

        lastUpdatedAtMs = nowMs;
        if (result == FightResult.ONGOING && reachedDeadline) {
            result = FightResult.TIMEOUT;
        }
        if (result != FightResult.ONGOING) {
            reeling = false;
        }
    }

    /**
     * Changes the held/released input. The elapsed time since the previous command is
     * credited to the old input state before switching, so network latency cannot be
     * used to skip tension.
     */
    public void setReeling(boolean nextReeling, long nowMs) {
        update(nowMs);
        if (result == FightResult.ONGOING) {
            reeling = nextReeling;
        } else {
            reeling = false;
        }
    }

    public double progress() {
        return progress;
    }

    public double tension() {
        return tension;
    }

    public boolean reeling() {
        return reeling && result == FightResult.ONGOING;
    }

    public FightResult result() {
        return result;
    }

    public HookedFish fish() {
        return fish;
    }

    private static double clamp(double value, double min, double max) {
        return Math.max(min, Math.min(max, value));
    }
}
