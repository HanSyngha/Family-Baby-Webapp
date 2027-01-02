import { useRef, useEffect, useLayoutEffect, useCallback, useState, lazy, Suspense } from 'react';
import type { MouseEvent, ReactElement } from 'react';
import { Routes, Route, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, type User, type ImmSummary } from '../../api';
import { useInstallPrompt } from '../../hooks/useInstallPrompt';
import { isNativeApp } from '../../lib/backup';
import { wantsCookCup } from '../../lib/cookAutoOpen';
import { attachFcmNavigator, initNativeFcm, refreshNativeFcmStatus } from '../../lib/fcm';
import styles from './AppShell.module.css';
import Gallery from '../../pages/Gallery';
const Home = lazy(() => import('../../pages/Home'));
const Calendar = lazy(() => import('../../pages/Calendar'));
const Trip = lazy(() => import('../../pages/Trip'));
const Parenting = lazy(() => import('../../pages/Parenting'));
const Life = lazy(() => import('../../pages/Life'));
const All = lazy(() => import('../../pages/All'));
const Settings = lazy(() => import('../../pages/Settings'));
// 이민 탭은 두 사람만 쓰므로 별도 청크 — 다른 계정은 내려받지도 않는다.
const Immigration = lazy(() => import('../../pages/Immigration'));
// 가계부 탭은 승하(id=1)만 쓰므로 별도 청크 — 다른 계정은 내려받지도 않는다.
const Ledger = lazy(() => import('../../pages/Ledger'));
// 마트 분석은 승하·하람 공용, 킹은 승하(id=1) 전용 — 별도 청크.
const Mart = lazy(() => import('../../pages/Mart'));
const King = lazy(() => import('../../pages/King'));
const Mood = lazy(() => import('../../pages/Mood'));
// 집 구하기는 승하·하람만 쓰므로 별도 청크 — 지도(Leaflet)는 그 안에서 또 따로 받는다.
const Housing = lazy(() => import('../../pages/Housing'));
// 3D 집 투어 (승하·하람 전용) — Three.js 3D 시뮬레이터 별도 청크.
const HouseTour = lazy(() => import('../../pages/HouseTour'));
// 문서는 승하·하람만 쓰므로 별도 청크 — PDF 보기(pdf.js)는 그 안에서 또 따로 받는다.
const Docs = lazy(() => import('../../pages/Docs'));
// 나들이 이용권 지도(가든스 바이 더 베이·만다이) — 별도 청크.
const Outings = lazy(() => import('../../pages/Outings'));
// 집밥 월드컵은 승하·하람만 쓰므로 별도 청크. 앱에 들어올 때 뜨는 창은 세션당 한 번만 물어본다.
const Cooking = lazy(() => import('../../pages/Cooking'));
// 청크를 못 받아도 앱은 그대로 떠야 하므로 실패하면 조용히 넘어간다.
const CookCupAutoOpen = lazy(() => import('../cooking/CookCupAutoOpen').catch(() => ({ default: () => null })));

interface Props {
  user: User;
  onLogout: () => void;
}

// 여행 탭은 이민 준비 기간 동안 숨긴다(2026-10-06). 라우트·코드·데이터는 그대로라 /trip 주소로는 열리고,
// true로 바꾸면 탭이 다시 보인다.
const SHOW_TRIP_TAB = false;

export interface NavItem {
  path: string;
  label: string;
  description?: string;
  icon: (p: IconProps) => ReactElement;
  hideNarrow?: boolean;
  hidden?: boolean;
  immigrationOnly?: boolean;
  ledgerOnly?: boolean;
  martOnly?: boolean;
  kingOnly?: boolean;
  moodOnly?: boolean;
  housingOnly?: boolean;
  docsOnly?: boolean;
  cookingOnly?: boolean;
  archived?: boolean;
}

