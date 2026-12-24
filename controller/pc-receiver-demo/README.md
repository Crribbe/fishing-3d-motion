# PC 端接收与显示 Demo（第一阶段）

手机体感手柄（HTTPS 网页）→ Wi-Fi / WebSocket → PC 实时显示。

- 方案与架构：[docs/hardware/hardware-link-design.md](../../docs/hardware/hardware-link-design.md)
- 通信协议：[docs/hardware/protocol.md](../../docs/hardware/protocol.md)

## 目录

```text
controller/
├── mobile/web-controller/index.html   # 手机端页面（由本服务在 /phone 提供）
└── pc-receiver-demo/
    ├── server.py                      # FastAPI + Uvicorn：HTTPS 静态页 + WebSocket / BLE 双模接收
    ├── ble_codec.py                   # BLE 20B 二进制 IMU 帧编解码与 NDJSON 分包重组
    ├── ble_receiver.py                # PC 端 BLE Central（基于 bleak，自动扫描/重连）
    ├── test_ble.py                    # BLE 编解码与会话管线单元测试
    ├── simulate_controller.py         # 无手机时的模拟控制器（假数据）
    ├── static/monitor.html            # PC 实时监视页面（数值卡片 + 波形 + RTT）
    ├── requirements.txt
    └── certs/                         # 本地 HTTPS 证书（*.pem / *.key 已 gitignore，不入库）
```

## 环境要求

- Python 3.10+（已在本机 Python 3.14 上测试）
- 手机与 PC 连接**同一个 Wi-Fi**（或 PC 开移动热点，手机连 PC 的热点）
- 可选：`mkcert`（生成本地受信任证书，推荐）

## 1. 安装依赖

先创建虚拟环境，按你用的终端激活：

```powershell
# PowerShell
cd controller/pc-receiver-demo
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

```cmd
:: cmd（命令提示符）
cd controller\pc-receiver-demo
python -m venv .venv
.venv\Scripts\activate.bat
pip install -r requirements.txt
```

```bash
# Git Bash
cd controller/pc-receiver-demo
python -m venv .venv
source .venv/Scripts/activate
pip install -r requirements.txt
```

> PowerShell 若提示「因为在此系统上禁止运行脚本」：改用 cmd / Git Bash，或先执行一次
> `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` 再运行 `Activate.ps1`。
> 不想激活也可以直接用 `.venv\Scripts\python server.py` 运行下面的命令。

## 2. 准备 HTTPS 证书（手机端必需）

> **为什么必须 HTTPS**：浏览器只在安全上下文（HTTPS 或 localhost）才派发 DeviceMotion / DeviceOrientation 事件。
> 用 `http://192.168.x.x` 打开页面时事件**不会触发，也不报错**。

### 方案 A：mkcert（推荐，局域网直连）

1. 安装 mkcert（Windows）：

   ```bash
   winget install FiloSottile.mkcert
   ```

   （macOS：`brew install mkcert nss`，装完重开终端）

2. 生成本机 CA 并信任：

   ```bash
   mkcert -install
   ```

3. 查看本机局域网 IP（`ipconfig`），生成证书：

   ```bash
   mkdir certs
   mkcert -cert-file certs/cert.pem -key-file certs/key.pem <PC的局域网IP> localhost 127.0.0.1
   ```

   > ⚠️ **IP 会被写进证书 SAN**。路由器 DHCP 重新分配 IP 后（例如 `192.168.72.219` → `192.168.192.219`），
   > 浏览器可点「继续访问」，但 **Android App 的 OkHttp 会直接拒绝（Hostname not verified）**——用新 IP 重跑上面这条命令并重启 `server.py` 即可。
   > 也可以一次把多个常用 IP 都写进去：`... <IP1> <IP2> localhost 127.0.0.1`。

4. 让手机信任这张 CA（只需做一次）：
   - **Android**：`mkcert -CAROOT` 目录下的 `rootCA.pem` **改名成 `.crt`** 再传到手机 → 设置 → 安全 → 更多安全设置 → 加密与凭据 → 安装证书 → **CA 证书**（不是「VPN 与应用用户证书」）→ 选文件。装完在「受信任的凭据 → 用户」应看到 `mkcert development CA`。
     > Android 原生 App 报 `CertPathValidatorException: Trust anchor for certification path not found` = 这一步没装好（App 已通过 network_security_config 允许用户 CA）。
   - **iPhone**：把 `rootCA.pem` 传到手机（AirDrop / 邮件 / 文件 App）→ 设置 → 通用 → VPN 与设备管理 → 安装描述文件 → 设置 → 通用 → 关于本机 → 证书信任设置 → 打开 mkcert CA 的完全信任。
   - **iPhone**：把 `rootCA.pem` 传到手机（AirDrop / 邮件 / 文件 App）→ 设置 → 通用 → VPN 与设备管理 → 安装描述文件 → 设置 → 通用 → 关于本机 → 证书信任设置 → 打开 mkcert CA 的完全信任。

