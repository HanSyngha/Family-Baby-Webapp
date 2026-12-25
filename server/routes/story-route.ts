import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { ADMIN_USER_IDS, isAdminUserId } from '../admins.js';
import { getTravelLog, travelItemsWhere, type TravelLog } from '../travel-logs.js';
import { buildFamilyChapters, type FamilyPoint } from '../story-family.js';
import { attachHomes, listStoryHomes, listStoryNights, moveInDays, saveStoryHomes, saveStoryNights } from '../story-homes.js';
import { haversineKm, resolveAutoName, resolveCountryCode } from '../geo-places.js';

// 우리 이야기 지도: 처음 만난 뒤의 데이트(하루)와 여행을 시간순 장(chapter)·머문 곳(stop)·이동 구간(leg)으로 돌려준다.
// 좌표·라벨은 절대 로그에 남기지 않는다. 공유 자료이므로 5분 메모리 캐시를 둔다.

export type StoryMode = 'car' | 'plane' | 'train' | 'ship';

export interface StoryStopItem {
  id: number;
  type: string;
  v: string;
}

export interface StoryStop {
  lat: number;
  lng: number;
  label: string;
  from: string;
  to: string;
  count: number;
  items: StoryStopItem[];
  role?: 'home' | 'pickup' | 'dropoff' | 'transit'; // 사진 없는 자리: 집에서 출발·도착, 데리러 감, 데려다줌, 공항
  who?: number[]; // 이 자리를 떠날 때 함께 타고 있는 사람
  activity?: string; // 그 자리에서 한 일(지도에서 따로 연출: 'parasail')
}

export type StoryPerson = { id: number; name: string; image: string | null };
type StoryData = { chapters: StoryChapter[]; birthDate?: string; people?: StoryPerson[]; car?: { plate: string } };

export interface StoryLeg {
  from: number;
  to: number;
  mode: StoryMode;
}

export interface StoryChapter {
  key: string;
  kind: 'day' | 'trip';
  tripId?: number;
  date: string;
  endDate: string;
  title: string;
  place: string;
  count: number;
  overseas: boolean;
  stops: StoryStop[];
  legs: StoryLeg[];
}

export interface ManualModeInput {
  fromAt: string;
  toAt: string;
  mode: StoryMode;
  lat?: number | null;
  lng?: number | null;
  label?: string | null;
}

export interface MediaPoint {
  id: number;
  type: string;
  filename: string;
  hash: string | null;
  createdAt: string;
  lat: number;
  lng: number;
  label: string | null;
}

const VALID_MODES = new Set<StoryMode>(['car', 'plane', 'train', 'ship']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/;
const CACHE_MS = 5 * 60 * 1000;
const DAY_MIN_PHOTOS = 5;
const DAY_MAX_STOPS = 8;
const TRIP_MAX_STOPS = 60;
const MAX_STOP_ITEMS = 6;
const AIRPORT_RE = /공항|airport|aeroporto|aeropuerto|aéroport|flughafen|havaliman|空港|changi|창이|나리타|하네다|간사이|klia/i;

// 다른 나라로 갈 때 바다를 건너게 되는 섬나라·반도(대한민국 포함)
const SEA_ISOLATED_COUNTRIES = new Set([
  'KR', 'JP', 'TW', 'PH', 'AU', 'NZ', 'IS', 'LK', 'MV', 'CY', 'MT',
  'GU', 'MP', 'PW', 'FJ', 'CU', 'JM', 'DO', 'MG', 'MU', 'SC', 'GB', 'IE', 'ID', 'BN',
]);

const AMERICAS = new Set(['US', 'CA', 'MX', 'BR', 'AR', 'PE', 'CL', 'CO', 'CR', 'PA', 'CU', 'JM', 'DO']);
const OCEANIA = new Set(['AU', 'NZ', 'FJ', 'PG', 'NC', 'PF', 'GU', 'MP', 'PW']);
const NORTH_AFRICA = new Set(['MA', 'DZ', 'TN', 'LY', 'EG']);
const MED_EUROPE = new Set(['ES', 'PT', 'FR', 'IT', 'GR', 'HR', 'SI', 'MT', 'CY', 'MC', 'AD']);
const IBERIA = new Set(['ES', 'PT', 'AD']);
const EAST_MED = new Set(['IT', 'GR', 'TR', 'HR', 'SI', 'ME', 'AL', 'BA']);
const MAINLAND_SEA_NEAR_SG = new Set(['MY', 'TH', 'KH', 'VN', 'LA', 'MM']);

let sharedCache: { at: number; data: StoryData } | null = null;
const tripCache = new Map<number, { at: number; data: StoryData }>();

export function clearStoryRouteCache() {
  sharedCache = null;
  tripCache.clear();
}

/** 대한민국 범위 판정(대마도·대한해협 일본 쪽 제외). */
export function isInKorea(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < 33.0 || lat > 38.7 || lng < 124.5 || lng > 131.9) return false;
  if (lng > 128.5 && lat < 33.9) return false;
  if (lng > 129.12 && lat < 34.85) return false;
  if (lng > 129.65 && lat < 36.5) return false;
  return true;
}

