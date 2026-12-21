import type { Venue } from './types';

// 싱가폴 지도 첫 화면의 장소들. 장소 자료(지도 포함)는 누를 때 따로 받는다.
export interface Place {
  id: string;
  name: string;
  /** 좁은 전체 지도용 이름 */
  short: string;
  emoji: string;
  /** 목록 한 줄 */
  summary: string;
  /** 전체 지도에서 이름표를 핀에서 얼마나 떨어뜨릴지(px) */
  dx: number;
  dy: number;
  load: () => Promise<Venue>;
}

export const PLACES: Place[] = [
  { id: 'gardens', name: '가든스 바이 더 베이', short: '가든스', emoji: '🌸', summary: '연간권 S$57.80 · 두 돔 S$34 · 야외 정원 무료', dx: 34, dy: 18, load: () => import('./gardens').then(m => m.gardens) },
  { id: 'mandai', name: '동물원·새공원', short: '동물원·새', emoji: '🦁', summary: '연간권 S$265부터 · 동물원 1일 S$39', dx: 34, dy: -26, load: () => import('./mandai').then(m => m.mandai) },
  { id: 'sentosa', name: '센토사', short: '센토사', emoji: '🏝️', summary: '유니버설·오셔너리움 · 해변 무료', dx: -20, dy: 30, load: () => import('./sentosa').then(m => m.sentosa) },
  { id: 'botanic', name: '보타닉 가든', short: '보타닉', emoji: '🌿', summary: '정원 무료 · 난초 정원 S$5', dx: -60, dy: -30, load: () => import('./botanic').then(m => m.botanic) },
  { id: 'jewel', name: '주얼 창이', short: '주얼', emoji: '💧', summary: '폭포·숲 무료 · 캐노피 파크', dx: -40, dy: -32, load: () => import('./jewel').then(m => m.jewel) },
];
