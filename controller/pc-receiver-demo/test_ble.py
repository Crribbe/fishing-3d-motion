"""BLE 编解码与 ControllerSession 集成测试（无需真实蓝牙硬件即可运行）。

运行：cd controller/pc-receiver-demo && python -m unittest test_ble -v
"""
from __future__ import annotations

import asyncio
import json
import math
import unittest

from ble_codec import (
    BleSensorDecoder,
    LineReassembler,
    chunk_json_message,
    encode_motion_frame,
    encode_orient_frame,
)
import server


class TestBleCodec(unittest.TestCase):

    def test_motion_frame_roundtrip_and_size(self):
        decoder = BleSensorDecoder()
        raw1 = encode_motion_frame(1, 100.0, (0.12, -0.34, 9.81), (12.3, -245.6, 88.9))
        self.assertEqual(len(raw1), 20)
        msg1 = decoder.decode(raw1)
        self.assertIsNotNone(msg1)
        assert msg1 is not None
        self.assertEqual(msg1["type"], "motion")
        self.assertEqual(msg1["seq"], 1)
        self.assertEqual(msg1["t"], 100.0)
        self.assertAlmostEqual(msg1["acc"]["x"], 0.12, places=2)
        self.assertAlmostEqual(msg1["acc"]["y"], -0.34, places=2)
        self.assertAlmostEqual(msg1["acc"]["z"], 9.81, places=2)
        self.assertIsNone(msg1["accg"])
        self.assertAlmostEqual(msg1["rot"]["alpha"], 12.3, places=1)
        self.assertAlmostEqual(msg1["rot"]["beta"], -245.6, places=1)
        self.assertAlmostEqual(msg1["rot"]["gamma"], 88.9, places=1)
        self.assertIsNone(msg1["interval"])

        raw2 = encode_motion_frame(2, 117.0, (0.0, 9.81, 0.0), None)
        msg2 = decoder.decode(raw2)
        assert msg2 is not None
        self.assertEqual(msg2["seq"], 2)
        self.assertIsNone(msg2["rot"])
        self.assertAlmostEqual(msg2["interval"], 17.0, places=3)

    def test_motion_seq16_wraparound(self):
        decoder = BleSensorDecoder()
        m1 = decoder.decode(encode_motion_frame(65534, 10.0, (0, 9.8, 0), (0, 0, 0)))
        m2 = decoder.decode(encode_motion_frame(65535, 26.0, (0, 9.8, 0), (0, 0, 0)))
        m3 = decoder.decode(encode_motion_frame(0, 42.0, (0, 9.8, 0), (0, 0, 0)))
        m4 = decoder.decode(encode_motion_frame(1, 58.0, (0, 9.8, 0), (0, 0, 0)))
        self.assertEqual([m1["seq"], m2["seq"], m3["seq"], m4["seq"]], [65534, 65535, 65536, 65537])

    def test_orient_frame_roundtrip(self):
        decoder = BleSensorDecoder()
        raw = encode_orient_frame(7, 500.0, 271.5, -12.3, 4.8)
        self.assertEqual(len(raw), 14)
        msg = decoder.decode(raw)
        assert msg is not None
        self.assertEqual(msg["type"], "orient")
        self.assertEqual(msg["seq"], 7)
        self.assertAlmostEqual(msg["alpha"], 271.5, places=1)
        self.assertAlmostEqual(msg["beta"], -12.3, places=1)
        self.assertAlmostEqual(msg["gamma"], 4.8, places=1)

    def test_ndjson_chunk_and_reassemble_utf8(self):
        payload = {
            "v": 0,
            "type": "hello",
            "role": "phone",
            "device": "Android 小米14 (BLE)",
            "ua": "FishingController-Android/0.2.0",
        }
        chunks = chunk_json_message(payload, max_chunk=20)
        self.assertGreater(len(chunks), 3)
        self.assertTrue(all(len(c) <= 20 for c in chunks))

        reassembler = LineReassembler()
        out = []
        for c in chunks:
            out.extend(reassembler.feed(c))
        self.assertEqual(out, [payload])


class _FakeSubscriber:
    def __init__(self, forward_types=None):
        self.forward_types = forward_types
        self.messages = []

    def accepts(self, message):
        return self.forward_types is None or message.get("type") in self.forward_types

    def enqueue(self, text):
        self.messages.append(json.loads(text))


