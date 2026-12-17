package com.tideharbor.fishing.domain;

import java.util.List;

public record CatalogData(
        List<SpotDef> spots,
        List<ItemDef> items,
        List<RarityInfo> rarities,
        long strikeWindowBaseMs,
        int castMinPowerPermille,
        double castRareBonusMax,
        double castMinDistanceMeters,
        double castMaxDistanceMeters
) {
}
