import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { isAdminUserId, ADMIN_USER_IDS } from '../admins.js';
import { resolveAutoName } from '../geo-places.js';

// 오늘의 이동: 그날 찍은 사진·영상의 위치(media_places)를 시간순으로 묶어 '머문 곳' 목록으로 준다.
// 가족앱 전용(땅콩땅콩·Peanut World에는 위치를 내보내지 않는다). 좌표는 로그에 찍지 않는다.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STOP_RADIUS_KM = 0.3;      // 이 안에서 이어 찍은 것은 같은 곳
const MAX_ITEMS_PER_STOP = 12;
const TOGETHER_GAP_MIN = 45;      // 서로 다른 사람의 같은 곳 기록이 이만큼 안에 이어지면 함께 있었던 것으로 본다

type Row = {
  id: number; type: string; filename: string; hash: string | null; createdAt: string; visibility: string; uploaderId: number;
  lat: number; lng: number; label: string | null;
};

function distKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const x = (bLng - aLng) * rad * Math.cos(((aLat + bLat) / 2) * rad);
  const y = (bLat - aLat) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

function nextDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function registerMovesRoutes(app: FastifyInstance) {
  // 사진에 보이는 어른(관리자 둘 중 누구). 사진을 직접 보고 판독한 결과를 넣는다 — 서버가 얼굴을 분석하지 않는다.
  db.exec('CREATE TABLE IF NOT EXISTS media_people (mediaId INTEGER NOT NULL, userId INTEGER NOT NULL, PRIMARY KEY (mediaId, userId))');
  const auth = { preHandler: [authenticate] };
  // 내가 볼 수 있는 것만: 공유 사진 + 내가 올린 사진(개인공간 포함)
  const VISIBLE = `(m.visibility = 'shared' OR m.uploaderId = @me)`;
  // INDEXED BY: 그냥 두면 SQLite가 '공유 OR 내가 올린'을 먼저 훑어(수만 행) 하루치 조회가 수십 ms씩 걸린다(실측) → 날짜 색인을 타게 한다.

  app.get('/api/moves/:date', auth, async (request, reply) => {
    const { date } = request.params as { date: string };
    if (!DATE_RE.test(date)) return reply.code(400).send({ error: 'Invalid date' });
    const me = (request as any).user.userId as number;
    const from = `${date} 00:00:00`;
    const to = `${nextDate(date)} 00:00:00`;

    const rows = db.prepare(
      `SELECT m.id, m.type, m.filename, m.hash, m.createdAt, m.visibility, m.uploaderId, p.lat, p.lng, p.label
       FROM media m INDEXED BY idx_media_created JOIN media_places p ON p.mediaId = m.id
       WHERE m.createdAt >= @from AND m.createdAt < @to AND ${VISIBLE}
       ORDER BY m.createdAt, m.id`,
    ).all({ from, to, me }) as Row[];

    // 같은 원본이 공유본·백업본으로 둘 다 있으면 한 번만(공유본 우선 — 상대도 열 수 있는 쪽)
    const byHash = new Map<string, Row>();
    const points: Row[] = [];
    for (const r of rows) {
      if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng)) continue;
      const key = r.hash || `id:${r.id}`;
      const prev = byHash.get(key);
      if (prev) {
        if (prev.visibility !== 'shared' && r.visibility === 'shared') { points[points.indexOf(prev)] = r; byHash.set(key, r); }
        continue;
      }
      byHash.set(key, r);
      points.push(r);
    }

    // 사람별로 따로 묶는다. 그 자리에 있던 사람 = 찍은 사람(올린 사람) + 사진에 보이는 사람(media_people, 판독해 넣은 것).
    // 한 사람만 간 곳(출근 등)이 가족 전체가 간 것처럼 이어지지 않게.
    const seen = new Map<number, number[]>();
    if (points.length) {
      const q = db.prepare(`SELECT mediaId, userId FROM media_people WHERE mediaId IN (${points.map(() => '?').join(',')})`).all(...points.map(p => p.id)) as { mediaId: number; userId: number }[];
      for (const r of q) seen.set(r.mediaId, [...(seen.get(r.mediaId) || []), r.userId]);
    }
    type Stop = { lat: number; lng: number; from: string; to: string; count: number; by: number[]; pts: Row[] };
    const perPerson = new Map<number, Stop[]>();
    for (const p of points) {
      for (const uid of new Set([p.uploaderId, ...(seen.get(p.id) || [])])) {
        let list = perPerson.get(uid);
        if (!list) { list = []; perPerson.set(uid, list); }
        let s = list[list.length - 1];
        if (!s || distKm(s.lat, s.lng, p.lat, p.lng) > STOP_RADIUS_KM) {
          s = { lat: p.lat, lng: p.lng, from: p.createdAt, to: p.createdAt, count: 0, by: [uid], pts: [] };
          list.push(s);
        }
        s.pts.push(p); s.count = s.pts.length;
        s.lat = s.pts.reduce((a, x) => a + x.lat, 0) / s.count; s.lng = s.pts.reduce((a, x) => a + x.lng, 0) / s.count;
        s.to = p.createdAt;
      }
    }
    // 같은 곳에 같은 때 있었으면 '함께'로 합친다(시간이 겹치거나 45분 안쪽으로 이어질 때).
    const minutes = (t: string) => Date.parse(t.replace(' ', 'T') + 'Z') / 60000;
    const stops: Stop[] = [];
    for (const s of [...perPerson.values()].flat().sort((a, b) => a.from.localeCompare(b.from))) {
      const mate = stops.find(t => !t.by.some(u => s.by.includes(u))
        && distKm(t.lat, t.lng, s.lat, s.lng) <= STOP_RADIUS_KM
        && minutes(s.from) <= minutes(t.to) + TOGETHER_GAP_MIN && minutes(t.from) <= minutes(s.to) + TOGETHER_GAP_MIN);
      if (!mate) { stops.push(s); continue; }
      mate.by = [...mate.by, ...s.by].sort((a, b) => a - b);
      const ids = new Set(mate.pts.map(x => x.id));
      mate.pts = [...mate.pts, ...s.pts.filter(x => !ids.has(x.id))].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
      mate.count = mate.pts.length;
      mate.lat = mate.pts.reduce((a, x) => a + x.lat, 0) / mate.count; mate.lng = mate.pts.reduce((a, x) => a + x.lng, 0) / mate.count;
      mate.from = mate.pts[0].createdAt; mate.to = mate.pts[mate.count - 1].createdAt;
    }
    stops.sort((a, b) => a.from.localeCompare(b.from));
    const people = [...perPerson.keys()].sort((a, b) => a - b).map(id => ({
      id, name: (db.prepare('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? '가족',
    }));

    const day = (cmp: string, order: string) => (db.prepare(
      `SELECT substr(m.createdAt, 1, 10) AS d FROM media m INDEXED BY idx_media_created JOIN media_places p ON p.mediaId = m.id
       WHERE m.createdAt ${cmp} @edge AND ${VISIBLE} ORDER BY m.createdAt ${order} LIMIT 1`,
    ).get({ edge: cmp === '<' ? from : to, me }) as { d: string } | undefined)?.d ?? null;

    const total = (db.prepare(
      `SELECT COUNT(*) AS c FROM media m INDEXED BY idx_media_created WHERE m.createdAt >= @from AND m.createdAt < @to AND ${VISIBLE}`,
    ).get({ from, to, me }) as { c: number }).c;

    return {
      date,
      prevDate: day('<', 'DESC'),
      nextDate: day('>=', 'ASC'),
      total,                       // 그날 내가 볼 수 있는 사진·영상 수
      located: rows.length,        // 그중 위치가 있는 수
      people,                      // 이날 위치 있는 사진을 올린 사람들(경로를 사람별로 나눠 그린다)
      stops: stops.map(s => {
        const labels = new Map<string, number>();
        for (const x of s.pts) if (x.label) labels.set(x.label, (labels.get(x.label) || 0) + 1);
        const best = [...labels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        return {
          lat: s.lat, lng: s.lng, label: best ?? resolveAutoName(s.lat, s.lng), from: s.from, to: s.to, count: s.count, by: s.by,
          items: s.pts.slice(0, MAX_ITEMS_PER_STOP).map(x => ({ id: x.id, type: x.type, v: x.filename, at: x.createdAt })),
        };
      }),
    };
  });
  // 판독 결과 저장: { items: [{ mediaId, userIds }] } — 그 사진의 기록을 통째로 바꾼다(빈 배열이면 지움).
  app.put('/api/moves/people', auth, async (request, reply) => {
    const me = (request as any).user.userId as number;
    if (!isAdminUserId(me)) return reply.code(404).send({ error: 'Not found' });
    const items = (request.body as any)?.items;
    if (!Array.isArray(items) || items.length > 2000) return reply.code(400).send({ error: 'Invalid items' });
    const del = db.prepare('DELETE FROM media_people WHERE mediaId = ?');
    const ins = db.prepare('INSERT OR IGNORE INTO media_people (mediaId, userId) VALUES (?, ?)');
    const exists = db.prepare('SELECT 1 FROM media WHERE id = ?');
    let saved = 0;
    db.transaction(() => {
      for (const it of items) {
        if (!Number.isInteger(it?.mediaId) || !Array.isArray(it.userIds) || !exists.get(it.mediaId)) continue;
        del.run(it.mediaId);
        for (const u of it.userIds) if ((ADMIN_USER_IDS as readonly number[]).includes(u)) ins.run(it.mediaId, u);
        saved += 1;
      }
    })();
    return { saved };
  });
}
