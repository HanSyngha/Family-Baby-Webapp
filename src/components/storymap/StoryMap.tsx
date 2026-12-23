import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type StoryChapter, type StoryStop } from '../../api';
import { markGalleryReturn } from '../../lib/galleryReturn';
import { useBackClose } from '../../hooks/useBackClose';
import { latToMercY, loadWorldGeo, mercYToLat } from './geoLoader';
import { drawStoryMap, type ScreenStopHit } from './renderer';
import {
  buildStoryTimeline,
  fitStopsCamera,
  sampleTimeline,
  type Camera,
  type PlaybackSample,
} from './timeline';
import './StoryMap.css';

interface Props {
  mode: 'story' | 'trip';
  tripId?: number;
  /** 미리보기 카드에서 이미 받아 둔 자료가 있으면 바로 쓴다. */
  initialChapters?: StoryChapter[];
  fullscreen?: boolean;
  onClose?: () => void;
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

export default function StoryMap({ mode, tripId, initialChapters, fullscreen = false, onClose }: Props) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [chapters, setChapters] = useState<StoryChapter[] | null>(initialChapters ?? null);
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
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [overview, setOverview] = useState(false);
  const [uiTime, setUiTime] = useState(0);
  const [lightbox, setLightbox] = useState<{ stop: StoryStop; index: number } | null>(null);

  const closeLightbox = useCallback(() => setLightbox(null), []);
  useBackClose(lightbox !== null, closeLightbox, 'story-lightbox');

  // 데이터 로드
  const loadData = useCallback(() => {
    setError(false);
    setChapters(null);
    let alive = true;
    api
      .getStoryRoute(mode === 'trip' ? tripId : undefined)
      .then(res => {
        if (alive) setChapters(res.chapters);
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
      setError(false);
      return;
    }
    return loadData();
  }, [initialChapters, loadData]);

  // 세계 지도 JSON 비동기 로드
  useEffect(() => {
    let alive = true;
    loadWorldGeo()
      .then(() => {
        if (alive) setWorldReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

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

  // 캔버스 크기 관찰
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, []);

  const timeline = useMemo(
    () => (chapters ? buildStoryTimeline(chapters, mode) : null),
    [chapters, mode],
  );

  // 고주파 애니메이션 refs(60fps 유지, 멈춰 있을 때는 루프를 완전히 끊는다)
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

  // 다음 두 곳 썸네일 미리 받기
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
    for (let offset = 0; offset <= 2; offset++) {
      const s = flat[curFlat + offset];
      if (!s || s.items.length === 0) continue;
      for (const item of s.items.slice(0, 2)) {
        const url = api.thumbUrl(item.id, item.v);
        if (preloadedRef.current.has(url)) continue;
        preloadedRef.current.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }
  }, [timeline, currentSample?.chapterIdx, currentSample?.stopIdx]);

  // 한 프레임 그리기 + 다음 프레임 예약 판단
  const renderOnce = useCallback(
    (now?: number) => {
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
            // 이동 중에는 확대되는 동안에도 탈것을 놓치지 않게, 뒤처지는 거리를 화면 폭의 12%로 묶는다.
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
      // 폴라로이드 카드와 하단 막대 공간을 고려해 지도 중심을 살짝 위로 올린다.
      const verticalOffset = overviewRef.current ? -0.05 : -0.1;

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
          scheduleFrameRef.current();
        },
      });

      const keepRunning =
        visibleRef.current &&
        ((playingRef.current && !overviewRef.current && !reducedRef.current) ||
          (!manualCamRef.current && !cameraSettled && !reducedRef.current));
      return keepRunning;
    },
    [timeline],
  );

  const scheduleFrameRef = useRef<() => void>(() => {});
  const scheduleFrame = useCallback(() => {
    if (!visibleRef.current) return;
    if (rafRef.current !== null) return;
    lastFrameRef.current = null;
    const loop = (now: number) => {
      rafRef.current = null;
      const more = renderOnce(now);
      if (more) {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        lastFrameRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(loop);
  }, [renderOnce]);
  scheduleFrameRef.current = scheduleFrame;

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastFrameRef.current = null;
  }, []);

