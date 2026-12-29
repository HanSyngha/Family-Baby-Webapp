import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mood-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';
process.env.NAMKONG_SONG_PATH = path.join(dir, 'namkong-song.m4a');

const { default: db } = await import('../server/db.js');
const { registerMoodRoutes } = await import('../server/routes/mood.js');
const { buildFcmDataMessage } = await import('../server/fcm.js');

const app = Fastify();
await app.register(cookie);
await app.register(multipart);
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

test('남콩 카드는 승하(1)만 보내고, 하람(3)의 pending 조회 → 확인 처리로 1회 소진된다', async () => {
  // 권한 확인: 하람·제3자는 발송/이력 불가
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/mood/cards', headers: authHeader(MOM), payload: { cardKey: 'apology' } })).statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/mood/cards', headers: authHeader(MOM) })).statusCode,
    404,
  );
  const otherSend = (await app.inject({
    method: 'POST',
    url: '/api/mood/cards',
    headers: authHeader(OTHER, 'member'),
    payload: { cardKey: 'heart' },
  })).statusCode;
  assert.equal(otherSend === 403 || otherSend === 404, true);

  // 잘못된 카드 키 거절
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/mood/cards', headers: authHeader(DAD), payload: { cardKey: 'invalid' } })).statusCode,
    400,
  );

  // 승하가 그랜절 발송 (화해쏭 포함)
  const sent = await app.inject({
    method: 'POST',
    url: '/api/mood/cards',
    headers: authHeader(DAD),
    payload: { cardKey: 'bow', withSong: true },
  });
  assert.equal(sent.statusCode, 201);
  const card = sent.json().card;
  assert.equal(card.senderId, DAD);
  assert.equal(card.targetId, MOM);
  assert.equal(card.withSong, true);
  assert.equal(card.status, 'pending');
  assert.equal(card.message, '남콩 님께서 엉덩이를 하늘 높이 들어 머리의 상대적 낮음을 표현하셨습니다');

  // 하람 pending 조회 → 카드 반환
  const p1 = await app.inject({ method: 'GET', url: '/api/mood/cards/pending', headers: authHeader(MOM) });
  assert.equal(p1.statusCode, 200);
  assert.equal(p1.json().card?.id, card.id);
  assert.equal(p1.json().card?.withSong, true);

  // 승하 pending 조회 → null (타깃이 아님)
  const pdad = await app.inject({ method: 'GET', url: '/api/mood/cards/pending', headers: authHeader(DAD) });
  assert.equal(pdad.statusCode, 200);
  assert.equal(pdad.json().card, null);

  // 하람 확인(seen) 처리
  const seen = await app.inject({ method: 'POST', url: `/api/mood/cards/${card.id}/seen`, headers: authHeader(MOM) });
  assert.equal(seen.statusCode, 200);
  assert.equal(seen.json().card.status, 'seen');
  assert.ok(seen.json().card.seenAt);

  // 다시 pending 조회 → null
  const p2 = await app.inject({ method: 'GET', url: '/api/mood/cards/pending', headers: authHeader(MOM) });
  assert.equal(p2.statusCode, 200);
  assert.equal(p2.json().card, null);

  // 승하 보낸 목록에 seen 상태로 표시
  const list = await app.inject({ method: 'GET', url: '/api/mood/cards', headers: authHeader(DAD) });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json().cards[0].id, card.id);
  assert.equal(list.json().cards[0].status, 'seen');
  assert.equal(list.json().cards[0].withSong, true);
});

test('남콩 화해쏭 음원: 승하(1)만 업로드, 승하·하람 스트리밍(Range 포함), 그 외 거절', async () => {
  const init = (await app.inject({ method: 'GET', url: '/api/mood/song/status', headers: authHeader(DAD) })).json();
  assert.equal(init.hasSong, false);

  const boundary = '----SongBoundary123';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="song.m4a"\r\nContent-Type: audio/mp4\r\n\r\n`),
    Buffer.from('fake-audio-bytes-0123456789'),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const headers = { 'content-type': `multipart/form-data; boundary=${boundary}` };

  // 하람 업로드 거절
  assert.equal((await app.inject({ method: 'PUT', url: '/api/mood/song', headers: { ...authHeader(MOM), ...headers }, payload })).statusCode, 404);
  // 승하 업로드 성공
  const up = await app.inject({ method: 'PUT', url: '/api/mood/song', headers: { ...authHeader(DAD), ...headers }, payload });
  assert.equal(up.statusCode, 200);
  assert.equal(up.json().ok, true);

  const st = (await app.inject({ method: 'GET', url: '/api/mood/song/status', headers: authHeader(MOM) })).json();
  assert.equal(st.hasSong, true);

  // Range 206 스트리밍
  const stream = await app.inject({
    method: 'GET', url: '/api/mood/song',
    headers: { ...authHeader(MOM), range: 'bytes=0-3' },
  });
  assert.equal(stream.statusCode, 206);
  assert.equal(stream.rawPayload.toString(), 'fake');

  const denied = (await app.inject({ method: 'GET', url: '/api/mood/song', headers: authHeader(OTHER, 'member') })).statusCode;
  assert.equal(denied === 403 || denied === 404, true);
});

test('buildFcmDataMessage는 notification 없이 HIGH 우선순위 data-only 페이로드를 만든다', () => {
  const payload = buildFcmDataMessage('tok-123', {
    type: 'namkong_card',
    cardId: '42',
    cardKey: 'apology',
    message: '남콩 님께서 사과를 보내셨습니다',
    withSong: '1',
  });
  assert.equal(payload.message.token, 'tok-123');
  assert.equal((payload.message as any).notification, undefined);
  assert.equal(payload.message.android.priority, 'HIGH');
  assert.deepEqual(payload.message.data, {
    type: 'namkong_card',
    cardId: '42',
    cardKey: 'apology',
    message: '남콩 님께서 사과를 보내셨습니다',
    withSong: '1',
  });
});
