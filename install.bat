@echo off
rem ============================================================
rem  MS Remote install v1.1.2 (space-safe paths, ASCII-only)
rem ============================================================

net session > nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Please run as Administrator ^(right-click - Run as administrator^)
    pause
    exit /b 1
)

cd /d "%~dp0"

echo ============================================
echo  MS Remote install v1.1.2
echo ============================================

if not exist "%~dp0public\index.html" (
    echo [ERROR] public\index.html missing. Extract the NEW zip ^(contains doctor.js^) and re-run.
    echo You can check: the zip should contain doctor.js at the root. Size 33,402,717 bytes.
    pause
    exit /b 1
)
echo [OK] Files present

set NODE_CMD=%~dp0node.exe
if exist "%NODE_CMD%" (
    echo [OK] Using bundled node.exe
) else (
    where node > nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Node.js not found. Install LTS from https://nodejs.org then re-run.
        start https://nodejs.org
        pause
        exit /b 1
    )
    for /f "delims=" %%i in ('where node') do set NODE_CMD=%%i
    echo [OK] Using system node: %NODE_CMD%
)

if not exist C:\ms-remote mkdir C:\ms-remote
robocopy "%~dp0" "C:\ms-remote" server.js doctor.js config.json vcaSpill.json node.exe README.txt /njh /njs /ndl /nc > nul
robocopy "%~dp0public" "C:\ms-remote\public" /e /njh /njs /ndl /nc > nul
if not exist "C:\ms-remote\public\index.html" (
    echo [ERROR] Copy failed - public\index.html missing in C:\ms-remote\public
    pause
    exit /b 1
)
echo [OK] Copied to C:\ms-remote

rem Use space-free path C:\ms-remote\node.exe whenever bundled node exists
if exist "C:\ms-remote\node.exe" set NODE_CMD=C:\ms-remote\node.exe
echo [OK] Node: %NODE_CMD%

netsh advfirewall firewall delete rule name="MS Remote" > nul 2>&1
netsh advfirewall firewall add rule name="MS Remote" dir=in action=allow protocol=TCP localport=8800 > nul
echo [OK] Firewall rule added (TCP 8800 inbound)

schtasks /delete /tn MSRemote /f > nul 2>&1
schtasks /create /tn MSRemote /sc onlogon /tr "C:\ms-remote\node.exe C:\ms-remote\server.js" /rl highest /f > nul
echo [OK] Autostart task registered (MSRemote)

schtasks /end /tn MSRemote > nul 2>&1
cd /d C:\ms-remote
start /min cmd /c "C:\ms-remote\node.exe server.js > ms-remote.log 2>&1"
timeout /t 3 > nul

echo.
echo ============================================
echo  Diagnostics (doctor)
echo ============================================
if exist "C:\ms-remote\doctor.js" (
    "%NODE_CMD%" C:\ms-remote\doctor.js
) else (
    echo [WARN] doctor.js not in this package - skip. ^(Old zip? Re-download the release zip.^)
)
echo.
echo Server should be running. Check TCP 8800:
netstat -ano | findstr :8800 | findstr LISTEN
echo.
echo If LISTEN 8800 appears, open:
echo   http://127.0.0.1:8800/mix/1
echo   Phone: http://THIS-PC-IP:8800/mix/1
echo Mixing Station Desktop must be running with REST(8080) and OSC(3000) enabled.
pause

rem --- 7. System tray (MSTray task) ---
schtasks /delete /tn MSTray /f > nul 2>&1
schtasks /create /tn MSTray /sc onlogon /tr "powershell -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\ms-remote\tray.ps1" /f > nul
copy /y "%~dp0tray.ps1" C:\ms-remote\ > nul
schtasks /run /tn MSTray > nul 2>&1
echo [OK] System tray installed and started
