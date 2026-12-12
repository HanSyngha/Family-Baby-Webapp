import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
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
  const auth = { preHandler: [authenticate] };
  // 내가 볼 수 있는 것만: 공유 사진 + 내가 올린 사진(개인공간 포함)
  const VISIBLE = `(m.visibility = 'shared' OR m.uploaderId = @me)`;

  app.get('/api/moves/:date', auth, async (request, reply) => {
    const { date } = request.params as { date: string };
    if (!DATE_RE.test(date)) return reply.code(400).send({ error: 'Invalid date' });
    const me = (request as any).user.userId as number;
    const from = `${date} 00:00:00`;
    const to = `${nextDate(date)} 00:00:00`;

    const rows = db.prepare(
      `SELECT m.id, m.type, m.filename, m.hash, m.createdAt, m.visibility, m.uploaderId, p.lat, p.lng, p.label
       FROM media m JOIN media_places p ON p.mediaId = m.id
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

    // 사람별로 따로 묶는다(찍은 사람 = 올린 사람). 한 사람만 간 곳(출근 등)이 가족 전체가 간 것처럼 이어지지 않게.
    type Stop = { lat: number; lng: number; from: string; to: string; count: number; by: number[]; items: { id: number; type: string; v: string; at: string }[]; labels: Map<string, number>; sumLat: number; sumLng: number };
    const perPerson = new Map<number, Stop[]>();
    for (const p of points) {
      let list = perPerson.get(p.uploaderId);
      if (!list) { list = []; perPerson.set(p.uploaderId, list); }
      let s = list[list.length - 1];
      if (!s || distKm(s.lat, s.lng, p.lat, p.lng) > STOP_RADIUS_KM) {
        s = { lat: p.lat, lng: p.lng, from: p.createdAt, to: p.createdAt, count: 0, by: [p.uploaderId], items: [], labels: new Map(), sumLat: 0, sumLng: 0 };
        list.push(s);
      }
      s.count += 1; s.sumLat += p.lat; s.sumLng += p.lng;
      s.lat = s.sumLat / s.count; s.lng = s.sumLng / s.count;
      s.to = p.createdAt;
      if (p.label) s.labels.set(p.label, (s.labels.get(p.label) || 0) + 1);
      s.items.push({ id: p.id, type: p.type, v: p.filename, at: p.createdAt });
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
      mate.sumLat += s.sumLat; mate.sumLng += s.sumLng; mate.count += s.count;
      mate.lat = mate.sumLat / mate.count; mate.lng = mate.sumLng / mate.count;
      if (s.from < mate.from) mate.from = s.from;
      if (s.to > mate.to) mate.to = s.to;
      for (const [k, v] of s.labels) mate.labels.set(k, (mate.labels.get(k) || 0) + v);
      mate.items = [...mate.items, ...s.items].sort((a, b) => a.at.localeCompare(b.at));
    }
    stops.sort((a, b) => a.from.localeCompare(b.from));
    const people = [...perPerson.keys()].sort((a, b) => a - b).map(id => ({
      id, name: (db.prepare('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? '가족',
    }));

    const day = (cmp: string, order: string) => (db.prepare(
      `SELECT substr(m.createdAt, 1, 10) AS d FROM media m JOIN media_places p ON p.mediaId = m.id
       WHERE m.createdAt ${cmp} @edge AND ${VISIBLE} ORDER BY m.createdAt ${order} LIMIT 1`,
    ).get({ edge: cmp === '<' ? from : to, me }) as { d: string } | undefined)?.d ?? null;

    const total = (db.prepare(
      `SELECT COUNT(*) AS c FROM media m WHERE m.createdAt >= @from AND m.createdAt < @to AND ${VISIBLE}`,
    ).get({ from, to, me }) as { c: number }).c;

    return {
      date,
      prevDate: day('<', 'DESC'),
      nextDate: day('>=', 'ASC'),
      total,                       // 그날 내가 볼 수 있는 사진·영상 수
      located: rows.length,        // 그중 위치가 있는 수
      people,                      // 이날 위치 있는 사진을 올린 사람들(경로를 사람별로 나눠 그린다)
      stops: stops.map(s => {
        const best = [...s.labels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        return { lat: s.lat, lng: s.lng, label: best ?? resolveAutoName(s.lat, s.lng), from: s.from, to: s.to, count: s.count, by: s.by, items: s.items.slice(0, MAX_ITEMS_PER_STOP) };
      }),
    };
  });
}
