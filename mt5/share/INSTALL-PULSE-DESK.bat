@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

title Pulse Desk — one-click install (Exness MT5)
color 0A

echo.
echo  ============================================================
echo   PULSE DESK — INSTALL ALL (MT5 EA + Excel accounts)
echo  ============================================================
echo.
echo  This copies Expert Advisor files into your Exness MT5
echo  data folder and prepares the accounts Excel / CSV.
echo.
echo  Do NOT put passwords in the Excel file.
echo.

REM ---- Source folders (this pack) ----
set "SRC=%~dp0"
set "SRC_EXPERTS=%SRC%MQL5\Experts\PulseDesk"
set "SRC_INCLUDE=%SRC%MQL5\Include\PulseDesk"
set "SRC_CSV=%SRC%MQL5\Files\PulseDesk_Accounts.csv"
if not exist "%SRC_CSV%" set "SRC_CSV=%SRC%PulseDesk_Accounts.csv"
set "SRC_XLSX=%SRC%PulseDesk_Accounts.xlsx"

if not exist "%SRC_EXPERTS%\PulseDesk.mq5" (
  echo [ERROR] PulseDesk.mq5 not found next to this bat.
  echo Put INSTALL-PULSE-DESK.bat inside the PulseDesk-FINAL folder.
  echo.
  pause
  exit /b 1
)

REM ---- Find MetaTrader 5 terminal data folders ----
set "MQ_ROOT=%APPDATA%\MetaQuotes\Terminal"
if not exist "%MQ_ROOT%" (
  echo [ERROR] No MetaQuotes Terminal folder found:
  echo   %MQ_ROOT%
  echo.
  echo Install Exness MetaTrader 5, open it once, then run this again.
  echo Or press M to enter the data folder path manually.
  echo.
  choice /C YM /N /M "Y = quit, M = enter path manually: "
  if errorlevel 2 goto :manual_path
  exit /b 1
)

echo  Scanning MT5 terminals in:
echo   %MQ_ROOT%
echo.

set /a COUNT=0
for /d %%D in ("%MQ_ROOT%\*") do (
  if exist "%%D\MQL5" (
    set /a COUNT+=1
    set "TERM[!COUNT!]=%%D"
    echo   [!COUNT!] %%~nxD
    if exist "%%D\origin.txt" (
      for /f "usebackq delims=" %%O in ("%%D\origin.txt") do echo       %%O
    )
  )
)

if %COUNT%==0 (
  echo [ERROR] Found MetaQuotes folder but no MQL5 terminals.
  echo Open Exness MT5 once, then run this again.
  echo.
  choice /C YM /N /M "Y = quit, M = enter path manually: "
  if errorlevel 2 goto :manual_path
  exit /b 1
)

echo.
echo   [A] Install into ALL terminals listed above
echo   [M] Enter MT5 data folder path manually
echo.
set /p PICK=Choose number / A / M: 

if /i "%PICK%"=="M" goto :manual_path
if /i "%PICK%"=="A" goto :install_all

REM validate number
set "TARGET="
for /l %%I in (1,1,%COUNT%) do (
  if "%PICK%"=="%%I" set "TARGET=!TERM[%%I]!"
)
if not defined TARGET (
  echo [ERROR] Invalid choice.
  pause
  exit /b 1
)
call :do_install "%TARGET%"
goto :after_copy

:install_all
for /l %%I in (1,1,%COUNT%) do (
  call :do_install "!TERM[%%I]!"
)
goto :after_copy

:manual_path
echo.
echo In Exness MT5: File → Open Data Folder
echo Then paste that full path here (folder that contains MQL5).
echo.
set /p TARGET=MT5 data folder: 
set "TARGET=%TARGET:"=%"
if not exist "%TARGET%\MQL5" (
  echo [ERROR] No MQL5 folder inside: %TARGET%
  pause
  exit /b 1
)
call :do_install "%TARGET%"
goto :after_copy

