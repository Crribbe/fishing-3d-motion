package com.tideharbor.fishing.repo;

import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.List;
import java.util.Optional;

import com.tideharbor.fishing.GameRuleException;
import com.tideharbor.fishing.domain.Catalog;
import com.tideharbor.fishing.domain.HookedFish;
import com.tideharbor.fishing.domain.ItemDef;
import com.tideharbor.fishing.domain.SpotDef;
import com.tideharbor.fishing.dto.AnglerDirectoryDto;
import com.tideharbor.fishing.dto.AnglerSummaryDto;
import com.tideharbor.fishing.dto.CatchSettlement;
import com.tideharbor.fishing.dto.PlayerDto;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * All persistent game state goes through this repository. Mutating operations are
 * explicit transactions; purchases and catch rewards lock the user row first so two
 * requests from the same account can never spend the same coins twice.
 */
@Repository
public class GameRepository {

    private final JdbcTemplate jdbc;

    public GameRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ---------------------------------------------------------------------
    // Catalog sync
    // ---------------------------------------------------------------------

    public void upsertItem(ItemDef item, int sortOrder) {
        jdbc.update("""
                INSERT INTO items (id, name, slot, rarity, price, power, luck, stability,
                                   strike_bonus_ms, bite_speed, starter, sort_order, description)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    name = VALUES(name), slot = VALUES(slot), rarity = VALUES(rarity),
                    price = VALUES(price), power = VALUES(power), luck = VALUES(luck),
                    stability = VALUES(stability), strike_bonus_ms = VALUES(strike_bonus_ms),
                    bite_speed = VALUES(bite_speed), starter = VALUES(starter),
                    sort_order = VALUES(sort_order), description = VALUES(description)
                """,
                item.id(), item.name(), item.slot().name(), item.rarity().name(), item.price(),
                item.power(), item.luck(), item.stability(), item.strikeBonusMs(), item.biteSpeed(),
                item.starter() ? 1 : 0, sortOrder, item.description());
    }

    // ---------------------------------------------------------------------
    // Accounts and auth sessions
    // ---------------------------------------------------------------------

    public Optional<AuthUser> findAuthByUsername(String username) {
        List<AuthUser> rows = jdbc.query(
                "SELECT id, username, password_hash FROM users WHERE username = ?",
                (rs, rowNum) -> new AuthUser(rs.getLong("id"), rs.getString("username"), rs.getString("password_hash")),
                username);
        return rows.stream().findFirst();
    }

