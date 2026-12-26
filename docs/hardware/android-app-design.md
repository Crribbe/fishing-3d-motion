# Android 原生体感手柄 App 设计（阶段三）

> 负责人：xyh ｜ 模块：`controller/mobile/android/`
> 状态：v0.3 已实现（Wi-Fi WebSocket + 蓝牙 BLE 双模 + WebView 一体展示模式；BLE 协议见 [protocol.md](./protocol.md) §9）
> 关联文档：[protocol.md](./protocol.md) · [hardware-link-design.md](./hardware-link-design.md) · [App README](../../controller/mobile/android/README.md) · [演示手册](./demo-guide.md)

## 1. 目标

把阶段一验证过的 **手机（HTTPS 网页）→ Wi-Fi WebSocket → PC** 链路，升级为 **Android 原生 App**：

- 摆脱浏览器限制：传感器权限、采样频率、后台运行在各浏览器上限制各不相同；
- **蓝牙（BLE）**：App 作为 BLE 外设（GATT Server）直连 PC，免 Wi-Fi / 证书 / 系统配对；
- **展示模式（v0.3）**：同一 App 内用全屏 WebView 加载 PC 上的游戏页面，一个 APK 同时承担游戏画面与体感手柄，便于成果演示；
- 最终形态是给「潮汐渔港」3D 游戏的体感控制器。

**架构决策：App 是「哑终端」。** 所有姿态解算、手势识别（规则 + ML）、参数配置都留在 PC 端。
理由：

1. 已有 PC 端完整管线（`gesture/` 规则 + `ml/` 训练/推理）可以直接复用，App 零改动即可接入；
2. 算法迭代只需改 PC 端，不用重新打包安装 App；
3. 协议（`docs/hardware/protocol.md`）不变，网页版 / Android App 是同一个服务端的多种客户端（BLE 同样解码为相同消息结构）。

## 2. 架构

```text
┌────────────── Android App（controller/mobile/android）──────────────┐
│  MainActivity                                                       │
│                                                                     │
│  SensorManager ──► 加速度计（motion）                                │
│                ──► 陀螺仪（motion.rot）                              │
│                ──► 线性加速度（motion.accg）                         │
│                ──► 旋转矢量（orient）                                │
│                        │                                            │
│                 组 JSON（v0.2 协议）                                   │
│                        ▼                                            │
│  OkHttp WebSocket ──► wss://<PC-IP>:8443/ws?role=phone              │
│                        ▲                                            │
│  calib / label 按钮 ───┘   统计 ping / stats                         │
└─────────────────────────────────────────────────────────────────────┘
                               │ 同一 Wi-Fi 局域网
                               ▼
             PC：server.py（姿态管线 + 规则/ML 识别 + 录制）→ 监视页 / 游戏
```

- 传输：OkHttp 5.5.1 `WebSocket`（`client.newWebSocket`），与网页版 `new WebSocket(url)` 等价；
- 证书：`network_security_config.xml` 信任 **用户 CA**（mkcert rootCA），与手机浏览器里装的同一张；
  同时允许明文 `ws://` 仅用于 `--no-ssl` 联调；
- 依赖：`androidx.core:core-ktx`、`androidx.appcompat:appcompat`、`com.google.android.material:material`、`com.squareup.okhttp3:okhttp`。
  唯一需要手写的是 JSON 组装（`org.json`，Android 自带，不引额外库）。

## 3. 传感器 → 协议映射

| 协议（网页版 DeviceMotion 语义） | Android 传感器 | 坐标 / 单位变换 |
| --- | --- | --- |
| `motion.acc`（含重力） | `TYPE_ACCELEROMETER` | 原样，m/s²，设备坐标 |
| `motion.accg`（去重力） | `TYPE_LINEAR_ACCELERATION` | 原样；传感器缺失时发 `null` |
| `motion.rot.alpha`（绕 z 轴） | `TYPE_GYROSCOPE.values[2]` | rad/s → °/s |
| `motion.rot.beta`（绕 x 轴） | `TYPE_GYROSCOPE.values[0]` | rad/s → °/s |
| `motion.rot.gamma`（绕 y 轴） | `TYPE_GYROSCOPE.values[1]` | rad/s → °/s |
| `orient.alpha/beta/gamma` | `TYPE_ROTATION_VECTOR` → 旋转矩阵 → `getOrientation` | azimuth(绕 z) → α 归一到 0~360°；pitch(绕 x) → β；roll(绕 y) → γ |
| `motion.interval` | `SensorEvent.timestamp` 差值 | ns → ms；首包 `null` |
| `t` | `SystemClock.elapsedRealtime() − startElapsed` | ms，单调钟（不受系统时间调整影响） |

> 为什么陀螺仪要跨轴映射？W3C DeviceMotion 的 `rotationRate` 中，α 是绕 z 轴（竖直轴）的角速度、
> β 是绕 x 轴、γ 是绕 y 轴；而 Android `TYPE_GYROSCOPE` 的 `values = [绕 x, 绕 y, 绕 z]`。
> 按上表换轴后，PC 端已有的 `gesture/attitude.py`（β 轴做抛竿/提竿、γ 轴做收线）无需任何改动。

## 4. 线程模型与生命周期

```text
OkHttp 线程                     主线程（UI）                        定时器线程（ScheduledExecutorService）
──────────────                 ─────────────────                  ───────────────────────────────────────
onOpen ──wsConnected=true──►   registerSensors()（在主线程注册，
                               onSensorChanged 回调也在主线程）
                               startTimers() ──────────────────►  每 1s: ping
                               ws.send(hello)                      每 1s: stats
                                                                   每 100ms: runOnUiThread(updateUi)
onMessage(pong/calib) ──────►  （pong 只更新 rtt 变量；calib 直接改状态栏文字）
onClosed / onFailure ───────►  cleanup()：停定时器、注销传感器、清常亮、恢复按钮
```

