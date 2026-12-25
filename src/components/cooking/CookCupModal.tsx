import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import { canUndo, confirmWinner, onlyNewLeft, pick, picksLeft, question, startCup, undo } from '../../lib/cookRank';
import { cookState, updateCookState, useCookSnapshot } from '../../lib/cookStore';
import { withSubject } from '../../lib/josa';
import { BowlArt, CloseIcon, CookPhoto, CookViewer, dateLabel, useOverlay } from './common';
import styles from './CookCupModal.module.css';

interface Props {
  /** 안내부터 보일지(처음이면 시작, 하던 중이면 남은 것). '이어서 하기'로 열면 바로 대결로 간다 */
  intro: boolean;
  onClose: () => void;
  onShowRanking: () => void;
}

/** 새 화면이 뜬 뒤 이만큼은 누름을 받지 않는다 — 한 번 더 누른 것이 다음 대결을 고르지 않게(땅콩땅콩 짱짱월드컵과 같은 값) */
const SETTLE_MS = 700;
/** 고른 쪽을 보여 주는 시간 */
const CHOSEN_MS = 420;
/** 한 번 고르는 데 걸리는 시간 어림(안내 문구용) */
const SEC_PER_PICK = 5;

export default function CookCupModal({ intro, onClose, onShowRanking }: Props) {
  const { data } = useCookSnapshot();
  const items = data?.items ?? [];
  const state = data?.me.state ?? null;
  /** 매길 사람에게는 누구 요리인지 드러낸다 */
  const cook = data?.judge ? data.cook : '';
  const [playing, setPlaying] = useState(!intro);
  const [justWon, setJustWon] = useState(false);
  const [chosen, setChosen] = useState<0 | 1 | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const readyAt = useRef(0);
  const [wide] = useState(() => window.matchMedia('(min-width: 720px)').matches);

  useOverlay(onClose, 'cook-cup');
  useEffect(() => () => clearTimeout(timer.current), []);

  const q = state ? question(state) : null;
  const match = q?.kind === 'cup' || q?.kind === 'rank' ? q : null;
  const screen = q?.kind === 'winner' ? 'winner' : q?.kind === 'done' ? 'done' : playing && match ? match.kind : state?.phase === 'rank' ? 'ask' : 'intro';

  const pairKey = match?.pair.join() ?? '';
  useEffect(() => { readyAt.current = Date.now() + SETTLE_MS; }, [screen, pairKey]);
  /** 화면이 막 바뀐 참이면 무시 */
  const settled = (run: () => void) => () => { if (chosen === null && Date.now() >= readyAt.current) run(); };

  const choose = (side: 0 | 1) => settled(() => {
    setChosen(side);
    timer.current = setTimeout(() => {
      setChosen(null);
      const now = cookState();
      // 그사이 다른 기기 것으로 바뀌어 다른 대결이 되었으면 이번 누름은 버린다
      const cur = now && question(now);
      if (cur && (cur.kind === 'cup' || cur.kind === 'rank') && cur.pair.join() === pairKey) updateCookState(pick(now, side));
    }, CHOSEN_MS);
  });
  const start = () => {
    if (!state) updateCookState(startCup(items.map(i => i.id)));
    setPlaying(true);
  };
  const confirm = () => {
    if (!state) return;
    updateCookState(confirmWinner(state, items.map(i => i.id)));
    setJustWon(true);
    setPlaying(false);
  };

  // 다음에 나올 사진을 미리 받아 둔다
  const w = wide ? 1280 : 640;
  const nextKey = match?.next.join() ?? '';
  useEffect(() => {
    if (!playing || !nextKey) return;
    for (const id of nextKey.split(',').map(Number)) {
      new Image().src = api.cookingPhotoUrl(id);
      new Image().src = api.cookingPhotoUrl(id, w);
    }
  }, [playing, nextKey, w]);

  const dateOf = (id: number) => {
    const item = items.find(i => i.id === id);
    return item ? dateLabel(item.date) : '';
  };

  let body;
  if (screen === 'intro') {
    const fresh = !q || q.kind !== 'cup' || q.done === 0;
    const left = state ? picksLeft(state) : items.length - 1;
    body = (
      <>
        <div className={styles.center}>
          <BowlArt className={styles.art} />
          <h3>{cook ? `${cook}표 집밥, 최고는?` : '우리 집 최고의 집밥은?'}</h3>
          {cook
            ? <p>{withSubject(cook)} 해 준 요리 <b>{items.length}장</b> 중에서 1등을 뽑아요.<br />사진 두 장 중 더 맛있었던 쪽을 눌러 주세요.</p>
            : <p>사진 두 장 중 더 맛있었던 쪽을 눌러 주세요.<br />집에서 해 먹은 요리 <b>{items.length}장</b> 중에서 1등을 뽑아요.</p>}
          <ul className={styles.guide}>
            <li>{fresh ? <>모두 <b>{left}번</b> 골라요. {Math.ceil((left * SEC_PER_PICK) / 60)}분쯤 걸려요.</> : <>이제 <b>{left}번</b>만 더 고르면 돼요.</>}</li>
            <li>중간에 닫아도 <b>이어서</b> 할 수 있어요.</li>
            <li>순위는 둘이 <b>따로</b> 매기고, 나중에 합쳐서도 볼 수 있어요.</li>
          </ul>
        </div>
        <button type="button" className={styles.primary} onClick={settled(start)}>
          {fresh ? '시작하기' : `이어서 하기 (${q.round})`}
        </button>
        <button type="button" className={styles.secondary} onClick={onClose}>나중에 할게요</button>
      </>
    );
  } else if (screen === 'winner' && q?.kind === 'winner') {
    body = (
      <>
        <div className={styles.winnerHead}><BowlArt /><h3>내가 뽑은 1등이에요!</h3></div>
        <button type="button" className={styles.winner} onClick={() => setZoom(q.id)} aria-label="크게 보기">
          <CookPhoto key={q.id} id={q.id} w={w} />
          <span className={styles.date}>{dateOf(q.id)}</span>
        </button>
        <p className={styles.note}>이대로 1등으로 정할까요?<br />정한 뒤에는 월드컵을 <b>되돌릴 수 없어요.</b></p>
        <button type="button" className={styles.primary} onClick={settled(confirm)}>이대로 정하기</button>
        {state && canUndo(state) && <button type="button" className={styles.secondary} onClick={settled(() => { setPlaying(true); updateCookState(undo(state)); })}>방금 고른 것 되돌리기</button>}
      </>
    );
  } else if (screen === 'ask' && state) {
    const n = state.queue.length;
    const left = picksLeft(state);
    const about = <>약 <b>{left}번</b>이에요. {Math.ceil((left * SEC_PER_PICK) / 60)}분쯤 걸려요.</>;
    const isNew = !justWon && onlyNewLeft(state);
    body = (
      <>
        <div className={styles.center}>
          <BowlArt className={styles.art} />
          {justWon ? (
            <><h3>나머지 순위도 정할까요?</h3><p>남은 <b>{n}장</b>이 몇 등인지 하나씩 자리를 찾아요.<br />{about}</p></>
          ) : isNew ? (
            <><h3>새 요리 {n}장이 들어왔어요</h3><p>정해 둔 순위에서 몇 등인지 골라 주세요.<br />{about}</p></>
          ) : (
            <><h3>아직 순위를 못 정한 요리가 {n}장 있어요</h3><p>하나씩 자리를 찾아요.<br />{about}</p></>
          )}
          <ul className={styles.guide}><li>하다가 닫아도 정한 데까지 남고, <b>이어서</b> 할 수 있어요.</li></ul>
        </div>
        <button type="button" className={styles.primary} onClick={settled(() => setPlaying(true))}>{isNew ? '순위 정하기' : '이어서 정하기'}</button>
        <button type="button" className={styles.secondary} onClick={onClose}>{justWon ? '나중에' : '나중에 할게요'}</button>
      </>
    );
  } else if (screen === 'done') {
    const top = state?.order.slice(0, 3) ?? [];
    body = (
      <>
        <div className={styles.center}>
          <BowlArt className={styles.art} />
          <h3>순위를 모두 정했어요!</h3>
          <div className={styles.podium}>
            {top.map((id, i) => (
              <button type="button" key={id} onClick={() => setZoom(id)} aria-label={`${i + 1}위 크게 보기`}>
                <img src={api.cookingPhotoUrl(id, 640)} alt="" />
                <strong>{i + 1}위</strong>
                <span>{dateOf(id)}</span>
              </button>
            ))}
          </div>
          <p>새 요리 사진을 넣으면 그 사진 자리만 찾아 끼워요.</p>
        </div>
        <button type="button" className={styles.primary} onClick={onShowRanking}>순위 보기</button>
      </>
    );
  } else if (match) {
    const progress = match.kind === 'cup' ? match.done / match.total : (match.no - 1) / match.total;
    body = (
      <>
        <div className={styles.progress} aria-hidden="true"><span style={{ width: `${progress * 100}%` }} /></div>
        <div className={styles.versus}>
          {match.pair.map((id, i) => (
            <div key={id} className={styles.side} data-state={chosen === null ? undefined : chosen === i ? 'win' : 'lose'}>
              <button type="button" className={styles.zoom} onClick={() => { if (chosen === null) setZoom(id); }} aria-label={`${i === 0 ? '첫째' : '둘째'} 사진 크게 보기`}>
                <CookPhoto id={id} w={w} />
              </button>
              <span className={styles.date}>{dateOf(id)}</span>
              <button key={pairKey} type="button" className={styles.pick} onClick={choose(i as 0 | 1)}>이게 더 맛있었어요</button>
            </div>
          ))}
          <span className={styles.vs} aria-hidden="true">VS</span>
        </div>
        <button type="button" className={styles.secondary} disabled={!canUndo(state!)} onClick={() => { if (chosen === null) updateCookState(undo(state!)); }}>방금 고른 것 되돌리기</button>
      </>
    );
  }

  return createPortal(
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="집밥 월드컵" data-no-tab-swipe>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div>
            <h2>집밥 월드컵</h2>
            {screen === 'cup' && match?.kind === 'cup' && <p key={match.round} className={styles.round}>{match.round}{match.matches > 1 && ` · ${match.match}/${match.matches}`}</p>}
            {screen === 'rank' && match?.kind === 'rank' && <p>순위 정하는 중 · {match.no}/{match.total}장</p>}
          </div>
          <button type="button" className={styles.closeX} onClick={onClose} aria-label="닫기"><CloseIcon /></button>
        </header>
        {body}
      </div>
      {zoom !== null && <CookViewer id={zoom} onClose={() => setZoom(null)} />}
    </div>,
    document.body,
  );
}
