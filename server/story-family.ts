import { haversineKm, resolveAutoName } from './geo-places.js';
import { buildStopsAndLegs, dedupePoints, mostFrequentLabel, parseTsMs, type MediaPoint, type StoryChapter, type StoryMode, type StoryStop } from './routes/story-route.js';
import { dayBefore, homeOf, near, point, type StoryHome } from './story-homes.js';

// 설이가 태어난 뒤의 하루 장: 아기와 다닌 길 하나를 따라, 집 밖으로 나간 날만 만든다.

/** 관리자 두 사람이 올린 사진. people = 사진에 보이는 사람 id('1,3'). */
export type FamilyPoint = MediaPoint & { uploaderId: number; people: string | null };

const MIN_OUT_PHOTOS = 3;
const MAX_STOPS = 4;
const STOP_RADIUS_KM = 0.5;
const SAME_PLACE_KM = 1.5;
const TOGETHER_KM = 0.3;
const TOGETHER_MS = 45 * 60_000;
const FAR_KM = 500; // 하룻밤 사이 이보다 멀리 가 있으면 비행기를 탄 것이다
const ON_THE_WAY_RE = /^차 안|(가는|오는) 길|비행기 안|^MRT \(/; // 이동 중에 찍은 사진은 머문 곳이 아니다

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineKm(a.lat, a.lng, b.lat, b.lng);
const inSingapore = (p: { lat: number; lng: number }) => p.lat > 1.15 && p.lat < 1.48 && p.lng > 103.6 && p.lng < 104.1;
const groundMode = (a: StoryStop, b: StoryStop): StoryMode => inSingapore(a) && inSingapore(b) ? 'train' : 'car'; // 싱가포르에는 우리 차가 없다

/**
 * 아기는 엄마와 있다고 보고, 엄마가 찍었거나 엄마가 보이는 사진을 따라간다.
 * 아빠 사진은 그 길과 45분·300m 안에서 겹칠 때만 넣는다(출근·출장 중인 아빠와 섞여 지도가 왔다 갔다 하지 않게).
 */
export function familyPath(day: FamilyPoint[], dad: number, mom: number): { pts: FamilyPoint[]; who: number[] } {
  const has = (p: FamilyPoint, id: number) => p.uploaderId === id || !!p.people?.split(',').includes(String(id));
  const withMom = day.filter(p => has(p, mom));
  const pts = day.filter(p => has(p, mom) || withMom.some(m =>
    Math.abs(parseTsMs(m.createdAt) - parseTsMs(p.createdAt)) <= TOGETHER_MS && km(m, p) <= TOGETHER_KM));
  const dadElsewhere = day.some(p => has(p, dad)) && !pts.some(p => has(p, dad));
  return { pts, who: dadElsewhere ? [mom] : [dad, mom] };
}

/**
 * 넓은 공원처럼 같은 이름이 이어지면 사진이 많은 쪽 한 곳으로 합친다.
 * 이름을 적지 않은 사진(자동 동네 이름)이 바로 옆 장소에 붙어 있으면 그곳에 넣는다(공항 활주로의 비행기 자리 등).
 */
function tidyStops(stops: StoryStop[], modes: StoryMode[], labels: Set<string | null>): { stops: StoryStop[]; modes: StoryMode[] } {
  const out: StoryStop[] = [], outModes: StoryMode[] = [];
  stops.forEach((s, i) => {
    const prev = out[out.length - 1];
    const joins = prev && (prev.label === s.label || (labels.has(prev.label) !== labels.has(s.label) && near(prev, s, SAME_PLACE_KM)));
    if (!joins) {
      if (prev) outModes.push(modes[i - 1]);
      out.push(s);
      return;
    }
    const big = labels.has(prev.label) === labels.has(s.label) ? s.count > prev.count : labels.has(s.label);
    out[out.length - 1] = { ...(big ? s : prev), from: prev.from, to: s.to, count: prev.count + s.count };
  });
  return { stops: out, modes: outModes };
}

export function buildFamilyChapters(rows: FamilyPoint[], birthDate: string, homes: StoryHome[], dad: number, mom: number, inTrip: (date: string) => boolean): StoryChapter[] {
  const byDate = new Map<string, FamilyPoint[]>();
  for (const p of dedupePoints(rows)) {
    const date = p.createdAt.slice(0, 10);
    if (inTrip(date) || ON_THE_WAY_RE.test(p.label ?? '')) continue;
    byDate.set(date, [...(byDate.get(date) ?? []), p]);
  }
  // 태어난 날은 아빠가 찍은 사진이 대부분이라 그날 사진을 모두 쓴다
  const days = [...byDate].map(([date, pts]) => ({ date, ...(date === birthDate ? { pts, who: [dad, mom] } : familyPath(pts, dad, mom)) })).filter(d => d.pts.length);

  const chapters: StoryChapter[] = [];
  days.forEach(({ date, pts, who }, i) => {
    const birth = date === birthDate;
    const home = homeOf(homes, mom, date);
    const out = home ? pts.filter(p => !near(home, p)) : pts;
    if (out.length < (birth ? 1 : MIN_OUT_PHOTOS)) return;
    const built = buildStopsAndLegs(out, 'day', [], { radiusKm: STOP_RADIUS_KM, maxStops: MAX_STOPS });
    const { stops, modes: dayModes } = tidyStops(built.stops, built.legs.map(l => l.mode), new Set(out.map(p => p.label)));
    // 가 → 나 → 가 → 나처럼 같은 두 곳을 또 오가면 마지막 되돌아간 곳은 뺀다
    if (stops.length === 4 && near(stops[0], stops[2]) && near(stops[1], stops[3])) { stops.pop(); dayModes.pop(); }
    const first = stops[0], last = stops[stops.length - 1];

    // 병원·조리원·친척 집에서 잔 밤: 어제 마지막 사진과 오늘 첫 사진이 집 아닌 같은 곳이면 집에 다녀온 것으로 그리지 않는다
    const yesterday = days[i - 1]?.date === dayBefore(date) ? days[i - 1].pts[days[i - 1].pts.length - 1] : null;
    const tomorrow = days[i + 1] && dayBefore(days[i + 1].date) === date ? days[i + 1].pts[0] : null;
    const sleptAt = (a: FamilyPoint | null, b: FamilyPoint) => !!a && near(a, b) && !(home && near(home, b));
    const wokeHere = sleptAt(yesterday, pts[0]), staysHere = sleptAt(tomorrow, pts[pts.length - 1]);
    // 한 곳에만 있던 날: 어제부터 내일까지 거기 머물렀거나, 집을 몰라 나갔는지 알 수 없으면 장을 만들지 않는다
    if (!birth && stops.length === 1 && (home ? wokeHere && staysHere : true)) return;

    const before: { stop: StoryStop; mode: StoryMode }[] = [], after: typeof before = [];
    const from = homeOf(homes, mom, dayBefore(date));
    if (yesterday && km(yesterday, first) > FAR_KM) {
      const label = yesterday.label ?? resolveAutoName(yesterday.lat, yesterday.lng) ?? '머문 곳';
      before.push({ stop: point({ ...yesterday, label }, first.from, 'transit', who), mode: 'plane' });
    } else if (from && !wokeHere && !near(from, first) && km(from, first) <= FAR_KM) {
      const stop = point(from, first.from, 'home', who);
      before.push({ stop, mode: groundMode(stop, first) });
    }
    if (home && !staysHere && !near(home, last) && km(home, last) <= FAR_KM) {
      const stop = point(home, last.to, 'home', who);
      after.push({ stop, mode: groundMode(last, stop) });
    }

    const all = [...before.map(b => b.stop), ...stops.map(s => ({ ...s, who })), ...after.map(a => a.stop)];
    const modes = [...before.map(b => b.mode), ...dayModes.map((m, n) => m === 'car' ? groundMode(stops[n], stops[n + 1]) : m), ...after.map(a => a.mode)];
    const place = mostFrequentLabel(out) ?? first.label;
    chapters.push({
      key: `${birth ? 'birth' : 'family'}:${date}`, kind: 'day', date, endDate: date,
      title: birth ? '설이가 태어난 날' : place, place, count: stops.reduce((n, s) => n + s.count, 0), overseas: built.overseas, stops: all,
      legs: modes.map((mode, n) => ({ from: n, to: n + 1, mode })),
    });
  });
  return chapters;
}
