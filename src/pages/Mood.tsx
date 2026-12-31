import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type MoodKey, type MoodLog, type MoodSummary, type NamkongCard, type NamkongCardKey, type User } from '../api';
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

const NAMKONG_OPTIONS: ReadonlyArray<{
  key: NamkongCardKey;
  label: string;
  message: string;
  gif: string;
  bg: string;
  border: string;
}> = [
  { key: 'apology', label: '사과 보내기', message: '남콩 님께서 사과를 보내셨습니다', gif: '/icons/namkong/apology.gif', bg: '#FEE2E2', border: '#FCA5A5' },
  { key: 'heart', label: '하트 보내기', message: '남콩 님께서 하트를 보내셨습니다', gif: '/icons/namkong/heart.gif', bg: '#FCE7F3', border: '#F9A8D4' },
  { key: 'spine', label: '등꼴 나눠주기', message: '남콩 님께서 등꼴을 내 놓았습니다', gif: '/icons/namkong/spine.gif', bg: '#FEF3C7', border: '#FCD34D' },
  { key: 'bow', label: '그랜절', message: '남콩 님께서 엉덩이를 하늘 높이 들어 머리의 상대적 낮음을 표현하셨습니다', gif: '/icons/namkong/bow.gif', bg: '#E0F2FE', border: '#7DD3FC' },
];

const DDANGKONG_OPTIONS: ReadonlyArray<{
  key: NamkongCardKey;
  label: string;
  message: string;
  gif: string;
  bg: string;
  border: string;
}> = [
  { key: 'bored', label: '심심풀이 땅콩', message: '땅콩이 심심풀이 땅콩을 자처했습니다.', gif: '/icons/namkong/bored.gif', bg: '#FEF3C7', border: '#FCD34D' },
  { key: 'lookup', label: '짜리몽땅콩', message: '짜리몽땅콩이 남콩을 올려다봅니다.', gif: '/icons/namkong/lookup.gif', bg: '#FCE7F3', border: '#F9A8D4' },
  { key: 'massage', label: '다리 주물러줘', message: '땅콩이 다리를 주물러달라고 내밉니다.', gif: '/icons/namkong/massage.gif', bg: '#DCFCE7', border: '#86EFAC' },
  { key: 'lost', label: '길 잃은 땅콩', message: '땅콩이 남콩이 없어 길을 잃었습니다.', gif: '/icons/namkong/lost.gif', bg: '#E0F2FE', border: '#7DD3FC' },
];

const CARD_BY_KEY: Record<NamkongCardKey, (typeof NAMKONG_OPTIONS)[number]> = Object.fromEntries(
  [...NAMKONG_OPTIONS, ...DDANGKONG_OPTIONS].map(c => [c.key, c]),
) as Record<NamkongCardKey, (typeof NAMKONG_OPTIONS)[number]>;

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

