import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type Database from 'better-sqlite3';
import { ADMIN_USER_IDS, isAdminUserId } from './admins.js';
import { formatShortName } from './notes-db.js';
import { combineOrders, parseState, reconcile, type CookState } from '../src/lib/cookRank.js';

/**
 * 집밥 월드컵 — 집에서 해 먹은 요리 사진에 승하·하람이 저마다 순위를 매긴다.
 *
 * - 후보(cook_items)는 갤러리 사진을 가리키기만 한다. 순위(cook_state)는 사람마다 따로, 계산은 화면이 한다(src/lib/cookRank.ts).
 * - 상대의 개인공간 사진도 후보면 둘 다 본다 → 사진 라우트는 공개 범위가 아니라 '후보인가'로만 판정한다.
 *   그래서 후보로 넣을 때 넣는 사람이 볼 수 있는 사진인지 반드시 확인한다(남의 개인 사진을 꺼내는 길이 되지 않게).
 * - 라우트 등록은 db·인증·썸네일 응답을 주입받는다(테스트가 메모리 DB로 돌릴 수 있게).
 */

export const COOK_SCHEMA = `
  CREATE TABLE IF NOT EXISTS cook_items (
    mediaId INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
    addedBy INTEGER NOT NULL,
    addedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    removedAt TEXT,
    removedBy INTEGER
  );

  CREATE TABLE IF NOT EXISTS cook_state (
    userId INTEGER PRIMARY KEY,
    json TEXT NOT NULL,
    rev INTEGER NOT NULL,
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
  );
`;

/** 순위를 매길 사람. 요리한 사람은 나머지 관리자다 — 앱에 들어올 때 뜨는 창은 매길 사람에게만 나온다. */
export const COOK_JUDGE_USER_IDS: readonly number[] = [3];

/** 한 번에 넣을 수 있는 사진 수 */
const ADD_MAX = 500;

type Db = Database.Database;
type PreHandler = (request: FastifyRequest, reply: FastifyReply, done: () => void) => void;
export interface CookPhoto { filename: string; type: 'image' | 'video'; source: string | null }
type SendThumb = (reply: FastifyReply, media: CookPhoto, rawWidth: unknown) => Promise<unknown>;

interface CookItem { id: number; date: string; addedBy: number }
type SkipReason = 'not_found' | 'not_image' | 'already';

export function createCookStore(db: Db) {
  const liveItems = db.prepare(`
    SELECT c.mediaId AS id, substr(m.createdAt, 1, 10) AS date, c.addedBy
    FROM cook_items c JOIN media m ON m.id = c.mediaId
    WHERE c.removedAt IS NULL
    ORDER BY m.createdAt DESC, m.id DESC
  `);
  const livePhoto = db.prepare(`
    SELECT m.filename, m.type, m.source FROM cook_items c JOIN media m ON m.id = c.mediaId
    WHERE c.mediaId = ? AND c.removedAt IS NULL
  `);
  const media = db.prepare('SELECT id, type, hash, visibility, ownerId FROM media WHERE id = ?');
  // 같은 원본(해시)이 이미 후보면 다시 넣지 않는다 — 공유본과 개인공간 사본이 따로 있는 사진이 있다
  const sameLive = db.prepare(`
    SELECT 1 FROM cook_items c JOIN media m ON m.id = c.mediaId
    WHERE c.removedAt IS NULL AND (c.mediaId = @id OR m.hash = @hash)
  `);
  const insert = db.prepare(`
    INSERT INTO cook_items (mediaId, addedBy) VALUES (?, ?)
    ON CONFLICT(mediaId) DO UPDATE SET
      addedBy = excluded.addedBy, addedAt = datetime('now', '+9 hours'), removedAt = NULL, removedBy = NULL
  `);
  const stateRow = db.prepare('SELECT json, rev FROM cook_state WHERE userId = ?');

  function items(): CookItem[] {
    return liveItems.all() as CookItem[];
  }

  /** 저장된 상태를 지금 후보에 맞춰서. 지워진 후보는 여기서 빠진다. */
  function state(userId: number, live: number[]): { state: CookState | null; rev: number } {
    const row = stateRow.get(userId) as { json: string; rev: number } | undefined;
    if (!row) return { state: null, rev: 0 };
    return { state: reconcile(parseState(JSON.parse(row.json)), live), rev: row.rev };
  }

  function shortName(userId: number): string | null {
    const row = db.prepare('SELECT name FROM users WHERE id = ?').get(userId) as { name: string } | undefined;
    return row ? formatShortName(row.name, userId) : null;
  }

  function overview(userId: number) {
    const list = items();
    const live = list.map(i => i.id);
    const me = state(userId, live);
    const otherId = ADMIN_USER_IDS.find(id => id !== userId)!;
    const otherName = shortName(otherId);
    const theirs = state(otherId, live).state;
    const other = otherName ? { name: otherName, order: theirs?.order ?? [], started: theirs !== null } : null;
    const cookId = ADMIN_USER_IDS.find(id => !COOK_JUDGE_USER_IDS.includes(id));
    return {
      items: list, me, other, combined: combineOrders(me.state?.order ?? [], other?.order ?? []),
      judge: COOK_JUDGE_USER_IDS.includes(userId),
      cook: (cookId && shortName(cookId)) || '',
    };
  }

  /** 저장했으면 새 rev, 그사이 다른 기기에서 저장했으면 null. */
  function saveState(userId: number, rev: number, next: CookState | null): number | null {
    const json = JSON.stringify(reconcile(next, items().map(i => i.id)));
    const changed = rev === 0
      ? db.prepare('INSERT OR IGNORE INTO cook_state (userId, json, rev) VALUES (?, ?, 1)').run(userId, json).changes
      : db.prepare(`UPDATE cook_state SET json = ?, rev = rev + 1, updatedAt = datetime('now', '+9 hours') WHERE userId = ? AND rev = ?`)
        .run(json, userId, rev).changes;
    return changed > 0 ? rev + 1 : null;
  }

  const addItems = db.transaction((userId: number, mediaIds: number[]) => {
    let added = 0;
    const skipped: { id: number; reason: SkipReason }[] = [];
    for (const id of new Set(mediaIds)) {
      const m = media.get(id) as { id: number; type: string; hash: string | null; visibility: string; ownerId: number | null } | undefined;
      // 남의 개인 사진은 없는 것과 똑같이 답한다
      if (!m || (m.visibility === 'private' && m.ownerId !== userId)) skipped.push({ id, reason: 'not_found' });
      else if (m.type !== 'image') skipped.push({ id, reason: 'not_image' });
      else if (sameLive.get({ id, hash: m.hash })) skipped.push({ id, reason: 'already' });
      else { insert.run(id, userId); added++; }
    }
    return { added, skipped };
  });

  function removeItem(userId: number, id: number): boolean {
    return db.prepare(`UPDATE cook_items SET removedAt = datetime('now', '+9 hours'), removedBy = ? WHERE mediaId = ? AND removedAt IS NULL`)
      .run(userId, id).changes > 0;
  }

  function photo(id: number): CookPhoto | undefined {
    return livePhoto.get(id) as CookPhoto | undefined;
  }

  return { items, state, overview, saveState, addItems, removeItem, photo };
}

