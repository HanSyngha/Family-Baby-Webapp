import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { isAdminUserId } from './admins.js';
import { formatShortName } from './notes-db.js';

/**
 * 집 구하기 — 월세집 매물 후보를 승하·하람 둘이 함께 본다.
 *
 * - 매물 자료는 읽기 전용 파일(<dir>/listings.json, <dir>/photos/*.webp). 다른 세션이 통째로
 *   갈아 끼우므로 요청마다 수정 시각을 보고 바뀌었으면 다시 읽는다.
 * - 이 앱 DB에는 두 사람의 별·메모와, 별·메모가 붙은 매물의 마지막 모습(housing_seen)만 둔다.
 *   매물이 목록에서 빠져도(나간 매물) 별·메모는 지우지 않는다.
 * - 공개 저장소라 실제 매물 값은 코드·로그에 남기지 않는다(로그엔 id·건수만).
 * - 라우트 등록은 db·폴더·인증을 주입받는다(테스트가 메모리 DB와 임시 폴더로 돌릴 수 있게).
 */

export const HOUSING_SCHEMA = `
  CREATE TABLE IF NOT EXISTS housing_stars (
    listingId TEXT NOT NULL,
    userId INTEGER NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    PRIMARY KEY (listingId, userId)
  );

  CREATE TABLE IF NOT EXISTS housing_memos (
    listingId TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    updatedBy INTEGER NOT NULL,
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS housing_seen (
    listingId TEXT PRIMARY KEY,
    name TEXT,
    area TEXT,
    rentSgd INTEGER,
    url TEXT,
    lastSeenAt TEXT
  );

  CREATE TABLE IF NOT EXISTS housing_viewings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL DEFAULT '',
    pgId TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    viewedAt TEXT NOT NULL,
    price TEXT NOT NULL DEFAULT '',
    specs TEXT NOT NULL DEFAULT '',
    memo TEXT NOT NULL DEFAULT '',
    mediaIds TEXT NOT NULL DEFAULT '[]',
    tourVideo TEXT NOT NULL DEFAULT '',
    tourChapters TEXT NOT NULL DEFAULT '[]',
    tourSummary TEXT NOT NULL DEFAULT '',
    sortOrder INTEGER NOT NULL DEFAULT 0,
    updatedBy INTEGER,
    createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
  );
`;

export const MEMO_MAX = 500;
export const VIEWING_MEMO_MAX = 2000;

const PHOTO_FILE_RE = /^[A-Za-z0-9_-]+\.webp$/;
const LISTING_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const VIEWING_VIDEO_RE = /^[A-Za-z0-9._-]{1,120}\.mp4$/;
const VIEWING_POSTER_RE = /^[A-Za-z0-9._-]{1,120}\.(jpg|webp)$/;

export function isValidHousingPhotoFile(file: unknown): file is string {
  return typeof file === 'string' && PHOTO_FILE_RE.test(file);
}

export function isValidListingId(id: unknown): id is string {
  return typeof id === 'string' && LISTING_ID_RE.test(id);
}

type Db = Database.Database;
type PreHandler = (request: FastifyRequest, reply: FastifyReply, done: () => void) => void;

interface Listing {
  id: string;
  name?: unknown;
  area?: unknown;
  rentSgd?: unknown;
  url?: unknown;
  [key: string]: unknown;
}

interface HousingFile {
  updatedAt?: unknown;
  listings: Listing[];
  [key: string]: unknown;
}

interface Snapshot {
  mtimeMs: number;
  size: number;
  data: HousingFile;
  byId: Map<string, Listing>;
}

export interface HousingPick {
  stars: { userId: number; name: string }[];
  memo: { text: string; updatedByName: string; updatedAt: string } | null;
}

export interface GoneListing {
  id: string;
  name: string | null;
  area: string | null;
  rentSgd: number | null;
  url: string | null;
  lastSeenAt: string | null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function intOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
}

