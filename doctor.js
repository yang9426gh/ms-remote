#!/usr/bin/env node
/* MS Remote 진단 도구 — server.js와 같은 폴더에 두고 실행: node doctor.js
 * 검사 순서: Node → server 파일 → MS REST(8080) → MS app/state → OSC(3000 UDP) →
 *            8800 리스닝 → 방화벽(Windows) → public/index.html
 * 각 항목별 원인 + 해결 지시를 한국어로 출력.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const dgram = require('dgram');
const net = require('net');
const { execSync } = require('child_process');

const CFG_FILE = path.join(__dirname, 'config.json');
let CFG = {};
try { CFG = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch (e) {}
const OSC_PORT = (CFG.msOsc && CFG.msOsc.port) || 3000;
const OSC_HOST = (CFG.msOsc && CFG.msOsc.host) || '127.0.0.1';
const REST_PORT = 8080;
const WEB_PORT = CFG.port || 8800;
const IS_WIN = process.platform === 'win32';

const results = [];
function report(name, ok, detail, fix) {
  results.push({ name, ok, detail, fix });
  const mark = ok === null ? '[?] ' : (ok ? '[OK] ' : '[NG] ');
  console.log('');
  console.log(mark + name);
  if (detail) console.log('     - ' + detail);
  if (!ok && fix) console.log('     >>> 해결: ' + fix);
}

function encodeOSC(addr) {
  const pad = (b) => { const p = Buffer.alloc((4 - (b.length % 4)) % 4); return Buffer.concat([b, p]); };
  return Buffer.concat([pad(Buffer.from(addr + '\0')), pad(Buffer.from(',\0'))]);
}

async function checkNode() {
  const v = process.version;
  const major = parseInt(v.slice(1), 10);
  report('Node.js 버전', major >= 18, v + ' (18 이상 필요)',
    major < 18 ? 'Node.js 18 이상(LTS 권장)을 설치하세요: https://nodejs.org' : null);
}

async function checkServerFile() {
  const ok = fs.existsSync(path.join(__dirname, 'server.js')) && fs.existsSync(path.join(__dirname, 'public', 'index.html'));
  report('server.js / public/index.html 존재', ok, path.join(__dirname, 'server.js'),
    ok ? null : 'zip을 그대로 풀었는지 확인하세요. server.js와 public\index.html이 같은 폴더에 있어야 합니다. install.bat을 다시 실행하면 자동 복사됩니다.');
}

function httpGet(port, reqPath, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: timeoutMs }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => resolve({ ok: true, code: res.statusCode, body: d }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, detail: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, detail: e.code || e.message }));
  });
}

async function checkRest() {
  const r = await httpGet(REST_PORT, '/app/state');
  if (!r.ok) {
    report('Mixing Station REST (TCP ' + REST_PORT + ')', false, '응답 없음 (' + (r.detail || '') + ')',
      IS_WIN
        ? '1) Mixing Station Desktop이 실행 중인지 확인\n        2) MS 설정(Settings)에서 REST API 활성화 + 포트 ' + REST_PORT + ' 확인\n        3) 방화벽이 로컬 접속을 막지 않는지 확인'
        : '1) Mixing Station 실행 확인 (combuntu: systemctl --user start mixing-station)\n        2) MS 설정에서 REST API 활성화 + 포트 ' + REST_PORT);
    return null;
  }
  let st = null;
  try { st = JSON.parse(r.body); } catch (e) {}
  report('Mixing Station REST (TCP ' + REST_PORT + ')', true, 'state=' + (st && st.state) + ', topState=' + (st && st.topState));
  return st;
}

async function checkOsc(state) {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let got = false;
    s.on('error', () => {}); // MS 꺼짐 시 ECONNREFUSED — 무응답으로 처리
    s.on('message', () => { got = true; });
    s.bind(() => s.connect(OSC_PORT, OSC_HOST));
    s.send(encodeOSC('/hi/v'), OSC_PORT, OSC_HOST);
    setTimeout(() => {
      s.send(encodeOSC('/con/v/ch.0.cfg.name'), OSC_PORT, OSC_HOST);
      setTimeout(() => {
        s.close();
        if (got) report('Mixing Station OSC (UDP ' + OSC_PORT + ')', true, '응답 확인');
        else if (state === null) report('Mixing Station OSC', null, 'REST가 먼저 복구되어야 검사 가능', null);
        else report('Mixing Station OSC (UDP ' + OSC_PORT + ')', false, '프로브 무응답',
          'Mixing Station Desktop 설정(Settings)에서 OSC 활성화 + 포트 ' + OSC_PORT + ' 설정 후\n        MS를 완전히 재시작하세요. (REST는 되는데 OSC만 안 되는 전형적 증상)');
        resolve(got);
      }, 1500);
    }, 300);
  });
}

async function checkWeb() {
  const r = await httpGet(WEB_PORT, '/api/health', 2000);
  report('MS Remote 웹 서버 (TCP ' + WEB_PORT + ')', r.ok,
    r.ok ? '정상 응답: ' + r.body.slice(0, 60) : '응답 없음 (' + (r.detail || '') + ')',
    r.ok ? null : 'server.js가 실행 중인지 확인하세요. (install.bat 재실행 또는 수동: node server.js)');
  if (!r.ok) return;
  // 방화벽 (Windows만 검사)
  if (IS_WIN) {
    let fw = '';
    try { fw = execSync('netsh advfirewall firewall show rule name="MS Remote"', { encoding: 'utf8' }); } catch (e) {}
    const has8800 = /8800/.test(fw);
    report('Windows 방화벽 규칙 (MS Remote 8800)', has8800, has8800 ? '규칙 존재' : '규칙 없음',
      has8800 ? null : '관리자 PowerShell에서:\n        netsh advfirewall firewall add rule name="MS Remote" dir=in action=allow protocol=TCP localport=8800');
  } else {
    report('방화벽', null, 'Linux — 배포판 방화벽(ufw 등)에서 ' + WEB_PORT + ' 인바운드 허용 여부 수동 확인', null);
  }
}

(async () => {
  console.log('=== MS Remote 진단 (doctor) ===');
  console.log('플랫폼: ' + process.platform + ' / 폴더: ' + __dirname);
  await checkNode();
  await checkServerFile();
  const state = await checkRest();
  const oscOk = await checkOsc(state);
  await checkWeb();
  console.log('');
  const ng = results.filter(r => r.ok === false).length;
  console.log('=== 결과: ' + (results.filter(r => r.ok === true).length) + ' OK / ' + ng + ' NG / ' + (results.filter(r => r.ok === null).length) + ' 보류 ===');
  if (ng === 0) console.log('모든 검사 통과 — 폰에서 http://<이 PC IP>:' + WEB_PORT + '/mix/1 로 접속하세요.');
  process.exit(ng > 0 ? 1 : 0);
})();
