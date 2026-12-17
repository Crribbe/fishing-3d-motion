package com.tideharbor.fishing.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.Set;

import com.tideharbor.fishing.config.FishingProperties;
import org.junit.jupiter.api.Test;

class CatalogTest {

    @Test
    void firstReleaseContainsTheAgreedContent() {
        assertThat(Catalog.spots()).extracting(SpotDef::id)
                .containsExactly("dawn_pier", "coral_bay", "abyss_bay");
        assertThat(Catalog.spots()).extracting(spot -> spot.fish().size())
                .containsExactly(6, 6, 5);
        assertThat(Catalog.items()).hasSize(9);
        assertThat(Catalog.itemsFor(EquipmentSlot.ROD)).hasSize(3);
        assertThat(Catalog.itemsFor(EquipmentSlot.LINE)).hasSize(3);
        assertThat(Catalog.itemsFor(EquipmentSlot.BAIT)).hasSize(3);
        for (EquipmentSlot slot : EquipmentSlot.values()) {
            assertThat(Catalog.itemsFor(slot).stream().filter(ItemDef::starter).count()).isEqualTo(1);
        }
    }

    @Test
    void everySpotHasAllFiveRaritiesAndEveryFishIdIsUnique() {
        Set<String> fishIds = new HashSet<>();
        for (SpotDef spot : Catalog.spots()) {
            assertThat(spot.fish()).extracting(FishDef::rarity)
                    .contains(Rarity.values());
            for (FishDef fish : spot.fish()) {
                assertThat(fishIds.add(fish.id())).as("duplicate fish id %s", fish.id()).isTrue();
            }
        }
        assertThat(fishIds).hasSize(17);
    }

    @Test
    void startingLoadoutIsValidAndHasNoBonuses() {
        LoadoutStats loadout = Catalog.loadout("rod_bamboo", "line_hemp", "bait_dough");
        assertThat(loadout).isEqualTo(new LoadoutStats(1.0, 0.0, 0.0, 0, 1.0));
        assertThat(Catalog.requireSpot("dawn_pier").minCatches()).isZero();
        assertThat(Catalog.requireSpot("coral_bay").minCatches()).isEqualTo(5);
        assertThat(Catalog.requireSpot("abyss_bay").minCatches()).isEqualTo(15);
    }

    @Test
    void catalogExposesTheFirstPersonCastAndSinglePlayerRules() {
        FishingProperties properties = new FishingProperties();
        CatalogData data = Catalog.data(properties);
        assertThat(data.strikeWindowBaseMs()).isEqualTo(1700);
        assertThat(data.castMinPowerPermille()).isEqualTo(120);
        assertThat(data.castRareBonusMax()).isEqualTo(0.80);
        assertThat(data.castMinDistanceMeters()).isEqualTo(5.0);
        assertThat(data.castMaxDistanceMeters()).isEqualTo(18.0);
        assertThat(data.spots()).hasSize(3);
        assertThat(data.items()).hasSize(9);
    }
}
