import { getTravelLog, travelItemsWhere } from '../travel-logs.js';
import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import { enqueue, getQueueStatus } from '../upload-queue.js';
import db, { peanutDb } from '../db.js';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { v4 as uuidv4 } from 'uuid';
import { ensureDerivative, parseDerivativeWidth } from '../derivatives.js';
import { recomputeAlbum } from './album.js';
import { attachHasNote } from '../notes-access.js';
const DATA_DIR = path.resolve('data');
const CHUNKS_DIR = path.join(DATA_DIR, 'chunks');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_UPLOAD_SIZE = 10 * 1024 * 1024 * 1024; // 10GB

// 올리기 중계(Cloudflare 터널): 싱가포르→한국 직통 길(M1→RETN→LG U+)이 연결 하나당 초당 0.15MB로 묶여 있어(2026-12-09 실측),
// 한국 밖에서 올릴 때는 조각을 Cloudflare 경유 주소로 보낸다. data/upload-relay.json {"chunkBase":"https://…"}이 있을 때만 켜진다
// (파일을 지우거나 "enabled": false로 두면 재시작 없이 꺼진다 — 직통이 정상으로 돌아오면 끌 것. CLAUDE.md '올리기 중계').
function uploadRelayBase(): string | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'upload-relay.json'), 'utf8'));
    return j && j.enabled !== false && typeof j.chunkBase === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(j.chunkBase) ? j.chunkBase : null;
  } catch { return null; }
}
const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|avi|mkv|webm|3gp|m4v)$/i;

function resolveMediaType(mimeType: string | undefined, originalName: string): { type: 'image' | 'video'; mimeType: string } | null {
  if (mimeType?.startsWith('image/')) return { type: 'image', mimeType };
  if (mimeType?.startsWith('video/')) return { type: 'video', mimeType };
  if (IMAGE_EXT_RE.test(originalName)) return { type: 'image', mimeType: 'image/jpeg' };
  if (VIDEO_EXT_RE.test(originalName)) return { type: 'video', mimeType: 'video/mp4' };
  return null;
}

function cleanupStaleChunks() {
  try {
    if (!fs.existsSync(CHUNKS_DIR)) return;
    const cutoff = Date.now() - 2 * 60 * 60 * 1000; // 2시간 지난 미완료 청크 정리
    for (const entry of fs.readdirSync(CHUNKS_DIR)) {
      const dir = path.join(CHUNKS_DIR, entry);
      try {
        if (fs.statSync(dir).mtimeMs < cutoff) fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  } catch {}
}

async function assembleChunks(chunkDir: string, totalChunks: number, destPath: string): Promise<void> {
  const out = fs.createWriteStream(destPath);
  const fail = new Promise<never>((_, reject) => out.once('error', reject));
  try {
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.join(chunkDir, `chunk-${i}`);
      for await (const buf of fs.createReadStream(chunkPath, { highWaterMark: 256 * 1024 })) {
        if (!out.write(buf)) {
          await Promise.race([new Promise<void>(r => out.once('drain', r)), fail]);
        }
      }
    }
    await Promise.race([new Promise<void>(r => out.end(r)), fail]);
  } catch (err) {
    out.destroy();
    try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch {}
    throw err;
  }
}

export function resolveDataDir(source: string | null): string {
  return source === 'peanut'
    ? (process.env.PEANUT_DATA_DIR || '/app/data-peanut')
    : DATA_DIR;
}

function parseVideoCursor(cursor?: string): { createdAt: string; id: number | null } | null {
  if (!cursor) return null;
  const [createdAt, id] = cursor.split('|');
  return { createdAt, id: id ? parseInt(id) : null };
}

function makeVideoCursor(row: any): string {
  return `${row.createdAt}|${row.id}`;
}

// 개인(비공개) 미디어 접근 가드. 비공개는 소유 관리자 본인만. 아니면 404로 위장.
export function assertMediaAccess(media: { visibility?: string; ownerId?: number | null }, user: { userId: number; role: string }, reply: any): boolean {
  if (media.visibility === 'private' && !(user.role === 'master' && media.ownerId === user.userId)) {
    reply.code(404).send({ error: 'Not found' });
    return false;
  }
  return true;
}

// 여행 앨범으로 바로 업로드: master + 존재하는 앨범만.
function resolveAlbumId(albumId: unknown, role: string): number | null {
  if (!albumId || role !== 'master') return null;
  const a = db.prepare('SELECT id FROM albums WHERE id = ?').get(Number(albumId)) as { id: number } | undefined;
  return a ? a.id : null;
}

// 이미 있는 원본을 업로드하려던 자리(땅땅&콩콩·여행 앨범)에 공유로 건다. 파일은 하나, 공유 범위만 바꾼다.
//
// 결과: 'shared'(공유로 걸었다) / 'duplicate'(이미 그 자리에 있다) / 'upload'(파일을 받아 확인해야 한다)
//       / null(이 해시의 원본이 없다).
// verified = 서버가 받은 바이트로 직접 계산한 해시인가. 클라이언트가 보낸 해시만으로는 이미 공유된 사진과
// 내 개인 사진만 다룬다. 다른 사람 개인공간 사진은 파일을 실제로 받아 해시가 맞을 때만 공유한다
// (해시값만 알면 남의 개인 사진을 꺼낼 수 있는 경로를 막는다).
function shareExisting(hash: string, userId: number, albumId: number | null, verified: boolean): { result: 'shared' | 'duplicate' | 'upload'; id: number } | null {
  const row = db.prepare(`
    SELECT id, visibility, ownerId FROM media WHERE hash = ?
    ORDER BY CASE WHEN visibility = 'shared' THEN 0 WHEN ownerId = ? THEN 1 ELSE 2 END, id
    LIMIT 1
  `).get(hash, userId) as { id: number; visibility: string; ownerId: number | null } | undefined;
  if (!row) return null;

  let changed = false;
  if (row.visibility === 'private') {
    if (row.ownerId !== userId && !verified) return { result: 'upload', id: row.id };
    changed = db.prepare("UPDATE media SET visibility = 'shared', ownerId = NULL WHERE id = ? AND visibility = 'private'").run(row.id).changes > 0;
  }
  if (albumId) {
    try {
      const added = db.prepare('INSERT OR IGNORE INTO album_items (albumId, mediaId) VALUES (?, ?)').run(albumId, row.id).changes > 0;
      if (added) recomputeAlbum(albumId);
      changed = changed || added;
    } catch (e) { console.error('[Upload] album add failed:', e); }
  }
  console.log(`[Upload] existing original id=${row.id} → ${changed ? 'shared' : 'already there'} (by user ${userId}, album ${albumId ?? '-'}, verified=${verified})`);
  return { result: changed ? 'shared' : 'duplicate', id: row.id };
}

// 사진·영상 파일은 파일명이 UUID라 내용이 바뀌지 않는다 → 브라우저에 1년 캐시(private: 본인 기기에만).
const MEDIA_CACHE = 'private, max-age=31536000, immutable';

// 재생목록 안의 조각 주소에 재생목록 수정 시각을 붙인다. 조각은 1년 캐시하므로,
// 영상을 다시 변환(retranscode)해 같은 이름의 조각이 바뀌면 주소도 바뀌어야 새 조각을 받는다.
function versionedPlaylist(playlistPath: string): string {
  const v = Math.floor(fs.statSync(playlistPath).mtimeMs).toString(36);
  return fs.readFileSync(playlistPath, 'utf8')
    .replace(/URI="([^"?]+)"/g, `URI="$1?v=${v}"`)
    .split('\n')
    .map(line => { const t = line.trim(); return t && !t.startsWith('#') ? `${t}?v=${v}` : line; })
    .join('\n');
}

