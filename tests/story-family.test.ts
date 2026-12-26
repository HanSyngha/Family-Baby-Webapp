import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';
import { buildStoryTimeline } from '../src/components/storymap/timeline.js';

// db.ts는 실행한 폴더의 data/를 연다 → 빈 임시 폴더로 옮긴 뒤에 불러온다. 날짜·장소·좌표는 전부 지어낸 것이다.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-family-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';
const { default: db } = await import('../server/db.js');
const { clearStoryRouteCache, registerStoryRouteRoutes } = await import('../server/routes/story-route.js');
const { registerMovesRoutes } = await import('../server/routes/moves.js');

const app = Fastify();
await app.register(cookie);
registerStoryRouteRoutes(app);
registerMovesRoutes(app);
const [DAD, MOM, RELATIVE] = [1, 3, 5];
for (const id of [DAD, MOM, RELATIVE]) db.prepare("INSERT INTO users (id, provider, providerId, name, role) VALUES (?, 'test', ?, ?, 'member')").run(id, String(id), `사람${id}`);
db.prepare("UPDATE babies SET birthDate = '2020-06-10'").run();

test.after(async () => {
  await app.close();
  db.close();
  process.chdir(repo);
  // 윈도우는 열려 있는 DB 파일을 못 지운다(EBUSY). 임시 폴더라 남아도 된다.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

const HOME = [36.0, 128.0], HOSPITAL = [36.03, 128.0], PARK = [36.1, 128.1], CAFE = [36.2, 128.1], OFFICE = [36.5, 128.5];
const SG_A = [1.3, 103.8], SG_B = [1.35, 103.9], AIRPORT = [30.0, 120.0];

let seq = 0;
/** 5분 간격으로 count장. people = 사진에 보이는 사람 */
function shoot(who: number, at: string, [lat, lng]: number[], label: string | null, count = 3, people: number[] = []) {
  const ids: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = new Date(Date.parse(`${at.replace(' ', 'T')}:00Z`) + i * 5 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
    const id = Number(db.prepare(`INSERT INTO media (uploaderId, filename, originalName, mimeType, type, size, hash, createdAt, visibility)
      VALUES (?, ?, 'x.jpg', 'image/jpeg', 'image', 1, ?, ?, 'shared')`).run(who, `f${++seq}.jpg`, `h${seq}`, t).lastInsertRowid);
    db.prepare("INSERT INTO media_places (mediaId, lat, lng, label, source) VALUES (?, ?, ?, ?, 'exif')").run(id, lat, lng, label);
    for (const p of people) db.prepare('INSERT INTO media_people (mediaId, userId) VALUES (?, ?)').run(id, p);
    ids.push(id);
  }
  return ids;
}
async function story() {
  clearStoryRouteCache();
  const token = jwt.sign({ userId: DAD, role: 'master' }, 'test-secret', { audience: 'peanut-family' });
  const res = await app.inject({ url: '/api/story-route', headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.statusCode, 200);
  return res.json();
}
type Chapter = Awaited<ReturnType<typeof story>>['chapters'][number];
const chapter = async (date: string): Promise<Chapter> => (await story()).chapters.find((c: Chapter) => c.date === date);
const places = (c: Chapter) => c.stops.map((s: any) => s.role ?? s.label);

beforeEach(() => {
  for (const t of ['media_people', 'travel_log_items', 'media_places', 'media', 'travel_logs', 'story_homes']) db.prepare(`DELETE FROM ${t}`).run();
  for (const u of [DAD, MOM]) db.prepare("INSERT INTO story_homes (userId, label, lat, lng, fromDate, toDate) VALUES (?, '우리집', ?, ?, '2020-01-01', '2020-09-30')").run(u, ...HOME);
});

test('집에서만 찍은 날과 두 장만 나가서 찍은 날은 장이 없고, 나간 날은 집에서 나섰다 돌아온다', async () => {
  shoot(MOM, '2020-07-01 10:00', HOME, '우리집', 10);
  shoot(MOM, '2020-07-02 10:00', HOME, '우리집');
  shoot(MOM, '2020-07-02 14:00', PARK, '공원', 2);
  shoot(MOM, '2020-07-03 09:00', HOME, '우리집');
  shoot(MOM, '2020-07-03 14:00', PARK, '공원');
  const { chapters, birthDate } = await story();
  assert.equal(birthDate, '2020-06-10');
  assert.deepEqual(chapters.map((c: Chapter) => c.key), ['family:2020-07-03']);
  assert.deepEqual(places(chapters[0]), ['home', '공원', 'home']);
  assert.deepEqual(chapters[0].legs.map((l: any) => l.mode), ['car', 'car']);
  assert.deepEqual([chapters[0].title, chapters[0].count], ['공원', 3]);
});

test('두 사람이 따로 있던 날은 엄마 길만, 아빠 사진은 45분·300m 안에서 겹칠 때만', async () => {
  // 엄마가 공원에 있는 사이 아빠는 회사에 있었다(아빠 사진이 더 많다)
  shoot(MOM, '2020-07-01 10:00', PARK, '공원');
  shoot(DAD, '2020-07-01 10:10', OFFICE, '회사', 9);
  shoot(MOM, '2020-07-01 12:00', CAFE, '카페');
  const apart = await chapter('2020-07-01');
  assert.deepEqual(places(apart), ['home', '공원', '카페', 'home']);
  assert.deepEqual(apart.stops[0].who, [MOM]);
  // 저녁에 공원에서 만난 날: 회사는 빼고 공원의 아빠 사진만, 두 시간 뒤 사진은 뺀다
  shoot(DAD, '2020-07-05 10:00', OFFICE, '회사', 5);
  shoot(MOM, '2020-07-05 18:00', PARK, '공원');
  shoot(DAD, '2020-07-05 18:20', PARK, '공원', 2);
  shoot(DAD, '2020-07-05 21:00', PARK, '공원', 1);
  const met = await chapter('2020-07-05');
  assert.deepEqual(places(met), ['home', '공원', 'home']);
  assert.deepEqual([met.count, met.stops[0].who], [5, [DAD, MOM]]);
  // 아빠가 찍었어도 엄마가 보이면 함께 있던 것이다
  shoot(DAD, '2020-07-08 10:00', CAFE, '카페', 3, [MOM]);
  assert.deepEqual(places(await chapter('2020-07-08')), ['home', '카페', 'home']);
  // 아빠 사진만 있는 날과 친척이 올린 사진은 쓰지 않는다
  shoot(DAD, '2020-07-09 10:00', OFFICE, '회사', 9);
  shoot(RELATIVE, '2020-07-10 10:00', PARK, '공원', 9);
  assert.equal(await chapter('2020-07-09'), undefined);
  assert.equal(await chapter('2020-07-10'), undefined);
});

test('이동 중에 찍은 사진은 머문 곳이 아니고, 같은 두 곳을 두 번 넘게 오가지 않는다', async () => {
  shoot(MOM, '2020-07-01 10:00', PARK, '공원');
  ['차 안 (고속도로)', '카페 가는 길', '가 → 나 비행기 안', 'MRT (시험역 → 가짜역)'].forEach((label, i) => shoot(MOM, `2020-07-01 1${i + 1}:00`, OFFICE, label));
  shoot(MOM, '2020-07-01 16:00', CAFE, '카페 산책길');
  assert.deepEqual(places(await chapter('2020-07-01')), ['home', '공원', '카페 산책길', 'home']);
  [PARK, CAFE, PARK, CAFE].forEach((p, i) => shoot(MOM, `2020-07-02 1${i}:00`, p, p === PARK ? '공원' : '카페'));
  assert.deepEqual(places(await chapter('2020-07-02')), ['home', '공원', '카페', '공원', 'home']);
});

test('태어난 날은 장 하나, 병원에서 잔 날들은 장이 없고 퇴원할 때 집으로 온다', async () => {
  shoot(DAD, '2020-06-10 09:00', HOSPITAL, '튼튼병원', 2);
  for (const d of ['11', '12', '13']) shoot(MOM, `2020-06-${d} 10:00`, HOSPITAL, '튼튼병원', 4);
  shoot(MOM, '2020-06-13 20:00', HOME, '우리집');
  const { chapters } = await story();
  assert.deepEqual(chapters.map((c: Chapter) => [c.key, c.title, c.place, places(c)]), [
    ['birth:2020-06-10', '설이가 태어난 날', '튼튼병원', ['home', '튼튼병원']],
    ['family:2020-06-13', '튼튼병원', '튼튼병원', ['튼튼병원', 'home']],
  ]);
});

test('싱가포르: 집을 몰라도 그려지고 기차로 다닌다, 하룻밤 사이 먼 곳은 비행기로, 집을 넣으면 집에서 나선다', async () => {
  shoot(MOM, '2020-10-01 20:00', AIRPORT, '경유 공항');
  shoot(MOM, '2020-10-02 09:00', SG_A, '숙소');
  shoot(MOM, '2020-10-02 15:00', SG_B, '식물원');
  shoot(MOM, '2020-10-03 09:00', SG_A, '숙소', 9); // 집을 모르고 움직임도 없는 날
  const { chapters } = await story();
  assert.deepEqual(chapters.map((c: Chapter) => c.date), ['2020-10-02']);
  assert.deepEqual(places(chapters[0]), ['transit', '숙소', '식물원']);
  assert.deepEqual(chapters[0].legs.map((l: any) => l.mode), ['plane', 'train']);
  for (const u of [DAD, MOM]) db.prepare("INSERT INTO story_homes (userId, label, lat, lng, fromDate) VALUES (?, '새집', ?, ?, '2020-10-02')").run(u, ...SG_A);
  shoot(MOM, '2020-10-05 15:00', SG_B, '식물원');
  const day = await chapter('2020-10-05');
  assert.deepEqual([places(day), day.legs.map((l: any) => l.mode)], [['home', '식물원', 'home'], ['train', 'train']]);
  assert.equal(await chapter('2020-10-03'), undefined);
  // 새집에서 떠나는 여행에는 한국 공항도 우리 차도 끼지 않는다
  const logId = db.prepare("INSERT INTO travel_logs (scope, title, startDate, endDate) VALUES ('shared', '바다 여행', '2020-10-10', '2020-10-11')").run().lastInsertRowid;
  for (const id of shoot(MOM, '2020-10-10 15:00', AIRPORT, '바다', 6)) db.prepare('INSERT INTO travel_log_items (logId, mediaId) VALUES (?, ?)').run(logId, id);
  const trip = await chapter('2020-10-10');
  assert.deepEqual([places(trip), trip.legs.map((l: any) => l.mode)], [['home', '바다', 'home'], ['plane', 'plane']]);
});

test('태어나기 전 장은 태어난 뒤 사진이 늘어도 내용도 재생 시간도 그대로다', async () => {
  for (let d = 10; d < 28; d++) {
    shoot(MOM, `2020-04-${d} 10:00`, PARK, '공원', 4);
    shoot(DAD, `2020-04-${d} 15:00`, CAFE, '카페', 4);
  }
  const before = (await story()).chapters;
  assert.equal(before.length, 18);
  for (let d = 10; d < 28; d++) shoot(MOM, `2020-07-${d} 10:00`, d % 2 ? PARK : CAFE, '나들이', 4);
  db.prepare("INSERT INTO travel_logs (scope, title, startDate, endDate) VALUES ('shared', '여행', '2020-07-20', '2020-07-21')").run();
  const after = (await story()).chapters;
  assert.equal(after.length, 18 + 16); // 여행 기간 이틀은 하루 장을 만들지 않는다
  assert.equal(JSON.stringify(after.slice(0, 18)), JSON.stringify(before));
  const tl = buildStoryTimeline(before, 'story'), all = buildStoryTimeline(after, 'story');
  assert.deepEqual(all.segments.slice(0, tl.segments.length), tl.segments);
  assert.ok(all.totalSec > tl.totalSec);
});

test('같은 이름이 이어지면 한 곳으로, 이름 안 적은 사진은 바로 옆 장소에 합친다', async () => {
  shoot(MOM, '2020-09-01 10:00', SG_B, '넓은 공원', 3);
  shoot(MOM, '2020-09-01 11:00', [1.36, 103.9], '넓은 공원', 5);
  shoot(MOM, '2020-09-01 12:00', [1.4, 103.8], '식물원', 3);
  shoot(MOM, '2020-09-01 13:00', [1.407, 103.8], null, 4);
  shoot(MOM, '2020-09-03 10:00', SG_B, '넓은 공원', 3);
  shoot(MOM, '2020-09-03 13:00', SG_A, null, 2);
  const spots = (c: Chapter) => c.stops.filter((s: { role?: string }) => !s.role);
  const merged = await chapter('2020-09-01');
  assert.deepEqual(spots(merged).map((s: { label: string; count: number }) => [s.label, s.count]), [['넓은 공원', 8], ['식물원', 7]]);
  assert.equal(merged.legs.length, merged.stops.length - 1);
  assert.equal(spots(await chapter('2020-09-03')).length, 2); // 멀리 떨어진 곳은 이름을 안 적었어도 남는다
});
