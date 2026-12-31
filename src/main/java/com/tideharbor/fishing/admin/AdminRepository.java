package com.tideharbor.fishing.admin;

import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Persistence for the /admin console: player moderation and the item catalog. */
@Repository
public class AdminRepository {

    public record AdminUser(long id, String username, String nickname, String role, boolean banned,
                            int coins, int totalCatches, long playTimeSeconds, Long lastLoginAtMs,
                            long createdAtMs) {
    }

    public record AdminItem(String id, String name, String slot, String rarity, int price,
                            double power, double luck, double stability, int strikeBonusMs,
                            double biteSpeed, String description) {
    }

    public record AdminSession(long id, long userId, String username, long createdAtMs, long expiresAtMs) {
    }

    private final JdbcTemplate jdbc;

    public AdminRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<AdminUser> listUsers(String query, int limit) {
        String like = "%" + (query == null ? "" : query.trim().toLowerCase()) + "%";
        return jdbc.query("""
                SELECT id, username, nickname, role, banned, coins, total_catches,
                       play_time_seconds, last_login_at_ms, created_at_ms
                FROM users
                WHERE LOWER(username) LIKE ? OR LOWER(COALESCE(nickname, '')) LIKE ?
                ORDER BY id DESC
                LIMIT ?
                """, (rs, row) -> new AdminUser(
                rs.getLong("id"),
                rs.getString("username"),
                rs.getString("nickname"),
                rs.getString("role"),
                rs.getBoolean("banned"),
                rs.getInt("coins"),
                rs.getInt("total_catches"),
                rs.getLong("play_time_seconds"),
                (Long) rs.getObject("last_login_at_ms"),
                rs.getLong("created_at_ms")), like, like, limit);
    }

    public Optional<AdminUser> findUser(long userId) {
        return jdbc.query("""
                SELECT id, username, nickname, role, banned, coins, total_catches,
                       play_time_seconds, last_login_at_ms, created_at_ms
                FROM users WHERE id = ?
                """, (rs, row) -> new AdminUser(
                rs.getLong("id"),
                rs.getString("username"),
                rs.getString("nickname"),
                rs.getString("role"),
                rs.getBoolean("banned"),
                rs.getInt("coins"),
                rs.getInt("total_catches"),
                rs.getLong("play_time_seconds"),
                (Long) rs.getObject("last_login_at_ms"),
                rs.getLong("created_at_ms")), userId).stream().findFirst();
    }

    public Optional<String> roleOf(long userId) {
        return jdbc.query("SELECT role FROM users WHERE id = ?",
                (rs, row) -> rs.getString("role"), userId).stream().findFirst();
    }

    public boolean isBanned(long userId) {
        Boolean banned = jdbc.query("SELECT banned FROM users WHERE id = ?",
                (rs, row) -> rs.getBoolean("banned"), userId).stream().findFirst().orElse(false);
        return Boolean.TRUE.equals(banned);
    }

    public void updateUser(long userId, String nickname, Integer coins, String role, Boolean banned, long nowMs) {
        jdbc.update("""
                UPDATE users SET
                    nickname = COALESCE(?, nickname),
                    coins = COALESCE(?, coins),
                    role = COALESCE(?, role),
                    banned = COALESCE(?, banned),
                    updated_at_ms = ?
                WHERE id = ?
                """, nickname, coins, role, banned == null ? null : (banned ? 1 : 0), nowMs, userId);
    }

    public void resetPassword(long userId, String passwordHash, long nowMs) {
        jdbc.update("UPDATE users SET password_hash = ?, updated_at_ms = ? WHERE id = ?",
                passwordHash, nowMs, userId);
    }

    public void revokeSessions(long userId, long nowMs) {
        jdbc.update("UPDATE auth_sessions SET revoked_at_ms = ? WHERE user_id = ? AND revoked_at_ms IS NULL",
                nowMs, userId);
    }

    public List<AdminItem> listItems() {
        return jdbc.query("""
                SELECT id, name, slot, rarity, price, power, luck, stability,
                       strike_bonus_ms, bite_speed, description
                FROM items ORDER BY sort_order, id
                """, (rs, row) -> new AdminItem(
                rs.getString("id"),
                rs.getString("name"),
                rs.getString("slot"),
                rs.getString("rarity"),
                rs.getInt("price"),
                rs.getDouble("power"),
                rs.getDouble("luck"),
                rs.getDouble("stability"),
                rs.getInt("strike_bonus_ms"),
                rs.getDouble("bite_speed"),
                rs.getString("description")));
    }

    public void updateItem(String id, String name, Integer price, Double power, Double luck, Double stability) {
        jdbc.update("""
                UPDATE items SET
                    name = COALESCE(?, name),
                    price = COALESCE(?, price),
                    power = COALESCE(?, power),
                    luck = COALESCE(?, luck),
                    stability = COALESCE(?, stability)
                WHERE id = ?
                """, name, price, power, luck, stability, id);
    }

    public List<AdminSession> listSessions(int limit) {
        return jdbc.query("""
                SELECT s.id, s.user_id, u.username, s.created_at_ms, s.expires_at_ms
                FROM auth_sessions s JOIN users u ON u.id = s.user_id
                WHERE s.revoked_at_ms IS NULL AND s.expires_at_ms > ?
                ORDER BY s.id DESC LIMIT ?
                """, (rs, row) -> new AdminSession(
                rs.getLong("id"),
                rs.getLong("user_id"),
                rs.getString("username"),
                rs.getLong("created_at_ms"),
                rs.getLong("expires_at_ms")), System.currentTimeMillis(), limit);
    }

    public void revokeSessionById(long sessionId, long nowMs) {
        jdbc.update("UPDATE auth_sessions SET revoked_at_ms = ? WHERE id = ? AND revoked_at_ms IS NULL",
                nowMs, sessionId);
    }

    public int countUsers() {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class);
        return count == null ? 0 : count;
    }

    public int countBanned() {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE banned = 1", Integer.class);
        return count == null ? 0 : count;
    }

    public int countRegisteredSince(long sinceMs) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE created_at_ms >= ?", Integer.class, sinceMs);
        return count == null ? 0 : count;
    }

    public long totalCoins() {
        Long sum = jdbc.queryForObject("SELECT COALESCE(SUM(coins), 0) FROM users", Long.class);
        return sum == null ? 0 : sum;
    }
}
