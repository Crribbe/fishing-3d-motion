package com.tideharbor.fishing.domain;

import java.util.ArrayList;
import java.util.List;
import java.util.random.RandomGenerator;

/**
 * Produces the fish for one cast. Pure and deterministic for a supplied RNG, which
 * makes rarity/weight/reward rules easy to test without touching the network or DB.
 */
public final class FishGenerator {

    public HookedFish roll(SpotDef spot, double luck, double rareBonus, RandomGenerator rng) {
        List<Rarity> available = new ArrayList<>();
        double[] weights = new double[Rarity.values().length];
        double total = 0.0;
        for (Rarity rarity : Rarity.values()) {
            boolean present = spot.fish().stream().anyMatch(fish -> fish.rarity() == rarity);
            if (!present) {
                continue;
            }
            available.add(rarity);
            double multiplier = 1.0 + (Math.max(0.0, luck) * 0.9 + Math.max(0.0, rareBonus)) * rarity.ordinal();
            weights[rarity.ordinal()] = rarity.baseWeight() * multiplier;
            total += weights[rarity.ordinal()];
        }

        double ticket = rng.nextDouble() * total;
        Rarity chosen = available.get(available.size() - 1);
        double cursor = 0.0;
        for (Rarity rarity : available) {
            cursor += weights[rarity.ordinal()];
            if (ticket < cursor) {
                chosen = rarity;
                break;
            }
        }

        List<FishDef> candidates = new ArrayList<>();
        for (FishDef fish : spot.fish()) {
            if (fish.rarity() == chosen) {
                candidates.add(fish);
            }
        }
        FishDef species = candidates.get(rng.nextInt(candidates.size()));
        int span = species.maxWeightG() - species.minWeightG();
        int grams = species.minWeightG() + (span > 0 ? rng.nextInt(span + 1) : 0);
        double weightFraction = span == 0 ? 0.5 : (double) (grams - species.minWeightG()) / span;
        int value = Math.max(1, (int) Math.round(species.basePrice() * (0.65 + 0.60 * weightFraction)));
        double difficulty = species.difficulty() * (0.92 + 0.16 * weightFraction);
        return new HookedFish(species.id(), species.name(), species.rarity(), grams, value, difficulty);
    }
}
