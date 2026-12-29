@echo off
chcp 65001 >nul
title Studio Video - lascia aperta questa finestra
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe goto manca
.venv\Scripts\python.exe app\server.py
pause
exit /b
:manca
echo Prima fai doppio clic su INSTALLA.bat
pause