- 「连接 / 采集」是同一个状态（`running`）：连上即开始发 `motion`，断开即停；与网页版「开始采集」按钮**语义对齐**，但少了
  「网页需要用户手势才能授权传感器」这一步——原生 App 声明权限后直接可用；
- 防竞态：连接对象 `webSocket` 与回调参数 `ws` 做引用比较（`if (webSocket !== ws) return`），快速断开重连时旧连接的回调不会污染新状态；
- 屏幕常亮：连接期间加 `FLAG_KEEP_SCREEN_ON`，断开/销毁时清除（原生相当于网页版 Wake Lock）。

## 5. 工程配置要点（AGP 9.x 踩坑记录）

| 项 | 取值 | 说明 |
| --- | --- | --- |
| Android Gradle Plugin | 9.5.3 | 9.x 起**内置 Kotlin**：`plugins { id("com.android.application") }` 即可，**不要**再应用 `org.jetbrains.kotlin.android` |
| Kotlin 编译选项 | `kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_17 } }` | AGP 9 已移除 `kotlinOptions` |
| Gradle Wrapper | 9.8.1 | 用 wrapper 锁版本，Android Studio 直接用 |
| compileSdk / targetSdk | 37 | OkHttp 5.5.1 的 `okhttp-android` 要求依赖方 compileSdk ≥ 37（平台包 `platforms/android-37.0`） |
| minSdk | 26 | Android 8.0+，覆盖所有常见测试机 |
| core-ktx | 1.20.0 | 同样要求 compileSdk ≥ 37 |
| OkHttp | 5.5.1 | 需 Kotlin stdlib ≥ 2.1（AGP 9 内置 Kotlin 满足） |
| `local.properties` | 不入库 | 含本机 SDK 路径；已在 `.gitignore` 忽略 |

> 构建踩坑记录（已解决）：
>
> 1. XML 注释里不能出现连续两个减号 `--`（`network_security_config.xml` 注释里写了 `--no-ssl`，导致 `parseDebugLocalResources` 直接 Fatal Error）；注释里改用"关闭 SSL 的调试模式"。
> 2. `build/` 放在 OneDrive 同步目录里时，偶发 `Unable to delete directory ... app\build\intermediates\...`（文件被同步/索引占用），删掉 `app/build` 重跑即可。
> 3. 2026 版 Android 命令行工具换了新包 ID（`platforms/android-37.0`、`build-tools/36.0.0`，用 `/` 而非 `;`）。

## 6. 展示模式（v0.3，2026-12-24）

**目标**：把「游戏画面 + 手柄」装进一个 APK，做成可直接演示的成果（游戏前端零改动）。

- **单 Activity 切换**：根布局 `FrameLayout` 下是手柄页 `ScrollView` 与全屏游戏覆盖层（顶部工具条 + `WebView`）。
  点「进入游戏画面（体感展示）」→ 隐藏手柄页、显示覆盖层并切横屏（`SCREEN_ORIENTATION_SENSOR_LANDSCAPE`）。
  Manifest 给 Activity 加 `configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden"`，切横屏**不重建 Activity**，传感器注册 / WebSocket / BLE 连接保持不断。
- **游戏地址自动推导**：从手柄 Wi-Fi 地址 `ws(s)://<PC-IP>:8443/ws?role=phone` 推导
  `http://<PC-IP>:8080/?controller=<scheme>://<PC-IP>:<port>/ws`，游戏页 `controllerBridge` 据此连 `ws?role=game`；
  顶部工具条可手改地址并「加载」（地址存入 SharedPreferences），「返回手柄」或系统返回键退出。
- **WebView 配置**：JS / DOM Storage / database / mixed content 全开；`network_security_config` 已允许明文 http/ws（演示走 `server.py --no-ssl`，免证书），并信任用户 CA（如需 wss）。
- **玩法链路**：WebView 不支持 Pointer Lock → 游戏自动进「兼容模式」；甩手机 → 原生采集 → PC 识别 → `event` → `CAST / STRIKE / REEL_START / REEL_STOP`。
  触屏可完成登录、大厅、PK 房间操作；WASD 走动与鼠标环顾不可用（站在默认钓位即可演示）。
- **交付包装**：应用名「潮汐渔港」、图标（由 `tide-harbor-icon.png` 生成 mipmap）、`versionName 1.0.0`；
  本地 `keystore.properties` + `keystore/tideharbor-release.jks`（gitignore，不入库）签 release APK；
  PC 端 `controller/start-demo.cmd` 一键启动控制器服务 + 游戏后端 + 大屏页面。详见 [demo-guide.md](./demo-guide.md)。

## 7. 后续计划

1. **Foreground Service**：切后台/锁屏也能采集（需要 `FOREGROUND_SERVICE` + 通知渠道），为真实游戏场景做准备；
2. **BLE 传输层**（✅ 已实现，2026-12-24）：`BlePeripheralController.kt`（GATT Server，20B 二进制 IMU 帧 + NDJSON 控制通道）+ PC `ble_receiver.py`（bleak）；协议见 [protocol.md](./protocol.md) §9；
3. **展示模式**（✅ 已实现，2026-12-24）：见 §6；
4. **校准/打点 UI 优化**：大按钮、震动反馈（`Vibrator`）、事件日志列表。
