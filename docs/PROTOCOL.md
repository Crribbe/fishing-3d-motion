# 实时协议与接口

本文是 0.1.0 实际代码使用的契约，便于排查问题、写测试或扩展客户端。后端实现见 `src/main/java/com/tideharbor/fishing/web` 与 `service`，浏览器端实现见 `frontend/src/main.ts`。

---

## 1. REST

基础路径 `/api`，请求 / 响应均为 JSON（`Content-Type: application/json; charset=UTF-8`）。错误统一返回：

```json
{ "error": "INVALID_CREDENTIALS", "message": "渔夫名或密码不正确。" }
```

| 方法与路径 | 请求 | 成功响应 | 主要错误 |
| --- | --- | --- | --- |
| `GET /api/health` | — | `200 {"status":"ok","database":"up"}` | 数据库不可用时应用无法启动 / 健康检查失败 |
| `POST /api/auth/register` | `{"username":"...","password":"..."}` | `201 {"token":"...","player":{...}}` | `400 INVALID_USERNAME` / `INVALID_PASSWORD` / `INVALID_REQUEST`、`409 USERNAME_TAKEN`、`429 RATE_LIMITED` |
| `POST /api/auth/login` | `{"username":"...","password":"..."}` | `200 {"token":"...","player":{...}}` | `400 INVALID_REQUEST`、`401 INVALID_CREDENTIALS`、`429 RATE_LIMITED` |
| `POST /api/auth/logout` | Header `Authorization: Bearer <token>`，无请求体 | `204`（无内容） | 无效 / 已过期令牌也返回 `204`，仅不做任何事 |

- 用户名：`trim()` 后 3–16 个 Unicode 码点，只接受 Unicode 字母、数字、下划线（包含中文）；数据库使用 `utf8mb4_0900_ai_ci` 唯一索引。
- 密码：8–64 个字符，UTF-8 编码后不超过 72 字节；BCrypt 强度 10，数据库只保存哈希。
- 令牌：32 字节安全随机数的 Base64URL 文本；数据库只保存其 SHA-256 十六进制摘要，默认 7 天过期，可吊销。
- 登录 / 注册分别按来源 IP 限流，每分钟最多 30 次；超出返回 `429 RATE_LIMITED`。
- `player` 对象：

  ```json
  {
    "id": 12,
    "username": "海风",
    "coins": 146,
    "playTimeSeconds": 109,
    "totalCatches": 6,
    "biggestWeightG": 4850,
    "equipment": { "rodId": "rod_bamboo", "lineId": "line_hemp", "baitId": "bait_shrimp" },
    "inventory": ["rod_bamboo", "line_hemp", "bait_dough", "bait_shrimp"],
    "loadout": { "power": 1.0, "luck": 0.08, "stability": 0.0, "strikeBonusMs": 0, "biteSpeed": 1.18 }
  }
  ```

- `AuthResult` 即 `{ token, player }`；浏览器把 `token` 存入 `localStorage`，之后用 WebSocket `AUTH` 消息校验并读取最新档案。

---

## 2. WebSocket 基础

- 地址：`ws://<host>:<port>/ws`；HTTPS 部署时为 `wss://.../ws`。与 REST 共用端口。
- 连接后服务端立刻发送 `HELLO`；客户端必须在后续游戏消息之前发送 `AUTH`。浏览器在 `ws.onopen` 时发送 `{"type":"AUTH","token":"..."}`。
- 所有消息是单层 JSON 对象，`type` 为字符串；单帧最大 4096 个字符（由客户端发送时检查，过大返回 `ERROR MESSAGE_TOO_LARGE`）。
- **所有服务端帧都带 `serverTimeMs`**（服务端当前毫秒时间），浏览器据此校正本地时钟偏移，倒计时 / 冷却时间不依赖玩家电脑时钟。
- 同一账号同一时间只保留一个游戏连接。新连接认证成功时，旧连接收到 `KICKED` 后以 WebSocket 关闭码 `4001` 断开，其房间 / 钓鱼状态被清理，游戏用时正常结算。
- 房间、钓鱼状态、潮汐、聊天均在内存；账号、装备、金币、用时、渔获在 MySQL。

### 连接生命周期

```text
客户端                                      服务端
  │ ── WebSocket /ws ─────────────────────────▶ │
  │ ◀──────────────────────────── HELLO ─────── │
  │ ── {"type":"AUTH","token":"..."} ─────────▶ │
  │ ◀──────────────────────────── AUTH_OK ───── │  (校验令牌、开始 play_session)
  │ ◀──────────────────────────── LOBBY ─────── │  (广播所有在线玩家)
  │ ── {"type":"JOIN_ROOM","roomId":"..."} ───▶ │
  │ ◀──────────────────────────── ROOM_STATE ── │  (房间内广播)
```

认证失败的 `ERROR` 为 `AUTH_FAILED`；未认证先发其他操作返回 `AUTH_REQUIRED`。浏览器收到这两种会丢弃本地令牌并回到登录页。

---

## 3. 客户端 → 服务端

