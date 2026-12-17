package com.tideharbor.fishing.dto;

public record LeaderboardEntryDto(
        int rank,
        long userId,
        String username,
        int totalCatches,
        int biggestWeightG,
        long playTimeSeconds
) {
}

