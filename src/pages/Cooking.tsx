import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type CookingData, type CookingItem, type User } from '../api';
import CookAddSheet from '../components/cooking/CookAddSheet';
import CookCupModal from '../components/cooking/CookCupModal';
import { BowlArt, CookViewer, dateLabel } from '../components/cooking/common';
import { showToast } from '../components/ui/Toast';
import { COOK_AUTO_MIN } from '../lib/cookAutoOpen';
import { combineOrders, onlyNewLeft, picksLeft, question, type CookState } from '../lib/cookRank';
import { loadCooking, removeCookingPhoto, useCooking } from '../lib/cookStore';
import { withSubject } from '../lib/josa';
import styles from './Cooking.module.css';

type Tab = 'me' | 'other' | 'both';

interface Step { title: string; desc: string; button: string | null }

/** 지금 할 일: 제목·설명과 큰 버튼 문구(없으면 버튼 없음). cook = 매길 사람에게 드러낼 요리한 사람 이름 */
function nextStep(count: number, state: CookState | null, cook: string): Step {
  const q = state && question(state);
  if (!state || !q || (q.kind === 'cup' && q.done === 0)) {
    return count < 2
      ? { title: '한 장만 더 있으면 시작할 수 있어요', desc: '요리 사진이 두 장부터 월드컵을 할 수 있어요.', button: null }
      : { title: `${cook ? `${cook}표 ` : ''}집밥 ${count}장 중 최고는?`, desc: `둘씩 보고 더 맛있었던 쪽을 골라요. ${count - 1}번이면 1등이 나와요.`, button: '월드컵 시작하기' };
  }
  if (q.kind === 'cup') {
    return {
      title: `월드컵 하는 중 · ${q.round}${q.matches > 1 ? ` ${q.match}/${q.matches}` : ''}`,
      desc: `이제 ${q.total - q.done}번만 더 고르면 1등이 나와요.`, button: '이어서 하기',
    };
  }
  if (q.kind === 'winner') return { title: '1등을 정할 차례예요', desc: '결승까지 다 골랐어요. 확인만 하면 돼요.', button: '이어서 하기' };
  if (q.kind === 'done') return { title: '순위를 모두 정했어요', desc: '새 요리 사진을 넣으면 그 사진 자리만 찾아 끼워요.', button: null };
  const n = state.queue.length;
  const about = `약 ${picksLeft(state)}번`;
  return onlyNewLeft(state)
    ? { title: `새 요리가 ${n}장 있어요`, desc: `${about}만 고르면 순위에 끼워 넣어요.`, button: `새 요리 ${n}장 순위 정하기` }
    : { title: '1등은 정했어요', desc: '나머지는 하나씩 자리를 찾아요. 하다가 멈춰도 돼요.', button: `남은 순위 정하기 (${n}장, ${about})` };
}

/** 요리한 사람에게는 상대가 어디까지 정했는지가 먼저다. 버튼은 자기 순위를 매기는 것. */
function cookStep(count: number, other: CookingData['other'], name: string, mine: Step, myStarted: boolean): Step {
  const button = mine.button && (myStarted ? '내 순위 이어서 정하기' : '내 순위도 정하기');
  const who = withSubject(name);
  if (!other?.started) {
    return {
      title: `${name} 순위를 기다리고 있어요`,
      desc: `${count < COOK_AUTO_MIN ? `요리 사진이 ${COOK_AUTO_MIN}장 모이면 ` : ''}${who} 앱에 들어올 때 월드컵이 떠요.`,
      button,
    };
  }
  const n = other.order.length;
  if (n === 0) return { title: `${who} 1등을 뽑고 있어요`, desc: `요리 ${count}장으로 월드컵을 하는 중이에요.`, button };
  if (n < count) return { title: `${who} 순위를 정하고 있어요`, desc: `${count}장 중 ${n}장까지 정했어요.`, button };
  return { title: `${who} 순위를 모두 정했어요`, desc: '새 요리 사진을 넣으면 그 사진 자리만 찾아 끼워요.', button };
}

