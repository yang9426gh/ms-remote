# MS Remote

**Mixing Station Desktop**의 OSC/REST API를 경유해 콘솔 믹스 센드를 스마트폰 브라우저에서 조작하는 웹 리모트 브리지입니다.

- HD96 등 Mixing Station이 지원하는 콘솔에서 동작 (콘솔 종류 무관 — MS가 연결만 하면 됨)
- 믹스 버스별 전용 URL: `/mix/1` ~ `/mix/96` — IEM 사용자마다 자기 믹스만 조작
- 채널 8개 고정 페이지 + 스와이프/버튼 페이징
- 세로 페이더(탭 점프·드래그·더블탭 0dB 스냅), 뮤트 토글, 0dB 눈금
- VCA 탭: 그룹 탭 시 멤버 채널 spill
- 채널명/컬러 콘솔 실시간 동기화 (WebSocket/SSE)
- Hide 모드: 채널 숨김 (믹스별 저장, Hide All / Show All)
- 콘솔 연결 상태 배너 (MS `/app/state` 폴링 — 콘솔 종류 무관)

## 동작 구조

```
폰 브라우저 ──HTTP/SSE──> ms-remote 브리지 (Node.js, :8800) ──OSC/REST──> Mixing Station Desktop ──> 콘솔
```

브리지는 **Mixing Station에만 의존**합니다 — 어떤 콘솔이든 MS가 연결만 하면 됩니다.

## 설치 (Windows)

1. [Releases](../../releases)에서 `ms-remote-win.zip` 다운로드
2. Node.js LTS 설치 (https://nodejs.org)
3. `install.bat` **관리자 권한으로 실행** — `C:\ms-remote` 설치 + 방화벽 규칙 + 로그온 자동시작 등록
4. Mixing Station Desktop 실행 + 설정에서 REST API(8080), OSC(3000) 활성화 + 콘솔 연결
5. 접속: `http://<PC IP>:8800/mix/1`

## 설치 (Linux)

1. [Releases](../../releases)에서 `ms-remote-linux.zip` 다운로드
2. `install-linux.sh` 실행 (일반 사용자 권한 — systemd --user 서비스 등록, 부팅 자동 시작)
3. 접속: `http://<IP>:8800/mix/1`

Linux는 `server.js`를 node로 직접 실행해도 됩니다 (설정·포트는 `config.json`).

## 설정 (config.json)

| 키 | 설명 |
|---|---|
| `port` | 웹 서버 포트 (기본 8800) |
| `msOsc` | Mixing Station OSC 주소 (같은 PC면 `127.0.0.1:3000`) |
| `pollMs` | 값 폴링 주기 (기본 400ms) |
| `hiddenChannels` | 전체 믹스 공통 숨김 채널 배열 |
| `minDb` / `maxDb` | 페이더 범위 (기본 -60 ~ +10) |
| `vcaNames` | VCA 그룹 이름 (콘솔 이름 우선) |

## 파일

| 파일 | 설명 |
|---|---|
| `server.js` | 브리지 서버 (Node.js 내장 모듈만 사용) |
| `public/index.html` | 폰 UI |
| `config.json` | 설정 |
| `vcaSpill.json` | VCA 그룹 → 멤버 채널 매핑 (수동 편집, 15초 내 반영) |
| `hidden.json` | 믹스별 채널 숨김 상태 (앱이 자동 저장) |

## 요구사항 / 주의

- Mixing Station Desktop 실행 중 + REST(8080)·OSC(3000) API 활성화
- 브리지는 MS의 데이터를 그대로 중계합니다 — 콘솔이 꺼져 있으면 MS가 echo 기본값을 보여줄 수 있습니다
- 스마트폰은 브리지와 같은 네트워크(LAN)에 있어야 합니다
- 실수 방지를 위해: 페이더는 드래그/탭 점프, 더블탭은 0dB. Hide 모드에서는 페이더 잠금

## 라이선스

MIT

## 테스트용 시뮬레이터 (라이센스/콘솔 불필요)

실제 Mixing Station 라이센스나 콘솔 없이 브리지를 테스트하려면 내장 시뮬레이터를 실행하세요:

```
node tools/ms-sim.js
```

- REST :8080 (/console/information, /console/mixTargets, /app/state), OSC udp :3000 흉내
- 옵션: `--inputs 144 --mixes 16 --rest 8080 --osc 3000 --model WING-SIM --verbose`
- 브리지가 기본 설정으로 접속하면 즉시 테스트 가능 (페이더/온/이름/컬러 라운드트립 지원)
- 브리지의 MS REST 포트를 바꿔야 할 때는 config.json에 `"msRest": {"port": 18080}` 추가
