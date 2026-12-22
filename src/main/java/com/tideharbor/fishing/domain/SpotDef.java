package com.tideharbor.fishing.domain;

import java.util.List;

public record SpotDef(
        String id,
        String name,
        String englishName,
        String tagline,
        String description,
        String accentColor,
        int minCatches,
        double rareBonus,
        List<FishDef> fish
) {
    public SpotDef {
        fish = List.copyOf(fish);
    }
}

