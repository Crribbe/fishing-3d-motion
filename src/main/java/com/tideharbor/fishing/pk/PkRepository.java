package com.tideharbor.fishing.pk;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

/**
 * Persistence for PK matches. A match row is written when the countdown starts (so a
 * crash leaves a RUNNING row instead of losing the game) and finalised on settlement.
 */
@Repository
public class PkRepository {

    private final JdbcTemplate jdbc;

    public PkRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long createMatch(String code, PkMode mode, long startedAtMs, long durationMs) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var statement = connection.prepareStatement("""
                    INSERT INTO pk_match (room_code, mode, status, started_at, duration_ms)
                    VALUES (?, ?, 'RUNNING', ?, ?)
                    """, new String[] { "id" });
            statement.setString(1, code);
            statement.setString(2, mode.name());
            statement.setTimestamp(3, Timestamp.from(Instant.ofEpochMilli(startedAtMs)));
            statement.setInt(4, (int) durationMs);
            return statement;
        }, keys);
        Number id = keys.getKey();
        if (id == null) {
            throw new IllegalStateException("pk_match insert returned no id");
        }
        return id.longValue();
    }

    public void addParticipant(long matchId, int slot, PkMember member) {
        jdbc.update("""
                INSERT INTO pk_participant (match_id, slot, player_id, display_name, team, is_bot)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                matchId,
                slot,
                member.playerId() > 0 ? member.playerId() : null,
                member.name(),
                member.team() == null ? "A" : member.team().letter(),
                member.bot());
    }

    public void finishMatch(long matchId, PkRoom room, long endedAtMs) {
        int scoreA = room.score(PkTeam.A);
        int scoreB = room.score(PkTeam.B);
        PkTeam winner = room.winner();
        jdbc.update("""
                UPDATE pk_match
                   SET status = 'FINISHED', ended_at = ?, score_a = ?, score_b = ?, winner = ?
                 WHERE id = ?
                """,
                Timestamp.from(Instant.ofEpochMilli(endedAtMs)),
                scoreA,
                scoreB,
                winner == null ? null : winner.letter(),
                matchId);
        int slot = 0;
        for (PkMember member : room.memberList()) {
            jdbc.update("""
                    UPDATE pk_participant
                       SET catches = ?, total_value = ?, best_value = ?, disconnected = ?
                     WHERE match_id = ? AND slot = ?
                    """,
                    member.catches(),
                    member.totalValue(),
                    member.bestValue(),
                    !member.connected(),
                    matchId,
                    slot);
            slot += 1;
        }
    }

    public List<Map<String, Object>> recentMatches(int limit) {
        int bounded = Math.max(1, Math.min(50, limit));
        List<Map<String, Object>> matches = jdbc.query("""
                SELECT id, room_code, mode, started_at, ended_at, duration_ms, score_a, score_b, winner
                  FROM pk_match
                 WHERE status = 'FINISHED'
                 ORDER BY id DESC
                 LIMIT ?
                """, (rs, rowNum) -> {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("matchId", rs.getLong("id"));
            row.put("code", rs.getString("room_code"));
            row.put("mode", rs.getString("mode"));
            row.put("startedAtMs", rs.getTimestamp("started_at").toInstant().toEpochMilli());
            Timestamp ended = rs.getTimestamp("ended_at");
            row.put("endedAtMs", ended == null ? null : ended.toInstant().toEpochMilli());
            row.put("durationMs", rs.getInt("duration_ms"));
            row.put("scoreA", rs.getInt("score_a"));
            row.put("scoreB", rs.getInt("score_b"));
            row.put("winner", rs.getString("winner"));
            row.put("players", new ArrayList<Map<String, Object>>());
            return row;
        }, bounded);
        if (matches.isEmpty()) {
            return matches;
        }
        List<Long> ids = matches.stream().map(row -> ((Number) row.get("matchId")).longValue()).toList();
        Map<Long, List<Map<String, Object>>> byMatch = new LinkedHashMap<>();
        queryParticipants(ids, byMatch);
        for (Map<String, Object> match : matches) {
            long id = ((Number) match.get("matchId")).longValue();
            match.put("players", byMatch.getOrDefault(id, Collections.emptyList()));
        }
        return matches;
    }

    private void queryParticipants(Collection<Long> matchIds, Map<Long, List<Map<String, Object>>> target) {
        String placeholders = String.join(",", Collections.nCopies(matchIds.size(), "?"));
        jdbc.query("""
                SELECT match_id, player_id, display_name, team, is_bot, catches, total_value, best_value, disconnected
                  FROM pk_participant
                 WHERE match_id IN (%s)
                 ORDER BY match_id DESC, slot ASC
                """.formatted(placeholders),
                (RowCallbackHandler) rs -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    long matchId = rs.getLong("match_id");
                    row.put("name", rs.getString("display_name"));
                    row.put("playerId", rs.getObject("player_id"));
                    row.put("team", rs.getString("team"));
                    row.put("bot", rs.getBoolean("is_bot"));
                    row.put("catches", rs.getInt("catches"));
                    row.put("value", rs.getInt("total_value"));
                    row.put("bestValue", rs.getInt("best_value"));
                    row.put("disconnected", rs.getBoolean("disconnected"));
                    target.computeIfAbsent(matchId, key -> new ArrayList<>()).add(row);
                },
                matchIds.toArray());
    }

    /** Win/loss/draw counters plus the total value a player has scored in PK matches. */
    public Map<String, Object> stats(long playerId) {
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("matches", 0);
        stats.put("wins", 0);
        stats.put("losses", 0);
        stats.put("draws", 0);
        stats.put("totalValue", 0);
        stats.put("bestValue", 0);
        RowCallbackHandler totals = rs -> {
            stats.put("matches", ((Number) stats.get("matches")).intValue() + 1);
            stats.put("totalValue", ((Number) stats.get("totalValue")).intValue() + rs.getInt("total_value"));
            stats.put("bestValue", Math.max(((Number) stats.get("bestValue")).intValue(), rs.getInt("best_value")));
        };
        jdbc.query("""
                SELECT m.winner, p.total_value, p.best_value
                  FROM pk_participant p
                  JOIN pk_match m ON m.id = p.match_id
                 WHERE p.player_id = ? AND m.status = 'FINISHED'
                """, totals, playerId);
        RowCallbackHandler record = rs -> {
            String winner = rs.getString("winner");
            if (winner == null) {
                stats.put("draws", ((Number) stats.get("draws")).intValue() + 1);
            } else if (winner.equals(rs.getString("team"))) {
                stats.put("wins", ((Number) stats.get("wins")).intValue() + 1);
            } else {
                stats.put("losses", ((Number) stats.get("losses")).intValue() + 1);
            }
        };
        jdbc.query("""
                SELECT m.winner, p.team
                  FROM pk_participant p
                  JOIN pk_match m ON m.id = p.match_id
                 WHERE p.player_id = ? AND m.status = 'FINISHED'
                """, record, playerId);
        return stats;
    }
}
