import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

export interface PlaceSearchResult {
  name: string;
  nameEn: string;
  autoName: string;
  country: string;
  countryName: string;
  admin1: string;
  lat: number;
  lng: number;
  population: number;
}

const CELL_DEG = 0.5;
const NUM_LAT_CELLS = Math.ceil(180 / CELL_DEG); // 360
const NUM_LNG_CELLS = Math.ceil(360 / CELL_DEG); // 720
const MAX_LOCAL_DIST_KM = 30;
const MAX_COUNTRY_FALLBACK_KM = 1100;

const COUNTRY_KO: Record<string, string> = {
  KR: '한국',
  SG: '싱가포르',
  JP: '일본',
  TW: '대만',
  US: '미국',
  CN: '중국',
  HK: '홍콩',
  MO: '마카오',
  TH: '태국',
  VN: '베트남',
  MY: '말레이시아',
  ID: '인도네시아',
  PH: '필리핀',
  AU: '호주',
  NZ: '뉴질랜드',
  GB: '영국',
  FR: '프랑스',
  DE: '독일',
  IT: '이탈리아',
  ES: '스페인',
  CH: '스위스',
  AT: '오스트리아',
  NL: '네덜란드',
  BE: '벨기에',
  CZ: '체코',
  PT: '포르투갈',
  GR: '그리스',
  TR: '튀르키예',
  CA: '캐나다',
  MX: '멕시코',
  GU: '괌',
  MP: '사이판',
  IN: '인도',
  AE: '아랍에미리트',
  QA: '카타르',
  KH: '캄보디아',
  LA: '라오스',
  MM: '미얀마',
  BN: '브루나이',
  MN: '몽골',
  RU: '러시아',
  SE: '스웨덴',
  NO: '노르웨이',
  DK: '덴마크',
  FI: '핀란드',
  IS: '아이슬란드',
  IE: '아일랜드',
  PL: '폴란드',
  HU: '헝가리',
  HR: '크로아티아',
  BR: '브라질',
  AR: '아르헨티나',
  PE: '페루',
  CL: '칠레',
  EG: '이집트',
  MA: '모로코',
  ZA: '남아공',
  MV: '몰디브',
  LK: '스리랑카',
  NP: '네팔',
  FJ: '피지',
  PW: '팔라우',
  SA: '사우디아라비아',
  IL: '이스라엘',
  JO: '요르단',
  OM: '오만',
  BH: '바레인',
  KW: '쿠웨이트',
  KZ: '카자흐스탄',
  UZ: '우즈베키스탄',
  GE: '조지아',
  SK: '슬로바키아',
  SI: '슬로베니아',
  RO: '루마니아',
  BG: '불가리아',
  LU: '룩셈부르크',
  MC: '모나코',
  MT: '몰타',
  CY: '키프로스',
  EE: '에스토니아',
  LV: '라트비아',
  LT: '리투아니아',
  CO: '콜롬비아',
  CR: '코스타리카',
  PA: '파나마',
  KE: '케냐',
  TZ: '탄자니아',
  MU: '모리셔스',
  SC: '세이셸',
  TL: '동티모르',
  PG: '파푸아뉴기니',
  NC: '뉴칼레도니아',
  PF: '프랑스령 폴리네시아',
};

const KR_ADMIN1_KO: Record<string, string> = {
  Seoul: '서울',
  Busan: '부산',
  Incheon: '인천',
  Daegu: '대구',
  Daejeon: '대전',
  Gwangju: '광주',
  Ulsan: '울산',
  'Sejong-si': '세종',
  'Gyeonggi-do': '경기도',
  'Gangwon-do': '강원도',
  'North Chungcheong': '충청북도',
  'Chungcheongnam-do': '충청남도',
  'Jeollabuk-do': '전라북도',
  'Jeollanam-do': '전라남도',
  'Gyeongsangbuk-do': '경상북도',
  'Gyeongsangnam-do': '경상남도',
  'Jeju-do': '제주',
};

export function countryDisplayName(code: string): string {
  return COUNTRY_KO[code] || code;
}

export function admin1DisplayName(country: string, admin1: string): string {
  if (!admin1) return '';
  if (country === 'KR') return KR_ADMIN1_KO[admin1] || admin1;
  return admin1;
}

export function foldSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = sinLat * sinLat + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function cellKey(latIdx: number, lngIdx: number): number {
  return latIdx * 1024 + lngIdx;
}

function toLatCell(lat: number): number {
  return Math.max(0, Math.min(NUM_LAT_CELLS - 1, Math.floor((lat + 90) / CELL_DEG)));
}

function toLngCell(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360);
  return Math.max(0, Math.min(NUM_LNG_CELLS - 1, Math.floor(wrapped / CELL_DEG)));
}

interface GeoIndex {
  count: number;
  lats: Float64Array;
  lngs: Float64Array;
  pops: Int32Array;
  names: string[];
  namesKo: string[];
  namesSearch: string[];
  namesKoSearch: string[];
  countries: string[];
  admin1s: string[];
  grid: Map<number, number[]>;
  byPop: Int32Array;
}

