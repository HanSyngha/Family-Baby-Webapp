import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-upload-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';

const { default: db } = await import('../server/db.js');
const { registerAppRoutes } = await import('../server/routes/app.js');
const { registerLedgerRoutes, LEDGER_UPLOAD_DIR } = await import('../server/routes/ledger.js');

const app = Fastify();
await app.register(cookie);
await app.register(multipart);
registerAppRoutes(app);
registerLedgerRoutes(app);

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

function buildMultipart(fieldName: string, filename: string, contentType: string, content: Buffer) {
  const boundary = '----PeanutTestBoundary7MA4YWxkTrZu0gW';
  const head = Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, content, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

test('앱 버전 API: 관리자만 갱신 가능, force 플래그 및 URL 검증', async () => {
  const init = await app.inject({ method: 'GET', url: '/api/app/version' });
  assert.equal(init.statusCode, 200);
  assert.equal(init.json().versionCode, 0);
  assert.equal(init.json().force, false);

  const denied = (await app.inject({
    method: 'PUT',
    url: '/api/app/version',
    headers: authHeader(OTHER, 'member'),
    payload: { versionCode: 29, versionName: '2.16', force: true },
  })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);

  const badUrl = await app.inject({
    method: 'PUT',
    url: '/api/app/version',
    headers: authHeader(DAD),
    payload: { versionCode: 29, versionName: '2.16', url: 'javascript:alert(1)' },
  });
  assert.equal(badUrl.statusCode, 400);

  const ok = await app.inject({
    method: 'PUT',
    url: '/api/app/version',
    headers: authHeader(DAD),
    payload: { versionCode: 29, versionName: '2.16', notes: '업데이트 안내', force: true },
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().versionCode, 29);
  assert.equal(ok.json().force, true);
  assert.match(ok.json().url, /^https:\/\/play\.google\.com/);

  const after = (await app.inject({ method: 'GET', url: '/api/app/version' })).json();
  assert.equal(after.versionCode, 29);
  assert.equal(after.versionName, '2.16');
  assert.equal(after.force, true);
});

test('결제내역 스샷 업로드: 승하(1) 전용 · 중복 제거(00:00 포함, 다른 시각 보존) · 삭제 시 지출 보존', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const mp1 = buildMultipart('file', 'shot1.png', 'image/png', pngBytes);

  // 권한 확인: 하람·제3자 거절
  assert.equal((await app.inject({
    method: 'POST', url: '/api/ledger/uploads',
    headers: { ...authHeader(MOM), ...mp1.headers }, payload: mp1.payload,
  })).statusCode, 404);
  const deniedOther = (await app.inject({
    method: 'GET', url: '/api/ledger/uploads', headers: authHeader(OTHER, 'member'),
  })).statusCode;
  assert.equal(deniedOther === 403 || deniedOther === 404, true);

  // 승하 업로드
  const up1 = await app.inject({
    method: 'POST', url: '/api/ledger/uploads',
    headers: { ...authHeader(DAD), ...mp1.headers }, payload: mp1.payload,
  });
  assert.equal(up1.statusCode, 201);
  const u1 = up1.json().upload;
  assert.equal(u1.status, 'pending');
  assert.equal(fs.readdirSync(LEDGER_UPLOAD_DIR).length, 1);

  // 기존 DB 지출 미리 1건 삽입 (12-21 17:58, Gardens by the Bay, 57.80)
  db.prepare(`
    INSERT INTO ledger_entries (spentAt, merchant, category, amountCents, source, country)
    VALUES ('2026-12-21 17:58', 'Gardens by the Bay', '기타', 5780, 'MASTER', '싱가포르')
  `).run();
  // 기존 날짜만 있는 지출 1건 삽입 (12-22 00:00, BUS/MRT, 4.32)
  db.prepare(`
    INSERT INTO ledger_entries (spentAt, merchant, category, amountCents, source, country)
    VALUES ('2026-12-22 00:00', 'BUS/MRT', '교통', 432, 'SGD 지갑', '싱가포르')
  `).run();

  // 분석 결과 반영:
  // 1) 17:58 Gardens -> 기존과 중복(제외)
  // 2) 18:09 Gardens -> 11분 차이(신규 등록!)
  // 3) 12-22 09:10 BUS/MRT -> 기존 00:00과 중복(제외)
  // 4) 12-28 18:02 FairPrice 46.29 -> 신규 등록!
  // 5) 12-28 18:02 FairPrice 46.29 -> 같은 스샷 내 완전 중복(제외)
  // 6) 음수/0원 항목 -> 무시(parseNewEntry 실패)
  const an1 = await app.inject({
    method: 'PUT',
    url: `/api/ledger/uploads/${u1.id}/analysis`,
    headers: authHeader(DAD),
    payload: {
      status: 'done',
      entries: [
        { spentAt: '2026-12-21 17:59', merchant: 'Gardens by the Bay', category: '기타', amount: 57.80 },
        { spentAt: '2026-12-21 18:09', merchant: 'Gardens by the Bay', category: '기타', amount: 57.80 },
        { spentAt: '2026-12-22 09:10', merchant: 'Bus / MRT', category: '교통', amount: 4.32 },
        { spentAt: '2026-12-28 18:02', merchant: 'FairPrice', category: '장보기', amount: 46.29 },
        { spentAt: '2026-12-28 18:02', merchant: 'FairPrice', category: '장보기', amount: 46.29 },
        { spentAt: '2026-12-28 19:00', merchant: 'Top-up', category: '기타', amount: -10 },
      ],
    },
  });
  assert.equal(an1.statusCode, 200);
  const res1 = an1.json().upload;
  assert.equal(res1.status, 'done');
  assert.equal(res1.extractedCount, 5);
  assert.equal(res1.insertedCount, 2);
  assert.equal(res1.skippedCount, 3);

  const countAfter = (db.prepare('SELECT COUNT(*) AS c FROM ledger_entries').get() as { c: number }).c;
  assert.equal(countAfter, 4); // 기존 2 + 신규 2

  // 업로드 기록 삭제 시 스샷 파일만 지우고 ledger_entries는 보존
  const del = await app.inject({ method: 'DELETE', url: `/api/ledger/uploads/${u1.id}`, headers: authHeader(DAD) });
  assert.equal(del.statusCode, 200);
  assert.equal(fs.readdirSync(LEDGER_UPLOAD_DIR).length, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS c FROM ledger_entries').get() as { c: number }).c, 4);
});
