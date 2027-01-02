import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  HOUSING_SCHEMA,
  isValidHousingPhotoFile,
  isValidListingId,
  registerHousingApi,
} from '../server/housing.js';

// 가짜 매물 3건(실제 매물 아님) — 화면 시험용 예시 자료와 같은 형식.
function listing(id: string, name: string, area: string, rentSgd: number, rank: Record<string, number>) {
  return {
    id, name, area, rank, rentSgd,
    address: `${id} Sample Road`,
    url: `https://example.com/listing/${id}`,
    lat: 1.3, lng: 103.8,
    photos: [{ file: `${id}_1.webp`, floorPlan: false }],
  };
}

const SAMPLE = {
  updatedAt: '2026-12-08T19:42+08:00',
  note: 'x',
  fxKrwPerSgd: 1150,
  rankings: [{ key: 'rec2', title: 'A', desc: 'a' }, { key: 'rec1', title: 'B', desc: 'b' }],
  listings: [
    listing('900001', 'Sample Gardens', '예시타운', 5200, { rec2: 1, rec1: 3 }),
    listing('900002', 'Demo Residences', '데모베이', 6400, { rec2: 2 }),
    listing('900003', 'Example Court', '예시로', 4800, { rec1: 1 }),
  ],
};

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

async function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'housing-test-'));
  fs.mkdirSync(path.join(dir, 'photos'));
  fs.writeFileSync(path.join(dir, 'photos', '900001_1.webp'), 'RIFFfakewebp');
  fs.writeFileSync(path.join(dir, 'secret.webp'), 'outside photos dir');
  const writeListings = (data: unknown, bumpSec = 0) => {
    const p = path.join(dir, 'listings.json');
    fs.writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data));
    // 같은 밀리초에 갈아 끼워도 수정 시각이 달라지게
    const when = new Date(Date.now() + bumpSec * 1000);
    fs.utimesSync(p, when, when);
  };
  writeListings(SAMPLE);

  const db = new Database(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec("INSERT INTO users (id, name) VALUES (1, '홍길동'), (3, '김영희'), (5, '박친척')");
  db.exec(HOUSING_SCHEMA);

  const app = Fastify();
  registerHousingApi(app, { db, dir, authenticate: fakeAuth });
  await app.ready();

  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const call = (method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', url: string, user?: number, body?: unknown, headers?: Record<string, string>) =>
    app.inject({
      method,
      url,
      headers: { ...(user === undefined ? {} : { 'x-test-user': String(user) }), ...(headers || {}) },
      ...(body === undefined ? {} : { payload: body as any }),
    });

  return { dir, db, call, writeListings };
}

test('file name and id validators reject path tricks', () => {
  for (const ok of ['900001_1.webp', 'a-b_C9.webp']) assert.equal(isValidHousingPhotoFile(ok), true, ok);
  for (const bad of ['../listings.json', '../x.webp', '..%2Fx.webp', 'a/b.webp', 'a.b.webp', '.webp', 'x.png', 'x.webp ', '']) {
    assert.equal(isValidHousingPhotoFile(bad), false, bad);
  }
  for (const ok of ['900001', 'abc_DEF-1', 'x'.repeat(32)]) assert.equal(isValidListingId(ok), true, ok);
  for (const bad of ['', 'x'.repeat(33), '../1', '1 2', '1.2']) assert.equal(isValidListingId(bad), false, bad);
});

test('non-admin accounts get 404 on every housing route, anonymous gets 401', async t => {
  const { call } = await fixture(t);
  const routes: [method: 'GET' | 'PUT', url: string, body?: unknown][] = [
    ['GET', '/api/housing/listings'],
    ['GET', '/api/housing/photos/900001_1.webp'],
    ['PUT', '/api/housing/listings/900001/star', { on: true }],
    ['PUT', '/api/housing/listings/900001/memo', { text: 'hi' }],
  ];
  for (const [method, url, body] of routes) {
    assert.equal((await call(method, url, 5, body)).statusCode, 404, `${method} ${url} as user 5`);
    assert.equal((await call(method, url, undefined, body)).statusCode, 401, `${method} ${url} anonymous`);
  }
  assert.equal((await call('GET', '/api/housing/listings', 1)).statusCode, 200);
  assert.equal((await call('GET', '/api/housing/listings', 3)).statusCode, 200);
});

test('listings returns file contents with empty picks and gone', async t => {
  const { call } = await fixture(t);
  const res = await call('GET', '/api/housing/listings', 1);
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.available, true);
  assert.equal(body.updatedAt, SAMPLE.updatedAt);
  assert.equal(body.fxKrwPerSgd, 1150);
  assert.deepEqual(body.rankings, SAMPLE.rankings);
  assert.deepEqual(body.listings.map((l: any) => l.id), ['900001', '900002', '900003']);
  assert.deepEqual(body.picks, {});
  assert.deepEqual(body.gone, []);
});

