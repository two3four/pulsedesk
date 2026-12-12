@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

title Pulse Desk — install + start (local MT5, no API)
color 0B

echo.
echo  ============================================================
echo   PULSE DESK — ONE CLICK INSTALL + DASHBOARD
echo   Local Exness MT5 bridge  ^|  NO MetaAPI / NO cloud API
echo  ============================================================
echo.

REM ---------- Helpers ----------
set "PORT=4317"
set "HOST=127.0.0.1"
set "BRIDGE_PORT=8765"
set "BRIDGE_URL=http://127.0.0.1:%BRIDGE_PORT%"
set "DASH_URL=http://%HOST%:%PORT%/"

REM Refresh PATH for newly installed tools in this same window
call :refresh_path

REM ---------- Node.js ----------
where node >nul 2>&1
if errorlevel 1 (
  echo [..] Node.js missing — installing LTS via winget...
  where winget >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] winget not found. Install Node 20+ from https://nodejs.org then re-run.
    start "" "https://nodejs.org/en/download"
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  call :refresh_path
  where node >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] Node still not on PATH. Close this window, open a NEW cmd, run this bat again.
    pause
    exit /b 1
  )
)
for /f "delims=" %%V in ('node -v') do echo [OK] Node %%V

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm missing. Reinstall Node.js with npm included.
  pause
  exit /b 1
)

REM ---------- Python ----------
set "PY="
where py >nul 2>&1 && set "PY=py -3"
if not defined PY (
  where python >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo [..] Python missing — installing via winget...
  where winget >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] Install Python 3.11+ from https://www.python.org/downloads/
    start "" "https://www.python.org/downloads/"
    pause
    exit /b 1
  )
  winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
  call :refresh_path
  where py >nul 2>&1 && set "PY=py -3"
  if not defined PY where python >nul 2>&1 && set "PY=python"
  if not defined PY (
    echo [ERROR] Python still not on PATH. Open a NEW cmd and re-run this bat.
    pause
    exit /b 1
  )
)
echo [OK] Python ready ^(%PY%^)

REM ---------- Project files ----------
if not exist "package.json" (
  echo [ERROR] package.json not found. Keep this bat in the Pulse Desk folder.
  pause
  exit /b 1
)
if not exist "bridge\mt5_bridge.py" (
  echo [ERROR] bridge\mt5_bridge.py missing.
  pause
  exit /b 1
)

REM ---------- npm deps ----------
if not exist "node_modules\" (
  echo [..] npm install ^(first run^)...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
) else (
  echo [OK] node_modules present
)

REM ---------- Python MT5 package ----------
echo [..] Installing MetaTrader5 Python package...
%PY% -m pip install --upgrade pip >nul 2>&1
%PY% -m pip install -r bridge\requirements.txt
if errorlevel 1 (
  echo [WARN] pip install MetaTrader5 failed — live connect needs it on Windows.
)

REM ---------- Exness MT5 terminal ----------
set "MT5_FOUND="
if exist "%ProgramFiles%\Exness MetaTrader 5\terminal64.exe" set "MT5_FOUND=1"
if exist "%ProgramFiles%\MetaTrader 5 EXNESS\terminal64.exe" set "MT5_FOUND=1"
if exist "%ProgramFiles%\MetaTrader 5\terminal64.exe" set "MT5_FOUND=1"
if exist "%LOCALAPPDATA%\Programs\Exness MetaTrader 5\terminal64.exe" set "MT5_FOUND=1"

if not defined MT5_FOUND (
  echo.
  echo [!] Exness MetaTrader 5 not found on this PC.
  echo     Opening Exness MT5 download page...
  echo     Install MT5, log into your demo/real account once, then come back.
  start "" "https://www.exness.com/mt5/"
  echo.
  choice /C YN /N /M "Press Y after MT5 is installed (or N to continue in paper mode): "
  if errorlevel 2 goto :start_services
)

echo [OK] Exness / MetaTrader 5 detected ^(or continuing^)

:start_services
REM Local bridge shared secret (dashboard + bridge only; never commit)
if not exist ".pulse-bridge-secret" (
  echo [..] Creating local bridge secret...
  powershell -NoProfile -Command "[Convert]::ToBase64String((New-Object byte[] 32 | ForEach-Object -Begin { $b = New-Object byte[] 32; (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b); $b } -Process {} -End { $b }))" > ".pulse-bridge-secret" 2>nul
  if not exist ".pulse-bridge-secret" (
    powershell -NoProfile -Command "$b=New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [IO.File]::WriteAllText('.pulse-bridge-secret',[Convert]::ToBase64String($b))"
  )
)
set /p PULSE_MT5_BRIDGE_SECRET=<.pulse-bridge-secret
set "PULSE_MT5_BRIDGE_SECRET=%PULSE_MT5_BRIDGE_SECRET: =%"

REM Stop stale listeners on our ports ^(best effort^)
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%BRIDGE_PORT% " ^| findstr LISTENING') do (
  echo [..] Stopping old bridge PID %%P
  taskkill /F /PID %%P >nul 2>&1
)
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%PORT% " ^| findstr LISTENING') do (
  echo [..] Stopping old dashboard PID %%P
  taskkill /F /PID %%P >nul 2>&1
)

echo.
echo [..] Starting local MT5 bridge on %BRIDGE_URL%
start "Pulse MT5 Bridge" /MIN cmd /c "cd /d ""%~dp0"" && set PULSE_MT5_BRIDGE_SECRET=%PULSE_MT5_BRIDGE_SECRET% && set PULSE_MT5_BRIDGE_PORT=%BRIDGE_PORT% && %PY% bridge\mt5_bridge.py || (echo Bridge crashed & pause)"

timeout /t 2 /nobreak >nul

echo [..] Starting dashboard on %DASH_URL%
set "PULSE_MT5_BRIDGE_URL=%BRIDGE_URL%"
start "" "%DASH_URL%"
echo.
echo  ============================================================
echo   Dashboard:  %DASH_URL%
echo   Bridge:     %BRIDGE_URL%/health
echo.
echo   In the dashboard:
echo     1. Connect Demo or Real with MT5 login + password + server
echo     2. Add more accounts the same way
echo     3. For 2+ live logins at once, use portable MT5 copies
echo        and pick each terminal in the form
echo.
echo   Keep BOTH windows open while trading.
echo   This uses LOCAL MT5 only — no MetaAPI token needed.
echo  ============================================================
echo.

call npm run dev -- -H %HOST% -p %PORT%

echo.
echo Pulse Desk stopped.
pause
endlocal
exit /b 0

:refresh_path
set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%ProgramFiles%\Python312;%ProgramFiles%\Python312\Scripts;%PATH%"
exit /b 0
