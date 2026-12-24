"""PC 端 BLE Central 接收循环（基于 bleak，Windows 原生 WinRT BLE，免驱动）。

职责：
1. 持续扫描广播了 ``BLE_SERVICE_UUID`` 或名称前缀匹配 ``TideHarbor`` 的手机/开发板；
2. 建立 BLE GATT 连接，订阅 Sensor Notify（二进制帧）和 Control Notify（NDJSON）；
3. 将解码后的标准协议消息喂入与 WebSocket 共享的 ``ControllerSession``；
4. 将 PC 下发的 ``calib`` 等直接响应通过 Command RX Write 回传给手柄；
5. 断开后自动清理会话并重新进入扫描，全程不阻塞 FastAPI/WebSocket 主循环。
"""
from __future__ import annotations

import asyncio
import contextlib
import sys
from collections.abc import Awaitable, Callable
from typing import Any

from ble_codec import (
    BLE_COMMAND_RX_CHAR_UUID,
    BLE_CONTROL_TX_CHAR_UUID,
    BLE_DEVICE_NAME_PREFIX,
    BLE_SENSOR_CHAR_UUID,
    BLE_SERVICE_UUID,
    BleSensorDecoder,
    LineReassembler,
    chunk_json_message,
)

# 会话对象协议：仅依赖 feed_message / close 两个协程方法，避免与 server.py 循环引用
SessionFactory = Callable[[str, str, Callable[[dict[str, Any]], Awaitable[None]]], Any]


