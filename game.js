// 온라인 대전의 판정 (2인·4인). 탄환 순서는 서버만 알고, 각 플레이어에게는 알아야 할 것만 보낸다.
// 자리 번호가 1 커질수록 시계 방향의 다음 사람이다.
const { randomInt } = require('crypto');
const TYPES = ['glass','saw','potion','ammo','coin','receipt','cuffs','joker','lighter','real','bell','hourglass','blur'];
const POOL = ['glass','saw','potion','ammo','coin','cuffs','joker','bell','hourglass','blur'];  // 영수증에서 나올 수 있는 것
const SLOTS = 4;
// 데스매치: 목숨 1개, 탄환 15발. 목숨 1개에서는 의미가 없는 아이템은 빠진다
const RULES = { normal:{ hp:5, chambers:6, out:[] }, dm:{ hp:1, chambers:15, out:['saw','potion','coin','lighter'] } };
const LIMIT = 10000;
const rand = n => randomInt(n);
const coinFlip = () => rand(2) === 0;

class Game {
  constructor(n = 2, rule = 'normal') {
    this.n = n; this.rule = RULES[rule] ? rule : 'normal';
    Object.assign(this, { max:RULES[this.rule].hp, chambers:RULES[this.rule].chambers, out:RULES[this.rule].out });
    this.hp = Array(n).fill(this.max);
    this.inv = Array.from({length:n}, () => Array(SLOTS).fill(null));
    this.turn = rand(n); this.sawed = false; this.cuffs = null;   // cuffs: { p, mate }
    this.known = Array(n).fill(false); this.shells = []; this.pos = 0; this.over = false;
    this.burn = 0; this.lighterOut = false; this.limit = null;    // limit: { p, left }
    this.events = [];
  }
  // 일반전의 첫 판에는 아이템이 없다. 데스매치는 한 발이면 끝나므로 시작할 때 지급한다
  // first: 먼저 시작할 자리 (로비에서는 처음 앉은 사람)
  start(first) {
    if (Number.isInteger(first) && first >= 0 && first < this.n) this.turn = first;
    this.load(true); if (this.rule === 'dm') this.supply(); return this.flush();
  }
  supply() {
    const lists = {};
    for (let p=0;p<this.n;p++) if (this.alive(p)) { const l = this.roll(p,2); if (l.length) lists[p] = l; }
    if (Object.keys(lists).length) this.deal(lists);
  }
  // 아무것도 하지 않고 시간이 지나면 피해 없이 차례만 넘어간다
  skip() {
    if (this.over) return null;
    const p = this.turn; this.sawed = false; this.pass(); this.emit('skip', { seat:p });
    return this.flush();
  }
  sync() { this.emit('sync'); return this.flush(); }
  flush() { const e = this.events; this.events = []; return e; }
  emit(t, data = {}) {
    this.events.push({ t, ...data, snap: structuredClone({ rule:this.rule, hp:this.hp, inv:this.inv, turn:this.turn, sawed:this.sawed,
      cuffs:this.cuffs, known:this.known, shells:this.shells, pos:this.pos, over:this.over, burn:this.burn, limit:this.limit }) });
  }
  alive(p) { return this.hp[p] > 0; }
  next(p) { for (let k=1;k<this.n;k++) { const q = (p+k) % this.n; if (this.alive(q)) return q; } return p; }
  load(first) {
    const live = this.rule === 'dm' ? 4 + rand(5) : first ? 1 : 1 + rand(4);
    const shells = Array.from({length:this.chambers}, (_,i) => i < live);
    for (let i=this.chambers-1;i>0;i--) { const j = rand(i+1); [shells[i],shells[j]] = [shells[j],shells[i]]; }
    this.shells = shells; this.pos = 0; this.known.fill(false);
    this.inv = this.inv.map(row => row.map(it => it && it.fake ? null : it));
    this.emit('load', { live });
  }
  has(p, type) { return this.inv[p].some(it => it && it.type === type); }
  roll(p, n) {
    const list = [], taken = this.inv[p].map(Boolean), have = new Set(this.inv[p].filter(Boolean).map(it => it.type));
    for (let i=0;i<n;i++) {
      const slot = taken.indexOf(false); if (slot < 0) break;
      const ok = TYPES.filter(t => !have.has(t) && !this.out.includes(t) && !(t === 'lighter' && this.lighterOut)); if (!ok.length) break;
      const type = ok[rand(ok.length)];
      if (type === 'lighter') this.lighterOut = true;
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
      case 'potion': return this.hp[p] < this.max;
      case 'ammo': return this.pos > 0;
      case 'cuffs': return !this.cuffs || this.cuffs.p !== p;
      case 'lighter': return !this.burn;
      case 'bell': case 'blur': return this.pos < this.chambers;
      case 'hourglass': return !this.limit;
      case 'receipt': case 'real': return true;
      default: return false;
    }
  }
  verdict() {
    const n = this.liveLeft()*2 - (this.chambers - this.pos);
    return n > 0 ? 'live' : n < 0 ? 'blank' : 'even';
  }
  blurry() {
    const truth = this.shells.slice(this.pos, this.pos+2);
    if (coinFlip()) return truth;
    const all = truth.length === 2 ? [[true,true],[true,false],[false,true],[false,false]] : [[true],[false]];
    const wrong = all.filter(c => c.join() !== truth.join());
    return wrong[rand(wrong.length)];
  }
  use(p, slot) {
    if (this.over || this.turn !== p || !Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return null;
    const it = this.inv[p][slot];
    if (!this.canUse(p, it)) return null;
    const type = it.type, live = coinFlip(), front = coinFlip(), e = { seat:p, slot, item:type, live, front };
    this.inv[p][slot] = null;
    if (type === 'potion' && this.hp[p] === 1) e.expired = true;
    else if (type === 'glass') this.known[p] = true;
    else if (type === 'saw') this.sawed = true;
    else if (type === 'potion') this.hp[p] = Math.min(this.max, this.hp[p]+1);
    else if (type === 'ammo') {
      this.shells.shift(); this.pos--;
      this.shells.splice(this.pos + rand(this.shells.length - this.pos + 1), 0, live);
      this.known.fill(false);
    } else if (type === 'receipt' || type === 'real') {
      const pool = POOL.filter(t => !this.has(p,t) && !this.out.includes(t));
      e.got = pool[rand(pool.length)];
      this.inv[p][slot] = { type:e.got, fake:type === 'receipt' };
    } else if (type === 'cuffs') { e.other = this.next(p); this.cuffs = { p, mate:e.other }; }
    else if (type === 'joker') { e.seer = front ? p : this.next(p); this.known[e.seer] = true; }
    else if (type === 'lighter') this.burn = 4;
    else if (type === 'bell') e.told = this.verdict();
    else if (type === 'blur') e.seen = this.blurry();
    else if (type === 'hourglass') { e.other = this.next(p); this.limit = { p:e.other, left:LIMIT }; }
    this.emit('use', e);
    return this.flush();
  }
  pass() {
    if (this.burn) this.burn--;
    if (this.limit && this.limit.p === this.turn) this.limit = null;
    this.turn = this.next(this.turn); this.cuffs = null;
  }
  // 탈락자 정리. 한 명 이하만 남으면 끝
  bury() {
    for (let p=0;p<this.n;p++) if (!this.alive(p)) {
      this.inv[p].fill(null);
      if (this.limit && this.limit.p === p) this.limit = null;
    }
    this.over = this.hp.filter(h => h > 0).length < 2;
  }
  hit(p, amount) { this.hp[p] = Math.max(0, this.hp[p]-amount); }
  // pick: 0 이면 나, 1~n-1 이면 시계 방향으로 그만큼 떨어진 사람
  shoot(p, pick) {
    if (this.over || this.turn !== p || !Number.isInteger(pick) || pick < 0 || pick >= this.n) return null;
    const target = (p+pick) % this.n;
    if (!this.alive(target)) return null;
    const gunner = target === p ? this.next(p) : p;
    const live = this.shells[this.pos++], dmg = this.sawed ? 2 : 1;
    this.sawed = false; this.known.fill(false);
    const coinAt = live ? this.inv[target].findIndex(it => it && it.type === 'coin' && !it.fake) : -1;
    const coin = coinAt >= 0, pierce = coin && this.hp[target] === 1, hurt = live ? dmg - (coin && !pierce ? 1 : 0) : 0;
    if (coin) this.inv[target][coinAt] = null;
    const mate = this.cuffs && this.cuffs.p === target && this.alive(this.cuffs.mate) ? this.cuffs.mate : null;
    const share = mate === null ? 0 : hurt;
    const before = this.hp.slice();
    this.hit(target, hurt); if (share) this.hit(mate, share);
    const dead = this.hp.map((h,i) => h < 1 && before[i] > 0 ? i : -1).filter(i => i >= 0);
    const again = !live && target === p;
    this.bury();
    this.emit('shoot', { seat:p, target, gunner, live, coinAt, coin, pierce, hurt, mate, share, dead });
    if (this.over) return this.flush();
    if (!this.liveLeft()) this.reload();
    if (!again || !this.alive(p)) this.pass();
    this.emit('turn');
    return this.flush();
  }
  reload() {
    this.load(false);
    if (!this.burn) this.supply();
  }
  // 모래시계 시간 초과
  timeout() {
    if (this.over || !this.limit || this.limit.p !== this.turn) return null;
    const p = this.turn, mate = this.cuffs && this.cuffs.p === p && this.alive(this.cuffs.mate) ? this.cuffs.mate : null;
    const before = this.hp.slice();
    this.hit(p, 1); if (mate !== null) this.hit(mate, 1);
    const dead = this.hp.map((h,i) => h < 1 && before[i] > 0 ? i : -1).filter(i => i >= 0);
    this.limit = null; this.bury();
    if (!this.over) this.pass();
    this.emit('timeout', { seat:p, mate, share:mate === null ? 0 : 1, dead });
    return this.flush();
  }
  // 게임 중에 나간 사람은 탈락
  drop(p) {
    if (this.over || !this.alive(p)) return null;
    this.hp[p] = 0; this.bury();
    if (this.cuffs && (this.cuffs.p === p || this.cuffs.mate === p)) this.cuffs = null;
    if (!this.over && this.turn === p) { this.sawed = false; this.pass(); }
    this.emit('drop', { seat:p });
    return this.flush();
  }
}

// 한 플레이어의 눈으로 바꾼다. 2인: me, ai(맞은편) / 4인: me, l(왼쪽), ai(맞은편), r(오른쪽)
const KEYS = { 2:['me','ai'], 4:['me','l','ai','r'] };
function view(event, seat) {
  const { snap, ...e } = event, n = snap.hp.length;
  const key = p => KEYS[n][(p - seat + n) % n];
  const byKey = f => Object.fromEntries(Array.from({length:n}, (_,p) => [key(p), f(p)]));
  const known = snap.known[seat];
  // 안 나간 탄의 순서는 숨기고 개수만 맞춘다
  const rest = snap.shells.slice(snap.pos);
  let live = rest.filter(Boolean).length;
  const hidden = rest.map(() => false);
  if (known) { hidden[0] = rest[0]; if (rest[0]) live--; }
  for (let i = known ? 1 : 0; i < hidden.length && live > 0; i++, live--) hidden[i] = true;
  // 남의 진짜·가짜 영수증은 같은 것으로 보인다
  const mask = (p, t) => p !== seat && t === 'real' ? 'receipt' : t;
  e.s = { rule:snap.rule, hp:byKey(p => snap.hp[p]), inv:byKey(p => snap.inv[p].map(it => it && { type:mask(p, it.type), fake: p === seat && it.fake })),
    turn:key(snap.turn), sawed:snap.sawed,
    cuffs: snap.cuffs ? key(snap.cuffs.p) : null, mate: snap.cuffs ? key(snap.cuffs.mate) : null,
    known:{ me:known }, burn:snap.burn, limit: snap.limit && { w:key(snap.limit.p), left:snap.limit.left },
    shells: snap.shells.slice(0, snap.pos).concat(hidden), pos:snap.pos, over:snap.over };
  if (e.t === 'use' && e.seat !== seat) { e.item = mask(e.seat, e.item); delete e.got; delete e.told; delete e.seen; }
  if (e.lists) e.lists = Object.fromEntries(Object.entries(e.lists).map(([p,l]) => [key(+p), l.map(d => ({ ...d, type:mask(+p, d.type) }))]));
  for (const k of ['seat','target','gunner','other','seer','mate']) if (typeof e[k] === 'number') e[k] = key(e[k]);
  if (e.dead) e.dead = e.dead.map(key);
  return e;
}
module.exports = { Game, view, KEYS };
