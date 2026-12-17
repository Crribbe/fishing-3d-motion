"""对齐评估：把回放事件与人工打点（labels.csv）对齐，统计 TP/FN/FP 与触发延迟。

labels.csv 列：pc_t_ms,gesture,note
gesture 取值：cast / lift / reel_start / reel_stop（操作员录制时打点）
"""
from __future__ import annotations

import argparse
import csv
import statistics
from pathlib import Path

from .replay import run_session

# 事件 ↔ 打点匹配窗口（ms）
MATCH_WINDOW = {"cast": 400, "lift": 400, "reel_start": 1500, "reel_stop": 1500}
# 收线事件 phase 到打点名的映射
REEL_MAP = {"start": "reel_start", "stop": "reel_stop", "tick": None}


def load_labels(path: Path) -> list[dict]:
    labels = []
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            try:
                t = float(row["pc_t_ms"])
            except (TypeError, ValueError):
                continue
            labels.append({"t": t, "gesture": (row.get("gesture") or "").strip(),
                           "note": row.get("note") or ""})
    return labels


def event_key(m: dict) -> str | None:
    if m["name"] in ("cast", "lift"):
        return m["name"]
    if m["name"] == "reel":
        return REEL_MAP.get(m.get("detail", {}).get("phase"))
    return None


def evaluate(session_csv: Path, labels_csv: Path, cfg: dict | None = None) -> dict:
    events = [m for m in run_session(session_csv, cfg) if m["type"] == "event"]
    labels = load_labels(labels_csv)

    matches: list[tuple[float, float, str]] = []   # (label_t, delay, gesture)
    used_events: set[int] = set()
    fps = 0
    for label in labels:
        window = MATCH_WINDOW.get(label["gesture"], 400)
        best = None
        for i, ev in enumerate(events):
            if i in used_events:
                continue
            if event_key(ev) != label["gesture"]:
                continue
            d = abs(ev["t"] - label["t"])
            if d <= window and (best is None or d < best[0]):
                best = (d, i)
        if best is not None:
            matches.append((label["t"], events[best[1]]["t"] - label["t"], label["gesture"]))
            used_events.add(best[1])
        else:
            fps += 0  # FN 单独统计
    # 未被任何打点匹配的事件 = FP
    unmatched = [ev for i, ev in enumerate(events) if i not in used_events]
    fn = len(labels) - len(matches)

    delays = [m[1] for m in matches]
    return {
        "labels": len(labels),
        "tp": len(matches),
        "fn": fn,
        "fp": len(unmatched),
        "median_delay_ms": round(statistics.median(delays), 1) if delays else None,
        "p95_delay_ms": round(sorted(delays)[int(len(delays) * 0.95) - 1] if len(delays) >= 20 else (sorted(delays)[-1] if delays else None), 1) if delays else None,
        "fp_details": [(ev["t"], ev["name"], ev["confidence"]) for ev in unmatched],
        "fn_details": [l for l in labels if not any(abs(l["t"] - m[0]) < 1e-6 for m in matches)],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="评估回放事件与人工打点的对齐情况")
    parser.add_argument("session_csv")
    parser.add_argument("--labels", default=None, help="labels.csv 路径（默认同目录下找）")
    args = parser.parse_args()
    session = Path(args.session_csv)
    labels = Path(args.labels) if args.labels else session.parent / "labels.csv"
    result = evaluate(session, labels)
    print(f"打点 {result['labels']} 条 | TP {result['tp']} | FN {result['fn']} | FP {result['fp']}")
    print(f"触发延迟：中位 {result['median_delay_ms']} ms | p95 {result['p95_delay_ms']} ms")
    if result["fp_details"]:
        print("误报：")
        for t, name, conf in result["fp_details"]:
            print(f"  [{t:>10.1f}ms] {name} conf={conf}")


if __name__ == "__main__":
    main()
