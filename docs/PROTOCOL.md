# 潮汐渔港 V0.4 · HTTP / WebSocket 协议

> 权威实现：`src/main/java/com/tideharbor/fishing/web/*`、`service/GameService.java`、`repo/GameRepository.java`。默认地址 `http://localhost:8080`，WebSocket `ws://localhost:8080/ws`；HTTPS 部署对应 `wss://`。
> **垂钓本身仍是单人的**：WebSocket 只承载当前账号的一竿流程。V0.4 在此之上增加了 **PK 房间**：房间用 6 位房间码共享，1v1（2 人）或 2v2（4 人，空位可由机器人补齐），30 秒内比较两队钓获总价值，结果写入数据库。其他渔夫的资料仍通过异步 REST 名录获取。
> **岸上移动完全在浏览器端**：`CAST` 仍然只发 `powerPermille`，落点由浏览器按当前相机位置/朝向计算；服务端不保存玩家坐标。

---

## 1. 约定

- HTTP JSON 请求/响应都是 UTF-8 JSON；带请求体的接口设置 `Content-Type: application/json`。
- 需要认证的 HTTP 接口：`Authorization: Bearer <token>`（登录/注册返回的 token）。WebSocket 没有 HTTP Header 认证，先连接后在 WS 里发 `AUTH`。
- HTTP 错误统一为 `{ "error": "<CODE>", "message": "<中文提示>" }`，中文 `message` 可直接展示给玩家。
- 所有 **WebSocket 服务端帧**都是 JSON 对象，包含 `type` 和 `serverTimeMs`（服务器时钟采样，毫秒；客户端用它换算倒计时，不依赖本机时钟）。`serverTimeMs` 由发送层自动附加，不需要业务代码重复填写。
- WS 客户端帧大小上限 4096 字符；未知 `type` / 不存在指令返回 `ERROR UNKNOWN_MESSAGE`。

---

## 2. HTTP API

### 2.1 `GET /api/health` — 健康检查（匿名）

`200 OK`

```json
{ "status": "ok", "database": "up" }
```

### 2.2 `POST /api/auth/register` — 注册（匿名）

请求：`{ "username": "海风_42", "password": "OceanWaves!2026" }`

- `username` 去除首尾空白后为 3–16 个码点，仅允许中英文、数字、下划线。
- `password` 8–64 个字符，且 UTF-8 不超过 72 字节（bcrypt 上限）。
- 成功：`201 Created`

```json
{
  "token": "<opaque bearer token>",
  "player": {
    "id": 1,
    "username": "海风_42",
    "coins": 60,
    "playTimeSeconds": 0,
    "totalCatches": 0,
    "biggestWeightG": 0,
    "equipment": { "rodId": "rod_bamboo", "lineId": "line_hemp", "baitId": "bait_dough" },
    "inventory": ["rod_bamboo", "line_hemp", "bait_dough"],
    "loadout": { "power": 1.0, "luck": 0.0, "stability": 0.0, "strikeBonusMs": 0, "biteSpeed": 1.0 }
  }
}
```

- 错误：`400 INVALID_USERNAME` / `400 INVALID_PASSWORD` / `409 USERNAME_TAKEN` / `429 RATE_LIMITED`（按 IP 的注册/登录频率限制）。

### 2.3 `POST /api/auth/login` — 登录（匿名）

请求：`{ "username": "...", "password": "..." }`；成功 `200 OK`，响应结构与注册相同；错误：`401 INVALID_CREDENTIALS`、`400 INVALID_USERNAME`、`429 RATE_LIMITED`。

令牌有效期 7 天（`token-ttl-hours: 168`）；数据库只保存令牌的 SHA-256 摘要。重新登录会生成新令牌并保留该账号的持久化数据。

### 2.4 `POST /api/auth/logout` — 退出（可选 Bearer）

若带有效 `Authorization: Bearer <token>` 则吊销该令牌；无论是否带/有效都返回 **`204 No Content`**。客户端的 WebSocket 关闭由前端负责。

### 2.5 `GET /api/anglers?limit=100` — 异步渔夫名录（需要登录）

**这是其他玩家的唯一入口。** 纯查询：每次请求直接聚合 MySQL 中已持久化的账号、装备、渔获与用时，不使用房间/在线表，也不推送更新。离线、0 进度的账号也会出现。

