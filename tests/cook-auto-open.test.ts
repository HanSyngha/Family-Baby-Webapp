import test from 'node:test';
import assert from 'node:assert/strict';
import { hasCookTodo } from '../src/lib/cookAutoOpen.js';
import { confirmWinner, onlyNewLeft, pick, question, reconcile, startCup, type CookState } from '../src/lib/cookRank.js';
import { withSubject } from '../src/lib/josa.js';

const ids = [1, 2, 3, 4, 5, 6];
/** 더 고를 것이 없을 때까지 앞엣것을 고른다 */
const play = (s: CookState): CookState => (['winner', 'done'].includes(question(s).kind) ? s : play(pick(s, 0)));

test('자동 창: 매길 사람에게, 모든 요리의 순위를 정할 때까지', () => {
  // 처음: 4장부터
  assert.equal(hasCookTodo(true, 3, null), false);
  assert.equal(hasCookTodo(true, 4, null), true);
  // 월드컵 도중, 다 고르고 1등 확인 전 — 후보가 4장 밑으로 줄었어도 하던 것은 마저 한다
  const cup = pick(startCup(ids), 0);
  const winner = play(cup);
  assert.equal(question(winner).kind, 'winner');
  for (const s of [cup, winner]) assert.deepEqual([hasCookTodo(true, 6, s), hasCookTodo(true, 3, s)], [true, true]);
  // 1등은 정했고 순위 미정이 남음
  const rest = confirmWinner(winner, ids);
  assert.ok(rest.queue.length > 0);
  assert.deepEqual([hasCookTodo(true, 6, rest), onlyNewLeft(rest)], [true, false]);
  // 모두 정함 → 새 요리가 들어오면 다시
  const done = play(rest);
  assert.deepEqual([hasCookTodo(true, 6, done), onlyNewLeft(done)], [false, false]);
  const more = reconcile(done, [...ids, 7])!;
  assert.deepEqual([hasCookTodo(true, 7, more), onlyNewLeft(more)], [true, true]);
  // 남은 것과 새것이 섞여 있으면 '새 요리'가 아니다
  assert.equal(onlyNewLeft(reconcile(rest, [...ids, 7])!), false);
  // 요리한 사람에게는 어떤 상태에서도 안 뜬다
  for (const s of [null, cup, winner, rest, done, more]) assert.equal(hasCookTodo(false, 7, s), false);
});

test('이름 뒤 이/가', () => {
  assert.deepEqual(['길동', '영희', 'Kim'].map(withSubject), ['길동이', '영희가', 'Kim이(가)']);
});