export default function Cooking({ user }: { user: User }) {
  const { status, data } = useCooking(user.id);
  const [picked, setTab] = useState<Tab | null>(null);
  // 요리한 사람은 상대가 매긴 순위를 보러 온다
  const tab = picked ?? (data?.judge === false ? 'other' : 'me');
  const [cup, setCup] = useState(false);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);

  const mine = data?.me.state?.order ?? [];
  const others = data?.other?.order ?? [];
  // 서버의 combined는 마지막으로 받아 온 때의 것이라, 방금 고른 것까지 넣어 다시 합친다
  const both = useMemo(() => combineOrders(mine, others), [mine, others]);
  const otherName = data?.other?.name ?? '상대';
  const orders: Record<Tab, number[]> = { me: mine, other: others, both };
  const order = orders[tab];

  const items = data?.items ?? [];
  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items]);
  const ranked = order.map(id => byId.get(id)).filter((i): i is CookingItem => !!i);
  const rest = items.filter(i => !order.includes(i.id));
  const started = !!data?.me.state && (data.me.state.phase === 'rank' || data.me.state.results.length > 0);
  const mineStep = nextStep(items.length, data?.me.state ?? null, data?.judge ? data.cook : '');
  const step = data?.judge === false ? cookStep(items.length, data.other, otherName, mineStep, started) : mineStep;

  const tile = (item: CookingItem, rank: number | null) => {
    const top = rank !== null && rank <= 3;
    return (
      <button key={item.id} type="button" className={styles.tile} data-rank={top ? rank : undefined} onClick={() => setViewing(item.id)}
        aria-label={`${rank ? `${rank}위 ` : ''}${dateLabel(item.date)} 요리 크게 보기`}>
        <img src={api.cookingPhotoUrl(item.id, top ? 640 : undefined)} alt="" loading="lazy" decoding="async" />
        {rank !== null && <b>{rank}{top && '위'}</b>}
        <span>{dateLabel(item.date)}</span>
      </button>
    );
  };

  let content: ReactNode;
  if (!data) {
    content = status === 'error' ? (
      <div className="app-error-state" role="alert">
        <div className="app-error-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
        </div>
        <p className="app-error-title">순위를 불러오지 못했어요</p>
        <p className="app-error-desc">잠시 후 다시 시도해 주세요.</p>
        <button type="button" className="app-error-btn" onClick={() => void loadCooking(user.id)}>다시 시도</button>
      </div>
    ) : (
      <div aria-label="불러오는 중">
        <div className={`${styles.skeleton} ${styles.skeletonCard}`} />
        <div className={styles.grid}>{Array.from({ length: 9 }, (_, i) => <div key={i} className={`${styles.skeleton} ${styles.skeletonTile}`} />)}</div>
      </div>
    );
  } else if (items.length === 0) {
    content = (
      <div className={styles.empty}>
        <BowlArt />
        <h2>아직 요리 사진이 없어요</h2>
        <p>집에서 해 먹은 요리 사진을 골라 넣으면<br />둘이 저마다 순위를 매길 수 있어요.</p>
        <button type="button" className={styles.primary} onClick={() => setAdding(true)}>요리 사진 추가</button>
      </div>
    );
  } else {
    content = (
      <>
        <section className={styles.card}>
          <BowlArt />
          <div className={styles.cardText}>
            <h2>{step.title}</h2>
            <p>{step.desc}</p>
          </div>
          <div className={styles.actions}>
            {step.button && <button type="button" className={styles.primary} onClick={() => setCup(true)}>{step.button}</button>}
            <button type="button" className={styles.secondary} onClick={() => setAdding(true)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              요리 사진 추가
            </button>
          </div>
        </section>

        <div className={styles.segment} role="tablist" aria-label="누구 순위를 볼지">
          {([['me', '내 순위'], ['other', `${otherName} 순위`], ['both', '합쳐서']] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>

        {ranked.length > 0 && (
          <>
            {tab === 'both' && (mine.length === 0 || others.length === 0) && (
              <p className={styles.hint}>아직 {mine.length === 0 ? '내' : otherName} 순위가 없어서 {mine.length === 0 ? otherName : '내'} 순위만 보여요.</p>
            )}
            <div className={styles.top}>{ranked.slice(0, 3).map((item, i) => tile(item, i + 1))}</div>
            <div className={styles.grid}>{ranked.slice(3).map((item, i) => tile(item, i + 4))}</div>
          </>
        )}
        {ranked.length === 0 && (
          <p className={styles.none}>
            {tab === 'other' ? (data.other?.started ? '아직 1등을 뽑는 중이에요' : '아직 순위를 정하지 않았어요') : tab === 'both' ? '아직 정한 순위가 없어요' : '월드컵에서 1등을 뽑으면 여기에 순위가 생겨요'}
          </p>
        )}
        {rest.length > 0 && (
          <section className={styles.rest}>
            <h3>순위 미정 {rest.length}장</h3>
            <div className={styles.grid}>{rest.map(item => tile(item, null))}</div>
          </section>
        )}
      </>
    );
  }

  const shown = viewing !== null ? byId.get(viewing) : undefined;
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link to="/all" className={styles.back} aria-label="전체로 돌아가기">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </Link>
        <h1>집밥 월드컵</h1>
      </header>
      {content}

      {shown && (
        <CookViewer key={shown.id} id={shown.id} onClose={() => setViewing(null)}>
          <PhotoInfo
            date={dateLabel(shown.date)}
            ranks={([['내 순위', mine], [`${otherName} 순위`, others], ['합쳐서', both]] as const).map(([label, list]) => {
              const i = list.indexOf(shown.id);
              return `${label} ${i >= 0 ? `${i + 1}위` : '미정'}`;
            })}
            onRemove={async () => {
              try {
                await removeCookingPhoto(shown.id);
                setViewing(null);
                showToast('후보에서 뺐어요', 'info');
              } catch {
                showToast('빼지 못했어요. 다시 눌러 주세요');
              }
            }}
          />
        </CookViewer>
      )}
      {adding && <CookAddSheet existing={new Set(items.map(i => i.id))} onClose={() => setAdding(false)} />}
      {cup && <CookCupModal intro={!started} onClose={() => setCup(false)} onShowRanking={() => { setCup(false); setTab('me'); }} />}
    </div>
  );
}

function PhotoInfo({ date, ranks, onRemove }: { date: string; ranks: string[]; onRemove: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (asking) {
    return (
      <div role="alertdialog" aria-label="후보에서 빼기">
        <p className={styles.ask}>후보에서 뺄까요?<small>두 사람 순위에서 같이 빠져요. 사진은 갤러리에 그대로 있어요.</small></p>
        <div className={styles.askButtons}>
          <button type="button" onClick={() => setAsking(false)}>취소</button>
          <button type="button" className={styles.danger} disabled={busy} onClick={() => { setBusy(true); void onRemove().finally(() => setBusy(false)); }}>빼기</button>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.info}>
      <p><strong>{date}</strong>{ranks.map(r => <span key={r}>{r}</span>)}</p>
      <button type="button" onClick={() => setAsking(true)}>후보에서 빼기</button>
    </div>
  );
}
