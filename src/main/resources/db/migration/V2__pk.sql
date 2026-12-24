CREATE TABLE pk_match (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    room_code VARCHAR(8) NOT NULL,
    mode VARCHAR(8) NOT NULL,
    status VARCHAR(12) NOT NULL,
    started_at DATETIME(3) NOT NULL,
    ended_at DATETIME(3) NULL,
    duration_ms INT NOT NULL,
    score_a INT NOT NULL DEFAULT 0,
    score_b INT NOT NULL DEFAULT 0,
    winner VARCHAR(4) NULL,
    KEY idx_pk_match_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE pk_participant (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    match_id BIGINT NOT NULL,
    slot INT NOT NULL,
    player_id BIGINT NULL,
    display_name VARCHAR(32) NOT NULL,
    team VARCHAR(1) NOT NULL,
    is_bot TINYINT(1) NOT NULL DEFAULT 0,
    catches INT NOT NULL DEFAULT 0,
    total_value INT NOT NULL DEFAULT 0,
    best_value INT NOT NULL DEFAULT 0,
    disconnected TINYINT(1) NOT NULL DEFAULT 0,
    UNIQUE KEY uk_pk_participant_slot (match_id, slot),
    KEY idx_pk_participant_player (player_id, match_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
