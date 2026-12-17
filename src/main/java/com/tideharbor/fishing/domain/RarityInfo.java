package com.tideharbor.fishing.domain;

public record RarityInfo(
        Rarity id,
        String label,
        String color,
        double baseWeight,
        int tideEnergy
) {
    public static RarityInfo from(Rarity rarity) {
        return new RarityInfo(rarity, rarity.label(), rarity.color(), rarity.baseWeight(), rarity.tideEnergy());
    }
}

