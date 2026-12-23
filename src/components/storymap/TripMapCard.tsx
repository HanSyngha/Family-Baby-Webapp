import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, type StoryChapter, type StoryRouteResponse } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import { loadWorldGeo } from './geoLoader';
import { drawStoryMap } from './renderer';
import { fitStopsCamera } from './timeline';
import './StoryMap.css';

// 전체 화면 3D 지도는 사용자가 '재생'을 눌렀을 때만 동적 import
const StoryMap = lazy(() => import('./StoryMap'));

// 여행 기록 표지 아래에 놓이는 삽입 지도 카드.
// 페이지 스크롤을 방해하지 않게 미리보기는 정적 전체 경로로만 그리고, 큰 '재생' 버튼을 누르면 전체화면 지도를 연다.

const MODE_KO = {
  car: '자동차',
  plane: '비행기',
  train: '기차',
  ship: '배',
} as const;

export default function TripMapCard({ tripId }: { tripId: number }) {
  const [chapters, setChapters] = useState<StoryChapter[] | null>(null);
  const [people, setPeople] = useState<NonNullable<StoryRouteResponse['people']>>([]);
  const [carPlate, setCarPlate] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [worldReady, setWorldReady] = useState(false);
  const [dark, setDark] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches,
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRef = useRef<HTMLButtonElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [regionTick, setRegionTick] = useState(0);

  const close = useCallback(() => setOpen(false), []);
  useBackClose(open, close, 'trip-story-map');

  useEffect(() => {
    let alive = true;
    setChapters(null);
    api
      .getStoryRoute(tripId)
      .then(res => {
        if (alive) {
          setChapters(res.chapters);
          setPeople(res.people ?? []);
          setCarPlate(res.car?.plate ?? null);
        }
      })
      .catch(() => {
        if (alive) setChapters([]);
      });
    return () => {
      alive = false;
    };
  }, [tripId]);

  useEffect(() => {
    if (!chapters || chapters.length === 0) return;
    let alive = true;
    loadWorldGeo()
      .then(() => {
        if (alive) setWorldReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [chapters]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => setDark(!!mq?.matches);
    mq?.addEventListener?.('change', onChange);
    return () => mq?.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [chapters]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !chapters || chapters.length === 0 || box.w <= 0 || box.h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(box.w * dpr);
    canvas.height = Math.round(box.h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const allStops = chapters.flatMap(c => c.stops);
    const cam = fitStopsCamera(allStops, box.w, box.h, 1.75, 0.25);

    drawStoryMap({
      ctx,
      w: box.w,
      h: box.h,
      dpr,
      cam,
      chapters,
      sample: null,
      overview: true,
      dark,
      animPhase: 0,
      verticalOffsetRatio: 0,
      onRegionLoaded: () => setRegionTick(t => t + 1),
    });
  }, [chapters, box.w, box.h, worldReady, dark, regionTick]);

  if (!chapters || chapters.length === 0 || chapters[0].stops.length === 0) {
    return null;
  }

  const trip = chapters[0];
  const modes = [...new Set(trip.legs.map(l => MODE_KO[l.mode]))];
  const subText =
    modes.length > 0
      ? `${trip.stops.length}곳 · ${modes.join(' · ')}`
      : `${trip.stops.length}곳의 기록`;

  return (
    <>
      <div className="sm-embedWrap">
        <button
          ref={cardRef}
          type="button"
          className="sm-embedCard"
          onClick={() => setOpen(true)}
          aria-label={`${trip.title} 이동 지도 재생 열기`}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
          <div className="sm-embedOverlay">
            <span className="sm-embedPlay">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" />
              </svg>
              재생
            </span>
            <span className="sm-embedSub">{subText}</span>
          </div>
        </button>
      </div>

      {open && (
        <Suspense fallback={null}>
          <StoryMap
            mode="trip"
            tripId={tripId}
            initialChapters={chapters}
            initialPeople={people}
            initialCarPlate={carPlate}
            fullscreen
            onClose={close}
          />
        </Suspense>
      )}
    </>
  );
}
