#!/usr/bin/env node
/* MS Remote — IEM 개인 믹스 웹 리모트
 * combuntu ↔ Mixing Station(OSC) ↔ HD96
 * URL: /mix/<n>  (Mix 1-96)
 * API: /api/init, /api/set, /api/stream (SSE)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const dgram = require('dgram');

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const OSC_HOST = CFG.msOsc.host, OSC_PORT = CFG.msOsc.port;
const MIN_DB = CFG.minDb ?? -90, MAX_DB = CFG.maxDb ?? 10;
const HIDDEN_GLOBAL = new Set((CFG.hiddenChannels || []).map(Number)); // 전체 믹스 공통 숨김 (config.json)
// 믹스별 숨김 — hidden.json ("global": [], "mixes": {"1": [채널...], ...})
const HIDDEN_FILE = path.join(__dirname, 'hidden.json');
let hiddenData = { global: [], mixes: {} };
try { hiddenData = JSON.parse(fs.readFileSync(HIDDEN_FILE, 'utf8')); } catch (e) { /* 신규 */ }
function saveHidden() { try { fs.writeFileSync(HIDDEN_FILE, JSON.stringify(hiddenData, null, 2)); } catch (e) { console.error('[hidden] save fail', e.message); } }
function hiddenFor(mixUi) {
  return new Set([...HIDDEN_GLOBAL, ...((hiddenData.mixes[String(mixUi)] || []).map(Number))]);
}
const NUM_INPUTS = 144, NUM_MIX = 96; // 폴백 기본값 (세션 미확인 시 HD96 가정)

// 전체 144채널 (폴링용 — 숨김 채널도 값 유지, unhide 즉시 표시)
function allInputs() { const o = []; for (let ui = 1; ui <= inputCount(); ui++) o.push(ui); return o; }

