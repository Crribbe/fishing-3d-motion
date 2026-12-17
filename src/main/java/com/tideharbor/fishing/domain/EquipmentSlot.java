package com.tideharbor.fishing.domain;

public enum EquipmentSlot {
    ROD("鱼竿"),
    LINE("鱼线"),
    BAIT("鱼饵");

    private final String label;

    EquipmentSlot(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}

