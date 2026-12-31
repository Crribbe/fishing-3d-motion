package com.tideharbor.fishing.shop;

import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.tideharbor.fishing.ApiException;

/**
 * Sandbox shop: create an order, simulate the payment callback and grant the goods.
 *
 * <p>The order state machine is PENDING → PAID → FULFILLED with CANCELED as a branch.
 * Illegal transitions are rejected, an idempotency key makes retries safe, and every
 * transition is appended to {@code order_events} as the reconciliation trail.</p>
 */
@Service
public class ShopService {

    public record Sku(String id, String title, int priceCents, int grantCoins, String grantItemId) {
    }

    public record OrderView(long id, String skuId, String title, int amountCents, String currency,
                            String status, String channel, long createdAtMs, Long paidAtMs) {
    }

    private final JdbcTemplate jdbc;
    private final Clock clock;

    public ShopService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    public List<Sku> listSkus() {
        return jdbc.query("""
                SELECT id, title, price_cents, grant_coins, grant_item_id
                FROM shop_skus WHERE active = 1 ORDER BY sort_order, id
                """, (rs, row) -> new Sku(
                rs.getString("id"), rs.getString("title"), rs.getInt("price_cents"),
                rs.getInt("grant_coins"), rs.getString("grant_item_id")));
    }

    public List<OrderView> listOrders(long userId) {
        return jdbc.query("""
                SELECT id, sku_id, title, amount_cents, currency, status, channel, created_at_ms, paid_at_ms
                FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50
                """, (rs, row) -> new OrderView(
                rs.getLong("id"), rs.getString("sku_id"), rs.getString("title"), rs.getInt("amount_cents"),
                rs.getString("currency"), rs.getString("status"), rs.getString("channel"),
                rs.getLong("created_at_ms"), (Long) rs.getObject("paid_at_ms")), userId);
    }

    @Transactional
    public OrderView createOrder(long userId, String skuId, String idempotencyKey) {
        Sku sku = listSkus().stream().filter(candidate -> candidate.id().equals(skuId)).findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "SKU_UNKNOWN", "商品不存在。"));
        String key = (idempotencyKey == null || idempotencyKey.isBlank())
                ? UUID.randomUUID().toString()
                : idempotencyKey.trim();
        if (key.length() > 64) {
            key = key.substring(0, 64);
        }
        List<OrderView> existing = jdbc.query("""
                SELECT id, sku_id, title, amount_cents, currency, status, channel, created_at_ms, paid_at_ms
                FROM orders WHERE user_id = ? AND idempotency_key = ?
                """, (rs, row) -> new OrderView(
                rs.getLong("id"), rs.getString("sku_id"), rs.getString("title"), rs.getInt("amount_cents"),
                rs.getString("currency"), rs.getString("status"), rs.getString("channel"),
                rs.getLong("created_at_ms"), (Long) rs.getObject("paid_at_ms")), userId, key);
        if (!existing.isEmpty()) {
            return existing.get(0);
        }
        long now = clock.millis();
        jdbc.update("""
                INSERT INTO orders (user_id, sku_id, title, amount_cents, currency, status, channel,
                                    idempotency_key, created_at_ms)
                VALUES (?, ?, ?, ?, 'CNY', 'PENDING', 'SANDBOX', ?, ?)
                """, userId, sku.id(), sku.title(), sku.priceCents(), key, now);
        Long orderId = jdbc.queryForObject("SELECT LAST_INSERT_ID()", Long.class);
        event(orderId, "NEW", "PENDING", now, "sandbox order created");
        return findOrder(orderId);
    }

    /** Simulated gateway callback: PENDING → PAID → FULFILLED (grant coins/items). */
    @Transactional
    public OrderView pay(long userId, long orderId) {
        Map<String, Object> order = lockOrder(userId, orderId);
        String status = (String) order.get("status");
        if ("PAID".equals(status) || "FULFILLED".equals(status)) {
            return findOrder(orderId);
        }
        if (!"PENDING".equals(status)) {
            throw new ApiException(HttpStatus.CONFLICT, "ORDER_NOT_PAYABLE", "这个订单已经不能支付了。");
        }
        long now = clock.millis();
        jdbc.update("UPDATE orders SET status = 'PAID', paid_at_ms = ? WHERE id = ?", now, orderId);
        event(orderId, "PENDING", "PAID", now, "sandbox payment succeeded");

        String skuId = (String) order.get("sku_id");
        Sku sku = listSkus().stream().filter(candidate -> candidate.id().equals(skuId)).findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "SKU_GONE", "商品已下架。"));
        if (sku.grantCoins() > 0) {
            jdbc.update("UPDATE users SET coins = coins + ?, updated_at_ms = ? WHERE id = ?",
                    sku.grantCoins(), now, userId);
        }
        if (sku.grantItemId() != null) {
            jdbc.update("""
                    INSERT INTO user_items (user_id, item_id, acquired_at_ms)
                    VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE acquired_at_ms = acquired_at_ms
                    """, userId, sku.grantItemId(), now);
        }
        jdbc.update("UPDATE orders SET status = 'FULFILLED' WHERE id = ?", orderId);
        event(orderId, "PAID", "FULFILLED", now, "granted " + sku.grantCoins() + " coins");
        return findOrder(orderId);
    }

    @Transactional
    public OrderView cancel(long userId, long orderId) {
        Map<String, Object> order = lockOrder(userId, orderId);
        String status = (String) order.get("status");
        if (!"PENDING".equals(status)) {
            throw new ApiException(HttpStatus.CONFLICT, "ORDER_NOT_CANCELABLE", "只有待支付订单可以取消。");
        }
        long now = clock.millis();
        jdbc.update("UPDATE orders SET status = 'CANCELED', canceled_at_ms = ? WHERE id = ?", now, orderId);
        event(orderId, "PENDING", "CANCELED", now, "canceled by player");
        return findOrder(orderId);
    }

    public OrderView findOrder(long orderId) {
        return jdbc.query("""
                SELECT id, sku_id, title, amount_cents, currency, status, channel, created_at_ms, paid_at_ms
                FROM orders WHERE id = ?
                """, (rs, row) -> new OrderView(
                rs.getLong("id"), rs.getString("sku_id"), rs.getString("title"), rs.getInt("amount_cents"),
                rs.getString("currency"), rs.getString("status"), rs.getString("channel"),
                rs.getLong("created_at_ms"), (Long) rs.getObject("paid_at_ms")), orderId).stream()
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在。"));
    }

    public List<Map<String, Object>> events(long orderId) {
        return jdbc.query("SELECT from_status, to_status, at_ms, note FROM order_events WHERE order_id = ? ORDER BY id",
                (rs, row) -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("from", rs.getString("from_status"));
                    item.put("to", rs.getString("to_status"));
                    item.put("at", rs.getLong("at_ms"));
                    item.put("note", rs.getString("note"));
                    return item;
                }, orderId);
    }

    private Map<String, Object> lockOrder(long userId, long orderId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, user_id, sku_id, status FROM orders WHERE id = ? AND user_id = ? FOR UPDATE",
                orderId, userId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在。");
        }
        return rows.get(0);
    }

    private void event(Long orderId, String from, String to, long at, String note) {
        jdbc.update("INSERT INTO order_events (order_id, from_status, to_status, at_ms, note) VALUES (?, ?, ?, ?, ?)",
                orderId, from, to, at, note);
    }
}