function kstNow(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

export function createHousingStore(db: Db, dir: string) {
  const listingsPath = path.join(dir, 'listings.json');
  const photosDir = path.join(dir, 'photos');
  let snapshot: Snapshot | null = null;

  const upsertSeen = db.prepare(`
    INSERT INTO housing_seen (listingId, name, area, rentSgd, url, lastSeenAt)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(listingId) DO UPDATE SET
      name = excluded.name, area = excluded.area, rentSgd = excluded.rentSgd,
      url = excluded.url, lastSeenAt = excluded.lastSeenAt
  `);

  function pickedIds(): string[] {
    return (db.prepare(`
      SELECT listingId FROM housing_stars
      UNION
      SELECT listingId FROM housing_memos
    `).all() as { listingId: string }[]).map(r => r.listingId);
  }

  // 별·메모가 붙은 매물이 지금 자료에 있으면, 나중에 나가도 알아볼 수 있게 마지막 모습을 적어 둔다.
  function rememberSeen(snap: Snapshot, ids: string[]) {
    const seenAt = strOrNull(snap.data.updatedAt) ?? kstNow();
    let n = 0;
    db.transaction(() => {
      for (const id of ids) {
        const l = snap.byId.get(id);
        if (!l) continue;
        upsertSeen.run(id, strOrNull(l.name), strOrNull(l.area), intOrNull(l.rentSgd), strOrNull(l.url), seenAt);
        n++;
      }
    })();
    return n;
  }

  /** 지금 자료. 파일이 없으면 null. 읽다 실패하면 직전 자료를 쓰고, 그것도 없으면 throw. */
  function current(): Snapshot | null {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(listingsPath);
    } catch {
      if (snapshot) console.warn('[Housing] listings.json 없음 — 매물 없음으로 표시');
      snapshot = null;
      return null;
    }
    if (snapshot && snapshot.mtimeMs === stat.mtimeMs && snapshot.size === stat.size) return snapshot;

    try {
      const parsed = JSON.parse(fs.readFileSync(listingsPath, 'utf8')) as HousingFile;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.listings)) {
        throw new Error('listings 배열이 없음');
      }
      const listings = parsed.listings
        .filter(l => l && typeof l === 'object' && (typeof l.id === 'string' || typeof l.id === 'number'))
        .map(l => ({ ...l, id: String(l.id) }));
      const data: HousingFile = { ...parsed, listings };
      const next: Snapshot = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        data,
        byId: new Map(listings.map(l => [l.id, l])),
      };
      snapshot = next;
      const refreshed = rememberSeen(next, pickedIds());
      console.log(`[Housing] listings.json 읽음: 매물 ${listings.length}건, 별·메모 매물 갱신 ${refreshed}건`);
      return next;
    } catch (e) {
      console.warn(`[Housing] listings.json 읽기 실패: ${e instanceof Error ? e.message : e}${snapshot ? ' — 직전 자료 사용' : ''}`);
      if (snapshot) return snapshot;
      throw e;
    }
  }

  function picks(): Record<string, HousingPick> {
    const out: Record<string, HousingPick> = {};
    const ensure = (id: string) => (out[id] ??= { stars: [], memo: null });
    const stars = db.prepare(`
      SELECT s.listingId, s.userId, u.name
      FROM housing_stars s LEFT JOIN users u ON u.id = s.userId
      ORDER BY s.listingId, s.userId
    `).all() as { listingId: string; userId: number; name: string | null }[];
    for (const s of stars) ensure(s.listingId).stars.push({ userId: s.userId, name: formatShortName(s.name, s.userId) });
    const memos = db.prepare(`
      SELECT m.listingId, m.text, m.updatedBy, m.updatedAt, u.name
      FROM housing_memos m LEFT JOIN users u ON u.id = m.updatedBy
    `).all() as { listingId: string; text: string; updatedBy: number; updatedAt: string; name: string | null }[];
    for (const m of memos) {
      ensure(m.listingId).memo = { text: m.text, updatedByName: formatShortName(m.name, m.updatedBy), updatedAt: m.updatedAt };
    }
    return out;
  }

  function pickFor(id: string): HousingPick | null {
    return picks()[id] ?? null;
  }

  function gone(snap: Snapshot, allPicks: Record<string, HousingPick>): GoneListing[] {
    const ids = Object.keys(allPicks).filter(id => !snap.byId.has(id));
    if (ids.length === 0) return [];
    const seen = new Map(
      (db.prepare(`SELECT listingId, name, area, rentSgd, url, lastSeenAt FROM housing_seen WHERE listingId IN (${ids.map(() => '?').join(',')})`)
        .all(...ids) as { listingId: string; name: string | null; area: string | null; rentSgd: number | null; url: string | null; lastSeenAt: string | null }[])
        .map(r => [r.listingId, r]),
    );
    return ids
      .map(id => {
        const s = seen.get(id);
        return { id, name: s?.name ?? null, area: s?.area ?? null, rentSgd: s?.rentSgd ?? null, url: s?.url ?? null, lastSeenAt: s?.lastSeenAt ?? null };
      })
      .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '') || a.id.localeCompare(b.id));
  }

  /** 별·메모를 새로 붙일 수 있는 매물: 지금 자료에 있거나, 예전에 본 적 있는(나간) 매물. */
  function isKnown(id: string): boolean {
    if (current()?.byId.has(id)) return true;
    return !!db.prepare('SELECT 1 FROM housing_seen WHERE listingId = ?').get(id);
  }

  function setStar(id: string, userId: number, on: boolean) {
    if (on) {
      db.prepare('INSERT OR IGNORE INTO housing_stars (listingId, userId) VALUES (?, ?)').run(id, userId);
      const snap = current();
      if (snap) rememberSeen(snap, [id]);
    } else {
      db.prepare('DELETE FROM housing_stars WHERE listingId = ? AND userId = ?').run(id, userId);
    }
  }

  /** 빈 글이면 삭제. 저장하면 true, 지웠으면 false. */
  function setMemo(id: string, userId: number, text: string): boolean {
    if (!text) {
      db.prepare('DELETE FROM housing_memos WHERE listingId = ?').run(id);
      return false;
    }
    db.prepare(`
      INSERT INTO housing_memos (listingId, text, updatedBy, updatedAt) VALUES (?, ?, ?, datetime('now', '+9 hours'))
      ON CONFLICT(listingId) DO UPDATE SET text = excluded.text, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt
    `).run(id, text, userId);
    const snap = current();
    if (snap) rememberSeen(snap, [id]);
    return true;
  }

  function photoPath(file: string): string | null {
    if (!isValidHousingPhotoFile(file)) return null;
    const full = path.join(photosDir, file);
    try {
      return fs.statSync(full).isFile() ? full : null;
    } catch {
      return null;
    }
  }

  return { current, picks, pickFor, gone, isKnown, setStar, setMemo, photoPath };
}

