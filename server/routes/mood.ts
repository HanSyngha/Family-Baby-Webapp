import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authenticate } from '../auth.js';
import { ADMIN_USER_IDS } from '../admins.js';
import db from '../db.js';
import { resolveAutoName } from '../geo-places.js';

/**
 * 땅콩 기분 (승하·하람 공용 — 그 외 계정은 모든 /api/mood/* 거절).
 * 잠금화면·웹에서 고른 5단계 땅콩 기분 + 시각 + 위치(오프라인 지명 변환).
 * 로그([Mood])에는 id·user·mood·hasPlace만 남기고 좌표나 메모 내용은 찍지 않는다.
 */

export const MOOD_USER_IDS: readonly number[] = ADMIN_USER_IDS;

export const MOOD_META = [
  { key: 'kingkong', label: '킹콩', level: 1 },
  { key: 'pout', label: '뾰루퉁콩', level: 2 },
  { key: 'gloomy', label: '시무룩콩', level: 3 },
  { key: 'happy', label: '땅콩', level: 4 },
  { key: 'excited', label: '싱싱난콩', level: 5 },
] as const;

export type MoodKey = (typeof MOOD_META)[number]['key'];
const VALID_MOODS = new Set<string>(MOOD_META.map((m) => m.key));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RECORDED_AT_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/;

export function canUseMood(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && MOOD_USER_IDS.includes(userId);
}

function requireMood(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (!canUseMood(userId)) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

const guard = { preHandler: [authenticate, requireMood] };

function nowSgtSql(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

function todaySgt(): string {
  return nowSgtSql().slice(0, 10);
}

function sevenDaysAgoSgt(): string {
  return new Date(Date.now() + 8 * 3600_000 - 6 * 86400_000).toISOString().slice(0, 10);
}

export function registerMoodRoutes(app: FastifyInstance) {
  app.get('/api/mood/summary', guard, async () => {
    const today = todaySgt();
    const since = sevenDaysAgoSgt();
    const todayCount = (
      db.prepare("SELECT COUNT(*) AS c FROM mood_logs WHERE substr(recordedAt, 1, 10) = ?").get(today) as { c: number }
    ).c;
    const latest = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      ORDER BY m.recordedAt DESC, m.id DESC
      LIMIT 1
    `).get() as any;
    const rows = db.prepare(`
      SELECT mood, COUNT(*) AS count
      FROM mood_logs
      WHERE substr(recordedAt, 1, 10) >= ?
      GROUP BY mood
    `).all(since) as { mood: MoodKey; count: number }[];

    const counts: Record<MoodKey, number> = {
      kingkong: 0,
      pout: 0,
      gloomy: 0,
      happy: 0,
      excited: 0,
    };
    for (const r of rows) {
      if (VALID_MOODS.has(r.mood)) counts[r.mood] = r.count;
    }
    return {
      todayCount,
      latest: latest || null,
      recentCounts: counts,
    };
  });

  app.get('/api/mood/logs', guard, async (request, reply) => {
    const { date = '', limit = '100' } = (request.query || {}) as { date?: string; limit?: string };
    const maxRows = Math.max(1, Math.min(300, parseInt(String(limit), 10) || 100));

    if (date) {
      if (!DATE_RE.test(date)) {
        return reply.code(400).send({ error: 'Invalid date' });
      }
      const logs = db.prepare(`
        SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
        FROM mood_logs m
        LEFT JOIN users u ON u.id = m.userId
        WHERE substr(m.recordedAt, 1, 10) = ?
        ORDER BY m.recordedAt ASC, m.id ASC
        LIMIT ?
      `).all(date, maxRows);
      return { logs };
    }

    const logs = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      ORDER BY m.recordedAt DESC, m.id DESC
      LIMIT ?
    `).all(maxRows);
    return { logs };
  });

  app.post('/api/mood/logs', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    const body = (request.body || {}) as {
      mood?: string;
      recordedAt?: string;
      lat?: number | string | null;
      lng?: number | string | null;
      placeName?: string | null;
      memo?: string;
    };

    const mood = String(body.mood || '').trim();
    if (!VALID_MOODS.has(mood)) {
      return reply.code(400).send({ error: '올바른 기분 값이 아니에요.' });
    }

    let recordedAt = nowSgtSql();
    const rawRec = String(body.recordedAt || '').trim();
    if (rawRec && RECORDED_AT_RE.test(rawRec)) {
      recordedAt = rawRec.replace('T', ' ').slice(0, 19);
      if (recordedAt.length === 16) recordedAt += ':00';
    }

    let lat: number | null = null;
    let lng: number | null = null;
    if (body.lat !== undefined && body.lat !== null && body.lat !== '') {
      const n = Number(body.lat);
      if (Number.isFinite(n) && n >= -90 && n <= 90) lat = n;
    }
    if (body.lng !== undefined && body.lng !== null && body.lng !== '') {
      const n = Number(body.lng);
      if (Number.isFinite(n) && n >= -180 && n <= 180) lng = n;
    }

    let placeName: string | null = typeof body.placeName === 'string' && body.placeName.trim()
      ? body.placeName.trim().slice(0, 120)
      : null;
    if (!placeName && lat !== null && lng !== null) {
      try {
        placeName = resolveAutoName(lat, lng);
      } catch {}
    }

    const memo = typeof body.memo === 'string' ? body.memo.slice(0, 500) : '';

    const r = db.prepare(`
      INSERT INTO mood_logs (userId, mood, recordedAt, lat, lng, placeName, memo)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(userId, mood, recordedAt, lat, lng, placeName, memo);

    const id = Number(r.lastInsertRowid);
    const log = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      WHERE m.id = ?
    `).get(id);
    console.log(`[Mood] created id=${id} user=${userId} mood=${mood} hasPlace=${placeName ? 1 : 0}`);
    return reply.code(201).send({ log });
  });

  app.patch('/api/mood/logs/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const cur = db.prepare('SELECT id FROM mood_logs WHERE id = ?').get(id);
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as {
      mood?: string;
      memo?: string;
      placeName?: string | null;
    };

    const sets: string[] = [];
    const params: any[] = [];
    if (body.mood !== undefined) {
      const m = String(body.mood).trim();
      if (!VALID_MOODS.has(m)) return reply.code(400).send({ error: '올바른 기분 값이 아니에요.' });
      sets.push('mood = ?');
      params.push(m);
    }
    if (body.memo !== undefined) {
      sets.push('memo = ?');
      params.push(String(body.memo).slice(0, 500));
    }
    if (body.placeName !== undefined) {
      sets.push('placeName = ?');
      params.push(body.placeName === null ? null : String(body.placeName).trim().slice(0, 120) || null);
    }
    if (sets.length === 0) return reply.code(400).send({ error: '변경할 내용이 없어요.' });

    params.push(id);
    db.prepare(`UPDATE mood_logs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    const log = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      WHERE m.id = ?
    `).get(id);
    console.log(`[Mood] updated id=${id}`);
    return { log };
  });

  app.delete('/api/mood/logs/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const res = db.prepare('DELETE FROM mood_logs WHERE id = ?').run(id);
    if (res.changes === 0) return reply.code(404).send({ error: 'Not found' });
    console.log(`[Mood] deleted id=${id}`);
    return { ok: true };
  });
}
