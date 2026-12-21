import type { ReactNode } from 'react';

// 나들이 지도 — 장소마다 '구역'과 '이용권'을 적어 두면, 이용권을 고를 때 지도에서 그 표로 들어갈 수 있는 구역에 색이 들어온다.
// 좌표는 그 장소 지도의 viewBox 좌표다(공식 지도를 보고 손으로 옮긴 것이라 대략적인 위치).

export type ZoneShape =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rot?: number }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'path'; d: string }
  /** 선으로 그리는 구역(스카이웨이 같은 다리) */
  | { kind: 'stroke'; d: string; width: number };

export interface Zone {
  id: string;
  name: string;
  /** 지도 위 이름표(짧게) */
  short: string;
  emoji: string;
  shape?: ZoneShape;
  /** 이름표 자리(지정 안 하면 도형 중심) */
  label?: { x: number; y: number };
  /** 무료 구역 — 어떤 표를 골라도 늘 들어갈 수 있다 */
  free?: boolean;
  /** 한 줄 설명 */
  desc: string;
  /** 운영 시간·주의 */
  notes?: string[];
  /** 좁은 화면(≤340px)에서는 지도 이름표를 숨긴다 */
  minorLabel?: boolean;
  /** 이 날(SGT, YYYY-MM-DD)이 지나면 지도·표에서 뺀다(기간 한정 행사) */
  until?: string;
  /** 지도에 도형·이름표 없이 목록에만(공원 바탕 전체 같은 곳 — 바탕을 누르면 열린다) */
  offMap?: boolean;
  /** 저녁 행사 구역 — 이 표가 아니면 빗금 대신 점선 테두리만(낮에는 그냥 다닐 수 있어서) */
  evening?: boolean;
  /** 지도에서 다른 구역보다 먼저(아래에) 그린다 — 넓게 겹치는 행사 구역 */
  under?: boolean;
}

export interface Ticket {
  id: string;
  name: string;
  /** 비교표 머리글(아주 짧게) */
  short: string;
  /** 카드 아래 한 줄 */
  sub: string;
  /** 큰 글씨 가격 */
  price: string;
  /** 가격 옆 작은 글씨(누구 기준인지) */
  priceNote?: string;
  color: string;
  /** 이 표로 들어가는 유료 구역 id */
  covers: string[];
  /** 구역별 단서(예: '저녁 특별전은 따로') */
  zoneNotes?: Record<string, string>;
  /** 표에 대한 설명 몇 줄 */
  notes?: string[];
  /** 고르는 줄에서 이 표 앞에 묶음 제목(예: '연간권') */
  group?: string;
  /** 이 날(SGT)이 지나면 뺀다 */
  until?: string;
}

export interface Poi {
  x: number;
  y: number;
  kind: 'mrt' | 'parking' | 'gate' | 'food' | 'landmark' | 'bus';
  label: string;
  minorLabel?: boolean;
}

export interface Venue {
  id: string;
  name: string;
  tabLabel: string;
  /** 아주 좁은 화면(≤340px)용 */
  tabShort: string;
  viewBox: [number, number, number, number];
  /** 3D 지도용 실제 지도 자료(OpenStreetMap) — 없으면(주얼) 3D는 건물 모형만 */
  real?: import('./RealBase').RealMap;
  /** 지도 바탕(물·땅·길) — 눌러도 반응 없음 */
  base: ReactNode;
  /** 바탕 땅을 눌렀을 때 보여 줄 구역 id(야외 정원처럼 넓은 무료 구역) */
  baseZoneId?: string;
  zones: Zone[];
  /** 구역 위에 얹는 장식(슈퍼트리·돔 무늬 등) — 누르기는 아래 구역이 받는다 */
  decor?: ReactNode;
  pois: Poi[];
  /** 확대했을 때만 보이는 작은 이름(정원·전시관) */
  minorLabels?: { t: string; x: number; y: number }[];
  /** 지도 회전(도, 시계 방향) — 북쪽 표시용 */
  rot?: number;
  /** 지도 1단위가 몇 m인지 대략 — 테두리·빗금 굵기 맞춤(넓은 지도일수록 큼) */
  unit?: number;
  /** 지도 자료 출처 한 줄 */
  credit?: string;
  tickets: Ticket[];
  defaultTicketId: string;
  /** 자세히 아래 공통 안내 */
  facts: string[];
  sources: { label: string; url: string }[];
  asOf: string;
}
