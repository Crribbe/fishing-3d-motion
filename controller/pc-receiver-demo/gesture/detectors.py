"""三个钓鱼动作的阈值状态机（纯函数类：feed → events，线上与回放共用）。

结构判别是核心设计（对应硬件方案文档）：
- cast 抛竿：β 轴「双相」——合格后摆（积分角 ≥ A_BACK_MIN 且峰值 ≥ T_BACK_MIN）
  → 500ms 内反向前摆过阈。走路抖动没有结构，天然免疫。
- lift 提竿：β 轴「单相脉冲」——起跳即发，但要求本次过阈是 500ms 内的
  **第一次**越过 arm 门限（干净窗口），cast 的前摆必然带着后摆痕迹会被挡下。
- reel 收线：γ 轴「交替半圈计数」——能量集中在绕竿轴 + 半圈积分角下限 +
  3 个半圈才 start + 空隙超时 stop。

detector 输出原始事件 dict（不含协议字段），由 pipeline 装配成消息。
"""
from __future__ import annotations

import math


def _sign(x: float) -> float:
    return 1.0 if x >= 0 else -1.0


class CastDetector:
    """抛竿：双相摆动（合格后摆 → 反向前摆）。"""

    def __init__(self, cfg: dict) -> None:
        self.cfg = cfg
        self.state = "idle"            # idle | backswing | windup_done
        self.block_arm_until = 0.0     # 由仲裁器设置（lift 之后）
        self.cooldown_until = 0.0
        self._s0 = 0.0
        self._t0 = 0.0
        self._t_rev = 0.0
        self._a_back = 0.0             # 后摆积分角（°）
        self._peak_back = 0.0
        self._elev0: float | None = None
        self._low_time = 0.0           # WINDUP_DONE 里 |β|<40 的持续时间

    def reset(self) -> None:
        self.state = "idle"
        self._a_back = 0.0
        self._peak_back = 0.0
        self._low_time = 0.0

    def step(self, beta: float, elev: float | None, jerk: float | None,
             dt_ms: float, t_ms: float) -> list[dict]:
        cfg = self.cfg
        dt_s = dt_ms / 1000.0
        events: list[dict] = []

        if self.state == "idle":
            if t_ms < self.block_arm_until or t_ms < self.cooldown_until:
                return events
            elev_ok = elev is None or elev >= cfg["cast_elev_min"]  # 校准未完成时放宽
            if abs(beta) >= cfg["cast_t_arm"] and elev_ok:
                self.state = "backswing"
                self._s0 = _sign(beta)
                self._t0 = t_ms
                self._a_back = 0.0
                self._peak_back = 0.0
                self._elev0 = elev
            return events

        if self.state == "backswing":
            if t_ms - self._t0 > cfg["cast_t_back_max_ms"]:
                self.reset()
                return events
            if beta * self._s0 > 0:
                self._a_back += beta * dt_s
                self._peak_back = max(self._peak_back, abs(beta))
                if self._a_back >= cfg["cast_a_back_min"] and self._peak_back >= cfg["cast_t_back_min"]:
                    self.state = "windup_done"
                    self._t_rev = t_ms
                    self._low_time = 0.0
            else:
                # 过零：后摆结束。达标 → 进入引而不发窗口；不达标 → 放弃
                if self._a_back >= cfg["cast_a_back_min"] and self._peak_back >= cfg["cast_t_back_min"]:
                    self.state = "windup_done"
                    self._t_rev = t_ms
                    self._low_time = 0.0
                else:
                    self.reset()
            return events

        # windup_done：等待反向前摆
        if t_ms - self._t_rev > cfg["cast_t_rev_max_ms"]:
            self.reset()
            return events
        if abs(beta) < 40.0:
            self._low_time += dt_ms
            if self._low_time >= 100.0:      # 引而不发 → 不是抛竿
                self.reset()
                return events
        else:
            self._low_time = 0.0
        if beta * self._s0 < 0 and abs(beta) >= cfg["cast_t_fwd_on"]:
            # 注意：不在触发瞬间用「前摆峰值下限」否决——过阈瞬间 |β| 就是阈值本身，
            # 按峰值否决会让每一次抛竿都变成低置信度。峰值裕度已在分母里体现。
            conf = (
                0.50
                + 0.20 * min(1.0, (self._peak_back - cfg["cast_t_back_min"]) / 100.0)
                + 0.20 * min(1.0, (abs(beta) - cfg["cast_t_fwd_on"]) / 150.0)
                + 0.10 * (1.0 - (t_ms - self._t_rev) / cfg["cast_t_rev_max_ms"])
            )
            if jerk is not None and jerk >= cfg["cast_accg_min"]:
                conf = min(1.0, conf + 0.05)
            # 游戏力度：后摆峰值速度 ↑ → 甩得越远（详见 config.py cast_power_* 注释）
            lo = cfg["cast_power_speed_lo"]
            hi = cfg["cast_power_speed_hi"]
            power = (self._peak_back - lo) / max(1.0, hi - lo)
            power = min(1.0, max(cfg["cast_power_min_permille"] / 1000.0, power))
            events.append({
                "name": "cast", "t": t_ms, "confidence": round(conf, 3),
                "detail": {
                    "peak_back_dps": round(self._peak_back, 1),
                    "fwd_speed_dps": round(abs(beta), 1),
                    "duration_ms": round(t_ms - self._t0),
                    "elev_start_deg": None if self._elev0 is None else round(self._elev0, 1),
                    "amp_back_deg": round(self._a_back, 1),
                    "power_permille": int(round(power * 1000)),
                    "axis": "beta",
                },
            })
            self.cooldown_until = t_ms + cfg["cast_cooldown_ms"]
            self.reset()
        return events


