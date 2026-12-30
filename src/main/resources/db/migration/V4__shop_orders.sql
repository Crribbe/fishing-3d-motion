-- V4: sandbox shop and the order state machine (V1.0).
CREATE TABLE shop_skus (
    id VARCHAR(40) NOT NULL,
    title VARCHAR(64) NOT NULL,
    price_cents INT NOT NULL,
    grant_coins INT NOT NULL DEFAULT 0,
    grant_item_id VARCHAR(40) NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT fk_shop_sku_item FOREIGN KEY (grant_item_id) REFERENCES items (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE orders (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    sku_id VARCHAR(40) NOT NULL,
    title VARCHAR(64) NOT NULL,
    amount_cents INT NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'CNY',
    status VARCHAR(16) NOT NULL,
    channel VARCHAR(16) NOT NULL DEFAULT 'SANDBOX',
    idempotency_key VARCHAR(64) NOT NULL,
    created_at_ms BIGINT NOT NULL,
    paid_at_ms BIGINT NULL,
    canceled_at_ms BIGINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_orders_idem (user_id, idempotency_key),
    KEY idx_orders_user (user_id, created_at_ms),
    KEY idx_orders_status (status, created_at_ms),
    CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_orders_sku FOREIGN KEY (sku_id) REFERENCES shop_skus (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE order_events (
    id BIGINT NOT NULL AUTO_INCREMENT,
    order_id BIGINT NOT NULL,
    from_status VARCHAR(16) NOT NULL,
    to_status VARCHAR(16) NOT NULL,
    at_ms BIGINT NOT NULL,
    note VARCHAR(255) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_order_events_order (order_id, at_ms),
    CONSTRAINT fk_order_events_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

INSERT INTO shop_skus (id, title, price_cents, grant_coins, grant_item_id, active, sort_order) VALUES
    ('coins_small', '小袋金币 · 6,000', 600, 6000, NULL, 1, 10),
    ('coins_medium', '中袋金币 · 30,000', 3000, 30000, NULL, 1, 20),
    ('coins_large', '大袋金币 · 68,000', 6800, 68000, NULL, 1, 30);
