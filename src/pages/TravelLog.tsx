import { lazy, Suspense, useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, type MediaItem, type TravelLog, type User } from '../api';
import MediaGrid from '../components/gallery/MediaGrid';
import { usePinchColumns } from '../hooks/usePinchColumns';
import { useBackClose } from '../hooks/useBackClose';
import './TravelLog.css';

const MediaViewer = lazy(() => import('../components/gallery/MediaViewer'));
const TripMapCard = lazy(() => import('../components/storymap/TripMapCard'));

// 여행 기록 하나: 표지 → 날짜 칩(다닌 곳) → 떠난 날부터 순서대로 사진.

const md = (d: string) => `${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;
const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export default function TravelLogPage({ user }: { user: User }) {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [log, setLog] = useState<TravelLog | null>(null);
  const [error, setError] = useState(false);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);   // 이 날부터 보기(null = 처음부터)
  const [viewer, setViewer] = useState<number | null>(null);
  const loadingRef = useRef(false);
  const seqRef = useRef(0);
  const { columns } = usePinchColumns();

  const loadLog = useCallback(() => {
    setError(false);
    api.getTravelLog(id).then(setLog).catch(() => setError(true));
  }, [id]);
  useEffect(() => { loadLog(); }, [loadLog]);

  const loadFirst = useCallback(() => {
    const seq = ++seqRef.current;
    loadingRef.current = true;
    api.getTravelMedia(id, day ? `${day} 00:00:00|0` : null)
      .then(r => { if (seq === seqRef.current) { setItems(r.items); setCursor(r.nextCursor); } })
      .catch(() => { if (seq === seqRef.current) setError(true); })
      .finally(() => { if (seq === seqRef.current) loadingRef.current = false; });
  }, [id, day]);
  useEffect(() => { loadFirst(); }, [loadFirst]);

  const loadMore = useCallback(() => {
    if (loadingRef.current || !cursor) return;
    const seq = seqRef.current;
    loadingRef.current = true;
    api.getTravelMedia(id, cursor)
      .then(r => { if (seq === seqRef.current) { setItems(p => [...p, ...r.items]); setCursor(r.nextCursor); } })
      .catch(() => {})
      .finally(() => { if (seq === seqRef.current) loadingRef.current = false; });
  }, [id, cursor]);

  const patch = useCallback((mid: number, fn: (m: MediaItem) => MediaItem) => setItems(p => p.map(m => (m.id === mid ? fn(m) : m))), []);
  const drop = useCallback((mid: number) => {
    setItems(p => {
      const next = p.filter(m => m.id !== mid);
      setViewer(v => (v === null || next.length === 0 ? null : Math.min(v, next.length - 1)));
      return next;
    });
  }, []);
  const closeViewer = useCallback(() => setViewer(null), []);
  useBackClose(viewer !== null, closeViewer, 'viewer');

  const back = () => { if (window.history.length > 1) navigate(-1); else navigate('/timeline'); };
  const dayCounts = useMemo(() => Object.fromEntries((log?.days ?? []).map(d => [d.date, d.count])), [log]);
  const n = log ? nights(log.startDate, log.endDate) : 0;

  return (
    <div className="tv-page">
      <button type="button" className="tv-back" onClick={back} aria-label="뒤로">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
      </button>
      {error && !log ? (
        <div className="tv-empty">
          <p>여행 기록을 불러오지 못했어요</p>
          <button type="button" className="tv-retry" onClick={() => { loadLog(); loadFirst(); }}>다시 시도</button>
        </div>
      ) : (
        <>
          <header className="tv-hero">
            {log?.cover && <img src={api.thumbUrl(log.cover.id, log.cover.v, 1280)} alt="" />}
            <div className="tv-heroText">
              {log && <span className="tv-badge">{log.scope === 'shared' ? '함께 간 여행' : '내 여행 · 나만 보여요'}</span>}
              <h1>{log?.title ?? ' '}</h1>
              {log && <p>{log.startDate.slice(0, 4)}년 {md(log.startDate)}{n > 0 ? ` – ${md(log.endDate)} · ${n}박 ${n + 1}일` : ''} · {log.total.toLocaleString()}장</p>}
              {log?.place && <p className="tv-place">📍 {log.place}</p>}
            </div>
          </header>
          {log && (
            <Suspense fallback={null}>
              <TripMapCard tripId={log.id} />
            </Suspense>
          )}
          {log && log.days.length > 1 && (
            <nav className="tv-days" aria-label="날짜로 이동">
              {log.days.map((d, i) => (
                <button key={d.date} type="button" className={`tv-day${(day ?? log.days[0].date) === d.date ? ' on' : ''}`} onClick={() => setDay(i === 0 ? null : d.date)}>
                  <b>{nights(log.startDate, d.date) + 1}일차 <i>{md(d.date)}</i></b>
                  <span>{d.places[0] ?? `${d.count}장`}</span>
                </button>
              ))}
            </nav>
          )}
          <MediaGrid
            items={items}
            onItemClick={setViewer}
            onLoadMore={loadMore}
            hasMore={!!cursor}
            columns={columns}
            isAdmin={user.role === 'master'}
            dayCounts={dayCounts}
          />
        </>
      )}
      {viewer !== null && items[viewer] && (
        <Suspense fallback={null}>
          <MediaViewer
            items={items}
            index={viewer}
            user={user}
            onClose={closeViewer}
            onNavigate={setViewer}
            onDelete={async mid => { await api.deleteMedia(mid); drop(mid); }}
            onGone={drop}
            onLikeToggle={(mid, liked) => patch(mid, m => (m.liked === liked ? m : { ...m, liked, likeCount: Math.max(0, m.likeCount + (liked ? 1 : -1)) }))}
            onDateChange={(mid, createdAt) => patch(mid, m => ({ ...m, createdAt }))}
            onCommentCountChange={(mid, commentCount) => patch(mid, m => ({ ...m, commentCount }))}
            onNoteChange={(mid, hasNote) => patch(mid, m => ({ ...m, hasNote: hasNote || undefined }))}
            onShareDone={() => { loadLog(); }}
            hasMore={!!cursor}
            onLoadMore={loadMore}
          />
        </Suspense>
      )}
    </div>
  );
}
