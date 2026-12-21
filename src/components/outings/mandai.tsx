import RealBase, { zoneAt, zoneShape } from './RealBase';
import { MANDAI_MAP } from './mandaiMap';
import type { Venue } from './types';

// 만다이 야생동물 보호구역(동물원·새공원·나이트 사파리·리버 원더스·레인포레스트). 지도는 OpenStreetMap 실제 자료(mandaiMap.ts, 45° 돌림).
// 가격은 거주자(EP는 WildPass로 거주자 요금, 온라인 구매) 어른 1명, 평일 기준 — 2026-12-21 공식 사이트에서 확인.

const M = MANDAI_MAP;

const ALL_PARKS = ['zoo', 'birdParadise', 'nightSafari', 'riverWonders', 'rwaWest', 'rwaEast'];

export const mandai: Venue = {
  id: 'mandai',
  name: '만다이 (동물원·새공원)',
  tabLabel: '동물원·새공원',
  tabShort: '동물원·새',
  viewBox: M.viewBox,
  real: M,
  base: <RealBase map={M} k={1.8} />,
  minorLabels: M.labels,
  rot: M.rot,
  unit: 2,
  credit: '© OpenStreetMap',
  zones: [
    {
      id: 'zoo', name: '싱가포르 동물원', short: '동물원', emoji: '🦁',
      shape: zoneShape(M, 'zoo'),
      label: zoneAt(M, 'zoo'),
      desc: '동물원. 트램·쇼·키즈월드 물놀이(Splish Splash)는 입장권에 포함.',
      notes: ['따로 내는 것: 먹이 주기 S$10, 회전목마 S$4'],
    },
    {
      id: 'birdParadise', name: '버드 파라다이스(새공원)', short: '새공원', emoji: '🦜',
      shape: zoneShape(M, 'birdParadise'),
      label: zoneAt(M, 'birdParadise'),
      desc: '새공원. 공원 안 셔틀과 물놀이(Egg Splash)는 입장권에 포함.',
      notes: ['따로 내는 것: 먹이 주기 S$10', '12/25–27, 1/1–3은 대중교통·셔틀로 오라고 안내'],
    },
    {
      id: 'nightSafari', name: '나이트 사파리', short: '나이트 사파리', emoji: '🦉',
      shape: zoneShape(M, 'nightSafari'),
      label: zoneAt(M, 'nightSafari'),
      desc: '밤에 여는 사파리. 트램은 무료.',
      notes: ['연간권은 만다이 앱에서 시간 예약 필요', '스타터 연간권엔 없음'],
    },
    {
      id: 'riverWonders', name: '리버 원더스', short: '리버 원더스', emoji: '🐼',
      shape: zoneShape(M, 'riverWonders'),
      label: zoneAt(M, 'riverWonders'),
      desc: '강 동물·판다. 쇼는 좌석 예약.',
      notes: ['아마존 리버 퀘스트 보트 S$5(키 106cm 이상 — 프리미엄 플러스는 무료)'],
    },
    {
      id: 'rwaWest', name: '레인포레스트 와일드 어드벤처 (서쪽)', short: '레인포레스트 서', emoji: '🌿',
      shape: zoneShape(M, 'rwaWest'),
      label: zoneAt(M, 'rwaWest'),
      desc: '열대우림 체험 공원 서쪽 구역. 오카피 익스프레스 열차 무료.',
      notes: ['1일권은 두 구역 같이(어른 45), 한 구역만은 35'],
    },
    {
      id: 'rwaEast', name: '레인포레스트 와일드 어드벤처 (동쪽)', short: '레인포레스트 동', emoji: '🌿',
      shape: zoneShape(M, 'rwaEast'),
      label: zoneAt(M, 'rwaEast'),
      desc: '열대우림 체험 공원 동쪽 구역(새로 넓힘).',
    },
    {
      id: 'indoor', name: '실내 체험 (엑스플로리아·큐리오시티 코브)', short: '엑스플로리아', emoji: '🧪',
      shape: zoneShape(M, 'indoor'),
      label: zoneAt(M, 'indoor', 100, 110),
      desc: '실내 체험관 두 곳. 엑스플로리아(어른 34), 큐리오시티 코브(3–12세 아이와 함께, 어른+아이 43, 2시간).',
      notes: ['큐리오시티 코브는 돈 내는 3–12세 아이가 있어야 들어감 — 설이만 데리고는 엑스플로리아 쪽이 안전', '연간권도 앱에서 시간 예약'],
    },
    {
      id: 'boardwalk', name: '만다이 보드워크', short: '보드워크', emoji: '🚶', free: true, minorLabel: true,
      shape: zoneShape(M, 'boardwalk', 9),
      label: { x: 650, y: 300 },
      desc: '저수지 옆 산책로. 표 없이 누구나.',
    },
  ],
  pois: M.pois,
  tickets: [
    {
      id: 'zooDay', name: '동물원', short: '동물원', sub: '평일 · 주말·방학 44', group: '1일권',
      price: 'S$39', priceNote: '어른', color: '#E8833A', covers: ['zoo'],
      notes: ['거주자(WildPass) 어른 39 / 아이 27, 주말·공휴일·방학 44 / 30 (관광객 49)', '온라인으로 살 때만 거주자 요금'],
    },
    {
      id: 'bpDay', name: '새공원', short: '새공원', sub: '평일 · 주말·방학 44',
      price: 'S$39', priceNote: '어른', color: '#1E9AA8', covers: ['birdParadise'],
      notes: ['거주자 어른 39 / 아이 27, 주말·공휴일·방학 44 / 30'],
    },
    {
      id: 'combo', name: '동물원 + 새공원', short: '동+새', sub: '같은 날 · ~2027-03-31', until: '2027-03-31',
      price: 'S$69', priceNote: '어른', color: '#D4554B', covers: ['zoo', 'birdParadise'],
      notes: ['거주자 2곳 패스 어른 69(따로 사면 88) / 아이 49 — 같은 날 두 곳'],
    },
    {
      id: 'nsDay', name: '나이트 사파리', short: '나이트', sub: '평일(일–목) · 금토 52',
      price: 'S$48', priceNote: '어른', color: '#5E4B8B', covers: ['nightSafari'],
      notes: ['거주자 어른 48 / 아이 32, 성수기 52 / 36'],
    },
    {
      id: 'rwDay', name: '리버 원더스', short: '리버', sub: '평일 · 주말·방학 40',
      price: 'S$35', priceNote: '어른', color: '#2F8FD0', covers: ['riverWonders'],
      notes: ['거주자 어른 35 / 아이 26, 성수기 40 / 29'],
    },
    {
      id: 'rwaDay', name: '레인포레스트', short: '레인', sub: '두 구역 · 주말·방학 50',
      price: 'S$45', priceNote: '어른', color: '#3E8E5A', covers: ['rwaWest', 'rwaEast'],
      notes: ['거주자 어른 45 / 아이 32, 성수기 50 / 35 — 한 구역만은 35'],
    },
    {
      id: 'starterZoo', name: '스타터 · 동물원', short: '스타터동', sub: '동물원 + 레인포레스트 + 리버', group: '연간권',
      price: 'S$265', priceNote: '1년 · 어른', color: '#2F6FD0',
      covers: ['zoo', 'rwaWest', 'rwaEast', 'riverWonders', 'indoor'],
      zoneNotes: { indoor: '실내 체험 1곳, 1년에 3번' },
      notes: ['가입할 때 동물원·새공원 중 하나를 고름(다른 하나는 안 됨)', '나이트 사파리 안 됨', '못 가는 날 6일(크리스마스 포함)', '어른 2명 530 — 설이는 3세 미만이라 가족권(545)보다 개인 2장이 쌈'],
    },
    {
      id: 'starterBp', name: '스타터 · 새공원', short: '스타터새', sub: '새공원 + 레인포레스트 + 리버',
      price: 'S$265', priceNote: '1년 · 어른', color: '#2F6FD0',
      covers: ['birdParadise', 'rwaWest', 'rwaEast', 'riverWonders', 'indoor'],
      zoneNotes: { indoor: '실내 체험 1곳, 1년에 3번' },
      notes: ['스타터 · 동물원과 같고 동물원 대신 새공원', '나이트 사파리 안 됨', '못 가는 날 6일(크리스마스 포함)'],
    },
    {
      id: 'premium', name: '프리미엄', short: '프리미엄', sub: '다섯 공원 전부',
      price: 'S$345', priceNote: '1년 · 어른', color: '#7A4FC9',
      covers: [...ALL_PARKS, 'indoor'],
      zoneNotes: { indoor: '실내 체험 1곳, 1년에 6번' },
      notes: ['동물원·새공원·나이트 사파리·리버 원더스·레인포레스트 무제한', '못 가는 날 3일(설 둘째 날, 하리 라야 푸아사, 노동절)', '어른 2명 690 (가족권 695)', '12/31까지 POSB 카드로 현장 가입 15% 할인(신규만)'],
    },
    {
      id: 'premiumPlus', name: '프리미엄 플러스', short: '플러스', sub: '전부 + 실내 2곳 · 보트 무료',
      price: 'S$395', priceNote: '1년 · 어른', color: '#B8860B',
      covers: [...ALL_PARKS, 'indoor'],
      zoneNotes: { indoor: '실내 체험 2곳 다, 각각 1년에 8번', riverWonders: '아마존 리버 퀘스트 보트 무료' },
      notes: ['못 가는 날 없음', '어른 2명 790 (가족권 795)', '12/31까지 POSB 카드로 현장 가입 15% 할인(신규만)'],
    },
  ],
  defaultTicketId: 'premium',
  facts: [
    'EP 소지자는 WildPass(무료, 싱패스로 가입)로 거주자 요금 — 온라인으로 살 때만.',
    '설이(3세 미만)는 무료(같은 공원 표를 가진 21세 이상 어른과 함께).',
    '연간권 공통: 먹이 주기 S$10은 따로, 투어·탈것·유모차 대여 20% 할인, 식당·기념품 15% 할인.',
    '주차: 연간권 주차 패스 1년 S$50(차 1대). 없으면 첫 1시간 S$3, 이후 시간당 S$2, 한 번에 최대 S$10.',
    '성수기: 주말·공휴일(공원 안내엔 학교 방학 12/31까지도 성수기로 적혀 있음).',
  ],
  sources: [
    { label: '연간권 비교', url: 'https://www.mandai.com/en/memberships/members-benefits-privileges.html' },
    { label: '연간권 도움말', url: 'https://www.mandai.com/en/faq/membership-help-centre.html' },
    { label: '공원 지도', url: 'https://www.mandai.com/en/plan-your-visit/maps.html' },
    { label: '동물원+새공원 패스', url: 'https://www.mandai.com/en/discover-mandai/promotions/2-attraction-pass.html' },
    { label: 'WildPass', url: 'https://www.mandai.com/en/tickets-and-passes/wildpass.html' },
  ],
  asOf: '2026-12-21',
};
