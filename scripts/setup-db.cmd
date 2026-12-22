@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-db.ps1" %*
exit /b %ERRORLEVEL%

