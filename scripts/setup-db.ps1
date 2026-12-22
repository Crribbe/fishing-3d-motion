param(
    [string]$RootUser = "root",
    [string]$RootPassword = "",
    [string]$AppUser = "fishing_app",
    [string]$AppPassword = "fishing_dev_pw",
    [string]$Mysql = "mysql",
    [string]$HostName = "127.0.0.1",
    [int]$Port = 3306
)

$ErrorActionPreference = "Stop"

if ($AppUser -notmatch '^[A-Za-z0-9_]+$') {
    throw "AppUser may only contain letters, digits and underscores."
}
if ($AppPassword -match "['\\]") {
    throw "AppPassword must not contain a single quote or backslash."
}

if (-not (Get-Command $Mysql -ErrorAction SilentlyContinue)) {
    $fallback = "E:\MySQL80\bin\mysql.exe"
    if (Test-Path -LiteralPath $fallback) {
        $Mysql = $fallback
    }
    else {
        throw "mysql.exe was not found. Pass -Mysql with the full path to the MySQL 8 client."
    }
}

$sql = @"
CREATE DATABASE IF NOT EXISTS fishing_game
    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS fishing_game_test
    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS '$AppUser'@'localhost' IDENTIFIED BY '$AppPassword';
ALTER USER '$AppUser'@'localhost' IDENTIFIED BY '$AppPassword';
CREATE USER IF NOT EXISTS '$AppUser'@'127.0.0.1' IDENTIFIED BY '$AppPassword';
ALTER USER '$AppUser'@'127.0.0.1' IDENTIFIED BY '$AppPassword';

GRANT ALL PRIVILEGES ON fishing_game.* TO '$AppUser'@'localhost';
GRANT ALL PRIVILEGES ON fishing_game.* TO '$AppUser'@'127.0.0.1';
GRANT ALL PRIVILEGES ON fishing_game_test.* TO '$AppUser'@'localhost';
GRANT ALL PRIVILEGES ON fishing_game_test.* TO '$AppUser'@'127.0.0.1';
FLUSH PRIVILEGES;
"@

$tempSql = Join-Path ([System.IO.Path]::GetTempPath()) ("tide-harbor-setup-" + [Guid]::NewGuid().ToString("N") + ".sql")
[System.IO.File]::WriteAllText($tempSql, $sql, [System.Text.UTF8Encoding]::new($false))

$previousMysqlPwd = $env:MYSQL_PWD
try {
    if ($RootPassword) {
        $env:MYSQL_PWD = $RootPassword
    }
    else {
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    }
    $sourcePath = $tempSql.Replace("\", "/")
    & $Mysql --protocol=tcp "-h$HostName" "-P$Port" "-u$RootUser" --default-character-set=utf8mb4 "-e" "source $sourcePath"
    if ($LASTEXITCODE -ne 0) {
        throw "MySQL setup failed with exit code $LASTEXITCODE."
    }
}
finally {
    Remove-Item -LiteralPath $tempSql -Force -ErrorAction SilentlyContinue
    if ($null -eq $previousMysqlPwd) {
        Remove-Item Env:MYSQL_PWD -ErrorAction SilentlyContinue
    }
    else {
        $env:MYSQL_PWD = $previousMysqlPwd
    }
}

Write-Host "Databases ready: fishing_game, fishing_game_test"
Write-Host "Application account ready: $AppUser (localhost and 127.0.0.1)"
Write-Host "Flyway creates the tables automatically when the application or tests start."

