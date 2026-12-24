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
| v0.2 | 第二阶段：新增 `pose` / `calib`，正式启用 `event`；新增 `role=game` 订阅通道；CSV 录制/回放 |

---

## 8. v0.2 增量（第二阶段：姿态解算 + 动作识别）

### 8.1 版本与时钟域

- 新消息（`pose` / `event` / `calib`）的 `"v": 1`；v0.1 消息字段原样保留。
- 两个时钟域：
  - `phone_t`：手机 `performance.now()`（v0.1 的 `t`，不变）；
  - `pc_t`：PC 端 `time.perf_counter()` × 1000，接收端进程启动起算的单调毫秒。
    **`pose` / `event` / `calib` 的 `t` 均为 `pc_t`**。
- 服务端不校验手机消息的 v 值：旧手机（v:0）照常工作。

### 8.2 pose（PC → monitor / game，约 30 Hz）

PC 端互补滤波姿态解算的连续输出，供监视页画鱼竿、游戏做连续输入。

```json
{ "v": 1, "type": "pose", "seq": 101, "t": 20150.2,
  "quality": "ok", "rod_tilt": 42.3, "rod_dir": 118.6,
  "roll_rate": -12.4, "roll_deg": 315.0, "src": "live" }
```

| 字段 | 说明 |
| :--- | :--- |
| `quality` | `uncalibrated`（初始）/ `calibrating`（姿态收敛中）/ `ok` / `lost`（>1s 无 motion） |
| `rod_tilt` | 竿仰角：竿轴（设备 +y，竖屏）与水平面夹角 °（−90..90），滤波后 |
| `rod_dir` | 竿水平朝向 °（0–360），来自 deviceorientation.alpha 的 EMA（信息性，检测不依赖） |
| `roll_rate` | 绕竿轴角速度（rot.gamma 去零偏 + 低通）°/s |
| `roll_deg` | 自最近一次 reel/start 起累计的绕竿转角 °（0–360，驱动线轮动画） |
| `src` | `live` / `replay`（回放转播时由回放器置位） |

### 8.3 event（PC → monitor / game，正式启用）

动作事件由 **PC 端检测器生成**（手机只发原始数据）。`confidence < 0.5` 的事件只写录制 CSV、不广播。

```json
{ "v": 1, "type": "event", "seq": 7, "name": "cast", "t": 21300.4, "confidence": 0.93,
  "detail": { "peak_back_dps": 242.2, "fwd_speed_dps": 218.7, "duration_ms": 278,
              "elev_start_deg": 54.4, "amp_back_deg": 21.3, "power_permille": 406, "axis": "beta" },
  "src": "live", "device": "iPhone" }
```

| `name` | 检测逻辑 | `detail` |
| :--- | :--- | :--- |
| `cast` 抛竿 | β 轴双相：合格后摆（积分角 ≥ `cast_a_back_min` 且峰值 ≥ `cast_t_back_min`，竿抬角 ≥ `cast_elev_min`）→ 500ms 内反向前摆过阈 | `peak_back_dps` / `fwd_speed_dps` / `duration_ms` / `elev_start_deg` / `amp_back_deg` / `power_permille` |
| `lift` 提竿 | β 轴单相脉冲：起跳即发，要求低竿位（≤ `lift_elev_max`）+ 前 500ms 无预摆 | `peak_gyro_dps` / `jerk` |
| `reel` 收线 | γ 轴交替半圈计数：3 个合格半圈 → `phase:"start"`；每半圈 → `phase:"tick"`（`direction` ±1、`deg`、`hz`）；空隙 >800ms → `phase:"stop"` | `phase` + `half_turns` / `direction` / `deg` / `hz` |

> **游戏对接（v0.3 增补）**：`cast.detail.power_permille`（120–1000）由后摆峰值速度线性映射
> （`cast_power_speed_lo`→下限 120，`cast_power_speed_hi`→1000，见 `gesture/config.py`），
> 游戏端可直接作为 `CAST.powerPermille` 使用。`event → 游戏指令`（CAST / STRIKE / REEL_START / REEL_STOP）
> 的完整映射与联调步骤见 [game-integration.md](./game-integration.md)。

检测参数集中在 `controller/pc-receiver-demo/gesture/config.py`（可被 `gesture/config.json` 覆盖），
用 `python -m gesture.sweep` 对真机录制数据做网格扫描调参。

### 8.4 calib（双向：手机 ⇄ PC）

手机页「校准」按钮 → PC 端 3 秒竖直握竿采样 → 估计陀螺零偏与倾角零偏。

```json
// 手机 → PC（请求）
{ "v": 0, "type": "calib", "action": "request", "mode": "rod_up", "t": 15230.1 }
// PC → 手机（直发）+ monitor（广播）
{ "v": 1, "type": "calib", "state": "started", "t": 15231.0, "mode": "rod_up", "duration_ms": 3000 }
{ "v": 1, "type": "calib", "state": "done", "t": 18235.2,
  "result": { "tilt_offset": 1.2, "gyro_bias": {"x": 0.01, "y": -0.03, "z": 0.02}, "sign_tilt": 1 } }
{ "v": 1, "type": "calib", "state": "failed", "t": 18235.2, "reason": "检测不到竖直握持（|a_y|/|a|=0.31 < 0.85）" }
```

