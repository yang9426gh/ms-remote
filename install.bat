@echo off
chcp 65001 > nul
echo ============================================
echo  MS Remote 설치 (Mixing Station 웹 리모트)
echo ============================================

rem 관리자 권한 확인
net session > nul 2>&1
if %errorlevel% neq 0 (
    echo [오류] 관리자 권한으로 실행해주세요 (우클릭 - 관리자 권한으로 실행)
    pause
    exit /b 1
)

rem Node.js 확인
where node > nul 2>&1
if %errorlevel% neq 0 (
    echo [오류] Node.js가 설치되어 있지 않습니다.
    echo        https://nodejs.org 에서 LTS 버전 설치 후 다시 실행하세요.
    echo        설치 후 이 창을 닫고 install.bat을 다시 실행하세요.
    start https://nodejs.org
    pause
    exit /b 1
)
echo [OK] Node.js: 
node --version

rem 파일 복사
if not exist C:\ms-remote mkdir C:\ms-remote
if not exist C:\ms-remote\public mkdir C:\ms-remote\public
copy /y "%~dp0server.js" C:\ms-remote\ > nul
copy /y "%~dp0public\index.html" C:\ms-remote\public\ > nul
if exist "%~dp0config.json" copy /y "%~dp0config.json" C:\ms-remote\ > nul
if exist "%~dp0vcaSpill.json" copy /y "%~dp0vcaSpill.json" C:\ms-remote\ > nul
echo [OK] 파일 복사 완료: C:\ms-remote

rem 방화벽 규칙 (폰 접속용 8800)
netsh advfirewall firewall delete rule name="MS Remote" > nul 2>&1
netsh advfirewall firewall add rule name="MS Remote" dir=in action=allow protocol=TCP localport=8800 > nul
echo [OK] 방화벽 규칙 추가 (TCP 8800 인바운드)

rem 로그인 시 자동 시작 작업 등록
schtasks /delete /tn MSRemote /f > nul 2>&1
schtasks /create /tn MSRemote /sc onlogon /tr "cmd /c cd /d C:\ms-remote && start /min node server.js" /rl highest /f > nul
echo [OK] 자동 시작 작업 등록 (로그온 시 백그라운드 실행)

rem 지금 바로 실행
cd /d C:\ms-remote
start /min cmd /c "node server.js > ms-remote.log 2>&1"
timeout /t 3 > nul
echo.
echo ============================================
echo  설치 완료!
echo  브라우저에서 접속: http://127.0.0.1:8800/mix/1
echo  (폰에서는 http://<이 컴퓨터 IP>:8800/mix/1)
echo.
echo  사전 요건: Mixing Station Desktop 실행 중 +
echo  설정에서 REST API(8080) / OSC(3000) 활성화
echo ============================================
pause
