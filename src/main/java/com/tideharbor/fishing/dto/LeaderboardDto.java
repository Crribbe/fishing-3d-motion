package com.tideharbor.fishing.dto;

import java.util.List;

public record LeaderboardDto(
        List<LeaderboardEntryDto> catches,
        List<LeaderboardEntryDto> biggest,
        List<LeaderboardEntryDto> playTime
) {
}