另外姿态模块会在**静置 ≥1s 时自动更新陀螺零偏**（无需手动校准也能保持精度）。

### 8.5 服务端角色扩展

| 端点 | 角色 | 收到 |
| :--- | :--- | :--- |
| `ws?role=game` | 游戏客户端（wjj） | 仅 `status` / `pose` / `event` |

手机伪造防护：`FORWARDED_PHONE_TYPES` 移除 `event`（事件只能由 PC 生成），加入 `calib`。

### 8.6 CSV 录制与离线回放

- `python server.py --record` 后，每个手机连接在 `recordings/<时间戳>/session-<n>.csv` 落盘
  （motion / orient / pose / event 统一宽表，`pc_t_ms` 为排序键），`meta-<n>.json` 记录设备与统计。
- `python -m gesture.replay <session.csv>`：离线重放（与线上同一份管线代码）。
- `python -m gesture.evaluate <session.csv> --labels labels.csv`：与人工打点对齐，输出 TP/FN/FP 与触发延迟。
- `python -m gesture.sweep <session.csv> --labels ... --param 参数=值1,值2,...`：阈值网格扫描。
- `recordings/` 已加入 `.gitignore`（数据量大，不入库）。

### 8.7 向后兼容规则

1. 新增类型 `pose` / `calib`；旧监视页忽略未知 type，新旧页面可同时在线。
2. 旧手机（v:0 协议、无校准按钮）+ 新 PC：照常工作，仅没有手动校准。
3. 新手机 + 旧 PC：`calib` 请求被静默丢弃，手机 3 秒未收到 `calib/state` 时提示升级 PC 端。

---

## 9. v0.3 增量（蓝牙 BLE 传输层协议）

面向无 Wi-Fi / AP 隔离 / 后续 ESP32 & Arduino 开发板场景，新增 **BLE GATT 传输层**。
手机原生 App（Android Peripheral）与未来开发板固件共用同一套 GATT UUID 与二进制帧格式；
PC 端 `ble_receiver.py`（基于 `bleak`）将收到的 BLE 数据解码为与 v0.1/v0.2 完全等价的消息字典，喂入共享的 `ControllerSession`，**监视页与 3D 游戏客户端零改动**。

### 9.1 GATT Service 与特征值

| 项目 | UUID | 方向 / 属性 | 用途 |
| :--- | :--- | :--- | :--- |
| Service | `a7b50001-3d4e-4b9a-9f12-546964654861` | Primary Service | 广播主包携带该 128-bit UUID（设备名放 ScanResponse） |
| Sensor Notify | `a7b50002-3d4e-4b9a-9f12-546964654861` | Phone/MCU → PC (`NOTIFY`) | 紧凑小端序二进制 IMU 帧（≤20 字节） |
| Control TX | `a7b50003-3d4e-4b9a-9f12-546964654861` | Phone/MCU → PC (`NOTIFY`) | UTF-8 NDJSON 控制消息（`hello` / `calib` / `label` / `stats` / `ping`） |
| Command RX | `a7b50004-3d4e-4b9a-9f12-546964654861` | PC → Phone/MCU (`WRITE` / `WRITE_NO_RESPONSE`) | UTF-8 NDJSON 下行响应（`calib` 状态 / `pong`） |

### 9.2 二进制传感器帧（Sensor Notify，小端序）

单包严格控制在 **≤20 字节**（BLE 4.0 默认 ATT 载荷上限），不依赖 MTU 协商即可零分片稳定跑 50–60 Hz：

- **`0x01` Motion 帧（20 字节，`<BBHIhhhhhh`）**

  | 偏移 | 类型 | 字段 | 换算与说明 |
  | :---: | :--- | :--- | :--- |
  | `0` | `uint8` | `frame_type` | 固定 `0x01` |
  | `1` | `uint8` | `flags` | bit 0 (`0x01`) = 是否含陀螺仪；为 0 时解码 `rot = null` |
  | `2..3` | `uint16` | `seq16` | 循环序号（PC 端自动展开为单调递增 `seq`） |
  | `4..7` | `uint32` | `t_ms` | 发送端单调时钟 ms（PC 端由相邻帧差值推导 `interval`） |
  | `8..13` | `int16 × 3` | `ax, ay, az` | 原始值 / `100.0` → m/s²（覆盖 ±327.67 m/s²） |
  | `14..19` | `int16 × 3` | `rα, rβ, rγ` | 原始值 / `10.0` → °/s（覆盖 ±3276.7 °/s；轴向与 W3C 一致） |

- **`0x02` Orient 帧（14 字节，`<BBHIhhh`）**
  - `frame_type=0x02`、`flags=0`、`seq16`、`t_ms`、`alpha/beta/gamma`（`int16 × 3`，原始值 / `10.0` → °），BLE 下建议节流至 ~15 Hz。

### 9.3 控制通道与 `status` 增补

- Control TX / Command RX 均以 `\n` 作为消息边界，按 `max(20, MTU - 3)` 字节切片传输，接收端先按字节缓冲再按 `\n` 解码 UTF-8 JSON。
- `status.controller` 新增可选字段 `transport`（`"ws"` 或 `"ble"`，无控制器时为 `null`），向后兼容旧订阅端。