// hideNarrow: 폴드 접힌 상태(≤300px)에선 바텀탭에서 숨긴다(칸당 44px 확보). 사이드바에는 그대로 남음.
// immigrationOnly: 승하·하람만 (서버 /api/immigration/summary가 200일 때만 보인다).
// ledgerOnly: 승하(id=1)만 (클라 user.id === 1일 때만 /api/ledger/summary를 불러 200이면 보인다).
// housingOnly: 승하·하람만 (HOUSING_USER_IDS). 진짜 게이트는 서버(/api/housing/* 404).
// docsOnly: 승하·하람만 (DOCS_USER_IDS). 진짜 게이트는 서버(/api/docs/* 404).
// cookingOnly: 승하·하람만 (COOKING_USER_IDS). 진짜 게이트는 서버(/api/cooking/* 404).
// archived: true로 두면 하단 탭·사이드바 대신 '전체' 화면(/all) 안에 보관된다.
//           하단 탭·사이드바로 되돌리려면 해당 항목의 archived: true 를 지우거나 false로 바꾸면
//           아래에 적힌 원래 자리로 그대로 돌아온다. 보관 항목이 하나도 없으면 '전체' 탭도 스스로 숨는다.
const NAV_ITEMS: NavItem[] = [
  { path: '/home', label: '홈', icon: HomeIcon },
  { path: '/gallery', label: '갤러리', icon: GalleryIcon },
  { path: '/schedule', label: '일정', icon: CalendarIcon },
  { path: '/house-tour', label: '3D 집 투어', description: '오늘 본 집 5선 · 1인칭 3D 공간 시뮬레이터', icon: HouseTourIcon, housingOnly: true, archived: true },
  { path: '/immigration', label: '이민', description: '싱가포르 이주 안건·할 일', icon: ImmigrationIcon, immigrationOnly: true, archived: true },
  { path: '/ledger', label: '가계부', description: '싱가포르 생활비 지출 (SGD)', icon: LedgerIcon, ledgerOnly: true, archived: true },
  { path: '/mart', label: '마트 분석', description: '영수증별 마트 물가 비교', icon: MartIcon, martOnly: true, archived: true },
  { path: '/king', label: '킹', description: '음성 기록 · 날짜 · 위치', icon: KingIcon, kingOnly: true, archived: true },
  { path: '/mood', label: '땅콩 기분', description: '5단계 기분 기록 · 잠금화면', icon: MoodIcon, moodOnly: true, archived: true },
  { path: '/housing', label: '집 구하기', description: '싱가포르 월세집 후보', icon: HousingIcon, housingOnly: true, archived: true },
  { path: '/docs', label: '파일', description: '문서·백업 파일 보관함', icon: DocsIcon, docsOnly: true, archived: true },
  { path: '/cooking', label: '집밥 월드컵', description: '집에서 해 먹은 요리 순위', icon: CookingIcon, cookingOnly: true, archived: true },
  { path: '/outings', label: '싱가폴 지도', description: '관광지마다 이용권별로 갈 수 있는 곳', icon: OutingsIcon, archived: true },
  { path: '/trip', label: '여행', icon: TripIcon, hidden: !SHOW_TRIP_TAB },
  { path: '/parenting', label: '육아', description: '수유·수면·기저귀·성장 기록', icon: ParentingIcon, archived: true },
  { path: '/life', label: '생활', description: '캘린더·할 일·노트', icon: LifeIcon, archived: true },
  { path: '/all', label: '전체', icon: AllIcon },
  { path: '/settings', label: '설정', icon: SettingsIcon, hideNarrow: true },
];

const EXTERNAL_URL = 'https://syngha.synology.me:2280?from=family';

// 집 구하기를 보는 두 사람 — server/admins.ts의 ADMIN_USER_IDS(1=한승하, 3=황하람)와 같게 둔다.
const HOUSING_USER_IDS: readonly number[] = [1, 3];
const MART_USER_IDS: readonly number[] = [1, 3];
const KING_USER_IDS: readonly number[] = [1, 3];
const MOOD_USER_IDS: readonly number[] = [1, 3];
// 문서를 쓰는 두 사람 — 위와 같다.
const DOCS_USER_IDS: readonly number[] = [1, 3];
// 집밥 월드컵을 하는 두 사람 — 위와 같다.
const COOKING_USER_IDS: readonly number[] = [1, 3];