test('photo route serves only safe names inside photos/ with immutable cache', async t => {
  const { call } = await fixture(t);
  const ok = await call('GET', '/api/housing/photos/900001_1.webp?v=2026-12-08T19%3A42%2B08%3A00', 1);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['content-type'], 'image/webp');
  assert.equal(ok.headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.equal(ok.body, 'RIFFfakewebp');

  for (const bad of [
    '..%2Fsecret.webp',
    '..%2F..%2Flistings.json',
    '%2E%2E%2Fsecret.webp',
    '900001_1.png',
    'nope.webp',
    'a.b.webp',
    '..',
  ]) {
    const res = await call('GET', `/api/housing/photos/${bad}`, 1);
    assert.equal(res.statusCode, 404, bad);
    assert.notEqual(res.body, 'outside photos dir', bad);
  }
});

test('stars and the shared memo save, show short names, and delete', async t => {
  const { call } = await fixture(t);

  let res = await call('PUT', '/api/housing/listings/900001/star', 1, { on: true });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().pick, { stars: [{ userId: 1, name: '길동' }], memo: null });

  res = await call('PUT', '/api/housing/listings/900001/star', 3, { on: true });
  assert.deepEqual(res.json().pick.stars, [{ userId: 1, name: '길동' }, { userId: 3, name: '영희' }]);
  // 같은 별을 또 켜도 한 번만
  res = await call('PUT', '/api/housing/listings/900001/star', 3, { on: true });
  assert.equal(res.json().pick.stars.length, 2);

  res = await call('PUT', '/api/housing/listings/900001/memo', 3, { text: '  1월 둘째 주에 보러 가기  ' });
  assert.equal(res.statusCode, 200);
  const memo = res.json().pick.memo;
  assert.equal(memo.text, '1월 둘째 주에 보러 가기');
  assert.equal(memo.updatedByName, '영희');
  assert.match(memo.updatedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

  // 다른 사람이 고치면 마지막 쓴 사람이 바뀐다
  res = await call('PUT', '/api/housing/listings/900001/memo', 1, { text: '주차 확인' });
  assert.equal(res.json().pick.memo.updatedByName, '길동');

  const all = (await call('GET', '/api/housing/listings', 1)).json();
  assert.deepEqual(Object.keys(all.picks), ['900001']);
  assert.equal(all.picks['900001'].stars.length, 2);
  assert.equal(all.picks['900001'].memo.text, '주차 확인');

  // 별 끄기는 내 별만
  res = await call('PUT', '/api/housing/listings/900001/star', 1, { on: false });
  assert.deepEqual(res.json().pick.stars, [{ userId: 3, name: '영희' }]);

  // 빈 글 = 메모 삭제
  res = await call('PUT', '/api/housing/listings/900001/memo', 3, { text: '   ' });
  assert.deepEqual(res.json().pick, { stars: [{ userId: 3, name: '영희' }], memo: null });

  res = await call('PUT', '/api/housing/listings/900001/star', 3, { on: false });
  assert.equal(res.json().pick, null);
  assert.deepEqual((await call('GET', '/api/housing/listings', 3)).json().picks, {});
});

