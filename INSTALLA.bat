@echo off
chcp 65001 >nul
title Studio Video - Installazione
cd /d "%~dp0"
if not exist strumenti mkdir strumenti
if exist strumenti\uv.exe goto pronto
echo Scarico il programma di installazione...
powershell -NoProfile -ExecutionPolicy Bypass -File app\prepara.ps1
if errorlevel 1 goto errore
:pronto
set "UV_PYTHON_INSTALL_DIR=%~dp0strumenti\python"
set "UV_CACHE_DIR=%~dp0strumenti\cache"
if exist .venv\Scripts\python.exe goto installa
strumenti\uv.exe venv --python 3.12 .venv
if errorlevel 1 goto errore
:installa
.venv\Scripts\python.exe app\installa.py
if errorlevel 1 goto errore
echo.
echo TUTTO PRONTO. Ora fai doppio clic su AVVIA.bat
pause
exit /b 0
:errore
echo.
echo Qualcosa non ha funzionato. Fai una foto a questa finestra e mandala nella chat.
echo Puoi anche riaprire INSTALLA.bat: riparte da dove si era fermato.
pause
exit /b 1
