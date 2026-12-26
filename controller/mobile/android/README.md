# 潮汐渔港 · Android App（原生体感手柄 + 一体展示模式）

> 负责人：xyh ｜ 模块：`controller/mobile/android/`
> 协议：[docs/hardware/protocol.md](../../../docs/hardware/protocol.md)（v0.2/v0.3，与网页版完全一致）
> 设计说明：[docs/hardware/android-app-design.md](../../../docs/hardware/android-app-design.md) · 演示手册：[docs/hardware/demo-guide.md](../../../docs/hardware/demo-guide.md)

网页版（`controller/mobile/web-controller/`）的 Android 原生替代品：Kotlin + 最小依赖（AndroidX + OkHttp + WebView），
单 Activity，**手柄部分只负责「采集传感器 → 按协议发 JSON / BLE 二进制帧 → 打点」**，姿态解算 / 手势识别 / ML 推理仍在 PC 端；
PC 端 `server.py`、监视页、录制/ML 管线 **零改动** 即可识别这个 App。
v1.0.0 起新增**展示模式**：同一 Activity 内切到全屏 WebView 加载 PC 上的游戏页面，一个 APK 同时当游戏屏与体感手柄（见 §5）。

## 功能

| 功能 | 说明 |
| --- | --- |
| 模式切换 | 顶部单选切换 **Wi-Fi (WebSocket)** 与 **蓝牙 (BLE 外设)**，自动记住上次选择 |
| Wi-Fi 连接 | 输入 `wss://<PC-IP>:8443/ws?role=phone`（或 `--no-ssl` 时的 `ws://...`），自动记住上次地址 |
| 蓝牙 BLE | 手机作为 BLE Peripheral（GATT Server）广播 `a7b50001-...`，免系统配对、免 Wi-Fi/证书；PC 端运行 `python server.py --ble` 自动连接 |
| 采集 | 加速度计（≈60Hz）→ `motion`（BLE 为 20B 二进制帧）；旋转矢量 → `orient`（BLE 节流 15Hz）；陀螺仪 → `motion.rot` |
| 心跳/统计 | 每秒 `ping`（测 RTT）+ 每秒 `stats`（采样率 / RTT / 已发数） |
| 校准 | 「校准」按钮 → `calib request`（竖直握竿静止 3 秒），状态显示在顶部 |
| 打点 | 抛竿 / 提竿 / 收线起 / 收线停 → `label`（PC 端 `--record` 录制时写入 `labels.csv`） |
| 展示模式 | 「进入游戏画面（体感展示）」→ 同 Activity 全屏横屏 WebView 加载 `http://<PC-IP>:8080/?controller=<控制器地址>`，手柄采集不中断 |
| 屏幕常亮 | 连接 / 广播 / 展示模式期间 `FLAG_KEEP_SCREEN_ON` |

## 目录结构

```text
controller/mobile/android/
├── settings.gradle.kts            # 仓库配置 + include(":app")
├── build.gradle.kts               # 根构建脚本（AGP 9.5.3，apply false）
├── gradle.properties              # JVM 参数、AndroidX 开关
├── gradlew / gradlew.bat          # Gradle Wrapper（无需本机装 Gradle）
├── gradle/wrapper/                # wrapper 配置（Gradle 9.8.1）
└── app/
    ├── build.gradle.kts           # namespace / SDK 版本 / 依赖（OkHttp 5.5.1）；读取本地 keystore.properties 做 release 签名
    ├── proguard-rules.pro
    └── src/main/
        ├── AndroidManifest.xml            # 图标、横竖屏 configChanges（展示模式不重建 Activity）
        ├── java/com/tideharbor/controller/
        │   ├── MainActivity.kt              # 手柄 UI + 传感器采集 + Wi-Fi/BLE 双模 + 展示模式 WebView
        │   └── BlePeripheralController.kt   # BLE GATT Server、广播、20B 帧编码与串行通知泵
        └── res/
            ├── layout/activity_main.xml        # 手柄页（ScrollView）+ 全屏游戏覆盖层（工具条 + WebView）
            ├── mipmap-*/ic_launcher.png        # 应用图标（由 packaging/windows/tide-harbor-icon.png 生成）
            ├── values/strings.xml, themes.xml  # app_name = 潮汐渔港
            └── xml/network_security_config.xml # 信任用户 CA（mkcert）+ 允许 ws/http 明文
```

## 构建与运行

### 1. 环境

