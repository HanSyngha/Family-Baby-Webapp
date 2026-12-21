// 싱가포르 보타닉 가든 — 이용권·구역 자료는 agy(Neon medium)가 2026-12-21 공식 사이트에서 조사, 지도는 OpenStreetMap 실제 자료.
// 가격은 거주자(EP 포함) 어른 기준.
import RealBase, { zoneAt, zoneShape } from './RealBase';
import { BOTANIC_MAP } from './botanicMap';
import type { Venue } from './types';

const M = BOTANIC_MAP;

export const botanic: Venue = {
  id: 'botanic',
  name: "싱가포르 보타닉 가든",
  tabLabel: "보타닉 가든",
  tabShort: "보타닉",
  viewBox: M.viewBox,
  real: M,
  base: <RealBase map={M} k={1.3} />,
  minorLabels: M.labels,
  rot: M.rot,
  unit: 1.5,
  credit: '© OpenStreetMap',
  pois: M.pois,
  zones: [
    { ...{"id": "nationalOrchidGarden", "name": "국립 난초 정원", "short": "난초 정원", "emoji": "🌺", "desc": "보타닉 가든 유일의 유료 구역으로 1,500여 종·3,000여 교배종 난초와 시원한 쿨하우스를 갖춤", "notes": ["매일 08:30~19:00 (마지막 매표·입장 18:00)", "셈코프 쿨하우스(Sembcorp Cool House)·미스트 하우스 등 열대 고산 온실 포함", "휠체어·유모차 전용 동선으로 쿨하우스까지 계단 없이 이동 가능"]}, shape: zoneShape(M, 'nationalOrchidGarden'), label: zoneAt(M, 'nationalOrchidGarden') },
    { ...{"id": "swanLake", "name": "스완 레이크", "short": "스완 레이크", "emoji": "🦢", "desc": "1866년 조성된 정원 최고령 인공 호수로 백조와 빅토리아풍 정자가 어우러진 남쪽 산책 명소", "free": true, "notes": ["매일 05:00~24:00 (무료)", "네이피어(Napier) MRT 1번 출구 탕린 게이트에서 가장 가까움", "평탄한 산책로라 유모차 끌고 가볍게 걷기 좋음"]}, shape: zoneShape(M, 'swanLake'), label: zoneAt(M, 'swanLake') },
    { ...{"id": "jacobBallas", "name": "제이콥 발라스 어린이 정원", "short": "어린이 정원", "emoji": "🧒", "desc": "만 14세 이하 어린이를 위한 4헥타르 무료 자연 놀이터로 물놀이장·미로·탐험 구역 운영", "free": true, "notes": ["화~일 08:00~19:00 (마지막 입장 18:30, 매주 월 휴무·공휴일 제외)", "만 14세 이하 어린이 동반 어른만 입장 가능 (돌 전 아기 동반 가족 입장 OK)", "트리하우스는 흰개미 피해로 임시 폐쇄 중 (2027년 말 재개장 예정), 악천후 시 물놀이장 중단"]}, shape: zoneShape(M, 'jacobBallas'), label: zoneAt(M, 'jacobBallas') },
    { ...{"id": "evolutionGarden", "name": "에볼루션 가든", "short": "에볼루션 가든", "emoji": "🦕", "desc": "고대 양치식물부터 꽃식물까지 지구 식물 진화사를 따라 걷는 테마 정원", "free": true, "notes": ["매일 05:00~24:00 (무료)", "2026년 12월 리뉴얼 재개장 — 연말 축제 기간 'Earth in a Day' 빛·프로젝션 트레일 운영", "중앙 열대우림·팜밸리 인근 위치"]}, shape: zoneShape(M, 'evolutionGarden'), label: zoneAt(M, 'evolutionGarden') },
    { ...{"id": "gingerGarden", "name": "진저 가든", "short": "진저 가든", "emoji": "🌿", "desc": "500종 이상의 생강과 식물과 폭포, 정원 레스토랑 할리아(Halia)가 있는 열대 테마 정원", "free": true, "notes": ["매일 05:00~24:00 (무료)", "국립 난초 정원 바로 옆이라 동선 묶어 둘러보기 좋음"]}, offMap: true },
    { ...{"id": "rainForest", "name": "열대우림 산책로", "short": "열대우림", "emoji": "🌳", "desc": "도심 한가운데 남은 6.2헥타르 원시 저지대 열대우림을 나무 데크로 걷는 구역", "free": true, "notes": ["매일 07:00~19:00 (야간·악천후 시 출입 통제, 무료)", "그늘이 깊어 한낮에도 비교적 선선함, 반려동물 출입 금지"]}, shape: zoneShape(M, 'rainForest'), label: zoneAt(M, 'rainForest') },
    { ...{"id": "learningForest", "name": "러닝 포레스트", "short": "러닝 포레스트", "emoji": "🪵", "desc": "거목 사이 고가 산책로(SPH Walk of Giants)와 담수 습지(Keppel Discovery Wetlands)를 잇는 생태 구역", "free": true, "notes": ["주요 고가 산책로·습지 매일 07:00~19:00 (19:00~07:00 야생동물 보호 폐쇄, 악천후 통제)", "갤럽 익스텐션과 바로 연결돼 함께 산책하기 좋음"]}, offMap: true },
    { ...{"id": "gallopExtension", "name": "갤럽 익스텐션", "short": "갤럽 익스텐션", "emoji": "🏛️", "desc": "식민지 시대 흑백 방갈로 2채와 자연 놀이터(COMO Adventure Grove), OCBC 수목원이 있는 8헥타르 확장 구역", "free": true, "notes": ["야외·COMO 어드벤처 그로브·램블러스 리지 매일 07:00~19:00 (무료)", "포레스트 디스커버리 센터 09:00~18:00 (매월 마지막 월 휴무) / 보태니컬 아트 갤러리 09:00~18:00 (마지막 입장 17:30, 매월 마지막 목 휴무)", "차량·택시는 Holland Rd → Tyersall Ave로만 진입 가능"]}, offMap: true },
    { ...{"id": "symphonyLake", "name": "심포니 레이크 & 팜밸리", "short": "심포니 레이크", "emoji": "🎵", "desc": "야외 음악당(Shaw Foundation Symphony Stage)과 넓은 잔디밭이 펼쳐진 피크닉 명소", "free": true, "notes": ["매일 05:00~24:00 (무료)", "주말 무료 야외 콘서트 수시 개최, 돗자리 펴고 아기와 쉬기 좋음"]}, shape: zoneShape(M, 'symphonyLake'), label: zoneAt(M, 'symphonyLake') },
  ],
  tickets: [
    {
      "id": "freeGrounds",
      "name": "보타닉 가든 무료 입장",
      "short": "무료구역",
      "sub": "난초 정원 제외 전 구역 무료 산책",
      "price": "S$0",
      "priceNote": "누구나 · 매일",
      "color": "#E8833A",
      "group": "1일권",
      "covers": [],
      "zoneNotes": {
        "jacobBallas": "만 14세 이하 동반 필수 · 월 휴무",
        "gallopExtension": "실내 전시관 2곳 월말 휴무일 확인"
      },
      "notes": [
        "거주자·관광객·아기 모두 무료, 별도 티켓 불필요",
        "갤럽 익스텐션 실내 2곳(포레스트 디스커버리 센터·보태니컬 아트 갤러리)과 헤리티지 뮤지엄도 무료",
        "정원 전체 05:00~24:00 개방 (숲·어린이 정원·실내 전시관은 별도 시간)"
      ]
    },
    {
      "id": "orchidResident",
      "name": "국립 난초 정원",
      "short": "난초거주",
      "sub": "EP·PR·시민권자 할인 입장권 + 무료 구역 전체",
      "price": "S$5",
      "priceNote": "거주자 어른 · 1회",
      "color": "#2F6FD0",
      "covers": [
        "nationalOrchidGarden"
      ],
      "zoneNotes": {
        "nationalOrchidGarden": "유료 · 쿨하우스 포함",
        "jacobBallas": "만 14세 이하 동반 필수 · 월 휴무"
      },
      "notes": [
        "거주자(시민·PR·EP·WP·DP): 어른 S$5, 시니어(60+)·현지 학생 S$1",
        "관광객(비거주자): 어른 S$15, 시니어·학생 S$3",
        "만 12세 미만 어린이 무료 (돌 전 아기 무료)",
        "난초 정원 입구 매표소 현장 구매, EP 등 신분증 제시 필수 (방학·공휴일 거주자 무료 개방 행사는 공식 공지 수시 확인, 2026년 12월 일정 확인 못 함)",
        "관광객(비거주자) 어른 S$15",
        "연간권·멤버십은 없음 — 매번 S$5"
      ]
    },
    {
      "id": "gardensAGlow",
      "name": "가든스 어 글로우 2026",
      "short": "빛축제",
      "sub": "2026 연말 야간 조명·에볼루션 가든 프로젝션 축제",
      "price": "S$0",
      "priceNote": "시즌 무료 · ~1/3",
      "color": "#D4554B",
      "group": "따로 사는 표",
      "until": "2027-01-03",
      "covers": [],
      "zoneNotes": {
        "evolutionGarden": "'Earth in a Day' 빛·프로젝션 트레일",
        "gallopExtension": "갤럽 론 조명·아트 갤러리 'Light Forms'"
      },
      "notes": [
        "2026-12-05 ~ 2027-01-03 기간 한정 무료 연말 축제 (별도 티켓 없음)",
        "커뮤니티 트리 250여 그루 점등, 밴드스탠드·갤럽 론 야간 조명 설치",
        "리뉴얼 재개장한 에볼루션 가든 프로젝션과 보태니컬 아트 갤러리 'Light Forms' 전시 연계"
      ]
    }
  ],
  defaultTicketId: 'orchidResident',
  facts: [
    "거주자 요금: 싱가포르 시민·PR뿐 아니라 EP(취업비자)·WP·DP 소지자도 해당 — 국립 난초 정원 어른 S$5 (비거주자 S$15), 현장 매표소에서 신분증 제시",
    "아기·어린이: 정원 전체 무료, 국립 난초 정원도 만 12세 미만 무료 — 돌 전 아기 동반 가족은 제이콥 발라스 어린이 정원 입장 가능",
    "운영시간: 정원 전체 05:00~24:00 / 난초 정원 08:30~19:00(마감 18:00) / 어린이 정원 08:00~19:00(월 휴무) / 숲·갤럽 야외 07:00~19:00",
    "교통: 남쪽(스완 레이크·탕린 게이트)은 Napier MRT(갈색선) 1번 출구, 북쪽(어린이 정원·부킷티마 게이트)은 Botanic Gardens MRT(노란·파란선) 연결",
    "유모차·주차: 난초 정원 쿨하우스 포함 전 구역 휠체어·유모차 동선 완비 / 주차장 8곳 분당 S$0.02 (갤럽 익스텐션 차량은 Holland Rd → Tyersall Ave 진입만 가능)"
  ],
  sources: [
    {
      "label": "싱가포르 보타닉 가든 방문 안내 (요금·운영시간·교통)",
      "url": "https://sbg.nparks.gov.sg/visit/general-info/"
    },
    {
      "label": "국립 난초 정원 공식 안내",
      "url": "https://sbg.nparks.gov.sg/attractions/national-orchid-garden/"
    },
    {
      "label": "제이콥 발라스 어린이 정원 공식 안내",
      "url": "https://sbg.nparks.gov.sg/attractions/jacob-ballas-childrens--garden/"
    },
    {
      "label": "자연 구역 (열대우림·러닝 포레스트·갤럽 익스텐션)",
      "url": "https://sbg.nparks.gov.sg/attractions/nature-areas/"
    },
    {
      "label": "방문자 공지사항 (임시 폐쇄 안내)",
      "url": "https://sbg.nparks.gov.sg/visit/notices/"
    },
    {
      "label": "Gardens-A-Glow 2026 행사 안내",
      "url": "https://sbg.nparks.gov.sg/events/gardens-a-glow/"
    }
  ],
  asOf: '2026-12-21',
};
