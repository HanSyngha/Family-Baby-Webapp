import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, type MoveStop } from '../../api';
import { BabyPeanut } from '../immigration/intro/peanut';
import { SG_AREAS, SG_BOX, SG_NEIGHBORS, WORLD_LAND } from './mapData';

// 직접 그린 지도(외부 지도 타일 없음 — 좌표가 밖으로 나가지 않는다). 좌표계: x = 경도, y = -위도.
// 기본은 '따라가기': 지도가 머문 곳을 차례로 따라 움직인다(가까이 보여서 어느 동네인지 정확하다).
// '전체 경로 보기'는 그날 다닌 곳 전부를 한 화면에 번호 점으로.

// 동네 이름은 mapData의 SG_AREAS(55곳)에서 온다. 여기는 가까이 볼 때만 덧붙이는 눈에 띄는 곳.
const SG_SPOTS = [
  { name: '✈️ 창이공항', lat: 1.3644, lng: 103.9915 },
  { name: '🎡 마리나베이', lat: 1.2816, lng: 103.8636 },
  { name: '🦒 동물원', lat: 1.4043, lng: 103.793 },
];
const SG_OUTSIDE = [
  { name: '말레이시아', lat: 1.535, lng: 103.72 },
  { name: '인도네시아', lat: 1.1, lng: 104.03 },
];
const WORLD_LABELS = [
  { name: '한국', lat: 36.3, lng: 127.9 },
  { name: '싱가포르', lat: 1.35, lng: 103.82 },
  { name: '일본', lat: 36.2, lng: 138.3 },
];

const inSg = (lat: number, lng: number) =>
  lat >= SG_BOX.minLat && lat <= SG_BOX.maxLat && lng >= SG_BOX.minLng && lng <= SG_BOX.maxLng;

// 카메라: 가운데 좌표 + 화면 짧은 변에 담기는 위도 폭(도)
type Cam = { lat: number; lng: number; span: number };
const SG_HOME: Cam = { lat: 1.345, lng: 103.825, span: 0.36 };
const FOLLOW_SPAN_SG = 0.034;   // 약 3.8km
const FOLLOW_SPAN_WORLD = 9;
const WORLD_FROM_SPAN = 1.2;    // 이보다 넓게 보면 세계 지도로 그린다
const STEP_MS = 3600;
const MOVE_MS = 1100;

function fitAll(stops: MoveStop[], w: number, h: number): Cam {
  if (!stops.length) return SG_HOME;
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const s of stops) {
    minLat = Math.min(minLat, s.lat); maxLat = Math.max(maxLat, s.lat);
    minLng = Math.min(minLng, s.lng); maxLng = Math.max(maxLng, s.lng);
  }
  const lat = (minLat + maxLat) / 2, lng = (minLng + maxLng) / 2;
  const kx = Math.cos((lat * Math.PI) / 180);
  const short = Math.min(w, h) || 1;
  const pad = 1.5;
  const needLat = (maxLat - minLat) * pad * (short / (h || 1));
  const needLng = (maxLng - minLng) * kx * pad * (short / (w || 1));
  const world = stops.some(s => !inSg(s.lat, s.lng));
  return { lat, lng, span: Math.max(needLat, needLng, world ? 5 : 0.03) };
}

interface Props {
  stops: MoveStop[];
  selected: number | null;
  onSelect: (index: number | null) => void;
  onStep?: (index: number | null) => void;   // 따라가기가 지금 비추는 곳
  people: number[];                           // 경로를 따로 그릴 사람 id(색 순서)
}

// 사람별 색: 첫 사람·둘째 사람·함께. Moves.css의 mv-who-0/1/both 와 같다.
export const whoClass = (by: number[], people: number[]) => (by.length > 1 ? 'both' : String(Math.max(0, people.indexOf(by[0])) % 2));

