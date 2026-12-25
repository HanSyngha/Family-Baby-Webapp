import { useState, useRef, useCallback, memo } from 'react';
import type { MediaItem } from '../../api';
import { api } from '../../api';
import { rememberLoadedThumb, prefetchMediaOnIntent } from '../../lib/viewerPreload';
import { avatarColor, avatarInitial } from './avatar';
import { CameraMark, isActionCam } from './CameraMark';
import styles from './MediaCard.module.css';
import Icon from '../ui/Icon';

interface Props {
  item: MediaItem;
  index?: number;
  priority?: boolean;
  onClick: () => void;
  selectMode?: boolean;
  selected?: boolean;
  onLongPress?: () => void;
  sizes?: string;          // srcset용 — 그리드가 실제 열 수를 알려준다
  markShared?: boolean;   // 개인탭에서 이미 공유된 사진에 "공유됨" 배지
}

function formatDuration(sec: number | null): string {
  if (!sec) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function MediaCard({ item, index = 0, priority, onClick, selectMode, selected, onLongPress, markShared, sizes }: Props) {
  const [loaded, setLoaded] = useState(false);
  // 프사를 못 받은 주소를 기억한다(주소가 바뀌면 저절로 다시 시도). 마운트할 때 상태를 건드리지 않아야
  // 카드가 처음 다시 그려질 때 한 번 더 그려지는 일이 없다.
  const [avatarErrSrc, setAvatarErrSrc] = useState<string | null>(null);
  const avatarErr = !!item.uploaderImage && avatarErrSrc === item.uploaderImage;
  const imgRef = useRef<HTMLImageElement>(null);
  // 썸네일 src를 바로 세팅하고 브라우저 네이티브 loading="lazy"에 지연로딩을 맡긴다.
  // (예전 IntersectionObserver 방식은 초기 마운트에서 안 깨어나 '첫 스크롤 전까지 안 뜨는' 문제 발생)
  // 300px 단일 썸네일은 DPR 2~3 폰에서 2배 업스케일이라 뿌옇다.
  // 640/1280 파생본을 srcset으로 같이 주고 브라우저가 화면 밀도에 맞게 고르게 한다.
  const src = api.thumbUrl(item.id, item.filename);
  const srcSet = [
    `${src} 300w`,
    `${api.thumbUrl(item.id, item.filename, 640)} 640w`,
    `${api.thumbUrl(item.id, item.filename, 1280)} 1280w`,
  ].join(', ');
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didLongPress = useRef(false);

  const handlePointerDown = useCallback(() => {
    if (!selectMode) prefetchMediaOnIntent(item);
    if (!onLongPress || selectMode) return;
    didLongPress.current = false;
    longPressTimer.current = setTimeout(() => {
      didLongPress.current = true;
      onLongPress();
    }, 500);
  }, [onLongPress, selectMode, item]);

  const handlePointerUp = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const handleClick = useCallback(() => {
    if (didLongPress.current) {
      didLongPress.current = false;
      return;
    }
    onClick();
  }, [onClick]);

  return (
    <div
      className={`${styles.card} ${item.hasNote ? styles.hasNote : ''} ${selectMode && selected ? styles.selected : ''}`}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
    >
      <div className={styles.imageWrap}>
        <img
          ref={imgRef}
          src={src || undefined}
          srcSet={srcSet}
          sizes={sizes ?? '(min-width:1400px) 20vw, (min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw'}
          alt={item.originalName}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : undefined}
          decoding="async"
          className={`${styles.image} ${loaded ? styles.loaded : ''}`}
          onLoad={e => {
            rememberLoadedThumb(item.id, e.currentTarget.currentSrc || src);
            setLoaded(true);
          }}
        />
        {!loaded && <div className={styles.placeholder} />}

        {/* 선택 모드 체크박스 */}
        {selectMode && (
          <div className={`${styles.checkbox} ${selected ? styles.checked : ''}`}>
            {selected && (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            )}
          </div>
        )}

        {!selectMode && item.uploadedAt && Date.now() - new Date(item.uploadedAt.replace(' ', 'T')).getTime() < 12 * 3600000 && (
          <span className={styles.newBadge}>NEW!</span>
        )}

        {/* 좌측 상단: (개인탭) 공유된 공간 아이콘 */}
        {!selectMode && markShared && (item.visibility === 'shared' || item.inTrip || item.inPeanut || !!item.externalShared) && (
          <div className={styles.topLeft}>
            <div className={styles.shareIcons}>
              {item.visibility === 'shared' && <span title="땅땅&콩콩"><Icon name="home" size={11} /></span>}
              {item.inTrip && <span title="여행"><Icon name="plane" size={11} /></span>}
              {item.inPeanut && <span title="땅콩땅콩"><Icon name="users" size={11} /></span>}
              {!!item.externalShared && <span title="Peanut World (외부 공개)"><Icon name="globe" size={11} /></span>}
            </div>
          </div>
        )}

        {item.type === 'video' && (
          <div className={styles.playIcon}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="#fff">
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
        )}

        {/* 좌측 하단: 올린 사람 프사 (액션캠 영상은 카메라 표시) */}
        {isActionCam(item) ? (
          <div className={styles.uploaderAvatar} title={`Insta360 · ${item.uploaderName || ''}`}>
            <CameraMark />
          </div>
        ) : item.uploaderName && (
          <div
            className={styles.uploaderAvatar}
            title={item.uploaderName}
            style={(!item.uploaderImage || avatarErr) ? { backgroundColor: avatarColor(item.uploaderId) } : undefined}
          >
            {item.uploaderImage && !avatarErr ? (
              <img
                src={item.uploaderImage}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setAvatarErrSrc(item.uploaderImage ?? null)}
              />
            ) : (
              <span aria-hidden="true">{avatarInitial(item.uploaderName)}</span>
            )}
          </div>
        )}

        {/* 우측 하단: 좋아요/댓글 수 + 영상 길이 + 한 줄 기록 표시 (좌측 프사와 겹치지 않게 정리) */}
        {((!selectMode && (item.likeCount > 0 || item.commentCount > 0 || !!item.hasNote)) || (item.type === 'video' && !!item.duration)) && (
          <div className={styles.bottomRight}>
            {!selectMode && (item.likeCount > 0 || item.commentCount > 0) && (
              <div className={styles.countOverlay}>
                {item.likeCount > 0 && (
                  <span className={item.liked ? styles.countLiked : undefined}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z" /></svg>
                    {item.likeCount}
                  </span>
                )}
                {item.commentCount > 0 && (
                  <span>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                    {item.commentCount}
                  </span>
                )}
              </div>
            )}
            {item.type === 'video' && item.duration && (
              <span className={styles.duration}>{formatDuration(item.duration)}</span>
            )}
            {!selectMode && item.hasNote && (
              <span className={styles.noteBadge} title="한 줄 기록 있음" aria-label="한 줄 기록 있음">
                <span className={styles.noteDot} aria-hidden="true" />
                <svg className={styles.noteIcon} width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                </svg>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MediaCard);
