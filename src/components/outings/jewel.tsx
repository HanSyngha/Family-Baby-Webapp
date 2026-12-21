// 주얼 창이 공항 — 이용권·구역 자료는 agy(Neon medium)가 2026-12-21 공식 사이트에서 조사, 지도는 층 단면을 직접 그림.
// 가격은 거주자(EP 포함) 어른 기준.
import type { Venue } from './types';
import { JEWEL_BASE, JEWEL_DECOR, JEWEL_SHAPES, JEWEL_VIEWBOX } from './jewelSection';

export const jewel: Venue = {
  id: 'jewel',
  name: "주얼 창이 공항",
  tabLabel: "주얼 창이 공항",
  tabShort: "주얼창이",
  viewBox: JEWEL_VIEWBOX,
  base: JEWEL_BASE,
  decor: JEWEL_DECOR,
  pois: [],
  zones: [
    { ...{"id": "rainVortex", "name": "주얼 레인 보텍스", "short": "레인 보텍스", "emoji": "🌊", "desc": "주얼 중앙 7개 층을 관통하는 높이 40m 세계 최고 실내 폭포 (구 HSBC 레인 보텍스)", "free": true, "notes": ["무료 관람 · 매일 10:00~22:00 가동", "라이트 & 뮤직 쇼 매일 19:30 · 20:00 · 21:00 · 22:00", "유모차로 층별 전망 포인트 이동 편함"]}, ...JEWEL_SHAPES['rainVortex'] },
    { ...{"id": "forestValley", "name": "포레스트 밸리", "short": "포레스트밸리", "emoji": "🌿", "desc": "L1~L4에 걸쳐 900여 그루 나무와 계단식 산책로가 펼쳐진 실내 정원 (구 시세이도 포레스트 밸리)", "free": true, "notes": ["무료 입장 · 24시간 개방", "동쪽·서쪽 산책로 각 약 30분, 중간 휴식 좌석과 출구 다수", "대형 캐리어·바퀴 가방 반입 불가 (수하물 보관소 이용)"]}, ...JEWEL_SHAPES['forestValley'] },
    { ...{"id": "canopyPark", "name": "캐노피 파크 기본 구역", "short": "캐노피 파크", "emoji": "🌺", "desc": "L5 최상층 유료 정원으로 디스커버리 슬라이드·포기 보울·페탈 가든·토피어리 워크 4곳 포함", "notes": ["월~목 10:00~21:00 / 금~일·공휴일·전날 10:00~22:00 (마감 30분 전 입장 마감)", "디스커버리 슬라이드는 키 110cm 이상, 바지·운동화 권장", "포기 보울(안개 놀이터)·페탈 가든·토피어리 워크는 돌 전 아기 동반 가능"]}, ...JEWEL_SHAPES['canopyPark'] },
    { ...{"id": "canopyBridge", "name": "마스터카드 캐노피 브리지", "short": "캐노피브리지", "emoji": "🌉", "desc": "지상 23m 공중에 매달린 중앙 유리 바닥 다리로 레인 보텍스를 한눈에 조망", "notes": ["매일 10:00~21:00 (입장 마감 20:30)", "단품 구매 시 캐노피 파크 기본 구역 포함", "바지·운동화 권장, 월~목(공휴일 제외) 마스터카드 1+1 프로모션(코드 MCJEWEL)"]}, ...JEWEL_SHAPES['canopyBridge'] },
    { ...{"id": "hedgeMaze", "name": "헤지 메이즈", "short": "헤지 메이즈", "emoji": "🌳", "desc": "싱가포르 최대 규모의 실내 생울타리 미로로 중앙 전망대에서 미로 전체를 조망", "notes": ["매일 10:00~21:00 (입장 마감 20:30)", "단품 구매 시 캐노피 파크 기본 구역 포함", "편한 운동화 권장, 캐리어 반입 불가"]}, ...JEWEL_SHAPES['hedgeMaze'] },
    { ...{"id": "mirrorMaze", "name": "미러 메이즈", "short": "미러 메이즈", "emoji": "🪞", "desc": "머리 위 녹음과 거울이 어우러져 끝없는 착시 공간을 만드는 실내 거울 미로", "notes": ["매일 10:00~21:00 (입장 마감 20:30)", "단품 구매 시 캐노피 파크 기본 구역 포함", "편한 운동화 권장, 아기 안고 이동 시 거울 충돌 주의"]}, ...JEWEL_SHAPES['mirrorMaze'] },
    { ...{"id": "walkingNet", "name": "워킹 넷", "short": "워킹 넷", "emoji": "🕸️", "desc": "지상 25m 허공에 팽팽하게 걸린 그물 위를 걸어 건너는 어트랙션 (구 마뉴라이프 스카이 넷)", "notes": ["매일 10:00~21:00 (입장 마감 20:30)", "키 110cm 이상 이용 가능 (돌 전 아기 이용 불가)", "바지·닫힌 운동화 착용 권장, 단품 구매 시 캐노피 파크 포함"]}, ...JEWEL_SHAPES['walkingNet'] },
    { ...{"id": "bouncingNet", "name": "바운싱 넷", "short": "바운싱 넷", "emoji": "🤸", "desc": "최고 8m 높이 거대 트램펄린 그물 위를 뛰어노는 어트랙션 (구 마뉴라이프 스카이 넷)", "notes": ["매일 10:00~21:00 (입장 마감 20:30), 45분 세션(안전교육 약 10분 포함)", "키 110cm 이상 이용 가능 (돌 전 아기 이용 불가)", "바지·닫힌 운동화 착용 권장, 단품 구매 시 캐노피 파크 포함"]}, ...JEWEL_SHAPES['bouncingNet'] },
    { ...{"id": "ces", "name": "창이 익스피리언스 스튜디오", "short": "창이스튜디오", "emoji": "✈️", "desc": "L4 디지털 항공 체험관으로 10개 존·20개 인터랙티브 게임과 프로젝션 쇼 제공", "notes": ["월~금 11:00~20:00 / 토·일·공휴일 10:00~20:00 (입장 마감 19:00)", "만 5세 미만 무료 입장 (권장 연령 만 6세 이상)", "캐노피 파크와 별도 층(L4) 위치"]}, ...JEWEL_SHAPES['ces'] },
  ],
  tickets: [
    {
      "id": "canopyParkDay",
      "name": "캐노피 파크 기본권",
      "short": "기본권",
      "sub": "L5 정원·슬라이드·안개 놀이터 4곳 입장",
      "price": "S$6",
      "priceNote": "거주자 어른·아이 공통 · 1회",
      "color": "#E8833A",
      "group": "1일권",
      "covers": [
        "canopyPark"
      ],
      "zoneNotes": {
        "canopyPark": "슬라이드 키 110cm 이상, 나머지 3곳 아기 동반 가능"
      },
      "notes": [
        "거주자(EP 포함) S$6 / 관광객 S$8 (어른·어린이 동일)",
        "만 3세 미만 무료 (돌 전 아기 무료)",
        "CapitaStar·Changi Rewards 회원 L1·L5 컨시어지 현장 구매 시 S$5.40"
      ]
    },
    {
      "id": "bundle1",
      "name": "번들 딜 1 (바운싱 넷 제외)",
      "short": "번들 1",
      "sub": "캐노피 파크 + 브리지 + 미로 2종 + 워킹 넷",
      "price": "S$39",
      "priceNote": "어른 · 1일",
      "color": "#2F6FD0",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet"
      ],
      "zoneNotes": {
        "walkingNet": "키 110cm 이상",
        "canopyPark": "슬라이드 키 110cm 이상"
      },
      "notes": [
        "거주자·관광객 어른 S$39 동일 / 어린이(3~12세)·현지 학생·시니어 S$29",
        "만 3세 미만 무료",
        "거주자 단품 합산 대비 약 30% 저렴"
      ]
    },
    {
      "id": "bundle2",
      "name": "번들 딜 2 (L5 올인원)",
      "short": "번들 2",
      "sub": "번들 1 전체 + 바운싱 넷 45분 세션",
      "price": "S$54",
      "priceNote": "어른 · 1일",
      "color": "#D4554B",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet",
        "bouncingNet"
      ],
      "zoneNotes": {
        "bouncingNet": "45분 세션(안전교육 포함), 키 110cm 이상",
        "walkingNet": "키 110cm 이상"
      },
      "notes": [
        "거주자·관광객 어른 S$54 동일 / 어린이(3~12세)·현지 학생·시니어 S$39",
        "만 3세 미만 무료",
        "당일 L1·L5 컨시어지에서 S$30 추가 시 PlayAtJewel 연간권 전환 가능"
      ]
    },
    {
      "id": "bundle3",
      "name": "번들 딜 3 (창이 스튜디오 포함)",
      "short": "번들 3",
      "sub": "번들 1 전체 + L4 창이 익스피리언스 스튜디오",
      "price": "S$56",
      "priceNote": "어른 · 1일",
      "color": "#7A4FC9",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet",
        "ces"
      ],
      "zoneNotes": {
        "ces": "L4 별도 층, 19:00 입장 마감, 6세 이상 권장",
        "walkingNet": "키 110cm 이상"
      },
      "notes": [
        "거주자·관광객 어른 S$56 동일 / 어린이(3~12세)·현지 학생·시니어 S$40",
        "만 3세 미만 무료 (창이 스튜디오는 만 5세 미만 무료)"
      ]
    },
    {
      "id": "bundle4",
      "name": "번들 딜 4 (전 구역 올인원)",
      "short": "번들 4",
      "sub": "L5 전 어트랙션 + 바운싱 넷 + 창이 스튜디오",
      "price": "S$71",
      "priceNote": "어른 · 1일",
      "color": "#1E9AA8",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet",
        "bouncingNet",
        "ces"
      ],
      "zoneNotes": {
        "bouncingNet": "45분 세션, 키 110cm 이상",
        "ces": "19:00 입장 마감, 6세 이상 권장"
      },
      "notes": [
        "거주자·관광객 어른 S$71 동일 / 어린이(3~12세)·현지 학생·시니어 S$50",
        "만 3세 미만 무료",
        "당일 L1·L5 컨시어지에서 S$30 추가 시 PlayAtJewel(단독형) 연간권 전환 가능"
      ]
    },
    {
      "id": "playAtJewel",
      "name": "PlayAtJewel 연간권",
      "short": "연간권",
      "sub": "L5 캐노피 파크·어트랙션 6곳 1년 무제한",
      "price": "S$105",
      "priceNote": "어른 1인 · 1년",
      "color": "#3E8E5A",
      "group": "연간권",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet",
        "bouncingNet"
      ],
      "zoneNotes": {
        "bouncingNet": "사전 예약 없이 현장 대기 입장"
      },
      "notes": [
        "개인 어른(13~59세) S$105 / 어린이(3~12세)·시니어(60세+) S$75",
        "가족권(어른2+아이1) S$188, 돌 전 아기는 무료라 어른 개인권 2장(S$210)과 비교",
        "생일 달 동반 1인 번들 2 무료, 동반 티켓 20%·쇼핑/식당 할인 혜택"
      ]
    },
    {
      "id": "playAtJewelCes",
      "name": "PlayAtJewel + 창이 스튜디오 연간권",
      "short": "통합연간",
      "sub": "L5 전 어트랙션 + L4 창이 스튜디오 1년 이용",
      "price": "S$140",
      "priceNote": "어른 1인 · 1년",
      "color": "#B05CC4",
      "covers": [
        "canopyPark",
        "canopyBridge",
        "hedgeMaze",
        "mirrorMaze",
        "walkingNet",
        "bouncingNet",
        "ces"
      ],
      "zoneNotes": {
        "ces": "L4 별도 층, 19:00 입장 마감"
      },
      "notes": [
        "개인 어른 S$140 / 어린이(3~12세)·시니어(60세+) S$98",
        "가족권: 어른2+아이1 S$270 / 어른1+아이1 S$185",
        "만 3세 미만 무료, L5·L4 주요 유료 구역 전부 포함"
      ]
    },
    {
      "id": "canopyBridgeSingle",
      "name": "캐노피 브리지 단품",
      "short": "브리지권",
      "sub": "유리 다리 + 캐노피 파크 기본 4곳 포함",
      "price": "S$11.90",
      "priceNote": "거주자 어른 · 1회",
      "color": "#B8860B",
      "group": "따로 사는 표",
      "covers": [
        "canopyPark",
        "canopyBridge"
      ],
      "zoneNotes": {
        "canopyBridge": "월~목 마스터카드 1+1 프로모션(코드 MCJEWEL)"
      },
      "notes": [
        "거주자(EP 포함) 어른 S$11.90 · 아이/학생/시니어 S$8.90 (관광객 S$13.90 / S$11.90)",
        "만 3세 미만 무료, CapitaStar·Changi Rewards 현장 구매 시 어른 S$10.70",
        "다른 L5 단품(캐노피 파크 포함, 거주자 어른): 헤지 S$11.90 · 미러/워킹 S$15.90 · 바운싱 S$20.90"
      ]
    },
    {
      "id": "cesSingle",
      "name": "창이 익스피리언스 스튜디오 단품",
      "short": "스튜디오",
      "sub": "L4 디지털 항공 체험관 단독 입장권",
      "price": "S$19.80",
      "priceNote": "거주자 어른 · 1회",
      "color": "#5E7BD6",
      "covers": [
        "ces"
      ],
      "zoneNotes": {
        "ces": "만 5세 미만 무료, 만 6세 이상 권장"
      },
      "notes": [
        "거주자(EP 포함) 어른 S$19.80 · 아이(5~12세)/학생/시니어 S$14.80",
        "관광객 어른 S$25 · 아이/시니어 S$17 / 패밀리(어른2+아이2) S$59.80",
        "CapitaStar·Changi Rewards 현장 구매 시 어른 S$18.80"
      ]
    }
  ],
  defaultTicketId: 'playAtJewel',
  facts: [
    "거주자 요금: 싱가포르 시민·PR뿐 아니라 EP·WP·DP 소지자도 거주자(Local) 요금 적용, 구매·입장 시 신분증(FIN) 확인 가능",
    "돌 전 아기: 캐노피 파크 및 L5 어트랙션 만 3세 미만 무료, 창이 스튜디오 만 5세 미만 무료 (단 슬라이드·워킹넷·바운싱넷은 키 110cm 이상 제한)",
    "운영시간: 주얼·포레스트 밸리 24시간 / 레인 보텍스 10:00~22:00 / 캐노피 파크 월~목 10:00~21:00·금~일 10:00~22:00 / 창이 스튜디오 평일 11:00·주말 10:00~20:00",
    "교통: MRT 창이공항역(CG2) 하차 후 T2·T3 2층 연결 다리 도보 5~10분, T1 도착층(L1) 바로 연결, T4는 무료 셔틀버스 이용"
  ],
  sources: [
    {
      "label": "주얼 창이 공항 티켓 안내",
      "url": "https://www.jewelchangiairport.com/en/ticketing.html"
    },
    {
      "label": "캐노피 파크 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/attractions/canopy-park.html"
    },
    {
      "label": "캐노피 파크 번들 딜 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/attractions/BundleDeals.html"
    },
    {
      "label": "PlayAtJewel 연간권 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/playatjewel.html"
    },
    {
      "label": "창이 익스피리언스 스튜디오 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/attractions/ces.html"
    },
    {
      "label": "주얼 레인 보텍스 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/attractions/rain-vortex.html"
    },
    {
      "label": "포레스트 밸리 공식 안내",
      "url": "https://www.jewelchangiairport.com/en/attractions/forest-valley.html"
    },
    {
      "label": "주얼 창이 공항 오시는 길",
      "url": "https://www.jewelchangiairport.com/en/getting-to-jewel.html"
    }
  ],
  asOf: '2026-12-21',
};
