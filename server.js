const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomInt } = require('crypto');
const { WebSocketServer } = require('ws');
const { Game, view, KEYS } = require('./game');

const PORT = process.env.PORT || 3000;
const PAGE = path.join(__dirname, 'public', 'index.html');

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type':'text/html; charset=utf-8', 'cache-control':'no-cache' });
  fs.createReadStream(PAGE).pipe(res);
});

const wss = new WebSocketServer({ server, maxPayload: 1024 });
const rooms = new Map();          // 방 번호 → { members, size, pw, fails, lockedUntil }
const queues = { 2:[], 4:[] };    // 랜덤 매칭 대기열

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const error = (ws, msg) => send(ws, { t:'error', msg });
const sizeOf = size => size === 4 ? 4 : 2;
const roomList = () => ({ t:'rooms', list:[...rooms].map(([id,r]) => ({ id, size:r.size, count:r.members.length })) });
const broadcastRooms = () => { for (const ws of wss.clients) if (!ws.match) send(ws, roomList()); };
const tellQueue = size => { for (const ws of queues[size]) send(ws, { t:'waiting', size, count:queues[size].length }); };
const tellRoom = id => { const r = rooms.get(id); for (const ws of r.members) send(ws, { t:'waiting', room:id, size:r.size, count:r.members.length }); };

// 대기 중이거나 게임 중인 상태를 모두 정리한다
function leave(ws) {
  for (const size of [2,4]) if (queues[size].includes(ws)) { queues[size] = queues[size].filter(w => w !== ws); tellQueue(size); }
  if (ws.room) {
    const id = ws.room, r = rooms.get(id);
    ws.room = null;
    if (r) {
      if (r.members[0] === ws) {   // 방장이 나가면 방이 닫힌다
        rooms.delete(id);
        for (const w of r.members) if (w !== ws) { w.room = null; send(w, { t:'roomClosed' }); }
      } else { r.members = r.members.filter(w => w !== ws); tellRoom(id); }
      broadcastRooms();
    }
  }
  const m = ws.match;
  if (!m) return;
  ws.match = null;
  const seat = m.players.indexOf(ws);
  m.players[seat] = null;
  const rest = m.players.filter(Boolean);
  // 4인 게임은 남은 사람끼리 계속한다
  if (m.players.length === 4 && !m.game.over && rest.length > 1) {
    stopClock(m);
    const events = m.game.drop(seat);
    if (events) deliver(m, events);
    armClock(m);
    return;
  }
  dropClock(m);
  for (const p of rest) { p.match = null; send(p, { t:'left' }); }
}
function deliver(m, events) {
  m.players.forEach((ws, seat) => ws && send(ws, { t:'ev', events: events.map(e => view(e, seat)) }));
}
// 모래시계: 연출이 끝났다는 신호(ready)를 받으면 시간이 흐른다
function stopClock(m) {
  clearTimeout(m.fallback); clearTimeout(m.timer); m.fallback = null;
  if (!m.timer) return;
  m.timer = null;
  if (m.game.limit) m.game.limit.left = Math.max(0, m.game.limit.left - (Date.now() - m.since));
  for (const ws of m.players) if (ws) send(ws, { t:'clockStop' });
}
function dropClock(m) { clearTimeout(m.fallback); clearTimeout(m.timer); m.fallback = m.timer = null; }
const limited = m => m.game.limit && !m.game.over && m.game.limit.p === m.game.turn;
function startClock(m) {
  if (m.timer || !limited(m)) return;
  clearTimeout(m.fallback); m.since = Date.now();
  const left = m.game.limit.left;
  m.timer = setTimeout(() => {
    m.timer = null;
    const events = m.game.timeout();
    if (events) deliver(m, events);
  }, left);
  for (const ws of m.players) if (ws) send(ws, { t:'clock', left });
}
// ready 가 오지 않아도 결국은 시간이 흐른다
function armClock(m) { clearTimeout(m.fallback); if (!m.timer && limited(m)) m.fallback = setTimeout(() => startClock(m), 25000); }
function newGame(m) {
  dropClock(m);
  m.game = new Game(m.players.length); m.rematch.clear();
  // num: 자리 번호(P1~P4). 시계 방향으로 커진다
  m.players.forEach((ws, seat) => send(ws, { t:'matched', size:m.players.length, num:seat+1 }));
  deliver(m, m.game.start());
}
function match(members) {
  const players = members.slice();
  for (const ws of players) { ws.room = null; ws.match = null; }
  // 자리는 무작위
  for (let i=players.length-1;i>0;i--) { const j = randomInt(i+1); [players[i],players[j]] = [players[j],players[i]]; }
  const m = { players, rematch:new Set() };
  for (const ws of players) ws.match = m;
  newGame(m);
}

