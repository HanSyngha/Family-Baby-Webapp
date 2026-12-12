// 갤러리에서 하루 이야기·그날의 이동으로 나갔다 돌아올 때, 보던 날짜로 되돌아오기 위한 표시.
// 그 화면들은 앱 틀(AppShell) 밖이라 갤러리가 통째로 다시 만들어진다 — 표시가 없으면 가장 최근 날짜에서 시작한다.
const KEY = 'galleryReturnDate';
const MAX_AGE_MS = 60 * 60 * 1000;

export function markGalleryReturn(date: string, scope?: 'shared' | 'private') {
  try { sessionStorage.setItem(KEY, JSON.stringify({ date, scope, at: Date.now() })); } catch { /* 저장 못 해도 동작에는 지장 없다 */ }
}

/** 표시에 적힌 공간(타임라인에서 온 경우). 지우지 않는다 — 갤러리가 어느 탭을 열지 정할 때 본다. */
export function peekGalleryReturnScope(): 'shared' | 'private' | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null') as { scope?: string; at?: number } | null;
    if (!v || !v.at || Date.now() - v.at > MAX_AGE_MS) return null;
    return v.scope === 'private' || v.scope === 'shared' ? v.scope : null;
  } catch { return null; }
}

/** 표시를 꺼내고 지운다. 없거나 오래됐거나 다른 공간 것이면 null. */
export function takeGalleryReturn(scope?: 'shared' | 'private'): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { date?: string; scope?: string; at?: number };
    if (scope && v.scope && v.scope !== scope) return null;
    sessionStorage.removeItem(KEY);
    if (!v.date || !/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !v.at || Date.now() - v.at > MAX_AGE_MS) return null;
    return v.date;
  } catch { return null; }
}
