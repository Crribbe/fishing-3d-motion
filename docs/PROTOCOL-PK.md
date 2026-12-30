# PK 对战 · Netty 协议（V1.0）

服务端：`com.tideharbor.fishing.netty.NettyPkServer`，默认端口 **9001**（`FISHING_NETTY_PORT` 可覆盖）。
传输：WebSocket，文本帧，**一行一个 JSON**（客户端发送 `JSON.stringify(msg)` 即可）。

## 1. 连接与认证

```
ws://<host>:9001/ws
```

连接后第一帧必须是 AUTH：

```json
{"type":"AUTH","token":"<登录接口返回的 token>"}
```

成功：

```json
{"type":"AUTH_OK","playerId":12,"name":"海风_CHSUR"}
```

失败（随后连接关闭）：

```json
{"type":"ERROR","code":"AUTH_FAILED","message":"登录已失效，请重新登录。"}
```

认证成功后，如果玩家还在房间里，服务端会立刻补发一次 `PK_ROOM_STATE`（断线重连快照）。

## 2. 房间指令（客户端 → 服务端）

| type | 字段 | 说明 |
| --- | --- | --- |
| `PK_ROOM_CREATE` | `mode`: `1v1` / `2v2` | 创建房间，房主自动入队 |
| `PK_ROOM_JOIN` | `code` | 用 6 位房间码加入 |
| `PK_ROOM_START` | — | 仅房主；空位自动补 BOT |
| `PK_ROOM_LEAVE` | — | 离开房间 |
| `PK_SNAPSHOT` | — | 请求当前房间状态 |
| `PING` | — | 心跳，服务端回 `PONG` |

## 3. 下行事件（服务端 → 客户端）

| type | 说明 |
| --- | --- |
| `PK_ROOM_STATE` | 房间状态（成员、队伍、阶段、倒计时） |
| `PK_ROOM_CLOSED` | 房间解散 |
| `PK_MATCH_START` | 开局，进入 30 秒计分窗口 |
| `PK_TICK` | 每秒剩余时间 / 比分 |
| `PK_RESULT` | 结算（双方得分、胜者） |
| `PONG` | 心跳回应 |
| `ERROR` | `code` + `message`，如 `PK_ROOM_FULL`、`PK_NOT_HOST` |

## 4. 断线与重连

- 客户端每 30 秒内至少发一次 `PING`；服务端 300 秒无入站帧才断开
- 连接断开后客户端指数退避重连（0.5s → 5s）
- 重连后重新 `AUTH`，服务端回房间快照，座位保留

## 5. 与旧通道的关系

浏览器地址加 `?pk=legacy` 时，PK 指令回退到原有 Spring WebSocket（8080 `/ws`），便于演示兜底。
