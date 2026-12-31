# 潮汐渔港 · 运行镜像
# 先在宿主机执行 `mvn -DskipTests package`（前端已由 build.cmd 构建进 jar）
FROM eclipse-temurin:21-jre

WORKDIR /app
COPY target/tide-harbor-0.1.0.jar /app/app.jar

ENV FISHING_PORT=8080 \
    FISHING_NETTY_PORT=9001 \
    TZ=Asia/Shanghai

EXPOSE 8080 9001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
    CMD wget -q -O - http://127.0.0.1:8080/api/health | grep -q '"status":"ok"' || exit 1

ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app/app.jar"]
