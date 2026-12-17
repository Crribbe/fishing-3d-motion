package com.tideharbor.fishing.domain;

public record HookedFish(
        String fishId,
        String name,
        Rarity rarity,
        int weightGrams,
        int valueCoins,
        double difficulty
) {
}

