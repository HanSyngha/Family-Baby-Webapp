// 우리 이야기 지도 통합 컨테이너:
// - WebGL2 지원 시 3D 시네마 엔진(StoryMap3D)을 동적 import로 실행(첫 화면 번들 불변)
// - WebGL 미지원 또는 컨텍스트 손실 시 기존 2D 그림지도(renderer.ts)로 자동 폴백
// - 아래 1/3 겹친 폴라로이드 자동 넘김, 반투명 유리 조작 막대, 재생 중 상단 제목 옅어짐, '이어 보기' 지원.

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type StoryChapter, type StoryMode, type StoryRouteResponse, type StoryStop } from '../../api';
import { markGalleryReturn } from '../../lib/galleryReturn';
import { useBackClose } from '../../hooks/useBackClose';
import { haversineKm, latToMercY, loadWorldGeo, mercYToLat } from './geoLoader';
import { drawStoryMap, type ScreenStopHit } from './renderer';
import {
  buildStoryTimeline,
  fitStopsCamera,
  sampleTimeline,
  type Camera,
  type PlaybackSample,
} from './timeline';
import './StoryMap.css';

// Three.js 3D 엔진은 WebGL 기기에서만 동적 import(초기 번들·미리보기 카드 불변)
const StoryMap3D = lazy(() => import('./three/StoryMap3D'));

let webglCheckCache: boolean | null = null;
function detectWebGL2(): boolean {
  if (webglCheckCache !== null) return webglCheckCache;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    webglCheckCache = false;
    return false;
  }
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl) {
      webglCheckCache = false;
      return false;
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    webglCheckCache = true;
    return true;
  } catch {
    webglCheckCache = false;
    return false;
  }
}

type StoryPerson = NonNullable<StoryRouteResponse['people']>[number];

/** 성을 뺀 이름(뒤 두 글자)을 people 응답에서만 읽어 반환한다. */
function givenNameOf(name: string): string {
  const s = (name || '').trim();
  if (!s) return '?';
  return s.length >= 3 ? s.slice(-2) : s;
}

/** 사진 없는 집·태우기·바래다주기 자리의 짧은 안내 문구(코드에 지명 하드코딩 없이 stop.label만 사용). */
function roleStopCaption(stop: StoryStop, stopIdx: number, totalStops: number): string {
  if (stop.role === 'pickup') return `${stop.label}에서 태우기`;
  if (stop.role === 'dropoff') return `${stop.label}에 바래다주기`;
  if (stop.role === 'transit') return `${stop.label} 경유`;
  if (stop.role === 'home') {
    if (stopIdx === 0) return `${stop.label}에서 출발`;
    if (stopIdx === totalStops - 1) return `${stop.label} 도착`;
    return stop.label;
  }
  return stop.label;
}

const PARTS = [
  { key: 'before', label: '태어나기 전' },
  { key: 'after', label: '태어난 뒤' },
  { key: 'all', label: '전체' },
] as const;

interface Props {
  mode: 'story' | 'trip';
  tripId?: number;
  /** 미리보기 카드에서 이미 받아 둔 자료가 있으면 바로 쓴다. */
  initialChapters?: StoryChapter[];
  initialPeople?: StoryPerson[];
  initialCarPlate?: string | null;
  fullscreen?: boolean;
  onClose?: () => void;
  /** 전체 화면 3D 지도 상단 한 줄 바에서 뒤로가기·목록 전환용 콜백 */
  onBack?: () => void;
  onSwitchToList?: () => void;
}

function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km) || km < 0.1) return '';
  if (km >= 100) return `${Math.round(km).toLocaleString()}km`;
  if (km >= 10) return `${Math.round(km)}km`;
  return `${km.toFixed(1)}km`;
}

function TransitModeIcon({ mode }: { mode: StoryMode }) {
  if (mode === 'plane') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" />
      </svg>
    );
  }
  if (mode === 'train') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="3" width="14" height="14" rx="3" />
        <path d="M5 11h14M9 17l-2 4M15 17l2 4M8.5 14h.01M15.5 14h.01" />
      </svg>
    );
  }
  if (mode === 'ship') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 17l2 3h12l2-3-8-3-8 3z" />
        <path d="M6 15V9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6M10 7V4h4v3" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13" />
      <rect x="3" y="13" width="18" height="5" rx="2" />
      <circle cx="7.5" cy="18.5" r="1.5" />
      <circle cx="16.5" cy="18.5" r="1.5" />
    </svg>
  );
}

function formatDateDot(d: string): string {
  return d.replace(/-/g, '.');
}

function formatChapterRange(ch: StoryChapter): string {
  if (ch.endDate && ch.endDate !== ch.date) {
    return `${ch.date.slice(0, 4)}.${ch.date.slice(5, 7)}.${ch.date.slice(8, 10)} – ${ch.endDate.slice(5, 7)}.${ch.endDate.slice(8, 10)}`;
  }
  return formatDateDot(ch.date);
}

function clampCam(c: Camera): Camera {
  let mx = c.mx;
  while (mx > 180) mx -= 360;
  while (mx < -180) mx += 360;
  const maxMy = latToMercY(-76);
  const minMy = latToMercY(78);
  return {
    mx,
    my: Math.max(minMy, Math.min(maxMy, c.my)),
    span: Math.max(0.02, Math.min(180, c.span)),
  };
}

