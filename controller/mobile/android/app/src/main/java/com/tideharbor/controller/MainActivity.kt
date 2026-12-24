package com.tideharbor.controller

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.URI
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * 钓鱼体感手柄 · Android 原生版（支持 Wi-Fi WebSocket 与蓝牙 BLE 双模传输）。
 *
 * 所有姿态解算 / 手势识别 / ML 推理都在 PC 端，App 只做「采集 + 打点」：
 * - Wi-Fi 模式：OkHttp WebSocket → wss://<PC-IP>:8443/ws?role=phone（协议 v0.2 JSON）
 * - 蓝牙模式：BLE Peripheral（GATT Server）→ PC `python server.py --ble`（协议 v0.3 二进制 + NDJSON）
 *
 * 坐标系约定（与 W3C DeviceMotion 对齐）：
 *   acc / accg : 设备坐标 x,y,z（右、上、屏朝外），单位 m/s²
 *   rot        : α=绕 z 轴（α ← Android gyro z），β=绕 x 轴（β ← gyro x），γ=绕 y 轴（γ ← gyro y），单位 °/s
 *   orient     : 由旋转矢量解算的 azimuth/pitch/roll（°），α 归一到 0~360
 * 时间基准 t：自连接/订阅建立起经过的毫秒数（elapsedRealtime 单调钟）
 */
class MainActivity : AppCompatActivity(), SensorEventListener, BlePeripheralController.Listener {

    private enum class TransportMode { WIFI, BLE }

    // ---------- UI ----------
    private lateinit var rgMode: RadioGroup
    private lateinit var rbWifi: RadioButton
    private lateinit var rbBle: RadioButton
    private lateinit var etUrl: EditText
    private lateinit var tvBleHint: TextView
    private lateinit var btnConnect: Button
    private lateinit var btnCalibrate: Button
    private lateinit var btnCast: Button
    private lateinit var btnLift: Button
    private lateinit var btnReelStart: Button
    private lateinit var btnReelStop: Button
    private lateinit var tvStatus: TextView
    private lateinit var tvReadout: TextView
    private lateinit var scrollController: ScrollView
    private lateinit var btnEnterGame: Button
    private lateinit var gameOverlay: LinearLayout
    private lateinit var etGameUrl: EditText
    private lateinit var btnGameLoad: Button
    private lateinit var btnGameExit: Button
    private lateinit var webView: WebView

    // ---------- 展示模式（同一 APK 内的全屏 WebView 游戏画面） ----------
    @Volatile private var gameActive = false

    // ---------- 传输模式 ----------
    @Volatile private var mode = TransportMode.WIFI
    @Volatile private var running = false // 用户是否处于「连接/广播」状态

    // Wi-Fi WebSocket
    private val client = OkHttpClient.Builder().build()
    @Volatile private var webSocket: WebSocket? = null
    @Volatile private var wsConnected = false

    // 蓝牙 BLE 外设
    private lateinit var bleController: BlePeripheralController
    @Volatile private var bleStreaming = false
    private var lastBleOrientSentMs = 0L

    private var scheduler: ScheduledExecutorService? = null

    // ---------- 传感器 ----------
    private lateinit var sensorManager: SensorManager
    @Volatile private var hasGyroSensor = false

    // 最新角速度（rad/s，设备坐标）：Android gyro values = [绕 x, 绕 y, 绕 z]
    @Volatile private var gyroX = 0.0
    @Volatile private var gyroY = 0.0
    @Volatile private var gyroZ = 0.0

    // 最新线性加速度（已去重力 m/s²）：部分机型没有该传感器 → NaN 占位，协议里发 null
    @Volatile private var linAcc = doubleArrayOf(Double.NaN, Double.NaN, Double.NaN)

    // 界面读数缓存
    @Volatile private var dispAcc = doubleArrayOf(0.0, 0.0, 0.0)
    @Volatile private var dispOrient = doubleArrayOf(0.0, 0.0, 0.0)

    // ---------- 统计 ----------
    @Volatile private var startElapsed = 0L
    @Volatile private var inSecond = 0
    @Volatile private var rate = 0
    @Volatile private var sent = 0
    @Volatile private var rtt = Double.NaN
    private var seqMotion = 0
    private var seqOrient = 0
    private var lastMotionTsNs = 0L

