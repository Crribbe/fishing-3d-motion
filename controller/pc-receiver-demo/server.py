"""PC 端接收与显示服务（支持 Wi-Fi WebSocket 与蓝牙 BLE 双模接入）。

架构（详见 docs/hardware/hardware-link-design.md、docs/hardware/protocol.md）::

    手机 App / 网页（Wi-Fi wss://） ──┐
                                     ├─► ControllerSession ─► GesturePipeline ─► pose / event 广播
    手机 App / ESP32（蓝牙 BLE）  ───┘         └─ 录制 CSV / 可选 ML 识别              ├─ role=monitor
                                                                                     └─ role=game

路由：
    GET  /                   PC 实时监视页面
    GET  /phone              手机端体感手柄页面（Wi-Fi 网页版）
    GET  /api/info           返回本机局域网访问地址与 BLE 状态
    WS   /ws?role=phone      接收 Wi-Fi 手机发来的传感器数据，喂给姿态/动作管线并转发
    WS   /ws?role=monitor    监视页面订阅通道（全部消息）
    WS   /ws?role=game       游戏客户端订阅通道（仅 status / pose / event，给 wjj）

消息协议见 docs/hardware/protocol.md（v0.1/v0.2 WebSocket + v0.3 BLE GATT）。
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import socket
import sys
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse

from ble_codec import BLE_DEVICE_NAME_PREFIX, BLE_SERVICE_UUID
from ble_receiver import BleControllerLoop
from gesture.config import load_config
from gesture.pipeline import GesturePipeline
from gesture.recorder import SessionRecorder, new_session_dir

# 与 docs/hardware/protocol.md 保持一致
PROTOCOL_VERSION = 0

# 手机端允许转发的消息类型（status / pong / pose / event 由服务端生成，不接受手机伪造）
FORWARDED_PHONE_TYPES = {"hello", "motion", "orient", "stats", "calib", "label"}

# 游戏客户端订阅的消息类型（连续姿态 + 离散动作 + 连接状态）
GAME_FORWARD_TYPES = {"status", "pose", "event"}

# 单个 WebSocket 帧上限：传感器 JSON 约 200 字节，16KB 绰绰有余
WS_MAX_SIZE = 16 * 1024

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
MOBILE_DIR = BASE_DIR.parent / "mobile" / "web-controller"
DEFAULT_CERT = BASE_DIR / "certs" / "cert.pem"
DEFAULT_KEY = BASE_DIR / "certs" / "key.pem"
DEFAULT_RECORD_DIR = BASE_DIR / "recordings"

# 运行时信息：main() 启动时写入，/api/info 与 lifespan 会用到
_runtime: dict[str, object] = {
    "ssl": False,
    "port": 8443,
    "record_dir": None,
    "label_path": None,
    "ml_model_dir": None,
    "ble": False,
    "ble_name": BLE_DEVICE_NAME_PREFIX,
    "ble_address": None,
}


class Subscriber:
    """一条下行 WebSocket 连接：有界队列 + 独立写任务。

    手机接收循环只把消息放进队列（不 await 订阅页的网络 I/O），
    这样某个订阅页卡住 / 半断开时，不会拖慢手机数据接收和其他订阅页。
    """

    QUEUE_SIZE = 512

    def __init__(self, websocket: WebSocket, forward_types: set[str] | None = None) -> None:
        self.websocket = websocket
        self.forward_types = forward_types      # None = 全部类型
        self.queue: asyncio.Queue[str] = asyncio.Queue(maxsize=self.QUEUE_SIZE)
        self.writer_task: asyncio.Task[None] | None = None

    def accepts(self, message: dict) -> bool:
        return self.forward_types is None or message.get("type") in self.forward_types

    def enqueue(self, text: str) -> None:
        try:
            self.queue.put_nowait(text)
        except asyncio.QueueFull:
            with contextlib.suppress(asyncio.QueueEmpty):
                self.queue.get_nowait()         # 丢最旧，保留最新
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
            return                              # 对端断开：写任务结束，接收循环负责清理


class Hub:
    """管理三类连接：控制器（WS / BLE）、监视页（monitors）、游戏客户端（games）。"""

    def __init__(self) -> None:
        self.controllers: dict[object, dict[str, str | None]] = {}
        self.monitors: dict[WebSocket, Subscriber] = {}
        self.games: dict[WebSocket, Subscriber] = {}

    def register_controller(
        self, session_id: object, *, device: str | None = None, transport: str = "ws"
    ) -> None:
        self.controllers[session_id] = {"device": device, "transport": transport}
        self.broadcast_status()

    def update_controller_device(self, session_id: object, device: str) -> None:
        info = self.controllers.get(session_id)
        if info is not None:
            info["device"] = device
            self.broadcast_status()

    def unregister_controller(self, session_id: object) -> None:
        if self.controllers.pop(session_id, None) is not None:
            self.broadcast_status()

    def status_message(self) -> dict:
        device: str | None = None
        transport: str | None = None
        if self.controllers:
            latest = list(self.controllers.values())[-1]
            transport = latest.get("transport")
            # 取最近一个已上报设备名的控制器
            for info in reversed(list(self.controllers.values())):
                if info.get("device"):
                    device = info["device"]
                    break
        return {
            "v": PROTOCOL_VERSION,
            "type": "status",
            "controller": {
                "connected": bool(self.controllers),
                "device": device,
                "count": len(self.controllers),
                "transport": transport,
            },
        }

    def _enqueue(self, subscribers: dict[WebSocket, Subscriber], message: dict) -> None:
        text = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
        for conn in list(subscribers.values()):
            if conn.accepts(message):
                conn.enqueue(text)

    def broadcast(self, message: dict) -> None:
        """广播给监视页 + 游戏客户端（game 通道只收 status/pose/event）。"""
        self._enqueue(self.monitors, message)
        self._enqueue(self.games, message)

    def broadcast_status(self) -> None:
        self.broadcast(self.status_message())

    async def remove_subscriber(self, subscribers: dict[WebSocket, Subscriber],
                                websocket: WebSocket) -> None:
        conn = subscribers.pop(websocket, None)
        if conn is not None and conn.writer_task is not None:
            conn.writer_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await conn.writer_task


hub = Hub()


class ControllerSession:
    """传输无关的控制器会话（Wi-Fi WebSocket 与蓝牙 BLE 共用）。

    负责：姿态/动作管线、可选 ML 识别、可选 CSV 录制、状态注册与下行广播。
    """

    def __init__(
        self,
        session_id: object,
        *,
        transport: str,
        send_direct: Callable[[dict[str, Any]], Awaitable[None]],
        default_device: str | None = None,
        hub_instance: Hub = hub,
    ) -> None:
        self.session_id = session_id
        self.transport = transport
        self._send_direct = send_direct
        self._hub = hub_instance
        self._closed = False

        cfg = load_config()
        self.pipeline = GesturePipeline(cfg, src="live")
        if default_device:
            self.pipeline.device = default_device

        # ML 主识别（可选）：--ml-model 指定模型目录；加载失败自动回退纯规则识别
        self.ml_recognizer = None
        if _runtime.get("ml_model_dir"):
            try:
                from ml.recognize import MLRecognizer
                self.ml_recognizer = MLRecognizer(str(_runtime["ml_model_dir"]))
            except Exception as exc:  # noqa: BLE001
                print(f"[ml] 加载 ML 模型失败，回退规则识别: {exc}", file=sys.stderr)

        self.recorder: SessionRecorder | None = None
        if _runtime["record_dir"] is not None:
            session_index = _next_session_index()
            self.recorder = SessionRecorder(Path(str(_runtime["record_dir"])), session_index, cfg)
            if default_device:
                self.recorder.set_hello(default_device, f"transport={transport}")

        self._hub.register_controller(session_id, device=default_device, transport=transport)

    async def feed_message(self, message: dict[str, Any]) -> bool:
        """处理一条来自控制器的协议消息；返回 False 表示直发通道已不可用。"""
        if self._closed:
            return False

        mtype = message.get("type")
        if mtype == "ping":
            try:
                await self._send_direct(
                    {"v": PROTOCOL_VERSION, "type": "pong", "t": message.get("t")}
                )
            except Exception:
                return False
            return True

        if mtype not in FORWARDED_PHONE_TYPES:
            return True

        pc_t = time.perf_counter() * 1000
        if mtype == "hello":
            device = str(message.get("device") or "未知设备")[:64]
            if self.transport == "ble" and "(BLE)" not in device:
                device = f"{device} (BLE)"[:64]
            self.pipeline.device = device
            self.pipeline.reset()
            if self.ml_recognizer is not None:
                self.ml_recognizer.reset()
            if self.recorder is not None:
                self.recorder.set_hello(device, str(message.get("ua") or "")[:200])
            self._hub.update_controller_device(self.session_id, device)

        if mtype == "label":
            # 打点标注：写入 labels.csv（仅录制模式），并广播给监视页做实时反馈
            if _runtime.get("label_path") is not None:
                gesture = str(message.get("gesture") or "")[:20]
                with open(str(_runtime["label_path"]), "a", encoding="utf-8", newline="") as fh:
                    fh.write(f"{pc_t:.3f},{gesture},\n")
                self._hub.broadcast(
                    {"v": 1, "type": "label", "name": gesture, "t": round(pc_t, 3), "src": "live"}
                )

        if self.recorder is not None and mtype in ("motion", "orient"):
            self.recorder.write(pc_t, message)

        # 原始消息照旧转发（监视页波形不受影响）
        self._hub.broadcast(message)

        # 姿态/动作管线（motion / orient / calib 都喂进去）
        if mtype in ("motion", "orient", "calib"):
            broadcast_msgs, direct_msgs, record_only = self.pipeline.feed(message, pc_t)
            # ML 主识别：成功时用 ML 事件替换规则事件（pose 等其它消息照旧）；异常则回退规则
            if self.ml_recognizer is not None and mtype == "motion":
                try:
                    ml_events = self.ml_recognizer.on_motion(
                        message.get("acc"), message.get("rot"), pc_t
                    )
                except Exception as exc:  # noqa: BLE001
                    print(f"[ml] 推理异常，本连接回退规则识别: {exc}", file=sys.stderr)
                    self.ml_recognizer = None
                else:
                    broadcast_msgs = [m for m in broadcast_msgs if m.get("type") != "event"]
                    record_only = [m for m in record_only if m.get("type") != "event"]
                    for ev in ml_events:
                        broadcast_msgs.append(
                            self.pipeline.assemble_event(
                                ev["name"], ev["t"], ev["confidence"], ev["detail"]
                            )
                        )
            for msg in broadcast_msgs:
                self._hub.broadcast(msg)
            for msg in direct_msgs:
                try:
                    await self._send_direct(msg)
                except Exception:
                    return False
            if self.recorder is not None:
                for msg in broadcast_msgs + record_only:
                    self.recorder.write(pc_t, msg)
                for msg in direct_msgs:
                    self.recorder.write(pc_t, msg)
        return True

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self.recorder is not None:
            self.recorder.close()
        self._hub.unregister_controller(self.session_id)


def _create_ble_session(
    session_id: str,
    default_device: str,
    send_direct: Callable[[dict[str, Any]], Awaitable[None]],
) -> ControllerSession:
    return ControllerSession(
        session_id,
        transport="ble",
        send_direct=send_direct,
        default_device=default_device,
    )


@contextlib.asynccontextmanager
async def _lifespan(_app: FastAPI):
    ble_task: asyncio.Task[None] | None = None
    if _runtime.get("ble"):
        ble_loop = BleControllerLoop(
            _create_ble_session,
            name_prefix=str(_runtime.get("ble_name") or BLE_DEVICE_NAME_PREFIX),
            address=str(_runtime["ble_address"]) if _runtime.get("ble_address") else None,
        )
        ble_task = asyncio.create_task(ble_loop.run())
    try:
        yield
    finally:
        if ble_task is not None:
            ble_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await ble_task


app = FastAPI(title="Fishing Controller PC Receiver", version="0.3.0", lifespan=_lifespan)


def _ip_sort_key(ip: str) -> tuple[int, str]:
    """把最常见的局域网段排在前面：192.168.x.x > 10.x.x.x > 其它 > 169.254.x.x。

    原因：Windows 上 WSL / Hyper-V 虚拟网卡（常见 172.16-31.x.x）也会出现在
    地址列表里，手机访问不到，不能让它排在 Wi-Fi 地址前面。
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
    hosts = [f"{scheme}://{ip}:{port}" for ip in _lan_ips()] + [f"{scheme}://localhost:{port}"]

    # 通过非本机地址访问（局域网 IP / cloudflared 隧道）时，优先使用请求自身的 origin
    hostname = request.url.hostname or ""
    if hostname not in ("", "localhost", "127.0.0.1", "::1"):
        req_scheme = request.headers.get("x-forwarded-proto") or request.url.scheme
        req_host = request.headers.get("host") or request.url.netloc
        hosts.insert(0, f"{req_scheme}://{req_host}")
    hosts = list(dict.fromkeys(hosts))

    return JSONResponse(
        {
            "v": PROTOCOL_VERSION,
            "ssl": _runtime["ssl"],
            "port": port,
            "ble": bool(_runtime.get("ble")),
            "ble_service_uuid": BLE_SERVICE_UUID,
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
    elif role == "game":
        await _handle_subscriber(websocket, hub.games, GAME_FORWARD_TYPES)
    else:
        await _handle_subscriber(websocket, hub.monitors, None)


async def _handle_phone(websocket: WebSocket) -> None:
    """Wi-Fi 手机（控制器）连接：通过共享的 ControllerSession 接入管线与广播。"""

    async def send_direct(msg: dict[str, Any]) -> None:
        await websocket.send_text(json.dumps(msg, ensure_ascii=False, separators=(",", ":")))

    session = ControllerSession(websocket, transport="ws", send_direct=send_direct)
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
            if not await session.feed_message(message):
                break
    except WebSocketDisconnect:
        pass
    finally:
        session.close()


async def _handle_subscriber(websocket: WebSocket, subscribers: dict[WebSocket, Subscriber],
                             forward_types: set[str] | None) -> None:
    """监视页 / 游戏客户端连接：先发当前状态，之后由独立写任务发送广播队列。"""
    conn = Subscriber(websocket, forward_types)
    subscribers[websocket] = conn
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
                    json.dumps({"v": PROTOCOL_VERSION, "type": "pong", "t": message.get("t")}))
    except WebSocketDisconnect:
        pass
    finally:
        await hub.remove_subscriber(subscribers, websocket)


# ------------------------------------------------------------------ 启动


def _next_session_index() -> int:
    global _session_counter
    _session_counter += 1
    return _session_counter


_session_counter = 0


def _ensure_utf8_stdio() -> None:
    """Windows 下标准输出被重定向时编码可能是 cp1252/GBK，统一为 UTF-8。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            if (stream.encoding or "").lower() not in ("utf-8", "utf8"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _print_banner(
    use_ssl: bool,
    port: int,
    record_dir: Path | None,
    ml_model_dir: str | None = None,
    ble_enabled: bool = False,
    ble_name: str = BLE_DEVICE_NAME_PREFIX,
    ble_address: str | None = None,
) -> None:
    scheme = "https" if use_ssl else "http"
    print()
    print("=" * 68)
    print(" 体感手柄 · PC 接收端已启动（协议 v0.2/v0.3：Wi-Fi WS + 蓝牙 BLE）")
    print("=" * 68)
    print(f" PC 监视页面:  {scheme}://localhost:{port}/")
    for ip in _lan_ips():
        print(f" 手机端页面:   {scheme}://{ip}:{port}/phone")
    print(" （若列了多个地址，手机用 Wi-Fi 网卡那个 192.168.x.x 的地址）")
    if ble_enabled:
        target = ble_address or f"名称前缀 '{ble_name}' / UUID {BLE_SERVICE_UUID}"
        print(f" 蓝牙 BLE:     已启用（自动扫描 {target}）")
    else:
        print(" 蓝牙 BLE:     未启用（加 --ble 参数开启手机/ESP32 蓝牙直连）")
    if record_dir is not None:
        print(f" 录制目录:     {record_dir}")
    if ml_model_dir:
        print(f" ML 手势模型:  {ml_model_dir}（ML 主识别，规则状态机兜底）")
    if not use_ssl:
        print()
        print(" ⚠ 当前未启用 HTTPS（未找到证书或指定了 --no-ssl）。")
        print("   浏览器只在 HTTPS 或 localhost 下派发传感器事件，手机网页端必须使用 HTTPS！")
        print("   （Android App 蓝牙模式不依赖 HTTPS/Wi-Fi）")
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
    parser.add_argument("--record", action="store_true", help="录制会话数据（供回放/调参）")
    parser.add_argument("--record-dir", default=str(DEFAULT_RECORD_DIR), help="录制目录")
    parser.add_argument("--ml-model", default=None,
                        help="启用 ML 手势分类器：模型目录（如 ml/models，含 meta.json）；不传则只用规则状态机")
    parser.add_argument("--ble", action="store_true",
                        help="启用蓝牙 BLE 接收模式（自动扫描并连接 Android App / ESP32 手柄）")
    parser.add_argument("--ble-name", default=BLE_DEVICE_NAME_PREFIX,
                        help=f"BLE 手柄名称前缀（默认 {BLE_DEVICE_NAME_PREFIX}）")
    parser.add_argument("--ble-address", default=None,
                        help="可选：指定 BLE 设备 MAC 地址（如 AA:BB:CC:DD:EE:FF）")
    args = parser.parse_args()

    cert, key = Path(args.cert), Path(args.key)
    use_ssl = (not args.no_ssl) and cert.exists() and key.exists()

    _runtime["ssl"] = use_ssl
    _runtime["port"] = args.port
    _runtime["ml_model_dir"] = args.ml_model
    _runtime["ble"] = args.ble
    _runtime["ble_name"] = args.ble_name
    _runtime["ble_address"] = args.ble_address
    record_dir = None
    if args.record:
        record_dir = new_session_dir(Path(args.record_dir))
        _runtime["record_dir"] = str(record_dir)
        labels_path = record_dir / "labels.csv"
        labels_path.write_text("pc_t_ms,gesture,note\n", encoding="utf-8")
        _runtime["label_path"] = str(labels_path)

    _print_banner(
        use_ssl,
        args.port,
        record_dir,
        args.ml_model,
        ble_enabled=args.ble,
        ble_name=args.ble_name,
        ble_address=args.ble_address,
    )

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