    public boolean usernameExists(String username) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE username = ?", Integer.class, username);
        return count != null && count > 0;
    }

    /** Display name lookup used by the Netty PK handshake. */
    public java.util.Optional<String> findUsername(long userId) {
        return jdbc.query("SELECT username FROM users WHERE id = ?",
                (rs, rowNum) -> rs.getString("username"), userId).stream().findFirst();
    }

    public Optional<AuthUser> findAuthById(long userId) {
        return jdbc.query("SELECT id, username, password_hash FROM users WHERE id = ?",
                (rs, rowNum) -> new AuthUser(rs.getLong("id"), rs.getString("username"), rs.getString("password_hash")),
                userId).stream().findFirst();
    }

    public void updatePassword(long userId, String passwordHash, long nowMs) {
        jdbc.update("UPDATE users SET password_hash = ?, updated_at_ms = ? WHERE id = ?",
                passwordHash, nowMs, userId);
    }

    public void updateNickname(long userId, String nickname, long nowMs) {
        jdbc.update("UPDATE users SET nickname = ?, updated_at_ms = ? WHERE id = ?", nickname, nowMs, userId);
    }

    public void touchLastLogin(long userId, long nowMs) {
        jdbc.update("UPDATE users SET last_login_at_ms = ? WHERE id = ?", nowMs, userId);
    }

    public Optional<String> findNickname(long userId) {
        List<String> rows = jdbc.query("SELECT nickname FROM users WHERE id = ?",
                (rs, rowNum) -> rs.getString("nickname"), userId);
        return rows.isEmpty() ? Optional.empty() : Optional.ofNullable(rows.get(0));
    }

    @Transactional
    public long createUser(String username, String passwordHash, int starterCoins, long nowMs) {
        KeyHolder keys = new GeneratedKeyHolder();
        try {
            jdbc.update(connection -> {
                PreparedStatement ps = connection.prepareStatement("""
                        INSERT INTO users (username, password_hash, coins, total_catches,
                                           biggest_weight_g, play_time_seconds, created_at_ms, updated_at_ms)
                        VALUES (?, ?, ?, 0, 0, 0, ?, ?)
                        """, Statement.RETURN_GENERATED_KEYS);
                ps.setString(1, username);
                ps.setString(2, passwordHash);
                ps.setInt(3, starterCoins);
                ps.setLong(4, nowMs);
                ps.setLong(5, nowMs);
                return ps;
            }, keys);
        } catch (DuplicateKeyException duplicate) {
            throw new GameRuleException("USERNAME_TAKEN", "这个渔夫名已经被使用了，换一个试试。");
        }

        long userId = requireGeneratedKey(keys);
        String rodId = null;
        String lineId = null;
        String baitId = null;
        for (ItemDef item : Catalog.items()) {
            if (!item.starter()) {
                continue;
            }
            jdbc.update("INSERT INTO user_items (user_id, item_id, acquired_at_ms) VALUES (?, ?, ?)",
                    userId, item.id(), nowMs);
            switch (item.slot()) {
                case ROD -> rodId = item.id();
                case LINE -> lineId = item.id();
                case BAIT -> baitId = item.id();
            }
        }
        if (rodId == null || lineId == null || baitId == null) {
            throw new IllegalStateException("Starter equipment is not configured");
        }
        jdbc.update("""
                INSERT INTO user_equipment (user_id, rod_item_id, line_item_id, bait_item_id, updated_at_ms)
                VALUES (?, ?, ?, ?, ?)
                """, userId, rodId, lineId, baitId, nowMs);
        return userId;
    }

    public void createAuthSession(long userId, String tokenHash, long nowMs, long expiresAtMs) {
        jdbc.update("""
                INSERT INTO auth_sessions (user_id, token_hash, created_at_ms, expires_at_ms, revoked_at_ms)
                VALUES (?, ?, ?, ?, NULL)
                """, userId, tokenHash, nowMs, expiresAtMs);
    }

    public Optional<Long> findUserIdByActiveToken(String tokenHash, long nowMs) {
        List<Long> rows = jdbc.query("""
                SELECT user_id FROM auth_sessions
                WHERE token_hash = ? AND revoked_at_ms IS NULL AND expires_at_ms > ?
                """, (rs, rowNum) -> rs.getLong("user_id"), tokenHash, nowMs);
        return rows.stream().findFirst();
    }

    public void revokeToken(String tokenHash, long nowMs) {
        jdbc.update("UPDATE auth_sessions SET revoked_at_ms = ? WHERE token_hash = ? AND revoked_at_ms IS NULL",
                nowMs, tokenHash);
    }

    // ---------------------------------------------------------------------
    // Player profile, inventory, equipment and shop
    // ---------------------------------------------------------------------

    public PlayerProfile loadProfile(long userId) {
        List<PlayerRow> users = jdbc.query("""
                SELECT id, username, coins, play_time_seconds, total_catches, biggest_weight_g
                FROM users WHERE id = ?
                """, (rs, rowNum) -> new PlayerRow(
                rs.getLong("id"), rs.getString("username"), rs.getInt("coins"),
                rs.getLong("play_time_seconds"), rs.getInt("total_catches"), rs.getInt("biggest_weight_g")),
                userId);
        if (users.isEmpty()) {
            throw new GameRuleException("USER_NOT_FOUND", "没有找到这个渔夫。");
        }
        PlayerRow user = users.get(0);

        List<String> inventory = jdbc.query("""
                SELECT ui.item_id FROM user_items ui
                JOIN items i ON i.id = ui.item_id
                WHERE ui.user_id = ?
                ORDER BY i.sort_order, i.id
                """, (rs, rowNum) -> rs.getString("item_id"), userId);

        List<String[]> equipmentRows = jdbc.query("""
                SELECT rod_item_id, line_item_id, bait_item_id FROM user_equipment WHERE user_id = ?
                """, (rs, rowNum) -> new String[] {
                rs.getString("rod_item_id"), rs.getString("line_item_id"), rs.getString("bait_item_id")
        }, userId);
        if (equipmentRows.isEmpty()) {
            throw new IllegalStateException("User " + userId + " has no equipment row");
        }
        String[] equipment = equipmentRows.get(0);
        return new PlayerProfile(user.id(), user.username(), user.coins(), user.playTimeSeconds(),
                user.totalCatches(), user.biggestWeightG(), equipment[0], equipment[1], equipment[2], inventory);
    }

    @Transactional
    public PlayerDto purchaseItem(long userId, String itemId, long nowMs) {
        ItemDef item = Catalog.item(itemId)
                .orElseThrow(() -> new GameRuleException("ITEM_NOT_FOUND", "商店里没有这件装备。"));

        Integer coins = lockUserCoins(userId);
        Integer owned = jdbc.queryForObject(
                "SELECT COUNT(*) FROM user_items WHERE user_id = ? AND item_id = ?",
                Integer.class, userId, itemId);
        if (owned != null && owned > 0) {
            throw new GameRuleException("ALREADY_OWNED", "这件装备已经在你的背包里了。");
        }
        if (coins < item.price()) {
            throw new GameRuleException("NOT_ENOUGH_COINS", "金币还不够，再去钓几竿吧。");
        }

        jdbc.update("UPDATE users SET coins = coins - ?, updated_at_ms = ? WHERE id = ?",
                item.price(), nowMs, userId);
        jdbc.update("INSERT INTO user_items (user_id, item_id, acquired_at_ms) VALUES (?, ?, ?)",
                userId, itemId, nowMs);
        return loadProfile(userId).toDto();
    }

    @Transactional
    public PlayerDto equipItem(long userId, String itemId, long nowMs) {
        ItemDef item = Catalog.item(itemId)
                .orElseThrow(() -> new GameRuleException("ITEM_NOT_FOUND", "没有这件装备。"));

        Integer owned = jdbc.queryForObject("""
                SELECT COUNT(*) FROM user_items WHERE user_id = ? AND item_id = ?
                """, Integer.class, userId, itemId);
        if (owned == null || owned == 0) {
            throw new GameRuleException("ITEM_NOT_OWNED", "你还没有这件装备，先去渔具工坊看看吧。");
        }

        String column = switch (item.slot()) {
            case ROD -> "rod_item_id";
            case LINE -> "line_item_id";
            case BAIT -> "bait_item_id";
        };
        jdbc.update("UPDATE user_equipment SET " + column + " = ?, updated_at_ms = ? WHERE user_id = ?",
                itemId, nowMs, userId);
        return loadProfile(userId).toDto();
    }

    // ---------------------------------------------------------------------
    // Catch reward and asynchronous angler directory
    // ---------------------------------------------------------------------

    @Transactional
    public CatchSettlement recordCatch(long userId, String spotId, HookedFish fish, long nowMs) {
        List<UserStats> rows = jdbc.query("""
                SELECT coins, total_catches, biggest_weight_g, play_time_seconds
                FROM users WHERE id = ? FOR UPDATE
                """, (rs, rowNum) -> new UserStats(
                rs.getInt("coins"), rs.getInt("total_catches"), rs.getInt("biggest_weight_g"),
                rs.getLong("play_time_seconds")), userId);
        if (rows.isEmpty()) {
            throw new GameRuleException("USER_NOT_FOUND", "没有找到这个渔夫。");
        }
        UserStats before = rows.get(0);
        boolean personalBest = fish.weightGrams() > before.biggestWeightG();

        jdbc.update("""
                INSERT INTO catches (user_id, spot_id, fish_id, fish_name, rarity, weight_g, value_coins, caught_at_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, userId, spotId, fish.fishId(), fish.name(), fish.rarity().name(),
                fish.weightGrams(), fish.valueCoins(), nowMs);
        jdbc.update("""
                UPDATE users
                SET coins = coins + ?, total_catches = total_catches + 1,
                    biggest_weight_g = GREATEST(biggest_weight_g, ?), updated_at_ms = ?
                WHERE id = ?
                """, fish.valueCoins(), fish.weightGrams(), nowMs, userId);

        PlayerProfile updated = loadProfile(userId);
        return new CatchSettlement(updated.toDto(), personalBest);
    }

    /**
     * Returns a snapshot of every angler's public fishing progress. This is deliberately
     * a pull-based REST directory rather than a live room/presence feed: players can
     * see other anglers' names, time and progress, while the game itself is single-player.
     */
    public AnglerDirectoryDto anglerDirectory(int limit) {
        Integer total = jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class);
        int safeLimit = Math.max(1, Math.min(limit, 100));
        List<AnglerSummaryDto> anglers = jdbc.query("""
                SELECT u.id, u.username, u.play_time_seconds, u.total_catches, u.biggest_weight_g,
                       COALESCE(e.rod_item_id, '') AS rod_item_id,
                       COALESCE(e.line_item_id, '') AS line_item_id,
                       COALESCE(e.bait_item_id, '') AS bait_item_id,
                       (SELECT COUNT(DISTINCT c.fish_id) FROM catches c WHERE c.user_id = u.id) AS discovered_fish
                FROM users u
                LEFT JOIN user_equipment e ON e.user_id = u.id
                ORDER BY u.total_catches DESC, u.biggest_weight_g DESC, u.play_time_seconds DESC, u.id ASC
                LIMIT ?
                """, (rs, rowNum) -> {
            int totalCatches = rs.getInt("total_catches");
            int unlockedSpots = 0;
            for (SpotDef spot : Catalog.spots()) {
                if (totalCatches >= spot.minCatches()) {
                    unlockedSpots += 1;
                }
            }
            return new AnglerSummaryDto(
                    rs.getLong("id"),
                    rs.getString("username"),
                    1 + totalCatches / 5,
                    rs.getLong("play_time_seconds"),
                    totalCatches,
                    rs.getInt("biggest_weight_g"),
                    rs.getInt("discovered_fish"),
                    unlockedSpots,
                    rs.getString("rod_item_id"),
                    rs.getString("line_item_id"),
                    rs.getString("bait_item_id")
            );
        }, safeLimit);
        return new AnglerDirectoryDto(total == null ? 0 : total, List.copyOf(anglers));
    }

    // ---------------------------------------------------------------------
    // Play-time sessions
    // ---------------------------------------------------------------------

    public long startPlaySession(long userId, long nowMs) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            PreparedStatement ps = connection.prepareStatement("""
                    INSERT INTO play_sessions (user_id, started_at_ms, last_checkpoint_at_ms,
                                               ended_at_ms, duration_seconds)
                    VALUES (?, ?, ?, NULL, 0)
                    """, Statement.RETURN_GENERATED_KEYS);
            ps.setLong(1, userId);
            ps.setLong(2, nowMs);
            ps.setLong(3, nowMs);
            return ps;
        }, keys);
        return requireGeneratedKey(keys);
    }

    @Transactional
    public void addPlayTime(long userId, long playSessionId, long seconds, long nowMs) {
        if (seconds <= 0) {
            return;
        }
        int updated = jdbc.update("""
                UPDATE play_sessions
                SET duration_seconds = duration_seconds + ?, last_checkpoint_at_ms = ?
                WHERE id = ? AND user_id = ? AND ended_at_ms IS NULL
                """, seconds, nowMs, playSessionId, userId);
        if (updated != 1) {
            throw new IllegalStateException("Play session is not active: " + playSessionId);
        }
        jdbc.update("UPDATE users SET play_time_seconds = play_time_seconds + ?, updated_at_ms = ? WHERE id = ?",
                seconds, nowMs, userId);
    }

    @Transactional
    public void endPlaySession(long userId, long playSessionId, long seconds, long nowMs) {
        int updated;
        if (seconds > 0) {
            updated = jdbc.update("""
                    UPDATE play_sessions
                    SET duration_seconds = duration_seconds + ?, last_checkpoint_at_ms = ?, ended_at_ms = ?
                    WHERE id = ? AND user_id = ? AND ended_at_ms IS NULL
                    """, seconds, nowMs, nowMs, playSessionId, userId);
        } else {
            updated = jdbc.update("""
                    UPDATE play_sessions
                    SET last_checkpoint_at_ms = ?, ended_at_ms = ?
                    WHERE id = ? AND user_id = ? AND ended_at_ms IS NULL
                    """, nowMs, nowMs, playSessionId, userId);
        }
        if (updated == 1 && seconds > 0) {
            jdbc.update("UPDATE users SET play_time_seconds = play_time_seconds + ?, updated_at_ms = ? WHERE id = ?",
                    seconds, nowMs, userId);
        }
    }

    // ---------------------------------------------------------------------
    // Private helpers
    // ---------------------------------------------------------------------

    private Integer lockUserCoins(long userId) {
        List<Integer> rows = jdbc.query("SELECT coins FROM users WHERE id = ? FOR UPDATE",
                (rs, rowNum) -> rs.getInt("coins"), userId);
        if (rows.isEmpty()) {
            throw new GameRuleException("USER_NOT_FOUND", "没有找到这个渔夫。");
        }
        return rows.get(0);
    }

    private static long requireGeneratedKey(KeyHolder keys) {
        Number key = keys.getKey();
        if (key == null) {
            throw new IllegalStateException("Database did not return a generated key");
        }
        return key.longValue();
    }

    private record PlayerRow(long id, String username, int coins, long playTimeSeconds,
                             int totalCatches, int biggestWeightG) {
    }

    private record UserStats(int coins, int totalCatches, int biggestWeightG, long playTimeSeconds) {
    }
}