- 安装 **Android Studio**（自带 Android SDK、JDK）：<https://developer.android.com/studio>
- 需要 SDK 组件：**Platform android-37.0**、Build-Tools 36.0.0、Platform-Tools（`sdkmanager` 可装；Android Studio 首次打开也会提示装）
- SDK 在默认位置 `%LOCALAPPDATA%\Android\Sdk` 时无需配置；否则在 `controller/mobile/android/local.properties` 写 `sdk.dir=<SDK 路径>`（该文件被 gitignore），或设环境变量 `ANDROID_HOME`
- 首次构建会自动下载依赖（需要联网；若走代理，在 `~/.gradle/gradle.properties` 配 `systemProp.http(s).proxyHost/Port`）
- 已验证：JDK 17 + Gradle 9.8.1（wrapper）+ AGP 9.5.3，`./gradlew assembleDebug` 构建成功

### 2. 构建

- **Android Studio**：`File → Open` 选 `controller/mobile/android/` → 等 Gradle Sync → 连手机（开 USB 调试）→ Run ▶
- **命令行**：

  ```bash
  cd controller/mobile/android
  ./gradlew assembleDebug        # 调试包：app/build/outputs/apk/debug/app-debug.apk（~7.9MB）
  adb install -r app/build/outputs/apk/debug/app-debug.apk

  # release 签名包（用于演示分发，versionName 1.0.0）
  ./gradlew assembleRelease      # 产物：app/build/outputs/apk/release/app-release.apk（~6.3MB）
  ```

- **release 签名**：在 `controller/mobile/android/keystore.properties` 配置（**本地文件，已被 `.gitignore` 忽略**）：

  ```properties
  storeFile=keystore/tideharbor-release.jks
  storePassword=<密码>
  keyAlias=tideharbor
  keyPassword=<密码>
  ```

  没有该文件时 `assembleRelease` 仍可构建，只是未签名（不能直接安装）。`keystore/*.jks` 同样被 `*.jks` 规则忽略，不入库。
  演示用成品可复制到仓库根 `release/TideHarbor-v1.0.0.apk`（`release/` 已忽略）。

### 3. 手机信任 PC 的自签证书（二选一）

- **推荐 `wss://`**：把 mkcert 的 `rootCA.pem` 传到手机 → 设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书。
  App 的 `network_security_config.xml` 允许「用户 CA」，与浏览器里装的同一张证书。
- **调试用 `ws://`**：PC 端 `python server.py --no-ssl`，App 里填 `ws://<PC-IP>:8443/ws?role=phone`。
  （`network_security_config` 允许明文流量，仅用于局域网联调。）

### 4. 联调步骤

#### 方式 A：蓝牙 BLE 模式（免配对、免 Wi-Fi / 证书，推荐）

1. 确认 Windows 电脑与手机蓝牙均已打开（无需在系统里提前配对）。
2. PC 端安装 `bleak` 并带 `--ble` 启动接收服务：

   ```bash
   cd controller/pc-receiver-demo
   pip install -r requirements.txt
   python server.py --ble
   ```

3. 手机 App 顶部切到 **「蓝牙 (BLE)」** → 点 **「开启 BLE 广播」**（Android 12+ 首次会申请蓝牙广播/连接权限，点允许）。
4. PC 终端打印 `[ble] 已连接 ...` 后，App 状态自动变为「BLE 已连接 · 采集中」，PC 监视页（`https://localhost:8443/`）和游戏（`http://localhost:8080/?controller=1`）即可直接收到姿态与动作事件。

#### 方式 B：Wi-Fi WebSocket 模式

1. PC 端启动服务：

   ```bash
   cd controller/pc-receiver-demo
   python server.py               # 默认 HTTPS :8443
   # 或录制 + ML 主识别：
   python server.py --ml-model ml/models --record
   ```

2. 手机 App 填地址 `wss://<PC-IP>:8443/ws?role=phone` → 点「连接」→ 状态变为「已连接 · 采集中」，读数开始跳动。
3. PC 浏览器打开 `https://localhost:8443/monitor`：应能看到设备、姿态、事件。
4. 点「校准」，竖直握竿静止 3 秒 → 顶部显示 `done`。
5. 正常玩：抛竿/提竿/收线，监视页出现 `pose` / `event`（或录制模式下按按钮打 `label`）。

### 5. 展示模式（一体 App：游戏画面 + 体感手柄）

完整演示流程见 [docs/hardware/demo-guide.md](../../../docs/hardware/demo-guide.md)。要点：

1. 手柄页填 `ws://<PC-IP>:8443/ws?role=phone` 并点「连接」（PC 端 `server.py --no-ssl`）。
2. 点 **「进入游戏画面（体感展示）」** → 自动横屏并加载 `http://<PC-IP>:8080/?controller=<控制器 ws 地址>`（由手柄地址推导；也可在顶部工具条手动改地址后点「加载」）。
3. 游戏页面在 WebView 中自动进入兼容模式；甩手机 → 抛竿 / 提竿 / 收线全部由 PC 控制器服务识别后经 `ws?role=game` 推回页面。
4. 「返回手柄」或系统返回键回到手柄页，连接与传感器采集不中断（`configChanges` 防止切横屏重建 Activity）。