export default function Mood({ user }: { user: User }) {
  const senderRole: 'namkong' | 'ddangkong' | null =
    user.id === 1 ? 'namkong' : user.id === 3 ? 'ddangkong' : null;
  const isCardSender = senderRole !== null;
  const cardOptions = senderRole === 'ddangkong' ? DDANGKONG_OPTIONS : NAMKONG_OPTIONS;
  const targetName = senderRole === 'ddangkong' ? '승하님' : '하람님';
  const songTitle = senderRole === 'ddangkong' ? '🎵 오 슉슉남콩 같이 쏘기' : '🎵 화해쏭 같이 쏘기';
  const sectionTitle = senderRole === 'ddangkong' ? '땅콩 카드 보내기 (하람 전용)' : '남콩 카드 보내기 (승하 전용)';
  const [summary, setSummary] = useState<MoodSummary | null>(null);
  const [logs, setLogs] = useState<MoodLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingMood, setSavingMood] = useState<MoodKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [memoDrafts, setMemoDrafts] = useState<Record<number, string>>({});

  const [sentCards, setSentCards] = useState<NamkongCard[]>([]);
  const [sendingCard, setSendingCard] = useState<NamkongCardKey | null>(null);
  const [wakeSending, setWakeSending] = useState(false);
  const [hasSong, setHasSong] = useState(false);
  const [withSong, setWithSong] = useState(false);
  const [playingSong, setPlayingSong] = useState(false);
  const songAudioRef = useRef<HTMLAudioElement | null>(null);

  const supportsLock = backupHas('getMoodLockStatus');
  const supportsCardPreview = backupHas('previewNamkongCard');
  const supportsBabyWakePreview = backupHas('previewBabyWake');
  const [lockStatus, setLockStatus] = useState<MoodLockStatus | null>(null);
  const [lockBusy, setLockBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [s, l, c, songSt] = await Promise.all([
        api.getMoodSummary(),
        api.getMoodLogs({ limit: 100 }),
        senderRole ? api.getNamkongCards().catch(() => ({ cards: [] as NamkongCard[] })) : Promise.resolve(null),
        senderRole ? api.getNamkongSongStatus(senderRole).catch(() => ({ hasSong: false, size: 0 })) : Promise.resolve(null),
      ]);
      setSummary(s);
      setLogs(l.logs);
      if (c) setSentCards(c.cards);
      if (songSt) {
        setHasSong(songSt.hasSong);
        if (!songSt.hasSong) setWithSong(false);
      }
    } catch {
      setError('기분 기록을 불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  }, [senderRole]);

  useEffect(() => {
    return () => {
      if (songAudioRef.current) {
        songAudioRef.current.pause();
        songAudioRef.current = null;
      }
    };
  }, []);

  const togglePlaySong = () => {
    if (!hasSong) return;
    if (playingSong && songAudioRef.current) {
      songAudioRef.current.pause();
      songAudioRef.current.currentTime = 0;
      setPlayingSong(false);
      return;
    }
    if (!songAudioRef.current) {
      const audio = new Audio(api.namkongSongUrl(senderRole || 'namkong'));
      audio.onended = () => setPlayingSong(false);
      audio.onerror = () => {
        setPlayingSong(false);
        setNotice('노래를 재생하지 못했어요.');
      };
      songAudioRef.current = audio;
    }
    songAudioRef.current.currentTime = 0;
    void songAudioRef.current.play()
      .then(() => setPlayingSong(true))
      .catch(() => {
        setPlayingSong(false);
        setNotice('노래를 재생하지 못했어요.');
      });
  };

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
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void loadAll();
      if (supportsLock) void refreshLock();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [loadAll, supportsLock, refreshLock]);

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
      if (next.enabled && (!next.hasOverlayPermission || next.hasFullScreenIntentPermission === false)) {
        setNotice('매번 안정적으로 띄우려면 아래 [다른 앱 위에 표시]와 [전체 화면 알림] 권한을 모두 켜 주세요.');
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

  const handleSendBabyWake = async () => {
    if (user.id !== 1 || wakeSending) return;
    setWakeSending(true);
    setNotice(null);
    try {
      await api.sendBabyWake();
      setNotice('🚨 삐용삐용 짱짱님 기상! 비상 알림을 하람님 폰으로 바로 쐈어요.');
    } catch {
      setNotice('비상 알림을 보내지 못했어요.');
    } finally {
      setTimeout(() => setWakeSending(false), 3000);
    }
  };

  const handleSendCard = async (cardKey: NamkongCardKey) => {
    if (!isCardSender || sendingCard) return;
    setSendingCard(cardKey);
    setNotice(null);
    try {
      const sendWithSong = hasSong && withSong;
      await api.sendNamkongCard(cardKey, sendWithSong);
      const label = CARD_BY_KEY[cardKey].label;
      const songWord = senderRole === 'ddangkong' ? '오 슉슉남콩' : '화해쏭';
      setNotice(
        sendWithSong
          ? `「${label}」 카드를 ${songWord}과 함께 보냈어요. ${targetName} 폰 다음 잠금화면에 바로 떠요.`
          : `「${label}」 카드를 보냈어요. ${targetName} 폰 다음 잠금화면에 바로 떠요.`,
      );
      const c = await api.getNamkongCards();
      setSentCards(c.cards);
    } catch {
      setNotice('카드를 보내지 못했어요.');
    } finally {
      setSendingCard(null);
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

      {user.id === 1 && (
        <section className={styles.wakeCard} aria-label="삐용삐용 짱짱님 기상 비상 버튼">
          <div className={styles.wakeHead}>
            <img src="/icons/namkong/baby_wake.gif" alt="우는 아기 땅콩" className={styles.wakeThumb} />
            <div className={styles.wakeHeadText}>
              <h2 className={styles.wakeTitle}>🚨 삐용삐용 짱짱님 기상 (승하 전용)</h2>
              <p className={styles.wakeDesc}>
                하람님 폰이 잠겨 있든 다른 앱을 쓰고 있든 팔다리 허우적대며 우는 아기 땅콩 경광등과 삐용삐용 알람이 바로 떠요
              </p>
            </div>
          </div>
          <div className={styles.wakeActions}>
            <button
              type="button"
              className={styles.wakeBtn}
              disabled={wakeSending}
              onClick={() => void handleSendBabyWake()}
            >
              {wakeSending ? '🚨 비상 발송 완료…' : '🚨 삐용삐용 짱짱님 기상! 비상발생'}
            </button>
            {supportsBabyWakePreview && (
              <button
                type="button"
                className={styles.wakePreviewBtn}
                onClick={() => void backup.previewBabyWake?.()}
              >
                미리보기
              </button>
            )}
          </div>
        </section>
      )}

      {isCardSender && (
        <section className={styles.namkongCard} aria-label={sectionTitle}>
          <div className={styles.namkongHead}>
            <div>
              <h2 className={styles.namkongTitle}>{sectionTitle}</h2>
              <p className={styles.namkongDesc}>보내기를 누르면 기분 체크 주기와 무관하게 {targetName} 폰 다음 잠금화면에 바로 1회 떠요</p>
            </div>
          </div>

          <div className={styles.namkongSongBar}>
            <div className={styles.namkongSongInfo}>
              <span className={styles.namkongSongLabel}>{songTitle}</span>
              <span className={styles.namkongSongSub}>
                {hasSong ? '잠금화면 열릴 때 내 목소리 자동 재생' : '아직 등록된 음원이 없어요'}
              </span>
            </div>
            <div className={styles.namkongSongControls}>
              {hasSong && (
                <button
                  type="button"
                  className={styles.namkongSongPlayBtn}
                  onClick={togglePlaySong}
                >
                  {playingSong ? '⏹ 멈춤' : '▶ 듣기'}
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={withSong}
                aria-label={songTitle}
                disabled={!hasSong}
                className={`${styles.switchBtn} ${withSong ? styles.switchOn : ''}`}
                onClick={() => setWithSong(v => !v)}
              >
                <span className={styles.switchKnob} />
              </button>
            </div>
          </div>

          <div className={styles.namkongGrid}>
            {cardOptions.map(opt => (
              <div
                key={opt.key}
                className={styles.namkongItem}
                style={{ background: opt.bg, borderColor: opt.border }}
              >
                <img src={opt.gif} alt={opt.label} className={styles.namkongGif} />
                <div className={styles.namkongLabel}>{opt.label}</div>
                <div className={styles.namkongMsg}>{opt.message}</div>
                <div className={styles.namkongActions}>
                  <button
                    type="button"
                    className={styles.namkongSendBtn}
                    disabled={sendingCard !== null}
                    onClick={() => void handleSendCard(opt.key)}
                  >
                    {sendingCard === opt.key ? '보내는 중…' : '보내기'}
                  </button>
                  {supportsCardPreview && (
                    <button
                      type="button"
                      className={styles.namkongPreviewBtn}
                      onClick={() => void backup.previewNamkongCard({ cardKey: opt.key, withSong: hasSong && withSong })}
                    >
                      미리보기
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {sentCards.length > 0 && (
            <div className={styles.namkongHistory}>
              <div className={styles.namkongHistoryTitle}>최근 보낸 카드</div>
              <div className={styles.namkongHistoryList}>
                {sentCards.slice(0, 5).map(c => {
                  const meta = CARD_BY_KEY[c.cardKey];
                  const sentTime = c.createdAt.slice(5, 16).replace('-', '/');
                  const seenTime = c.seenAt ? c.seenAt.slice(11, 16) : '';
                  return (
                    <div key={c.id} className={styles.namkongHistoryRow}>
                      <span className={styles.namkongHistoryLabel}>
                        {c.withSong ? '🎵 ' : ''}{meta?.label || c.cardKey} · {sentTime}
                      </span>
                      <span
                        className={`${styles.namkongBadge} ${c.status === 'seen' ? styles.namkongBadgeSeen : styles.namkongBadgePending}`}
                      >
                        {c.status === 'seen' ? `확인함 ${seenTime}` : '전달 대기'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {supportsLock && lockStatus && (
        <section className={styles.lockCard} aria-label="잠금화면 설정">
          <div className={styles.lockRow}>
            <div className={styles.lockText}>
              <div className={styles.lockTitle}>잠금화면 기분 체크</div>
              <div className={styles.lockDesc}>
                화면을 켤 때 땅콩 기분 선택창을 띄워요 (꺼도 남콩·땅콩 카드는 바로 뜸)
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
            {backupHas('openFullScreenIntentSettings') && (
              <button
                type="button"
                className={`${styles.actionBtn} ${lockStatus.hasFullScreenIntentPermission === false ? styles.actionWarn : ''}`}
                onClick={() => void backup.openFullScreenIntentSettings()}
              >
                {lockStatus.hasFullScreenIntentPermission === false ? '전체 화면 알림 허용하기' : '전체 화면 알림 허용됨'}
              </button>
            )}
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