/* ---------- OSC ---------- */
const sock = dgram.createSocket('udp4');
const pending = new Map(); // path -> {resolve, timer}
const pushCache = new Map(); // path -> last value (for diff)
sock.on('error', (e) => { if (e.code !== 'ECONNREFUSED') console.error('[osc]', e.message); }); // MS 재시작 중 ECONNREFUSED 무시 — 크래시 방지
sock.on('message', (msg) => {
  try {
    const { addr, args } = decodeOSC(msg);
    if (!addr.startsWith('/con/')) return;
    const p = addr.slice('/con/v/'.length).replace(/^n\//, '').replace(/^v\//, '');
    const val = args.length ? args[0] : null;
    const pend = pending.get(p);
    if (pend) { clearTimeout(pend.timer); pending.delete(p); pend.resolve(val); }
    pushCache.set(p, val);
  } catch (e) { /* ignore malformed */ }
});
sock.bind(() => sock.connect(OSC_PORT, OSC_HOST));

function encodeOSC(addr, args = []) {
  const w = (b) => b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b;
  const a = w(Buffer.from(addr + '\0', 'utf8'));
  let types = '', vals = [];
  for (const arg of args) {
    if (typeof arg === 'number') { types += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(arg); vals.push(b); }
    else if (typeof arg === 'string') { types += 's'; vals.push(w(Buffer.from(arg + '\0', 'utf8'))); }
  }
  const t = w(Buffer.from(',' + types + '\0', 'utf8'));
  return Buffer.concat([a, t, ...vals]);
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
function oscSend(addr, args = []) {
  sock.send(encodeOSC(addr, args), OSC_PORT, OSC_HOST);
}
function oscGet(path, timeoutMs = 600) {
  return new Promise((resolve) => {
    const pend = { resolve, timer: setTimeout(() => { pending.delete(path); resolve(null); }, timeoutMs) };
    pending.set(path, pend);
    sock.send(encodeOSC('/con/v/' + path), OSC_PORT, OSC_HOST);
  });
}
const oscSetDb = (path, db) => oscSend('/con/v/' + path, [db]); // 플레인 dB 직접 설정 (MS 정규화 범위 불일치 회피)

// MS 하트비트 (구독 유지 — 5초 이내 간격 필요). 즉시 1회 + 주기
oscSend('/hi/v');
setInterval(() => oscSend('/hi/v'), 4000);

/* ---------- 데이터 모델 ---------- */
// 센드 타겟 인덱스: 0-95 = Mix 1-96, 96-119 = MainOut/Matrix 1-24
const mixSendIdx = (mixUi) => mixUi - 1; // 1-based mix → sends index
const sendPath = (ch0, m) => `ch.${ch0}.mix.sends.${m}`;
const masterPath = (mixUi) => `ch.${mixBase(mixUi)}.levelData.-1.lvl`; // 믹스 버스 자체 페이더 (라이브 검증 필요)
const mixCustomNamePath = (mixUi) => `ch.${mixBase(mixUi)}.cfg.name`; // 믹스 버스 사용자 지정 이름
const namePath = (ch0) => `ch.${ch0}.cfg.name`;
const colorPath = (ch0) => `ch.${ch0}.cfg.color`;
const dcaPath = (ch0) => `ch.${ch0}.grp.dca`;

/* ---------- MS 세션 (모델별 채널/믹스 구성 — mixTargets에서 동적 파악) ---------- */
const REST_PORT = (CFG.msRest && CFG.msRest.port) || 8080; // Mixing Station REST (sim 테스트 시 msRest.port로 변경 가능)
let msStateStr = 'unknown'; // MS /app/state 원본 문자열 (connected/connecting/idle/off)
let session = { model: '', inputs: 144, targets: [], ts: 0 }; // targets: [{name, offset, count, type, id}] — offset = 플랫 채널 시작
let sessionFetching = false;
function httpGetJson(port, reqPath, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: timeoutMs }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}
async function fetchSession() {
  if (sessionFetching) return;
  sessionFetching = true;
  try {
    const info = await httpGetJson(REST_PORT, '/console/information');
    const mt = await httpGetJson(REST_PORT, '/console/mixTargets');
    if (!mt || !Array.isArray(mt.targets)) return;
    const tgs = mt.targets
      .filter((t) => t.isChannel && t.channelType && t.channelType.offset != null && t.channelType.count)
      .map((t) => ({ name: t.name, offset: t.channelType.offset, count: t.channelType.count, type: t.channelType.type, id: t.id }))
      .sort((a, b) => (a.offset - b.offset) || (a.id - b.id));
    if (!tgs.length) return;
    const inputs = Math.min(...tgs.map((t) => t.offset));
    const model = info && (info.model || info.consoleModel || info.name) || session.model;
    const changed = session.inputs !== inputs || session.targets.length !== tgs.length;
    session = { model, inputs, targets: tgs, ts: Date.now() };
    if (changed) { for (const subs of sseClients.values()) broadcastRaw(subs, { type: 'session' }); console.log(`[session] ${model}: inputs=${inputs}, mix targets=${tgs.length}`); }
  } finally { sessionFetching = false; }
}
function totalMixes() { return session.targets.length || 96; }
function inputCount() { return session.inputs || 144; }
// /mix/<n> (n=1..totalMixes) → 그 믹스 버스의 플랫 채널 인덱스. 세션 없으면 HD96 기본(144+n-1)
function mixBase(mixUi) {
  const sendIndex = mixUi - 1;
  const t = session.targets.find((t) => t.offset - session.inputs + t.id === sendIndex);
  return t ? t.offset + t.id : 144 + sendIndex;
}

function visibleInputs() {
  const out = [];
  for (let ui = 1; ui <= NUM_INPUTS; ui++) if (!HIDDEN_GLOBAL.has(ui)) out.push(ui);
  return out;
}

/* ---------- 값 캐시 ---------- */
const levelCache = new Map(); // path -> number|null
let nameCacheTs = 0;
let oscOkRatio = { ok: 0, total: 0, down: null }; // MS OSC 응답률 (REST는 되는데 OSC만 죽는 상태 감지)
const nameCache = new Map();
const vcaMembers = new Map(); // vcaUi -> [chUi]
let vcaMapTs = 0;

async function refreshLevels(mixUi) {
  const m = mixSendIdx(mixUi);
  const jobs = [];
  for (const ui of allInputs()) {
    const ch0 = ui - 1;
    jobs.push({ ui, what: 'lvl', path: `${sendPath(ch0, m)}.lvl` });
    jobs.push({ ui, what: 'on', path: `${sendPath(ch0, m)}.on` });
  }
  jobs.push({ ui: 0, what: 'master', path: masterPath(mixUi) });
  // 병렬 요청 (32개씩) — 순차 폴링은 첫 로딩이 수 초 걸림
  let oscOk = 0;
  for (let i = 0; i < jobs.length; i += 32) {
    await Promise.all(jobs.slice(i, i + 32).map(async (j) => {
      const v = await oscGet(j.path);
      if (v !== null) {
        oscOk++;
        const prev = levelCache.get(j.path);
        if (prev !== v) {
          levelCache.set(j.path, v);
          broadcast(mixUi, { type: j.what, ch: j.ui, path: j.path, value: v });
        }
      }
    }));
  }
  // OSC 응답률 추적 — REST는 살아있는데 OSC만 무응답인 상태 감지 (MS 설정에서 OSC 미활성화 전형)
  oscOkRatio = { ok: oscOk, total: jobs.length, down: null };
  const down = oscOk === 0;
  if (down !== oscOkRatio.down) {
    oscOkRatio.down = down;
    for (const subs of sseClients.values()) broadcastRaw(subs, { type: 'msosc', ok: !down });
  }
}
async function refreshNames() {
  const vis = allInputs();
  const vcaJobs = [];
  for (let i = 0; i < vis.length; i += 32) {
    await Promise.all(vis.slice(i, i + 32).map(async (ui) => {
      const ch0 = ui - 1;
      const nm = await oscGet(namePath(ch0));
      if (nm !== null && nameCache.get(ch0) !== nm) {
        nameCache.set(ch0, nm);
        for (const [mixUi, subs] of sseClients) broadcast(mixUi, { type: 'name', ch: ui, value: nm });
      }
      const col = await oscGet(colorPath(ch0));
      if (col !== null) nameCache.set('c' + ch0, col);
    }));
  }
  // VCA 그룹 이름 (ch.267-290) — MS에서 설정한 이름 반영
  // 믹스 버스 이름 (mixBase 기준 — 모델별 동적) — 헤더 표시용
  for (let mixUi = 1; mixUi <= totalMixes(); mixUi += 32) {
    await Promise.all(Array.from({ length: 32 }, (_, k) => mixUi + k).filter((m) => m <= totalMixes()).map(async (mixUi2) => {
      const nm = await oscGet(mixCustomNamePath(mixUi2), 400);
      if (nm !== null && nameCache.get('m' + mixUi2) !== nm) {
        nameCache.set('m' + mixUi2, nm);
        for (const [mixUi3, subs] of sseClients) broadcast(mixUi3, { type: 'mixname', mix: mixUi3, value: nm });
      }
    }));
  }
  for (let vu = 1; vu <= 24; vu += 8) {
    await Promise.all(Array.from({ length: 8 }, (_, k) => vu + k).map(async (vu2) => {
      const nm = await oscGet(namePath(266 + vu2), 400);
      if (nm !== null && nameCache.get('v' + vu2) !== nm) {
        nameCache.set('v' + vu2, nm);
        for (const [mixUi, subs] of sseClients) broadcast(mixUi, { type: 'vcaname', vu: vu2, value: nm });
      }
    }));
  }
}
async function refreshVcaMap() {
  // 1) 콘솔에서 DCA 멤버십 직접 읽기: ch.<N>.grp.dca.<0-23> (int 0/1 비트)
  const nextMembers = new Map(); // 완성 후 원자적 교체 (갱신 중 빈 값 노출 방지)
  if (consoleOnline) {
    const inputs = inputCount();
    const found = new Map(); // vu -> [chUi]
    for (let block = 0; block < inputs; block += 48) {
      const jobs = [];
      for (let ch = block; ch < Math.min(block + 48, inputs); ch++)
        for (let d = 0; d < 24; d++) jobs.push({ ch, d });
      await Promise.all(jobs.map(async (j) => {
        const v = await oscGet(`ch.${j.ch}.grp.dca.${j.d}`, 900);
        if (v === 1 || v === true) {
          if (!found.has(j.d + 1)) found.set(j.d + 1, []);
          found.get(j.d + 1).push(j.ch + 1);
        }
      }));
    }
    if (found.size) {
      for (const [vu, list] of found) nextMembers.set(vu, list.sort((a, b) => a - b));
      console.log('[dca] console membership:', [...found.entries()].map(([v, l]) => `VCA${v}:${l.length}ch`).join(' '));
    }
  }
  // 2) vcaSpill.json 수동 지정(비어있지 않은 항목)이 콘솔 값보다 우선
  try {
    const spill = JSON.parse(fs.readFileSync(path.join(__dirname, 'vcaSpill.json'), 'utf8'));
    for (const [vu, list] of Object.entries(spill)) {
      const n = parseInt(vu, 10);
      if (n >= 1 && n <= 24 && Array.isArray(list) && list.length) nextMembers.set(n, list.map(Number).filter(x => !HIDDEN_GLOBAL.has(x)));
    }
  } catch (e) { /* 파일 없음/형식 오류 */ }
  vcaMembers.clear();
  for (const [vu, list] of nextMembers) vcaMembers.set(vu, list);
  vcaMapTs = Date.now();
}
function pollLoop() {
  const mixes = new Set(sseClients.keys());
  (async () => {
    for (const mixUi of mixes) await refreshLevels(mixUi);
    if (!nameCache.size) await refreshNames();
    if (Date.now() - vcaMapTs > 20000 && sseClients.size) await refreshVcaMap();
  })().catch(() => {}).finally(() => setTimeout(pollLoop, CFG.pollMs));
}

/* ---------- SSE ---------- */
const sseClients = new Map(); // mixUi -> Set(res)
function broadcast(mixUi, obj) {
  const subs = sseClients.get(mixUi);
  if (!subs) return;
  const data = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of subs) { try { res.write(data); } catch (e) {} }
}

