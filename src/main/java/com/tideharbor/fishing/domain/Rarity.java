package com.tideharbor.fishing.domain;

public enum Rarity {
    COMMON("普通", "#a9c2cd", 66.0, 8),
    UNCOMMON("精良", "#51d2ad", 24.0, 12),
    RARE("稀有", "#58a8ff", 8.0, 20),
    EPIC("史诗", "#c085ff", 1.8, 36),
    LEGENDARY("传说", "#ffc659", 0.2, 60);

    private final String label;
    private final String color;
    private final double baseWeight;
    private final int tideEnergy;

    Rarity(String label, String color, double baseWeight, int tideEnergy) {
        this.label = label;
        this.color = color;
        this.baseWeight = baseWeight;
        this.tideEnergy = tideEnergy;
    }

    public String label() {
        return label;
    }

    public String color() {
        return color;
    }

    public double baseWeight() {
        return baseWeight;
    }

    public int tideEnergy() {
        return tideEnergy;
    }
}

