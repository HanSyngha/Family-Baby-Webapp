import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import OutingMap from '../components/outings/OutingMap';
import SgOverview from '../components/outings/SgOverview';
import { hasWebGL } from '../components/outings/map3d/webgl';
import { PLACES } from '../components/outings/places';
import { accessOf } from '../components/outings/access';
import type { Ticket, Venue, Zone } from '../components/outings/types';
import './Outings.css';

// 싱가폴 지도 3D — 항공뷰에서 대표 랜드마크를 보고, 누르면 정면뷰로 이동해 요금제별 입장 가능 구역을 빛나게 표시.
// Three.js 3D 캔버스는 별도 청크로 지연 로딩(메인 번들 영향 0), WebGL 미지원 기기는 2D SVG 지도로 자동 폴백.
const Singapore3DCanvas = lazy(() => import('../components/outings/map3d/Singapore3DCanvas'));

const STORE_KEY = 'outings:v1';

function todaySgt(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 기간이 끝난 행사 구역·표를 뺀다 */
function liveVenue(v: Venue, today: string): Venue {
  const zones = v.zones.filter(z => !z.until || z.until >= today);
  const ids = new Set(zones.map(z => z.id));
  const tickets = v.tickets
    .filter(t => !t.until || t.until >= today)
    .map(t => ({ ...t, covers: t.covers.filter(id => ids.has(id)) }));
  return { ...v, zones, tickets };
}

function loadChoice(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** 이 구역을 열어 주는 가장 싼 표(가격 글자의 첫 숫자 기준) */
function cheapestFor(zone: Zone, tickets: Ticket[]): Ticket | null {
  const num = (t: Ticket) => Number((t.price.match(/[\d.]+/) ?? ['9999'])[0]);
  return tickets.filter(t => t.covers.includes(zone.id)).sort((a, b) => num(a) - num(b))[0] ?? null;
}

function BackIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export default function Outings() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const id = params.get('v');
  const place = PLACES.find(p => p.id === id) ?? null;

  const [loaded, setLoaded] = useState<{ id: string; venue: Venue } | null>(null);
  const [failed, setFailed] = useState(false);
  const [webglOk, setWebglOk] = useState<boolean>(() => hasWebGL());

  const [choice, setChoice] = useState<Record<string, string>>(loadChoice);
  const [selId, setSelId] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const ticketRowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!place) return;
    let alive = true;
    setFailed(false);
    place.load().then(
      v => {
        if (alive) setLoaded({ id: place.id, venue: v });
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [place]);

  useEffect(() => {
    setSelId(null);
    window.scrollTo({ top: 0 });
  }, [id]);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(choice));
    } catch {
      /* 저장 못 해도 화면은 그대로 */
    }
  }, [choice]);

  const today = todaySgt();
  const activeVenue = useMemo(() => {
    if (!place || loaded?.id !== place.id) return null;
    return liveVenue(loaded.venue, today);
  }, [place, loaded, today]);

  const ticket = useMemo(() => {
    if (!activeVenue) return null;
    return (
      activeVenue.tickets.find(t => t.id === choice[activeVenue.id]) ??
      activeVenue.tickets.find(t => t.id === activeVenue.defaultTicketId) ??
      activeVenue.tickets[0] ??
      null
    );
  }, [activeVenue, choice]);

  // 고른 표 카드가 보이게
  useEffect(() => {
    if (!ticket) return;
    const el = ticketRowRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [ticket?.id, activeVenue?.id]);

  const openPlace = useCallback(
    (pid: string) => setParams({ v: pid }, { state: { fromOverview: true } }),
    [setParams],
  );

  const backToOverview = useCallback(() => {
    if ((location.state as { fromOverview?: boolean } | null)?.fromOverview) navigate(-1);
    else setParams({}, { replace: true });
  }, [location.state, navigate, setParams]);

  const pickTicket = useCallback(
    (tid: string) => {
      if (!activeVenue) return;
      setChoice(c => ({ ...c, [activeVenue.id]: tid }));
    },
    [activeVenue],
  );

  const pickZone = useCallback((zid: string) => {
    setSelId(zid);
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }, []);

  const handleWebGLFailed = useCallback(() => setWebglOk(false), []);

  // WebGL 미지원 기기: 기존 2D SVG 화면으로 깔끔히 폴백
  if (!webglOk) {
    if (!place) {
      return (
        <div className="oz">
          <header className="ozHeader">
            <Link to="/all" className="ozBack" aria-label="전체로 돌아가기"><BackIcon /></Link>
            <h1 className="ozTitle">싱가폴 지도</h1>
            <span className="ozAsOf">12/21 기준</span>
          </header>
          <div className="ozBody ozOverviewBody">
            <SgOverview onOpen={openPlace} />
          </div>
        </div>
      );
    }
    return (
      <div className="oz">
        <header className="ozHeader">
          <button type="button" className="ozBack" aria-label="싱가폴 지도로 돌아가기" onClick={backToOverview}><BackIcon /></button>
          <div className="ozTitleWrap">
            <button type="button" className="ozCrumb" onClick={backToOverview}>싱가폴 지도</button>
            <h1 className="ozTitle">{place.emoji} {place.name}</h1>
          </div>
        </header>
        {activeVenue && ticket ? (
          <VenueBodyFallback
            venue={activeVenue}
            ticket={ticket}
            selId={selId}
            detailRef={detailRef}
            ticketRowRef={ticketRowRef}
            onPickTicket={pickTicket}
            onPickZone={pickZone}
            onCloseDetail={() => setSelId(null)}
          />
        ) : (
          <div className="ozBody">
            <div className="ozMapCard ozLoading">
              {failed ? '지도를 불러오지 못했어요. 다시 열어 주세요.' : '지도를 불러오는 중…'}
            </div>
          </div>
        )}
      </div>
    );
  }

  // 3D 모드: 하나의 영속 3D 캔버스를 유지하며 항공뷰 <-> 정면뷰 부드럽게 전환
  const zones = activeVenue?.zones ?? [];
  const inZones = ticket ? zones.filter(z => accessOf(z, ticket) === 'in') : [];
  const freeZones = ticket ? zones.filter(z => accessOf(z, ticket) === 'free') : [];
  const outZones = ticket ? zones.filter(z => accessOf(z, ticket) === 'out') : [];
  const sel = zones.find(z => z.id === selId) ?? null;

  let lastGroup = '';

  return (
    <div className="oz">
      <header className="ozHeader">
        {place ? (
          <>
            <button type="button" className="ozBack" aria-label="싱가폴 지도로 돌아가기" onClick={backToOverview}>
              <BackIcon />
            </button>
            <div className="ozTitleWrap">
              <button type="button" className="ozCrumb" onClick={backToOverview}>싱가폴 지도</button>
              <h1 className="ozTitle">{place.emoji} {place.name}</h1>
            </div>
          </>
        ) : (
          <>
            <Link to="/all" className="ozBack" aria-label="전체로 돌아가기"><BackIcon /></Link>
            <h1 className="ozTitle">싱가폴 지도</h1>
            <span className="ozAsOf">12/21 기준</span>
          </>
        )}
      </header>

      <div className={`ozBody${!place ? ' ozOverviewBody' : ''}`}>
        <div className="ozMain">
          {place && activeVenue && ticket && (
            <div className="ozTickets" ref={ticketRowRef} aria-label="이용권 고르기">
              {activeVenue.tickets.map(t => {
                const startsGroup = !!t.group && t.group !== lastGroup;
                if (t.group) lastGroup = t.group;
                const on = t.id === ticket.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    className={`ozTicket${on ? ' on' : ''}${startsGroup ? ' groupStart' : ''}`}
                    style={{ '--oz-c': t.color } as CSSProperties}
                    onClick={() => pickTicket(t.id)}
                  >
                    {startsGroup && <span className="ozGroup">{t.group}</span>}
                    <span className="ozTicketName">{t.name}</span>
                    <span className="ozTicketPrice">{t.price}</span>
                    <span className="ozTicketSub">{t.priceNote && <b>{t.priceNote} · </b>}{t.sub}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="ozMapCard" data-no-tab-swipe>
            <Suspense
              fallback={
                <div className={`sg3dViewport sg3dSkeleton${place ? ' isPlace' : ' isOverview'}`}>
                  <span>3D 지도를 여는 중…</span>
                </div>
              }
            >
              <Singapore3DCanvas
                venue={place ? activeVenue : null}
                ticket={place ? ticket : null}
                selectedZoneId={selId}
                onOpenPlace={openPlace}
                onSelectZone={pickZone}
                onWebGLFailed={handleWebGLFailed}
              />
            </Suspense>

            {place && ticket ? (
              <div className="ozLegend" style={{ '--oz-c': ticket.color } as CSSProperties}>
                <span><i className="lgIn" />{ticket.id === 'free' ? '무료' : `${ticket.name} 입장 가능`}</span>
                {ticket.id !== 'free' && <span><i className="lgFree" />무료</span>}
                <span><i className="lgOut" />이 표로는 안 됨</span>
              </div>
            ) : !place ? (
              <div className="sgLegend">
                <span><i style={{ background: '#99D17B' }} />자연보호구역</span>
                <span><i style={{ background: '#67C0E3' }} />저수지</span>
                <span><i className="ln" style={{ background: '#D42E12' }} />MRT</span>
                <span><i className="ln" style={{ background: '#F4C965' }} />고속도로</span>
              </div>
            ) : null}
          </div>

          {place && failed && (
            <div className="ozCard ozLoading">지도를 불러오지 못했어요. 다시 열어 주세요.</div>
          )}

          {place && activeVenue && ticket && (
            <div ref={detailRef}>
              {sel ? (
                <ZoneDetail
                  zone={sel}
                  venue={activeVenue}
                  ticket={ticket}
                  onClose={() => setSelId(null)}
                  onPickTicket={pickTicket}
                />
              ) : (
                <p className="ozHint">건물이나 이름표를 누르면 입장 조건과 설명이 나와요.</p>
              )}
            </div>
          )}

          {!place && (
            <>
              <p className="ozHint">장소를 누르면 정면 3D 지도에서 이용권별 구역을 볼 수 있어요.</p>
              <div className="sgList">
                {PLACES.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    className="sgItem"
                    style={{ animationDelay: `${i * 40}ms` }}
                    onClick={() => openPlace(p.id)}
                  >
                    <span className="sgEmoji" aria-hidden="true">{p.emoji}</span>
                    <span className="sgText"><b>{p.name}</b><small>{p.summary}</small></span>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {place && activeVenue && ticket && (
          <VenueSideInfo
            venue={activeVenue}
            ticket={ticket}
            inZones={inZones}
            freeZones={freeZones}
            outZones={outZones}
            onPickTicket={pickTicket}
            onPickZone={pickZone}
          />
        )}
      </div>
    </div>
  );
}

function VenueSideInfo({
  venue,
  ticket,
  inZones,
  freeZones,
  outZones,
  onPickTicket,
  onPickZone,
}: {
  venue: Venue;
  ticket: Ticket;
  inZones: Zone[];
  freeZones: Zone[];
  outZones: Zone[];
  onPickTicket: (id: string) => void;
  onPickZone: (id: string) => void;
}) {
  const zones = venue.zones;
  return (
    <div className="ozSide">
      <section className="ozCard" style={{ '--oz-c': ticket.color } as CSSProperties}>
        <h2 className="ozCardTitle"><span className="ozDot" />{ticket.name} <b>{ticket.price}</b></h2>
        {inZones.length > 0 && (
          <div className="ozRow">
            <span className="ozRowLabel">들어가는 곳</span>
            <div className="ozChips">
              {inZones.map(z => (
                <button key={z.id} type="button" className="ozChip in" onClick={() => onPickZone(z.id)}>
                  {z.emoji} {z.name}{ticket.zoneNotes?.[z.id] && <small> · {ticket.zoneNotes[z.id]}</small>}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="ozRow">
          <span className="ozRowLabel">무료로 늘</span>
          <div className="ozChips">
            {freeZones.map(z => (
              <button key={z.id} type="button" className="ozChip free" onClick={() => onPickZone(z.id)}>
                {z.emoji} {z.name}
              </button>
            ))}
          </div>
        </div>
        {outZones.length > 0 && (
          <div className="ozRow">
            <span className="ozRowLabel">안 되는 곳</span>
            <div className="ozChips">
              {outZones.map(z => {
                const c = cheapestFor(z, venue.tickets);
                return (
                  <button key={z.id} type="button" className="ozChip out" onClick={() => onPickZone(z.id)}>
                    🔒 {z.name}{c && <small> · {c.covers.length === 1 ? `따로 ${c.price}` : `${c.name} ${c.price}`}</small>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {ticket.notes && ticket.notes.length > 0 && (
          <ul className="ozNotes">{ticket.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        )}
      </section>

      <section className="ozCard">
        <h2 className="ozCardTitle">한눈에 비교</h2>
        <div className="ozTableWrap">
          <table className="ozTable">
            <thead>
              <tr>
                <th className="ozTh0">구역</th>
                {venue.tickets.map(t => (
                  <th key={t.id} className={t.id === ticket.id ? 'cur' : undefined} style={{ '--oz-c': t.color } as CSSProperties}>
                    <button type="button" onClick={() => onPickTicket(t.id)}>
                      <span>{t.short}</span><small>{t.price.replace('S$', '')}</small>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {zones.map(z => (
                <tr key={z.id}>
                  <th className="ozTh0">
                    <button type="button" onClick={() => onPickZone(z.id)}>
                      {z.emoji} {z.short.replace('\n', ' ')}
                    </button>
                  </th>
                  {venue.tickets.map(t => {
                    const a = accessOf(z, t);
                    return (
                      <td key={t.id} className={`${a}${t.id === ticket.id ? ' cur' : ''}`} style={{ '--oz-c': t.color } as CSSProperties}>
                        {a === 'in' ? <span className="ozYes" aria-label="됨">✓</span> : a === 'free' ? <span className="ozFree">무료</span> : <span className="ozNo" aria-label="안 됨">–</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ozCard ozFacts">
        <ul>{venue.facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
        <p className="ozSources">
          공식 자료: {venue.sources.map((s, i) => (
            <span key={s.url}>{i > 0 && ' · '}<a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></span>
          ))}
        </p>
        <p className="ozSmall">가격·운영은 바뀔 수 있어요.</p>
      </section>
    </div>
  );
}

function VenueBodyFallback({
  venue,
  ticket,
  selId,
  detailRef,
  ticketRowRef,
  onPickTicket,
  onPickZone,
  onCloseDetail,
}: {
  venue: Venue;
  ticket: Ticket;
  selId: string | null;
  detailRef: React.RefObject<HTMLDivElement | null>;
  ticketRowRef: React.RefObject<HTMLDivElement | null>;
  onPickTicket: (id: string) => void;
  onPickZone: (id: string) => void;
  onCloseDetail: () => void;
}) {
  const zones = venue.zones;
  const inZones = zones.filter(z => accessOf(z, ticket) === 'in');
  const freeZones = zones.filter(z => accessOf(z, ticket) === 'free');
  const outZones = zones.filter(z => accessOf(z, ticket) === 'out');
  const sel = zones.find(z => z.id === selId) ?? null;
  let lastGroup = '';

  return (
    <div className="ozBody">
      <div className="ozMain">
        <div className="ozTickets" ref={ticketRowRef} aria-label="이용권 고르기">
          {venue.tickets.map(t => {
            const startsGroup = !!t.group && t.group !== lastGroup;
            if (t.group) lastGroup = t.group;
            const on = t.id === ticket.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                className={`ozTicket${on ? ' on' : ''}${startsGroup ? ' groupStart' : ''}`}
                style={{ '--oz-c': t.color } as CSSProperties}
                onClick={() => onPickTicket(t.id)}
              >
                {startsGroup && <span className="ozGroup">{t.group}</span>}
                <span className="ozTicketName">{t.name}</span>
                <span className="ozTicketPrice">{t.price}</span>
                <span className="ozTicketSub">{t.priceNote && <b>{t.priceNote} · </b>}{t.sub}</span>
              </button>
            );
          })}
        </div>

        <div className="ozMapCard" data-no-tab-swipe>
          <OutingMap venue={venue} ticket={ticket} selectedId={selId} onSelect={onPickZone} />
          <div className="ozLegend" style={{ '--oz-c': ticket.color } as CSSProperties}>
            <span><i className="lgIn" />{ticket.id === 'free' ? '무료' : `${ticket.name} 입장 가능`}</span>
            {ticket.id !== 'free' && <span><i className="lgFree" />무료</span>}
            <span><i className="lgOut" />이 표로는 안 됨</span>
          </div>
        </div>

        <div ref={detailRef}>
          {sel ? (
            <ZoneDetail zone={sel} venue={venue} ticket={ticket} onClose={onCloseDetail} onPickTicket={onPickTicket} />
          ) : (
            <p className="ozHint">지도에서 구역을 누르면 어떤 표로 들어가는지 나와요.</p>
          )}
        </div>
      </div>

      <VenueSideInfo
        venue={venue}
        ticket={ticket}
        inZones={inZones}
        freeZones={freeZones}
        outZones={outZones}
        onPickTicket={onPickTicket}
        onPickZone={onPickZone}
      />
    </div>
  );
}

function ZoneDetail({
  zone,
  venue,
  ticket,
  onClose,
  onPickTicket,
}: {
  zone: Zone;
  venue: Venue;
  ticket: Ticket;
  onClose: () => void;
  onPickTicket: (id: string) => void;
}) {
  const a = accessOf(zone, ticket);
  return (
    <section className="ozCard ozDetail" style={{ '--oz-c': ticket.color } as CSSProperties}>
      <div className="ozDetailHead">
        <h2 className="ozCardTitle">{zone.emoji} {zone.name}</h2>
        <button type="button" className="ozClose" onClick={onClose} aria-label="닫기">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <span className={`ozBadge ${a}`}>{a === 'in' ? `${ticket.name} ✓` : a === 'free' ? '무료' : `🔒 ${ticket.name} — 이 표로는 안 됨`}</span>
      <p className="ozDesc">{zone.desc}</p>
      {ticket.zoneNotes?.[zone.id] && <p className="ozDesc"><b>{ticket.name}:</b> {ticket.zoneNotes[zone.id]}</p>}
      {zone.notes && <ul className="ozNotes">{zone.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {!zone.free && (
        <div className="ozChips ozByTicket">
          {venue.tickets.filter(t => t.id !== 'free').map(t => {
            const ok = t.covers.includes(zone.id);
            return (
              <button
                key={t.id}
                type="button"
                className={`ozChip ${ok ? 'in' : 'out'}${t.id === ticket.id ? ' cur' : ''}`}
                style={{ '--oz-c': t.color } as CSSProperties}
                onClick={() => onPickTicket(t.id)}
              >
                {ok ? '✓' : '–'} {t.name}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
