import RealBase, { Towers, zoneAt, zoneShape } from './RealBase';
import { GBTB_MAP } from './gbtbMap';
import type { Venue } from './types';

// 가든스 바이 더 베이(Bay South). 지도는 OpenStreetMap 실제 자료(gbtbMap.ts, 폰 세로에 맞게 30° 돌림).
// 가격은 거주자(EP 포함) 어른 1명 기준, 2026-12-21 공식 사이트에서 확인.

const M = GBTB_MAP;

export const gardens: Venue = {
  id: 'gardens',
  name: '가든스 바이 더 베이',
  tabLabel: '가든스 바이 더 베이',
  tabShort: '가든스',
  viewBox: M.viewBox,
  real: M,
  base: <RealBase map={M} />,
  baseZoneId: 'outdoor',
  decor: <Towers towers={M.towers} />,
  minorLabels: M.labels,
  rot: M.rot,
  unit: 1,
  credit: '© OpenStreetMap',
  zones: [
    {
      id: 'xmas', name: '크리스마스 원더랜드', short: '원더랜드(밤)', emoji: '🎄', under: true, evening: true, until: '2027-01-03',
      shape: zoneShape(M, 'xmas'),
      label: zoneAt(M, 'xmas', -60, 120),
      desc: '메도우와 슈퍼트리 그로브에서 저녁에만 여는 크리스마스 행사(~2027-01-03).',
      notes: ['18:30–23:00, 마지막 입장 22:15 · 입장 회차 18:30/19:30/20:30/21:30 중 고름', '이 기간 17:30–23:00엔 슈퍼트리 그로브·메도우가 이 표 없이는 닫힘'],
    },
    {
      id: 'meadow', name: '메도우', short: '메도우', emoji: '🌿', free: true,
      shape: zoneShape(M, 'meadow'),
      label: zoneAt(M, 'meadow'),
      desc: '넓은 잔디밭. 낮에는 누구나.',
      notes: ['~1/3까지는 17:30부터 크리스마스 원더랜드 구역이라 저녁엔 그 표가 있어야 함'],
    },
    {
      id: 'grove', name: '슈퍼트리 그로브', short: '슈퍼트리', emoji: '🌳', free: true,
      shape: zoneShape(M, 'grove'),
      label: zoneAt(M, 'grove', 0, 5),
      desc: '거대한 인공 나무 숲. 밤에는 무료 빛 쇼 가든 랩소디(19:45, 20:45).',
      notes: ['~1/3까지는 17:30부터 크리스마스 원더랜드 구역 — 표가 없으면 가든 랩소디는 월드 오브 플랜츠 쪽에서 봄', '12/23–27은 19:10·21:35 회차가 더 있음'],
    },
    {
      id: 'observatory', name: '슈퍼트리 전망대', short: '전망대', emoji: '🔭',
      shape: zoneShape(M, 'observatory'),
      label: zoneAt(M, 'observatory', 0, -78),
      desc: '가장 높은 슈퍼트리 꼭대기 전망대. 연간권으로는 안 됨.',
      notes: ['~1/3까지 낮 9:00–17:00, 저녁 18:30–22:00(저녁엔 원더랜드 표 필요)'],
    },
    {
      id: 'skyway', name: 'OCBC 스카이웨이', short: '스카이웨이', emoji: '🌉',
      shape: zoneShape(M, 'skyway', 5),
      label: zoneAt(M, 'skyway', 20, 85),
      desc: '슈퍼트리 사이를 잇는 공중 다리. 연간권 포함.',
      notes: ['~1/3까지 9:00–22:00 · 원더랜드 구역 밖이라 그 표는 필요 없음'],
    },
    {
      id: 'flowerDome', name: '플라워 돔', short: '플라워 돔', emoji: '🌸',
      shape: zoneShape(M, 'flowerDome'),
      label: zoneAt(M, 'flowerDome', -45, 0),
      desc: '꽃 온실. 지금은 크리스마스 기차 전시(~2027-01-03).',
      notes: ['정비 휴관 2027-01-12', '앞으로 전시: 봄꽃(1/15–2/28), 벚꽃, 튤립(4/23–5/20)'],
    },
    {
      id: 'cloudForest', name: '클라우드 포레스트', short: '클라우드\n포레스트', emoji: '☁️',
      shape: zoneShape(M, 'cloudForest'),
      label: zoneAt(M, 'cloudForest', 40, 0),
      desc: '폭포가 있는 구름 숲 온실. 지금은 쥬라기 월드 체험 전시가 안에 있음(입장권에 포함).',
      notes: ['정비 휴관 2027-01-19'],
    },
    {
      id: 'floralFantasy', name: '플로럴 판타지', short: '플로럴 판타지', emoji: '💐',
      shape: zoneShape(M, 'floralFantasy'),
      label: zoneAt(M, 'floralFantasy', 60, -40),
      desc: '꽃 테마 실내 전시. 지금은 디즈니 정원 전시(~2027-03-14). 연간권으로는 안 됨.',
      notes: ['10:00–21:00 · 삼각대 금지'],
    },
    {
      id: 'children', name: '어린이 정원', short: '어린이 정원', emoji: '💦', free: true,
      shape: zoneShape(M, 'children'),
      label: zoneAt(M, 'children', 60, 85),
      desc: '물놀이 정원. 1–5세용 물놀이 구역(Toddler Play Zone)이 따로 있음. 12세 이하 아이와 함께여야 입장.',
      notes: ['9:00–19:00, 물놀이는 18:30까지', '12월은 월요일만 휴무 → 2027년 1월부터 월·화·수 휴무'],
    },
    {
      id: 'active', name: '액티브 가든(놀이터)', short: '놀이터', emoji: '🛝', free: true, offMap: true,
      desc: '가족 놀이터(PropNex Family Zone). 누구나.',
      notes: ['5:00–새벽 2:00'],
    },
    {
      id: 'outdoor', name: '야외 정원', short: '야외 정원', emoji: '🌼', free: true, offMap: true,
      desc: '슈퍼트리 그로브, 헤리티지 정원, 월드 오브 플랜츠, 세렌 가든, 골든·실버 가든, 호수 산책길 — 공원 대부분은 무료.',
      notes: ['5:00–새벽 2:00', '셔틀(정문 ↔ 돔) 왕복 S$3, 9:00–21:00'],
    },
  ],
  pois: M.pois,
  tickets: [
    {
      id: 'free', name: '무료', short: '무료', sub: '야외 정원·슈퍼트리·어린이 정원',
      price: 'S$0', color: '#4E9A3E', covers: [],
      notes: ['공원 대부분(야외 정원·슈퍼트리 그로브·메도우·놀이터·어린이 정원)은 표 없이 들어감', '밤 빛 쇼 가든 랩소디도 무료(19:45, 20:45)'],
    },
    {
      id: 'wonder', name: '원더 패스', short: '원더', sub: '플라워 돔만 · ~2027-05-31',
      price: 'S$15', priceNote: '1명', color: '#E0679A', covers: ['flowerDome'], until: '2027-05-31',
      notes: ['15주년 한정 6개월 패스 — 2026-12-01~2027-02-01 판매, 언제 사도 2027-05-31에 끝남', '플라워 돔 무제한: 크리스마스 기차 → 봄꽃 → 벚꽃 → 튤립 전시', '클라우드 포레스트·스카이웨이·주차는 안 됨'],
    },
    {
      id: 'day', name: '일반권 (두 돔)', short: '일반권', sub: '플라워 돔 + 클라우드 포레스트',
      price: 'S$34', priceNote: '1회 · 어른', color: '#E8833A', covers: ['flowerDome', 'cloudForest'],
      notes: ['거주자(EP 포함) 어른 34 · 시니어 29 · 아이 26 (관광객 어른 46)', '한 곳만: 플라워 돔 12 / 클라우드 포레스트 26', '두 돔 + 플로럴 판타지 + 셔틀 묶음은 어른 42', '3세 미만 무료(어른 1명당 아이 2명까지) — 설이는 무료'],
    },
    {
      id: 'fog', name: '연간권', short: '연간권', sub: '두 돔 + 스카이웨이 무제한 · 주차 2시간',
      price: 'S$57.80', priceNote: '1년 · 어른', color: '#2F6FD0', group: '연간권',
      covers: ['flowerDome', 'cloudForest', 'skyway'],
      notes: [
        'Friends of the Gardens 1년. 정가 68 → 2027-02-01까지 57.80',
        '어른 2명이면 115.60 — 가족권(153)보다 쌈(설이는 3세 미만이라 원래 무료)',
        '일반권으로 두 번(어른 2명 136) 가면 이미 연간권(115.60)보다 비쌈',
        '주차: 하루 1번 최대 2시간 무료(정문·메도우·사테·베이프런트 주차장, 앱에 차량 등록)',
        '안 되는 것: 플로럴 판타지, 슈퍼트리 전망대, 크리스마스 원더랜드 같은 유료 행사',
        '가입 때 증명사진 필요 · e카드만',
      ],
    },
    {
      id: 'floral', name: '플로럴 판타지', short: '판타지', sub: '디즈니 정원 전시 ~3/14', group: '따로 사는 표',
      price: 'S$12', priceNote: '어른', color: '#B05CC4', covers: ['floralFantasy'],
      notes: ['거주자 어른 12 · 아이·시니어 8'],
    },
    {
      id: 'skywayTicket', name: '스카이웨이', short: '스카이', sub: '공중 다리',
      price: 'S$10', priceNote: '어른', color: '#1E9AA8', covers: ['skyway'],
      notes: ['거주자 어른 10 · 아이 7', '연간권에 포함'],
    },
    {
      id: 'obs', name: '슈퍼트리 전망대', short: '전망대', sub: '꼭대기 전망대',
      price: 'S$10', priceNote: '어른', color: '#5E7BD6', covers: ['observatory'],
      notes: ['거주자 어른 10 · 아이 6', '~1/3까지 저녁(18:30–22:00)엔 원더랜드 표가 있어야 들어감'],
    },
    {
      id: 'cw', name: '크리스마스 원더랜드', short: '원더랜드', sub: '저녁 행사 ~1/3',
      price: 'S$13', priceNote: '미리 사기', color: '#D64545', covers: ['xmas'], until: '2027-01-03',
      zoneNotes: { observatory: '저녁엔 원더랜드 표 + 전망대 표 둘 다' },
      notes: ['12/18–27 어른 미리 13 / 당일 16, 12/28–1/3 미리 11 / 당일 14, 아이 7', '18:30–23:00 · 메도우 + 슈퍼트리 그로브', '플라워 돔 + 원더랜드 묶음(거주자, 미리) 어른 20–24', '스카이웨이·전망대·온실은 따로 내야 함'],
    },
  ],
  defaultTicketId: 'fog',
  facts: [
    '가격은 모두 거주자 요금. EP 소지자도 거주자로 쳐 줌(살 때 거주 증빙·싱가포르 은행카드를 볼 수 있음).',
    '설이(3세 미만)는 어디든 무료.',
    '가까운 역: 베이프런트역(플로럴 판타지 쪽, 지도 왼쪽 밖), 가든스 바이 더 베이역(사테 바이 더 베이 쪽).',
    '온실은 한 곳씩 번갈아 정비 휴관 — 플라워 돔 1/12, 클라우드 포레스트 1/19.',
  ],
  sources: [
    { label: '공식 지도(PDF)', url: 'https://www.gardensbythebay.com.sg/en/plan-your-visit/gardens-map.html' },
    { label: '연간권(Friends of the Gardens)', url: 'https://friends.gardensbythebay.com.sg/p/membership-plans' },
    { label: '운영 시간', url: 'https://www.gardensbythebay.com.sg/en/plan-your-visit/opening-hours.html' },
    { label: '크리스마스 원더랜드', url: 'https://christmaswonderland.sg/tickets/' },
  ],
  asOf: '2026-12-21',
};