class BleControllerLoop:
    """后台异步任务：自动扫描、连接、接收并重连 BLE 体感手柄。"""

    QUEUE_MAXSIZE = 256

    def __init__(
        self,
        session_factory: SessionFactory,
        *,
        name_prefix: str = BLE_DEVICE_NAME_PREFIX,
        address: str | None = None,
        scan_timeout: float = 4.0,
        reconnect_delay: float = 1.5,
    ) -> None:
        self._session_factory = session_factory
        self._name_prefix = name_prefix
        self._target_address = address.strip().upper() if address else None
        self._scan_timeout = scan_timeout
        self._reconnect_delay = reconnect_delay

    async def run(self) -> None:
        try:
            from bleak import BleakClient, BleakScanner
        except ImportError:
            print(
                "[ble] 未安装 bleak，无法启用蓝牙接收。请执行：\n"
                "      pip install bleak",
                file=sys.stderr,
            )
            return

        target_desc = self._target_address or f"服务 UUID / 名称前缀 '{self._name_prefix}'"
        print(f"[ble] 蓝牙接收已启动，正在扫描手柄（匹配 {target_desc}）…")
        last_scan_err: str | None = None

        try:
            while True:
                try:
                    match = await self._scan_once(BleakScanner)
                    last_scan_err = None
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001
                    err_text = str(exc) or type(exc).__name__
                    if err_text != last_scan_err:
                        print(
                            f"[ble] 蓝牙扫描失败（请确认电脑蓝牙已开启）: {err_text}",
                            file=sys.stderr,
                        )
                        last_scan_err = err_text
                    await asyncio.sleep(3.0)
                    continue

                if match is None:
                    await asyncio.sleep(0.5)
                    continue

                device, display_name = match
                print(f"[ble] 发现体感手柄：{display_name} [{device.address}]，正在连接…")
                try:
                    await self._run_connection(BleakClient, device, display_name)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001
                    print(f"[ble] 连接异常（{display_name}）：{exc}", file=sys.stderr)

                print(f"[ble] 已断开，{self._reconnect_delay:.1f}s 后继续扫描…")
                await asyncio.sleep(self._reconnect_delay)
        except asyncio.CancelledError:
            print("[ble] 蓝牙接收已停止")
            raise

    async def _scan_once(self, scanner_cls: Any) -> tuple[Any, str] | None:
        found = await scanner_cls.discover(timeout=self._scan_timeout, return_adv=True)
        service_lower = BLE_SERVICE_UUID.lower()
        prefix_lower = self._name_prefix.lower()

        best: tuple[int, Any, str] | None = None
        for device, adv in found.values():
            addr = (getattr(device, "address", "") or "").upper()
            local_name = getattr(adv, "local_name", None) or getattr(device, "name", None) or ""
            uuids = [u.lower() for u in (getattr(adv, "service_uuids", None) or [])]

            matched = False
            if self._target_address:
                matched = addr == self._target_address
            elif service_lower in uuids:
                matched = True
            elif prefix_lower and local_name.lower().startswith(prefix_lower):
                matched = True

            if not matched:
                continue

            rssi = getattr(adv, "rssi", None)
            score = int(rssi) if isinstance(rssi, (int, float)) else -100
            display = local_name or f"BLE-{addr[-5:]}"
            if best is None or score > best[0]:
                best = (score, device, display)

        if best is None:
            return None
        return best[1], best[2]

    async def _run_connection(self, client_cls: Any, device: Any, display_name: str) -> None:
        loop = asyncio.get_running_loop()
        disconnected = asyncio.Event()
        queue: asyncio.Queue[tuple[str, bytes]] = asyncio.Queue(maxsize=self.QUEUE_MAXSIZE)

        def on_disconnect(_client: Any) -> None:
            loop.call_soon_threadsafe(disconnected.set)

        def enqueue_from_cb(kind: str, data: bytearray) -> None:
            raw = bytes(data)
            try:
                queue.put_nowait((kind, raw))
            except asyncio.QueueFull:
                # 仅在拥塞时丢弃最旧的传感器帧；尽量保留控制帧
                if kind == "sensor":
                    with contextlib.suppress(asyncio.QueueEmpty):
                        queue.get_nowait()
                    with contextlib.suppress(asyncio.QueueFull):
                        queue.put_nowait((kind, raw))

        def on_sensor(_sender: Any, data: bytearray) -> None:
            loop.call_soon_threadsafe(enqueue_from_cb, "sensor", data)

        def on_control(_sender: Any, data: bytearray) -> None:
            loop.call_soon_threadsafe(enqueue_from_cb, "control", data)

        async with client_cls(device, disconnected_callback=on_disconnect) as client:
            has_cmd_char = False
            has_ctrl_char = False
            has_sensor_char = False
            for service in client.services:
                for char in service.characteristics:
                    cu = char.uuid.lower()
                    if cu == BLE_SENSOR_CHAR_UUID.lower():
                        has_sensor_char = True
                    elif cu == BLE_CONTROL_TX_CHAR_UUID.lower():
                        has_ctrl_char = True
                    elif cu == BLE_COMMAND_RX_CHAR_UUID.lower():
                        has_cmd_char = True

            if not has_sensor_char:
                raise RuntimeError(
                    f"目标设备缺少传感器特征值 {BLE_SENSOR_CHAR_UUID}，不是 TideHarbor BLE 手柄"
                )

            mtu = getattr(client, "mtu_size", 23) or 23
            max_chunk = max(20, int(mtu) - 3)

            async def send_direct(msg: dict[str, Any]) -> None:
                if not has_cmd_char or not client.is_connected:
                    return
                for chunk in chunk_json_message(msg, max_chunk=max_chunk):
                    try:
                        await client.write_gatt_char(
                            BLE_COMMAND_RX_CHAR_UUID, chunk, response=False
                        )
                    except Exception:
                        # 部分外设只支持 Write With Response，自动回退一次
                        await client.write_gatt_char(
                            BLE_COMMAND_RX_CHAR_UUID, chunk, response=True
                        )

            session_id = f"ble:{device.address}"
            default_device_label = f"{display_name} (BLE)"
            session = self._session_factory(session_id, default_device_label, send_direct)
            decoder = BleSensorDecoder()
            reassembler = LineReassembler()

            async def consume_loop() -> None:
                while True:
                    kind, raw = await queue.get()
                    if kind == "sensor":
                        msg = decoder.decode(raw)
                        if msg is not None:
                            await session.feed_message(msg)
                    elif kind == "control":
                        for msg in reassembler.feed(raw):
                            await session.feed_message(msg)

            consumer_task = asyncio.create_task(consume_loop())
            try:
                await client.start_notify(BLE_SENSOR_CHAR_UUID, on_sensor)
                if has_ctrl_char:
                    await client.start_notify(BLE_CONTROL_TX_CHAR_UUID, on_control)

                print(f"[ble] 已连接 {display_name}（MTU={mtu}），正在接收传感器流…")
                await disconnected.wait()
            finally:
                consumer_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await consumer_task
                if client.is_connected:
                    with contextlib.suppress(Exception):
                        await client.stop_notify(BLE_SENSOR_CHAR_UUID)
                    if has_ctrl_char:
                        with contextlib.suppress(Exception):
                            await client.stop_notify(BLE_CONTROL_TX_CHAR_UUID)
                session.close()
