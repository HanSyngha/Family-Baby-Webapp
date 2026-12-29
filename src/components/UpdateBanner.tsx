import { useCallback, useEffect, useState } from 'react';
import { backup, isNativeApp, type UpdateInfo } from '../lib/backup';
import s from './UpdateBanner.module.css';

const DEFAULT_PLAY_URL = 'https://play.google.com/store/apps/details?id=me.synology.syngha.peanutfamily';

interface ResolvedUpdate extends UpdateInfo {
  force: boolean;
}

/**
 * 네이티브 앱 업데이트 안내/강제 차단.
 * - 기존 설치 앱(2.6~2.16)의 backup.checkUpdate()를 그대로 사용해 새 APK 없이도 구버전을 차단할 수 있다.
 * - 서버 /api/app/version 의 force=true 이면 닫기 없는 전체 화면 차단 창을 띄우고 Play 스토어로 보낸다.
 */
export default function UpdateBanner() {
  const [info, setInfo] = useState<ResolvedUpdate | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    if (!isNativeApp) return;
    setChecking(true);
    try {
      const r = await backup.checkUpdate();
      if (!r.available) {
        setInfo(null);
        return;
      }
      let force = true;
      let url = r.url || DEFAULT_PLAY_URL;
      let versionName = r.versionName || '';
      let notes = r.notes || '';
      try {
        const res = await fetch('/api/app/version', { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (typeof j.force === 'boolean') force = j.force;
          if (typeof j.url === 'string' && j.url.trim()) url = j.url.trim();
          if (typeof j.versionName === 'string' && j.versionName.trim()) versionName = j.versionName.trim();
          if (typeof j.notes === 'string') notes = j.notes;
        }
      } catch {
        // 메타 조회 실패 시 기본값(force=true) 유지
      }
      setInfo({ ...r, url, versionName, notes, force });
    } catch {
      /* ignore */
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!isNativeApp) return;
    void check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [check]);

  const blocking = !!(info && info.force);
  useEffect(() => {
    if (!blocking) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [blocking]);

  if (!info || !info.url) return null;

  const targetUrl = info.url.startsWith('http') || info.url.startsWith('market://')
    ? info.url
    : window.location.origin + info.url;

  const onUpdate = () => {
    if (info.force) {
      // play.google.com 은 capacitor.config.ts allowNavigation 에 없으므로
      // BridgeWebViewClient 가 외부 Play 스토어 앱으로 자동 전달한다.
      window.location.href = targetUrl;
    } else {
      window.open(targetUrl, '_system');
    }
  };

  if (info.force) {
    return (
      <div className={s.overlay} role="dialog" aria-modal="true" aria-labelledby="force-update-title">
        <div className={s.modal}>
          <img src="/icons/logo-web.png" alt="" className={s.logo} />
          <h2 id="force-update-title" className={s.modalTitle}>새 버전 업데이트가 필요해요</h2>
          <p className={s.modalDesc}>
            {info.versionName ? `v${info.versionName} ` : ''}버전으로 업데이트한 뒤 이용해 주세요.
          </p>
          {info.notes ? <div className={s.modalNotes}>{info.notes}</div> : null}
          <button type="button" className={s.primaryBtn} onClick={onUpdate}>
            Play 스토어에서 업데이트하기
          </button>
          <button
            type="button"
            className={s.secondaryBtn}
            disabled={checking}
            onClick={() => void check()}
          >
            {checking ? '확인 중…' : '업데이트 완료 · 다시 확인'}
          </button>
        </div>
      </div>
    );
  }

  if (dismissed) return null;

  return (
    <div className={s.banner}>
      <div className={s.text}>
        <div className={s.title}>새 버전이 있어요{info.versionName ? ` (${info.versionName})` : ''}</div>
        {info.notes ? <div className={s.notes}>{info.notes}</div> : null}
      </div>
      <button type="button" className={s.btn} onClick={onUpdate}>받기</button>
      <button type="button" className={s.close} onClick={() => setDismissed(true)} aria-label="닫기">✕</button>
    </div>
  );
}
