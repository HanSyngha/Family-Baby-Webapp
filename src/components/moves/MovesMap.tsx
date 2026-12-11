import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, type MoveStop } from '../../api';
import { BabyPeanut } from '../immigration/intro/peanut';
import { SG_BOX, SG_LAND, SG_NEIGHBORS, WORLD_LAND } from './mapData';

// 직접 그린 지도(외부 지도 타일 없음 — 좌표가 밖으로 나가지 않는다). 좌표계: x = 경도, y = -위도.

type Box = { minLng: number; minLat: number; maxLng: number; maxLat: number };

// 지도 위 동네 이름. tier 1은 늘, 2는 가까이 볼 때만.
const SG_LABELS: { name: string; lat: number; lng: number; tier: 1 | 2; icon?: string }[] = [
  { name: '창이공항', lat: 1.3644, lng: 103.9915, tier: 1, icon: '✈️' },
  { name: '마리나베이', lat: 1.2816, lng: 103.8636, tier: 1, icon: '🎡' },
  { name: '센토사', lat: 1.2494, lng: 103.8303, tier: 1, icon: '🏝️' },
  { name: '오차드', lat: 1.3048, lng: 103.8318, tier: 1 },
  { name: '주롱', lat: 1.3331, lng: 103.7422, tier: 1 },
  { name: '우드랜즈', lat: 1.436, lng: 103.7865, tier: 1 },
  { name: '탬피니스', lat: 1.3536, lng: 103.945, tier: 1 },
  { name: '동물원', lat: 1.4043, lng: 103.793, tier: 1, icon: '🦒' },
  { name: '차이나타운', lat: 1.2838, lng: 103.8436, tier: 2 },
  { name: '리틀인디아', lat: 1.3066, lng: 103.8518, tier: 2 },
  { name: '부기스', lat: 1.3006, lng: 103.8559, tier: 2 },
  { name: '부킷티마', lat: 1.3294, lng: 103.8021, tier: 2 },
  { name: '홀랜드빌리지', lat: 1.3112, lng: 103.796, tier: 2 },
  { name: '원노스', lat: 1.2996, lng: 103.7873, tier: 2 },
  { name: '하버프론트', lat: 1.2653, lng: 103.8223, tier: 2 },
  { name: '이스트코스트', lat: 1.301, lng: 103.912, tier: 2 },
  { name: '풍골', lat: 1.4043, lng: 103.902, tier: 2 },
  { name: '세랑군', lat: 1.35, lng: 103.873, tier: 2 },
  { name: '비샨', lat: 1.3508, lng: 103.8485, tier: 2 },
  { name: '토아파요', lat: 1.3326, lng: 103.8474, tier: 2 },
  { name: '앙모키오', lat: 1.3691, lng: 103.8454, tier: 2 },
  { name: '이슌', lat: 1.4295, lng: 103.835, tier: 2 },
  { name: '클레멘티', lat: 1.3151, lng: 103.7652, tier: 2 },
  { name: '파시르리스', lat: 1.373, lng: 103.9493, tier: 2 },
  { name: '투아스', lat: 1.32, lng: 103.65, tier: 2 },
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

const SG_ISLAND: Box = { minLng: 103.59, minLat: 1.2, maxLng: 104.06, maxLat: 1.49 };

function fitBox(stops: MoveStop[], minSpan: number, pad: number): Box {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const s of stops) {
    minLat = Math.min(minLat, s.lat); maxLat = Math.max(maxLat, s.lat);
    minLng = Math.min(minLng, s.lng); maxLng = Math.max(maxLng, s.lng);
  }
  const grow = (lo: number, hi: number) => {
    const span = Math.max((hi - lo) * (1 + pad * 2), minSpan);
    const mid = (lo + hi) / 2;
    return [mid - span / 2, mid + span / 2];
  };
  const [a, b] = grow(minLat, maxLat);
  const [c, d] = grow(minLng, maxLng);
  return { minLat: a, maxLat: b, minLng: c, maxLng: d };
}

interface Props {
  stops: MoveStop[];
  selected: number | null;
  onSelect: (index: number | null) => void;
}

