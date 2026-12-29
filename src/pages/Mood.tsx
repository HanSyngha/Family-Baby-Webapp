import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type MoodKey, type MoodLog, type MoodSummary } from '../api';
import { backup, backupHas, type MoodLockStatus } from '../lib/backup';
import styles from './Mood.module.css';

export const MOOD_OPTIONS: ReadonlyArray<{
  key: MoodKey;
  label: string;
  shortDesc: string;
  img: string;
  bg: string;
  border: string;
}> = [
  { key: 'kingkong', label: '킹콩', shortDesc: '화남', img: '/icons/mood/kingkong.png', bg: '#FEE2E2', border: '#F87171' },
  { key: 'pout', label: '뾰루퉁콩', shortDesc: '삐짐', img: '/icons/mood/pout.png', bg: '#FFEDD5', border: '#FB923C' },
  { key: 'gloomy', label: '시무룩콩', shortDesc: '시무룩', img: '/icons/mood/gloomy.png', bg: '#E0F2FE', border: '#7DD3FC' },
  { key: 'happy', label: '땅콩', shortDesc: '평온·미소', img: '/icons/mood/happy.png', bg: '#FEF3C7', border: '#FBBF24' },
  { key: 'excited', label: '싱싱난콩', shortDesc: '신남', img: '/icons/mood/excited.png', bg: '#DCFCE7', border: '#4ADE80' },
];

export const MOOD_BY_KEY: Record<MoodKey, (typeof MOOD_OPTIONS)[number]> = Object.fromEntries(
  MOOD_OPTIONS.map(m => [m.key, m]),
) as Record<MoodKey, (typeof MOOD_OPTIONS)[number]>;

const COOLDOWN_CHOICES = [
  { value: 0, label: '매번' },
  { value: 60, label: '1시간' },
  { value: 180, label: '3시간' },
  { value: 360, label: '6시간' },
];

function fmtLocalSql(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getCurrentCoords(): Promise<{ lat: number; lng: number } | null> {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 4000, maximumAge: 60000 },
    );
  });
}