export function registerHousingApi(
  app: FastifyInstance,
  deps: { db: Db; dir: string; viewingsDir?: string; dataDir?: string; authenticate: PreHandler },
) {
  const store = createHousingStore(deps.db, deps.dir);
  const viewingsDir = deps.viewingsDir ?? path.join(path.dirname(deps.dir), 'housing-viewings');
  const dataDir = deps.dataDir ?? path.dirname(deps.dir);

  function streamFileWithRange(
    request: FastifyRequest,
    reply: FastifyReply,
    fullPath: string,
    contentType: string,
    cacheControl: string,
  ) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
      if (!stat.isFile()) return reply.code(404).send({ error: 'Not found' });
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
    const size = stat.size;
    const range = request.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!m) {
        reply.header('Content-Range', `bytes */${size}`);
        return reply.code(416).send();
      }
      let start: number;
      let end: number;
      if (m[1] === '' && m[2] !== '') {
        const suffix = Number(m[2]);
        start = Math.max(0, size - suffix);
        end = size - 1;
      } else {
        start = m[1] ? Number(m[1]) : 0;
        end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
        reply.header('Content-Range', `bytes */${size}`);
        return reply.code(416).send();
      }
      reply.code(206).headers({
        'Content-Type': contentType,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': cacheControl,
      });
      return reply.send(fs.createReadStream(fullPath, { start, end }));
    }
    reply.headers({
      'Content-Type': contentType,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    });
    return reply.send(fs.createReadStream(fullPath));
  }

  function safeParseJsonArray(raw: unknown): any[] {
    if (typeof raw !== 'string') return Array.isArray(raw) ? raw : [];
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }

  function normalizeMediaIds(raw: unknown): number[] {
    const arr = safeParseJsonArray(raw);
    const out: number[] = [];
    const seen = new Set<number>();
    for (const v of arr) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
    return out;
  }

  function normalizeChapters(raw: unknown): { time: number; label: string }[] {
    const arr = safeParseJsonArray(raw);
    const out: { time: number; label: string }[] = [];
    for (const c of arr) {
      if (!c || typeof c !== 'object') continue;
      const t = Number((c as any).time);
      const label = typeof (c as any).label === 'string' ? (c as any).label.trim().slice(0, 80) : '';
      if (Number.isFinite(t) && t >= 0 && label) out.push({ time: Math.round(t * 10) / 10, label });
    }
    return out.sort((a, b) => a.time - b.time);
  }

  function hasMediaTable(): boolean {
    try {
      return !!deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='media'").get();
    } catch {
      return false;
    }
  }

  function formatViewing(row: any, mediaMap?: Map<number, any>) {
    const mediaIds = normalizeMediaIds(row.mediaIds);
    const media = mediaIds
      .map(id => mediaMap?.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m)
      .map(m => ({
        id: m.id,
        type: m.type === 'video' ? 'video' : 'image',
        width: m.width ?? null,
        height: m.height ?? null,
        duration: m.duration ?? null,
        createdAt: m.createdAt ?? '',
      }));

    const tourVideo = typeof row.tourVideo === 'string' && VIEWING_VIDEO_RE.test(row.tourVideo) ? row.tourVideo : '';
    let tourVideoReady = false;
    let tourVideoSize = 0;
    let tourVideoVersion = 0;
    let tourPosterReady = false;
    if (tourVideo) {
      try {
        const st = fs.statSync(path.join(viewingsDir, tourVideo));
        if (st.isFile()) {
          tourVideoReady = true;
          tourVideoSize = st.size;
          tourVideoVersion = Math.floor(st.mtimeMs);
        }
      } catch {}
      const posterName = tourVideo.replace(/\.mp4$/, '.jpg');
      if (VIEWING_POSTER_RE.test(posterName)) {
        try {
          tourPosterReady = fs.statSync(path.join(viewingsDir, posterName)).isFile();
        } catch {}
      }
    }

    return {
      id: row.id as number,
      code: (row.code || '') as string,
      pgId: (row.pgId || '') as string,
      name: (row.name || '') as string,
      viewedAt: (row.viewedAt || '') as string,
      price: (row.price || '') as string,
      specs: (row.specs || '') as string,
      memo: (row.memo || '') as string,
      mediaIds,
      media,
      tourVideo,
      tourVideoReady,
      tourVideoSize,
      tourVideoVersion,
      tourPosterReady,
      tourChapters: normalizeChapters(row.tourChapters),
      tourSummary: (row.tourSummary || '') as string,
      sortOrder: Number(row.sortOrder) || 0,
      updatedByName: row.updatedBy != null ? formatShortName(row.updatedByName ?? null, row.updatedBy) : null,
      updatedAt: (row.updatedAt || '') as string,
    };
  }

  function loadViewingById(id: number) {
    const row = deps.db.prepare(`
      SELECT v.*, u.name AS updatedByName
      FROM housing_viewings v
      LEFT JOIN users u ON u.id = v.updatedBy
      WHERE v.id = ?
    `).get(id) as any;
    if (!row) return null;
    const ids = normalizeMediaIds(row.mediaIds);
    const mediaMap = new Map<number, any>();
    if (ids.length > 0 && hasMediaTable()) {
      const mRows = deps.db.prepare(
        `SELECT id, type, width, height, duration, createdAt FROM media WHERE id IN (${ids.map(() => '?').join(',')})`,
      ).all(...ids) as any[];
      for (const m of mRows) mediaMap.set(m.id, m);
    }
    return formatViewing(row, mediaMap);
  }

  // 두 사람(server/admins.ts)이 아니면 존재 자체를 숨긴다.
  const requireHousing: PreHandler = (request, reply, done) => {
    const userId = (request as any).user?.userId;
    if (!isAdminUserId(userId)) {
      console.warn(`[Housing] 404 user=${userId ?? 'unknown'} ${request.method} ${request.url.split('?')[0]}`);
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    done();
  };
  const guard = { preHandler: [deps.authenticate, requireHousing] };
  const me = (request: FastifyRequest): number => (request as any).user.userId;

  app.get('/api/housing/listings', guard, async (_request, reply) => {
    let snap: ReturnType<typeof store.current>;
    try {
      snap = store.current();
    } catch {
      return reply.code(503).send({ error: '매물 자료를 읽지 못했어요' });
    }
    const allPicks = store.picks();
    if (!snap) {
      return { available: false, updatedAt: null, rankings: [], listings: [], picks: allPicks, gone: [] };
    }
    return { ...snap.data, available: true, picks: allPicks, gone: store.gone(snap, allPicks) };
  });

  app.get('/api/housing/photos/:file', guard, async (request, reply) => {
    const { file } = request.params as { file: string };
    const full = store.photoPath(file);
    if (!full) return reply.code(404).send({ error: 'Not found' });
    // 주소에 ?v=<updatedAt>이 붙어 자료가 바뀌면 주소도 바뀐다 → 본인 기기에 1년 캐시
    reply.headers({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' });
    return reply.send(fs.createReadStream(full));
  });

  app.put('/api/housing/listings/:id/star', guard, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidListingId(id)) return reply.code(404).send({ error: 'Not found' });
    const on = (request.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'on은 true/false여야 해요' });
    if (on && !store.isKnown(id)) return reply.code(404).send({ error: 'Not found' });
    store.setStar(id, me(request), on);
    console.log(`[Housing] 별 ${on ? '켬' : '끔'} listing=${id} user=${me(request)}`);
    return { pick: store.pickFor(id) };
  });

  app.put('/api/housing/listings/:id/memo', guard, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidListingId(id)) return reply.code(404).send({ error: 'Not found' });
    const raw = (request.body as { text?: unknown } | undefined)?.text;
    if (typeof raw !== 'string') return reply.code(400).send({ error: '메모 글이 없어요' });
    const text = raw.trim();
    if (Array.from(text).length > MEMO_MAX) return reply.code(400).send({ error: `메모는 ${MEMO_MAX}자까지 쓸 수 있어요` });
    if (text && !store.isKnown(id)) return reply.code(404).send({ error: 'Not found' });
    const saved = store.setMemo(id, me(request), text);
    console.log(`[Housing] 메모 ${saved ? `저장 len=${Array.from(text).length}` : '삭제'} listing=${id} user=${me(request)}`);
    return { pick: store.pickFor(id) };
  });

  // ── 뷰잉기록 ─────────────────────────────────────────────────
  app.get('/api/housing/viewings', guard, async () => {
    const rows = deps.db.prepare(`
      SELECT v.*, u.name AS updatedByName
      FROM housing_viewings v
      LEFT JOIN users u ON u.id = v.updatedBy
      ORDER BY substr(v.viewedAt, 1, 10) DESC, v.sortOrder ASC, v.viewedAt ASC, v.id ASC
    `).all() as any[];

    const allIds = new Set<number>();
    for (const r of rows) {
      for (const mid of normalizeMediaIds(r.mediaIds)) allIds.add(mid);
    }
    const mediaMap = new Map<number, any>();
    if (allIds.size > 0 && hasMediaTable()) {
      const arr = [...allIds];
      const mRows = deps.db.prepare(
        `SELECT id, type, width, height, duration, createdAt FROM media WHERE id IN (${arr.map(() => '?').join(',')})`,
      ).all(...arr) as any[];
      for (const m of mRows) mediaMap.set(m.id, m);
    }
    return { viewings: rows.map(r => formatViewing(r, mediaMap)) };
  });

  app.post('/api/housing/viewings', guard, async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const viewedAt = typeof body.viewedAt === 'string' ? body.viewedAt.trim() : '';
    if (!name || name.length > 120) return reply.code(400).send({ error: '매물 이름을 입력해 주세요' });
    if (!viewedAt || viewedAt.length > 32) return reply.code(400).send({ error: '뷰잉 일시를 입력해 주세요' });

    const code = typeof body.code === 'string' ? body.code.trim().slice(0, 32) : '';
    const pgId = typeof body.pgId === 'string' ? body.pgId.trim().slice(0, 32) : '';
    const price = typeof body.price === 'string' ? body.price.trim().slice(0, 80) : '';
    const specs = typeof body.specs === 'string' ? body.specs.trim().slice(0, 300) : '';
    const memo = typeof body.memo === 'string' ? body.memo.trim().slice(0, VIEWING_MEMO_MAX) : '';
    const mediaIds = normalizeMediaIds(body.mediaIds);
    const tourVideo = typeof body.tourVideo === 'string' && VIEWING_VIDEO_RE.test(body.tourVideo.trim()) ? body.tourVideo.trim() : '';
    const tourChapters = normalizeChapters(body.tourChapters);
    const tourSummary = typeof body.tourSummary === 'string' ? body.tourSummary.trim().slice(0, 200) : '';
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Math.round(Number(body.sortOrder)) : 0;

    const info = deps.db.prepare(`
      INSERT INTO housing_viewings
        (code, pgId, name, viewedAt, price, specs, memo, mediaIds, tourVideo, tourChapters, tourSummary, sortOrder, updatedBy, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+9 hours'), datetime('now', '+9 hours'))
    `).run(
      code, pgId, name, viewedAt, price, specs, memo,
      JSON.stringify(mediaIds), tourVideo, JSON.stringify(tourChapters), tourSummary, sortOrder, me(request),
    );
    const id = Number(info.lastInsertRowid);
    console.log(`[Housing] 뷰잉 추가 id=${id} user=${me(request)} media=${mediaIds.length}`);
    return reply.code(201).send({ id, viewing: loadViewingById(id) });
  });

  app.patch('/api/housing/viewings/:id', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const existing = deps.db.prepare('SELECT id FROM housing_viewings WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as Record<string, unknown>;
    const sets: string[] = [];
    const vals: unknown[] = [];

    if ('name' in body) {
      const v = typeof body.name === 'string' ? body.name.trim() : '';
      if (!v || v.length > 120) return reply.code(400).send({ error: '매물 이름이 올바르지 않아요' });
      sets.push('name = ?'); vals.push(v);
    }
    if ('code' in body) {
      sets.push('code = ?'); vals.push(typeof body.code === 'string' ? body.code.trim().slice(0, 32) : '');
    }
    if ('pgId' in body) {
      sets.push('pgId = ?'); vals.push(typeof body.pgId === 'string' ? body.pgId.trim().slice(0, 32) : '');
    }
    if ('viewedAt' in body) {
      const v = typeof body.viewedAt === 'string' ? body.viewedAt.trim() : '';
      if (!v || v.length > 32) return reply.code(400).send({ error: '뷰잉 일시가 올바르지 않아요' });
      sets.push('viewedAt = ?'); vals.push(v);
    }
    if ('price' in body) {
      sets.push('price = ?'); vals.push(typeof body.price === 'string' ? body.price.trim().slice(0, 80) : '');
    }
    if ('specs' in body) {
      sets.push('specs = ?'); vals.push(typeof body.specs === 'string' ? body.specs.trim().slice(0, 300) : '');
    }
    if ('memo' in body) {
      const v = typeof body.memo === 'string' ? body.memo.trim() : '';
      if (Array.from(v).length > VIEWING_MEMO_MAX) return reply.code(400).send({ error: `메모는 ${VIEWING_MEMO_MAX}자까지 쓸 수 있어요` });
      sets.push('memo = ?'); vals.push(v);
    }
    if ('mediaIds' in body) {
      sets.push('mediaIds = ?'); vals.push(JSON.stringify(normalizeMediaIds(body.mediaIds)));
    }
    if ('tourVideo' in body) {
      const raw = typeof body.tourVideo === 'string' ? body.tourVideo.trim() : '';
      if (raw && !VIEWING_VIDEO_RE.test(raw)) return reply.code(400).send({ error: '영상 파일명이 올바르지 않아요' });
      sets.push('tourVideo = ?'); vals.push(raw);
    }
    if ('tourChapters' in body) {
      sets.push('tourChapters = ?'); vals.push(JSON.stringify(normalizeChapters(body.tourChapters)));
    }
    if ('tourSummary' in body) {
      sets.push('tourSummary = ?'); vals.push(typeof body.tourSummary === 'string' ? body.tourSummary.trim().slice(0, 200) : '');
    }
    if ('sortOrder' in body && Number.isFinite(Number(body.sortOrder))) {
      sets.push('sortOrder = ?'); vals.push(Math.round(Number(body.sortOrder)));
    }

    if (sets.length === 0) return reply.code(400).send({ error: '바꿀 내용이 없어요' });
    sets.push('updatedBy = ?', "updatedAt = datetime('now', '+9 hours')");
    vals.push(me(request), id);
    deps.db.prepare(`UPDATE housing_viewings SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    console.log(`[Housing] 뷰잉 수정 id=${id} user=${me(request)}`);
    return { viewing: loadViewingById(id) };
  });

  app.put('/api/housing/viewings/:id/memo', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const existing = deps.db.prepare('SELECT id FROM housing_viewings WHERE id = ?').get(id);
    if (!existing) return reply.code(404).send({ error: 'Not found' });
    const raw = (request.body as { text?: unknown } | undefined)?.text;
    if (typeof raw !== 'string') return reply.code(400).send({ error: '메모 글이 없어요' });
    const text = raw.trim();
    if (Array.from(text).length > VIEWING_MEMO_MAX) {
      return reply.code(400).send({ error: `메모는 ${VIEWING_MEMO_MAX}자까지 쓸 수 있어요` });
    }
    deps.db.prepare("UPDATE housing_viewings SET memo = ?, updatedBy = ?, updatedAt = datetime('now', '+9 hours') WHERE id = ?")
      .run(text, me(request), id);
    console.log(`[Housing] 뷰잉 메모 저장 id=${id} len=${Array.from(text).length} user=${me(request)}`);
    return { viewing: loadViewingById(id) };
  });

  app.delete('/api/housing/viewings/:id', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const info = deps.db.prepare('DELETE FROM housing_viewings WHERE id = ?').run(id);
    if (info.changes === 0) return reply.code(404).send({ error: 'Not found' });
    console.log(`[Housing] 뷰잉 삭제 id=${id} user=${me(request)}`);
    return { ok: true };
  });

  app.get('/api/housing/viewings/:id/video', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const row = deps.db.prepare('SELECT tourVideo FROM housing_viewings WHERE id = ?').get(id) as { tourVideo?: string } | undefined;
    const file = row?.tourVideo || '';
    if (!VIEWING_VIDEO_RE.test(file)) return reply.code(404).send({ error: 'Not found' });
    return streamFileWithRange(request, reply, path.join(viewingsDir, file), 'video/mp4', 'private, max-age=86400');
  });

  app.get('/api/housing/viewings/:id/poster', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(404).send({ error: 'Not found' });
    const row = deps.db.prepare('SELECT tourVideo FROM housing_viewings WHERE id = ?').get(id) as { tourVideo?: string } | undefined;
    const file = row?.tourVideo || '';
    if (!VIEWING_VIDEO_RE.test(file)) return reply.code(404).send({ error: 'Not found' });
    const posterName = file.replace(/\.mp4$/, '.jpg');
    if (!VIEWING_POSTER_RE.test(posterName)) return reply.code(404).send({ error: 'Not found' });
    const full = path.join(viewingsDir, posterName);
    try {
      if (!fs.statSync(full).isFile()) return reply.code(404).send({ error: 'Not found' });
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
    reply.headers({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return reply.send(fs.createReadStream(full));
  });

  function resolveViewingMediaFile(viewingId: number, mediaId: number) {
    if (!Number.isInteger(viewingId) || viewingId <= 0 || !Number.isInteger(mediaId) || mediaId <= 0) return null;
    const row = deps.db.prepare('SELECT mediaIds FROM housing_viewings WHERE id = ?').get(viewingId) as { mediaIds?: string } | undefined;
    if (!row) return null;
    if (!normalizeMediaIds(row.mediaIds).includes(mediaId)) return null;
    if (!hasMediaTable()) return null;
    const m = deps.db.prepare('SELECT id, filename, mimeType, type FROM media WHERE id = ?').get(mediaId) as {
      id: number; filename: string; mimeType: string; type: string;
    } | undefined;
    if (!m || !m.filename || m.filename.includes('/') || m.filename.includes('\\') || m.filename.includes('..')) return null;
    return m;
  }

  app.get('/api/housing/viewings/:id/media/:mediaId/thumb', guard, async (request, reply) => {
    const p = request.params as { id: string; mediaId: string };
    const m = resolveViewingMediaFile(Number(p.id), Number(p.mediaId));
    if (!m) return reply.code(404).send({ error: 'Not found' });
    const deriv = path.join(dataDir, 'derivatives', `${m.filename}.640.webp`);
    const thumb = path.join(dataDir, 'thumbnails', `${m.filename}.webp`);
    const chosen = fs.existsSync(deriv) ? deriv : (fs.existsSync(thumb) ? thumb : null);
    if (!chosen) return reply.code(404).send({ error: 'Not found' });
    reply.headers({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' });
    return reply.send(fs.createReadStream(chosen));
  });

  app.get('/api/housing/viewings/:id/media/:mediaId/file', guard, async (request, reply) => {
    const p = request.params as { id: string; mediaId: string };
    const m = resolveViewingMediaFile(Number(p.id), Number(p.mediaId));
    if (!m) return reply.code(404).send({ error: 'Not found' });
    const orig = path.join(dataDir, 'originals', m.filename);
    const mime = m.mimeType || (m.type === 'video' ? 'video/mp4' : 'image/jpeg');
    return streamFileWithRange(request, reply, orig, mime, 'private, max-age=31536000, immutable');
  });
}
