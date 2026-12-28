@echo off
chcp 65001 >nul
title TowerSim Studio v1.5
cd /d "%~dp0"
echo Starting TowerSim Studio v1.5 on http://127.0.0.1:8765/ ...
echo Press Ctrl+C in this window to stop the server.
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8765/"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" -Port 8765
pause
