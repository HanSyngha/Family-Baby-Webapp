import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { isAdminUserId } from './admins.js';
import { formatShortName } from './notes-db.js';

/**
 * 3D 집 투어 (승하·하람 전용 — 다른 계정은 모든 /api/house-tour/* 가 404).
 *
 * - 3D 매물 씬 정의(properties.json)와 현장 검수 스냅샷(snaps/*.webp)은 공개 저장소에 두지 않고
 *   NAS 데이터 폴더(<dir>)에만 둔다. 파일 수정 시각이 바뀌면 재시작 없이 자동 갱신된다.
 * - 두 사람의 공유 코멘트(house_tour_comments)와 매물별 평점(house_tour_scores)은 SQLite에 저장한다.
 */

export const HOUSE_TOUR_SCHEMA = `
  CREATE TABLE IF NOT EXISTS house_tour_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId TEXT NOT NULL,
    userId INTEGER NOT NULL,
    text TEXT NOT NULL,
    roomLabel TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_ht_comments_prop ON house_tour_comments(propertyId, id DESC);

  CREATE TABLE IF NOT EXISTS house_tour_scores (
    propertyId TEXT NOT NULL,
    userId INTEGER NOT NULL,
    score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 5),
    verdict TEXT NOT NULL DEFAULT '',
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    PRIMARY KEY (propertyId, userId)
  );
`;

export const TOUR_COMMENT_MAX = 400;
export const TOUR_VERDICT_MAX = 120;

const PROP_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const SNAP_FILE_RE = /^[a-z0-9._-]+\.(webp|jpg|jpeg|png|glb)$/i;

export function isValidPropertyId(id: unknown): id is string {
  return typeof id === 'string' && PROP_ID_RE.test(id);
}

export function isValidSnapFile(file: unknown): file is string {
  return typeof file === 'string' && !file.includes('..') && SNAP_FILE_RE.test(file);
}

type Db = Database.Database;
type PreHandler = (request: FastifyRequest, reply: FastifyReply, done: () => void) => void;

