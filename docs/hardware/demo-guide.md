# 潮汐渔港 · 一体展示 App 演示手册（方案 A）

> 负责人：xyh ｜ 模块：`controller/mobile/android/`、`controller/start-demo.cmd`
> 关联文档：[android-app-design.md](./android-app-design.md) · [game-integration.md](./game-integration.md) · [App README](../../controller/mobile/android/README.md)

**一句话**：把「游戏画面（WebView）+ 原生体感手柄」装进同一个 Android APK —— 一个 App 就能演示「挥手机钓鱼」，PC 端负责游戏后端与动作识别。

```text
┌──────────────── Android App「潮汐渔港」（单个 APK）────────────────┐
│  手柄页：Wi-Fi(ws) / 蓝牙(BLE) 连接 + 实时读数                        │
│    └─ 点「进入游戏画面（体感展示）」→ 同一 Activity 内全屏 WebView(横屏) │
│        http://<PC-IP>:8080/?controller=ws://<PC-IP>:8443/ws         │
│  原生传感器持续采集（不重建 Activity，连接不断）                       │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ Wi-Fi ws:// 或 BLE
PC：控制器服务 8443（规则 / ML 识别）──ws?role=game──► WebView 里的游戏前端
    游戏后端 8080 + MySQL（游戏页面 / 登录 / 商店 / PK）
```

游戏前端**零改动**：页面带 `?controller=...` 时 `controllerBridge` 自动连控制器服务；
WebView 不支持鼠标锁定会自动进入「兼容模式」，体感动作事件直接驱动 `CAST / STRIKE / REEL_START / REEL_STOP`。

---

## 1. 交付物

| 交付物 | 路径 | 说明 |
| :--- | :--- | :--- |
| 签名 APK | `release/TideHarbor-v1.0.0.apk`（本地生成，不入库） | 工程产物：`controller/mobile/android/app/build/outputs/apk/release/app-release.apk` |
| Android 源码 | `controller/mobile/android/` | 手柄页 + WebView 展示模式 + 图标 |
| PC 一键启动脚本 | `controller/start-demo.cmd` | 启动控制器服务（8443，`ws://`）+ 游戏后端（8080）+ 打开大屏页面 |
| 展示手册 | 本文件 | 安装、演示流程、FAQ |

> APK 签名：`keystore.properties` 与 `keystore/tideharbor-release.jks` 均在本地、已被 `.gitignore` 忽略，不入库。
> 换电脑重新构建时：没有 `keystore.properties` 会构建未签名 release（或改用 `assembleDebug`）；要出同签名包需带上这两个文件。
> ML 模型目录 `controller/pc-receiver-demo/ml/models_app_cnn/` 也是本地文件（已 gitignore）；存在时脚本自动加 `--ml-model`，不存在则退回规则状态机识别。

## 2. PC 端准备

1. **MySQL 8** 已启动（`fishing_game` / `fishing_app` 已初始化，见根目录 [GAME_GUIDE.md](../../GAME_GUIDE.md)）。
2. 游戏 JAR 已构建：`target\tide-harbor-0.1.0.jar`（没有则先运行 `scripts\build.cmd`）。
3. 控制器服务依赖已装：`controller\pc-receiver-demo\.venv`（或系统 Python + `pip install -r requirements.txt`）。
4. 手机与 PC 连**同一个 Wi-Fi**（校园网有 AP 隔离时 PC 开移动热点）。
5. 放行 Windows 防火墙（专用网络）的 **8080** 与 **8443** 端口。
6. 双击 **`controller/start-demo.cmd`**：弹出两个黑色窗口（控制器服务 8443、游戏后端 8080），6 秒后自动打开 PC 浏览器 `http://localhost:8080/?controller=ws://localhost:8443/ws`。

> 演示用 `--no-ssl`（`ws://`），手机 App 和 WebView 都不需要安装 mkcert 证书。
> 如需蓝牙模式：把脚本里 `server.py --no-ssl` 改成 `server.py --no-ssl --ble`（PC 需有可用蓝牙适配器）。

## 3. 手机端安装

1. 把 `TideHarbor-v1.0.0.apk` 传到手机（USB / 局域网 / 聊天软件均可），允许安装未知来源应用。
2. 桌面出现应用「潮汐渔港」。首次打开授予传感器权限（普通权限自动授予）。

## 4. 演示流程（一体模式：一部手机 = 游戏屏 + 手柄）

