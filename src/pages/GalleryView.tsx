import { useState, useCallback, useEffect, useLayoutEffect, useRef, useMemo, lazy, Suspense } from 'react';
import { takeGalleryReturn } from '../lib/galleryReturn';
import { api, type User, type MediaItem } from '../api';
import { getViewerHighResWidth, loadHls } from '../lib/viewerPreload';
import { useUploadQueue } from '../hooks/useUploadQueue';
import { useProcessingStatus } from '../hooks/useProcessingStatus';
import { uploadFailReason } from '../lib/uploadFailReason';
import { usePinchColumns } from '../hooks/usePinchColumns';
import { usePushNotification } from '../hooks/usePushNotification';
import { useBackClose } from '../hooks/useBackClose';
import MediaGrid from '../components/gallery/MediaGrid';
const MediaViewer = lazy(() => import('../components/gallery/MediaViewer'));
const UploadModal = lazy(() => import('../components/gallery/UploadModal'));
const ShareSheet = lazy(() => import('../components/gallery/ShareSheet'));
import DateScrubber from '../components/gallery/DateScrubber';
import type { GalleryEvent } from '../api';
import Icon from '../components/ui/Icon';
import { showToast } from '../components/ui/Toast';
import styles from './Gallery.module.css';

interface Props {
  user: User;
  scope: 'shared' | 'private';
  embedded?: boolean;
  babyBirth?: string | null;
  active?: boolean;
  metaVersion?: number;
  onMetaUpdated?: () => void;
}

type SortMode = 'recent' | 'likes' | 'views';

function sameMediaOrder(a: { id: number; createdAt: string; place?: string | null; hasNote?: boolean }[], b: { id: number; createdAt: string; place?: string | null; hasNote?: boolean }[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].createdAt !== b[i].createdAt || (a[i].place ?? null) !== (b[i].place ?? null) || !!a[i].hasNote !== !!b[i].hasNote) return false;
  }
  return true;
}

