package com.tideharbor.controller

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.ArrayDeque
import java.util.UUID
import kotlin.math.roundToInt

/**
 * Android BLE 外设（Peripheral / GATT Server）传输层（方案 1）。
 *
 * 与 PC 端 ``controller/pc-receiver-demo/ble_codec.py`` 及 ``ble_receiver.py`` 共用协议：
 * - Service UUID:     a7b50001-3d4e-4b9a-9f12-546964654861
 * - Sensor Notify:    a7b50002-...  (Phone -> PC, 20B/14B 小端二进制 IMU 帧)
 * - Control Notify:   a7b50003-...  (Phone -> PC, UTF-8 NDJSON: hello/calib/label/stats/ping)
 * - Command Write:    a7b50004-...  (PC -> Phone, UTF-8 NDJSON: calib 状态 / pong)
 *
 * 关键工程处理：
 * 1. 主广播包仅放 128-bit Service UUID（≤21 字节），设备名放 ScanResponse，彻底规避 DATA_TOO_LARGE；
 * 2. 通知串行泵（Control FIFO 队列优先 + Sensor 最新帧覆盖槽），严格遵守 Android GATT 一次只发一包的约束；
 * 3. 兼容 Android 8–12（API 26–32）与 Android 13+（API 33+）GATT 通知签名。
 */