export function normalizeTs(ts: string): string {
  const s = ts.trim().replace('T', ' ');
  return s.length === 16 ? `${s}:00` : s;
}

export function parseTsMs(ts: string): number {
  const norm = normalizeTs(ts).replace(' ', 'T');
  const withZone = /Z$|[+-]\d{2}:\d{2}$/.test(norm) ? norm : `${norm}Z`;
  return Date.parse(withZone);
}

function resolveCountry(lat: number, lng: number): string | null {
  if (isInKorea(lat, lng)) return 'KR';
  return resolveCountryCode(lat, lng);
}

function landmassGroup(code: string): string {
  if (AMERICAS.has(code)) return 'AM';
  if (OCEANIA.has(code)) return 'OC';
  return 'AFEU';
}

/** 두 지점이 서로 다른 나라이며 바다를 건너는지 판정한다. */
export function crossesSeaBetweenCountries(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  countryA?: string | null,
  countryB?: string | null,
): boolean {
  const cA = countryA !== undefined ? countryA : resolveCountry(aLat, aLng);
  const cB = countryB !== undefined ? countryB : resolveCountry(bLat, bLng);

  // 오프라인 지명 색인이 없을 때도 국내↔해외 판정은 정확하게 동작시킨다.
  if (!cA || !cB) {
    return isInKorea(aLat, aLng) !== isInKorea(bLat, bLng);
  }
  if (cA === cB) return false;

  // 대륙권이 다르면 대양 횡단
  if (landmassGroup(cA) !== landmassGroup(cB)) return true;

  // 영국↔아일랜드·보르네오 육로 인접(ID↔MY/BN)은 예외
  const pair = [cA, cB].sort().join(':');
  if (pair === 'GB:IE' || pair === 'BN:MY' || pair === 'ID:PG' || pair === 'ID:TL') return false;
  if (pair === 'ID:MY' && aLng > 108 && bLng > 108) return false;

  if (SEA_ISOLATED_COUNTRIES.has(cA) || SEA_ISOLATED_COUNTRIES.has(cB)) return true;

  // 싱가포르는 말레이반도(경도 < 106) 및 본토 동남아만 육로 연결, 보르네오(경도 >= 107)나 그 밖은 바다 건넘
  if (cA === 'SG' || cB === 'SG') {
    const other = cA === 'SG' ? cB : cA;
    const otherLng = cA === 'SG' ? bLng : aLng;
    if (!MAINLAND_SEA_NEAR_SG.has(other)) return true;
    if (other === 'MY' && otherLng >= 107) return true;
    return false;
  }

  // 지중해 횡단(유럽 ↔ 북아프리카, 이베리아 ↔ 이탈리아·동지중해)
  if ((MED_EUROPE.has(cA) && NORTH_AFRICA.has(cB)) || (MED_EUROPE.has(cB) && NORTH_AFRICA.has(cA))) return true;
  if ((IBERIA.has(cA) && EAST_MED.has(cB)) || (IBERIA.has(cB) && EAST_MED.has(cA))) return true;

  return false;
}

/** 탈것 기본 규칙: 60km 초과 + 250km/h 초과, 또는 바다 건너 다른 나라 700km 이상 → plane, 그 밖은 car. */
export function inferDefaultMode(
  from: { lat: number; lng: number; to: string },
  to: { lat: number; lng: number; from: string },
  countryResolver?: (lat: number, lng: number) => string | null,
): StoryMode {
  // 국내 이동은 자동차. 시각이 어긋난 사진 때문에 비행기가 뜨지 않게 한다(제주처럼 비행기로 간 곳은 사람이 정한 탈것으로 넣는다).
  if (isInKorea(from.lat, from.lng) && isInKorea(to.lat, to.lng)) return 'car';
  const dist = haversineKm(from.lat, from.lng, to.lat, to.lng);
  const dtHours = (parseTsMs(to.from) - parseTsMs(from.to)) / 3_600_000;
  const speed = dtHours > 0 ? dist / dtHours : (dist > 0 ? Infinity : 0);

  if (dist > 60 && speed > 250) return 'plane';
  if (dist >= 700) {
    const cA = countryResolver ? countryResolver(from.lat, from.lng) : resolveCountry(from.lat, from.lng);
    const cB = countryResolver ? countryResolver(to.lat, to.lng) : resolveCountry(to.lat, to.lng);
    if (crossesSeaBetweenCountries(from.lat, from.lng, to.lat, to.lng, cA, cB)) return 'plane';
  }
  return 'car';
}

interface ActivityInput { fromAt: string; toAt: string; kind: string }

interface RawStop {
  lat: number;
  lng: number;
  from: string;
  to: string;
  pts: MediaPoint[];
  activity?: string;
}

/** 특별한 활동(패러세일링 등) 시간의 사진은 앞뒤 장소와 가까워도 따로 한 곳으로 뗀다. */
function splitActivities(stops: RawStop[], points: MediaPoint[], activities: ActivityInput[]): RawStop[] {
  for (const a of activities) {
    const during = points.filter(p => p.createdAt >= a.fromAt && p.createdAt <= a.toAt);
    if (!during.length) continue;
    const rest = stops.flatMap(s => {
      if (s.activity || s.to < a.fromAt || s.from > a.toAt) return [s];
      return [s.pts.filter(p => p.createdAt < a.fromAt), s.pts.filter(p => p.createdAt > a.toAt)]
        .filter(pts => pts.length > 0)
        .map(makeRawStop);
    });
    stops = [...rest, { ...makeRawStop(during), activity: a.kind }].sort((x, y) => x.from.localeCompare(y.from));
  }
  return stops;
}

