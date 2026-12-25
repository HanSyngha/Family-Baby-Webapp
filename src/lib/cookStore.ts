import { useEffect, useSyncExternalStore } from 'react';
import { api, ApiError, type CookingData } from '../api';
import { showToast } from '../components/ui/Toast';
import { parseState, reconcile, type CookState } from './cookRank';

/**
 * 집밥 월드컵 자료. 앱에 들어올 때 뜨는 창과 '집밥 월드컵' 화면이 같은 것을 본다.
 * 고를 때마다 화면을 먼저 바꾸고 뒤에서 저장한다. 끊기면 다시 시도하고, 못 보낸 채 앱이 꺼져도
 * 이 기기에 적어 둔 것(cookPending)을 다음에 이어서 보낸다.
 */
interface Snapshot { status: 'loading' | 'ready' | 'error'; data: CookingData | null }

let snap: Snapshot = { status: 'loading', data: null };
let owner = 0;
let dirty = false;
let saving = false;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snap = next;
  listeners.forEach(fn => fn());
}
function setMe(me: Partial<CookingData['me']>) {
  if (snap.data) emit({ ...snap, data: { ...snap.data, me: { ...snap.data.me, ...me } } });
}

const pendingKey = () => `cookPending:${owner}`;
function remember() {
  if (!snap.data) return;
  try { localStorage.setItem(pendingKey(), JSON.stringify(snap.data.me)); } catch { /* 저장 못 해도 진행은 된다 */ }
}
function forget() {
  try { localStorage.removeItem(pendingKey()); } catch { /* 무시 */ }
}
function readPending(rev: number): { state: CookState | null } | null {
  try {
    const p = JSON.parse(localStorage.getItem(pendingKey()) || '') as { rev: number; state: unknown };
    return p.rev === rev ? { state: parseState(p.state) } : null;
  } catch { return null; }
}

async function flush() {
  if (saving || !dirty || !snap.data) return;
  saving = true;
  clearTimeout(retryTimer);
  while (dirty) {
    dirty = false;
    const { rev, state } = snap.data.me;
    try {
      const saved = await api.saveCookingState(rev, state);
      setMe({ rev: saved.rev });
      failures = 0;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const theirs = parseState(e.data?.state);
        setMe({ rev: e.data.rev });
        // 저장은 됐는데 답만 못 받은 경우는 그대로 이어 간다. 아니면 다른 기기에서 고른 것으로 맞춘다.
        if (JSON.stringify(theirs) !== JSON.stringify(state && parseState(state))) {
          dirty = false;
          setMe({ state: theirs });
          showToast('다른 기기에서 고른 데까지로 맞췄어요', 'info');
        }
      } else if (e instanceof ApiError && e.status === 400) {
        showToast('순위를 저장하지 못했어요'); // 다시 보내도 같은 답이다
      } else {
        dirty = true;
        retryTimer = setTimeout(() => void flush(), Math.min(30000, 2000 * 2 ** failures++));
        break;
      }
    }
    if (dirty) remember(); else forget();
  }
  saving = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flush());
}

export async function loadCooking(userId: number) {
  if (owner !== userId) {
    owner = userId;
    dirty = false;
    emit({ status: 'loading', data: null });
  } else if (!snap.data) {
    emit({ status: 'loading', data: null });
  }
  const before = snap.data?.me;
  try {
    const data = await api.getCooking();
    if (owner !== userId) return;
    const live = data.items.map(i => i.id);
    const mine = snap.data?.me;
    if (mine && (dirty || saving || mine !== before)) {
      // 받아 오는 사이에 고른 것이 있다 → 내 순위는 지금 화면 것이 맞다
      data.me = { ...mine, state: reconcile(mine.state, live) };
    } else {
      const pending = readPending(data.me.rev);
      if (pending) {
        data.me = { ...data.me, state: reconcile(pending.state, live) };
        dirty = true;
      } else forget();
    }
    emit({ status: 'ready', data });
    void flush();
  } catch {
    if (owner === userId && !snap.data) emit({ status: 'error', data: null });
  }
}

/** 고른 결과를 화면에 바로 반영하고 뒤에서 저장한다. */
export function updateCookState(state: CookState) {
  // 막 시작해 아직 하나도 안 고른 대진표는 저장할 것이 없다
  const nothingYet = !snap.data?.me.state && state.phase === 'cup' && state.results.length === 0;
  setMe({ state });
  if (nothingYet) return;
  dirty = true;
  remember();
  void flush();
}

export async function addCookingPhotos(mediaIds: number[]) {
  const result = await api.addCookingItems(mediaIds);
  await loadCooking(owner);
  return result;
}

export async function removeCookingPhoto(id: number) {
  await api.removeCookingItem(id).catch(e => {
    if (!(e instanceof ApiError && e.status === 404)) throw e; // 404 = 상대가 먼저 뺐다
  });
  const { data } = snap;
  if (!data) return;
  const items = data.items.filter(i => i.id !== id);
  emit({
    ...snap,
    data: {
      ...data,
      items,
      me: { ...data.me, state: reconcile(data.me.state, items.map(i => i.id)) },
      other: data.other && { ...data.other, order: data.other.order.filter(x => x !== id) },
      combined: data.combined.filter(x => x !== id),
    },
  });
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const cookState = () => snap.data?.me.state ?? null;

export function useCookSnapshot(): Snapshot {
  return useSyncExternalStore(subscribe, () => snap);
}
/** 화면이 열릴 때 새로 받아 온다. 받아 오는 동안 전에 받은 것이 있으면 그것을 보인다. */
export function useCooking(userId: number): Snapshot {
  useEffect(() => { void loadCooking(userId); }, [userId]);
  return useCookSnapshot();
}
