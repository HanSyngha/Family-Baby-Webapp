import db from './db.js';
import { haversineKm } from './geo-places.js';
import type { StoryChapter, StoryLeg, StoryMode, StoryStop } from './routes/story-route.js';

// 우리 이야기 지도의 '집': 누가 언제 어디 살았는지. 집에서 나서고, 데리러 가고, 데려다주고, 돌아오는 길을 장 앞뒤에 붙인다.
// 실제 주소는 이 테이블에만 있다(저장소가 공개라 코드에 적지 않는다).
db.exec(`
  CREATE TABLE IF NOT EXISTS story_homes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    label TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    fromDate TEXT NOT NULL,
    toDate TEXT
  )
`);

export type StoryHome = { userId: number; label: string; lat: number; lng: number; fromDate: string; toDate: string | null };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NEAR_HOME_KM = 0.7;
const AIRPORT = {
  overseas: { label: '인천국제공항', lat: 37.4602, lng: 126.4407 },
  jeju: { label: '김포공항', lat: 37.5587, lng: 126.7945 },
};

export function listStoryHomes(): StoryHome[] {
  return db.prepare('SELECT userId, label, lat, lng, fromDate, toDate FROM story_homes ORDER BY fromDate, userId').all() as StoryHome[];
}

export function saveStoryHomes(input: unknown): boolean {
  if (!Array.isArray(input) || input.length > 50) return false;
  const ok = input.every(h => h && Number.isInteger(h.userId) && typeof h.label === 'string' && h.label.trim() && h.label.length <= 60
    && Number.isFinite(h.lat) && Math.abs(h.lat) <= 90 && Number.isFinite(h.lng) && Math.abs(h.lng) <= 180
    && DATE_RE.test(h.fromDate) && (h.toDate == null || DATE_RE.test(h.toDate)));
  if (!ok) return false;
  db.transaction(() => {
    db.prepare('DELETE FROM story_homes').run();
    const ins = db.prepare('INSERT INTO story_homes (userId, label, lat, lng, fromDate, toDate) VALUES (?, ?, ?, ?, ?, ?)');
    for (const h of input as StoryHome[]) ins.run(h.userId, h.label.trim(), h.lat, h.lng, h.fromDate, h.toDate ?? null);
  })();
  return true;
}

const homeOf = (homes: StoryHome[], userId: number, date: string) =>
  homes.find(h => h.userId === userId && h.fromDate <= date && (h.toDate == null || h.toDate >= date)) ?? null;
const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, km = NEAR_HOME_KM) => haversineKm(a.lat, a.lng, b.lat, b.lng) <= km;

function point(p: { label: string; lat: number; lng: number }, at: string, role: StoryStop['role'], who: number[]): StoryStop {
  return { lat: p.lat, lng: p.lng, label: p.label, from: at, to: at, count: 0, items: [], role, who };
}

/** 운전하는 사람(driver)이 자기 집에서 나와 다른 사람(rider)을 태우고, 끝나면 데려다주고 돌아온다. 같이 살면 함께 나갔다 함께 돌아온다. */
export function attachHomes(ch: StoryChapter, homes: StoryHome[], driver: number, rider: number, inKorea: (lat: number, lng: number) => boolean): StoryChapter {
  const both = [driver, rider];
  const startD = homeOf(homes, driver, ch.date), startR = homeOf(homes, rider, ch.date);
  const endD = homeOf(homes, driver, ch.endDate), endR = homeOf(homes, rider, ch.endDate);
  const first = ch.stops[0], last = ch.stops[ch.stops.length - 1];
  const airport = (s: StoryStop) => !inKorea(s.lat, s.lng) ? AIRPORT.overseas : s.lat < 33.7 ? AIRPORT.jeju : null;

  const before: { stop: StoryStop; mode: StoryMode }[] = [];
  if (startD && startR) {
    if (near(startD, startR)) {
      if (!near(startD, first)) before.push({ stop: point(startD, first.from, 'home', both), mode: 'car' });
    } else {
      before.push({ stop: point(startD, first.from, 'home', [driver]), mode: 'car' });
      if (!near(startR, first)) before.push({ stop: point(startR, first.from, 'pickup', both), mode: 'car' });
    }
    const ap = airport(first);
    if (ap) before.push({ stop: point(ap, first.from, 'transit', both), mode: 'plane' });
  }
  const after: { stop: StoryStop; mode: StoryMode }[] = [];
  if (endD && endR) {
    const ap = airport(last);
    if (ap) after.push({ stop: point(ap, last.to, 'transit', both), mode: 'plane' });
    if (near(endD, endR)) {
      if (!near(endD, last)) after.push({ stop: point(endD, last.to, 'home', both), mode: 'car' });
    } else {
      if (!near(endR, last)) after.push({ stop: point(endR, last.to, 'dropoff', [driver]), mode: 'car' });
      after.push({ stop: point(endD, last.to, 'home', [driver]), mode: 'car' });
    }
  }
  if (!before.length && !after.length) return ch;

  const stops = [...before.map(b => b.stop), ...ch.stops.map(s => ({ ...s, who: both })), ...after.map(a => a.stop)];
  const legs: StoryLeg[] = [
    ...before.map((b, i) => ({ from: i, to: i + 1, mode: b.mode })),
    ...ch.legs.map(l => ({ ...l, from: l.from + before.length, to: l.to + before.length })),
    ...after.map((a, i) => ({ from: before.length + ch.stops.length - 1 + i, to: before.length + ch.stops.length + i, mode: a.mode })),
  ];
  return { ...ch, stops, legs };
}

/** 따로 살다가 같은 집으로 합친 날들. */
export function moveInDays(homes: StoryHome[], driver: number, rider: number): { date: string; from: StoryHome; driverFrom: StoryHome | null; to: StoryHome }[] {
  const out = [];
  for (const h of homes.filter(x => x.userId === rider)) {
    const prevDay = new Date(Date.parse(`${h.fromDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const from = homeOf(homes, rider, prevDay), driverFrom = homeOf(homes, driver, prevDay), d = homeOf(homes, driver, h.fromDate);
    if (from && d && near(d, h) && !(driverFrom && near(driverFrom, from))) out.push({ date: h.fromDate, from, driverFrom, to: h });
  }
  return out;
}