function makeRawStop(pts: MediaPoint[]): RawStop {
  let sumLat = 0;
  let sumLng = 0;
  for (const p of pts) {
    sumLat += p.lat;
    sumLng += p.lng;
  }
  return {
    lat: sumLat / pts.length,
    lng: sumLng / pts.length,
    from: pts[0].createdAt,
    to: pts[pts.length - 1].createdAt,
    pts,
  };
}

function clusterPoints(points: MediaPoint[], radiusKm: number): RawStop[] {
  const stops: RawStop[] = [];
  for (const p of points) {
    const last = stops[stops.length - 1];
    if (!last || haversineKm(last.lat, last.lng, p.lat, p.lng) > radiusKm) {
      stops.push({ lat: p.lat, lng: p.lng, from: p.createdAt, to: p.createdAt, pts: [p] });
    } else {
      last.pts.push(p);
      const n = last.pts.length;
      last.lat += (p.lat - last.lat) / n;
      last.lng += (p.lng - last.lng) / n;
      last.to = p.createdAt;
    }
  }
  return stops;
}

function isAirportRawStop(stop: RawStop): boolean {
  for (const p of stop.pts) {
    if (p.label && AIRPORT_RE.test(p.label)) return true;
  }
  return false;
}

function mergeAdjacentStops(stops: RawStop[], radiusKm: number): RawStop[] {
  if (stops.length <= 1) return stops;
  const out: RawStop[] = [stops[0]];
  for (let i = 1; i < stops.length; i++) {
    const prev = out[out.length - 1];
    const curr = stops[i];
    if (haversineKm(prev.lat, prev.lng, curr.lat, curr.lng) <= radiusKm) {
      out[out.length - 1] = makeRawStop([...prev.pts, ...curr.pts]);
    } else {
      out.push(curr);
    }
  }
  return out;
}

/**
 * 이상한 좌표 걸러내기:
 * 1) 외톨이 점(3장 이하): 앞뒤 곳과 모두 200km 초과, 앞뒤끼리 60km 이하, 1시간 안 왕복.
 * 2) 비행기 안 사진: 양쪽과 모두 60km 초과, 속도 250km/h 초과, 공항 아님(머문 시간 30분 이하).
 */
export function filterOutlierStops(initialStops: RawStop[], radiusKm: number): RawStop[] {
  let stops = initialStops.slice();
  for (let pass = 0; pass < 8; pass++) {
    if (stops.length < 3) break;
    const keep = new Array<boolean>(stops.length).fill(true);
    let removed = 0;

    for (let i = 1; i < stops.length - 1; i++) {
      const prev = stops[i - 1];
      const curr = stops[i];
      const next = stops[i + 1];

      const dPrev = haversineKm(prev.lat, prev.lng, curr.lat, curr.lng);
      const dNext = haversineKm(curr.lat, curr.lng, next.lat, next.lng);
      const dSkip = haversineKm(prev.lat, prev.lng, next.lat, next.lng);
      const dtSkipH = (parseTsMs(next.from) - parseTsMs(prev.to)) / 3_600_000;

      // ① 외톨이 GPS 튐(3장 이하)
      if (curr.pts.length <= 3 && dPrev > 200 && dNext > 200 && dSkip <= 60 && dtSkipH <= 1) {
        keep[i] = false;
        removed++;
        continue;
      }

      // ② 이동 중 비행기 안에서 찍은 점(공항 제외, 짧은 머묾)
      if (dPrev > 60 && dNext > 60 && !isAirportRawStop(curr)) {
        const dwellH = (parseTsMs(curr.to) - parseTsMs(curr.from)) / 3_600_000;
        if (dwellH <= 0.5) {
          const dtPrevH = (parseTsMs(curr.from) - parseTsMs(prev.to)) / 3_600_000;
          const dtNextH = (parseTsMs(next.from) - parseTsMs(curr.to)) / 3_600_000;
          const speedPrev = dtPrevH > 0 ? dPrev / dtPrevH : Infinity;
          const speedNext = dtNextH > 0 ? dNext / dtNextH : Infinity;
          const overallSpeed = dtSkipH > 0 ? (dPrev + dNext) / dtSkipH : Infinity;
          if (
            (speedPrev > 250 && speedNext > 250) ||
            (overallSpeed > 250 && (speedPrev > 250 || speedNext > 250))
          ) {
            keep[i] = false;
            removed++;
          }
        }
      }
    }

    if (removed === 0) break;
    stops = mergeAdjacentStops(stops.filter((_, idx) => keep[idx]), radiusKm);
  }
  return stops;
}

