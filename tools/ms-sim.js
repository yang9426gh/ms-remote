#!/usr/bin/env node
/* MS Remote — Mixing Station/콘솔 시뮬레이터 (테스트 전용)
 *
 * MS 라이센스나 실제 콘솔 없이 브리지를 테스트하기 위한 가짜 엔드포인트.
 *  - REST :8080  → /console/information, /console/mixTargets (MS Desktop API 흉내)
 *  - OSC  :3000  → /con/v/<path> 읽기/쓰기 (MS OSC 흉내)
 *
 * 사용: node tools/ms-sim.js [--inputs 144] [--mixes 16] [--rest 8080] [--osc 3000] [--model WING-SIM]
 * 브리지(server.js)가 기본값(REST 8080, OSC 127.0.0.1:3000)으로 접속하면 즉시 동작.
 */
'use strict';
const http = require('http');
const dgram = require('dgram');

/* ---------- 인자 파싱 ---------- */
const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const NUM_INPUTS = parseInt(arg('inputs', '144'), 10);
const NUM_MIXES = parseInt(arg('mixes', '16'), 10);
const REST_PORT = parseInt(arg('rest', '8080'), 10);
const OSC_PORT = parseInt(arg('osc', '3000'), 10);
const MODEL = arg('model', 'WING-SIM');
const VERBOSE = process.argv.includes('--verbose');

/* ---------- 상태 저장소 ---------- */
const state = new Map(); // path -> number | string
const DEF = {
  num: (p) => (p.endsWith('.cfg.color') ? 1 : p.endsWith('.on') ? 1 : p.endsWith('.lvl') || p.endsWith('.sends.' + p.split('.').pop()) ? 0 : 0),
};
function getDefault(path) {
  const m = path.match(/^ch\.(\d+)\.cfg\.name$/);
  if (m) {
    const n = parseInt(m[1], 10);
    return n < 144 ? `IN ${n + 1}` : `MIX ${n - 143}`;
  }
  if (path.endsWith('.cfg.color')) return 1;
  if (path.endsWith('.on')) return 1;
  return 0;
}

/* ---------- OSC ---------- */
function encodeOSC(addr, args = []) {
  const w = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
  const a = w(Buffer.from(addr + '\0', 'utf8'));
  let types = '', vals = [];
  for (const v of args) {
    if (typeof v === 'number') { types += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(v); vals.push(b); }
    else if (typeof v === 'string') { types += 's'; vals.push(w(Buffer.from(v + '\0', 'utf8'))); }
  }
  return Buffer.concat([a, w(Buffer.from(',' + types + '\0', 'utf8')), ...vals]);
}
function decodeOSC(msg) {
  let i = 0;
  const rs = () => { let s = i; while (i < msg.length && msg[i] !== 0) i++; const out = msg.slice(s, i).toString('utf8'); i = (i + 4) & ~3; return out; };
  const addr = rs();
  const types = rs();
  const args = [];
  for (const c of types.slice(1)) {
    if (c === 'f') { args.push(msg.readFloatBE(i)); i += 4; }
    else if (c === 'i') { args.push(msg.readInt32BE(i)); i += 4; }
    else if (c === 's') { args.push(rs()); }
    else if (c === 'b') { const n = msg.readUInt32BE(i); i += 4 + ((n + 3) & ~3); }
    else break;
  }
  return { addr, args };
}

const osc = dgram.createSocket('udp4');
osc.on('message', (msg, rinfo) => {
  try {
    const { addr, args } = decodeOSC(msg);
    if (addr === '/hi/v') return; // 하트비트 — 응답 불필요
    if (!addr.startsWith('/con/v/')) return;
    const p = addr.slice('/con/v/'.length).replace(/^n\//, '').replace(/^v\//, '');
    if (args.length) {
      // 쓰기 — 저장 (에코는 MS와 동일하게 하지 않음)
      state.set(p, typeof args[0] === 'string' ? args[0] : args[0]);
      if (VERBOSE) console.log(`[osc set] ${p} = ${args[0]}`);
      return;
    }
    // 읽기 — 현재값(없으면 기본값) 회신
    let val = state.has(p) ? state.get(p) : getDefault(p);
    if (VERBOSE) console.log(`[osc get] ${p} -> ${val}`);
    const reply = encodeOSC('/con/v/' + p, [val]);
    osc.send(reply, rinfo.port, rinfo.address);
  } catch (e) { /* malformed ignore */ }
});
osc.bind(OSC_PORT, () => console.log(`[sim] OSC listening on udp :${OSC_PORT}`));

/* ---------- REST (MS Desktop API 흉내) ---------- */
const targets = [];
for (let i = 0; i < NUM_MIXES; i++) {
  targets.push({
    id: 0,
    name: `Mix ${i + 1}`,
    isChannel: true,
    channelType: { offset: 144 + i, count: 1, type: 'mix' },
  });
}
const server = http.createServer((req, res) => {
  const url = (req.url || '').split('?')[0];
  if (url === '/console/information') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ model: MODEL, name: 'MS Remote Simulator', consoleModel: MODEL }));
    return;
  }
  if (url === '/console/mixTargets') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ targets }));
    return;
  }
  if (url === '/app/state') {
    // MS가 콘솔에 연결된 상태로 응답 (시뮬레이터는 항상 connected)
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ state: 'connected', topState: 'connected' }));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found (sim: only /console/information, /console/mixTargets)' }));
});
server.listen(REST_PORT, () => console.log(`[sim] REST listening on http :${REST_PORT}`));
console.log(`[sim] model=${MODEL} inputs=${NUM_INPUTS} mixes=${NUM_MIXES}`);
console.log('[sim] 브리지 기본 설정(REST 8080 / OSC 127.0.0.1:3000)으로 바로 테스트 가능');
