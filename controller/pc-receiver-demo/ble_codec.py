"""BLE 体感手柄二进制帧编解码与分包重组（纯 Python，无外部依赖）。

与 Android 端 ``BlePeripheralController.kt``（及未来 ESP32/Arduino BLE 固件）共用同一 GATT 协议：

- Service UUID:     ``a7b50001-3d4e-4b9a-9f12-546964654861``
- Sensor Notify:    ``a7b50002-3d4e-4b9a-9f12-546964654861``  (Phone -> PC, 二进制帧 ≤ 20 字节)
- Control Notify:   ``a7b50003-3d4e-4b9a-9f12-546964654861``  (Phone -> PC, UTF-8 NDJSON)
- Command Write:    ``a7b50004-3d4e-4b9a-9f12-546964654861``  (PC -> Phone, UTF-8 NDJSON)

二进制帧格式（小端序，恰好适配 BLE 4.0 默认 20 字节 ATT 载荷，不依赖高 MTU）：

- ``0x01`` Motion 帧（20 字节，``<BBHIhhhhhh``）：
  ``type(1) | flags(1) | seq16(2) | t_ms(4) | ax,ay,az(int16*3, 0.01 m/s²) | rα,rβ,rγ(int16*3, 0.1 °/s)``
- ``0x02`` Orient 帧（14 字节，``<BBHIhhh``）：
  ``type(1) | flags(1) | seq16(2) | t_ms(4) | alpha,beta,gamma(int16*3, 0.1 °)``
"""
from __future__ import annotations

import json
import struct
from typing import Any

PROTOCOL_VERSION = 0

BLE_DEVICE_NAME_PREFIX = "TideHarbor"
BLE_DEFAULT_DEVICE_NAME = "TideHarbor-Rod"

BLE_SERVICE_UUID = "a7b50001-3d4e-4b9a-9f12-546964654861"
BLE_SENSOR_CHAR_UUID = "a7b50002-3d4e-4b9a-9f12-546964654861"
BLE_CONTROL_TX_CHAR_UUID = "a7b50003-3d4e-4b9a-9f12-546964654861"
BLE_COMMAND_RX_CHAR_UUID = "a7b50004-3d4e-4b9a-9f12-546964654861"

FRAME_MOTION = 0x01
FRAME_ORIENT = 0x02

FLAG_HAS_GYRO = 0x01

_MOTION_STRUCT = struct.Struct("<BBHIhhhhhh")
_ORIENT_STRUCT = struct.Struct("<BBHIhhh")

ACC_SCALE = 100.0   # 0.01 m/s², 覆盖 ±327.67 m/s² (~±33g)
ROT_SCALE = 10.0    # 0.1 °/s,   覆盖 ±3276.7 °/s
ORI_SCALE = 10.0    # 0.1 °,     覆盖 ±3276.7 °

_INT16_MIN = -32767
_INT16_MAX = 32767


def _clamp_i16(value: float, scale: float) -> int:
    scaled = int(round(value * scale))
    if scaled < _INT16_MIN:
        return _INT16_MIN
    if scaled > _INT16_MAX:
        return _INT16_MAX
    return scaled


def encode_motion_frame(
    seq: int,
    t_ms: float,
    acc: tuple[float, float, float],
    rot: tuple[float, float, float] | None,
) -> bytes:
    """将一帧 IMU 采样编码为 20 字节小端序 BLE Motion 帧。"""
    flags = FLAG_HAS_GYRO if rot is not None else 0
    ra, rb, rg = rot if rot is not None else (0.0, 0.0, 0.0)
    return _MOTION_STRUCT.pack(
        FRAME_MOTION,
        flags,
        int(seq) & 0xFFFF,
        max(0, int(round(t_ms))) & 0xFFFFFFFF,
        _clamp_i16(acc[0], ACC_SCALE),
        _clamp_i16(acc[1], ACC_SCALE),
        _clamp_i16(acc[2], ACC_SCALE),
        _clamp_i16(ra, ROT_SCALE),
        _clamp_i16(rb, ROT_SCALE),
        _clamp_i16(rg, ROT_SCALE),
    )


def encode_orient_frame(
    seq: int,
    t_ms: float,
    alpha: float,
    beta: float,
    gamma: float,
) -> bytes:
    """将一帧朝向采样编码为 14 字节小端序 BLE Orient 帧。"""
    return _ORIENT_STRUCT.pack(
        FRAME_ORIENT,
        0,
        int(seq) & 0xFFFF,
        max(0, int(round(t_ms))) & 0xFFFFFFFF,
        _clamp_i16(alpha, ORI_SCALE),
        _clamp_i16(beta, ORI_SCALE),
        _clamp_i16(gamma, ORI_SCALE),
    )


