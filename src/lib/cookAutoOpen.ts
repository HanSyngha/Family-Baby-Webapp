import type { CookState } from './cookRank';

/**
 * 앱에 들어올 때 집밥 월드컵을 띄울지. 첫 번들에 들어가므로 판단만 두고,
 * 후보를 물어보는 일과 화면은 components/cooking/CookCupAutoOpen(별도 청크)이 한다.
 */

/** 이보다 적으면 처음 시작하는 창은 띄우지 않는다 */
export const COOK_AUTO_MIN = 4;

/** 매길 사람에게 할 일이 남았나 — 월드컵을 안 끝냈거나, 순위를 못 정한 요리(새로 들어온 것 포함)가 있다. */
export function hasCookTodo(judge: boolean, count: number, state: CookState | null): boolean {
  if (!judge) return false;
  if (state?.phase === 'rank') return state.queue.length > 0;
  return state !== null || count >= COOK_AUTO_MIN;
}

// 세션당 한 번
const seenKey = (userId: number) => `cookCupSeen:${userId}`;
export function wantsCookCup(userId: number): boolean {
  try { return sessionStorage.getItem(seenKey(userId)) !== '1'; } catch { return true; }
}
export function markCookCupSeen(userId: number) {
  try { sessionStorage.setItem(seenKey(userId), '1'); } catch { /* 사생활 보호 모드 */ }
}
