-- Tide Harbor initial schema. All timestamps are epoch milliseconds in UTC.

CREATE TABLE items (
    id VARCHAR(40) NOT NULL,
    name VARCHAR(64) NOT NULL,
    slot ENUM('ROD', 'LINE', 'BAIT') NOT NULL,
    rarity ENUM('COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY') NOT NULL,
    price INT NOT NULL,
    power DECIMAL(6, 2) NOT NULL DEFAULT 1.00,
    luck DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    stability DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
    strike_bonus_ms INT NOT NULL DEFAULT 0,
    bite_speed DECIMAL(6, 2) NOT NULL DEFAULT 1.00,
    starter TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    description VARCHAR(255) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT chk_items_price CHECK (price >= 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE users (
    id BIGINT NOT NULL AUTO_INCREMENT,
    username VARCHAR(32) NOT NULL,
    password_hash VARCHAR(100) NOT NULL,
    coins INT NOT NULL DEFAULT 0,
    total_catches INT NOT NULL DEFAULT 0,
    biggest_weight_g INT NOT NULL DEFAULT 0,
    play_time_seconds BIGINT NOT NULL DEFAULT 0,
    created_at_ms BIGINT NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_users_username (username),
    CONSTRAINT chk_users_coins CHECK (coins >= 0),
    CONSTRAINT chk_users_catches CHECK (total_catches >= 0),
    CONSTRAINT chk_users_weight CHECK (biggest_weight_g >= 0),
    CONSTRAINT chk_users_playtime CHECK (play_time_seconds >= 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE user_items (
    user_id BIGINT NOT NULL,
    item_id VARCHAR(40) NOT NULL,
    acquired_at_ms BIGINT NOT NULL,
    PRIMARY KEY (user_id, item_id),
    CONSTRAINT fk_user_items_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_user_items_item FOREIGN KEY (item_id) REFERENCES items (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE user_equipment (
    user_id BIGINT NOT NULL,
    rod_item_id VARCHAR(40) NOT NULL,
    line_item_id VARCHAR(40) NOT NULL,
    bait_item_id VARCHAR(40) NOT NULL,
    updated_at_ms BIGINT NOT NULL,
    PRIMARY KEY (user_id),
    CONSTRAINT fk_user_equipment_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_user_equipment_rod FOREIGN KEY (rod_item_id) REFERENCES items (id),
    CONSTRAINT fk_user_equipment_line FOREIGN KEY (line_item_id) REFERENCES items (id),
    CONSTRAINT fk_user_equipment_bait FOREIGN KEY (bait_item_id) REFERENCES items (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE catches (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    spot_id VARCHAR(40) NOT NULL,
    fish_id VARCHAR(40) NOT NULL,
    fish_name VARCHAR(64) NOT NULL,
    rarity VARCHAR(16) NOT NULL,
    weight_g INT NOT NULL,
    value_coins INT NOT NULL,
    caught_at_ms BIGINT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_catches_user_time (user_id, caught_at_ms),
    KEY idx_catches_user_weight (user_id, weight_g),
    CONSTRAINT fk_catches_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT chk_catches_weight CHECK (weight_g > 0),
    CONSTRAINT chk_catches_value CHECK (value_coins > 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE play_sessions (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    started_at_ms BIGINT NOT NULL,
    last_checkpoint_at_ms BIGINT NOT NULL,
    ended_at_ms BIGINT NULL,
    duration_seconds INT NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_play_sessions_user (user_id, started_at_ms),
    CONSTRAINT fk_play_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT chk_play_sessions_duration CHECK (duration_seconds >= 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

CREATE TABLE auth_sessions (
    id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at_ms BIGINT NOT NULL,
    expires_at_ms BIGINT NOT NULL,
    revoked_at_ms BIGINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_auth_sessions_token_hash (token_hash),
    KEY idx_auth_sessions_user (user_id, expires_at_ms),
    CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;