class _SeqUnwrapper:
    """把 16 位循环序号展开为单调递增序号（兼容断包与回绕）。"""

    def __init__(self) -> None:
        self._last_raw: int | None = None
        self._base: int = 0

    def reset(self) -> None:
        self._last_raw = None
        self._base = 0

    def unwrap(self, raw_seq16: int) -> int:
        raw = raw_seq16 & 0xFFFF
        if self._last_raw is not None and raw < self._last_raw and (self._last_raw - raw) > 0x8000:
            self._base += 0x10000
        self._last_raw = raw
        return self._base + raw


class BleSensorDecoder:
    """把 BLE 传感器二进制帧解码为与 WebSocket 协议等价的 ``motion`` / ``orient`` 字典。"""

    def __init__(self) -> None:
        self._motion_seq = _SeqUnwrapper()
        self._orient_seq = _SeqUnwrapper()
        self._last_motion_t_ms: float | None = None

    def reset(self) -> None:
        self._motion_seq.reset()
        self._orient_seq.reset()
        self._last_motion_t_ms = None

    def decode(self, payload: bytes | bytearray | memoryview) -> dict[str, Any] | None:
        data = bytes(payload)
        if not data:
            return None
        frame_type = data[0]

        if frame_type == FRAME_MOTION:
            if len(data) < _MOTION_STRUCT.size:
                return None
            _, flags, seq16, t_ms, ax, ay, az, ra, rb, rg = _MOTION_STRUCT.unpack_from(data, 0)
            seq = self._motion_seq.unwrap(seq16)
            t_float = float(t_ms)
            interval: float | None = None
            if self._last_motion_t_ms is not None:
                dt = t_float - self._last_motion_t_ms
                if dt > 0:
                    interval = round(dt, 3)
            self._last_motion_t_ms = t_float

            rot = (
                {
                    "alpha": round(ra / ROT_SCALE, 3),
                    "beta": round(rb / ROT_SCALE, 3),
                    "gamma": round(rg / ROT_SCALE, 3),
                }
                if (flags & FLAG_HAS_GYRO)
                else None
            )
            return {
                "v": PROTOCOL_VERSION,
                "type": "motion",
                "seq": seq,
                "t": t_float,
                "acc": {
                    "x": round(ax / ACC_SCALE, 3),
                    "y": round(ay / ACC_SCALE, 3),
                    "z": round(az / ACC_SCALE, 3),
                },
                "accg": None,
                "rot": rot,
                "interval": interval,
            }

        if frame_type == FRAME_ORIENT:
            if len(data) < _ORIENT_STRUCT.size:
                return None
            _, _flags, seq16, t_ms, alpha, beta, gamma = _ORIENT_STRUCT.unpack_from(data, 0)
            seq = self._orient_seq.unwrap(seq16)
            return {
                "v": PROTOCOL_VERSION,
                "type": "orient",
                "seq": seq,
                "t": float(t_ms),
                "alpha": round(alpha / ORI_SCALE, 3),
                "beta": round(beta / ORI_SCALE, 3),
                "gamma": round(gamma / ORI_SCALE, 3),
            }

        return None


class LineReassembler:
    """将按 BLE MTU 切分的 UTF-8 NDJSON 控制通知重组为消息字典列表。"""

    MAX_BUFFER_BYTES = 16 * 1024

    def __init__(self) -> None:
        self._buf = bytearray()

    def reset(self) -> None:
        self._buf.clear()

    def feed(self, chunk: bytes | bytearray | memoryview) -> list[dict[str, Any]]:
        if not chunk:
            return []
        self._buf.extend(chunk)
        if len(self._buf) > self.MAX_BUFFER_BYTES:
            self._buf.clear()
            return []

        messages: list[dict[str, Any]] = []
        while True:
            nl = self._buf.find(b"\n")
            if nl < 0:
                break
            raw_line = bytes(self._buf[:nl]).strip()
            del self._buf[: nl + 1]
            if not raw_line:
                continue
            try:
                parsed = json.loads(raw_line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
            if isinstance(parsed, dict):
                messages.append(parsed)
        return messages


def chunk_json_message(message: dict[str, Any], max_chunk: int = 20) -> list[bytes]:
    """把控制 JSON 序列化为 UTF-8 NDJSON 并按 ``max_chunk`` 字节切分（供 BLE 写/通知）。"""
    step = max(20, int(max_chunk))
    raw = (json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    return [raw[i : i + step] for i in range(0, len(raw), step)]
