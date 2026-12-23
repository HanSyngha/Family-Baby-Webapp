import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Timeline as TimelineData, type TimelineItem } from '../api';
import { markGalleryReturn } from '../lib/galleryReturn';
import './Timeline.css';

const StoryMap = lazy(() => import('../components/storymap/StoryMap'));

// 타임라인: 처음부터 지금까지를 위아래로 훑는다. 해 → 달 → 큰 일(사건·하루 이야기·많이 찍은 날).
// 날이나 달을 누르면 갤러리가 그 날짜에서 열린다(개인공간에만 있는 날은 개인 탭으로).

const DOW = '일월화수목금토';
const dayLabel = (d: string) => {
  const dt = new Date(`${d}T12:00:00`);
  return `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일 (${DOW[dt.getDay()]})`;
};
const rangeLabel = (it: TimelineItem) =>
  it.endDate ? `${Number(it.date.slice(5, 7))}월 ${Number(it.date.slice(8, 10))}일 – ${Number(it.endDate.slice(5, 7))}월 ${Number(it.endDate.slice(8, 10))}일` : dayLabel(it.date);
const KIND: Record<TimelineItem['kind'], string> = { milestone: '기념일', trip: '여행', event: '사건', story: '하루 이야기', busy: '많이 찍은 날' };
type Scope = 'shared' | 'private';
type ViewMode = 'list' | 'map';
const SCOPE_KEY = 'timelineScope';

