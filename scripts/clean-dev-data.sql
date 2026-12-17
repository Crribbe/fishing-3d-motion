-- Removes local player data from the development database after a browser smoke
-- run. Keeps Flyway history and the code-synchronized equipment catalog intact.
-- Never run this against production!
SET FOREIGN_KEY_CHECKS = 0;
TRUNCATE TABLE catches;
TRUNCATE TABLE play_sessions;
TRUNCATE TABLE auth_sessions;
TRUNCATE TABLE user_equipment;
TRUNCATE TABLE user_items;
TRUNCATE TABLE users;
SET FOREIGN_KEY_CHECKS = 1;