let cachedIndex: GeoIndex | null = null;
let loadAttempted = false;

function resolvePlacesFilePath(customPath?: string): string | null {
  const candidates: string[] = [];
  if (customPath) candidates.push(customPath);
  if (process.env.PLACES_TSV_PATH) candidates.push(process.env.PLACES_TSV_PATH);
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.resolve(here, 'geo/places.tsv.gz'));
    candidates.push(path.resolve(here, '../geo/places.tsv.gz'));
    candidates.push(path.resolve(here, '../server/geo/places.tsv.gz'));
  } catch {}
  candidates.push(path.resolve('server/geo/places.tsv.gz'));
  candidates.push(path.resolve('dist/server/geo/places.tsv.gz'));

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function buildGeoIndexFromTsv(tsv: string): GeoIndex {
  const lines = tsv.split('\n');
  const rawLat: number[] = [];
  const rawLng: number[] = [];
  const rawPop: number[] = [];
  const names: string[] = [];
  const namesKo: string[] = [];
  const namesSearch: string[] = [];
  const namesKoSearch: string[] = [];
  const countries: string[] = [];
  const admin1s: string[] = [];
  const internPool = new Map<string, string>();
  const intern = (s: string): string => {
    const hit = internPool.get(s);
    if (hit !== undefined) return hit;
    internPool.set(s, s);
    return s;
  };

  const grid = new Map<number, number[]>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.charCodeAt(0) === 35 /* '#' */) continue;
    const cols = line.split('\t');
    if (cols.length < 7) continue;

    const lat = Number(cols[0]);
    const lng = Number(cols[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const name = cols[2].trim();
    const country = intern(cols[4].trim());
    let nameKo = cols[3].trim();
    // GeoNames cities500의 서울 한국어 별칭이 구명칭('경성')으로 들어있어 보정한다.
    if (country === 'KR' && name === 'Seoul' && nameKo === '경성') {
      nameKo = '서울';
    }
    const admin1 = intern(cols[5].trim());
    const pop = parseInt(cols[6], 10) || 0;

    const idx = rawLat.length;
    rawLat.push(lat);
    rawLng.push(lng);
    rawPop.push(pop);
    names.push(name);
    namesKo.push(nameKo);
    namesSearch.push(foldSearchText(name));
    namesKoSearch.push(nameKo ? nameKo.toLowerCase() : '');
    countries.push(country);
    admin1s.push(admin1);

    const k = cellKey(toLatCell(lat), toLngCell(lng));
    let bucket = grid.get(k);
    if (!bucket) {
      bucket = [];
      grid.set(k, bucket);
    }
    bucket.push(idx);
  }

  const count = rawLat.length;
  const lats = Float64Array.from(rawLat);
  const lngs = Float64Array.from(rawLng);
  const pops = Int32Array.from(rawPop);

  const byPop = new Int32Array(count);
  for (let i = 0; i < count; i++) byPop[i] = i;
  byPop.sort((a, b) => pops[b] - pops[a]);

  return {
    count,
    lats,
    lngs,
    pops,
    names,
    namesKo,
    namesSearch,
    namesKoSearch,
    countries,
    admin1s,
    grid,
    byPop,
  };
}

export function loadGeoIndex(customPath?: string): GeoIndex | null {
  if (cachedIndex) return cachedIndex;
  if (loadAttempted && !customPath) return null;
  loadAttempted = true;

  const filePath = resolvePlacesFilePath(customPath);
  if (!filePath) {
    console.warn('[Place] places.tsv.gz 파일을 찾지 못해 오프라인 지명 변환을 건너뜁니다');
    return null;
  }

  const start = Date.now();
  try {
    const gz = fs.readFileSync(filePath);
    const tsv = zlib.gunzipSync(gz).toString('utf8');
    cachedIndex = buildGeoIndexFromTsv(tsv);
    console.log(`[Place] 지명 데이터 로드 완료: ${cachedIndex.count}건 (${Date.now() - start}ms)`);
    return cachedIndex;
  } catch (err) {
    console.error('[Place] 지명 데이터 로드 실패:', err instanceof Error ? err.message : err);
    return null;
  }
}

export function formatPlaceDisplay(
  name: string,
  nameKo: string,
  country: string,
  admin1: string,
  distKm = 0,
): string {
  const cName = countryDisplayName(country);
  if (distKm > MAX_LOCAL_DIST_KM) {
    return cName;
  }
  const primary = nameKo || name;
  if (!primary) return cName;

  if (country === 'KR') {
    const aName = admin1DisplayName(country, admin1);
    if (aName && aName !== primary && !primary.startsWith(aName)) {
      return `${primary}, ${aName}`;
    }
    return primary === cName ? primary : `${primary}, ${cName}`;
  }

  if (primary === cName) return cName;
  return `${primary}, ${cName}`;
}