    // Android 12+ 运行时蓝牙权限申请
    private val blePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            if (results.values.all { it }) {
                startBleInternal()
            } else {
                tvStatus.text = "未授予蓝牙权限，无法开启 BLE 模式"
                setModeToggleEnabled(true)
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        rgMode = findViewById(R.id.rgMode)
        rbWifi = findViewById(R.id.rbWifi)
        rbBle = findViewById(R.id.rbBle)
        etUrl = findViewById(R.id.etUrl)
        tvBleHint = findViewById(R.id.tvBleHint)
        btnConnect = findViewById(R.id.btnConnect)
        btnCalibrate = findViewById(R.id.btnCalibrate)
        btnCast = findViewById(R.id.btnCast)
        btnLift = findViewById(R.id.btnLift)
        btnReelStart = findViewById(R.id.btnReelStart)
        btnReelStop = findViewById(R.id.btnReelStop)
        tvStatus = findViewById(R.id.tvStatus)
        tvReadout = findViewById(R.id.tvReadout)
        scrollController = findViewById(R.id.scrollController)
        btnEnterGame = findViewById(R.id.btnEnterGame)
        gameOverlay = findViewById(R.id.gameOverlay)
        etGameUrl = findViewById(R.id.etGameUrl)
        btnGameLoad = findViewById(R.id.btnGameLoad)
        btnGameExit = findViewById(R.id.btnGameExit)
        webView = findViewById(R.id.webView)

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        hasGyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE) != null
        bleController = BlePeripheralController(this, this)

        val prefs = getSharedPreferences("controller", MODE_PRIVATE)
        etUrl.setText(prefs.getString("url", ""))
        etGameUrl.setText(prefs.getString("game_url", ""))
        configureWebView()
        btnEnterGame.setOnClickListener { enterGameView() }
        btnGameLoad.setOnClickListener { loadGameUrl(etGameUrl.text.toString()) }
        btnGameExit.setOnClickListener { exitGameView() }
        // 游戏画面显示时，返回键先退出游戏画面回到手柄页
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (gameActive) {
                    exitGameView()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
        mode = if (prefs.getString("mode", "wifi") == "ble") TransportMode.BLE else TransportMode.WIFI
        if (mode == TransportMode.BLE) {
            rbBle.isChecked = true
        } else {
            rbWifi.isChecked = true
        }
        applyModeUi()

        rgMode.setOnCheckedChangeListener { _, checkedId ->
            if (running) return@setOnCheckedChangeListener
            mode = if (checkedId == R.id.rbBle) TransportMode.BLE else TransportMode.WIFI
            prefs.edit().putString("mode", if (mode == TransportMode.BLE) "ble" else "wifi").apply()
            applyModeUi()
        }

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
        bleController.stop()
        cleanup("已退出")
        webView.stopLoading()
        webView.loadUrl("about:blank")
        webView.destroy()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ 展示模式（WebView 游戏画面）
    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true   // 登录 token / 设置存在 localStorage
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
    }

    /**
     * 由手柄 Wi-Fi 地址推导游戏页面地址：
     *   ws(s)://<PC-IP>:8443/ws?role=phone → http://<PC-IP>:8080/?controller=<scheme>://<PC-IP>:<port>/ws
     * 游戏页的 controllerBridge 看到 ?controller= 后会自动连回 PC 控制器服务的 ws?role=game 通道。
     */
    private fun deriveGameUrl(controllerUrl: String): String? {
        if (controllerUrl.isBlank()) return null
        val uri = try {
            URI(controllerUrl.trim())
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "ws" && scheme != "wss") return null
        val host = uri.host ?: return null
        val port = if (uri.port > 0) uri.port else 8443
        return "http://$host:8080/?controller=$scheme://$host:$port/ws"
    }

    private fun enterGameView() {
        val derived = deriveGameUrl(etUrl.text.toString())
        val url = derived ?: etGameUrl.text.toString().trim()
        if (url.isNotEmpty()) {
            etGameUrl.setText(url)
            getSharedPreferences("controller", MODE_PRIVATE).edit().putString("game_url", url).apply()
        }
        gameActive = true
        scrollController.visibility = View.GONE
        gameOverlay.visibility = View.VISIBLE
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        webView.onResume()
        if (url.isNotEmpty()) {
            webView.loadUrl(url)
        } else {
            webView.loadUrl("about:blank")
            Toast.makeText(this, "请先填写手柄 Wi-Fi 地址，或在上方输入游戏地址后点「加载」", Toast.LENGTH_LONG).show()
        }
    }