export default function AppShell({ user, onLogout }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const { canInstall, install } = useInstallPrompt();
  const contentRef = useRef<HTMLElement>(null);
  const touchRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // ── 이민 탭 접근 ─────────────────────────────────────────────
  // null = 확인 중. 지난번 결과를 기억해 두어 탭이 늦게 '튀어나오지' 않게 한다.
  const immKey = `immAccess:${user.id}`;
  const [immAccess, setImmAccess] = useState<boolean | null>(() => {
    try { if (localStorage.getItem(immKey) === '1') return true; } catch { /* 사생활 보호 모드 */ }
    return user.role === 'master' ? null : false;
  });
  const [immSummary, setImmSummary] = useState<ImmSummary | null>(null);
  const refreshImm = useCallback(() => {
    if (user.role !== 'master') return;
    api.getImmigrationSummary()
      .then(s => {
        setImmSummary(s);
        setImmAccess(true);
        try { localStorage.setItem(immKey, '1'); } catch { /* 무시 */ }
      })
      .catch(err => {
        if (err instanceof Error && err.message === 'Forbidden') {
          setImmAccess(false);
          try { localStorage.removeItem(immKey); } catch { /* 무시 */ }
        }
      });
  }, [user.role, immKey]);
  useEffect(() => { refreshImm(); }, [refreshImm, location.pathname]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refreshImm(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshImm]);

  // ── 가계부 탭 접근 (한승하 id=1 전용) ─────────────────────────
  // user.id === 1일 때만 /api/ledger/summary를 불러 200이면 '전체' 안에 항목을 보인다.
  // 다른 계정(하람 id=3 등)은 요청 자체를 보내지 않고 /ledger 진입 시 /all로 보낸다.
  const [ledgerAccess, setLedgerAccess] = useState<'checking' | 'granted' | 'denied' | 'error'>(() =>
    user.id === 1 ? 'checking' : 'denied',
  );
  const refreshLedger = useCallback(() => {
    if (user.id !== 1) {
      setLedgerAccess('denied');
      return;
    }
    api.getLedgerSummary()
      .then(() => {
        setLedgerAccess('granted');
      })
      .catch(err => {
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          setLedgerAccess('denied');
        } else {
          setLedgerAccess(cur => (cur === 'granted' ? 'granted' : 'error'));
        }
      });
  }, [user.id]);
  useEffect(() => {
    if (user.id !== 1) {
      setLedgerAccess('denied');
      return;
    }
    setLedgerAccess('checking');
    refreshLedger();
  }, [user.id, refreshLedger]);
  useEffect(() => {
    if (user.id !== 1) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshLedger();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user.id, refreshLedger]);

  // ── 네이티브 앱 FCM 푸시 알림 ─────────────────────────────────
  // 로그인한 관리자 화면에서 알림 권한 1회 요청·토큰 등록·알림 탭 이동·포그라운드 토스트 연결.
  useEffect(() => {
    if (!isNativeApp) return;
    return attachFcmNavigator((url) => navigate(url));
  }, [navigate]);

  useEffect(() => {
    if (!isNativeApp) return;
    void initNativeFcm(user);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshNativeFcmStatus();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user]);
  const canHousing = HOUSING_USER_IDS.includes(user.id);
  const canMart = MART_USER_IDS.includes(user.id);
  const canKing = KING_USER_IDS.includes(user.id);
  const canMood = MOOD_USER_IDS.includes(user.id);
  const canDocs = DOCS_USER_IDS.includes(user.id);
  const canCooking = COOKING_USER_IDS.includes(user.id);
  // 주소에 ?가 있으면 알림을 눌러 특정 화면을 보러 온 것이다(그 화면이 곧 ?를 지우므로 켤 때 본다)
  const [cookCupWanted] = useState(() => canCooking && !window.location.search && wantsCookCup(user.id));
  const accessibleItems = NAV_ITEMS.filter(
    item => !item.hidden
      && (!item.immigrationOnly || immAccess)
      && (!item.ledgerOnly || (user.id === 1 && ledgerAccess === 'granted'))
      && (!item.martOnly || canMart)
      && (!item.kingOnly || canKing)
      && (!item.moodOnly || canMood)
      && (!item.housingOnly || canHousing)
      && (!item.docsOnly || canDocs)
      && (!item.cookingOnly || canCooking),
  );
  const archivedItems = accessibleItems.filter(item => item.archived);
  const hasArchived = archivedItems.length > 0;
  const navItems = accessibleItems.filter(item => !item.archived && (item.path !== '/all' || hasArchived));

  const itemBadge = (path: string) => (path === '/immigration' ? immSummary?.pendingVotes ?? 0 : 0);
  const archivedBadgeTotal = archivedItems.reduce((sum, item) => sum + itemBadge(item.path), 0);
  const badgeFor = (path: string) => (path === '/all' ? archivedBadgeTotal : itemBadge(path));

  const isOnArchivedRoute = archivedItems.some(item => location.pathname.startsWith(item.path));
  const isNavActive = (path: string, routerActive: boolean) =>
    routerActive || (path === '/all' && isOnArchivedRoute);

  const handleExternalClick = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    if (!isNativeApp) return;
    event.preventDefault();
    window.location.href = EXTERNAL_URL;
  }, []);

  // 첫 화면 로딩이 끝난 유휴 시점에 주요 탭 청크를 미리 받아 탭 전환 지연을 없앤다
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let idleId: number | undefined;
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    const prefetchTabs = () => {
      if (cancelled) return;
      void import('../../pages/Home');
      void import('../../pages/Calendar');
      void import('../../pages/All');
      void import('../../pages/Settings');
    };
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        if (ric) idleId = ric(prefetchTabs, { timeout: 2500 });
        else prefetchTabs();
      }, 1500);
    };
    if (document.readyState === 'complete') {
      schedule();
    } else {
      window.addEventListener('load', schedule, { once: true });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('load', schedule);
      if (timer !== undefined) window.clearTimeout(timer);
      if (idleId !== undefined) cic?.(idleId);
    };
  }, []);

  // Wake Lock: 앱 사용 중 화면 꺼짐 방지
  useEffect(() => {
    let wl: WakeLockSentinel | null = null;
    const request = async () => {
      try {
        if ('wakeLock' in navigator) {
          wl = await navigator.wakeLock.request('screen');
        }
      } catch { /* 권한 거부 또는 미지원 */ }
    };
    request();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        request();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      wl?.release();
    };
  }, []);

  // 세로 고정: Screen Orientation API (Android PWA)
  useEffect(() => {
    try {
      // lock은 TS 기본 타입(lib.dom)에 없어 타입만 덧붙인다. 동작은 그대로.
      (screen.orientation as (ScreenOrientation & { lock?: (o: 'portrait') => Promise<void> }) | undefined)?.lock?.('portrait').catch(() => {});
    } catch { /* 미지원 브라우저 */ }
  }, []);

  // ── 탭별 스크롤 위치 기억/복원 ────────────────────────────────
  // 갤러리는 마운트를 유지해 돌아오면 즉시 같은 DOM 높이로 복원한다.
  // 다른 탭(홈·일정·전체·설정 등)은 기존대로 탭 루트 단위로 기억/복원한다.
  const scrollMemory = useRef(new Map<string, number>());
  const tabKey = '/' + (location.pathname.split('/')[1] || '');
  const isGallery = tabKey === '/gallery';
  const [galleryMounted, setGalleryMounted] = useState(isGallery);
  const galleryWrapRef = useRef<HTMLDivElement>(null);
  const routeWrapRef = useRef<HTMLDivElement>(null);
  const activeTabKeyRef = useRef(tabKey);
  activeTabKeyRef.current = tabKey;

  useEffect(() => {
    if (isGallery && !galleryMounted) setGalleryMounted(true);
  }, [isGallery, galleryMounted]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    // 실제로 스크롤하는 요소는 폭에 따라 다르다.
    // 데스크톱(≥768px)은 .content가 100dvh로 잘려 main이 스크롤하지만,
    // 모바일은 .shell이 min-height라 main이 콘텐츠만큼 늘어나고 '문서'가 스크롤한다.
    const scroller = (): HTMLElement =>
      el.scrollHeight > el.clientHeight + 4 ? el : (document.scrollingElement as HTMLElement);

    const target = scrollMemory.current.get(tabKey) ?? 0;
    let settled = false;
    const apply = () => {
      if (settled) return;
      // 목록이 아직 덜 그려졌으면 원하는 위치까지 못 간다 → 도달할 때까지 재시도
      const sc = scroller();
      const prevBehavior = sc.style.scrollBehavior;
      sc.style.scrollBehavior = 'auto';
      sc.scrollTop = target;
      sc.style.scrollBehavior = prevBehavior;
      if (target === 0 || Math.abs(sc.scrollTop - target) < 2) settled = true;
    };
    // 마운트가 유지된 갤러리 등은 페인트 전에 즉시 복원된다.
    apply();
    const rafId = settled ? null : requestAnimationFrame(apply);

    // 비동기로 높이가 자라는 탭을 위해 잠깐 따라간다
    const activeChild = isGallery ? galleryWrapRef.current : routeWrapRef.current;
    const ro = new ResizeObserver(apply);
    if (activeChild) ro.observe(activeChild);
    const stop = window.setTimeout(() => { settled = true; ro.disconnect(); }, 1200);

    // 사용자가 화면을 건드리는 순간 복원을 포기한다.
    // 안 그러면 복원 로직이 드래그를 계속 되돌려 "스크롤이 안 된다"로 느껴진다.
    const giveUp = () => { settled = true; ro.disconnect(); };
    const opts = { passive: true, once: true } as const;
    window.addEventListener('touchstart', giveUp, opts);
    window.addEventListener('wheel', giveUp, opts);
    window.addEventListener('keydown', giveUp, { once: true });

    const onScroll = () => {
      if (settled && activeTabKeyRef.current === tabKey) {
        scrollMemory.current.set(tabKey, scroller().scrollTop);
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      // 여기서 scrollTop을 읽어 저장하면 안 된다.
      // cleanup 시점엔 이미 새 화면으로 교체돼 문서가 짧아져 0으로 클램프된 상태라,
      // scroll 리스너가 저장해 둔 진짜 위치를 0으로 덮어쓴다.
      if (rafId !== null) cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('touchstart', giveUp);
      window.removeEventListener('wheel', giveUp);
      window.removeEventListener('keydown', giveUp);
      ro.disconnect();
      window.clearTimeout(stop);
    };
  }, [tabKey, isGallery]);

  // ── 전환 방향 ───────────────────────────────────────────────
  // 오른쪽 탭으로 가면 새 화면이 오른쪽에서, 왼쪽이면 왼쪽에서 들어온다.
  // 보관된 화면(/immigration·/parenting·/life)은 '전체' 탭의 자리로 친다.
  const activeNavIdx = (() => {
    const direct = navItems.findIndex(item => location.pathname.startsWith(item.path));
    if (direct >= 0) return direct;
    if (isOnArchivedRoute) return navItems.findIndex(item => item.path === '/all');
    return -1;
  })();

  const prevNav = useRef<{ idx: number; archived: boolean }>({ idx: -1, archived: false });
  const [back, setBack] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(() => {
    try { return localStorage.getItem('installBannerDismissed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    if (prevNav.current.idx >= 0 && activeNavIdx >= 0) {
      if (activeNavIdx !== prevNav.current.idx) {
        setBack(activeNavIdx < prevNav.current.idx);
      } else if (prevNav.current.archived && !isOnArchivedRoute) {
        setBack(true);
      } else {
        setBack(false);
      }
    }
    if (activeNavIdx >= 0) {
      prevNav.current = { idx: activeNavIdx, archived: isOnArchivedRoute };
    }
  }, [location.pathname, activeNavIdx, isOnArchivedRoute]);

  const navPaths = navItems.map(item => item.path).join('|');
  const handleSwipe = useCallback((dx: number) => {
    const paths = navPaths.split('|');
    const currentIdx = activeNavIdx;
    if (currentIdx < 0) return;
    if (dx < 0 && currentIdx < paths.length - 1) {
      navigate(paths[currentIdx + 1]);
    } else if (dx > 0 && currentIdx > 0) {
      navigate(paths[currentIdx - 1]);
    }
  }, [activeNavIdx, navigate, navPaths]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const hasHorizontalScrollAncestor = (startEl: Element, boundary: Element): boolean => {
      let node: HTMLElement | null = startEl instanceof HTMLElement ? startEl : startEl.parentElement;
      while (node && node !== boundary) {
        if (node.scrollWidth > node.clientWidth + 1) {
          const ox = getComputedStyle(node).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const onStart = (e: TouchEvent) => {
      // 멀티터치(핀치 등)이거나 useBackClose로 열린 창이 있으면 탭 전환 금지
      if (e.touches.length !== 1) { touchRef.current = null; return; }
      const overlay = (history.state as { overlay?: unknown } | null)?.overlay;
      if (typeof overlay === 'number' && overlay > 0) { touchRef.current = null; return; }

      const target = e.target instanceof Element ? e.target : null;
      if (!target) { touchRef.current = null; return; }
      if (
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], .shorts-viewer-root, [data-no-tab-swipe]'
        ) ||
        hasHorizontalScrollAncestor(target, el)
      ) {
        touchRef.current = null;
        return;
      }
      touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, time: Date.now() };
    };
    const onCancel = () => {
      touchRef.current = null;
    };
    const onEnd = (e: TouchEvent) => {
      const start = touchRef.current;
      if (!start) return;
      const overlay = (history.state as { overlay?: unknown } | null)?.overlay;
      if (typeof overlay === 'number' && overlay > 0) { touchRef.current = null; return; }
      const end = e.changedTouches[0];
      const dx = end.clientX - start.x;
      const dy = end.clientY - start.y;
      const dt = Date.now() - start.time;
      // Primarily horizontal, >70px, <400ms
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8 && dt < 400) {
        handleSwipe(dx);
      }
      touchRef.current = null;
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });
    el.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onCancel);
    };
  }, [handleSwipe]);

  return (
    <div className={`${styles.shell} ${location.pathname.startsWith('/immigration') && immAccess ? styles.shellImm : ''}`}>
      {/* Desktop Sidebar */}
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeader}>
          <span className={styles.logo}>땅콩패밀리</span>
        </div>
        <nav className={styles.sidebarNav}>
          {navItems.map(({ path, label, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              className={({ isActive }) =>
                `${styles.navItem} ${isNavActive(path, isActive) ? styles.navItemActive : ''}`
              }
            >
              {({ isActive }) => {
                const active = isNavActive(path, isActive);
                return (
                  <>
                    <Icon active={active} />
                    <span>{label}</span>
                    {badgeFor(path) > 0 && <span className={styles.navBadge}>{badgeFor(path)}</span>}
                  </>
                );
              }}
            </NavLink>
          ))}
          <a
            href={EXTERNAL_URL}
            className={styles.navItem}
            target={isNativeApp ? undefined : '_blank'}
            rel={isNativeApp ? undefined : 'noopener noreferrer'}
            onClick={handleExternalClick}
          >
            <PeanutIcon />
            <span>콩땅</span>
          </a>
        </nav>
        <div className={styles.sidebarFooter}>
          {canInstall && (
            <button onClick={install} className={styles.installBtn}>
              <DownloadIcon />
              앱 설치하기
            </button>
          )}
          <div className={styles.userInfo}>
            {user.profileImage ? (
              <img src={user.profileImage} alt="" className={styles.avatar} />
            ) : (
              <div className={styles.avatarFallback}>{user.name[0]}</div>
            )}
            <span className={styles.userName}>{user.name}</span>
          </div>
          <button onClick={onLogout} className={styles.logoutBtn}>로그아웃</button>
        </div>
      </aside>

      {/* Mobile Install Banner — 화면에서 가장 강한 색을 광고가 차지하지 않도록 조용하게, 닫을 수 있게 */}
      {canInstall && !installDismissed && (
        <div className={styles.installBanner}>
          <span>홈 화면에 추가하면 더 빠르게 열려요</span>
          <button className={styles.installBannerCta} onClick={install}>설치</button>
          <button
            className={styles.installBannerClose}
            onClick={() => { setInstallDismissed(true); try { localStorage.setItem('installBannerDismissed', '1'); } catch { /* 사생활 보호 모드 */ } }}
            aria-label="닫기"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
      )}

      {/* Content */}
      <main ref={contentRef} className={styles.content}>
        {/* 갤러리만 라우트 밖에 1회 마운트해 display로 숨김 유지 — 탭 오갈 때 목록·스크롤·정렬·서브탭 즉시 복원 */}
        {galleryMounted && (
          <div
            ref={galleryWrapRef}
            className={isGallery ? `${styles.page} ${back ? styles.pageBack : ''}` : undefined}
            style={isGallery ? undefined : { display: 'none' }}
            aria-hidden={!isGallery || undefined}
          >
            <Gallery user={user} active={isGallery} />
          </div>
        )}
        {!isGallery && (
          <div key={tabKey} ref={routeWrapRef} className={`${styles.page} ${back ? styles.pageBack : ''}`}>
          <Suspense fallback={null}>
          <Routes>
            <Route index element={<Navigate to="/home" replace />} />
            <Route path="home/*" element={<Home user={user} />} />
            <Route path="gallery/*" element={null} />
            <Route path="schedule/*" element={<Calendar user={user} title="일정" />} />
            <Route path="calendar/*" element={<Navigate to="/schedule" replace />} />
            <Route path="trip/*" element={<Trip user={user} />} />
            <Route
              path="immigration/*"
              element={
                immAccess === false ? <Navigate to="/home" replace />
                  : immAccess === null ? null
                  : <Suspense fallback={null}><Immigration user={user} summary={immSummary} onChanged={refreshImm} /></Suspense>
              }
            />
            <Route
              path="ledger/*"
              element={
                user.id !== 1 || ledgerAccess === 'denied' ? <Navigate to="/all" replace />
                  : ledgerAccess === 'checking' ? null
                  : ledgerAccess === 'error' ? (
                    <div className="app-error-state">
                      <div className="app-error-icon" aria-hidden="true">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="9.5" />
                          <path d="M12 7.5v5.5M12 16.5h.01" />
                        </svg>
                      </div>
                      <p className="app-error-title">가계부를 불러오지 못했어요</p>
                      <p className="app-error-desc">잠시 후 다시 시도해 주세요.</p>
                      <button type="button" className="app-error-btn" onClick={() => { setLedgerAccess('checking'); refreshLedger(); }}>
                        다시 시도
                      </button>
                    </div>
                  )
                  : <Suspense fallback={null}><Ledger /></Suspense>
              }
            />
            <Route
              path="mart/*"
              element={canMart ? <Suspense fallback={null}><Mart /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="king/*"
              element={canKing ? <Suspense fallback={null}><King /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="mood/*"
              element={canMood ? <Suspense fallback={null}><Mood user={user} /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="housing/*"
              element={canHousing ? <Suspense fallback={null}><Housing user={user} /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="house-tour/*"
              element={canHousing ? <Suspense fallback={null}><HouseTour user={user} /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="docs/*"
              element={canDocs ? <Suspense fallback={null}><Docs user={user} /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route
              path="cooking/*"
              element={canCooking ? <Suspense fallback={null}><Cooking user={user} /></Suspense> : <Navigate to="/all" replace />}
            />
            <Route path="outings/*" element={<Suspense fallback={null}><Outings /></Suspense>} />
            <Route path="parenting/*" element={<Parenting user={user} />} />
            <Route path="life/*" element={<Life user={user} />} />
            <Route
              path="all/*"
              element={
                !hasArchived && immAccess !== null && ledgerAccess !== 'checking'
                  ? <Navigate to="/home" replace />
                  : <All items={archivedItems} badgeFor={itemBadge} />
              }
            />
            <Route path="settings/*" element={<Settings user={user} onLogout={onLogout} />} />
          </Routes>
          </Suspense>
          </div>
        )}
      </main>

      {/* Mobile Bottom Tab */}
      <nav className={styles.bottomTab}>
        {navItems.map(({ path, label, icon: Icon, hideNarrow }) => (
          <NavLink
            key={path}
            to={path}
            className={({ isActive }) =>
              `${styles.tabItem} ${isNavActive(path, isActive) ? styles.tabItemActive : ''} ${hideNarrow ? styles.tabItemNarrowHide : ''}`
            }
          >
            {({ isActive }) => {
              const active = isNavActive(path, isActive);
              return (
                <>
                  <Icon active={active} />
                  <span>{label}</span>
                  {badgeFor(path) > 0 && <span className={styles.tabBadge} aria-label={`투표 기다리는 안건 ${badgeFor(path)}건`}>{badgeFor(path)}</span>}
                </>
              );
            }}
          </NavLink>
        ))}
        <a
          href={EXTERNAL_URL}
          className={styles.tabItem}
          target={isNativeApp ? undefined : '_blank'}
          rel={isNativeApp ? undefined : 'noopener noreferrer'}
          onClick={handleExternalClick}
        >
          <PeanutIcon />
          <span>콩땅</span>
        </a>
      </nav>

      {cookCupWanted && <Suspense fallback={null}><CookCupAutoOpen userId={user.id} /></Suspense>}
    </div>
  );
}

// ============================================================
// Icons (simple SVG)
// ============================================================

// 활성 탭은 아이콘 안쪽을 옅게 채운다 (인스타/iOS의 outline→fill 전환을
// 7개 아이콘을 다시 그리지 않고 한 규칙으로 처리).
type IconProps = { active?: boolean };
const fillIf = (active?: boolean) =>
  active ? { fill: 'currentColor' as const, fillOpacity: 0.18 } : {};

function HomeIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" {...fillIf(active)} />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}

function GalleryIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" {...fillIf(active)} />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  );
}

function TripIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.8 19.2 16 11l3.5-3.5a2.1 2.1 0 0 0-3-3L13 8 4.8 6.2a.7.7 0 0 0-.7 1.1L7.5 11l-2 2H3.5l-.8 1.6 3.3 1.4 1.4 3.3L9 18.5V16.5l2-2 3.7 3.4a.7.7 0 0 0 1.1-.7z" {...fillIf(active)} />
    </svg>
  );
}

function ImmigrationIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="2.5" width="14" height="19" rx="2.2" {...fillIf(active)} />
      <circle cx="12" cy="10" r="3.4" />
      <path d="M8.6 10h6.8M12 6.6c-.9 1-1.3 2.1-1.3 3.4s.4 2.4 1.3 3.4M12 6.6c.9 1 1.3 2.1 1.3 3.4s-.4 2.4-1.3 3.4" />
      <path d="M9.2 17.2h5.6" />
    </svg>
  );
}

function LedgerIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="15" rx="3" {...fillIf(active)} />
      <path d="M3 10h18" />
      <path d="M16 14.5h2" />
      <path d="M7 14.5h4" />
    </svg>
  );
}

function HousingIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9v10.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V9" {...fillIf(active)} />
      <circle cx="11.5" cy="14" r="2.6" />
      <path d="m13.4 15.9 2.1 2.1" />
    </svg>
  );
}

function HouseTourIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.8 3.5 7.4v9.2L12 21.2l8.5-4.6V7.4L12 2.8z" {...fillIf(active)} />
      <path d="M3.5 7.4 12 12l8.5-4.6" />
      <path d="M12 12v9.2" />
    </svg>
  );
}

function OutingsIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5V6.5a1.5 1.5 0 0 1 1.5-1.5h14a1.5 1.5 0 0 1 1.5 1.5v2a2.5 2.5 0 0 0 0 5v2a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-2a2.5 2.5 0 0 0 0-5z" {...fillIf(active)} />
      <path d="M14.5 5v3M14.5 11v2M14.5 16v3" />
      <path d="M7.5 9.5c1.6 0 2.5 1 2.5 2.2 0 1.6-2.5 3.3-2.5 3.3S5 13.3 5 11.7c0-1.2.9-2.2 2.5-2.2z" />
    </svg>
  );
}

function CookingIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12h18a9 9 0 0 1-5.2 8.2V21H8.2v-.8A9 9 0 0 1 3 12z" {...fillIf(active)} />
      <path d="M8.5 8.5c-1.2-1.6 1.2-2.6 0-4.5M12.5 8.5c-1.2-1.6 1.2-2.6 0-4.5M16.5 8.5c-1.2-1.6 1.2-2.6 0-4.5" />
    </svg>
  );
}

function DocsIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7.5 3.5h6.2L18.5 8.3V19a1.5 1.5 0 0 1-1.5 1.5H7.5A1.5 1.5 0 0 1 6 19V5a1.5 1.5 0 0 1 1.5-1.5z" {...fillIf(active)} />
      <path d="M13.5 3.5V8.5h5" />
      <circle cx="11.5" cy="14" r="2.4" />
      <path d="m13.3 15.8 1.9 1.9" />
    </svg>
  );
}

function CalendarIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="3" {...fillIf(active)} />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function TodoIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 11l3 3L22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </svg>
  );
}

function ParentingIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2a4 4 0 0 1 4 4 4 4 0 0 1-4 4 4 4 0 0 1-4-4 4 4 0 0 1 4-4z" {...fillIf(active)} />
      <path d="M16 22v-1a4 4 0 0 0-8 0v1" />
      <circle cx="17.5" cy="15.5" r="2.5" {...fillIf(active)} />
      <path d="M20 22v-.5a2.5 2.5 0 0 0-5 0v.5" />
    </svg>
  );
}

function LifeIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4.5H7.5a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V6.5a2 2 0 0 0-2-2H15" {...fillIf(active)} />
      <rect x="9" y="2.5" width="6" height="4" rx="1.3" />
      <path d="M9 11.5h6M9 15.5h4" />
    </svg>
  );
}

function AllIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5" {...fillIf(active)} />
      <rect x="14" y="3" width="7" height="7" rx="1.5" {...fillIf(active)} />
      <rect x="3" y="14" width="7" height="7" rx="1.5" {...fillIf(active)} />
      <rect x="14" y="14" width="7" height="7" rx="1.5" {...fillIf(active)} />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function PeanutIcon({ active }: IconProps = {}) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.8c2.5 0 4.3 1.9 4.3 4.3 0 1.5-.7 2.4-.7 3.6 0 1.4.9 2 1.5 3.3a5.2 5.2 0 1 1-10.2 0c.6-1.3 1.5-1.9 1.5-3.3 0-1.2-.7-2.1-.7-3.6 0-2.4 1.8-4.3 4.3-4.3z" {...fillIf(active)} />
      <path d="M9.1 10.6h5.8" />
    </svg>
  );
}

function MartIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="20" r="1.5" {...fillIf(active)} />
      <circle cx="17" cy="20" r="1.5" {...fillIf(active)} />
      <path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.6a1 1 0 0 0 1-.8L21 8H6" />
    </svg>
  );
}

function KingIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" {...fillIf(active)} />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <line x1="12" y1="18" x2="12" y2="21" />
      <line x1="9" y1="21" x2="15" y2="21" />
    </svg>
  );
}

function MoodIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" {...fillIf(active)} />
      <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
      <path d="M8.5 14.5c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2" />
    </svg>
  );
}

function SettingsIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" {...fillIf(active)} />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}