export default function Timeline() {
  const navigate = useNavigate();
  const [data, setData] = useState<TimelineData | null>(null);
  const [error, setError] = useState(false);
  const [year, setYear] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('list');
  const bodyRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);

  // 공간별 타임라인: 우리(가족 공유공간 — 둘이 만난 뒤의 이야기) / 나(개인공간 — 내 기록 전부)
  const [scope, setScope] = useState<Scope>(() => (sessionStorage.getItem(SCOPE_KEY) === 'private' ? 'private' : 'shared'));
  const showMap = scope === 'shared' && view === 'map';
  const load = () => { setError(false); setData(null); let alive = true; api.getTimeline(scope).then(d => { if (alive) setData(d); }).catch(() => { if (alive) setError(true); }); return () => { alive = false; }; };
  useEffect(() => { try { sessionStorage.setItem(SCOPE_KEY, scope); } catch { /* 무시 */ } bodyRef.current?.scrollTo({ top: 0 }); return load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [scope]);

  // 지금 보고 있는 해를 위쪽 줄에 표시
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !data) return;
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) setYear((e.target as HTMLElement).dataset.year || null);
    }, { root: body, rootMargin: '-10% 0px -80% 0px' });
    body.querySelectorAll<HTMLElement>('[data-year]').forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [data]);
  useEffect(() => {
    chipsRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [year]);

  const back = () => { if (window.history.length > 1) navigate(-1); else navigate('/home'); };
  const open = (date: string, scope: 'shared' | 'private') => { markGalleryReturn(date, scope); navigate('/gallery'); };
  const jumpYear = (y: string) => bodyRef.current?.querySelector(`[data-year="${y}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className={`tl-page ${showMap ? 'tl-page-map' : ''}`}>
      {!showMap && (
        <>
          <header className="tl-head">
            <button type="button" className="tl-iconBtn" onClick={back} aria-label="뒤로">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <div className="tl-title">
              <strong>타임라인</strong>
              <span>{data ? (data.first ? `${data.first.slice(0, 4)}년부터 지금까지 · ${data.total.toLocaleString()}장` : '아직 사진이 없어요') : error ? '불러오지 못했어요' : '불러오는 중…'}</span>
            </div>
          </header>

          <div className="tl-topControls">
            <div className="tl-scope" role="tablist" aria-label="어느 공간의 타임라인을 볼지">
              <button type="button" role="tab" aria-selected={scope === 'shared'} className={`tl-scopeBtn ${scope === 'shared' ? 'tl-scopeOn' : ''}`} onClick={() => setScope('shared')}>우리 이야기</button>
              <button type="button" role="tab" aria-selected={scope === 'private'} className={`tl-scopeBtn ${scope === 'private' ? 'tl-scopeOn' : ''}`} onClick={() => setScope('private')}>내 기록</button>
            </div>

            {scope === 'shared' && (
              <div className="tl-viewSwitch" role="tablist" aria-label="우리 이야기 보기 방식">
                <button type="button" role="tab" aria-selected={view === 'list'} className={`tl-viewBtn ${view === 'list' ? 'tl-viewOn' : ''}`} onClick={() => setView('list')}>
                  목록
                </button>
                <button type="button" role="tab" aria-selected={view === 'map'} className={`tl-viewBtn ${view === 'map' ? 'tl-viewOn' : ''}`} onClick={() => setView('map')}>
                  지도
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {showMap ? (
        <div className="tl-mapPane tl-mapPane-full">
          <Suspense
            fallback={(
              <div className="tl-mapLoading" role="status">
                <span>이야기 지도를 불러오는 중이에요…</span>
              </div>
            )}
          >
            <StoryMap mode="story" onBack={back} onSwitchToList={() => setView('list')} />
          </Suspense>
        </div>
      ) : (
        <>
          {data && data.years.length > 1 && (
            <div className="tl-years" ref={chipsRef} role="navigation" aria-label="연도로 이동">
              {data.years.map(y => (
                <button key={y.year} type="button" className={`tl-yearChip ${year === y.year ? 'tl-yearChipOn' : ''}`} aria-current={year === y.year} onClick={() => jumpYear(y.year)}>{y.year}</button>
              ))}
            </div>
          )}

          <div className="tl-body" ref={bodyRef}>
            {!data && !error && (
              <div className="tl-skeleton" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <div key={i} className="tl-skelCard" />)}</div>
            )}
            {error && (
              <div className="tl-empty">
                <p>타임라인을 불러오지 못했어요</p>
                <button type="button" className="tl-retry" onClick={load}>다시 시도</button>
              </div>
            )}
            {data && data.years.length === 0 && <div className="tl-empty"><p>{scope === 'shared' ? '공유한 사진이 여기에 우리 이야기로 쌓여요' : '사진을 올리면 여기에 지나온 날들이 쌓여요'}</p></div>}

            {data?.years.map(y => (
              <section key={y.year} className="tl-year" data-year={y.year}>
                <h2 className="tl-yearHead"><b>{y.year}</b><span>{y.total.toLocaleString()}장</span></h2>
                <div className="tl-months">
                  {y.months.map(m => (
                    <div key={m.ym} className="tl-month">
                      <button type="button" className="tl-monthHead" onClick={() => open(`${m.ym}-31`, m.scope)} aria-label={`${y.year}년 ${Number(m.ym.slice(5))}월 앨범 열기`}>
                        <i className="tl-dot" aria-hidden="true" />
                        <b>{Number(m.ym.slice(5))}월</b>
                        <span>{m.total.toLocaleString()}장</span>
                        <em aria-hidden="true">›</em>
                      </button>
                      {m.items.length > 0 && (
                        <div className="tl-items">
                          {m.items.map(it => (
                            <button key={`${it.kind}-${it.tripId ?? it.date}`} type="button" className={`tl-item tl-item-${it.kind}`} onClick={() => (it.tripId ? navigate(`/travel/${it.tripId}`) : open(it.endDate ?? it.date, it.scope))}>
                              <span className="tl-cover">
                                {it.cover ? <img src={api.thumbUrl(it.cover.id, it.cover.v)} alt="" loading="lazy" draggable={false} /> : <span className="tl-coverEmpty" aria-hidden="true">{it.kind === 'milestone' ? '♥' : '✎'}</span>}
                              </span>
                              <span className="tl-text">
                                <span className="tl-kind">{KIND[it.kind]}{it.place ? ` · ${it.place}` : ''}</span>
                                <span className="tl-name">{it.title ?? `사진 ${it.count.toLocaleString()}장 찍은 날`}</span>
                                <span className="tl-date">{it.kind === 'milestone' ? `${it.date.slice(0, 4)}년 ` : ''}{rangeLabel(it)}{it.title && it.count > 0 ? ` · ${it.count.toLocaleString()}장` : ''}</span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
