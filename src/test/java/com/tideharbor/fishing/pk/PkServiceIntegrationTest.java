package com.tideharbor.fishing.pk;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import com.tideharbor.fishing.GameRuleException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;

/**
 * PK rooms and matches against the real test database. The game loop is replaced by
 * explicit {@code tick(now)} calls so countdown, scoring and settlement are
 * deterministic instead of depending on wall-clock timing.
 */
@SpringBootTest
@ActiveProfiles("test")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class PkServiceIntegrationTest {

    private static final long HOST = 900_001L;
    private static final long GUEST = 900_002L;

    @Autowired
    private PkService pkService;

    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void cleanPkTables() {
        jdbc.update("DELETE FROM pk_participant");
        jdbc.update("DELETE FROM pk_match");
    }

    @Test
    void roomCodeMatchSettlesPersistsAndUpdatesStats() {
        Map<String, Object> room = pkService.createRoom(HOST, "房主", PkMode.SOLO_1V1);
        String code = (String) room.get("code");
        assertThat(code).hasSize(6);

        Map<String, Object> joined = pkService.joinRoom(GUEST, "对手", code);
        assertThat((List<?>) joined.get("members")).hasSize(2);

        // A third player cannot enter a full 1v1 room.
        assertThatThrownBy(() -> pkService.joinRoom(900_003L, "路人", code))
                .isInstanceOf(GameRuleException.class);

        pkService.startRoom(HOST);
        long now = System.currentTimeMillis();
        pkService.tick(now + 10_000); // countdown elapsed, the scored window opens
        assertThat(pkService.inRunningMatch(HOST)).isTrue();

        pkService.recordCatch(HOST, "sardine", 120);
        pkService.recordCatch(GUEST, "mackerel", 45);
        pkService.tick(now + 60_000); // the window closes and the match settles

        assertThat(pkService.inRunningMatch(HOST)).isFalse();
        assertThat(pkService.roomCount()).isZero();

        List<Map<String, Object>> history = pkService.history(5);
        assertThat(history).hasSize(1);
        Map<String, Object> match = history.get(0);
        assertThat(match.get("scoreA")).isEqualTo(120);
        assertThat(match.get("scoreB")).isEqualTo(45);
        assertThat(match.get("winner")).isEqualTo("A");
        assertThat((List<?>) match.get("players")).hasSize(2);

        Map<String, Object> hostStats = pkService.stats(HOST);
        assertThat(hostStats.get("matches")).isEqualTo(1);
        assertThat(hostStats.get("wins")).isEqualTo(1);
        assertThat(hostStats.get("totalValue")).isEqualTo(120);
        assertThat(pkService.stats(GUEST).get("losses")).isEqualTo(1);
    }

    @Test
    void soloHostCanStartTwoVersusTwoAndBotsFillEveryMissingSlot() {
        pkService.createRoom(HOST, "独狼", PkMode.DUO_2V2);
        pkService.startRoom(HOST);
        long now = System.currentTimeMillis();
        pkService.tick(now + 10_000);
        pkService.tick(now + 70_000);

        List<Map<String, Object>> history = pkService.history(1);
        assertThat(history).hasSize(1);
        Map<String, Object> match = history.get(0);
        List<?> players = (List<?>) match.get("players");
        assertThat(players).hasSize(4);
        assertThat(players).filteredOn(row -> Boolean.TRUE.equals(((Map<?, ?>) row).get("bot"))).hasSize(3);
        assertThat(match.get("mode")).isEqualTo("DUO_2V2");
    }
}
