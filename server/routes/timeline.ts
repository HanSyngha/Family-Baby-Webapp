import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { getNotesDb, isNotesAdminFamilyId } from '../notes-db.js';
import { isAdminUserId } from '../admins.js';
import { travelItemsWhere, type TravelLog } from '../travel-logs.js';

// 타임라인: 처음부터 지금까지를 해·달로 훑고, 큰 일(사건 기록·하루 이야기·사진이 유난히 많은 날)을 짚어 준다.
// ?scope=shared(기본, 가족 공유공간) | private(내가 올린 전부). 가족앱 전용.

const BUSY_MIN = 12;          // 이만큼은 찍어야 '많이 찍은 날' 후보
const PICKS_PER_MONTH = 4;    // 한 달에 짚는 날 수(사건 기록은 따로, 전부 보인다)
const CACHE_MS = 5 * 60 * 1000;

type Item = {
  date: string; endDate?: string; kind: 'milestone' | 'trip' | 'event' | 'story' | 'busy'; tripId?: number; place?: string; title: string | null;
  count: number; scope: 'shared' | 'private'; cover: { id: number; v: string } | null;
};
type Month = { ym: string; total: number; scope: 'shared' | 'private'; items: Item[] };
type Year = { year: string; total: number; months: Month[] };

const cache = new Map<string, { at: number; data: { years: Year[]; total: number; first: string | null } }>();

