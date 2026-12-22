package com.tideharbor.controller

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * 钓鱼体感手柄 · Android 原生版（阶段三）
 *
 * 职责与网页版（controller/mobile/web-controller/index.html）完全等价：
 *   传感器 → 组协议 JSON → WebSocket 发到 PC（server.py /ws?role=phone）
 * 所有姿态解算 / 手势识别 / ML 推理都在 PC 端，App 只做「采集 + 打点」。
 *
 * 坐标系约定（与 W3C DeviceMotion 对齐）：
 *   acc / accg : 设备坐标 x,y,z（右、上、屏朝外），单位 m/s²
 *   rot        : α=绕 z 轴（α ← Android gyro z），β=绕 x 轴（β ← gyro x），γ=绕 y 轴（γ ← gyro y），单位 °/s
 *   orient     : 由旋转矢量解算的 azimuth/pitch/roll（°），α 归一到 0~360
 * 时间基准 t：自连接建立起经过的毫秒数（elapsedRealtime 单调钟，对应网页版 performance.now）
 */
class MainActivity : AppCompatActivity(), SensorEventListener {

    // ---------- UI ----------
    private lateinit var etUrl: EditText
    private lateinit var btnConnect: Button
    private lateinit var btnCalibrate: Button
    private lateinit var btnCast: Button
    private lateinit var btnLift: Button
    private lateinit var btnReelStart: Button
    private lateinit var btnReelStop: Button
    private lateinit var tvStatus: TextView
    private lateinit var tvReadout: TextView

    // ---------- 网络 ----------
    private val client = OkHttpClient.Builder().build()
    @Volatile private var webSocket: WebSocket? = null
    @Volatile private var wsConnected = false
    @Volatile private var running = false // 用户是否处于「连接/采集」状态
    private var scheduler: ScheduledExecutorService? = null

    // ---------- 传感器 ----------
    private lateinit var sensorManager: SensorManager

    // 最新角速度（rad/s，设备坐标）：Android gyro values = [绕 x, 绕 y, 绕 z]
    @Volatile private var gyroX = 0.0
    @Volatile private var gyroY = 0.0
    @Volatile private var gyroZ = 0.0

    // 最新线性加速度（已去重力 m/s²）：部分机型没有该传感器 → NaN 占位，协议里发 null
    @Volatile private var linAcc = doubleArrayOf(Double.NaN, Double.NaN, Double.NaN)

    // 界面读数缓存（只在 UI 线程读）
    @Volatile private var dispAcc = doubleArrayOf(0.0, 0.0, 0.0)
    @Volatile private var dispOrient = doubleArrayOf(0.0, 0.0, 0.0)

    // ---------- 统计 ----------
    @Volatile private var startElapsed = 0L // 连接建立的时刻（elapsedRealtime），作为 t=0
    @Volatile private var inSecond = 0
    @Volatile private var rate = 0
    @Volatile private var sent = 0
    @Volatile private var rtt = Double.NaN
    private var seqMotion = 0
    private var seqOrient = 0
    private var lastMotionTsNs = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        etUrl = findViewById(R.id.etUrl)
        btnConnect = findViewById(R.id.btnConnect)
        btnCalibrate = findViewById(R.id.btnCalibrate)
        btnCast = findViewById(R.id.btnCast)
        btnLift = findViewById(R.id.btnLift)
        btnReelStart = findViewById(R.id.btnReelStart)
        btnReelStop = findViewById(R.id.btnReelStop)
        tvStatus = findViewById(R.id.tvStatus)
        tvReadout = findViewById(R.id.tvReadout)

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager

        // 记住上次用的地址，下次打开不用重敲
        val prefs = getSharedPreferences("controller", MODE_PRIVATE)
        etUrl.setText(prefs.getString("url", ""))

