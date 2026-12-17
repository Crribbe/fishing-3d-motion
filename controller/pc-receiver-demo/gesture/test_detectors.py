"""合成数据单元测试：验证姿态解算与三个动作状态机（先于真机数据）。

运行：cd controller/pc-receiver-demo && .venv/Scripts/python -m gesture.test_detectors
"""
from __future__ import annotations

import math
import random
import unittest

from .attitude import AttitudeEstimator
from .config import CONFIG
from .detectors import CastDetector, LiftDetector, ReelDetector
from .pipeline import GesturePipeline

DT = 1000.0 / 60.0  # 60Hz 采样间隔 ms


def trapezoid(t0_ms, ramp_up_ms, hold_ms, ramp_down_ms, peak, sign=1.0):
    """生成一段梯形角速度序列，返回 [(t_ms, beta)]。"""
    out = []
    t = t0_ms
    for i in range(int(ramp_up_ms // DT)):
        t += DT
        out.append((t, sign * peak * (i + 1) * DT / ramp_up_ms))
    for _ in range(int(hold_ms // DT)):
        t += DT
        out.append((t, sign * peak))
    for i in range(int(ramp_down_ms // DT)):
        t += DT
        out.append((t, sign * peak * (1 - (i + 1) * DT / ramp_down_ms)))
    return out


def feed_all(detector, series, dt_ms=DT, **extra):
    """把 (t, beta) 序列喂给 cast/lift 检测器；返回事件列表。

    elev 默认 20°（低竿位）：对 cast（需 ≥30°）不满足 arm 条件，对 lift（需 ≤45°）满足。
    测 cast 时传 elev=60（高竿位引杆）。
    """
    events = []
    for t, beta in series:
        if isinstance(detector, CastDetector):
            events += detector.step(beta, extra.get("elev", 20.0), extra.get("jerk"), dt_ms, t)
        else:
            events += detector.step(beta, extra.get("elev", 20.0), extra.get("jerk"),
                                    dt_ms, t, extra.get("cast_armed", False))
    return events


def feed_reel(detector, series, alpha=0.0, beta=0.0):
    events = []
    for t, gamma in series:
        events += detector.step(gamma, alpha, beta, DT, t)
    return events


class TestAttitude(unittest.TestCase):

    def _static_hold(self, elevation_deg, seconds=3.0, roll_deg=0.0):
        est = AttitudeEstimator(dict(CONFIG))
        atts = []
        t_phone = 0.0
        pc = 0.0
        phi, rho = math.radians(elevation_deg), math.radians(roll_deg)
        acc = {"x": 9.81 * math.cos(phi) * math.sin(rho),
               "y": 9.81 * math.sin(phi),
               "z": 9.81 * math.cos(phi) * math.cos(rho)}
        rot = {"alpha": 0.0, "beta": 0.0, "gamma": 0.0}
        for _ in range(int(seconds / (DT / 1000))):
            t_phone += DT
            pc += DT
            msg = {"v": 0, "type": "motion", "seq": 1, "t": t_phone,
                   "acc": acc, "accg": None, "rot": rot, "interval": DT}
            atts.append(est.update(msg, pc))
        return est, atts[-1]

    def test_static_elevation(self):
        est, att = self._static_hold(30.0)
        self.assertEqual(att["state"], "ready")
        self.assertAlmostEqual(att["elevation_deg"], 30.0, delta=1.5)
        self.assertAlmostEqual(att["roll_deg"], 0.0, delta=2.0)
        # tilt = z 轴与竖直夹角：绕 x 轴抬起 30° 时，z 轴也偏离竖直 30°
        self.assertAlmostEqual(att["tilt_deg"], 30.0, delta=2.0)

    def test_static_roll(self):
        est, att = self._static_hold(30.0, roll_deg=45.0)
        self.assertAlmostEqual(att["roll_deg"], 45.0, delta=3.0)

    def test_dynamic_swing_tracks_and_recovers(self):
        """快甩后回到静态，仰角应恢复（无漂移）。"""
        est, _ = self._static_hold(20.0, seconds=1.5)
        # 快速前后摆动 1s（β 峰 300°/s），acc 保持旧值（被门控拒绝校正）
        t_phone, pc = 1.5 * 1000, 1.5 * 1000
        for i in range(60):
            t_phone += DT
            pc += DT
            beta = 300 * math.sin(i / 60 * 2 * math.pi * 2)
            msg = {"v": 0, "type": "motion", "seq": 1, "t": t_phone,
                   "acc": {"x": 0.0, "y": 9.81 * math.sin(math.radians(20)), "z": 9.81 * math.cos(math.radians(20))},
                   "accg": None,
                   "rot": {"alpha": 0.0, "beta": beta, "gamma": 0.0}, "interval": DT}
            est.update(msg, pc)
        # 再静止 2s
        for _ in range(120):
            t_phone += DT
            pc += DT
            msg = {"v": 0, "type": "motion", "seq": 1, "t": t_phone,
                   "acc": {"x": 0.0, "y": 9.81 * math.sin(math.radians(20)), "z": 9.81 * math.cos(math.radians(20))},
                   "accg": None, "rot": {"alpha": 0.0, "beta": 0.0, "gamma": 0.0}, "interval": DT}
            att = est.update(msg, pc)
        self.assertAlmostEqual(att["elevation_deg"], 20.0, delta=4.0)


class TestCast(unittest.TestCase):

    def _cast_series(self):
        """后摆 +250°/s → 停顿 80ms → 前摆 −400°/s；返回 (series, 前摆过 −150 时刻)。"""
        series = []
        t0 = 500.0
        series += trapezoid(t0, 100, 150, 100, 250.0, sign=1.0)   # 后摆
        t0 = series[-1][0] + 80.0
        fwd = trapezoid(t0, 80, 120, 80, -400.0, sign=1.0)        # 前摆（负向）
        cross_t = None
        for t, beta in fwd:
            if beta <= -150.0 and cross_t is None:
                cross_t = t
            series.append((t, beta))
        return series, cross_t

    def test_cast_fires_once_at_forward_crossing(self):
        series, cross_t = self._cast_series()
        det = CastDetector(dict(CONFIG))
        events = feed_all(det, series, elev=60.0)   # 抛竿引杆时竿是抬起来的
        self.assertEqual(len(events), 1, f"期望 1 个 cast，得到 {events}")
        ev = events[0]
        self.assertEqual(ev["name"], "cast")
        self.assertGreaterEqual(ev["confidence"], 0.5)
        self.assertAlmostEqual(ev["t"], cross_t, delta=60.0)

    def test_weak_backswing_is_not_cast(self):
        """后摆太弱（峰值 130°/s，积分角小）不触发。"""
        series = trapezoid(500.0, 100, 80, 100, 130.0, sign=1.0)
        series += trapezoid(series[-1][0] + 80.0, 80, 80, 80, -300.0, sign=1.0)
        det = CastDetector(dict(CONFIG))
        events = feed_all(det, series, elev=60.0)
        self.assertEqual(len(events), 0)

    def test_cast_requires_elevation(self):
        series, _ = self._cast_series()
        det = CastDetector(dict(CONFIG))
        events = feed_all(det, series, elev=3.0)   # 垂手握机
        self.assertEqual(len(events), 0)


class TestLift(unittest.TestCase):

    def _lift_series(self):
        """先静 1s（干净窗口），再单相脉冲 +250°/s 约 200ms。"""
        series = [(t, 0.0) for t in (500.0 + i * DT for i in range(60))]
        t0 = series[-1][0] + DT
        series += trapezoid(t0, 50, 80, 70, 250.0, sign=1.0)
        return series

    def test_lift_fires_once(self):
        det = LiftDetector(dict(CONFIG))
        series = self._lift_series()
        events = feed_all(det, series, elev=20.0, jerk=20.0)   # 提竿发生在低竿位
        lifts = [e for e in events if e["name"] == "lift"]
        self.assertEqual(len(lifts), 1, f"期望 1 个 lift，得到 {lifts}")
        # 起跳即发：事件应出现在脉冲内（峰值附近，而非脉冲结束后）
        peak_t = series[int(len(series) * 0.5)][0]  # 粗略参考
        self.assertAlmostEqual(lifts[0]["t"], 500.0 + 60 * DT + 50 + 80 / 2, delta=120.0)

    def test_cast_forward_swing_is_not_lift(self):
        """抛竿发生在高竿位（elev > lift_elev_max），不应被报成提竿。"""
        series, _ = TestCast()._cast_series()
        det = LiftDetector(dict(CONFIG))
        events = feed_all(det, series, elev=60.0, jerk=20.0)
        lifts = [e for e in events if e["name"] == "lift"]
        self.assertEqual(len(lifts), 0)

    def test_long_sweep_fires_once_then_goes_quiet(self):
        """长摆动在起跳处会发 lift（设计取舍：起跳即发、低延迟），
        但脉冲结束后回到 IDLE，整段只报 1 次。误报控制靠负向语料 sweep lift_t_on。"""
        series = [(t, 0.0) for t in (500.0 + i * DT for i in range(60))]
        t0 = series[-1][0] + DT
        series += trapezoid(t0, 150, 300, 150, 220.0, sign=1.0)
        det = LiftDetector(dict(CONFIG))
        events = feed_all(det, series, elev=20.0, jerk=5.0)
        self.assertEqual(len(events), 1, f"期望恰好 1 个 lift（起跳即发），得到 {events}")
        # 脉冲结束后复位：同样的脉冲再来一次还能触发（冷却期内除外）
        t0 = series[-1][0] + 2000.0
        series2 = trapezoid(t0, 150, 300, 150, 220.0, sign=1.0)
        events2 = feed_all(det, series2, elev=20.0, jerk=5.0)
        self.assertEqual(len(events2), 1)


class TestReel(unittest.TestCase):

    def _reel_series(self, n_halves=6):
        """γ 轴 ±250°/s 交替（每半圈 ≈350ms），之后静默 1.2s。"""
        series = [(t, 0.0) for t in (500.0 + i * DT for i in range(30))]
        t0 = series[-1][0] + DT
        sign = 1.0
        for _ in range(n_halves):
            half = trapezoid(t0, 50, 250, 50, 250.0, sign=sign)
            series += half
            t0 = half[-1][0] + DT
            sign = -sign
        series += [(t, 0.0) for t in (t0 + i * DT for i in range(80))]  # 静默 1.2s+
        return series

    def test_reel_start_ticks_stop(self):
        det = ReelDetector(dict(CONFIG))
        events = feed_reel(det, self._reel_series())
        names = [(e["detail"]["phase"]) for e in events]
        self.assertEqual(names.count("start"), 1)
        self.assertEqual(names.count("tick"), 3)   # 6 个半圈：第 3 圈 start，4/5/6 tick
        self.assertEqual(names.count("stop"), 1)

    def test_axis_selectivity_rejects_beta_dominant(self):
        """能量在 β 轴时（|γ| < 1.5·|β|）不触发 reel。"""
        series, _ = TestCast()._cast_series()
        det = ReelDetector(dict(CONFIG))
        # 把 cast 的 β 序列伪装成 γ 序列，但 α/β 同时给大值 → 轴选择性拒绝
        events = []
        for t, beta in series:
            events += det.step(120.0, 0.0, 300.0, DT, t)   # γ=120 < 1.5*300
        self.assertEqual(len(events), 0)

    def test_two_half_turns_do_not_start(self):
        series = self._reel_series(n_halves=2)
        det = ReelDetector(dict(CONFIG))
        events = feed_reel(det, series)
        self.assertEqual(len([e for e in events if e["detail"]["phase"] == "start"]), 0)


class TestNoise(unittest.TestCase):
    """走路抖动 / 慢速换姿不得误报。"""

    def _noise(self, seed=42, seconds=10.0, max_dps=60.0):
        rng = random.Random(seed)
        out = []
        t = 1000.0
        while t < 1000.0 + seconds * 1000:
            t += DT
            out.append((t, rng.uniform(-max_dps, max_dps)))
        return out

    def test_walk_noise_no_events(self):
        series = self._noise()
        cfg = dict(CONFIG)
        cast, lift, reel = CastDetector(cfg), LiftDetector(cfg), ReelDetector(cfg)
        events = []
        for t, v in series:
            events += feed_all(cast, [(t, v)], elev=20.0, jerk=1.0)
            events += feed_all(lift, [(t, v)], jerk=1.0)
            events += feed_reel(reel, [(t, v)])
        self.assertEqual(len(events), 0, f"噪声段误报: {events}")

    def test_slow_reposition_no_events(self):
        """慢速换姿（±80°/s 长摆动）不触发任何事件。"""
        series = trapezoid(500.0, 400, 800, 400, 80.0, sign=1.0)
        series += trapezoid(series[-1][0] + 200.0, 400, 800, 400, 80.0, sign=-1.0)
        cfg = dict(CONFIG)
        cast, lift, reel = CastDetector(cfg), LiftDetector(cfg), ReelDetector(cfg)
        events = []
        for t, v in series:
            events += feed_all(cast, [(t, v)], elev=20.0)
            events += feed_all(lift, [(t, v)])
            events += feed_reel(reel, [(t, v)])
        self.assertEqual(len(events), 0, f"慢速换姿误报: {events}")


class TestPipeline(unittest.TestCase):
    """端到端：一致的 motion 流 → pipeline → 事件。"""

    def _make_motion(self, phi_deg, rho_deg, beta_dps, gamma_dps, t_phone, alpha_dps=0.0):
        phi, rho = math.radians(phi_deg), math.radians(rho_deg)
        return {"v": 0, "type": "motion", "seq": 1, "t": t_phone,
                "acc": {"x": 9.81 * math.cos(phi) * math.sin(rho),
                        "y": 9.81 * math.sin(phi),
                        "z": 9.81 * math.cos(phi) * math.cos(rho)},
                "accg": None,
                "rot": {"alpha": alpha_dps, "beta": beta_dps, "gamma": gamma_dps},
                "interval": DT}

    def test_pipeline_cast(self):
        pipe = GesturePipeline(dict(CONFIG), src="test")
        pc = 0.0
        t_phone = 0.0
        events = []
        # 1) 静置 1.5s（姿态校准，高竿位 60° 引杆）
        for _ in range(90):
            pc += DT
            t_phone += DT
            pipe.feed(self._make_motion(60.0, 0.0, 0.0, 0.0, t_phone), pc)
        # 2) 抛竿：β 后摆 +250 → 前摆 −400
        for beta in [250.0] * 12 + [0.0] * 5 + [-400.0] * 9 + [0.0] * 20:
            pc += DT
            t_phone += DT
            broadcast, _, _ = pipe.feed(self._make_motion(60.0, 0.0, beta, 0.0, t_phone), pc)
            events += [m for m in broadcast if m["type"] == "event"]
        casts = [e for e in events if e["name"] == "cast"]
        self.assertEqual(len(casts), 1, f"期望 1 个 cast，得到 {casts}")
        self.assertEqual(casts[0]["src"], "test")
        self.assertTrue(all("device" not in e for e in events))  # 未设 device 时不带该字段


if __name__ == "__main__":
    unittest.main(verbosity=2)