test('star and memo input validation', async t => {
  const { call } = await fixture(t);
  assert.equal((await call('PUT', '/api/housing/listings/900001/star', 1, { on: 'yes' })).statusCode, 400);
  assert.equal((await call('PUT', '/api/housing/listings/900001/star', 1, {})).statusCode, 400);
  assert.equal((await call('PUT', '/api/housing/listings/bad.id/star', 1, { on: true })).statusCode, 404);
  assert.equal((await call('PUT', `/api/housing/listings/${'x'.repeat(33)}/star`, 1, { on: true })).statusCode, 404);
  // 자료에도, 본 적도 없는 매물엔 새로 붙일 수 없다
  assert.equal((await call('PUT', '/api/housing/listings/999999/star', 1, { on: true })).statusCode, 404);
  assert.equal((await call('PUT', '/api/housing/listings/999999/memo', 1, { text: 'x' })).statusCode, 404);

  assert.equal((await call('PUT', '/api/housing/listings/900001/memo', 1, { text: 5 })).statusCode, 400);
  assert.equal((await call('PUT', '/api/housing/listings/900001/memo', 1, { text: '가'.repeat(501) })).statusCode, 400);
  assert.equal((await call('PUT', '/api/housing/listings/900001/memo', 1, { text: '가'.repeat(500) })).statusCode, 200);
});

test('a starred or memoed listing that leaves the file shows up in gone with its last values', async t => {
  const { call, writeListings } = await fixture(t);
  await call('PUT', '/api/housing/listings/900002/star', 1, { on: true });
  await call('PUT', '/api/housing/listings/900003/memo', 3, { text: '계단 확인' });

  // 다음 자료: 900002가 빠지고, 900003은 월세가 내렸다
  const next = {
    ...SAMPLE,
    updatedAt: '2026-12-10T09:00+08:00',
    listings: [
      SAMPLE.listings[0],
      { ...SAMPLE.listings[2], rentSgd: 4500 },
    ],
  };
  writeListings(next, 5);

  let body = (await call('GET', '/api/housing/listings', 1)).json();
  assert.deepEqual(body.listings.map((l: any) => l.id), ['900001', '900003']);
  assert.deepEqual(body.gone, [{
    id: '900002',
    name: 'Demo Residences',
    area: '데모베이',
    rentSgd: 6400,
    url: 'https://example.com/listing/900002',
    lastSeenAt: '2026-12-08T19:42+08:00',
  }]);
  // 나간 매물의 별은 그대로 남아 있다
  assert.deepEqual(body.picks['900002'].stars, [{ userId: 1, name: '길동' }]);
  assert.equal(body.picks['900003'].memo.text, '계단 확인');

  // 나간 매물에서도 별을 뺄 수 있고, 빼면 gone에서 사라진다(다시 켤 수도 있다)
  let res = await call('PUT', '/api/housing/listings/900002/star', 1, { on: false });
  assert.equal(res.json().pick, null);
  body = (await call('GET', '/api/housing/listings', 1)).json();
  assert.deepEqual(body.gone, []);
  res = await call('PUT', '/api/housing/listings/900002/star', 1, { on: true });
  assert.equal(res.statusCode, 200);

  // 900003이 나중에 빠지면 마지막으로 본 값(내린 월세·새 자료 시각)이 남는다
  writeListings({ ...next, updatedAt: '2026-12-11T09:00+08:00', listings: [SAMPLE.listings[0]] }, 10);
  body = (await call('GET', '/api/housing/listings', 1)).json();
  const gone3 = body.gone.find((g: any) => g.id === '900003');
  assert.equal(gone3.rentSgd, 4500);
  assert.equal(gone3.lastSeenAt, '2026-12-10T09:00+08:00');
  assert.deepEqual(body.gone.map((g: any) => g.id), ['900003', '900002']);
});

