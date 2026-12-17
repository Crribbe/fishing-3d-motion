"""模拟控制器：没有手机时，用假的传感器数据验证 PC 端接收与显示。

用法::

    # 接收端用 HTTP 启动（python server.py --no-ssl）时
    python simulate_controller.py

    # 接收端用 HTTPS 启动时（自签名证书加 --insecure）
    python simulate_controller.py --url "wss://192.168.1.5:8443/ws?role=phone" --insecure
"""
from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import math
import random
import ssl
import sys
import time

import websockets

PROTOCOL_VERSION = 0


def _r3(v: float) -> float:
    return round(v, 3)


def _motion_sample(seq: int, t_ms: float) -> dict:
    """模拟手持手机缓慢前后倾（绕 x 轴 = beta）+ 轻微抖动。

    按 W3C 约定：绕 x 轴旋转（beta）让重力分量出现在 y/z 平面；
    alpha（绕 z 轴）按 120° + 20°·sin(0.2t) 缓慢摆动，角速度取其导数。
    （加速度符号约定各平台略有差异，这里只保证 acc / rot / orient 三个数据源自洽。）
    """
    t = t_ms / 1000.0
    pitch = math.radians(35.0) * math.sin(0.8 * t)            # beta 角（rad）
    acc = {
        "x": _r3(random.gauss(0, 0.05)),
        "y": _r3(9.81 * math.sin(pitch) + random.gauss(0, 0.05)),
        "z": _r3(9.81 * math.cos(pitch) + random.gauss(0, 0.05)),
    }
    accg = {
        "x": _r3(random.gauss(0, 0.05)),
        "y": _r3(random.gauss(0, 0.05)),
        "z": _r3(random.gauss(0, 0.05)),
    }
    # 角速度 = 各欧拉角对时间的导数（°/s）
    d_alpha = 20.0 * 0.2 * math.cos(0.2 * t)
    d_beta = 35.0 * 0.8 * math.cos(0.8 * t)
    rot = {
        "alpha": _r3(d_alpha + random.gauss(0, 0.2)),
        "beta": _r3(d_beta + random.gauss(0, 0.2)),
        "gamma": _r3(random.gauss(0, 0.2)),
    }
    return {
        "v": PROTOCOL_VERSION,
        "type": "motion",
        "seq": seq,
        "t": _r3(t_ms),
        "acc": acc,
        "accg": accg,
        "rot": rot,
        "interval": _r3(1000.0 / 60.0),
    }


def _orient_sample(seq: int, t_ms: float) -> dict:
    t = t_ms / 1000.0
    return {
        "v": PROTOCOL_VERSION,
        "type": "orient",
        "seq": seq,
        "t": _r3(t_ms),
        "alpha": _r3(120.0 + 20.0 * math.sin(0.2 * t)),
        "beta": _r3(35.0 * math.sin(0.8 * t)),
        "gamma": _r3(random.gauss(0, 0.3)),
    }


async def run(url: str, rate: float, duration: float | None, insecure: bool) -> None:
    ssl_ctx = None
    if url.startswith("wss://") and insecure:
        ssl_ctx = ssl.create_default_context()
        ssl_ctx.check_hostname = False
        ssl_ctx.verify_mode = ssl.CERT_NONE

    async with websockets.connect(url, ssl=ssl_ctx, proxy=None) as ws:
        await ws.send(json.dumps({
            "v": PROTOCOL_VERSION,
            "type": "hello",
            "role": "phone",
            "device": "模拟器",
            "ua": "simulate_controller.py",
        }))

        start = time.perf_counter()
        state = {"motion_seq": 0, "orient_seq": 0, "sent": 0, "rtt": None}

        async def receive() -> None:
            try:
                async for raw in ws:
                    try:
                        msg = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(msg, dict):
                        continue
                    if msg.get("type") == "pong" and isinstance(msg.get("t"), (int, float)):
                        state["rtt"] = (time.perf_counter() - start) * 1000 - msg["t"]
            except websockets.ConnectionClosed:
                return

        recv_task = asyncio.create_task(receive())
        try:
            tick = 0
            in_second = 0
            last_ping = last_stats = start
            next_tick = start
            while duration is None or (time.perf_counter() - start) < duration:
                tick += 1
                next_tick += 1.0 / rate
                delay = next_tick - time.perf_counter()
                if delay > 0:
                    await asyncio.sleep(delay)

                now = time.perf_counter()
                t_ms = (now - start) * 1000

                state["motion_seq"] += 1
                await ws.send(json.dumps(_motion_sample(state["motion_seq"], t_ms)))
                state["sent"] += 1
                if tick % 2 == 0:  # 姿态角按一半频率发（和真机现象接近）
                    state["orient_seq"] += 1
                    await ws.send(json.dumps(_orient_sample(state["orient_seq"], t_ms)))
                    state["sent"] += 1

                in_second += 1

                if now - last_ping >= 1.0:
                    last_ping = now
                    await ws.send(json.dumps({"v": PROTOCOL_VERSION, "type": "ping", "t": _r3(t_ms)}))

                if now - last_stats >= 1.0:
                    last_stats = now
                    rtt = state["rtt"]
                    await ws.send(json.dumps({
                        "v": PROTOCOL_VERSION,
                        "type": "stats",
                        "t": _r3(t_ms),
                        "rate": in_second,
                        "rtt": None if rtt is None else _r3(rtt),
                        "sent": state["sent"],
                    }))
                    print(f"[sim] 已发送 {state['sent']} 条 · {in_second} Hz · RTT "
                          f"{'—' if rtt is None else f'{rtt:.1f} ms'}")
                    in_second = 0
        except websockets.ConnectionClosed:
            print("[sim] 连接已断开")
        finally:
            recv_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await recv_task


def main() -> None:
    # Windows 下输出被重定向时编码可能是 cp1252/GBK，统一为 UTF-8 避免打印中文报错
    for stream in (sys.stdout, sys.stderr):
        try:
            if (stream.encoding or "").lower() not in ("utf-8", "utf8"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    parser = argparse.ArgumentParser(description="模拟手柄：向 PC 接收端发送假的传感器数据")
    parser.add_argument("--url", default="ws://127.0.0.1:8443/ws?role=phone",
                        help="接收端 WebSocket 地址（默认本机 HTTP 调试地址）")
    parser.add_argument("--rate", type=float, default=60.0, help="motion 发送频率 Hz（默认 60）")
    parser.add_argument("--duration", type=float, default=None, help="持续秒数；不填 = 一直运行")
    parser.add_argument("--insecure", action="store_true", help="wss 时跳过证书校验（自签名证书用）")
    args = parser.parse_args()
    try:
        asyncio.run(run(args.url, args.rate, args.duration, args.insecure))
    except KeyboardInterrupt:
        print("\n[sim] 已停止")


if __name__ == "__main__":
    main()