export default function GalleryView({ user, scope, embedded, babyBirth, active = true, metaVersion = 0, onMetaUpdated }: Props) {
  const isPrivate = scope === 'private';
  const isMaster = user.role === 'master';
  // 공유/개인 탭이 동시에 마운트(display:none)되므로 월 섹션 id를 스코프별로 고유하게 → 중복 id 방지
  const sectionPrefix = `${scope}-month-`;
  const [items, setItems] = useState<MediaItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [prevCursor, setPrevCursor] = useState<string | null>(null); // 날짜 점프 후 위(더 최근)로 이어 불러올 커서
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [sort, setSort] = useState<SortMode>('recent');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showShareSheet, setShowShareSheet] = useState(false);
  const [events, setEvents] = useState<GalleryEvent[]>([]);
  const [shuffledItems, setShuffledItems] = useState<MediaItem[] | null>(null);
  const [randomSession, setRandomSession] = useState<{ seed: string; nextCursor: string | null } | null>(null);
  const randomSessionRef = useRef<{ seed: string; nextCursor: string | null } | null>(null);
  randomSessionRef.current = randomSession;
  const loadingMoreRandomRef = useRef(false);
  const prefetchedRandomRef = useRef<{ seed: string; items: MediaItem[]; nextCursor: string | null; version: string | null } | null>(null);
  const prefetchingRandomRef = useRef(false);
  const initialLoad = useRef(false);
  const nextCursorRef = useRef<string | null>(null);
  const [allDays, setAllDays] = useState<string[]>([]);
  const allDaysRef = useRef(allDays);
  allDaysRef.current = allDays;
  const mediaVersionRef = useRef<string | null>(null);
  const [jumping, setJumping] = useState(false);
  // 목록을 통째로 바꿀 때(처음부터·날짜 점프)마다 +1. 그 전에 나간 요청의 응답은 버린다
  // (점프 직전에 진행 중이던 '더 불러오기'가 새 목록 뒤에 붙고 커서를 옛 위치로 되돌리던 문제)
  const listGenRef = useRef(0);
  // 현재 로드된 창의 시작 커서(맨 위면 null, 날짜 점프 후엔 그 지점). 메타 수정/복귀 리프레시 때 같은 구간을 유지한다.
  const windowAnchorRef = useRef<string | null>(null);
  const lastSyncAtRef = useRef(0);
  const selfMetaVersionRef = useRef(metaVersion);
  const lightboxIndexRef = useRef<number | null>(null);
  lightboxIndexRef.current = lightboxIndex;
  const shuffledItemsRef = useRef(shuffledItems);
  shuffledItemsRef.current = shuffledItems;
  const prevCursorRef = useRef<string | null>(null);
  prevCursorRef.current = prevCursor;

  const loadMore = useCallback(async (cursor?: string | null, sortMode?: SortMode, opts?: { silent?: boolean }) => {
    const s = sortMode ?? sort;
    const gen = cursor ? listGenRef.current : ++listGenRef.current;
    if (cursor) {
      setLoadMoreError(false);
    } else if (!opts?.silent) {
      setLoadError(false);
      setLoadMoreError(false);
    }
    try {
      const data = await api.getMedia(cursor, s, scope);
      if (gen !== listGenRef.current) return null;
      if (cursor) {
        setItems(prev => [...prev, ...data.items]);
      } else {
        setItems(data.items);
        setPrevCursor(null);
        windowAnchorRef.current = null;
        setLoadError(false);
      }
      setLoadMoreError(false);
      setNextCursor(data.nextCursor);
      nextCursorRef.current = data.nextCursor;
      lastSyncAtRef.current = Date.now();
      return data.nextCursor;
    } catch {
      if (gen !== listGenRef.current) return null;
      if (cursor) {
        setLoadMoreError(true);
      } else if (!opts?.silent) {
        setLoadError(true);
      } else {
        showToast('목록을 새로고침하지 못했어요');
      }
      return null;
    }
  }, [sort, scope]);

  const fetchMediaDates = useCallback(() => {
    return api.getMediaDates(scope).then(d => {
      mediaVersionRef.current = d.version;
      setAllDays(prev => (prev.length === d.days.length && prev.every((x, i) => x === d.days[i]) ? prev : d.days));
    }).catch(() => {});
  }, [scope]);

  // 전체 미디어 날짜(달·일) — 날짜 이동 달력이 '아직 안 불러온 과거 달'도 보여주도록 (고유 날짜만 가볍게 조회)
  useEffect(() => {
    let alive = true;
    api.getMediaDates(scope).then(d => {
      if (!alive) return;
      mediaVersionRef.current = d.version;
      setAllDays(d.days);
    }).catch(() => {});
    return () => { alive = false; };
  }, [scope]);

  const allMonths = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDays) { const ym = d.slice(0, 7); if (ym) set.add(ym); }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allDays]);

  // 특정 날짜로 '바로' 점프: 서버 커서를 그 날짜로 세팅 → 요청 1번으로 그 지점부터 로드.
  // (예전 방식은 지금~그 날짜까지 페이지를 전부 순차 로드해서 옛날일수록 끝없이 걸렸음)
  // 위쪽은 첫 항목을 prevCursor로 두고, 맨 위 근처에 오면 그보다 최근 것을 앞에 붙인다.
  const jumpToDate = useCallback(async (cursor: string) => {
    setJumping(true);
    const gen = ++listGenRef.current;
    try {
      const data = await api.getMedia(cursor, 'recent', scope);
      if (gen !== listGenRef.current) return;
      windowAnchorRef.current = cursor;
      setItems(data.items);
      setNextCursor(data.nextCursor);
      nextCursorRef.current = data.nextCursor;
      setPrevCursor(data.items.length ? `${data.items[0].createdAt}|${data.items[0].id}` : null);
      setLoadError(false);
      setLoadMoreError(false);
      lastSyncAtRef.current = Date.now();
      requestAnimationFrame(() => { const el = getScrollEl(); if (el) el.scrollTop = 0; });
    } catch {
      showToast('날짜로 이동하지 못했어요');
    } finally {
      setJumping(false);
    }
    // getScrollEl은 stable(useCallback [])이라 deps 생략
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  // 월: 그 달 끝(YYYY-MM-99)부터 / 일: 그 날 끝(YYYY-MM-DD 99)부터 — createdAt < cursor 문자열 비교
  const jumpToMonth = useCallback((month: string) => jumpToDate(`${month}-99`), [jumpToDate]);
  const jumpToDay = useCallback((day: string) => jumpToDate(`${day} 99`), [jumpToDate]);

  const [pollingActive, setPollingActive] = useState(false);
  const processing = useProcessingStatus(pollingActive && active);

  const handleUploaded = useCallback(() => {
    prefetchedRandomRef.current = null;
    setPollingActive(true);
    setTimeout(() => { loadMore(null, sort, { silent: true }); fetchMediaDates(); }, 1500);
  }, [loadMore, sort, fetchMediaDates]);

  const uploadQueue = useUploadQueue(handleUploaded, isPrivate ? 'private' : undefined);
  const { columns, bind: bindPinch } = usePinchColumns();
  const { pushState, togglePush } = usePushNotification(!isPrivate);
  const gridRef = useRef<HTMLElement>(null);
  const [installPrompt, setInstallPrompt] = useState<any>(null);

  useEffect(() => {
    if (isPrivate) return;
    if (window.matchMedia('(display-mode: standalone)').matches) return;
    const handler = (e: Event) => { e.preventDefault(); setInstallPrompt(e); };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, [isPrivate]);

  useEffect(() => {
    if (initialLoad.current) return;
    initialLoad.current = true;
    // 하루 이야기·그날의 이동에서 돌아온 것이면 보던 날짜부터 연다(지금 보이는 공간의 갤러리만)
    const back = active ? takeGalleryReturn(scope) : null;
    (back ? jumpToDay(back) : loadMore()).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadMore]);

  useEffect(() => {
    return bindPinch(gridRef.current);
  }, [bindPinch]);

  // 스크러버 풍선 + 그리드용 이벤트 자막 (땅땅&콩콩 탭에서만 1회 조회)
  const refetchEvents = useCallback(() => {
    if (scope === 'shared') api.getGalleryEvents().then(setEvents).catch(() => {});
  }, [scope]);
  useEffect(() => { refetchEvents(); }, [refetchEvents]);

  // 스크롤 컨테이너(AppShell .content) — 그리드의 가장 가까운 스크롤 부모
  const getScrollEl = useCallback((): HTMLElement | null => {
    let el = gridRef.current as HTMLElement | null;
    while (el) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return document.scrollingElement as HTMLElement | null;
  }, []);

  useEffect(() => {
    if (processing.justFinished) {
      prefetchedRandomRef.current = null;
      loadMore(null, sort, { silent: true });
      fetchMediaDates();
      setPollingActive(false);
    }
  }, [processing.justFinished, loadMore, sort, fetchMediaDates]);

  // 갤러리가 한가할 때 뷰어 청크·hls.js(영상 있을 때)·무작위 첫 묶음(첫 장 1장만 이미지 프리로드) 준비
  useEffect(() => {
    if (!active || loading || items.length === 0) return;
    let cancelled = false;
    const hasVideo = items.some(i => i.type === 'video');
    const runIdle = () => {
      if (cancelled) return;
      void import('../components/gallery/MediaViewer');
      if (hasVideo) void loadHls();
      if (!prefetchedRandomRef.current && !prefetchingRandomRef.current && lightboxIndexRef.current === null) {
        prefetchingRandomRef.current = true;
        const verAtStart = mediaVersionRef.current;
        api.getMediaRandom({ scope, limit: 30 })
          .then(res => {
            if (cancelled || res.items.length === 0) return;
            if (verAtStart !== null && mediaVersionRef.current !== null && mediaVersionRef.current !== verAtStart) return;
            prefetchedRandomRef.current = {
              seed: res.seed,
              items: res.items,
              nextCursor: res.nextCursor,
              version: mediaVersionRef.current,
            };
            const first = res.items[0];
            const img = new Image();
            img.src = first.type === 'video'
              ? api.thumbUrl(first.id, first.filename, 640)
              : api.thumbUrl(first.id, first.filename, getViewerHighResWidth());
          })
          .catch(() => {})
          .finally(() => { prefetchingRandomRef.current = false; });
      }
    };
    let timer: number | undefined;
    let idleId: number | undefined;
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    const schedule = (delayMs: number) => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        if (ric) idleId = ric(runIdle, { timeout: 2500 });
        else runIdle();
      }, delayMs);
    };
    const onLoad = () => schedule(800);
    if (document.readyState === 'complete') {
      schedule(1200);
    } else {
      window.addEventListener('load', onLoad, { once: true });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('load', onLoad);
      if (timer !== undefined) window.clearTimeout(timer);
      if (idleId !== undefined) cic?.(idleId);
    };
  }, [active, loading, items.length > 0, scope]);

  const handleRetryLoad = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    if (allDaysRef.current.length === 0) {
      fetchMediaDates();
    }
    if (scope === 'shared' && events.length === 0) {
      refetchEvents();
    }
    loadMore(null, sort).finally(() => setLoading(false));
  }, [loadMore, scope, sort, events.length, fetchMediaDates, refetchEvents]);

  const handleSortChange = useCallback((newSort: SortMode) => {
    if (newSort === sort && !loadError) return;
    setSort(newSort);
    setLoading(true);
    loadMore(null, newSort).finally(() => setLoading(false));
  }, [sort, loadError, loadMore]);

  const loadingMoreRef = useRef(false);
  const handleLoadMore = useCallback(() => {
    if (!nextCursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    loadMore(nextCursor).finally(() => { loadingMoreRef.current = false; });
  }, [nextCursor, loadMore]);

  // 위로 끼워 넣을 때 화면이 튀지 않게: 붙이기 직전 스크롤 위치·높이를 기억했다가
  // 렌더 직후(페인트 전) 늘어난 높이만큼 내려 준다.
  const prependAnchorRef = useRef<{ el: HTMLElement; top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const a = prependAnchorRef.current;
    if (!a) return;
    prependAnchorRef.current = null;
    // html { scroll-behavior: smooth }면 보정까지 애니메이션돼 화면이 내려갔다 미끄러져 온다 → 이 순간만 즉시 이동
    const prev = a.el.style.scrollBehavior;
    a.el.style.scrollBehavior = 'auto';
    a.el.scrollTop = a.top + (a.el.scrollHeight - a.height);
    a.el.style.scrollBehavior = prev;
  }, [items]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const loadingNewerRef = useRef(false);
  const handleLoadNewer = useCallback(() => {
    if (!prevCursor || loadingNewerRef.current) return;
    loadingNewerRef.current = true;
    const gen = listGenRef.current;
    api.getMediaNewer(prevCursor, scope).then(data => {
      if (gen !== listGenRef.current) return;
      const el = getScrollEl();
      if (el) prependAnchorRef.current = { el, top: el.scrollTop, height: el.scrollHeight };
      const have = new Set(itemsRef.current.map(i => i.id));
      const fresh = data.items.filter(i => !have.has(i.id));
      setItems(prev => [...fresh, ...prev]);
      setPrevCursor(data.prevCursor);
      if (!data.prevCursor) {
        windowAnchorRef.current = null;
      } else if (fresh.length > 0) {
        windowAnchorRef.current = `${fresh[0].createdAt}|${fresh[0].id + 1}`;
      }
      // 라이트박스가 열려 있으면 보던 사진이 바뀌지 않게 번호를 민다(셔플 재생은 별도 목록이라 제외)
      if (!shuffledItems && fresh.length) setLightboxIndex(i => (i === null ? i : i + fresh.length));
    }).catch(() => {
      showToast('이전 사진을 불러오지 못했어요');
    }).finally(() => { loadingNewerRef.current = false; });
    // getScrollEl은 stable(useCallback [])이라 deps 생략
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prevCursor, scope, shuffledItems]);

  // 목록·뷰어에서 한 장을 뺀다(지웠을 때, 다른 기기에서 이미 지워진 걸 알았을 때).
  const removeLocal = useCallback((id: number) => {
    prefetchedRandomRef.current = null;
    const activeList = shuffledItemsRef.current ?? itemsRef.current;
    const nextLen = activeList.filter(i => i.id !== id).length;
    setItems(prev => prev.filter(i => i.id !== id));
    fetchMediaDates();
    if (shuffledItemsRef.current) {
      setShuffledItems(prev => {
        if (!prev) return null;
        const filtered = prev.filter(i => i.id !== id);
        return filtered.length > 0 ? filtered : null;
      });
    }
    if (nextLen === 0) {
      setLightboxIndex(null);
      setShuffledItems(null);
    } else {
      setLightboxIndex(prev => (prev === null ? null : Math.min(prev, nextLen - 1)));
    }
  }, [fetchMediaDates]);

  const handleDelete = useCallback(async (id: number) => {
    await api.deleteMedia(id);
    removeLocal(id);
  }, [removeLocal]);

  const handleGone = useCallback((id: number) => {
    removeLocal(id);
    showToast('지워진 사진이라 목록에서 뺐어요');
  }, [removeLocal]);

  const handleLikeToggle = useCallback((id: number, liked: boolean) => {
    const patch = (list: MediaItem[]) =>
      list.map(item =>
        item.id === id && item.liked !== liked
          ? { ...item, liked, likeCount: Math.max(0, item.likeCount + (liked ? 1 : -1)) }
          : item
      );
    setItems(patch);
    setShuffledItems(prev => (prev ? (patch(prev as unknown as MediaItem[]) as unknown as typeof prev) : prev));
  }, []);

  const handleCommentCountChange = useCallback((id: number, count: number) => {
    const patch = (list: MediaItem[]) =>
      list.map(item => (item.id === id ? { ...item, commentCount: count } : item));
    setItems(patch);
    setShuffledItems(prev => (prev ? (patch(prev as unknown as MediaItem[]) as unknown as typeof prev) : prev));
  }, []);

  const handleNoteChange = useCallback((id: number, hasNote: boolean) => {
    const patch = (list: MediaItem[]) =>
      list.map(item => (item.id === id ? { ...item, hasNote: hasNote || undefined } : item));
    setItems(patch);
    setShuffledItems(prev => (prev ? (patch(prev as unknown as MediaItem[]) as unknown as typeof prev) : prev));
    onMetaUpdated?.();
  }, [onMetaUpdated]);

  // 서버 기준으로 현재 구간을 다시 불러와 날짜 그룹·사진 순서·스크러버를 즉시 맞춘다.
  const refreshList = useCallback(async (opts?: { edited?: { id: number; createdAt: string }; keepItemId?: number; onlyIfChanged?: boolean }) => {
    const gen = ++listGenRef.current;

    try {
      // 변경분만 조용히 반영(onlyIfChanged): 먼저 가벼운 /api/media/version만 확인해
      // 목록 변화가 없으면 /api/media를 재요청하지 않는다(깊은 스크롤·탭 복귀 포함).
      if (opts?.onlyIfChanged && sort === 'recent' && itemsRef.current.length > 0 && mediaVersionRef.current !== null) {
        const vData = await api.getMediaVersion(scope);
        if (gen !== listGenRef.current) return;
        lastSyncAtRef.current = Date.now();
        if (vData.version === mediaVersionRef.current) {
          return;
        }
        mediaVersionRef.current = vData.version;
      }

      const datesPromise = fetchMediaDates();
      let freshItems: MediaItem[] = [];
      let freshNext: string | null = null;
      let freshPrev: string | null = null;

      if (sort !== 'recent') {
        const data = await api.getMedia(null, sort, scope);
        if (gen !== listGenRef.current) return;
        freshItems = data.items;
        freshNext = data.nextCursor;
        freshPrev = null;
      } else {
        let startCursor: string | null = prevCursorRef.current ? windowAnchorRef.current : null;
        if (startCursor && opts?.edited && startCursor.endsWith(`|${opts.edited.id + 1}`)) {
          const other = itemsRef.current.find(i => i.id !== opts.edited!.id);
          startCursor = other ? `${other.createdAt}|${other.id + 1}` : null;
        }
        const targetCount = Math.max(20, Math.min(itemsRef.current.length, 200));
        let cur: string | null = startCursor;
        const collected: MediaItem[] = [];
        const seen = new Set<number>();

        while (collected.length < targetCount) {
          const pageLimit = Math.min(50, Math.max(20, targetCount - collected.length));
          const data = await api.getMedia(cur, 'recent', scope, pageLimit);
          if (gen !== listGenRef.current) return;
          for (const it of data.items) {
            if (!seen.has(it.id)) { seen.add(it.id); collected.push(it); }
          }
          freshNext = data.nextCursor;
          if (!freshNext || data.items.length === 0) break;
          cur = freshNext;
        }

        // 점프한 날짜의 사진이 모두 다른 날로 옮겨져 비면 맨 위로 복귀
        if (collected.length === 0 && startCursor !== null) {
          const top = await api.getMedia(null, 'recent', scope, 20);
          if (gen !== listGenRef.current) return;
          collected.push(...top.items);
          freshNext = top.nextCursor;
          startCursor = null;
          windowAnchorRef.current = null;
        }

        freshItems = collected;
        freshPrev = startCursor === null ? null : (collected.length ? `${collected[0].createdAt}|${collected[0].id}` : null);
        if (startCursor !== null && collected.length > 0) {
          windowAnchorRef.current = `${collected[0].createdAt}|${collected[0].id + 1}`;
        }
      }

      lastSyncAtRef.current = Date.now();
      if (opts?.onlyIfChanged && sameMediaOrder(itemsRef.current, freshItems)) {
        await datesPromise;
        return;
      }

      prefetchedRandomRef.current = null;
      setItems(freshItems);
      setNextCursor(freshNext);
      nextCursorRef.current = freshNext;
      setPrevCursor(freshPrev);

      if (opts?.edited) {
        const { id, createdAt } = opts.edited;
        setShuffledItems(prev => prev ? prev.map(i => i.id === id ? { ...i, createdAt } : i) : prev);
        if (!shuffledItemsRef.current && lightboxIndexRef.current !== null) {
          const newIdx = freshItems.findIndex(i => i.id === id);
          if (newIdx >= 0) {
            setLightboxIndex(newIdx);
          } else {
            // 현재 창 밖의 날짜로 이동한 경우 뷰어를 닫아 잘못된 사진/날짜 고정을 방지
            setLightboxIndex(null);
          }
        }
      } else if (opts?.keepItemId !== undefined && !shuffledItemsRef.current && lightboxIndexRef.current !== null) {
        const curIdx = lightboxIndexRef.current;
        if (freshItems.length === 0) {
          setLightboxIndex(null);
        } else {
          const sameIdx = freshItems.findIndex(i => i.id === opts.keepItemId);
          setLightboxIndex(sameIdx >= 0 ? sameIdx : Math.min(curIdx, freshItems.length - 1));
        }
      }
      await datesPromise;
    } catch { /* 네트워크 일시 오류는 무시 */ }
  }, [sort, scope, fetchMediaDates]);

  const handleDateChange = useCallback(async (id: number, createdAt: string) => {
    selfMetaVersionRef.current = metaVersion + 1;
    onMetaUpdated?.();
    await refreshList({ edited: { id, createdAt } });
  }, [metaVersion, onMetaUpdated, refreshList]);

  // 형제 탭(공유 ↔ 개인)에서 메타데이터를 고치면 이 탭도 백그라운드에서 갱신
  useEffect(() => {
    if (!metaVersion || metaVersion === selfMetaVersionRef.current) return;
    refreshList();
  }, [metaVersion, refreshList]);

  // 다른 앱(땅콩땅콩 등)에서 메타데이터를 고치고 돌아왔을 때 변경분이 있으면 자동 반영
  useEffect(() => {
    const checkFresh = () => {
      if (document.visibilityState !== 'visible' || !active) return;
      if (lightboxIndexRef.current !== null || selectMode || showUpload || jumping) return;
      if (Date.now() - lastSyncAtRef.current < 3000) return;
      refreshList({ onlyIfChanged: true });
    };
    document.addEventListener('visibilitychange', checkFresh);
    return () => document.removeEventListener('visibilitychange', checkFresh);
  }, [active, selectMode, showUpload, jumping, refreshList]);

  // 탭 전환 시(다른 탭 ↔ 갤러리, 공유 ↔ 개인) 마지막 동기화 이후 시간이 지났으면 변경분만 조용히 반영
  const prevActiveRef = useRef(active);
  useEffect(() => {
    const becameActive = active && !prevActiveRef.current;
    prevActiveRef.current = active;
    if (!becameActive) return;
    if (lightboxIndexRef.current !== null || selectMode || showUpload || jumping) return;
    if (Date.now() - lastSyncAtRef.current < 3000) return;
    refreshList({ onlyIfChanged: true });
  }, [active, selectMode, showUpload, jumping, refreshList]);

  const enterSelectMode = useCallback((firstId?: number) => {
    setSelectMode(true);
    if (firstId) setSelectedIds(new Set([firstId]));
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
  }, []);

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // 한 날짜의 사진 전체 선택/해제
  const selectDay = useCallback((ids: number[], select: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => { if (select) next.add(id); else next.delete(id); });
      return next;
    });
  }, []);

  const handleItemClick = useCallback((index: number) => {
    if (selectMode) {
      toggleSelect(items[index].id);
    } else {
      openLightbox(index);
    }
  }, [selectMode, items]);

  const canShare = typeof navigator !== 'undefined' && 'share' in navigator;

  // 공유 범위 변경 완료.
  // 한 번에 여러 범위(공유/여행/땅콩땅콩/Peanut World)가 바뀔 수 있어 낙관적 갱신으로는
  // 상태를 정확히 맞추기 어렵다. 목록을 다시 불러 서버가 말하는 상태를 그대로 쓴다.
  const handleShareDone = useCallback(async (changedIds: number[]) => {
    setShowShareSheet(false);
    exitSelectMode();
    selfMetaVersionRef.current = metaVersion + 1;
    onMetaUpdated?.();
    await refreshList(changedIds.length === 1 && lightboxIndexRef.current !== null ? { keepItemId: changedIds[0] } : undefined);
  }, [exitSelectMode, metaVersion, onMetaUpdated, refreshList]);

  const handleShare = useCallback(async () => {
    if (selectedIds.size === 0) return;
    setSharing(true);
    try {
      const files = await Promise.all(
        Array.from(selectedIds).map(async (id) => {
          const item = items.find(i => i.id === id)!;
          const res = await fetch(api.fileUrl(id, item.filename), { credentials: 'include' });
          if (!res.ok) throw new Error('fetch failed');
          const blob = await res.blob();
          return new File([blob], item.originalName, { type: item.mimeType });
        })
      );
      await navigator.share({ files } as any);
      Array.from(selectedIds).forEach(id => api.recordShare(id).catch(() => {}));
    } catch (e: any) {
      if (e?.name !== 'AbortError') showToast('공유하지 못했어요');
    } finally {
      setSharing(false);
    }
  }, [selectedIds, items]);


  const openLightbox = useCallback((index: number) => {
    setLightboxIndex(index);
  }, []);

  const closeLightbox = useCallback(() => {
    setLightboxIndex(null);
    setShuffledItems(null);
    setRandomSession(null);
    loadingMoreRandomRef.current = false;
  }, []);

  const startRandomSlideshow = useCallback(async () => {
    const cached = prefetchedRandomRef.current;
    if (cached && cached.items.length > 0 && cached.version === mediaVersionRef.current) {
      prefetchedRandomRef.current = null;
      setShuffledItems(cached.items);
      setRandomSession({ seed: cached.seed, nextCursor: cached.nextCursor });
      setLightboxIndex(0);
      return;
    }
    prefetchedRandomRef.current = null;
    try {
      const res = await api.getMediaRandom({ scope, limit: 30 });
      if (res.items.length === 0) return;
      setShuffledItems(res.items);
      setRandomSession({ seed: res.seed, nextCursor: res.nextCursor });
      setLightboxIndex(0);
    } catch {
      showToast('랜덤 재생을 시작하지 못했어요');
    }
  }, [scope]);

  const handleLoadMoreRandom = useCallback(() => {
    const sess = randomSessionRef.current;
    if (!sess || !sess.nextCursor || loadingMoreRandomRef.current) return;
    loadingMoreRandomRef.current = true;
    const { seed, nextCursor: cur } = sess;
    api.getMediaRandom({ seed, cursor: cur, scope, limit: 30 })
      .then(res => {
        if (randomSessionRef.current?.seed !== seed) return;
        setShuffledItems(prev => {
          if (!prev) return prev;
          const have = new Set(prev.map(i => i.id));
          const fresh = res.items.filter(i => !have.has(i.id));
          return fresh.length ? [...prev, ...fresh] : prev;
        });
        setRandomSession(prev => (prev && prev.seed === seed ? { seed, nextCursor: res.nextCursor } : prev));
      })
      .catch(() => {})
      .finally(() => { loadingMoreRandomRef.current = false; });
  }, [scope]);

  const playSelected = useCallback(() => {
    const sel = items.filter(i => selectedIds.has(i.id));
    if (sel.length === 0) return;
    setRandomSession(null);
    setShuffledItems(sel);
    setLightboxIndex(0);
    exitSelectMode();
  }, [items, selectedIds, exitSelectMode]);

  const downloadSelected = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    ids.forEach((id, i) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = api.downloadUrl(id);
        a.setAttribute('download', '');
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, i * 500);
    });
  }, [selectedIds]);

  // 선택 항목 일괄 삭제. 삭제분은 서버에서 묘비(hash) 기록 → 폰 자동백업이 다시 안 올림(수동 업로드는 가능).
  const deleteSelected = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!confirm(`선택한 ${ids.length}장을 삭제할까요?\n되돌릴 수 없어요. (삭제분은 자동 백업으로 다시 올라오지 않습니다)`)) return;
    setDeleting(true);
    const results = await Promise.allSettled(ids.map(id => api.deleteMedia(id)));
    const okIds = new Set(ids.filter((_, i) => results[i].status === 'fulfilled'));
    const failed = ids.length - okIds.size;
    prefetchedRandomRef.current = null;
    setItems(prev => prev.filter(i => !okIds.has(i.id)));
    // 스크러버 달력이 삭제된 날짜를 계속 보여주지 않게 날짜 목록도 정리.
    fetchMediaDates();
    setShuffledItems(prev => prev ? prev.filter(m => !okIds.has(m.id)) : prev);
    setDeleting(false);
    exitSelectMode();
    if (failed > 0) showToast(`${failed}장을 삭제하지 못했어요`);
  }, [selectedIds, exitSelectMode, fetchMediaDates]);

  const openUpload = useCallback(() => {
    setShowUpload(true);
  }, []);

  const closeUpload = useCallback(() => {
    setShowUpload(false);
  }, []);

  const closeShareSheet = useCallback(() => setShowShareSheet(false), []);

  const lightboxOpen = lightboxIndex !== null && !!((shuffledItems as any) ?? items)[lightboxIndex];
  useBackClose(lightboxOpen, closeLightbox, 'viewer');
  useBackClose(showUpload, closeUpload, 'upload');
  useBackClose(showShareSheet, closeShareSheet, 'share-sheet');

  return (
    <div className={styles.layout}>
      <div className={styles.main} ref={gridRef as React.RefObject<HTMLDivElement>}>
        {/* 개인 공간 안내 */}
        {isPrivate && (
          <div className={styles.privateHint}>
            여기에 올린 뒤, 선택해서 <b>땅땅&콩콩 · 여행 · 땅콩땅콩 · Peanut World</b>에 공유하세요
          </div>
        )}

        {/* 알림 배너 */}
        {!isPrivate && pushState === 'off' && (
          <div className={styles.banner}>
            <span>새 사진이 올라오면 알림을 받아보세요</span>
            <button onClick={togglePush} className={styles.bannerBtn}>알림 켜기</button>
          </div>
        )}

        {/* 툴바: 정렬(왼쪽) + 액션 아이콘(오른쪽) — 한 줄로 */}
        {!loading && (items.length > 0 || sort !== 'recent') && (
          <div className={styles.toolbar}>
            <div className={styles.sortBar} role="tablist" aria-label="정렬">
              {(['recent', 'likes', 'views'] as SortMode[]).map(s => (
                <button
                  key={s}
                  role="tab"
                  aria-selected={sort === s}
                  className={`${styles.sortBtn} ${sort === s ? styles.sortActive : ''}`}
                  onClick={() => handleSortChange(s)}
                >
                  {s === 'recent' && (
                    <svg className={styles.sortIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" />
                      <polyline points="12 7 12 12 15.5 14" />
                    </svg>
                  )}
                  {s === 'likes' && (
                    <svg className={styles.sortIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                    </svg>
                  )}
                  {s === 'views' && (
                    <svg className={styles.sortIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                  <span>{s === 'recent' ? '최신순' : s === 'likes' ? '좋아요순' : '조회순'}</span>
                </button>
              ))}
            </div>
            <div className={styles.toolbarIcons}>
              {!selectMode && items.length > 0 && (
                <button className={styles.iconBtn} onClick={startRandomSlideshow} aria-label="랜덤 재생">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3" /></svg>
                </button>
              )}
              {!selectMode && (
                <button className={styles.iconBtn} onClick={() => enterSelectMode()} aria-label="선택">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M17.5 14v7M14 17.5h7" /></svg>
                </button>
              )}
              {selectMode && (
                <button className={styles.cancelBtn} onClick={exitSelectMode}>취소</button>
              )}
            </div>
          </div>
        )}

        {/* 빠른 날짜 이동: 사이드 스크러버 + 캘린더 (가로 monthBar 대체) */}
        {sort === 'recent' && items.length > 0 && (
          <DateScrubber
            items={items}
            events={scope === 'shared' ? events : undefined}
            babyBirth={isPrivate ? null : babyBirth}
            getScrollEl={getScrollEl}
            hasMore={!!nextCursor}
            allMonths={allMonths}
            onJumpToMonth={jumpToMonth}
            allDays={allDays}
            onJumpToDay={jumpToDay}
            sectionPrefix={sectionPrefix}
          />
        )}
        {jumping && (
          <div style={{ position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', zIndex: 1100, background: 'var(--color-text, #1c1c1e)', color: '#fff', padding: '10px 18px', borderRadius: 999, fontSize: 13, fontWeight: 700, boxShadow: '0 4px 16px rgba(0,0,0,0.25)' }}>
            과거 사진 불러오는 중…
          </div>
        )}

        {/* Processing banner */}
        {processing.isProcessing && (
          <div className={styles.processingBanner}>
            <div className={styles.spinner} />
            <span>
              {processing.current
                ? `'${processing.current.originalName}' 처리 중...`
                : '처리 대기 중...'}
              {processing.queueCount > 0 && ` (대기 ${processing.queueCount}개)`}
            </span>
          </div>
        )}

        {/* Error banners */}
        {processing.recentErrors.map(err => (
          <div key={err.filename} className={styles.errorBanner}>
            <span className={styles.errorText}>
              <b>'{err.originalName}' 올리기 실패{err.count > 1 ? ` (${err.count}번)` : ''}</b>
              <small>{uploadFailReason(err.error)}</small>
            </span>
            <button className={styles.errorDismiss} onClick={() => processing.dismissError(err.filename)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        ))}

        {/* Grid */}
        {loading ? (
          <div className={styles.empty}>불러오는 중...</div>
        ) : loadError ? (
          <div className="app-error-state" role="alert">
            <div className="app-error-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <p className="app-error-title">불러오지 못했어요</p>
            <p className="app-error-desc">잠시 후 다시 시도해 주세요</p>
            <button type="button" className="app-error-retry" onClick={handleRetryLoad}>다시 시도</button>
          </div>
        ) : items.length === 0 ? (
          <div className={styles.empty}>
            <p>{isPrivate ? '내가 올린 사진이 없어요' : '아직 공유된 사진이 없어요'}</p>
            {isPrivate && <button className={styles.emptyBtn} onClick={() => openUpload()}>사진 올리기</button>}
          </div>
        ) : (
          <MediaGrid
            items={items}
            onItemClick={handleItemClick}
            onLoadMore={handleLoadMore}
            hasMore={!!nextCursor}
            loadMoreError={loadMoreError}
            onRetryLoadMore={handleLoadMore}
            onLoadNewer={handleLoadNewer}
            hasNewer={sort === 'recent' && !!prevCursor}
            sort={sort}
            columns={columns}
            selectMode={selectMode}
            selectedIds={selectedIds}
            onSelectDay={selectDay}
            onLongPress={enterSelectMode}
            isAdmin={user.role === 'master'}
            canNote={!!user.notesEnabled}
            babyBirth={isPrivate ? null : babyBirth}
            enableEvents={scope === 'shared'}
            events={scope === 'shared' ? events : undefined}
            onEventsChange={scope === 'shared' ? refetchEvents : undefined}
            sectionPrefix={sectionPrefix}
            markShared={isPrivate}
            active={active}
          />
        )}
      </div>

      {/* Select bar */}
      {selectMode && (
        <div className={styles.selectBar}>
          <span className={styles.selectCount}>{selectedIds.size}개<span className={styles.selectCountWord}> 선택됨</span></span>
          <div className={styles.selectActions}>
            <button className={styles.clearSelBtn} onClick={exitSelectMode} title="선택 해제">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              <span>선택해제</span>
            </button>
            <button className={styles.playBtn} onClick={playSelected} disabled={selectedIds.size === 0} title="선택 항목 반복재생">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              <span>재생</span>
            </button>
            <button className={styles.downloadBtn} onClick={downloadSelected} disabled={selectedIds.size === 0} title="선택 항목 다운로드">
              <Icon name="download" size={15} />
              <span>저장</span>
            </button>
            {canShare && (
              <button className={styles.shareBtn} onClick={handleShare} disabled={selectedIds.size === 0 || sharing} title="다른 앱으로 내보내기">
                {sharing ? <span className={styles.shareBtnSpinner} /> : <Icon name="plus" size={15} />}
                <span>{sharing ? '내보내는 중' : '내보내기'}</span>
              </button>
            )}
            {/* 공유 범위 — 개인탭·공유탭 공통.
                예전엔 '공유하기 / 공유 취소 / 여행에 추가 / 땅콩콩땅'이 따로 있었고
                공유하기와 공유 취소가 같은 주황 버튼이라 정반대 동작을 구분할 수 없었다.
                지금 어디까지 나가 있는지 보여주고 켜고 끄는 시트 하나로 합친다. */}
            {(isPrivate || isMaster) && (
              <button className={styles.scopeBtn} onClick={() => setShowShareSheet(true)} disabled={selectedIds.size === 0} title="공유 범위 관리">
                <Icon name="globe" size={15} />
                <span>공유 범위</span>
              </button>
            )}
            {/* 일괄 삭제 — 개인공간(항상) + 공유는 master만 */}
            {(isPrivate || isMaster) && (
              <button className={styles.deleteSelBtn} onClick={deleteSelected} disabled={selectedIds.size === 0 || deleting} title="선택 항목 삭제">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>
                <span>{deleting ? '삭제 중' : '삭제'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile FAB — 개인 공간(비밀) + master는 땅땅&콩콩(공유)에도 업로드.
          공유 화면 업로드는 visibility=shared로 올라가 땅땅&콩콩 + 올린 master 개인공간 둘 다에 들어감(#4) */}
      {!selectMode && (isPrivate || isMaster) && (
        <button className={styles.fab} onClick={() => openUpload()}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}

      {/* Upload toast */}
      {!showUpload && uploadQueue.activeCount > 0 && (
        <div className={styles.uploadToast} onClick={() => openUpload()}>
          <div className={styles.toastSpinner} />
          <span>{uploadQueue.doneCount}/{uploadQueue.totalCount} 업로드 중...</span>
          {uploadQueue.currentFile && (
            <div className={styles.toastProgress}>
              <div className={styles.toastProgressFill} style={{ width: `${uploadQueue.currentFile.progress}%` }} />
            </div>
          )}
        </div>
      )}

      {lightboxIndex !== null && (shuffledItems ?? items)[lightboxIndex] && (
        <Suspense fallback={null}>
          <MediaViewer
            items={shuffledItems ?? items}
            index={lightboxIndex}
            user={user}
            onClose={closeLightbox}
            onNavigate={setLightboxIndex}
            onDelete={handleDelete}
            onGone={handleGone}
            onLikeToggle={handleLikeToggle}
            onDateChange={handleDateChange}
            onCommentCountChange={handleCommentCountChange}
            onShareDone={handleShareDone}
            onNoteChange={handleNoteChange}
            initialSlideshow={!!shuffledItems}
            hasMore={randomSession ? !!randomSession.nextCursor : (!shuffledItems && !!nextCursor)}
            onLoadMore={randomSession ? handleLoadMoreRandom : handleLoadMore}
            active={active}
            events={scope === 'shared' ? events : undefined}
          />
        </Suspense>
      )}

      {showUpload && (
        <Suspense fallback={null}>
          <UploadModal
            uploadQueue={uploadQueue}
            onClose={closeUpload}
          />
        </Suspense>
      )}

      {/* 공유 범위 관리 (개인·공유 탭 공통) */}
      {showShareSheet && (
        <Suspense fallback={null}>
          <ShareSheet
            items={items.filter(i => selectedIds.has(i.id))}
            onClose={() => setShowShareSheet(false)}
            onDone={handleShareDone}
          />
        </Suspense>
      )}

    </div>
  );
}