- 认证：`Authorization: Bearer <token>`；缺失/无效 → `401 AUTH_REQUIRED`，`{ "error": "AUTH_REQUIRED", "message": "请先登录后再查看渔夫名录。" }`。
- `limit` 可选，默认 `100`；服务端夹在 `1…100`（小于 1 当 1，大于 100 当 100）。
- 成功：`200 OK`

```json
{
  "totalAnglers": 3,
  "anglers": [
    {
      "userId": 1,
      "username": "海风_42",
      "level": 1,
      "playTimeSeconds": 42,
      "totalCatches": 3,
      "biggestWeightG": 975,
      "discoveredFish": 2,
      "unlockedSpots": 1,
      "rodId": "rod_bamboo",
      "lineId": "line_hemp",
      "baitId": "bait_shrimp"
    }
  ]
}
```

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `totalAnglers` | number | 全部账号数（不受 `limit` 影响） |
| `anglers[].userId` | number | 账号 ID |
| `username` | string | 渔夫名 |
| `level` | number | `1 + floor(totalCatches / 5)` |
| `playTimeSeconds` | number | 已持久化的游戏用时（秒）；仅 WS 连接期间累计，见 §4 |
| `totalCatches` | number | 累计成功渔获 |
| `biggestWeightG` | number | 最大渔获重量（克）；0 表示尚无 |
| `discoveredFish` | number | `COUNT(DISTINCT fish_id)`，范围 0…17 |
| `unlockedSpots` | number | 按本次累计渔获与各钓点 `minCatches` 计算的可进入海域数，范围 1…3（新账号 1） |
| `rodId`, `lineId`, `baitId` | string | 当前装备的三件物品 ID（可与 `AUTH_OK.catalog.items` 的 `id` 对应取名称） |

- 排序：`total_catches DESC, biggest_weight_g DESC, play_time_seconds DESC, id ASC`。
- **不返回** 密码哈希、令牌、金币、单条渔获流水；也不暴露在线状态。
- 客户端刷新时机：认证完成、进入钓点、渔获结算、购买/装备成功、打开「渔夫名录」；没有轮询/推送。大厅只预览除自己外前 3 位，完整弹窗显示当前 `limit` 范围内全部（含自己，标记「你」）。

### 2.6 `GET /api/pk/history?limit=10` — PK 战绩（需要登录）

返回最近 `limit`（1…50）场已结束的比赛与该账号的汇总：

```json
{
  "matches": [
    {
      "matchId": 12, "code": "V3JF8D", "mode": "DUO_2V2",
      "startedAtMs": 1766612345678, "endedAtMs": 1766612375678, "durationMs": 30000,
      "scoreA": 210, "scoreB": 175, "winner": "A",
      "players": [
        { "name": "海风_42", "playerId": 1, "team": "A", "bot": false, "catches": 3, "value": 210, "bestValue": 96 },
        { "name": "机器人·阿海", "playerId": null, "team": "B", "bot": true, "catches": 2, "value": 175, "bestValue": 88 }
      ]
    }
  ],
  "stats": { "matches": 7, "wins": 4, "losses": 2, "draws": 1, "totalValue": 1480, "bestValue": 260 }
}
```

- `winner` 为 `"A"` / `"B"` / `null`（平局：总分相同且最大单条也相同）。
- 未登录/令牌失效 → `401 AUTH_REQUIRED`。

### 2.7 `GET /api/pk/stats` — 个人 PK 战绩（需要登录）

返回上面 `stats` 对象：`matches`、`wins`、`losses`、`draws`、`totalValue`（累计计入 PK 的金币）、`bestValue`（单场最高）。

---

## 3. WebSocket `/ws` — 单人实时垂钓状态

### 3.1 连接握手

1. 连接建立后服务器立即发送（每个服务端帧均带 `serverTimeMs`，下文示例省略）：

```json
{ "type": "HELLO", "requiresAuth": true, "message": "欢迎来到潮汐渔港，请先登录。" }
```

2. 客户端发送：`{ "type": "AUTH", "token": "<bearer token>" }`
3. 成功：服务器发送 `AUTH_OK`（见 §3.4）；失败：`ERROR` 且 `code` 为 `AUTH_FAILED`。
4. 同一账号若已有另一条认证连接：旧连接收到 `KICKED`（`reason:"DUPLICATE_LOGIN"`），随后以 **4001** 关闭；旧连接的用时先结算。新连接正常获得 `AUTH_OK`。
5. 未认证前只接受 `AUTH`；其他消息 → `ERROR AUTH_REQUIRED`。重复 `AUTH` → `ERROR ALREADY_AUTHENTICATED`。

