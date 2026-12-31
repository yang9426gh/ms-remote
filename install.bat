@echo off
chcp 65001 > nul
rem ============================================================
rem  MS Remote 설치 v1.1 (자동 권한 상승 + 포터블 Node 번들)
rem ============================================================

rem --- 관리자 권한 자동 상승 (self-elevate) ---
net session > nul 2>&1
if %errorlevel% neq 0 (
    echo 관리자 권한으로 재실행합니다...
    powershell -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"

echo ============================================
echo  MS Remote 설치 v1.1
echo ============================================

rem --- 0. 파일 무결성 (public/index.html) ---
if not exist "%~dp0public\index.html" (
    echo [오류] public\index.html 이 없습니다. zip을 그대로 푼 폴더에서 실행하세요.
    pause
    exit /b 1
)
echo [OK] 파일 무결성 확인

rem --- 1. Node 결정: 번들 node.exe 우선, 없으면 시스템 node ---
set NODE_CMD=%~dp0node.exe
if exist "%NODE_CMD%" (
    echo [OK] 번들 Node 사용: %NODE_CMD%
    "%NODE_CMD%" --version
) else (
    where node > nul 2>&1
    if %errorlevel% neq 0 (
        echo [오류] Node.js가 없습니다. https://nodejs.org 에서 LTS 설치 후 다시 실행하세요.
        start https://nodejs.org
        pause
        exit /b 1
    )
    set NODE_CMD=node
    echo [OK] 시스템 Node 사용
    node --version
)

rem --- 2. 설치 위치 C:\ms-remote (robocopy 깊은 복사) ---
if not exist C:\ms-remote mkdir C:\ms-remote
robocopy "%~dp0" "C:\ms-remote" server.js doctor.js config.json vcaSpill.json node.exe README.txt /njh /njs /ndl /nc > nul
robocopy "%~dp0public" "C:\ms-remote\public" /e /njh /njs /ndl /nc > nul
if not exist "C:\ms-remote\public\index.html" (
    echo [오류] public\index.html 복사 실패 — 수동으로 확인하세요.
    pause
    exit /b 1
)
echo [OK] 복사 완료: C:\ms-remote

rem --- 3. 방화벽 (8800 인바운드 — 폰 접속용) ---
netsh advfirewall firewall delete rule name="MS Remote" > nul 2>&1
netsh advfirewall firewall add rule name="MS Remote" dir=in action=allow protocol=TCP localport=8800 > nul
echo [OK] 방화벽 규칙 추가

rem --- 4. 로그온 자동 시작 (schtasks, 백그라운드) ---
schtasks /delete /tn MSRemote /f > nul 2>&1
schtasks /create /tn MSRemote /sc onlogon /tr "\"%NODE_CMD%\" C:\ms-remote\server.js" /rl highest /f > nul
echo [OK] 자동 시작 등록 (로그온 시 백그라운드)

rem --- 5. 기존 프로세스 정리 후 즉시 실행 ---
taskkill /f /im node.exe > nul 2>&1
cd /d C:\ms-remote
start /min cmd /c "\"%NODE_CMD%\" server.js > ms-remote.log 2>&1"
timeout /t 3 > nul

rem --- 6. 진단 (doctor) — 문제가 있으면 원인+해결을 화면에 표시 ---
echo.
echo ============================================
echo  진단 실행 (doctor)
echo ============================================
"%NODE_CMD%" doctor.js
echo.
echo 진단에 [NG]가 없으면 설치 완료입니다.
echo 접속: http://127.0.0.1:8800/mix/1  (폰: http://이 PC의 IP:8800/mix/1)
echo [NG] 항목의 "해결" 지시를 따른 후 이 창을 닫으면 됩니다. MS가 재시작되면 자동 반영됩니다.
pause
