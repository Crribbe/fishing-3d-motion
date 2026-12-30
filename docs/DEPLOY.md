# 部署说明（方案一：一个网址，所有设备打开即玩）

> 目标：用户只打开 `https://你的域名/`，不用安装 Java / MySQL / 客户端。

## 一、服务器要求

| 项 | 最低 | 建议 |
| --- | --- | --- |
| CPU / 内存 | 2 核 2 GB | 2 核 4 GB |
| 系统 | Ubuntu 22.04 / Debian 12 | 同左 |
| 磁盘 | 20 GB | 40 GB |
| 端口 | 80、443 放行 | 8080/9001 仅本机监听 |

## 二、部署方式 A：Docker Compose（推荐）

```bash
# 1. 安装 docker 与 compose 插件
curl -fsSL https://get.docker.com | sh

# 2. 上传代码（或 git clone），在仓库根目录构建 jar
mvn -DskipTests package

# 3. 起服务（首次会拉取 mysql 镜像）
MYSQL_ROOT_PASSWORD='强密码' MYSQL_PASSWORD='应用密码' \
FISHING_ADMIN_USERNAME='你的用户名' \
docker compose up -d --build

# 4. 验证
curl http://127.0.0.1:8080/api/health     # {"db":"up","status":"ok"}
```

## 三、部署方式 B：直接跑 jar + systemd

```bash
sudo mkdir -p /opt/tideharbor && cd /opt/tideharbor
# 上传 tide-harbor-0.1.0.jar 与 frontend/dist（如需单独托管前端）
sudo useradd -r -s /bin/false tideharbor
```

`/etc/systemd/system/tideharbor.service`：

```ini
[Unit]
Description=Tide Harbor
After=network.target mysql.service

[Service]
User=tideharbor
WorkingDirectory=/opt/tideharbor
Environment=FISHING_DB_URL=jdbc:mysql://127.0.0.1:3306/fishing_game?useUnicode=true&characterEncoding=utf8&useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC&connectionTimeZone=UTC
Environment=FISHING_DB_USER=fishing_app
Environment=FISHING_DB_PASSWORD=应用密码
Environment=FISHING_ADMIN_USERNAME=你的用户名
ExecStart=/usr/bin/java -XX:MaxRAMPercentage=70 -jar /opt/tideharbor/tide-harbor-0.1.0.jar
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now tideharbor
```

## 四、HTTPS 与反向代理（关键）

浏览器在 HTTPS 页面里**不能连 `ws://`**，因此：

- 页面：`https://域名/` → 127.0.0.1:8080
- 单人 WS：`wss://域名/ws` → 127.0.0.1:8080
- PK：`wss://域名/pk` → 127.0.0.1:9001（前端在 https 下自动使用 `/pk`）

用 `Caddyfile`（仓库根目录）：

```bash
# 把 Caddyfile 里的 tide.example.com 改成你的域名
sudo caddy run --config /opt/tideharbor/Caddyfile
```

Caddy 会自动申请 Let's Encrypt 证书；用 Nginx 也可以，配置要点：

```nginx
location /pk  { proxy_pass http://127.0.0.1:9001; proxy_http_version 1.1;
                proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
location /ws  { proxy_pass http://127.0.0.1:8080; proxy_http_version 1.1;
                proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
location /    { proxy_pass http://127.0.0.1:8080; }
```

## 五、MySQL

```sql
CREATE DATABASE fishing_game DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'fishing_app'@'%' IDENTIFIED BY '应用密码';
GRANT ALL PRIVILEGES ON fishing_game.* TO 'fishing_app'@'%';
```

首次启动 Flyway 自动执行 V1~V4；不需要手工导入。

## 六、管理员账号

```bash
# 启动时自动提升（推荐）
FISHING_ADMIN_USERNAME=你的用户名
```

或登录后执行：

```sql
UPDATE users SET role='ADMIN' WHERE username='你的用户名';
```

管理端 `https://域名/admin.html`，运营端 `https://域名/ops.html`。

## 七、备份与日志

```bash
# 每日备份（crontab -e）
0 3 * * * mysqldump -uroot -p'密码' fishing_game | gzip > /backup/tide_$(date +\%F).sql.gz
# 保留 7 天
0 4 * * * find /backup -name 'tide_*.sql.gz' -mtime +7 -delete
```

- 应用日志：`logs/tide-harbor.log`（按天滚动保留 7 天）
- 运营端可直接看最近日志

## 八、移动端说明

| 设备 | 体验 |
| --- | --- |
| 桌面 Chrome/Edge/Safari | 鼠标 + 指针锁定，完整体验 |
| Android Chrome | 单指拖动甩竿/收线，双指拖动环顾；建议横屏 |
| iOS Safari | 同上；首次需点一下页面解锁音频 |
| 体感手柄 | 手机 App 直连 8443；浏览器传感器需 HTTPS（本部署已满足） |

> 手机首次进入钓点会自动切换「触屏模式」，画质自动降档（pixelRatio ≤1.25）。

## 九、验收清单

- [ ] `https://域名/api/health` 返回 `{"database":"up","status":"ok"}`
- [ ] 桌面能注册、进钓点、抛竿、收鱼
- [ ] 手机能拖动甩竿，能收线
- [ ] 两个浏览器能 PK（走 `/pk`）
- [ ] `/admin.html`、`/ops.html` 能打开
- [ ] 商店「金币补给」模拟支付到账