    private fun exitGameView() {
        if (!gameActive) return
        gameActive = false
        webView.onPause()
        webView.loadUrl("about:blank")
        gameOverlay.visibility = View.GONE
        scrollController.visibility = View.VISIBLE
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        if (!running) window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun loadGameUrl(raw: String) {
        val url = raw.trim()
        if (url.isEmpty()) return
        val normalized = if (url.startsWith("http://") || url.startsWith("https://")) url else "http://$url"
        etGameUrl.setText(normalized)
        getSharedPreferences("controller", MODE_PRIVATE).edit().putString("game_url", normalized).apply()
        webView.loadUrl(normalized)
    }

    // ------------------------------------------------------------------ 模式与 UI
    private fun applyModeUi() {
        val isBle = (mode == TransportMode.BLE)
        etUrl.visibility = if (isBle) View.GONE else View.VISIBLE
        tvBleHint.visibility = if (isBle) View.VISIBLE else View.GONE
        btnConnect.text = when {
            running && isBle -> "停止 BLE"
            running -> "断开"
            isBle -> "开启 BLE 广播"
            else -> "连接"
        }
    }

    private fun setModeToggleEnabled(enabled: Boolean) {
        rbWifi.isEnabled = enabled
        rbBle.isEnabled = enabled
    }

    private fun isTransportReady(): Boolean = when (mode) {
        TransportMode.WIFI -> running && wsConnected
        TransportMode.BLE -> running && bleStreaming
    }

    // ------------------------------------------------------------------ 连接管理
    private fun resetCounters() {
        seqMotion = 0
        seqOrient = 0
        sent = 0
        inSecond = 0
        rate = 0
        rtt = Double.NaN
        lastMotionTsNs = 0L
        lastBleOrientSentMs = 0L
        startElapsed = SystemClock.elapsedRealtime()
    }

    private fun connect() {
        if (mode == TransportMode.BLE) {
            connectBle()
        } else {
            connectWifi()
        }
    }

    private fun connectWifi() {
        val url = etUrl.text.toString().trim()
        if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
            tvStatus.text = "地址需以 ws:// 或 wss:// 开头"
            return
        }
        getSharedPreferences("controller", MODE_PRIVATE).edit().putString("url", url).apply()

        resetCounters()
        tvStatus.text = "连接中…"
        running = true
        setModeToggleEnabled(false)
        applyModeUi()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        webSocket = client.newWebSocket(Request.Builder().url(url).build(), wsListener)
    }