export function registerMediaRoutes(app: FastifyInstance) {
  // 미디어 목록 (커서 기반 페이지네이션, sort 지원)
  app.get('/api/media', { preHandler: authenticate }, async (request) => {
    const { cursor, after, limit = '20', sort = 'recent', scope = 'shared', trip } = request.query as { cursor?: string; after?: string; limit?: string; sort?: string; scope?: string; trip?: string };
    const lim = Math.min(parseInt(limit), 50);
    const { userId, role } = (request as any).user;

    // 스코프 필터: 공유(전원) vs 개인(관리자 본인 것만)
    let scopeWhere: string;
    const scopeParams: any[] = [];
    const log = trip ? getTravelLog(Number(trip), userId) : null;
    if (trip && !log) return { items: [], nextCursor: null };
    if (log) {
      // 여행 기록 하나의 사진(볼 수 있는 것만)
      scopeWhere = travelItemsWhere(log);
    } else if (scope === 'private') {
      if (role !== 'master') return { items: [], nextCursor: null };
      // 개인공간 = 내가 올린 사진 전부(공유 여부 무관). 백업이 채우고, 공유는 토글로.
      // ⚠️ 불변식: 비공개(visibility='private') 행은 반드시 ownerId === uploaderId.
      //    이 목록은 uploaderId 기준, 접근 게이트(assertMediaAccess)는 ownerId 기준이라
      //    이 둘이 어긋나면 목록엔 뜨는데 서빙은 404가 된다. 비공개 INSERT 시 항상 동일하게.
      scopeWhere = "m.uploaderId = ?";
      scopeParams.push(userId);
    } else {
      scopeWhere = "m.visibility = 'shared'";
    }

    const baseQuery = `
      SELECT m.*,
        u.name as uploaderName, u.profileImage as uploaderImage,
        (SELECT COUNT(*) FROM likes WHERE mediaId = m.id) as likeCount,
        (SELECT COUNT(*) FROM comments WHERE mediaId = m.id) as commentCount,
        (SELECT COUNT(*) FROM views WHERE mediaId = m.id) as viewCount,
        (SELECT COUNT(*) FROM shares WHERE mediaId = m.id) as shareCount,
        EXISTS(SELECT 1 FROM likes WHERE mediaId = m.id AND userId = ?) as liked,
        EXISTS(SELECT 1 FROM favorites WHERE mediaId = m.id AND userId = ?) as favorited,
        (SELECT json_group_array(json_object('userId', vu.id, 'name', vu.name, 'profileImage', vu.profileImage))
         FROM (SELECT DISTINCT vw.userId FROM views vw WHERE vw.mediaId = m.id) dv JOIN users vu ON vu.id = dv.userId) as viewersJson,
        (SELECT json_group_array(json_object('userId', du.id, 'name', du.name, 'profileImage', du.profileImage))
         FROM downloads dl JOIN users du ON du.id = dl.userId WHERE dl.mediaId = m.id) as downloadersJson,
        EXISTS(SELECT 1 FROM album_items ai JOIN albums al ON al.id = ai.albumId WHERE ai.mediaId = m.id AND al.kind = 'trip') as inTrip
      FROM media m
      JOIN users u ON u.id = m.uploaderId
    `;

    let rows: any[];
    if (log) {
      // 여행은 떠난 날부터 순서대로
      const c = cursor ? parseVideoCursor(cursor) : null;
      rows = db.prepare(baseQuery + ` WHERE ${scopeWhere} ${c ? 'AND (m.createdAt > ? OR (m.createdAt = ? AND m.id > ?))' : ''} ORDER BY m.createdAt ASC, m.id ASC LIMIT ?`).all(userId, userId, ...(c ? [c.createdAt, c.createdAt, c.id ?? 0] : []), lim);
    } else if (sort === 'likes') {
      rows = db.prepare(baseQuery + ` WHERE ${scopeWhere} ORDER BY likeCount DESC, m.id DESC`).all(userId, userId, ...scopeParams);
    } else if (sort === 'views') {
      rows = db.prepare(baseQuery + ` WHERE ${scopeWhere} ORDER BY (SELECT COUNT(*) FROM views WHERE mediaId = m.id) DESC, m.id DESC`).all(userId, userId, ...scopeParams);
    } else if (sort === 'favorites') {
      rows = db.prepare(baseQuery + ` WHERE ${scopeWhere} AND EXISTS(SELECT 1 FROM favorites WHERE mediaId = m.id AND userId = ?) ORDER BY m.createdAt DESC`).all(userId, userId, ...scopeParams, userId);
    } else if (after) {
      // 날짜 점프 후 위로 스크롤: 'createdAt|id'보다 최근 것을 가까운 순(오름차순)으로 읽어 최신순으로 뒤집는다.
      const c = parseVideoCursor(after)!;
      rows = (db.prepare(baseQuery + ` WHERE ${scopeWhere} AND (m.createdAt > ? OR (m.createdAt = ? AND m.id > ?)) ORDER BY m.createdAt ASC, m.id ASC LIMIT ?`).all(userId, userId, ...scopeParams, c.createdAt, c.createdAt, c.id ?? 0, lim) as any[]).reverse();
    } else if (cursor) {
      // 커서는 'createdAt|id' 복합키. id 없는 옛 커서(날짜 점프 등)는 createdAt만으로 비교.
      const c = parseVideoCursor(cursor)!;
      rows = c.id !== null && !Number.isNaN(c.id)
        ? db.prepare(baseQuery + ` WHERE ${scopeWhere} AND (m.createdAt < ? OR (m.createdAt = ? AND m.id < ?)) ORDER BY m.createdAt DESC, m.id DESC LIMIT ?`).all(userId, userId, ...scopeParams, c.createdAt, c.createdAt, c.id, lim)
        : db.prepare(baseQuery + ` WHERE ${scopeWhere} AND m.createdAt < ? ORDER BY m.createdAt DESC, m.id DESC LIMIT ?`).all(userId, userId, ...scopeParams, c.createdAt, lim);
    } else {
      rows = db.prepare(baseQuery + ` WHERE ${scopeWhere} ORDER BY m.createdAt DESC, m.id DESC LIMIT ?`).all(userId, userId, ...scopeParams, lim);
    }

    const isMaster = role === 'master';
    const items = rows.map(row => {
      const viewers = isMaster && row.viewersJson ? JSON.parse(row.viewersJson).filter((v: any) => v.userId !== null) : [];
      const downloaders = isMaster && row.downloadersJson ? JSON.parse(row.downloadersJson).filter((d: any) => d.userId !== null) : [];
      const { viewersJson, downloadersJson, ...rest } = row;
      return { ...rest, viewCount: row.viewCount || 0, shareCount: row.shareCount || 0, liked: !!row.liked, favorited: !!row.favorited, inTrip: !!row.inTrip, inPeanut: false, viewers, downloaders };
    });

    // 땅콩땅콩(구앱) 공유 여부 — 같은 해시가 peanutDb에 있는지 일괄 확인(페이지당 1쿼리)
    if (peanutDb && items.length) {
      const hashes = (items as any[]).map(i => i.hash).filter(Boolean);
      if (hashes.length) {
        const ph = hashes.map(() => '?').join(',');
        const present = new Set((peanutDb.prepare(`SELECT hash FROM media WHERE hash IN (${ph})`).all(...hashes) as any[]).map((r: any) => r.hash));
        for (const it of items as any[]) it.inPeanut = !!(it.hash && present.has(it.hash));
      }
    }

    attachHasNote(items, (request as any).user);

    const noPagination = sort === 'likes' || sort === 'views' || sort === 'favorites';
    if (!noPagination && after) {
      // 위 방향 응답: prevCursor = 이번 묶음의 가장 최근 것(더 최근이 남았을 때만)
      return { items, nextCursor: null, prevCursor: rows.length === lim ? makeVideoCursor(rows[0]) : null };
    }
    const nextCursor = noPagination ? null : (rows.length === lim ? makeVideoCursor(rows[rows.length - 1]) : null);
    return { items, nextCursor };
  });

  // 쇼츠형 영상 피드: 사진 목록과 분리해 영상만 커서 기반으로 가져온다.
  app.get('/api/media/videos', { preHandler: authenticate }, async (request) => {
    const { cursor, limit = '12', scope = 'shared' } = request.query as { cursor?: string; limit?: string; scope?: string };
    const lim = Math.min(Math.max(parseInt(limit) || 12, 1), 24);
    const { userId, role } = (request as any).user;

    let scopeWhere: string;
    const scopeParams: any[] = [];
    if (scope === 'private') {
      if (role !== 'master') return { items: [], nextCursor: null };
      scopeWhere = 'm.uploaderId = ?';
      scopeParams.push(userId);
    } else {
      scopeWhere = "m.visibility = 'shared'";
    }

    const baseQuery = `
      SELECT m.*,
        u.name as uploaderName, u.profileImage as uploaderImage,
        (SELECT COUNT(*) FROM likes WHERE mediaId = m.id) as likeCount,
        (SELECT COUNT(*) FROM comments WHERE mediaId = m.id) as commentCount,
        (SELECT COUNT(*) FROM views WHERE mediaId = m.id) as viewCount,
        (SELECT COUNT(*) FROM shares WHERE mediaId = m.id) as shareCount,
        EXISTS(SELECT 1 FROM likes WHERE mediaId = m.id AND userId = ?) as liked,
        EXISTS(SELECT 1 FROM favorites WHERE mediaId = m.id AND userId = ?) as favorited,
        (SELECT json_group_array(json_object('userId', vu.id, 'name', vu.name, 'profileImage', vu.profileImage))
         FROM (SELECT DISTINCT vw.userId FROM views vw WHERE vw.mediaId = m.id) dv JOIN users vu ON vu.id = dv.userId) as viewersJson,
        (SELECT json_group_array(json_object('userId', du.id, 'name', du.name, 'profileImage', du.profileImage))
         FROM downloads dl JOIN users du ON du.id = dl.userId WHERE dl.mediaId = m.id) as downloadersJson,
        EXISTS(SELECT 1 FROM album_items ai JOIN albums al ON al.id = ai.albumId WHERE ai.mediaId = m.id AND al.kind = 'trip') as inTrip
      FROM media m
      JOIN users u ON u.id = m.uploaderId
      WHERE ${scopeWhere} AND m.type = 'video'
    `;

    const parsedCursor = parseVideoCursor(cursor);
    let rows: any[];
    if (parsedCursor?.id) {
      rows = db.prepare(baseQuery + ' AND (m.createdAt < ? OR (m.createdAt = ? AND m.id < ?)) ORDER BY m.createdAt DESC, m.id DESC LIMIT ?')
        .all(userId, userId, ...scopeParams, parsedCursor.createdAt, parsedCursor.createdAt, parsedCursor.id, lim);
    } else if (parsedCursor) {
      rows = db.prepare(baseQuery + ' AND m.createdAt < ? ORDER BY m.createdAt DESC, m.id DESC LIMIT ?')
        .all(userId, userId, ...scopeParams, parsedCursor.createdAt, lim);
    } else {
      rows = db.prepare(baseQuery + ' ORDER BY m.createdAt DESC, m.id DESC LIMIT ?')
        .all(userId, userId, ...scopeParams, lim);
    }

    const isMaster = role === 'master';
    const items = rows.map((row: any) => {
      const viewers = isMaster && row.viewersJson ? JSON.parse(row.viewersJson).filter((v: any) => v.userId !== null) : [];
      const downloaders = isMaster && row.downloadersJson ? JSON.parse(row.downloadersJson).filter((d: any) => d.userId !== null) : [];
      const { viewersJson, downloadersJson, ...rest } = row;
      return { ...rest, viewCount: row.viewCount || 0, shareCount: row.shareCount || 0, liked: !!row.liked, favorited: !!row.favorited, inTrip: !!row.inTrip, inPeanut: false, viewers, downloaders };
    });

    if (peanutDb && items.length) {
      const hashes = (items as any[]).map(i => i.hash).filter(Boolean);
      if (hashes.length) {
        const ph = hashes.map(() => '?').join(',');
        const present = new Set((peanutDb.prepare(`SELECT hash FROM media WHERE hash IN (${ph})`).all(...hashes) as any[]).map((r: any) => r.hash));
        for (const it of items as any[]) it.inPeanut = !!(it.hash && present.has(it.hash));
      }
    }

    attachHasNote(items, (request as any).user);

    return { items, nextCursor: rows.length === lim ? makeVideoCursor(rows[rows.length - 1]) : null };
  });

  // 날짜 이동 달력용: 고유 날짜(YYYY-MM-DD) 목록 + 가벼운 변경 버전
  const getMediaVersionSig = (scope: string, userId: number, role: string): string => {
    if (scope === 'private') {
      if (role !== 'master') return '0:0:0::0';
      const r = db.prepare(`
        SELECT COUNT(*) as cnt, COALESCE(MAX(id), 0) as maxId, COALESCE(SUM(id), 0) as sumId,
          COALESCE(MAX(createdAt), '') as maxCreatedAt,
          COALESCE(SUM(COALESCE(CAST(strftime('%s', createdAt) AS INTEGER), 0)), 0) as sumTs
        FROM media WHERE uploaderId = ?
      `).get(userId) as any;
      return `${r.cnt}:${r.maxId}:${r.sumId}:${r.maxCreatedAt}:${r.sumTs}`;
    }
    const r = db.prepare(`
      SELECT COUNT(*) as cnt, COALESCE(MAX(id), 0) as maxId, COALESCE(SUM(id), 0) as sumId,
        COALESCE(MAX(createdAt), '') as maxCreatedAt,
        COALESCE(SUM(COALESCE(CAST(strftime('%s', createdAt) AS INTEGER), 0)), 0) as sumTs
      FROM media WHERE visibility = 'shared'
    `).get() as any;
    return `${r.cnt}:${r.maxId}:${r.sumId}:${r.maxCreatedAt}:${r.sumTs}`;
  };

  app.get('/api/media/dates', { preHandler: authenticate }, async (request) => {
    const { scope = 'shared' } = request.query as { scope?: string };
    const { userId, role } = (request as any).user;
    if (scope === 'private') {
      if (role !== 'master') return { days: [], version: '0:0:0::0' };
      const rows = db.prepare("SELECT DISTINCT substr(createdAt, 1, 10) AS d FROM media WHERE uploaderId = ? ORDER BY d DESC").all(userId) as { d: string | null }[];
      return { days: rows.map(r => r.d).filter((d): d is string => !!d && d.length === 10), version: getMediaVersionSig(scope, userId, role) };
    }
    const rows = db.prepare("SELECT DISTINCT substr(createdAt, 1, 10) AS d FROM media WHERE visibility = 'shared' ORDER BY d DESC").all() as { d: string | null }[];
    return { days: rows.map(r => r.d).filter((d): d is string => !!d && d.length === 10), version: getMediaVersionSig(scope, userId, role) };
  });

  // 변경 여부만 빠르게 확인(앱 복귀·탭 전환 시 onlyIfChanged 용)
  app.get('/api/media/version', { preHandler: authenticate }, async (request) => {
    const { scope = 'shared' } = request.query as { scope?: string };
    const { userId, role } = (request as any).user;
    return { version: getMediaVersionSig(scope, userId, role) };
  });

  // 서버 셔플 기반 랜덤 재생 (30장 단위 커서 페이징, 짧은 메모리 TTL — 전체 ID 다운로드 대체)
  const RANDOM_TTL_MS = 10 * 60 * 1000;
  const RANDOM_MAX_SEEDS = 60;
  const randomCache = new Map<string, { ids: number[]; at: number }>();

  app.get('/api/media/random', { preHandler: authenticate }, async (request) => {
    const { seed: rawSeed, cursor, limit = '30', scope = 'shared' } = request.query as {
      seed?: string;
      cursor?: string;
      limit?: string;
      scope?: string;
    };
    const { userId, role } = (request as any).user;
    if (scope === 'private' && role !== 'master') {
      return { seed: '', items: [], nextCursor: null, total: 0 };
    }

    const lim = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 50);
    const offset = Math.max(0, parseInt(cursor || '0', 10) || 0);
    const now = Date.now();
    for (const [k, v] of randomCache) {
      if (now - v.at > RANDOM_TTL_MS) randomCache.delete(k);
    }

    const seed = rawSeed && /^[a-zA-Z0-9_-]{4,32}$/.test(rawSeed)
      ? rawSeed
      : crypto.randomBytes(6).toString('hex');
    const cacheKey = `${scope === 'private' ? `p:${userId}` : 's'}:${seed}`;
    let entry = randomCache.get(cacheKey);

    if (!entry) {
      const idRows = scope === 'private'
        ? (db.prepare('SELECT id FROM media WHERE uploaderId = ?').all(userId) as { id: number }[])
        : (db.prepare("SELECT id FROM media WHERE visibility = 'shared'").all() as { id: number }[]);
      const ids = idRows.map(r => r.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      if (randomCache.size >= RANDOM_MAX_SEEDS) {
        const oldestKey = randomCache.keys().next().value;
        if (oldestKey) randomCache.delete(oldestKey);
      }
      entry = { ids, at: now };
      randomCache.set(cacheKey, entry);
    } else {
      entry.at = now;
    }

    const total = entry.ids.length;
    if (total === 0 || offset >= total) {
      return { seed, items: [], nextCursor: null, total };
    }

    const pageIds = entry.ids.slice(offset, offset + lim);
    const ph = pageIds.map(() => '?').join(',');
    const scopeWhere = scope === 'private' ? 'm.uploaderId = ?' : "m.visibility = 'shared'";
    const scopeParams = scope === 'private' ? [userId] : [];
    const rows = db.prepare(`
      SELECT m.*,
        u.name as uploaderName, u.profileImage as uploaderImage,
        (SELECT COUNT(*) FROM likes WHERE mediaId = m.id) as likeCount,
        (SELECT COUNT(*) FROM comments WHERE mediaId = m.id) as commentCount,
        (SELECT COUNT(*) FROM views WHERE mediaId = m.id) as viewCount,
        (SELECT COUNT(*) FROM shares WHERE mediaId = m.id) as shareCount,
        EXISTS(SELECT 1 FROM likes WHERE mediaId = m.id AND userId = ?) as liked,
        EXISTS(SELECT 1 FROM favorites WHERE mediaId = m.id AND userId = ?) as favorited,
        (SELECT json_group_array(json_object('userId', vu.id, 'name', vu.name, 'profileImage', vu.profileImage))
         FROM (SELECT DISTINCT vw.userId FROM views vw WHERE vw.mediaId = m.id) dv JOIN users vu ON vu.id = dv.userId) as viewersJson,
        (SELECT json_group_array(json_object('userId', du.id, 'name', du.name, 'profileImage', du.profileImage))
         FROM downloads dl JOIN users du ON du.id = dl.userId WHERE dl.mediaId = m.id) as downloadersJson,
        EXISTS(SELECT 1 FROM album_items ai JOIN albums al ON al.id = ai.albumId WHERE ai.mediaId = m.id AND al.kind = 'trip') as inTrip
      FROM media m
      JOIN users u ON u.id = m.uploaderId
      WHERE ${scopeWhere} AND m.id IN (${ph})
    `).all(userId, userId, ...scopeParams, ...pageIds) as any[];

    const isMaster = role === 'master';
    const byId = new Map<number, any>();
    for (const row of rows) {
      const viewers = isMaster && row.viewersJson ? JSON.parse(row.viewersJson).filter((v: any) => v.userId !== null) : [];
      const downloaders = isMaster && row.downloadersJson ? JSON.parse(row.downloadersJson).filter((d: any) => d.userId !== null) : [];
      const { viewersJson, downloadersJson, ...rest } = row;
      byId.set(row.id, { ...rest, viewCount: row.viewCount || 0, shareCount: row.shareCount || 0, liked: !!row.liked, favorited: !!row.favorited, inTrip: !!row.inTrip, inPeanut: false, viewers, downloaders });
    }
    const items = pageIds.map(id => byId.get(id)).filter(Boolean);

    if (peanutDb && items.length) {
      const hashes = items.map(i => i.hash).filter(Boolean);
      if (hashes.length) {
        const hph = hashes.map(() => '?').join(',');
        const present = new Set((peanutDb.prepare(`SELECT hash FROM media WHERE hash IN (${hph})`).all(...hashes) as any[]).map((r: any) => r.hash));
        for (const it of items) it.inPeanut = !!(it.hash && present.has(it.hash));
      }
    }

    attachHasNote(items, (request as any).user);
    const nextCursor = offset + lim < total ? String(offset + lim) : null;
    return { seed, items, nextCursor, total };
  });

  // 단일 미디어 상세
  app.get('/api/media/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;

    const row = db.prepare(`
      SELECT m.*,
        u.name as uploaderName, u.profileImage as uploaderImage,
        (SELECT COUNT(*) FROM likes WHERE mediaId = m.id) as likeCount,
        (SELECT COUNT(*) FROM comments WHERE mediaId = m.id) as commentCount,
        (SELECT COUNT(*) FROM views WHERE mediaId = m.id) as viewCount,
        (SELECT COUNT(*) FROM shares WHERE mediaId = m.id) as shareCount,
        EXISTS(SELECT 1 FROM likes WHERE mediaId = m.id AND userId = ?) as liked,
        EXISTS(SELECT 1 FROM favorites WHERE mediaId = m.id AND userId = ?) as favorited,
        (SELECT json_group_array(json_object('userId', vu.id, 'name', vu.name, 'profileImage', vu.profileImage))
         FROM (SELECT DISTINCT vw.userId FROM views vw WHERE vw.mediaId = m.id) dv JOIN users vu ON vu.id = dv.userId) as viewersJson,
        (SELECT json_group_array(json_object('userId', du.id, 'name', du.name, 'profileImage', du.profileImage))
         FROM downloads dl JOIN users du ON du.id = dl.userId WHERE dl.mediaId = m.id) as downloadersJson,
        EXISTS(SELECT 1 FROM album_items ai JOIN albums al ON al.id = ai.albumId WHERE ai.mediaId = m.id AND al.kind = 'trip') as inTrip
      FROM media m
      JOIN users u ON u.id = m.uploaderId
      WHERE m.id = ?
    `).get(userId, userId, parseInt(id)) as any;

    if (!row) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(row, { userId, role }, reply)) return;

    const isMaster = role === 'master';
    const viewers = isMaster && row.viewersJson ? JSON.parse(row.viewersJson).filter((v: any) => v.userId !== null) : [];
    const downloaders = isMaster && row.downloadersJson ? JSON.parse(row.downloadersJson).filter((d: any) => d.userId !== null) : [];
    const { viewersJson, downloadersJson, ...rest } = row;
    const inPeanut = !!(row.hash && peanutDb && peanutDb.prepare('SELECT 1 FROM media WHERE hash = ?').get(row.hash));
    const item = { ...rest, viewCount: row.viewCount || 0, liked: !!row.liked, favorited: !!row.favorited, inTrip: !!row.inTrip, inPeanut, viewers, downloaders };
    attachHasNote([item], (request as any).user);
    return item;
  });

  // 업로드 전 중복 체크 (해시)
  app.post('/api/media/check-duplicate', { preHandler: authenticate }, async (request) => {
    const { hash, share } = request.body as { hash: string; share?: { albumId?: number | null } };
    if (!hash) return { duplicate: false, existingId: null };
    const { userId, role } = (request as any).user;
    if (share) {
      // 웹 업로드가 공유 자리(땅땅&콩콩·여행 앨범)로 올릴 때만 share를 보낸다. 폰 백업(개인공간)은 hash만 보낸다.
      // 이미 있는 원본이면 파일을 다시 받지 않고 그 자리에 공유로 건다.
      const r = shareExisting(hash, userId, resolveAlbumId(share.albumId, role), false);
      if (r?.result === 'shared') return { duplicate: true, shared: true, existingId: r.id };
      if (r?.result === 'duplicate') return { duplicate: true, existingId: r.id };
      if (r?.result === 'upload') return { duplicate: false, existingId: null };
    } else {
      const existing = db.prepare('SELECT id FROM media WHERE hash = ?').get(hash) as any;
      if (existing) return { duplicate: true, existingId: existing.id };
    }
    // 삭제 묘비(tombstone): 폰 백업은 duplicate로 보고 스킵, 웹 수동 업로드는 tombstone 플래그로 무시하고 진행.
    const tomb = db.prepare('SELECT hash FROM deleted_hashes WHERE hash = ?').get(hash) as any;
    if (tomb) return { duplicate: true, tombstone: true, existingId: null };
    return { duplicate: false, existingId: null };
  });

  // 처리 큐 상태
  app.get('/api/media/processing', { preHandler: authenticate }, async () => {
    return getQueueStatus();
  });

  // 업로드
  app.post('/api/media/upload', { preHandler: authenticate }, async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.code(400).send({ error: 'No file' });

    const mimeType = data.mimetype;
    const type = mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('video/') ? 'video' : null;
    if (!type) return reply.code(400).send({ error: 'Unsupported file type' });

    const ext = path.extname(data.filename);
    const filename = uuidv4() + ext;
    const filePath = path.join(DATA_DIR, 'originals', filename);

    app.log.info({ originalName: data.filename, mimeType, type }, 'Upload started');

    // 파일 저장 (pipeline으로 안전하게 스트림 처리)
    // 중간에 끊기면(프록시 60s 타임아웃·네트워크 끊김 등) partial 파일이 originals/에 남아
    // DB 미참조 고아로 쌓인다 → 실패 시 즉시 삭제하고 끝낸다.
    try {
      await pipeline(data.file, fs.createWriteStream(filePath));
    } catch (err) {
      try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
      app.log.warn({ originalName: data.filename, filename, err: String(err) }, 'Upload stream failed → partial 삭제');
      if (!reply.sent) reply.code(499).send({ error: 'Upload interrupted' });
      return;
    }

    const stat = fs.statSync(filePath);
    app.log.info({ originalName: data.filename, size: stat.size, filename }, 'File saved');

    // 빠른 해시: 첫 4MB + 마지막 4MB + 파일 크기 (클라이언트와 동일 방식)
    const fileHash = await computeQuickHash(filePath, stat.size);
    app.log.info({ originalName: data.filename, hash: fileHash.slice(0, 12) }, 'Hash computed');

    const { userId: uploaderId, role } = (request as any).user;
    // 개인(비공개) 업로드는 관리자만. 그 외는 공유.
    const { visibility, albumId } = request.query as { visibility?: string; albumId?: string };
    const vis = (visibility === 'private' && role === 'master') ? 'private' : 'shared';
    const ownerId = vis === 'private' ? uploaderId : null;
    // 여행 앨범으로 바로 업로드(#4): 공유 사진 + 그 앨범에 추가.
    const targetAlbumId = vis === 'shared' ? resolveAlbumId(albumId, role) : null;

    const existing = db.prepare('SELECT id FROM media WHERE hash = ?').get(fileHash) as any;
    if (existing) {
      fs.unlinkSync(filePath);
      // 공유 자리로 올렸으면 이미 있는 원본을 그 자리에 공유로 건다(받은 바이트로 확인한 해시).
      const r = vis === 'shared' ? shareExisting(fileHash, uploaderId, targetAlbumId, true) : null;
      if (r?.result === 'shared') {
        app.log.info({ originalName: data.filename, existingId: r.id, albumId: targetAlbumId }, 'Existing original shared instead of stored');
        return { ok: true, duplicate: true, shared: true, existingId: r.id };
      }
      app.log.info({ originalName: data.filename, existingId: existing.id }, 'Duplicate skipped');
      return { ok: true, duplicate: true, existingId: existing.id };
    }

    enqueue({ filename, originalName: data.filename, mimeType, type, size: stat.size, uploaderId, hash: fileHash, visibility: vis, ownerId, albumId: targetAlbumId });
    app.log.info({ originalName: data.filename, uploaderId, filename }, 'Enqueued for processing');

    return { ok: true, filename };
  });

  // ===== 청크 분할 업로드 (국제망/대용량 영상 타임아웃·중단 복구용) =====
  cleanupStaleChunks();
  const chunkCleanupTimer = setInterval(cleanupStaleChunks, 30 * 60 * 1000);
  chunkCleanupTimer.unref?.();

  app.post('/api/media/upload/init', { preHandler: authenticate }, async (request, reply) => {
    const body = request.body as {
      filename?: string;
      mimeType?: string;
      size?: number;
      totalChunks?: number;
      chunkSize?: number;
      hash?: string;
      visibility?: string;
      albumId?: number | null;
    };
    const originalName = body.filename || '';
    const resolved = resolveMediaType(body.mimeType, originalName);
    if (!originalName || !resolved) return reply.code(400).send({ error: 'Unsupported file type' });

    const size = Number(body.size);
    const totalChunks = Number(body.totalChunks);
    const chunkSize = Number(body.chunkSize);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_SIZE) {
      return reply.code(400).send({ error: 'Invalid file size' });
    }
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 6000) {
      return reply.code(400).send({ error: 'Invalid totalChunks' });
    }
    if (!Number.isInteger(chunkSize) || chunkSize < 512 * 1024 || chunkSize > 16 * 1024 * 1024) {
      return reply.code(400).send({ error: 'Invalid chunkSize' });
    }
    if (Math.ceil(size / chunkSize) !== totalChunks) {
      return reply.code(400).send({ error: 'Chunk geometry mismatch' });
    }

    const { userId: uploaderId, role } = (request as any).user;
    const vis = (body.visibility === 'private' && role === 'master') ? 'private' : 'shared';
    const ownerId = vis === 'private' ? uploaderId : null;
    const targetAlbumId = vis === 'shared' ? resolveAlbumId(body.albumId, role) : null;

    if (body.hash) {
      if (vis === 'shared') {
        // 이미 있는 원본이면 그 자리에 공유로 건다. 'upload'(다른 사람 개인 사진)면 파일을 받아 complete에서 확인.
        const r = shareExisting(body.hash, uploaderId, targetAlbumId, false);
        if (r?.result === 'shared') return { ok: true, duplicate: true, shared: true, existingId: r.id };
        if (r?.result === 'duplicate') return { ok: true, duplicate: true, existingId: r.id };
      } else {
        const existing = db.prepare('SELECT id FROM media WHERE hash = ?').get(body.hash) as any;
        if (existing) {
          return { ok: true, duplicate: true, existingId: existing.id };
        }
      }
    }

    const uploadId = uuidv4();
    const chunkKey = crypto.randomBytes(24).toString('hex');
    const chunkDir = path.join(CHUNKS_DIR, uploadId);
    fs.mkdirSync(chunkDir, { recursive: true });
    fs.writeFileSync(path.join(chunkDir, 'meta.json'), JSON.stringify({
      uploadId,
      uploaderId,
      originalName,
      mimeType: resolved.mimeType,
      type: resolved.type,
      size,
      totalChunks,
      chunkSize,
      visibility: vis,
      ownerId,
      albumId: targetAlbumId,
      // 올리는 쪽이 원본에서 구한 빠른 해시. 마무리 때 합친 파일의 해시와 다르면 받지 않는다.
      hash: typeof body.hash === 'string' && /^[0-9a-f]{64}$/.test(body.hash) ? body.hash : null,
      // 조각 전용 열쇠: 중계 주소(다른 도메인이라 로그인 쿠키가 안 감)로 조각을 보낼 때 로그인 대신 쓴다. 이 올리기의 조각에만 통한다.
      chunkKey,
      createdAt: Date.now(),
    }));

    app.log.info({ uploadId, originalName, size, totalChunks, type: resolved.type }, 'Chunked upload initialized');
    const relayBase = uploadRelayBase();
    return { ok: true, uploadId, relay: relayBase ? { base: relayBase, key: chunkKey } : undefined };
  });

  // 중계를 쓸지: 중계 주소로 들어온 요청에는 Cloudflare가 접속 국가를 붙여 준다. 한국 밖일 때만 쓴다(한국 안에서는 직통이 빠르다).
  app.get('/api/media/upload/relay', async (request) => {
    const country = request.headers['cf-ipcountry'];
    return { use: !!uploadRelayBase() && typeof country === 'string' && country !== 'KR' && country !== 'XX' };
  });

  // 조각은 로그인(쿠키·Bearer) 또는 init이 준 조각 열쇠(X-Upload-Key)로 받는다.
  const chunkAuth = (request: any, reply: any, done: () => void) => {
    if (typeof request.headers['x-upload-key'] === 'string') return done();
    authenticate(request, reply, done);
  };

  app.put('/api/media/upload/chunk/:uploadId/:index', { preHandler: chunkAuth }, async (request, reply) => {
    const { uploadId, index } = request.params as { uploadId: string; index: string };
    if (!UUID_RE.test(uploadId)) return reply.code(400).send({ error: 'Invalid uploadId' });
    const chunkIndex = Number(index);
    const chunkDir = path.join(CHUNKS_DIR, uploadId);
    const metaPath = path.join(chunkDir, 'meta.json');
    if (!fs.existsSync(metaPath)) return reply.code(404).send({ error: 'Upload session not found' });

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const givenKey = request.headers['x-upload-key'];
    if (typeof givenKey === 'string') {
      const want = Buffer.from(String(meta.chunkKey || ''));
      const got = Buffer.from(givenKey);
      if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return reply.code(403).send({ error: 'Forbidden' });
    } else if (meta.uploaderId !== (request as any).user.userId) {
      return reply.code(403).send({ error: 'Forbidden' });
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= meta.totalChunks) {
      return reply.code(400).send({ error: 'Invalid chunk index' });
    }

    const expectedBytes = chunkIndex < meta.totalChunks - 1
      ? meta.chunkSize
      : meta.size - meta.chunkSize * (meta.totalChunks - 1);

    const tmpPath = path.join(chunkDir, `chunk-${chunkIndex}.part-${Date.now()}`);
    const finalPath = path.join(chunkDir, `chunk-${chunkIndex}`);

    try {
      const body = request.body as NodeJS.ReadableStream | Buffer;
      if (Buffer.isBuffer(body)) {
        fs.writeFileSync(tmpPath, body);
      } else {
        await pipeline(body, fs.createWriteStream(tmpPath));
      }
      const stat = fs.statSync(tmpPath);
      if (stat.size !== expectedBytes) {
        fs.unlinkSync(tmpPath);
        return reply.code(400).send({ error: `Chunk size mismatch (${stat.size} != ${expectedBytes})` });
      }
      // 조각 체크섬(앱이 보냄): 보낸 바이트와 받은 바이트가 다르면 받지 않는다 → 올리는 쪽이 그 조각만 다시 보낸다.
      const wantSha = request.headers['x-chunk-sha256'];
      if (typeof wantSha === 'string' && wantSha) {
        const gotSha = crypto.createHash('sha256').update(fs.readFileSync(tmpPath)).digest('hex');
        if (gotSha !== wantSha.toLowerCase()) {
          fs.unlinkSync(tmpPath);
          app.log.warn({ uploadId, chunkIndex }, 'Chunk checksum mismatch');
          return reply.code(400).send({ error: 'Chunk checksum mismatch' });
        }
      }
      fs.renameSync(tmpPath, finalPath);
      // 세션 활동 시각 갱신 (오래 걸리는 대용량 업로드가 정리 대상에 걸리지 않게)
      const nowSec = Date.now() / 1000;
      try { fs.utimesSync(chunkDir, nowSec, nowSec); } catch {}
      return { ok: true, index: chunkIndex, bytes: stat.size };
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      app.log.warn({ uploadId, chunkIndex, err: String(err) }, 'Chunk write failed');
      if (!reply.sent) reply.code(499).send({ error: 'Chunk upload interrupted' });
    }
  });

  // 마무리 결과를 2시간 기억한다. 큰 파일은 조각을 붙이는 데 프록시 제한(60초)보다 오래 걸려 응답만 끊길 수 있다.
  // 응답을 못 받은 쪽이 다시 부르면 같은 작업을 또 하지 않고, 진행 중이거나 끝난 그 결과를 돌려준다.
  const completions = new Map<string, { uploaderId: number; at: number; done: Promise<{ code: number; body: any }> }>();

  app.post('/api/media/upload/complete/:uploadId', { preHandler: authenticate }, async (request, reply) => {
    const { uploadId } = request.params as { uploadId: string };
    if (!UUID_RE.test(uploadId)) return reply.code(400).send({ error: 'Invalid uploadId' });
    const { userId } = (request as any).user;

    for (const [id, c] of completions) {
      if (Date.now() - c.at > 2 * 60 * 60 * 1000) completions.delete(id);
    }
    const prior = completions.get(uploadId);
    if (prior) {
      if (prior.uploaderId !== userId) return reply.code(403).send({ error: 'Forbidden' });
      const r = await prior.done;
      return reply.code(r.code).send(r.body);
    }

    const chunkDir = path.join(CHUNKS_DIR, uploadId);
    const metaPath = path.join(chunkDir, 'meta.json');
    if (!fs.existsSync(metaPath)) return reply.code(404).send({ error: 'Upload session not found' });

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (meta.uploaderId !== userId) return reply.code(403).send({ error: 'Forbidden' });

    const missing: number[] = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      if (!fs.existsSync(path.join(chunkDir, `chunk-${i}`))) missing.push(i);
    }
    if (missing.length > 0) {
      return reply.code(400).send({ error: 'Missing chunks', missing });
    }

    const finish = async (): Promise<{ code: number; body: any }> => {
      const ext = path.extname(meta.originalName) || (meta.type === 'video' ? '.mp4' : '.jpg');
      const filename = uuidv4() + ext;
      const filePath = path.join(DATA_DIR, 'originals', filename);

      try {
        await assembleChunks(chunkDir, meta.totalChunks, filePath);
      } catch (err) {
        app.log.error({ uploadId, err: String(err) }, 'Chunk assembly failed');
        return { code: 500, body: { error: 'Assembly failed' } };
      } finally {
        try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch {}
      }

      const stat = fs.statSync(filePath);
      if (stat.size !== meta.size) {
        try { fs.unlinkSync(filePath); } catch {}
        return { code: 400, body: { error: 'Assembled file size mismatch' } };
      }

      const fileHash = await computeQuickHash(filePath, stat.size);
      // 합친 파일이 올리는 쪽 원본과 다르면(앞·뒤 4MB·크기 기준) 깨진 파일이다 → 등록하지 않고 지운다. 올리는 쪽은 처음부터 다시 올린다.
      if (meta.hash && meta.hash !== fileHash) {
        try { fs.unlinkSync(filePath); } catch {}
        app.log.error({ uploadId, size: stat.size }, 'Chunked upload hash mismatch → discarded');
        return { code: 409, body: { error: 'Hash mismatch' } };
      }
      const existing = db.prepare('SELECT id FROM media WHERE hash = ?').get(fileHash) as any;
      if (existing) {
        fs.unlinkSync(filePath);
        const r = meta.visibility === 'shared' ? shareExisting(fileHash, meta.uploaderId, meta.albumId ?? null, true) : null;
        if (r?.result === 'shared') {
          app.log.info({ originalName: meta.originalName, existingId: r.id, albumId: meta.albumId }, 'Chunked upload: existing original shared instead of stored');
          return { code: 200, body: { ok: true, duplicate: true, shared: true, existingId: r.id } };
        }
        app.log.info({ originalName: meta.originalName, existingId: existing.id }, 'Chunked upload duplicate skipped');
        return { code: 200, body: { ok: true, duplicate: true, existingId: existing.id } };
      }

      enqueue({
        filename,
        originalName: meta.originalName,
        mimeType: meta.mimeType,
        type: meta.type,
        size: stat.size,
        uploaderId: meta.uploaderId,
        hash: fileHash,
        visibility: meta.visibility,
        ownerId: meta.ownerId,
        albumId: meta.albumId,
      });
      app.log.info({ uploadId, originalName: meta.originalName, size: stat.size, filename }, 'Chunked upload completed & enqueued');
      return { code: 200, body: { ok: true, filename } };
    };

    const done = finish().catch((err) => {
      app.log.error({ uploadId, err: String(err) }, 'Chunked upload complete failed');
      return { code: 500, body: { error: 'Complete failed' } };
    });
    completions.set(uploadId, { uploaderId: userId, at: Date.now(), done });
    const r = await done;
    // 실패는 기억하지 않는다(조각 폴더도 이미 없다) → 다시 부르면 404가 되어 올리는 쪽이 처음부터 다시 시작한다
    if (r.code >= 400) completions.delete(uploadId);
    return reply.code(r.code).send(r.body);
  });

  // 날짜 수정
  app.patch('/api/media/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;
    const { createdAt, takenAt, place } = request.body as { createdAt?: string; takenAt?: string; place?: string };
    const mediaId = parseInt(id);

    const media = db.prepare('SELECT uploaderId, hash, filename FROM media WHERE id = ?').get(mediaId) as { uploaderId: number; hash: string | null; filename: string } | undefined;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (media.uploaderId !== userId && role !== 'master') {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    // 메타데이터 수정: 시간(takenAt+createdAt 동기화) / 장소(place). 둘 다 그 값으로 갱신.
    const sets: string[] = [];
    const vals: any[] = [];
    let fullTime: string | undefined;
    const t = takenAt ?? createdAt; // 시간 입력 (YY-MM-DD HH:mm 또는 :ss)
    if (t !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(t)) {
        return reply.code(400).send({ error: 'Invalid date format' });
      }
      fullTime = t.length === 16 ? t + ':00' : t;
      sets.push('createdAt = ?', 'takenAt = ?');
      vals.push(fullTime, fullTime);
    }
    if (place !== undefined) {
      sets.push('place = ?');
      vals.push(place && place.trim() ? place.trim() : null);
    }
    if (sets.length === 0) return reply.code(400).send({ error: 'Nothing to update' });
    vals.push(mediaId);
    db.prepare(`UPDATE media SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

    // 같은 원본(hash/filename)의 메타데이터를 family 중복행 + relatives(peanut.db)까지 동기화
    // (peanut-world는 peanut-family.db를 직접 읽으므로 자동으로 동일 반영됨)
    if (fullTime !== undefined) {
      if (media.hash) {
        db.prepare('UPDATE media SET createdAt = ?, takenAt = ? WHERE hash = ? AND id != ?').run(fullTime, fullTime, media.hash, mediaId);
      }
      if (peanutDb) {
        try {
          const synced = media.hash
            ? peanutDb.prepare('UPDATE media SET createdAt = ? WHERE hash = ? OR filename = ?').run(fullTime, media.hash, media.filename)
            : peanutDb.prepare('UPDATE media SET createdAt = ? WHERE filename = ?').run(fullTime, media.filename);
          app.log.info({ mediaId, createdAt: fullTime, syncedRows: synced.changes }, 'Synced media date to peanut.db');
        } catch (err) {
          app.log.error({ err, mediaId }, 'Failed to sync media date to peanut.db');
        }
      }
    }

    const row = db.prepare('SELECT createdAt, takenAt, place FROM media WHERE id = ?').get(mediaId);
    return { ok: true, ...(row as object) };
  });

  // 삭제
  app.delete('/api/media/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;

    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });

    if (media.uploaderId !== userId && role !== 'master') {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    // 외부 소스 파일은 삭제하지 않음 (원본은 다른 앱에 속함)
    if (!media.source || media.source === 'local') {
      const originalPath = path.join(DATA_DIR, 'originals', media.filename);
      const thumbPath = path.join(DATA_DIR, 'thumbnails', media.filename + '.webp');
      const hlsDir = path.join(DATA_DIR, 'hls', media.filename);
      if (fs.existsSync(originalPath)) fs.unlinkSync(originalPath);
      if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
      if (fs.existsSync(hlsDir)) fs.rmSync(hlsDir, { recursive: true });
      // 땅콩땅콩에서 이 원본을 가리키던 행(copy-to-peanut·업로드 공유)도 내린다. 남겨두면 파일 없는 깨진 칸이 된다.
      if (peanutDb) {
        try {
          const r = peanutDb.prepare("DELETE FROM media WHERE source = 'family' AND filename = ?").run(media.filename);
          if (r.changes) app.log.info({ mediaId: media.id, removed: r.changes }, 'Removed peanut references to deleted original');
        } catch (err) {
          app.log.error({ err, mediaId: media.id }, 'Failed to remove peanut references');
        }
      }
    }

    // 삭제 묘비 기록: 폰 자동백업이 이 사진을 다시 올리지 않게(수동 재업로드는 가능 — useUploadQueue가 tombstone 무시).
    if (media.hash) db.prepare('INSERT OR IGNORE INTO deleted_hashes (hash) VALUES (?)').run(media.hash);

    db.prepare('DELETE FROM media WHERE id = ?').run(parseInt(id));
    return { ok: true };
  });

  // 원본 파일 서빙 (Range Request 지원)
  app.get('/api/media/:id/file', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;
    const media = db.prepare('SELECT filename, mimeType, size, source, visibility, ownerId FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(media, { userId, role }, reply)) return;

    const filePath = path.join(resolveDataDir(media.source), 'originals', media.filename);
    if (!fs.existsSync(filePath)) return reply.code(404).send({ error: 'File not found' });

    const range = request.headers.range;
    const stat = fs.statSync(filePath);

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0]);
      const end = parts[1] ? parseInt(parts[1]) : stat.size - 1;
      const chunkSize = end - start + 1;

      reply.code(206).headers({
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': media.mimeType,
      });
      return reply.send(fs.createReadStream(filePath, { start, end }));
    }

    reply.headers({
      'Content-Length': stat.size,
      'Content-Type': media.mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': MEDIA_CACHE,
    });
    return reply.send(fs.createReadStream(filePath));
  });

  // 썸네일 서빙
  app.get('/api/media/:id/thumb', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;
    const media = db.prepare('SELECT filename, type, source, visibility, ownerId FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(media, { userId, role }, reply)) return;

    // ?w=640|1280 → 고해상도 파생본. 없으면 원본에서 만들어 캐시한다.
    // (실패하면 아래 300px 썸네일로 조용히 폴백)
    const width = parseDerivativeWidth((request.query as any)?.w);
    if (width) {
      const deriv = await ensureDerivative(resolveDataDir(media.source), media.filename, media.type, width);
      if (deriv) {
        reply.headers({
          'Content-Type': 'image/webp',
          'Cache-Control': MEDIA_CACHE,
        });
        return reply.send(fs.createReadStream(deriv));
      }
    }

    // 파생본(?w=)을 못 만들어 300px로 대신 줄 때는 그 주소에 오래 남지 않게 한다(다음에 다시 시도).
    const thumbCache = width ? 'private, no-cache' : MEDIA_CACHE;
    const thumbPath = path.join(resolveDataDir(media.source), 'thumbnails', media.filename + '.webp');
    if (!fs.existsSync(thumbPath)) {
      // 썸네일이 애초에 안 만들어진 항목(전체의 0.02% 수준)은 갤러리에 빈 칸으로 남는다.
      // 원본에서 한 번 만들어 캐시하고 그걸 내려준다.
      const rescued = await ensureDerivative(resolveDataDir(media.source), media.filename, media.type, 640);
      if (!rescued) return reply.code(404).send({ error: 'Thumbnail not found' });
      reply.headers({
        'Content-Type': 'image/webp',
        'Cache-Control': thumbCache,
      });
      return reply.send(fs.createReadStream(rescued));
    }

    reply.headers({
      'Content-Type': 'image/webp',
      'Cache-Control': thumbCache,
    });
    return reply.send(fs.createReadStream(thumbPath));
  });

  // HLS playlist 서빙
  app.get('/api/media/:id/hls/playlist.m3u8', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;
    const media = db.prepare('SELECT filename, source, visibility, ownerId FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(media, { userId, role }, reply)) return;

    const playlistPath = path.join(resolveDataDir(media.source), 'hls', media.filename, 'playlist.m3u8');
    if (!fs.existsSync(playlistPath)) return reply.code(404).send({ error: 'HLS not available' });

    reply.headers({
      'Content-Type': 'application/vnd.apple.mpegurl',
      'Cache-Control': 'no-cache',
    });
    return reply.send(versionedPlaylist(playlistPath));
  });

  // HLS segment 서빙
  app.get('/api/media/:id/hls/:segment', { preHandler: authenticate }, async (request, reply) => {
    const { id, segment } = request.params as { id: string; segment: string };
    if (segment.includes('/') || segment.includes('\\') || segment.includes('..')) {
      return reply.code(400).send({ error: 'Invalid segment' });
    }
    const { userId, role } = (request as any).user;
    const media = db.prepare('SELECT filename, source, visibility, ownerId FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(media, { userId, role }, reply)) return;

    const segmentPath = path.join(resolveDataDir(media.source), 'hls', media.filename, segment);
    if (!fs.existsSync(segmentPath)) return reply.code(404).send({ error: 'Segment not found' });

    const contentType = segment.endsWith('.ts') ? 'video/mp2t' : 'video/mp4';
    reply.headers({
      'Content-Type': contentType,
      'Cache-Control': MEDIA_CACHE,
    });
    return reply.send(fs.createReadStream(segmentPath));
  });

  // 다운로드 (원본 다운로드 + 기록)
  app.get('/api/media/:id/download', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { userId, role } = (request as any).user;

    const media = db.prepare('SELECT filename, originalName, mimeType, size, source, visibility, ownerId FROM media WHERE id = ?').get(parseInt(id)) as any;
    if (!media) return reply.code(404).send({ error: 'Not found' });
    if (!assertMediaAccess(media, { userId, role }, reply)) return;

    const filePath = path.join(resolveDataDir(media.source), 'originals', media.filename);
    if (!fs.existsSync(filePath)) return reply.code(404).send({ error: 'File not found' });

    // 다운로드 기록
    db.prepare('INSERT OR IGNORE INTO downloads (mediaId, userId) VALUES (?, ?)').run(parseInt(id), userId);

    // Content-Length는 DB 값이 아니라 실제 파일 크기를 사용한다.
    // (예전 업로드는 후처리로 파일 크기가 DB값과 달라져, DB값을 쓰면 다운로드가 잘렸음)
    const stat = fs.statSync(filePath);
    // 한글 파일명은 RFC 5987(filename*)로 보내고, 구형 클라이언트용 ASCII 폴백을 함께 준다.
    const safeName = media.originalName.replace(/[\r\n"]/g, '_');
    const asciiName = safeName.replace(/[^\x20-\x7e]/g, '_');
    reply.headers({
      'Content-Type': media.mimeType,
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      'Content-Length': stat.size,
    });
    return reply.send(fs.createReadStream(filePath));
  });

  // 땅콩땅콩땅콩콩땅(old app)으로 미디어 게시 (파일 복사 없이 DB 레코드만 추가)
  app.post('/api/media/copy-to-peanut', { preHandler: authenticate }, async (request, reply) => {
    if (!peanutDb) return reply.code(400).send({ error: '땅콩땅콩땅콩콩땅 연결 불가' });

    const { ids } = request.body as { ids: number[] };
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return reply.code(400).send({ error: '선택된 미디어 없음' });
    }
    if (ids.length > 100) {
      return reply.code(400).send({ error: '최대 100개까지 가능' });
    }

    const { userId } = (request as any).user;

    // 유저 매핑: provider+providerId로 old app 유저 찾기
    const familyUser = db.prepare('SELECT provider, providerId, name FROM users WHERE id = ?')
      .get(userId) as { provider: string; providerId: string; name: string } | undefined;
    if (!familyUser) return reply.code(400).send({ error: '유저 없음' });

    const peanutUser = peanutDb.prepare('SELECT id FROM users WHERE provider = ? AND providerId = ?')
      .get(familyUser.provider, familyUser.providerId) as { id: number } | undefined;
    if (!peanutUser) {
      return reply.code(400).send({ error: '땅콩땅콩땅콩콩땅에 계정이 없습니다. 먼저 로그인해주세요.' });
    }

    let copied = 0;
    let duplicates = 0;
    const errors: string[] = [];

    for (const id of ids) {
      let media: any;
      try {
        media = db.prepare('SELECT * FROM media WHERE id = ?').get(id);
        if (!media) { errors.push(`ID ${id} 없음`); continue; }
        // 개인(비공개) 사진은 땅콩땅콩으로 공유 금지 (공유 갤러리에서만 가능)
        if (media.visibility === 'private') { errors.push(`${media.originalName}: 개인 사진은 공유할 수 없습니다`); continue; }

        // 해시로 중복 체크
        if (media.hash) {
          const existing = peanutDb.prepare('SELECT id FROM media WHERE hash = ?').get(media.hash);
          if (existing) { duplicates++; continue; }
        }

        // 원본 파일 확인 (로컬 또는 peanut 소스)
        const srcDir = resolveDataDir(media.source);
        const srcPath = path.join(srcDir, 'originals', media.filename);
        if (!fs.existsSync(srcPath)) { errors.push(`${media.originalName}: 파일 없음`); continue; }

        // DB 레코드만 추가 (source='family' → P1이 P2 볼륨에서 서빙)
        const nowKst = new Date(Date.now() + 9 * 3600000).toISOString().replace('T', ' ').slice(0, 19);
        peanutDb.prepare(`
          INSERT INTO media (uploaderId, filename, originalName, mimeType, type, size, width, height, duration, hash, createdAt, uploadedAt, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'family')
        `).run(
          peanutUser.id, media.filename, media.originalName, media.mimeType, media.type,
          media.size, media.width, media.height, media.duration, media.hash,
          media.createdAt, nowKst,
        );

        copied++;
      } catch (err) {
        errors.push(`${media?.originalName || id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { copied, duplicates, errors };
  });

  // ===== 갤러리 이벤트 자막 (날짜 범위 → 'N일차' 자동) =====
  app.get('/api/gallery-events', { preHandler: authenticate }, async () => {
    return db.prepare('SELECT id, startDate, endDate, title, color FROM gallery_events ORDER BY startDate DESC').all();
  });

  app.post('/api/gallery-events', { preHandler: authenticate }, async (request, reply) => {
    const { userId, role } = (request as any).user;
    if (role !== 'master') return reply.code(403).send({ error: '관리자만 가능합니다' });
    let { startDate, endDate, title, color } = request.body as { startDate: string; endDate: string; title: string; color?: string };
    if (!title?.trim()) return reply.code(400).send({ error: '제목을 입력하세요' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return reply.code(400).send({ error: '날짜 형식 오류' });
    }
    if (endDate < startDate) [startDate, endDate] = [endDate, startDate];
    const r = db.prepare('INSERT INTO gallery_events (startDate, endDate, title, color, createdBy) VALUES (?, ?, ?, ?, ?)')
      .run(startDate, endDate, title.trim(), color || '#E8943A', userId);
    return db.prepare('SELECT id, startDate, endDate, title, color FROM gallery_events WHERE id = ?').get(r.lastInsertRowid);
  });

  app.patch('/api/gallery-events/:id', { preHandler: authenticate }, async (request, reply) => {
    if ((request as any).user.role !== 'master') return reply.code(403).send({ error: '관리자만 가능합니다' });
    const { id } = request.params as { id: string };
    let { startDate, endDate, title, color } = request.body as { startDate: string; endDate: string; title: string; color?: string };
    if (!title?.trim()) return reply.code(400).send({ error: '제목을 입력하세요' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return reply.code(400).send({ error: '날짜 형식 오류' });
    }
    if (endDate < startDate) [startDate, endDate] = [endDate, startDate];
    const ev = db.prepare('SELECT id FROM gallery_events WHERE id = ?').get(parseInt(id));
    if (!ev) return reply.code(404).send({ error: 'Not found' });
    db.prepare('UPDATE gallery_events SET startDate = ?, endDate = ?, title = ?, color = ? WHERE id = ?')
      .run(startDate, endDate, title.trim(), color || '#E8943A', parseInt(id));
    return db.prepare('SELECT id, startDate, endDate, title, color FROM gallery_events WHERE id = ?').get(parseInt(id));
  });

  app.delete('/api/gallery-events/:id', { preHandler: authenticate }, async (request, reply) => {
    if ((request as any).user.role !== 'master') return reply.code(403).send({ error: '관리자만 가능합니다' });
    const { id } = request.params as { id: string };
    db.prepare('DELETE FROM gallery_events WHERE id = ?').run(parseInt(id));
    return { ok: true };
  });

  // 신규 앱 → 구 앱(땅콩땅콩땅콩콩땅) 단방향 적용 (복사本)
  app.post('/api/gallery-events/:id/apply-to-peanut', { preHandler: authenticate }, async (request, reply) => {
    if ((request as any).user.role !== 'master') return reply.code(403).send({ error: '관리자만 가능합니다' });
    if (!peanutDb) return reply.code(400).send({ error: '땅콩땅콩 연결 불가' });
    const { id } = request.params as { id: string };
    const ev = db.prepare('SELECT startDate, endDate, title, color FROM gallery_events WHERE id = ?').get(parseInt(id)) as any;
    if (!ev) return reply.code(404).send({ error: 'Not found' });
    peanutDb.exec(`CREATE TABLE IF NOT EXISTS gallery_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, startDate TEXT NOT NULL, endDate TEXT NOT NULL,
      title TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#946b2d', createdBy INTEGER,
      createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
    )`);
    const existing = peanutDb.prepare('SELECT id FROM gallery_events WHERE startDate = ? AND endDate = ? AND title = ?')
      .get(ev.startDate, ev.endDate, ev.title) as any;
    if (existing) {
      peanutDb.prepare('UPDATE gallery_events SET color = ? WHERE id = ?').run(ev.color, existing.id);
    } else {
      peanutDb.prepare('INSERT INTO gallery_events (startDate, endDate, title, color, createdBy) VALUES (?, ?, ?, ?, NULL)')
        .run(ev.startDate, ev.endDate, ev.title, ev.color);
    }
    return { ok: true };
  });
}

const CHUNK_SIZE = 4 * 1024 * 1024; // 4MB

async function computeQuickHash(filePath: string, fileSize: number): Promise<string> {
  const hash = crypto.createHash('sha256');

  if (fileSize <= CHUNK_SIZE) {
    // 작은 파일: 전체 해시
    const data = fs.readFileSync(filePath);
    hash.update(data);
  } else {
    // 큰 파일: head 4MB + tail 4MB + 파일 크기
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(CHUNK_SIZE);
    const tail = Buffer.alloc(CHUNK_SIZE);
    fs.readSync(fd, head, 0, CHUNK_SIZE, 0);
    fs.readSync(fd, tail, 0, CHUNK_SIZE, fileSize - CHUNK_SIZE);
    fs.closeSync(fd);
    hash.update(head);
    hash.update(tail);
    const sizeBuf = Buffer.alloc(8);
    sizeBuf.writeDoubleBE(fileSize);
    hash.update(sizeBuf);
  }

  return hash.digest('hex');
}
