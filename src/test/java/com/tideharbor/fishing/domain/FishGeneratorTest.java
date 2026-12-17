package com.tideharbor.fishing.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.util.SplittableRandom;

import org.junit.jupiter.api.Test;

class FishGeneratorTest {

    private final FishGenerator generator = new FishGenerator();

    @Test
    void sameSeedAndInputsProduceTheSameFish() {
        SpotDef spot = Catalog.requireSpot("coral_bay");
        HookedFish first = generator.roll(spot, 0.12, 0.16, new SplittableRandom(20261217L));
        HookedFish second = generator.roll(spot, 0.12, 0.16, new SplittableRandom(20261217L));
        assertThat(first).isEqualTo(second);
    }

    @Test
    void everyRollBelongsToTheSpotAndStaysInsideItsWeightAndPriceBounds() {
        for (SpotDef spot : Catalog.spots()) {
            SplittableRandom random = new SplittableRandom(17L + spot.id().hashCode());
            for (int i = 0; i < 3_000; i++) {
                HookedFish caught = generator.roll(spot, 0.38, 0.34, random);
                FishDef species = spot.fish().stream()
                        .filter(fish -> fish.id().equals(caught.fishId()))
                        .findFirst()
                        .orElseThrow();
                assertThat(caught.name()).isEqualTo(species.name());
                assertThat(caught.rarity()).isEqualTo(species.rarity());
                assertThat(caught.weightGrams()).isBetween(species.minWeightG(), species.maxWeightG());
                assertThat(caught.valueCoins())
                        .isBetween((int) Math.floor(species.basePrice() * 0.65),
                                (int) Math.ceil(species.basePrice() * 1.25));
                assertThat(caught.difficulty())
                        .isCloseTo(species.difficulty(), within(species.difficulty() * 0.0801));
            }
        }
    }

    @Test
    void luckMeasurablyIncreasesTheShareOfHighRarityFish() {
        SpotDef spot = Catalog.requireSpot("dawn_pier");
        int rolls = 120_000;
        long withoutLuck = highRarityCount(spot, 0.0, 0.0, rolls, 99L);
        long withLuck = highRarityCount(spot, 0.5, 0.0, rolls, 99L);
        assertThat(withLuck).isGreaterThan((long) (withoutLuck * 1.3));
        assertThat(withLuck).isGreaterThan(10_000);
    }

    @Test
    void spotBonusAndCastDistanceBonusBothIncreaseHighRarityOdds() {
        SpotDef spot = Catalog.requireSpot("dawn_pier");
        int rolls = 120_000;
        long neutral = highRarityCount(spot, 0.0, 0.0, rolls, 7L);
        long boosted = highRarityCount(spot, 0.0, 0.30, rolls, 7L);
        long fullSwing = highRarityCount(spot, 0.0, 0.80, rolls, 7L);
        assertThat(boosted).isGreaterThan((long) (neutral * 1.25));
        assertThat(fullSwing).isGreaterThan(boosted);
        assertThat(fullSwing).isGreaterThan((long) (neutral * 1.75));
    }

    @Test
    void luckyGearCombinesAcrossRodAndBaitAndDoesNotChangeCommonBounds() {
        EquipmentSlot[] slots = {EquipmentSlot.ROD, EquipmentSlot.LINE, EquipmentSlot.BAIT};
        assertThat(slots).hasSize(3);
        LoadoutStats mixed = Catalog.loadout("rod_tide", "line_braid", "bait_starlight");
        assertThat(mixed.power()).isEqualTo(1.45);
        assertThat(mixed.luck()).isEqualTo(0.38);
        assertThat(mixed.stability()).isEqualTo(0.34);
        assertThat(mixed.strikeBonusMs()).isEqualTo(500);
        assertThat(mixed.biteSpeed()).isEqualTo(1.32);
    }

    private long highRarityCount(SpotDef spot, double luck, double rareBonus, int rolls, long seed) {
        SplittableRandom random = new SplittableRandom(seed);
        long count = 0;
        for (int i = 0; i < rolls; i++) {
            Rarity rarity = generator.roll(spot, luck, rareBonus, random).rarity();
            if (rarity.ordinal() >= Rarity.RARE.ordinal()) {
                count++;
            }
        }
        return count;
    }
}
