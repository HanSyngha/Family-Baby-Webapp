import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUndo, combineOrders, confirmWinner, parseState, pick, picksLeft, question, reconcile, startCup, undo,
  type CookState,
} from '../src/lib/cookRank.js';

const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(list: number[], random: () => number) {
  return [...list].map(x => [random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
}
/** 정답 순서(앞이 1등)대로 고르는 사람 */
const byTruth = (truth: number[]) => {
  const at = new Map(truth.map((x, i) => [x, i]));
  return ([a, b]: [number, number]): 0 | 1 => (at.get(a)! < at.get(b)! ? 0 : 1);
};
const saveAndLoad = (s: CookState) => parseState(JSON.parse(JSON.stringify(s)))!;

function run(state: CookState, live: number[], choose: (pair: [number, number]) => 0 | 1, each?: (s: CookState) => CookState) {
  let s = state;
  let cup = 0;
  let rank = 0;
  for (let guard = 0; guard < 5000; guard++) {
    const q = question(s);
    if (q.kind === 'done') return { s, cup, rank };
    if (q.kind === 'winner') { s = confirmWinner(s, live); continue; }
    if (q.kind === 'cup') cup++; else rank++;
    s = pick(s, choose(q.pair));
    if (each) s = each(s);
  }
  throw new Error('끝나지 않음');
}

test('정답이 있는 사람이 끝까지 고르면 정확히 그 순서가 나온다', () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 24, 33, 64, 100]) {
    for (let seed = 1; seed <= 20; seed++) {
      const random = rng(seed * 1000 + n);
      const truth = shuffled(ids(n), random);
      const { s, cup } = run(startCup(ids(n), random), ids(n), byTruth(truth));
      assert.deepEqual(s.order, truth, `n=${n} seed=${seed}`);
      assert.equal(cup, n - 1, `월드컵은 늘 n-1번 (n=${n})`);
      assert.equal(s.queue.length, 0);
    }
  }
});

test('고르는 횟수가 N·log2(N)보다 적고, 남은 횟수 어림이 실제와 비슷하다', () => {
  for (const n of [24, 64, 100]) {
    const totals: number[] = [];
    const ranks: number[] = [];
    let guess = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const random = rng(seed * 77 + n);
      const truth = shuffled(ids(n), random);
      const choose = byTruth(truth);
      let s = startCup(ids(n), random);
      while (question(s).kind === 'cup') s = pick(s, choose((question(s) as { pair: [number, number] }).pair));
      s = confirmWinner(s, ids(n));
      guess += picksLeft(s);
      const { rank } = run(s, ids(n), choose);
      ranks.push(rank);
      totals.push(n - 1 + rank);
    }
    const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    console.log(`N=${n}: 월드컵 ${n - 1} + 잔순위 평균 ${avg(ranks).toFixed(1)} (${Math.min(...ranks)}~${Math.max(...ranks)}), 합 ${avg(totals).toFixed(1)}, `
      + `N·log2N ${(n * Math.log2(n)).toFixed(0)}, 어림 ${(guess / 200).toFixed(1)}`);
    assert.ok(Math.max(...totals) < n * Math.log2(n), `n=${n}`);
    assert.ok(Math.abs(guess / 200 - avg(ranks)) < avg(ranks) * 0.05, `어림 n=${n}`);
  }
});