连接关闭（正常/异常/踢下线/服务停止）时，进行中的一竿直接作废，不广播给任何人；该账号的本次游戏用时结算并关闭 `play_sessions` 记录。

### 3.2 客户端 → 服务器指令（V0.2 全部）

| `type` | 额外字段 | 允许的状态 | 说明 |
| --- | --- | --- | --- |
| `AUTH` | `token: string` | 未认证 | 认证并开始本次游戏计时；成功返回 `AUTH_OK` |
| `CAST` | `spotId: string`, `powerPermille: integer 0…1000` | 空闲（`IDLE`）且冷却结束 | 发起一竿。`powerPermille` 是浏览器测得的甩竿幅度千分比，必须由客户端发送，**没有默认值** |
| `STRIKE` | — | `BITE` | 提竿。`CASTING` 期间 → `ERROR TOO_EARLY`；其他非 BITE 状态 → `ERROR NOT_READY`；超过截止时间则按 MISS 处理并回 `ESCAPED` |
| `REEL_START` | — | `FIGHTING` | 按住左键开始收线（`reeling=true`）；非 FIGHTING 状态静默忽略 |
| `REEL_STOP` | — | `FIGHTING` | 松开左键泄力（`reeling=false`）；非 FIGHTING 状态静默忽略 |
| `BUY` | `itemId: string` | `IDLE` | 用金币购买目录装备，永久加入背包；不自动装备。非空闲 → `ERROR BUSY`；已拥有 → `ALREADY_OWNED`；金币不足 → `NOT_ENOUGH_COINS`；未知物品 → `ITEM_NOT_FOUND` |
| `EQUIP` | `itemId: string` | `IDLE` | 将背包中某件装备设为对应槽位当前装备；未拥有 → `ITEM_NOT_OWNED`；未知 → `ITEM_NOT_FOUND`；非空闲 → `BUSY` |
| `PK_ROOM_CREATE` | `mode: "SOLO_1V1" \| "DUO_2V2"` | 任意（会自动退出旧房间） | 创建 PK 房间并返回 `PK_ROOM_STATE`；模式非法 → `PK_MODE_INVALID` |
| `PK_ROOM_JOIN` | `code: string`（6 位，大小写不敏感） | 任意 | 按房间码加入；不存在 → `PK_ROOM_NOT_FOUND`；已开局 → `PK_ROOM_STARTED`；满员 → `PK_ROOM_FULL` |
| `PK_ROOM_LEAVE` | — | 任意 | 离开房间；房主离开会解散房间（`PK_ROOM_CLOSED`） |
| `PK_ROOM_START` | — | 任意 | 仅房主可用，空位由机器人补齐；返回 `PK_ROOM_STATE`，随后进入 3 秒倒计时 |
| `PK_ROOM_STATE` | — | 任意 | 主动拉取当前房间状态（重连后同步用） |

**已删除（V0.2 不再接受，发送会得到 `ERROR UNKNOWN_MESSAGE`）：** `JOIN_ROOM`、`LEAVE_ROOM`、`CHAT`、快捷短语，以及任何旧版房间/潮汐/直播指令。`AUTH_OK` 不再包含 `rooms`、`onlineCount`、`leaderboard`。

### 3.3 状态机与远投计算

```
IDLE ──CAST 校验通过──▶ CASTING ──(等待咬钩计时到)──▶ BITE ──STRIKE──▶ FIGHTING ──结算──▶ IDLE
  ▲                        │ ERROR：SPOT_NOT_FOUND / SPOT_LOCKED / INVALID_CAST_POWER / CAST_TOO_SOFT / COOLDOWN / BUSY
  │                        └─ 不扣资源、保持 IDLE（COOLDOWN 带 retryAfterMs）
  └──────────── ESCAPED(STRIKE_MISSED / TENSION / TIMEOUT) 或 CAUGHT ────────┘
```

**CAST 校验顺序与响应：**

