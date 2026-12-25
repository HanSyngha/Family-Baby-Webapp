import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type MediaItem } from '../../api';
import { addCookingPhotos } from '../../lib/cookStore';
import { showToast } from '../ui/Toast';
import { dateLabel, useOverlay } from './common';
import styles from './CookAddSheet.module.css';

type Scope = 'private' | 'shared';
const SCOPES: { key: Scope; label: string }[] = [
  { key: 'private', label: '내가 올린 사진' },
  { key: 'shared', label: '공유 사진' },
];

interface List { photos: MediaItem[]; cursor: string | null; end: boolean; failed: boolean }
const EMPTY: List = { photos: [], cursor: null, end: false, failed: false };

/** 갤러리에서 요리 사진을 골라 후보로 넣는다. 영상은 보이지 않는다. */
export default function CookAddSheet({ existing, onClose }: { existing: Set<number>; onClose: () => void }) {
  const [scope, setScope] = useState<Scope>('private');
  const [lists, setLists] = useState<Record<Scope, List>>({ private: EMPTY, shared: EMPTY });
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const loading = useRef<Record<Scope, boolean>>({ private: false, shared: false });
  const list = lists[scope];

  useOverlay(onClose, 'cook-add');

  const loadMore = useCallback(async (which: Scope, cursor: string | null) => {
    if (loading.current[which]) return;
    loading.current[which] = true;
    const patch = (fn: (l: List) => List) => setLists(all => ({ ...all, [which]: fn(all[which]) }));
    patch(l => ({ ...l, failed: false }));
    try {
      const page = await api.getMedia(cursor, 'recent', which, 50);
      patch(l => ({
        photos: [...l.photos, ...page.items.filter(m => m.type === 'image')],
        cursor: page.nextCursor, end: !page.nextCursor, failed: false,
      }));
    } catch {
      patch(l => ({ ...l, failed: true }));
    } finally {
      loading.current[which] = false;
    }
  }, []);

  // 끝이 보이면 다음 묶음. 한 묶음이 전부 영상이면 끝이 그대로 보여서, 커서가 바뀔 때마다 새로 지켜본다.
  useEffect(() => {
    if (list.end || list.failed || !sentinel.current) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) void loadMore(scope, list.cursor); },
      { root: scroller.current, rootMargin: '800px' },
    );
    io.observe(sentinel.current);
    return () => io.disconnect();
  }, [scope, list.cursor, list.end, list.failed, loadMore]);

  const toggle = (id: number) => setPicked(cur => {
    const next = new Set(cur);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const add = async () => {
    setAdding(true);
    try {
      const { added, skipped } = await addCookingPhotos([...picked]);
      const already = skipped.filter(s => s.reason === 'already').length;
      const rest = skipped.length - already;
      showToast([
        added > 0 && `${added}장을 넣었어요`,
        already > 0 && `${already}장은 이미 있는 사진이에요`,
        rest > 0 && `${rest}장은 넣지 못했어요`,
      ].filter(Boolean).join(' · '), 'info');
      onClose();
    } catch {
      showToast('사진을 넣지 못했어요. 다시 눌러 주세요');
      setAdding(false);
    }
  };

  const days: { date: string; photos: MediaItem[] }[] = [];
  for (const p of list.photos) {
    const date = p.createdAt.slice(0, 10);
    if (days[days.length - 1]?.date !== date) days.push({ date, photos: [] });
    days[days.length - 1].photos.push(p);
  }

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="요리 사진 추가" data-no-tab-swipe>
      <header className={styles.header}>
        <button type="button" className={styles.close} onClick={onClose} aria-label="닫기">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        <h2>요리 사진 추가</h2>
      </header>
      <div className={styles.segment} role="tablist" aria-label="어디서 고를지">
        {SCOPES.map(s => (
          <button key={s.key} type="button" role="tab" aria-selected={scope === s.key}
            onClick={() => { setScope(s.key); scroller.current?.scrollTo(0, 0); }}>{s.label}</button>
        ))}
      </div>

      <div className={styles.scroll} ref={scroller}>
        {days.map(day => (
          <section key={day.date}>
            <h3>{dateLabel(day.date)}</h3>
            <div className={styles.grid}>
              {day.photos.map(p => {
                const has = existing.has(p.id);
                return (
                  <button key={p.id} type="button" className={styles.cell} disabled={has} aria-pressed={picked.has(p.id)}
                    aria-label={`${dateLabel(day.date)} 사진${has ? ' (추가됨)' : ''}`} onClick={() => toggle(p.id)}>
                    <img src={api.thumbUrl(p.id, p.filename)} alt="" loading="lazy" decoding="async" />
                    {has ? <span className={styles.has}>추가됨</span> : (
                      <span className={styles.check} aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {list.failed && (
          <div className="app-loadmore-error" role="alert">
            <span>사진을 불러오지 못했어요</span>
            <button type="button" className="app-error-btn" onClick={() => void loadMore(scope, list.cursor)}>다시 시도</button>
          </div>
        )}
        {list.end && list.photos.length === 0 && <p className={styles.empty}>여기에는 사진이 없어요</p>}
        {!list.end && !list.failed && (
          <div ref={sentinel} className={styles.grid} aria-label="불러오는 중">
            {Array.from({ length: list.photos.length > 0 ? 4 : 24 }, (_, i) => <span key={i} className={styles.skeleton} />)}
          </div>
        )}
      </div>

      <footer className={styles.footer}>
        <button type="button" disabled={picked.size === 0 || adding} onClick={() => void add()}>
          {adding ? '넣고 있어요…' : picked.size > 0 ? `${picked.size}장 추가` : '요리 사진을 골라 주세요'}
        </button>
      </footer>
    </div>,
    document.body,
  );
}