1. **PC 端**：运行 `controller/start-demo.cmd`，`ipconfig` 查看 **Wi-Fi 网卡** 的 IPv4（如 `192.168.1.20`）。
2. **手机 App 手柄页**：
   - 模式选 **Wi-Fi (WebSocket)**；
   - 地址填 `ws://<PC-IP>:8443/ws?role=phone`；
   - 点 **连接** → 状态变为「已连接 · 采集中」，读数开始跳动；PC 大屏 HUD 出现「体感手柄在线」。
3. **进入游戏画面**：点 **「进入游戏画面（体感展示）」** → 自动横屏，自动推导并加载
   `http://<PC-IP>:8080/?controller=ws://<PC-IP>:8443/ws`（顶部工具条可手动改地址 / 重新「加载」；「返回手柄」或系统返回键退回手柄页，连接不断）。
4. **登录 / 注册** → 选钓点 → 进入第一视角（触屏点一下即可，WebView 会进入兼容模式）。
5. **体感垂钓**：
   - **抛竿**：像甩竿一样挥动手机（后摆 → 前摆）→ 力度决定落点与稀有加成；
   - **提竿**：浮漂沉下 / 出现咬钩提示时，迅速甩一下手机；
   - **收线**：转动手腕（像摇线轮）→ 收线；停手 → 泄力；按 HUD 进度 / 张力节奏交替；
   - 渔获弹窗出现后，挥一下手机即可关闭继续下一竿。
6. HUD 会显示手机文案（「挥动手机甩竿 · 甩得越猛落点越远」「甩手机提竿 · 剩余 x 秒」等）。

> 触屏限制：WASD 走动与鼠标环顾是桌面玩法；一体模式站在默认钓位直接抛 / 提 / 收即可。

## 5. 大屏展示 / 多人演示（可选）

- **PC 大屏 + 手机当手柄**：PC 浏览器打开 `http://localhost:8080/?controller=ws://localhost:8443/ws` 投影；手机 App 只连接手柄（不用点「进入游戏画面」），无需手填游戏地址。
- **BLE 蓝牙模式**：PC 脚本加 `--ble`；手机 App 顶部选「蓝牙 (BLE)」→「开启 BLE 广播」（Android 12+ 首次申请蓝牙权限）。蓝牙只负责手机 → PC 的数据通道；若要在 App 内看游戏画面，仍需在游戏地址里填 PC 的 `http://<PC-IP>:8080/?controller=ws://<PC-IP>:8443/ws`。
- **1v1 / 2v2 PK**：两台手机各自打开 App 登录 → 大厅「PK ARENA」开房 / 输入房间码；空位自动机器人补齐。

## 6. 常见问题

| 现象 | 原因 / 解决 |
| :--- | :--- |
| App 点连接失败 / 超时 | IP 不是 Wi-Fi 网卡地址、手机与 PC 不同局域网、或防火墙拦了 8443；脚本用的是 `--no-ssl`，地址必须是 `ws://...` 而不是 `wss://` |
| 游戏画面白屏 / 打不开 | 游戏后端 8080 未启动 / 地址里的 IP 不对；顶部工具条改成 `http://<PC-IP>:8080/?controller=ws://<PC-IP>:8443/ws` 点「加载」；PC 本地浏览器访问 `http://localhost:8080` 确认服务正常 |
| 游戏画面打开但显示「体感手柄 · 等待手机」 | 手机手柄页还没连上 8443，或先退出游戏画面回手柄页连接后再进 |
| 画面里点「进入第一视角」提示兼容模式 | 正常：WebView 不支持鼠标锁定，游戏自动降级为兼容模式，体感动作仍然可用 |
| 甩手机没反应 | 确认 App 手柄页状态为「已连接 · 采集中」，PC 控制器窗口有 `device` 上线日志；重新在 PC 端校准（竖直握竿静止 3 秒）或虚拟按键测试 |
| PC 蓝牙模式搜不到手机 | Windows 蓝牙未开启 / 无适配器；检查 `python server.py --ble` 日志是否提示扫描失败 |
| HUD 在手机上偏小 / 偏挤 | WebView 横屏加载桌面版页面，个别机型可按需缩放系统显示；演示优先用大屏手机或平板 |
| 安装提示签名冲突 | 之前装过 debug 版手柄 App（同包名不同签名），先卸载旧版再装 |
