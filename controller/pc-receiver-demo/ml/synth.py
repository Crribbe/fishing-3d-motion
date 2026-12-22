"""合成带标注的录制数据（自测 ML 管线用；真机数据到位后不需要它）。

产出与 `server.py --record` 相同的目录布局::

    <out>/s01/session-1.csv + labels.csv
    <out>/s02/...
    ...

用法::

    python -m ml.synth --out recordings_synth
"""
from __future__ import annotations

import argparse
import csv
import math
import random
from pathlib import Path

G = 9.81
SAMPLE_HZ = 60
DT = 1.0 / SAMPLE_HZ
BASE_MS = 100000.0

FIELDS = ["pc_t_ms", "type", "seq", "phone_t_ms",
          "acc_x", "acc_y", "acc_z", "rot_alpha", "rot_beta", "rot_gamma", "interval_ms"]


class _Sim:
    """姿态积分的极简模拟：phi（仰角）/ rho（绕竿滚动）/ yaw（航向）。"""

    def __init__(self, rng: random.Random, phi0: float = 30.0) -> None:
        self.rng = rng
        self.phi = phi0
        self.rho = 0.0
        self.yaw = 120.0

    def step(self, beta: float, gamma: float, alpha: float):
        self.phi = max(-80.0, min(85.0, self.phi + beta * DT))
        self.rho += gamma * DT
        self.yaw += alpha * DT
        rng = self.rng
        phi = math.radians(self.phi + rng.gauss(0, 0.1))
        rho = math.radians(self.rho + rng.gauss(0, 0.1))
        acc = (
            G * math.cos(phi) * math.sin(rho) + rng.gauss(0, 0.05),
            G * math.sin(phi) + rng.gauss(0, 0.05),
            G * math.cos(phi) * math.cos(rho) + rng.gauss(0, 0.05),
        )
        rot = (alpha + rng.gauss(0, 0.3), beta + rng.gauss(0, 0.3), gamma + rng.gauss(0, 0.3))
        return acc, rot


def _cast_frames(rng: random.Random) -> list[tuple[float, float, float]]:
    back = rng.uniform(180, 320)
    fwd = rng.uniform(300, 520)
    return ([(back, 0.0, 0.0)] * rng.randint(10, 14)
            + [(0.0, 0.0, 0.0)] * rng.randint(3, 7)
            + [(-fwd, 0.0, 0.0)] * rng.randint(8, 10))


def _lift_frames(rng: random.Random) -> list[tuple[float, float, float]]:
    amp = rng.uniform(200, 320)
    return ([(amp, 0.0, 0.0)] * rng.randint(5, 7)
            + [(-amp * 0.4, 0.0, 0.0)] * rng.randint(5, 7))


def _reel_frames(rng: random.Random, n_halves: int) -> list[tuple[float, float, float]]:
    out: list[tuple[float, float, float]] = []
    for h in range(n_halves):
        sign = 1.0 if h % 2 == 0 else -1.0
        amp = rng.uniform(200, 320) * sign
        out += [(0.0, amp, 0.0)] * 3 + [(0.0, amp, 0.0)] * rng.randint(12, 15) + [(0.0, amp, 0.0)] * 3
    return out


def build_session_frames(seed: int, n_cast: int = 6, n_lift: int = 6, n_reel: int = 3,
                         walk_blocks: int = 1):
    """返回 (frames[(beta,gamma,alpha)], labels[(frame_idx, gesture)])。"""
    rng = random.Random(seed)
    frames: list[tuple[float, float, float]] = []
    labels: list[tuple[int, str]] = []

    def rest(n: int) -> None:
        frames.extend([(0.0, 0.0, 0.0)] * n)

    rest(rng.randint(60, 90))
    acts = ["cast"] * n_cast + ["lift"] * n_lift + ["reel"] * n_reel + ["walk"] * walk_blocks
    rng.shuffle(acts)
    for act in acts:
        if act == "cast":
            rest(rng.randint(150, 240))          # 动作间隔 2.5–4s（与录制指南一致，避开冷却期）
            frames.extend(_cast_frames(rng))
            labels.append((len(frames), "cast"))
        elif act == "lift":
            rest(rng.randint(150, 240))
            frames.extend(_lift_frames(rng))
            labels.append((len(frames), "lift"))
        elif act == "reel":
            rest(rng.randint(150, 240))
            labels.append((len(frames), "reel_start"))
            frames.extend(_reel_frames(rng, rng.randint(6, 8)))
            labels.append((len(frames), "reel_stop"))
        elif act == "walk":
            rest(rng.randint(120, 180))
            for _ in range(rng.randint(180, 300)):
                frames.append((rng.uniform(-60, 60), rng.uniform(-60, 60), rng.uniform(-60, 60)))
    rest(rng.randint(90, 150))
    return frames, labels


def write_session(out_dir: Path, seed: int, **kwargs) -> None:
    """生成一个合成 session 目录：session-1.csv + labels.csv。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    frames, labels = build_session_frames(seed, **kwargs)
    rng = random.Random(seed + 1)
    sim = _Sim(rng, phi0=30.0)

    with open(out_dir / "session-1.csv", "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(FIELDS)
        for i, (beta, gamma, alpha) in enumerate(frames):
            t_ms = BASE_MS + i * 1000.0 / SAMPLE_HZ
            acc, rot = sim.step(beta, gamma, alpha)
            writer.writerow([f"{t_ms:.3f}", "motion", i + 1, f"{i * 1000.0 / SAMPLE_HZ:.3f}",
                             f"{acc[0]:.3f}", f"{acc[1]:.3f}", f"{acc[2]:.3f}",
                             f"{rot[0]:.3f}", f"{rot[1]:.3f}", f"{rot[2]:.3f}",
                             f"{1000.0 / SAMPLE_HZ:.3f}"])

    with open(out_dir / "labels.csv", "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["pc_t_ms", "gesture", "note"])
        for frame_idx, g in labels:
            writer.writerow([f"{BASE_MS + frame_idx * 1000.0 / SAMPLE_HZ:.3f}", g, ""])


def generate(out: Path, n_sessions: int = 4) -> None:
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for k in range(n_sessions):
        name = f"s{k + 1:02d}"
        if k == n_sessions - 1:
            # 最后一个 session 纯负向语料：只有走路 + 静置
            write_session(out / name, seed=100 + k, n_cast=0, n_lift=0, n_reel=0, walk_blocks=4)
        else:
            write_session(out / name, seed=100 + k, n_cast=6, n_lift=6, n_reel=3, walk_blocks=1)
    print(f"已生成 {n_sessions} 个合成会话 → {out}")


def main() -> None:
    parser = argparse.ArgumentParser(description="生成合成带标注录制数据（自测用）")
    parser.add_argument("--out", default="recordings_synth", help="输出目录（默认 recordings_synth）")
    parser.add_argument("--sessions", type=int, default=4, help="会话数（最后一个为纯负向语料）")
    args = parser.parse_args()
    generate(Path(args.out), args.sessions)


if __name__ == "__main__":
    main()
