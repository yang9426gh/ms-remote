@echo off
rem ============================================================
rem  MS Remote install v1.1.1 (ASCII-only to avoid codepage issues)
rem ============================================================

net session > nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Please run as Administrator ^(right-click - Run as administrator^)
    pause
    exit /b 1
)

cd /d "%~dp0"

echo ============================================
echo  MS Remote install v1.1.1
echo ============================================

if not exist "%~dp0public\index.html" (
    echo [ERROR] public\index.html missing. Extract the zip first, then run install.bat again.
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
    set NODE_CMD=node
    echo [OK] Using system node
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

netsh advfirewall firewall delete rule name="MS Remote" > nul 2>&1
netsh advfirewall firewall add rule name="MS Remote" dir=in action=allow protocol=TCP localport=8800 > nul
echo [OK] Firewall rule added (TCP 8800 inbound)

schtasks /delete /tn MSRemote /f > nul 2>&1
schtasks /create /tn MSRemote /sc onlogon /tr "\"%NODE_CMD%\" C:\ms-remote\server.js" /rl highest /f > nul
echo [OK] Autostart task registered (MSRemote)

taskkill /f /im node.exe > nul 2>&1
cd /d C:\ms-remote
start /min cmd /c "\"%NODE_CMD%\" server.js > ms-remote.log 2>&1"
timeout /t 3 > nul

echo.
echo ============================================
echo  Diagnostics ^(doctor^)
echo ============================================
"%NODE_CMD%" doctor.js
echo.
echo If all checks show [OK], open:
echo   http://127.0.0.1:8800/mix/1
echo   Phone: http://THIS-PC-IP:8800/mix/1
echo If any [NG] remains, follow the FIX line shown above it.
echo Mixing Station Desktop must be running with REST(8080) and OSC(3000) enabled.
pause
