import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mart-king-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';
process.env.MART_DIR = path.join(dir, 'mart-receipts');
process.env.KING_DIR = path.join(dir, 'king-audio');

const { default: db } = await import('../server/db.js');
const { registerMartRoutes } = await import('../server/routes/mart.js');
const { registerKingRoutes } = await import('../server/routes/king.js');

const app = Fastify();
await app.register(cookie);
await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024 } });
registerMartRoutes(app);
registerKingRoutes(app);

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

function buildMultipart(fields: Record<string, string>, file: { field: string; name: string; type: string; data: Buffer }) {
  const boundary = '----peanut-test-boundary';
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
  chunks.push(file.data);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

test('마트 분석은 승하·하람만 쓰고 그 외 계정은 거절된다', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/mart/summary', headers: authHeader(DAD) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/mart/summary', headers: authHeader(MOM) })).statusCode, 200);
  const denied = (await app.inject({ method: 'GET', url: '/api/mart/summary', headers: authHeader(OTHER, 'member') })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);
});

test('마트 영수증 업로드 · 분석 · 단위당 가격 비교 · 삭제가 파일까지 정리된다', async () => {
  const mp1 = buildMultipart({ storeName: 'CS Fresh', purchasedAt: '2026-12-27' }, {
    field: 'file', name: 'r1.jpg', type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  });
  const up1 = await app.inject({
    method: 'POST', url: '/api/mart/receipts', payload: mp1.payload,
    headers: { ...authHeader(MOM), 'content-type': mp1.contentType },
  });
  assert.equal(up1.statusCode, 201);
  const id1 = up1.json().receipt.id;
  const row1 = db.prepare('SELECT filename FROM mart_receipts WHERE id = ?').get(id1) as { filename: string };
  assert.equal(fs.existsSync(path.join(process.env.MART_DIR!, row1.filename)), true);

  const mp2 = buildMultipart({ storeName: 'FairPrice', purchasedAt: '2026-12-28' }, {
    field: 'file', name: 'r2.jpg', type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]),
  });
  const up2 = await app.inject({
    method: 'POST', url: '/api/mart/receipts', payload: mp2.payload,
    headers: { ...authHeader(DAD), 'content-type': mp2.contentType },
  });
  const id2 = up2.json().receipt.id;

  const sumBefore = (await app.inject({ method: 'GET', url: '/api/mart/summary', headers: authHeader(DAD) })).json();
  assert.equal(sumBefore.pendingCount, 2);

  // CS Fresh: 양배추 1000g S$4.00 (100g당 S$0.40)
  const a1 = await app.inject({
    method: 'PUT', url: `/api/mart/receipts/${id1}/analysis`,
    headers: authHeader(DAD),
    payload: {
      storeName: 'CS Fresh', branch: 'Holland Village', address: '211 Holland Ave', paymentMethod: 'VISA 컨택리스',
      purchasedAt: '2026-12-27', totalCents: 400,
      items: [{ itemName: '양배추', rawName: 'CABBAGE', category: '채소·과일', priceCents: 400, unitQty: 1000, unitType: 'g' }],
    },
  });
  assert.equal(a1.statusCode, 200);
  assert.equal(a1.json().receipt.branch, 'Holland Village');
  assert.equal(a1.json().receipt.address, '211 Holland Ave');
  assert.equal(a1.json().receipt.paymentMethod, 'VISA 컨택리스');
  assert.equal(a1.json().items[0].branch, 'Holland Village');
  assert.equal(a1.json().items[0].unitLabel, '100g');
  assert.equal(a1.json().items[0].unitPriceCents, 40);

  // FairPrice (Buona Vista CC): 양배추 500g S$1.50 (100g당 S$0.30) → 더 저렴
  const a2 = await app.inject({
    method: 'PUT', url: `/api/mart/receipts/${id2}/analysis`,
    headers: authHeader(DAD),
    payload: {
      storeName: 'FairPrice', branch: 'Buona Vista CC', address: '36 Holland Drive', paymentMethod: 'MASTER 컨택리스',
      purchasedAt: '2026-12-28', totalCents: 150,
      items: [{ itemName: '양배추', rawName: 'LOCAL CABBAGE', category: '채소·과일', priceCents: 150, unitQty: 500, unitType: 'g' }],
    },
  });
  assert.equal(a2.statusCode, 200);

  // 같은 체인 다른 지점(FairPrice Orchard) 추가 → 지점별로 분리 비교되는지 확인
  const mp3 = buildMultipart({ storeName: 'FairPrice', purchasedAt: '2026-12-29' }, {
    field: 'file', name: 'r3.jpg', type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 8, 9]),
  });
  const id3 = (await app.inject({
    method: 'POST', url: '/api/mart/receipts', payload: mp3.payload,
    headers: { ...authHeader(DAD), 'content-type': mp3.contentType },
  })).json().receipt.id;
  await app.inject({
    method: 'PUT', url: `/api/mart/receipts/${id3}/analysis`,
    headers: authHeader(DAD),
    payload: {
      storeName: 'FairPrice', branch: 'Orchard', purchasedAt: '2026-12-29', totalCents: 200,
      items: [{ itemName: '양배추', rawName: 'LOCAL CABBAGE', category: '채소·과일', priceCents: 200, unitQty: 500, unitType: 'g' }],
    },
  });

  const cmp = (await app.inject({ method: 'GET', url: '/api/mart/compare?q=' + encodeURIComponent('양배추'), headers: authHeader(MOM) })).json();
  assert.equal(cmp.items.length, 1);
  assert.equal(cmp.items[0].minUnitStore, 'FairPrice (Buona Vista CC)');
  assert.equal(cmp.items[0].minUnitPriceCents, 30);
  assert.equal(cmp.items[0].stores.length, 3);
  assert.equal(cmp.items[0].stores[0].branch, 'Buona Vista CC');
  assert.equal(cmp.items[0].stores[0].displayName, 'FairPrice (Buona Vista CC)');

  const storesRes = (await app.inject({ method: 'GET', url: '/api/mart/stores', headers: authHeader(DAD) })).json();
  assert.equal(storesRes.stores.length, 3);
  assert.equal(storesRes.stores.find((s: any) => s.branch === 'Buona Vista CC').address, '36 Holland Drive');

  const imgRes = await app.inject({ method: 'GET', url: `/api/mart/receipts/${id1}/image`, headers: authHeader(MOM) });
  assert.equal(imgRes.statusCode, 200);

  const delRes = await app.inject({ method: 'DELETE', url: `/api/mart/receipts/${id1}`, headers: authHeader(DAD) });
  assert.equal(delRes.statusCode, 200);
  assert.equal(fs.existsSync(path.join(process.env.MART_DIR!, row1.filename)), false);
});