/** 비행 중에 여러 번 찍어 토막 난 구간을 하나로: 빠른 구간이 이어지는 동안의 곳(공항 제외)과, 착륙 직전 상공에서 찍은 곳을 뺀다. */
export function collapseFlights(stops: RawStop[]): RawStop[] {
  const hours = (i: number) => (parseTsMs(stops[i + 1].from) - parseTsMs(stops[i].to)) / 3_600_000;
  const fast = (i: number) => {
    const d = haversineKm(stops[i].lat, stops[i].lng, stops[i + 1].lat, stops[i + 1].lng);
    const h = hours(i);
    return d > 60 && (h > 0 ? d / h : Infinity) > 250;
  };
  const drop = new Set<number>();
  for (let i = 0; i < stops.length - 1; i++) {
    if (!fast(i) || (isInKorea(stops[i].lat, stops[i].lng) && isInKorea(stops[i + 1].lat, stops[i + 1].lng))) continue;
    let lastFast = i;
    let j = i + 1;
    for (; j < stops.length - 1; j++) {
      const dwell = (parseTsMs(stops[j].to) - parseTsMs(stops[j].from)) / 3_600_000;
      if (isAirportRawStop(stops[j]) || dwell > 0.5 || !(fast(j) || hours(j) < 1)) break;
      if (fast(j)) lastFast = j;
    }
    const end = isAirportRawStop(stops[j]) ? j - 1 : lastFast;
    for (let k = i + 1; k <= end; k++) drop.add(k);
    i = Math.max(i, end);
  }
  return stops.filter((_, i) => !drop.has(i));
}

function pickStopItems(pts: MediaPoint[]): StoryStopItem[] {
  const images = pts.filter(p => p.type === 'image');
  const others = pts.filter(p => p.type !== 'image');
  const chosen: MediaPoint[] = [];

  if (images.length <= MAX_STOP_ITEMS) {
    chosen.push(...images);
    for (const o of others) {
      if (chosen.length >= MAX_STOP_ITEMS) break;
      chosen.push(o);
    }
  } else {
    // 사진이 많을 때는 첫 장 포함해 고르게 6장을 고른다.
    for (let i = 0; i < MAX_STOP_ITEMS; i++) {
      const idx = Math.floor((i * (images.length - 1)) / (MAX_STOP_ITEMS - 1));
      chosen.push(images[idx]);
    }
  }
  return chosen.map(p => ({ id: p.id, type: p.type, v: p.filename }));
}

export function mostFrequentLabel(pts: MediaPoint[]): string | null {
  const counts = new Map<string, number>();
  for (const p of pts) {
    const lbl = p.label?.trim();
    if (!lbl) continue;
    counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [lbl, c] of counts) {
    if (c > bestCount) {
      bestCount = c;
      best = lbl;
    }
  }
  return best;
}

