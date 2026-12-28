// 온라인 대전의 판정. 탄환 순서는 서버만 알고, 각 플레이어에게는 알아야 할 것만 보낸다.
const { randomInt } = require('crypto');
const TYPES = ['glass','saw','potion','ammo','coin','receipt','cuffs','joker'];
const SLOTS = 6;
const rand = n => randomInt(n);
const coinFlip = () => rand(2) === 0;

class Game {
  constructor() {
    this.hp = [5,5];
    this.inv = [Array(SLOTS).fill(null), Array(SLOTS).fill(null)];
    this.turn = rand(2); this.sawed = false; this.cuffs = null;
    this.known = [false,false]; this.shells = []; this.pos = 0; this.over = false;
    this.events = [];
  }
  start() {
    this.load(true);   // 첫 판에는 아이템이 없다
    return this.flush();
  }
  flush() { const e = this.events; this.events = []; return e; }
  emit(t, data = {}) {
    this.events.push({ t, ...data, snap: structuredClone({ hp:this.hp, inv:this.inv, turn:this.turn, sawed:this.sawed,
      cuffs:this.cuffs, known:this.known, shells:this.shells, pos:this.pos, over:this.over }) });
  }
  load(first) {
    const live = first ? 1 : 1 + rand(4);
    const shells = Array.from({length:6}, (_,i) => i < live);
    for (let i=5;i>0;i--) { const j = rand(i+1); [shells[i],shells[j]] = [shells[j],shells[i]]; }
    this.shells = shells; this.pos = 0; this.known = [false,false];
    this.inv = this.inv.map(row => row.map(it => it && it.fake ? null : it));
    this.emit('load', { live });
  }
  has(p, type) { return this.inv[p].some(it => it && it.type === type); }
  roll(p, n, pool) {
    const list = [], taken = this.inv[p].map(Boolean), have = new Set(this.inv[p].filter(Boolean).map(it => it.type));
    for (let i=0;i<n;i++) {
      const slot = taken.indexOf(false); if (slot < 0) break;
      const ok = pool.filter(t => !have.has(t)); if (!ok.length) break;
      const type = ok[rand(ok.length)];
      list.push({type, slot}); taken[slot] = true; have.add(type);
    }
    return list;
  }
  deal(lists) {
    for (const p in lists) for (const d of lists[p]) this.inv[p][d.slot] = { type:d.type, fake:false };
    this.emit('draw', { lists });
  }
  liveLeft() { return this.shells.slice(this.pos).filter(Boolean).length; }
  canUse(p, it) {
    if (!it || it.fake) return false;
    switch (it.type) {
      case 'glass': case 'joker': return !this.known[p];
      case 'saw': return !this.sawed;
      case 'potion': return this.hp[p] < 5;
      case 'ammo': return this.pos > 0;
      case 'cuffs': return this.cuffs !== p;
      case 'receipt': return true;
      default: return false;
    }
  }
  use(p, slot) {
    if (this.over || this.turn !== p || !Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return null;
    const it = this.inv[p][slot];
    if (!this.canUse(p, it)) return null;
    const type = it.type, live = coinFlip(), front = coinFlip();
    this.inv[p][slot] = null;
    let fake = null;
    if (type === 'glass') this.known[p] = true;
    else if (type === 'saw') this.sawed = true;
    else if (type === 'potion') this.hp[p] = Math.min(5, this.hp[p]+1);
    else if (type === 'ammo') {
      this.shells.shift(); this.pos--;
      this.shells.splice(this.pos + rand(this.shells.length - this.pos + 1), 0, live);
      this.known = [false,false];
    } else if (type === 'receipt') {
      const pool = TYPES.filter(t => t !== 'receipt' && !this.has(p,t));
      fake = pool[rand(pool.length)];
      this.inv[p][slot] = { type:fake, fake:true };
    } else if (type === 'cuffs') this.cuffs = p;
    else if (type === 'joker') this.known[front ? p : 1-p] = true;
    this.emit('use', { seat:p, slot, item:type, live, front, fake });
    return this.flush();
  }
  shoot(p, pick) {
    if (this.over || this.turn !== p || (pick !== 'me' && pick !== 'foe')) return null;
    const other = 1-p, target = pick === 'me' ? p : other, gunner = target === p ? other : p;
    const live = this.shells[this.pos++], dmg = this.sawed ? 2 : 1;
    this.sawed = false; this.known = [false,false];
    const coinAt = live ? this.inv[target].findIndex(it => it && it.type === 'coin' && !it.fake) : -1;
    const coin = coinAt >= 0, hurt = live ? dmg - (coin ? 1 : 0) : 0;
    if (coin) this.inv[target][coinAt] = null;
    const mate = 1-target, share = this.cuffs === target ? hurt : 0;
    this.hp[target] = Math.max(0, this.hp[target]-hurt);
    this.hp[mate] = Math.max(0, this.hp[mate]-share);
    const again = !live && target === p;
    this.over = this.hp[0] < 1 || this.hp[1] < 1;
    this.emit('shoot', { seat:p, target, gunner, live, coinAt, coin, hurt, share });
    if (this.over) return this.flush();
    if (!this.liveLeft()) {
      this.load(false);
      const lists = { 0: this.roll(0,2,TYPES), 1: this.roll(1,2,TYPES) };
      if (lists[0].length || lists[1].length) this.deal(lists);
    }
    if (!again) { this.turn = other; this.cuffs = null; }
    this.emit('turn');
    return this.flush();
  }
}

// 한 플레이어의 눈으로 바꾼다: 자신은 'me', 상대는 'ai'(화면의 로봇 자리)
function view(event, seat) {
  const key = p => p === seat ? 'me' : 'ai';
  const { snap, ...e } = event;
  const known = snap.known[seat];
  // 안 나간 탄의 순서는 숨기고 개수만 맞춘다
  const rest = snap.shells.slice(snap.pos);
  let live = rest.filter(Boolean).length;
  const hidden = rest.map(() => false);
  if (known) { hidden[0] = rest[0]; if (rest[0]) live--; }
  for (let i = known ? 1 : 0; i < hidden.length && live > 0; i++, live--) hidden[i] = true;
  const inv = {};
  for (const p of [0,1]) inv[key(p)] = snap.inv[p].map(it => it && { type:it.type, fake: p === seat && it.fake });
  e.s = { hp:{ [key(0)]:snap.hp[0], [key(1)]:snap.hp[1] }, inv, turn:key(snap.turn), sawed:snap.sawed,
    cuffs: snap.cuffs === null ? null : key(snap.cuffs), known:{ me:known, ai:false },
    shells: snap.shells.slice(0, snap.pos).concat(hidden), pos:snap.pos, over:snap.over };
  if (e.lists) e.lists = Object.fromEntries(Object.entries(e.lists).map(([p,l]) => [key(+p), l]));
  for (const k of ['seat','target','gunner']) if (k in e) e[k] = key(e[k]);
  if (e.t === 'use' && e.seat !== 'me') e.fake = null;
  return e;
}
module.exports = { Game, view };