const handlers = {
  random(ws, msg) {
    const size = sizeOf(msg.size);
    leave(ws);
    queues[size] = queues[size].filter(w => w.readyState === 1);
    queues[size].push(ws);
    if (queues[size].length < size) return tellQueue(size);
    match(queues[size].splice(0, size));
  },
  create(ws, msg) {
    const { pw } = msg, size = sizeOf(msg.size);
    if (typeof pw !== 'string' || !/^\d{4,8}$/.test(pw)) return error(ws, '비밀번호는 숫자 4~8자리예요.');
    leave(ws);
    if (rooms.size >= 500) return error(ws, '방이 너무 많아요. 잠시 후 다시 시도하세요.');
    let id; do id = String(randomInt(1000, 10000)); while (rooms.has(id));
    rooms.set(id, { members:[ws], size, pw, fails:0, lockedUntil:0 });
    ws.room = id; tellRoom(id); broadcastRooms();
  },
  join(ws, { room, pw }) {
    const id = String(room), r = rooms.get(id);
    if (!r || r.members.includes(ws)) return error(ws, '그런 방이 없어요.');
    if (Date.now() < r.lockedUntil) return error(ws, '비밀번호를 여러 번 틀려서 잠시 잠긴 방이에요.');
    if (r.pw !== pw) {
      if (++r.fails >= 5) { r.fails = 0; r.lockedUntil = Date.now() + 30000; }
      return error(ws, '비밀번호가 틀렸어요.');
    }
    leave(ws);
    r.members.push(ws); ws.room = id;
    if (r.members.length < r.size) { tellRoom(id); return broadcastRooms(); }
    rooms.delete(id); match(r.members); broadcastRooms();
  },
  rooms(ws) { send(ws, roomList()); },
  leave(ws) { leave(ws); },
  use(ws, { slot }) { act(ws, (g, seat) => g.use(seat, slot)); },
  shoot(ws, { target }) {
    act(ws, (g, seat) => {
      const pick = target === 'foe' ? 1 : KEYS[g.n].indexOf(target);
      return g.shoot(seat, pick);
    });
  },
  ready(ws) {
    const m = ws.match;
    if (m && m.players.indexOf(ws) === m.game.turn) startClock(m);
  },
  rematch(ws) {
    const m = ws.match;
    if (!m || !m.game.over || m.players.includes(null)) return;
    m.rematch.add(ws);
    if (m.rematch.size === m.players.length) return newGame(m);
    for (const p of m.players) if (p !== ws) send(p, { t:'rematchAsk' });
  }
};
function act(ws, fn) {
  const m = ws.match;
  if (!m) return;
  const seat = m.players.indexOf(ws);
  if (m.game.turn !== seat || m.game.over) return;
  stopClock(m);
  const events = fn(m.game, seat);
  if (events) deliver(m, events);
  armClock(m);
  if (!events) startClock(m);
}

wss.on('connection', ws => {
  ws.alive = true;
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg && Object.hasOwn(handlers, msg.t)) handlers[msg.t](ws, msg);
  });
  ws.on('close', () => leave(ws));
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log(`여섯 칸 승부: http://localhost:${PORT}`));