1. 非 IDLE → `ERROR BUSY`（"这一竿还没结束，稳住，别急着再抛。"）。
2. 当前时间 < `readyAtMs` → `ERROR COOLDOWN`，附带 `retryAfterMs`。
3. `spotId` 不存在 → `ERROR SPOT_NOT_FOUND`；`player.totalCatches < spot.minCatches` → `ERROR SPOT_LOCKED`（提示所需条数）。
4. `powerPermille` 缺失按 -1：不在 0…1000 → `ERROR INVALID_CAST_POWER`。
5. `powerPermille < castMinPowerPermille`（默认 120）→ `ERROR CAST_TOO_SOFT`：`"甩竿幅度太小，鱼线没能甩出去。按住左键再挥动得更大一些。"`
6. 通过：从鱼饵 `biteSpeed` 计算等待时间：`waitMs = max(1, round(uniform(biteMinMs…biteMaxMs) / max(0.5, biteSpeed)))`；清除旧一竿字段，转入 CASTING，回 `STATE CASTING`。

**远投只影响展示落点与抽鱼权重：**

```
normalized        = clamp(powerPermille / 1000, 0, 1)
castDistanceMeters = round2(castMinDistanceMeters + normalized × (castMaxDistanceMeters − castMinDistanceMeters))
                   = 默认 round2(5.0 + normalized × 13.0)
castRarityBonus    = round3(normalized × castRareBonusMax)    // 默认 round3(normalized × 0.80)
rareBonusForDraw   = spot.rareBonus + castRarityBonus
```

到达等待时间（`now >= castEndsAtMs`）时，服务器才用 **当时的 `spot.rareBonus + castRarityBonus`** 与 `castLoadout.luck` 调 `FishGenerator.roll(...)` 抽取鱼种与重量/售价，设置 `hooked`，转入 BITE，回 `STATE BITE`；`biteDeadlineAtMs = castEndsAtMs + strikeWindowBaseMs + castLoadout.strikeBonusMs`。
鱼种权重公式：`baseWeight × (1 + (luck × 0.9 + rareBonusForDraw) × rarityOrdinal)`；稀有度序号为 COMMON=1、UNCOMMON=2、RARE=3、EPIC=4、LEGENDARY=5。默认满幅远投给 `rareBonusForDraw` 增加 +0.80。`powerPermille` 不影响拉锯公式。

`STRIKE` 后：创建 Fight（`loadout` 用 CAST 时快照的装备属性），`FIGHT_START` 的 `progress=0`；原 BITE 截止时间清空。`REEL_START/REEL_STOP` 只改变当前 fight 的 `reeling` 标志并触发立即 tick。

**拉锯规则（默认）：**

- 按住时：`progress += 12%/s × rod.power`；`tension += 23/s × 鱼难度 × (1 − line.stability)`。
- 松开时：`tension −= 24/s`（不低于 0）；`progress −= 1.2/s`（不低于 0）。
- `progress >= 100` → CAUGHT；`tension >= 100` → ESCAPED `reason:"TENSION"`；总时长 ≥ 45 s → ESCAPED `reason:"TIMEOUT"`。
- 等待提竿超时：ESCAPED `reason:"STRIKE_MISSED"`；不产生任何金币/渔获。
- 任何结束都会把阶段重置为 IDLE，`readyAtMs = 结算时刻 + castCooldownMs`（默认 600 ms）。`CAUGHT` 在成功提交事务后发出。

### 3.4 服务器 → 客户端帧

所有帧都含 `type` 与 `serverTimeMs`（以下省略）。除特别说明外，服务器只向触发该状态的那一条连接发送——**没有房间/全服广播**。

#### `HELLO`

```json
{ "type": "HELLO", "requiresAuth": true, "message": "欢迎来到潮汐渔港，请先登录。" }
```

#### `AUTH_OK`（仅认证成功后一次）