test('부전승은 첫 라운드에 고르게 퍼지고 라운드 이름이 장수에 맞는다', () => {
  const rounds = (n: number) => {
    const names: string[] = [];
    run(startCup(ids(n), rng(n)), ids(n), () => 0, s => {
      const q = question(s);
      if (q.kind === 'cup') names.push(`${q.round} ${q.match}/${q.matches}`);
      return s;
    });
    const first = question(startCup(ids(n), rng(n)));
    assert.equal(first.kind, 'cup');
    return [`${(first as any).round} 1/${(first as any).matches}`, ...names];
  };
  assert.deepEqual(rounds(2), ['결승 1/1']);
  assert.deepEqual(rounds(3), ['예선 1/1', '결승 1/1']);
  assert.deepEqual(rounds(4), ['준결승 1/2', '준결승 2/2', '결승 1/1']);
  assert.deepEqual(rounds(5), ['예선 1/1', '준결승 1/2', '준결승 2/2', '결승 1/1']);
  assert.deepEqual(rounds(8).slice(0, 5), ['8강 1/4', '8강 2/4', '8강 3/4', '8강 4/4', '준결승 1/2']);
  const r24 = rounds(24);
  assert.equal(r24[0], '예선 1/8');
  assert.equal(r24[8], '16강 1/8');
  assert.equal(r24[22], '결승 1/1');
  // 빈자리끼리 만나는 대결이 없다
  for (const n of [3, 5, 9, 24, 33, 100]) {
    const { slots } = startCup(ids(n), rng(n));
    for (let i = 0; i < slots.length; i += 2) assert.notEqual(slots[i], null);
  }
});

test('매번 저장했다 불러와도, 중간에 되돌렸다 다시 골라도 결과가 같다', () => {
  const n = 33;
  for (let seed = 1; seed <= 10; seed++) {
    const random = rng(seed);
    const truth = shuffled(ids(n), random);
    const choose = byTruth(truth);
    const flip = rng(seed + 99);
    const { s } = run(startCup(ids(n), random), ids(n), choose, state => {
      let cur = saveAndLoad(state);
      assert.deepEqual(cur, state);
      if (flip() < 0.3) {
        // 1~3번 되돌리면 그때 물었던 대결이 그대로 다시 나온다
        const back = 1 + Math.floor(flip() * 3);
        for (let i = 0; i < back && canUndo(cur); i++) cur = undo(cur);
        cur = reconcile(cur, ids(n)) ?? cur;
      }
      return cur;
    });
    assert.deepEqual(s.order, truth);
  }
});

test('되돌리기는 고르기 직전 상태로 정확히 돌아간다(최근 20번)', () => {
  const random = rng(5);
  const live = ids(24);
  const truth = shuffled(live, random);
  const choose = byTruth(truth);
  let s = startCup(live, random);
  while (question(s).kind === 'cup') {
    const before = s;
    s = pick(s, choose((question(s) as any).pair));
    assert.deepEqual(undo(s), before);
  }
  s = confirmWinner(s, live);
  assert.equal(canUndo(s), false, '1등을 정한 것은 되돌리지 않는다');
  const trail: CookState[] = [];
  while (question(s).kind === 'rank') { trail.push(s); s = pick(s, choose((question(s) as any).pair)); }
  let back = s;
  for (let i = 0; i < 20; i++) {
    back = undo(back);
    const want = trail[trail.length - 1 - i];
    assert.deepEqual({ ...back, undo: [] }, { ...want, undo: [] });
  }
  assert.equal(canUndo(back), false);
});

test('월드컵 도중에 후보가 빠지거나 더해져도 끝까지 간다', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = rng(seed);
    let live = ids(24);
    const truth = shuffled(ids(30), random);
    const choose = byTruth(truth);
    let s = startCup(live, random);
    let extra = 25;
    for (let guard = 0; guard < 2000; guard++) {
      const q = question(s);
      if (q.kind === 'done') break;
      if (q.kind === 'winner') { s = confirmWinner(s, live); continue; }
      s = pick(s, choose(q.pair));
      const roll = random();
      if (roll < 0.06 && live.length > 6) live = live.filter(id => id !== live[Math.floor(random() * live.length)]);
      else if (roll < 0.12 && extra <= 30) live = [...live, extra++];
      s = saveAndLoad(reconcile(s, live) ?? startCup(live, random));
      if (random() < 0.1) s = undo(s);
      s = reconcile(s, live) ?? startCup(live, random);
    }
    assert.deepEqual([...s.order].sort((a, b) => a - b), [...live].sort((a, b) => a - b));
    // 중간에 몇 장이 빠져도 남은 것끼리의 순서는 정답과 같다
    assert.deepEqual(s.order, truth.filter(id => live.includes(id)), `seed=${seed}`);
  }
});

