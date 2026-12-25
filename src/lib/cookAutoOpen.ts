/**
 * 앱에 들어올 때 집밥 월드컵을 한 번 띄울지. 첫 번들에 들어가므로 판단만 두고,
 * 후보를 물어보는 일과 화면은 components/cooking/CookCupAutoOpen(별도 청크)이 한다.
 */
const seenKey = (userId: number) => `cookCupSeen:${userId}`;
const doneKey = (userId: number) => `cookCupDone:${userId}`;

const read = (storage: () => Storage, key: string) => { try { return storage().getItem(key) === '1'; } catch { return false; } };
const mark = (storage: () => Storage, key: string) => { try { storage().setItem(key, '1'); } catch { /* 사생활 보호 모드 */ } };

/** 이 세션에서 아직 안 띄웠고, 1등을 이미 정한 것으로 알고 있지 않다 */
export function wantsCookCup(userId: number): boolean {
  return !read(() => sessionStorage, seenKey(userId)) && !read(() => localStorage, doneKey(userId));
}
export const markCookCupSeen = (userId: number) => mark(() => sessionStorage, seenKey(userId));
/** 1등을 정했다 → 이 기기에서는 다시 묻지 않는다 */
export const markCookCupDone = (userId: number) => mark(() => localStorage, doneKey(userId));
