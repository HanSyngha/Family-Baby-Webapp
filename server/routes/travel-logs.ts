import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { isAdminUserId } from '../admins.js';
import { getTravelLog, travelItemsWhere } from '../travel-logs.js';
import { resolveAutoName } from '../geo-places.js';
import { clearTimelineCache } from './timeline.js';
import { clearStoryRouteCache } from './story-route.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function registerTravelLogRoutes(app: FastifyInstance) {
  const auth = { preHandler: [authenticate] };

  // 여행 하나: 이름·기간 + 날마다 장수와 다닌 곳. 사진은 /api/media?trip=<id>로 나눠 받는다.
  app.get('/api/travel-logs/:id', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    const log = getTravelLog(Number((request.params as { id: string }).id), me);
    if (!log) return reply.code(404).send({ error: 'Not found' });
    const where = travelItemsWhere(log);
    const days = db.prepare(`SELECT substr(m.createdAt, 1, 10) AS date, COUNT(*) AS count FROM media m WHERE ${where} GROUP BY 1 ORDER BY 1`).all() as { date: string; count: number }[];
    // 날마다 다닌 곳: 붙은 이름, 없으면 좌표의 자동 지명(오프라인)
    const spots = db.prepare(
      `SELECT substr(m.createdAt, 1, 10) AS date, p.label, p.lat, p.lng, COUNT(*) AS c FROM media m JOIN media_places p ON p.mediaId = m.id
       WHERE ${where} GROUP BY 1, 2, round(p.lat, 2), round(p.lng, 2)`,
    ).all() as { date: string; label: string | null; lat: number | null; lng: number | null; c: number }[];
    const byDay = new Map<string, Map<string, number>>();
    for (const s of spots) {
      const name = s.label || (s.lat != null && s.lng != null ? resolveAutoName(s.lat, s.lng) : null);
      if (!name) continue;
      const m = byDay.get(s.date) ?? new Map<string, number>();
      m.set(name, (m.get(name) ?? 0) + s.c);
      byDay.set(s.date, m);
    }
    const cover = (db.prepare(`SELECT m.id, m.filename AS v FROM media m WHERE ${where} ORDER BY (m.id = ?) DESC, (m.type = 'image') DESC, m.createdAt LIMIT 1`).get(log.coverMediaId ?? 0) as { id: number; v: string } | undefined) ?? null;
    return {
      id: log.id, scope: log.scope, title: log.title, place: log.place, startDate: log.startDate, endDate: log.endDate, cover,
      total: days.reduce((a, d) => a + d.count, 0),
      days: days.map(d => ({ ...d, places: [...(byDay.get(d.date) ?? [])].sort((x, y) => y[1] - x[1]).slice(0, 4).map(x => x[0]) })),
    };
  });

  // 만들기·고치기. mediaIds를 주면 사진 묶음을 통째로 바꾼다. 볼 수 없는 사진은 들어가지 않는다.
  const save = async (request: any, reply: any) => {
    const me = request.user.userId as number;
    if (!isAdminUserId(me)) return reply.code(404).send({ error: 'Not found' });
    const id = request.params?.id ? Number(request.params.id) : null;
    const old = id ? getTravelLog(id, me) : null;
    if (id && !old) return reply.code(404).send({ error: 'Not found' });
    const b = (request.body || {}) as { scope?: string; title?: string; place?: string; startDate?: string; endDate?: string; coverMediaId?: number | null; mediaIds?: number[] };
    const scope = old?.scope ?? (b.scope === 'private' ? 'private' : 'shared');
    const title = String(b.title ?? old?.title ?? '').trim().slice(0, 60);
    const place = String(b.place ?? old?.place ?? '').trim().slice(0, 80);
    const startDate = b.startDate ?? old?.startDate ?? '';
    const endDate = b.endDate ?? old?.endDate ?? startDate;
    const cover = b.coverMediaId === undefined ? old?.coverMediaId ?? null : b.coverMediaId;
    if (!title || !DATE_RE.test(startDate) || !DATE_RE.test(endDate) || endDate < startDate) return reply.code(400).send({ error: '여행 이름과 기간을 확인해 주세요' });

    const result = db.transaction(() => {
      let logId = id;
      if (logId) db.prepare("UPDATE travel_logs SET title = ?, place = ?, startDate = ?, endDate = ?, coverMediaId = ?, updatedAt = datetime('now', '+9 hours') WHERE id = ?").run(title, place, startDate, endDate, cover, logId);
      else logId = Number(db.prepare('INSERT INTO travel_logs (scope, ownerId, title, place, startDate, endDate, coverMediaId, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(scope, scope === 'private' ? me : null, title, place, startDate, endDate, cover, me).lastInsertRowid);
      let items: number | null = null;
      if (Array.isArray(b.mediaIds)) {
        db.prepare('DELETE FROM travel_log_items WHERE logId = ?').run(logId);
        const ins = db.prepare(`INSERT OR IGNORE INTO travel_log_items (logId, mediaId) SELECT ?, id FROM media WHERE id = ? AND ${scope === 'shared' ? "visibility = 'shared'" : 'uploaderId = ?'}`);
        items = 0;
        for (const mid of b.mediaIds) items += (scope === 'shared' ? ins.run(logId, mid) : ins.run(logId, mid, me)).changes;
      }
      return { id: logId, items };
    })();
    clearTimelineCache();
    clearStoryRouteCache();
    return { ok: true, ...result };
  };
  app.post('/api/travel-logs', auth, save);
  app.put('/api/travel-logs/:id', auth, save);

  // 여행 기록만 지운다(사진은 그대로).
  app.delete('/api/travel-logs/:id', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    const log = getTravelLog(Number((request.params as { id: string }).id), me);
    if (!log || !isAdminUserId(me)) return reply.code(404).send({ error: 'Not found' });
    db.transaction(() => {
      db.prepare('DELETE FROM travel_log_modes WHERE logId = ?').run(log.id);
      db.prepare('DELETE FROM travel_log_items WHERE logId = ?').run(log.id);
      db.prepare('DELETE FROM travel_logs WHERE id = ?').run(log.id);
    })();
    clearTimelineCache();
    clearStoryRouteCache();
    return { ok: true };
  });
}