export default function MovesMap({ stops, selected, onSelect, onStep, people }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [mode, setMode] = useState<'follow' | 'all'>('follow');
  const [step, setStep] = useState(0);
  const [cam, setCam] = useState<Cam | null>(null);
  const camRef = useRef<Cam | null>(null);
  const uid = useId().replace(/:/g, '');

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => { setMode('follow'); setStep(0); camRef.current = null; setCam(null); }, [stops]);

  const focus = stops.length ? Math.min(selected ?? step, stops.length - 1) : null;

  // 따라가기: 고른 곳이 없으면 머문 곳을 차례로 넘긴다
  useEffect(() => {
    if (mode !== 'follow' || selected != null || stops.length < 2) return;
    const t = setInterval(() => setStep(s => (s + 1) % stops.length), STEP_MS);
    return () => clearInterval(t);
  }, [mode, selected, stops.length]);
  useEffect(() => { if (selected != null) setStep(selected); }, [selected]);
  useEffect(() => { onStep?.(mode === 'follow' ? focus : null); }, [mode, focus, onStep]);

  // 카메라가 가야 할 곳
  const target = useMemo<Cam | null>(() => {
    if (!size.w || !size.h) return null;
    if (mode === 'all' || focus == null) return fitAll(stops, size.w, size.h);
    const s = stops[focus];
    return { lat: s.lat, lng: s.lng, span: inSg(s.lat, s.lng) ? FOLLOW_SPAN_SG : FOLLOW_SPAN_WORLD };
  }, [mode, focus, stops, size]);

  // 부드럽게 옮기기(넓이는 배율로 보간해야 확대·축소가 자연스럽다)
  useEffect(() => {
    if (!target) return;
    const from = camRef.current;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!from || reduce) { camRef.current = target; setCam(target); return; }
    const far = Math.abs(Math.log(target.span / from.span)) > 1.5 || Math.hypot(target.lat - from.lat, target.lng - from.lng) > from.span * 6;
    const dur = far ? MOVE_MS * 1.6 : MOVE_MS;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      // 멀리 갈 때는 가운데서 살짝 물러났다가 다가간다
      const lift = far ? 1 + Math.sin(Math.PI * t) * 1.2 : 1;
      const next = {
        lat: from.lat + (target.lat - from.lat) * e,
        lng: from.lng + (target.lng - from.lng) * e,
        span: Math.exp(Math.log(from.span) + (Math.log(target.span) - Math.log(from.span)) * e) * lift,
      };
      camRef.current = next; setCam(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  const view = useMemo(() => {
    const { w, h } = size;
    if (!w || !h || !cam) return null;
    const kx = Math.cos((cam.lat * Math.PI) / 180);
    const scale = Math.min(w, h) / cam.span;
    const sx = scale * kx, sy = scale;
    const tx = w / 2 - cam.lng * sx, ty = h / 2 + cam.lat * sy;
    const project = (lat: number, lng: number) => ({ x: lng * sx + tx, y: -lat * sy + ty });
    return { sx, sy, tx, ty, project, world: cam.span > WORLD_FROM_SPAN, close: cam.span < 0.12 };
  }, [size, cam]);

  // 핀: 사진 동그라미는 실제 지점 바로 위에 붙인다. 서로 겹칠 때만 조금 비키되 멀리 가지 않는다
  // (멀리 밀면 다른 동네에 간 것처럼 보인다). 전체 경로 보기에서는 사진 없이 번호 점만 실제 자리에 찍는다.
  const dotsOnly = mode === 'all';
  const pins = useMemo(() => {
    if (!view) return [];
    const R = size.w < 340 ? 16 : 19;
    const real = stops.map(s => view.project(s.lat, s.lng));
    if (dotsOnly) return stops.map((s, i) => ({ stop: s, real: real[i], at: real[i], r: R }));
    const base = real.map(p => ({ x: p.x, y: p.y - R - 9 }));
    const pos = base.map(p => ({ ...p }));
    const maxShift = R * 1.6;
    for (let it = 0; it < 24; it++) {
      for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
        const dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        const d = Math.hypot(dx, dy) || 0.01;
        const need = R * 2 + 3;
        if (d < need) {
          const push = (need - d) / 2;
          const ux = d < 0.1 ? Math.cos(i * 2.4) : dx / d, uy = d < 0.1 ? Math.sin(i * 2.4) : dy / d;
          pos[i].x -= ux * push; pos[i].y -= uy * push; pos[j].x += ux * push; pos[j].y += uy * push;
        }
      }
      pos.forEach((p, i) => {
        const dx = p.x - base[i].x, dy = p.y - base[i].y, d = Math.hypot(dx, dy);
        if (d > maxShift) { p.x = base[i].x + (dx / d) * maxShift; p.y = base[i].y + (dy / d) * maxShift; }
      });
    }
    return stops.map((s, i) => ({ stop: s, real: real[i], at: pos[i], r: R }));
  }, [view, stops, size, dotsOnly]);

  // 경로는 사람마다 따로: 그 사람이 찍은 곳(함께 있던 곳 포함)만 차례로 잇는다.
  const routes = useMemo(() => {
    if (!view) return [];
    const ids = people.length ? people : [-1];
    return ids.map((pid, pi) => {
      const mine = pins.filter(p => pid === -1 || p.stop.by.includes(pid));
      if (mine.length < 2) return null;
      let d = `M${mine[0].real.x.toFixed(1)} ${mine[0].real.y.toFixed(1)}`;
      for (let i = 1; i < mine.length; i++) {
        const a = mine[i - 1].real, b = mine[i].real;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        // 두 사람이 같은 구간을 가면 선이 겹치지 않게 사람마다 반대쪽으로 휜다
        const bend = Math.min(len * (view.world ? 0.22 : 0.14), 70) * (i % 2 ? 1 : -1) * (pi % 2 ? -0.55 : 1);
        const nx = len ? -(b.y - a.y) / len : 0, ny = len ? (b.x - a.x) / len : 0;
        d += `Q${(mx + nx * bend).toFixed(1)} ${(my + ny * bend).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      }
      return { d, cls: String(pi % 2), n: mine.length };
    }).filter((r): r is { d: string; cls: string; n: number } => !!r);
  }, [pins, view, people]);
  const longest = routes.reduce<{ d: string; cls: string; n: number } | null>((a, r) => (!a || r.n > a.n ? r : a), null);

  const labels = useMemo(() => {
    if (!view) return [];
    type L = { name: string; lat: number; lng: number; small?: boolean; outside?: boolean };
    const list: L[] = view.world ? WORLD_LABELS : [
      ...SG_AREAS.filter(a => a.t === 1 || view.close).map(a => ({ name: a.n, lat: a.c[1], lng: a.c[0], small: a.t === 2 && !view.close })),
      ...(view.close ? SG_SPOTS : []),
      ...SG_OUTSIDE.map(l => ({ ...l, outside: true })),
    ];
    const out: (L & { x: number; y: number })[] = [];
    for (const l of list) {
      const p = view.project(l.lat, l.lng);
      if (p.x < 14 || p.x > size.w - 14 || p.y < 12 || p.y > size.h - 8) continue;
      // 사진 동그라미에 가려지는 이름은 뺀다
      if (!dotsOnly && pins.some(pin => Math.hypot(pin.at.x - p.x, pin.at.y - p.y) < pin.r + 12)) continue;
      out.push({ ...l, ...p });
    }
    return out;
  }, [view, pins, size, dotsOnly]);

  const visible = (p: { x: number; y: number }, m = 60) => p.x > -m && p.x < size.w + m && p.y > -m && p.y < size.h + m;
  const order = pins.map((_, i) => i).sort((a, b) => (a === focus ? 1 : 0) - (b === focus ? 1 : 0));

  return (
    <div className="mv-mapCol">
      <div className="mv-map" ref={wrapRef} onClick={() => onSelect(null)}>
        {view && (
          <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={view.world ? '세계 지도 위 이동 경로' : '싱가포르 지도 위 이동 경로'}>
            <defs>
              <pattern id={`${uid}-wave`} width="46" height="22" patternUnits="userSpaceOnUse">
                <path d="M2 12q5.5-6 11 0t11 0" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.6" strokeLinecap="round" />
              </pattern>
              {!dotsOnly && pins.map((p, i) => (
                <clipPath key={i} id={`${uid}-c${i}`}><circle cx={p.at.x} cy={p.at.y} r={p.r - 2.5} /></clipPath>
              ))}
            </defs>
            <rect width={size.w} height={size.h} className="mv-sea" />
            <rect width={size.w} height={size.h} fill={`url(#${uid}-wave)`} />
            <g transform={`translate(${view.tx} ${view.ty}) scale(${view.sx} ${view.sy})`}>
              {view.world ? (
                <path d={WORLD_LAND} className="mv-land mv-landWorld" vectorEffect="non-scaling-stroke" />
              ) : (
                <>
                  <path d={SG_NEIGHBORS} className="mv-neighbor" vectorEffect="non-scaling-stroke" />
                  {SG_AREAS.map(a => <path key={`c${a.n}`} d={a.d} className="mv-coast" vectorEffect="non-scaling-stroke" />)}
                  {SG_AREAS.map(a => <path key={`a${a.n}`} d={a.d} className={`mv-area mv-area-${a.k}`} vectorEffect="non-scaling-stroke" />)}
                </>
              )}
            </g>
            {labels.map(l => (
              <text key={l.name} x={l.x} y={l.y + 4} className={`mv-label ${l.outside ? 'mv-labelOut' : ''} ${l.small ? 'mv-labelSmall' : ''}`} textAnchor="middle">
                {l.name}
              </text>
            ))}
            {routes.map(r => <path key={`b${r.cls}`} d={r.d} className="mv-routeBack" />)}
            {routes.map(r => <path key={`r${r.cls}`} d={r.d} className={`mv-route mv-route-${r.cls}`} id={r === longest ? `${uid}-route` : undefined} />)}
            {dotsOnly && longest && (
              <g className="mv-walker" aria-hidden="true">
                <animateMotion dur={`${Math.max(6, longest.n * 2.6)}s`} repeatCount="indefinite" rotate="0" keyPoints="0;1;1" keyTimes="0;0.9;1" calcMode="linear">
                  <mpath href={`#${uid}-route`} />
                </animateMotion>
                <svg x={-10} y={-27} width={20} height={26} viewBox="0 0 60 78" className="mv-walkerPeanut"><BabyPeanut /></svg>
              </g>
            )}
            {!dotsOnly && pins.map((p, i) => visible(p.real) && (
              <g key={`d${i}`} aria-hidden="true">
                <line x1={p.real.x} y1={p.real.y} x2={p.at.x} y2={p.at.y} className="mv-stem" />
                <circle cx={p.real.x} cy={p.real.y} r={i === focus ? 5.5 : 4} className={`mv-dot ${i === focus ? 'mv-dotOn' : ''}`} />
              </g>
            ))}
            {order.map(i => {
              const p = pins[i];
              if (!visible(p.at)) return null;
              const first = p.stop.items[0];
              const on = i === focus && !dotsOnly || i === selected;
              return (
                <g
                  key={`p${i}`}
                  className={`mv-pin mv-who-${whoClass(p.stop.by, people)} ${on ? 'mv-pinOn' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${i + 1}번째 ${p.stop.label ?? '머문 곳'}, 사진 ${p.stop.count}장`}
                  onClick={e => { e.stopPropagation(); if (dotsOnly) setMode('follow'); onSelect(i === selected && !dotsOnly ? null : i); }}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (dotsOnly) setMode('follow'); onSelect(i === selected && !dotsOnly ? null : i); } }}
                >
                  <circle cx={p.at.x} cy={p.at.y} r={dotsOnly ? 22 : p.r + 11} fill="transparent" />
                  {dotsOnly ? (
                    <>
                      <circle cx={p.at.x} cy={p.at.y} r={on ? 12 : 10} className="mv-pinNo" />
                      <text x={p.at.x} y={p.at.y + 3.8} textAnchor="middle" className="mv-pinNoText">{i + 1}</text>
                    </>
                  ) : (
                    <>
                      <circle cx={p.at.x} cy={p.at.y} r={p.r} className="mv-pinRing" />
                      {first && (
                        <image
                          href={api.thumbUrl(first.id, first.v)}
                          x={p.at.x - p.r} y={p.at.y - p.r} width={p.r * 2} height={p.r * 2}
                          preserveAspectRatio="xMidYMid slice"
                          clipPath={`url(#${uid}-c${i})`}
                        />
                      )}
                      <circle cx={p.at.x + p.r * 0.72} cy={p.at.y - p.r * 0.72} r="9" className="mv-pinNo" />
                      <text x={p.at.x + p.r * 0.72} y={p.at.y - p.r * 0.72 + 3.6} textAnchor="middle" className="mv-pinNoText">{i + 1}</text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {mode === 'follow' && focus != null && (
          <span className="mv-now" key={focus}>
            <b className={`mv-who-${whoClass(stops[focus].by, people)}`}>{focus + 1}</b>{stops[focus].label ?? '이름 없는 곳'}
          </span>
        )}
      </div>
      {stops.length > 0 && (
        <div className="mv-modes" role="group" aria-label="지도 보기 방식">
          <button type="button" className={`mv-mode ${mode === 'follow' ? 'mv-modeOn' : ''}`} aria-pressed={mode === 'follow'} onClick={() => { setMode('follow'); onSelect(null); }}>
            따라가기
          </button>
          <button type="button" className={`mv-mode ${mode === 'all' ? 'mv-modeOn' : ''}`} aria-pressed={mode === 'all'} onClick={() => { setMode('all'); onSelect(null); }}>
            전체 경로 보기
          </button>
        </div>
      )}
    </div>
  );
}
