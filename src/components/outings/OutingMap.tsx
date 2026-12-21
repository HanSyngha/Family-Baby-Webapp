import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { declutter } from './declutter';
import type { Ticket, Venue, Zone, ZoneShape } from './types';
import { accessOf, type Access } from './access';

interface Props {
  venue: Venue;
  ticket: Ticket;
  selectedId: string | null;
  onSelect: (zoneId: string) => void;
}

const FREE_FILL = '#5DBB63';
const FREE_STROKE = '#3E9B45';
const OUT_STROKE = '#8F877B';
const MAX_SCALE = 5;

function shapeCenter(s: ZoneShape): { x: number; y: number } {
  if (s.kind === 'ellipse' || s.kind === 'circle') return { x: s.cx, y: s.cy };
  const nums = (s.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  let x = 0, y = 0, n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) { x += nums[i]; y += nums[i + 1]; n++; }
  return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
}

function ZoneShapeEl({ zone, access, color, selected, u, zs, onSelect }: {
  zone: Zone; access: Access; color: string; selected: boolean; u: number; zs: number; onSelect: () => void;
}) {
  const s = zone.shape!;
  const cls = `ozShape oz-${access}${selected ? ' ozSel' : ''}${zone.evening ? ' ozEvening' : ''}`;
  if (s.kind === 'stroke') {
    const c = access === 'in' ? color : access === 'free' ? FREE_STROKE : OUT_STROKE;
    return (
      <g className={cls} onClick={onSelect}>
        <path d={s.d} fill="none" stroke="transparent" strokeWidth={s.width * 4} strokeLinecap="round" />
        <path d={s.d} fill="none" stroke="#FFFFFF" strokeWidth={s.width + 3 * u} strokeLinecap="round" strokeLinejoin="round" />
        <path d={s.d} fill="none" stroke={c} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round"
          strokeDasharray={access === 'out' ? `${4 * u} ${4 * u}` : undefined} />
      </g>
    );
  }
  let fill: string, fillOpacity: number, stroke: string, strokeWidth: number, dash: string | undefined;
  if (access === 'in') { fill = color; fillOpacity = 0.45; stroke = color; strokeWidth = selected ? 3.4 : 2.4; dash = undefined; }
  else if (access === 'free') { fill = FREE_FILL; fillOpacity = 0.26; stroke = FREE_STROKE; strokeWidth = selected ? 3 : 1.7; dash = undefined; }
  else if (zone.evening) { fill = '#000000'; fillOpacity = 0; stroke = '#B0566E'; strokeWidth = selected ? 2.6 : 1.6; dash = '5 4'; }
  else { fill = 'url(#oz-hatch)'; fillOpacity = 1; stroke = OUT_STROKE; strokeWidth = selected ? 2.6 : 1.5; dash = '5 4'; }
  // 확대해도 테두리는 화면에서 같은 굵기로
  strokeWidth /= zs;
  const geom = (props: Record<string, unknown>) => (
    s.kind === 'ellipse' ? <ellipse cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} transform={s.rot ? `rotate(${s.rot} ${s.cx} ${s.cy})` : undefined} {...props} />
      : s.kind === 'circle' ? <circle cx={s.cx} cy={s.cy} r={s.r} {...props} />
        : <path d={s.d} fillRule="evenodd" {...props} />
  );
  return (
    <g className={cls} onClick={onSelect} style={{ '--oz-c': color } as CSSProperties}>
      {access === 'in' && geom({ fill: 'none', stroke: '#FFFFFF', strokeWidth: strokeWidth + 3 / zs, vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' })}
      {geom({ className: 'ozFill', fill, fillOpacity, stroke, strokeWidth, strokeDasharray: dash, vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' })}
    </g>
  );
}

interface View { s: number; x: number; y: number }

export default function OutingMap({ venue, ticket, selectedId, onSelect }: Props) {
  const [vx, vy, vw, vh] = venue.viewBox;
  const u = venue.unit ?? 1;
  const vpRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [anim, setAnim] = useState(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<null | { mode: 'pan' | 'pinch'; sx: number; sy: number; v0: View; d0: number; moved: boolean }>(null);
  const suppressClick = useRef(false);

  useEffect(() => { setView({ s: 1, x: 0, y: 0 }); }, [venue.id]);

  const clamp = useCallback((v: View): View => {
    const el = vpRef.current;
    const s = Math.min(MAX_SCALE, Math.max(1, v.s));
    if (!el) return { s, x: 0, y: 0 };
    const W = el.clientWidth, H = el.clientHeight;
    return { s, x: Math.min(0, Math.max(W - W * s, v.x)), y: Math.min(0, Math.max(H - H * s, v.y)) };
  }, []);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number, animate = true) => {
    const el = vpRef.current;
    if (!el) return;
    const px = cx ?? el.clientWidth / 2, py = cy ?? el.clientHeight / 2;
    setAnim(animate);
    setView(v => {
      const s2 = Math.min(MAX_SCALE, Math.max(1, v.s * factor));
      const k = s2 / v.s;
      return clamp({ s: s2, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
    });
  }, [clamp]);

  const rel = (e: { clientX: number; clientY: number }) => {
    const r = vpRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.ozCtrl')) return;
    pts.current.set(e.pointerId, rel(e));
    const v0 = viewRef.current;
    if (pts.current.size === 1) {
      gesture.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, v0, d0: 0, moved: false };
    } else if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      gesture.current = { mode: 'pinch', sx: (a.x + b.x) / 2, sy: (a.y + b.y) / 2, v0, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, moved: true };
    }
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!pts.current.has(e.pointerId) || !gesture.current || !vpRef.current) return;
      pts.current.set(e.pointerId, rel(e));
      const g = gesture.current;
      if (g.mode === 'pinch' && pts.current.size >= 2) {
        const [a, b] = [...pts.current.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s2 = Math.min(MAX_SCALE, Math.max(1, g.v0.s * Math.hypot(a.x - b.x, a.y - b.y) / g.d0));
        const cx = (g.sx - g.v0.x) / g.v0.s, cy = (g.sy - g.v0.y) / g.v0.s;
        setAnim(false);
        setView(clamp({ s: s2, x: mid.x - cx * s2, y: mid.y - cy * s2 }));
        e.preventDefault();
      } else if (g.mode === 'pan') {
        const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
        if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
        if (g.v0.s > 1 && g.moved) {
          setAnim(false);
          setView(clamp({ s: g.v0.s, x: g.v0.x + dx, y: g.v0.y + dy }));
        }
      }
    };
    const up = (e: PointerEvent) => {
      if (!pts.current.has(e.pointerId)) return;
      pts.current.delete(e.pointerId);
      const g = gesture.current;
      if (g?.moved) suppressClick.current = true;
      if (pts.current.size === 1 && g?.mode === 'pinch') {
        const [p] = [...pts.current.values()];
        const r = vpRef.current!.getBoundingClientRect();
        gesture.current = { mode: 'pan', sx: p.x + r.left, sy: p.y + r.top, v0: viewRef.current, d0: 0, moved: true };
      } else if (pts.current.size === 0) {
        gesture.current = null;
        setTimeout(() => { suppressClick.current = false; }, 50);
      }
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [clamp]);

  // PC: ctrl+휠(트랙패드 오므리기) 또는 이미 확대한 상태의 휠로 확대·축소
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && viewRef.current.s <= 1) return;
      e.preventDefault();
      const p = rel(e);
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), p.x, p.y, false);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  // 가장자리 가까운 이름표는 안쪽으로 붙인다(잘리지 않게)
  const pct = (x: number, y: number): CSSProperties => {
    const l = Math.min(98, Math.max(2, ((x - vx) / vw) * 100));
    return {
      left: `${l}%`,
      top: `${Math.min(97, Math.max(3, ((y - vy) / vh) * 100))}%`,
      '--ax': l < 16 ? '-8%' : l > 80 ? '-96%' : '-50%',
    } as CSSProperties;
  };
  // 이름표 겹침 정리 — 1배일 때 재고, 확대하면 그 비킴을 그대로 줄여 쓴다
  const [vpW, setVpW] = useState(0);
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVpW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (vpRef.current && viewRef.current.s <= 1.01) declutter(vpRef.current, '.ozLabel, .ozPoi');
  }, [venue.id, ticket.id, vpW]);
  const onMap = venue.zones.filter(z => z.shape && !z.offMap);
  const ordered = [...onMap.filter(z => z.under), ...onMap.filter(z => !z.under)];
  const zoomed = view.s > 1.01;

  return (
    <div
      ref={vpRef}
      className={`ozMap${zoomed ? ' zoomed' : ''}`}
      style={{ aspectRatio: `${vw} / ${vh}`, '--oz-ar': `${vw / vh}` } as CSSProperties}
      onPointerDown={onPointerDown}
      onClickCapture={e => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); suppressClick.current = false; } }}
    >
      <div
        className={`ozCanvas${anim ? ' anim' : ''}`}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`, '--inv': `${1 / view.s}` } as CSSProperties}
      >
        <svg viewBox={venue.viewBox.join(' ')} className="ozSvg" role="img" aria-label={`${venue.name} 지도`}>
          <defs>
            <pattern id="oz-hatch" width={10 * u} height={10 * u} patternUnits="userSpaceOnUse" patternTransform={`rotate(45) scale(${1 / view.s})`}>
              <rect width={10 * u} height={10 * u} fill="#8F877B" fillOpacity="0.2" />
              <rect width={3 * u} height={10 * u} fill="#6F675C" fillOpacity="0.32" />
            </pattern>
          </defs>
          <g onClick={venue.baseZoneId ? () => onSelect(venue.baseZoneId!) : undefined}>{venue.base}</g>
          {ordered.map(z => {
            const a = accessOf(z, ticket);
            return (
              <g key={`${z.id}-${ticket.id}`} className={a === 'in' ? 'ozPop' : undefined}>
                <ZoneShapeEl zone={z} access={a} color={ticket.color} selected={selectedId === z.id} u={u} zs={view.s} onSelect={() => onSelect(z.id)} />
              </g>
            );
          })}
          {venue.decor && <g className="ozDecor">{venue.decor}</g>}
        </svg>
        {zoomed && view.s >= 1.7 && venue.minorLabels?.map((l, i) => (
          <span key={i} className="ozMini" style={pct(l.x, l.y)}>{l.t}</span>
        ))}
        {venue.pois.map((p, i) => (
          <span key={i} className={`ozPoi ozPoi-${p.kind}${p.minorLabel ? ' ozMinor' : ''}`} style={pct(p.x, p.y)}>
            {p.kind === 'mrt' && <b className="ozPoiMark ozMrt">MRT</b>}
            {p.kind === 'parking' && <b className="ozPoiMark ozP">P</b>}
            {p.kind === 'bus' && <b className="ozPoiMark ozBus">🚌</b>}
            {p.kind === 'food' && <b className="ozPoiMark ozFood">🍢</b>}
            {p.label && <span className="ozPoiText">{p.label}</span>}
          </span>
        ))}
        {onMap.map(z => {
          const a = accessOf(z, ticket);
          const at = z.label ?? shapeCenter(z.shape!);
          return (
            <button
              key={z.id}
              type="button"
              className={`ozLabel oz-${a}${selectedId === z.id ? ' ozSel' : ''}${z.minorLabel ? ' ozMinor' : ''}`}
              style={{ ...pct(at.x, at.y), '--oz-c': ticket.color } as CSSProperties}
              onClick={() => onSelect(z.id)}
              aria-label={`${z.name} — ${a === 'in' ? '이 표로 입장' : a === 'free' ? '무료' : '이 표로는 안 됨'}`}
            >
              <span aria-hidden="true">{a === 'out' ? (z.evening ? '🌙' : '🔒') : z.emoji}</span>
              {z.short}
            </button>
          );
        })}
      </div>

      {venue.rot !== undefined && (
        <span className="ozCompass" aria-label="북쪽" style={{ transform: `rotate(${venue.rot}deg)` }}>
          <svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 2l5 14-5-3-5 3z" fill="#D7263D" /><path d="M12 22l-5-14 5 3 5-3z" fill="#C8BFB2" /></svg>
          <b>N</b>
        </span>
      )}
      <div className="ozCtrl">
        <button type="button" onClick={() => zoomAt(1.6)} aria-label="확대" disabled={view.s >= MAX_SCALE - 0.01}>+</button>
        {zoomed && <button type="button" onClick={() => zoomAt(1 / 1.6)} aria-label="축소">−</button>}
        {zoomed && <button type="button" className="ozReset" onClick={() => { setAnim(true); setView({ s: 1, x: 0, y: 0 }); }} aria-label="전체 보기">전체</button>}
      </div>
      {!zoomed && <span className="ozZoomHint">두 손가락으로 벌리거나 ＋를 눌러 크게</span>}
      {venue.credit && <span className="ozCredit">{venue.credit}</span>}
    </div>
  );
}
