@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul 2>&1
title Studio Video - lascia aperta questa finestra
set "QUI=%~dp0"
if not exist "%QUI%app\server.py" goto zip
if not "%QUI:\AppData\Local\Temp\=%"=="%QUI%" goto zip
if /i "%QUI%"=="C:\StudioVideo\" goto posto_ok
if not "%QUI:OneDrive=%"=="%QUI%" goto sposta
if not "%QUI:\Downloads\=%"=="%QUI%" goto sposta
if not "%QUI:\Desktop\=%"=="%QUI%" goto sposta
if not "%QUI:\Program Files=%"=="%QUI%" goto sposta
if not "%QUI:~60,1%"=="" goto sposta
:posto_ok
cd /d "%QUI%"
if not exist app\server.py goto errore
set "UV_PYTHON_INSTALL_DIR=%QUI%strumenti\python"
set "UV_CACHE_DIR=%QUI%strumenti\cache"
set "UV_MANAGED_PYTHON=1"
set "UV_NO_CONFIG=1"
set "UV_PYTHON_INSTALL_BIN=0"
set "UV_PYTHON_INSTALL_REGISTRY=0"
set "UV_HTTP_TIMEOUT=300"
set "UV_HTTP_RETRIES=10"
set "PYTHONUTF8=1"
set "PYTHONNOUSERSITE=1"
set "PYTHONHOME="
set "PYTHONPATH="
if not exist creazioni mkdir creazioni
if not exist strumenti mkdir strumenti
:giro
fc /b app\requisiti-base.txt .venv\requisiti-base.txt >nul 2>&1
if errorlevel 1 goto prepara
.venv\Scripts\python.exe -c "import aiohttp" >nul 2>&1
if errorlevel 1 goto prepara
:accendi
.venv\Scripts\python.exe app\server.py
if %errorlevel%==42 goto riparti
if %errorlevel%==0 exit /b 0
goto errore
:prepara
echo.
echo   Preparo il programma: un paio di minuti, poi si apre da solo nel browser.
echo.
if exist strumenti\uv.exe goto uv_ok
powershell -NoProfile -ExecutionPolicy Bypass -File app\prepara.ps1
if errorlevel 1 goto errore
:uv_ok
if exist .venv\Scripts\python.exe .venv\Scripts\python.exe -c "pass" >nul 2>&1
if not errorlevel 1 if exist .venv\Scripts\python.exe goto pacchetti
strumenti\uv.exe venv --clear --python 3.12 .venv
if errorlevel 1 goto errore
:pacchetti
strumenti\uv.exe pip install --python .venv\Scripts\python.exe -r app\requisiti-base.txt
if errorlevel 1 goto errore
copy /y app\requisiti-base.txt .venv\requisiti-base.txt >nul
powershell -NoProfile -ExecutionPolicy Bypass -File app\collegamento.ps1 >nul 2>&1
goto accendi
:riparti
rem Questo file non puo' essere cambiato mentre e' in uso: l'aggiornamento lo lascia da parte e qui si scambia.
if exist strumenti\AVVIA.nuovo (copy /y strumenti\AVVIA.nuovo AVVIA.bat >nul & del strumenti\AVVIA.nuovo & "%QUI%AVVIA.bat")
goto giro
:errore
echo.
echo   Qualcosa non ha funzionato. Fai una foto a questa finestra e mandala nella chat.
echo   Poi riapri AVVIA: riparte da dove si era fermato.
echo.
pause
exit /b 1
:zip
echo.
echo   Prima estrai lo ZIP: tasto destro sul file scaricato, poi "Estrai tutto".
echo   Apri AVVIA dalla cartella che si crea.
echo.
pause
exit /b 1
:sposta
echo.
echo   Copio il programma in C:\StudioVideo, un posto piu' adatto...
robocopy "%QUI%." "C:\StudioVideo" /E /XD .git .venv strumenti /NFL /NDL /NJH /NJS >nul
if errorlevel 8 goto errore
endlocal
call "C:\StudioVideo\AVVIA.bat"
exit /b
