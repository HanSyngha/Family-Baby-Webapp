import path from 'path';
import type Database from 'better-sqlite3';
import { resolveAutoName, haversineKm } from './geo-places.js';
import { extractMediaGps, type Coords } from './place-extract.js';

export type PlaceSource = 'exif' | 'borrowed' | 'manual';

export interface MediaRowForPlace {
  id: number;
  uploaderId: number;
  filename: string;
  type: string;
  source: string | null;
  visibility: string | null;
  ownerId: number | null;
  takenAt: string | null;
  createdAt: string;
  width: number | null;
  height: number | null;
}

export interface MediaPlaceRow {
  mediaId: number;
  lat: number | null;
  lng: number | null;
  label: string | null;
  source: PlaceSource;
  updatedBy: number | null;
  updatedAt: string;
}

export interface NearbyPlaceSuggestion {
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  displayName: string;
  time: string;
  diffMin: number;
  count: number;
}

export interface RecentPlaceSuggestion {
  label: string;
  lat: number | null;
  lng: number | null;
  autoName: string | null;
}

export interface PlaceSuggestions {
  nearby: NearbyPlaceSuggestion[];
  recent: RecentPlaceSuggestion[];
}

export interface MediaPlacePresentResponse {
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  source: PlaceSource;
  suggestions: PlaceSuggestions;
  sameDayWithoutPlaceCount: number;
}

export interface MediaPlaceNoneResponse {
  none: true;
  suggestions: PlaceSuggestions;
  sameDayWithoutPlaceCount: number;
}

export type MediaPlaceResponse = MediaPlacePresentResponse | MediaPlaceNoneResponse;

export interface PlaceServiceDeps {
  resolveDataDir: (source: string | null) => string;
  extractGps?: (filePath: string, type: string) => Promise<Coords | null>;
  resolveAutoName?: (lat: number | null | undefined, lng: number | null | undefined) => string | null;
  nowKst?: () => string;
}

const MAX_NEARBY_SUGGESTIONS = 6;
const MAX_RECENT_SUGGESTIONS = 8;
const NEARBY_WINDOW_MS = 3 * 3600 * 1000;
const NEARBY_DUPE_DIST_KM = 0.2;

const inFlightScans = new WeakMap<object, Map<number, Promise<Coords | null>>>();

export function defaultNowKst(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

/** 'YYYY-MM-DD HH:MM:SS' 초 단위 정규화 */
export function normalizeSecond(ts: string | null | undefined): string | null {
  if (!ts) return null;
  const m = ts.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (!m) return null;
  return `${m[1]} ${m[2]}`;
}

export function extractDay(ts: string | null | undefined): string | null {
  if (!ts) return null;
  const m = ts.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function extractHHMM(ts: string | null | undefined): string {
  if (!ts) return '';
  const m = ts.trim().match(/^\d{4}-\d{2}-\d{2}[ T](\d{2}:\d{2})/);
  return m ? m[1] : '';
}

export function parseWallClockMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const m = ts.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const ms = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    m[6] ? Number(m[6]) : 0,
  );
  return Number.isFinite(ms) ? ms : null;
}

