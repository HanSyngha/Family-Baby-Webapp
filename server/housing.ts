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
`;

export const MEMO_MAX = 500;

const PHOTO_FILE_RE = /^[A-Za-z0-9_-]+\.webp$/;
const LISTING_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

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

export function registerHousingApi(app: FastifyInstance, deps: { db: Db; dir: string; authenticate: PreHandler }) {
  const store = createHousingStore(deps.db, deps.dir);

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
}
