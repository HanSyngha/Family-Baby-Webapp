// 웹 메르카토르 3D 월드 좌표 약속(1단위 = 적도 기준 1km), 부동 원점(floating origin),
// 고도 과장, 지구 곡률, 타일 좌표 및 사진 시각 기반 시간대 분위기 판정.

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

/** 적도 기준 웹 메르카토르 전체 둘레(km). 1단위 = 1km. */
export const WORLD_KM = 40075.017;
export const HALF_WORLD_KM = WORLD_KM * 0.5;
export const EARTH_RADIUS_KM = 6371.0;
export const TWO_PI_OVER_WORLD = (Math.PI * 2) / WORLD_KM;

export const MAX_MERC_LAT = 85.05112878;

export interface MercPoint {
  x: number; // 동(+) / 서(-) km
  z: number; // 남(+) / 북(-) km
}

export interface FloatingOrigin {
  x: number;
  z: number;
  lat: number;
  cosLat: number;
}

/** 위경도를 웹 메르카토르 평면(km)으로 변환한다. x=동, z=남. */
export function lngLatToMercKm(lng: number, lat: number): MercPoint {
  const clampedLat = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
  const x = (lng / 360) * WORLD_KM;
  const sinLat = Math.sin(clampedLat * DEG2RAD);
  const mercY = Math.log((1 + sinLat) / (1 - sinLat)) * 0.5; // 북쪽이 +
  const z = -(mercY / (Math.PI * 2)) * WORLD_KM; // 남쪽이 +Z
  return { x, z };
}

/** 웹 메르카토르 평면(km)을 위경도로 역변환한다. */
export function mercKmToLngLat(x: number, z: number): { lng: number; lat: number } {
  let lng = (x / WORLD_KM) * 360;
  while (lng > 180) lng -= 360;
  while (lng < -180) lng += 360;
  const mercY = -(z / WORLD_KM) * Math.PI * 2;
  const lat = (2 * Math.atan(Math.exp(mercY)) - Math.PI * 0.5) * RAD2DEG;
  return { lng, lat };
}

/** 두 경도/메르카토르 X 차이를 [-HALF_WORLD_KM, +HALF_WORLD_KM] 범위로 최단 래핑한다. */
export function wrapMercKm(dx: number): number {
  let v = dx % WORLD_KM;
  if (v > HALF_WORLD_KM) v -= WORLD_KM;
  if (v < -HALF_WORLD_KM) v += WORLD_KM;
  return v;
}

/** 위도에 따른 메르카토르 1/cos(lat) 축척. */
export function invCosLat(lat: number): number {
  const c = Math.cos(Math.max(-84, Math.min(84, lat)) * DEG2RAD);
  return 1 / Math.max(0.1, c);
}

/** 메르카토르 Z 좌표에서 바로 1/cos(lat) = cosh(2π·z / WORLD_KM) 계산. */
export function invCosLatFromMercZ(zKm: number): number {
  return Math.cosh(Math.max(-3.1, Math.min(3.1, zKm * TWO_PI_OVER_WORLD)));
}

/** 카메라 고도에 따라 부드럽게 바뀌는 지형 과장 배율(가까이 1.6 ~ 멀리 2.6). */
export function elevationExaggeration(camAltKm: number): number {
  const t = Math.max(0, Math.min(1, (camAltKm - 3) / 140));
  const smooth = t * t * (3 - 2 * t);
  return 1.6 + 1.0 * smooth;
}

/** 실제 고도(m)를 월드 Y(km)로 변환한다. */
export function metersToWorldY(meters: number, lat: number, exag: number): number {
  return (meters / 1000) * invCosLat(lat) * exag;
}

/**
 * 고도별 시각 곡률 배율:
 * - 저고도(<30km): 실제 지구 반지름(1.0)
 * - 80~200km 비행 순항: 좁은 모바일 화각에서도 둥근 지평선이 뚜렷이 휘도록 ~3.0배
 * - 초광역 세계 전체 부감(>650km): 대륙이 과도하게 접히지 않게 0.16배의 완만한 돔으로 안정화
 */
