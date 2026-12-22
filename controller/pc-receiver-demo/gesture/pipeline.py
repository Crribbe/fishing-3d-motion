"""GesturePipeline：把姿态解算 + 三个动作检测器串成一条管线。

每台手机连接一个实例（key = WebSocket 连接），断连销毁。
feed() 返回 (broadcast, direct, record_only)：
- broadcast：发给所有 monitor（以及 role=game 客户端）
- direct：只发给这台手机（calib 状态回应）
- record_only：低置信度事件（只写录制 CSV、不广播）
"""
from __future__ import annotations

import math

from . import filters
from .attitude import AttitudeEstimator
from .config import load_config
from .detectors import CastDetector, LiftDetector, ReelDetector

CALIB_DURATION_MS = 3000  # 手动校准：竖直握竿静止 3 秒
CALIB_AY_RATIO_MIN = 0.85  # |a_y|/|a| 校验下限（竖直握竿时 a_y ≈ ±g）


class GesturePipeline:
    def __init__(self, cfg: dict | None = None, src: str = "live") -> None:
        self.cfg = cfg or load_config()
        self.src = src
        self.attitude = AttitudeEstimator(self.cfg)
        self.cast = CastDetector(self.cfg)
        self.lift = LiftDetector(self.cfg)
        self.reel = ReelDetector(self.cfg)

        self._gyro_f = {"x": filters.OnePole(self.cfg["k_gyro"]),
                        "y": filters.OnePole(self.cfg["k_gyro"]),
                        "z": filters.OnePole(self.cfg["k_gyro"])}
        self._grav_ema = filters.VecEMA(self.cfg["k_grav"])
        self._ori_alpha_ema = filters.OnePole(0.1, initial=float("nan"))

        self.pose_seq = 0
        self.event_seq = 0
        self.last_motion_pc: float | None = None
        self.last_pose_pc: float | None = None
        self._last_t_phone: float | None = None
        self.roll_accum_deg = 0.0      # 自最近一次 reel/start 累计的绕竿转角

        self.calib: dict | None = None
        self._calib_elevs: list[float] = []
        self.device: str | None = None

    # ------------------------------------------------------------- 复位

    def reset(self) -> None:
        self.attitude.reset()
        self.cast.reset()
        self.lift.reset()
        self.reel.reset()
        self.last_motion_pc = None
        self.last_pose_pc = None
        self._last_t_phone = None
        self.roll_accum_deg = 0.0

    # ------------------------------------------------------------- 主入口

    def feed(self, message: dict, pc_t_ms: float) -> tuple[list[dict], list[dict], list[dict]]:
        """返回 (broadcast, direct, record_only)。"""
        broadcast: list[dict] = []
        direct: list[dict] = []
        record_only: list[dict] = []
        mtype = message.get("type")

        if mtype == "motion":
            self._feed_motion(message, pc_t_ms, broadcast, direct, record_only)
        elif mtype == "orient":
            self._feed_orient(message)
        elif mtype == "calib" and message.get("action") == "request":
            self._start_calib(pc_t_ms, broadcast, direct)

        return broadcast, direct, record_only

    # ------------------------------------------------------------- motion

    def _feed_motion(self, message: dict, pc_t_ms: float,
                     broadcast: list[dict], direct: list[dict], record_only: list[dict]) -> None:
        cfg = self.cfg

        # 断流复位：防止跨 gap 拼出假手势
        if self.last_motion_pc is not None and (pc_t_ms - self.last_motion_pc) > cfg["gap_reset_ms"]:
            self.cast.reset()
            self.lift.reset()
            self.reel.reset()
        self.last_motion_pc = pc_t_ms

        # 采样间隔（手机时钟差，钳制）
        dt_ms = filters.clamp_dt(
            message["t"] - self._last_t_phone if self._last_t_phone is not None else None,
            cfg["dt_clamp_min_ms"], cfg["dt_clamp_max_ms"],
        )
        self._last_t_phone = message["t"]

        att = self.attitude.update(message, pc_t_ms)

        # 特征：滤波后的角速度（已去零偏、符号校正）
        beta_f = gamma_f = alpha_f = 0.0
        if att["gyro_dps"] is not None:
            beta_f = self._gyro_f["x"].update(att["gyro_dps"]["x"])
            gamma_f = self._gyro_f["y"].update(att["gyro_dps"]["y"])
            alpha_f = self._gyro_f["z"].update(att["gyro_dps"]["z"])

        elev = abs(att["elevation_deg"])
        jerk = self._jerk(message)

        # 手动校准进行中：累计样本
        if self.calib is not None:
            rot = message.get("rot")
            acc = message.get("acc")
            if rot and all(isinstance(rot.get(k), (int, float)) for k in ("alpha", "beta", "gamma")):
                self.calib["rots"].append(rot)
            if acc and all(isinstance(acc.get(k), (int, float)) for k in ("x", "y", "z")):
                self.calib["accs"].append(acc)
            self._calib_elevs.append(att["elevation_deg"])
            if pc_t_ms - self.calib["t0"] >= CALIB_DURATION_MS:
                self._finish_calib(pc_t_ms, broadcast, direct)

        # 绕竿轴累计转角（收线 tick 动画用，start 时清零）
        self.roll_accum_deg = (self.roll_accum_deg + gamma_f * dt_ms / 1000.0) % 360.0

        # 校准未完成时动作层不触发（等稳定重力参考）
        if self.attitude.ready:
            for ev in self.cast.step(beta_f, elev, jerk, dt_ms, pc_t_ms):
                self._emit_event(broadcast, record_only, ev, pc_t_ms)
                self.lift.suppress_until = pc_t_ms + cfg["suppress_lift_after_cast_ms"]
                self.reel.suppress_until = pc_t_ms + cfg["suppress_reel_after_swing_ms"]
            for ev in self.lift.step(beta_f, elev, jerk, dt_ms, pc_t_ms, self.cast.state != "idle"):
                self._emit_event(broadcast, record_only, ev, pc_t_ms)
                self.cast.block_arm_until = pc_t_ms + cfg["suppress_cast_after_lift_ms"]
                self.reel.suppress_until = pc_t_ms + cfg["suppress_reel_after_swing_ms"]
            for ev in self.reel.step(gamma_f, alpha_f, beta_f, dt_ms, pc_t_ms):
                if ev.get("detail", {}).get("phase") == "start":
                    self.roll_accum_deg = 0.0
                self._emit_event(broadcast, record_only, ev, pc_t_ms)

        # pose 节流（时间驱动，采样率下降时跟随下降）
        if self.last_pose_pc is None or (pc_t_ms - self.last_pose_pc) >= 1000.0 / cfg["pose_hz"]:
            self.last_pose_pc = pc_t_ms
            broadcast.append(self._pose_message(pc_t_ms, att, gamma_f))

    # ------------------------------------------------------------- orient

    def _feed_orient(self, message: dict) -> None:
        alpha = message.get("alpha")
        if isinstance(alpha, (int, float)):
            if math.isnan(self._ori_alpha_ema.value):
                self._ori_alpha_ema.value = alpha
            else:
                self._ori_alpha_ema.update(alpha)

    # ------------------------------------------------------------- 特征

    def _jerk(self, message: dict) -> float | None:
        accg = message.get("accg")
        if accg and all(isinstance(accg.get(k), (int, float)) for k in ("x", "y", "z")):
            return filters.norm3((accg["x"], accg["y"], accg["z"]))
        acc = message.get("acc")
        if acc and all(isinstance(acc.get(k), (int, float)) for k in ("x", "y", "z")):
            # Android accg 常为 null：|acc − g_ema| 兜底（伪线性加速度）
            gx, gy, gz = self._grav_ema.update((acc["x"], acc["y"], acc["z"]))
            return math.sqrt((acc["x"] - gx) ** 2 + (acc["y"] - gy) ** 2 + (acc["z"] - gz) ** 2)
        return None

    # ------------------------------------------------------------- 消息装配

    def assemble_event(self, name: str, t_ms: float, confidence: float, detail: dict) -> dict:
        """装配一条协议事件消息（规则事件与 ML 事件共用同一序号 / device 约定）。"""
        self.event_seq += 1
        message = {
            "v": 1,
            "type": "event",
            "seq": self.event_seq,
            "name": name,
            "t": round(t_ms, 3),
            "confidence": confidence,
            "detail": detail,
            "src": self.src,
        }
        if self.device:
            message["device"] = self.device
        return message

    def _emit_event(self, broadcast: list[dict], record_only: list[dict],
                    ev: dict, pc_t_ms: float) -> None:
        message = self.assemble_event(ev["name"], pc_t_ms, ev["confidence"], ev["detail"])
        if ev["confidence"] >= self.cfg["event_min_confidence"]:
            broadcast.append(message)
        else:
            record_only.append(message)

    def _pose_message(self, pc_t_ms: float, att: dict, gamma_f: float) -> dict:
        self.pose_seq += 1
        if self.last_motion_pc is not None and (pc_t_ms - self.last_motion_pc) > self.cfg["lost_after_ms"]:
            quality = "lost"
        else:
            quality = {"init": "uncalibrated", "settling": "calibrating", "ready": "ok"}.get(
                att["state"], "uncalibrated")
        rod_dir = self._ori_alpha_ema.value
        return {
            "v": 1,
            "type": "pose",
            "seq": self.pose_seq,
            "t": round(pc_t_ms, 3),
            "quality": quality,
            "rod_tilt": att["elevation_deg"],
            "rod_dir": None if math.isnan(rod_dir) else round(rod_dir % 360.0, 1),
            "roll_rate": round(gamma_f, 1),
            "roll_deg": round(self.roll_accum_deg, 1),
            "src": self.src,
        }

    # ------------------------------------------------------------- 手动校准

    def _start_calib(self, pc_t_ms: float, broadcast: list[dict], direct: list[dict]) -> None:
        self.calib = {"t0": pc_t_ms, "rots": [], "accs": []}
        self._calib_elevs = []
        msg = {"v": 1, "type": "calib", "state": "started", "t": round(pc_t_ms, 3),
               "mode": "rod_up", "duration_ms": CALIB_DURATION_MS}
        broadcast.append(msg)
        direct.append(msg)

    def _finish_calib(self, pc_t_ms: float, broadcast: list[dict], direct: list[dict]) -> None:
        """calib 采样窗口结束：校验竖直握持，写入零偏与倾角零偏。"""
        assert self.calib is not None
        calib = self.calib
        self.calib = None
        if calib["accs"]:
            ay_abs = sum(abs(a["y"]) for a in calib["accs"]) / len(calib["accs"])
            a_norm = sum(filters.norm3((a["x"], a["y"], a["z"])) for a in calib["accs"]) / len(calib["accs"])
        else:
            ay_abs, a_norm = 0.0, 0.0

        if a_norm > 1e-6 and ay_abs / a_norm >= CALIB_AY_RATIO_MIN:
            if calib["rots"]:
                for key, ax in (("x", "beta"), ("y", "gamma"), ("z", "alpha")):
                    self.attitude.bias[key] = sum(r[ax] for r in calib["rots"]) / len(calib["rots"])
            tilt_offset = round(90.0 - sum(self._calib_elevs) / len(self._calib_elevs), 1) if self._calib_elevs else 0.0
            msg = {"v": 1, "type": "calib", "state": "done", "t": round(pc_t_ms, 3),
                   "result": {
                       "tilt_offset": tilt_offset,
                       "gyro_bias": {k: round(v, 2) for k, v in self.attitude.bias.items()},
                       "sign_tilt": 1,
                   }}
        else:
            msg = {"v": 1, "type": "calib", "state": "failed", "t": round(pc_t_ms, 3),
                   "reason": f"检测不到竖直握持（|a_y|/|a|={ay_abs / max(a_norm, 1e-9):.2f} < {CALIB_AY_RATIO_MIN}）"}
        broadcast.append(msg)
        direct.append(msg)
