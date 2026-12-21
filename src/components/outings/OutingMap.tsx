import type { CSSProperties } from 'react';
import type { Ticket, Venue, Zone, ZoneShape } from './types';
import { accessOf, type Access } from './access';

interface Props {
  venue: Venue;
  ticket: Ticket;
  selectedId: string | null;
  onSelect: (zoneId: string) => void;
}

const FREE_FILL = '#8CCB78';
const FREE_STROKE = '#4E9A3E';
const OUT_FILL = '#DCD6CD';
const OUT_STROKE = '#ADA498';

function shapeCenter(s: ZoneShape): { x: number; y: number } {
  if (s.kind === 'ellipse' || s.kind === 'circle') return { x: s.cx, y: s.cy };
  // path·stroke는 숫자쌍 평균(대충의 중심)
  const nums = (s.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  let x = 0, y = 0, n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) { x += nums[i]; y += nums[i + 1]; n++; }
  return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
}

function ZoneShapeEl({ zone, access, color, selected, onSelect }: {
  zone: Zone; access: Access; color: string; selected: boolean; onSelect: () => void;
}) {
  const s = zone.shape!;
  const fill = access === 'in' ? color : access === 'free' ? FREE_FILL : OUT_FILL;
  const stroke = access === 'in' ? '#FFFFFF' : access === 'free' ? FREE_STROKE : OUT_STROKE;
  const common = {
    className: `ozShape oz-${access}${selected ? ' ozSel' : ''}`,
    onClick: onSelect,
    style: { '--oz-c': color } as CSSProperties,
  };
  if (s.kind === 'stroke') {
    return (
      <g {...common}>
        {/* 누르기 쉽게 투명한 넓은 선을 깐다 */}
        <path d={s.d} fill="none" stroke="transparent" strokeWidth={s.width + 18} strokeLinecap="round" />
        <path d={s.d} fill="none" stroke="#FFFFFF" strokeWidth={s.width + 4} strokeLinecap="round" />
        <path d={s.d} fill="none" stroke={fill} strokeWidth={s.width} strokeLinecap="round"
          strokeDasharray={access === 'out' ? '5 4' : undefined} />
      </g>
    );
  }
  const props = {
    fill, stroke,
    strokeWidth: selected ? 4 : access === 'in' ? 2.5 : 1.6,
    strokeDasharray: access === 'out' ? '5 4' : undefined,
  };
  return (
    <g {...common}>
      {s.kind === 'ellipse' && (
        <ellipse cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} transform={s.rot ? `rotate(${s.rot} ${s.cx} ${s.cy})` : undefined} {...props} />
      )}
      {s.kind === 'circle' && <circle cx={s.cx} cy={s.cy} r={s.r} {...props} />}
      {s.kind === 'path' && <path d={s.d} {...props} />}
    </g>
  );
}

export default function OutingMap({ venue, ticket, selectedId, onSelect }: Props) {
  const [vx, vy, vw, vh] = venue.viewBox;
  const pct = (x: number, y: number): CSSProperties => ({
    left: `${((x - vx) / vw) * 100}%`,
    top: `${((y - vy) / vh) * 100}%`,
  });
  return (
    <div className="ozMap" style={{ aspectRatio: `${vw} / ${vh}` }}>
      <svg viewBox={venue.viewBox.join(' ')} className="ozSvg" role="img" aria-label={`${venue.name} 지도`}>
        <g onClick={venue.baseZoneId ? () => onSelect(venue.baseZoneId!) : undefined}>{venue.base}</g>
        {[...venue.zones.filter(z => z.under), ...venue.zones.filter(z => !z.under)].filter(z => z.shape && !z.offMap).map(z => {
          const a = accessOf(z, ticket);
          return (
            <g key={`${z.id}-${ticket.id}`} className={a === 'in' ? 'ozPop' : undefined}>
              <ZoneShapeEl zone={z} access={a} color={ticket.color} selected={selectedId === z.id} onSelect={() => onSelect(z.id)} />
            </g>
          );
        })}
        {venue.decor && <g className="ozDecor">{venue.decor}</g>}
      </svg>
      {venue.pois.map((p, i) => (
        <span key={i} className={`ozPoi ozPoi-${p.kind}${p.minorLabel ? ' ozMinor' : ''}`} style={pct(p.x, p.y)}>
          {p.kind === 'mrt' && <b className="ozPoiMark ozMrt">MRT</b>}
          {p.kind === 'parking' && <b className="ozPoiMark ozP">P</b>}
                    {p.kind === 'food' && <b className="ozPoiMark ozFood">🍢</b>}
          {p.label && <span className="ozPoiText">{p.label}</span>}
        </span>
      ))}
      {venue.zones.filter(z => z.shape && !z.offMap).map(z => {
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
            <span aria-hidden="true">{a === 'out' ? '🔒' : z.emoji}</span>
            {z.short}
          </button>
        );
      })}
    </div>
  );
}
