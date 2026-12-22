package com.tideharbor.fishing.dto;

import java.util.List;

public record AnglerDirectoryDto(
        int totalAnglers,
        List<AnglerSummaryDto> anglers
) {
}

