import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

// db.ts는 실행한 폴더의 data/를 연다 → 빈 임시 폴더로 옮긴 뒤에 불러온다. 내용은 전부 지어낸 것이다.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-repeat-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';
const { default: db } = await import('../server/db.js');
const { registerInteractionRoutes } = await import('../server/routes/interaction.js');
const { registerTodoRoutes } = await import('../server/routes/todo.js');
const { registerCalendarRoutes } = await import('../server/routes/calendar.js');

const app = Fastify();
await app.register(cookie);
registerInteractionRoutes(app);
registerTodoRoutes(app);
registerCalendarRoutes(app);
const [DAD, MOM] = [1, 3];
for (const id of [DAD, MOM]) db.prepare("INSERT INTO users (id, provider, providerId, name, role) VALUES (?, 'test', ?, ?, 'master')").run(id, String(id), `사람${id}`);

test.after(async () => {
  await app.close();
  db.close();
  process.chdir(repo);
  // 윈도우는 열려 있는 DB 파일을 못 지운다(EBUSY). 임시 폴더라 남아도 된다.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

const call = (who: number, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({
  method, url, payload,
  headers: { authorization: `Bearer ${jwt.sign({ userId: who, role: 'master' }, 'test-secret', { audience: 'peanut-family' })}` },
});
let seq = 0;
const photo = (visibility: string) => Number(db.prepare(`INSERT INTO media (uploaderId, ownerId, filename, originalName, mimeType, type, size, hash, createdAt, visibility)
  VALUES (?, ?, ?, 'x.jpg', 'image/jpeg', 'image', 1, ?, '2020-01-01 10:00:00', ?)`).run(DAD, visibility === 'private' ? DAD : null, `f${++seq}.jpg`, `h${seq}`, visibility).lastInsertRowid);

test('남의 개인공간 사진에는 좋아요도 댓글도 읽기도 안 되고, 주인은 된다', async () => {
  const mine = photo('private'), shared = photo('shared');
  for (const [method, url, body] of [['POST', 'like', {}], ['POST', 'favorite', {}], ['POST', 'view', {}], ['POST', 'share', {}], ['GET', 'comments', undefined], ['POST', 'comments', { content: '안녕' }]] as const) {
    assert.equal((await call(MOM, method, `/api/media/${mine}/${url}`, body)).statusCode, 404, `남의 것 ${url}`);
    assert.equal((await call(DAD, method, `/api/media/${mine}/${url}`, body)).statusCode, 200, `내 것 ${url}`);
    assert.equal((await call(MOM, method, `/api/media/${shared}/${url}`, body)).statusCode, 200, `공유 ${url}`);
    assert.equal((await call(MOM, method, `/api/media/999999/${url}`, body)).statusCode, 404, `없는 것 ${url}`);
  }
  assert.equal((db.prepare('SELECT count(*) n FROM comments WHERE mediaId = ?').get(mine) as any).n, 1);
});

test('비공개 할일을 끝내면 노트와 새 토픽도 비공개이고, 공개 할일은 그 토픽을 쓰지 않는다', async () => {
  const finish = async (title: string, isPrivate: boolean) => {
    const { id } = (await call(DAD, 'POST', '/api/todos', { title, isPrivate })).json();
    assert.equal((await call(DAD, 'PUT', `/api/todos/${id}`, { status: 'done' })).statusCode, 200);
    for (let i = 0; i < 50; i++) {
      const note = db.prepare('SELECT n.isPrivate, t.isPrivate AS topicPrivate FROM notes n JOIN note_topics t ON t.id = n.topicId WHERE n.todoId = ?').get(id) as any;
      if (note) return { ...note };
      await new Promise(r => setTimeout(r, 20));
    }
    assert.fail('노트가 안 생김');
  };
  assert.deepEqual(await finish('선물 고르기', true), { isPrivate: 1, topicPrivate: 1 });
  assert.deepEqual(await finish('장보기', false), { isPrivate: 0, topicPrivate: 0 });
});

const daysIn = async (month: string) => (await call(DAD, 'GET', `/api/calendar/events?month=${month}`)).json().map((e: any) => `${e.title} ${e.startAt.slice(8, 16)}~${e.endAt.slice(8, 16)}`);

test('반복 일정의 뒤 회차를 고쳐도 앞 회차가 남는다', async () => {
  const { id } = (await call(DAD, 'POST', '/api/calendar/events', {
    title: '운동', startAt: '2020-06-01 10:00:00', endAt: '2020-06-01 11:00:00', recurrence: { type: 'weekly', interval: 1, endDate: '2020-06-22' },
  })).json();
  const third = { occurrenceStartAt: '2020-06-15 10:00:00' };

  await call(DAD, 'PUT', `/api/calendar/events/${id}`, { ...third, title: '수영', startAt: '2020-06-15 10:00:00', endAt: '2020-06-15 11:00:00' });
  assert.deepEqual(await daysIn('2020-06'), ['수영 01 10:00~01 11:00', '수영 08 10:00~08 11:00', '수영 15 10:00~15 11:00', '수영 22 10:00~22 11:00']);

  // 셋째 회차에서 하루 뒤 9시~9시 반으로 옮기면 모두 같은 만큼 옮겨진다(끝나는 날은 그대로라 넷째는 빠진다)
  await call(DAD, 'PUT', `/api/calendar/events/${id}`, { ...third, startAt: '2020-06-16 09:00:00', endAt: '2020-06-16 09:30:00' });
  assert.deepEqual(await daysIn('2020-06'), ['수영 02 09:00~02 09:30', '수영 09 09:00~09 09:30', '수영 16 09:00~16 09:30']);

  // 반복을 끄면 연 회차 하나만 그 날짜에 남는다
  await call(DAD, 'PUT', `/api/calendar/events/${id}`, { occurrenceStartAt: '2020-06-09 09:00:00', startAt: '2020-06-09 09:00:00', endAt: '2020-06-09 09:30:00', recurrence: null });
  assert.deepEqual(await daysIn('2020-06'), ['수영 09 09:00~09 09:30']);
});

test('해마다 반복하는 종일 일정은 내년 회차를 고쳐도 올해가 남는다', async () => {
  const { id } = (await call(DAD, 'POST', '/api/calendar/events', { title: '생일', startAt: '2021-03-05 00:00:00', endAt: '2021-03-05 23:59:59', allDay: true, recurrence: { type: 'yearly', interval: 1 } })).json();
  await call(DAD, 'PUT', `/api/calendar/events/${id}`, { occurrenceStartAt: '2022-03-05 00:00:00', title: '생신', startAt: '2022-03-05 00:00:00', endAt: '2022-03-05 23:59:59' });
  assert.deepEqual(await daysIn('2021-03'), ['생신 05 00:00~05 23:59']);
  assert.deepEqual(await daysIn('2022-03'), ['생신 05 00:00~05 23:59']);
});
