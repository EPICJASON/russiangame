const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomInt, randomUUID } = require('crypto');
const { WebSocketServer } = require('ws');
const { Game, view, KEYS } = require('./game');
const { decide, remember } = require('./bot');

const PORT = process.env.PORT || 3000;
const PAGE = path.join(__dirname, 'public', 'index.html');

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type':'text/html; charset=utf-8', 'cache-control':'no-cache' });
  fs.createReadStream(PAGE).pipe(res);
});

const wss = new WebSocketServer({ server, maxPayload: 1024 });
const VERSION = 11;
const IDLE_MS = +process.env.IDLE_MS || 75000;    // 이 시간 동안 선택이 없으면 차례를 넘긴다
const AWAY_MS = +process.env.AWAY_MS || 30000;    // 끊긴 사람의 자리를 지켜 주는 시간
const BOT_MS = +process.env.BOT_MS || 1100;       // AI 가 생각하는 시간
const sessions = new Map();       // 다시 접속할 때 쓰는 표 → 접속
let nextId = 1;

// 로비의 테이블 8개: 앞의 4개는 2인용, 뒤의 4개는 4인용. 자리 번호가 커지는 방향이 시계 방향이다
const tables = Array.from({ length:8 }, (_, id) => ({ id, size:id < 4 ? 2 : 4 }));
const clearTable = t => Object.assign(t, { seats:Array(t.size).fill(null), host:null, rule:'normal', pw:'', match:null, fails:0, lockedUntil:0 });
tables.forEach(clearTable);

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const error = (ws, msg) => send(ws, { t:'error', msg });
const inLobby = ws => !ws.match;
const human = p => p && !p.bot;

function tableList() {
  return { t:'tables', list:tables.map(t => ({ id:t.id, size:t.size, rule:t.rule, locked:!!t.pw, playing:!!t.match,
    host:t.host, seats:t.seats.map(s => !s ? null : s.bot ? 'bot' : s.id) })) };
}
function broadcastTables() {
  const msg = JSON.stringify(tableList());
  for (const ws of wss.clients) if (ws.readyState === 1 && inLobby(ws)) ws.send(msg);
}

/* ---------- 게임 진행 ---------- */
function deliver(m, events) {
  remember(events, m.memos);
  m.players.forEach((ws, seat) => human(ws) && send(ws, { t:'ev', events:events.map(e => view(e, seat)) }));
  // 사람들의 화면 연출이 끝난 뒤에 AI 가 움직인다
  m.waiting = new Set(m.players.filter(p => human(p) && p.readyState === 1));
}
function stopClock(m) {
  clearTimeout(m.fallback); clearTimeout(m.timer); m.fallback = null;
  if (!m.timer) return;
  m.timer = null;
  if (m.game.limit) m.game.limit.left = Math.max(0, m.game.limit.left - (Date.now() - m.since));
  for (const ws of m.players) if (human(ws)) send(ws, { t:'clockStop' });
}
function dropClock(m) { for (const k of ['fallback','timer','idle','botTimer']) { clearTimeout(m[k]); m[k] = null; } }
const botTurn = m => !m.game.over && !!m.players[m.game.turn] && m.players[m.game.turn].bot === true;
const limited = m => m.game.limit && !m.game.over && m.game.limit.p === m.game.turn && !botTurn(m);
// 모래시계: 연출이 끝났다는 신호(ready)를 받으면 시간이 흐른다
function startClock(m) {
  if (m.timer || !limited(m)) return;
  clearTimeout(m.fallback); m.since = Date.now();
  const left = m.game.limit.left;
  m.timer = setTimeout(() => {
    m.timer = null;
    const events = m.game.timeout();
    if (events) { deliver(m, events); proceed(m); }
  }, left);
  for (const ws of m.players) if (human(ws)) send(ws, { t:'clock', left });
}
// 다음에 일어날 일을 예약한다: AI 의 행동, 모래시계, 자리 비움
function proceed(m) {
  for (const k of ['fallback','idle','botTimer']) { clearTimeout(m[k]); m[k] = null; }
  if (m.game.over) return;
  if (botTurn(m)) {
    // ready 가 오지 않아도 결국은 움직인다
    m.botTimer = setTimeout(() => botAct(m), m.waiting.size ? 15000 : BOT_MS);
    return;
  }
  if (!m.timer && limited(m)) m.fallback = setTimeout(() => startClock(m), 12000);
  m.idle = setTimeout(() => {
    if (limited(m)) return;
    const events = m.game.skip();
    if (events) { deliver(m, events); proceed(m); }
  }, IDLE_MS);
}
function botAct(m) {
  m.botTimer = null;
  if (!botTurn(m)) return;
  const g = m.game, p = g.turn, move = decide(g, p, m.memos[p]);
  const events = 'use' in move ? g.use(p, move.use) : g.shoot(p, move.pick);
  if (events) deliver(m, events);
  else { const skipped = g.skip(); if (skipped) deliver(m, skipped); }
  proceed(m);
}
function newGame(m) {
  dropClock(m);
  m.game = new Game(m.players.length, m.rule); m.rematch.clear();
  m.memos = m.players.map(() => ({}));
  const bots = m.players.map((p, i) => p.bot ? i + 1 : 0).filter(Boolean);
  // num: 자리 번호(P1~P4). 시계 방향으로 커진다
  m.players.forEach((ws, seat) => human(ws) && send(ws, { t:'matched', size:m.players.length, rule:m.rule, num:seat+1, sid:ws.sid, bots }));
  deliver(m, m.game.start(m.first));
  proceed(m);
}
function startTable(t) {
  const players = t.seats.slice();
  const m = { players, rule:t.rule, table:t, first:Math.max(0, players.findIndex(p => p.id === t.host)), rematch:new Set() };
  t.match = m;
  for (const ws of players) if (human(ws)) { ws.match = m; ws.table = null; ws.sid = randomUUID(); sessions.set(ws.sid, ws); }
  broadcastTables();
  newGame(m);
}
// 게임을 접고 테이블을 비운다
function closeMatch(m, notify) {
  dropClock(m);
  for (const p of m.players) if (human(p)) {
    p.match = null; sessions.delete(p.sid); clearTimeout(p.away);
    if (notify) { send(p, { t:'left' }); send(p, tableList()); }
  }
  m.players = [];
  clearTable(m.table);
  broadcastTables();
}
// 게임 중인 사람이 나갔다
function quit(ws) {
  const m = ws.match;
  if (!m) return;
  ws.match = null;
  sessions.delete(ws.sid); clearTimeout(ws.away);
  const seat = m.players.indexOf(ws);
  if (seat < 0) return;
  m.players[seat] = null;
  const humans = m.players.filter(human);
  if (!humans.length) return closeMatch(m);
  // 4인 게임은 남은 사람과 AI 가 계속한다
  if (m.players.length === 4 && !m.game.over) {
    stopClock(m);
    const events = m.game.drop(seat);
    if (events) deliver(m, events);
    proceed(m);
    return;
  }
  closeMatch(m, true);
}