export function isValidManualCoords(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

async function scanFileOnce(
  db: InstanceType<typeof Database>,
  media: Pick<MediaRowForPlace, 'id' | 'filename' | 'type' | 'source'>,
  deps: PlaceServiceDeps,
): Promise<Coords | null> {
  const scanned = db
    .prepare('SELECT found FROM media_place_scan WHERE mediaId = ?')
    .get(media.id) as { found: number } | undefined;
  if (scanned) return null;

  let dbMap = inFlightScans.get(db);
  if (!dbMap) {
    dbMap = new Map();
    inFlightScans.set(db, dbMap);
  }
  let pending = dbMap.get(media.id);
  if (!pending) {
    const extractor = deps.extractGps ?? extractMediaGps;
    const nowFn = deps.nowKst ?? defaultNowKst;
    const filePath = path.join(deps.resolveDataDir(media.source), 'originals', media.filename);

    pending = (async () => {
      const coords = await extractor(filePath, media.type);
      const now = nowFn();
      db.prepare('INSERT OR REPLACE INTO media_place_scan (mediaId, scannedAt, found) VALUES (?, ?, ?)').run(
        media.id,
        now,
        coords ? 1 : 0,
      );
      if (coords) {
        db.prepare(
          "INSERT OR IGNORE INTO media_places (mediaId, lat, lng, label, source, updatedBy, updatedAt) VALUES (?, ?, ?, NULL, 'exif', NULL, ?)",
        ).run(media.id, coords.lat, coords.lng, now);
        console.log(`[Place] scan mediaId=${media.id} source=exif`);
      }
      return coords;
    })().finally(() => {
      dbMap!.delete(media.id);
    });
    dbMap.set(media.id, pending);
  }

  return pending;
}

/**
 * 공유 사진에 EXIF 위치가 없을 때, 같은 업로더의 다른 사진(보통 개인공간 백업본)에서 좌표를 빌려온다.
 * 조건: 같은 takenAt(초 단위 일치) + width·height 일치 또는 가로·세로 뒤바뀜.
 */
async function tryBorrowFromSibling(
  db: InstanceType<typeof Database>,
  media: MediaRowForPlace,
  deps: PlaceServiceDeps,
): Promise<MediaPlaceRow | null> {
  if (media.visibility === 'private') return null;
  const sec = normalizeSecond(media.takenAt);
  if (!sec || !media.width || !media.height) return null;

  const tSpace = sec;
  const tIso = sec.replace(' ', 'T');

  const candidates = db
    .prepare(
      `SELECT id, filename, type, source, takenAt, width, height, visibility
       FROM media
       WHERE id != ?
         AND uploaderId = ?
         AND type = ?
         AND (
           (takenAt >= ? AND takenAt <= ?)
           OR (takenAt >= ? AND takenAt <= ?)
         )
         AND (
           (width = ? AND height = ?)
           OR (width = ? AND height = ?)
         )
       ORDER BY CASE WHEN visibility = 'private' THEN 0 ELSE 1 END, id DESC
       LIMIT 5`,
    )
    .all(
      media.id,
      media.uploaderId,
      media.type,
      tSpace,
      `${tSpace}~`,
      tIso,
      `${tIso}~`,
      media.width,
      media.height,
      media.height,
      media.width,
    ) as Pick<MediaRowForPlace, 'id' | 'filename' | 'type' | 'source' | 'takenAt' | 'width' | 'height' | 'visibility'>[];

  const nowFn = deps.nowKst ?? defaultNowKst;

  for (const cand of candidates) {
    if (normalizeSecond(cand.takenAt) !== sec) continue;

    let coords: Coords | null = null;
    const existing = db
      .prepare('SELECT lat, lng FROM media_places WHERE mediaId = ?')
      .get(cand.id) as { lat: number | null; lng: number | null } | undefined;

    if (existing && existing.lat != null && existing.lng != null) {
      coords = { lat: existing.lat, lng: existing.lng };
    } else if (!existing) {
      coords = await scanFileOnce(db, cand, deps);
    }

    if (coords) {
      const now = nowFn();
      db.prepare(
        "INSERT OR IGNORE INTO media_places (mediaId, lat, lng, label, source, updatedBy, updatedAt) VALUES (?, ?, ?, NULL, 'borrowed', NULL, ?)",
      ).run(media.id, coords.lat, coords.lng, now);
      console.log(`[Place] borrow mediaId=${media.id} source=borrowed`);
      const row = db
        .prepare('SELECT mediaId, lat, lng, label, source, updatedBy, updatedAt FROM media_places WHERE mediaId = ?')
        .get(media.id) as MediaPlaceRow | undefined;
      return row ?? null;
    }
  }

  return null;
}

export function getPlaceSuggestions(
  db: InstanceType<typeof Database>,
  media: Pick<MediaRowForPlace, 'id' | 'takenAt' | 'createdAt'>,
  userId: number,
  autoNameFn: (lat: number | null | undefined, lng: number | null | undefined) => string | null = resolveAutoName,
): PlaceSuggestions {
  const nearby: NearbyPlaceSuggestion[] = [];
  const refTs = media.takenAt || media.createdAt;
  const day = extractDay(refTs);
  const refMs = parseWallClockMs(refTs);

  if (day && refMs !== null) {
    const rows = db
      .prepare(
        `SELECT m.id, COALESCE(m.takenAt, m.createdAt) AS ts, mp.lat, mp.lng, mp.label
         FROM media m
         JOIN media_places mp ON mp.mediaId = m.id
         WHERE m.id != ?
           AND (m.visibility IS NULL OR m.visibility != 'private' OR m.ownerId = ?)
           AND substr(COALESCE(m.takenAt, m.createdAt), 1, 10) = ?`,
      )
      .all(media.id, userId, day) as {
      id: number;
      ts: string;
      lat: number | null;
      lng: number | null;
      label: string | null;
    }[];

    const withDiff = rows
      .map(r => {
        const ms = parseWallClockMs(r.ts);
        if (ms === null) return null;
        const diffMs = Math.abs(ms - refMs);
        if (diffMs > NEARBY_WINDOW_MS) return null;
        return { ...r, diffMs };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.diffMs - b.diffMs || b.id - a.id);

    for (const r of withDiff) {
      const autoName = r.lat != null && r.lng != null ? autoNameFn(r.lat, r.lng) : null;
      const cleanLabel = r.label?.trim() || null;
      const displayName = cleanLabel || autoName;
      if (!displayName) continue;

      const displayLower = displayName.toLowerCase();
      const match = nearby.find(g => {
        if (g.displayName.toLowerCase() === displayLower) return true;
        if (
          g.lat != null &&
          g.lng != null &&
          r.lat != null &&
          r.lng != null &&
          (g.label || '') === (cleanLabel || '') &&
          haversineKm(g.lat, g.lng, r.lat, r.lng) <= NEARBY_DUPE_DIST_KM
        ) {
          return true;
        }
        return false;
      });

      if (match) {
        match.count += 1;
      } else if (nearby.length < MAX_NEARBY_SUGGESTIONS) {
        nearby.push({
          lat: r.lat,
          lng: r.lng,
          label: cleanLabel,
          autoName,
          displayName,
          time: extractHHMM(r.ts),
          diffMin: Math.round(r.diffMs / 60000),
          count: 1,
        });
      }
    }
  }

  const recentRows = db
    .prepare(
      `WITH ranked AS (
         SELECT
           trim(mp.label) AS label,
           mp.lat,
           mp.lng,
           mp.updatedAt,
           ROW_NUMBER() OVER (
             PARTITION BY trim(mp.label)
             ORDER BY mp.updatedAt DESC, mp.mediaId DESC
           ) AS rn
         FROM media_places mp
         JOIN media m ON m.id = mp.mediaId
         WHERE mp.source = 'manual'
           AND mp.label IS NOT NULL
           AND trim(mp.label) != ''
           AND (m.visibility IS NULL OR m.visibility != 'private' OR m.ownerId = ?)
       )
       SELECT label, lat, lng
       FROM ranked
       WHERE rn = 1
       ORDER BY updatedAt DESC
       LIMIT ?`,
    )
    .all(userId, MAX_RECENT_SUGGESTIONS) as { label: string; lat: number | null; lng: number | null }[];

  const recent: RecentPlaceSuggestion[] = recentRows.map(r => ({
    label: r.label,
    lat: r.lat,
    lng: r.lng,
    autoName: r.lat != null && r.lng != null ? autoNameFn(r.lat, r.lng) : null,
  }));

  return { nearby, recent };
}

export function countSameDayUnplacedForUser(
  db: InstanceType<typeof Database>,
  media: Pick<MediaRowForPlace, 'id' | 'takenAt' | 'createdAt'>,
  userId: number,
): number {
  const day = extractDay(media.takenAt || media.createdAt);
  if (!day) return 0;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM media m
       WHERE m.id != ?
         AND m.uploaderId = ?
         AND (m.visibility IS NULL OR m.visibility != 'private' OR m.ownerId = ?)
         AND substr(COALESCE(m.takenAt, m.createdAt), 1, 10) = ?
         AND NOT EXISTS (SELECT 1 FROM media_places mp WHERE mp.mediaId = m.id)`,
    )
    .get(media.id, userId, userId, day) as { cnt: number } | undefined;
  return row?.cnt ?? 0;
}

// 위치만(추천·같은 날 개수 없이). 뷰어가 사진을 넘길 때마다 부르는 조회는 이것만 쓴다 —
// 추천(근처·최근 장소)과 같은 날 개수는 media·media_places를 넓게 훑는 조회 3개라, 장소 시트를 열 때만 계산한다.
export type MediaPlaceLiteResponse =
  | Omit<MediaPlacePresentResponse, 'suggestions' | 'sameDayWithoutPlaceCount'>
  | { none: true };

export async function getOrResolveMediaPlace(
  db: InstanceType<typeof Database>,
  media: MediaRowForPlace,
  userId: number,
  deps: PlaceServiceDeps,
): Promise<MediaPlaceResponse> {
  const place = await getOrResolveMediaPlaceLite(db, media, deps);
  const suggestions = getPlaceSuggestions(db, media, userId, deps.resolveAutoName ?? resolveAutoName);
  const sameDayWithoutPlaceCount = countSameDayUnplacedForUser(db, media, userId);
  return { ...place, suggestions, sameDayWithoutPlaceCount };
}

export async function getOrResolveMediaPlaceLite(
  db: InstanceType<typeof Database>,
  media: MediaRowForPlace,
  deps: PlaceServiceDeps,
): Promise<MediaPlaceLiteResponse> {
  const autoNameFn = deps.resolveAutoName ?? resolveAutoName;

  let row = db
    .prepare('SELECT mediaId, lat, lng, label, source, updatedBy, updatedAt FROM media_places WHERE mediaId = ?')
    .get(media.id) as MediaPlaceRow | undefined;

  if (!row) {
    // 1) 이 사진의 원본 EXIF/영상 태그를 아직 안 읽었으면 이번 1장만 스캔한다.
    await scanFileOnce(db, media, deps);
    row = db
      .prepare('SELECT mediaId, lat, lng, label, source, updatedBy, updatedAt FROM media_places WHERE mediaId = ?')
      .get(media.id) as MediaPlaceRow | undefined;
  }

  if (!row) {
    // 2) 공유 사진에 EXIF가 없으면 같은 업로더의 동일 촬영본에서 좌표를 빌려온다.
    row = (await tryBorrowFromSibling(db, media, deps)) ?? undefined;
  }

  if (!row) {
    return { none: true };
  }

  const autoName = row.lat != null && row.lng != null ? autoNameFn(row.lat, row.lng) : null;
  return {
    lat: row.lat,
    lng: row.lng,
    label: row.label,
    autoName,
    source: row.source,
  };
}

export interface SaveMediaPlaceInput {
  lat?: number | null;
  lng?: number | null;
  label?: string | null;
  applyToSameDay?: boolean;
}

export interface SaveMediaPlaceResult {
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  source: PlaceSource;
  appliedCount: number;
}

export function saveMediaPlace(
  db: InstanceType<typeof Database>,
  media: Pick<MediaRowForPlace, 'id' | 'takenAt' | 'createdAt'>,
  userId: number,
  input: SaveMediaPlaceInput,
  deps?: Pick<PlaceServiceDeps, 'resolveAutoName' | 'nowKst'>,
): { ok: true; data: SaveMediaPlaceResult } | { ok: false; status: number; error: string } {
  const autoNameFn = deps?.resolveAutoName ?? resolveAutoName;
  const nowFn = deps?.nowKst ?? defaultNowKst;

  const hasLatField = input.lat !== undefined;
  const hasLngField = input.lng !== undefined;
  if (hasLatField !== hasLngField) {
    return { ok: false, status: 400, error: '위도와 경도를 함께 보내 주세요' };
  }

  if (hasLatField && input.lat !== null && input.lng !== null) {
    if (!isValidManualCoords(input.lat, input.lng)) {
      return { ok: false, status: 400, error: '올바른 좌표 범위가 아니에요' };
    }
  } else if (hasLatField && (input.lat === null) !== (input.lng === null)) {
    return { ok: false, status: 400, error: '위도와 경도를 함께 보내 주세요' };
  }

  if (input.label !== undefined && input.label !== null && typeof input.label !== 'string') {
    return { ok: false, status: 400, error: '장소 이름 형식이 올바르지 않아요' };
  }
  const cleanedLabel =
    input.label === undefined
      ? undefined
      : input.label === null
        ? null
        : input.label.trim() || null;

  if (cleanedLabel && cleanedLabel.length > 60) {
    return { ok: false, status: 400, error: '장소 이름은 60자 이내로 입력해 주세요' };
  }

  const existing = db
    .prepare('SELECT mediaId, lat, lng, label, source, updatedBy, updatedAt FROM media_places WHERE mediaId = ?')
    .get(media.id) as MediaPlaceRow | undefined;

  let finalLat: number | null;
  let finalLng: number | null;
  let finalLabel: string | null;
  let finalSource: PlaceSource;

  if (!hasLatField) {
    // 좌표를 보내지 않은 경우: 기존 좌표가 있으면 유지하고 label만 갱신한다(EXIF 위치 보존).
    finalLat = existing?.lat ?? null;
    finalLng = existing?.lng ?? null;
    finalLabel = cleanedLabel !== undefined ? cleanedLabel : existing?.label ?? null;
    finalSource = existing && existing.source !== 'manual' ? existing.source : 'manual';
  } else {
    finalLat = input.lat ?? null;
    finalLng = input.lng ?? null;
    finalLabel = cleanedLabel !== undefined ? cleanedLabel : existing?.label ?? null;

    const coordsUnchanged =
      existing &&
      existing.lat !== null &&
      existing.lng !== null &&
      finalLat !== null &&
      finalLng !== null &&
      Math.abs(existing.lat - finalLat) < 1e-6 &&
      Math.abs(existing.lng - finalLng) < 1e-6;

    finalSource = existing && existing.source !== 'manual' && coordsUnchanged ? existing.source : 'manual';
  }

  if (finalLat === null && finalLng === null && !finalLabel) {
    return { ok: false, status: 400, error: '위치나 장소 이름을 입력해 주세요' };
  }

  const now = nowFn();
  const applyToSameDay = input.applyToSameDay === true;
  const day = applyToSameDay ? extractDay(media.takenAt || media.createdAt) : null;

  const appliedCount = db.transaction(() => {
    db.prepare(
      `INSERT INTO media_places (mediaId, lat, lng, label, source, updatedBy, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(mediaId) DO UPDATE SET
         lat = excluded.lat,
         lng = excluded.lng,
         label = excluded.label,
         source = excluded.source,
         updatedBy = excluded.updatedBy,
         updatedAt = excluded.updatedAt`,
    ).run(media.id, finalLat, finalLng, finalLabel, finalSource, userId, now);

    if (applyToSameDay && day) {
      const res = db
        .prepare(
          `INSERT OR IGNORE INTO media_places (mediaId, lat, lng, label, source, updatedBy, updatedAt)
           SELECT m.id, ?, ?, ?, 'manual', ?, ?
           FROM media m
           WHERE m.id != ?
             AND m.uploaderId = ?
             AND (m.visibility IS NULL OR m.visibility != 'private' OR m.ownerId = ?)
             AND substr(COALESCE(m.takenAt, m.createdAt), 1, 10) = ?
             AND NOT EXISTS (SELECT 1 FROM media_places mp WHERE mp.mediaId = m.id)`,
        )
        .run(finalLat, finalLng, finalLabel, userId, now, media.id, userId, userId, day);
      return res.changes;
    }
    return 0;
  })();

  console.log(
    `[Place] save mediaId=${media.id} source=${finalSource} appliedSameDay=${appliedCount}`,
  );

  const autoName = finalLat != null && finalLng != null ? autoNameFn(finalLat, finalLng) : null;
  return {
    ok: true,
    data: {
      lat: finalLat,
      lng: finalLng,
      label: finalLabel,
      autoName,
      source: finalSource,
      appliedCount,
    },
  };
}

export function deleteManualMediaPlace(
  db: InstanceType<typeof Database>,
  mediaId: number,
): { ok: true; deleted: boolean } | { ok: false; status: number; error: string } {
  const existing = db
    .prepare('SELECT source FROM media_places WHERE mediaId = ?')
    .get(mediaId) as { source: PlaceSource } | undefined;

  if (!existing) {
    return { ok: true, deleted: false };
  }
  if (existing.source !== 'manual') {
    return { ok: false, status: 400, error: '직접 입력한 위치만 지울 수 있어요' };
  }

  const res = db.prepare("DELETE FROM media_places WHERE mediaId = ? AND source = 'manual'").run(mediaId);
  if (res.changes > 0) {
    console.log(`[Place] delete mediaId=${mediaId} source=manual`);
  }
  return { ok: true, deleted: res.changes > 0 };
}