```json
{
  "type": "AUTH_OK",
  "player": {
    "id": 1, "username": "海风_42", "coins": 60, "playTimeSeconds": 0,
    "totalCatches": 0, "biggestWeightG": 0,
    "equipment": { "rodId": "rod_bamboo", "lineId": "line_hemp", "baitId": "bait_dough" },
    "inventory": ["rod_bamboo", "line_hemp", "bait_dough"],
    "loadout": { "power": 1.0, "luck": 0.0, "stability": 0.0, "strikeBonusMs": 0, "biteSpeed": 1.0 }
  },
  "catalog": {
    "spots": [
      {
        "id": "dawn_pier", "name": "晨雾码头", "englishName": "DAWN PIER",
        "tagline": "…", "description": "…", "accentColor": "#…",
        "minCatches": 0, "rareBonus": 0.0,
        "fish": [
          { "id": "…", "name": "…", "rarity": "COMMON",
            "minWeightG": 0, "maxWeightG": 0, "basePrice": 0, "difficulty": 0 }
        ]
      }
    ],
    "items": [
      { "id": "rod_bamboo", "name": "青竹钓竿", "slot": "ROD", "rarity": "COMMON",
        "price": 0, "power": 1.0, "luck": 0.0, "stability": 0.0,
        "strikeBonusMs": 0, "biteSpeed": 1.0, "starter": true, "description": "…" }
    ],
    "rarities": [
      { "id": "COMMON", "label": "普通", "color": "#a9c2cd", "baseWeight": 66.0 }
    ],
    "strikeWindowBaseMs": 1700,
    "castMinPowerPermille": 120,
    "castRareBonusMax": 0.8,
    "castMinDistanceMeters": 5.0,
    "castMaxDistanceMeters": 18.0
  }
}
```

- `catalog.spots` 含全部 3 个钓点，每个spot的 `fish` 是该钓点鱼种表（字段见上）；客户端用 `minCatches / rareBonus` 展示解锁与加成。
- `catalog.items` 每个物品字段：`id, name, slot (ROD|LINE|BAIT), rarity, price, power, luck, stability, strikeBonusMs, biteSpeed, starter, description`。
- `catalog.rarities` 每个字段：`id, label, color, baseWeight`（V0.2 删除了旧 `tideEnergy`）。
- `Player.loadout` 是当前装备的服务端结算属性：`power, luck, stability, strikeBonusMs, biteSpeed`。
- **不再有** `rooms / onlineCount / leaderboard` 字段。

#### `PLAYER_UPDATE`（BUY / EQUIP 成功）

```json
{
  "type": "PLAYER_UPDATE",
  "player": { "…同上 Player 结构，含最新 coins / equipment / inventory / loadout…": true },
  "notice": "已购入「鲜虾秘饵」，已放进背包。"
}
```

购买成功扣金币并加背包（不自动装备）；装备成功改变对应槽位的当前装备；`notice` 可直接作为 toast 展示。金币不足/已拥有/未拥有等错误通过 `ERROR` 返回（见 §3.5）。

#### `STATE` — CASTING

```json
{
  "type": "STATE", "phase": "CASTING",
  "castEndsAtMs": 1765949820000,
  "powerPermille": 1000,
  "castDistanceMeters": 18.0,
  "castRarityBonus": 0.8
}
```

`castEndsAtMs` 是服务器时间戳（毫秒）。客户端可显示“等待鱼讯”。`powerPermille/castDistanceMeters/castRarityBonus` 回显本次落点与加成，客户端应以服务端字段为准（不要只信任本地预览）。

#### `STATE` — BITE

```json
{ "type": "STATE", "phase": "BITE", "biteDeadlineAtMs": 1765949821700 }
```

客户端必须在 `biteDeadlineAtMs`（服务器时钟）之前发送 STRIKE。若本地时钟有偏差，用帧里的 `serverTimeMs` 计算 offset。

#### `FIGHT_START`

```json
{
  "type": "FIGHT_START",
  "fish": { "fishId": "crucian_carp", "name": "银鳞小鲫", "rarity": "COMMON", "weightGrams": 773, "valueCoins": 10 },
  "tension": 12.0,
  "progress": 0.0,
  "startedAtMs": 1765949821800,
  "fightTimeoutMs": 45000,
  "powerPermille": 1000,
  "castDistanceMeters": 18.0,
  "castRarityBonus": 0.8
}
```

`fish` 只在 BITE/FIGHT_START 时揭示；`fish` 字段：`fishId, name, rarity, weightGrams, valueCoins`。`tension` 保留一位小数；`progress` 为百分比 0…100。

#### `FIGHT_TICK`（FIGHTING 中约每 `tick-ms` 50 ms 一次）

```json
{ "type": "FIGHT_TICK", "tension": 35.4, "progress": 12.3, "reeling": true }
```

`reeling` 是服务器当前是否处于收线状态；客户端演示进度/张力条应以 tick 为准。

#### `CAUGHT`

