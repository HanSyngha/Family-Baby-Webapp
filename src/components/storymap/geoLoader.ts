// 메르카토르 투영과 자연지구(Natural Earth) 경량 지형 JSON 동적 로더.
// Path2D는 도형별 중심(ox, oy) 기준 로컬 좌표로 한 번만 만들어 재사용한다(고배율 떨림 방지 + 60fps).

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const MIN_LAT = -82;
export const MAX_LAT = 82;

/** 위도 → 메르카토르 Y(북쪽이 작은 값, 화면 위쪽). */
export function latToMercY(lat: number): number {
  const clamped = Math.max(MIN_LAT, Math.min(MAX_LAT, lat));
  return -RAD2DEG * Math.log(Math.tan(Math.PI / 4 + (clamped * DEG2RAD) / 2));
}

/** 메르카토르 Y → 위도. */
export function mercYToLat(my: number): number {
  return (2 * Math.atan(Math.exp(-my * DEG2RAD)) - Math.PI / 2) * RAD2DEG;
}

/** 두 경도 사이의 최단 차이(-180..180, 태평양 횡단 대응). */
export function shortestLngDelta(fromLng: number, toLng: number): number {
  let d = toLng - fromLng;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = (bLat - aLat) * DEG2RAD;
  const dLng = shortestLngDelta(aLng, bLng) * DEG2RAD;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(aLat * DEG2RAD) * Math.cos(bLat * DEG2RAD) * s2 * s2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface GeoFeatureJson {
  id: string;
  n?: string;
  b: number[];    // [minLng, minLat, maxLng, maxLat]
  c?: number[];   // [lng, lat]
  r: number[][];  // delta-encoded [lng0*q, lat0*q, dlng, dlat, ...]
}

export interface GeoLayerJson {
  q: number;
  bbox: number[];
  land: GeoFeatureJson[];
  borders?: GeoFeatureJson[];
  lakes?: GeoFeatureJson[];
}

export interface CompiledFeature {
  id: string;
  name?: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  ox: number;
  oy: number;
  cx?: number;
  cy?: number;
  path: Path2D;
}

export interface CompiledLayer {
  key: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  land: CompiledFeature[];
  borders: CompiledFeature[];
  lakes: CompiledFeature[];
}

export interface RegionSpec {
  key: string;
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  load: () => Promise<{ default: GeoLayerJson }>;
}

function makeRegion(
  key: string,
  bbox: [number, number, number, number],
  load: () => Promise<{ default: GeoLayerJson }>,
): RegionSpec {
  return {
    key,
    bbox,
    minX: bbox[0],
    minY: latToMercY(bbox[3]),
    maxX: bbox[2],
    maxY: latToMercY(bbox[1]),
    load,
  };
}

// 화면에 보일 때만 동적 import로 불러오는 상세 지역 목록
export const DETAILED_REGIONS: RegionSpec[] = [
  makeRegion('korea', [124.0, 32.8, 132.2, 43.2], () => import('./geo/korea.json')),
  makeRegion('japan', [127.4, 24.0, 146.2, 45.8], () => import('./geo/japan.json')),
  makeRegion('europe_alps', [4.5, 40.5, 20.8, 49.5], () => import('./geo/europe_alps.json')),
  makeRegion('europe_iberia', [-10.0, 35.5, 5.2, 44.5], () => import('./geo/europe_iberia.json')),
  makeRegion('malay_borneo', [98.5, -4.2, 119.8, 8.2], () => import('./geo/malay_borneo.json')),
  makeRegion('china_south', [106.0, 18.0, 124.2, 33.4], () => import('./geo/china_south.json')),
  makeRegion('turkey', [25.0, 34.5, 45.2, 42.8], () => import('./geo/turkey.json')),
];

function compileFeature(f: GeoFeatureJson, q: number): CompiledFeature {
  const minX = f.b[0];
  const maxX = f.b[2];
  const minY = latToMercY(f.b[3]);
  const maxY = latToMercY(f.b[1]);
  const ox = (minX + maxX) * 0.5;
  const oy = (minY + maxY) * 0.5;
  const path = new Path2D();

  for (const ring of f.r) {
    if (ring.length < 6) continue;
    let ix = ring[0];
    let iy = ring[1];
    path.moveTo(ix / q - ox, latToMercY(iy / q) - oy);
    for (let i = 2; i < ring.length; i += 2) {
      ix += ring[i];
      iy += ring[i + 1];
      path.lineTo(ix / q - ox, latToMercY(iy / q) - oy);
    }
    path.closePath();
  }

  return {
    id: f.id,
    name: f.n,
    minX,
    minY,
    maxX,
    maxY,
    ox,
    oy,
    cx: f.c ? f.c[0] : undefined,
    cy: f.c ? latToMercY(f.c[1]) : undefined,
    path,
  };
}

function compileLayer(key: string, json: GeoLayerJson): CompiledLayer {
  const q = json.q || 100;
  return {
    key,
    minX: json.bbox[0],
    minY: latToMercY(json.bbox[3]),
    maxX: json.bbox[2],
    maxY: latToMercY(json.bbox[1]),
    land: json.land.map(f => compileFeature(f, q)),
    borders: (json.borders ?? []).map(f => compileFeature(f, q)),
    lakes: (json.lakes ?? []).map(f => compileFeature(f, q)),
  };
}

let worldPromise: Promise<CompiledLayer> | null = null;
let worldCache: CompiledLayer | null = null;
const regionCache = new Map<string, CompiledLayer>();
const regionPending = new Map<string, Promise<CompiledLayer | null>>();

export function getLoadedWorld(): CompiledLayer | null {
  return worldCache;
}

export function loadWorldGeo(): Promise<CompiledLayer> {
  if (worldCache) return Promise.resolve(worldCache);
  if (!worldPromise) {
    worldPromise = import('./geo/world.json').then(mod => {
      worldCache = compileLayer('world', mod.default);
      return worldCache;
    });
  }
  return worldPromise;
}

export function getLoadedRegions(): CompiledLayer[] {
  return [...regionCache.values()];
}

export function boxesIntersect(
  aMinX: number, aMinY: number, aMaxX: number, aMaxY: number,
  bMinX: number, bMinY: number, bMaxX: number, bMaxY: number,
): boolean {
  return aMaxX >= bMinX && aMinX <= bMaxX && aMaxY >= bMinY && aMinY <= bMaxY;
}

/** 현재 화면 범위에 겹치는 상세 지역 JSON만 골라 동적 import한다. */
export function ensureRegionsForView(
  visMinX: number,
  visMinY: number,
  visMaxX: number,
  visMaxY: number,
  span: number,
  onReady: () => void,
): void {
  if (span > 22) return;
  for (const reg of DETAILED_REGIONS) {
    if (regionCache.has(reg.key) || regionPending.has(reg.key)) continue;
    // 경도 랩어라운드(-360, 0, +360)까지 고려해 화면과 겹치는지 본다.
    const hits =
      boxesIntersect(visMinX, visMinY, visMaxX, visMaxY, reg.minX, reg.minY, reg.maxX, reg.maxY) ||
      boxesIntersect(visMinX + 360, visMinY, visMaxX + 360, visMaxY, reg.minX, reg.minY, reg.maxX, reg.maxY) ||
      boxesIntersect(visMinX - 360, visMinY, visMaxX - 360, visMaxY, reg.minX, reg.minY, reg.maxX, reg.maxY);
    if (!hits) continue;

    const p = reg
      .load()
      .then(mod => {
        const compiled = compileLayer(reg.key, mod.default);
        regionCache.set(reg.key, compiled);
        regionPending.delete(reg.key);
        onReady();
        return compiled;
      })
      .catch(() => {
        regionPending.delete(reg.key);
        return null;
      });
    regionPending.set(reg.key, p);
  }
}
