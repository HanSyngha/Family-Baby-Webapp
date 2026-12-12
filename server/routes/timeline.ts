import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { getNotesDb, isNotesAdminFamilyId } from '../notes-db.js';

// 타임라인: 처음부터 지금까지를 해·달로 훑고, 큰 일(사건 기록·하루 이야기·사진이 유난히 많은 날)을 짚어 준다.
// 내가 볼 수 있는 것만 센다(공유 사진 + 내가 올린 사진). 가족앱 전용.

const BUSY_MIN = 12;          // 이만큼은 찍어야 '많이 찍은 날' 후보
const PICKS_PER_MONTH = 4;    // 한 달에 짚는 날 수(사건 기록은 따로, 전부 보인다)
const CACHE_MS = 5 * 60 * 1000;

type Item = {
  date: string; endDate?: string; kind: 'event' | 'story' | 'busy'; title: string | null;
  count: number; scope: 'shared' | 'private'; cover: { id: number; v: string } | null;
};
type Month = { ym: string; total: number; scope: 'shared' | 'private'; items: Item[] };
type Year = { year: string; total: number; months: Month[] };

const cache = new Map<number, { at: number; data: { years: Year[]; total: number; first: string | null } }>();

export function registerTimelineRoutes(app: FastifyInstance) {
  const VISIBLE = `(m.visibility = 'shared' OR m.uploaderId = @me)`;

  app.get('/api/timeline', { preHandler: [authenticate] }, async (request) => {
    const me = (request as any).user.userId as number;
    const hit = cache.get(me);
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
    const scopeOf = (date: string): 'shared' | 'private' => ((dayMap.get(date)?.s ?? 0) > 0 ? 'shared' : 'private');

    const byMonth = new Map<string, Item[]>();
    const push = (it: Item) => { const ym = it.date.slice(0, 7); byMonth.set(ym, [...(byMonth.get(ym) || []), it]); };
    const taken = new Set<string>();

    // ① 사건 기록(갤러리에 만들어 둔 것)
    const events = db.prepare('SELECT startDate, endDate, title FROM gallery_events ORDER BY startDate').all() as { startDate: string; endDate: string; title: string }[];
    for (const e of events) {
      let count = 0; let shared = 0;
      for (const r of days) if (r.d >= e.startDate && r.d <= e.endDate) { count += r.n; shared += r.s; }
      if (!count) continue;
      for (const r of days) if (r.d >= e.startDate && r.d <= e.endDate) taken.add(r.d);
      push({ date: e.startDate, endDate: e.endDate !== e.startDate ? e.endDate : undefined, kind: 'event', title: e.title, count, scope: shared > 0 ? 'shared' : 'private', cover: cover(e.startDate, e.endDate) });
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
      const room = Math.max(0, PICKS_PER_MONTH - (byMonth.get(ym)?.length ?? 0));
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

    const years = new Map<string, Year>();
    for (const [ym, list] of [...monthDays].sort((a, b) => b[0].localeCompare(a[0]))) {
      const y = ym.slice(0, 4);
      const total = list.reduce((a, r) => a + r.n, 0);
      const month: Month = {
        ym, total,
        scope: list.some(r => (dayMap.get(r.d)?.s ?? 0) > 0) ? 'shared' : 'private',
        items: (byMonth.get(ym) || []).sort((a, b) => b.date.localeCompare(a.date)),
      };
      const yr = years.get(y) ?? { year: y, total: 0, months: [] };
      yr.total += total; yr.months.push(month); years.set(y, yr);
    }
    const data = { years: [...years.values()], total: days.reduce((a, r) => a + r.n, 0), first: days.length ? days[days.length - 1].d : null };
    cache.set(me, { at: Date.now(), data });
    return data;
  });
}
