"""全部可调参数集中于此。

调参方式：
1. 直接改下面的 CONFIG（默认值）；
2. 在本目录放一个 config.json 覆盖部分字段（sweep.py 会生成它，线上也读它）：
   {"cast_a_back_min": 25.0, ...}
"""
from __future__ import annotations

import json
from pathlib import Path

CONFIG: dict = {
    # ---------- 滤波 ----------
    "k_gyro": 0.35,              # 角速度 one-pole IIR 系数（@60Hz 时间常数≈48ms）
    "k_grav": 0.03,              # 重力矢量 EMA 系数（时间常数≈0.55s）
    "dt_clamp_min_ms": 5,        # 积分 dt 钳制下限（防 0 除/重复时间戳）
    "dt_clamp_max_ms": 100,      # 积分 dt 钳制上限（丢包防假大积分）
    "gap_reset_ms": 250,         # motion 断流超过此值 → 全部状态机复位

    # ---------- 姿态（attitude.py） ----------
    "attitude_tau_s": 0.4,       # 互补滤波时间常数 τ（拐角频率 f_c = 1/(2πτ) ≈ 0.4 Hz）
    "attitude_settling_s": 1.0,  # 初始化后的快速收敛期（α×3）
    "attitude_acc_gate": 0.4,    # |‖acc‖−g| / g 超过此值则完全不信任 acc（挥竿瞬间）
    "still_rot_dps": 15.0,       # 静置判定：三轴角速度均低于此值
    "still_acc_tol": 3.0,        # 静置判定：|acc−EMA| < 此值（m/s²）
    "still_duration_s": 1.0,     # 静置持续此秒数才更新零偏 / 完成自动校准
    "bias_ema_tau_s": 5.0,       # 陀螺零偏 EMA 时间常数
    "gyro_sign_win_s": 2.0,      # 陀螺符号自检窗口
    "gyro_sign_min_dps": 60.0,   # 自检只统计 |ω| 超过此值的样本
    "gyro_sign_min_ratio": 0.5,  # 大角速度样本占比下限
    "gyro_sign_min_samples": 30, # 自检最少样本数

    # ---------- cast 抛竿（β 轴双相：合格后摆 → 反向前摆） ----------
    "cast_t_arm": 120.0,         # 摆候选启动阈值（°/s）
    "cast_t_back_min": 150.0,    # 后摆峰值下限
    "cast_a_back_min": 20.0,     # 后摆积分角下限（cast/lift 最强判别量）★★★
    "cast_t_fwd_on": 150.0,      # 前摆过阈即发
    "cast_t_back_max_ms": 600,   # 后摆最长时长
    "cast_t_rev_max_ms": 500,    # 后摆结束到前摆过阈的最长间隔
    # 竿抬角下限：抛竿引杆时竿是抬起来的。设计初值 10°，实测与提竿冲突——
    # 提竿发生在低竿位（竿指向水面），所以 arm 门限取 30°，与 lift_elev_max
    # 形成一个区间分工：低竿位急拉 = 提竿，高竿位摆动 = 抛竿。★★★
    "cast_elev_min": 30.0,
    "cast_accg_min": 12.0,       # 前摆线性加速度佐证（m/s²，仅置信度）
    "cast_cooldown_ms": 1500,    # 触发后抑制窗口
    # 游戏力度输出（cast 事件 detail.power_permille）：后摆峰值速度线性映射到 0–1000。
    # 游戏 CAST 指令的 powerPermille 直接用它；下限与游戏 castMinPowerPermille 默认值对齐。
    # 阈值按 2026-12-24 Android App 真机录制标定（规则 cast peak_back_dps：n=43，
    # min 195 / p25 306 / 中位 360 / p75 491 / max 686 °/s）。
    "cast_power_speed_lo": 150.0,    # 后摆峰值 ≤ 此值（°/s）→ 取下限
    "cast_power_speed_hi": 600.0,    # 后摆峰值 ≥ 此值（°/s）→ 1000（满力）
    "cast_power_min_permille": 120,  # 力度下限（千分比），对应游戏 castMinPowerPermille

    # ---------- lift 提竿（β 轴单相脉冲，起跳即发） ----------
    "lift_t_on": 180.0,          # 起跳阈值（°/s）
    "lift_t_clean_ms": 500,      # 起跳前干净窗口（无 ≥arm 的预摆）
    "lift_t_max_ms": 300,        # 脉冲最长时长（超过撤销，交给 cast 判定）
    "lift_a_max": 50.0,          # 脉冲积分角上限（超过 = 大幅摆动不是急拉）
    # 竿抬角上限：提竿发生在低竿位（竿指向水面、准备刺鱼）。与 cast_elev_min
    # 配合分离两个动作；真机测握姿后 sweep 10–60。★★★
    "lift_elev_max": 45.0,
    "lift_accg_min": 15.0,       # 急拉线性加速度佐证（m/s²，仅置信度）
    "lift_cooldown_ms": 1000,    # 触发后抑制窗口

    # ---------- reel 收线（γ 轴交替半圈计数） ----------
    "reel_t_on": 150.0,          # 起圈阈值（°/s）
    "reel_a_half_min": 20.0,     # 有效半圈最小积分角 ★★★
    "reel_t_half_min_ms": 60,    # 半圈时长下限
    "reel_t_half_max_ms": 700,   # 半圈时长上限
    "reel_axis_ratio": 1.5,      # 轴选择性：|γ| ≥ ratio·max(|α|,|β|)
    "reel_half_start": 3,        # 连续完成 N 个半圈才发 start
    "reel_t_gap_max_ms": 400,    # 半圈之间最大空隙（超过则计数清零）
    "reel_t_stop_ms": 800,       # 最后一个半圈之后这么久 → 发 stop（迟滞）
    "reel_cooldown_ms": 300,     # stop 后到下次 start 的间隙

    # ---------- 动作仲裁 ----------
    "suppress_cast_after_lift_ms": 500,   # 提竿后 cast 不许 arm
    "suppress_lift_after_cast_ms": 600,   # 抛竿后 lift 不许起跳
    "suppress_reel_after_swing_ms": 1000, # 抛竿/提竿后 1s 内不许 reel/start

    # ---------- 输出 ----------
    "pose_hz": 30,               # pose 连续状态流频率
    "event_min_confidence": 0.5, # 低于此置信度的事件只录制、不广播
    "lost_after_ms": 1000,       # 超过此时间无 motion → pose.quality = "lost"
}

_CONFIG_PATH = Path(__file__).with_name("config.json")


def load_config() -> dict:
    """默认值 + config.json 覆盖（sweep.py 生成的参数也走这里）。"""
    cfg = dict(CONFIG)
    if _CONFIG_PATH.exists():
        try:
            overrides = json.loads(_CONFIG_PATH.read_text(encoding="utf-8"))
            cfg.update({k: v for k, v in overrides.items() if k in CONFIG})
        except (OSError, json.JSONDecodeError):
            pass
    return cfg
