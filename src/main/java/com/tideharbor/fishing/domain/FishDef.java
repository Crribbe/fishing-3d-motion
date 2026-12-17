package com.tideharbor.fishing.domain;

public record FishDef(
        String id,
        String name,
        Rarity rarity,
        int minWeightG,
        int maxWeightG,
        int basePrice,
        double difficulty
) {
}

