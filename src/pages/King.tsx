import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type KingAlert, type KingRecording } from '../api';
import styles from './King.module.css';

function fmtDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '';
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtLocalSql(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtKstToLocal(s: string): string {
  const d = new Date(s.replace(' ', 'T') + '+09:00');
  if (Number.isNaN(d.getTime())) return s.slice(5, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function King() {
  const [recordings, setRecordings] = useState<KingRecording[]>([]);
  const [alerts, setAlerts] = useState<KingAlert[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startAtRef = useRef<Date | null>(null);
  const coordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async (q?: string) => {
    setError(null);
    try {
      const data = await api.getKingRecordings({ q: (q ?? query).trim() || undefined });
      setRecordings(data.recordings);
    } catch {
      setError('녹음 목록을 불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  }, [query]);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await api.getKingAlerts(30);
      setAlerts(data.alerts);
    } catch {
      // 이력 조회 실패는 녹음 목록 사용을 막지 않는다.
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 180);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach(tr => tr.stop());
    };
  }, []);

  const stopTracks = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(tr => tr.stop());
      streamRef.current = null;
    }
  };

  const toggleRecord = async () => {
    if (uploading) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setNotice('이 브라우저에서는 바로 녹음이 지원되지 않아요. 안드로이드 킹 위젯으로 녹음해 주세요.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      startAtRef.current = new Date();
      coordsRef.current = null;
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          pos => { coordsRef.current = { lat: pos.coords.latitude, lng: pos.coords.longitude }; },
          () => {},
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 },
        );
      }
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = e => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        const started = startAtRef.current ?? new Date();
        const durationSec = Math.max(0.5, (Date.now() - started.getTime()) / 1000);
        const type = rec.mimeType || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(chunksRef.current, { type });
        stopTracks();
        setElapsedSec(0);
        if (blob.size < 100) {
          setNotice('녹음 길이가 너무 짧아 저장하지 않았어요.');
          return;
        }
        setUploading(true);
        try {
          await api.uploadKingRecording(blob, `king.${ext}`, {
            recordedAt: fmtLocalSql(started),
            durationSec,
            lat: coordsRef.current?.lat,
            lng: coordsRef.current?.lng,
          });
          setNotice('킹 녹음이 저장됐어요. 글자 변환 대기 중입니다.');
          await load();
        } catch {
          setNotice('녹음 저장에 실패했어요. 잠시 후 다시 시도해 주세요.');
        } finally {
          setUploading(false);
        }
      };
      rec.start();
      setRecording(true);
      setElapsedSec(0);
      void api.sendKingAlert().then(() => loadAlerts()).catch(() => {});
      timerRef.current = setInterval(() => {
        setElapsedSec(prev => prev + 1);
      }, 1000);
    } catch {
      stopTracks();
      setRecording(false);
      setNotice('마이크 권한을 허용해야 녹음할 수 있어요.');
    }
  };

  const saveMemo = async (id: number) => {
    const val = memoDrafts[id];
    if (val === undefined) return;
    try {
      await api.updateKingRecording(id, { memo: val });
      setMemoDrafts(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await load();
    } catch {
      setNotice('메모를 저장하지 못했어요.');
    }
  };

  const remove = async (id: number) => {
    if (!window.confirm('이 녹음 기록과 파일을 지울까요?')) return;
    try {
      await api.deleteKingRecording(id);
      await load();
    } catch {
      setNotice('삭제하지 못했어요.');
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>킹</h1>
          <p className={styles.subtitle}>음성 기록 · 날짜 · 위치 · 승하·하람 공용</p>
        </div>
      </header>

      <section className={styles.recordHero}>
        <button
          type="button"
          className={`${styles.kingBtn} ${recording ? styles.kingBtnRecording : ''}`}
          aria-pressed={recording}
          aria-label={recording ? '녹음 멈추기' : '킹 녹음 시작'}
          disabled={uploading}
          onClick={() => void toggleRecord()}
        >
          킹
        </button>
        <div className={styles.kingHint}>
          {uploading
            ? '올리는 중…'
            : recording
              ? `녹음 중 · ${fmtDuration(elapsedSec)} (다시 누르면 저장)`
              : '누르면 바로 녹음 시작 · 홈 화면 위젯으로도 녹음 가능'}
        </div>
      </section>

      <details className={styles.alertBox}>
        <summary className={styles.alertSummary}>
          <span>🚨 킹 비상 알림 이력 ({alerts.length})</span>
        </summary>
        <div className={styles.alertList}>
          {alerts.length === 0 ? (
            <div className={styles.alertEmpty}>아직 기록된 비상 알림 이력이 없어요.</div>
          ) : (
            alerts.map(a => (
              <div key={a.id} className={styles.alertRow}>
                <span className={styles.alertWho}>{a.userName || `사용자 #${a.userId}`}</span>
                <span className={styles.alertTime}>{fmtKstToLocal(a.createdAt)} · 발송 {a.sent}건</span>
              </div>
            ))
          )}
        </div>
      </details>

      {notice && <div className={styles.notice}>{notice}</div>}

      <input
        type="search"
        className={styles.searchInput}
        placeholder="내용·장소·메모 검색"
        value={query}
        onChange={e => setQuery(e.target.value)}
      />

      {error ? (
        <div className={styles.errorBox}>{error}</div>
      ) : loading ? (
        <div className={styles.empty}>불러오는 중…</div>
      ) : recordings.length === 0 ? (
        <div className={styles.empty}>
          아직 킹 기록이 없어요.<br />
          위 버튼을 눌러 첫 기록을 남겨 보세요.
        </div>
      ) : (
        <div className={styles.list}>
          {recordings.map(r => {
            const draft = memoDrafts[r.id];
            const memoVal = draft !== undefined ? draft : r.memo;
            return (
              <article key={r.id} className={styles.card}>
                <div className={styles.cardTop}>
                  <div>
                    <div className={styles.dateText}>
                      {r.recordedAt.slice(0, 16)}
                      {r.durationSec != null ? ` · ${fmtDuration(r.durationSec)}` : ''}
                    </div>
                    <div className={styles.placeText}>
                      📍 {r.placeName || (r.lat != null ? '위치 저장됨' : '위치 없음')}
                    </div>
                  </div>
                  {r.transcriptStatus === 'done' ? (
                    <span className={styles.badgeDone}>변환 완료</span>
                  ) : r.transcriptStatus === 'error' ? (
                    <span className={styles.badgeErr}>변환 실패</span>
                  ) : (
                    <span className={styles.badgePending}>글자 변환 대기</span>
                  )}
                </div>

                <audio className={styles.audio} controls preload="none" src={api.kingAudioUrl(r.id)} />

                {r.transcript && <div className={styles.transcript}>{r.transcript}</div>}

                <div className={styles.memoRow}>
                  <input
                    type="text"
                    className={styles.memoInput}
                    placeholder="짧은 메모"
                    value={memoVal}
                    onChange={e => setMemoDrafts(prev => ({ ...prev, [r.id]: e.target.value }))}
                  />
                  {draft !== undefined && (
                    <button type="button" className={styles.smallBtn} onClick={() => void saveMemo(r.id)}>
                      저장
                    </button>
                  )}
                  <button type="button" className={styles.delBtn} onClick={() => void remove(r.id)}>
                    삭제
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
