package com.tideharbor.fishing.domain;

public record RarityInfo(
        Rarity id,
        String label,
        String color,
        double baseWeight
) {
    public static RarityInfo from(Rarity rarity) {
        return new RarityInfo(rarity, rarity.label(), rarity.color(), rarity.baseWeight());
    }
}
