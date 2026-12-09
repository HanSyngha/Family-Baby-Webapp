import type { HousingListing, HousingPlace, HousingShuttleLeg } from '../../api';

/** S$7,000 */
export function fmtSgd(n: number): string {
  return `S$${Math.round(n).toLocaleString('en-US')}`;
}

/** 월세 × 환율 ÷ 10000, 반올림 → '약 805만원' */
export function fmtKrw(rentSgd: number, fx: number | null | undefined): string | null {
  if (!fx || !Number.isFinite(fx) || !Number.isFinite(rentSgd)) return null;
  return `약 ${Math.round((rentSgd * fx) / 10000).toLocaleString('ko-KR')}만원`;
}

/** 2,368sf (220㎡) */
export function fmtSize(l: HousingListing): string | null {
  if (l.sizeSqft == null) return null;
  const sf = `${Math.round(l.sizeSqft).toLocaleString('en-US')}sf`;
  return l.sizeM2 != null ? `${sf} (${Math.round(l.sizeM2)}㎡)` : sf;
}

/** 숫자면 'N년', 문자열이면 그대로, 없으면 null */
export function fmtBuilt(built: HousingListing['built']): string | null {
  if (typeof built === 'number' && Number.isFinite(built)) return `${built}년`;
  if (typeof built === 'string' && built.trim()) return built.trim();
  return null;
}

/** '걸어서 N분' — 20분이 넘으면 '(대중교통 N분)'을 덧붙인다 */
export function fmtWalk(p: Pick<HousingPlace, 'walkMin' | 'transitMin'>): string {
  if (p.walkMin == null) return p.transitMin != null ? `대중교통 ${p.transitMin}분` : '';
  const walk = `걸어서 ${p.walkMin}분`;
  return p.walkMin > 20 && p.transitMin != null ? `${walk} (대중교통 ${p.transitMin}분)` : walk;
}

/** 출근 셔틀 한 방향: '탈 때 ○○ 걸어서 6분' / 정류장이 없으면 '탈 때 가까운 정류장 없음' */
export function fmtShuttleLeg(label: string, leg: HousingShuttleLeg | null | undefined): string {
  if (!leg) return `${label} 가까운 정류장 없음`;
  return `${label} ${leg.stop}${leg.walkMin != null ? ` 걸어서 ${leg.walkMin}분` : ''}`;
}

/** '25분' / 측정 안 했으면 '약 37분' */
export function fmtCommute(l: HousingListing): string | null {
  if (l.commuteMin == null) return null;
  return l.commuteMeasured === false ? `약 ${l.commuteMin}분` : `${l.commuteMin}분`;
}

/** 'Sample MRT 걸어서 6분' */
export function fmtMrt(l: HousingListing): string | null {
  if (!l.mrt) return null;
  return l.walkMin != null ? `${l.mrt} 걸어서 ${l.walkMin}분` : l.mrt;
}

/** 걸어서 5분 안 식당·카페·가게 수 합 */
export function shopsTotal(l: HousingListing): number | null {
  const life = l.life;
  if (!life) return null;
  const parts = [life.restaurants, life.cafes, life.shops].filter((n): n is number => typeof n === 'number');
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
}

/** 'YYYY-MM-DD HH:MM:SS' 또는 ISO → '12/8' */
export function fmtMonthDay(ts: string | null | undefined): string {
  const m = ts?.match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
}

/** 자료의 updatedAt(현지 시각이 적힌 ISO) → '12월 8일 19:42' (적힌 시각 그대로) */
export function fmtUpdatedAt(ts: string | null | undefined): string {
  const m = ts?.match(/^\d{4}-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return '';
  const date = `${Number(m[1])}월 ${Number(m[2])}일`;
  return m[3] ? `${date} ${m[3]}:${m[4]}` : date;
}

/** '한승하' → '승하' (서버 formatShortName과 같은 규칙) */
export function shortName(name: string): string {
  const t = name.trim();
  return /^[가-힣]{3}$/.test(t) ? t.slice(1) : t;
}

/** 원문 링크는 http(s)만 연다 */
export function safeUrl(url: string | null | undefined): string | null {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null;
}

/** 서버와 같은 KST 'YYYY-MM-DD HH:MM:SS' (낙관적 갱신용) */
export function nowKst(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}