### 方案 B：cloudflared 隧道（免证书，需要联网）

```bash
# 终端 1：接收端以 HTTP 启动
python server.py --no-ssl
# 终端 2：把本机端口映射为 https 地址
cloudflared tunnel --url http://localhost:8443
```

之后手机直接打开 cloudflared 给出的 `https://xxxx.trycloudflare.com/phone`；监视页本身也请用
`https://xxxx.trycloudflare.com/` 打开，此时页面上的手机端链接会自动显示为隧道地址（也可在下拉框里切换其它候选地址）。

## 3. 启动接收端

```bash
# 仅 Wi-Fi WebSocket
python server.py

# 同时开启蓝牙 BLE 接收（推荐：免配对、免 Wi-Fi / 证书，自动扫描 Android App / ESP32 手柄）
python server.py --ble

# 可选：指定 BLE 名称前缀或精确 MAC 地址
python server.py --ble --ble-name TideHarbor
python server.py --ble --ble-address AA:BB:CC:DD:EE:FF
```

> **蓝牙模式说明**：
> - Windows 需开启系统蓝牙，并在环境中安装 `bleak`（`pip install -r requirements.txt` 已包含）。
> - Android App 切换到 **「蓝牙 (BLE)」** 点击「开启 BLE 广播」后，PC 端会自动发现 `SERVICE_UUID = a7b50001-3d4e-4b9a-9f12-546964654861` 并连接，**不需要在 Windows 蓝牙设置里预先配对**。
> - 蓝牙数据解码后与 Wi-Fi 共享同一套 `GesturePipeline` / 录制 / 监视页 / 游戏 `ws?role=game` 通道，游戏侧零改动。

启动后终端会打印：

```text
 PC 监视页面:  https://localhost:8443/
 手机端页面:   https://192.168.1.5:8443/phone
```

如果列了多个地址（例如 WSL / Hyper-V 虚拟网卡也会有一个 IP），**手机请用 Wi-Fi 网卡那个 `192.168.x.x` 的地址**；
监视页的手机链接是一个下拉框，可以切换候选地址。
Windows 首次启动若弹出防火墙提示，请允许「专用网络」入站。

## 4. 手机端使用

1. 手机浏览器打开终端打印的手机端地址：`https://<PC IP>:8443/phone`
2. 点击 **「开始采集并连接」**
   - iOS 会弹出「允许访问运动与方向」→ 点**允许**（iOS 要求必须在点击后弹出）
   - Android Chrome 如提示证书不受信任，请检查 mkcert CA 是否已安装
3. 页面显示「采集中 · 已连接」即开始发送数据

## 5. PC 监视页面

PC 浏览器打开 `https://localhost:8443/`：

- 顶部：控制器连接状态；手机端页面链接（下拉框选择局域网地址，可一键复制给手机）
- 卡片：到达率（Hz）、端到端 RTT（ms）、倾角 θ、加速度 / 线性加速度 / 角速度 / 姿态角实时数值
- 波形：最近 8 秒的加速度、角速度三分量曲线；鼠标悬停可查看该时刻数值

## 6. 没有手机时验证：模拟控制器

```bash
# 接收端是 HTTP（--no-ssl）时
python simulate_controller.py --duration 10

# 接收端是 HTTPS（证书不受系统信任 / 自签名）时
python simulate_controller.py --url "wss://127.0.0.1:8443/ws?role=phone" --insecure --duration 10
```

手势剧本（阶段二，验证动作识别用）：

```bash
python simulate_controller.py --script cast   # 抛竿：后摆 +250°/s → 前摆 −400°/s
python simulate_controller.py --script lift   # 提竿：低竿位急拉
python simulate_controller.py --script reel   # 收线：绕竿交替旋转 6 个半圈
python simulate_controller.py --script walk   # 走路噪声（负向语料，应零误报）
python simulate_controller.py --script mix    # 完整流程：抛 → 提 → 收 → 走

# 自动化联调（见 docs/hardware/game-integration.md）：
python simulate_controller.py --script lift --lead-seconds 0.15   # 缩短开头静置，赶在咬钩窗口内
python simulate_controller.py --script reel --trigger-stdin        # 先连上待命，stdin 来一行才动作
```

## 7. 姿态解算与动作识别（阶段二）

