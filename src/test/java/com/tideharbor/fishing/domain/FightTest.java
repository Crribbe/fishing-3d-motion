package com.tideharbor.fishing.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import com.tideharbor.fishing.config.FishingProperties;
import org.junit.jupiter.api.Test;

class FightTest {

    private static final LoadoutStats BASE_LOADOUT = new LoadoutStats(1.0, 0.0, 0.0, 0, 1.0);
    private static final FightRules RULES = new FightRules(20.0, 2.0, 10.0, 30.0, 30.0, 10_000);

    private static HookedFish fish(double difficulty) {
        return new HookedFish("test_fish", "测试鱼", Rarity.COMMON, 1000, 20, difficulty);
    }

    @Test
    void holdingReelRaisesProgressAndTensionThenReleasingRecovers() {
        Fight fight = new Fight(fish(1.0), BASE_LOADOUT, RULES, 0L);
        fight.setReeling(true, 0L);
        fight.update(2_000L);

        assertThat(fight.progress()).isCloseTo(40.0, within(0.001));
        assertThat(fight.tension()).isCloseTo(70.0, within(0.001));
        assertThat(fight.reeling()).isTrue();
        assertThat(fight.result()).isEqualTo(FightResult.ONGOING);

        fight.setReeling(false, 2_000L);
        fight.update(3_000L);
        assertThat(fight.progress()).isCloseTo(38.0, within(0.001));
        assertThat(fight.tension()).isCloseTo(40.0, within(0.001));
        assertThat(fight.reeling()).isFalse();
    }

    @Test
    void progressReachingOneHundredCatchesTheFish() {
        FightRules catchable = new FightRules(60.0, 2.0, 10.0, 20.0, 30.0, 10_000);
        Fight fight = new Fight(fish(1.0), BASE_LOADOUT, catchable, 0L);
        fight.setReeling(true, 0L);
        fight.update(1_700L);

        assertThat(fight.progress()).isCloseTo(100.0, within(0.001));
        assertThat(fight.tension()).isCloseTo(43.6, within(0.001));
        assertThat(fight.result()).isEqualTo(FightResult.CAUGHT);
        assertThat(fight.reeling()).isFalse();
    }

    @Test
    void lineBreaksWhenTensionReachesOneHundredFirst() {
        FightRules brittle = new FightRules(10.0, 2.0, 10.0, 50.0, 30.0, 10_000);
        Fight fight = new Fight(fish(1.0), BASE_LOADOUT, brittle, 0L);
        fight.setReeling(true, 0L);
        fight.update(2_000L);

        assertThat(fight.result()).isEqualTo(FightResult.BROKE_LINE);
        assertThat(fight.tension()).isCloseTo(100.0, within(0.001));
        assertThat(fight.progress()).isLessThan(30.0);
    }

    @Test
    void fightTimesOutWhenThePlayerNeverReels() {
        FightRules shortFight = new FightRules(20.0, 2.0, 10.0, 30.0, 30.0, 1_000);
        Fight fight = new Fight(fish(1.0), BASE_LOADOUT, shortFight, 100L);
        fight.update(1_099L);
        assertThat(fight.result()).isEqualTo(FightResult.ONGOING);
        fight.update(1_101L);
        assertThat(fight.result()).isEqualTo(FightResult.TIMEOUT);
        assertThat(fight.progress()).isZero();
    }

    @Test
    void rodPowerAndLineStabilityModifyTheSameFight() {
        LoadoutStats upgraded = new LoadoutStats(1.5, 0.0, 0.2, 0, 1.0);
        Fight fight = new Fight(fish(1.2), upgraded, RULES, 0L);
        fight.setReeling(true, 0L);
        fight.update(1_000L);

        assertThat(fight.progress()).isCloseTo(30.0, within(0.001));
        assertThat(fight.tension()).isCloseTo(38.8, within(0.001));
    }

    @Test
    void inputAfterTheResultCannotChangeOutcome() {
        FightRules catchable = new FightRules(60.0, 2.0, 10.0, 20.0, 30.0, 10_000);
        Fight fight = new Fight(fish(1.0), BASE_LOADOUT, catchable, 0L);
        fight.setReeling(true, 0L);
        fight.update(2_000L);
        assertThat(fight.result()).isEqualTo(FightResult.CAUGHT);

        fight.setReeling(false, 2_000L);
        fight.update(8_000L);
        assertThat(fight.result()).isEqualTo(FightResult.CAUGHT);
        assertThat(fight.reeling()).isFalse();
        assertThat(fight.progress()).isCloseTo(100.0, within(0.001));
    }

    @Test
    void holdingForeverWithStarterGearBreaksTheLineOnEvenTheEasiestFish() {
        // Guards the default balance: without any release, tension must reach 100
        // before progress reaches 100 for the lightest possible fish in the catalog.
        FightRules defaults = FightRules.from(new FishingProperties());
        LoadoutStats starter = Catalog.loadout("rod_bamboo", "line_hemp", "bait_dough");
        HookedFish lightestPossible = new HookedFish("crucian", "银鳞小鲫", Rarity.COMMON, 180, 6, 0.55 * 0.92);
        Fight fight = new Fight(lightestPossible, starter, defaults, 0L);
        fight.setReeling(true, 0L);
        fight.update(20_000L);

        assertThat(fight.result()).isEqualTo(FightResult.BROKE_LINE);
        assertThat(fight.progress()).isLessThan(100.0);
    }
}
