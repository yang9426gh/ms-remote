MS Remote — Mixing Station 웹 리모트 (Windows 설치 패키지 v1.1)
============================================================
v1.1 변경: 포터블 node.exe 번들(Node 미설치 PC 즉시 동작), zip 평탄화,
doctor 진단 도구 설치 후 자동 실행, 설치 실패 원인별 한국어 해결 지시

## 설치 (요약)
1. install.bat 우클릭 → 관리자 권한으로 실행 (또는 더블클릭 — UAC 승인)
2. 진단(doctor) 결과에서 [NG] 항목의 지시를 따름
3. 접속: http://127.0.0.1:8800/mix/1  (폰: http://이 PC IP:8800/mix/1)

## 0단계 (사전 요건) — 반드시 확인
1. Mixing Station Desktop 설치 + 실행
2. MS 설정(Settings)에서:
   - REST API: 활성화, 포트 8080
   - OSC: 활성화, 포트 3000   ← 여기 꺼져 있으면 화면에 노란 경고 배너가 뜹니다
3. MS에서 콘솔 연결 (연결 안 되면 화면에 빨간 배너)

## 진단 도구 (doctor.js)
설치 마지막에 자동 실행되며, 수동 실행도 가능:
  cd C:\ms-remote
  node.exe doctor.js
검사 항목: Node 버전 / server+public 파일 / MS REST(8080) / MS 콘솔 연결상태 /
OSC(3000) 응답 / 웹서버(8800) / Windows 방화벽 규칙.
[NG] 항목마다 원인과 해결 지시가 한국어로 표시됩니다.

## 조작법
- 페이더: 탭 점프 + 드래그 (드래그 중 실시간 콘솔 반영, 최소 120ms 간격)
- 더블탭: 0dB 스냅
- ON 버튼: 초록=송출, 회색=뮤트
- Hide 모드(우상단 Hide): 페이더 잠금 + 숨길 채널 선택(✕/+) → Done
  (Hide All / Show All 버튼 동시 표시, 설정은 믹스별 저장)
- 8채널 고정 페이지: ◀ ▶ 버튼 또는 좌우 스와이프
- 좌상단: Mix 번호 + 믹스 이름 (MS에서 설정한 이름 실시간 반영)

## 설정 (config.json)
- "port": 웹 서버 포트 (기본 8800)
- "msOsc": MS OSC 주소 (같은 PC면 127.0.0.1:3000 유지)
- "pollMs": 값 폴링 주기 (기본 400)
- "hiddenChannels": 전체 믹스 공통 숨김 채널
- "minDb"/"maxDb": 페이더 범위 (-60 ~ +10)

## 제거
schtasks /delete /tn MSRemote /f
netsh advfirewall firewall delete rule name="MS Remote"
rmdir /s /q C:\ms-remote
