/**
 * 집밥 월드컵 순위 계산 — 화면과 서버가 같이 쓰는 순수 함수(입력을 바꾸지 않고 새 상태를 돌려준다).
 *
 * 1단계 월드컵(phase 'cup'): 단판 토너먼트. 대진표를 섞은 결과 그대로 상태에 적어 두어 이어 하기가 늘 같다.
 *   대진표 크기는 2의 거듭제곱이고, 모자라는 자리(null)는 첫 라운드에 고르게 퍼진 부전승이다.
 * 2단계 잔순위(phase 'rank'): 1등부터 놓고 나머지를 월드컵에서 멀리 간 순서로 하나씩 이분 탐색해 끼운다.
 *   월드컵 결과로 범위를 좁힌다(진 상대 아래, 이긴 상대 위). 새 사진은 대기 목록 끝에 붙어 전체 범위에서 찾는다.
 */

export interface CookState {
  v: 1;
  phase: 'cup' | 'rank';
  /** 대진표(길이 2^k, null = 빈자리) */
  slots: (number | null)[];
  /** 월드컵에서 고른 결과 [이긴 사진, 진 사진], 고른 순서 */
  results: [number, number][];
  /** 정해진 순위(앞이 1등) */
  order: number[];
  /** 아직 못 넣은 사진. 맨 앞이 지금 자리를 찾는 사진 */
  queue: number[];
  /** queue[0]이 들어갈 수 있는 자리 [lo, hi] — order의 몇 번째 앞에 끼울지 */
  range: [number, number] | null;
  /** 되돌리기: 고르기 직전의 range와, 그 한 번으로 order에 들어간 사진들 */
  undo: { range: [number, number]; moved: number[] }[];
}

export type CookQuestion =
  | { kind: 'cup'; pair: [number, number]; round: string; match: number; matches: number; next: number[]; done: number; total: number }
  | { kind: 'winner'; id: number }
  | { kind: 'rank'; pair: [number, number]; no: number; total: number; next: number[] }
  | { kind: 'done' };

const UNDO_MAX = 20;
const MAX_PHOTOS = 4096;

// ---------- 월드컵 ----------

export function startCup(ids: number[], random: () => number = Math.random): CookState {
  const shuffled = [...new Set(ids)];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  let size = 1;
  while (size < shuffled.length) size *= 2;
  // 두 자리씩 한 대결: 앞자리는 모두 채우고, 남은 사진을 뒷자리에 고르게 퍼뜨린다
  const half = Math.floor(size / 2);
  const rest = shuffled.length - half;
  const slots: (number | null)[] = half === 0 ? [shuffled[0] ?? null] : [];
  let used = half;
  for (let i = 0; i < half; i++) {
    const filled = Math.floor(((i + 1) * rest) / half) > Math.floor((i * rest) / half);
    slots.push(shuffled[i], filled ? shuffled[used++] : null);
  }
  return { v: 1, phase: 'cup', slots, results: [], order: [], queue: [], range: null, undo: [] };
}

/** 부전승이 낀 첫 라운드는 '예선' — 24장으로 시작하는데 '32강'이라고 하면 이상하다. */
function roundName(size: number, matches: number, first: boolean): string {
  if (first && matches * 2 < size) return '예선';
  return size === 2 ? '결승' : size === 4 ? '준결승' : `${size}강`;
}

/** 대진표를 결과대로 다시 치른다. 빈자리(부전승·빠진 사진)와 만나면 그냥 올라간다. */
function playCup(state: CookState): { question: CookQuestion; losers: number[] } {
  const beat = new Set(state.results.map(([w, l]) => `${w}>${l}`));
  const total = state.slots.filter(id => id !== null).length - 1;
  let slots = state.slots;
  let losers: number[] = [];
  let done = 0;
  while (slots.length > 1) {
    const up: (number | null)[] = [];
    const lost: number[] = [];
    const waiting: [number, number][] = [];
    for (let i = 0; i < slots.length; i += 2) {
      const a = slots[i];
      const b = slots[i + 1];
      if (a === null || b === null) up.push(a ?? b);
      else if (beat.has(`${a}>${b}`)) { up.push(a); lost.push(b); }
      else if (beat.has(`${b}>${a}`)) { up.push(b); lost.push(a); }
      else waiting.push([a, b]);
    }
    done += lost.length;
    if (waiting.length > 0) {
      const matches = lost.length + waiting.length;
      return {
        question: {
          kind: 'cup', pair: waiting[0], round: roundName(slots.length, matches, slots === state.slots),
          match: lost.length + 1, matches, next: waiting.slice(1, 3).flat(), done, total,
        },
        losers: [],
      };
    }
    losers = [...lost, ...losers];
    slots = up;
  }
  return { question: slots[0] === null ? { kind: 'done' } : { kind: 'winner', id: slots[0] }, losers };
}