export default function StoryMap({
  mode,
  tripId,
  initialChapters,
  initialPeople,
  initialCarPlate,
  fullscreen = false,
  onClose,
  onBack,
  onSwitchToList,
}: Props) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [use3D, setUse3D] = useState<boolean>(() => detectWebGL2());
  const [chapters, setChapters] = useState<StoryChapter[] | null>(initialChapters ?? null);
  const [birthDate, setBirthDate] = useState<string | null>(null);
  const [part, setPart] = useState<(typeof PARTS)[number]['key']>('all');
  const [people, setPeople] = useState<StoryPerson[]>(initialPeople ?? []);
  const [carPlate, setCarPlate] = useState<string | null>(initialCarPlate ?? null);
  const [failedPersonImgs, setFailedPersonImgs] = useState<Record<number, boolean>>({});
  const [error, setError] = useState(false);
  const [worldReady, setWorldReady] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [dark, setDark] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );

  // 재생 상태(UI 표시용)
  const [playing, setPlaying] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [overview, setOverview] = useState(false);
  const [overviewScope, setOverviewScope] = useState<'korea' | 'world'>('korea');
  const [uiTime, setUiTime] = useState(0);
  const [pausePhotoTick, setPausePhotoTick] = useState(0);
  const [chromeDimmed, setChromeDimmed] = useState(false);
  const [chromeWakeTick, setChromeWakeTick] = useState(0);
  const [photoAspect, setPhotoAspect] = useState(1.0);
  const photoAspectCacheRef = useRef<Map<number, number>>(new Map());
  const [lightbox, setLightbox] = useState<{ stop: StoryStop; index: number } | null>(null);

  const closeLightbox = useCallback(() => setLightbox(null), []);
  useBackClose(lightbox !== null, closeLightbox, 'story-lightbox');

  const handleWebGLFailed = useCallback(() => {
    setUse3D(false);
  }, []);

  // 데이터 로드
  const loadData = useCallback(() => {
    setError(false);
    setChapters(null);
    let alive = true;
    api
      .getStoryRoute(mode === 'trip' ? tripId : undefined)
      .then(res => {
        if (alive) {
          setChapters(res.chapters);
          setBirthDate(res.birthDate ?? null);
          setPeople(res.people ?? []);
          setCarPlate(res.car?.plate ?? null);
        }
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [mode, tripId]);

  useEffect(() => {
    if (initialChapters) {
      setChapters(initialChapters);
      if (initialPeople) setPeople(initialPeople);
      if (initialCarPlate !== undefined) setCarPlate(initialCarPlate);
      setError(false);
      return;
    }
    return loadData();
  }, [initialChapters, initialPeople, initialCarPlate, loadData]);

  // 2D 폴백일 때만 세계 지도 JSON 비동기 로드
  useEffect(() => {
    if (use3D) return;
    let alive = true;
    loadWorldGeo()
      .then(() => {
        if (alive) setWorldReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [use3D]);

  // 다크 모드 · 모션 줄이기 감지
  useEffect(() => {
    const mqDark = window.matchMedia?.('(prefers-color-scheme: dark)');
    const mqReduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onDark = () => setDark(!!mqDark?.matches);
    const onReduce = () => setReducedMotion(!!mqReduce?.matches);
    mqDark?.addEventListener?.('change', onDark);
    mqReduce?.addEventListener?.('change', onReduce);
    return () => {
      mqDark?.removeEventListener?.('change', onDark);
      mqReduce?.removeEventListener?.('change', onReduce);
    };
  }, []);

  // 컨테이너 크기 관찰
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, []);

  const canPickPart = !!birthDate && !!chapters?.some(c => c.date < birthDate) && chapters.some(c => c.date >= birthDate);
  const timeline = useMemo(() => {
    if (!chapters) return null;
    const shown = birthDate && part !== 'all' ? chapters.filter(c => (c.date < birthDate) === (part === 'before')) : chapters;
    return buildStoryTimeline(shown, mode);
  }, [chapters, birthDate, part, mode]);

  // 2D 폴백용 고주파 refs
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef<1 | 2>(1);
  const overviewRef = useRef(false);
  const darkRef = useRef(dark);
  const reducedRef = useRef(reducedMotion);
  const sizeRef = useRef(size);
  const camRef = useRef<Camera | null>(null);
  const manualCamRef = useRef(false);
  const visibleRef = useRef(true);
  const hitsRef = useRef<ScreenStopHit[]>([]);
  const animPhaseRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef(0);
  const preloadedRef = useRef<Set<string>>(new Set());

  darkRef.current = dark;
  reducedRef.current = reducedMotion;
  sizeRef.current = size;
  speedRef.current = speed;
  overviewRef.current = overview;

  // 현재 시간 기준 스냅샷
  const currentSample: PlaybackSample | null = useMemo(() => {
    if (!timeline || timeline.chapters.length === 0) return null;
    return sampleTimeline(timeline, uiTime, size.w || 360, size.h || 640);
  }, [timeline, uiTime, size.w, size.h]);

  // 현재 및 다음 3곳 사진 미리 받기(동시 8장 이내 유지)
  useEffect(() => {
    if (!timeline || !currentSample) return;
    const flat: StoryStop[] = [];
    let curFlat = -1;
    for (let ci = 0; ci < timeline.chapters.length; ci++) {
      const ch = timeline.chapters[ci];
      for (let si = 0; si < ch.stops.length; si++) {
        if (ci === currentSample.chapterIdx && si === currentSample.stopIdx) {
          curFlat = flat.length;
        }
        flat.push(ch.stops[si]);
      }
    }
    if (curFlat < 0) return;
    let queued = 0;
    for (let offset = 0; offset <= 3 && queued < 8; offset++) {
      const s = flat[curFlat + offset];
      if (!s || s.items.length === 0) continue;
      for (const item of s.items.slice(0, 3)) {
        if (queued >= 8) break;
        const url = api.thumbUrl(item.id, item.v);
        if (preloadedRef.current.has(url)) continue;
        preloadedRef.current.add(url);
        queued++;
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
  }, [timeline, currentSample?.chapterIdx, currentSample?.stopIdx]);

  // 일시정지 상태로 머문 곳에 머무를 때도 폴라로이드 사진이 은은히 다음 장으로 넘어가게 함
  useEffect(() => {
    setPausePhotoTick(0);
    if (playing || reducedMotion || overview) return;
    const stop = currentSample?.activeStopIdx !== null && currentSample
      ? currentSample.chapter.stops[currentSample.activeStopIdx]
      : null;
    if (!stop || stop.items.length <= 1) return;
    const id = window.setInterval(() => {
      setPausePhotoTick(t => t + 1);
    }, 2400);
    return () => window.clearInterval(id);
  }, [playing, reducedMotion, overview, currentSample?.chapterIdx, currentSample?.activeStopIdx]);

  // ============ 2D 폴백 렌더 루프(use3D === false 일 때만 동작) ============
  const renderOnce2D = useCallback(
    (now?: number) => {
      if (use3D) return false;
      const canvas = canvasRef.current;
      const tl = timeline;
      const { w, h } = sizeRef.current;
      if (!canvas || !tl || tl.chapters.length === 0 || w <= 0 || h <= 0) return false;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;

      let dt = 0;
      if (now !== undefined && lastFrameRef.current !== null) {
        dt = Math.min(0.08, Math.max(0, (now - lastFrameRef.current) / 1000));
      }
      if (now !== undefined) lastFrameRef.current = now;

      if (playingRef.current && !overviewRef.current && !reducedRef.current) {
        timeRef.current += dt * speedRef.current;
        animPhaseRef.current += dt;
        if (timeRef.current >= tl.totalSec) {
          timeRef.current = tl.totalSec;
          playingRef.current = false;
          setPlaying(false);
          setUiTime(timeRef.current);
        } else if (now === undefined || now - lastUiSyncRef.current > 80) {
          lastUiSyncRef.current = now ?? performance.now();
          setUiTime(timeRef.current);
        }
      }

      const sample = sampleTimeline(tl, timeRef.current, w, h);
      let targetCam: Camera;
      if (overviewRef.current) {
        const allStops = tl.chapters.flatMap(c => c.stops);
        targetCam = fitStopsCamera(allStops, w, h, 1.45, 0.25);
      } else if (sample) {
        targetCam = sample.targetCam;
      } else {
        targetCam = { mx: 127.8, my: latToMercY(36.3), span: 6 };
      }

      let cameraSettled = true;
      if (!manualCamRef.current) {
        if (!camRef.current || reducedRef.current) {
          camRef.current = clampCam(targetCam);
        } else {
          const cur = camRef.current;
          const alpha = dt > 0 ? 1 - Math.exp(-dt * 8.5) : 0.35;
          let dMx = targetCam.mx - cur.mx;
          if (dMx > 180) dMx -= 360;
          if (dMx < -180) dMx += 360;
          const dMy = targetCam.my - cur.my;
          const dLogSpan = Math.log(targetCam.span) - Math.log(cur.span);

          if (Math.abs(dMx) < 1e-4 && Math.abs(dMy) < 1e-4 && Math.abs(dLogSpan) < 1e-3) {
            camRef.current = clampCam(targetCam);
          } else {
            const span = Math.exp(Math.log(cur.span) + dLogSpan * alpha);
            const maxLag = sample?.phase === 'move' && !overviewRef.current ? span * 0.12 : Infinity;
            const lag = (v: number) => Math.max(-maxLag, Math.min(maxLag, v * (1 - alpha)));
            camRef.current = clampCam({
              mx: targetCam.mx - lag(dMx),
              my: targetCam.my - lag(dMy),
              span,
            });
            cameraSettled = false;
          }
        }
      }

      const activeCam = camRef.current ?? targetCam;
      const verticalOffset = overviewRef.current ? -0.05 : -0.14;

      hitsRef.current = drawStoryMap({
        ctx,
        w,
        h,
        dpr,
        cam: activeCam,
        chapters: tl.chapters,
        sample,
        overview: overviewRef.current,
        dark: darkRef.current,
        animPhase: animPhaseRef.current,
        verticalOffsetRatio: verticalOffset,
        onRegionLoaded: () => {
          scheduleFrame2DRef.current();
        },
      });

      const keepRunning =
        visibleRef.current &&
        ((playingRef.current && !overviewRef.current && !reducedRef.current) ||
          (!manualCamRef.current && !cameraSettled && !reducedRef.current));
      return keepRunning;
    },
    [timeline, use3D],
  );

  const scheduleFrame2DRef = useRef<() => void>(() => {});
  const scheduleFrame2D = useCallback(() => {
    if (use3D || !visibleRef.current) return;
    if (rafRef.current !== null) return;
    lastFrameRef.current = null;
    const loop = (now: number) => {
      rafRef.current = null;
      const more = renderOnce2D(now);
      if (more) {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        lastFrameRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [renderOnce2D, use3D]);
  scheduleFrame2DRef.current = scheduleFrame2D;

  const stopLoop2D = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastFrameRef.current = null;
  }, []);

  // 데이터 로드 완료 시 초기 상태 및 자동 재생 시작(reduced-motion이면 정지 상태로 시작)
  useEffect(() => {
    if (!timeline || timeline.chapters.length === 0) return;
    timeRef.current = 0;
    setUiTime(0);
    camRef.current = null;
    manualCamRef.current = false;
    setManualPaused(false);
    setOverview(false);
    overviewRef.current = false;

    const autoPlay = !reducedRef.current && timeline.totalSec > 0.1;
    playingRef.current = autoPlay;
    setPlaying(autoPlay);
    if (!use3D) scheduleFrame2D();
    return () => stopLoop2D();
  }, [timeline, use3D, scheduleFrame2D, stopLoop2D]);

  useEffect(() => {
    if (!use3D) scheduleFrame2D();
  }, [size.w, size.h, dark, worldReady, overview, use3D, scheduleFrame2D]);

  // 2D 화면 밖 / 탭 숨김 시 정지
  useEffect(() => {
    if (use3D) return;
    const updateVisibility = (inView: boolean) => {
      const next = inView && !document.hidden;
      visibleRef.current = next;
      if (!next) stopLoop2D();
      else scheduleFrame2D();
    };
    let inView = true;
    const onVis = () => updateVisibility(inView);
    document.addEventListener('visibilitychange', onVis);

    const el = rootRef.current;
    let io: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        entries => {
          inView = entries.some(e => e.isIntersecting);
          updateVisibility(inView);
        },
        { threshold: 0.05 },
      );
      io.observe(el);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      io?.disconnect();
    };
  }, [use3D, scheduleFrame2D, stopLoop2D]);

  // ============ 재생·네비게이션 공통 핸들러 ============
  const pausePlayback = useCallback(() => {
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
    }
  }, []);

  const handle3DTimeAdvance = useCallback((nextSec: number, ended: boolean) => {
    timeRef.current = nextSec;
    setUiTime(nextSec);
    if (ended) {
      playingRef.current = false;
      setPlaying(false);
    }
  }, []);

  const handleManualInteract = useCallback(() => {
    manualCamRef.current = true;
    setManualPaused(true);
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
    }
  }, []);

  const resumePlayback = useCallback(() => {
    if (!timeline || timeline.chapters.length === 0) return;
    manualCamRef.current = false;
    setManualPaused(false);
    if (overviewRef.current) {
      overviewRef.current = false;
      setOverview(false);
    }
    if (timeRef.current >= timeline.totalSec - 0.05) {
      timeRef.current = 0;
      setUiTime(0);
    }
    playingRef.current = true;
    setPlaying(true);
    if (!use3D) scheduleFrame2D();
  }, [timeline, use3D, scheduleFrame2D]);

  const togglePlay = useCallback(() => {
    if (!timeline || timeline.chapters.length === 0) return;
    if (overviewRef.current) {
      overviewRef.current = false;
      setOverview(false);
    }
    manualCamRef.current = false;
    setManualPaused(false);
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      setUiTime(timeRef.current);
    } else {
      if (timeRef.current >= timeline.totalSec - 0.05) {
        timeRef.current = 0;
        setUiTime(0);
      }
      playingRef.current = true;
      setPlaying(true);
      if (!use3D) scheduleFrame2D();
    }
  }, [timeline, use3D, scheduleFrame2D]);

  const jumpToTime = useCallback(
    (sec: number, keepManual = false) => {
      if (!timeline) return;
      const clamped = Math.max(0, Math.min(timeline.totalSec, sec));
      timeRef.current = clamped;
      setUiTime(clamped);
      if (!keepManual) {
        manualCamRef.current = false;
        setManualPaused(false);
        if (overviewRef.current) {
          overviewRef.current = false;
          setOverview(false);
        }
      }
      if (!use3D) scheduleFrame2D();
    },
    [timeline, use3D, scheduleFrame2D],
  );

  const selectStop = useCallback(
    (chapterIdx: number, stopIdx: number) => {
      if (!timeline) return;
      const seg = timeline.segments.find(
        s => s.kind === 'dwell' && s.chapterIdx === chapterIdx && s.stopIdx === stopIdx,
      );
      if (seg) {
        pausePlayback();
        jumpToTime(seg.startSec + 0.02);
      }
    },
    [timeline, pausePlayback, jumpToTime],
  );

  const stepNav = useCallback(
    (dir: -1 | 1) => {
      if (!timeline || timeline.chapters.length === 0) return;
      const sample = sampleTimeline(timeline, timeRef.current, sizeRef.current.w || 360, sizeRef.current.h || 640);
      if (!sample) return;

      if (timeline.chapters.length === 1) {
        const dwells = timeline.segments.filter(s => s.kind === 'dwell');
        const curIdx = Math.max(0, dwells.findIndex(s => s.stopIdx === sample.stopIdx));
        const nextIdx = Math.max(0, Math.min(dwells.length - 1, curIdx + dir));
        jumpToTime(dwells[nextIdx].startSec + 0.02);
        return;
      }

      const curCh = sample.chapterIdx;
      const nextCh = Math.max(0, Math.min(timeline.chapters.length - 1, curCh + dir));
      const spanInfo = timeline.chapterSpans[nextCh];
      if (spanInfo) jumpToTime(spanInfo.firstStopSec + 0.02);
    },
    [timeline, jumpToTime],
  );

  const toggleOverview = useCallback(() => {
    const next = !overviewRef.current;
    overviewRef.current = next;
    setOverview(next);
    if (next) {
      setOverviewScope('korea');
    }
    manualCamRef.current = false;
    setManualPaused(false);
    if (next) pausePlayback();
    if (!use3D) scheduleFrame2D();
  }, [pausePlayback, use3D, scheduleFrame2D]);

  const toggleOverviewScope = useCallback(() => {
    setOverviewScope(prev => (prev === 'korea' ? 'world' : 'korea'));
    manualCamRef.current = false;
    setManualPaused(false);
    if (!overviewRef.current) {
      overviewRef.current = true;
      setOverview(true);
      pausePlayback();
    }
  }, [pausePlayback]);

  // 재생 시작 2.5초 후 상단 반투명 바를 은은하게 옅어지게 하여 3D 지도가 주인공이 되게 한다
  useEffect(() => {
    if (!playing || overview || manualPaused) {
      setChromeDimmed(false);
      return;
    }
    setChromeDimmed(false);
    const id = window.setTimeout(() => setChromeDimmed(true), 2500);
    return () => window.clearTimeout(id);
  }, [playing, overview, manualPaused, chromeWakeTick]);

  const toggleSpeed = useCallback(() => {
    setSpeed(s => (s === 1 ? 2 : 1));
  }, []);

  // 모션 줄이기(reduced-motion): 부드러운 이동 없이 장·장소 단위로 장면 전환
  useEffect(() => {
    if (!reducedMotion || !playing || !timeline || timeline.chapters.length === 0) return;
    const id = window.setInterval(() => {
      const sample = sampleTimeline(timeline, timeRef.current, sizeRef.current.w || 360, sizeRef.current.h || 640);
      if (!sample) return;
      if (timeline.chapters.length > 1) {
        if (sample.chapterIdx >= timeline.chapters.length - 1) {
          playingRef.current = false;
          setPlaying(false);
          return;
        }
        const nextSpan = timeline.chapterSpans[sample.chapterIdx + 1];
        if (nextSpan) {
          timeRef.current = nextSpan.firstStopSec + 0.02;
          setUiTime(timeRef.current);
          if (!use3D) scheduleFrame2D();
        }
      } else {
        const dwells = timeline.segments.filter(s => s.kind === 'dwell');
        const idx = dwells.findIndex(s => s.stopIdx === sample.stopIdx);
        if (idx < 0 || idx >= dwells.length - 1) {
          playingRef.current = false;
          setPlaying(false);
          return;
        }
        timeRef.current = dwells[idx + 1].startSec + 0.02;
        setUiTime(timeRef.current);
        if (!use3D) scheduleFrame2D();
      }
    }, Math.round(2400 / speed));
    return () => window.clearInterval(id);
  }, [reducedMotion, playing, timeline, speed, use3D, scheduleFrame2D]);

  // 키보드 조작: 스페이스 재생/멈춤, 좌우 장 이동, Esc 닫기
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (lightbox) { setLightbox(null); return; }
        if (fullscreen && onClose) { onClose(); return; }
      }
      if (lightbox) return;
      if (e.key === ' ' || e.code === 'Space') {
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepNav(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepNav(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, stepNav, lightbox, fullscreen, onClose]);

  // 2D 폴백 전용 포인터 제스처
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean; cam: Camera } | null>(null);
  const pinchStartRef = useRef<{ dist: number; cx: number; cy: number; cam: Camera } | null>(null);

  const onCanvasPointerDown2D = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x, y });

    const curCam = camRef.current ?? { mx: 127.8, my: latToMercY(36.3), span: 6 };
    if (pointersRef.current.size === 1) {
      dragStartRef.current = { x, y, moved: false, cam: { ...curCam } };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()];
      pinchStartRef.current = {
        dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        cx: (p1.x + p2.x) * 0.5,
        cy: (p1.y + p2.y) * 0.5,
        cam: { ...curCam },
      };
      dragStartRef.current = null;
      handleManualInteract();
    }
  };

  const onCanvasPointerMove2D = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { x, y });

    const { w, h } = sizeRef.current;
    const short = Math.min(w, h) || 1;

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [p1, p2] = [...pointersRef.current.values()];
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const cx = (p1.x + p2.x) * 0.5;
      const cy = (p1.y + p2.y) * 0.5;
      const st = pinchStartRef.current;
      const nextSpan = Math.max(0.02, Math.min(180, st.cam.span * (st.dist / dist)));
      const oldScale = short / st.cam.span;
      const newScale = short / nextSpan;
      const centerY = h * (overviewRef.current ? 0.45 : 0.36);

      const anchorMx = st.cam.mx + (st.cx - w * 0.5) / oldScale;
      const anchorMy = st.cam.my + (st.cy - centerY) / oldScale;

      camRef.current = clampCam({
        mx: anchorMx - (cx - w * 0.5) / newScale,
        my: anchorMy - (cy - centerY) / newScale,
        span: nextSpan,
      });
      handleManualInteract();
      scheduleFrame2D();
      return;
    }

    if (pointersRef.current.size === 1 && dragStartRef.current) {
      const st = dragStartRef.current;
      const dx = x - st.x;
      const dy = y - st.y;
      if (!st.moved && Math.hypot(dx, dy) > 6) {
        st.moved = true;
        handleManualInteract();
      }
      if (st.moved) {
        const scale = short / st.cam.span;
        camRef.current = clampCam({
          mx: st.cam.mx - dx / scale,
          my: st.cam.my - dy / scale,
          span: st.cam.span,
        });
        scheduleFrame2D();
      }
    }
  };

  const onCanvasPointerUp2D = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const wasTap = pointersRef.current.size === 1 && dragStartRef.current && !dragStartRef.current.moved;
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size === 1) {
      const [rem] = [...pointersRef.current.values()];
      dragStartRef.current = { x: rem.x, y: rem.y, moved: true, cam: { ...(camRef.current ?? { mx: 127.8, my: latToMercY(36.3), span: 6 }) } };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 0) {
      dragStartRef.current = null;
      pinchStartRef.current = null;
    }

    if (wasTap && timeline) {
      let best: ScreenStopHit | null = null;
      let bestDist = 26;
      for (const hit of hitsRef.current) {
        const d = Math.hypot(hit.x - x, hit.y - y);
        if (d < bestDist) {
          bestDist = d;
          best = hit;
        }
      }
      if (best) selectStop(best.chapterIdx, best.stopIdx);
    }
  };

  const onCanvasWheel2D = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!camRef.current) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { w, h } = sizeRef.current;
    const short = Math.min(w, h) || 1;
    const cur = camRef.current;
    const factor = Math.exp(e.deltaY * 0.0014);
    const nextSpan = Math.max(0.02, Math.min(180, cur.span * factor));
    const oldScale = short / cur.span;
    const newScale = short / nextSpan;
    const centerY = h * (overviewRef.current ? 0.45 : 0.36);

    const anchorMx = cur.mx + (x - w * 0.5) / oldScale;
    const anchorMy = cur.my + (y - centerY) / oldScale;

    camRef.current = clampCam({
      mx: anchorMx - (x - w * 0.5) / newScale,
      my: anchorMy - (y - centerY) / newScale,
      span: nextSpan,
    });
    handleManualInteract();
    scheduleFrame2D();
  };

  // 진행 막대 드래그
  const scrubFromClientX = (trackEl: HTMLElement, clientX: number) => {
    if (!timeline) return;
    const rect = trackEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    jumpToTime(ratio * timeline.totalSec);
  };

  const onScrubDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pausePlayback();
    scrubFromClientX(e.currentTarget, e.clientX);
  };

  const onScrubMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    scrubFromClientX(e.currentTarget, e.clientX);
  };

  // 폴라로이드 사진 클릭: 기존 크게 보기 / 여행 보기 / 그날 갤러리 보기 유지
  const onOpenStop = (chapter: StoryChapter, stop: StoryStop, photoIdx = 0) => {
    if (stop.count === 0) return;
    pausePlayback();
    if (mode === 'trip') {
      if (stop.items.length > 0) setLightbox({ stop, index: Math.min(photoIdx, stop.items.length - 1) });
      return;
    }
    if (chapter.kind === 'trip' && chapter.tripId) {
      navigate(`/travel/${chapter.tripId}`);
    } else {
      markGalleryReturn(chapter.date, 'shared');
      navigate('/gallery');
    }
  };

  const activeChapter = currentSample?.chapter ?? timeline?.chapters[0] ?? null;
  const activeStop =
    !overview && currentSample && currentSample.activeStopIdx !== null && activeChapter
      ? activeChapter.stops[currentSample.activeStopIdx]
      : null;

  // 머문 곳에서 폴라로이드 사진을 차례로 넘기는 현재 사진 인덱스
  const activePhotoIdx = useMemo(() => {
    if (!activeStop || activeStop.items.length <= 1) return 0;
    const n = activeStop.items.length;
    if (playing && currentSample && !reducedMotion) {
      return Math.min(n - 1, Math.floor(currentSample.rawProgress * Math.min(n, 3.2)));
    }
    return pausePhotoTick % n;
  }, [activeStop, playing, currentSample, reducedMotion, pausePhotoTick]);

  const progressPct = timeline && timeline.totalSec > 0 ? Math.min(100, (uiTime / timeline.totalSec) * 100) : 0;
  const canPrev =
    timeline != null &&
    currentSample != null &&
    (timeline.chapters.length > 1 ? currentSample.chapterIdx > 0 : currentSample.stopIdx > 0);
  const canNext =
    timeline != null &&
    currentSample != null &&
    (timeline.chapters.length > 1
      ? currentSample.chapterIdx < timeline.chapters.length - 1
      : currentSample.stopIdx < (activeChapter?.stops.length ?? 1) - 1);

  const isLoading = chapters === null && !error;
  const isEmpty = chapters !== null && (!timeline || timeline.chapters.length === 0);
  const hasOverseas = useMemo(
    () => !!timeline?.chapters.some(c => c.overseas),
    [timeline],
  );
  const topBackHandler = fullscreen && onClose ? onClose : onBack;

  // 현재 폴라로이드 앞면 사진의 원본 종횡비 동기화(세로 사진 잘림 방지)
  const frontItem = activeStop?.items[activePhotoIdx] ?? null;
  useEffect(() => {
    if (!frontItem) return;
    const cachedRatio = photoAspectCacheRef.current.get(frontItem.id);
    if (cachedRatio !== undefined) {
      setPhotoAspect(cachedRatio);
    }
  }, [frontItem?.id]);

  // 360px 폭에서 짧은 변 150px 이상 보장 + 세로 사진 비율 유지
  const polaroidBoxDims = useMemo(() => {
    const vpW = size.w || 360;
    const baseShort = vpW <= 320 ? 128 : vpW >= 720 ? 174 : 154;
    const clamped = Math.max(0.7, Math.min(1.4, photoAspect));
    if (clamped < 0.96) {
      const w = baseShort;
      const h = Math.min(Math.round(baseShort * 1.38), Math.round(baseShort / clamped));
      return { w, h, extreme: photoAspect < 0.64 };
    }
    const h = baseShort;
    const w = Math.min(Math.round(baseShort * 1.42), Math.round(baseShort * clamped));
    return { w, h, extreme: photoAspect > 1.58 };
  }, [size.w, photoAspect]);

  // 합친 날('movein:') 새 집 도착 축하 연출 여부
  const isMoveInCelebration = !!(
    !overview &&
    !manualPaused &&
    activeChapter &&
    activeStop &&
    activeChapter.key.startsWith('movein:') &&
    currentSample?.phase === 'dwell' &&
    currentSample.stopIdx === activeChapter.stops.length - 1
  );

  // 이동 중(하늘·바다·도로·집 오가는 길) 현재 구간 정보
  const activeTransit = useMemo(() => {
    if (overview || manualPaused || !currentSample || currentSample.phase !== 'move' || !activeChapter) {
      return null;
    }
    if (currentSample.legIdx === null) return null;
    const fromStop = activeChapter.stops[currentSample.stopIdx];
    const toStop = activeChapter.stops[currentSample.stopIdx + 1];
    const leg = activeChapter.legs[currentSample.legIdx];
    if (!fromStop || !toStop || !leg) return null;
    const dist = haversineKm(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng);
    const isHomeCommute =
      fromStop.role === 'home' ||
      fromStop.role === 'pickup' ||
      fromStop.role === 'dropoff' ||
      toStop.role === 'home' ||
      toStop.role === 'pickup' ||
      toStop.role === 'dropoff';

    let text = `${fromStop.label} → ${toStop.label}`;
    if (activeChapter.key.startsWith('movein:') && toStop.role === 'home') {
      text = `${toStop.label}으로 이사 가는 길`;
    } else if (toStop.role === 'pickup') {
      text = `${toStop.label}에서 태우기`;
    } else if (fromStop.role === 'pickup') {
      text = `${fromStop.label}에서 출발`;
    } else if (toStop.role === 'dropoff') {
      text = `${toStop.label}까지 바래다주기`;
    } else if (toStop.role === 'home') {
      text = `${toStop.label}으로 돌아가기`;
    } else if (fromStop.role === 'home') {
      text = `${fromStop.label}에서 출발`;
    }

    return {
      mode: leg.mode,
      text,
      isHomeCommute,
      distLabel: formatDistanceKm(dist),
    };
  }, [overview, manualPaused, currentSample, activeChapter]);

  return (
    <div
      ref={rootRef}
      className={`sm-root ${fullscreen ? 'sm-fullscreen' : ''} ${use3D ? 'sm-mode3d' : ''}`}
      role="region"
      aria-label={mode === 'trip' ? '여행 이동 지도' : '우리 이야기 지도'}
    >
      {/* 3D 엔진(동적 import) 또는 WebGL 미지원 시 2D 폴백 캔버스 */}
      {use3D && !isLoading && !error && !isEmpty && timeline ? (
        <Suspense
          fallback={(
            <div className="sm-state" role="status" aria-live="polite">
              <div className="sm-stateCard">
                <div className="sm-spinner" aria-hidden="true" />
                <p className="sm-stateTitle">3D 지도를 펼치는 중이에요</p>
                <p className="sm-stateDesc">위성 지형과 이동 경로를 준비하고 있어요.</p>
              </div>
            </div>
          )}
        >
          <StoryMap3D
            timeline={timeline}
            people={people}
            carPlate={carPlate}
            mode={mode}
            playing={playing}
            speed={speed}
            overview={overview}
            overviewScope={overviewScope}
            reducedMotion={reducedMotion}
            timeSec={uiTime}
            manualPaused={manualPaused}
            onTimeAdvance={handle3DTimeAdvance}
            onManualInteract={handleManualInteract}
            onSelectStop={selectStop}
            onWebGLFailed={handleWebGLFailed}
          />
        </Suspense>
      ) : (
        <canvas
          ref={canvasRef}
          className="sm-canvas"
          aria-label={activeChapter ? `${activeChapter.title} 이동 경로 지도` : '우리 이야기 지도'}
          onPointerDown={onCanvasPointerDown2D}
          onPointerMove={onCanvasPointerMove2D}
          onPointerUp={onCanvasPointerUp2D}
          onPointerCancel={onCanvasPointerUp2D}
          onWheel={onCanvasWheel2D}
        />
      )}

      {/* 로딩 상태 */}
      {isLoading && (
        <div className="sm-state" role="status" aria-live="polite">
          <div className="sm-stateCard">
            <div className="sm-spinner" aria-hidden="true" />
            <p className="sm-stateTitle">이야기 지도를 펼치는 중이에요</p>
            <p className="sm-stateDesc">지나온 데이트와 여행길을 시간순으로 모으고 있어요.</p>
          </div>
        </div>
      )}

      {/* 오류 상태 */}
      {error && (
        <div className="sm-state" role="alert">
          <div className="sm-stateCard">
            <div className="sm-stateIcon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9.5" />
                <path d="M12 8v5" />
                <circle cx="12" cy="16.2" r="0.6" fill="currentColor" />
              </svg>
            </div>
            <p className="sm-stateTitle">지도를 불러오지 못했어요</p>
            <p className="sm-stateDesc">잠시 뒤 다시 시도해 주세요.</p>
            <button type="button" className="sm-retryBtn" onClick={loadData}>
              다시 시도
            </button>
            {fullscreen && onClose && (
              <button type="button" className="sm-ctrlBtn" onClick={onClose}>
                닫기
              </button>
            )}
          </div>
        </div>
      )}

      {/* 빈 상태 */}
      {isEmpty && !error && (
        <div className="sm-state" role="status">
          <div className="sm-stateCard">
            <div className="sm-stateIcon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" />
                <path d="M9 4v13.5M15 6.5V20" />
              </svg>
            </div>
            <p className="sm-stateTitle">아직 지도에 담을 기록이 없어요</p>
            <p className="sm-stateDesc">위치가 담긴 데이트와 여행 사진이 쌓이면 이곳에서 길 위로 이어져요.</p>
            {fullscreen && onClose && (
              <button type="button" className="sm-retryBtn" onClick={onClose}>
                돌아가기
              </button>
            )}
          </div>
        </div>
      )}

      {/* 상단 얇은 반투명 한 줄 바(뒤로 · 목록으로 · 전체 경로 · 세계): 재생 2.5초 후 옅어짐 */}
      {!isLoading && !error && !isEmpty && activeChapter && (
        <div
          className={`sm-topBar ${chromeDimmed ? 'sm-topBar-dimmed' : ''}`}
          onPointerDown={() => setChromeWakeTick(t => t + 1)}
        >
          <div className="sm-topRow">
            <div className="sm-topLeft">
              {topBackHandler && (
                <button
                  type="button"
                  className="sm-glassBtn sm-iconOnlyBtn"
                  onClick={topBackHandler}
                  aria-label={fullscreen ? '지도 닫기' : '뒤로'}
                >
                  {fullscreen ? (
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M15 18l-6-6 6-6" />
                    </svg>
                  )}
                </button>
              )}

              {onSwitchToList && (
                <button
                  type="button"
                  className="sm-glassBtn"
                  onClick={onSwitchToList}
                  aria-label="타임라인 목록으로 보기"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 6h12M8 12h12M8 18h12M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                  </svg>
                  <span>목록으로</span>
                </button>
              )}
            </div>

            <div className="sm-topRight">
              {overview && hasOverseas && (
                <button
                  type="button"
                  className={`sm-glassBtn ${overviewScope === 'world' ? 'sm-glassBtnOn' : ''}`}
                  aria-pressed={overviewScope === 'world'}
                  onClick={toggleOverviewScope}
                  aria-label={overviewScope === 'world' ? '대한민국 전체 경로 보기' : '해외 길까지 세계 전체 경로 보기'}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9.5" />
                    <path d="M2.5 12h19M12 2.5a14 14 0 0 1 0 19M12 2.5a14 14 0 0 0 0 19" />
                  </svg>
                  <span>{overviewScope === 'world' ? '한국' : '세계'}</span>
                </button>
              )}

              <button
                type="button"
                className={`sm-glassBtn ${overview ? 'sm-glassBtnOn' : ''}`}
                aria-pressed={overview}
                onClick={toggleOverview}
                aria-label={overview ? '따라가기 보기로 돌아가기' : '전체 경로 보기'}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="5" cy="18" r="2.5" />
                  <circle cx="19" cy="6" r="2.5" />
                  <path d="M7 16.5c3.5-2.5 3.5-8 10-9.5" />
                </svg>
                <span className="sm-pillLabel">{overview ? '따라가기' : '전체 경로'}</span>
              </button>
            </div>
          </div>

          {canPickPart && (
            <div className="sm-partRow" role="group" aria-label="볼 때 고르기">
              {PARTS.map(p => (
                <button
                  key={p.key}
                  type="button"
                  className={`sm-glassBtn ${part === p.key ? 'sm-glassBtnOn' : ''}`}
                  aria-pressed={part === p.key}
                  onClick={() => setPart(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <div className="sm-chapterRibbon">
            <span className={`sm-chapterDot ${activeChapter.kind === 'trip' ? 'sm-chapterDot-trip' : ''}`} aria-hidden="true" />
            <strong className="sm-chapterTitle">{activeChapter.title}</strong>
            <span className="sm-chapterDate">{formatChapterRange(activeChapter)}</span>
          </div>
        </div>
      )}

      {/* 이동 구간(하늘·바다·도로·집 오가는 길) 작은 여정 배지 */}
      {!isLoading && !error && !isEmpty && activeTransit && (
        <div className="sm-transitWrap" aria-live="polite">
          <div className={`sm-transitPill ${activeTransit.isHomeCommute ? 'sm-transitPill-home' : ''}`}>
            <span className={`sm-transitIcon sm-transitIcon-${activeTransit.mode}`}>
              <TransitModeIcon mode={activeTransit.mode} />
            </span>
            <span className="sm-transitRoute">{activeTransit.text}</span>
            {activeTransit.distLabel && (
              <span className="sm-transitDist">{activeTransit.distLabel}</span>
            )}
          </div>
        </div>
      )}

      {/* 합친 날('movein:') 새 집 도착 축하 연출: 하트·색종이 + '함께 살기 시작한 날'과 날짜 크게 표시 */}
      {!isLoading && !error && !isEmpty && isMoveInCelebration && activeChapter && activeStop && (
        <div className="sm-moveinCelebration" role="status" aria-live="polite">
          <div className="sm-confettiBurst" aria-hidden="true">
            {Array.from({ length: 18 }, (_, i) => (
              <span
                key={i}
                className={`sm-confettiPiece sm-confetti-${i % 6}`}
                style={{
                  left: `${8 + ((i * 5.2) % 84)}%`,
                  animationDelay: `${(i % 7) * 0.14}s`,
                  animationDuration: `${2.1 + (i % 4) * 0.35}s`,
                }}
              />
            ))}
            {Array.from({ length: 7 }, (_, i) => (
              <span
                key={`h-${i}`}
                className="sm-moveinHeartFloat"
                style={{
                  left: `${14 + i * 12}%`,
                  animationDelay: `${(i % 4) * 0.22}s`,
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="#f05a46">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </svg>
              </span>
            ))}
          </div>
          <div className="sm-moveinCard">
            {people.length > 0 && (
              <div className="sm-moveinAvatars" aria-hidden="true">
                {people.slice(0, 2).map((p, idx) => {
                  const gn = givenNameOf(p.name);
                  const ok = !!p.image && !failedPersonImgs[p.id];
                  return (
                    <span
                      key={p.id}
                      className={`sm-moveinAvatar ${idx > 0 ? 'sm-moveinAvatar-second' : ''}`}
                    >
                      {ok ? (
                        <img
                          src={p.image!}
                          alt={gn}
                          draggable={false}
                          onError={() => setFailedPersonImgs(prev => ({ ...prev, [p.id]: true }))}
                        />
                      ) : (
                        <span>{gn.slice(0, 1)}</span>
                      )}
                    </span>
                  );
                })}
                <span className="sm-moveinHeartCenter">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="#f05a46">
                    <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                  </svg>
                </span>
              </div>
            )}
            <div className="sm-moveinTitle">함께 살기 시작한 날</div>
            <div className="sm-moveinDate">{formatDateDot(activeChapter.date)}</div>
            <div className="sm-moveinPlace">{activeStop.label}</div>
          </div>
        </div>
      )}

      {/* 화면 아래 1/3 큰 겹친 폴라로이드 사진 카드(사진 없는 집·태우기·바래다주기 자리는 짧은 안내 줄) */}
      {!isLoading && !error && !isEmpty && activeChapter && activeStop && !manualPaused && !isMoveInCelebration && (
        <div className="sm-polaroidWrap">
          {activeStop.count > 0 && activeStop.items.length > 0 ? (
            <button
              key={`${activeChapter.key}-${currentSample?.activeStopIdx}`}
              type="button"
              className="sm-polDeckBtn"
              onClick={() => onOpenStop(activeChapter, activeStop, activePhotoIdx)}
              aria-label={`${activeStop.label}, ${activeStop.from.slice(0, 10)}, 사진 ${activeStop.count}장 열기`}
            >
              {/* 뒤에 겹친 폴라로이드 2장(회전·그림자로 실물 인화지 느낌) */}
              <span className="sm-polStack" aria-hidden="true">
                {activeStop.items.length > 2 && (
                  <span
                    className="sm-polCard sm-polCard-back2"
                    style={{ width: polaroidBoxDims.w + 14, height: polaroidBoxDims.h + 40 }}
                  >
                    <img
                      src={api.thumbUrl(
                        activeStop.items[(activePhotoIdx + 2) % activeStop.items.length].id,
                        activeStop.items[(activePhotoIdx + 2) % activeStop.items.length].v,
                      )}
                      style={{ height: polaroidBoxDims.h }}
                      alt=""
                      draggable={false}
                    />
                  </span>
                )}
                {activeStop.items.length > 1 && (
                  <span
                    className="sm-polCard sm-polCard-back1"
                    style={{ width: polaroidBoxDims.w + 14, height: polaroidBoxDims.h + 40 }}
                  >
                    <img
                      src={api.thumbUrl(
                        activeStop.items[(activePhotoIdx + 1) % activeStop.items.length].id,
                        activeStop.items[(activePhotoIdx + 1) % activeStop.items.length].v,
                      )}
                      style={{ height: polaroidBoxDims.h }}
                      alt=""
                      draggable={false}
                    />
                  </span>
                )}
                {/* 주 폴라로이드(원본 종횡비 유지, 360px 폭에서 짧은 변 150px 이상) */}
                <span
                  key={activePhotoIdx}
                  className="sm-polCard sm-polCard-front"
                  style={{ width: polaroidBoxDims.w + 16 }}
                >
                  <span
                    className={`sm-polPhotoBox ${polaroidBoxDims.extreme ? 'sm-polPhotoBox-contain' : ''}`}
                    style={{ width: polaroidBoxDims.w, height: polaroidBoxDims.h }}
                  >
                    <img
                      src={api.thumbUrl(
                        activeStop.items[activePhotoIdx].id,
                        activeStop.items[activePhotoIdx].v,
                      )}
                      alt=""
                      draggable={false}
                      onLoad={e => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          const r = img.naturalWidth / img.naturalHeight;
                          const itemId = activeStop.items[activePhotoIdx]?.id;
                          if (itemId !== undefined) photoAspectCacheRef.current.set(itemId, r);
                          setPhotoAspect(r);
                        }
                      }}
                    />
                    {activeStop.items[activePhotoIdx].type !== 'image' && (
                      <span className="sm-polVideo">영상</span>
                    )}
                    {activeStop.items.length > 1 && (
                      <span className="sm-polPager">
                        {activePhotoIdx + 1}/{activeStop.items.length}
                      </span>
                    )}
                  </span>
                  <span className="sm-polCaption">
                    <span className="sm-polPlace">{activeStop.label}</span>
                    <span className="sm-polMetaRow">
                      <span className="sm-polSub">
                        {formatDateDot(activeStop.from.slice(0, 10))} · {activeStop.count.toLocaleString()}장
                      </span>
                      <span className="sm-polHint">
                        {mode === 'trip'
                          ? '크게 보기 ›'
                          : activeChapter.kind === 'trip'
                            ? '여행 보기 ›'
                            : '그날 보기 ›'}
                      </span>
                    </span>
                  </span>
                </span>
              </span>
            </button>
          ) : (
            <div
              key={`${activeChapter.key}-wp-${currentSample?.activeStopIdx}`}
              className="sm-roleLinePill"
              aria-live="polite"
            >
              {activeStop.role && activeStop.role !== 'transit' && (
                <span className="sm-roleHomeDot" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 3 3 10.5V21h6.5v-6h5v6H21V10.5L12 3z" />
                  </svg>
                </span>
              )}
              <span className="sm-roleLineText">
                {roleStopCaption(activeStop, currentSample?.activeStopIdx ?? 0, activeChapter.stops.length)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* 사용자가 지도를 직접 만져 멈췄을 때 나타나는 '이어 보기' 버튼 */}
      {!isLoading && !error && !isEmpty && manualPaused && (
        <div className="sm-resumeWrap">
          <button
            type="button"
            className="sm-resumeBtn"
            onClick={resumePlayback}
            aria-label="이야기 재생 이어 보기"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
            이어 보기
          </button>
        </div>
      )}

      {/* 하단 반투명 유리 조작 막대(얇고 단정하게, 버튼 44px) */}
      {!isLoading && !error && !isEmpty && timeline && activeChapter && (
        <div className="sm-dock">
          <div className="sm-scrubRow">
            <div
              className="sm-trackHit"
              role="slider"
              tabIndex={0}
              aria-label="이야기 진행 위치"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPct)}
              aria-valuetext={`${formatDateDot(activeChapter.date)} ${activeChapter.title}`}
              onPointerDown={onScrubDown}
              onPointerMove={onScrubMove}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); stepNav(-1); }
                if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); stepNav(1); }
              }}
            >
              <div className="sm-track">
                <div className="sm-trackFill" style={{ width: `${progressPct}%` }} />
                {/* 장이 많으면 눈금이 줄무늬가 되니 달이 바뀌는 곳에만 */}
                {timeline.chapterSpans.slice(1).filter(({ chapterIdx: i }) => timeline.chapters.length <= 100 || timeline.chapters[i].date.slice(0, 7) !== timeline.chapters[i - 1].date.slice(0, 7)).map(cs => (
                  <span
                    key={cs.chapterIdx}
                    className="sm-tick"
                    style={{ left: `${(cs.startSec / timeline.totalSec) * 100}%` }}
                  />
                ))}
                <span className="sm-thumb" style={{ left: `${progressPct}%` }} />
              </div>
            </div>
          </div>

          <div className="sm-controls">
            <div className="sm-ctrlGroup">
              <button
                type="button"
                className="sm-ctrlBtn"
                onClick={() => stepNav(-1)}
                disabled={!canPrev}
                aria-label={timeline.chapters.length > 1 ? '이전 장' : '이전 장소'}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
                </svg>
              </button>

              <button
                type="button"
                className="sm-ctrlBtn sm-playBtn"
                onClick={togglePlay}
                aria-label={playing ? '일시정지' : '재생'}
              >
                {playing ? (
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M7 5h4v14H7zm6 0h4v14h-4z" />
                  </svg>
                ) : (
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.5v13l11-6.5z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                className="sm-ctrlBtn"
                onClick={() => stepNav(1)}
                disabled={!canNext}
                aria-label={timeline.chapters.length > 1 ? '다음 장' : '다음 장소'}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
                </svg>
              </button>
            </div>

            <div className="sm-dockMeta">
              <span className="sm-scrubDate">{formatDateDot(activeChapter.date)}</span>
              <span className="sm-scrubIdx">
                {timeline.chapters.length > 1
                  ? `${(currentSample?.chapterIdx ?? 0) + 1}/${timeline.chapters.length}`
                  : `${(currentSample?.stopIdx ?? 0) + 1}/${activeChapter.stops.length}`}
              </span>
            </div>

            <div className="sm-ctrlGroup">
              <button
                type="button"
                className="sm-ctrlBtn sm-speedBtn"
                onClick={toggleSpeed}
                aria-label={`재생 속도 ${speed}배속, 누르면 전환`}
              >
                {speed}×
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 여행 화면 전용 사진 크게 보기 */}
      {lightbox && lightbox.stop.items[lightbox.index] && (
        <div
          className="sm-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`${lightbox.stop.label} 사진 크게 보기`}
          onClick={closeLightbox}
        >
          <button
            type="button"
            className="sm-lbClose"
            onClick={closeLightbox}
            aria-label="사진 닫기"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>

          {lightbox.stop.items[lightbox.index].type === 'image' ? (
            <img
              className="sm-lbImg"
              src={api.thumbUrl(
                lightbox.stop.items[lightbox.index].id,
                lightbox.stop.items[lightbox.index].v,
                1280,
              )}
              alt={lightbox.stop.label}
              onClick={e => e.stopPropagation()}
            />
          ) : (
            <video
              className="sm-lbImg"
              src={api.fileUrl(
                lightbox.stop.items[lightbox.index].id,
                lightbox.stop.items[lightbox.index].v,
              )}
              controls
              playsInline
              onClick={e => e.stopPropagation()}
            />
          )}

          <div className="sm-lbBar" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="sm-lbNav"
              disabled={lightbox.index <= 0}
              onClick={() => setLightbox(lb => (lb ? { ...lb, index: Math.max(0, lb.index - 1) } : null))}
              aria-label="이전 사진"
            >
              ‹
            </button>
            <span>
              {lightbox.stop.label} · {lightbox.index + 1} / {lightbox.stop.items.length}
            </span>
            <button
              type="button"
              className="sm-lbNav"
              disabled={lightbox.index >= lightbox.stop.items.length - 1}
              onClick={() =>
                setLightbox(lb =>
                  lb ? { ...lb, index: Math.min(lb.stop.items.length - 1, lb.index + 1) } : null,
                )
              }
              aria-label="다음 사진"
            >
              ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export { mercYToLat };
