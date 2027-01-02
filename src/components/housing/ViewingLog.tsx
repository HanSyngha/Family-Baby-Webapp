import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError, type HousingViewing, type HousingViewingMedia } from '../../api';
import { showToast } from '../ui/Toast';
import './ViewingLog.css';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const MEMO_MAX = 2000;

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function fmtDateLabel(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${m[1]}.${m[2]}.${m[3]} (${WEEKDAYS[d.getDay()]})`;
}

function fmtTimeOnly(viewedAt: string): string {
  const m = /(\d{2}:\d{2})/.exec(viewedAt);
  return m ? m[1] : viewedAt;
}

function fmtMediaTime(createdAt: string): string {
  const m = /(\d{2}:\d{2})/.exec(createdAt);
  return m ? m[1] : '';
}

function fmtMb(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / 1048576).toFixed(1)}MB`;
}

function pgUrl(pgId: string): string | null {
  return /^\d+$/.test(pgId.trim()) ? `https://www.propertyguru.com.sg/listing/${pgId.trim()}` : null;
}

interface Props {
  viewings: HousingViewing[];
  status: 'loading' | 'ready' | 'error';
  errorMsg: string;
  listingIds: Set<string>;
  onRetry: () => void;
  onUpdate: (next: HousingViewing) => void;
  onJumpListing?: (pgId: string) => void;
}