interface TourFile {
  updatedAt?: string;
  tourDate?: string;
  title?: string;
  properties: Array<{ id: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface Snapshot {
  mtimeMs: number;
  size: number;
  data: TourFile;
  ids: Set<string>;
}

export interface HouseTourCommentRow {
  id: number;
  propertyId: string;
  userId: number;
  userName: string;
  text: string;
  roomLabel: string;
  createdAt: string;
}

export interface HouseTourScoreRow {
  propertyId: string;
  userId: number;
  userName: string;
  score: number;
  verdict: string;
  updatedAt: string;
}

function contentTypeFor(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith('.glb')) return 'model/gltf-binary';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

export function createHouseTourStore(db: Db, dir: string) {
  const dataPath = path.join(dir, 'properties.json');
  const snapsDir = path.join(dir, 'snaps');
  let snapshot: Snapshot | null = null;

  function current(): Snapshot | null {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(dataPath);
    } catch {
      snapshot = null;
      return null;
    }
    if (snapshot && snapshot.mtimeMs === stat.mtimeMs && snapshot.size === stat.size) {
      return snapshot;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8')) as TourFile;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.properties)) {
        throw new Error('properties 배열이 없음');
      }
      const properties = parsed.properties.filter(
        p => p && typeof p === 'object' && typeof p.id === 'string' && PROP_ID_RE.test(p.id),
      );
      const next: Snapshot = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        data: { ...parsed, properties },
        ids: new Set(properties.map(p => p.id)),
      };
      snapshot = next;
      console.log(`[HouseTour] properties.json 읽음: 매물 ${properties.length}건`);
      return next;
    } catch (e) {
      console.warn(`[HouseTour] properties.json 읽기 실패: ${e instanceof Error ? e.message : e}`);
      if (snapshot) return snapshot;
      throw e;
    }
  }

  function commentsByProperty(): Record<string, HouseTourCommentRow[]> {
    const rows = db.prepare(`
      SELECT c.id, c.propertyId, c.userId, c.text, c.roomLabel, c.createdAt, u.name
      FROM house_tour_comments c
      LEFT JOIN users u ON u.id = c.userId
      ORDER BY c.id DESC
    `).all() as Array<{
      id: number;
      propertyId: string;
      userId: number;
      text: string;
      roomLabel: string;
      createdAt: string;
      name: string | null;
    }>;
    const out: Record<string, HouseTourCommentRow[]> = {};
    for (const r of rows) {
      (out[r.propertyId] ??= []).push({
        id: r.id,
        propertyId: r.propertyId,
        userId: r.userId,
        userName: formatShortName(r.name, r.userId),
        text: r.text,
        roomLabel: r.roomLabel,
        createdAt: r.createdAt,
      });
    }
    return out;
  }

  function scoresByProperty(): Record<string, HouseTourScoreRow[]> {
    const rows = db.prepare(`
      SELECT s.propertyId, s.userId, s.score, s.verdict, s.updatedAt, u.name
      FROM house_tour_scores s
      LEFT JOIN users u ON u.id = s.userId
      ORDER BY s.propertyId, s.userId
    `).all() as Array<{
      propertyId: string;
      userId: number;
      score: number;
      verdict: string;
      updatedAt: string;
      name: string | null;
    }>;
    const out: Record<string, HouseTourScoreRow[]> = {};
    for (const r of rows) {
      (out[r.propertyId] ??= []).push({
        propertyId: r.propertyId,
        userId: r.userId,
        userName: formatShortName(r.name, r.userId),
        score: r.score,
        verdict: r.verdict,
        updatedAt: r.updatedAt,
      });
    }
    return out;
  }

  function addComment(propertyId: string, userId: number, text: string, roomLabel: string): HouseTourCommentRow {
    const info = db.prepare(`
      INSERT INTO house_tour_comments (propertyId, userId, text, roomLabel)
      VALUES (?, ?, ?, ?)
    `).run(propertyId, userId, text, roomLabel);
    const row = db.prepare(`
      SELECT c.id, c.propertyId, c.userId, c.text, c.roomLabel, c.createdAt, u.name
      FROM house_tour_comments c
      LEFT JOIN users u ON u.id = c.userId
      WHERE c.id = ?
    `).get(info.lastInsertRowid) as {
      id: number;
      propertyId: string;
      userId: number;
      text: string;
      roomLabel: string;
      createdAt: string;
      name: string | null;
    };
    return {
      id: row.id,
      propertyId: row.propertyId,
      userId: row.userId,
      userName: formatShortName(row.name, row.userId),
      text: row.text,
      roomLabel: row.roomLabel,
      createdAt: row.createdAt,
    };
  }

  function deleteComment(commentId: number): boolean {
    const info = db.prepare('DELETE FROM house_tour_comments WHERE id = ?').run(commentId);
    return info.changes > 0;
  }

  function setScore(propertyId: string, userId: number, score: number, verdict: string): HouseTourScoreRow[] {
    db.prepare(`
      INSERT INTO house_tour_scores (propertyId, userId, score, verdict, updatedAt)
      VALUES (?, ?, ?, ?, datetime('now', '+9 hours'))
      ON CONFLICT(propertyId, userId) DO UPDATE SET
        score = excluded.score,
        verdict = excluded.verdict,
        updatedAt = excluded.updatedAt
    `).run(propertyId, userId, score, verdict);
    return scoresByProperty()[propertyId] ?? [];
  }

  function snapPath(file: string): string | null {
    if (!isValidSnapFile(file)) return null;
    const full = path.join(snapsDir, file);
    try {
      return fs.statSync(full).isFile() ? full : null;
    } catch {
      return null;
    }
  }

  return { current, commentsByProperty, scoresByProperty, addComment, deleteComment, setScore, snapPath };
}