/* ---------- 로비 ---------- */
// 앉아 있던 (아직 시작 전인) 자리에서 일어난다
function stand(ws) {
  const t = ws.table;
  if (!t) return;
  ws.table = null;
  const i = t.seats.indexOf(ws);
  if (i >= 0) t.seats[i] = null;
  if (t.host === ws.id) {
    const next = t.seats.find(human);
    if (next) t.host = next.id;
    else clearTable(t);
  }
  send(ws, { t:'stood' });
  broadcastTables();
}
const leave = ws => { stand(ws); quit(ws); };
// 방장이 앉아 있는 테이블
const hosted = ws => ws.table && ws.table.host === ws.id && !ws.table.match ? ws.table : null;
const num = (v, lim) => typeof v === 'number' && Number.isFinite(v) ? Math.max(-lim, Math.min(lim, Math.round(v * 100) / 100)) : null;

const handlers = {
  lobby(ws) { leave(ws); send(ws, tableList()); },
  pos(ws, { x, z, a }) {
    const p = [num(x, 20), num(z, 20), num(a, 1000)];
    if (!p.includes(null)) { ws.pos = p; ws.moved = true; }
  },
  sit(ws, { table, seat, pw }) {
    if (ws.match || ws.table) return;
    const t = Number.isInteger(table) && tables[table];
    if (!t) return;
    if (t.match) return error(ws, '게임이 진행 중인 테이블이에요.');
    if (t.pw) {
      if (Date.now() < t.lockedUntil) return error(ws, '비밀번호를 여러 번 틀려서 잠시 잠긴 테이블이에요.');
      if (t.pw !== pw) {
        if (pw === undefined) return send(ws, { t:'needPw', table });
        if (++t.fails >= 5) { t.fails = 0; t.lockedUntil = Date.now() + 30000; }
        return error(ws, '비밀번호가 틀렸어요.');
      }
    }
    // 고른 의자가 차 있으면 빈 의자에 앉는다
    let i = Number.isInteger(seat) && t.seats[seat] === null ? seat : t.seats.indexOf(null);
    if (i < 0) return error(ws, '빈 자리가 없어요.');
    t.seats[i] = ws; ws.table = t;
    if (t.host === null) t.host = ws.id;
    send(ws, { t:'sat', table:t.id, seat:i });
    broadcastTables();
  },
  stand(ws) { leave(ws); send(ws, tableList()); },
  addBot(ws, { seat }) {
    const t = hosted(ws);
    if (t && Number.isInteger(seat) && t.seats[seat] === null) { t.seats[seat] = { bot:true, readyState:0 }; broadcastTables(); }
  },
  kick(ws, { seat }) {
    const t = hosted(ws);
    if (t && t.seats[seat] && t.seats[seat].bot) { t.seats[seat] = null; broadcastTables(); }
  },
  rule(ws, { rule }) {
    const t = hosted(ws);
    if (t) { t.rule = rule === 'dm' ? 'dm' : 'normal'; broadcastTables(); }
  },
  lock(ws, { pw }) {
    const t = hosted(ws);
    if (!t) return;
    if (pw !== '' && !(typeof pw === 'string' && /^\d{4,8}$/.test(pw))) return error(ws, '비밀번호는 숫자 4~8자리예요.');
    t.pw = pw; broadcastTables();
  },
  // fill: 빈 자리를 AI 로 채우고 바로 시작
  start(ws, { fill }) {
    const t = hosted(ws);
    if (!t) return;
    if (fill) t.seats = t.seats.map(s => s || { bot:true, readyState:0 });
    if (t.seats.includes(null)) return error(ws, '아직 빈 자리가 있어요.');
    startTable(t);
  },
  leave(ws) { leave(ws); },
  ping(ws) { send(ws, { t:'pong' }); },
  // 끊겼던 사람이 같은 자리로 돌아온다
  resume(ws, { sid }) {
    const old = sessions.get(sid), m = old && old.match;
    if (!m || old === ws) return send(ws, { t:'gone' });
    leave(ws);
    const seat = m.players.indexOf(old);
    clearTimeout(old.away); old.match = null; old.terminate();
    ws.match = m; ws.sid = sid; sessions.set(sid, ws); m.players[seat] = ws;
    if (m.rematch.delete(old)) m.rematch.add(ws);
    send(ws, { t:'resumed' });
    send(ws, { t:'ev', events:m.game.sync().map(e => view(e, seat)) });
  },
  use(ws, { slot }) { act(ws, (g, seat) => g.use(seat, slot)); },
  shoot(ws, { target }) {
    act(ws, (g, seat) => g.shoot(seat, KEYS[g.n].indexOf(target)));
  },
  ready(ws) {
    const m = ws.match;
    if (!m) return;
    m.waiting.delete(ws);
    if (botTurn(m)) { if (!m.waiting.size) { clearTimeout(m.botTimer); m.botTimer = setTimeout(() => botAct(m), BOT_MS); } }
    else if (m.players.indexOf(ws) === m.game.turn) { proceed(m); startClock(m); }
  },
  rematch(ws) {
    const m = ws.match;
    if (!m || !m.game.over || m.players.includes(null)) return;
    m.rematch.add(ws);
    const people = m.players.filter(human);
    if (m.rematch.size === people.length) return newGame(m);
    for (const p of people) if (p !== ws) send(p, { t:'rematchAsk' });
  }
};
function act(ws, fn) {
  const m = ws.match;
  if (!m) return send(ws, { t:'nope' });
  const seat = m.players.indexOf(ws);
  if (m.game.turn !== seat || m.game.over) return send(ws, { t:'nope' });
  stopClock(m);
  const events = fn(m.game, seat);
  if (events) deliver(m, events);
  proceed(m);
  if (!events) { send(ws, { t:'nope' }); startClock(m); }
}

