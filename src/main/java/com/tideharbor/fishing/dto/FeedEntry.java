package com.tideharbor.fishing.dto;

public record FeedEntry(
        long id,
        long userId,
        String username,
        String fishId,
        String fishName,
        String rarity,
        int weightGrams,
        int valueCoins,
        long caughtAtMs
) {
}