function searchNearestInRadius(
  idx: GeoIndex,
  lat: number,
  lng: number,
  radiusKm: number,
): { index: number; distKm: number } | null {
  const centerLatCell = toLatCell(lat);
  const centerLngCell = toLngCell(lng);

  const kmPerLatCell = CELL_DEG * 111.32;
  const dLatCells = Math.max(1, Math.ceil(radiusKm / kmPerLatCell));
  const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const kmPerLngCell = CELL_DEG * 111.32 * cosLat;
  const dLngCells = Math.min(Math.floor(NUM_LNG_CELLS / 2), Math.max(1, Math.ceil(radiusKm / kmPerLngCell)));

  const minLatCell = Math.max(0, centerLatCell - dLatCells);
  const maxLatCell = Math.min(NUM_LAT_CELLS - 1, centerLatCell + dLatCells);

  let bestIdx = -1;
  let bestDist = Infinity;

  for (let lc = minLatCell; lc <= maxLatCell; lc++) {
    for (let dl = -dLngCells; dl <= dLngCells; dl++) {
      const gc = ((centerLngCell + dl) % NUM_LNG_CELLS + NUM_LNG_CELLS) % NUM_LNG_CELLS;
      const bucket = idx.grid.get(cellKey(lc, gc));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const pIdx = bucket[i];
        const d = haversineKm(lat, lng, idx.lats[pIdx], idx.lngs[pIdx]);
        // 사실상 같은 좌표(1m 이내)면 인구가 더 많은 지명을 선택한다.
        if (d < bestDist - 0.001 || (Math.abs(d - bestDist) <= 0.001 && bestIdx !== -1 && idx.pops[pIdx] > idx.pops[bestIdx])) {
          bestDist = d;
          bestIdx = pIdx;
        }
      }
    }
  }

  if (bestIdx === -1) return null;
  return { index: bestIdx, distKm: bestDist };
}

export function resolveAutoNameWithIndex(idx: GeoIndex | null, lat: number, lng: number): string | null {
  if (!idx || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  // 1) 30km 이내 정밀 탐색
  let hit = searchNearestInRadius(idx, lat, lng, MAX_LOCAL_DIST_KM);
  if (hit && hit.distKm <= MAX_LOCAL_DIST_KM) {
    const i = hit.index;
    return formatPlaceDisplay(idx.names[i], idx.namesKo[i], idx.countries[i], idx.admin1s[i], hit.distKm);
  }

  // 2) 30km보다 멀면 반경을 넓혀 가장 가까운 국가명을 찾는다.
  for (const r of [120, 350, MAX_COUNTRY_FALLBACK_KM]) {
    hit = searchNearestInRadius(idx, lat, lng, r);
    if (hit) {
      return countryDisplayName(idx.countries[hit.index]);
    }
  }
  return null;
}

export function resolveAutoName(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return resolveAutoNameWithIndex(loadGeoIndex(), lat, lng);
}

/** 좌표에서 가장 가까운 국가 ISO-2 코드를 오프라인 지명 색인으로 찾는다. */
export function resolveCountryCode(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const idx = loadGeoIndex();
  if (!idx) return null;
  for (const r of [MAX_LOCAL_DIST_KM, 120, 350, MAX_COUNTRY_FALLBACK_KM]) {
    const hit = searchNearestInRadius(idx, lat, lng, r);
    if (hit) return idx.countries[hit.index] || null;
  }
  return null;
}

export function searchPlacesWithIndex(idx: GeoIndex | null, query: string, limit = 10): PlaceSearchResult[] {
  if (!idx) return [];
  const raw = query.trim();
  if (!raw) return [];
  const qLower = raw.toLowerCase();
  const qFold = foldSearchText(raw);
  const maxItems = Math.max(1, Math.min(limit, 20));

  const results: PlaceSearchResult[] = [];
  const seen = new Set<string>();
  const { byPop, count, names, namesKo, namesSearch, namesKoSearch, countries, admin1s, lats, lngs, pops } = idx;

  for (let i = 0; i < count; i++) {
    const pIdx = byPop[i];
    const koMatch = namesKoSearch[pIdx] !== '' && namesKoSearch[pIdx].startsWith(qLower);
    const enMatch = !koMatch && qFold !== '' && namesSearch[pIdx].startsWith(qFold);
    if (!koMatch && !enMatch) continue;

    const country = countries[pIdx];
    const admin1 = admin1s[pIdx];
    const autoName = formatPlaceDisplay(names[pIdx], namesKo[pIdx], country, admin1, 0);
    const dedupeKey = `${autoName}|${country}|${admin1}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      name: namesKo[pIdx] || names[pIdx],
      nameEn: names[pIdx],
      autoName,
      country,
      countryName: countryDisplayName(country),
      admin1: admin1DisplayName(country, admin1),
      lat: lats[pIdx],
      lng: lngs[pIdx],
      population: pops[pIdx],
    });
    if (results.length >= maxItems) break;
  }

  return results;
}

export function searchPlaces(query: string, limit = 10): PlaceSearchResult[] {
  return searchPlacesWithIndex(loadGeoIndex(), query, limit);
}

export function getShortPlaceName(fullName: string | null | undefined): string | null {
  if (!fullName) return null;
  const trimmed = fullName.trim();
  return trimmed || null;
}
