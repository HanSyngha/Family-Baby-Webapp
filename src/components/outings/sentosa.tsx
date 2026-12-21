// 센토사 섬 — 이용권·구역 자료는 agy(Neon medium)가 2026-12-21 공식 사이트에서 조사, 지도는 OpenStreetMap 실제 자료.
// 가격은 거주자(EP 포함) 어른 기준.
import RealBase, { zoneAt, zoneShape } from './RealBase';
import { SENTOSA_MAP } from './sentosaMap';
import type { Venue } from './types';

const M = SENTOSA_MAP;

export const sentosa: Venue = {
  id: 'sentosa',
  name: "센토사 섬",
  tabLabel: "센토사 섬",
  tabShort: "센토사",
  viewBox: M.viewBox,
  real: M,
  base: <RealBase map={M} k={1.6} />,
  minorLabels: M.labels,
  rot: M.rot,
  unit: 2,
  credit: '© OpenStreetMap',
  pois: M.pois,
  zones: [
    { ...{"id": "uss", "name": "유니버설 스튜디오 싱가포르", "short": "유니버설", "emoji": "🎢", "desc": "영화 테마 놀이기구와 퍼레이드를 즐길 수 있는 싱가포르 대표 테마파크.", "notes": ["1일권 어른 S$76~89(날짜별 변동), 어린이(4~12세) S$69~", "만 4세 미만 무료 입장, EP 소지자 거주자 요금 적용", "유모차 반입 가능, 아기용 놀이기구는 제한적"]}, shape: zoneShape(M, 'uss'), label: zoneAt(M, 'uss') },
    { ...{"id": "oceanarium", "name": "싱가포르 오셔너리움", "short": "오셔너리움", "emoji": "🦈", "desc": "구 S.E.A. 아쿠아리움이 리뉴얼·확장 개관한 대형 해양 수족관.", "notes": ["1일권 어른 S$55~, 어린이(4~12세) S$43~", "2026년 1월부터 거주자 할인 폐지, 전원 단일 요금", "만 4세 미만 무료, 실내 냉방·유모차 이동 편해 아기 동반 추천"]}, shape: zoneShape(M, 'oceanarium'), label: zoneAt(M, 'oceanarium') },
    { ...{"id": "adventureCove", "name": "어드벤처 코브 워터파크", "short": "어드벤처코브", "emoji": "🌊", "desc": "유수풀·파도풀과 산호초 스노클링을 즐길 수 있는 야외 워터파크.", "notes": ["1일권 어른 S$34, 어린이(4~12세) S$29, 만 4세 미만 무료", "2027년 1월 1일~12월 31일 대대적 리뉴얼 전면 휴장 예정", "2026년 말까지 2+1·3+1 프로모션 등 기간 한정 행사 진행"]}, shape: zoneShape(M, 'adventureCove'), label: zoneAt(M, 'adventureCove') },
    { ...{"id": "skylineLuge", "name": "스카이라인 루지 센토사", "short": "루지", "emoji": "🛷", "desc": "리프트(스카이라이드)를 타고 올라가 카트로 트랙을 내려오는 액티비티.", "notes": ["2회 S$28~39, 3회 S$31~42, 4회 S$34~45 (시간대별 요금)", "만 2세·키 85cm 미만 탑승 불가 (1세 미만 아기 이용 불가)", "어린이 동승권(2~6세·85~110cm) S$15, 단독 탑승은 만 6세·110cm 이상"]}, shape: zoneShape(M, 'skylineLuge'), label: zoneAt(M, 'skylineLuge') },
    { ...{"id": "cableCar", "name": "싱가포르 케이블카", "short": "케이블카", "emoji": "🚡", "desc": "마운트 페이버선(본섬~센토사)과 센토사선(섬 내부)을 잇는 공중 곤돌라.", "notes": ["스카이 패스(2개 노선 왕복) 어른 정가 S$35(온라인 S$32.90), 어린이 S$25(온라인 S$23.50)", "센토사선 단독 왕복 어른 S$17·어린이 S$12, 무제한 어른 S$27", "만 4세 미만 무료 탑승, 접이식 유모차 동승 가능"]}, shape: zoneShape(M, 'cableCar', 10), label: zoneAt(M, 'cableCar') },
    { ...{"id": "wingsOfTime", "name": "윙스 오브 타임", "short": "윙스오브타임", "emoji": "🎆", "desc": "실로소 해변 바다 위에서 펼쳐지는 20분 분량의 야간 불꽃·분수·레이저 쇼.", "notes": ["매일 19:40, 20:40 2회 공연 (정식명: Wings of Time Fireworks Symphony)", "일반석 정가 S$22(온라인 19:40 S$19.80, 20:40 특가 S$12), 프리미엄석 S$27(온라인 S$24.30)", "만 4세 미만 무료 관람(별도 좌석 없음)"]}, shape: zoneShape(M, 'wingsOfTime'), label: zoneAt(M, 'wingsOfTime') },
    { ...{"id": "sensoryscape", "name": "센토사 센소리스케이프", "short": "센소리스케이프", "emoji": "🌿", "desc": "RWS와 해변을 잇는 오감 테마 무료 산책로이자 야간 빛 체험 공간.", "free": true, "notes": ["입장 무료, 24시간 개방, 유모차 산책에 최적", "야간 빛·AR 쇼 '이매지나이트(ImagiNite)' 매일 19:30~21:15 무료 운영"]}, shape: zoneShape(M, 'sensoryscape'), label: zoneAt(M, 'sensoryscape') },
    { ...{"id": "palawanBeach", "name": "팔라완 비치", "short": "팔라완비치", "emoji": "🏖️", "desc": "파도가 잔잔하고 현수교·가족 편의시설이 잘 갖춰진 가족 친화 해변.", "free": true, "notes": ["해변 입장 무료, 24시간 개방 (안전요원 09:00~19:00 상주)", "무료 비치 셔틀로 실로소·탄종 비치 이동 가능"]}, shape: zoneShape(M, 'palawanBeach'), label: zoneAt(M, 'palawanBeach') },
    { ...{"id": "silosoTanjong", "name": "실로소·탄종 비치", "short": "실로소·탄종", "emoji": "🌴", "desc": "활기찬 비치클럽·식당이 모인 실로소 비치와 한적한 탄종 비치 구역.", "free": true, "notes": ["해변 입장 무료, 24시간 개방 (안전요원 09:00~19:00 상주)", "비치클럽·카약 등 부대시설은 별도 유료"]}, shape: zoneShape(M, 'silosoTanjong'), label: zoneAt(M, 'silosoTanjong') },
  ],
  tickets: [
    {
      "id": "islandFree",
      "name": "센토사 섬 입장 (무료 구역)",
      "short": "섬입장",
      "sub": "보드워크 도보 무료 · 모노레일 S$4",
      "price": "S$0~4",
      "priceNote": "어른 · 1회 입장",
      "color": "#E8833A",
      "group": "1일권",
      "covers": [],
      "zoneNotes": {
        "sensoryscape": "24시간 무료 입장",
        "palawanBeach": "해변 무료",
        "silosoTanjong": "해변 무료"
      },
      "notes": [
        "비보시티→센토사 보드워크 도보 입장 무료, 센토사 익스프레스 모노레일 S$4",
        "모노레일은 키 0.9m 미만 무료 (1세 미만 아기 무료), 섬 내부 이동 무료",
        "센토사 아일랜더 멤버십 무료 가입 가능(400포인트 인사이더 등급 시 1년 섬 입장 무료)"
      ]
    },
    {
      "id": "funDiscoveryPass",
      "name": "센토사 펀 디스커버리 패스",
      "short": "펀패스",
      "sub": "토큰 60~130개로 여러 어트랙션 자유 선택",
      "price": "S$60~",
      "priceNote": "60토큰 · 180일 유효",
      "color": "#2F6FD0",
      "covers": [
        "cableCar",
        "skylineLuge",
        "wingsOfTime"
      ],
      "zoneNotes": {
        "cableCar": "토큰 차감",
        "skylineLuge": "토큰 차감 (아기 불가)",
        "wingsOfTime": "토큰 차감"
      },
      "notes": [
        "60토큰 S$60, 95토큰 S$90, 130토큰 S$120 (5토큰 단위 S$5 추가 충전 가능)",
        "활성화 후 180일 유효, 가족끼리 토큰 공유 가능 여부(확인 못 함)",
        "케이블카·루지·윙스오브타임 등 제휴 어트랙션별 필요 토큰 수 상이"
      ]
    },
    {
      "id": "ussSeasonPass",
      "name": "유니버설 시즌 패스",
      "short": "USS권",
      "sub": "유니버설 스튜디오 7개월 무제한 (프로모션 기준)",
      "price": "S$190",
      "priceNote": "어른 · 7개월 (기간 변동)",
      "color": "#D4554B",
      "group": "연간권",
      "covers": [
        "uss"
      ],
      "notes": [
        "어른 S$190, 어린이(4~12세) S$170, 만 4세 미만 무료",
        "식음료·기념품 바우처 및 할인 혜택 포함, 블랙아웃 날짜 여부 사전 확인 필요",
        "1일권 3회 이상 방문 시 유리 (EP 소지자 이용 가능)"
      ]
    },
    {
      "id": "oceanariumSeasonPass",
      "name": "오셔너리움 시즌 패스",
      "short": "수족관연",
      "sub": "싱가포르 오셔너리움 6~7개월 무제한 입장",
      "price": "S$135",
      "priceNote": "어른 · 6개월(+1개월 프로모)",
      "color": "#7A4FC9",
      "covers": [
        "oceanarium"
      ],
      "notes": [
        "어른 S$135, 어린이(4~12세)·시니어(60세+) S$100, 만 4세 미만 무료",
        "6개월 요금으로 7개월 이용 프로모션 수시 진행",
        "실내 냉방 공간이라 아기 동반 가족의 반복 방문용으로 적합"
      ]
    },
    {
      "id": "faberLicence",
      "name": "페이버 라이선스 (케이블카 연간권)",
      "short": "케이블연",
      "sub": "케이블카 2개 노선 1년 무제한 · 가족권 선택 가능",
      "price": "S$45",
      "priceNote": "어른 1인 · 1년 (기본)",
      "color": "#1E9AA8",
      "covers": [
        "cableCar"
      ],
      "zoneNotes": {
        "cableCar": "마운트페이버·센토사선 1년 무제한"
      },
      "notes": [
        "개인 기본 S$45, 개인 플러스 S$88 / 가족(최대 4인) 기본 S$155, 가족 플러스 S$288",
        "플러스 등급은 스카이헬릭스·윙스오브타임 등 추가 혜택 포함, 식당·기념품 할인",
        "만 4세 미만 케이블카 무료라 부부 2인은 개인권 2장(S$90)이 가족권보다 저렴"
      ]
    },
    {
      "id": "ussOneDay",
      "name": "유니버설 스튜디오 1일권",
      "short": "USS표",
      "sub": "날짜별 변동 요금 · EP 소지자 거주자 요금 적용",
      "price": "S$76~",
      "priceNote": "어른 · 1일 (비성수기 기준)",
      "color": "#3E8E5A",
      "group": "따로 사는 표",
      "covers": [
        "uss"
      ],
      "notes": [
        "거주자 어른 S$76~89(날짜·성수기별 변동), 어린이(4~12세) S$69~",
        "만 4세 미만 무료 입장, 입장 시 실물 EP 또는 Singpass 신분 확인 필수",
        "식음료·리테일 바우처 포함 패키지 수시 판매"
      ]
    },
    {
      "id": "oceanariumOneDay",
      "name": "싱가포르 오셔너리움 1일권",
      "short": "수족관표",
      "sub": "구 S.E.A. 아쿠아리움 · 2026년부터 전원 단일 요금",
      "price": "S$55~",
      "priceNote": "어른 · 1일",
      "color": "#B05CC4",
      "covers": [
        "oceanarium"
      ],
      "notes": [
        "어른(13~59세) S$55~, 어린이(4~12세) S$43~, 만 4세 미만 무료",
        "거주자 할인 2025년 12월 31일 종료, 2026년부터 거주자·관광객 동일 요금"
      ]
    },
    {
      "id": "adventureCoveOneDay",
      "name": "어드벤처 코브 1일권",
      "short": "워터파크",
      "sub": "2027년 1월 1일부터 1년간 리뉴얼 휴장 예정",
      "price": "S$34",
      "priceNote": "어른 · 1일",
      "color": "#B8860B",
      "until": "2026-12-31",
      "covers": [
        "adventureCove"
      ],
      "notes": [
        "어른(13세+) S$34, 어린이(4~12세) S$29, 만 4세 미만 무료 (거주자·관광객 동일)",
        "2027년 1월 1일~12월 31일 전면 휴장 예정으로 2026년 12월 말까지만 이용 가능"
      ]
    },
    {
      "id": "cableCarSkyPass",
      "name": "케이블카 스카이 패스",
      "short": "케이블카",
      "sub": "마운트 페이버선 + 센토사선 왕복 1회",
      "price": "S$32.90",
      "priceNote": "어른 · 온라인 왕복",
      "color": "#5E7BD6",
      "covers": [
        "cableCar"
      ],
      "notes": [
        "어른 정가 S$35(온라인 S$32.90), 어린이(4~12세) 정가 S$25(온라인 S$23.50), 만 4세 미만 무료",
        "센토사선만 탈 경우 왕복 어른 S$17·어린이 S$12, EP 소지자 거주자 특가 대상",
        "케이블카로 센토사 진입 시 별도 섬 입장료 불필요"
      ]
    }
  ],
  defaultTicketId: 'ussSeasonPass',
  facts: [
    "EP(Employment Pass) 소지자는 RWS(유니버설 스튜디오)와 마운트 페이버 레저(케이블카·윙스 오브 타임) 거주자 요금 대상이며 입장 시 실물 EP 또는 Singpass 제시 필수. 단, 싱가포르 오셔너리움은 2026년 1월부터 거주자 할인이 폐지돼 전원 단일 요금 적용.",
    "만 1세 미만 아기는 유니버설·오셔너리움·어드벤처 코브·케이블카·윙스 오브 타임 모두 무료(만 4세 미만 무료), 센토사 익스프레스도 키 0.9m 미만 무료. 단, 스카이라인 루지·스카이라이드는 만 2세·85cm 미만 탑승 불가.",
    "교통 및 섬 입장료: 하버프론트역(비보시티)에서 보드워크 도보 입장 무료, 센토사 익스프레스 모노레일 S$4(섬 내부 모노레일·버스·비치 셔틀 무료). 센토사 아일랜더 무료 가입 후 400포인트(인사이더) 달성 시 1년 섬 입장 무료.",
    "운영시간 및 휴장: 해변·센소리스케이프 24시간 개방(해변 안전요원 09:00~19:00, 이매지나이트 19:30~21:15). 어드벤처 코브 워터파크는 2027년 1월 1일~12월 31일 리뉴얼로 전면 휴장 예정."
  ],
  sources: [
    {
      "label": "리조트 월드 센토사 (유니버설 스튜디오)",
      "url": "https://www.rwsentosa.com/en/play/universal-studios-singapore"
    },
    {
      "label": "싱가포르 오셔너리움 공식",
      "url": "https://www.singaporeoceanarium.com/"
    },
    {
      "label": "어드벤처 코브 워터파크 공식",
      "url": "https://www.rwsentosa.com/en/play/adventure-cove-waterpark"
    },
    {
      "label": "마운트 페이버 레저 (케이블카)",
      "url": "https://mountfaberleisure.com/attraction/singapore-cable-car/"
    },
    {
      "label": "마운트 페이버 레저 (윙스 오브 타임)",
      "url": "https://mountfaberleisure.com/attraction/wings-of-time-fireworks-symphony/"
    },
    {
      "label": "마운트 페이버 레저 (페이버 라이선스)",
      "url": "https://mountfaberleisure.com/plans/faber-licence-plus-family/"
    },
    {
      "label": "센토사 공식 (교통·입장 안내)",
      "url": "https://www.sentosa.com.sg/en/getting-to-sentosa/"
    },
    {
      "label": "센토사 아일랜더 멤버십",
      "url": "https://www.sentosa.com.sg/en/islander/"
    },
    {
      "label": "스카이라인 루지 센토사 공식",
      "url": "https://sentosa.skylineluge.com/"
    }
  ],
  asOf: '2026-12-21',
};
