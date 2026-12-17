"""零依赖数字滤波：one-pole IIR、向量 EMA、dt 钳制。

one-pole IIR 的传递函数是 y[n] = k·x[n] + (1−k)·y[n−1]，
等效时间常数 τ = dt/(k·ln(1+k)近似) —— 直觉上 k 越大越"信新数据"，
对 60Hz 采样：k=0.35 → 时间常数 ≈ 48ms（杀掉手抖高频，峰值延迟 <50ms）。
"""
from __future__ import annotations

import math
from typing import Iterable


def clamp_dt(dt_ms: float | None, min_ms: float, max_ms: float) -> float:
    """把采样间隔钳制到合理区间（丢包/时钟异常防护），返回 ms。"""
    if dt_ms is None or not math.isfinite(dt_ms):
        return max_ms
    return max(min_ms, min(dt_ms, max_ms))


class OnePole:
    """单标量一阶低通。"""

    __slots__ = ("value", "k")

    def __init__(self, k: float, initial: float = 0.0) -> None:
        self.k = k
        self.value = initial

    def update(self, x: float) -> float:
        self.value += self.k * (x - self.value)
        return self.value


class VecEMA:
    """对 (x, y, z) 三元组做指数滑动平均（重力矢量用）。"""

    __slots__ = ("k", "value")

    def __init__(self, k: float, initial: tuple[float, float, float] | None = None) -> None:
        self.k = k
        self.value: list[float] = list(initial) if initial else [0.0, 0.0, 0.0]

    def update(self, v: Iterable[float]) -> tuple[float, float, float]:
        x, y, z = v
        self.value[0] += self.k * (x - self.value[0])
        self.value[1] += self.k * (y - self.value[1])
        self.value[2] += self.k * (z - self.value[2])
        return (self.value[0], self.value[1], self.value[2])

    def norm(self) -> float:
        return math.sqrt(sum(c * c for c in self.value))


def norm3(v: Iterable[float]) -> float:
    x, y, z = v
    return math.sqrt(x * x + y * y + z * z)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)
