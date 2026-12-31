package com.tideharbor.fishing.ops;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Read-only aggregates for the operations console. */
@Repository
public class OpsRepository {

    private final JdbcTemplate jdbc;

    public OpsRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long todayStartMs() {
        return LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    public long count(String sql, Object... args) {
        Long value = jdbc.queryForObject(sql, Long.class, args);
        return value == null ? 0 : value;
    }

    public Map<String, Object> catchesToday(long since) {
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT COUNT(*) AS catches, COALESCE(SUM(value_coins), 0) AS coins FROM catches WHERE caught_at_ms >= ?",
                since);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("catches", ((Number) row.get("catches")).longValue());
        payload.put("coins", ((Number) row.get("coins")).longValue());
        return payload;
    }

    public Map<String, Object> ordersToday(long since) {
        Map<String, Object> row = jdbc.queryForMap("""
                SELECT COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS amount
                FROM orders WHERE created_at_ms >= ? AND status IN ('PAID', 'FULFILLED')
                """, since);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("orders", ((Number) row.get("orders")).longValue());
        payload.put("amountCents", ((Number) row.get("amount")).longValue());
        return payload;
    }

    public List<Map<String, Object>> recentOrders(int limit) {
        return jdbc.query("""
                SELECT o.id, o.user_id, u.username, o.title, o.amount_cents, o.status, o.created_at_ms
                FROM orders o JOIN users u ON u.id = o.user_id
                ORDER BY o.id DESC LIMIT ?
                """, (rs, row) -> {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", rs.getLong("id"));
            item.put("userId", rs.getLong("user_id"));
            item.put("username", rs.getString("username"));
            item.put("title", rs.getString("title"));
            item.put("amountCents", rs.getInt("amount_cents"));
            item.put("status", rs.getString("status"));
            item.put("createdAtMs", rs.getLong("created_at_ms"));
            return item;
        }, limit);
    }

    public Map<String, Object> orderStatusCounts() {
        Map<String, Object> payload = new LinkedHashMap<>();
        jdbc.query("SELECT status, COUNT(*) AS n FROM orders GROUP BY status",
                (rs, row) -> {
                    payload.put(rs.getString("status"), rs.getLong("n"));
                    return null;
                });
        return payload;
    }
}
