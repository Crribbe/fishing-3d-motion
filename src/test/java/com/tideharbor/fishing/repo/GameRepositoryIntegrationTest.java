package com.tideharbor.fishing.repo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import com.tideharbor.fishing.ApiException;
import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.domain.HookedFish;
import com.tideharbor.fishing.domain.Rarity;
import com.tideharbor.fishing.dto.AnglerDirectoryDto;
import com.tideharbor.fishing.dto.AnglerSummaryDto;
import com.tideharbor.fishing.dto.CatchSettlement;
import com.tideharbor.fishing.dto.PlayerDto;
import com.tideharbor.fishing.service.AuthService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest
@ActiveProfiles("test")
class GameRepositoryIntegrationTest {

    @Autowired
    private GameRepository repository;

    @Autowired
    private AuthService authService;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @BeforeEach
    void cleanGameData() {
        // FK-safe order; catalog rows are code-owned and stay in place.
        jdbc.update("DELETE FROM catches");
        jdbc.update("DELETE FROM play_sessions");
        jdbc.update("DELETE FROM auth_sessions");
        jdbc.update("DELETE FROM user_equipment");
        jdbc.update("DELETE FROM user_items");
        jdbc.update("DELETE FROM users");
    }

    @Test
    void registrationStoresHashedPasswordHashedTokenAndStarterKit() {
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM items", Integer.class)).isEqualTo(9);

        String password = "TideHarbor!2026";
        AuthService.AuthResult result = authService.register("潮汐测试员", password);

        assertThat(result.token()).hasSizeGreaterThanOrEqualTo(40).doesNotContain("=");
        assertThat(result.player().username()).isEqualTo("潮汐测试员");
        assertThat(result.player().coins()).isEqualTo(500);
        assertThat(result.player().totalCatches()).isZero();
        assertThat(result.player().biggestWeightG()).isZero();
        assertThat(result.player().playTimeSeconds()).isZero();
        assertThat(result.player().equipment())
                .isEqualTo(new com.tideharbor.fishing.dto.EquipmentDto("rod_bamboo", "line_hemp", "bait_dough"));
        assertThat(result.player().inventory()).containsExactly("rod_bamboo", "line_hemp", "bait_dough");
        assertThat(result.player().loadout()).isEqualTo(new com.tideharbor.fishing.domain.LoadoutStats(1.0, 0.0, 0.0, 0, 1.0));

        Map<String, Object> userRow = jdbc.queryForMap(
                "SELECT id, password_hash FROM users WHERE username = ?", "潮汐测试员");
        String persistedHash = (String) userRow.get("password_hash");
        assertThat(persistedHash).isNotEqualTo(password).startsWith("$2");
        assertThat(passwordEncoder.matches(password, persistedHash)).isTrue();

        List<String> tokenHashes = jdbc.queryForList("SELECT token_hash FROM auth_sessions", String.class);
        assertThat(tokenHashes).hasSize(1);
        assertThat(tokenHashes.get(0)).isEqualTo(AuthService.hashToken(result.token()));
        assertThat(tokenHashes.get(0)).isNotEqualTo(result.token());

        long userId = ((Number) userRow.get("id")).longValue();
        assertThat(authService.authenticate(result.token())).contains(userId);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM user_items WHERE user_id = ?", Integer.class, userId))
                .isEqualTo(3);

        authService.logout(result.token());
        assertThat(authService.authenticate(result.token())).isEmpty();
        authService.logout(result.token()); // Revoking twice stays harmless.

        AuthService.AuthResult loggedIn = authService.login("潮汐测试员", password);
        assertThat(authService.authenticate(loggedIn.token())).contains(userId);
        assertThat(loggedIn.token()).isNotEqualTo(result.token());

        assertThatThrownBy(() -> authService.login("潮汐测试员", "WrongPassword!"))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).status()).isEqualTo(HttpStatus.UNAUTHORIZED));
        assertThatThrownBy(() -> authService.register("潮汐测试员", "AnotherPass!1"))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).status()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void registrationValidatesUsernameAndPassword() {
        assertThatThrownBy(() -> authService.register("ab", "Password!1"))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).code()).isEqualTo("INVALID_USERNAME"));
        assertThatThrownBy(() -> authService.register("bad name!", "Password!1"))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).code()).isEqualTo("INVALID_USERNAME"));
        assertThatThrownBy(() -> authService.register("valid_name", "short"))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).code()).isEqualTo("INVALID_PASSWORD"));
        assertThatThrownBy(() -> authService.register("valid_name", "密".repeat(30)))
                .isInstanceOf(ApiException.class)
                .satisfies(error -> assertThat(((ApiException) error).code()).isEqualTo("INVALID_PASSWORD"));
    }

    @Test
    void purchasesEquipAndRejectRepeatOrUnaffordableBuys() {
        AuthService.AuthResult account = authService.register("装备测试员", "Password!1");
        long userId = account.player().id();
        long now = 1_000L;

        assertThatThrownBy(() -> repository.purchaseItem(userId, "rod_tide", now))
                .isInstanceOf(GameRuleException.class)
                .satisfies(error -> assertThat(((GameRuleException) error).code()).isEqualTo("NOT_ENOUGH_COINS"));
        assertThat(repository.loadProfile(userId).coins()).isEqualTo(500);

        PlayerDto afterRod = repository.purchaseItem(userId, "rod_carbon", now);
        assertThat(afterRod.coins()).isEqualTo(320);
        assertThat(afterRod.inventory()).contains("rod_carbon");
        assertThat(afterRod.equipment().rodId()).isEqualTo("rod_bamboo");

        assertThatThrownBy(() -> repository.purchaseItem(userId, "rod_carbon", now))
                .isInstanceOf(GameRuleException.class)
                .satisfies(error -> assertThat(((GameRuleException) error).code()).isEqualTo("ALREADY_OWNED"));
        assertThat(repository.loadProfile(userId).coins()).isEqualTo(320);

        assertThatThrownBy(() -> repository.equipItem(userId, "line_nylon", now))
                .isInstanceOf(GameRuleException.class)
                .satisfies(error -> assertThat(((GameRuleException) error).code()).isEqualTo("ITEM_NOT_OWNED"));
        assertThat(repository.loadProfile(userId).lineId()).isEqualTo("line_hemp");

        repository.purchaseItem(userId, "line_nylon", now);
        repository.purchaseItem(userId, "bait_shrimp", now);
        repository.equipItem(userId, "rod_carbon", now);
        repository.equipItem(userId, "line_nylon", now);
        PlayerDto fitted = repository.equipItem(userId, "bait_shrimp", now);

        assertThat(fitted.coins()).isEqualTo(90);
        assertThat(fitted.inventory()).contains("rod_bamboo", "line_hemp", "bait_dough",
                "rod_carbon", "line_nylon", "bait_shrimp");
        assertThat(fitted.equipment())
                .isEqualTo(new com.tideharbor.fishing.dto.EquipmentDto("rod_carbon", "line_nylon", "bait_shrimp"));
        assertThat(fitted.loadout().power()).isEqualTo(1.22);
        assertThat(fitted.loadout().luck()).isCloseTo(0.16, org.assertj.core.data.Offset.offset(0.0001));
        assertThat(fitted.loadout().stability()).isCloseTo(0.18, org.assertj.core.data.Offset.offset(0.0001));
        assertThat(fitted.loadout().strikeBonusMs()).isEqualTo(250);
        assertThat(fitted.loadout().biteSpeed()).isCloseTo(1.18, org.assertj.core.data.Offset.offset(0.0001));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM user_items WHERE user_id = ?", Integer.class, userId))
                .isEqualTo(6);
        assertThat(jdbc.queryForObject(""" 
                SELECT COUNT(*) FROM user_equipment WHERE user_id = ?
                  AND rod_item_id = 'rod_carbon' AND line_item_id = 'line_nylon' AND bait_item_id = 'bait_shrimp'
                """, Integer.class, userId)).isEqualTo(1);
    }

    @Test
    void catchRewardUpdatesWalletStatsHistoryAndAnglerDirectoryAtomically() {
        AuthService.AuthResult first = authService.register("第一钓手", "Password!1");
        AuthService.AuthResult second = authService.register("第二钓手", "Password!1");

        CatchSettlement best = repository.recordCatch(first.player().id(), "dawn_pier",
                new HookedFish("crucian", "银鳞小鲫", Rarity.COMMON, 800, 12, 0.6), 10_000L);
        assertThat(best.personalBest()).isTrue();
        assertThat(best.player().coins()).isEqualTo(512);
        assertThat(best.player().totalCatches()).isEqualTo(1);
        assertThat(best.player().biggestWeightG()).isEqualTo(800);

        CatchSettlement smaller = repository.recordCatch(first.player().id(), "dawn_pier",
                new HookedFish("crucian", "银鳞小鲫", Rarity.COMMON, 300, 8, 0.55), 11_000L);
        assertThat(smaller.personalBest()).isFalse();
        assertThat(smaller.player().coins()).isEqualTo(520);
        assertThat(smaller.player().totalCatches()).isEqualTo(2);
        assertThat(smaller.player().biggestWeightG()).isEqualTo(800);

        repository.recordCatch(second.player().id(), "coral_bay",
                new HookedFish("sunset_angel", "霞光神仙鱼", Rarity.RARE, 2000, 108, 1.05), 12_000L);

        Map<String, Object> catchRow = jdbc.queryForMap(
                "SELECT spot_id, fish_id, fish_name, rarity, weight_g, value_coins FROM catches WHERE user_id = ? ORDER BY id LIMIT 1",
                first.player().id());
        assertThat(catchRow.get("spot_id")).isEqualTo("dawn_pier");
        assertThat(catchRow.get("fish_name")).isEqualTo("银鳞小鲫");
        assertThat(catchRow.get("rarity")).isEqualTo("COMMON");
        assertThat(((Number) catchRow.get("weight_g")).intValue()).isEqualTo(800);
        assertThat(((Number) catchRow.get("value_coins")).intValue()).isEqualTo(12);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM catches", Integer.class)).isEqualTo(3);

        AnglerDirectoryDto directory = repository.anglerDirectory(10);
        assertThat(directory.totalAnglers()).isEqualTo(2);
        assertThat(directory.anglers()).extracting(AnglerSummaryDto::username)
                .containsExactly("第一钓手", "第二钓手");
        AnglerSummaryDto firstAngler = directory.anglers().get(0);
        assertThat(firstAngler.totalCatches()).isEqualTo(2);
        assertThat(firstAngler.biggestWeightG()).isEqualTo(800);
        assertThat(firstAngler.playTimeSeconds()).isZero();
        assertThat(firstAngler.discoveredFish()).isEqualTo(1);
        assertThat(firstAngler.unlockedSpots()).isEqualTo(1);
        assertThat(firstAngler.level()).isEqualTo(1);
        assertThat(firstAngler.rodId()).isEqualTo("rod_bamboo");
        assertThat(directory.anglers().get(1).username()).isEqualTo("第二钓手");
        assertThat(directory.anglers().get(1).biggestWeightG()).isEqualTo(2000);
        assertThat(directory.anglers().get(1).discoveredFish()).isEqualTo(1);
    }

    @Test
    void anglerDirectoryReportsLevelCollectionSpotsEquipmentAndLimit() {
        AuthService.AuthResult veteran = authService.register("进阶渔夫", "Password!1");
        AuthService.AuthResult rookie = authService.register("新来的渔夫", "Password!1");
        long userId = veteran.player().id();
        repository.purchaseItem(userId, "bait_shrimp", 2L);
        repository.equipItem(userId, "bait_shrimp", 3L);

        HookedFish[] fiveFish = {
                new HookedFish("crucian", "银鳞小鲫", Rarity.COMMON, 300, 8, 0.55),
                new HookedFish("green_bass", "青尾鲈", Rarity.COMMON, 700, 14, 0.7),
                new HookedFish("orange_carp", "橙鳍鲤", Rarity.UNCOMMON, 1500, 30, 0.82),
                new HookedFish("moon_eel", "月光鳗", Rarity.RARE, 2500, 84, 1.02),
                new HookedFish("amber_koi", "琥珀锦鲤", Rarity.EPIC, 6000, 180, 1.2)
        };
        for (int i = 0; i < fiveFish.length; i++) {
            repository.recordCatch(userId, "dawn_pier", fiveFish[i], 100L + i);
        }

        AnglerDirectoryDto directory = repository.anglerDirectory(10);
        assertThat(directory.totalAnglers()).isEqualTo(2);
        AnglerSummaryDto pro = directory.anglers().get(0);
        assertThat(pro.username()).isEqualTo("进阶渔夫");
        assertThat(pro.level()).isEqualTo(2);
        assertThat(pro.totalCatches()).isEqualTo(5);
        assertThat(pro.discoveredFish()).isEqualTo(5);
        assertThat(pro.unlockedSpots()).isEqualTo(2);
        assertThat(pro.biggestWeightG()).isEqualTo(6000);
        assertThat(pro.playTimeSeconds()).isZero();
        assertThat(pro.baitId()).isEqualTo("bait_shrimp");
        assertThat(pro.rodId()).isEqualTo("rod_bamboo");
        AnglerSummaryDto newcomer = directory.anglers().get(1);
        assertThat(newcomer.username()).isEqualTo("新来的渔夫");
        assertThat(newcomer.level()).isEqualTo(1);
        assertThat(newcomer.totalCatches()).isZero();
        assertThat(newcomer.discoveredFish()).isZero();
        assertThat(newcomer.unlockedSpots()).isEqualTo(1);
        assertThat(newcomer.baitId()).isEqualTo("bait_dough");

        AnglerDirectoryDto limited = repository.anglerDirectory(1);
        assertThat(limited.totalAnglers()).isEqualTo(2);
        assertThat(limited.anglers()).hasSize(1);
        assertThat(limited.anglers().get(0).username()).isEqualTo("进阶渔夫");
    }

    @Test
    void playSessionsAccumulateCheckpointsAndFinalizeIntoUserTotal() {
        AuthService.AuthResult account = authService.register("计时测试员", "Password!1");
        long userId = account.player().id();
        long sessionOne = repository.startPlaySession(userId, 1_000_000L);

        repository.addPlayTime(userId, sessionOne, 7, 1_007_000L);
        repository.addPlayTime(userId, sessionOne, 5, 1_012_000L);
        repository.endPlaySession(userId, sessionOne, 3, 1_015_500L);

        PlayerProfile profile = repository.loadProfile(userId);
        assertThat(profile.playTimeSeconds()).isEqualTo(15);
        Map<String, Object> session = jdbc.queryForMap(
                "SELECT started_at_ms, last_checkpoint_at_ms, ended_at_ms, duration_seconds FROM play_sessions WHERE id = ?",
                sessionOne);
        assertThat(((Number) session.get("duration_seconds")).intValue()).isEqualTo(15);
        assertThat(((Number) session.get("started_at_ms")).longValue()).isEqualTo(1_000_000L);
        assertThat(((Number) session.get("last_checkpoint_at_ms")).longValue()).isEqualTo(1_015_500L);
        assertThat(((Number) session.get("ended_at_ms")).longValue()).isEqualTo(1_015_500L);

        // A finalized session rejects late checkpoints instead of double-counting time.
        assertThatThrownBy(() -> repository.addPlayTime(userId, sessionOne, 2, 1_020_000L))
                .isInstanceOf(IllegalStateException.class);
        assertThat(repository.loadProfile(userId).playTimeSeconds()).isEqualTo(15);

        long sessionTwo = repository.startPlaySession(userId, 2_000_000L);
        repository.endPlaySession(userId, sessionTwo, 4, 2_004_000L);
        assertThat(repository.loadProfile(userId).playTimeSeconds()).isEqualTo(19);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM play_sessions WHERE user_id = ?", Integer.class, userId))
                .isEqualTo(2);

        AnglerDirectoryDto directory = repository.anglerDirectory(10);
        assertThat(directory.anglers()).hasSize(1);
        assertThat(directory.anglers().get(0).username()).isEqualTo("计时测试员");
        assertThat(directory.anglers().get(0).playTimeSeconds()).isEqualTo(19);
    }
}
