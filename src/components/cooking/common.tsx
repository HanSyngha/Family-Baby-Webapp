import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import styles from './common.module.css';

const WEEKDAYS = '일월화수목금토';
/** '12월 7일 (일)' — 올해가 아니면 연도도 */
export function dateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const day = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y === new Date().getFullYear() ? '' : `${y}년 `}${m}월 ${d}일 (${day})`;
}

const open: object[] = [];
/** 화면을 덮는 창: 뒤로 가기·Esc로 맨 위 창만 닫히고, 뒤 화면은 스크롤되지 않는다. */
export function useOverlay(onClose: () => void, name: string) {
  useBackClose(true, onClose, name);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    open.push(me);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && open[open.length - 1] === me) close.current(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      open.splice(open.indexOf(me), 1);
      window.removeEventListener('keydown', onKey);
      if (open.length === 0) document.body.style.overflow = '';
    };
  }, []);
}

/** 사진 한 장을 잘리지 않게. 300px 썸네일을 먼저 깔고 큰 것이 오면 바꾼다. 남는 자리는 같은 사진을 흐리게 채운다. */
export function CookPhoto({ id, w }: { id: number; w: 640 | 1280 }) {
  const [ready, setReady] = useState(false);
  const small = api.cookingPhotoUrl(id);
  return (
    <span className={styles.photo}>
      <img className={styles.back} src={small} alt="" />
      <img className={styles.fit} src={small} alt="요리 사진" />
      <img className={styles.fit} data-loading={!ready || undefined} src={api.cookingPhotoUrl(id, w)} alt="" onLoad={() => setReady(true)} />
    </span>
  );
}

export function CloseIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
  );
}

/** 김이 오르는 밥그릇 */
export function BowlArt({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 96 96" fill="none" aria-hidden="true">
      <path d="M36 26c-4-5 4-8 0-14M48 24c-4-5 4-8 0-15M60 26c-4-5 4-8 0-14" stroke="#F3C26B" strokeWidth="3.4" strokeLinecap="round" />
      <path d="M19 49c1-10 10-14 17-12 4-7 20-7 24 0 7-2 16 2 17 12z" fill="#FFF6E9" />
      <path d="M12 48h72c0 19-13 32-28 34v4H40v-4C25 80 12 67 12 48z" fill="#C2653A" />
      <path d="M12 48h72l-.6 7H12.6z" fill="#A24B20" />
      <path d="M48 60.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="#F3C26B" />
    </svg>
  );
}

/** 사진 크게 보기 */
export function CookViewer({ id, onClose, children }: { id: number; onClose: () => void; children?: ReactNode }) {
  useOverlay(onClose, 'cook-photo');
  return createPortal(
    <div className={styles.viewer} role="dialog" aria-modal="true" aria-label="요리 사진 크게 보기" data-no-tab-swipe>
      <button type="button" className={styles.viewerPhoto} onClick={onClose} aria-label="닫기"><CookPhoto id={id} w={1280} /></button>
      <button type="button" className={styles.viewerClose} onClick={onClose} aria-label="닫기"><CloseIcon /></button>
      {children && <div className={styles.viewerInfo}>{children}</div>}
    </div>,
    document.body,
  );
}