/** 1등을 확정하고 나머지를 월드컵에서 멀리 간 순서로 대기 목록에 넣는다. */
export function confirmWinner(state: CookState, liveIds: number[]): CookState {
  const { question, losers } = playCup(state);
  if (state.phase !== 'cup' || question.kind !== 'winner') return state;
  return reconcile({ ...state, phase: 'rank', order: [question.id], queue: losers, range: null, undo: [] }, liveIds)!;
}

// ---------- 잔순위 ----------

/** 월드컵 결과로 알 수 있는 자리 범위. 진 상대가 순위에 없으면(빠졌거나 아직) 그 상대를 이긴 사진까지 거슬러 본다. */
function startRange(id: number, order: number[], results: [number, number][]): [number, number] {
  const at = new Map(order.map((x, i) => [x, i]));
  let lo = 0;
  let hi = order.length;
  const seen = new Set([id]);
  const climb = [id];
  while (climb.length > 0) {
    const x = climb.pop()!;
    for (const [w, l] of results) {
      if (l !== x || seen.has(w)) continue;
      seen.add(w);
      const i = at.get(w);
      if (i === undefined) climb.push(w);
      else lo = Math.max(lo, i + 1);
    }
  }
  for (const [w, l] of results) {
    if (w === id && at.has(l)) hi = Math.min(hi, at.get(l)!);
  }
  // 앞뒤가 안 맞게 고른 경우 → 진 상대 바로 아래
  return [lo, Math.max(lo, hi)];
}

/** 더 물을 것이 없는 사진을 차례로 순위에 넣고, 다음에 물을 사진의 범위를 정한다. */
function settle(state: CookState): { state: CookState; moved: number[] } {
  const order = [...state.order];
  const queue = [...state.queue];
  const moved: number[] = [];
  let range = state.range;
  while (queue.length > 0) {
    range ??= startRange(queue[0], order, state.results);
    if (range[0] < range[1]) break;
    const id = queue.shift()!;
    order.splice(range[0], 0, id);
    moved.push(id);
    range = null;
  }
  return { state: { ...state, order, queue, range }, moved };
}

const middle = ([lo, hi]: [number, number]) => (lo + hi) >> 1;

// ---------- 화면이 쓰는 것 ----------

export function question(state: CookState): CookQuestion {
  if (state.phase === 'cup') return playCup(state).question;
  if (state.queue.length === 0 || !state.range) return { kind: 'done' };
  const [lo, hi] = state.range;
  const mid = middle(state.range);
  // 어느 쪽을 골라도 다음에 만날 수 있는 두 사진 + 다음 차례 사진
  const next = [middle([lo, mid]), middle([mid + 1, hi])].map(i => state.order[i]);
  return {
    kind: 'rank',
    pair: [state.queue[0], state.order[mid]],
    no: state.order.length + 1,
    total: state.order.length + state.queue.length,
    next: [...new Set([...next, state.queue[1]])].filter(id => id !== undefined && id !== state.order[mid]),
  };
}

/** 지금 대결에서 왼쪽(위, 0) 또는 오른쪽(아래, 1)을 고른다. */
export function pick(state: CookState, side: 0 | 1): CookState {
  const q = question(state);
  if (q.kind === 'cup') return { ...state, results: [...state.results, [q.pair[side], q.pair[1 - side]]] };
  if (q.kind !== 'rank') return state;
  const before = state.range!;
  const mid = middle(before);
  const range: [number, number] = side === 0 ? [before[0], mid] : [mid + 1, before[1]];
  const next = settle({ ...state, range });
  return { ...next.state, undo: [...state.undo, { range: before, moved: next.moved }].slice(-UNDO_MAX) };
}

export function canUndo(state: CookState): boolean {
  return state.phase === 'cup' ? state.results.length > 0 : state.undo.length > 0;
}

export function undo(state: CookState): CookState {
  if (!canUndo(state)) return state;
  if (state.phase === 'cup') return { ...state, results: state.results.slice(0, -1) };
  const last = state.undo[state.undo.length - 1];
  return {
    ...state,
    order: state.order.filter(id => !last.moved.includes(id)),
    queue: [...last.moved, ...state.queue],
    range: last.range,
    undo: state.undo.slice(0, -1),
  };
}

/** 앞으로 몇 번 더 골라야 하는지. 잔순위는 매번 가운데쯤에 끼워진다고 보고 셈한 어림값이다(실제 평균과 3% 안쪽으로 맞춘 비율 1.07). */
export function picksLeft(state: CookState): number {
  if (state.phase === 'cup') {
    const q = question(state);
    return q.kind === 'cup' ? q.total - q.done : 0;
  }
  let picks = 0;
  const order = [...state.order];
  state.queue.forEach((id, i) => {
    const range = (i === 0 && state.range) || startRange(id, order, state.results);
    picks += Math.log2(range[1] - range[0] + 1);
    order.splice(middle(range), 0, id);
  });
  return Math.round(picks * 1.07);
}

