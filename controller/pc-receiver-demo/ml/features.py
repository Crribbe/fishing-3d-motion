"""20 维物理可解释特征（窗口 = 1.5s @ 60Hz = 90 样本 × 6 通道）。

通道顺序：acc_x, acc_y, acc_z（含重力，m/s²）, rot_alpha, rot_beta, rot_gamma（°/s）。
来源：docs/hardware/ml-design.md。训练与在线推理共用本文件，避免特征不一致。
"""
from __future__ import annotations

import numpy as np

WINDOW = 90        # 1.5 s @ 60 Hz
HOP = 6            # 100 ms（推理频率 10 Hz）
N_CHANNELS = 6

CHANNEL_NAMES = ("acc_x", "acc_y", "acc_z", "rot_alpha", "rot_beta", "rot_gamma")
CLASSES = ("idle", "cast", "lift", "reel")

FEATURE_NAMES = (
    "acc_x_mean", "acc_y_mean", "acc_z_mean",       # 1-3 平均倾斜（重力在机体系分量）
    "acc_norm_mean", "acc_norm_std",                # 4-5 |acc| 均值/标准差
    "rot_alpha_std", "rot_beta_std", "rot_gamma_std",  # 6-8 各轴角运动能量
    "rot_alpha_abs_max", "rot_beta_abs_max", "rot_gamma_abs_max",  # 9-11 角速度峰值
    "rot_beta_zero_cross",                          # 12 β 过零次数（抛竿双相结构）
    "rot_gamma_zero_cross",                         # 13 γ 过零次数（收线交替频率）
    "rot_norm_mean", "rot_norm_p90",                # 14-15 整体运动水平
    "rot_beta_peak_pos",                            # 16 |β| 峰值位置 / 窗口长
    "rot_norm_half_ratio",                          # 17 前半/后半能量比（时序不对称）
    "acc_rot_corr",                                 # 18 |acc| 与 |rot| 相关度
    "rot_gamma_ptp",                                # 19 γ 峰峰值
    "acc_y_range",                                  # 20 沿竿轴的冲击幅度
)


def _zero_crossings(x: np.ndarray) -> float:
    """统计符号变化次数（忽略 0 值，避免 0 ↔ ± 的虚假跳变）。"""
    s = np.sign(x)
    s = s[s != 0]
    if len(s) < 2:
        return 0.0
    return float(np.sum(s[1:] != s[:-1]))


def extract_features(window: np.ndarray) -> np.ndarray:
    """window: (WINDOW, 6) 原始单位 → (20,) 特征向量。"""
    w = np.asarray(window, dtype=np.float64)
    acc = w[:, :3]
    rot = w[:, 3:6]
    acc_norm = np.linalg.norm(acc, axis=1)
    rot_norm = np.linalg.norm(rot, axis=1)
    eps = 1e-9
    n = len(w)
    half = max(1, n // 2)
    std_first = float(np.std(rot_norm[:half]))
    std_second = float(np.std(rot_norm[half:])) if n - half > 1 else 0.0
    if np.std(acc_norm) > eps and np.std(rot_norm) > eps:
        corr = float(np.corrcoef(acc_norm, rot_norm)[0, 1])
    else:
        corr = 0.0
    feats = [
        float(acc[:, 0].mean()), float(acc[:, 1].mean()), float(acc[:, 2].mean()),
        float(acc_norm.mean()), float(acc_norm.std()),
        float(rot[:, 0].std()), float(rot[:, 1].std()), float(rot[:, 2].std()),
        float(np.abs(rot[:, 0]).max()), float(np.abs(rot[:, 1]).max()), float(np.abs(rot[:, 2]).max()),
        _zero_crossings(rot[:, 1]), _zero_crossings(rot[:, 2]),
        float(rot_norm.mean()), float(np.percentile(rot_norm, 90)),
        float(np.argmax(np.abs(rot[:, 1])) / max(1, n - 1)),
        (std_first + eps) / (std_second + eps),
        corr,
        float(rot[:, 2].max() - rot[:, 2].min()),
        float(acc[:, 1].max() - acc[:, 1].min()),
    ]
    return np.asarray(feats, dtype=np.float64)


def extract_features_batch(windows: np.ndarray) -> np.ndarray:
    """(n, WINDOW, 6) → (n, 20)."""
    return np.stack([extract_features(w) for w in windows])