export default function MovesMap({ stops, selected, onSelect }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [wide, setWide] = useState(true);   // 싱가포르 안에서: 섬 전체 보기(기본) ↔ 다닌 곳만 가까이
  const uid = useId().replace(/:/g, '');

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const world = useMemo(() => stops.some(s => !inSg(s.lat, s.lng)), [stops]);
  useEffect(() => { setWide(true); }, [stops]);

  const view = useMemo(() => {
    const { w, h } = size;
    if (!w || !h) return null;
    let box: Box;
    if (!stops.length) box = SG_ISLAND;
    else if (world) box = fitBox(stops, 6, 0.3);
    else if (wide) box = SG_ISLAND;
    else box = fitBox(stops, 0.05, 0.35);
    if (world) { box.minLat = Math.max(box.minLat, -58); box.maxLat = Math.min(box.maxLat, 78); }
    const midLat = (box.minLat + box.maxLat) / 2;
    const kx = Math.cos((midLat * Math.PI) / 180);
    const scale = Math.min(w / ((box.maxLng - box.minLng) * kx), h / (box.maxLat - box.minLat));
    const cLng = (box.minLng + box.maxLng) / 2;
    const sx = scale * kx, sy = scale;
    const tx = w / 2 - cLng * sx, ty = h / 2 + midLat * sy;
    const project = (lat: number, lng: number) => ({ x: lng * sx + tx, y: -lat * sy + ty });
    const spanLng = w / sx;
    return { sx, sy, tx, ty, project, spanLng };
  }, [size, stops, world, wide]);

  // 핀: 실제 자리(점)와, 서로 겹치지 않게 살짝 밀어낸 자리(사진 동그라미)
  const pins = useMemo(() => {
    if (!view) return [];
    const R = size.w < 340 ? 17 : 21;
    const real = stops.map(s => view.project(s.lat, s.lng));
    const pos = real.map(p => ({ x: p.x, y: p.y - R - 9 }));
    for (let it = 0; it < 40; it++) {
      for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
        const dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        const d = Math.hypot(dx, dy) || 0.01;
        const need = R * 2 + 5;
        if (d < need) {
          const push = (need - d) / 2;
          const ux = d < 0.1 ? Math.cos(i * 2.4) : dx / d, uy = d < 0.1 ? Math.sin(i * 2.4) : dy / d;
          pos[i].x -= ux * push; pos[i].y -= uy * push; pos[j].x += ux * push; pos[j].y += uy * push;
        }
      }
      for (const p of pos) { p.x = Math.min(size.w - R - 3, Math.max(R + 3, p.x)); p.y = Math.min(size.h - R - 3, Math.max(R + 3, p.y)); }
    }
    return stops.map((s, i) => ({ stop: s, real: real[i], at: pos[i], r: R }));
  }, [view, stops, size]);

  const route = useMemo(() => {
    if (pins.length < 2) return '';
    let d = `M${pins[0].real.x.toFixed(1)} ${pins[0].real.y.toFixed(1)}`;
    for (let i = 1; i < pins.length; i++) {
      const a = pins[i - 1].real, b = pins[i].real;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const bend = Math.min(len * (world ? 0.22 : 0.16), 60) * (i % 2 ? 1 : -1);
      const nx = len ? -(b.y - a.y) / len : 0, ny = len ? (b.x - a.x) / len : 0;
      d += `Q${(mx + nx * bend).toFixed(1)} ${(my + ny * bend).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    }
    return d;
  }, [pins, world]);

  const labels = useMemo(() => {
    if (!view) return [];
    if (world) return WORLD_LABELS.map(l => ({ ...l, tier: 1 as const, icon: undefined, outside: false }));
    const close = view.spanLng < 0.28;
    return [
      ...SG_LABELS.filter(l => l.tier === 1 || close).map(l => ({ ...l, outside: false })),
      ...SG_OUTSIDE.map(l => ({ ...l, tier: 1 as const, icon: undefined, outside: true })),
    ];
  }, [view, world]);

  const order = pins.map((_, i) => i).sort((a, b) => (a === selected ? 1 : 0) - (b === selected ? 1 : 0));
  const walkDur = Math.max(6, pins.length * 2.6);

  return (
    <div className="mv-map" ref={wrapRef} onClick={() => onSelect(null)}>
      {view && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={world ? '세계 지도 위 이동 경로' : '싱가포르 지도 위 이동 경로'}>
          <defs>
            <pattern id={`${uid}-wave`} width="46" height="22" patternUnits="userSpaceOnUse">
              <path d="M2 12q5.5-6 11 0t11 0" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.6" strokeLinecap="round" />
            </pattern>
            {pins.map((p, i) => (
              <clipPath key={i} id={`${uid}-c${i}`}><circle cx={p.at.x} cy={p.at.y} r={p.r - 2.5} /></clipPath>
            ))}
          </defs>
          <rect width={size.w} height={size.h} className="mv-sea" />
          <rect width={size.w} height={size.h} fill={`url(#${uid}-wave)`} />
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.sx} ${view.sy})`}>
            {world ? (
              <path d={WORLD_LAND} className="mv-land mv-landWorld" vectorEffect="non-scaling-stroke" />
            ) : (
              <>
                <path d={SG_NEIGHBORS} className="mv-neighbor" vectorEffect="non-scaling-stroke" />
                <path d={SG_LAND} className="mv-landShadow" vectorEffect="non-scaling-stroke" transform="translate(0 0.0035)" />
                <path d={SG_LAND} className="mv-land" vectorEffect="non-scaling-stroke" />
              </>
            )}
          </g>
          {labels.map(l => {
            const p = view.project(l.lat, l.lng);
            if (p.x < 8 || p.x > size.w - 8 || p.y < 10 || p.y > size.h - 6) return null;
            return (
              <text key={l.name} x={p.x} y={p.y} className={`mv-label ${l.outside ? 'mv-labelOut' : ''} ${l.tier === 2 ? 'mv-labelSmall' : ''}`} textAnchor="middle">
                {l.icon ? `${l.icon} ` : ''}{l.name}
              </text>
            );
          })}
          {route && (
            <>
              <path d={route} className="mv-routeBack" />
              <path d={route} className="mv-route" id={`${uid}-route`} />
              <g className="mv-walker" aria-hidden="true">
                <animateMotion dur={`${walkDur}s`} repeatCount="indefinite" rotate="0" keyPoints="0;1;1" keyTimes="0;0.9;1" calcMode="linear">
                  <mpath href={`#${uid}-route`} />
                </animateMotion>
                <svg x={-10} y={-27} width={20} height={26} viewBox="0 0 60 78" className="mv-walkerPeanut"><BabyPeanut /></svg>
              </g>
            </>
          )}
          {pins.map((p, i) => (
            <g key={`d${i}`} aria-hidden="true">
              <line x1={p.real.x} y1={p.real.y} x2={p.at.x} y2={p.at.y} className="mv-stem" />
              <circle cx={p.real.x} cy={p.real.y} r={i === selected ? 5.5 : 4} className={`mv-dot ${i === selected ? 'mv-dotOn' : ''}`} />
            </g>
          ))}
          {order.map(i => {
            const p = pins[i];
            const first = p.stop.items[0];
            const on = i === selected;
            return (
              <g
                key={`p${i}`}
                className={`mv-pin ${on ? 'mv-pinOn' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${i + 1}번째 ${p.stop.label ?? '머문 곳'}, 사진 ${p.stop.count}장`}
                onClick={e => { e.stopPropagation(); onSelect(on ? null : i); }}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(on ? null : i); } }}
              >
                <circle cx={p.at.x} cy={p.at.y} r={p.r + 11} fill="transparent" />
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
              </g>
            );
          })}
        </svg>
      )}
      {!world && stops.length > 0 && (
        <button type="button" className="mv-zoom" onClick={e => { e.stopPropagation(); setWide(v => !v); }}>
          {wide ? '가까이 보기' : '섬 전체 보기'}
        </button>
      )}
      <span className="mv-badge">{world ? '세계 지도' : '싱가포르'}</span>
    </div>
  );
}
