package com.tideharbor.fishing.domain;

public record ItemDef(
        String id,
        String name,
        EquipmentSlot slot,
        Rarity rarity,
        int price,
        double power,
        double luck,
        double stability,
        int strikeBonusMs,
        double biteSpeed,
        boolean starter,
        String description
) {
}