```json
{
  "type": "CAUGHT",
  "fish": { "fishId": "moon_eel", "name": "月光鳗", "rarity": "RARE", "weightGrams": 2380, "valueCoins": 96 },
  "valueCoins": 96,
  "coins": 156,
  "personalBest": true,
  "player": { "…同 Player 结构，已更新 coins / totalCatches / biggestWeightG / playTimeSeconds / inventory / equipment / loadout…": true },
  "readyAtMs": 1765949835000,
  "spotId": "dawn_pier",
  "castPowerPermille": 1000,
  "castDistanceMeters": 18.0,
  "castRarityBonus": 0.8
}
```

成功结算在事务内完成（渔获插入、金币 + `fish.valueCoins`、累计渔获 +1、最大重量/个人最佳更新），然后返回 `CAUGHT`。`readyAtMs` 之后才能再 CAST。

#### `ESCAPED`

```json
{ "type": "ESCAPED", "reason": "TENSION", "message": "鱼线绷得太紧，断线了！记得松一松再收。", "readyAtMs": 1765949831000 }
```

`reason` 取值：

| reason | 触发 | 默认 message |
| --- | --- | --- |
| `STRIKE_MISSED` | 咬钩窗口截止仍未 STRIKE | 慢了一步，鱼儿吐钩溜走了。 |
| `TENSION` | 张力到 100% | 鱼线绷得太紧，断线了！记得松一松再收。 |
| `TIMEOUT` | 拉锯超过 45 s | 溜得太久，鱼儿脱钩游走了。 |

#### `PLAY_TIME`

```json
{ "type": "PLAY_TIME", "playTimeSeconds": 42 }
```

- 认证成功后开始计时，只在 WebSocket 连接期间累计。
- 服务器大约每 `playtime-flush-ms`（默认 10000 ms）检查一次，把新增的整秒写入 `users.play_time_seconds` 与 `play_sessions.duration_seconds`，然后给该连接发这个帧；断线/被踢/关服时把剩余整秒结算并把会话标记 `ended_at_ms`。
- `AUTH_OK.player.playTimeSeconds`、后续 `PLAYER_UPDATE.player.playTimeSeconds`、`CAUGHT.player.playTimeSeconds`、`PLAY_TIME.playTimeSeconds` 都是最新累计值。只发给本人，不是在线状态或多人动态。

#### `ERROR`

```json
{ "type": "ERROR", "code": "CAST_TOO_SOFT", "message": "甩竿幅度太小，鱼线没能甩出去。按住左键再挥动得更大一些。" }
```

`COOLDOWN` 额外带 `retryAfterMs`（距离可再次 CAST 的毫秒数）。服务端不会为正常错误断开连接（除认证失败/`KICKED`）。

#### `KICKED`

```json
{ "type": "KICKED", "reason": "DUPLICATE_LOGIN", "message": "你的账号在另一个窗口登录了，本窗口已断开。" }
```

随后 WebSocket 以 4001 关闭。旧连接中未结束的一竿作废，旧会话用时结算。

### 3.5 错误码（WebSocket `ERROR.code`）

