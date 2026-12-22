package com.tideharbor.fishing.dto;

/**
 * Public progress snapshot shown in the asynchronous angler directory. It contains
 * no credentials, tokens, coin balance or real-time presence state.
 */
public record AnglerSummaryDto(
        long userId,
        String username,
        int level,
        long playTimeSeconds,
        int totalCatches,
        int biggestWeightG,
        int discoveredFish,
        int unlockedSpots,
        String rodId,
        String lineId,
        String baitId
) {
}