export function dedupePoints<T extends MediaPoint>(rows: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
    if (r.lat < -90 || r.lat > 90 || r.lng < -180 || r.lng > 180) continue;
    if (Math.abs(r.lat) < 0.0001 && Math.abs(r.lng) < 0.0001) continue;
    const key = r.hash || `id:${r.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/** 한 장(하루 또는 여행)의 점들에서 머문 곳과 이동 구간을 계산한다. */
export function buildStopsAndLegs(
  rawPoints: MediaPoint[],
  kind: 'day' | 'trip',
  manualModes: ManualModeInput[] = [],
  options?: {
    resolveName?: (lat: number, lng: number) => string | null;
    resolveCountry?: (lat: number, lng: number) => string | null;
    activities?: ActivityInput[];
    radiusKm?: number;
    maxStops?: number;
  },
): { stops: StoryStop[]; legs: StoryLeg[]; overseas: boolean; keptCount: number } {
  const points = dedupePoints(rawPoints);
  if (points.length === 0) return { stops: [], legs: [], overseas: false, keptCount: 0 };

  const nameFn = options?.resolveName ?? resolveAutoName;
  const allDomestic = points.every(p => isInKorea(p.lat, p.lng));
  let radiusKm = options?.radiusKm ?? (kind === 'day' && allDomestic ? 0.5 : 3.0);

  let rawStops = collapseFlights(filterOutlierStops(clusterPoints(points, radiusKm), radiusKm));

  // 여행 장이 60곳을 넘으면 반경을 1.6배씩 늘려 60곳 이하로 줄인다.
  if (kind === 'trip' && rawStops.length > TRIP_MAX_STOPS) {
    const cleanPts = rawStops.flatMap(s => s.pts);
    while (rawStops.length > TRIP_MAX_STOPS && radiusKm < 500) {
      radiusKm *= 1.6;
      rawStops = collapseFlights(filterOutlierStops(clusterPoints(cleanPts, radiusKm), radiusKm));
    }
  }

  // 하루 장은 최대 8곳(장수 많은 순으로 남기고 시간순 유지).
  const maxStops = options?.maxStops ?? DAY_MAX_STOPS;
  if (kind === 'day' && rawStops.length > maxStops) {
    const indexed = rawStops.map((s, idx) => ({ s, idx }));
    indexed.sort((a, b) => b.s.pts.length - a.s.pts.length || a.idx - b.idx);
    rawStops = indexed
      .slice(0, maxStops)
      .sort((a, b) => a.idx - b.idx)
      .map(x => x.s);
    if (options?.maxStops) rawStops = mergeAdjacentStops(rawStops, radiusKm); // 사이가 빠져 같은 곳이 이어지면 하나로
  }

  rawStops = splitActivities(rawStops, points, options?.activities ?? []);

  const keptCount = rawStops.reduce((sum, s) => sum + s.pts.length, 0);

  type TaggedStop = StoryStop & { _wp: boolean; _ord: number };
  const tagged: TaggedStop[] = rawStops.map((s, idx) => ({
    lat: Math.round(s.lat * 1e5) / 1e5,
    lng: Math.round(s.lng * 1e5) / 1e5,
    label: mostFrequentLabel(s.pts) ?? nameFn(s.lat, s.lng) ?? '머문 곳',
    from: s.from,
    to: s.to,
    count: s.pts.length,
    items: pickStopItems(s.pts),
    ...(s.activity ? { activity: s.activity } : {}),
    _wp: false,
    _ord: idx,
  }));

  // 사람이 정한 탈것 중 좌표·이름이 있는 것은 fromAt 시각의 경유지로 끼워 넣는다.
  const normModes = manualModes.map((m, idx) => ({
    fromAt: normalizeTs(m.fromAt),
    toAt: normalizeTs(m.toAt),
    fromMs: parseTsMs(m.fromAt),
    toMs: parseTsMs(m.toAt),
    mode: m.mode,
    lat: m.lat ?? null,
    lng: m.lng ?? null,
    label: m.label?.trim() || null,
    ord: 10000 + idx,
  }));

  for (const m of normModes) {
    if (m.lat != null && m.lng != null && m.label && Number.isFinite(m.lat) && Number.isFinite(m.lng)) {
      tagged.push({
        lat: Math.round(m.lat * 1e5) / 1e5,
        lng: Math.round(m.lng * 1e5) / 1e5,
        label: m.label,
        from: m.fromAt,
        to: m.fromAt,
        count: 0,
        items: [],
        _wp: true,
        _ord: m.ord,
      });
    }
  }

  tagged.sort((a, b) => {
    const dt = parseTsMs(a.from) - parseTsMs(b.from);
    if (dt !== 0) return dt;
    if (a._wp !== b._wp) return a._wp ? 1 : -1;
    return a._ord - b._ord;
  });

  const stops: StoryStop[] = tagged.map(({ _wp: _w, _ord: _o, ...rest }) => rest);
  const legs: StoryLeg[] = [];

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    let mode = inferDefaultMode(a, b, options?.resolveCountry);

    const legStart = parseTsMs(a.to);
    const legEnd = parseTsMs(b.from);
    if (normModes.length > 0 && legEnd > legStart) {
      let bestOverlap = 0;
      let bestMode: StoryMode | null = null;
      for (const m of normModes) {
        const overlap = Math.min(legEnd, m.toMs) - Math.max(legStart, m.fromMs);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestMode = m.mode;
        }
      }
      if (bestMode) mode = bestMode;
    }

    legs.push({ from: i, to: i + 1, mode });
  }

  const overseas = stops.some(s => !isInKorea(s.lat, s.lng));
  return { stops, legs, overseas, keptCount };
}

function buildTripChapter(log: TravelLog, points: MediaPoint[], modes: ManualModeInput[]): StoryChapter | null {
  const { stops, legs, overseas, keptCount } = buildStopsAndLegs(points, 'trip', modes, {
    activities: db.prepare('SELECT fromAt, toAt, kind FROM travel_log_activities WHERE logId = ? ORDER BY fromAt').all(log.id) as ActivityInput[],
  });
  if (stops.length === 0) return null;
  const place = log.place.trim() || mostFrequentLabel(points) || stops[0].label;
  return {
    key: `trip:${log.id}`,
    kind: 'trip',
    tripId: log.id,
    date: log.startDate,
    endDate: log.endDate,
    title: log.title,
    place,
    count: keptCount,
    overseas,
    stops,
    legs,
  };
}

/** 우리 차 번호판. 저장소가 공개라 데이터 폴더의 story-car.json에만 둔다. */
function storyCar(): { car?: { plate: string } } {
  try {
    const { plate } = JSON.parse(fs.readFileSync(path.resolve('data', 'story-car.json'), 'utf8'));
    return typeof plate === 'string' && plate.length <= 12 ? { car: { plate } } : {};
  } catch { return {}; }
}

/** 지도에서 타고 내리는 두 사람의 이름·얼굴. */
function storyPeople(): { people: StoryPerson[]; car?: { plate: string } } {
  const get = db.prepare('SELECT id, name, profileImage AS image FROM users WHERE id = ?');
  return { people: ADMIN_USER_IDS.map(id => get.get(id) as StoryPerson | undefined).filter((p): p is StoryPerson => !!p), ...storyCar() };
}

function buildSharedStory(): StoryData {
  // 1) 기념일(처음 만난 날) · 아이 출생일
  const metRow = db
    .prepare("SELECT date FROM family_milestones WHERE key = 'met'")
    .get() as { date: string } | undefined;
  const metDate = metRow?.date && DATE_RE.test(metRow.date) ? metRow.date : null;

  const birthRow = db
    .prepare('SELECT birthDate FROM babies WHERE birthDate IS NOT NULL ORDER BY id LIMIT 1')
    .get() as { birthDate: string } | undefined;
  const birthRaw = birthRow?.birthDate?.slice(0, 10) ?? null;
  const birthDate = birthRaw && DATE_RE.test(birthRaw) ? birthRaw : null;

  // 2) 공유 여행 목록과 수동 탈것·사진 한 번에 조회
  const trips = db
    .prepare("SELECT id, scope, ownerId, title, place, startDate, endDate, coverMediaId FROM travel_logs WHERE scope = 'shared' ORDER BY startDate, id")
    .all() as TravelLog[];

  const modesByLog = new Map<number, ManualModeInput[]>();
  const ptsByLog = new Map<number, MediaPoint[]>();
  const tripRanges: { start: string; end: string }[] = trips.map(t => ({ start: t.startDate, end: t.endDate }));

  if (trips.length > 0) {
    const modeRows = db
      .prepare(
        `SELECT m.logId, m.fromAt, m.toAt, m.mode, m.lat, m.lng, m.label
         FROM travel_log_modes m
         JOIN travel_logs tl ON tl.id = m.logId
         WHERE tl.scope = 'shared'
         ORDER BY m.logId, m.fromAt, m.id`,
      )
      .all() as (ManualModeInput & { logId: number })[];
    for (const r of modeRows) {
      let list = modesByLog.get(r.logId);
      if (!list) { list = []; modesByLog.set(r.logId, list); }
      list.push(r);
    }

    const tripPtRows = db
      .prepare(
        `SELECT ti.logId, m.id, m.type, m.filename, m.hash, m.createdAt, p.lat, p.lng, p.label
         FROM travel_log_items ti
         JOIN travel_logs tl ON tl.id = ti.logId
         JOIN media m ON m.id = ti.mediaId
         JOIN media_places p ON p.mediaId = m.id
         WHERE tl.scope = 'shared' AND m.visibility = 'shared'
           AND p.lat IS NOT NULL AND p.lng IS NOT NULL
         ORDER BY ti.logId, m.createdAt, m.id`,
      )
      .all() as (MediaPoint & { logId: number })[];
    for (const r of tripPtRows) {
      let list = ptsByLog.get(r.logId);
      if (!list) { list = []; ptsByLog.set(r.logId, list); }
      list.push(r);
    }
  }

  const chapters: StoryChapter[] = [];
  for (const t of trips) {
    const ch = buildTripChapter(t, ptsByLog.get(t.id) ?? [], modesByLog.get(t.id) ?? []);
    if (ch) chapters.push(ch);
  }

  // 3) 하루 장: 처음 만난 날 이후 ~ 아이 태어난 날 이전, 여행 기간 제외, 공유 사진 5장 이상
  const dayFrom = `${metDate ?? '1990-01-01'} 00:00:00`;
  const dayTo = birthDate ? `${birthDate} 00:00:00` : '9999-12-31 23:59:59';

  if (dayFrom < dayTo) {
    // timeline.ts와 동일하게 날짜 색인을 강제해 전체 스캔을 피한다.
    const rows = db
      .prepare(
        `SELECT m.id, m.type, m.filename, m.hash, m.createdAt, p.lat, p.lng, p.label
         FROM media m INDEXED BY idx_media_created
         JOIN media_places p ON p.mediaId = m.id
         WHERE m.createdAt >= @from AND m.createdAt < @to
           AND m.visibility = 'shared'
           AND p.lat IS NOT NULL AND p.lng IS NOT NULL
         ORDER BY m.createdAt, m.id`,
      )
      .all({ from: dayFrom, to: dayTo }) as MediaPoint[];

    const byDate = new Map<string, MediaPoint[]>();
    for (const r of rows) {
      const d = r.createdAt.slice(0, 10);
      if (!DATE_RE.test(d)) continue;
      let list = byDate.get(d);
      if (!list) { list = []; byDate.set(d, list); }
      list.push(r);
    }

    const inTripRange = (d: string) => tripRanges.some(tr => d >= tr.start && d <= tr.end);

    for (const [date, pts] of byDate) {
      if (inTripRange(date)) continue;
      const deduped = dedupePoints(pts);
      if (deduped.length < DAY_MIN_PHOTOS) continue;
      const { stops, legs, overseas, keptCount } = buildStopsAndLegs(deduped, 'day');
      if (stops.length === 0) continue;
      const bestLabel = mostFrequentLabel(deduped) ?? stops[0].label;
      chapters.push({
        key: `day:${date}`,
        kind: 'day',
        date,
        endDate: date,
        title: bestLabel,
        place: bestLabel,
        count: keptCount,
        overseas,
        stops,
        legs,
      });
    }
  }

  // 4) 집에서 나서고 돌아오는 길 + 합친 날
  const homes = listStoryHomes();
  const [driver, rider] = ADMIN_USER_IDS;
  const nights = listStoryNights();
  const withHomes = homes.length ? chapters.map(c => attachHomes(c, homes, driver, rider, isInKorea, nights)) : chapters;
  for (const mv of homes.length ? moveInDays(homes, driver, rider) : []) {
    const photos = dedupePoints((db
      .prepare("SELECT id, type, filename, hash, createdAt FROM media INDEXED BY idx_media_created WHERE createdAt >= ? AND createdAt < ? AND visibility = 'shared' ORDER BY createdAt, id")
      .all(`${mv.date} 00:00:00`, `${mv.date} 23:59:60`) as Omit<MediaPoint, 'lat' | 'lng' | 'label'>[])
      .map(m => ({ ...m, lat: mv.to.lat, lng: mv.to.lng, label: null })));
    const at = `${mv.date} 12:00:00`;
    const base = { from: at, to: at, count: 0, items: [] as StoryStopItem[] };
    const stops: StoryStop[] = [
      ...(mv.driverFrom ? [{ ...base, lat: mv.driverFrom.lat, lng: mv.driverFrom.lng, label: mv.driverFrom.label, role: 'home' as const, who: [driver] }] : []),
      { ...base, lat: mv.from.lat, lng: mv.from.lng, label: mv.from.label, role: 'pickup', who: [driver, rider] },
      { ...base, lat: mv.to.lat, lng: mv.to.lng, label: mv.to.label, role: 'home', who: [driver, rider], count: photos.length, items: pickStopItems(photos) },
    ];
    withHomes.push({
      key: `movein:${mv.date}`, kind: 'day', date: mv.date, endDate: mv.date, title: '함께 살기 시작한 날', place: mv.to.label,
      count: photos.length, overseas: false, stops,
      legs: stops.slice(1).map((_, i) => ({ from: i, to: i + 1, mode: 'car' as const })),
    });
  }

  // 5) 태어난 날부터 오늘까지: 두 사람이 올린 공유 사진으로 가족이 함께 나간 날
  if (birthDate) {
    const rows = db
      .prepare(
        `SELECT m.id, m.type, m.filename, m.hash, m.createdAt, p.lat, p.lng, p.label, m.uploaderId,
                (SELECT group_concat(userId) FROM media_people WHERE mediaId = m.id) AS people
         FROM media m INDEXED BY idx_media_created
         JOIN media_places p ON p.mediaId = m.id
         WHERE m.createdAt >= ? AND m.visibility = 'shared' AND m.uploaderId IN (?, ?)
           AND p.lat IS NOT NULL AND p.lng IS NOT NULL
         ORDER BY m.createdAt, m.id`,
      )
      .all(`${birthDate} 00:00:00`, driver, rider) as FamilyPoint[];
    withHomes.push(...buildFamilyChapters(rows, birthDate, homes, driver, rider, d => tripRanges.some(tr => d >= tr.start && d <= tr.end)));
  }

  withHomes.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'trip' ? -1 : 1) || a.key.localeCompare(b.key));
  return { chapters: withHomes, ...(birthDate ? { birthDate } : {}), ...storyPeople() };
}

function buildSingleTrip(log: TravelLog): StoryData {
  const where = travelItemsWhere(log);
  const points = db
    .prepare(
      `SELECT m.id, m.type, m.filename, m.hash, m.createdAt, p.lat, p.lng, p.label
       FROM media m
       JOIN media_places p ON p.mediaId = m.id
       WHERE ${where} AND p.lat IS NOT NULL AND p.lng IS NOT NULL
       ORDER BY m.createdAt, m.id`,
    )
    .all() as MediaPoint[];

  const modes = db
    .prepare('SELECT fromAt, toAt, mode, lat, lng, label FROM travel_log_modes WHERE logId = ? ORDER BY fromAt, id')
    .all(log.id) as ManualModeInput[];

  const ch = buildTripChapter(log, points, modes);
  const built: StoryChapter[] = ch ? [ch] : [];
  const homes = log.scope === 'shared' ? listStoryHomes() : [];
  if (!homes.length) return { chapters: built };
  const [driver, rider] = ADMIN_USER_IDS;
  const nights = listStoryNights();
  return { chapters: built.map(c => attachHomes(c, homes, driver, rider, isInKorea, nights)), ...storyPeople() };
}

export function validateManualModes(raw: unknown): { ok: true; items: ManualModeInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length > 200) {
    return { ok: false, error: '탈것 목록 형식이 올바르지 않아요' };
  }
  const items: ManualModeInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return { ok: false, error: '항목 형식이 올바르지 않아요' };
    const e = entry as Record<string, unknown>;
    if (typeof e.fromAt !== 'string' || typeof e.toAt !== 'string') {
      return { ok: false, error: '시작·종료 시각이 필요해요' };
    }
    if (!TS_RE.test(e.fromAt.trim()) || !TS_RE.test(e.toAt.trim())) {
      return { ok: false, error: '시각 형식을 확인해 주세요' };
    }
    const fromAt = normalizeTs(e.fromAt);
    const toAt = normalizeTs(e.toAt);
    const fromMs = parseTsMs(fromAt);
    const toMs = parseTsMs(toAt);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) {
      return { ok: false, error: '종료 시각이 시작 시각보다 빠를 수 없어요' };
    }
    if (typeof e.mode !== 'string' || !VALID_MODES.has(e.mode as StoryMode)) {
      return { ok: false, error: '지원하지 않는 이동 수단이에요' };
    }

    const hasLat = e.lat !== undefined && e.lat !== null && e.lat !== '';
    const hasLng = e.lng !== undefined && e.lng !== null && e.lng !== '';
    const hasLabel = typeof e.label === 'string' && e.label.trim().length > 0;
    let lat: number | null = null;
    let lng: number | null = null;
    let label: string | null = null;

    if (hasLat || hasLng) {
      const nLat = Number(e.lat);
      const nLng = Number(e.lng);
      if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
        return { ok: false, error: '경유지 좌표 범위를 확인해 주세요' };
      }
      if (!hasLabel) {
        return { ok: false, error: '경유지 이름을 입력해 주세요' };
      }
      lat = nLat;
      lng = nLng;
      label = (e.label as string).trim().slice(0, 80);
    } else if (hasLabel) {
      label = (e.label as string).trim().slice(0, 80);
    }

    items.push({ fromAt, toAt, mode: e.mode as StoryMode, lat, lng, label });
  }
  return { ok: true, items };
}

export function registerStoryRouteRoutes(app: FastifyInstance) {
  db.exec('CREATE TABLE IF NOT EXISTS family_milestones (key TEXT PRIMARY KEY, date TEXT NOT NULL, updatedBy INTEGER, updatedAt TEXT)');
  const auth = { preHandler: [authenticate] };

  // 공유 이야기 전체 또는 여행 하나의 이동 경로
  app.get('/api/story-route', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    const tripParam = (request.query as Record<string, unknown> | undefined)?.trip;

    if (tripParam !== undefined && tripParam !== '') {
      const tripId = Number(tripParam);
      if (!Number.isInteger(tripId) || tripId <= 0) {
        return reply.code(404).send({ error: 'Not found' });
      }
      const log = getTravelLog(tripId, me);
      if (!log) return reply.code(404).send({ error: 'Not found' });

      const hit = tripCache.get(log.id);
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

      const data = buildSingleTrip(log);
      tripCache.set(log.id, { at: Date.now(), data });
      return data;
    }

    if (sharedCache && Date.now() - sharedCache.at < CACHE_MS) {
      return sharedCache.data;
    }
    const data = buildSharedStory();
    sharedCache = { at: Date.now(), data };
    return data;
  });

  // 두 사람이 살던 집(관리자만) — 집에서 나서고 데려다주는 길을 만드는 자료
  app.get('/api/story-homes', auth, async (request, reply) => {
    if (!isAdminUserId((request as any).user.userId)) return reply.code(404).send({ error: 'Not found' });
    return { homes: listStoryHomes() };
  });
  app.put('/api/story-homes', auth, async (request, reply) => {
    if (!isAdminUserId((request as any).user.userId)) return reply.code(404).send({ error: 'Not found' });
    if (!saveStoryHomes((request.body as { homes?: unknown } | null)?.homes)) return reply.code(400).send({ error: '집 자료 형식이 맞지 않습니다' });
    clearStoryRouteCache();
    return { homes: listStoryHomes() };
  });

  // 따로 살던 때 한 집에서 함께 잔 밤(관리자만)
  app.get('/api/story-nights', auth, async (request, reply) => {
    if (!isAdminUserId((request as any).user.userId)) return reply.code(404).send({ error: 'Not found' });
    return { nights: listStoryNights() };
  });
  app.put('/api/story-nights', auth, async (request, reply) => {
    if (!isAdminUserId((request as any).user.userId)) return reply.code(404).send({ error: 'Not found' });
    if (!saveStoryNights((request.body as { nights?: unknown } | null)?.nights)) return reply.code(400).send({ error: '밤 자료 형식이 맞지 않습니다' });
    clearStoryRouteCache();
    return { nights: listStoryNights() };
  });

  // 여행 구간별 수동 이동 수단 읽기
  app.get('/api/travel-logs/:id/modes', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const log = getTravelLog(id, me);
    if (!log) return reply.code(404).send({ error: 'Not found' });

    const items = db
      .prepare('SELECT id, fromAt, toAt, mode, lat, lng, label FROM travel_log_modes WHERE logId = ? ORDER BY fromAt, id')
      .all(log.id);
    return { items };
  });

  // 여행 구간별 수동 이동 수단 통째로 교체(관리자만)
  app.put('/api/travel-logs/:id/modes', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    if (!isAdminUserId(me)) return reply.code(404).send({ error: 'Not found' });
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const log = getTravelLog(id, me);
    if (!log) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as { items?: unknown };
    const validated = validateManualModes(body.items);
    if (!validated.ok) return reply.code(400).send({ error: validated.error });

    db.transaction(() => {
      db.prepare('DELETE FROM travel_log_modes WHERE logId = ?').run(log.id);
      const ins = db.prepare(
        'INSERT INTO travel_log_modes (logId, fromAt, toAt, mode, lat, lng, label) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const it of validated.items) {
        ins.run(log.id, it.fromAt, it.toAt, it.mode, it.lat ?? null, it.lng ?? null, it.label ?? null);
      }
    })();

    clearStoryRouteCache();
    const saved = db
      .prepare('SELECT id, fromAt, toAt, mode, lat, lng, label FROM travel_log_modes WHERE logId = ? ORDER BY fromAt, id')
      .all(log.id);
    return { items: saved };
  });
}