## 协议字段 ↔ Android 传感器映射

| 协议字段 | Android 来源 | 说明 |
| --- | --- | --- |
| `motion.acc` | `TYPE_ACCELEROMETER` | 含重力加速度，m/s²（对应网页 `accelerationIncludingGravity`） |
| `motion.accg` | `TYPE_LINEAR_ACCELERATION` | 去重力加速度；机型没有该传感器时为 `null` |
| `motion.rot.alpha` | `TYPE_GYROSCOPE.values[2]`（绕 z） | rad/s → °/s |
| `motion.rot.beta` | `TYPE_GYROSCOPE.values[0]`（绕 x） | rad/s → °/s |
| `motion.rot.gamma` | `TYPE_GYROSCOPE.values[1]`（绕 y） | rad/s → °/s |
| `motion.interval` | 硬件时间戳差值 | ms；首个包为 `null` |
| `orient` | `TYPE_ROTATION_VECTOR` → `getRotationMatrixFromVector` → `getOrientation` | azimuth → α（归一到 0~360°），pitch → β，roll → γ |
| `t` | `SystemClock.elapsedRealtime()` − 连接建立时刻 | 单调钟，ms，对应网页 `performance.now()` |
| `device` | `Android <Build.MODEL>` | 与网页版 `detectDevice()` 命名风格一致 |

## 已知限制 / 后续

- 目前是**单 Activity 前台运行**：App 切到后台或锁屏后系统可能停止传感器回调 → 需要「常亮 + 前台」。后续可加 **Foreground Service**（`foregroundServiceType="connectedDevice"` 或 `specialUse`）支持锁屏/后台采集。
- `registerListener(..., 16_666)` 只是**期望**采样周期，实际频率取决于硬件（多数手机 50~60Hz，接近网页版）。
  PC 端 `ml/data.py` 会统一重采样到 60Hz，不影响识别。
- 暂未做设置页 / 阈值面板：所有算法参数仍由 PC 端 `gesture/config.py`、`ml/models` 控制，App 保持「哑终端」。
- 展示模式在 WebView 里加载的是桌面版游戏：触屏可完成登录、选钓点、抛竿 / 提竿 / 收线，但 WASD 走动与鼠标环顾不可用（站在默认钓位即可演示）。

## 常见问题（真机联调）

| 现象（状态栏显示） | 原因 | 解决 |
| --- | --- | --- |
| `连接失败：... CertPathValidatorException: Trust anchor for certification path not found` | 手机不信任 PC 的自签证书：mkcert rootCA 没装，或装错类别 | 见下方「安装 mkcert rootCA」步骤 |
| `连接失败：... SSLPeerUnverifiedException: Hostname 192.168.x.x not verified` | 证书 SAN 里没有当前 PC 的 IP（路由器 DHCP 重新分配了 IP / 换了网卡） | 在 `controller/pc-receiver-demo/certs/` 下用**当前 IP** 重签：`mkcert -cert-file cert.pem -key-file key.pem localhost 127.0.0.1 <当前IP>` → 重启 `server.py` → App 里地址同步改成新 IP |
| `连接失败：Failed to connect to ...` / 超时 | IP 填错、Windows 防火墙拦了、或手机和 PC 不在同一 Wi-Fi | `ipconfig` 看 **Wi-Fi 网卡** 的 IPv4；地址必须是 `wss://<IP>:8443/ws?role=phone`；防火墙允许「专用网络」入站 |

### 安装 mkcert rootCA（只需一次）

1. 找到 CA：`mkcert -CAROOT` → 目录下的 `rootCA.pem`。**只传 `rootCA.pem`**（`rootCA-key.pem` 是私钥，绝不能外传）。
2. **改扩展名为 `.crt`**（如 `rootCA.crt`，内容不用改）——很多文件选择器不认 `.pem`。
3. 传到手机（USB 复制到 Download，或 `adb push rootCA.crt /sdcard/Download/`）。
4. 手机：设置 → 安全 / 安全与隐私 → 更多安全设置 → **加密与凭据** → **安装证书** → **CA 证书** → 忽略风险提示 → 选 `rootCA.crt`。
   - 必须选「CA 证书」；选「VPN 与应用用户证书」无效。
   - 部分机型需要先设置锁屏密码；小米 / HyperOS / 澎湃 OS 在「设置 → 密码与安全」下，华为在「设置 → 安全」下。
5. 验证：加密与凭据 → 受信任的凭据 → **用户** 标签页应出现 `mkcert development CA`。
6. 重新打开 App → 连接。

### 快速绕过证书（仅局域网调试）

PC 端 `python server.py --no-ssl`，App 地址填 `ws://<PC-IP>:8443/ws?role=phone`
（`network_security_config.xml` 已允许明文流量）。