@SuppressLint("MissingPermission")
class BlePeripheralController(
    private val context: Context,
    private val listener: Listener,
) {

    interface Listener {
        fun onBleStatus(message: String)
        fun onBleStreamingChanged(active: Boolean)
        fun onBleControlSubscribed()
        fun onBleCommand(message: JSONObject)
        fun onBleFatalError(reason: String)
    }

    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("a7b50001-3d4e-4b9a-9f12-546964654861")
        val SENSOR_CHAR_UUID: UUID = UUID.fromString("a7b50002-3d4e-4b9a-9f12-546964654861")
        val CONTROL_TX_CHAR_UUID: UUID = UUID.fromString("a7b50003-3d4e-4b9a-9f12-546964654861")
        val COMMAND_RX_CHAR_UUID: UUID = UUID.fromString("a7b50004-3d4e-4b9a-9f12-546964654861")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        private const val FRAME_MOTION: Byte = 0x01
        private const val FRAME_ORIENT: Byte = 0x02
        private const val FLAG_HAS_GYRO: Byte = 0x01

        private const val ACC_SCALE = 100.0
        private const val ROT_SCALE = 10.0
        private const val ORI_SCALE = 10.0

        private const val INFLIGHT_TIMEOUT_MS = 300L
        private const val MAX_RX_BUFFER_BYTES = 16 * 1024
        private const val MAX_CONTROL_QUEUE = 64

        fun encodeMotionFrame(
            seq: Int,
            tMs: Double,
            ax: Double,
            ay: Double,
            az: Double,
            rotAlpha: Double,
            rotBeta: Double,
            rotGamma: Double,
            hasGyro: Boolean,
        ): ByteArray {
            val buf = ByteBuffer.allocate(20).order(ByteOrder.LITTLE_ENDIAN)
            buf.put(FRAME_MOTION)
            buf.put(if (hasGyro) FLAG_HAS_GYRO else 0)
            buf.putShort((seq and 0xFFFF).toShort())
            buf.putInt((tMs.toLong().coerceAtLeast(0L) and 0xFFFFFFFFL).toInt())
            buf.putShort(clampI16(ax, ACC_SCALE))
            buf.putShort(clampI16(ay, ACC_SCALE))
            buf.putShort(clampI16(az, ACC_SCALE))
            buf.putShort(clampI16(if (hasGyro) rotAlpha else 0.0, ROT_SCALE))
            buf.putShort(clampI16(if (hasGyro) rotBeta else 0.0, ROT_SCALE))
            buf.putShort(clampI16(if (hasGyro) rotGamma else 0.0, ROT_SCALE))
            return buf.array()
        }

        fun encodeOrientFrame(
            seq: Int,
            tMs: Double,
            alpha: Double,
            beta: Double,
            gamma: Double,
        ): ByteArray {
            val buf = ByteBuffer.allocate(14).order(ByteOrder.LITTLE_ENDIAN)
            buf.put(FRAME_ORIENT)
            buf.put(0)
            buf.putShort((seq and 0xFFFF).toShort())
            buf.putInt((tMs.toLong().coerceAtLeast(0L) and 0xFFFFFFFFL).toInt())
            buf.putShort(clampI16(alpha, ORI_SCALE))
            buf.putShort(clampI16(beta, ORI_SCALE))
            buf.putShort(clampI16(gamma, ORI_SCALE))
            return buf.array()
        }

        private fun clampI16(value: Double, scale: Double): Short {
            val scaled = (value * scale).roundToInt()
            return scaled.coerceIn(-32767, 32767).toShort()
        }
    }

    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var gattServer: BluetoothGattServer? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    private var sensorChar: BluetoothGattCharacteristic? = null
    private var controlTxChar: BluetoothGattCharacteristic? = null

    @Volatile private var started = false
    @Volatile private var serviceAdded = false
    @Volatile private var connectedDevice: BluetoothDevice? = null
    @Volatile private var sensorSubscribed = false
    @Volatile private var controlSubscribed = false
    @Volatile private var mtuSize = 23

    // 广播参数缓存：连接建立后系统会停止广播，断连后需要用同一组参数重新 startAdvertising
    private var advSettings: AdvertiseSettings? = null
    private var advData: AdvertiseData? = null
    private var advScanResponse: AdvertiseData? = null

    // 串行通知调度状态（全部在 lock 保护下读写）
    private var inFlight = false
    private var inFlightSinceMs = 0L
    private val controlQueue = ArrayDeque<ByteArray>()
    private var pendingMotion: ByteArray? = null
    private var pendingOrient: ByteArray? = null

    // Command RX 行重组缓冲（在 lock 保护下读写）
    private val rxBuf = ByteArrayOutputStream()

    val isStreaming: Boolean
        get() = started && connectedDevice != null && sensorSubscribed

    fun start(): Boolean {
        val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter: BluetoothAdapter? = btManager?.adapter
        if (adapter == null) {
            listener.onBleFatalError("此设备不支持蓝牙")
            return false
        }
        if (!adapter.isEnabled) {
            listener.onBleFatalError("请先打开手机蓝牙")
            return false
        }
        if (!adapter.isMultipleAdvertisementSupported) {
            listener.onBleFatalError("当前手机硬件不支持 BLE 外设广播")
            return false
        }
        val leAdvertiser = adapter.bluetoothLeAdvertiser
        if (leAdvertiser == null) {
            listener.onBleFatalError("无法获取 BLE 广播器（请确认蓝牙已开启）")
            return false
        }

        stop()

        val server = btManager.openGattServer(context, gattCallback)
        if (server == null) {
            listener.onBleFatalError("无法打开 BLE GATT 服务")
            return false
        }

        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)

        val sChar = BluetoothGattCharacteristic(
            SENSOR_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ,
        )
        sChar.addDescriptor(
            BluetoothGattDescriptor(
                CCCD_UUID,
                BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
            )
        )

        val cTxChar = BluetoothGattCharacteristic(
            CONTROL_TX_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ,
        )
        cTxChar.addDescriptor(
            BluetoothGattDescriptor(
                CCCD_UUID,
                BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
            )
        )

        val cRxChar = BluetoothGattCharacteristic(
            COMMAND_RX_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE,
        )

        service.addCharacteristic(sChar)
        service.addCharacteristic(cTxChar)
        service.addCharacteristic(cRxChar)

        if (!server.addService(service)) {
            server.close()
            listener.onBleFatalError("注册 BLE GATT 服务失败")
            return false
        }

        gattServer = server
        advertiser = leAdvertiser
        sensorChar = sChar
        controlTxChar = cTxChar
        started = true
        serviceAdded = false
        mtuSize = 23
        resetLinkBuffers()

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
            .setConnectable(true)
            .build()

        // 主广播包仅带 128-bit Service UUID（固定 21 字节，不超 31B 上限）
        val data = AdvertiseData.Builder()
            .setIncludeDeviceName(false)
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .build()

        // 扫描响应带设备名，方便 PC 日志与扫描列表展示
        val scanResp = AdvertiseData.Builder()
            .setIncludeDeviceName(true)
            .build()

        advSettings = settings
        advData = data
        advScanResponse = scanResp

        // 不在 addService 后立刻广播：等 onServiceAdded 确认特征值已注册再广播，
        // 避免 PC 第一时间连上却做服务发现看不到传感器特征值（首连偶发失败）。
        if (serviceAdded) {
            if (!startAdvertising()) {
                stop()
                listener.onBleFatalError("启动 BLE 广播失败")
                return false
            }
            listener.onBleStatus("BLE 广播中 · 等待 PC 连接（python server.py --ble）…")
        } else {
            listener.onBleStatus("BLE 正在启动 GATT 服务…")
        }
        return true
    }

    /** 用缓存的参数启动广播；失败返回 false（由调用方决定是报错还是忽略）。 */
    private fun startAdvertising(): Boolean {
        val leAdvertiser = advertiser ?: return false
        val settings = advSettings ?: return false
        val data = advData ?: return false
        val scanResp = advScanResponse ?: return false
        return try {
            leAdvertiser.startAdvertising(settings, data, scanResp, advertiseCallback)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun stop() {
        val wasStreaming = isStreaming
        started = false
        serviceAdded = false
        sensorSubscribed = false
        controlSubscribed = false
        val device = connectedDevice
        connectedDevice = null
        advSettings = null
        advData = null
        advScanResponse = null
        mainHandler.removeCallbacksAndMessages(null)
        resetLinkBuffers()

        try {
            advertiser?.stopAdvertising(advertiseCallback)
        } catch (_: Exception) {
        }
        advertiser = null

        try {
            if (device != null) {
                gattServer?.cancelConnection(device)
            }
            gattServer?.close()
        } catch (_: Exception) {
        }
        gattServer = null
        sensorChar = null
        controlTxChar = null

        if (wasStreaming) {
            listener.onBleStreamingChanged(false)
        }
    }

    /** 发送一帧二进制 motion（最新帧覆盖旧未发帧，保证低延迟不积压）。 */
    fun sendMotion(frame: ByteArray): Boolean {
        if (!isStreaming) return false
        synchronized(lock) {
            pendingMotion = frame
        }
        pumpNext()
        return true
    }

    /** 发送一帧二进制 orient（最新帧覆盖）。 */
    fun sendOrient(frame: ByteArray): Boolean {
        if (!isStreaming) return false
        synchronized(lock) {
            pendingOrient = frame
        }
        pumpNext()
        return true
    }

    /** 发送一条 UTF-8 NDJSON 控制消息（hello / calib / label / stats / ping），自动按 MTU 切片。 */
    fun sendControlJson(message: JSONObject): Boolean {
        if (!started || connectedDevice == null || !controlSubscribed) return false
        val raw = (message.toString() + "\n").toByteArray(StandardCharsets.UTF_8)
        val chunkSize = (mtuSize - 3).coerceAtLeast(20)
        synchronized(lock) {
            var offset = 0
            while (offset < raw.size) {
                if (controlQueue.size >= MAX_CONTROL_QUEUE) {
                    controlQueue.pollFirst()
                }
                val end = (offset + chunkSize).coerceAtMost(raw.size)
                controlQueue.addLast(raw.copyOfRange(offset, end))
                offset = end
            }
        }
        pumpNext()
        return true
    }

    private fun resetLinkBuffers() {
        synchronized(lock) {
            inFlight = false
            inFlightSinceMs = 0L
            controlQueue.clear()
            pendingMotion = null
            pendingOrient = null
            rxBuf.reset()
        }
    }

    private fun pumpNext() {
        val server = gattServer ?: return
        val device = connectedDevice ?: return

        val nextChar: BluetoothGattCharacteristic
        val nextPayload: ByteArray
        synchronized(lock) {
            val now = SystemClock.elapsedRealtime()
            if (inFlight && (now - inFlightSinceMs) < INFLIGHT_TIMEOUT_MS) {
                return
            }
            when {
                controlSubscribed && controlQueue.isNotEmpty() -> {
                    val ch = controlTxChar ?: return
                    nextChar = ch
                    nextPayload = controlQueue.removeFirst()
                }
                sensorSubscribed && pendingMotion != null -> {
                    val ch = sensorChar ?: return
                    nextChar = ch
                    nextPayload = pendingMotion!!
                    pendingMotion = null
                }
                sensorSubscribed && pendingOrient != null -> {
                    val ch = sensorChar ?: return
                    nextChar = ch
                    nextPayload = pendingOrient!!
                    pendingOrient = null
                }
                else -> {
                    inFlight = false
                    return
                }
            }
            inFlight = true
            inFlightSinceMs = now
        }

        val ok = notifyCompat(server, device, nextChar, nextPayload)
        if (!ok) {
            synchronized(lock) {
                inFlight = false
                if (nextChar.uuid == CONTROL_TX_CHAR_UUID && controlQueue.size < MAX_CONTROL_QUEUE) {
                    // 控制消息按行重组，分片不能丢：放回队首等待下次重发（传感器帧丢一帧无所谓）
                    controlQueue.addFirst(nextPayload)
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun notifyCompat(
        server: BluetoothGattServer,
        device: BluetoothDevice,
        characteristic: BluetoothGattCharacteristic,
        payload: ByteArray,
    ): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                server.notifyCharacteristicChanged(device, characteristic, false, payload) ==
                    BluetoothStatusCodes.SUCCESS
            } else {
                characteristic.value = payload
                server.notifyCharacteristicChanged(device, characteristic, false)
            }
        } catch (_: Exception) {
            false
        }
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            if (!started) return
            if (connectedDevice == null) {
                listener.onBleStatus("BLE 广播中 · 等待 PC 连接（python server.py --ble）…")
            }
        }

        override fun onStartFailure(errorCode: Int) {
            if (!started) return
            if (errorCode == ADVERTISE_FAILED_ALREADY_STARTED) {
                // 旧广播尚未完全停止：先显式停掉它，延时重新注册一个干净的广播；
                // 直接当作成功会留下旧广播句柄，系统随后回收它后手机就搜不到了。
                try {
                    advertiser?.stopAdvertising(this)
                } catch (_: Exception) {
                }
                mainHandler.postDelayed({
                    if (started && connectedDevice == null) {
                        if (startAdvertising()) {
                            listener.onBleStatus("BLE 广播中 · 等待 PC 连接（python server.py --ble）…")
                        }
                    }
                }, 250L)
                return
            }
            val detail = when (errorCode) {
                ADVERTISE_FAILED_DATA_TOO_LARGE -> "广播包超长"
                ADVERTISE_FAILED_TOO_MANY_ADVERTISERS -> "系统广播实例已满"
                ADVERTISE_FAILED_FEATURE_UNSUPPORTED -> "硬件不支持 BLE 广播"
                else -> "错误码 $errorCode"
            }
            stop()
            listener.onBleFatalError("BLE 广播启动失败：$detail")
        }
    }

    /** 断连后重启广播：先停旧广播，延时再注册新的，等待 PC 重连。 */
    private fun restartAdvertising() {
        try {
            advertiser?.stopAdvertising(advertiseCallback)
        } catch (_: Exception) {
        }
        mainHandler.postDelayed({
            if (started && connectedDevice == null) {
                if (startAdvertising()) {
                    listener.onBleStatus("BLE 广播中 · 等待 PC 连接（python server.py --ble）…")
                } else {
                    listener.onBleStatus("BLE 广播重启失败，请点「停止 BLE」后重新开启")
                }
            }
        }, 250L)
    }

    private val gattCallback = object : BluetoothGattServerCallback() {
        override fun onServiceAdded(status: Int, service: BluetoothGattService) {
            if (service.uuid != SERVICE_UUID) return
            if (status != BluetoothGatt.GATT_SUCCESS) {
                if (started) {
                    stop()
                    listener.onBleFatalError("注册 BLE GATT 服务失败（状态码 $status）")
                }
                return
            }
            serviceAdded = true
            if (started && connectedDevice == null) {
                if (startAdvertising()) {
                    listener.onBleStatus("BLE 广播中 · 等待 PC 连接（python server.py --ble）…")
                } else {
                    listener.onBleStatus("BLE 广播启动失败，请重试")
                }
            }
        }

        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            if (!started) return
            when (newState) {
                BluetoothProfile.STATE_CONNECTED -> {
                    connectedDevice = device
                    sensorSubscribed = false
                    controlSubscribed = false
                    mtuSize = 23
                    resetLinkBuffers()
                    // 连接建立后显式停掉广播，保证断连重启时不会遇到旧广播残留
                    try {
                        advertiser?.stopAdvertising(advertiseCallback)
                    } catch (_: Exception) {
                    }
                    listener.onBleStatus("BLE 已连接 PC（${device.address}），等待订阅特征值…")
                }
                BluetoothProfile.STATE_DISCONNECTED -> {
                    if (connectedDevice?.address == device.address) {
                        val wasStreaming = sensorSubscribed
                        connectedDevice = null
                        sensorSubscribed = false
                        controlSubscribed = false
                        resetLinkBuffers()
                        if (wasStreaming) {
                            listener.onBleStreamingChanged(false)
                        }
                        if (started) {
                            // Android 在连接建立后通常会停止广播：断连后重启广播，等 PC 自动重连
                            restartAdvertising()
                            listener.onBleStatus("PC 已断开 · BLE 广播中，等待重新连接…")
                        }
                    }
                }
            }
        }

        override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
            if (connectedDevice?.address == device.address) {
                mtuSize = mtu.coerceAtLeast(23)
            }
        }

        override fun onDescriptorReadRequest(
            device: BluetoothDevice,
            requestId: Int,
            offset: Int,
            descriptor: BluetoothGattDescriptor,
        ) {
            val value = when (descriptor.characteristic.uuid) {
                SENSOR_CHAR_UUID ->
                    if (sensorSubscribed) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                CONTROL_TX_CHAR_UUID ->
                    if (controlSubscribed) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                else -> BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
            }
            gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
        }

        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?,
        ) {
            if (descriptor.uuid != CCCD_UUID) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, 0, null)
                }
                return
            }

            val enabled = value != null && value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }

            when (descriptor.characteristic.uuid) {
                SENSOR_CHAR_UUID -> {
                    val prev = sensorSubscribed
                    sensorSubscribed = enabled
                    if (enabled && !prev) {
                        listener.onBleStatus("BLE 已连接 · 采集中（MTU=$mtuSize）")
                        listener.onBleStreamingChanged(true)
                    } else if (!enabled && prev) {
                        listener.onBleStreamingChanged(false)
                    }
                }
                CONTROL_TX_CHAR_UUID -> {
                    val prev = controlSubscribed
                    controlSubscribed = enabled
                    if (enabled && !prev) {
                        listener.onBleControlSubscribed()
                    }
                }
            }
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray?,
        ) {
            if (responseNeeded) {
                val status = if (characteristic.uuid == COMMAND_RX_CHAR_UUID) {
                    BluetoothGatt.GATT_SUCCESS
                } else {
                    BluetoothGatt.GATT_WRITE_NOT_PERMITTED
                }
                gattServer?.sendResponse(device, requestId, status, 0, null)
            }

            if (characteristic.uuid != COMMAND_RX_CHAR_UUID || value == null || value.isEmpty()) {
                return
            }

            val completed = mutableListOf<JSONObject>()
            synchronized(lock) {
                if (rxBuf.size() + value.size > MAX_RX_BUFFER_BYTES) {
                    rxBuf.reset()
                }
                for (b in value) {
                    if (b == '\n'.code.toByte()) {
                        val line = rxBuf.toString(StandardCharsets.UTF_8.name()).trim()
                        rxBuf.reset()
                        if (line.isNotEmpty()) {
                            try {
                                completed.add(JSONObject(line))
                            } catch (_: Exception) {
                            }
                        }
                    } else {
                        rxBuf.write(b.toInt())
                    }
                }
            }

            for (msg in completed) {
                listener.onBleCommand(msg)
            }
        }

        override fun onNotificationSent(device: BluetoothDevice, status: Int) {
            synchronized(lock) {
                inFlight = false
            }
            pumpNext()
        }
    }
}
