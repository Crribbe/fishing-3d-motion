@echo off
setlocal
rem ============================================================
rem 潮汐渔港 · 一键启动演示（PC 端）
rem   1) 控制器接收服务 8443（--no-ssl：ws:// 演示模式，手机 App / WebView 都免装证书）
rem   2) 游戏后端 8080（Java + MySQL）
rem   3) 打开 PC 大屏浏览器的游戏页面（?controller= 自动连体感手柄）
rem
rem 如需 BLE 模式：把下面 server.py 的 --no-ssl 改成 "--no-ssl --ble"，
rem 手机 App 顶部选「蓝牙 (BLE)」点「开启 BLE 广播」即可（PC 需有可用蓝牙适配器）。
rem ============================================================
cd /d "%~dp0.."
set "ROOT=%CD%"
if not exist "target\tide-harbor-0.1.0.jar" (
  echo [错误] 未找到 target\tide-harbor-0.1.0.jar，请先运行 scripts\build.cmd 构建游戏。
  pause
  exit /b 1
)
set "CTRL_DIR=%ROOT%\controller\pc-receiver-demo"
set "CTRL_PY=%CTRL_DIR%\.venv\Scripts\python.exe"
if not exist "%CTRL_PY%" set "CTRL_PY=python"
set "ML_ARG="
if exist "%CTRL_DIR%\ml\models_app_cnn\meta.json" set "ML_ARG=--ml-model ml/models_app_cnn"

echo [1/3] 启动控制器接收服务（端口 8443，ws:// 演示模式）...
start "TideHarbor Controller 8443" /D "%CTRL_DIR%" "%CTRL_PY%" server.py --no-ssl %ML_ARG%

echo [2/3] 启动游戏后端（端口 8080，需要本机 MySQL 已启动）...
start "TideHarbor Game 8080" /D "%ROOT%" java -jar target\tide-harbor-0.1.0.jar

echo [3/3] 等待服务就绪后打开 PC 浏览器（大屏展示用）...
timeout /t 6 /nobreak >nul
start "" "http://localhost:8080/?controller=ws://localhost:8443/ws"

echo.
echo 已启动：
echo   PC 大屏游戏：http://localhost:8080/?controller=ws://localhost:8443/ws
echo   Netty PK 端口：9001（游戏进程内自动启动）
echo   管理端：http://localhost:8080/admin.html    运营端：http://localhost:8080/ops.html
echo   管理员：先用游戏账号登录，再设置 FISHING_ADMIN_USERNAME=该用户名 重启，或执行：
echo            UPDATE users SET role='ADMIN' WHERE username='你的用户名';
echo   手机 App Wi-Fi 地址：ws://^<PC 局域网 IP^>:8443/ws?role=phone
echo   手机 App 点「进入游戏画面（体感展示）」会自动推导游戏地址，无需手填
echo.
echo 手机与 PC 需在同一 Wi-Fi 局域网；Windows 防火墙需放行 8080 / 8443。
echo 关闭：直接关闭弹出的两个黑色窗口即可。
echo.
pause
