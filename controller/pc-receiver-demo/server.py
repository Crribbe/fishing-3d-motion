"""PC 端接收与显示服务（第一阶段 Demo）。

架构（详见 docs/hardware/hardware-link-design.md）::

    手机浏览器页面（HTTPS） --wss://--> 本服务 --wss://--> PC 监视页面

路由：
    GET  /                   PC 实时监视页面
    GET  /phone              手机端体感手柄页面
    GET  /api/info           返回本机局域网访问地址（给监视页展示手机链接）
    WS   /ws?role=phone      接收手机发来的传感器数据，转发给所有监视页面
    WS   /ws?role=monitor    监视页面订阅通道

消息协议见 docs/hardware/protocol.md。
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import socket
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse

# 与 docs/hardware/protocol.md 中的 v 字段保持一致
PROTOCOL_VERSION = 0

# 手机端允许转发的消息类型（status / pong 由服务端生成，不接受手机伪造）
FORWARDED_PHONE_TYPES = {"hello", "motion", "orient", "stats", "event"}

# 单个 WebSocket 帧上限：传感器 JSON 约 200 字节，16KB 绰绰有余
WS_MAX_SIZE = 16 * 1024

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MOBILE_DIR = BASE_DIR.parent / "mobile" / "web-controller"
DEFAULT_CERT = BASE_DIR / "certs" / "cert.pem"
DEFAULT_KEY = BASE_DIR / "certs" / "key.pem"

app = FastAPI(title="Fishing Controller PC Receiver", version="0.1.0")

# 运行时信息：main() 启动时写入，/api/info 会用到
_runtime: dict[str, object] = {"ssl": False, "port": 8443}


class MonitorConnection:
    """一条监视页面连接：有界队列 + 独立写任务。

    手机接收循环只把消息放进队列（不 await 监视页的网络 I/O），
    这样某个监视页卡住 / 半断开时，不会拖慢手机数据接收和其他监视页。
    """

    QUEUE_SIZE = 512

    def __init__(self, websocket: WebSocket) -> None:
        self.websocket = websocket
        self.queue: asyncio.Queue[str] = asyncio.Queue(maxsize=self.QUEUE_SIZE)
        self.writer_task: asyncio.Task[None] | None = None

    def enqueue(self, text: str) -> None:
        try:
            self.queue.put_nowait(text)
        except asyncio.QueueFull:
            # 监视页消费不过来：丢最旧的一条，保留最新数据
            with contextlib.suppress(asyncio.QueueEmpty):
                self.queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                self.queue.put_nowait(text)

    async def run(self) -> None:
        try:
            while True:
                text = await self.queue.get()
                await self.websocket.send_text(text)
        except asyncio.CancelledError:
            raise
        except Exception:
            # 对端已断开等发送失败：结束写任务；接收循环会感知断开并做清理
            return


class Hub:
    """管理两类 WebSocket 连接：手机（phones）与监视页面（monitors）。"""

    def __init__(self) -> None:
        self.phones: set[WebSocket] = set()
        self.monitors: dict[WebSocket, MonitorConnection] = {}
        self.device_by_ws: dict[WebSocket, str] = {}

    def status_message(self) -> dict:
        device = None
        if self.device_by_ws:
            # 最近注册的一台控制器设备名
            device = list(self.device_by_ws.values())[-1]
        return {
            "v": PROTOCOL_VERSION,
            "type": "status",
            "controller": {
                "connected": bool(self.phones),
                "device": device,
                "count": len(self.phones),
            },
        }

    def broadcast(self, message: dict) -> None:
        """把一条消息放进所有监视页面的队列（不阻塞调用方）。"""
        text = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        for conn in list(self.monitors.values()):
            conn.enqueue(text)

    def broadcast_status(self) -> None:
        self.broadcast(self.status_message())

    async def remove_monitor(self, websocket: WebSocket) -> None:
        conn = self.monitors.pop(websocket, None)
        if conn is not None and conn.writer_task is not None:
            conn.writer_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await conn.writer_task


hub = Hub()


def _ip_sort_key(ip: str) -> tuple[int, str]:
    """把最常见的局域网段排在前面：192.168.x.x > 10.x.x.x > 其它 > 169.254.x.x。

    原因：Windows 上 WSL / Hyper-V 虚拟网卡（常见 172.16-31.x.x）也会出现在
    地址列表里，手机访问不到，不能让它排在 Wi-Fi 地址前面。
    多个候选地址都会返回，监视页上有下拉框可以切换。
    """
    if ip.startswith("192.168."):
        return (0, ip)
    if ip.startswith("10."):
        return (1, ip)
    if ip.startswith("169.254."):
        return (3, ip)
    return (2, ip)


def _lan_ips() -> list[str]:
    """尽力找出本机在局域网中的 IPv4 地址（用于打印 / 展示手机访问地址）。"""
    ips: set[str] = set()
    # UDP connect 不会真的发包，但能让系统选出默认出口网卡的 IP
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("10.255.255.255", 1))
            ips.add(sock.getsockname()[0])
        finally:
            sock.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    ips.discard("127.0.0.1")
    return sorted(ips, key=_ip_sort_key)


# ---------------------------------------------------------------- HTTP 路由


@app.get("/")
async def monitor_page() -> FileResponse:
    return FileResponse(STATIC_DIR / "monitor.html", headers={"Cache-Control": "no-store"})


@app.get("/phone")
async def phone_page() -> FileResponse:
    return FileResponse(MOBILE_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/favicon.ico")
async def favicon() -> Response:
    return Response(status_code=204)


@app.get("/api/info")
async def api_info(request: Request) -> JSONResponse:
    scheme = "https" if _runtime["ssl"] else "http"
    port = _runtime["port"]

    # 候选地址：本机局域网 IP 在前，localhost 兜底
    hosts = [f"{scheme}://{ip}:{port}" for ip in _lan_ips()] + [f"{scheme}://localhost:{port}"]

    # 如果这次请求来自非本机地址（局域网 IP 访问、或 cloudflared 等隧道域名），
    # 优先使用请求自身的 origin —— 否则监视页上的手机链接会指向手机不可达的地址
    hostname = request.url.hostname or ""
    if hostname not in ("", "localhost", "127.0.0.1", "::1"):
        req_scheme = request.headers.get("x-forwarded-proto") or request.url.scheme
        req_host = request.headers.get("host") or request.url.netloc
        hosts.insert(0, f"{req_scheme}://{req_host}")
    hosts = list(dict.fromkeys(hosts))  # 去重并保持顺序

    return JSONResponse(
        {
            "v": PROTOCOL_VERSION,
            "ssl": _runtime["ssl"],
            "port": port,
            "urls": {
                "monitor": [host + "/" for host in hosts],
                "phone": [host + "/phone" for host in hosts],
            },
        }
    )


# ------------------------------------------------------------ WebSocket 路由


@app.websocket("/ws")
async def ws_endpoint(websocket: WebSocket) -> None:
    role = websocket.query_params.get("role", "monitor")
    await websocket.accept()
    if role == "phone":
        await _handle_phone(websocket)
    else:
        await _handle_monitor(websocket)


async def _handle_phone(websocket: WebSocket) -> None:
    """手机（控制器）连接：接收数据并转发给所有监视页面。"""
    hub.phones.add(websocket)
    hub.broadcast_status()
    try:
        while True:
            frame = await websocket.receive()
            if frame.get("type") == "websocket.disconnect":
                break
            text = frame.get("text")
            if text is None:  # 忽略二进制帧
                continue
            try:
                message = json.loads(text)
            except json.JSONDecodeError:
                continue
            if not isinstance(message, dict):
                continue

            mtype = message.get("type")
            if mtype == "ping":
                # 延迟测量：原样回带 t，由手机端计算 RTT
                try:
                    await websocket.send_text(
                        json.dumps({"v": PROTOCOL_VERSION, "type": "pong", "t": message.get("t")})
                    )
                except Exception:
                    break
                continue
            if mtype not in FORWARDED_PHONE_TYPES:
                continue
            if mtype == "hello":
                hub.device_by_ws[websocket] = str(message.get("device") or "未知设备")[:64]
                hub.broadcast_status()
            hub.broadcast(message)
    except WebSocketDisconnect:
        pass
    finally:
        hub.phones.discard(websocket)
        hub.device_by_ws.pop(websocket, None)
        hub.broadcast_status()


async def _handle_monitor(websocket: WebSocket) -> None:
    """监视页面连接：先发当前状态，之后通过独立写任务把广播队列发出去。"""
    conn = MonitorConnection(websocket)
    hub.monitors[websocket] = conn
    conn.enqueue(json.dumps(hub.status_message(), separators=(",", ":")))
    conn.writer_task = asyncio.create_task(conn.run())
    try:
        while True:
            frame = await websocket.receive()
            if frame.get("type") == "websocket.disconnect":
                break
            text = frame.get("text")
            if text is None:
                continue
            try:
                message = json.loads(text)
            except json.JSONDecodeError:
                continue
            if isinstance(message, dict) and message.get("type") == "ping":
                conn.enqueue(
                    json.dumps({"v": PROTOCOL_VERSION, "type": "pong", "t": message.get("t")})
                )
    except WebSocketDisconnect:
        pass
    finally:
        await hub.remove_monitor(websocket)


# ------------------------------------------------------------------ 启动


def _ensure_utf8_stdio() -> None:
    """Windows 下标准输出被重定向时编码可能是 cp1252/GBK，统一为 UTF-8，避免打印中文报错。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            if (stream.encoding or "").lower() not in ("utf-8", "utf8"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _print_banner(use_ssl: bool, port: int) -> None:
    scheme = "https" if use_ssl else "http"
    print()
    print("=" * 68)
    print(" 体感手柄 · PC 接收端已启动")
    print("=" * 68)
    print(f" PC 监视页面:  {scheme}://localhost:{port}/")
    for ip in _lan_ips():
        print(f" 手机端页面:   {scheme}://{ip}:{port}/phone")
    print(" （若列了多个地址，手机用 Wi-Fi 网卡那个 192.168.x.x 的地址）")
    if not use_ssl:
        print()
        print(" ⚠ 当前未启用 HTTPS（未找到证书或指定了 --no-ssl）。")
        print("   浏览器只在 HTTPS 或 localhost 下派发传感器事件，手机端必须使用 HTTPS！")
        print("   证书生成步骤见 README.md（mkcert）。")
    print("=" * 68)
    print()


def main() -> None:
    _ensure_utf8_stdio()
    parser = argparse.ArgumentParser(description="PC 端体感手柄接收与显示服务")
    parser.add_argument("--host", default="0.0.0.0", help="监听地址（默认 0.0.0.0，允许局域网访问）")
    parser.add_argument("--port", type=int, default=8443, help="监听端口（默认 8443）")
    parser.add_argument("--cert", default=str(DEFAULT_CERT), help="HTTPS 证书路径")
    parser.add_argument("--key", default=str(DEFAULT_KEY), help="HTTPS 私钥路径")
    parser.add_argument("--no-ssl", action="store_true", help="强制用 HTTP 启动（仅本机调试）")
    args = parser.parse_args()

    cert, key = Path(args.cert), Path(args.key)
    use_ssl = (not args.no_ssl) and cert.exists() and key.exists()

    _runtime["ssl"] = use_ssl
    _runtime["port"] = args.port

    _print_banner(use_ssl, args.port)

    uvicorn.run(
        app,
        host=args.host,
        port=args.port,
        log_level="info",
        ws_max_size=WS_MAX_SIZE,
        ssl_certfile=str(cert) if use_ssl else None,
        ssl_keyfile=str(key) if use_ssl else None,
    )


if __name__ == "__main__":
    main()
