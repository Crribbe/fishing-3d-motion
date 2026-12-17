# 手机端体感手柄（HTTPS 网页 · 第一阶段）

`index.html` 是单文件页面（HTML + CSS + 原生 JS，无第三方依赖），由 PC 端服务在
`https://<PC-IP>:8443/phone` 提供。运行步骤见 [../../pc-receiver-demo/README.md](../../pc-receiver-demo/README.md)。

## 功能

- 请求传感器权限：iOS 13+ 在点击按钮的调用栈内调用 `DeviceMotionEvent.requestPermission()` / `DeviceOrientationEvent.requestPermission()`
- 监听 `devicemotion`（acc / accg / rot / interval）与 `deviceorientation`（alpha / beta / gamma），按 [protocol.md](../../../docs/hardware/protocol.md) v0.1 通过 WebSocket 发送
- 每秒 `ping` 测 RTT、每秒上报 `stats`（发送采样率、RTT、累计条数）
- 屏幕常亮：Screen Wake Lock API
- 非 HTTPS 时在页面顶部显示警告（浏览器不会派发传感器事件）
- 连接/停止状态、实时数值面板

## 浏览器兼容要点

| 平台 | 说明 |
| :--- | :--- |
| Android Chrome | 支持；无需显式权限弹窗；必须 HTTPS |
| iOS Safari | 支持；必须 HTTPS；必须点击后调 `requestPermission()` 授权「运动与方向访问」；不支持 Web Bluetooth |
