import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import {
  api,
  ApiError,
  type HousingData,
  type HousingGone,
  type HousingListing,
  type HousingPick,
  type HousingShuttleLeg,
  type HousingViewing,
  type User,
} from '../api';
import { useBackClose } from '../hooks/useBackClose';
import { clearToast, showToast } from '../components/ui/Toast';
import HousingCard, { MemoBox, StarChips, StarIcon } from '../components/housing/HousingCard';
import {
  AreaSheet, AreaUndoToast, areaSummary, buildAreaGroups, groupOf, subareaOf, withEul,
  type AreaMode, type AreaPick, type AreaToastData,
} from '../components/housing/AreaFilter';
import type { HousingMapItem } from '../components/housing/HousingMap';
import {
  fmtBuilt, fmtCommute, fmtKrw, fmtMonthDay, fmtMrt, fmtSgd, fmtSize, fmtUpdatedAt, fmtWalk,
  nowKst, safeUrl, shopsTotal, shortName,
} from '../components/housing/format';
import ViewingLog from '../components/housing/ViewingLog';
import './Housing.css';

// 지도는 '지도'로 바꿀 때만 받는다(Leaflet 포함).
const HousingMap = lazy(() => import('../components/housing/HousingMap'));

const PAGE = 20;
const RENT_MIN = 2000;
const RENT_MAX = 7000;
const MEMO_MAX = 500;
const DEFAULT_RANK = 'rec2';

type Beds = 'all' | '2' | '3+';
interface Filters {
  maxRent: number;
  beds: Beds;
  hideStairs: boolean;
  /** 출근 셔틀을 탈 때·내릴 때 모두 정류장이 걸어서 SHUTTLE_WALK_MAX분 안인 집만 */
  shuttleNear: boolean;
  /** 고른 동네(subarea)를 뺄지(exclude) 그것만 볼지(only). 고른 게 없으면 전체 */
  areaMode: AreaMode;
  /** 고른 동네 이름. 자료에 없는 이름은 지우지 않고 무시한다 */
  subareas: string[];
}
const SHUTTLE_WALK_MAX = 10;
const DEFAULT_FILTERS: Filters = { maxRent: 6000, beds: 'all', hideStairs: true, shuttleNear: false, areaMode: 'exclude', subareas: [] };
const LOOSE_FILTERS: Filters = { maxRent: RENT_MAX, beds: 'all', hideStairs: false, shuttleNear: false, areaMode: 'exclude', subareas: [] };
const FILTER_KEY = 'housingFilters:v1';

