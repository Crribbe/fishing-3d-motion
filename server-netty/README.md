# server-netty · Netty 联机层

本目录保留为「Netty 服务端」的入口说明。实际代码在主工程内，随 Spring Boot 一起打包启动：

```
src/main/java/com/tideharbor/fishing/netty/
  NettyPkServer.java    Netty 服务（默认端口 9001），HTTP 升级 + WebSocket 帧
  PkFrameHandler.java   AUTH / PK_ROOM_* / PING 指令处理
  NettySessions.java    playerId → Channel 注册表，供 PK 下行路由
```

## 为什么放在同一个 jar

- 单人钓鱼仍走 Tomcat 的 Spring WebSocket（稳定）
- PK 房间/匹配/同步走 Netty（独立端口 9001）
- 演示时只需启动一个进程：`java -jar target/tide-harbor-0.1.0.jar`

## 协议

客户端连 `ws://<host>:9001/ws`，首帧发送 `{"type":"AUTH","token":"<登录 token>"}`，
之后按 `docs/PROTOCOL-PK.md` 收发 JSON 帧。

## 端口

| 端口 | 用途 |
| ---- | ---- |
| 8080 | 游戏 HTTP + 单人 WS |
| 8443 | 体感手柄接收端（controller） |
| 9001 | Netty PK 对战 |