| 错误码 | 触发 / 说明 |
| --- | --- |
| `INVALID_MESSAGE` | 非 JSON / 不是对象 / 缺少文本 `type` |
| `MESSAGE_TOO_LARGE` | 收到文本超过 4096 字符 |
| `AUTH_REQUIRED` | 未认证发送除 AUTH 外的指令 |
| `AUTH_FAILED` | AUTH 的 token 无效/过期，或读取档案失败 |
| `ALREADY_AUTHENTICATED` | 已认证后重复 AUTH |
| `UNKNOWN_MESSAGE` | 未知 type（包含已删除的 JOIN_ROOM / LEAVE_ROOM / CHAT 等旧多人指令） |
| `BUSY` | 当前非 IDLE 时发送 CAST / BUY / EQUIP（"这一竿还没结束…"或"请先收好这一竿…"） |
| `COOLDOWN` | 冷却中 CAST；额外 `retryAfterMs` |
| `SPOT_NOT_FOUND` | CAST 的 `spotId` 不存在 |
| `SPOT_LOCKED` | 累计渔获未达到该钓点 `minCatches` |
| `INVALID_CAST_POWER` | `powerPermille` 缺失或不在 0…1000（整数） |
| `CAST_TOO_SOFT` | `powerPermille < castMinPowerPermille`（默认 120） |
| `TOO_EARLY` | CASTING 期间 STRIKE |
| `NOT_READY` | 非 CASTING/BITE 状态 STRIKE（空闲或拉锯中） |
| `ITEM_NOT_FOUND` | BUY/EQUIP 的 itemId 不存在 |
| `ALREADY_OWNED` | BUY 已经拥有的装备 |
| `NOT_ENOUGH_COINS` | BUY 时金币不足 |
| `ITEM_NOT_OWNED` | EQUIP 尚未购买的装备 |
| `PK_MODE_INVALID` | `PK_ROOM_CREATE.mode` 不是 `SOLO_1V1` / `DUO_2V2` |
| `PK_CODE_REQUIRED` | `PK_ROOM_JOIN` 缺少房间码 |
| `PK_ROOM_NOT_FOUND` | 房间码不存在或已结束 |
| `PK_ROOM_FULL` | 房间已满（1v1 两人、2v2 四人） |
| `PK_ROOM_STARTED` | 房间已开局，不能再加入 |
| `PK_NOT_IN_ROOM` | 不在任何房间里却发送 `PK_ROOM_START` |
| `PK_NOT_HOST` | 非房主发送 `PK_ROOM_START` |
| `PK_ALREADY_STARTED` | 房间已开局后再次开始 |
| `PK_STORE_FAILED` | 开局写库失败（房间回到等待状态，可重试） |
| `INTERNAL_ERROR` | 未预期异常；不泄漏堆栈，客户端可重试/重连 |

> 行为提示：在 REEL_START / REEL_STOP 不是 FIGHTING 时服务器**静默忽略**（不返回错误），这样“松手/断线/刚结算”的竞态不会把正常流程变成噪声；真正的非法 CAST / BUY / EQUIP 才返回 ERROR。

### 3.6 PK 帧（服务端 → 客户端）

房间与比赛由服务端权威驱动；客户端只做展示，倒计时用 `serverTimeMs` 换算。

| `type` | 字段 | 时机 |
| --- | --- | --- |
| `PK_ROOM_STATE` | `code, mode, players, phase, hostName, members[{name,team,bot,host,connected}], canStart` | 创建/加入/离开房间、有人进出、房主开局 |
| `PK_ROOM_CLOSED` | `code?, message` | 房主离开导致解散，或自己离开房间 |
| `PK_MATCH_START` | `matchId, code, mode, phase, startsAtMs, endsAtMs, myTeam, rows[{name,team,bot,me}]` | 开局（倒计时）与正式开赛各广播一次；重连时补发 |
| `PK_TICK` | `matchId, remainingMs, scoreA, scoreB, rows[{name,team,bot,catches,value}]` | 比赛进行中每秒一次 |
| `PK_RESULT` | `matchId, mode, code, winner, scoreA, scoreB, durationMs, rows[{name,team,bot,catches,value,bestValue,connected}]` | 30 秒窗口结束、结算写库之后 |

- 计分口径：**只有比赛进行中（`RUNNING`）由 `CAUGHT` 结算的鱼**按 `valueCoins` 计入个人与队伍总分；开赛前/结束后的渔获不计。
- PK 期间咬钩更快（`fishing.pk-bite-min-ms` / `pk-bite-max-ms`，默认 450/1100 ms），普通垂钓不受影响。
- 机器人按 6–11 秒一条的节奏自行“钓到”鱼并计分；2v2 单人可以开局，空位自动补齐机器人。
- 比赛中断线：该成员标记 `disconnected` 并停止计分，比赛照常结算；重连后会收到 `PK_MATCH_START` 继续同步。

---

## 4. 持久化与用时

- MySQL 8 表由 Flyway 迁移创建；重要字段：`users.coins/total_catches/biggest_weight_g/play_time_seconds`、`play_sessions.duration_seconds/ended_at_ms`、`catches.fish_id/rarity/weight_g/value_coins`、`user_items`、`user_equipment`、`auth_sessions.token_hash/expires_at_ms`。
- PK 记录：`pk_match(room_code, mode, status, started_at, ended_at, duration_ms, score_a, score_b, winner)` 与 `pk_participant(match_id, slot, player_id, display_name, team, is_bot, catches, total_value, best_value, disconnected)`。开局时写入 `RUNNING` 行，结算时更新为 `FINISHED`；服务中途崩溃会留下 `RUNNING` 行，不会被战绩接口返回。
- 用时只在实际 WebSocket 连接期间累计，不是“账号注册时长”，也不是“离线挂机时长”；HTTP 查询名录不会增加用时。
- 渔获结算、购买、装备在服务端事务中执行；购买/结算会锁用户行，防止并发扣款或重复发奖。
- 进程重启：进行中的钓鱼阶段、冷却、内存连接全部丢失；账号、金币、装备、统计、用时、渔获记录持久化不丢。
- 同一账号同一时间只保留一条经过认证的 WebSocket 连接；HTTP 令牌可在多个标签页登录（新 WS 会踢旧 WS）。