function loadFilters(): Filters {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTER_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_FILTERS;
    const maxRent = Number(raw.maxRent);
    return {
      maxRent: Number.isFinite(maxRent) ? Math.min(RENT_MAX, Math.max(RENT_MIN, Math.round(maxRent / 100) * 100)) : DEFAULT_FILTERS.maxRent,
      beds: raw.beds === '2' || raw.beds === '3+' ? raw.beds : 'all',
      hideStairs: typeof raw.hideStairs === 'boolean' ? raw.hideStairs : DEFAULT_FILTERS.hideStairs,
      shuttleNear: raw.shuttleNear === true,
      areaMode: raw.areaMode === 'only' ? 'only' : 'exclude',
      subareas: Array.isArray(raw.subareas)
        ? [...new Set<string>(raw.subareas.filter((s: unknown) => typeof s === 'string' && s !== ''))]
        : [],
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function shuttleLegNear(leg: HousingShuttleLeg | null | undefined) {
  return typeof leg?.walkMin === 'number' && leg.walkMin <= SHUTTLE_WALK_MAX;
}

function sameFilters(a: Filters, b: Filters) {
  return a.maxRent === b.maxRent && a.beds === b.beds && a.hideStairs === b.hideStairs && a.shuttleNear === b.shuttleNear;
}

function firstPhoto(l: HousingListing) {
  const photos = l.photos ?? [];
  return photos.find(p => !p.floorPlan) ?? photos[0] ?? null;
}

interface Props {
  user: User;
}

export default function Housing({ user }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const mainTab: 'listings' | 'viewings' = searchParams.get('tab') === 'viewings' ? 'viewings' : 'listings';
  const [viewings, setViewings] = useState<HousingViewing[]>([]);
  const [viewingsStatus, setViewingsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [viewingsError, setViewingsError] = useState('');
  const [data, setData] = useState<HousingData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [rankKey, setRankKey] = useState<string | null>(null);
  const [descOpen, setDescOpen] = useState(false);
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [starredOnly, setStarredOnly] = useState(false);
  const [view, setView] = useState<'list' | 'map'>('list');
  const [renderCount, setRenderCount] = useState(PAGE);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [memoFor, setMemoFor] = useState<{ id: string; draft?: string } | null>(null);
  const [photoView, setPhotoView] = useState<{ id: string; index: number } | null>(null);
  const [goneOpen, setGoneOpen] = useState(false);
  const [mapSelected, setMapSelected] = useState<string | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [areaSheetOpen, setAreaSheetOpen] = useState(false);
  const [areaToast, setAreaToast] = useState<AreaToastData | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const pendingOps = useRef(new Map<string, number>());
  const pendingScroll = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const myName = shortName(user.name);

  // ── 불러오기: 들어올 때 + 앱이 다시 보일 때(상대의 별·메모 반영) ─────────────
  const load = useCallback(async (silent: boolean) => {
    if (!silent) setStatus('loading');
    try {
      const fresh = await api.getHousing();
      setData(prev => {
        if (!prev || pendingOps.current.size === 0) return fresh;
        // 아직 저장 중인 별·메모는 화면 값을 유지한다(응답이 오면 그 값으로 맞춘다).
        const picks = { ...fresh.picks };
        for (const id of pendingOps.current.keys()) {
          if (prev.picks[id]) picks[id] = prev.picks[id];
          else delete picks[id];
        }
        return { ...fresh, picks };
      });
      setStatus('ready');
    } catch (err) {
      if (silent && dataRef.current) return;
      setErrorMsg(err instanceof ApiError && err.status === 0 ? '서버에 연결할 수 없어요' : '잠시 후 다시 시도해 주세요.');
      setStatus('error');
    }
  }, []);

  useEffect(() => { void load(false); }, [load]);

  const loadViewings = useCallback(async (silent: boolean) => {
    if (!silent) setViewingsStatus('loading');
    try {
      const res = await api.getHousingViewings();
      setViewings(res.viewings);
      setViewingsStatus('ready');
    } catch (err) {
      if (silent && viewings.length > 0) return;
      setViewingsError(err instanceof ApiError && err.status === 0 ? '서버에 연결할 수 없어요' : '잠시 후 다시 시도해 주세요.');
      setViewingsStatus('error');
    }
  }, [viewings.length]);

  useEffect(() => { void loadViewings(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setMainTab = useCallback((next: 'listings' | 'viewings') => {
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      if (next === 'viewings') p.set('tab', 'viewings');
      else p.delete('tab');
      return p;
    }, { replace: true });
  }, [setSearchParams]);

  const listingIdSet = useMemo(() => new Set((data?.listings ?? []).map(l => String(l.id))), [data?.listings]);

  const updateViewing = useCallback((updated: HousingViewing) => {
    setViewings(prev => prev.map(v => (v.id === updated.id ? updated : v)));
  }, []);

  const jumpToListingByPgId = useCallback((pgId: string) => {
    setMainTab('listings');
    setStarredOnly(false);
    setView('list');
    const idx = (data?.listings ?? []).findIndex(l => String(l.id) === pgId);
    pendingScroll.current = pgId;
    if (idx >= 0) setRenderCount(c => Math.max(c, Math.ceil((idx + 1) / PAGE) * PAGE));
  }, [data?.listings, setMainTab]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void load(true); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch { /* 사생활 보호 모드 */ }
  }, [filters]);

  // ── 순위 · 목록 ─────────────────────────────────────────────
  const rankings = data?.rankings ?? [];
  const activeRanking = rankings.find(r => r.key === rankKey)
    ?? rankings.find(r => r.key === DEFAULT_RANK)
    ?? rankings[0]
    ?? null;
  const activeKey = activeRanking?.key ?? null;
  const listings = data?.listings;
  const picks = data?.picks;

  const rankOf = useCallback((l: HousingListing): number | null => {
    const r = activeKey ? l.rank?.[activeKey] : undefined;
    return typeof r === 'number' ? r : null;
  }, [activeKey]);

  const starredCount = useMemo(
    () => (listings ?? []).filter(l => (picks?.[l.id]?.stars.length ?? 0) > 0).length,
    [listings, picks],
  );

  // ── 구역(동네) ─────────────────────────────────────────────
  // 묶음별 동네와 건수(지금 순위에 든 매물 수, 다른 조건과 무관)
  const areaGroups = useMemo(
    () => buildAreaGroups(listings ?? [], l => rankOf(l) !== null),
    [listings, rankOf],
  );
  const groupSubs = useMemo(
    () => new Map(areaGroups.map(g => [g.name, g.subs.map(s => s.name)])),
    [areaGroups],
  );
  // 저장된 이름 중 지금 자료에 있는 동네만 쓴다
  const pickedSubs = useMemo(() => {
    const known = new Set(areaGroups.flatMap(g => g.subs.map(s => s.name)));
    return new Set(filters.subareas.filter(s => known.has(s)));
  }, [areaGroups, filters.subareas]);
  const areaOn = pickedSubs.size > 0;
  const areaOnly = filters.areaMode === 'only';

  // 출근 셔틀: 자료에 정류장 정보가 하나라도 있어야 필터가 보이고 걸린다
  const hasShuttle = useMemo(() => !!listings?.some(l => l.shuttle?.board || l.shuttle?.alight), [listings]);
  const shuttleOn = filters.shuttleNear && hasShuttle;

  // 즐겨찾기만일 때만 별에 따라 목록이 바뀐다(아니면 별을 눌러도 목록을 다시 거르지 않는다)
  const starPicks = starredOnly ? picks : null;
  const visible = useMemo(() => {
    if (!listings) return [];
    if (starPicks) {
      // 즐겨찾기만: 순위·조건과 상관없이 별 붙은 집 전부(지금 순위 순서, 순위 밖은 뒤로)
      return listings
        .filter(l => (starPicks[l.id]?.stars.length ?? 0) > 0)
        .sort((a, b) => (rankOf(a) ?? Infinity) - (rankOf(b) ?? Infinity));
    }
    return listings
      .filter(l => rankOf(l) !== null)
      .filter(l => typeof l.rentSgd !== 'number' || l.rentSgd <= filters.maxRent)
      .filter(l => filters.beds === 'all' || (filters.beds === '2' ? l.beds === 2 : (l.beds ?? 0) >= 3))
      .filter(l => !(filters.hideStairs && l.stairs === true))
      .filter(l => !shuttleOn || (shuttleLegNear(l.shuttle?.board) && shuttleLegNear(l.shuttle?.alight)))
      .filter(l => !areaOn || pickedSubs.has(subareaOf(l)) === areaOnly)
      .sort((a, b) => rankOf(a)! - rankOf(b)!);
  }, [listings, starPicks, filters, rankOf, areaOn, areaOnly, pickedSubs, shuttleOn]);

  const setAreaMode = useCallback((areaMode: AreaMode) => setFilters(f => ({ ...f, areaMode })), []);
  const setSubs = useCallback((names: string[], on: boolean) => setFilters(f => {
    const rest = f.subareas.filter(s => !names.includes(s));
    return { ...f, subareas: on ? [...rest, ...names] : rest };
  }), []);
  const clearAreas = useCallback(() => setFilters(f => ({ ...f, subareas: [] })), []);
  const closeAreaSheet = useCallback(() => setAreaSheetOpen(false), []);
  const closeAreaToast = useCallback(() => setAreaToast(null), []);

  // 카드의 지역 메뉴 → 바로 적용 + 되돌리기 알림
  const areaRef = useRef({ filters, pickedSubs, groupSubs });
  areaRef.current = { filters, pickedSubs, groupSubs };
  const pickArea = useCallback((l: HousingListing, how: AreaPick) => {
    const { filters: prev, pickedSubs: picked, groupSubs: subsOf } = areaRef.current;
    const sub = subareaOf(l);
    const group = groupOf(l);
    const names = how === 'excludeGroup' ? [...new Set([...(subsOf.get(group) ?? []), sub])] : [sub];
    let areaMode = prev.areaMode;
    let subareas: string[];
    if (how === 'only') {
      areaMode = 'only';
      subareas = [sub];
    } else if (prev.areaMode === 'only' && [...picked].some(s => !names.includes(s))) {
      // '고른 동네만' 보는 중이면 고른 것에서 뺀다
      subareas = prev.subareas.filter(s => !names.includes(s));
    } else if (prev.areaMode === 'only') {
      // 남는 게 없으면 '빼고 보기'로 바꾼다(전체로 돌아가지 않게)
      areaMode = 'exclude';
      subareas = names;
    } else {
      subareas = [...prev.subareas.filter(s => !names.includes(s)), ...names];
    }
    const before = { areaMode: prev.areaMode, subareas: prev.subareas };
    setFilters(f => ({ ...f, areaMode, subareas }));
    clearToast();
    setAreaToast({
      id: Date.now(),
      text: how === 'only' ? `${sub}만 보여요` : how === 'excludeGroup' ? `${group} 묶음을 뺐어요` : `${withEul(sub)} 뺐어요`,
      undo: () => setFilters(f => ({ ...f, ...before })),
    });
  }, []);

  useEffect(() => { setRenderCount(PAGE); }, [activeKey, filters, starredOnly]);

  // 스크롤하면 20건씩 더 그린다
  const hasMore = view === 'list' && renderCount < visible.length;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setRenderCount(c => c + PAGE);
    }, { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, renderCount]);

  // 지도 '자세히' → 목록의 그 카드로
  useLayoutEffect(() => {
    const id = pendingScroll.current;
    if (!id || view !== 'list') return;
    const el = document.querySelector(`[data-listing-id="${CSS.escape(id)}"]`);
    if (!el) return;
    pendingScroll.current = null;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFlashId(id);
  }, [view, renderCount]);
  useEffect(() => {
    if (!flashId) return;
    const t = window.setTimeout(() => setFlashId(null), 1800);
    return () => window.clearTimeout(t);
  }, [flashId]);

  // ── 별·메모 (낙관적 갱신, 실패하면 되돌림) ────────────────────
  const applyPick = useCallback((id: string, pick: HousingPick | null) => {
    setData(d => {
      if (!d) return d;
      const next = { ...d.picks };
      if (pick && (pick.stars.length > 0 || pick.memo)) next[id] = pick;
      else delete next[id];
      return { ...d, picks: next };
    });
  }, []);

  const trackOp = (id: string, delta: 1 | -1) => {
    const n = (pendingOps.current.get(id) ?? 0) + delta;
    if (n > 0) pendingOps.current.set(id, n);
    else pendingOps.current.delete(id);
  };

  const toggleStar = useCallback((id: string) => {
    const prev = dataRef.current?.picks[id];
    const mine = !!prev?.stars.some(s => s.userId === user.id);
    const on = !mine;
    const stars = on
      ? [...(prev?.stars ?? []), { userId: user.id, name: myName }].sort((a, b) => a.userId - b.userId)
      : (prev?.stars ?? []).filter(s => s.userId !== user.id);
    applyPick(id, { stars, memo: prev?.memo ?? null });
    if (on && 'vibrate' in navigator) {
      try { navigator.vibrate(8); } catch { /* 미지원 */ }
    }
    trackOp(id, 1);
    api.setHousingStar(id, on)
      .then(r => applyPick(id, r.pick))
      .catch(() => {
        applyPick(id, prev ?? null);
        showToast(on ? '별을 붙이지 못했어요. 다시 시도해 주세요' : '별을 빼지 못했어요. 다시 시도해 주세요', 'error');
      })
      .finally(() => trackOp(id, -1));
  }, [applyPick, user.id, myName]);

  const saveMemo = useCallback((id: string, raw: string) => {
    const text = raw.trim();
    const prev = dataRef.current?.picks[id];
    if ((prev?.memo?.text ?? '') === text) {
      setMemoFor(null);
      return;
    }
    applyPick(id, {
      stars: prev?.stars ?? [],
      memo: text ? { text, updatedByName: myName, updatedAt: nowKst() } : null,
    });
    setMemoFor(null);
    trackOp(id, 1);
    api.setHousingMemo(id, text)
      .then(r => applyPick(id, r.pick))
      .catch(err => {
        applyPick(id, prev ?? null);
        // 쓴 글을 잃지 않게 시트를 다시 연다
        setMemoFor({ id, draft: raw });
        showToast(err instanceof ApiError && err.status === 400 ? err.message : '메모를 저장하지 못했어요. 다시 시도해 주세요', 'error');
      })
      .finally(() => trackOp(id, -1));
  }, [applyPick, myName]);

  const openMemo = useCallback((id: string) => setMemoFor({ id }), []);
  const openPhoto = useCallback((id: string, index: number) => setPhotoView({ id, index }), []);

  // ── 비교 ───────────────────────────────────────────────────
  const toggleCompare = useCallback((id: string) => {
    setCompareIds(ids => {
      if (ids.includes(id)) return ids.filter(x => x !== id);
      if (ids.length >= 3) {
        showToast('비교는 3곳까지 고를 수 있어요', 'info');
        return ids;
      }
      return [...ids, id];
    });
  }, []);
  const compareListings = useMemo(
    () => compareIds.map(id => listings?.find(l => l.id === id)).filter((l): l is HousingListing => !!l),
    [compareIds, listings],
  );

  // ── 지도 ───────────────────────────────────────────────────
  const mapItems = useMemo<HousingMapItem[]>(() => visible
    .filter(l => typeof l.lat === 'number' && typeof l.lng === 'number')
    .map(l => ({
      id: l.id,
      lat: l.lat as number,
      lng: l.lng as number,
      label: rankOf(l) != null ? String(rankOf(l)) : '·',
      starred: (picks?.[l.id]?.stars.length ?? 0) > 0,
    })), [visible, picks, rankOf]);
  const mapListing = mapSelected ? visible.find(l => l.id === mapSelected) ?? null : null;

  // 폰에선 지도가 화면 아래로 밀려 있으니, 바꿀 때 지도가 화면에 다 들어오게 올린다
  const showMap = () => {
    setView('map');
    requestAnimationFrame(() => toolbarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const goToCard = (id: string) => {
    const idx = visible.findIndex(l => l.id === id);
    if (idx < 0) return;
    pendingScroll.current = id;
    setRenderCount(c => Math.max(c, Math.ceil((idx + 1) / PAGE) * PAGE));
    setMapSelected(null);
    setView('list');
  };

  const filtersLoose = sameFilters(filters, LOOSE_FILTERS);
  const photoV = data?.updatedAt ?? null;
  const fx = data?.fxKrwPerSgd ?? null;
  const memoListing = memoFor ? (listings?.find(l => l.id === memoFor.id) ?? data?.gone.find(g => g.id === memoFor.id) ?? null) : null;
  const photoListing = photoView ? listings?.find(l => l.id === photoView.id) ?? null : null;

  // ── 화면 ───────────────────────────────────────────────────
  return (
    <div className="hs-root">
      <header className="hs-header">
        <div className="hs-headerRow">
          <Link to="/all" className="hs-backBtn" aria-label="전체로 돌아가기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          </Link>
          <div className="hs-headerText">
            <h1 className="hs-title">집 구하기</h1>
            {data?.updatedAt && <span className="hs-updated">{fmtUpdatedAt(data.updatedAt)} 기준</span>}
          </div>
          <Link
            to="/house-tour"
            style={{
              marginLeft: 'auto',
              minHeight: 38,
              padding: '0 12px',
              borderRadius: 10,
              background: 'linear-gradient(135deg, #0284c7, #2563eb)',
              color: '#fff',
              fontWeight: 700,
              fontSize: 12.5,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              textDecoration: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            🧊 3D 집 투어
          </Link>
        </div>
        <p className="hs-notice">매물은 며칠이면 나갑니다. 원문에서 아직 있는지 확인하세요.</p>
        <div className="hs-segment" role="tablist" aria-label="집 구하기 탭" style={{ marginTop: 12 }}>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'listings'}
            className={`hs-segBtn ${mainTab === 'listings' ? 'hs-segBtnOn' : ''}`}
            onClick={() => setMainTab('listings')}
          >
            매물 후보
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'viewings'}
            className={`hs-segBtn ${mainTab === 'viewings' ? 'hs-segBtnOn' : ''}`}
            onClick={() => setMainTab('viewings')}
          >
            뷰잉기록{viewings.length > 0 ? ` (${viewings.length})` : ''}
          </button>
        </div>
      </header>

      {mainTab === 'viewings' ? (
        <ViewingLog
          viewings={viewings}
          status={viewingsStatus}
          errorMsg={viewingsError}
          listingIds={listingIdSet}
          onRetry={() => void loadViewings(false)}
          onUpdate={updateViewing}
          onJumpListing={jumpToListingByPgId}
        />
      ) : (
        <>

      {status === 'loading' && !data && <SkeletonList />}

      {status === 'error' && !data && (
        <div className="app-error-state" role="alert">
          <div className="app-error-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
          </div>
          <p className="app-error-title">매물을 불러오지 못했어요</p>
          <p className="app-error-desc">{errorMsg}</p>
          <button type="button" className="app-error-btn" onClick={() => void load(false)}>다시 시도</button>
        </div>
      )}

      {data && !data.available && (
        <div className="hs-empty">
          <div className="hs-emptyIcon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9v10.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V9" /></svg>
          </div>
          <p className="hs-emptyTitle">아직 매물 데이터가 없어요</p>
          <p className="hs-emptyDesc">매물 목록이 올라오면 여기에 보여요.</p>
        </div>
      )}

      {data?.available && (
        <>
          {/* 1. 순위 전환 */}
          {rankings.length > 0 && (
            <section className="hs-section" aria-label="순위">
              {rankings.length > 1 && (
                <div className="hs-segment" role="tablist" aria-label="순위 고르기">
                  {rankings.map(r => (
                    <button
                      key={r.key}
                      type="button"
                      role="tab"
                      aria-selected={r.key === activeKey}
                      className={`hs-segBtn ${r.key === activeKey ? 'hs-segBtnOn' : ''}`}
                      onClick={() => setRankKey(r.key)}
                    >
                      {r.title}
                    </button>
                  ))}
                </div>
              )}
              {activeRanking?.desc && (
                <div className="hs-rankDesc">
                  <button type="button" className="hs-rankDescToggle" aria-expanded={descOpen} onClick={() => setDescOpen(o => !o)}>
                    {rankings.length > 1 ? `'${activeRanking.title}'은 이렇게 매겼어요` : activeRanking.title}
                    <svg className={descOpen ? 'hs-chevUp' : ''} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                  </button>
                  {descOpen && <p className="hs-rankDescText">{activeRanking.desc}</p>}
                </div>
              )}
            </section>
          )}

          {/* 3. 필터 + 즐겨찾기만 */}
          <section className="hs-section hs-filters" aria-label="조건">
            <div className={starredOnly ? 'hs-filtersOff' : ''}>
              <div className="hs-rentHead">
                <label htmlFor="hs-rent" className="hs-filterLabel">월세 상한</label>
                <span className="hs-rentValue">{fmtSgd(filters.maxRent)} 이하</span>
              </div>
              <input
                id="hs-rent"
                className="hs-range"
                type="range"
                min={RENT_MIN}
                max={RENT_MAX}
                step={100}
                value={filters.maxRent}
                disabled={starredOnly}
                onChange={e => setFilters(f => ({ ...f, maxRent: Number(e.target.value) }))}
                style={{ '--hs-fill': `${((filters.maxRent - RENT_MIN) / (RENT_MAX - RENT_MIN)) * 100}%` } as CSSProperties}
              />
              <div className="hs-chipRow">
                <span className="hs-filterLabel">침실</span>
                <div className="hs-chips" role="radiogroup" aria-label="침실 수">
                  {([['all', '전체'], ['2', '2'], ['3+', '3 이상']] as [Beds, string][]).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={filters.beds === v}
                      disabled={starredOnly}
                      className={`hs-chip ${filters.beds === v ? 'hs-chipOn' : ''}`}
                      onClick={() => setFilters(f => ({ ...f, beds: v }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hs-chipRow hs-areaRow">
                <span className="hs-filterLabel">구역</span>
                <button
                  type="button"
                  className={`hs-chip hs-areaChip ${areaOn ? 'hs-chipOn' : ''}`}
                  aria-haspopup="dialog"
                  aria-label={`구역: ${areaSummary(filters.areaMode, pickedSubs.size)}. 눌러서 고르기`}
                  disabled={starredOnly}
                  onClick={() => setAreaSheetOpen(true)}
                >
                  {areaSummary(filters.areaMode, pickedSubs.size)}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
                </button>
              </div>
            </div>
            <div className="hs-chipRow hs-toggleRow">
              <button
                type="button"
                className={`hs-chip hs-toggle ${filters.hideStairs ? 'hs-chipOn' : ''}`}
                aria-pressed={filters.hideStairs}
                disabled={starredOnly}
                onClick={() => setFilters(f => ({ ...f, hideStairs: !f.hideStairs }))}
              >
                <span className="hs-toggleMark" aria-hidden="true">{filters.hideStairs ? '✓' : ''}</span>
                계단 있는 집 숨기기
              </button>
              {hasShuttle && (
                <button
                  type="button"
                  className={`hs-chip hs-toggle ${filters.shuttleNear ? 'hs-chipOn' : ''}`}
                  aria-pressed={filters.shuttleNear}
                  disabled={starredOnly}
                  onClick={() => setFilters(f => ({ ...f, shuttleNear: !f.shuttleNear }))}
                >
                  <span className="hs-toggleMark" aria-hidden="true">{filters.shuttleNear ? '✓' : ''}</span>
                  출근 셔틀 탈 때·내릴 때 {SHUTTLE_WALK_MAX}분 안
                </button>
              )}
              <button
                type="button"
                className={`hs-chip hs-toggle hs-starToggle ${starredOnly ? 'hs-starToggleOn' : ''}`}
                aria-pressed={starredOnly}
                onClick={() => setStarredOnly(s => !s)}
              >
                <StarIcon filled={starredOnly} size={15} />
                즐겨찾기만{starredCount > 0 ? ` ${starredCount}` : ''}
              </button>
            </div>
            {starredOnly && <p className="hs-filterHint">즐겨찾기만 볼 때는 순위·조건과 상관없이 별 붙은 집을 모두 보여요.</p>}
          </section>

          {/* 결과 수 + 목록/지도 */}
          <div className="hs-toolbar" ref={toolbarRef}>
            <span className="hs-count" aria-live="polite"><strong>{visible.length}</strong>곳</span>
            <div className="hs-viewSwitch" role="tablist" aria-label="보기">
              <button type="button" role="tab" aria-selected={view === 'list'} className={`hs-viewBtn ${view === 'list' ? 'hs-viewBtnOn' : ''}`} onClick={() => setView('list')}>목록</button>
              <button type="button" role="tab" aria-selected={view === 'map'} className={`hs-viewBtn ${view === 'map' ? 'hs-viewBtnOn' : ''}`} onClick={showMap}>지도</button>
            </div>
          </div>

          {visible.length === 0 && (
            <div className="hs-empty hs-emptyResult">
              <p className="hs-emptyTitle">{starredOnly ? '아직 별 붙인 집이 없어요' : '조건에 맞는 집이 없어요'}</p>
              {!starredOnly && areaOn && (
                <p className="hs-emptyDesc">구역 필터가 걸려 있어요 · {areaSummary(filters.areaMode, pickedSubs.size)}</p>
              )}
              {starredOnly ? (
                <button type="button" className="hs-emptyBtn" onClick={() => setStarredOnly(false)}>전체 보기</button>
              ) : (areaOn || !filtersLoose) && (
                <div className="hs-emptyBtns">
                  {areaOn && (
                    <button type="button" className={`hs-emptyBtn ${!filtersLoose ? 'hs-emptyBtnSub' : ''}`} onClick={clearAreas}>구역 필터 풀기</button>
                  )}
                  {!filtersLoose && (
                    <button type="button" className="hs-emptyBtn" onClick={() => setFilters(f => ({ ...LOOSE_FILTERS, areaMode: f.areaMode }))}>필터 풀기</button>
                  )}
                </div>
              )}
            </div>
          )}

          {view === 'list' && visible.length > 0 && (
            <div className="hs-gridWrap">
              <div className="hs-grid">
                {visible.slice(0, renderCount).map(l => (
                  <HousingCard
                    key={l.id}
                    listing={l}
                    rank={rankOf(l)}
                    pick={picks?.[l.id]}
                    myId={user.id}
                    photoV={photoV}
                    fx={fx}
                    compared={compareIds.includes(l.id)}
                    flash={flashId === l.id}
                    onToggleStar={toggleStar}
                    onOpenMemo={openMemo}
                    onOpenPhoto={openPhoto}
                    onToggleCompare={toggleCompare}
                    onPickArea={starredOnly ? undefined : pickArea}
                    onlyThisSub={areaOnly && pickedSubs.size === 1 && pickedSubs.has(subareaOf(l))}
                    groupHasMany={(groupSubs.get(groupOf(l))?.length ?? 0) > 1}
                  />
                ))}
              </div>
              {hasMore && <div ref={sentinelRef} className="hs-sentinel"><span className="hs-spinner" aria-label="더 불러오는 중" /></div>}
            </div>
          )}

          {view === 'map' && visible.length > 0 && (
            <div className="hs-mapWrap">
              <Suspense fallback={<div className="hs-map hs-mapLoading">지도를 불러오는 중…</div>}>
                <HousingMap items={mapItems} selectedId={mapSelected} onSelect={setMapSelected} />
              </Suspense>
              {mapItems.length < visible.length && (
                <p className="hs-mapNote">위치 정보가 없는 {visible.length - mapItems.length}곳은 지도에 없어요.</p>
              )}
              {mapListing && (
                <MapPreview
                  listing={mapListing}
                  rank={rankOf(mapListing)}
                  starred={(picks?.[mapListing.id]?.stars.length ?? 0) > 0}
                  photoV={photoV}
                  onClose={() => setMapSelected(null)}
                  onDetail={() => goToCard(mapListing.id)}
                />
              )}
            </div>
          )}

          {/* 나간 매물 */}
          {view === 'list' && !hasMore && data.gone.length > 0 && (
            <GoneSection
              gone={data.gone}
              picks={picks ?? {}}
              myId={user.id}
              open={goneOpen}
              onToggle={() => setGoneOpen(o => !o)}
              onToggleStar={toggleStar}
              onOpenMemo={openMemo}
            />
          )}
        </>
      )}

        </>
      )}

      {/* 비교 바 */}
      {compareIds.length > 0 && data?.available && !compareOpen && createPortal(
        <div className="hs-compareBar" role="region" aria-label="비교">
          <span className="hs-compareCount">
            {compareListings.length < 2 ? `${compareListings.length}곳 골랐어요 · 1곳 더` : `${compareListings.length}곳 골랐어요`}
          </span>
          <button type="button" className="hs-compareClear" onClick={() => setCompareIds([])} aria-label="비교 고른 것 모두 빼기">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
          <button type="button" className="hs-compareGo" disabled={compareListings.length < 2} onClick={() => setCompareOpen(true)}>
            비교하기 ({compareListings.length})
          </button>
        </div>,
        document.body,
      )}

      {compareOpen && compareListings.length >= 2 && (
        <CompareView
          listings={compareListings}
          rankOf={rankOf}
          fx={fx}
          photoV={photoV}
          onClose={() => setCompareOpen(false)}
        />
      )}

      {memoFor && (
        <MemoSheet
          key={memoFor.id + (memoFor.draft ?? '')}
          title={memoListing?.name ?? '메모'}
          memo={picks?.[memoFor.id]?.memo ?? null}
          initialText={memoFor.draft}
          onClose={() => setMemoFor(null)}
          onSave={text => saveMemo(memoFor.id, text)}
        />
      )}

      {photoView && photoListing && (
        <PhotoViewer
          listing={photoListing}
          startIndex={photoView.index}
          photoV={photoV}
          onClose={() => setPhotoView(null)}
        />
      )}

      {areaSheetOpen && data?.available && (
        <AreaSheet
          groups={areaGroups}
          mode={filters.areaMode}
          picked={pickedSubs}
          resultCount={visible.length}
          onMode={setAreaMode}
          onSet={setSubs}
          onClear={clearAreas}
          onClose={closeAreaSheet}
        />
      )}

      {areaToast && (
        <AreaUndoToast
          toast={areaToast}
          lifted={compareIds.length > 0 && !compareOpen}
          onDone={closeAreaToast}
        />
      )}
    </div>
  );
}

// ============================================================
// 로딩 스켈레톤
// ============================================================

function SkeletonList() {
  return (
    <div className="hs-gridWrap" aria-busy="true" aria-label="불러오는 중">
      <div className="hs-skelBar" />
      <div className="hs-grid">
        {[0, 1, 2].map(i => (
          <div key={i} className="hs-card hs-skelCard">
            <div className="hs-skel hs-skelPhoto" />
            <div className="hs-cardBody">
              <div className="hs-skel hs-skelLine" style={{ width: '62%' }} />
              <div className="hs-skel hs-skelLine" style={{ width: '40%' }} />
              <div className="hs-skel hs-skelLine" style={{ width: '78%' }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================
// 지도에서 고른 집 미리보기
// ============================================================

function MapPreview({
  listing: l,
  rank,
  starred,
  photoV,
  onClose,
  onDetail,
}: {
  listing: HousingListing;
  rank: number | null;
  starred: boolean;
  photoV: string | null;
  onClose: () => void;
  onDetail: () => void;
}) {
  const photo = firstPhoto(l);
  return (
    <div className="hs-mapCard" role="dialog" aria-label={`${l.name} 미리보기`} data-no-tab-swipe>
      {photo ? <img className="hs-mapCardImg" src={api.housingPhotoUrl(photo.file, photoV)} alt="" /> : <div className="hs-mapCardImg" />}
      <div className="hs-mapCardBody">
        <div className="hs-nameLine">
          {rank != null ? <span className="hs-rankBadge">{rank}위</span> : <span className="hs-rankBadge hs-rankBadgeOff">순위 밖</span>}
          {starred && <span className="hs-mapCardStar" aria-label="별 있음"><StarIcon filled size={14} /></span>}
        </div>
        <div className="hs-mapCardName">{l.name}</div>
        <div className="hs-mapCardRent">{fmtSgd(l.rentSgd)}<span className="hs-rentUnit">/월</span></div>
      </div>
      <div className="hs-mapCardActions">
        <button type="button" className="hs-mapCardClose" onClick={onClose} aria-label="닫기">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        <button type="button" className="hs-mapCardGo" onClick={onDetail}>자세히</button>
      </div>
    </div>
  );
}

// ============================================================
// 나간 매물 (사진 없음, 별·메모는 여기서도 지울 수 있다)
// ============================================================

function GoneSection({
  gone,
  picks,
  myId,
  open,
  onToggle,
  onToggleStar,
  onOpenMemo,
}: {
  gone: HousingGone[];
  picks: Record<string, HousingPick>;
  myId: number;
  open: boolean;
  onToggle: () => void;
  onToggleStar: (id: string) => void;
  onOpenMemo: (id: string) => void;
}) {
  return (
    <section className="hs-gone" aria-label="나간 매물">
      <button type="button" className="hs-goneToggle" aria-expanded={open} onClick={onToggle}>
        <span>나간 매물 {gone.length}곳</span>
        <svg className={open ? 'hs-chevUp' : ''} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="hs-goneList">
          <p className="hs-goneHint">별이나 메모를 붙였는데 목록에서 빠진 집이에요.</p>
          {gone.map(g => {
            const pick = picks[g.id];
            const mine = !!pick?.stars.some(s => s.userId === myId);
            const url = safeUrl(g.url);
            return (
              <div key={g.id} className="hs-goneItem">
                <div className="hs-goneHead">
                  <div className="hs-goneName">{g.name ?? `매물 ${g.id}`}</div>
                  {g.area && <div className="hs-area">{g.area}</div>}
                </div>
                <div className="hs-goneMeta">
                  {g.rentSgd != null && <span>마지막 월세 {fmtSgd(g.rentSgd)}</span>}
                  {g.lastSeenAt && <span>{fmtUpdatedAt(g.lastSeenAt).replace(/ \d{2}:\d{2}$/, '')} 자료까지 있었어요</span>}
                </div>
                <StarChips pick={pick} />
                <MemoBox pick={pick} onOpen={() => onOpenMemo(g.id)} />
                <div className="hs-goneActions">
                  {url && (
                    <a className="hs-srcLink" href={url} target="_blank" rel="noopener noreferrer">
                      원문 보기
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
                    </a>
                  )}
                  <button type="button" className={`hs-goneStar ${mine ? 'hs-starOn' : ''}`} aria-pressed={mine} onClick={() => onToggleStar(g.id)}>
                    <StarIcon filled={mine} size={16} />
                    {mine ? '내 별 빼기' : '별 붙이기'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ============================================================
// 공용 메모 시트
// ============================================================

function MemoSheet({
  title,
  memo,
  initialText,
  onClose,
  onSave,
}: {
  title: string;
  memo: HousingPick['memo'];
  initialText?: string;
  onClose: () => void;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState(initialText ?? memo?.text ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useBackClose(true, onClose, 'housing-memo');

  useEffect(() => {
    const t = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* 무시 */ }
    }, 60);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const len = Array.from(text.trim()).length;
  const willDelete = !!memo && text.trim() === '';

  return createPortal(
    <div className="hs-sheetBackdrop" role="dialog" aria-modal="true" aria-label="메모" data-no-tab-swipe onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="hs-sheet">
        <div className="hs-sheetHandle" aria-hidden="true" />
        <div className="hs-sheetHead">
          <div className="hs-sheetTitleWrap">
            <h2 className="hs-sheetTitle">같이 쓰는 메모</h2>
            <span className="hs-sheetSub">{title}</span>
          </div>
          <button type="button" className="hs-iconBtn" onClick={onClose} aria-label="닫기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <textarea
          ref={ref}
          className="hs-memoInput"
          value={text}
          maxLength={MEMO_MAX}
          rows={5}
          placeholder="보러 갈 날, 물어볼 것, 마음에 든 점…"
          onChange={e => { setText(e.target.value); setConfirmDelete(false); }}
        />
        <div className="hs-memoMeta">
          <span>{memo ? `마지막: ${memo.updatedByName} · ${fmtMonthDay(memo.updatedAt)}` : '승하·하람 둘 다 보고 고칠 수 있어요'}</span>
          <span className={len > MEMO_MAX - 30 ? 'hs-memoCountWarn' : ''}>{len}/{MEMO_MAX}</span>
        </div>
        {willDelete && <p className="hs-memoWarn">비운 채로 저장하면 메모가 지워져요.</p>}
        <div className="hs-sheetActions">
          {memo && (
            <button
              type="button"
              className={`hs-sheetDelete ${confirmDelete ? 'hs-sheetDeleteConfirm' : ''}`}
              onClick={() => { if (confirmDelete) onSave(''); else setConfirmDelete(true); }}
            >
              {confirmDelete ? '한 번 더 누르면 지워요' : '메모 지우기'}
            </button>
          )}
          <button type="button" className="hs-sheetSave" onClick={() => onSave(text)}>
            저장
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ============================================================
// 사진 크게 보기
// ============================================================

function PhotoViewer({
  listing,
  startIndex,
  photoV,
  onClose,
}: {
  listing: HousingListing;
  startIndex: number;
  photoV: string | null;
  onClose: () => void;
}) {
  const photos = listing.photos ?? [];
  const stripRef = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(startIndex);
  useBackClose(true, onClose, 'housing-photo');

  useLayoutEffect(() => {
    const el = stripRef.current;
    if (el) el.scrollLeft = startIndex * el.clientWidth;
  }, [startIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = stripRef.current;
      if (e.key === 'Escape') onClose();
      else if (el && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        el.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * el.clientWidth, behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const onScroll = () => {
    const el = stripRef.current;
    if (!el || el.clientWidth === 0) return;
    setIdx(Math.min(photos.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth))));
  };

  return createPortal(
    <div className="hs-viewer" role="dialog" aria-modal="true" aria-label={`${listing.name} 사진`} data-no-tab-swipe>
      <div className="hs-viewerTop">
        <span className="hs-viewerName">{listing.name}</span>
        <span className="hs-viewerCount">{idx + 1}/{photos.length}</span>
        <button type="button" className="hs-viewerClose" onClick={onClose} aria-label="닫기">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>
      <div className="hs-viewerStrip" ref={stripRef} onScroll={onScroll}>
        {photos.map((p, i) => (
          <div key={p.file + i} className={`hs-viewerSlide ${p.floorPlan ? 'hs-viewerPlan' : ''}`}>
            {Math.abs(i - idx) <= 1 && <img src={api.housingPhotoUrl(p.file, photoV)} alt={p.floorPlan ? '평면도' : `사진 ${i + 1}`} draggable={false} />}
            {p.floorPlan && <span className="hs-planBadge">평면도</span>}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}

// ============================================================
// 비교 (전체화면 표)
// ============================================================

function CompareView({
  listings,
  rankOf,
  fx,
  photoV,
  onClose,
}: {
  listings: HousingListing[];
  rankOf: (l: HousingListing) => number | null;
  fx: number | null;
  photoV: string | null;
  onClose: () => void;
}) {
  useBackClose(true, onClose, 'housing-compare');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const dash = <span className="hs-cmpNone">–</span>;
  const rows: { label: string; cell: (l: HousingListing) => ReactNode }[] = [
    {
      label: '월세',
      cell: l => (
        <>
          <strong>{fmtSgd(l.rentSgd)}</strong>
          {fmtKrw(l.rentSgd, fx) && <span className="hs-cmpSub">{fmtKrw(l.rentSgd, fx)}</span>}
        </>
      ),
    },
    { label: '넓이', cell: l => fmtSize(l) ?? dash },
    { label: '침실', cell: l => (l.beds != null ? `${l.beds}개` : dash) },
    { label: '출근', cell: l => fmtCommute(l) ?? dash },
    { label: 'MRT', cell: l => fmtMrt(l) ?? dash },
    {
      label: '동네 가게',
      cell: l => {
        const n = shopsTotal(l);
        return n != null ? <>{n}곳<span className="hs-cmpSub">걸어서 5분 안</span></> : dash;
      },
    },
    {
      label: '몰 도보',
      cell: l => (l.life?.mall?.name ? <>{fmtWalk(l.life.mall)}<span className="hs-cmpSub">{l.life.mall.name}</span></> : dash),
    },
    { label: '아기침대 방', cell: l => l.babyBedRoom ?? dash },
    { label: '준공', cell: l => fmtBuilt(l.built) ?? dash },
  ];

  return createPortal(
    <div className="hs-compare" role="dialog" aria-modal="true" aria-label="집 비교" data-no-tab-swipe>
      <div className="hs-compareTop">
        <button type="button" className="hs-iconBtn" onClick={onClose} aria-label="닫기">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        <h2 className="hs-compareTitle">{listings.length}곳 비교</h2>
      </div>
      <div className="hs-compareScroll">
        <table className="hs-cmpTable">
          <thead>
            <tr>
              <th className="hs-cmpLabel" scope="col"><span className="sr-only">항목</span></th>
              {listings.map(l => {
                const photo = firstPhoto(l);
                const rank = rankOf(l);
                return (
                  <th key={l.id} scope="col" className="hs-cmpHead">
                    {photo ? <img className="hs-cmpImg" src={api.housingPhotoUrl(photo.file, photoV)} alt="" /> : <div className="hs-cmpImg" />}
                    <span className={`hs-rankBadge ${rank == null ? 'hs-rankBadgeOff' : ''}`}>{rank != null ? `${rank}위` : '순위 밖'}</span>
                    <span className="hs-cmpName">{l.name}</span>
                    {l.area && <span className="hs-cmpArea">{l.area}</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.label}>
                <th scope="row" className="hs-cmpLabel">{r.label}</th>
                {listings.map(l => <td key={l.id}>{r.cell(l)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>,
    document.body,
  );
}