const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;

export function registerCookingApi(app: FastifyInstance, deps: { db: Db; authenticate: PreHandler; sendThumb: SendThumb }) {
  const store = createCookStore(deps.db);

  // 두 사람(server/admins.ts)이 아니면 존재 자체를 숨긴다.
  const requireCooking: PreHandler = (request, reply, done) => {
    const userId = (request as any).user?.userId;
    if (!isAdminUserId(userId)) {
      console.warn(`[Cooking] 404 user=${userId ?? 'unknown'} ${request.method} ${request.url.split('?')[0]}`);
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    done();
  };
  const guard = { preHandler: [deps.authenticate, requireCooking] };
  const me = (request: FastifyRequest): number => (request as any).user.userId;

  app.get('/api/cooking', guard, async request => store.overview(me(request)));

  app.put('/api/cooking/state', guard, async (request, reply) => {
    const { rev, state: raw } = (request.body ?? {}) as { rev?: unknown; state?: unknown };
    const state = raw === null ? null : parseState(raw);
    if (!Number.isInteger(rev) || (rev as number) < 0 || (raw !== null && !state)) {
      return reply.code(400).send({ error: '순위 자료가 올바르지 않아요' });
    }
    const saved = store.saveState(me(request), rev as number, state);
    if (saved === null) {
      const now = store.state(me(request), store.items().map(i => i.id));
      console.log(`[Cooking] 저장 겹침 user=${me(request)} rev=${rev} now=${now.rev}`);
      return reply.code(409).send({ error: '다른 기기에서 먼저 저장했어요', ...now });
    }
    return { rev: saved };
  });

  app.post('/api/cooking/items', guard, async (request, reply) => {
    const ids = (request.body as { mediaIds?: unknown } | undefined)?.mediaIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > ADD_MAX || !ids.every(isId)) {
      return reply.code(400).send({ error: `사진을 1~${ADD_MAX}장 골라 주세요` });
    }
    const result = store.addItems(me(request), ids);
    console.log(`[Cooking] 후보 추가 user=${me(request)} added=${result.added} skipped=${result.skipped.length}`);
    return result;
  });

  app.delete('/api/cooking/items/:id', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!isId(id) || !store.removeItem(me(request), id)) return reply.code(404).send({ error: 'Not found' });
    console.log(`[Cooking] 후보에서 뺌 user=${me(request)} media=${id}`);
    return { ok: true };
  });

  app.get('/api/cooking/photo/:id', guard, async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const photo = isId(id) ? store.photo(id) : undefined;
    if (!photo) return reply.code(404).send({ error: 'Not found' });
    return deps.sendThumb(reply, photo, (request.query as { w?: string }).w);
  });
}
