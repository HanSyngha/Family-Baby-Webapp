import { useLayoutEffect, useRef, useState } from 'react';
import { declutter } from './declutter';
import { SG_MAP } from './sgMap';
import { PLACES } from './places';

// 동네 이름(위도·경도) — 지도를 읽기 쉽게 몇 곳만
const AREAS: [string, number, number][] = [
  ['말레이시아', 1.468, 103.70], ['우드랜즈', 1.437, 103.786], ['주롱', 1.334, 103.725], ['부킷티마 숲', 1.357, 103.776],
  ['오차드', 1.302, 103.833], ['탐피니스', 1.353, 103.945], ['펑골', 1.405, 103.902], ['창이 공항', 1.338, 104.0],
  ['세랑군', 1.355, 103.873], ['풀라우 우빈', 1.408, 103.96],
];
const xy = (lat: number, lon: number) => [((lon - 103.825) * Math.cos((1.345 * Math.PI) / 180) * 111320) / 10, ((1.345 - lat) * 110574) / 10];

// 싱가포르 전체 지도(실제 해안선·저수지·자연보호구역·고속도로·MRT 노선) 위에 장소 핀. 누르면 그 장소의 이용권 지도로.
export default function SgOverview({ onOpen }: { onOpen: (id: string) => void }) {
  const [vx, vy, vw, vh] = SG_MAP.viewBox;
  const boxRef = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const [ends, setEnds] = useState<Record<string, { x: number; y: number }>>({});
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || !w) return;
    declutter(el, '.sgLabel', 90, 4);
    const b = el.getBoundingClientRect();
    const next: Record<string, { x: number; y: number }> = {};
    el.querySelectorAll<HTMLElement>('.sgLabel').forEach(l => {
      const r = l.getBoundingClientRect();
      const pin = at(l.dataset.id!);
      const cx = Math.max(r.left, Math.min(r.right, b.left + pin.x)) - b.left;
      const cy = Math.max(r.top, Math.min(r.bottom, b.top + pin.y)) - b.top;
      next[l.dataset.id!] = { x: cx, y: cy };
    });
    setEnds(next);
  }, [w]);
  const k = w / vw;
  const h = vh * k;
  const at = (id: string) => {
    const [x, y] = SG_MAP.places[id as keyof typeof SG_MAP.places];
    return { x: (x - vx) * k, y: (y - vy) * k };
  };
  return (
    <>
      <div className="ozMapCard">
        <div ref={boxRef} className="ozMap sgMap" style={{ aspectRatio: `${vw} / ${vh}` }}>
          <svg viewBox={SG_MAP.viewBox.join(' ')} className="ozSvg" role="img" aria-label="싱가포르 지도">
            <defs>
              <linearGradient id="sg-sea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#B9E1F2" />
                <stop offset="1" stopColor="#8FCAE6" />
              </linearGradient>
              <filter id="sg-land" x="-5%" y="-5%" width="110%" height="110%">
                <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#3C6E8A" floodOpacity="0.35" />
              </filter>
            </defs>
            <rect x={vx} y={vy} width={vw} height={vh} fill="url(#sg-sea)" />
            <path d={SG_MAP.land} fill="#F1EBDD" stroke="#C9BFA8" strokeWidth="4" fillRule="evenodd" filter="url(#sg-land)" />
            {SG_MAP.green && <path d={SG_MAP.green} fill="#B9DA9C" fillRule="evenodd" />}
            {SG_MAP.airport && <path d={SG_MAP.airport} fill="#DEDAD2" stroke="#CFC8BB" strokeWidth="3" fillRule="evenodd" />}
            <path d={SG_MAP.water} fill="#8CC8E4" stroke="#74B6D6" strokeWidth="2" fillRule="evenodd" />
            <path d={SG_MAP.roads} fill="none" stroke="#FFFFFF" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
            <path d={SG_MAP.roads} fill="none" stroke="#F2C766" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            {SG_MAP.mrt.map(l => (
              <path key={l.c} d={l.d} fill="none" stroke={l.c} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
            ))}
            <g fontSize={9.5 / (k || 1)} fontWeight="700" fill="#7D7263" stroke="#F8F4EA" strokeWidth={2.6 / (k || 1)} paintOrder="stroke" textAnchor="middle" style={{ pointerEvents: 'none' }}>
              {AREAS.map(([t, la, lo]) => { const [x, y] = xy(la, lo); return <text key={t} x={x} y={y}>{t}</text>; })}
            </g>
          </svg>
          {w > 0 && (
            <svg className="sgLeaders" width={w} height={h}>
              {PLACES.map(p => {
                const a = at(p.id);
                const e = ends[p.id];
                if (!e) return null;
                return <line key={p.id} x1={a.x} y1={a.y} x2={e.x} y2={e.y} stroke="#5B4A36" strokeWidth="1.4" strokeDasharray="2 2" />;
              })}
            </svg>
          )}
          {w > 0 && PLACES.map(p => {
            const a = at(p.id);
            return (
              <div key={p.id}>
                <span className="sgPin" style={{ left: a.x, top: a.y }} />
                <button type="button" className="sgLabel" data-id={p.id} style={{ left: a.x + p.dx, top: a.y + p.dy, transform: `translate(${p.dx < 0 ? '-100%' : '0'}, -50%)` }} onClick={() => onOpen(p.id)}>
                  <span aria-hidden="true">{p.emoji}</span>{w < 420 ? p.short : p.name}
                </button>
              </div>
            );
          })}
          <span className="ozCredit">© OpenStreetMap</span>
        </div>
        <div className="sgLegend">
          <span><i style={{ background: '#B9DA9C' }} />자연보호구역</span>
          <span><i style={{ background: '#8CC8E4' }} />저수지</span>
          <span><i className="ln" style={{ background: '#D42E12' }} />MRT</span>
          <span><i className="ln" style={{ background: '#F2C766' }} />고속도로</span>
        </div>
      </div>
      <p className="ozHint">장소를 누르면 이용권별로 갈 수 있는 곳이 지도에 나와요.</p>
      <div className="sgList">
        {PLACES.map((p, i) => (
          <button key={p.id} type="button" className="sgItem" style={{ animationDelay: `${i * 40}ms` }} onClick={() => onOpen(p.id)}>
            <span className="sgEmoji" aria-hidden="true">{p.emoji}</span>
            <span className="sgText"><b>{p.name}</b><small>{p.summary}</small></span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        ))}
      </div>
    </>
  );
}