| type | 其他字段 | 前置条件 | 行为 |
| --- | --- | --- | --- |
| `AUTH` | `token: string` | 当前连接未认证 | 校验令牌；读取最新档案；创建游戏会话；发 `AUTH_OK` |
| `JOIN_ROOM` | `roomId: "dawn_pier" \| "coral_bay" \| "abyss_bay"` | 空闲（`IDLE`） | 校验解锁条件与 12 人容量；换房（若已在其他房）；广播房间和大厅 |
| `LEAVE_ROOM` | — | 空闲 | 退出当前房间；给自己发 `ROOM_LEFT`，给原房间和大厅广播 |
| `CAST` | — | 在房间、空闲、冷却结束 | 冻结本次装备快照；随机等待 1.2–2.8 秒（受诱鱼速度影响）；进入 `CASTING` |
| `STRIKE` | — | 在房间、`BITE` | 在窗口内进入 `FIGHTING`；太早 / 未咬钩返回 `ERROR`；超时按吐钩结算 |
| `REEL_START` | — | 在 `FIGHTING` | 按住收线（重复或非 FIGHTING 时忽略） |
| `REEL_STOP` | — | 在 `FIGHTING` | 松开泄力（结算后迟到的停止消息安全忽略） |
| `CHAT` | `text: string` | 在房间 | 清理换行 / 控制字符、基础屏蔽词替换；≤120 字，间隔 ≥700ms；广播 `CHAT` 并加入 30 条历史上限 |
| `BUY` | `itemId: string` | 空闲 | 事务内校验金币 / 未拥有 → 扣款 + 写 `user_items`；返回 `PLAYER_UPDATE` |
| `EQUIP` | `itemId: string` | 空闲、已拥有 | 更新 `user_equipment` 对应槽位；返回 `PLAYER_UPDATE` |

说明：

- `IDLE` 时 `CAST` 要求 `now ≥ readyAtMs`，失败返回 `ERROR COOLDOWN`，并携带 `retryAfterMs`；`BUY` / `EQUIP` 在非空闲时返回 `ERROR BUSY`。
- 房间切换、离开只允许在 `IDLE`；`CAST` 只允许位于已加入的房间。
- `BUY` / `EQUIP` 以 `runtime.profile` 缓存与数据库双重约束为准：数据库是余额与拥有关系的权威来源；每次成功后重新读取玩家档案并广播给本人。
- 未知 `type` 返回 `ERROR UNKNOWN_MESSAGE`；`REEL_START/STOP` 在没有进行中的拉锯时是幂等忽略，不报错。

---

## 4. 服务端 → 客户端

所有帧都包含 `type` 与 `serverTimeMs`；下表省略这两个公共字段。

### 4.1 大厅 / 认证

| type | 字段 |
| --- | --- |
| `HELLO` | `requiresAuth: true`, `message: string` |
| `AUTH_OK` | `player: Player`, `catalog: Catalog`, `onlineCount: number`, `rooms: RoomSummary[]`, `leaderboard: Leaderboard` |
| `LOBBY` | `onlineCount: number`, `rooms: RoomSummary[]`, `leaderboard: Leaderboard`；认证 / 房间成员变化 / 断线 / 每 10 秒用时检查点 / 结算后广播 |
| `ROOM_LEFT` | `roomId: string`, `reason: "LEFT" \| "NOT_IN_ROOM"` |
| `PLAYER_UPDATE` | `player: Player`, `notice: string`（购买或换装成功） |
| `PLAY_TIME` | `playTimeSeconds: number`（检查点后的总用时） |
| `KICKED` | `reason: "DUPLICATE_LOGIN"`, `message: string`；随后服务端关闭连接，关闭码 `4001` |

`RoomSummary`：`{ id, occupancy, capacity, minCatches }`。  
`Catalog`：`{ spots: SpotDef[], items: ItemDef[], rarities: RarityInfo[], strikeWindowBaseMs }`。  
`Leaderboard`：`{ catches: Entry[], biggest: Entry[], playTime: Entry[] }`，每个榜单最多 10 人，`Entry` 为 `{ rank, userId, username, totalCatches, biggestWeightG, playTimeSeconds }`。`catches` 仅含累计渔获 >0 的玩家，`biggest` 仅含累计渔获 >0，`playTime` 仅含总用时 >0。

### 4.2 房间状态

```json
{
  "type": "ROOM_STATE",
  "roomId": "dawn_pier",
  "capacity": 12,
  "players": [{ "userId": 12, "username": "海风", "phase": "idle" }],
  "messages": [{ "id": 0, "userId": 12, "username": "海风", "text": "大家好", "sentAtMs": 1797475000000 }],
  "feed": [{ "id": 0, "userId": 12, "username": "海风", "fishId": "crucian", "fishName": "银鳞小鲫", "rarity": "COMMON", "weightGrams": 685, "valueCoins": 10, "caughtAtMs": 1797475001000 }],
  "tide": { "energy": 8, "threshold": 50, "active": false, "endsAtMs": 0, "rareBonus": 0.6, "durationMs": 30000 },
  "serverTimeMs": 1797475001100
}
```

