package com.tideharbor.fishing.domain;

import com.tideharbor.fishing.config.FishingProperties;

/**
 * Immutable numeric rules for the reel minigame, captured when a fight starts.
 */
public record FightRules(
        double progressPerSecond,
        double slackDecayPerSecond,
        double tensionStart,
        double tensionGainPerSecond,
        double tensionRecoveryPerSecond,
        long timeoutMs
) {
    public static FightRules from(FishingProperties properties) {
        return new FightRules(
                properties.getReelProgressBase(),
                properties.getReelSlackDecay(),
                properties.getTensionStart(),
                properties.getTensionGainBase(),
                properties.getTensionRecovery(),
                properties.getFightTimeoutMs()
        );
    }
}

