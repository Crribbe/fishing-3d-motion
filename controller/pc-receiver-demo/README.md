# PC 端接收与显示 Demo（第一阶段）

手机体感手柄（HTTPS 网页）→ Wi-Fi / WebSocket → PC 实时显示。

- 方案与架构：[docs/hardware/hardware-link-design.md](../../docs/hardware/hardware-link-design.md)
- 通信协议：[docs/hardware/protocol.md](../../docs/hardware/protocol.md)

## 目录

```text
controller/
├── mobile/web-controller/index.html   # 手机端页面（由本服务在 /phone 提供）
└── pc-receiver-demo/
    ├── server.py                      # FastAPI + Uvicorn：HTTPS 静态页 + WebSocket 接收/转发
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

4. 让手机信任这张 CA（只需做一次）：
   - **Android**：把 `mkcert -CAROOT` 目录下的 `rootCA.pem` 传到手机 → 设置 → 安全 → 加密与凭据 → 安装 CA 证书 → 用户凭据。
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
python server.py
```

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
