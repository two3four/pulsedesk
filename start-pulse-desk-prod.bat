@echo off
setlocal EnableExtensions
cd /d "%~dp0"

title Pulse Desk ^(production^)
echo.
echo  ========================================
echo   PULSE DESK - production mode
echo  ========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not on PATH.
  pause
  exit /b 1
)

if not exist "package.json" (
  echo [ERROR] package.json not found. Put this .bat in the Pulse Desk project folder.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo Building...
call npm run build
if errorlevel 1 (
  echo [ERROR] Build failed.
  pause
  exit /b 1
)

set PORT=4317
set HOST=127.0.0.1

echo Starting on http://%HOST%:%PORT%
echo Keep this window open. Press Ctrl+C to stop.
echo.

start "" "http://%HOST%:%PORT%/"
call npm run start -- -H %HOST% -p %PORT%

echo.
echo Pulse Desk stopped.
pause
endlocal