:do_install
set "DEST=%~1"
echo.
echo  ---- Installing into ----
echo  %DEST%
mkdir "%DEST%\MQL5\Experts\PulseDesk" 2>nul
mkdir "%DEST%\MQL5\Include\PulseDesk" 2>nul
mkdir "%DEST%\MQL5\Files" 2>nul

xcopy /E /I /Y "%SRC_EXPERTS%\*" "%DEST%\MQL5\Experts\PulseDesk\" >nul
xcopy /E /I /Y "%SRC_INCLUDE%\*" "%DEST%\MQL5\Include\PulseDesk\" >nul
copy /Y "%SRC_CSV%" "%DEST%\MQL5\Files\PulseDesk_Accounts.csv" >nul

if exist "%SRC_XLSX%" (
  copy /Y "%SRC_XLSX%" "%DEST%\MQL5\Files\PulseDesk_Accounts.xlsx" >nul
)

if not exist "%DEST%\MQL5\Experts\PulseDesk\PulseDesk.mq5" (
  echo [ERROR] Copy failed for Experts.
  exit /b 1
)
echo  [OK] Experts + Include + Accounts CSV copied.
exit /b 0

:after_copy
REM ---- Also keep Excel on Desktop for easy editing ----
set "DESK=%USERPROFILE%\Desktop"
if exist "%SRC_XLSX%" (
  copy /Y "%SRC_XLSX%" "%DESK%\PulseDesk_Accounts.xlsx" >nul 2>&1
  copy /Y "%SRC_CSV%" "%DESK%\PulseDesk_Accounts.csv" >nul 2>&1
  echo.
  echo  [OK] Excel also copied to Desktop:
  echo      %DESK%\PulseDesk_Accounts.xlsx
)

REM ---- Optional: D:\ copy for easy find ----
if exist "D:\" (
  mkdir "D:\PulseDesk" 2>nul
  copy /Y "%SRC_XLSX%" "D:\PulseDesk\PulseDesk_Accounts.xlsx" >nul 2>&1
  copy /Y "%SRC_CSV%" "D:\PulseDesk\PulseDesk_Accounts.csv" >nul 2>&1
  if exist "%SRC%INSTALL_ON_LAPTOP.txt" copy /Y "%SRC%INSTALL_ON_LAPTOP.txt" "D:\PulseDesk\" >nul 2>&1
  echo  [OK] Also saved on D:\PulseDesk\
)

echo.
echo  ============================================================
echo   NEXT STEPS (required once)
echo  ============================================================
echo.
echo  1. Edit accounts:
echo       Desktop\PulseDesk_Accounts.xlsx
echo       - AccountLogin = your Exness MT5 login number
echo       - Balance / RiskPercent / Enabled=YES
echo       Save As → CSV UTF-8 → PulseDesk_Accounts.csv
echo       Then copy that CSV into MT5: MQL5\Files\
echo       (or re-run this bat after saving CSV next to it)
echo.
echo  2. In MT5 press F4 (MetaEditor) → open:
echo       MQL5\Experts\PulseDesk\PulseDesk.mq5
echo     Press F7 to Compile  →  must show 0 errors
echo.
echo  3. MT5 toolbar → enable Algo Trading
echo.
echo  4. Open chart and drag PulseDesk EA onto it:
echo       Gold Pulse      XAUUSD   M5
echo       BTC Thrust       BTCUSD   M15
echo       FX Rider         GBPUSD   H1
echo       Multi Breakout   XAUUSD   M15
echo.
echo  5. Inputs: Use accounts file = true
echo     For several Exness accounts: log each into its own MT5
echo     and run this install + EA on each terminal.
echo.
echo  Test on DEMO first.
echo  ============================================================
echo.

choice /C YN /N /M "Open Desktop Excel now? (Y/N): "
if errorlevel 2 goto :done
if exist "%DESK%\PulseDesk_Accounts.xlsx" start "" "%DESK%\PulseDesk_Accounts.xlsx"

:done
echo.
echo Install finished. You can close this window.
pause
endlocal
exit /b 0
