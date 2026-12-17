"""互补滤波姿态解算（单位向量形式）。

直觉：陀螺积分对快运动响应灵敏但会漂移；加速度计静止时绝对准确但挥竿瞬间
被线性加速度污染。互补滤波 = 陀螺高通 + 加速度低通：把"世界竖直向上"表示成
设备系中的单位向量 û，每步先用陀螺旋转它，再用加速度测量把它往测量方向
拉一点点（线性混合），然后归一化。

数学（对应 docs/hardware/hardware-link-design.md）：
    φ = ω·dt                       # 本步旋转矢量（rad），60Hz 下 ‖φ‖≪1，小角度近似即可
    û ← normalize(û + φ × û)       # 陀螺纯积分：短时准、长时漂
    α_eff = dt/(τ+dt) · max(0, 1 − |‖acc‖−g|/(0.4g))   # 越偏离 1g 越不信 acc
    û ← normalize((1−α_eff)·û + α_eff·f̂),   f̂ = acc/‖acc‖

输出角度（竿轴 = 设备 +y，竖屏）：
    elevation = asin(û_y)          # 竿与水平面夹角，+90° = 竖直朝上
    roll      = atan2(û_x, û_z)    # 绕竿轴滚动，0 = 屏幕朝上
    tilt      = acos(|û_z|)        # 兼容监视页旧倾角（z 轴与竖直夹角）

配套：静置自动检测 → 更新陀螺零偏；β 轴（rot.beta，绕 x）符号在线自检，
兼容 iOS/Android 符号差异；atan2 直算作为初始化种子。
"""
from __future__ import annotations

import math

from . import filters
from .config import load_config

G = 9.81  # 重力 m/s²


def _normalize(v: list[float]) -> list[float]:
    n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if n < 1e-9:
        return v
    return [v[0] / n, v[1] / n, v[2] / n]


