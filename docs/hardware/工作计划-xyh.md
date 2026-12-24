# xyh 岗位工作计划（外设技术研究）

> 成员：xyh（仓库管理员 + 外设技术攻坚）
> 职责范围：`controller/`（外设代码）、`docs/hardware/`（外设文档）
> 依据：[项目目标.md](../../项目目标.md) §三（技术研究）、[hardware-link-design.md](./hardware-link-design.md)

## 1. 岗位职责

按项目要求，负责「游戏手柄」这一必须项的全部技术路线：

- 确定手柄与电脑的联接方式（Wi-Fi / 蓝牙）
- 研究空间数据的采集与运算方法
- 编写 Demo：手柄数据实时传输到电脑并显示
- 为游戏客户端（wjj）提供可接入的控制输入接口

目标设备范围：**手机（Android 原生 App）**；联接方式覆盖 **Wi-Fi + 蓝牙**。（ESP32 / Arduino 开发板固件已移出本项目范围。）
（iOS 原生 App 开发不在本项目范围内；网页版仍兼容 Android / iOS 浏览器，作为免安装备用控制器。）

## 2. 技术路线与分阶段计划

| 阶段 | 内容 | 状态 | 交付物 |
| :---: | :--- | :---: | :--- |
| 1 | 手机 HTTPS 网页 → Wi-Fi WebSocket → PC 实时显示（联通攻坚） | ✅ 已完成 | `controller/mobile/web-controller/`、`controller/pc-receiver-demo/`、`protocol.md` v0.1 |
| 2 | 姿态解算 + 钓鱼动作识别（抛竿 / 提竿 / 收线） | ✅ 已完成（规则 + 1D-CNN 主检测器，2026-12-24 用 App 数据重训） | PC 端算法模块、数据录制/回放、协议 v0.2（pose / event） |
| 3 | Android 原生 App（Kotlin）：Wi-Fi + 蓝牙 BLE 双模 | ✅ 已完成（Wi-Fi 真机联调通过；BLE 单测/APK 构建通过，PC 蓝牙适配器扫描实测通过） | `controller/mobile/android/` |
| 4 | 对接 wjj 的 3D 钓鱼客户端（联调：甩手机 → 游戏抛竿） | ✅ 初版已跑通（v0.3，`frontend/e2e/controller.mjs` 通过） | [game-integration.md](./game-integration.md)、`frontend/src/controllerBridge.ts` |
| 5 | 蓝牙 BLE 接入（Android BLE 外设 ↔ PC `bleak`） | ✅ 已实现（编解码/会话管线/扫描匹配单测 7/7、APK 构建通过、PC 蓝牙适配器扫描实测通过；手机↔PC 真机链路待实测） | `ble_codec.py`、`ble_receiver.py`、`BlePeripheralController.kt`、`protocol.md` v0.3（§9） |
| 6 | 一体化展示 App（WebView 游戏画面 + 原生手柄）、签名 APK、一键启动脚本 | ✅ 已完成（v1.0.0 签名 release APK 构建通过；真机一体模式演示待验） | [demo-guide.md](./demo-guide.md)、`controller/start-demo.cmd`、`release/TideHarbor-v1.0.0.apk`（本地） |

**关键设计原则**：手机只发**原始数据**，滤波 / 姿态解算 / 动作识别全部放在 PC 端 —— 这样算法可以离线调参、录制回放，Wi-Fi 与 BLE 两条链路也复用同一套算法。

## 3. 关键技术决策（已确定）

| 决策点 | 结论 | 理由 |
| :--- | :--- | :--- |
| 手机端形态 | 先用 HTTPS 网页（浏览器通用），后补 Android 原生 App（Wi-Fi + BLE 双模） | 网页免安装；原生 App 负责后台运行与蓝牙外设。**不做 iOS 原生 App** |
| 联接方式 | Wi-Fi 局域网 + WebSocket；蓝牙 BLE（Android GATT 外设 ↔ PC `bleak`） | Wi-Fi 延迟低（~10–30ms）；BLE 免 Wi-Fi / 证书 / 系统配对（协议 v0.3） |
| 运算位置 | PC 端（Python） | 便于调参与回放；Wi-Fi / BLE 链路共用同一管线 |
| 与游戏对接 | JSON over WebSocket（引擎无关） | Unity / Godot / Web / Python 均可接入 |

## 4. 当前进展与检查交付物

### 已完成（阶段一，2026-12-17）

- 方案文档 `hardware-link-design.md` 与通信协议 `protocol.md` v0.1
- PC 接收服务（FastAPI + Uvicorn，HTTPS）+ 实时监视页（数值卡片、8 秒波形、采样率 / RTT / 倾角）+ 模拟控制器
- 手机端页面：iOS / Android 通用，权限申请、传感器采集、WebSocket 发送、屏幕常亮、诊断面板
- **真机验证**：iPhone 通过局域网访问采集成功，数据实时到达 PC 监视页
- 质量保障：两个独立 AI 交叉审查 + 端到端自动化测试（60 Hz 数据流、RTT ~2ms、0 JS 异常）

### 下一步（阶段二，本周）

1. PC 端姿态解算：低通滤波 → 倾斜角（重力矢量 + 互补滤波）
2. 动作识别：抛竿 / 提竿 / 收线的阈值状态机检测
3. 数据录制（CSV）+ 回放工具，用真机数据离线调阈值
4. 协议 v0.2：`pose`（姿态流）与 `event`（动作事件）下发
5. 监视页增加鱼竿倾斜可视化和动作事件日志

### 预计里程碑

| 时间 | 里程碑 |
| :--- | :--- |
| 本周 | 阶段二完成：甩手机 → PC 检测出「抛竿」事件并显示 |
| 客户端就绪后 | 阶段四：与 wjj 联调，体感抛竿进游戏 |
| 期末前 | 阶段五：Android App 蓝牙 BLE 接入完成；阶段六：一体化展示 App（v1.0.0 APK） |

## 5. 风险与对策

| 风险 | 对策 |
| :--- | :--- |
| 浏览器只发 60 Hz 数据、不能后台 | 原生 App 阶段解决；动作识别对采样率要求不高（阈值法） |
| 不同设备加速度 / 角速度符号约定差异 | 运行时校准：静置 1 秒估计重力方向与零偏（姿态模块含 β 轴符号自检） |
| 动作识别误触发（走路抖动、误碰） | 双相摆动结构 + 阈值裕度 + 冷却时间；真机数据回放调参 |
| 校园网 AP 隔离 | PC 开移动热点 |
| 与客户端技术栈不匹配 | 协议设计引擎无关（JSON over WebSocket） |
