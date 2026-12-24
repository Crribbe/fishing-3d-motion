"""在线推理：MLRecognizer（环形缓冲 + 10Hz 推理 + EMA / 迟滞 / 冷却）。

用法（回放一段录制看 ML 事件）::

    python -m ml.recognize --csv recordings/<时间戳>/session-1.csv
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .features import WINDOW, HOP, CLASSES, extract_features

DEFAULT_MODEL_DIR = Path(__file__).resolve().parent / "models"

# cast 力度映射的 ML 版阈值（原始 |rot_beta| 峰值 °/s → 120..1000 千分比）
ML_POWER_SPEED_LO = 400.0
ML_POWER_SPEED_HI = 780.0


class MLRecognizer:
    """滑动窗口 ML 手势识别器。

    - 环形缓冲保存最近 WINDOW（90）个样本；
    - 每收到 HOP（6）个新样本推理一次（约 10 Hz）；
    - 概率做 EMA（α=0.5）平滑；非 idle 类 ≥ p_trigger 触发事件，
      概率回落到 p_release 以下才重新武装；每个类别有冷却时间。
    """

    def __init__(self, model_dir: str | Path = DEFAULT_MODEL_DIR,
                 p_trigger: float = 0.80, p_release: float = 0.50,
                 ema_alpha: float = 0.5, cooldowns: dict | None = None) -> None:
        self.model_dir = Path(model_dir)
        meta_path = self.model_dir / "meta.json"
        if not meta_path.exists():
            raise FileNotFoundError(f"找不到模型元数据: {meta_path}（先运行 python -m ml.train）")
        self.meta = json.loads(meta_path.read_text(encoding="utf-8"))
        self.class_order: list[str] = list(self.meta.get("class_order") or CLASSES)
        self.window = int(self.meta.get("window", WINDOW))
        self.hop = int(self.meta.get("hop", HOP))
        self.p_trigger = p_trigger
        self.p_release = p_release
        self.ema_alpha = ema_alpha
        self.cooldowns = {"cast": 1500.0, "lift": 1500.0, "reel": 2500.0}
        if cooldowns:
            self.cooldowns.update(cooldowns)
        # cast 力度：ML 版用近 0.75s 的 |rot_beta| 原始峰值（含前摆），阈值按 2026-12-24 Android App
        # 真机录制标定（n=37：min 511 / 中位 628 / max 808 °/s）。下限与规则/游戏对齐。
        self.power_lo = ML_POWER_SPEED_LO
        self.power_hi = ML_POWER_SPEED_HI
        self.power_min = 120
        try:
            from gesture.config import load_config
            self.power_min = int(load_config().get("cast_power_min_permille", 120))
        except Exception:  # noqa: BLE001 —— 单独跑 ml 包时可能没有 gesture 包
            pass
        self._load_model()
        self._reset_state()

    # ------------------------------------------------------------ 模型

    def _load_model(self) -> None:
        model_type = self.meta["model"]
        if model_type == "rf":
            import joblib
            from .fast_rf import FastRandomForest
            self.pipe = joblib.load(self.model_dir / "rf.joblib")
            self.rf = FastRandomForest(self.pipe)   # 快速单样本推理（~1ms）
        elif model_type == "cnn":
            try:
                import torch
            except ImportError as exc:
                raise SystemExit("加载 CNN 模型需要 PyTorch：pip install torch") from exc
            from .model_cnn import build_cnn
            self.torch = torch
            ckpt = torch.load(self.model_dir / "cnn.pt", map_location="cpu")
            net = build_cnn(6, len(self.class_order))
            net.load_state_dict(ckpt["state_dict"])
            net.eval()
            self.net = net
            self.mean = np.asarray(self.meta["norm_mean"], dtype=np.float32)
            self.std = np.asarray(self.meta["norm_std"], dtype=np.float32)
        else:
            raise ValueError(f"未知模型类型: {model_type}")

    def _reset_state(self) -> None:
        self.buffer = np.zeros((self.window, 6), dtype=np.float64)
        self.filled = 0
        self.n_since_infer = 0
        self.ema: np.ndarray | None = None
        self.last_event: dict[str, float] = {}
        self.active: dict[str, bool] = {}

    def reset(self) -> None:
        self._reset_state()

    # ------------------------------------------------------------ 推理

    def _predict(self, window: np.ndarray) -> np.ndarray:
        if self.meta["model"] == "rf":
            feats = extract_features(window)
            return self.rf.predict_proba(feats)
        x = ((window - self.mean) / self.std).astype(np.float32)    # (90, 6)
        x = np.transpose(x, (1, 0))[None, :, :]                     # (1, 6, 90)
        with self.torch.inference_mode():
            logits = self.net(self.torch.from_numpy(x))
            return self.torch.softmax(logits, dim=1)[0].numpy()

    @staticmethod
    def _vec3(v, keys=("x", "y", "z")):
        """接受三元素序列，或字典（按 keys 取，如 acc 的 x/y/z、rot 的 alpha/beta/gamma）。"""
        if v is None:
            return None
        if isinstance(v, dict):
            vals = [v.get(k) for k in keys]
        else:
            try:
                vals = list(v)
            except TypeError:
                return None
        if len(vals) < 3 or any(x is None for x in vals[:3]):
            return None
        return float(vals[0]), float(vals[1]), float(vals[2])

    def on_motion(self, acc, rot, t_ms: float) -> list[dict]:
        """喂一条 motion 样本；满足条件时返回事件列表。"""
        a = self._vec3(acc)
        r = self._vec3(rot, ("alpha", "beta", "gamma"))
        if r is None:                                    # 容错：也接受 x/y/z 字典
            r = self._vec3(rot)
        if a is None or r is None:
            return []
        self.buffer[:-1] = self.buffer[1:]
        self.buffer[-1] = (a[0], a[1], a[2], r[0], r[1], r[2])
        self.filled = min(self.window, self.filled + 1)
        self.n_since_infer += 1
        if self.filled < self.window or self.n_since_infer < self.hop:
            return []
        self.n_since_infer = 0

        proba = self._predict(self.buffer)
        self.ema = proba.copy() if self.ema is None else (
            (1 - self.ema_alpha) * self.ema + self.ema_alpha * proba)

        events: list[dict] = []
        for cls in ("cast", "lift", "reel"):
            if cls not in self.class_order:
                continue
            p = float(self.ema[self.class_order.index(cls)])
            if self.active.get(cls, False):
                if p < self.p_release:
                    self.active[cls] = False
                    if cls == "reel":
                        # 与规则检测器的事件格式对齐：收线概率回落到 release 以下 → reel/stop
                        # （游戏端靠 start/stop 做 REEL_START / REEL_STOP 的按住/松开）
                        events.append({"name": "reel", "t": float(t_ms),
                                       "confidence": round(min(1.0, 1.0 - p), 3),
                                       "detail": {"phase": "stop", "detector": "ml"}})
                continue
            if p >= self.p_trigger:
                last = self.last_event.get(cls, -1e18)
                if t_ms - last >= self.cooldowns.get(cls, 1500.0):
                    self.active[cls] = True
                    self.last_event[cls] = t_ms
                    detail = {"phase": "start"} if cls == "reel" else {}
                    detail["detector"] = "ml"
                    if cls == "cast":
                        detail["power_permille"] = self._cast_power_permille()
                    events.append({"name": cls, "t": float(t_ms),
                                   "confidence": round(p, 3), "detail": detail})
        return events

    def _cast_power_permille(self) -> int:
        """cast 力度千分比：与规则检测器同一公式（后摆峰值速度 → 120..1000）。"""
        peak = float(np.max(np.abs(self.buffer[-45:, 4])))   # 近 0.75s 的 |rot_beta| 峰值
        p = (peak - self.power_lo) / max(1.0, self.power_hi - self.power_lo)
        p = min(1.0, max(self.power_min / 1000.0, p))
        return int(round(p * 1000))


def run_session(recognizer: MLRecognizer, session, reset: bool = True) -> list[dict]:
    """在一段 Session 上离线回放 MLRecognizer，返回全部 ML 事件。"""
    if reset:
        recognizer.reset()
    events: list[dict] = []
    for i in range(len(session.t_ms)):
        events.extend(recognizer.on_motion(session.acc[i], session.rot[i], float(session.t_ms[i])))
    return events


def main() -> None:
    parser = argparse.ArgumentParser(description="用 ML 模型回放一段录制数据")
    parser.add_argument("--csv", required=True, help="session-*.csv 路径")
    parser.add_argument("--model-dir", default=str(DEFAULT_MODEL_DIR))
    args = parser.parse_args()

    from .data import load_session
    path = Path(args.csv)
    session = load_session(path.stem, path)
    rec = MLRecognizer(args.model_dir)
    events = run_session(rec, session)
    for ev in events:
        print(f"[{ev['t']:>12.1f}ms] {ev['name']:<5} conf={ev['confidence']:.2f} {ev['detail']}")
    print(f"\n共 {len(events)} 个 ML 事件（{session.name}）")


if __name__ == "__main__":
    main()
