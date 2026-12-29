import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mood-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';

const { default: db } = await import('../server/db.js');
const { registerMoodRoutes } = await import('../server/routes/mood.js');

const app = Fastify();
await app.register(cookie);
registerMoodRoutes(app);

const [DAD, MOM, OTHER] = [1, 3, 4];
for (const [id, role] of [[DAD, 'master'], [MOM, 'master'], [OTHER, 'member']] as const) {
  db.prepare("INSERT INTO users (id, provider, providerId, name, role) VALUES (?, 'test', ?, ?, ?)").run(id, String(id), `사람${id}`, role);
}

test.after(async () => {
  await app.close();
  db.close();
  process.chdir(repo);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore EBUSY on Windows */ }
});

const authHeader = (who: number, role = 'master') => ({
  authorization: `Bearer ${jwt.sign({ userId: who, role }, 'test-secret', { audience: 'peanut-family' })}`,
});

test('땅콩 기분 API는 승하·하람만 쓰고 그 외 계정은 거절된다', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/mood/summary', headers: authHeader(DAD) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/mood/summary', headers: authHeader(MOM) })).statusCode, 200);
  const denied = (await app.inject({ method: 'GET', url: '/api/mood/summary', headers: authHeader(OTHER, 'member') })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);
});

test('기분 등록 · 오프라인 위치 변환 · 날짜 조회 · 수정 · 삭제', async () => {
  const bad = await app.inject({
    method: 'POST',
    url: '/api/mood/logs',
    headers: authHeader(MOM),
    payload: { mood: 'unknown' },
  });
  assert.equal(bad.statusCode, 400);

  const c1 = await app.inject({
    method: 'POST',
    url: '/api/mood/logs',
    headers: authHeader(MOM),
    payload: { mood: 'kingkong', recordedAt: '2026-12-29 16:00:00', lat: 1.312, lng: 103.794 },
  });
  assert.equal(c1.statusCode, 201);
  const log1 = c1.json().log;
  assert.equal(log1.mood, 'kingkong');
  assert.ok(log1.placeName && log1.placeName.length > 0);
  assert.equal(log1.userName, '사람3');

  const c2 = await app.inject({
    method: 'POST',
    url: '/api/mood/logs',
    headers: authHeader(MOM),
    payload: { mood: 'excited', recordedAt: '2026-12-29 18:30:00' },
  });
  assert.equal(c2.statusCode, 201);

  const byDate = await app.inject({
    method: 'GET',
    url: '/api/mood/logs?date=2026-12-29',
    headers: authHeader(DAD),
  });
  assert.equal(byDate.statusCode, 200);
  const list = byDate.json().logs;
  assert.equal(list.length, 2);
  assert.equal(list[0].mood, 'kingkong'); // ASC chronological
  assert.equal(list[1].mood, 'excited');

  const patch = await app.inject({
    method: 'PATCH',
    url: `/api/mood/logs/${log1.id}`,
    headers: authHeader(MOM),
    payload: { memo: '배고파서 킹받음', mood: 'pout' },
  });
  assert.equal(patch.statusCode, 200);
  assert.equal(patch.json().log.mood, 'pout');
  assert.equal(patch.json().log.memo, '배고파서 킹받음');

  const sum = (await app.inject({ method: 'GET', url: '/api/mood/summary', headers: authHeader(DAD) })).json();
  assert.equal(sum.recentCounts.pout, 1);
  assert.equal(sum.recentCounts.excited, 1);

  const del = await app.inject({
    method: 'DELETE',
    url: `/api/mood/logs/${log1.id}`,
    headers: authHeader(MOM),
  });
  assert.equal(del.statusCode, 200);
});