/* ---------- HTTP ---------- */
const idxHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const cardsHtml = fs.readFileSync(path.join(__dirname, 'public', 'cards.html'));
const settingHtml = fs.readFileSync(path.join(__dirname, 'public', 'setting.html'));
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  try {
    const mixMatch = p.match(/^\/mix\/(\d+)$/);
    if (mixMatch && +mixMatch[1] >= 1 && +mixMatch[1] <= totalMixes()) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html'))); return; // 매 요청 재판독 — UI 수정 즉시 반영
    }
    if (p === '/' || p === '/mixes') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'cards.html'))); return;
    }
    if (p === '/setting') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
      res.end(fs.readFileSync(path.join(__dirname, 'public', 'setting.html'))); return;
    }

    if (p === '/api/init') {
      const mixUi = clampMix(u.searchParams.get('mix'));
      const m = mixSendIdx(mixUi);
      // 캐시 즉시 응답 (갱신은 백그라운드 — 응답 없는 경로 타임아웃으로 수 분 걸리는 것 방지)
      refreshLevels(mixUi).catch(() => {});
      if (!nameCache.size || Date.now() - (nameCacheTs || 0) > 10000) { nameCacheTs = Date.now(); refreshNames().catch(() => {}); }
      if (Date.now() - vcaMapTs > 15000) await refreshVcaMap(); // init은 완료 대기 (빈 멤버 방지)
      const levels = {}, ons = {}, names = {}, colors = {};
      for (const ui of allInputs()) {
        const ch0 = ui - 1;
        levels[ui] = levelCache.get(`${sendPath(ch0, m)}.lvl`) ?? null;
        ons[ui] = levelCache.get(`${sendPath(ch0, m)}.on`) ?? null;
        names[ui] = nameCache.get(ch0) ?? '';
        colors[ui] = nameCache.get('c' + ch0) ?? '';
      }
      const master = levelCache.get(masterPath(mixUi)) ?? null;
      const vca = {};
      for (let vu = 1; vu <= 24; vu++) {
        const nm = CFG.vcaNames[String(vu)] || nameCache.get('v' + vu) || '';
        vca[vu] = { name: nm, members: vcaMembers.get(vu) || [] };
      }
      const hid = hiddenFor(mixUi);
      const base = mixBase(mixUi);
      const mixLabel = nameCache.get('m' + mixUi) || (session.targets.find((t) => t.offset - session.inputs + t.id === mixUi - 1) || {}).name || ('Mix ' + mixUi);
      json(res, 200, { mix: mixUi, mixName: nameCache.get('m' + mixUi) ?? '', mixLabel, model: session.model, inputs: inputCount(), mixes: totalMixes(), consoleOnline, msoscDown: oscOkRatio.down === true, minDb: MIN_DB, maxDb: MAX_DB, levels, ons, names, colors, master, vca, hidden: [...hid] });
      return;
    }
    if (p === '/api/set' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const { mix, target, ch, prop, value } = JSON.parse(body);
          const mixUi = clampMix(mix);
          if (target === 'master') {
            oscSetDb(masterPath(mixUi), clampDb(value));
            levelCache.set(masterPath(mixUi), clampDb(value));
            return json(res, 200, { ok: true });
          }
          const ui = Number(ch);
          if (!Number.isInteger(ui) || ui < 1 || ui > inputCount() || hiddenFor(mixUi).has(ui)) return json(res, 403, { ok: false, error: 'hidden/invalid channel' });
          const ch0 = ui - 1;
          if (prop === 'lvl') oscSetDb(`${sendPath(ch0, mixSendIdx(mixUi))}.lvl`, clampDb(value));
          else if (prop === 'on') oscSend('/con/v/' + sendPath(ch0, mixSendIdx(mixUi)) + '.on', [value ? 1 : 0]);
          else return json(res, 400, { ok: false, error: 'bad prop' });
          json(res, 200, { ok: true });
        } catch (e) { json(res, 400, { ok: false, error: e.message }); }
      });
      return;
    }
    if (p === '/api/stream') {
      const mixUi = clampMix(u.searchParams.get('mix'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      if (!sseClients.has(mixUi)) sseClients.set(mixUi, new Set());
      sseClients.get(mixUi).add(res);
      req.on('close', () => {
        const subs = sseClients.get(mixUi);
        subs.delete(res);
        if (!subs.size) sseClients.delete(mixUi);
      });
      return;
    }
    if (p === '/api/hide' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const { mix, ch, hidden } = JSON.parse(body);
          const mixUi = clampMix(mix);
          const ui = Number(ch);
          if (!Number.isInteger(ui) || ui < 1 || ui > inputCount()) return json(res, 400, { ok: false, error: 'bad channel' });
          const key = String(mixUi);
          if (!Array.isArray(hiddenData.mixes[key])) hiddenData.mixes[key] = [];
          const arr = hiddenData.mixes[key];
          const idx = arr.indexOf(ui);
          if (hidden && idx === -1) arr.push(ui);
          if (!hidden && idx !== -1) arr.splice(idx, 1);
          saveHidden();
          json(res, 200, { ok: true, hidden: hiddenData.mixes[key] });
        } catch (e) { json(res, 400, { ok: false, error: e.message }); }
      });
      return;
    }
    if (p === '/api/hide_set' && req.method === 'POST') {
      // 지정 채널 목록으로 숨김 일괄 설정 (Show ON Only 등)
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 16384) req.destroy(); });
      req.on('end', () => {
        try {
          const { mix, hidden } = JSON.parse(body);
          const mixUi = clampMix(mix);
          const list = Array.isArray(hidden) ? [...new Set(hidden.map(Number))].filter((n) => n >= 1 && n <= inputCount()) : [];
          hiddenData.mixes[String(mixUi)] = list;
          saveHidden();
          json(res, 200, { ok: true, hidden: list });
        } catch (e) { json(res, 400, { ok: false, error: e.message }); }
      });
      return;
    }
    if (p === '/api/hide_all' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const { mix, hidden } = JSON.parse(body);
          const mixUi = clampMix(mix);
          hiddenData.mixes[String(mixUi)] = hidden ? Array.from({ length: inputCount() }, (_, i) => i + 1) : [];
          saveHidden();
          json(res, 200, { ok: true, hidden: hiddenData.mixes[String(mixUi)] });
        } catch (e) { json(res, 400, { ok: false, error: e.message }); }
      });
      return;
    }
    if (p === '/api/status') {
      // 헬스 모듈용 집계 상태 (MS 내부 폴링 중복 제거)
      checkMsState();
      json(res, 200, {
        ok: true,
        consoleOnline,
        msoscDown: oscOkRatio.down === true,
        msState: msStateStr || 'unknown',
        model: session.model,
        inputs: inputCount(),
        mixes: totalMixes(),
        clients: sseClients.size,
        ts: Date.now(),
      });
      return;
    }
    if (p === '/api/mixes') {
      // 카드 선택 페이지용 — 세션 타겟 1개 = 믹스 1개 (카드)
      checkMsState();
      const out = [];
      for (const t of session.targets) {
        const sendIndex = t.offset - session.inputs + t.id;
        const mixUi = sendIndex + 1;
        out.push({ mix: mixUi, name: nameCache.get('m' + mixUi) || t.name, target: t.name });
      }
      json(res, 200, { model: session.model, inputs: inputCount(), mixes: out, consoleOnline, msoscDown: oscOkRatio.down === true });
      return;
    }
    if (p === '/api/settings' && req.method === 'GET') {
      json(res, 200, { autostart: readAutostart(), platform: process.platform });
      return;
    }
    if (p === '/api/settings' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const { autostart } = JSON.parse(body);
          const r = setAutostart(!!autostart);
          json(res, 200, { ok: true, autostart: readAutostart(), detail: r });
        } catch (e) { json(res, 400, { ok: false, error: e.message }); }
      });
      return;
    }
    if (p === '/api/server/stop' && req.method === 'POST') {
      json(res, 200, { ok: true, msg: 'server stopping' });
      setTimeout(() => process.exit(0), 500);
      return;
    }
    if (p === '/api/server/shutdown' && req.method === 'POST') {
      json(res, 200, { ok: true, msg: 'server shutting down (autostart disabled)' });
      setTimeout(() => { try { disableAutostart(); } catch (e) {} process.exit(0); }, 800);
      return;
    }
    if (p === '/api/health') { json(res, 200, { ok: true, clients: sseClients.size, cache: levelCache.size }); return; }
    res.writeHead(404); res.end();
  } catch (e) { json(res, 500, { error: e.message }); }
});
function clampMix(v) { const n = parseInt(v, 10); return Number.isInteger(n) && n >= 1 && n <= totalMixes() ? n : 1; }
function clamp01(v) { return Math.min(1, Math.max(0, Number(v) || 0)); }
function clampDb(v) { const n = Number(v); return Math.min(MAX_DB, Math.max(MIN_DB, Number.isFinite(n) ? n : MIN_DB)); }

