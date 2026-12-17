package com.tideharbor.fishing.domain;

public record LoadoutStats(
        double power,
        double luck,
        double stability,
        int strikeBonusMs,
        double biteSpeed
) {
    public static LoadoutStats of(ItemDef rod, ItemDef line, ItemDef bait) {
        return new LoadoutStats(
                rod.power(),
                rod.luck() + bait.luck(),
                line.stability(),
                line.strikeBonusMs(),
                bait.biteSpeed()
        );
    }
}

