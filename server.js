const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomInt } = require('crypto');
const { WebSocketServer } = require('ws');
const { Game, view } = require('./game');

const PORT = process.env.PORT || 3000;
const PAGE = path.join(__dirname, 'public', 'index.html');

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url !== '/' && url !== '/index.html') { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type':'text/html; charset=utf-8', 'cache-control':'no-cache' });
  fs.createReadStream(PAGE).pipe(res);
});

const wss = new WebSocketServer({ server, maxPayload: 1024 });
const rooms = new Map();   // 방 번호 → { host, pw, fails, lockedUntil }
let waiting = null;        // 랜덤 매칭 대기자

const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
const error = (ws, msg) => send(ws, { t:'error', msg });
const roomList = () => ({ t:'rooms', list:[...rooms.keys()] });
const broadcastRooms = () => { for (const ws of wss.clients) if (!ws.match) send(ws, roomList()); };

// 대기 중이거나 게임 중인 상태를 모두 정리한다
function leave(ws) {
  if (waiting === ws) waiting = null;
  if (ws.room) { rooms.delete(ws.room); ws.room = null; broadcastRooms(); }
  const m = ws.match;
  if (!m) return;
  for (const p of m.players) p.match = null;
  const other = m.players.find(p => p !== ws);
  send(other, { t:'left' });
}
function deliver(m, events) {
  m.players.forEach((ws, seat) => send(ws, { t:'ev', events: events.map(e => view(e, seat)) }));
}
function newGame(m) {
  m.game = new Game(); m.rematch.clear();
  for (const ws of m.players) send(ws, { t:'matched' });
  deliver(m, m.game.start());
}
function match(a, b) {
  leave(a); leave(b);
  const m = { players:[a,b], rematch:new Set() };
  a.match = b.match = m;
  newGame(m);
}

const handlers = {
  random(ws) {
    leave(ws);
    if (waiting && waiting.readyState === 1) return match(waiting, ws);
    waiting = ws; send(ws, { t:'waiting' });
  },
  create(ws, { pw }) {
    if (typeof pw !== 'string' || !/^\d{4,8}$/.test(pw)) return error(ws, '비밀번호는 숫자 4~8자리예요.');
    leave(ws);
    if (rooms.size >= 500) return error(ws, '방이 너무 많아요. 잠시 후 다시 시도하세요.');
    let id; do id = String(randomInt(1000, 10000)); while (rooms.has(id));
    rooms.set(id, { host:ws, pw, fails:0, lockedUntil:0 });
    ws.room = id; send(ws, { t:'waiting', room:id }); broadcastRooms();
  },
  join(ws, { room, pw }) {
    const r = rooms.get(String(room));
    if (!r || r.host === ws) return error(ws, '그런 방이 없어요.');
    if (Date.now() < r.lockedUntil) return error(ws, '비밀번호를 여러 번 틀려서 잠시 잠긴 방이에요.');
    if (r.pw !== pw) {
      if (++r.fails >= 5) { r.fails = 0; r.lockedUntil = Date.now() + 30000; }
      return error(ws, '비밀번호가 틀렸어요.');
    }
    match(r.host, ws);
  },
  rooms(ws) { send(ws, roomList()); },
  leave(ws) { leave(ws); },
  use(ws, { slot }) { act(ws, (g, seat) => g.use(seat, slot)); },
  shoot(ws, { target }) { act(ws, (g, seat) => g.shoot(seat, target)); },
  rematch(ws) {
    const m = ws.match;
    if (!m || !m.game.over) return;
    m.rematch.add(ws);
    if (m.rematch.size === 2) return newGame(m);
    send(m.players.find(p => p !== ws), { t:'rematchAsk' });
  }
};
function act(ws, fn) {
  const m = ws.match;
  if (!m) return;
  const events = fn(m.game, m.players.indexOf(ws));
  if (events) deliver(m, events);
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