test('다 정한 뒤 새 사진을 넣으면 약 log2(N)번으로 제자리에 들어간다', () => {
  const random = rng(11);
  const truth = shuffled(ids(66), random);
  const live = ids(64);
  const { s } = run(startCup(live, random), live, byTruth(truth));
  const more = reconcile(s, [...live, 65, 66])!;
  assert.deepEqual(more.queue, [65, 66]);
  const left = picksLeft(more);
  assert.ok(left >= 12 && left <= 14, String(left));
  const done = run(more, [...live, 65, 66], byTruth(truth));
  assert.deepEqual(done.s.order, truth);
  assert.ok(done.rank >= 12 && done.rank <= 14);
});

test('빈 순위에 새 사진이 오면 묻지 않고 그대로 들어간다', () => {
  const live = [1, 2];
  let { s } = run(startCup(live, rng(1)), live, () => 0);
  s = reconcile(s, [])!;
  assert.deepEqual([s.order, s.queue, s.undo, question(s).kind], [[], [], [], 'done']);
  s = reconcile(s, [7, 8])!;
  assert.deepEqual([s.order, s.queue], [[7], [8]]);
  assert.deepEqual((question(s) as any).pair, [8, 7]);
});

test('일관되지 않게 골라도 멈추지 않고 끝나며 사진이 빠지거나 겹치지 않는다', () => {
  for (const n of [5, 24, 64]) {
    for (let seed = 1; seed <= 30; seed++) {
      const random = rng(seed * 31 + n);
      const { s, cup, rank } = run(startCup(ids(n), random), ids(n), () => (random() < 0.5 ? 0 : 1));
      assert.deepEqual([...s.order].sort((a, b) => a - b), ids(n));
      assert.ok(cup + rank < n * Math.log2(n) + n);
    }
  }
});

test('월드컵 결과가 서로 모순이면 진 상대 바로 아래에 둔다', () => {
  // 3은 1에게 졌는데(→ 1 아래) 2는 이겼다(→ 2 위). 그런데 순위는 2가 1보다 위라 맞는 자리가 없다.
  const s: CookState = {
    v: 1, phase: 'rank', slots: [1, 2], results: [[1, 3], [3, 2]], order: [2, 1, 4], queue: [3], range: null, undo: [],
  };
  assert.deepEqual(reconcile(s, [1, 2, 3, 4])!.order, [2, 1, 3, 4]);
});

test('하나도 안 고른 월드컵은 후보가 바뀌면 처음부터 다시 짠다', () => {
  assert.equal(reconcile(startCup([1, 2, 3, 4]), [1, 2, 3, 4, 5]), null);
  assert.equal(reconcile(null, [1]), null);
});

test('두 사람 순위 합치기: 평균 순, 한 사람만 정한 사진은 그 순위', () => {
  assert.deepEqual(combineOrders([1, 2, 3], [3, 2, 1]), [1, 3, 2]); // 셋 다 평균 2 → 더 높이 준 쪽(1등을 받은 1·3) 먼저
  assert.deepEqual(combineOrders([1, 2, 3], []), [1, 2, 3]);
  assert.deepEqual(combineOrders([], []), []);
  assert.deepEqual(combineOrders([1, 2, 3, 4], [2, 1, 4]), [1, 2, 3, 4]);
});

test('모양이 틀린 상태는 읽지 않는다', () => {
  const ok = startCup([1, 2, 3], rng(1));
  assert.deepEqual(parseState(ok), ok);
  for (const bad of [
    null, 3, 'x', [], {}, { ...ok, v: 2 }, { ...ok, phase: 'x' }, { ...ok, slots: [1, 2, 3] }, { ...ok, slots: [1, 1] },
    { ...ok, slots: [] }, { ...ok, results: [[1, 1]] }, { ...ok, results: [[1, '2']] }, { ...ok, order: [1, 1] }, { ...ok, order: [-1] },
    { ...ok, order: [1], queue: [1] }, { ...ok, range: [0, 9] }, { ...ok, range: [1, 0] }, { ...ok, undo: [{ range: [0, 0] }] }, { ...ok, undo: null },
  ]) assert.equal(parseState(bad), null, JSON.stringify(bad));
});