    private fun connectBle() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val needed = arrayOf(
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.BLUETOOTH_CONNECT,
            ).filter {
                ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
            }
            if (needed.isNotEmpty()) {
                setModeToggleEnabled(false)
                blePermissionLauncher.launch(needed.toTypedArray())
                return
            }
        }
        startBleInternal()
    }

    private fun startBleInternal() {
        resetCounters()
        running = true
        bleStreaming = false
        setModeToggleEnabled(false)
        applyModeUi()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (!bleController.start()) {
            running = false
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            setModeToggleEnabled(true)
            applyModeUi()
        }
    }

    private fun disconnect() {
        val ws = webSocket
        running = false
        bleStreaming = false
        try {
            ws?.close(1000, "bye")
        } catch (_: Exception) {
        }
        bleController.stop()
        cleanup(if (mode == TransportMode.BLE) "已停止 BLE" else "已断开")
    }

    /** 收尾：停定时器、注销传感器、恢复 UI（可从任意线程调用） */
    private fun cleanup(reason: String) {
        running = false
        wsConnected = false
        bleStreaming = false
        webSocket = null
        stopTimers()
        runOnUiThread {
            sensorManager.unregisterListener(this)
            if (!gameActive) window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            tvStatus.text = reason
            setModeToggleEnabled(true)
            applyModeUi()
        }
    }

    // ------------------------------------------------------------------ Wi-Fi WebSocket 回调
    private val wsListener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            wsConnected = true
            runOnUiThread {
                if (this@MainActivity.webSocket !== webSocket) return@runOnUiThread
                startElapsed = SystemClock.elapsedRealtime()
                registerSensors()
                startTimers()
                tvStatus.text = "已连接 · 采集中"
                webSocket.send(buildHello("ws").toString())
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val msg = try {
                JSONObject(text)
            } catch (_: Exception) {
                return
            }
            handleIncomingCommand(msg)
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

    // ------------------------------------------------------------------ BLE 外设回调
    override fun onBleStatus(message: String) {
        runOnUiThread {
            if (running && mode == TransportMode.BLE) {
                tvStatus.text = message
            }
        }
    }

    override fun onBleStreamingChanged(active: Boolean) {
        bleStreaming = active
        runOnUiThread {
            if (mode != TransportMode.BLE) return@runOnUiThread
            if (active && running) {
                resetCounters()
                registerSensors()
                startTimers()
            } else {
                stopTimers()
                sensorManager.unregisterListener(this)
            }
        }
    }

    override fun onBleControlSubscribed() {
        if (running && mode == TransportMode.BLE) {
            bleController.sendControlJson(buildHello("ble"))
        }
    }

    override fun onBleCommand(message: JSONObject) {
        handleIncomingCommand(message)
    }

    override fun onBleFatalError(reason: String) {
        cleanup(reason)
    }

    // ------------------------------------------------------------------ 控制消息收发（Wi-Fi & BLE 共用）
    private fun buildHello(transport: String): JSONObject {
        val deviceName = if (transport == "ble") "Android ${Build.MODEL} (BLE)" else "Android ${Build.MODEL}"
        return JSONObject()
            .put("v", 0)
            .put("type", "hello")
            .put("role", "phone")
            .put("device", deviceName)
            .put(
                "ua",
                "FishingController-Android/1.0.0 ($transport; ${Build.MANUFACTURER} ${Build.MODEL}, SDK ${Build.VERSION.SDK_INT})"
            )
    }

    private fun handleIncomingCommand(msg: JSONObject) {
        when (msg.optString("type")) {
            "pong" -> {
                val t = msg.optDouble("t", Double.NaN)
                if (!t.isNaN()) rtt = nowMs() - t
            }
            "calib" -> {
                val state = msg.optString("state")
                val reason = msg.optString("reason")
                val text = if (reason.isNotEmpty()) "校准状态：$state（$reason）" else "校准状态：$state"
                runOnUiThread { tvStatus.text = text }
            }
        }
    }

    private fun sendControl(msg: JSONObject) {
        when (mode) {
            TransportMode.WIFI -> {
                if (wsConnected) webSocket?.send(msg.toString())
            }
            TransportMode.BLE -> {
                bleController.sendControlJson(msg)
            }
        }
    }

    private fun sendCalib() {
        if (!isTransportReady()) {
            tvStatus.text = "未连接，无法校准"
            return
        }
        sendControl(
            JSONObject()
                .put("v", 0)
                .put("type", "calib")
                .put("action", "request")
                .put("mode", "rod_up")
                .put("t", r3(nowMs()))
        )
    }

    private fun sendLabel(gesture: String) {
        if (!isTransportReady()) {
            tvStatus.text = "未连接，打点无效"
            return
        }
        sendControl(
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
        // 每 1 秒 ping 一次，测 RTT（Wi-Fi 与 BLE 控制通道均支持）
        s.scheduleAtFixedRate({
            sendControl(JSONObject().put("v", 0).put("type", "ping").put("t", r3(nowMs())))
        }, 1, 1, TimeUnit.SECONDS)
        // 每 1 秒上报一次发送端统计
        s.scheduleAtFixedRate({
            rate = inSecond
            inSecond = 0
            sendControl(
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
        // 16.67 ms ≈ 60Hz，与网页版 motion 事件频率对齐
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
                if (!isTransportReady()) return

                val tMs = nowMs()
                val seq = ++seqMotion
                val rotAlpha = Math.toDegrees(gyroZ)
                val rotBeta = Math.toDegrees(gyroX)
                val rotGamma = Math.toDegrees(gyroY)

                if (mode == TransportMode.BLE) {
                    val frame = BlePeripheralController.encodeMotionFrame(
                        seq = seq,
                        tMs = tMs,
                        ax = ax,
                        ay = ay,
                        az = az,
                        rotAlpha = rotAlpha,
                        rotBeta = rotBeta,
                        rotGamma = rotGamma,
                        hasGyro = hasGyroSensor,
                    )
                    if (bleController.sendMotion(frame)) {
                        sent++
                        inSecond++
                    }
                    return
                }

                // Wi-Fi WebSocket 路径（与原 v0.1/v0.2 协议完全一致）
                val interval =
                    if (lastMotionTsNs > 0L) (event.timestamp - lastMotionTsNs) / 1_000_000.0
                    else Double.NaN
                lastMotionTsNs = event.timestamp

                val lin = linAcc
                val msg = JSONObject()
                    .put("v", 0)
                    .put("type", "motion")
                    .put("seq", seq)
                    .put("t", r3(tMs))
                    .put("acc", JSONObject().put("x", r3(ax)).put("y", r3(ay)).put("z", r3(az)))
                    .put(
                        "accg",
                        if (lin[0].isNaN()) JSONObject.NULL
                        else JSONObject().put("x", r3(lin[0])).put("y", r3(lin[1])).put("z", r3(lin[2]))
                    )
                    .put(
                        "rot",
                        JSONObject()
                            .put("alpha", r3(rotAlpha))
                            .put("beta", r3(rotBeta))
                            .put("gamma", r3(rotGamma))
                    )
                    .put("interval", if (interval.isNaN()) JSONObject.NULL else r3(interval))
                sendControl(msg)
                sent++
                inSecond++
            }

            Sensor.TYPE_ROTATION_VECTOR -> {
                val rotMatrix = FloatArray(9)
                SensorManager.getRotationMatrixFromVector(rotMatrix, event.values)
                val orientation = FloatArray(3)
                SensorManager.getOrientation(rotMatrix, orientation)
                var alpha = Math.toDegrees(orientation[0].toDouble())
                if (alpha < 0) alpha += 360.0
                val beta = Math.toDegrees(orientation[1].toDouble())
                val gamma = Math.toDegrees(orientation[2].toDouble())
                dispOrient = doubleArrayOf(alpha, beta, gamma)
                if (!isTransportReady()) return

                val tMs = nowMs()
                if (mode == TransportMode.BLE) {
                    // BLE 下 orient 节流至 ~15Hz（仅用于 rod_dir 展示，为 60Hz motion 留足带宽）
                    val nowEl = SystemClock.elapsedRealtime()
                    if (nowEl - lastBleOrientSentMs < 65L) return
                    lastBleOrientSentMs = nowEl
                    val frame = BlePeripheralController.encodeOrientFrame(
                        seq = ++seqOrient,
                        tMs = tMs,
                        alpha = alpha,
                        beta = beta,
                        gamma = gamma,
                    )
                    if (bleController.sendOrient(frame)) {
                        sent++
                    }
                    return
                }

                val msg = JSONObject()
                    .put("v", 0)
                    .put("type", "orient")
                    .put("seq", ++seqOrient)
                    .put("t", r3(tMs))
                    .put("alpha", r3(alpha))
                    .put("beta", r3(beta))
                    .put("gamma", r3(gamma))
                sendControl(msg)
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
        val modeTag = if (mode == TransportMode.BLE) "BLE" else "Wi-Fi"
        tvReadout.text = String.format(
            Locale.US,
            "acc   %7.2f %7.2f %7.2f m/s²\n" +
                "rotα  %7.1f  β %7.1f  γ %7.1f °/s\n" +
                "orient %7.1f %7.1f %7.1f °\n" +
                "[%s] 采样率 %d Hz · RTT %s ms · 已发 %d",
            a[0], a[1], a[2],
            alpha, beta, gamma,
            o[0], o[1], o[2],
            modeTag, rate, rttText, sent
        )
    }

    // ------------------------------------------------------------------ 小工具
    private fun nowMs(): Double = (SystemClock.elapsedRealtime() - startElapsed).toDouble()

    private fun r3(v: Double): Double = Math.round(v * 1000.0) / 1000.0
}