        btnConnect.setOnClickListener { if (running) disconnect() else connect() }
        btnCalibrate.setOnClickListener { sendCalib() }
        btnCast.setOnClickListener { sendLabel("cast") }
        btnLift.setOnClickListener { sendLabel("lift") }
        btnReelStart.setOnClickListener { sendLabel("reel_start") }
        btnReelStop.setOnClickListener { sendLabel("reel_stop") }
    }

    override fun onDestroy() {
        try {
            webSocket?.close(1000, "activity destroyed")
        } catch (_: Exception) {
        }
        cleanup("已退出")
        super.onDestroy()
    }

    // ------------------------------------------------------------------ 连接管理
    private fun connect() {
        val url = etUrl.text.toString().trim()
        if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
            tvStatus.text = "地址需以 ws:// 或 wss:// 开头"
            return
        }
        getSharedPreferences("controller", MODE_PRIVATE).edit().putString("url", url).apply()

        seqMotion = 0
        seqOrient = 0
        sent = 0
        inSecond = 0
        rate = 0
        rtt = Double.NaN
        lastMotionTsNs = 0L
        startElapsed = SystemClock.elapsedRealtime()

        tvStatus.text = "连接中…"
        btnConnect.text = "断开"
        running = true
        // 屏幕常亮：体感游戏频繁甩动手机，不希望中途熄屏
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        webSocket = client.newWebSocket(Request.Builder().url(url).build(), wsListener)
    }

    private fun disconnect() {
        val ws = webSocket
        running = false
        try {
            ws?.close(1000, "bye")
        } catch (_: Exception) {
        }
        cleanup("已断开")
    }

    /** 收尾：停定时器、注销传感器、恢复 UI（可从任意线程调用） */
    private fun cleanup(reason: String) {
        running = false
        wsConnected = false
        webSocket = null
        stopTimers()
        runOnUiThread {
            sensorManager.unregisterListener(this)
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            tvStatus.text = reason
            btnConnect.text = "连接"
        }
    }

    private val wsListener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            wsConnected = true
            runOnUiThread {
                if (this@MainActivity.webSocket !== webSocket) return@runOnUiThread
                startElapsed = SystemClock.elapsedRealtime()
                // 在主线程注册传感器 → onSensorChanged 回调也落在主线程，无需跨线程同步
                registerSensors()
                startTimers()
                tvStatus.text = "已连接 · 采集中"
                val hello = JSONObject()
                    .put("v", 0)
                    .put("type", "hello")
                    .put("role", "phone")
                    .put("device", "Android ${Build.MODEL}")
                    .put("ua", "FishingController-Android/0.1.0 (${Build.MANUFACTURER} ${Build.MODEL}, SDK ${Build.VERSION.SDK_INT})")
                webSocket.send(hello.toString())
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val msg = try {
                JSONObject(text)
            } catch (_: Exception) {
                return
            }
            when (msg.optString("type")) {
                "pong" -> {
                    val t = msg.optDouble("t", Double.NaN)
                    if (!t.isNaN()) rtt = nowMs() - t
                }
                "calib" -> {
                    val state = msg.optString("state")
                    runOnUiThread { tvStatus.text = "校准状态：$state" }
                }
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (this@MainActivity.webSocket === webSocket) cleanup("连接已关闭 ($code)")
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (this@MainActivity.webSocket === webSocket) cleanup("连接失败：${t.message ?: t.javaClass.simpleName}")
        }
    }

    // ------------------------------------------------------------------ 发送
    private fun send(msg: JSONObject) {
        if (!wsConnected) return
        webSocket?.send(msg.toString())
    }

    private fun sendCalib() {
        if (!running || !wsConnected) {
            tvStatus.text = "未连接，无法校准"
            return
        }
        send(
            JSONObject()
                .put("v", 0)
                .put("type", "calib")
                .put("action", "request")
                .put("mode", "rod_up")
                .put("t", r3(nowMs()))
        )
    }

    private fun sendLabel(gesture: String) {
        if (!running || !wsConnected) {
            tvStatus.text = "未连接，打点无效"
            return
        }
        send(
            JSONObject()
                .put("v", 0)
                .put("type", "label")
                .put("gesture", gesture)
                .put("t", r3(nowMs()))
        )
    }

    // ------------------------------------------------------------------ 定时任务
    private fun startTimers() {
        stopTimers()
        val s = Executors.newSingleThreadScheduledExecutor()
        scheduler = s
        // 每 1 秒 ping 一次，测 RTT
        s.scheduleAtFixedRate({
            send(JSONObject().put("v", 0).put("type", "ping").put("t", r3(nowMs())))
        }, 1, 1, TimeUnit.SECONDS)
        // 每 1 秒上报一次发送端统计
        s.scheduleAtFixedRate({
            rate = inSecond
            inSecond = 0
            send(
                JSONObject()
                    .put("v", 0)
                    .put("type", "stats")
                    .put("t", r3(nowMs()))
                    .put("rate", rate)
                    .put("rtt", if (rtt.isNaN()) JSONObject.NULL else r3(rtt))
                    .put("sent", sent)
            )
        }, 1, 1, TimeUnit.SECONDS)
        // 每 100 ms 刷新一次界面读数
        s.scheduleAtFixedRate({
            runOnUiThread { updateUi() }
        }, 100, 100, TimeUnit.MILLISECONDS)
    }

    private fun stopTimers() {
        scheduler?.shutdownNow()
        scheduler = null
    }

    // ------------------------------------------------------------------ 传感器
    private fun registerSensors() {
        // 16.67 ms ≈ 60Hz，与网页版 motion 事件频率对齐（PC 端 ML 会重采样到 60Hz）
        val periodUs = 16_666
        sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            ?.let { sensorManager.registerListener(this, it, periodUs) }
        sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
            ?.let { sensorManager.registerListener(this, it, periodUs) }
        sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
            ?.let { sensorManager.registerListener(this, it, periodUs) }
        sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
            ?.let { sensorManager.registerListener(this, it, periodUs) }
    }

    override fun onSensorChanged(event: SensorEvent) {
        when (event.sensor.type) {
            Sensor.TYPE_GYROSCOPE -> {
                gyroX = event.values[0].toDouble()
                gyroY = event.values[1].toDouble()
                gyroZ = event.values[2].toDouble()
            }

            Sensor.TYPE_LINEAR_ACCELERATION -> {
                linAcc = doubleArrayOf(
                    event.values[0].toDouble(),
                    event.values[1].toDouble(),
                    event.values[2].toDouble()
                )
            }

            Sensor.TYPE_ACCELEROMETER -> {
                val ax = event.values[0].toDouble()
                val ay = event.values[1].toDouble()
                val az = event.values[2].toDouble()
                dispAcc = doubleArrayOf(ax, ay, az)
                if (!running || !wsConnected) return

                // interval 用硬件时间戳（ns）算与上一个 motion 事件的间隔，比 wall clock 稳
                val interval =
                    if (lastMotionTsNs > 0L) (event.timestamp - lastMotionTsNs) / 1_000_000.0
                    else Double.NaN
                lastMotionTsNs = event.timestamp

                val gx = gyroX
                val gy = gyroY
                val gz = gyroZ
                val lin = linAcc
                val msg = JSONObject()
                    .put("v", 0)
                    .put("type", "motion")
                    .put("seq", ++seqMotion)
                    .put("t", r3(nowMs()))
                    .put("acc", JSONObject().put("x", r3(ax)).put("y", r3(ay)).put("z", r3(az)))
                    .put(
                        "accg",
                        if (lin[0].isNaN()) JSONObject.NULL
                        else JSONObject().put("x", r3(lin[0])).put("y", r3(lin[1])).put("z", r3(lin[2]))
                    )
                    // 设备轴 → 协议轴：α=z 轴, β=x 轴, γ=y 轴（弧度转度）
                    .put(
                        "rot",
                        JSONObject()
                            .put("alpha", r3(Math.toDegrees(gz)))
                            .put("beta", r3(Math.toDegrees(gx)))
                            .put("gamma", r3(Math.toDegrees(gy)))
                    )
                    .put("interval", if (interval.isNaN()) JSONObject.NULL else r3(interval))
                send(msg)
                sent++
                inSecond++
            }

            Sensor.TYPE_ROTATION_VECTOR -> {
                val rotMatrix = FloatArray(9)
                SensorManager.getRotationMatrixFromVector(rotMatrix, event.values)
                val orientation = FloatArray(3)
                SensorManager.getOrientation(rotMatrix, orientation)
                // Android orientation = [azimuth(绕 z), pitch(绕 x), roll(绕 y)]，单位弧度
                var alpha = Math.toDegrees(orientation[0].toDouble())
                if (alpha < 0) alpha += 360.0 // 与 W3C alpha 的 0~360 约定一致
                val beta = Math.toDegrees(orientation[1].toDouble())
                val gamma = Math.toDegrees(orientation[2].toDouble())
                dispOrient = doubleArrayOf(alpha, beta, gamma)
                if (!running || !wsConnected) return

                val msg = JSONObject()
                    .put("v", 0)
                    .put("type", "orient")
                    .put("seq", ++seqOrient)
                    .put("t", r3(nowMs()))
                    .put("alpha", r3(alpha))
                    .put("beta", r3(beta))
                    .put("gamma", r3(gamma))
                send(msg)
                sent++
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // 不使用精度回调
    }

    // ------------------------------------------------------------------ 界面刷新
    private fun updateUi() {
        val a = dispAcc
        val o = dispOrient
        val alpha = Math.toDegrees(gyroZ)
        val beta = Math.toDegrees(gyroX)
        val gamma = Math.toDegrees(gyroY)
        val rttText = if (rtt.isNaN()) "—" else String.format(Locale.US, "%.1f", rtt)
        tvReadout.text = String.format(
            Locale.US,
            "acc   %7.2f %7.2f %7.2f m/s²\n" +
                "rotα  %7.1f  β %7.1f  γ %7.1f °/s\n" +
                "orient %7.1f %7.1f %7.1f °\n" +
                "采样率 %d Hz · RTT %s ms · 已发 %d",
            a[0], a[1], a[2],
            alpha, beta, gamma,
            o[0], o[1], o[2],
            rate, rttText, sent
        )
    }

    // ------------------------------------------------------------------ 小工具
    /** 自连接建立起经过的毫秒数（单调钟，不用 System.currentTimeMillis 以免受系统时间调整影响） */
    private fun nowMs(): Double = (SystemClock.elapsedRealtime() - startElapsed).toDouble()

    /** 保留 3 位小数，与网页版 round3 一致，控制 JSON 体积 */
    private fun r3(v: Double): Double = Math.round(v * 1000.0) / 1000.0
}