class TestBleSessionPipeline(unittest.TestCase):

    def test_ble_frames_drive_pipeline_and_game_broadcast(self):
        async def run():
            test_hub = server.Hub()
            game_sub = _FakeSubscriber(server.GAME_FORWARD_TYPES)
            test_hub.games["fake-game"] = game_sub  # type: ignore[assignment]
            direct_sent = []

            async def send_direct(msg):
                direct_sent.append(msg)

            session = server.ControllerSession(
                "ble:AA:BB:CC:DD:EE:FF",
                transport="ble",
                send_direct=send_direct,
                default_device="TideHarbor-Rod (BLE)",
                hub_instance=test_hub,
            )
            decoder = BleSensorDecoder()
            reassembler = LineReassembler()

            # 1) hello 通过 BLE 控制通道分片到达
            hello_chunks = chunk_json_message(
                {"v": 0, "type": "hello", "role": "phone", "device": "Android Pixel 8", "ua": "test"},
                max_chunk=20,
            )
            for chunk in hello_chunks:
                for msg in reassembler.feed(chunk):
                    await session.feed_message(msg)

            # 2) ping 应通过 direct 通道回 pong
            await session.feed_message({"v": 0, "type": "ping", "t": 123.0})
            self.assertTrue(any(m.get("type") == "pong" and m.get("t") == 123.0 for m in direct_sent))

            # 3) 静置 1.5s（高竿位 60°）让姿态收敛，然后发一段标准抛竿二进制帧
            dt = 1000.0 / 60.0
            phi = math.radians(60.0)
            acc = (0.0, 9.81 * math.sin(phi), 9.81 * math.cos(phi))
            t = 0.0
            seq = 0
            # 直接推进 pipeline 用真实的 monotonic clock 会很快，所以按小步 sleep 或喂入时间差？
            # pipeline 使用 time.perf_counter()，因此这里直接测试 decoder -> pipeline.feed + session 状态
            for _ in range(5):
                seq += 1
                t += dt
                raw = encode_motion_frame(seq, t, acc, (0.0, 0.0, 0.0))
                decoded = decoder.decode(raw)
                assert decoded is not None
                await session.feed_message(decoded)

            # 4) calib 请求应通过 direct 通道回 started
            await session.feed_message({"v": 0, "type": "calib", "action": "request", "mode": "rod_up", "t": t})
            self.assertTrue(any(m.get("type") == "calib" and m.get("state") == "started" for m in direct_sent))

            # 验证 game 订阅端收到 status(connected=True, transport='ble', device含BLE) 与 pose
            statuses = [m for m in game_sub.messages if m.get("type") == "status"]
            self.assertTrue(statuses[-1]["controller"]["connected"])
            self.assertEqual(statuses[-1]["controller"]["transport"], "ble")
            self.assertIn("(BLE)", statuses[-1]["controller"]["device"])
            self.assertTrue(any(m.get("type") == "pose" for m in game_sub.messages))

            # 5) 断连清理后广播 connected=False
            session.close()
            final_status = [m for m in game_sub.messages if m.get("type") == "status"][-1]
            self.assertFalse(final_status["controller"]["connected"])

        asyncio.run(run())

    def test_ble_decoded_cast_sequence_triggers_cast_event(self):
        """验证经 20B BLE 二进制量化后的抛竿数据仍能触发 cast 并算出有效 power_permille。"""
        decoder = BleSensorDecoder()
        pipe = server.GesturePipeline(server.load_config(), src="live")
        dt = 1000.0 / 60.0
        phi = math.radians(60.0)
        acc = (0.0, 9.81 * math.sin(phi), 9.81 * math.cos(phi))
        t = 0.0
        seq = 0
        events = []

        for _ in range(90):
            seq += 1
            t += dt
            msg = decoder.decode(encode_motion_frame(seq, t, acc, (0.0, 0.0, 0.0)))
            assert msg is not None
            pipe.feed(msg, t)

        for beta in [250.0] * 12 + [0.0] * 5 + [-400.0] * 9 + [0.0] * 20:
            seq += 1
            t += dt
            msg = decoder.decode(encode_motion_frame(seq, t, acc, (0.0, beta, 0.0)))
            assert msg is not None
            broadcast, _, _ = pipe.feed(msg, t)
            events.extend(m for m in broadcast if m.get("type") == "event")

        casts = [e for e in events if e["name"] == "cast"]
        self.assertEqual(len(casts), 1, f"期望 1 个 cast，得到 {events}")
        self.assertGreaterEqual(casts[0]["detail"]["power_permille"], 120)
        self.assertLessEqual(casts[0]["detail"]["power_permille"], 1000)


class _FakeAdv:
    def __init__(self, local_name=None, service_uuids=None, rssi=-60):
        self.local_name = local_name
        self.service_uuids = service_uuids or []
        self.rssi = rssi


class _FakeDev:
    def __init__(self, address, name=None):
        self.address = address
        self.name = name


class _FakeScanner:
    results = {}

    @classmethod
    async def discover(cls, timeout=0.0, return_adv=True):
        return cls.results


class TestBleScanMatch(unittest.TestCase):
    """BleControllerLoop._scan_once 的匹配逻辑：Service UUID / 名称前缀 / 指定地址 / RSSI 取最强。"""

    @staticmethod
    def _loop(**kwargs):
        from ble_receiver import BleControllerLoop
        return BleControllerLoop(lambda *a, **k: None, scan_timeout=0.0, **kwargs)

    def test_match_by_uuid_prefix_address_and_rssi(self):
        from ble_codec import BLE_SERVICE_UUID
        _FakeScanner.results = {
            "AA:00:00:00:00:01": (_FakeDev("AA:00:00:00:00:01", "Other"), _FakeAdv("Other", [], -40)),
            "AA:00:00:00:00:02": (_FakeDev("AA:00:00:00:00:02", None), _FakeAdv(None, [BLE_SERVICE_UUID.upper()], -70)),
            "AA:00:00:00:00:03": (_FakeDev("AA:00:00:00:00:03", "TideHarbor-2"), _FakeAdv("TideHarbor-2", [], -55)),
        }
        # 名称前缀 + UUID 都命中时取 RSSI 最强
        device, name = asyncio.run(self._loop()._scan_once(_FakeScanner))
        self.assertEqual(device.address, "AA:00:00:00:00:03")
        self.assertEqual(name, "TideHarbor-2")

        # 只剩 Service UUID 命中
        device, name = asyncio.run(self._loop(name_prefix="NoSuchPrefix")._scan_once(_FakeScanner))
        self.assertEqual(device.address, "AA:00:00:00:00:02")

        # 指定地址优先
        device, name = asyncio.run(self._loop(address="AA:00:00:00:00:01")._scan_once(_FakeScanner))
        self.assertEqual(device.address, "AA:00:00:00:00:01")
        self.assertEqual(name, "Other")

        # 无匹配
        _FakeScanner.results = {
            "AA:00:00:00:00:01": (_FakeDev("AA:00:00:00:00:01", "Other"), _FakeAdv("Other", [], -40)),
        }
        self.assertIsNone(asyncio.run(self._loop()._scan_once(_FakeScanner)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
