import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { markCookCupDone, markCookCupSeen } from '../../lib/cookAutoOpen';
import { question } from '../../lib/cookRank';
import { useCooking } from '../../lib/cookStore';
import { showToast } from '../ui/Toast';
import CookCupModal from './CookCupModal';

/** 이보다 적으면 앱에 들어올 때 띄우지 않는다 */
const MIN_ITEMS = 4;

/** 앱에 들어오면 한 번(세션당) 월드컵 시작 화면을 띄운다. 내 1등이 정해지면 다시 뜨지 않는다. */
export default function CookCupAutoOpen({ userId }: { userId: number }) {
  const { data } = useCooking(userId);
  const location = useLocation();
  const navigate = useNavigate();
  const [phase, setPhase] = useState<'waiting' | 'open' | 'over'>('waiting');
  const openedAt = useRef('');

  useEffect(() => {
    // 떠 있는 동안 알림을 눌러 다른 화면으로 갔으면 비켜 준다
    if (phase === 'open' && location.pathname !== openedAt.current) setPhase('over');
    if (phase !== 'waiting') return;
    // 알림을 눌러 특정 일정 등을 보러 온 것이면 이번에는 띄우지 않는다
    if (location.search) { setPhase('over'); return; }
    if (!data) return;
    if (data.me.state?.phase === 'rank') { markCookCupDone(userId); setPhase('over'); return; }
    if (data.items.length < MIN_ITEMS) { setPhase('over'); return; }
    // 스스로 집밥 월드컵에 들어온 사람에게는 화면에 시작 버튼이 있다
    if (location.pathname.startsWith('/cooking')) { markCookCupSeen(userId); setPhase('over'); return; }
    // 다른 창이 떠 있으면 다음 화면으로 옮길 때 다시 본다
    if (((window.history.state as { overlay?: number } | null)?.overlay ?? 0) > 0) return;
    markCookCupSeen(userId);
    openedAt.current = location.pathname;
    setPhase('open');
  }, [phase, data, location, userId]);

  if (phase !== 'open') return null;
  return (
    <CookCupModal
      userId={userId}
      intro
      onClose={() => {
        setPhase('over');
        const state = data?.me.state;
        if (!state || question(state).kind !== 'done') showToast("'전체' 탭의 집밥 월드컵에서 언제든 할 수 있어요", 'info');
      }}
      // 창이 차지한 뒤로 가기 한 칸을 그대로 바꿔 쓴다
      onShowRanking={() => { navigate('/cooking', { replace: true }); setPhase('over'); }}
    />
  );
}