/** 순위를 못 정한 요리가 모두 월드컵 뒤에 새로 들어온 것인가 */
export function onlyNewLeft(state: CookState): boolean {
  return state.queue.length > 0 && state.queue.every(id => !state.slots.includes(id));
}

/**
 * 지금 후보(liveIds)에 상태를 맞춘다. 빠진 사진은 대진표·순위·대기 목록에서 빼고, 새 사진은 대기 목록 끝에 붙인다.
 * 월드컵 도중에 들어온 새 사진은 1등을 정할 때 대기 목록으로 간다. 아직 하나도 안 골랐으면 null(처음부터 새 대진표).
 */
export function reconcile(state: CookState | null, liveIds: number[]): CookState | null {
  if (!state) return null;
  const live = new Set(liveIds);
  if (state.phase === 'cup') {
    const results = state.results.filter(r => r.every(id => live.has(id)));
    if (results.length === 0) return null;
    return { ...state, results, slots: state.slots.map(id => (id !== null && live.has(id) ? id : null)) };
  }

  const order = state.order.filter(id => live.has(id));
  const queue = state.queue.filter(id => live.has(id));
  const removed = order.length !== state.order.length || queue.length !== state.queue.length;
  let range = state.range;
  if (range && queue[0] !== state.queue[0]) range = null;
  if (range && removed) {
    const gone = (end: number) => state.order.slice(0, end).filter(id => !live.has(id)).length;
    range = [range[0] - gone(range[0]), range[1] - gone(range[1])];
  }
  const known = new Set([...order, ...queue]);
  queue.push(...liveIds.filter(id => !known.has(id)));
  const next = settle({ ...state, order, queue, range });
  // 자리 번호가 밀렸으면 예전 되돌리기 기록은 맞지 않는다
  return removed || next.moved.length > 0 ? { ...next.state, undo: [] } : next.state;
}

/** 두 사람 순위의 평균 순. 한 사람만 정한 사진은 그 순위를 쓴다. 같으면 더 높이 준 쪽, 그다음 id 순. */
export function combineOrders(a: number[], b: number[]): number[] {
  const ranks = new Map<number, number[]>();
  for (const order of [a, b]) order.forEach((id, i) => ranks.set(id, [...(ranks.get(id) ?? []), i + 1]));
  const score = (r: number[]) => r.reduce((s, x) => s + x, 0) / r.length;
  return [...ranks]
    .sort(([idA, x], [idB, y]) => score(x) - score(y) || Math.min(...x) - Math.min(...y) || idA - idB)
    .map(([id]) => id);
}

// ---------- 저장된 값 읽기 ----------

const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
const isIdList = (x: unknown): x is number[] =>
  Array.isArray(x) && x.length <= MAX_PHOTOS && x.every(isId) && new Set(x).size === x.length;

/** 저장·전송된 JSON을 확인해 상태로 읽는다. 모양이 틀리면 null. */
export function parseState(raw: unknown): CookState | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<CookState>;
  if (s.v !== 1 || (s.phase !== 'cup' && s.phase !== 'rank')) return null;
  if (!Array.isArray(s.slots) || s.slots.length < 1 || (s.slots.length & (s.slots.length - 1)) !== 0) return null;
  if (!isIdList(s.slots.filter(id => id !== null))) return null;
  const isPair = (r: unknown): r is [number, number] => Array.isArray(r) && r.length === 2 && r.every(isId) && r[0] !== r[1];
  if (!Array.isArray(s.results) || s.results.length > MAX_PHOTOS || !s.results.every(isPair)) return null;
  if (!isIdList(s.order) || !isIdList(s.queue) || !isIdList([...s.order, ...s.queue])) return null;
  const isRange = (r: unknown, max: number): r is [number, number] =>
    Array.isArray(r) && r.length === 2 && r.every(n => Number.isInteger(n)) && r[0] >= 0 && r[0] <= r[1] && r[1] <= max;
  const size = s.order.length;
  if (s.range !== null && !isRange(s.range, size)) return null;
  if (!Array.isArray(s.undo) || s.undo.length > UNDO_MAX) return null;
  if (!s.undo.every(u => u && isRange(u.range, size) && isIdList(u.moved))) return null;
  return {
    v: 1, phase: s.phase, slots: s.slots, results: s.results, order: s.order, queue: s.queue, range: s.range,
    undo: s.undo.map(u => ({ range: u.range, moved: u.moved })),
  };
}