---

## 5. 迁移自 V0.1 的差异

| V0.1（已移除） | V0.2 |
| --- | --- |
| `JOIN_ROOM`, `LEAVE_ROOM`, `ROOM_LEFT`, `ROOM_STATE`, `LOBBY` | 全部删除；WebSocket 仅单人状态；无效指令 → `ERROR UNKNOWN_MESSAGE` |
| `CHAT`, `CHAT_EMPTY/TOO_LONG/TOO_FAST`, `FeedEntry` | 全部删除（没有聊天、快捷短语、直播动态） |
| 共享潮汐充能、`tideTriggered`、黄金鱼潮、`Rarity.tideEnergy` | 全部删除；稀有加成只来自钓点 + 本次远投 |
| `LeaderboardDto / EntryDto`、`leaderboard` 字段、三榜 | 删除；用 `GET /api/anglers` 异步名录替代（展示进度/用时/装备） |
| 旧版 CAST 只表示抛竿动作，没有力度 | `{ "type":"CAST", "spotId":"dawn_pier", "powerPermille": 476 }`，`powerPermille` 必填且服务端校验 |
| `CAUGHT` 带 `tideTriggered` | `CAUGHT` 带 `spotId, castPowerPermille, castDistanceMeters, castRarityBonus`，无 `tideTriggered` |
| `AUTH_OK` 带 rooms / onlineCount / leaderboard | `AUTH_OK` 只含 `player` 与 `catalog`（catalog 新增 4 个 cast 配置） |
| 第三人称头像、他人竿/浮漂、玩家定位 | 第一人称本地鱼竿/手/浮漂；不再有他人实时模型 |

---

## 6. 调试与验证入口（只读）

浏览器控制台/自动化测试可读：

```js
window.__tideHarbor.getViewAngles()   // { yaw, pitch }（弧度，第一人称）
window.__tideHarbor.getSceneState()   // { mode, bobberMode, charging, chargePower, reeling,
                                      //   fish: { fishId, rarity, phase, usingCustom, worldLength, position } | null,
                                      //   biteShadowVisible, shake: { yaw, pitch, roll, amplitude, pulse, rarity, active } }
window.__tideHarbor.getFishingState() // { spotId, phase, holding, pendingAction, pointerLocked, compatMode,
                                      //   gesture?, gesturePhase, sweetWindow, swingSensitivityRatio,
                                      //   cinematic, modalKind, lastCast?, ready, anglersLoaded, anglerCount }
window.__tideHarbor.getStruggleProfiles() // 每种稀有度的镜头挣扎幅度/频率表（只读）
```

这些对象只读、不包含令牌/密码，不参与规则判定；`frontend/e2e/smoke.mjs` 用它们验证 Pointer Lock、视角旋转、手势/落点数据与阶段切换。`compatMode` 表示浏览器拒绝了 Pointer Lock、客户端已切换为无需锁定鼠标的兼容输入（鼠标在水面移动环顾 / 按住左键拖动甩竿）；该模式只改变客户端输入方式，发出的仍是同一套 `CAST` / `STRIKE` / `REEL_*` WebSocket 指令与服务器校验。正式联调请以本文档的真实 HTTP/WS 帧为准。

**V0.3 客户端新增的状态（线上协议不变）**：`gesture.phase` 为 `outbound`（甩出中）/`recoil`（回收中），松手时发送的 `powerPermille` 就是松手当下的力度；回落到 12% 以下本次作废、不发送 `CAST`。`fish` / `shake` / `cinematic` 只描述鱼的 3D 演出与镜头摇晃，服务器不感知；`CAST.powerPermille`、`STRIKE`、`REEL_*` 与所有判定仍与 V0.2 完全一致。