class LiftDetector:
    """提竿：β 轴单相脉冲，起跳即发（低延迟），带干净窗口门控。"""

    def __init__(self, cfg: dict) -> None:
        self.cfg = cfg
        self.state = "idle"            # idle | pulse_track
        self.suppress_until = 0.0      # 由仲裁器设置（cast 之后）
        self.cooldown_until = 0.0
        self._prev_above_arm = False
        self._last_above_end = -1e9    # 上一次 |β| 回落到 arm 以下的时刻
        self._pulse_clean = False      # 当前脉冲是否干净（前面 500ms 无预摆）
        self._pulse_start = 0.0
        self._a_lift = 0.0
        self._sign_fire = 0.0
        self._t_fire = 0.0

    def reset(self) -> None:
        self.state = "idle"
        self._a_lift = 0.0

    def _track_arm_edges(self, beta: float, t_ms: float) -> None:
        cfg = self.cfg
        above = abs(beta) >= cfg["cast_t_arm"]
        if above and not self._prev_above_arm:
            # 上升沿：判断这个脉冲是否干净（之前 500ms 内无 arm 级预摆）
            self._pulse_clean = (t_ms - self._last_above_end) >= cfg["lift_t_clean_ms"]
            self._pulse_start = t_ms
        elif not above and self._prev_above_arm:
            self._last_above_end = t_ms
        self._prev_above_arm = above

    def step(self, beta: float, elev: float | None, jerk: float | None,
             dt_ms: float, t_ms: float, cast_armed: bool) -> list[dict]:
        cfg = self.cfg
        dt_s = dt_ms / 1000.0
        events: list[dict] = []
        self._track_arm_edges(beta, t_ms)

        if self.state == "pulse_track":
            # 追尾确认：脉冲是否过大/过长（是的话交给 cast 判定）
            self._a_lift += beta * dt_s
            if abs(self._a_lift) > cfg["lift_a_max"] or (t_ms - self._t_fire) > cfg["lift_t_max_ms"]:
                self.reset()
            elif beta * self._sign_fire < 0:    # 过零 = 脉冲正常结束
                self.reset()
            return events

        # idle
        if t_ms < self.suppress_until or t_ms < self.cooldown_until or cast_armed:
            return events
        # 竿位门控：提竿发生在低竿位（竿指向水面）。高竿位摆动是抛竿的地盘。
        elev_ok = elev is None or elev <= cfg["lift_elev_max"]
        if (
            abs(beta) >= cfg["lift_t_on"]
            and self._pulse_clean
            and (t_ms - self._pulse_start) <= cfg["lift_t_max_ms"]
            and elev_ok
        ):
            jerk_m = min(1.0, (jerk - cfg["lift_accg_min"]) / 10.0) if jerk is not None else 0.0
            conf = 0.55 + 0.25 * min(1.0, (abs(beta) - cfg["lift_t_on"]) / 150.0) + 0.20 * max(0.0, jerk_m)
            events.append({
                "name": "lift", "t": t_ms, "confidence": round(conf, 3),
                "detail": {
                    "peak_gyro_dps": round(abs(beta), 1),
                    "axis": "beta",
                    "jerk": None if jerk is None else round(jerk, 1),
                },
            })
            self.state = "pulse_track"
            self._t_fire = t_ms
            self._sign_fire = _sign(beta)
            self._a_lift = beta * dt_s
            self.cooldown_until = t_ms + cfg["lift_cooldown_ms"]
        return events