  // 데이터 로드 완료 시 초기 카메라 및 자동 재생 시작(모션 줄이기면 자동 재생 안 함)
  useEffect(() => {
    if (!timeline || timeline.chapters.length === 0) return;
    timeRef.current = 0;
    setUiTime(0);
    camRef.current = null;
    manualCamRef.current = false;
    setOverview(false);
    overviewRef.current = false;

    const autoPlay = !reducedRef.current && timeline.totalSec > 0.1;
    playingRef.current = autoPlay;
    setPlaying(autoPlay);
    scheduleFrame();
    return () => stopLoop();
  }, [timeline, scheduleFrame, stopLoop]);

  // 크기·테마·세계 지도 준비 변경 시 1프레임 다시 그리기
  useEffect(() => {
    scheduleFrame();
  }, [size.w, size.h, dark, worldReady, overview, scheduleFrame]);

  // 화면 밖 / 탭 숨김 시 즉시 정지, 돌아오면 재개
  useEffect(() => {
    const updateVisibility = (inView: boolean) => {
      const next = inView && !document.hidden;
      visibleRef.current = next;
      if (!next) {
        stopLoop();
      } else {
        scheduleFrame();
      }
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
  }, [scheduleFrame, stopLoop]);

  // 재생 조작 함수들
  const pausePlayback = useCallback(() => {
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      setUiTime(timeRef.current);
    }
  }, []);