test('missing file means no data yet; a broken replacement keeps the last good data', async t => {
  const { dir, call, writeListings } = await fixture(t);
  let body = (await call('GET', '/api/housing/listings', 1)).json();
  assert.equal(body.available, true);

  writeListings('{"listings": [', 5);
  body = (await call('GET', '/api/housing/listings', 1)).json();
  assert.equal(body.available, true);
  assert.equal(body.listings.length, 3);

  fs.rmSync(path.join(dir, 'listings.json'));
  const res = await call('GET', '/api/housing/listings', 1);
  assert.equal(res.statusCode, 200);
  body = res.json();
  assert.equal(body.available, false);
  assert.deepEqual(body.listings, []);
});

test('a broken file with nothing cached is a 503, not a crash', async t => {
  const { call, writeListings } = await fixture(t);
  writeListings('not json', 5);
  const res = await call('GET', '/api/housing/listings', 1);
  assert.equal(res.statusCode, 503);
});

test('housing viewings CRUD, memo, permissions, and video range streaming', async t => {
  const { dir, call } = await fixture(t);
  const viewingsDir = path.join(path.dirname(dir), 'housing-viewings');
  fs.mkdirSync(viewingsDir, { recursive: true });
  fs.writeFileSync(path.join(viewingsDir, 'demo_tour.mp4'), '0123456789ABCDEF');
  fs.writeFileSync(path.join(viewingsDir, 'demo_tour.jpg'), 'fakejpg');
  t.after(() => fs.rmSync(viewingsDir, { recursive: true, force: true }));

  // non-admin / unauth blocked
  assert.equal((await call('GET', '/api/housing/viewings')).statusCode, 401);
  assert.equal((await call('GET', '/api/housing/viewings', 5)).statusCode, 404);
  assert.equal((await call('POST', '/api/housing/viewings', 5, { name: 'X', viewedAt: '2027-01-01 10:00' })).statusCode, 404);

  // create
  const created = await call('POST', '/api/housing/viewings', 1, {
    code: 'D01',
    pgId: '900001',
    name: 'Sample Tower',
    viewedAt: '2027-01-02 10:00',
    price: 'S$5,000',
    specs: '2BR · 900 sqft',
    memo: '초기 메모',
    mediaIds: [101, 102],
    sortOrder: 1,
  });
  assert.equal(created.statusCode, 201);
  const id = created.json().id;
  assert.equal(created.json().viewing.name, 'Sample Tower');

  // patch tour video + chapters + summary
  const patched = await call('PATCH', `/api/housing/viewings/${id}`, 1, {
    tourVideo: 'demo_tour.mp4',
    tourChapters: [{ time: 5, label: '주방' }, { time: 0, label: '거실' }],
    tourSummary: '원본 2편 → 1편',
  });
  assert.equal(patched.statusCode, 200);
  const v = patched.json().viewing;
  assert.equal(v.tourVideoReady, true);
  assert.equal(v.tourPosterReady, true);
  assert.equal(v.tourChapters[0].label, '거실');

  // list
  const list = (await call('GET', '/api/housing/viewings', 3)).json().viewings;
  assert.equal(list.length, 1);
  assert.equal(list[0].memo, '초기 메모');

  // memo update
  const memoRes = await call('PUT', `/api/housing/viewings/${id}/memo`, 3, { text: '아내 메모' });
  assert.equal(memoRes.statusCode, 200);
  assert.equal(memoRes.json().viewing.memo, '아내 메모');
  assert.equal(memoRes.json().viewing.updatedByName, '영희');

  // video range 206
  const rangeRes = await call('GET', `/api/housing/viewings/${id}/video`, 1, undefined, { range: 'bytes=2-5' });
  assert.equal(rangeRes.statusCode, 206);
  assert.equal(rangeRes.headers['content-range'], 'bytes 2-5/16');
  assert.equal(rangeRes.body, '2345');

  // poster
  const posterRes = await call('GET', `/api/housing/viewings/${id}/poster`, 1);
  assert.equal(posterRes.statusCode, 200);
  assert.equal(posterRes.body, 'fakejpg');

  // delete
  assert.equal((await call('DELETE', `/api/housing/viewings/${id}`, 1)).statusCode, 200);
  assert.equal((await call('GET', '/api/housing/viewings', 1)).json().viewings.length, 0);
});
