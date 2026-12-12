import { useEffect, useState } from 'react';
import { api } from '../api';

// 가족 기념일(처음 만난 날·결혼한 날). 날짜는 서버 DB에 있고 코드에 적지 않는다.
// 공유 갤러리 날짜 옆 표시에 쓴다: 만나기 전 → 없음, 만난 뒤 → '만난 지 N일', 결혼 뒤 → '결혼 N일', 설이 태어난 뒤 → '설이 N일'(기존).
export type Milestones = { met: string | null; wedding: string | null };

let cached: Milestones | null = null;
let pending: Promise<Milestones> | null = null;
const load = () => (pending ??= api.getMilestones().then(m => (cached = m)).catch(() => { pending = null; return { met: null, wedding: null }; }));

export function useMilestones(enabled: boolean): Milestones | null {
  const [m, setM] = useState<Milestones | null>(cached);
  useEffect(() => { if (enabled && !m) { let alive = true; load().then(v => { if (alive) setM(v); }); return () => { alive = false; }; } }, [enabled, m]);
  return enabled ? m : null;
}

const dayNo = (dateKey: string, from: string) =>
  Math.floor((new Date(dateKey + 'T00:00:00').getTime() - new Date(from.slice(0, 10) + 'T00:00:00').getTime()) / 86400000) + 1;

/** 설이가 태어나기 전 날짜에 붙일 표시. 해당 없으면 null. (태어난 뒤는 기존 '설이 N일'이 맡는다) */
export function coupleLabel(dateKey: string, m: Milestones | null, babyBirth?: string | null): { text: string; special: boolean } | null {
  if (!m) return null;
  if (babyBirth && dateKey >= babyBirth.slice(0, 10)) return null;
  if (m.wedding && dateKey >= m.wedding) return dateKey === m.wedding ? { text: '결혼한 날', special: true } : { text: `결혼 ${dayNo(dateKey, m.wedding)}일`, special: false };
  if (m.met && dateKey >= m.met) return dateKey === m.met ? { text: '처음 만난 날', special: true } : { text: `만난 지 ${dayNo(dateKey, m.met)}일`, special: false };
  return null;
}
