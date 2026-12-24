# 体感手柄 × 潮汐渔港 对接说明（阶段四）

> 负责人：xyh ｜ 模块：`controller/` + `frontend/src/controllerBridge.ts`、`frontend/src/main.ts`（与 wjj 联调）
> 状态：v0.3 已跑通——**甩手机抛竿 → 咬钩甩手机提竿 → 转手腕收线**，鼠标输入保留可用
> 关联文档：[protocol.md](./protocol.md)（控制器协议 v0.2 + `cast.power_permille` 增补）· [游戏协议](../PROTOCOL.md)

## 1. 链路总览

```text
手机 App / 网页 / 模拟器                    PC（同一局域网）
  ── sensor JSON ──wss──►  controller/pc-receiver-demo/server.py
                              │  互补滤波姿态解算 + 动作识别（规则；ML 可选）
                              │
                              └─ ws?role=game（status / pose / event，约 30Hz pose + 离散 event）
                                           │
                                           ▼
                        游戏页面（http://localhost:8080）
                        frontend/src/controllerBridge.ts ──► main.ts 动作翻译
                                           │  CAST / STRIKE / REEL_START / REEL_STOP
                                           ▼
                        潮汐渔港后端（Spring Boot /ws，状态机 IDLE→CASTING→BITE→FIGHTING）
```

- **游戏侧只新增一个桥接模块 + 少量接线**：`frontend/src/controllerBridge.ts`（连接/重连/解析）+ `main.ts` 里把
  `event` 翻译成游戏已有的指令（复用鼠标路径的 `finishSwingGesture` / `startHold` / `stopHold`）；
- **控制器侧**：`gesture/detectors.py` 的 cast 事件 `detail` 新增 `power_permille`（游戏 CAST 的力度）；
- 不连体感手柄时行为与纯鼠标版完全一致（`pnpm smoke` 通过）。

## 2. 事件 → 游戏指令映射

| 体感事件（来自 `ws?role=game`） | 游戏指令（发往游戏后端 `/ws`） | 触发条件（游戏状态机） | 备注 |
| :--- | :--- | :--- | :--- |
| `event cast` | `CAST { spotId, powerPermille }` | `IDLE` 且 `pendingAction=null`、冷却已过（`readyAtMs`） | `powerPermille = clamp(detail.power_permille, 120, 1000)`；缺字段时兜底 600 |
| `event lift` | `STRIKE` | `BITE` 且未过 `biteDeadlineAtMs`（约 1.7s 窗口） | 窗口外忽略 |
| `event reel` `detail.phase="start"` | `REEL_START` | `FIGHTING` 且未在收线 | 不受 pointer lock 限制（`startHold(true)`） |
| `event reel` `detail.phase="tick"` | （暂不发送） | — | 留给线轮动画使用 |
| `event reel` `detail.phase="stop"` | `REEL_STOP` | `FIGHTING` 且正在收线 | 规则检测器在最后一个半圈后 ~800ms 发 stop |
| `status` | —（只更新 UI） | 任意 | 顶栏按钮/状态点：`体感已连接`，HUD 输入状态：`体感手柄在线` / `体感手柄 · 等待手机` |
| `pose`（30Hz） | —（预留） | — | 之后可用于鱼竿/线轮姿态动画 |

其它规则：

- **渔获弹窗**（`modal.kind === 'catch'`）打开时，再做一次抛竿手势 = 点「继续垂钓」（直接关弹窗，不抛竿）；
- 控制器连接中断时，若正在收线会立刻发 `REEL_STOP`，避免游戏卡在收线状态；
- 事件在「不该发生的状态」到达会被忽略（例如 CASTING 期间来 lift），不会给服务器发非法指令。

## 3. 抛竿力度映射（控制器侧）

`gesture/detectors.py` 的 `CastDetector` 在 `detail` 里给出 `power_permille`：

