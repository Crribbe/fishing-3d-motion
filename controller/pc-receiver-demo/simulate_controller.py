"""模拟控制器：没有手机时，用合成数据验证 PC 端接收、姿态解算与动作识别。

数据模型（物理自洽）：姿态角 (φ 仰角, ρ 绕竿滚动, ψ 航向)，角速度即其导数。
    acc = g·(cosφ·sinρ, sinφ, cosφ·cosρ) + 噪声
    rot = {alpha: dψ, beta: dφ, gamma: dρ} + 噪声
    orient = {alpha: ψ, beta: φ, gamma: ρ}

用法::

    python simulate_controller.py                    # 默认：缓慢摆动的展示数据
    python simulate_controller.py --script cast     # 抛竿：后摆+250 → 前摆−400
    python simulate_controller.py --script lift     # 提竿：低竿位急拉
    python simulate_controller.py --script reel     # 收线：绕竿交替旋转 6 个半圈
    python simulate_controller.py --script walk     # 走路噪声（负向语料）
    python simulate_controller.py --script mix      # 完整流程：静置→抛→提→收→走

    # 接收端用 HTTPS 启动（自签名证书）时
    python simulate_controller.py --url "wss://127.0.0.1:8443/ws?role=phone" --insecure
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
import threading
import time

import websockets

PROTOCOL_VERSION = 0
G = 9.81


def _r3(v: float) -> float:
    return round(v, 3)


class MotionScript:
    """把一段手势剧本变成逐帧的 (φ, ρ, ψ, dφ, dρ, dψ)。

    剧本是一串 (帧数, β°/s, γ°/s, α°/s) 阶段；φ/ρ 随角速度积分演化。
    """

    def __init__(self, rng: random.Random, initial_phi: float = 30.0) -> None:
        self.rng = rng
        self.phi = initial_phi      # 仰角（竿与水平面夹角，°）
        self.rho = 0.0              # 绕竿滚动（°）
        self.yaw = 120.0            # 航向（仅展示用）
        self.stages: list[tuple[int, float, float, float]] = []
        self._stage = 0
        self._frame = 0

    def hold(self, frames: int, beta: float = 0.0, gamma: float = 0.0, alpha: float = 0.0) -> "MotionScript":
        self.stages.append((frames, beta, gamma, alpha))
        return self

    def sample(self) -> dict:
        if self._stage >= len(self.stages):
            beta = gamma = alpha = 0.0
        else:
            frames, beta, gamma, alpha = self.stages[self._stage]
            self._frame += 1
            if self._frame >= frames:
                self._stage += 1
                self._frame = 0
        dt = 1.0 / 60.0
        self.phi += beta * dt
        self.rho += gamma * dt
        self.yaw += alpha * dt
        rng = self.rng
        # 传感器噪声
        phi_n = self.phi + rng.gauss(0, 0.1)
        rho_n = self.rho + rng.gauss(0, 0.1)
        return {
            "phi": phi_n, "rho": rho_n, "yaw": (self.yaw + rng.gauss(0, 0.3)) % 360.0,
            "beta": beta + rng.gauss(0, 0.3),
            "gamma": gamma + rng.gauss(0, 0.3),
            "alpha": alpha + rng.gauss(0, 0.3),
        }


def apply_lead(script: MotionScript, lead_seconds: float | None) -> None:
    """覆盖剧本开头的静置阶段时长（自动化联调用：提竿必须在咬钩窗口内及时送达）。"""
    if lead_seconds is None or not script.stages:
        return
    frames, beta, gamma, alpha = script.stages[0]
    if beta == 0 and gamma == 0 and alpha == 0:      # 只改「静置」阶段
        script.stages[0] = (max(1, round(lead_seconds * 60)), beta, gamma, alpha)


def build_script(name: str, rng: random.Random) -> MotionScript:
    """构造各剧本（帧数 @60Hz：60 帧 = 1s）。"""
    if name == "cast":
        s = MotionScript(rng, initial_phi=60.0)
        return (s.hold(60)                      # 静置引杆（高竿位 60°）
                 .hold(12, beta=250.0)          # 后摆（+50°）
                 .hold(3, beta=0.0)             # 引而不发（≤3 帧：检测器低角超时 100ms，留出掉帧裕度）
                 .hold(9, beta=-400.0)          # 前摆（−60°）
                 .hold(90, beta=0.0))           # 收势静置
    if name == "lift":
        s = MotionScript(rng, initial_phi=20.0)
        return (s.hold(60)                      # 静置（低竿位 20°，指向水面）
                 .hold(6, beta=250.0)           # 提竿急拉（+25°）
                 .hold(6, beta=-120.0)          # 回摆制动
                 .hold(90, beta=0.0))           # 停住
    if name == "reel":
        s = MotionScript(rng, initial_phi=30.0)
        for half in range(6):                   # 6 个半圈：±250°/s 交替（每半圈 21 帧 ≈ 350ms）
            sign = 250.0 if half % 2 == 0 else -250.0
            s.hold(3, gamma=sign)
            s.hold(15, gamma=sign)
            s.hold(3, gamma=sign)
        return s.hold(90, gamma=0.0)            # 停 1.5s → 触发 reel/stop
    if name == "walk":
        s = MotionScript(rng, initial_phi=20.0)
        # 走路噪声：三轴 ±60°/s 随机 + 仰角缓慢起伏
        for _ in range(600):
            s.hold(1, beta=rng.uniform(-60, 60), gamma=rng.uniform(-60, 60),
                   alpha=rng.uniform(-60, 60))
        return s
    if name == "mix":
        s = MotionScript(rng, initial_phi=60.0)
        (s.hold(60)
         .hold(12, beta=250.0).hold(3).hold(9, beta=-400.0).hold(60))     # 抛竿
        s.hold(30, beta=0.0)                                              # 等鱼（竿放低）
        # 提竿：先把竿放到低竿位（脚本直接用 φ 快进）——用 β 负脉冲降竿
        s.hold(6, beta=-120.0)                                            # 降竿
        (s.hold(60)
         .hold(6, beta=250.0).hold(6, beta=-120.0).hold(60))              # 提竿
        for _ in range(6):                                                # 收线
            s.hold(3, gamma=250.0).hold(15, gamma=250.0).hold(3, gamma=250.0)
            s.hold(3, gamma=-250.0).hold(15, gamma=-250.0).hold(3, gamma=-250.0)
        s.hold(90)
        for _ in range(300):                                              # 走路
            s.hold(1, beta=rng.uniform(-60, 60), gamma=rng.uniform(-60, 60),
                   alpha=rng.uniform(-60, 60))
        return s
    # demo（默认）：缓慢摆动展示波形
    s = MotionScript(rng, initial_phi=30.0)
    for _ in range(900):
        t = len(s.stages) / 60.0
        s.hold(1, beta=35.0 * 0.8 * math.cos(0.8 * t))
    return s


def motion_message(sample: dict, seq: int, t_ms: float, rng: random.Random) -> dict:
    phi, rho = math.radians(sample["phi"]), math.radians(sample["rho"])
    acc = {
        "x": _r3(G * math.cos(phi) * math.sin(rho) + rng.gauss(0, 0.05)),
        "y": _r3(G * math.sin(phi) + rng.gauss(0, 0.05)),
        "z": _r3(G * math.cos(phi) * math.cos(rho) + rng.gauss(0, 0.05)),
    }
    accg = {k: _r3(rng.gauss(0, 0.05)) for k in ("x", "y", "z")}
    rot = {"alpha": _r3(sample["alpha"]), "beta": _r3(sample["beta"]), "gamma": _r3(sample["gamma"])}
    return {
        "v": PROTOCOL_VERSION, "type": "motion", "seq": seq, "t": _r3(t_ms),
        "acc": acc, "accg": accg, "rot": rot, "interval": _r3(1000.0 / 60.0),
    }


def orient_message(sample: dict, seq: int, t_ms: float) -> dict:
    return {
        "v": PROTOCOL_VERSION, "type": "orient", "seq": seq, "t": _r3(t_ms),
        "alpha": _r3(sample["yaw"]), "beta": _r3(sample["phi"]), "gamma": _r3(sample["rho"]),
    }


def _wait_stdin(triggered: threading.Event) -> None:
    """--trigger-stdin：从 stdin 读到任意一行就开始剧本（供自动化联调精确对时）。"""
    try:
        for _line in sys.stdin:
            triggered.set()
            return
    except Exception:  # noqa: BLE001
        return


async def run(url: str, rate: float, duration: float | None, insecure: bool, script: str,
              lead_seconds: float | None = None, trigger_stdin: bool = False) -> None:
    rng = random.Random(20261217)
    motion = build_script(script, rng)
    apply_lead(motion, lead_seconds)
    triggered = threading.Event()
    if trigger_stdin:
        threading.Thread(target=_wait_stdin, args=(triggered,), daemon=True).start()
    # 等待触发期间：保持剧本初始姿态静置（管线保持在线，收到信号瞬间开始动作）
    idle = MotionScript(rng, initial_phi=motion.phi)
    ssl_ctx = None
    if url.startswith("wss://") and insecure:
        ssl_ctx = ssl.create_default_context()
        ssl_ctx.check_hostname = False
        ssl_ctx.verify_mode = ssl.CERT_NONE

    async with websockets.connect(url, ssl=ssl_ctx, proxy=None) as ws:
        await ws.send(json.dumps({
            "v": PROTOCOL_VERSION, "type": "hello", "role": "phone",
            "device": f"模拟器-{script}", "ua": "simulate_controller.py",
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
                sample = motion.sample() if (not trigger_stdin or triggered.is_set()) else idle.sample()

                state["motion_seq"] += 1
                await ws.send(json.dumps(motion_message(sample, state["motion_seq"], t_ms, rng)))
                state["sent"] += 1
                if tick % 2 == 0:  # 姿态角按一半频率发（和真机现象接近）
                    state["orient_seq"] += 1
                    await ws.send(json.dumps(orient_message(sample, state["orient_seq"], t_ms)))
                    state["sent"] += 1

                in_second += 1
                if now - last_ping >= 1.0:
                    last_ping = now
                    await ws.send(json.dumps({"v": PROTOCOL_VERSION, "type": "ping", "t": _r3(t_ms)}))
                if now - last_stats >= 1.0:
                    last_stats = now
                    rtt = state["rtt"]
                    await ws.send(json.dumps({
                        "v": PROTOCOL_VERSION, "type": "stats", "t": _r3(t_ms),
                        "rate": in_second, "rtt": None if rtt is None else _r3(rtt),
                        "sent": state["sent"],
                    }))
                    print(f"[sim:{script}] 已发送 {state['sent']} 条 · {in_second} Hz · RTT "
                          f"{'—' if rtt is None else f'{rtt:.1f} ms'}")
                    in_second = 0
        except websockets.ConnectionClosed:
            print("[sim] 连接已断开")
        finally:
            recv_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await recv_task


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            if (stream.encoding or "").lower() not in ("utf-8", "utf8"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    parser = argparse.ArgumentParser(description="模拟手柄：向 PC 接收端发送合成传感器数据")
    parser.add_argument("--url", default="ws://127.0.0.1:8443/ws?role=phone",
                        help="接收端 WebSocket 地址（默认本机 HTTP 调试地址）")
    parser.add_argument("--rate", type=float, default=60.0, help="motion 发送频率 Hz（默认 60）")
    parser.add_argument("--duration", type=float, default=None, help="持续秒数；不填 = 一直运行")
    parser.add_argument("--insecure", action="store_true", help="wss 时跳过证书校验（自签名证书用）")
    parser.add_argument("--script", default="demo",
                        choices=["demo", "cast", "lift", "reel", "walk", "mix"],
                        help="手势剧本（默认 demo 缓慢摆动）")
    parser.add_argument("--lead-seconds", type=float, default=None,
                        help="覆盖剧本开头的静置时长（秒）；自动化联调用，例如提竿在咬钩窗口内送达")
    parser.add_argument("--trigger-stdin", action="store_true",
                        help="先连接并保持初始姿态待命，从 stdin 收到一行后才开始播放剧本")
    args = parser.parse_args()
    try:
        asyncio.run(run(args.url, args.rate, args.duration, args.insecure, args.script,
                        args.lead_seconds, args.trigger_stdin))
    except KeyboardInterrupt:
        print("\n[sim] 已停止")


if __name__ == "__main__":
    main()
