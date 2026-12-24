# 外设体感手柄联接方案设计（v0.1）

> 负责人：xyh ｜ 模块：`controller/`、`docs/hardware/`
> 状态：v0.1 方案已实现（手机 HTTPS 网页 + Wi-Fi WebSocket + PC 实时显示）；后续 Android App（Wi-Fi + BLE 双模）、ML（1D-CNN）、游戏对接均已落地，BLE 协议见 [protocol.md](./protocol.md) §9
> 关联文档：[通信协议 protocol.md](./protocol.md) · 运行说明：[controller/pc-receiver-demo/README.md](../../controller/pc-receiver-demo/README.md)

## 1. 目标与范围

按 [项目目标.md](../../项目目标.md) 要求：体感外设手柄（必须项）采用 **手机 + Wi-Fi + 蓝牙** 方案（本项目聚焦手机端，**不做 ESP32 / Arduino 开发板固件**），采集空间数据、运算后传给电脑端的 3D 钓鱼游戏。

本文档回答四个问题：

1. 手机手柄做成什么形态？→ 决策 1
2. 手柄与电脑怎么联接？→ 决策 2
3. 采集什么数据、如何运算？→ 决策 3
4. 数据如何交给游戏客户端？→ 决策 4

第一阶段聚焦 **手机（HTTPS 网页）→ Wi-Fi → PC 实时显示** 的联通验证，对应「当天检查作业：游戏攻坚 —— 外设部分（手机或开发板与电脑的联接）」。

## 2. 总体架构

