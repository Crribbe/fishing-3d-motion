@echo off
setlocal
cd /d "%~dp0.."
echo [1/2] Building web frontend and Spring Boot JAR...
call scripts\build.cmd
if errorlevel 1 exit /b 1
echo [2/2] Packaging Windows EXE with bundled Java runtime...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\packaging\windows\build-exe.ps1"
if errorlevel 1 exit /b 1
echo.
echo Windows EXE ready: release\TideHarbor\TideHarbor.exe
echo Share this ZIP:  release\TideHarbor-Windows-x64.zip
echo MySQL 8 must be running (same prerequisite as the JAR).
