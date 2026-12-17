"""离线回放：把录制的 CSV 喂给与线上同一份 GesturePipeline。

用法::

    python -m gesture.replay recordings/2026-12-17_15-30-00/session-1.csv
    python -m gesture.replay recordings/.../session-1.csv --fast --jsonl events.jsonl

（CSV 行按 pc_t_ms 升序重放；--fast 不等待真实时间。）
"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

from .config import load_config
from .pipeline import GesturePipeline

_ROT_KEYS = ("rot_alpha", "rot_beta", "rot_gamma")
_ACC_KEYS = ("acc_x", "acc_y", "acc_z")
_ACCG_KEYS = ("accg_x", "accg_y", "accg_z")


def _f(row: dict, key: str) -> float | None:
    v = row.get(key)
    if v is None or v == "":
        return None
    try:
        return float(v)
    except ValueError:
        return None


def row_to_message(row: dict) -> dict | None:
    """把 CSV 一行还原成协议消息（pose/event 行不还原，跳过）。"""
    mtype = row.get("type")
    if mtype == "motion":
        # CSV 列名 acc_x/... → 协议字段 x/y/z（键名不同，逐个映射）
        acc = {"x": _f(row, "acc_x"), "y": _f(row, "acc_y"), "z": _f(row, "acc_z")}
        if any(v is None for v in acc.values()):
            acc = None
        accg = {"x": _f(row, "accg_x"), "y": _f(row, "accg_y"), "z": _f(row, "accg_z")}
        if any(v is None for v in accg.values()):
            accg = None
        rot = {}
        rot["alpha"], rot["beta"], rot["gamma"] = (_f(row, k) for k in _ROT_KEYS)
        if any(v is None for v in rot.values()):
            rot = None
        return {
            "v": 0, "type": "motion",
            "seq": int(float(row.get("seq") or 0)),
            "t": float(row.get("phone_t_ms") or 0.0),
            "acc": acc, "accg": accg, "rot": rot,
            "interval": _f(row, "interval_ms"),
        }
    if mtype == "orient":
        vals = [_f(row, k) for k in ("ori_alpha", "ori_beta", "ori_gamma")]
        if any(v is None for v in vals):
            return None
        return {
            "v": 0, "type": "orient",
            "seq": int(float(row.get("seq") or 0)),
            "t": float(row.get("phone_t_ms") or 0.0),
            "alpha": vals[0], "beta": vals[1], "gamma": vals[2],
        }
    return None


def run_session(csv_path: Path, cfg: dict | None = None, src: str = "replay") -> list[dict]:
    """重放一个 CSV，返回全部 broadcast 消息（含 pose/event）。"""
    pipeline = GesturePipeline(cfg, src=src)
    out: list[dict] = []
    with open(csv_path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            pc_t = float(row["pc_t_ms"])
            msg = row_to_message(row)
            if msg is None:
                continue
            broadcast, direct, record_only = pipeline.feed(msg, pc_t)
            out.extend(broadcast)
            out.extend(record_only)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="回放录制 CSV 并打印姿态/动作输出")
    parser.add_argument("csv", help="录制的 raw CSV（session-*.csv）")
    parser.add_argument("--jsonl", default=None, help="把全部输出写为 JSONL")
    parser.add_argument("--fast", action="store_true", help="不等真实时间（默认）")
    args = parser.parse_args()

    events = run_session(Path(args.csv))
    events_of_interest = [m for m in events if m["type"] in ("event", "pose")]
    for m in events_of_interest:
        if m["type"] == "event":
            print(f"[{m['t']:>10.1f}ms] {m['name']:<5} conf={m['confidence']:.2f} {m['detail']}")
        else:
            print(f"[{m['t']:>10.1f}ms] pose tilt={m['rod_tilt']:>6} roll_rate={m['roll_rate']:>7} q={m['quality']}")
    print(f"\n共 {len(events)} 条输出（event {sum(1 for m in events if m['type']=='event')} / "
          f"pose {sum(1 for m in events if m['type']=='pose')}）")

    if args.jsonl:
        with open(args.jsonl, "w", encoding="utf-8") as fh:
            for m in events:
                fh.write(json.dumps(m, ensure_ascii=False) + "\n")
        print(f"已写入 {args.jsonl}")


if __name__ == "__main__":
    main()