export function registerHouseTourApi(app: FastifyInstance, deps: { db: Db; dir: string; authenticate: PreHandler }) {
  const store = createHouseTourStore(deps.db, deps.dir);

  const requireAdmin: PreHandler = (request, reply, done) => {
    const userId = (request as any).user?.userId;
    if (!isAdminUserId(userId)) {
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    done();
  };

  const guard = { preHandler: [deps.authenticate, requireAdmin] };
  const me = (request: FastifyRequest): number => (request as any).user.userId;

  app.get('/api/house-tour/data', guard, async (_request, reply) => {
    let snap: ReturnType<typeof store.current>;
    try {
      snap = store.current();
    } catch {
      return reply.code(503).send({ error: '3D 투어 자료를 읽지 못했어요' });
    }
    const commentsByProperty = store.commentsByProperty();
    const scoresByProperty = store.scoresByProperty();
    if (!snap) {
      return {
        available: false,
        updatedAt: null,
        tourDate: null,
        title: '3D 집 투어',
        properties: [],
        commentsByProperty,
        scoresByProperty,
      };
    }
    return {
      ...snap.data,
      available: true,
      commentsByProperty,
      scoresByProperty,
    };
  });

  app.get('/api/house-tour/snaps/:file', guard, async (request, reply) => {
    const { file } = request.params as { file: string };
    const full = store.snapPath(file);
    if (!full) return reply.code(404).send({ error: 'Not found' });
    const isGlb = file.toLowerCase().endsWith('.glb');
    reply.headers({
      'Content-Type': contentTypeFor(file),
      'Cache-Control': isGlb ? 'private, max-age=86400' : 'private, max-age=31536000, immutable',
    });
    return reply.send(fs.createReadStream(full));
  });

  app.post('/api/house-tour/properties/:id/comments', guard, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidPropertyId(id)) return reply.code(404).send({ error: 'Not found' });
    const body = (request.body ?? {}) as { text?: unknown; roomLabel?: unknown };
    if (typeof body.text !== 'string') return reply.code(400).send({ error: '메모 내용을 입력해 주세요' });
    const text = body.text.trim();
    if (!text) return reply.code(400).send({ error: '메모 내용을 입력해 주세요' });
    if (Array.from(text).length > TOUR_COMMENT_MAX) {
      return reply.code(400).send({ error: `메모는 ${TOUR_COMMENT_MAX}자까지 쓸 수 있어요` });
    }
    const roomLabel = typeof body.roomLabel === 'string' ? body.roomLabel.trim().slice(0, 40) : '';
    const comment = store.addComment(id, me(request), text, roomLabel);
    console.log(`[HouseTour] 코멘트 추가 prop=${id} user=${me(request)} id=${comment.id}`);
    return { comment };
  });

  app.delete('/api/house-tour/comments/:commentId', guard, async (request, reply) => {
    const rawId = Number((request.params as { commentId: string }).commentId);
    if (!Number.isInteger(rawId) || rawId <= 0) return reply.code(400).send({ error: '잘못된 코멘트 번호예요' });
    const ok = store.deleteComment(rawId);
    if (!ok) return reply.code(404).send({ error: 'Not found' });
    console.log(`[HouseTour] 코멘트 삭제 id=${rawId} user=${me(request)}`);
    return { ok: true };
  });

  app.put('/api/house-tour/properties/:id/score', guard, async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isValidPropertyId(id)) return reply.code(404).send({ error: 'Not found' });
    const body = (request.body ?? {}) as { score?: unknown; verdict?: unknown };
    const score = Number(body.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return reply.code(400).send({ error: '평점은 1~5점 사이여야 해요' });
    }
    const verdict = typeof body.verdict === 'string' ? body.verdict.trim().slice(0, TOUR_VERDICT_MAX) : '';
    const scores = store.setScore(id, me(request), score, verdict);
    console.log(`[HouseTour] 평점 저장 prop=${id} user=${me(request)} score=${score}`);
    return { scores };
  });
}
