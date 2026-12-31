-- V3: player profile fields, admin role and moderation switches (V1.0).
ALTER TABLE users
    ADD COLUMN nickname VARCHAR(32) NULL AFTER username,
    ADD COLUMN role VARCHAR(16) NOT NULL DEFAULT 'PLAYER' AFTER nickname,
    ADD COLUMN banned TINYINT(1) NOT NULL DEFAULT 0 AFTER role,
    ADD COLUMN last_login_at_ms BIGINT NULL AFTER updated_at_ms;