class ReelDetector:
    """收线：γ 轴交替半圈计数（3 个半圈 → start，每半圈 → tick，超时 → stop）。"""

    def __init__(self, cfg: dict) -> None:
        self.cfg = cfg
        self.state = "idle"            # idle | half_turn
        self.suppress_until = 0.0      # 由仲裁器设置（cast/lift 之后）
        self.cooldown_until = 0.0
        self.n = 0                     # 连续有效半圈计数
        self.last_half_t: float | None = None
        self.started = False           # 是否已发 start（决定要不要发 stop）
        self._s0 = 0.0
        self._t0 = 0.0
        self._a_half = 0.0

    def reset(self) -> None:
        self.state = "idle"
        self.n = 0
        self._a_half = 0.0

    def step(self, gamma: float, alpha: float, beta: float, dt_ms: float, t_ms: float) -> list[dict]:
        cfg = self.cfg
        dt_s = dt_ms / 1000.0
        events: list[dict] = []

        if self.state == "half_turn":
            self._a_half += gamma * dt_s
            if gamma * self._s0 <= 0:                      # 过零（含恰好回 0）→ 评估半圈
                dur = t_ms - self._t0
                valid = (
                    abs(self._a_half) >= cfg["reel_a_half_min"]
                    and cfg["reel_t_half_min_ms"] <= dur <= cfg["reel_t_half_max_ms"]
                )
                if valid:
                    self.n += 1
                    self.last_half_t = t_ms
                    hz = round(1000.0 / (2 * dur), 1) if dur > 0 else 0.0
                    if self.n == cfg["reel_half_start"]:
                        self.started = True
                        events.append({
                            "name": "reel", "t": t_ms, "confidence": 0.9,
                            "detail": {"phase": "start", "half_turns": self.n, "hz": hz},
                        })
                    elif self.n > cfg["reel_half_start"]:
                        events.append({
                            "name": "reel", "t": t_ms, "confidence": 0.9,
                            "detail": {
                                "phase": "tick", "direction": int(self._s0),
                                "deg": round(abs(self._a_half), 0), "hz": hz,
                            },
                        })
                else:
                    self.n = 0                              # 无效半圈打断计数
                self.state = "idle"
            elif t_ms - self._t0 > cfg["reel_t_half_max_ms"]:
                self.n = 0                                  # 慢速换姿不是收线
                self.state = "idle"
            return events

        # idle：先处理 stop / gap
        if self.last_half_t is not None:
            gap = t_ms - self.last_half_t
            if gap > cfg["reel_t_gap_max_ms"]:
                self.n = 0                                  # 半圈之间空隙过大：计数清零
            if self.started and gap > cfg["reel_t_stop_ms"]:
                events.append({
                    "name": "reel", "t": t_ms, "confidence": 0.9,
                    "detail": {"phase": "stop"},
                })
                self.started = False
                self.n = 0
                self.cooldown_until = t_ms + cfg["reel_cooldown_ms"]
                return events

        if t_ms < self.suppress_until or t_ms < self.cooldown_until:
            return events
        if (
            abs(gamma) >= cfg["reel_t_on"]
            and abs(gamma) >= cfg["reel_axis_ratio"] * max(abs(alpha), abs(beta))
        ):
            self.state = "half_turn"
            self._s0 = _sign(gamma)
            self._t0 = t_ms
            self._a_half = gamma * dt_s
        return events