/* ---------- 로그인 자동시설 정/설정 페이지 (Windows: schtasks MSRemote, Linux: systemd) ---------- */
const { execSync: cpExecSync } = require('child_process');
const SETTINGS_FILE = path.join(__dirname, 'settings.json');
let appSettings = {};
try { appSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) {}
function saveAppSettings() { try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(appSettings, null, 2)); } catch (e) {} }
function readAutostart() {
  if (process.platform === 'win32') {
    try { const out = cpExecSync('schtasks /query /tn MSRemote', { encoding: 'utf8' }); return /MSRemote/.test(out); } catch (e) { return false; }
  }
  return appSettings.autostart !== false; // Linux: systemd 상시 — 토글은 설정값만 기록
}
function setAutostart(on) {
  appSettings.autostart = on; saveAppSettings();
  if (process.platform === 'win32') {
    try {
      if (on) cpExecSync('schtasks /create /tn MSRemote /sc onlogon /tr "C:\\ms-remote\\node.exe C:\\ms-remote\\server.js" /rl highest /f', { encoding: 'utf8' });
      else cpExecSync('schtasks /delete /tn MSRemote /f', { encoding: 'utf8' });
      return on ? 'schtasks MSRemote created' : 'schtasks MSRemote deleted';
    } catch (e) { return 'schtasks error: ' + e.message; }
  }
  try {
    cpExecSync(`systemctl --user ${on ? 'enable' : 'disable'} ms-remote.service`, { encoding: 'utf8' });
    return `systemd ms-remote ${on ? 'enabled' : 'disabled'}`;
  } catch (e) { return 'systemd error: ' + e.message; }
}
function disableAutostart() {
  if (process.platform === 'win32') { try { cpExecSync('schtasks /delete /tn MSRemote /f'); } catch (e) {} try { cpExecSync('schtasks /delete /tn MSTray /f'); } catch (e) {} }
  else { try { cpExecSync('systemctl --user disable ms-remote.service'); } catch (e) {} }
  appSettings.autostart = false; saveAppSettings();
}