export const clearTimelineCache = () => cache.clear();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function registerTimelineRoutes(app: FastifyInstance) {
  // 가족 기념일(처음 만난 날 met · 결혼한 날 wedding). 날짜는 자료라서 코드가 아니라 여기에 둔다.
  db.exec('CREATE TABLE IF NOT EXISTS family_milestones (key TEXT PRIMARY KEY, date TEXT NOT NULL, updatedBy INTEGER, updatedAt TEXT)');
  const milestones = () => {
    const rows = db.prepare('SELECT key, date FROM family_milestones').all() as { key: string; date: string }[];
    const get = (k: string) => rows.find(r => r.key === k)?.date ?? null;
    return { met: get('met'), wedding: get('wedding') };
  };

  app.get('/api/milestones', { preHandler: [authenticate] }, async () => milestones());

  // { met?: 'YYYY-MM-DD' | null, wedding?: ... } — null이면 지운다. 관리자만.
  app.put('/api/milestones', { preHandler: [authenticate] }, async (request, reply) => {
    const me = (request as any).user.userId as number;
    if (!isAdminUserId(me)) return reply.code(404).send({ error: 'Not found' });
    const body = (request.body || {}) as Record<string, unknown>;
    for (const key of ['met', 'wedding']) {
      if (!(key in body)) continue;
      const v = body[key];
      if (v === null) { db.prepare('DELETE FROM family_milestones WHERE key = ?').run(key); continue; }
      if (typeof v !== 'string' || !DATE_RE.test(v)) return reply.code(400).send({ error: 'Invalid date' });
      db.prepare("INSERT INTO family_milestones (key, date, updatedBy, updatedAt) VALUES (?, ?, ?, datetime('now', '+9 hours')) ON CONFLICT(key) DO UPDATE SET date = excluded.date, updatedBy = excluded.updatedBy, updatedAt = excluded.updatedAt").run(key, v, me);
    }
    cache.clear();
    return milestones();
  });


  app.get('/api/timeline', { preHandler: [authenticate] }, async (request) => {
    const me = (request as any).user.userId as number;
    // 공간별로 따로: shared = 가족 공유공간(둘이 만난 뒤의 이야기), private = 내 개인공간(내가 올린 전부)
    const scope = (request.query as any)?.scope === 'private' ? 'private' : 'shared';
    const VISIBLE = scope === 'private' ? `m.uploaderId = @me` : `m.visibility = 'shared'`;
    const cacheKey = `${me}:${scope}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

    // 날짜별 장수. 같은 원본(공유본 + 백업본)은 한 번만 센다.
    const days = db.prepare(
      `SELECT substr(m.createdAt, 1, 10) AS d, COUNT(DISTINCT COALESCE(m.hash, 'id:' || m.id)) AS n,
              SUM(m.visibility = 'shared') AS s
       FROM media m WHERE ${VISIBLE} AND m.createdAt >= '1990' GROUP BY d ORDER BY d DESC`,
    ).all({ me }) as { d: string; n: number; s: number }[];
    const dayMap = new Map(days.map(r => [r.d, r]));

    // INDEXED BY: 그냥 두면 SQLite가 '공유 OR 내가 올린'을 먼저 훑어(수만 행) 하루치 조회가 25ms씩 걸린다(실측) → 날짜 색인을 타게 한다.
    const coverStmt = db.prepare(
      `SELECT m.id, m.filename FROM media m INDEXED BY idx_media_created
       WHERE m.createdAt >= @from AND m.createdAt < @to AND ${VISIBLE}
       ORDER BY (m.type = 'image') DESC, (m.visibility = 'shared') DESC, m.createdAt LIMIT 1 OFFSET @skip`,
    );
    const cover = (date: string, endDate?: string) => {
      const n = dayMap.get(date)?.n ?? 0;
      const row = (coverStmt.get({ from: `${date} 00:00:00`, to: `${endDate ?? date} 99`, me, skip: endDate ? 0 : Math.floor(Math.min(n, 40) / 3) })
        ?? coverStmt.get({ from: `${date} 00:00:00`, to: `${endDate ?? date} 99`, me, skip: 0 })) as { id: number; filename: string } | undefined;
      return row ? { id: row.id, v: row.filename } : null;
    };
    const placeStmt = db.prepare(
      `SELECT p.label, COUNT(*) AS c FROM media m INDEXED BY idx_media_created JOIN media_places p ON p.mediaId = m.id
       WHERE m.createdAt >= @from AND m.createdAt < @to AND ${VISIBLE} AND p.label IS NOT NULL AND p.label != ''
       GROUP BY p.label ORDER BY c DESC LIMIT 1`,
    );
    const scopeOf = (_date: string): 'shared' | 'private' => scope;

    const byMonth = new Map<string, Item[]>();
    const push = (it: Item) => { const ym = it.date.slice(0, 7); byMonth.set(ym, [...(byMonth.get(ym) || []), it]); };
    const taken = new Set<string>();

    // ⓪ 기념일(공유 타임라인에만): 처음 만난 날 · 결혼한 날 · 설이가 태어난 날 — 사진이 없어도 자리를 잡아 둔다
    const marks: { date: string; title: string }[] = [];
    if (scope === 'shared') {
      const ms = milestones();
      if (ms.met) marks.push({ date: ms.met, title: '처음 만난 날' });
      if (ms.wedding) marks.push({ date: ms.wedding, title: '결혼한 날' });
      const birth = (db.prepare("SELECT birthDate FROM babies WHERE birthDate IS NOT NULL ORDER BY id LIMIT 1").get() as { birthDate: string } | undefined)?.birthDate?.slice(0, 10);
      if (birth && DATE_RE.test(birth)) marks.push({ date: birth, title: '설이가 태어난 날' });
      for (const mk of marks) { taken.add(mk.date); push({ date: mk.date, kind: 'milestone', title: mk.title, count: dayMap.get(mk.date)?.n ?? 0, scope, cover: cover(mk.date) }); }
    }

    // 여행 기록: 공유 타임라인에는 함께 간 여행, 내 기록에는 내가 따로 간 여행 + 함께 간 여행. 그 기간의 날은 따로 짚지 않는다.
    const trips = db.prepare(`SELECT * FROM travel_logs WHERE scope = 'shared' ${scope === 'private' ? 'OR ownerId = @me' : ''} ORDER BY startDate`).all(scope === 'private' ? { me } : {}) as TravelLog[];
    for (const t of trips) {
      const where = travelItemsWhere(t);
      const count = (db.prepare(`SELECT COUNT(DISTINCT COALESCE(m.hash, 'id:' || m.id)) AS n FROM media m WHERE ${where}`).get() as { n: number }).n;
      if (!count) continue;
      const cv = db.prepare(`SELECT m.id, m.filename AS v FROM media m WHERE ${where} ORDER BY (m.id = ?) DESC, (m.type = 'image') DESC, m.createdAt LIMIT 1`).get(t.coverMediaId ?? 0) as { id: number; v: string } | undefined;
      for (const r of days) if (r.d >= t.startDate && r.d <= t.endDate) taken.add(r.d);
      push({ date: t.startDate, endDate: t.endDate !== t.startDate ? t.endDate : undefined, kind: 'trip', tripId: t.id, place: t.place, title: t.title, count, scope, cover: cv ?? null });
    }

    // ① 사건 기록(갤러리에 만들어 둔 것)
    const events = scope === 'shared' ? db.prepare('SELECT startDate, endDate, title FROM gallery_events ORDER BY startDate, id').all() as { startDate: string; endDate: string; title: string }[] : [];
    // 같은 기간에 사건이 여러 건이면(오타를 고치며 새로 생긴 것 등) 나중에 만든 하나만 보여 준다
    const lastOfRange = new Map<string, number>();
    events.forEach((e, i) => lastOfRange.set(`${e.startDate}|${e.endDate}`, i));
    for (const [i, e] of events.entries()) {
      if (lastOfRange.get(`${e.startDate}|${e.endDate}`) !== i) continue;
      let count = 0;
      for (const r of days) if (r.d >= e.startDate && r.d <= e.endDate) count += r.n;
      if (!count) continue;
      for (const r of days) if (r.d >= e.startDate && r.d <= e.endDate) taken.add(r.d);
      push({ date: e.startDate, endDate: e.endDate !== e.startDate ? e.endDate : undefined, kind: 'event', title: e.title, count, scope, cover: cover(e.startDate, e.endDate) });
    }

    // ② 하루 이야기(제목이 있는 날) + ③ 유난히 많이 찍은 날 — 합쳐서 달마다 몇 개만.
    //    일기를 매일 쓰는 달은 전부가 '큰 일'이 되어 버리므로, 사진이 많은 날부터 고른다(같으면 이야기가 있는 날 먼저).
    const storyTitle = new Map<string, string>();
    const notes = isNotesAdminFamilyId(me) ? getNotesDb() : null;
    if (notes) {
      const rows = notes.prepare("SELECT date, text FROM day_notes WHERE text IS NOT NULL AND text != ''").all() as { date: string; text: string }[];
      for (const r of rows) {
        const first = r.text.split('\n')[0].trim();
        if (first.startsWith('# ') && first.length > 2) storyTitle.set(r.date, first.slice(2).trim());
      }
    }
    const monthDays = new Map<string, { d: string; n: number }[]>();
    for (const r of days) monthDays.set(r.d.slice(0, 7), [...(monthDays.get(r.d.slice(0, 7)) || []), r]);
    for (const [ym, list] of monthDays) {
      const room = Math.max(0, PICKS_PER_MONTH - (byMonth.get(ym) || []).filter(i => i.kind !== 'milestone' && i.kind !== 'trip').length);
      const picks = list
        .filter(r => !taken.has(r.d) && (storyTitle.has(r.d) || r.n >= BUSY_MIN))
        .sort((a, b) => b.n - a.n || Number(storyTitle.has(b.d)) - Number(storyTitle.has(a.d)))
        .slice(0, room);
      for (const r of picks) {
        const title = storyTitle.get(r.d);
        if (title) { push({ date: r.d, kind: 'story', title, count: r.n, scope: scopeOf(r.d), cover: cover(r.d) }); continue; }
        const place = placeStmt.get({ from: `${r.d} 00:00:00`, to: `${r.d} 99`, me }) as { label: string } | undefined;
        push({ date: r.d, kind: 'busy', title: place?.label ?? null, count: r.n, scope: scopeOf(r.d), cover: cover(r.d) });
      }
    }

    for (const ym of byMonth.keys()) if (!monthDays.has(ym)) monthDays.set(ym, []);
    for (const mk of marks) if (!monthDays.has(mk.date.slice(0, 7))) monthDays.set(mk.date.slice(0, 7), []);
    const years = new Map<string, Year>();
    for (const [ym, list] of [...monthDays].sort((a, b) => b[0].localeCompare(a[0]))) {
      const y = ym.slice(0, 4);
      const total = list.reduce((a, r) => a + r.n, 0);
      const month: Month = {
        ym, total,
        scope,
        items: (byMonth.get(ym) || []).sort((a, b) => b.date.localeCompare(a.date)),
      };
      const yr = years.get(y) ?? { year: y, total: 0, months: [] };
      yr.total += total; yr.months.push(month); years.set(y, yr);
    }
    const data = { years: [...years.values()], total: days.reduce((a, r) => a + r.n, 0), first: days.length ? days[days.length - 1].d : null };
    cache.set(cacheKey, { at: Date.now(), data });
    return data;
  });
}
