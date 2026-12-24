"""录制数据 → ML 数据集（窗口 + 标签 + 分组）。

输入是 `server.py --record` 的产物：
    recordings/<时间戳>/session-1.csv   （type=motion 的行取 acc_xyz / rot_alpha/beta/gamma）
    recordings/<时间戳>/labels.csv      （pc_t_ms,gesture,note；gesture ∈ cast/lift/reel_start/reel_stop）

处理步骤：
1. 按 pc_t_ms 线性插值重采样到统一 60 Hz；
2. **尾随窗口**（窗口以样本时刻为结尾、向前取 90 样本）——与线上推理的环形缓冲一致：
   cast / lift 取「打点时刻结束」的窗口；reel 在 reel_start→reel_stop 间每 hop 取一个结尾时刻；
   idle 取与任何手势窗口都不重叠的窗口（默认每 200ms 一个）；
3. 按 session 名字分组（GroupKFold 用，防同一段手势的窗口跨训练/验证集泄漏）。
"""
from __future__ import annotations

import csv
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .features import WINDOW, HOP

SAMPLE_HZ = 60.0


@dataclass
class Session:
    name: str
    t_ms: np.ndarray                       # (N,) pc_t_ms
    acc: np.ndarray                        # (N, 3) m/s²（含重力）
    rot: np.ndarray                        # (N, 3) °/s（alpha, beta, gamma）
    labels: list[dict] = field(default_factory=list)   # [{"t": ms, "gesture": str}]


def discover_sessions(root: Path, labels_name: str = "labels.csv") -> list[tuple[str, Path, Path | None]]:
    """找出 recordings 根目录下的全部录制会话。

    支持两种布局：
    - recordings/<时间戳>/session-*.csv + labels.csv（server.py --record 的产物）
    - 直接传一个含 session-*.csv 的目录

    labels_name：标签文件名（默认 labels.csv；用 ml.align_labels 对齐后的标签时传
    "labels.aligned.csv"）。
    """
    root = Path(root)
    out: list[tuple[str, Path, Path | None]] = []
    if any(root.glob("session-*.csv")):
        labels = root / labels_name if (root / labels_name).exists() else None
        for csv_path in sorted(root.glob("session-*.csv")):
            out.append((f"{root.name}/{csv_path.stem}", csv_path, labels))
        return out
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        csv_files = sorted(d.glob("session-*.csv"))
        if not csv_files:
            continue
        labels = d / labels_name if (d / labels_name).exists() else None
        for csv_path in csv_files:
            out.append((f"{d.name}/{csv_path.stem}", csv_path, labels))
    return out