```text
power_permille = round(1000 × clamp((peak_back_dps − lo) / (hi − lo), min, 1))
lo  = cast_power_speed_lo = 100   # 后摆峰值速度 ≤ 100°/s → 取下限
hi  = cast_power_speed_hi = 450   # ≥ 450°/s → 1000（满力）
min = cast_power_min_permille = 120   # 与游戏 castMinPowerPermille 默认值对齐
```

实测（Android 真机数据回放）：`peak_back_dps` 215 → 329‰，414 → 896‰，419 → 911‰；模拟器 cast 剧本（250°/s）→ ~406‰
（对应游戏落点 10.3 m，满力 18 m）。阈值都在 `gesture/config.py`，可 `gesture.sweep` 扫描或放 `gesture/config.json` 覆盖。

## 4. 怎么跑 Demo

### 4.1 启动（同一台 PC）

```bat
:: 1) 控制器接收服务（默认规则识别；也可加 --ml-model ml/models_app_cnn 用 App 数据训练的 CNN，见 §6）
cd controller\pc-receiver-demo
.venv\Scripts\python server.py

:: 2) 游戏（另开终端；或直接双击 release\TideHarbor\TideHarbor.exe）
cd <项目根>
java -jar target\tide-harbor-0.1.0.jar
```

浏览器打开 **http://localhost:8080/?controller=1**（自动连接体感手柄），或直接打开 http://localhost:8080
再点顶栏「体感手柄」按钮手动连接（按钮右上角圆点变绿 = 已连上控制器服务）。

### 4.2 手机端

- **Android 原生 App**（首选）：填 `wss://<PC-IP>:8443/ws?role=phone` → 连接（证书需装过 mkcert rootCA，见
  [android/README](../../controller/mobile/android/README.md)）；
- 或手机网页 `https://<PC-IP>:8443/phone`（注意：Chrome 网页版的陀螺仪通道与原生 App 不同，规则阈值按原生陀螺仪调的，
  演示请优先用 App）。
- **一体展示 App（v1.0.0）**：游戏画面（WebView）+ 手柄在同一个 APK 里，点「进入游戏画面（体感展示）」即可单手机演示；
  PC 端双击 `controller/start-demo.cmd` 一键启动，详见 [demo-guide.md](./demo-guide.md)。

**可选：蓝牙（BLE）模式**（不用 Wi-Fi/IP，阶段五已实现手机侧）：

```bat
cd controller\pc-receiver-demo
.venv\Scripts\python server.py --ml-model ml/models_app_cnn --ble
```

PC 会自动扫描并连接广播名为 `TideHarbor` 的手机；手机 App 选「BLE 蓝牙」模式点连接即可。游戏端无需改动——
手机 → PC 的链路换成 BLE 后，PC 仍通过原来的 `wss://...:8443/ws` 把 `status/pose/event` 转发给游戏。
需要 PC 有可用蓝牙适配器（本机开发环境没有，真机 BLE 联调待完成，详见 [protocol.md §9](protocol.md)）。

### 4.3 演示流程

1. 登录 → 大厅点「进入第一视角」进入钓点；
2. **抛竿**：像甩竿一样挥动手机（后摆→前摆）→ 游戏进入 CASTING（力度决定落点与稀有加成）；
3. **提竿**：浮漂沉下去出现咬钩提示时，迅速甩一下手机 → 进入 FIGHTING；
4. **收线**：转动手腕（像摇线轮）→ 收线中；停手 → 泄力。按 HUD 的进度/张力条节奏交替；
5. 渔获弹窗出现后，挥一下手机即可关闭，继续下一竿。

HUD 提示在体感连接后会自动切换成手机文案（如「挥动手机甩竿 · 甩得越猛落点越远」「甩手机提竿 · 剩余 x 秒」）。

### 4.4 URL 参数 / 调试

| 地址 | 行为 |
| :--- | :--- |
| `http://localhost:8080/` | 不自动连接；点顶栏「体感手柄」按钮手动连 → `wss://<当前主机>:8443/ws?role=game` |
| `http://localhost:8080/?controller=1` | 打开即自动连接默认地址 |
| `http://localhost:8080/?controller=wss://192.168.1.20:8443/ws` | 连接指定地址（缺 `role` 自动补 `role=game`） |

