import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, type MovesDay, type MoveStop } from '../api';
import MovesMap, { whoClass } from '../components/moves/MovesMap';
import './Moves.css';

// 오늘의 이동: 그날 찍은 사진·영상의 위치를 시간순으로 이어 보여 준다(가족앱 전용).

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const wd = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}월 ${d}일 ${wd}요일`;
}
const hm = (at: string) => at.slice(11, 16);
function timeRange(s: MoveStop): string {
  const a = hm(s.from), b = hm(s.to);
  return a === b ? a : `${a} – ${b}`;
}

export default function Moves() {
  const params = useParams<{ date: string }>();
  const navigate = useNavigate();
  const date = params.date && DATE_RE.test(params.date) ? params.date : todayKey();
  const [day, setDay] = useState<MovesDay | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [now, setNow] = useState<number | null>(null);   // 지도가 지금 비추는 곳(따라가기)
  const [who, setWho] = useState<number | null>(null);   // 한 사람의 경로만 보기(null = 모두)
  const [open, setOpen] = useState<{ id: number; type: string; v: string } | null>(null);
  const rowRefs = useRef<(HTMLLIElement | null)[]>([]);

  const load = useCallback(() => {
    let alive = true;
    setDay(null); setError(false); setSelected(null); setWho(null);
    api.getMoves(date).then(d => { if (alive) setDay(d); }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [date]);
  useEffect(() => load(), [load]);

  useEffect(() => {
    if (selected != null) rowRefs.current[selected]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const go = (d: string | null) => { if (d) navigate(`/moves/${d}`, { replace: true }); };
  const back = () => { if (window.history.length > 1) navigate(-1); else navigate('/gallery'); };
  const isToday = date === todayKey();
  const people = useMemo(() => day?.people ?? [], [day]);
  const peopleIds = useMemo(() => people.map(p => p.id), [people]);
  const stops = useMemo(() => (day?.stops ?? []).filter(s => who == null || s.by.includes(who)), [day, who]);
  const whoName = (by: number[]) => (by.length > 1 ? '함께' : people.find(p => p.id === by[0])?.name ?? '');
  const missing = day ? day.total - day.located : 0;

  return (
    <div className="mv-page">
      <header className="mv-head">
        <button type="button" className="mv-iconBtn" onClick={back} aria-label="뒤로">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="mv-title">
          <strong>{isToday ? '오늘의 이동' : '그날의 이동'}</strong>
          <span>{dateLabel(date)}</span>
        </div>
        <div className="mv-nav">
          <button type="button" className="mv-iconBtn" onClick={() => go(day?.prevDate ?? null)} disabled={!day?.prevDate} aria-label="이전 날">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <button type="button" className="mv-iconBtn" onClick={() => go(day?.nextDate ?? null)} disabled={!day?.nextDate} aria-label="다음 날">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6" /></svg>
          </button>
        </div>
      </header>

      <div className="mv-body">
        <div className="mv-mapWrap">
          {day ? <MovesMap stops={stops} selected={selected} onSelect={setSelected} onStep={setNow} people={peopleIds} /> : <div className={`mv-map mv-mapSkeleton ${error ? 'mv-mapError' : ''}`} />}
        </div>

        <div className="mv-side">
          {error && (
            <div className="mv-state">
              <p>이동 기록을 불러오지 못했어요</p>
              <button type="button" className="mv-retry" onClick={load}>다시 시도</button>
            </div>
          )}
          {!error && !day && <div className="mv-state"><p>지도를 펼치는 중…</p></div>}
          {day && day.stops.length === 0 && (
            <div className="mv-state">
              <div className="mv-emptyArt" aria-hidden="true">🗺️</div>
              <p>{day.total > 0 ? '이 날 사진에는 위치가 없어요' : '이 날은 사진이 없어요'}</p>
              {day.total > 0 && <span>갤러리에서 사진을 열고 📍 장소 추가를 누르면 여기에 나타나요.</span>}
              {day.prevDate && <button type="button" className="mv-retry" onClick={() => go(day.prevDate)}>가장 가까운 기록 보기</button>}
            </div>
          )}
          {day && day.stops.length > 0 && (
            <>
              {people.length > 1 && (
                <div className="mv-people" role="group" aria-label="누구의 이동을 볼지">
                  <button type="button" className={`mv-person ${who == null ? 'mv-personOn' : ''}`} aria-pressed={who == null} onClick={() => { setWho(null); setSelected(null); }}>모두</button>
                  {people.map((p, i) => (
                    <button key={p.id} type="button" className={`mv-person ${who === p.id ? 'mv-personOn' : ''}`} aria-pressed={who === p.id} onClick={() => { setWho(who === p.id ? null : p.id); setSelected(null); }}>
                      <i className={`mv-who-${i % 2}`} aria-hidden="true" />{p.name}
                    </button>
                  ))}
                </div>
              )}
              <p className="mv-summary">
                <b>{stops.length}곳</b>을 다녔어요
                <span> · 사진 {day.located}장{missing > 0 ? ` (위치 없는 사진 ${missing}장은 빠졌어요)` : ''}</span>
              </p>
              <ol className="mv-list">
                {stops.map((s, i) => (
                  <li
                    key={i}
                    ref={el => { rowRefs.current[i] = el; }}
                    className={`mv-row ${selected === i ? 'mv-rowOn' : ''} ${selected == null && now === i ? 'mv-rowNow' : ''}`}
                  >
                    <button type="button" className="mv-rowHead" onClick={() => setSelected(selected === i ? null : i)} aria-pressed={selected === i}>
                      <span className={`mv-no mv-who-${whoClass(s.by, peopleIds)}`}>{i + 1}</span>
                      <span className="mv-rowText">
                        <span className="mv-place">{s.label ?? '이름 없는 곳'}</span>
                        <span className="mv-time">{timeRange(s)} · {s.count}장{people.length > 1 ? ` · ${whoName(s.by)}` : ''}</span>
                      </span>
                    </button>
                    <div className="mv-thumbs">
                      {s.items.map(it => (
                        <button key={it.id} type="button" className="mv-thumb" onClick={() => setOpen(it)} aria-label={`${hm(it.at)} ${it.type === 'video' ? '영상' : '사진'} 크게 보기`}>
                          <img src={api.thumbUrl(it.id, it.v)} alt="" loading="lazy" draggable={false} />
                          {it.type === 'video' && <span className="mv-play" aria-hidden="true">▶</span>}
                        </button>
                      ))}
                      {s.count > s.items.length && <span className="mv-more">+{s.count - s.items.length}</span>}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>

      {open && (
        <div className="mv-viewer" role="dialog" aria-modal="true" aria-label="크게 보기" onClick={() => setOpen(null)}>
          {open.type === 'video'
            ? <video src={api.fileUrl(open.id, open.v)} poster={api.thumbUrl(open.id, open.v, 1280)} controls autoPlay playsInline onClick={e => e.stopPropagation()} />
            : <img src={api.thumbUrl(open.id, open.v, 2048)} alt="" onClick={e => e.stopPropagation()} />}
          <button type="button" className="mv-viewerClose" onClick={() => setOpen(null)} aria-label="닫기">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      )}
    </div>
  );
}