```text
┌──────────────────────── 手机端 controller/mobile/web-controller/ ────────────────────────┐
│  HTTPS 网页（现代手机浏览器通用）                                                         │
│                                                                                          │
│  devicemotion（acc / rot）─┐                                                              │
│  deviceorientation（αβγ）──┤─► 采集 + 时间戳 + 序号 ─► WebSocket 客户端 ──┐                │
│  ─► 原始数据直发（研究阶段不在手机端做运算）                                │                │
└───────────────────────────────────────────────────────────────────────────┼────────────────┘
                                                      同一 Wi-Fi 局域网（wss://）
                                                                            ▼
┌──────────────────────── PC 端 controller/pc-receiver-demo/ ──────────────────────────────┐
│  FastAPI + Uvicorn（HTTPS）                                                               │
│   ├─ /                  → PC 实时监视页面（数值卡片 + 波形图 + 采样率 + RTT）              │
│   ├─ /phone             → 手机端页面                                                       │
│   ├─ /ws?role=phone     → 接收控制器数据并转发给监视页面                                    │
│   ├─ /ws?role=monitor   → 向监视页面广播                                                   │
│   └─ /api/info          → 本机局域网访问地址（供监视页展示手机访问链接）                     │
│                                                                                           │
│  阶段二（已实现）：滤波 → 互补滤波姿态解算 → 动作识别（cast / lift / reel）→ pose / event     │
│  阶段二·ML（已实现）：1D-CNN 主检测器（20 维特征 + RF 对照），App 录制数据训练（见 ml-design）  │
│  阶段三/四（已实现）：Android App（Wi-Fi + BLE 双模）；ws?role=game → wjj 的 3D 钓鱼客户端      │
│  阶段五（已实现）：蓝牙 BLE（GATT 二进制帧 + NDJSON 控制通道，protocol.md §9）                 │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. 关键技术决策

### 决策 1：手机端形态 —— 先 HTTPS 网页，再原生 App

| 方案 | 平台覆盖 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **HTTPS 网页（DeviceMotion）** | 手机浏览器（Chrome / Safari 等） | 一套代码、免安装、免开发者账号 | 需 HTTPS；传感器权限弹窗；约 60 Hz；不能后台 | **第一阶段采用（保留为备用）** |
| Android 原生（Kotlin） | Android | 传感器访问完整、可后台、可蓝牙 BLE 外设 | 仅 Android，另写一套 | **第三阶段采用（Wi-Fi + BLE 双模）** |
| Flutter / React Native | 跨平台 | 一套代码、原生传感器 | 仍是另一套技术栈，BLE 外设能力受限 | 备选，不采用 |

路线：**HTTPS 网页（阶段一）→ Android 原生 App（阶段三/五，Wi-Fi + BLE 双模）**。**不做 iOS 原生 App**（iOS 浏览器仍可使用网页版备用）。

### 决策 2：手柄 ↔ 电脑联接方式 —— Wi-Fi + WebSocket（后续补蓝牙）

| 方式 | 延迟 | 浏览器可用 | 备注 |
| :--- | :--- | :--- | :--- |
| **Wi-Fi + WebSocket** | 低（局域网 ~10–30 ms） | ✅ | **阶段一采用**；PC 一个服务同时托管页面与数据通道 |
| Wi-Fi + UDP | 最低 | ❌ 浏览器发不了 UDP | 原生 App 阶段可选 |
| 蓝牙 BLE | 中 | ❌ 浏览器 Web Bluetooth 支持有限（本方案用 Android 原生 App 做 GATT 外设） | ✅ 阶段五已接入：Android App（BLE Peripheral）↔ PC `bleak`（protocol.md §9） |
| USB / adb | 低 | 仅调试 | 开发辅助 |

结论：**Wi-Fi 局域网 + WebSocket（wss）**，**蓝牙 BLE** 作为第二种联接方式（Android App 双模，免 Wi-Fi / 证书 / 系统配对）。

### 决策 3：采集什么数据、如何运算

浏览器可获取的传感器量（W3C Device Orientation 事件）：

| 事件 | 字段 | 单位 | 用途 |
| :--- | :--- | :--- | :--- |
| `devicemotion` | `accelerationIncludingGravity` {x,y,z} | m/s² | 重力 → 倾角；摆动手势 |
| | `acceleration` {x,y,z} | m/s² | 去重力的线性加速度（部分浏览器为 null） |
| | `rotationRate` {alpha,beta,gamma} | °/s | 角速度 → 互补滤波 / 收线动作 |
| `deviceorientation` | `alpha / beta / gamma` | ° | 系统融合后的姿态角 |

运算分阶段：

- **阶段一（已实现）**：原始数据采集 + 时间戳 + 序号 + 直传；PC 端显示数值 / 波形 / 采样率 / RTT，并计算示意倾角 `θ = arccos(|a_z| / |a|)`（设备 z 轴与竖直方向的夹角，与符号约定无关）。
- **阶段二（已实现）**：低通滤波 → 互补滤波姿态解算（单位向量形式，τ=0.4s）→ 动作识别（抛竿 / 提竿 / 收线的阈值状态机）→ 输出 `pose`（30Hz 连续姿态流）与 `event`（动作事件）；全部参数集中在 `gesture/config.py`，支持录制 CSV → 离线回放 → 网格扫描调参。**待办**：真机数据调参（sweep）。
- **阶段二·ML（规划）**：录制带标签数据后训练手势分类器——主方案：20 维物理特征 + RandomForest；对照：1D-CNN（窗口 1.5s×6 通道）；按 session 分组交叉验证；规则基线用于弱标注与低置信度兜底。
- **原则**：研究阶段**手机只发原始数据，运算放 PC 端（Python）** —— 便于离线调参、回放录制数据；Wi-Fi 与 BLE 两条链路复用同一套算法。

### 决策 4：数据如何交给游戏客户端

| 层次 | 方式 | 说明 |
| :--- | :--- | :--- |
| 应用层协议 | PC 端把控制状态通过本地 WebSocket 推给游戏 | 引擎无关（Unity / Godot / Web / Python 均可用），**推荐** |
| 系统层虚拟手柄 | vgamepad / ViGEm 模拟 Xbox 手柄 | 游戏按标准手柄输入即可；需装驱动 |
| 键盘模拟 | 把动作映射成按键 | 游戏本就要求兼容键盘；兜底方案 |

待 wjj 的客户端技术栈确定后，在 `protocol.md` 的基础上约定「手柄状态 → 游戏输入」的映射。

## 4. 目录规划

```text
controller/
├── mobile/
│   ├── web-controller/      # 手机端 HTTPS 网页（阶段一）
│   └── android/             # Android 原生 App：Wi-Fi + BLE 双模（阶段三/五）
└── pc-receiver-demo/        # PC 端接收服务（WS + BLE bleak）+ 实时监视页 + 模拟器
docs/hardware/
├── hardware-link-design.md  # 本文档：方案选型与架构
└── protocol.md              # 手柄 ↔ PC 通信协议 v0.3（含 BLE §9）
```

## 5. 分阶段计划

| 阶段 | 内容 | 交付物 | 状态 |
| :---: | :--- | :--- | :--- |
| 1 | 手机 HTTPS 网页 + Wi-Fi WebSocket + PC 实时显示 | `controller/mobile/web-controller/`、`controller/pc-receiver-demo/`、`protocol.md` | ✅ 已实现 |
| 2 | 姿态解算 + 动作识别（抛竿 / 提竿 / 收线） | `gesture/` 算法模块 + 录制回放 + 单元/端到端测试 | ✅ 已实现（待真机调参） |
| 2·ML | 手势分类器（1D-CNN 主 / 特征+RF 对照） | `ml/` 模块 + 训练/评估脚本 + App 标注数据（3 折 GroupKFold） | ✅ 已实现（2026-12-24） |
| 3 | Android 原生 App（Kotlin，Wi-Fi + BLE 双模） | `controller/mobile/android/` | ✅ 已实现（Wi-Fi 真机联调；BLE 单测 + APK 构建 + PC 蓝牙扫描实测通过） |
| 4 | 对接 wjj 的钓鱼客户端 | `frontend/src/controllerBridge.ts` + `docs/hardware/game-integration.md` | ✅ 已实现（v0.3，e2e 通过） |
| 5 | 蓝牙 BLE 接入（Android BLE 外设 ↔ PC bleak） | `ble_codec.py`、`ble_receiver.py`、`BlePeripheralController.kt`、`protocol.md` §9 | ✅ 已实现（单测 + PC 蓝牙扫描实测；手机↔PC 真机链路待实测） |
| 6 | 一体化展示 App（WebView 游戏画面 + 原生手柄，一个 APK 展示成果） | `controller/start-demo.cmd`、`release/TideHarbor-v1.0.0.apk`（本地）、[demo-guide.md](./demo-guide.md) | ✅ 已实现（v1.0.0 签名 APK 构建通过；真机演示待验） |

## 6. 风险与对策

| 风险 | 说明 | 对策 |
| :--- | :--- | :--- |
| **HTTPS 安全上下文** | DeviceMotion / DeviceOrientation 只在 HTTPS 或 localhost 触发；`http://192.168.x.x` 上事件**不会触发也不报错** | 用 mkcert 生成局域网证书，或 cloudflared 隧道（见 README） |
| 浏览器权限弹窗 | 网页版在 iOS 13+ 需在用户手势（点击）里调用 `DeviceMotionEvent.requestPermission()`；拒绝后不再弹窗 | 按钮内触发；README 写了恢复步骤（原生 App 无此问题） |
| 校园网 AP 隔离 | 手机与 PC 互相不可见 | PC 开移动热点 / 换路由器，或改用蓝牙 BLE 模式 |
| Windows 防火墙 | 拦截 8443 端口 | 首次启动时允许入站（BLE 不经端口） |
| 坐标系差异 | 不同设备 / 浏览器加速度与角速度符号约定可能不同；横竖屏改变轴向 | 阶段二统一坐标定义并标定（含 β 轴符号自检） |
| 锁屏 / 息屏 | 手机休眠后传感器停发 | 页面使用 Screen Wake Lock；App 使用 `FLAG_KEEP_SCREEN_ON` |
| 采样率 | 浏览器约 60 Hz，受设备性能影响 | 协议记录 `interval` / `stats.rate`，实测记录 |
| 浏览器限制 | 浏览器不支持 Web Bluetooth 外设、不能后台 | 已由 Android 原生 App（Wi-Fi + BLE 双模）解决 |

## 7. 参考资料

- W3C DeviceOrientation Event Specification：<https://w3c.github.io/deviceorientation/>
- MDN Device orientation events：<https://developer.mozilla.org/en-US/docs/Web/API/Device_orientation_events>
- MDN DeviceMotionEvent.requestPermission()：<https://developer.mozilla.org/en-US/docs/Web/API/DeviceMotionEvent/requestPermission_static>
- Chromium — Deprecating Powerful Features on Insecure Origins：<https://www.chromium.org/Home/chromium-security/deprecating-powerful-features-on-insecure-origins/>