wss.on('connection', ws => {
  ws.id = nextId++;
  ws.alive = true;
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg && Object.hasOwn(handlers, msg.t)) handlers[msg.t](ws, msg);
  });
  ws.on('close', () => {
    stand(ws);
    const m = ws.match;
    if (!m) return;
    if (m.game.over) return quit(ws);
    // 게임 중에 끊기면 잠시 자리를 지켜 준다
    for (const p of m.players) if (human(p) && p !== ws) send(p, { t:'away' });
    ws.away = setTimeout(() => quit(ws), AWAY_MS);
  });
  send(ws, { t:'hello', v:VERSION, you:ws.id });
  send(ws, tableList());
});
// 로비에서 걸어다니는 사람들의 위치
let had = false;
setInterval(() => {
  const all = [...wss.clients].filter(ws => ws.readyState === 1 && inLobby(ws));
  const list = all.filter(ws => ws.pos && !ws.table).map(ws => [ws.id, ...ws.pos]);
  const changed = all.some(ws => ws.moved) || list.length !== had;
  had = list.length;
  for (const ws of all) ws.moved = false;
  if (!changed) return;
  const msg = JSON.stringify({ t:'walkers', list:list.slice(0, 30), online:wss.clients.size });
  for (const ws of all) ws.send(msg);
}, 100);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`러시안룰렛: http://localhost:${PORT}`));
