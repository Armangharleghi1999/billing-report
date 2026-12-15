@echo off
rem Double-click to rebuild the app image from scratch and restart it.
rem See restart-docker.ps1 for what it does. Pass -KeepCache for a faster rebuild.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart-docker.ps1" %*
echo.
pause
