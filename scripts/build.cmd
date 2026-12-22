@echo off
setlocal
cd /d "%~dp0..\frontend"
call pnpm install --frozen-lockfile
if errorlevel 1 exit /b 1
call pnpm build
if errorlevel 1 exit /b 1
cd ..
call mvn -B clean package
if errorlevel 1 exit /b 1
echo.
echo Build complete: target\tide-harbor-0.1.0.jar
echo Start it with scripts\run.cmd