/* ---------- 콘솔 연결 상태 (MS REST /app/state 폴링 — MS에만 의존, 콘솔 종류 무관) ---------- */
let consoleOnline = null; // unknown/null = 아직 모름
function broadcastRaw(subs, obj) {
  const data = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of subs) { try { res.write(data); } catch (e) {} }
}
function checkMsState() {
  const restHost = (CFG.msRest && CFG.msRest.host) || CFG.msOsc.host;
  const req = http.get({ host: restHost, port: REST_PORT, path: '/app/state', timeout: 2000 }, (res) => {
    let d = '';
    res.on('data', (c) => d += c);
    res.on('end', () => {
      let on = false;
      try { const st = JSON.parse(d); on = st.state === 'connected' && st.topState === 'connected'; msStateStr = st.state || 'unknown'; } catch (e) { msStateStr = 'off'; }
      if (on !== consoleOnline) {
        consoleOnline = on;
        if (on) fetchSession().catch(() => {});
        for (const subs of sseClients.values()) broadcastRaw(subs, { type: 'console', online: on });
      }
    });
  });
  req.on('timeout', () => { req.destroy(); setOffline(); });
  req.on('error', () => { setOffline(); msStateStr = 'off'; });
}
function setOffline() {
  if (consoleOnline !== false) {
    consoleOnline = false;
    for (const subs of sseClients.values()) broadcastRaw(subs, { type: 'console', online: false });
  }
}
setInterval(checkMsState, 3000);
setInterval(() => { if (consoleOnline) fetchSession().catch(() => {}); }, 30000); // 세션(모델/채널수) 주기 갱신
checkMsState();
fetchSession().catch(() => {});
server.listen(CFG.port, '0.0.0.0', () => console.log(`MS Remote listening on :${CFG.port}`));
pollLoop();