class AttitudeEstimator:
    """每条 motion 消息调一次 update()，返回姿态字段 dict。"""

    def __init__(self, cfg: dict | None = None) -> None:
        self.cfg = cfg or load_config()
        self.reset()

    def reset(self) -> None:
        self.state = "init"                    # init | settling | ready
        self.u: list[float] = [0.0, 0.0, 1.0]  # 世界"上"在设备系的单位向量
        self.bias = {"x": 0.0, "y": 0.0, "z": 0.0}    # 陀螺零偏（x=rot.beta 轴，y=rot.gamma，z=rot.alpha）
        self.gyro_sign = {"x": 1.0, "y": 1.0, "z": 1.0}
        self.last_phone_t: float | None = None
        self.last_corr_t: float | None = None  # 上次有效 acc 校正时刻（PC 时钟 ms）
        self._settling_t0: float | None = None
        self.still_since: float | None = None
        self._still_rot: list[dict] = []       # 静置窗口内角速度样本（算零偏均值）
        self._sign_win: list[tuple[float, float, float]] = []  # (t_pc, beta, u_y) 符号自检
        self._sign_decided = False

    # ---------------------------------------------------------- 静置检测与零偏

    def _feed_still_detector(self, t_pc: float, rot: dict, acc: dict) -> None:
        cfg = self.cfg
        acc_norm = filters.norm3((acc["x"], acc["y"], acc["z"]))
        still = (
            abs(rot["beta"]) < cfg["still_rot_dps"]
            and abs(rot["gamma"]) < cfg["still_rot_dps"]
            and abs(rot["alpha"]) < cfg["still_rot_dps"]
            and abs(acc_norm - G) < cfg["still_acc_tol"]
        )
        if still:
            if self.still_since is None:
                self.still_since = t_pc
                self._still_rot = []
            self._still_rot.append(rot)
            if t_pc - self.still_since >= cfg["still_duration_s"] * 1000 and len(self._still_rot) >= 10:
                # 窗口均值 → EMA 更新零偏（k=0.2，等效 τ≈5s）
                for key, ax in (("x", "beta"), ("y", "gamma"), ("z", "alpha")):
                    mean = sum(r[ax] for r in self._still_rot) / len(self._still_rot)
                    self.bias[key] += 0.2 * (mean - self.bias[key])
                if self.state == "init":
                    self.state = "settling"
                    self._settling_t0 = t_pc
                self.still_since = t_pc  # 继续静置则周期性重复估计
                self._still_rot = []
        else:
            self.still_since = None
            self._still_rot = []

    # ---------------------------------------------------------- β 轴符号自检

    def _feed_sign_check(self, t_pc: float, rot: dict) -> None:
        """绕 +x（beta）的旋转应改变 û_y：若实测相关为负，说明该设备 β 符号相反。"""
        if self._sign_decided:
            return
        cfg = self.cfg
        self._sign_win.append((t_pc, rot["beta"], self.u[1]))
        self._sign_win = [s for s in self._sign_win if s[0] >= t_pc - cfg["gyro_sign_win_s"] * 1000]
        big = [s for s in self._sign_win if abs(s[1]) >= cfg["gyro_sign_min_dps"]]
        if len(big) < max(cfg["gyro_sign_min_samples"], cfg["gyro_sign_min_samples"] * cfg["gyro_sign_min_ratio"]):
            return
        if len(big) < 2:
            return
        beta_mean = sum(s[1] for s in big) / len(big)
        du = big[-1][2] - big[0][2]
        if abs(du) < 1e-4 or abs(beta_mean) < cfg["gyro_sign_min_dps"] * 0.5:
            return
        # 期望：beta>0（绕+x 右手）时 û_y 上升
        if du * beta_mean < 0:
            self.gyro_sign["x"] = -1.0
        self._sign_decided = True

    # ---------------------------------------------------------- 主入口

    def update(self, motion: dict, t_pc: float) -> dict:
        cfg = self.cfg
        acc = motion.get("acc")
        rot = motion.get("rot")
        acc_ok = acc is not None and all(isinstance(acc.get(k), (int, float)) for k in ("x", "y", "z"))
        rot_ok = rot is not None and all(isinstance(rot.get(k), (int, float)) for k in ("alpha", "beta", "gamma"))

        dt = filters.clamp_dt(
            motion["t"] - self.last_phone_t if self.last_phone_t is not None else None,
            cfg["dt_clamp_min_ms"], cfg["dt_clamp_max_ms"],
        ) / 1000.0
        self.last_phone_t = motion["t"]

        # ---- 静置检测 / 零偏 ----
        if rot_ok and acc_ok:
            self._feed_still_detector(t_pc, rot, acc)

        # ---- 陀螺积分（小角度 Rodrigues：ΔR ≈ I + [φ]×） ----
        omega = [0.0, 0.0, 0.0]  # 设备轴 (x=β, y=γ, z=α)，rad/s
        if rot_ok:
            raw = (rot["beta"], rot["gamma"], rot["alpha"])
            for i, key in enumerate(("x", "y", "z")):
                omega[i] = math.radians((raw[i] - self.bias[key]) * self.gyro_sign[key])
            px, py, pz = [w * dt for w in omega]
            ux, uy, uz = self.u
            # φ × û
            self.u = _normalize([
                ux + (py * uz - pz * uy),
                uy + (pz * ux - px * uz),
                uz + (px * uy - py * ux),
            ])

        # ---- 加速度校正 ----
        acc_gate_ok = False
        if acc_ok:
            a = (acc["x"], acc["y"], acc["z"])
            a_norm = filters.norm3(a)
            if 0.5 * G < a_norm < 1.7 * G:
                acc_gate_ok = True
                f_hat = (a[0] / a_norm, a[1] / a_norm, a[2] / a_norm)
                if self.state == "init":
                    self.u = list(f_hat)          # 种子：atan2 直算
                    self.state = "settling"
                    self._settling_t0 = t_pc
                else:
                    alpha = dt / (cfg["attitude_tau_s"] + dt)
                    if self.state == "settling":
                        alpha = min(1.0, alpha * 3.0)   # 快速收敛期
                    dev = abs(a_norm - G) / G
                    alpha_eff = alpha * max(0.0, 1.0 - dev / cfg["attitude_acc_gate"])
                    self.u = _normalize([
                        (1 - alpha_eff) * self.u[i] + alpha_eff * f_hat[i] for i in range(3)
                    ])
                self.last_corr_t = t_pc

        # ---- settling → ready ----
        if self.state == "settling" and self._settling_t0 is not None:
            if t_pc - self._settling_t0 >= cfg["attitude_settling_s"] * 1000:
                self.state = "ready"

        # ---- 符号自检 ----
        if rot_ok:
            self._feed_sign_check(t_pc, rot)

        # ---- 输出 ----
        ux, uy, uz = self.u
        elevation = math.degrees(math.asin(max(-1.0, min(1.0, uy))))
        roll = math.degrees(math.atan2(ux, uz))
        tilt = math.degrees(math.acos(max(-1.0, min(1.0, abs(uz)))))
        quality = 1.0
        if self.last_corr_t is not None:
            quality = max(0.2, 1.0 - (t_pc - self.last_corr_t) / 3000.0)

        return {
            "state": self.state,
            "elevation_deg": round(elevation, 1),
            "roll_deg": round(roll, 1),
            "tilt_deg": round(tilt, 1),
            "gyro_dps": {k: round(math.degrees(w), 2) for k, w in zip(("x", "y", "z"), omega)} if rot_ok else None,
            "gyro_bias": {k: round(v, 2) for k, v in self.bias.items()},
            "acc_valid": acc_gate_ok,
            "quality": round(quality, 2),
        }

    @property
    def ready(self) -> bool:
        return self.state in ("settling", "ready")
