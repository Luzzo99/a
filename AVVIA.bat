@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul 2>&1
title Studio Video - lascia aperta questa finestra
set "QUI=%~dp0"
if not exist "%QUI%app\server.py" goto zip
if not "%QUI:\AppData\Local\Temp\=%"=="%QUI%" goto zip
if /i "%QUI%"=="C:\StudioVideo\" goto posto_ok
if not "%QUI:\Users\=%"=="%QUI%" goto sposta
if not "%QUI:OneDrive=%"=="%QUI%" goto sposta
if not "%QUI:Dropbox=%"=="%QUI%" goto sposta
if not "%QUI:Drive\=%"=="%QUI%" goto sposta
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
rem Python e i suoi pacchetti ci sono (anche ffmpeg: a volte lo toglie l'antivirus), e sono proprio quelli di questa versione?
rem Si guarda se e' diverso da zero: quando manca un pezzo di Windows il numero e' negativo e "if errorlevel 1" non lo vede.
.venv\Scripts\python.exe -c "import sys,aiohttp,PIL.Image,psutil,segno,truststore,imageio_ffmpeg as f; f.get_ffmpeg_exe(); sys.exit(open('app/requisiti-base.txt').read()!=open('.venv/requisiti-base.txt').read())" >nul 2>&1
if not %errorlevel%==0 goto prepara
:accendi
echo.
echo   Un momento, si sta aprendo...
.venv\Scripts\python.exe app\server.py
if %errorlevel%==42 goto riparti
if %errorlevel%==0 exit /b 0
goto errore
:prepara
echo.
echo   Preparo il programma: un paio di minuti, poi si apre da solo nel browser.
echo   Le scritte in inglese qui sotto sono normali.
echo   Non cliccare dentro questa finestra: si ferma. Se succede, premi Invio.
echo.
strumenti\uv.exe --version >nul 2>&1
if not errorlevel 1 goto uv_ok
powershell -NoProfile -ExecutionPolicy Bypass -File app\prepara.ps1
if errorlevel 1 goto errore
:uv_ok
if exist .venv\Scripts\python.exe .venv\Scripts\python.exe -c "pass" >nul 2>&1
if %errorlevel%==0 if exist .venv\Scripts\python.exe goto pacchetti
rem Il motore stava nel .venv che adesso si rifa' vuoto: si toglie il segno che dice che c'e' gia'.
if exist motore\componenti.json del motore\componenti.json
strumenti\uv.exe venv --quiet --clear --python 3.12 .venv
if errorlevel 1 goto errore
:pacchetti
rem --reinstall: se l'altra volta la finestra e' stata chiusa a meta' copia, un pezzo rimasto incompleto si rifa'.
rem --no-cache: quello che l'antivirus ha tolto manca anche nella copia tenuta da uv, quindi si scarica di nuovo.
strumenti\uv.exe pip install --reinstall --no-cache --python .venv\Scripts\python.exe -r app\requisiti-base.txt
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
echo   Qualcosa non ha funzionato. Riapri AVVIA: riparte da dove si era fermato.
echo   Se succede di nuovo, fai una foto a questa finestra e mandala nella chat.
reg query HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy /v VerifiedAndReputablePolicyState 2>nul | find "0x1" >nul
if errorlevel 1 goto fermo
echo.
echo   Su questo PC e' acceso il "Controllo intelligente delle app" di Windows, che a volte blocca i programmi
echo   come questo. Non spegnerlo da solo: manda prima la foto di questa finestra nella chat.
:fermo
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
rem Se li' c'e' gia' una versione piu' nuova di questa non va coperta.
set MIA=0
set SUA=0
for /f "usebackq tokens=1-3 delims=." %%a in ("%QUI%app\versione.txt") do set /a MIA=%%a*10000+%%b*100+%%c
if exist C:\StudioVideo\AVVIA.bat for /f "tokens=1-3 delims=." %%a in (C:\StudioVideo\app\versione.txt) do set /a SUA=%%a*10000+%%b*100+%%c
if %SUA% GTR %MIA% goto casa
rem Windows non lascia scrivere su un programma in uso: se python.exe non si apre, la versione di prima e' ancora aperta.
set LIBERO=si
if %SUA% LSS %MIA% if exist C:\StudioVideo\.venv\Scripts\python.exe (
  set LIBERO=
  (>>C:\StudioVideo\.venv\Scripts\python.exe set LIBERO=si) 2>nul
)
if not defined LIBERO goto aperto
echo.
echo   Copio il programma in C:\StudioVideo, un posto piu' adatto...
xcopy "%QUI%app" "C:\StudioVideo\app\" /E /I /Y /Q >nul
if errorlevel 1 goto errore
copy /y "%QUI%README.md" C:\StudioVideo\ >nul 2>&1
copy /y "%QUI%ISTRUZIONI.txt" C:\StudioVideo\ >nul 2>&1
copy /y "%QUI%AVVIA.bat" C:\StudioVideo\ >nul
if errorlevel 1 goto errore
:casa
endlocal
call C:\StudioVideo\AVVIA.bat
exit /b
:aperto
echo.
echo   Studio Video e' gia' aperto con la versione di prima.
echo   Chiudi l'altra finestra nera, poi riapri AVVIA da questa cartella.
echo.
pause
exit /b 1