export function curvatureFactor(camAltKm: number): number {
  const cruiseRise = smoothstep(28, 125, camAltKm);
  const overviewSettle = smoothstep(240, 720, camAltKm);
  const worldFlatten = smoothstep(800, 2400, camAltKm);
  const base = 1.0 + cruiseRise * 2.05 * (1.0 - overviewSettle);
  return base * (1.0 - worldFlatten * 0.84) + worldFlatten * 0.16;
}

/** 지구 곡률 낙차(km): 카메라 수평 거리 d에 대해 -d²·cos(lat)·curveMul / (2R). */
export function curvatureDropKm(dxKm: number, dzKm: number, cosLat: number, curveMul = 1.0): number {
  const d2 = dxKm * dxKm + dzKm * dzKm;
  // 극단적 거리에서도 지평선 너머로만 자연스럽게 꺾이게 상한 적용
  return Math.min(EARTH_RADIUS_KM * 0.72, (d2 * cosLat * curveMul) / (2 * EARTH_RADIUS_KM));
}

/** 줌 레벨 z의 타일 한 변 길이(메르카토르 km). */
export function tileSizeKm(z: number): number {
  return WORLD_KM / Math.pow(2, z);
}

/** 타일 (z, x, y)의 메르카토르 경계(km). */
export function tileBoundsKm(z: number, x: number, y: number): {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
  cx: number;
  cz: number;
  size: number;
} {
  const size = tileSizeKm(z);
  const xMin = x * size - HALF_WORLD_KM;
  const zMin = y * size - HALF_WORLD_KM;
  return {
    xMin,
    xMax: xMin + size,
    zMin,
    zMax: zMin + size,
    cx: xMin + size * 0.5,
    cz: zMin + size * 0.5,
    size,
  };
}

/** 위경도를 표준 XYZ 타일 번호로 변환한다. */
export function lngLatToTile(lng: number, lat: number, z: number): { x: number; y: number } {
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = clampedLat * DEG2RAD;
  const y = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) * 0.5) * n);
  return {
    x: ((x % n) + n) % n,
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/** 타일 (z, x, y)의 위경도 경계. */
export function tileBoundsLngLat(z: number, x: number, y: number): {
  w: number;
  s: number;
  e: number;
  n: number;
} {
  const count = Math.pow(2, z);
  const w = (x / count) * 360 - 180;
  const e = ((x + 1) / count) * 360 - 180;
  const n = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / count))) * 180) / Math.PI;
  const s = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / count))) * 180) / Math.PI;
  return { w, s, e, n };
}

/** 하버사인 구면 거리(km). */
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = (bLat - aLat) * DEG2RAD;
  let dLng = bLng - aLng;
  while (dLng > 180) dLng -= 360;
  while (dLng < -180) dLng += 360;
  const s1 = Math.sin(dLat * 0.5);
  const s2 = Math.sin(dLng * DEG2RAD * 0.5);
  const h = s1 * s1 + Math.cos(aLat * DEG2RAD) * Math.cos(bLat * DEG2RAD) * s2 * s2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 시각 분위기: 아침·낮·노을·푸른 저녁(밤). */
export type TimeMood = 'morning' | 'day' | 'sunset' | 'night';

/**
 * 사진 타임스탬프('YYYY-MM-DD HH:MM:SS' 또는 ISO 문자열)에서 시(hour)를 읽어 시각 분위기를 결정한다.
 * 파싱 실패 시 밝은 낮('day')을 기본으로 한다.
 */
export function moodFromTimestamp(ts?: string | null): TimeMood {
  if (!ts) return 'day';
  const m = ts.match(/[ T](\d{2}):(\d{2})/);
  if (!m) return 'day';
  const h = Number(m[1]) + Number(m[2]) / 60;
  if (!Number.isFinite(h)) return 'day';
  if (h >= 5.5 && h < 9.5) return 'morning';
  if (h >= 9.5 && h < 16.5) return 'day';
  if (h >= 16.5 && h < 19.5) return 'sunset';
  return 'night';
}

/** 두 각도 사이의 최단 각도 차이(-π..+π). */
export function shortestAngleDelta(fromRad: number, toRad: number): number {
  let d = (toRad - fromRad) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** 부드러운 S곡선(cubic smoothstep). */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** 5차 부드러운 S곡선(가속도까지 연속). */
export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