浏览器控制台：`__tideHarbor.getControllerState()` 可看 `{ active, linkUp, phoneConnected, device, endpoint, lastEvent }`。
控制器服务若用 `--no-ssl`（ws），把地址参数写成 `?controller=ws://localhost:8443/ws?role=game`。

## 5. 没有手机时的验证（模拟器 + 自动化）

`controller/pc-receiver-demo/simulate_controller.py` 新增两个联调参数：

| 参数 | 作用 |
| :--- | :--- |
| `--lead-seconds N` | 覆盖剧本开头的静置时长（秒），如提竿剧本默认静置 1s，可缩到 0.15s |
| `--trigger-stdin` | 先连上并保持初始姿态待命，从 stdin 读到一行后才开始播放剧本（自动化精确对时） |

```bat
:: 手动模拟：抛竿 + 提竿 + 收线（每段一个进程，演示效果看监视页/游戏）
python simulate_controller.py --url "wss://127.0.0.1:8443/ws?role=phone" --insecure --script cast --lead-seconds 0.5
python simulate_controller.py --url "wss://127.0.0.1:8443/ws?role=phone" --insecure --script lift --lead-seconds 0.2
python simulate_controller.py --url "wss://127.0.0.1:8443/ws?role=phone" --insecure --script reel
```

**自动化冒烟**（前置：游戏后端 + 控制器服务都在跑）：

```bat
cd frontend
pnpm controller:e2e        :: = node e2e/controller.mjs
```

`frontend/e2e/controller.mjs` 用 Playwright 打开 `/?controller=1` → 注册 → 进钓点，然后：
cast 模拟器 → 断言 CASTING 且 `powerPermille ≥ 120`；等 BITE 后触发待命的 lift 模拟器 → 断言 FIGHTING；
触发待命的 reel 模拟器 → 断言 `holding: false→true→false`（REEL_START/REEL_STOP）且进度 > 0。

> 环境注意：
> - 测试用**硬件 WebGL** 启动 Edge（不加 `--use-angle=swiftshader`），软件渲染会吃满 CPU 把模拟器饿到掉帧；
> - 首次 spawn Python 本机可能卡几秒（冷启动/杀软扫描），脚本开头已预热一次；
> - 原 `pnpm smoke`（wjj 的 V0.3 冒烟）在本机 swiftshader 下页面太慢会错过 1.7s 提竿窗口，改用硬件 GPU 跑完整通过。

## 6. 已知限制 / 后续

1. **ML 模型（2026-12-24 更新）**：旧 `ml/models` 是在 Chrome 网页版数据上训练的（通道口径不同，App 上不可用）。
   现已用 **Android App 录的 3 段混合 session** 重训：**1D-CNN 为主**（`ml/models_app_cnn`，3 折 GroupKFold CV
   cast F1 0.78 / lift 0.75 > RF 0.67 / 0.68），可用 `python server.py --ml-model ml/models_app_cnn` 启动；
   ML 事件已补齐 `cast.detail.power_permille` 与 `reel phase=stop`，游戏桥无需改动。
   RF 保留为对照/兜底（`ml/models_app_rf`）。模型目录不入库，需本地训练生成（见 `ml/README.md`）。
2. **reel stop 延迟**：规则检测器需 ~800ms 无半圈才判停（`reel_t_stop_ms`），手感上「停手」到游戏泄力有约 0.8s 滞后；
   真机联调时可按手感调小或改判停逻辑。
3. **pose 未接入视觉**：`pose.rod_tilt / roll_deg` 已推送到游戏页面但暂未驱动鱼竿/线轮动画（`controllerBridge` 已提供 `onPose`）。
4. **一次只连一台控制器**做演示；多手柄、蓝牙（阶段五）之后再考虑。
