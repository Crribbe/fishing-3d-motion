# 手柄 ↔ PC 通信协议 v0.1

> 传输：Wi-Fi 局域网（或本机调试）上的 WebSocket（正式用 `wss://`，本机调试可用 `ws://`）
> 格式：UTF-8 JSON 文本帧（一条消息 = 一个 JSON 对象）
> 版本：`v: 0`（v0.1）。字段只增不删，新增字段保持向后兼容。
> 实现：`controller/mobile/web-controller/index.html`（发送端）、`controller/pc-receiver-demo/server.py`（PC 端）

## 1. 端点与角色

| 端点 | 角色 | 说明 |
| :--- | :--- | :--- |
| `wss://<PC-IP>:8443/ws?role=phone` | controller（手机 / 模拟器） | 发送传感器数据 |
| `wss://<PC-IP>:8443/ws?role=monitor` | monitor（PC 监视页面） | 接收广播 |

服务端行为：

- 收到 phone 的 `hello` / `motion` / `orient` / `stats` → 转发给所有 monitor；
- 收到 phone 的 `ping` → 只回 `pong`（不转发）；
- phone 连接 / 断开 / 发 `hello` → 向所有 monitor 广播 `status`；
- monitor 连接时，立即收到一条当前 `status`；
- 阶段二起：PC 端算法生成 `event`，由服务端广播给所有 monitor（以及后续的游戏客户端）。

## 2. 通用约定

- 每条消息都有 `"v": 0`（协议版本）和 `"type"`。
- 数值四舍五入到 3 位小数；无数据的字段用 `null`，不要省略。
- 时间戳 `t`：**手机端页面启动后的毫秒数**（`performance.now()`，浮点，相对时间）。
  它是单调时钟，只用于排序、采样间隔与超时判断，不跨设备比较绝对时间。
  - `event` 例外：它由 PC 端生成，其 `t` 是 PC 端时钟（毫秒，自 PC 接收端启动起算）。
- 坐标系：W3C Device Orientation 约定 —— 屏幕朝上、竖屏时：x 轴向右、y 轴向上（屏幕顶部）、z 轴垂直屏幕向外。
- 单位：加速度 m/s²；角速度 °/s；角度 °。

## 3. 消息一览

| `type` | 方向 | 说明 |
| :--- | :--- | :--- |
| `hello` | phone → PC → monitor | 控制器注册：设备名、UA |
| `motion` | phone → PC → monitor | `devicemotion` 事件（加速度 + 角速度） |
| `orient` | phone → PC → monitor | `deviceorientation` 事件（姿态角） |
| `stats` | phone → PC → monitor | 发送端统计：到达率、RTT |
| `ping` / `pong` | phone ↔ PC | 延迟测量 |
| `status` | PC → monitor | 控制器连接状态（服务端生成） |
| `event` | PC → monitor | 动作事件（阶段二起，由 PC 端算法生成并广播） |

## 4. 消息定义

### 4.1 hello（手机 → PC → monitor）

```json
{
  "v": 0,
  "type": "hello",
  "role": "phone",
  "device": "iPhone",
  "ua": "Mozilla/5.0 ..."
}
```

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `role` | string | 固定为 `"phone"`（保留字段，便于后续扩展多角色） |
| `device` | string | 自识别的设备名（iPhone / iPad / Android / 模拟器 …） |
| `ua` | string | `navigator.userAgent`，调试用 |

### 4.2 motion（手机 → PC → monitor）

```json
{
  "v": 0,
  "type": "motion",
  "seq": 42,
  "t": 12345.6,
  "acc":  { "x": 0.12, "y": -0.34, "z": 9.78 },
  "accg": { "x": 0.01, "y": 0.02, "z": -0.03 },
  "rot":  { "alpha": 0.1, "beta": -0.2, "gamma": 0.3 },
  "interval": 16.7
}
```

| 字段 | 说明 |
| :--- | :--- |
| `seq` | motion 消息序号，从 1 递增（丢包 / 乱序判断用） |
| `t` | 采样时间（手机时钟，ms） |
| `acc` | `accelerationIncludingGravity`（含重力），m/s² |
| `accg` | `acceleration`（线性加速度，去重力）；浏览器不提供时为 `null` |
| `rot` | `rotationRate`（α 绕 z / β 绕 x / γ 绕 y），°/s；不可用时为 `null` |
| `interval` | 浏览器报告的采样间隔 ms；不可用时为 `null` |

