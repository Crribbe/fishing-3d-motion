@echo off
setlocal
cd /d "%~dp0.."
if not exist "target\tide-harbor-0.1.0.jar" (
  echo The game JAR is missing. Run scripts\build.cmd first.
  exit /b 1
)
java -jar "target\tide-harbor-0.1.0.jar"

