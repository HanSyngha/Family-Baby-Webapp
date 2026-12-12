import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type User, type HomeSummary } from '../api';
import styles from './Home.module.css';
import Icon from '../components/ui/Icon';
import GoogleMark from '../components/ui/GoogleMark';
import BackupProgress from '../components/home/BackupProgress';
import { summarizeStory } from '../lib/storyFormat';

interface Props {
  user: User;
}

function timeAgo(dateStr: string): string {
  const now = new Date();
  const d = new Date(dateStr.replace(' ', 'T'));
  const diffMin = Math.floor((now.getTime() - d.getTime()) / 60000);
  if (diffMin < 1) return '방금';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}시간 전`;
  return `${Math.floor(diffH / 24)}일 전`;
}

// 787분처럼 단위 없이 큰 수를 던지지 않는다. 사람이 읽는 단위로 바꾼다.
function fmtDuration(min: number): string {
  if (!min) return '0분';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

function daysSince(birthDate: string): number {
  const bd = new Date(birthDate);
  return Math.floor((Date.now() - bd.getTime()) / 86400000) + 1;
}

function babyAge(birthDate: string): string {
  const bd = new Date(birthDate);
  const now = new Date();
  const months = (now.getFullYear() - bd.getFullYear()) * 12 + now.getMonth() - bd.getMonth();
  if (months < 1) {
    const days = Math.floor((now.getTime() - bd.getTime()) / 86400000);
    return `${days}일`;
  }
  if (months < 24) return `${months}개월`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return rem > 0 ? `${years}세 ${rem}개월` : `${years}세`;
}

function formatEventTime(startAt: string, allDay: boolean): string {
  if (allDay) return '종일';
  const parts = startAt.split(' ');
  if (parts.length < 2) return startAt;
  const time = parts[1].split(':');
  return `${time[0]}:${time[1]}`;
}

function formatEventDate(startAt: string): string {
  const parts = startAt.split(' ')[0].split('-');
  if (parts.length < 3) return startAt;
  return `${parseInt(parts[1])}/${parseInt(parts[2])}`;
}

const LS_BREAST_TIMER = 'peanut_breast_timer';

export default function Home({ user }: Props) {
  const navigate = useNavigate();
  const [data, setData] = useState<HomeSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [breastActive, setBreastActive] = useState<{ side: string; startedAt: number } | null>(null);

  // Check if breast timer is already running
  useEffect(() => {
    const saved = localStorage.getItem(LS_BREAST_TIMER);
    if (saved) {
      try { setBreastActive(JSON.parse(saved)); } catch { /* ignore */ }
    }
  }, []);

  const startBreast = (side: 'left' | 'right') => {
    const now = Date.now();
    const timer = { startedAt: now, side, isPaused: false, accumulatedMs: 0, lastResumedAt: now };
    localStorage.setItem(LS_BREAST_TIMER, JSON.stringify(timer));
    navigate('/parenting');
  };

  useEffect(() => {
    api.getHomeSummary()
      .then(setData)
      .catch(err => console.error('[Home] Load error:', err))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className={styles.layout}>
        <div className={styles.pageHeader}>
          <div className={styles.brand}>
            <div className={styles.brandBlock}>
              <img src="/icons/logo-web.png" alt="" className={styles.pageLogo} />
              <span className={styles.brandName}>땅콩패밀리</span>
            </div>
            <h1 className={styles.pageTitle}>홈</h1>
          </div>
        </div>
        <div className={styles.loading}><div className={styles.loadingSpinner} /></div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className={styles.layout}>
        <div className={styles.pageHeader}>
          <div className={styles.brand}>
            <div className={styles.brandBlock}>
              <img src="/icons/logo-web.png" alt="" className={styles.pageLogo} />
              <span className={styles.brandName}>땅콩패밀리</span>
            </div>
            <h1 className={styles.pageTitle}>홈</h1>
          </div>
        </div>
        <div className={styles.emptyText}>데이터를 불러오지 못했어요</div>
      </div>
    );
  }

  const { upcomingBirthdays, todayEvents, upcomingEvents, todoSummary, todayNote } = data;
  const babySummaries = data.babySummaries || [];
  const showTodayNote = !!user.notesEnabled && !!todayNote;
  const todaySummary = summarizeStory(todayNote?.text);
  const todayNoteTime = todayNote?.updatedAt
    ? (() => {
        const m = todayNote.updatedAt.match(/^\d{4}-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/);
        return m ? `${m[1]}/${m[2]} ${m[3]}` : todayNote.updatedAt.slice(0, 16);
      })()
    : '';

  return (
    <div className={styles.layout}>
      {/* Header */}
      <div className={styles.pageHeader}>
        <div className={styles.brand}>
          <div className={styles.brandBlock}>
            <img src="/icons/logo-web.png" alt="" className={styles.pageLogo} />
            <span className={styles.brandName}>땅콩패밀리</span>
          </div>
          <h1 className={styles.pageTitle}>홈</h1>
        </div>
        <div className={styles.greeting}>
          {user.profileImage
            ? <img src={user.profileImage} alt="" className={styles.userAvatar} />
            : <div className={styles.userAvatarFallback}>{user.name[0]}</div>
          }
        </div>
      </div>

      {/* 원본 백업 진행률 — 맨 위. '내 사진이 진짜 서버에 있나'가 가장 먼저 나와야 할 답이다. */}
      <BackupProgress />

      {/* 타임라인: 처음부터 지금까지 큰 일을 훑어 그날 앨범으로 */}
      <button type="button" className={`${styles.card} ${styles.movesCard}`} onClick={() => navigate('/timeline')}>
        <span className={`${styles.movesIcon} ${styles.timelineIcon}`} aria-hidden="true">🕰️</span>
        <span className={styles.movesText}>
          <span className={styles.cardTitle}>타임라인</span>
          <span className={styles.movesSub}>지나온 날들을 훑어보고 그날 앨범으로</span>
        </span>
        <span className={styles.cardArrow}>›</span>
      </button>

      {/* 오늘의 이동: 오늘 찍은 곳을 지도로 */}
      <button type="button" className={`${styles.card} ${styles.movesCard}`} onClick={() => navigate('/moves/today')}>
        <span className={styles.movesIcon} aria-hidden="true">🗺️</span>
        <span className={styles.movesText}>
          <span className={styles.cardTitle}>오늘의 이동</span>
          <span className={styles.movesSub}>오늘 찍은 곳을 지도로 이어 봐요</span>
        </span>
        <span className={styles.cardArrow}>›</span>
      </button>

      {/* 관리자 전용: 오늘 한 줄 카드 (홈 위쪽, 눈에 잘 띄는 위치) */}
      {showTodayNote && todayNote && (
        <div
          className={`${styles.card} ${styles.todayNoteCard} ${styles.cardStagger1}`}
          onClick={() => navigate(`/story/${todayNote.date}`)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate(`/story/${todayNote.date}`);
            }
          }}
        >
          <div className={styles.cardHeader}>
            <span className={styles.todayNoteIconBadge} aria-hidden="true">✎</span>
            <span className={styles.cardTitle}>오늘 한 줄</span>
            <span className={styles.cardArrow}>›</span>
          </div>

          {todaySummary.hasContent ? (
            <>
              <p className={styles.todayNoteText}>
                {todaySummary.heading || `사진 ${todaySummary.photoCount}`}
                {todaySummary.heading && todaySummary.photoCount > 0 && (
                  <span className={styles.todayNotePhotoBadge}> · 사진 {todaySummary.photoCount}</span>
                )}
              </p>
              {todayNote.updatedBy && todayNoteTime && (
                <div className={styles.todayNoteMeta}>
                  마지막: {todayNote.updatedBy.name} · {todayNoteTime}
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              className={styles.todayNoteCta}
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/story/${todayNote.date}`);
              }}
            >
              <span aria-hidden="true">✎</span>
              <span>오늘 이야기 남기기</span>
            </button>
          )}

          <div className={styles.todayNotePhotos}>
            {todayNote.photoTotal > 0 ? (
              <>
                오늘 사진 {todayNote.photoTotal}장 · {todayNote.photoNoted}장 기록
                {todayNote.photoTotal > todayNote.photoNoted && (
                  <span className={styles.todayNoteUnnoted}>
                    {' '}({todayNote.photoTotal - todayNote.photoNoted}장 미기록)
                  </span>
                )}
              </>
            ) : (
              '오늘 공유된 사진이 아직 없어요'
            )}
          </div>
        </div>
      )}

      {/* Baby Summaries (youngest first, always on top) */}
      {babySummaries.map((bs) => (
        <div key={bs.babyId} className={`${styles.card} ${styles.cardStagger1}`} onClick={() => navigate('/parenting')}>
          <div className={styles.cardHeader}>
            <Icon name="baby" size={19} className={styles.cardIcon} />
            <span className={styles.cardTitle}>{bs.babyName}</span>
            <span className={styles.cardArrow}>›</span>
          </div>

          {bs.babyBirthDate && (
            <div className={styles.babyDays}>
              <span className={styles.babyDaysNum}>{daysSince(bs.babyBirthDate)}</span>
              <span className={styles.babyDaysUnit}>일째</span>
              <span className={styles.babyDaysAge}>{babyAge(bs.babyBirthDate)}</span>
            </div>
          )}

          {/* Quick Breast Feeding inside baby card */}
          <div className={styles.quickFeedingInCard}>
            {breastActive ? (
              <button className={styles.quickFeedingActive} onClick={(e) => { e.stopPropagation(); navigate('/parenting'); }}>
                <span className={styles.quickFeedingPulse} />
                <Icon name="breast" size={19} className={styles.quickFeedingIcon} />
                <span className={styles.quickFeedingText}>
                  수유 중 ({breastActive.side === 'left' ? '왼쪽' : '오른쪽'})
                </span>
                <span className={styles.quickFeedingArrow}>›</span>
              </button>
            ) : (
              <div className={styles.quickFeedingBtns}>
                <button className={styles.quickFeedingBtn} onClick={(e) => { e.stopPropagation(); startBreast('left'); }}>
                  <Icon name="breast" size={19} className={styles.quickFeedingIcon} />
                  <span className={styles.quickFeedingLabel}>왼쪽 시작</span>
                </button>
                <button className={styles.quickFeedingBtn} onClick={(e) => { e.stopPropagation(); startBreast('right'); }}>
                  <Icon name="breast" size={19} className={styles.quickFeedingIcon} />
                  <span className={styles.quickFeedingLabel}>오른쪽 시작</span>
                </button>
              </div>
            )}
          </div>

          <div className={styles.babyToday}>
            오늘 수유 {bs.todayFeedingCount}회
            {bs.totalFormulaMl > 0 && <> · 분유 {bs.totalFormulaMl}ml</>}
            {bs.totalSleepMin > 0 && <> · 잠 {fmtDuration(bs.totalSleepMin)}</>}
          </div>

          {(bs.lastFeeding || bs.lastSleep) && (
            <div className={styles.babyRecent}>
              {bs.lastFeeding && (
                <div className={styles.babyRecentItem}>
                  <Icon name="bottle" size={16} className={styles.babyRecentIcon} />
                  <span className={styles.babyRecentText}>
                    마지막 수유 {timeAgo(bs.lastFeeding.startedAt)}
                    {bs.lastFeeding.type === 'formula' && bs.lastFeeding.amountMl
                      ? ` · ${bs.lastFeeding.amountMl}ml`
                      : ''
                    }
                  </span>
                </div>
              )}
              {bs.lastSleep && (
                <div className={styles.babyRecentItem}>
                  <Icon name="moon" size={16} className={styles.babyRecentIcon} />
                  <span className={styles.babyRecentText}>
                    {bs.lastSleep.endedAt
                      ? `마지막 수면 ${timeAgo(bs.lastSleep.endedAt)} · ${bs.lastSleep.durationSec ? Math.floor(bs.lastSleep.durationSec / 60) + '분' : ''}`
                      : '수면 중...'
                    }
                  </span>
                </div>
              )}
            </div>
          )}

          {(bs.feedingPrediction || bs.sleepPrediction) && (
            <div className={styles.predictions}>
              {bs.feedingPrediction && (
                <div className={styles.predictionChip}>
                  <Icon name="bottle" size={14} /> 다음 수유 <strong>{bs.feedingPrediction.predictedAt.split(' ')[1]?.slice(0, 5) || bs.feedingPrediction.predictedAt}</strong>
                </div>
              )}
              {bs.sleepPrediction && (
                <div className={styles.predictionChip}>
                  <Icon name="moon" size={14} /> 다음 수면 <strong>{bs.sleepPrediction.predictedAt.split(' ')[1]?.slice(0, 5) || bs.sleepPrediction.predictedAt}</strong>
                </div>
              )}
            </div>
          )}
        </div>
      ))}

      {/* Birthday Section */}
      {upcomingBirthdays.length > 0 && (
        <div className={`${styles.card} ${styles.cardStagger2}`}>
          <div className={styles.cardHeader}>
            <Icon name="cake" size={19} className={styles.cardIcon} />
            <span className={styles.cardTitle}>생일</span>
          </div>
          <div className={styles.birthdayList}>
            {upcomingBirthdays.map((b, i) => (
              <div key={i} className={styles.birthdayItem}>
                <Icon name={b.type === 'baby' ? 'baby' : 'cake'} size={17} className={styles.birthdayIcon} />
                <div className={styles.birthdayInfo}>
                  <div className={styles.birthdayName}>{b.name}</div>
                  <div className={styles.birthdayDate}>{b.monthDay}</div>
                </div>
                <div className={styles.birthdayDday}>
                  {b.daysUntil === 0
                    ? <span className={styles.birthdayToday}>오늘!</span>
                    : <span className={styles.birthdayCount}>D-{b.daysUntil}</span>
                  }
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Today's Events */}
      <div className={`${styles.card} ${styles.cardStagger3}`} onClick={() => navigate('/life', { state: { tab: 'calendar' } })}>
        <div className={styles.cardHeader}>
          <Icon name="calendar" size={19} className={styles.cardIcon} />
          <span className={styles.cardTitle}>오늘 일정</span>
          <span className={styles.cardArrow}>›</span>
        </div>
        {todayEvents.length === 0 ? (
          <div className={styles.cardEmpty}>오늘 일정이 없어요</div>
        ) : (
          <div className={styles.eventList}>
            {todayEvents.map((evt, i) => (
              <div key={`today-${i}`} className={styles.eventItem}>
                <span className={styles.eventMarker}>
                  {evt.tag === 'google'
                    ? <GoogleMark size={14} label="구글 일정" />
                    : <span className={styles.eventDot} style={{ background: evt.color || 'var(--color-primary)' }} />
                  }
                </span>
                <div className={styles.eventTitle}>{evt.title}</div>
                <div className={styles.eventTime}>{formatEventTime(evt.startAt, evt.allDay)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Upcoming Events */}
      {upcomingEvents.length > 0 && (
        <div className={`${styles.card} ${styles.cardStagger4}`} onClick={() => navigate('/life', { state: { tab: 'calendar' } })}>
          <div className={styles.cardHeader}>
            <Icon name="clipboard" size={19} className={styles.cardIcon} />
            <span className={styles.cardTitle}>다가오는 일정</span>
            <span className={styles.cardArrow}>›</span>
          </div>
          <div className={styles.eventList}>
            {upcomingEvents.slice(0, 5).map((evt, i) => (
              <div key={`upcoming-${i}`} className={styles.eventItem}>
                <span className={styles.eventMarker}>
                  {evt.tag === 'google'
                    ? <GoogleMark size={14} label="구글 일정" />
                    : <span className={styles.eventDot} style={{ background: evt.color || 'var(--color-primary)' }} />
                  }
                </span>
                <div className={styles.eventTitle}>{evt.title}</div>
                <div className={styles.eventDate}>{formatEventDate(evt.startAt)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Todo Summary */}
      <div className={`${styles.card} ${styles.cardStagger5}`} onClick={() => navigate('/life', { state: { tab: 'todos' } })}>
        <div className={styles.cardHeader}>
          <Icon name="check-square" size={19} className={styles.cardIcon} />
          <span className={styles.cardTitle}>할 일</span>
          <span className={styles.cardArrow}>›</span>
        </div>
        <div className={styles.todoLine}>
          {todoSummary.activeCount === 0 && todoSummary.overdueCount === 0
            ? '남은 할 일이 없어요'
            : <>진행 중 {todoSummary.activeCount}개{todoSummary.overdueCount > 0 && <span className={styles.todoOverdue}> · 마감 지남 {todoSummary.overdueCount}개</span>}</>}
        </div>
      </div>
    </div>
  );
}