export default function ViewingLog({
  viewings,
  status,
  errorMsg,
  listingIds,
  onRetry,
  onUpdate,
  onJumpListing,
}: Props) {
  const [photoModal, setPhotoModal] = useState<{ viewing: HousingViewing; photos: HousingViewingMedia[]; index: number } | null>(null);
  const [videoModal, setVideoModal] = useState<{ viewing: HousingViewing; media: HousingViewingMedia } | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, HousingViewing[]>();
    for (const v of viewings) {
      const dateKey = (v.viewedAt || '').slice(0, 10) || '날짜 미정';
      const arr = map.get(dateKey) ?? [];
      arr.push(v);
      map.set(dateKey, arr);
    }
    return [...map.entries()];
  }, [viewings]);

  useEffect(() => {
    if (!photoModal && !videoModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPhotoModal(null);
        setVideoModal(null);
      } else if (photoModal && e.key === 'ArrowRight') {
        setPhotoModal(m => (m ? { ...m, index: (m.index + 1) % m.photos.length } : null));
      } else if (photoModal && e.key === 'ArrowLeft') {
        setPhotoModal(m => (m ? { ...m, index: (m.index - 1 + m.photos.length) % m.photos.length } : null));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photoModal, videoModal]);

  const jumpToCard = useCallback((id: number) => {
    const el = document.querySelector(`[data-viewing-id="${id}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  if (status === 'loading' && viewings.length === 0) {
    return (
      <div className="vl-loading" aria-busy="true">
        <div className="vl-skel" />
        <div className="vl-skel" />
      </div>
    );
  }

  if (status === 'error' && viewings.length === 0) {
    return (
      <div className="app-error-state" role="alert">
        <p className="app-error-title">뷰잉기록을 불러오지 못했어요</p>
        <p className="app-error-desc">{errorMsg || '잠시 후 다시 시도해 주세요.'}</p>
        <button type="button" className="app-error-btn" onClick={onRetry}>다시 시도</button>
      </div>
    );
  }

  if (viewings.length === 0) {
    return (
      <div className="hs-empty">
        <p className="hs-emptyTitle">아직 뷰잉기록이 없어요</p>
        <p className="hs-emptyDesc">다녀온 집이 등록되면 여기에 모여요.</p>
      </div>
    );
  }

  return (
    <div className="vl-root">
      {grouped.map(([dateKey, items]) => (
        <section key={dateKey} className="vl-group">
          <div className="vl-dateHead">
            <h2 className="vl-dateTitle">{fmtDateLabel(dateKey)}</h2>
            <span className="vl-dateCount">{items.length}곳</span>
          </div>

          <div className="vl-jumpRow" aria-label="빠른 이동">
            {items.map(v => (
              <button
                key={v.id}
                type="button"
                className="vl-jumpChip"
                onClick={() => jumpToCard(v.id)}
              >
                <span className="vl-jumpTime">{fmtTimeOnly(v.viewedAt)}</span>
                <span className="vl-jumpName">{v.name}</span>
              </button>
            ))}
          </div>

          <div className="vl-list">
            {items.map(v => (
              <ViewingCard
                key={v.id}
                viewing={v}
                hasListing={!!v.pgId && listingIds.has(v.pgId)}
                onUpdate={onUpdate}
                onJumpListing={onJumpListing}
                onOpenPhoto={(photos, index) => setPhotoModal({ viewing: v, photos, index })}
                onOpenVideo={(media) => setVideoModal({ viewing: v, media })}
              />
            ))}
          </div>
        </section>
      ))}

      {photoModal && createPortal(
        <div className="vl-modal" role="dialog" aria-modal="true" aria-label="뷰잉 사진 보기" onClick={() => setPhotoModal(null)}>
          <div className="vl-modalInner" onClick={e => e.stopPropagation()}>
            <div className="vl-modalHead">
              <span className="vl-modalTitle">
                {photoModal.viewing.name} · {photoModal.index + 1}/{photoModal.photos.length}
              </span>
              <button type="button" className="vl-modalClose" aria-label="닫기" onClick={() => setPhotoModal(null)}>×</button>
            </div>
            <img
              className="vl-modalImg"
              src={api.housingViewingMediaFileUrl(photoModal.viewing.id, photoModal.photos[photoModal.index].id)}
              alt=""
            />
            {photoModal.photos.length > 1 && (
              <div className="vl-modalNav">
                <button
                  type="button"
                  className="vl-navBtn"
                  onClick={() => setPhotoModal(m => (m ? { ...m, index: (m.index - 1 + m.photos.length) % m.photos.length } : null))}
                >
                  이전
                </button>
                <button
                  type="button"
                  className="vl-navBtn"
                  onClick={() => setPhotoModal(m => (m ? { ...m, index: (m.index + 1) % m.photos.length } : null))}
                >
                  다음
                </button>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      {videoModal && createPortal(
        <div className="vl-modal" role="dialog" aria-modal="true" aria-label="원본 영상 보기" onClick={() => setVideoModal(null)}>
          <div className="vl-modalInner" onClick={e => e.stopPropagation()}>
            <div className="vl-modalHead">
              <span className="vl-modalTitle">
                {videoModal.viewing.name} · {fmtMediaTime(videoModal.media.createdAt)} ({fmtSec(videoModal.media.duration ?? 0)})
              </span>
              <button type="button" className="vl-modalClose" aria-label="닫기" onClick={() => setVideoModal(null)}>×</button>
            </div>
            <video
              className="vl-modalVideo"
              controls
              playsInline
              autoPlay
              src={api.housingViewingMediaFileUrl(videoModal.viewing.id, videoModal.media.id)}
            />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

interface CardProps {
  viewing: HousingViewing;
  hasListing: boolean;
  onUpdate: (next: HousingViewing) => void;
  onJumpListing?: (pgId: string) => void;
  onOpenPhoto: (photos: HousingViewingMedia[], index: number) => void;
  onOpenVideo: (media: HousingViewingMedia) => void;
}

function ViewingCard({ viewing: v, hasListing, onUpdate, onJumpListing, onOpenPhoto, onOpenVideo }: CardProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [curTime, setCurTime] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(v.memo);
  const [saving, setSaving] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(v.memo);
  }, [v.memo, editing]);

  const photos = useMemo(() => v.media.filter(m => m.type === 'image'), [v.media]);
  const videos = useMemo(() => v.media.filter(m => m.type === 'video'), [v.media]);

  const activeChapterIdx = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < v.tourChapters.length; i++) {
      if (curTime + 0.3 >= v.tourChapters[i].time) idx = i;
    }
    return idx;
  }, [curTime, v.tourChapters]);

  const seekChapter = useCallback((time: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = time;
    setCurTime(time);
    void el.play().catch(() => {});
  }, []);

  const saveMemo = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await api.setHousingViewingMemo(v.id, draft);
      onUpdate(res.viewing);
      setEditing(false);
      showToast('메모를 저장했어요', 'info');
    } catch (err) {
      showToast(err instanceof ApiError && err.status === 400 ? err.message : '메모를 저장하지 못했어요', 'error');
    } finally {
      setSaving(false);
    }
  }, [saving, v.id, draft, onUpdate]);

  const url = pgUrl(v.pgId);

  return (
    <article className="vl-card" data-viewing-id={v.id}>
      <div className="vl-cardTop">
        <div className="vl-badges">
          <span className="vl-timeBadge">{fmtTimeOnly(v.viewedAt)}</span>
          {v.code && <span className="vl-codeBadge">{v.code}</span>}
        </div>
        {v.price && <span className="vl-price">{v.price}</span>}
      </div>

      <h3 className="vl-name">{v.name}</h3>

      {v.specs && <p className="vl-specs">{v.specs}</p>}

      {(url || (hasListing && onJumpListing)) && (
        <div className="vl-links">
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer" className="vl-linkBtn">
              원문 보기 ↗
            </a>
          )}
          {hasListing && onJumpListing && (
            <button type="button" className="vl-linkBtn vl-linkBtnSub" onClick={() => onJumpListing(v.pgId)}>
              후보 카드 보기
            </button>
          )}
        </div>
      )}

      {/* 편집 투어 영상 */}
      {v.tourVideoReady && (
        <div className="vl-tour">
          <div className="vl-tourHead">
            <span className="vl-tourLabel">하이라이트 투어</span>
            {v.tourSummary && <span className="vl-tourSummary">{v.tourSummary}</span>}
          </div>
          <video
            ref={videoRef}
            className="vl-tourVideo"
            controls
            playsInline
            preload="metadata"
            poster={v.tourPosterReady ? api.housingViewingPosterUrl(v.id, v.tourVideoVersion) : undefined}
            src={api.housingViewingVideoUrl(v.id, v.tourVideoVersion)}
            onTimeUpdate={e => setCurTime((e.currentTarget as HTMLVideoElement).currentTime)}
          />
          {v.tourVideoSize > 0 && (
            <span className="vl-tourSize">{fmtMb(v.tourVideoSize)}</span>
          )}
          {v.tourChapters.length > 0 && (
            <div className="vl-chapters" aria-label="공간별 이동">
              {v.tourChapters.map((c, idx) => (
                <button
                  key={`${c.time}-${c.label}`}
                  type="button"
                  className={`vl-chapBtn ${idx === activeChapterIdx ? 'vl-chapBtnOn' : ''}`}
                  onClick={() => seekChapter(c.time)}
                >
                  <span className="vl-chapTime">{fmtSec(c.time)}</span>
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 공용 메모 */}
      <div className="vl-memo">
        <div className="vl-memoHead">
          <span className="vl-memoTitle">메모</span>
          {!editing && (
            <button type="button" className="vl-memoEditBtn" onClick={() => setEditing(true)}>
              {v.memo ? '수정' : '쓰기'}
            </button>
          )}
        </div>
        {editing ? (
          <div className="vl-memoForm">
            <textarea
              className="vl-memoInput"
              value={draft}
              onChange={e => setDraft(e.target.value)}
              maxLength={MEMO_MAX}
              rows={3}
              placeholder="채광, 소음, 시설, 협상 느낌 등"
            />
            <div className="vl-memoActions">
              <button type="button" className="vl-btnSub" onClick={() => { setEditing(false); setDraft(v.memo); }} disabled={saving}>
                취소
              </button>
              <button type="button" className="vl-btnPri" onClick={() => void saveMemo()} disabled={saving}>
                {saving ? '저장 중...' : '저장'}
              </button>
            </div>
          </div>
        ) : v.memo ? (
          <p className="vl-memoText">
            {v.memo}
            {v.updatedByName && (
              <span className="vl-memoMeta">
                {' '}· {v.updatedByName} {v.updatedAt ? v.updatedAt.slice(5, 16).replace('-', '.') : ''}
              </span>
            )}
          </p>
        ) : (
          <p className="vl-memoEmpty">아직 남긴 메모가 없어요.</p>
        )}
      </div>

      {/* 사진 스트립 */}
      {photos.length > 0 && (
        <div className="vl-mediaBlock">
          <div className="vl-mediaTitle">사진 {photos.length}장</div>
          <div className="vl-photoStrip">
            {photos.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                className="vl-photoThumbBtn"
                onClick={() => onOpenPhoto(photos, idx)}
                aria-label={`사진 ${idx + 1} 보기`}
              >
                <img
                  className="vl-photoThumb"
                  src={api.housingViewingMediaThumbUrl(v.id, p.id)}
                  alt=""
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 원본 영상 (기본 접힘) */}
      {videos.length > 0 && (
        <div className="vl-mediaBlock">
          <button
            type="button"
            className="vl-rawToggle"
            aria-expanded={rawOpen}
            onClick={() => setRawOpen(o => !o)}
          >
            <span>원본 영상 {videos.length}개 {rawOpen ? '접기' : '펼치기'}</span>
            <svg className={rawOpen ? 'vl-chevUp' : ''} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {rawOpen && (
            <div className="vl-rawGrid">
              {videos.map((m, idx) => (
                <button
                  key={m.id}
                  type="button"
                  className="vl-rawCard"
                  onClick={() => onOpenVideo(m)}
                >
                  <div className="vl-rawThumbWrap">
                    <img
                      className="vl-rawThumb"
                      src={api.housingViewingMediaThumbUrl(v.id, m.id)}
                      alt=""
                      loading="lazy"
                    />
                    <span className="vl-rawPlay" aria-hidden="true">▶</span>
                    <span className="vl-rawDur">{fmtSec(m.duration ?? 0)}</span>
                  </div>
                  <span className="vl-rawMeta">#{idx + 1} · {fmtMediaTime(m.createdAt)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