def load_session(name: str, csv_path: Path, labels_path: Path | None = None) -> Session:
    """读一个 session-*.csv（只取 type=motion 的行）+ 可选的 labels.csv。"""
    t_list: list[float] = []
    acc_list: list[tuple[float, float, float]] = []
    rot_list: list[tuple[float, float, float]] = []
    with open(csv_path, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row.get("type") != "motion":
                continue
            try:
                t_list.append(float(row["pc_t_ms"]))
                acc_list.append((float(row["acc_x"]), float(row["acc_y"]), float(row["acc_z"])))
                rot_list.append((float(row["rot_alpha"]), float(row["rot_beta"]), float(row["rot_gamma"])))
            except (KeyError, TypeError, ValueError):
                continue

    labels: list[dict] = []
    if labels_path is not None and Path(labels_path).exists():
        with open(labels_path, newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                g = (row.get("gesture") or "").strip()
                if g not in ("cast", "lift", "reel_start", "reel_stop"):
                    continue
                try:
                    labels.append({"t": float(row["pc_t_ms"]), "gesture": g})
                except (KeyError, TypeError, ValueError):
                    continue
    labels.sort(key=lambda d: d["t"])

    t = np.asarray(t_list, dtype=np.float64)
    acc = np.asarray(acc_list, dtype=np.float64).reshape(-1, 3)
    rot = np.asarray(rot_list, dtype=np.float64).reshape(-1, 3)
    if len(t) > 1 and np.any(np.diff(t) < 0):
        order = np.argsort(t, kind="stable")
        t, acc, rot = t[order], acc[order], rot[order]
    # 同一录制目录下可能有多个 session 共用一份 labels.csv：
    # 只保留时间落在本 session 范围内的标签（否则属于别的 session）
    if len(t) > 0:
        t_min, t_max = float(t[0]), float(t[-1])
        labels = [l for l in labels if t_min <= l["t"] <= t_max]
    return Session(name=name, t_ms=t, acc=acc, rot=rot, labels=labels)


def resample(session: Session, hz: float = SAMPLE_HZ) -> tuple[np.ndarray, np.ndarray, np.ndarray, float]:
    """线性插值重采样到固定 60Hz 网格。返回 (t_grid_sec, acc_r, rot_r, t0_ms)。"""
    if len(session.t_ms) < 2:
        return np.zeros(0), np.zeros((0, 3)), np.zeros((0, 3)), 0.0
    t0 = float(session.t_ms[0])
    t_rel = (session.t_ms - t0) / 1000.0
    n = int((t_rel[-1] - t_rel[0]) * hz) + 1
    t_grid = np.arange(n) / hz
    acc_r = np.stack([np.interp(t_grid, t_rel, session.acc[:, i]) for i in range(3)], axis=1)
    rot_r = np.stack([np.interp(t_grid, t_rel, session.rot[:, i]) for i in range(3)], axis=1)
    return t_grid, acc_r, rot_r, t0


# cast / lift 的窗口移位增强：同一个打点，窗口结尾往后挪 deltas（60Hz 样本数）各取一窗。
# 目的：14 个抛竿样本模型会过拟合"动作在窗口里的位置"，移位增强教它位置不变性
#（在线推理时窗口结尾相对动作的位置本来就会漂移 0~300ms）。0 = 原窗口。
SHIFT_AUG = (0, 6, 12, 18)

# 「窗口结尾这一刻是否刚发生动作」的 idle 判定（与在线事件检测语义一致）：
# 只要求窗口**尾部**最近 IDLE_TAIL_SAMPLES 个样本不落在动作附近；窗口较早部分含刚刚做完的
# 动作也算 idle —— 教模型「动作过后约 0.5s 概率要回落」，迟滞（p_release=0.5）才能释放、
# 连续动作（间隔 1.5–2.5s < 窗口长）才能逐个触发。
# （若 idle 排除"窗口任何位置与动作重叠"，相邻动作概率会一直 ≈1.0，只触发第一次。）
IDLE_TAIL_SAMPLES = 27        # 0.45 s @60Hz：窗口尾部「当前活跃」判定区
IDLE_PRE_MARGIN_SAMPLES = 6   # 动作点前 0.1s 不取 idle（临界窗不硬标负类）


def windows_from_session(session: Session, window: int = WINDOW, hop: int = HOP,
                         idle_every: int = 2,
                         shift_aug: tuple[int, ...] = SHIFT_AUG,
                         idle_tail: int = IDLE_TAIL_SAMPLES,
                         idle_pre_margin: int = IDLE_PRE_MARGIN_SAMPLES
                         ) -> tuple[np.ndarray, np.ndarray]:
    """从一个 session 截出带标签窗口。返回 (windows (n, window, 6), labels (n,) str)。

    标签语义 = 「窗口结尾这一刻是否刚发生某动作」：
    - cast / lift：窗口结尾 = 对齐后的动作时刻 + SHIFT_AUG（0..300ms）；
    - reel：窗口结尾在 reel_start→reel_stop 之间每 hop 取一个；
    - idle：窗口尾部 [c-idle_tail+1, c] 不与任何动作活跃区间相交（窗口前半段含旧动作也算 idle）。
    """
    t_grid, acc, rot, t0 = resample(session)
    n = len(t_grid)
    if n < window:
        return np.zeros((0, window, 6)), np.zeros((0,), dtype=object)
    x = np.concatenate([acc, rot], axis=1)              # (n, 6)
    half = window // 2

    def idx_of(t_ms: float) -> int:
        return int(round(((t_ms - t0) / 1000.0) * SAMPLE_HZ))

    # 每个条目是 (窗口结尾样本下标 c, 标签)：窗口 = x[c - window : c]，与在线环形缓冲同构
    picked: list[tuple[int, str]] = []
    # 动作活跃区间（样本下标，含端点）：cast/lift 是单个动作点 (idx, idx)；reel 是 [start, stop]
    active: list[tuple[int, int]] = []
    labels = session.labels
    shifts = tuple(sorted(set(shift_aug))) if shift_aug else (0,)
    i = 0
    while i < len(labels):
        g = labels[i]["gesture"]
        idx = idx_of(labels[i]["t"])
        if g in ("cast", "lift"):
            for d in shifts:
                picked.append((idx + d, g))
            active.append((idx, idx))
            i += 1
        elif g == "reel_start":
            j = i + 1
            while j < len(labels) and labels[j]["gesture"] != "reel_stop":
                j += 1
            if j < len(labels):
                s_idx = idx_of(labels[i]["t"])
                e_idx = idx_of(labels[j]["t"])
                centers = list(range(s_idx + half, e_idx + 1, hop))
                if not centers:
                    centers = [(s_idx + e_idx) // 2]
                for c in centers:
                    picked.append((c, "reel"))
                active.append((s_idx, e_idx))
                i = j + 1
            else:
                i += 1
        else:                                            # 孤立的 reel_stop
            i += 1

    # idle：只看窗口尾部 [c - idle_tail + 1, c] 是否落在动作活跃区间附近
    stride = hop * max(1, idle_every)
    for c in range(window, n + 1, stride):
        tail_start = c - idle_tail + 1
        if any(c >= gs - idle_pre_margin and tail_start <= ge for gs, ge in active):
            continue
        picked.append((c, "idle"))

    out_w: list[np.ndarray] = []
    out_y: list[str] = []
    for c, lab in picked:
        s = c - window
        e = c
        if s < 0 or e > n:
            continue
        out_w.append(x[s:e])
        out_y.append(lab)
    if not out_w:
        return np.zeros((0, window, 6)), np.zeros((0,), dtype=object)
    return np.asarray(out_w, dtype=np.float64), np.asarray(out_y, dtype=object)


_LABEL_GESTURES = ("cast", "lift", "reel_start", "reel_stop")


def _labels_file_has_rows(path: Path) -> bool:
    """标签文件里是否至少有 1 条有效打点。"""
    try:
        with open(path, newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if (row.get("gesture") or "").strip() in _LABEL_GESTURES:
                    return True
    except OSError:
        return False
    return False


def build_dataset(root: Path, labels_name: str = "labels.csv") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """→ windows (n, WINDOW, 6), labels (n,) str, groups (n,) str（按 session 分组）。

    只收录「所在录制目录有有效打点」的 session：
    - 同目录内没打点的 session（负向语料 / 纯 idle）照常收录 → 全部截成 idle 窗口；
    - 整个目录都没有有效打点（试录 / 联调测试录制）会被跳过，避免被整段当成 idle 负样本。
    """
    entries = discover_sessions(Path(root), labels_name)
    if not entries:
        raise FileNotFoundError(f"没有在 {root} 找到 session-*.csv")
    all_w: list[np.ndarray] = []
    all_y: list[np.ndarray] = []
    all_g: list[str] = []
    skipped: list[str] = []
    checked: dict[Path, bool] = {}
    for name, csv_path, labels_path in entries:
        if labels_path is None:
            skipped.append(name)
            continue
        lp = Path(labels_path)
        if lp not in checked:
            checked[lp] = _labels_file_has_rows(lp)
        if not checked[lp]:
            skipped.append(name)
            continue
        session = load_session(name, csv_path, labels_path)
        w, y = windows_from_session(session)
        if len(w) == 0:
            continue
        all_w.append(w)
        all_y.append(y)
        all_g.extend([name] * len(y))
    if skipped:
        shown = ", ".join(skipped[:4]) + (" …" if len(skipped) > 4 else "")
        print(f"（跳过 {len(skipped)} 个无打点标签的 session：{shown}）")
    if not all_w:
        raise ValueError("找到了录制文件，但没有截出任何有效窗口（数据太短、没有打点或格式不符？）")
    return np.concatenate(all_w), np.concatenate(all_y), np.asarray(all_g, dtype=object)


def channel_stats(windows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """6 通道的均值 / 标准差（CNN 输入标准化用）。"""
    flat = windows.reshape(-1, windows.shape[-1])
    return flat.mean(axis=0), flat.std(axis=0) + 1e-6