export default function Mood() {
  const [summary, setSummary] = useState<MoodSummary | null>(null);
  const [logs, setLogs] = useState<MoodLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingMood, setSavingMood] = useState<MoodKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});

  const supportsLock = backupHas('getMoodLockStatus');
  const [lockStatus, setLockStatus] = useState<MoodLockStatus | null>(null);
  const [lockBusy, setLockBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [s, l] = await Promise.all([
        api.getMoodSummary(),
        api.getMoodLogs({ limit: 100 }),
      ]);
      setSummary(s);
      setLogs(l.logs);
    } catch {
      setError('기분 기록을 불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshLock = useCallback(async () => {
    if (!supportsLock) return;
    try {
      const st = await backup.getMoodLockStatus();
      setLockStatus(st);
    } catch {
      /* 구버전 앱 무시 */
    }
  }, [supportsLock]);

  useEffect(() => {
    void loadAll();
    void refreshLock();
  }, [loadAll, refreshLock]);

  useEffect(() => {
    if (!supportsLock) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshLock();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [supportsLock, refreshLock]);

  const handlePickMood = async (mood: MoodKey) => {
    if (savingMood) return;
    setSavingMood(mood);
    setNotice(null);
    try {
      const coords = await getCurrentCoords();
      await api.createMoodLog({
        mood,
        recordedAt: fmtLocalSql(new Date()),
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      });
      setNotice(`${MOOD_BY_KEY[mood].label} 기분을 기록했어요.`);
      await loadAll();
    } catch {
      setNotice('기분을 저장하지 못했어요.');
    } finally {
      setSavingMood(null);
    }
  };

  const handleToggleLock = async () => {
    if (!lockStatus || lockBusy) return;
    setLockBusy(true);
    try {
      const next = await backup.setMoodLockConfig({
        enabled: !lockStatus.enabled,
        cooldownMinutes: lockStatus.cooldownMinutes,
      });
      setLockStatus(next);
      if (next.enabled && !next.hasOverlayPermission) {
        setNotice('잠금화면을 띄우려면 아래 [다른 앱 위에 표시] 권한을 켜 주세요.');
      }
    } catch {
      setNotice('설정을 저장하지 못했어요.');
    } finally {
      setLockBusy(false);
    }
  };

  const handleCooldown = async (minutes: number) => {
    if (!lockStatus || lockBusy) return;
    setLockBusy(true);
    try {
      const next = await backup.setMoodLockConfig({
        enabled: lockStatus.enabled,
        cooldownMinutes: minutes,
      });
      setLockStatus(next);
    } catch {
      setNotice('주기를 저장하지 못했어요.');
    } finally {
      setLockBusy(false);
    }
  };

  const handleSaveMemo = async (id: number) => {
    const val = memoDrafts[id];
    if (val === undefined) return;
    try {
      await api.updateMoodLog(id, { memo: val });
      setMemoDrafts(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadAll();
    } catch {
      setNotice('메모를 저장하지 못했어요.');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await api.deleteMoodLog(id);
      await loadAll();
    } catch {
      setNotice('삭제하지 못했어요.');
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, MoodLog[]>();
    for (const log of logs) {
      const d = log.recordedAt.slice(0, 10);
      const arr = map.get(d) || [];
      arr.push(log);
      map.set(d, arr);
    }
    return Array.from(map.entries());
  }, [logs]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>땅콩 기분</h1>
          <p className={styles.subtitle}>5단계 기분 체크 · 위치·일기와 자동 매칭</p>
        </div>
        {summary && (
          <div className={styles.todayPill}>오늘 {summary.todayCount}건</div>
        )}
      </header>

      {notice && <div className={styles.notice}>{notice}</div>}

      <section className={styles.pickerCard} aria-label="지금 기분 선택">
        <h2 className={styles.pickerTitle}>지금 기분은 어떤가요?</h2>
        <div className={styles.scaleHint}>
          <span>화남</span>
          <span>신남</span>
        </div>
        <div className={styles.moodGrid}>
          {MOOD_OPTIONS.map(opt => (
            <button
              key={opt.key}
              type="button"
              className={styles.moodBtn}
              style={{ background: opt.bg, borderColor: opt.border }}
              disabled={savingMood !== null}
              onClick={() => void handlePickMood(opt.key)}
            >
              <img src={opt.img} alt={opt.label} className={styles.moodImg} />
              <span className={styles.moodLabel}>{opt.label}</span>
              <span className={styles.moodShort}>{savingMood === opt.key ? '저장 중…' : opt.shortDesc}</span>
            </button>
          ))}
        </div>
      </section>

      {supportsLock && lockStatus && (
        <section className={styles.lockCard} aria-label="잠금화면 설정">
          <div className={styles.lockRow}>
            <div className={styles.lockText}>
              <div className={styles.lockTitle}>잠금화면 기분 체크</div>
              <div className={styles.lockDesc}>
                화면을 켤 때 땅콩 기분 선택창을 띄워요 (이 폰에서만 켜짐)
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={lockStatus.enabled}
              className={`${styles.switchBtn} ${lockStatus.enabled ? styles.switchOn : ''}`}
              disabled={lockBusy}
              onClick={() => void handleToggleLock()}
            >
              <span className={styles.switchKnob} />
            </button>
          </div>

          <div className={styles.cooldownRow}>
            <span className={styles.cooldownLabel}>표시 주기</span>
            <div className={styles.chips}>
              {COOLDOWN_CHOICES.map(ch => (
                <button
                  key={ch.value}
                  type="button"
                  className={`${styles.chip} ${lockStatus.cooldownMinutes === ch.value ? styles.chipActive : ''}`}
                  disabled={lockBusy}
                  onClick={() => void handleCooldown(ch.value)}
                >
                  {ch.label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.lockActions}>
            <button
              type="button"
              className={`${styles.actionBtn} ${!lockStatus.hasOverlayPermission ? styles.actionWarn : ''}`}
              onClick={() => void backup.openOverlaySettings()}
            >
              {lockStatus.hasOverlayPermission ? '다른 앱 위에 표시 허용됨' : '다른 앱 위에 표시 허용하기'}
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => void backup.openBatterySettings()}
            >
              배터리 제한 해제
            </button>
            <button
              type="button"
              className={styles.previewBtn}
              onClick={() => void backup.previewMoodLock()}
            >
              미리보기
            </button>
          </div>
        </section>
      )}

      {error ? (
        <div className={styles.errorBox}>
          <div>{error}</div>
          <button type="button" className={styles.retryBtn} onClick={() => { setLoading(true); void loadAll(); }}>
            다시 시도
          </button>
        </div>
      ) : loading ? (
        <div className={styles.empty}>불러오는 중…</div>
      ) : grouped.length === 0 ? (
        <div className={styles.empty}>
          아직 기록된 땅콩 기분이 없어요.<br />위 캐릭터를 눌러 첫 기분을 남겨 보세요.
        </div>
      ) : (
        <div className={styles.groups}>
          {grouped.map(([date, items]) => (
            <section key={date} className={styles.dateGroup}>
              <div className={styles.dateHead}>
                <span className={styles.dateLabel}>{date}</span>
                <Link to={`/story/${date}`} className={styles.storyLink}>
                  이날 일기 보기 ›
                </Link>
              </div>
              <div className={styles.list}>
                {items.map(log => {
                  const meta = MOOD_BY_KEY[log.mood] || MOOD_BY_KEY.happy;
                  const time = log.recordedAt.slice(11, 16);
                  const draft = memoDrafts[log.id];
                  const memoVal = draft !== undefined ? draft : log.memo;
                  return (
                    <article key={log.id} className={styles.logCard}>
                      <div className={styles.logTop}>
                        <div className={styles.logIconWrap} style={{ background: meta.bg }}>
                          <img src={meta.img} alt={meta.label} className={styles.logIcon} />
                        </div>
                        <div className={styles.logBody}>
                          <div className={styles.logTitleRow}>
                            <span className={styles.logMoodName}>{meta.label}</span>
                            <span className={styles.logTime}>{time}</span>
                            {log.userName && <span className={styles.logUser}>{log.userName}</span>}
                          </div>
                          {log.placeName && (
                            <div className={styles.logPlace}>📍 {log.placeName}</div>
                          )}
                        </div>
                      </div>
                      <div className={styles.memoRow}>
                        <input
                          type="text"
                          className={styles.memoInput}
                          placeholder="짧은 메모"
                          value={memoVal}
                          onChange={e => setMemoDrafts(prev => ({ ...prev, [log.id]: e.target.value }))}
                        />
                        {draft !== undefined && draft !== log.memo && (
                          <button type="button" className={styles.saveBtn} onClick={() => void handleSaveMemo(log.id)}>
                            저장
                          </button>
                        )}
                        <button type="button" className={styles.delBtn} onClick={() => void handleDelete(log.id)}>
                          삭제
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