  const togglePlay = useCallback(() => {
    if (!timeline || timeline.chapters.length === 0) return;
    if (overviewRef.current) {
      overviewRef.current = false;
      setOverview(false);
    }
    manualCamRef.current = false;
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
      scheduleFrame();
    }
  }, [timeline, scheduleFrame]);

  const jumpToTime = useCallback(
    (sec: number, keepManual = false) => {
      if (!timeline) return;
      const clamped = Math.max(0, Math.min(timeline.totalSec, sec));
      timeRef.current = clamped;
      setUiTime(clamped);
      if (!keepManual) {
        manualCamRef.current = false;
        if (overviewRef.current) {
          overviewRef.current = false;
          setOverview(false);
        }
      }
      scheduleFrame();
    },
    [timeline, scheduleFrame],
  );

  // 이전·다음 장(단일 여행에서는 이전·다음 머문 곳)
  const stepNav = useCallback(
    (dir: -1 | 1) => {
      if (!timeline || timeline.chapters.length === 0) return;
      const sample = sampleTimeline(timeline, timeRef.current, sizeRef.current.w || 360, sizeRef.current.h || 640);
      if (!sample) return;

      if (timeline.chapters.length === 1) {
        const dwells = timeline.segments.filter(s => s.kind === 'dwell');
        const curIdx = Math.max(0, dwells.findIndex(s => s.stopIdx === sample.stopIdx));
        const nextIdx = Math.max(0, Math.min(dwells.length - 1, curIdx + dir));
        jumpToTime(dwells[nextIdx].startSec + 0.01);
        return;
      }

      const curCh = sample.chapterIdx;
      const nextCh = Math.max(0, Math.min(timeline.chapters.length - 1, curCh + dir));
      const spanInfo = timeline.chapterSpans[nextCh];
      if (spanInfo) jumpToTime(spanInfo.firstStopSec + 0.01);
    },
    [timeline, jumpToTime],
  );

  const toggleOverview = useCallback(() => {
    const next = !overviewRef.current;
    overviewRef.current = next;
    setOverview(next);
    manualCamRef.current = false;
    if (next) pausePlayback();
    scheduleFrame();
  }, [pausePlayback, scheduleFrame]);

  const toggleSpeed = useCallback(() => {
    setSpeed(s => (s === 1 ? 2 : 1));
  }, []);

  // 모션 줄이기 환경에서 사용자가 직접 재생을 누르면 부드러운 이동 없이 장·장소 단위로 차분히 넘긴다.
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
          timeRef.current = nextSpan.firstStopSec + 0.01;
          setUiTime(timeRef.current);
          scheduleFrame();
        }
      } else {
        const dwells = timeline.segments.filter(s => s.kind === 'dwell');
        const idx = dwells.findIndex(s => s.stopIdx === sample.stopIdx);
        if (idx < 0 || idx >= dwells.length - 1) {
          playingRef.current = false;
          setPlaying(false);
          return;
        }
        timeRef.current = dwells[idx + 1].startSec + 0.01;
        setUiTime(timeRef.current);
        scheduleFrame();
      }
    }, Math.round(2200 / speed));
    return () => window.clearInterval(id);
  }, [reducedMotion, playing, timeline, speed, scheduleFrame]);

  // 키보드 조작: 스페이스 재생/멈춤, 좌우 이동, Esc 닫기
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

  // 캔버스 포인터 제스처: 한 손가락 끌기(이동 + 재생 멈춤), 두 손가락 확대, 탭으로 머문 곳 선택
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean; cam: Camera } | null>(null);
  const pinchStartRef = useRef<{ dist: number; cx: number; cy: number; cam: Camera } | null>(null);

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
      manualCamRef.current = true;
      pausePlayback();
    }
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
      const centerY = h * (overviewRef.current ? 0.45 : 0.4);

      const anchorMx = st.cam.mx + (st.cx - w * 0.5) / oldScale;
      const anchorMy = st.cam.my + (st.cy - centerY) / oldScale;

      camRef.current = clampCam({
        mx: anchorMx - (cx - w * 0.5) / newScale,
        my: anchorMy - (cy - centerY) / newScale,
        span: nextSpan,
      });
      manualCamRef.current = true;
      pausePlayback();
      scheduleFrame();
      return;
    }

    if (pointersRef.current.size === 1 && dragStartRef.current) {
      const st = dragStartRef.current;
      const dx = x - st.x;
      const dy = y - st.y;
      if (!st.moved && Math.hypot(dx, dy) > 6) {
        st.moved = true;
        manualCamRef.current = true;
        pausePlayback();
      }
      if (st.moved) {
        const scale = short / st.cam.span;
        camRef.current = clampCam({
          mx: st.cam.mx - dx / scale,
          my: st.cam.my - dy / scale,
          span: st.cam.span,
        });
        scheduleFrame();
      }
    }
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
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

    // 머문 곳 점을 탭하면 그 지점으로 이동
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
      if (best) {
        const seg = timeline.segments.find(
          s => s.kind === 'dwell' && s.chapterIdx === best!.chapterIdx && s.stopIdx === best!.stopIdx,
        );
        if (seg) {
          pausePlayback();
          jumpToTime(seg.startSec + 0.01);
        }
      }
    }
  };

  const onCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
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
    const centerY = h * (overviewRef.current ? 0.45 : 0.4);

    const anchorMx = cur.mx + (x - w * 0.5) / oldScale;
    const anchorMy = cur.my + (y - centerY) / oldScale;

    camRef.current = clampCam({
      mx: anchorMx - (x - w * 0.5) / newScale,
      my: anchorMy - (y - centerY) / newScale,
      span: nextSpan,
    });
    manualCamRef.current = true;
    pausePlayback();
    scheduleFrame();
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

  // 폴라로이드 사진 카드 클릭
  const onOpenStop = (chapter: StoryChapter, stop: StoryStop) => {
    if (stop.count === 0) return;
    pausePlayback();
    if (mode === 'trip') {
      if (stop.items.length > 0) setLightbox({ stop, index: 0 });
      return;
    }
    if (chapter.kind === 'trip' && chapter.tripId) {
      navigate(`/travel/${chapter.tripId}`);
    } else {
      markGalleryReturn(chapter.date, 'shared');
      navigate('/gallery');
    }
  };

  // 표시용 현재 장·머문 곳
  const activeChapter = currentSample?.chapter ?? timeline?.chapters[0] ?? null;
  const activeStop =
    !overview && currentSample && currentSample.activeStopIdx !== null && activeChapter
      ? activeChapter.stops[currentSample.activeStopIdx]
      : null;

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

  return (
    <div
      ref={rootRef}
      className={`sm-root ${fullscreen ? 'sm-fullscreen' : ''}`}
      role="region"
      aria-label={mode === 'trip' ? '여행 이동 지도' : '우리 이야기 지도'}
    >
      <canvas
        ref={canvasRef}
        className="sm-canvas"
        aria-label={
          activeChapter
            ? `${activeChapter.title} 이동 경로 지도`
            : '우리 이야기 지도'
        }
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerUp}
        onWheel={onCanvasWheel}
      />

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

      {/* 상단 오버레이 */}
      {!isLoading && !error && !isEmpty && activeChapter && (
        <div className="sm-topBar">
          <div className="sm-topLeft">
            {fullscreen && onClose && (
              <button
                type="button"
                className="sm-pillBtn sm-closeBtn"
                onClick={onClose}
                aria-label="지도 닫기"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            )}
            <div className="sm-chapterBadge">
              <span className={`sm-chapterMeta ${activeChapter.kind === 'trip' ? 'sm-chapterMeta-trip' : ''}`}>
                {activeChapter.kind === 'trip' ? '여행' : '데이트'} · {formatChapterRange(activeChapter)}
              </span>
              <strong className="sm-chapterTitle">{activeChapter.title}</strong>
            </div>
          </div>

          <div className="sm-topRight">
            <button
              type="button"
              className={`sm-pillBtn ${overview ? 'sm-pillBtnOn' : ''}`}
              aria-pressed={overview}
              onClick={toggleOverview}
              aria-label={overview ? '따라가기 보기로 돌아가기' : '전체 경로 보기'}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="5" cy="18" r="2.5" />
                <circle cx="19" cy="6" r="2.5" />
                <path d="M7 16.5c3.5-2.5 3.5-8 10-9.5" />
              </svg>
              <span className="sm-pillLabel">{overview ? '따라가기' : '전체 경로'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 도착 폴라로이드 사진 카드 */}
      {!isLoading && !error && !isEmpty && activeChapter && activeStop && (
        <div className="sm-polaroidWrap">
          {activeStop.count > 0 && activeStop.items.length > 0 ? (
            <button
              key={`${activeChapter.key}-${currentSample?.activeStopIdx}`}
              type="button"
              className="sm-polaroid"
              onClick={() => onOpenStop(activeChapter, activeStop)}
              aria-label={`${activeStop.label}, ${activeStop.from.slice(0, 10)}, 사진 ${activeStop.count}장 열기`}
            >
              <span className="sm-polFrame">
                <img
                  src={api.thumbUrl(activeStop.items[0].id, activeStop.items[0].v)}
                  alt=""
                  draggable={false}
                />
                {activeStop.items[0].type !== 'image' && <span className="sm-polVideo">영상</span>}
              </span>
              <span className="sm-polBody">
                <span className="sm-polPlace">{activeStop.label}</span>
                <span className="sm-polSub">
                  {formatDateDot(activeStop.from.slice(0, 10))} · {activeStop.count.toLocaleString()}장
                </span>
                {activeStop.items.length > 1 && (
                  <span className="sm-polThumbs" aria-hidden="true">
                    {activeStop.items.slice(1, 4).map(it => (
                      <img key={it.id} className="sm-polMini" src={api.thumbUrl(it.id, it.v)} alt="" draggable={false} />
                    ))}
                  </span>
                )}
                <span className="sm-polHint">
                  {mode === 'trip'
                    ? '사진 크게 보기 ›'
                    : activeChapter.kind === 'trip'
                      ? '여행 기록 보기 ›'
                      : '이날 사진 보기 ›'}
                </span>
              </span>
            </button>
          ) : (
            <div
              key={`${activeChapter.key}-wp-${currentSample?.activeStopIdx}`}
              className="sm-polaroid sm-polaroid-waypoint"
            >
              <span className="sm-polBody">
                <span className="sm-polPlace">{activeStop.label}</span>
                <span className="sm-polSub">
                  {formatDateDot(activeStop.from.slice(0, 10))} · 경유지
                </span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* 하단 진행 줄 + 재생 조작 */}
      {!isLoading && !error && !isEmpty && timeline && activeChapter && (
        <div className="sm-dock">
          <div className="sm-scrubArea">
            <div className="sm-scrubInfo">
              <span className="sm-scrubDate">{formatDateDot(activeChapter.date)}</span>
              <span className="sm-scrubPlace">
                {activeStop ? activeStop.label : activeChapter.title}
              </span>
              <span className="sm-scrubIdx">
                {timeline.chapters.length > 1
                  ? `${(currentSample?.chapterIdx ?? 0) + 1} / ${timeline.chapters.length}`
                  : `${(currentSample?.stopIdx ?? 0) + 1} / ${activeChapter.stops.length}곳`}
              </span>
            </div>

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
                {timeline.chapterSpans.slice(1).map(cs => (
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
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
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
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M7 5h4v14H7zm6 0h4v14h-4z" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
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
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
                </svg>
              </button>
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

// Re-export helpers for potential debugging without polluting public surface
export { mercYToLat };