### 4.3 orient（手机 → PC → monitor）

```json
{
  "v": 0,
  "type": "orient",
  "seq": 17,
  "t": 12352.1,
  "alpha": 123.4,
  "beta": 5.6,
  "gamma": -2.3
}
```

| 字段 | 说明 |
| :--- | :--- |
| `seq` | orient 消息序号（独立计数） |
| `alpha` | 绕 z 轴旋转 °（0–360），手机朝向 |
| `beta` | 绕 x 轴旋转 °（−180–180），前后倾 |
| `gamma` | 绕 y 轴旋转 °（−90–90），左右倾 |

### 4.4 stats（手机 → PC → monitor）

```json
{ "v": 0, "type": "stats", "t": 14000.0, "rate": 59, "rtt": 12.4, "sent": 1247 }
```

| 字段 | 说明 |
| :--- | :--- |
| `rate` | 过去 1 秒发送的 motion 消息数（整数，近似采样率 Hz） |
| `rtt` | 最近一次 ping/pong 往返时间 ms；尚无则为 `null` |
| `sent` | 本次采集累计发送的传感器消息总数（motion + orient） |

### 4.5 ping / pong（手机 ↔ PC）

```json
{ "v": 0, "type": "ping", "t": 13000.0 }
{ "v": 0, "type": "pong", "t": 13000.0 }
```

手机每 1 秒发一次 `ping`（`t` 为发送时的手机时钟）；PC 原样回带 `t`；手机端 `rtt = performance.now() - t`。

### 4.6 status（PC → monitor，服务端生成）

```json
{
  "v": 0,
  "type": "status",
  "controller": { "connected": true, "device": "iPhone", "count": 1 }
}
```

| 字段 | 说明 |
| :--- | :--- |
| `connected` | 当前是否有手机连接 |
| `device` | 最近注册的控制器设备名（未收到 hello 时为 null） |
| `count` | 当前连接的控制器数量 |

### 4.7 event（PC → monitor，阶段二起使用）

```json
{ "v": 0, "type": "event", "name": "cast", "t": 20100.5, "confidence": 0.92 }
```

| 字段 | 说明 |
| :--- | :--- |
| `name` | 动作名：`cast`（抛竿）、`lift`（提竿）、`reel`（收线）、`calibrate`（校准） |
| `t` | PC 端生成时刻，毫秒（自 PC 接收端启动起算的单调时钟） |
| `confidence` | 置信度 0–1（可选） |

`event` 由 PC 端的姿态解算 / 动作识别算法生成（手机端只发送原始数据，不做动作识别），
由服务端广播给所有 monitor，后续阶段也会推给游戏客户端。

## 5. 典型时序

```text
手机页面                   PC 服务                          监视页面
   │── WebSocket 连接 ─────────►│                               │
   │                           │── status(connected:true, device:null) ─►│
   │── hello ──────────────────►│── status(device:"iPhone") ────────────►│
   │                           │── hello（转发）────────────────────────►│
   │── motion（约 60 Hz）──────►│── motion ─────────────────────────────►│
   │── orient（约 60 Hz）──────►│── orient ─────────────────────────────►│
   │── ping ───────────────────►│── pong ───────────────────────────────►│（不回显给监视页）
   │── stats（1 Hz）───────────►│── stats ──────────────────────────────►│
   │── 关闭连接 ────────────────►│── status(connected:false) ────────────►│
```

> 注：monitor 连接时会先收到一条当前 `status`；若此时已连接手机，不会再收到 `device:null` 那一条。

## 6. 带宽估算

按 §4 示例的紧凑 JSON：`motion` 一条约 180–200 字节、`orient` 一条约 80–95 字节；
两者同时按 60 Hz 发送约 **15–17 KB/s**，局域网 Wi-Fi 完全无压力。

## 7. 版本演进

| 版本 | 变更 |
| :--- | :--- |
| v0.1 | 第一阶段：hello / motion / orient / stats / ping / pong / status；预留 event |
| v0.2（规划） | PC 端姿态解算 / 动作识别启用，生成 `event` 广播给 monitor 与游戏客户端；校准消息 |