- **自动校准**：手机连接后静置 ≥1s，PC 端自动估计重力参考与陀螺零偏；也可点手机页「校准」按钮（竖直握竿静止 3 秒）做手动校准
- **姿态流 `pose`**（约 30 Hz）：PC 端互补滤波输出竿仰角 / 朝向 / 收线转速 / 累计转角，监视页有鱼竿示意图
- **动作事件 `event`**：抛竿（β 双相摆动）、提竿（β 单相脉冲）、收线（γ 交替半圈），监视页有事件日志
- **检测参数**：集中在 [gesture/config.py](gesture/config.py)，可被 `gesture/config.json` 覆盖
- **游戏接口**：`ws://<PC>:8443/ws?role=game` 只接收 `status` / `pose` / `event`（给 wjj 的客户端）

### 录制与离线调参

```bash
# 1. 带录制启动（每个手机连接生成 recordings/<时间戳>/session-<n>.csv + meta-<n>.json）
python server.py --record

# 2. 离线回放（与线上同一份检测代码）
python -m gesture.replay recordings/<时间戳>/session-1.csv

# 3. 与人工打点对齐评估（labels.csv 列：pc_t_ms,gesture,note）
python -m gesture.evaluate recordings/<时间戳>/session-1.csv --labels recordings/<时间戳>/labels.csv

# 4. 阈值网格扫描（按召回/误报/延迟排序）
python -m gesture.sweep recordings/<时间戳>/session-1.csv --labels recordings/<时间戳>/labels.csv \
    --param cast_a_back_min=10,15,20,25,30,40 --param lift_t_on=120,150,180,200,250
```

### 单元测试

```bash
python -m gesture.test_detectors    # 15 个合成数据用例（姿态/抛竿/提竿/收线/噪声）
python -m unittest test_ble -v      # 6 个 BLE 二进制编解码、分包重组与会话管线集成用例
```

### ML 手势分类器（阶段二·ML）

规则状态机之外的第二条识别路线（详见 `ml/README.md` 与 `docs/hardware/ml-design.md`）：

```bash
pip install -r ml/requirements-ml.txt          # numpy + scikit-learn（CNN 另需 torch）
python -m ml.synth --out recordings_synth      # 没有真机数据时先合成数据自测
python -m ml.train --recordings recordings --model rf      # 用真机录制训练 → ml/models/
python -m ml.evaluate --recordings recordings --model-dir ml/models --continuous

# 启用 ML 主识别（规则状态机作为兜底：ML 加载/推理失败自动回退规则）
python server.py --ml-model ml/models
```

## 常见问题

| 现象 | 原因 / 解决 |
| :--- | :--- |
| 手机页面提示「不是 HTTPS 安全上下文」 | 用了 `http://` 打开；改用 `https://` 地址并安装 mkcert CA（或走 cloudflared） |
| 手机连不上 PC / 一直「连接中…」 | 手机与 PC 是否同一 Wi-Fi；Windows 防火墙放行 8443 端口；校园网 AP 隔离 → PC 开移动热点 |
| 已连接但看不到传感器数据 | iOS 是否点「允许」；拒绝后到 设置 → Safari 浏览器 → 运动与方向访问 重新允许（或清除该网站数据后重开页面） |
| iOS 点击「开始采集」不弹授权窗 | ① 必须用 **Safari** 打开（微信/QQ 内置浏览器不弹窗）；② 设置 → Safari 浏览器 → 隐私与安全性 → 运动与方向访问 打开；③ 无痕浏览模式可能不弹窗；④ 拒绝过一次后不再弹，按 ② 重新开启后刷新。手机页底部「诊断信息」会显示具体原因 |
| 手机页显示「已授权」但监视页没有数据 | 展开手机页底部「诊断信息」看 devicemotion 事件数：为 0 时检查 设置 → 隐私与安全性 → 运动与健身，并换 Safari 打开；有事件但监视页没有 → 看 WebSocket 是否已连接、手机与 PC 是否同一网络 |
| Android 提示证书错误 | 未安装 mkcert CA，或证书未包含 PC 当前 IP（IP 变化后要重新生成证书） |
| 重启路由器后手机打不开 | PC 的局域网 IP 变了：用新 IP 重新执行 `mkcert ...` 生成证书并重启 server |
| 监视页上的手机链接手机打不开 | 可能显示的是虚拟网卡地址：在监视页的手机链接下拉框里换成 `192.168.x.x` 那个地址 |
| 在 WSL 里运行收不到手机连接 | WSL 的虚拟网卡与手机不在同一网段；建议直接在 Windows 的 Python 里运行（或配置端口转发） |
