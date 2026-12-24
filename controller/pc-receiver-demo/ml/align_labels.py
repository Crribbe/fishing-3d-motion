"""把滞后的打点标签对齐到真实动作时刻（修正「动作做完才按按钮」的时序偏差）。

问题：手动录制时，人往往在动作做完约 0.5–1.5s 后才点打点按钮。训练用的是尾随窗口
（窗口以标签时刻结尾），标签滞后会让模型学到「动作 + 之后约 1s 的尾巴」的模式，
在线触发也跟着晚同样久。实测老录制（2026-12-22_10-15-58）：
    lift 标签比动作能量峰晚 中位 1194ms，cast 晚 1168ms。

做法：对 cast / lift 标签，在 [t - search_ms, t + lookahead_ms] 内计算角速度模长
|rot| 的平滑包络，取**离标签最近的一段**能量段（段内峰值 ≥ max(min_energy, rel_energy×窗口最大能量)）
的峰值时刻作为新标签时刻。
- cast 是双相摆动（后摆 → 前摆），离标签最近的那段就是前摆 → 对齐到前摆峰（与规则检测器触发点一致）；
- lift 是单相脉冲 → 对齐到脉冲峰；
- reel_start / reel_stop 是区间标记（reel 窗口在两者之间滑窗），默认不改。

用法::

    python -m ml.align_labels --recordings recordings              # 只看报告（不写文件）
    python -m ml.align_labels --recordings recordings --write      # 写 labels.aligned.csv
    # 之后训练/评估：python -m ml.train --recordings recordings \
    #                  --labels-file labels.aligned.csv --model rf
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

import numpy as np

from .data import discover_sessions, load_session

ALIGN_GESTURES = ("cast", "lift")


def _smooth(x: np.ndarray, k: int) -> np.ndarray:
    if k <= 1 or len(x) < k:
        return x
    kernel = np.ones(k, dtype=np.float64) / k
    return np.convolve(x, kernel, mode="same")


def _find_peak(t: np.ndarray, energy: np.ndarray, t_lab: float,
               search_ms: float, lookahead_ms: float,
               min_energy: float, rel_energy: float) -> tuple[float, float, float] | None:
    """在标签之前找「最近的一段显著能量」的峰值。返回 (peak_t, peak_energy, window_max)。"""
    m = (t >= t_lab - search_ms) & (t <= t_lab + lookahead_ms)
    if not m.any():
        return None
    ts = t[m]
    es = energy[m]
    emax = float(es.max())
    if emax < min_energy:
        return None
    thr = max(min_energy, rel_energy * emax)
    idx = np.nonzero(es >= thr)[0]
    if len(idx) == 0:
        return None
    # 取最后一个连续段（离标签最近的显著能量段）
    end = int(idx[-1])
    k = len(idx) - 1
    while k > 0 and idx[k - 1] == idx[k] - 1:
        k -= 1
    start = int(idx[k])
    seg = es[start:end + 1]
    j = int(np.argmax(seg))
    return float(ts[start + j]), float(seg[j]), emax


def align_labels(t_ms: np.ndarray, rot: np.ndarray, labels: list[dict],
                 gestures: tuple[str, ...] = ALIGN_GESTURES,
                 search_ms: float = 2000.0, lookahead_ms: float = 150.0,
                 smooth_k: int = 7, min_energy_dps: float = 80.0,
                 rel_energy: float = 0.25) -> list[dict]:
    """返回对齐后的标签列表（含原 t / 新 t / 偏移 / 峰值能量）。不修改入参。"""
    out: list[dict] = []
    if len(t_ms) >= 2:
        energy = np.sqrt(rot[:, 0] ** 2 + rot[:, 1] ** 2 + rot[:, 2] ** 2)
        energy = _smooth(energy, smooth_k)
    for lab in labels:
        item = dict(lab)
        item["old_t"] = float(lab["t"])
        if lab["gesture"] in gestures and len(t_ms) >= 2:
            peak = _find_peak(t_ms, energy, float(lab["t"]), search_ms, lookahead_ms,
                              min_energy_dps, rel_energy)
            if peak is not None:
                item["t"] = peak[0]
                item["peak_energy_dps"] = round(peak[1], 1)
        item["shift_ms"] = round(item["t"] - item["old_t"], 1)
        out.append(item)
    return out


def align_recording_dir(directory: Path, gestures: tuple[str, ...] = ALIGN_GESTURES,
                        **kwargs) -> list[dict]:
    """对一个录制目录（可能含多个 session-*.csv）的全部标签做对齐。"""
    directory = Path(directory)
    labels_path = directory / "labels.csv"
    if not labels_path.exists():
        return []
    sessions = []
    for csv_path in sorted(directory.glob("session-*.csv")):
        sess = load_session(f"{directory.name}/{csv_path.stem}", csv_path, labels_path)
        if len(sess.t_ms) >= 2:
            sessions.append(sess)
    if not sessions:
        return []
    # labels.csv 是整个目录共享的：load_session 会按各自 session 时间范围过滤；
    # 同一标签只属于一个 session，用 (old_t, gesture) 去重合并。
    seen: dict[tuple[float, str], dict] = {}
    for sess in sessions:
        aligned = align_labels(sess.t_ms, sess.rot, sess.labels, gestures, **kwargs)
        for item in aligned:
            key = (item["old_t"], item["gesture"])
            seen[key] = {**item, "session": sess.name}
    return sorted(seen.values(), key=lambda d: d["old_t"])


def _write_aligned(directory: Path, aligned: list[dict], suffix: str = ".aligned") -> Path:
    """写 labels<suffix>.csv：按原顺序写全部标签（cast/lift 用对齐后的时刻，其余原样）。"""
    src = directory / "labels.csv"
    rows = list(csv.DictReader(open(src, newline="", encoding="utf-8")))
    by_key = {(item["old_t"], item["gesture"]): item for item in aligned}
    out_path = directory / f"labels{suffix}.csv"
    with open(out_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["pc_t_ms", "gesture", "note"])
        for row in rows:
            g = (row.get("gesture") or "").strip()
            try:
                t = float(row["pc_t_ms"])
            except (KeyError, TypeError, ValueError):
                continue
            item = by_key.get((t, g))
            t_out = item["t"] if item is not None else t
            note = row.get("note") or ""
            if item is not None and item.get("shift_ms"):
                tag = f"aligned {item['shift_ms']:+.0f}ms"
                note = f"{note} {tag}".strip()
            writer.writerow([f"{t_out:.3f}", g, note])
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="把滞后的打点标签对齐到动作能量峰")
    parser.add_argument("--recordings", required=True, help="录制数据根目录（或单个含 session-*.csv 的目录）")
    parser.add_argument("--write", action="store_true", help="写入 labels.aligned.csv（默认只打印报告）")
    parser.add_argument("--suffix", default=".aligned", help="输出文件名后缀（默认 .aligned → labels.aligned.csv）")
    parser.add_argument("--search-ms", type=float, default=2000.0, help="向前搜索窗口 ms（默认 2000）")
    parser.add_argument("--lookahead-ms", type=float, default=150.0, help="向后容差 ms（默认 150）")
    parser.add_argument("--min-energy-dps", type=float, default=80.0, help="能量下限 °/s（默认 80）")
    parser.add_argument("--rel-energy", type=float, default=0.25, help="显著段阈值 = 该比例×窗口最大能量（默认 0.25）")
    args = parser.parse_args()

    root = Path(args.recordings)
    dirs = [root] if any(root.glob("session-*.csv")) else sorted(d for d in root.iterdir() if d.is_dir())
    for d in dirs:
        if not (d / "labels.csv").exists():
            continue
        aligned = align_recording_dir(d, search_ms=args.search_ms, lookahead_ms=args.lookahead_ms,
                                      min_energy_dps=args.min_energy_dps, rel_energy=args.rel_energy)
        if not aligned:
            continue
        by_g: dict[str, list[float]] = {}
        unchanged = 0
        for item in aligned:
            by_g.setdefault(item["gesture"], []).append(item["shift_ms"])
            if item["shift_ms"] == 0:
                unchanged += 1
        parts = []
        for g, shifts in by_g.items():
            arr = np.asarray(shifts, dtype=np.float64)
            if g in ALIGN_GESTURES:
                parts.append(f"{g}: n={len(arr)} 中位偏移={np.median(arr):+.0f}ms 范围=[{arr.min():+.0f},{arr.max():+.0f}]")
            else:
                parts.append(f"{g}: n={len(arr)}（不改）")
        line = f"[{d.name}] " + " | ".join(parts)
        if args.write:
            out_path = _write_aligned(d, aligned, args.suffix)
            line += f" → {out_path.name}"
        print(line)


if __name__ == "__main__":
    main()