- `phase` 为小写 `idle` / `casting` / `bite` / `fighting`。
- 进入 / 离开房间、阶段切换、成功 / 失败结算、鱼潮开始 / 结束时向房内所有成员广播；`messages` 最多 30 条、`feed` 最多 20 条（旧的被移除）。
- 聊天实时帧 `CHAT`：`{ id, userId, username, text, sentAtMs }`，同时追加进历史，但不会为此额外发送 `ROOM_STATE`。

### 4.3 个人钓鱼过程

| type | 字段 | 何时发送 |
| --- | --- | --- |
| `STATE` | `phase: "CASTING"`, `castEndsAtMs` | `CAST` 被接受，进入等咬钩 |
| `STATE` | `phase: "BITE"`, `biteDeadlineAtMs` | 服务端 tick 到咬钩时间；此时才随机鱼种，玩家还看不到 |
| `FIGHT_START` | `fish: Fish`, `tension`, `progress`, `startedAtMs`, `fightTimeoutMs` | `STRIKE` 在窗口内被接受 |
| `FIGHT_TICK` | `tension: number`, `progress: number`, `reeling: boolean` | 拉锯期间约每 50ms 一条，精度保留 1 位小数 |
| `CAUGHT` | `fish: Fish`, `valueCoins`, `coins`, `personalBest`, `player: Player`, `readyAtMs`, `tideTriggered` | 进度到 100%；发奖事务已提交；随后房间 / 大厅广播 |
| `ESCAPED` | `reason: "STRIKE_MISSED" \| "TENSION" \| "TIMEOUT"`, `message`, `readyAtMs` | 提竿超时、张力到 100 或 45 秒超时 |

`Fish`：`{ fishId, name, rarity, weightGrams, valueCoins }`。  
`readyAtMs` 是下一次可抛竿的服务端时间戳；冷却默认 600ms。收到 `CAUGHT` 时 `players` 档案已是最新（金币、累计数、最大重量、用时），前端据此更新顶栏。收到 `ESCAPED` 不加金币、不记录渔获。

### 4.4 错误

```json
{ "type": "ERROR", "code": "SPOT_LOCKED", "message": "累计钓到 5 条鱼后解锁「珊瑚浅湾」。", "serverTimeMs": 1797475001100 }
```

| code | 含义 |
| --- | --- |
| `INVALID_MESSAGE` / `MESSAGE_TOO_LARGE` / `UNKNOWN_MESSAGE` | 消息不是 JSON、缺少 `type`、过长或 type 未知 |
| `AUTH_REQUIRED` / `AUTH_FAILED` / `ALREADY_AUTHENTICATED` | 未认证、令牌无效 / 过期 / 被吊销、重复认证 |
| `ROOM_NOT_FOUND` / `SPOT_LOCKED` / `ROOM_FULL` / `NOT_IN_ROOM` / `BUSY` | 钓场 / 房间前置条件不满足；`BUSY` 表示当前一竿未结束 |
| `COOLDOWN` | 抛竿冷却中，附 `retryAfterMs` |
| `TOO_EARLY` / `NOT_READY` | 还没咬钩就提竿 / 当前没有咬钩 |
| `CHAT_EMPTY` / `CHAT_TOO_LONG` / `CHAT_TOO_FAST` | 聊天校验与限频 |
| `ITEM_NOT_FOUND` / `NOT_ENOUGH_COINS` / `ALREADY_OWNED` / `ITEM_NOT_OWNED` | 购买 / 换装校验 |
| `INTERNAL_ERROR` | 未预期异常；详情只记录在服务端日志，不返回给客户端 |

---

## 5. 状态机

```text
                 CAST                  tick: castEndsAtMs              STRIKE (within deadline)
   IDLE ─────────────────▶ CASTING ───────────────────────▶ BITE ─────────────────────────▶ FIGHTING
    ▲                         │                               │                                  │
    │                         │ BUSY / 房间切换拒绝            │ 超时 → ESCAPED(STRIKE_MISSED)     │ tick: progress≥100 → CAUGHT
    │                                                                                            │       tension≥100  → ESCAPED(TENSION)
    └──────────────────────────────── cooldown / readyAtMs ─────────────────────────────────────┘       timeout≥45s → ESCAPED(TIMEOUT)
```

服务端 `GameLoop` 默认每 50ms tick 一次，所有状态转移、到时判定、鱼种随机和奖励结算在该循环中推进；客户端发来的只有意图，不包含鱼种、重量、金币、概率或截止时间。

---

## 6. 数值 / 目录来源

- `Catalog.java`：3 个钓场（`dawn_pier`、`coral_bay`、`abyss_bay`）、17 种鱼、9 件装备及属性；应用启动时同步到 `items` 表。
- `FishingProperties.java` + `application.yml`：等待时间、提竿窗口、冷却、收线进度 / 张力 / 泄力、超时、初始金币、房间容量、鱼潮阈值 / 时长 / 加成、聊天频率 / 长度、检查点间隔等。
- `application-test.yml`：测试用加速参数（如 15ms tick、75%/s 收线、1 点潮汐阈值、500 初始金币），仅测试 profile 生效，不改变生产默认。