test('킹 탭은 승하·하람 공용이며 그 외 계정은 거절된다', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/king/summary', headers: authHeader(DAD) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/king/summary', headers: authHeader(MOM) })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/king/recordings', headers: authHeader(MOM) })).statusCode, 200);
  const denied = (await app.inject({ method: 'GET', url: '/api/king/summary', headers: authHeader(OTHER, 'member') })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);
});

test('킹 음성 업로드 · Range 재생 · 글자 변환 수정 · 삭제가 파일까지 정리된다', async () => {
  const bytes = Buffer.alloc(64, 7);
  const mp = buildMultipart({
    recordedAt: '2026-12-28 19:00:00',
    durationSec: '12.5',
    lat: '1.312',
    lng: '103.794',
  }, {
    field: 'file', name: 'king.m4a', type: 'audio/mp4', data: bytes,
  });

  const up = await app.inject({
    method: 'POST', url: '/api/king/recordings', payload: mp.payload,
    headers: { ...authHeader(DAD), 'content-type': mp.contentType },
  });
  assert.equal(up.statusCode, 201);
  const rec = up.json().recording;
  assert.equal(rec.transcriptStatus, 'pending');
  assert.equal(rec.durationSec, 12.5);
  assert.ok(rec.placeName && rec.placeName.length > 0);
  const row = db.prepare('SELECT filename FROM king_recordings WHERE id = ?').get(rec.id) as { filename: string };
  assert.equal(fs.existsSync(path.join(process.env.KING_DIR!, row.filename)), true);

  // Range 재생 확인
  const rangeRes = await app.inject({
    method: 'GET', url: `/api/king/recordings/${rec.id}/audio`,
    headers: { ...authHeader(DAD), range: 'bytes=0-15' },
  });
  assert.equal(rangeRes.statusCode, 206);
  assert.equal(rangeRes.headers['content-range'], 'bytes 0-15/64');
  assert.equal(rangeRes.rawPayload.length, 16);

  // 받아쓰기 업데이트 + 검색
  const patchRes = await app.inject({
    method: 'PATCH', url: `/api/king/recordings/${rec.id}`,
    headers: authHeader(DAD),
    payload: { transcript: '오늘 저녁에 양배추 사오기', transcriptStatus: 'done' },
  });
  assert.equal(patchRes.statusCode, 200);
  assert.equal(patchRes.json().recording.transcriptStatus, 'done');

  const listRes = (await app.inject({ method: 'GET', url: '/api/king/recordings?q=' + encodeURIComponent('양배추'), headers: authHeader(DAD) })).json();
  assert.equal(listRes.recordings.length, 1);

  const delRes = await app.inject({ method: 'DELETE', url: `/api/king/recordings/${rec.id}`, headers: authHeader(DAD) });
  assert.equal(delRes.statusCode, 200);
  assert.equal(fs.existsSync(path.join(process.env.KING_DIR!, row.filename)), false);
});

test('킹 비상 알림은 승하·하람이 누르면 본인 포함 2명 모두에게 보내고 그 외 계정은 거절된다', async () => {
  const rDad = await app.inject({ method: 'POST', url: '/api/king/alert', headers: authHeader(DAD) });
  assert.equal(rDad.statusCode, 200);
  assert.equal(rDad.json().targets, 2);

  const rMom = await app.inject({ method: 'POST', url: '/api/king/alert', headers: authHeader(MOM) });
  assert.equal(rMom.statusCode, 200);
  assert.equal(rMom.json().targets, 2);

  const denied = (await app.inject({ method: 'POST', url: '/api/king/alert', headers: authHeader(OTHER, 'member') })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);
});
