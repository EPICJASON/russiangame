// AI 좌석의 판단. 사람이 볼 수 있는 것과 자기가 확인한 것만 안다.
const rand = n => Math.random() * n | 0;

// 이번에 할 행동 하나를 고른다. memo 는 자리마다 남는 기억
function decide(game, p, memo) {
  memo.tried = memo.tried || new Set();
  const tryUse = (type, chance) => {
    const slot = game.inv[p].findIndex(it => it && it.type === type && !it.fake);
    if (slot < 0 || memo.tried.has(type) || !game.canUse(p, game.inv[p][slot])) return -1;
    memo.tried.add(type);
    return Math.random() < chance ? slot : -1;
  };
  const known = game.known[p], live = known && game.shells[game.pos];
  const plan = [['potion',.5],['lighter',.6],['receipt',.7],['real',.8],['glass',.5],['bell',.6],['blur',.5],
    ['hourglass',.6],['joker',.6],['ammo',.35],['cuffs', !known && game.hp[p] <= game.hp[game.next(p)] ? .6 : 0],['saw', known ? (live ? 1 : 0) : .25]];
  for (const [type, chance] of plan) {
    const slot = tryUse(type, chance);
    if (slot >= 0) return { use:slot };
  }
  const selfChance = memo.hint === true ? .15 : memo.hint === false ? .85 : game.cuffs && game.cuffs.p === p ? .65 : .5;
  if (known ? !live : Math.random() < selfChance) return { pick:0 };
  // 목숨이 적은 상대를 조금 더 노린다
  const foes = [];
  for (let k = 1; k < game.n; k++) if (game.alive((p + k) % game.n)) foes.push(k);
  const low = Math.min(...foes.map(k => game.hp[(p + k) % game.n]));
  const weak = foes.filter(k => game.hp[(p + k) % game.n] === low);
  const list = Math.random() < .6 ? weak : foes;
  return { pick:list[rand(list.length)] };
}

// 아이템이나 발사 결과에서 알게 된 것을 기억한다
function remember(events, memos) {
  for (const e of events) {
    if (e.t === 'use') {
      const memo = memos[e.seat];
      if (e.told && e.told !== 'even') memo.hint = e.told === 'live';
      if (e.seen) memo.hint = e.seen[0];
      if (e.item === 'ammo') for (const m of memos) delete m.hint;
    }
    if (e.t === 'shoot' || e.t === 'load' || e.t === 'timeout' || e.t === 'skip') for (const m of memos) { delete m.hint; delete m.tried; }
  }
}
module.exports = { decide, remember };
