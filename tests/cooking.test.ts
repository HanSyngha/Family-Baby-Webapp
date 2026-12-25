import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { COOK_SCHEMA, registerCookingApi } from '../server/cooking.js';
import { confirmWinner, pick, question, startCup, type CookState } from '../src/lib/cookRank.js';

const SCHEMA = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
  INSERT INTO users VALUES (1, '홍길동'), (3, '김영희'), (5, '박친척');
  CREATE TABLE media (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, filename TEXT, source TEXT, hash TEXT,
    visibility TEXT, ownerId INTEGER, uploaderId INTEGER, createdAt TEXT);
`;

// 테스트용 인증: x-test-user 헤더의 id로 로그인한 것처럼 (없으면 401)
function fakeAuth(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const raw = request.headers['x-test-user'];
  if (!raw) {
    reply.code(401).send({ error: 'Unauthorized' });
    return;
  }
  (request as any).user = { userId: Number(raw) };
  done();
}

/** 가짜 사진: 1~8은 3번의 개인 사진, 11은 1번의 개인 사진, 12는 공유, 13은 공유 영상, 14는 1과 같은 원본의 공유본 */
function fill(db: Database.Database) {
  db.exec(SCHEMA);
  const add = db.prepare('INSERT INTO media (id, type, filename, source, hash, visibility, ownerId, uploaderId, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (let id = 1; id <= 8; id++) add.run(id, 'image', `f${id}`, 'local', `h${id}`, 'private', 3, 3, `2030-01-0${id} 12:00:00`);
  add.run(11, 'image', 'f11', 'local', 'h11', 'private', 1, 1, '2030-01-11 12:00:00');
  add.run(12, 'image', 'f12', 'peanut', null, 'shared', null, 5, '2030-01-12 12:00:00');
  add.run(13, 'video', 'f13', 'local', 'h13', 'shared', null, 3, '2030-01-13 12:00:00');
  add.run(14, 'image', 'f14', 'local', 'h1', 'shared', null, 1, '2030-01-14 12:00:00');
}

async function fixture(t: TestContext) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  fill(db);
  db.exec(COOK_SCHEMA);
  const app = Fastify();
  registerCookingApi(app, {
    db,
    authenticate: fakeAuth,
    sendThumb: async (reply, media, width) => reply.send({ file: media.filename, source: media.source, width: width ?? null }),
  });
  await app.ready();
  t.after(async () => { await app.close(); db.close(); });

  const call = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, user?: number, body?: unknown) => {
    const res = await app.inject({
      method, url,
      headers: user === undefined ? {} : { 'x-test-user': String(user) },
      ...(body === undefined ? {} : { payload: body as any }),
    });
    return { status: res.statusCode, body: res.json() as any };
  };
  const add = (user: number, ...mediaIds: number[]) => call('POST', '/api/cooking/items', user, { mediaIds });
  return { db, call, add };
}

/** 번호가 작을수록 맛있다고 보고 끝까지 고른 상태 */
function finished(ids: number[]): CookState {
  let s = startCup(ids);
  for (;;) {
    const q = question(s);
    if (q.kind === 'done') return s;
    s = q.kind === 'winner' ? confirmWinner(s, ids) : pick(s, q.pair[0] < q.pair[1] ? 0 : 1);
  }
}

test('관리자가 아니면 모든 라우트가 404, 로그인 안 했으면 401', async t => {
  const { call, add } = await fixture(t);
  await add(3, 1);
  const routes: ['GET' | 'PUT' | 'POST' | 'DELETE', string, unknown?][] = [
    ['GET', '/api/cooking'],
    ['PUT', '/api/cooking/state', { rev: 0, state: null }],
    ['POST', '/api/cooking/items', { mediaIds: [12] }],
    ['DELETE', '/api/cooking/items/1'],
    ['GET', '/api/cooking/photo/1'],
  ];
  for (const [method, url, body] of routes) {
    assert.equal((await call(method, url, 5, body)).status, 404, `${method} ${url}`);
    assert.equal((await call(method, url, undefined, body)).status, 401, `${method} ${url}`);
  }
  assert.equal((await call('GET', '/api/cooking', 1)).body.items.length, 1);
});

test('내가 볼 수 있는 사진만 후보로 넣는다 — 남의 개인 사진은 없는 사진과 같게 답한다', async t => {
  const { call, add } = await fixture(t);
  assert.deepEqual((await add(1, 1, 11, 12, 13, 999, 11)).body, {
    added: 2,
    skipped: [{ id: 1, reason: 'not_found' }, { id: 13, reason: 'not_image' }, { id: 999, reason: 'not_found' }],
  });
  assert.deepEqual((await add(3, 11, 12, 1)).body, {
    added: 1,
    skipped: [{ id: 11, reason: 'not_found' }, { id: 12, reason: 'already' }],
  });
  // 14는 1과 같은 원본
  assert.deepEqual((await add(1, 14)).body, { added: 0, skipped: [{ id: 14, reason: 'already' }] });
  const { body } = await call('GET', '/api/cooking', 1);
  assert.deepEqual(body.items, [
    { id: 12, date: '2030-01-12', addedBy: 1 },
    { id: 11, date: '2030-01-11', addedBy: 1 },
    { id: 1, date: '2030-01-01', addedBy: 3 },
  ]);
  for (const bad of [undefined, {}, { mediaIds: [] }, { mediaIds: ['1'] }, { mediaIds: [1.5] }, { mediaIds: Array(501).fill(1) }]) {
    assert.equal((await call('POST', '/api/cooking/items', 1, bad)).status, 400);
  }
});

test('사진 라우트: 상대의 개인 사진도 후보면 보이고, 후보가 아니면 404', async t => {
  const { call, add } = await fixture(t);
  for (const id of [1, 2, 11, 12]) assert.equal((await call('GET', `/api/cooking/photo/${id}`, 1)).status, 404, String(id));
  await add(3, 1, 12);
  assert.deepEqual((await call('GET', '/api/cooking/photo/1?w=640', 1)).body, { file: 'f1', source: 'local', width: '640' });
  assert.deepEqual((await call('GET', '/api/cooking/photo/12', 1)).body, { file: 'f12', source: 'peanut', width: null });
  assert.equal((await call('GET', '/api/cooking/photo/2', 1)).status, 404);
  assert.equal((await call('GET', '/api/cooking/photo/11', 3)).status, 404);
  for (const bad of ['0', '-1', 'abc', '1.5']) assert.equal((await call('GET', `/api/cooking/photo/${bad}`, 1)).status, 404);
  await call('DELETE', '/api/cooking/items/1', 1);
  assert.equal((await call('GET', '/api/cooking/photo/1', 3)).status, 404, '뺀 후보는 다시 안 보인다');
});

test('상태 저장: rev가 맞아야 저장되고, 어긋나면 409와 최신 것을 돌려준다', async t => {
  const { call, add } = await fixture(t);
  await add(3, 1, 2, 3, 4);
  const live = [1, 2, 3, 4];
  assert.deepEqual((await call('GET', '/api/cooking', 1)).body.me, { state: null, rev: 0 });
  const first = pick(startCup(live), 0);
  assert.deepEqual((await call('PUT', '/api/cooking/state', 1, { rev: 0, state: first })).body, { rev: 1 });
  const second = pick(first, 1);
  assert.deepEqual((await call('PUT', '/api/cooking/state', 1, { rev: 1, state: second })).body, { rev: 2 });
  for (const rev of [0, 1, 3]) {
    const res = await call('PUT', '/api/cooking/state', 1, { rev, state: first });
    assert.equal(res.status, 409);
    assert.deepEqual([res.body.rev, res.body.state], [2, second]);
  }
  assert.deepEqual((await call('GET', '/api/cooking', 1)).body.me, { state: second, rev: 2 });
  assert.deepEqual((await call('GET', '/api/cooking', 3)).body.me, { state: null, rev: 0 }, '사람마다 따로');
  for (const bad of [undefined, {}, { rev: 2 }, { rev: '2', state: null }, { rev: 2, state: { v: 1 } }, { rev: -1, state: null }]) {
    assert.equal((await call('PUT', '/api/cooking/state', 1, bad)).status, 400);
  }
});

test('두 사람 순위와 합친 순위, 빠진 후보·없어진 사진은 두 사람 순위에서 같이 빠진다', async t => {
  const { db, call, add } = await fixture(t);
  await add(3, 1, 2, 3, 4);
  await add(1, 12);
  const live = [1, 2, 3, 4, 12];
  await call('PUT', '/api/cooking/state', 1, { rev: 0, state: finished(live) });
  let body = (await call('GET', '/api/cooking', 3)).body;
  assert.deepEqual(body.other, { name: '길동', order: live, started: true });
  assert.deepEqual(body.combined, live, '한 사람만 정했으면 그 순위');
  assert.deepEqual((await call('GET', '/api/cooking', 1)).body.other, { name: '영희', order: [], started: false });

  // 3번은 거꾸로 매긴다
  const s3 = finished(live);
  await call('PUT', '/api/cooking/state', 3, { rev: 0, state: { ...s3, order: [...s3.order].reverse() } });
  body = (await call('GET', '/api/cooking', 1)).body;
  assert.deepEqual([body.me.state.order, body.other.order], [live, [12, 4, 3, 2, 1]]);

  assert.equal((await call('DELETE', '/api/cooking/items/2', 1)).status, 200);
  assert.equal((await call('DELETE', '/api/cooking/items/2', 1)).status, 404);
  db.prepare('DELETE FROM media WHERE id = 4').run();
  body = (await call('GET', '/api/cooking', 1)).body;
  assert.deepEqual(body.items.map((i: any) => i.id), [12, 3, 1]);
  assert.deepEqual([body.me.state.order, body.other.order], [[1, 3, 12], [12, 3, 1]]);
  assert.deepEqual([...body.combined].sort((a, b) => a - b), [1, 3, 12]);

  // 사진 원본은 그대로, 뺀 사진을 다시 넣으면 되살아난다
  assert.ok(db.prepare('SELECT 1 FROM media WHERE id = 2').get());
  assert.equal((await add(3, 2)).body.added, 1);
  assert.equal((await call('GET', '/api/cooking', 1)).body.items.length, 4);
});

test('매길 사람은 3번이고, 요리한 사람 이름은 두 사람에게 같다', async t => {
  const { call, add } = await fixture(t);
  await add(3, 1, 2, 3, 4);
  const pickJudge = ({ body }: { body: any }) => [body.judge, body.cook, body.other.name];
  assert.deepEqual(pickJudge(await call('GET', '/api/cooking', 3)), [true, '길동', '길동']);
  assert.deepEqual(pickJudge(await call('GET', '/api/cooking', 1)), [false, '길동', '영희']);
  // 매길 사람이 1등을 뽑는 중이면 순위는 비어 있어도 시작한 것이다
  await call('PUT', '/api/cooking/state', 3, { rev: 0, state: pick(startCup([1, 2, 3, 4]), 0) });
  assert.deepEqual((await call('GET', '/api/cooking', 1)).body.other, { name: '영희', order: [], started: true });
});

test('살아 있는 후보가 아닌 id는 저장할 때 버린다', async t => {
  const { call, add } = await fixture(t);
  await add(3, 1, 2);
  const s = finished([1, 2]);
  await call('PUT', '/api/cooking/state', 1, { rev: 0, state: { ...s, order: [1, 11, 2], queue: [999] } });
  const { state } = (await call('GET', '/api/cooking', 1)).body.me;
  assert.deepEqual([state.order, state.queue], [[1, 2], []]);
});

test('cook_seed.mjs: 환경변수 목록을 넣고, 다시 돌려도 그대로다', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cook-seed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new Database(path.join(dir, 'peanut-family.db'));
  fill(db);
  db.exec(COOK_SCHEMA);
  const seed = () => JSON.parse(execFileSync('node', ['--input-type=module', '-'], {
    input: fs.readFileSync('scripts/cook_seed.mjs'),
    env: { ...process.env, DATA_DIR: dir, COOK_SEED: JSON.stringify({ addedBy: 3, mediaIds: [1, 2, 11, 12, 13, 14, 14] }) },
  }).toString());
  assert.deepEqual(seed(), { added: 3, already: 1, notFound: 1, notImage: 1, live: 3 });
  db.prepare("UPDATE cook_items SET removedAt = 'x' WHERE mediaId = 2").run();
  assert.deepEqual(seed(), { added: 0, already: 4, notFound: 1, notImage: 1, live: 2 }, '뺀 것은 되살리지 않는다');
  db.close();
});
