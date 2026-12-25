// 전체 이야기 재생 일정표·카메라 계산·전체 이야기용 여행 대표 장소 축약(장당 최대 10곳).

import type { StoryChapter, StoryLeg, StoryMode, StoryStop } from '../../api';
import { haversineKm, latToMercY, shortestLngDelta } from './geoLoader';

export interface Camera {
  mx: number;
  my: number;
  span: number; // 화면 짧은 변에 담기는 메르카토르 도 폭
}

const STORY_MAX_TRIP_PHOTO_STOPS = 7;

const MODE_PRIORITY: Record<StoryMode, number> = {
  car: 0,
  train: 1,
  ship: 2,
  plane: 3,
};

const isHomeRole = (r?: StoryStop['role']): boolean =>
  r === 'home' || r === 'pickup' || r === 'dropoff';

const isRoleStop = (s?: StoryStop): boolean =>
  !!s && (s.role === 'home' || s.role === 'pickup' || s.role === 'dropoff' || s.role === 'transit');

/** 설이가 태어난 뒤의 하루 장(birth: 태어난 날, family: 그 뒤). 수가 많아 짧게 지나간다. */
const isAfterBirthDay = (ch: StoryChapter): boolean => ch.key.startsWith('family:') || ch.key.startsWith('birth:');

/**
 * 전체 이야기 재생에서는 여행 장이 너무 길지 않게 대표 사진 장소 최대 7곳만 남긴다.
 * 집·태우기·바래다주기·공항(role) 자리와 첫·끝·비행기/기차/배 구간의 양끝은 반드시 유지하고,
 * 나머지 사진 자리는 사진 많은 순으로 고른다.
 */
export function simplifyChapterForStory(chapter: StoryChapter): StoryChapter {
  if (chapter.kind !== 'trip' || chapter.key.startsWith('movein:')) {
    return chapter;
  }
  const n = chapter.stops.length;
  const photoIndices: number[] = [];
  const roleIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (isRoleStop(chapter.stops[i])) roleIndices.push(i);
    else photoIndices.push(i);
  }
  if (photoIndices.length <= STORY_MAX_TRIP_PHOTO_STOPS) {
    return chapter;
  }

  const activityIndices = photoIndices.filter(i => chapter.stops[i].activity);
  const mustPhoto = new Set<number>([photoIndices[0], photoIndices[photoIndices.length - 1], ...activityIndices]);
  for (const leg of chapter.legs) {
    if (leg.mode !== 'car') {
      if (!isRoleStop(chapter.stops[leg.from])) mustPhoto.add(leg.from);
      if (!isRoleStop(chapter.stops[leg.to])) mustPhoto.add(leg.to);
    }
  }

  let keptPhoto: number[];
  if (mustPhoto.size >= STORY_MAX_TRIP_PHOTO_STOPS) {
    const sortedMust = [...mustPhoto].sort((a, b) => a - b);
    const pick = new Set<number>([sortedMust[0], sortedMust[sortedMust.length - 1], ...activityIndices]);
    const rest = sortedMust.filter(i => !pick.has(i)).sort(
      (a, b) => chapter.stops[b].count - chapter.stops[a].count || a - b,
    );
    for (const idx of rest) {
      if (pick.size >= STORY_MAX_TRIP_PHOTO_STOPS) break;
      pick.add(idx);
    }
    keptPhoto = [...pick];
  } else {
    const others = photoIndices
      .filter(i => !mustPhoto.has(i))
      .sort((a, b) => chapter.stops[b].count - chapter.stops[a].count || a - b);
    for (const idx of others) {
      if (mustPhoto.size >= STORY_MAX_TRIP_PHOTO_STOPS) break;
      mustPhoto.add(idx);
    }
    keptPhoto = [...mustPhoto];
  }

  const kept = [...new Set([...roleIndices, ...keptPhoto])].sort((a, b) => a - b);
  const stops: StoryStop[] = kept.map(i => chapter.stops[i]);
  const legs: StoryLeg[] = [];
  for (let i = 0; i < kept.length - 1; i++) {
    const origA = kept[i];
    const origB = kept[i + 1];
    let bestMode: StoryMode = 'car';
    for (const leg of chapter.legs) {
      if (leg.from >= origA && leg.to <= origB) {
        if (MODE_PRIORITY[leg.mode] > MODE_PRIORITY[bestMode]) {
          bestMode = leg.mode;
        }
      }
    }
    legs.push({ from: i, to: i + 1, mode: bestMode });
  }
  return { ...chapter, stops, legs };
}

export type SegmentKind = 'transition' | 'dwell' | 'move';

export interface TimelineSegment {
  kind: SegmentKind;
  chapterIdx: number;
  stopIdx: number;       // dwell: 머문 곳, move: 출발 곳, transition: 도착 장의 0번
  toStopIdx?: number;    // move: 도착 곳
  legIdx?: number;       // move: legs 색인
  fromChapterIdx?: number;
  /** 4번째 장 이후 빠른 출·귀가 연속 카메라 구간 여부 */
  fastCommute?: boolean;
  /** move: 지도가 멀어지는 동안 탈것이 출발지에서 기다리는 시간 */
  leadSec?: number;
  /** move: 탈것이 도착한 뒤 지도가 다시 확대되는 시간 */
  tailSec?: number;
  startSec: number;
  endSec: number;
  durSec: number;
}

export interface ChapterSpanInfo {
  chapterIdx: number;
  startSec: number;
  endSec: number;
  firstStopSec: number;
}

export interface StoryTimeline {
  chapters: StoryChapter[];
  segments: TimelineSegment[];
  chapterSpans: ChapterSpanInfo[];
  totalSec: number;
}

/** 이동 시간: 달리는 시간만 — 짧은 이동 2.8초, 먼 이동 최대 5.2초, 비행 4~8.6초(2026-12-24 '이동이 지나치게 빠르다'는 의견으로 늘림). */
export function legDurationSec(a: StoryStop, b: StoryStop, mode: StoryMode = 'car'): number {
  const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
  if (mode === 'plane') {
    if (distKm >= 1000) {
      const sec = 6.2 + Math.log10(distKm / 900 + 1) * 2.2;
      return Math.max(6.2, Math.min(8.6, sec));
    }
    return Math.min(6.2, 4 + (distKm / 1000) * 2.2);
  }
  const sec = 2.8 + Math.log2(Math.max(1, distKm / 5)) * 0.5;
  return Math.min(5.2, sec);
}

/** 지도가 멀어지거나 다시 가까워지는 데 쓰는 시간. 가까운 곳은 거의 안 멀어지므로 짧게. */
function zoomSec(a: StoryStop, b: StoryStop): number {
  const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
  return Math.min(1.5, 0.5 + Math.log2(Math.max(1, distKm / 3)) * 0.22);
}

/** 태어난 뒤 하루 장의 땅 위 이동: 걸어갈 만한 거리(1.5km 안)는 더 짧게. */
function familyMoveSec(a: StoryStop, b: StoryStop): number {
  return haversineKm(a.lat, a.lng, b.lat, b.lng) < 1.5 ? 1.3 : 2;
}

/** 머묾 시간: 사진 없는 자리는 짧게, 사진 있는 자리는 카드가 넘어갈 여유. */
export function dwellDurationSec(stop: StoryStop, onlyStop: boolean): number {
  if (stop.activity) return 9; // 떠오르고, 날고, 내려오는 연출
  if (stop.role === 'transit' && stop.count === 0) return 0.42;
  if (isHomeRole(stop.role) && stop.count === 0) {
    if (stop.role === 'pickup') return 0.92;
    if (stop.role === 'dropoff') return 0.85;
    return 0.42;
  }
  if (onlyStop) return 2.3;
  if (stop.count === 0) return 0.65;
  if (stop.count <= 2) return 1.45;
  return Math.min(2.5, 1.85 + Math.min(4, stop.items.length) * 0.16);
}

export function buildStoryTimeline(rawChapters: StoryChapter[], mode: 'story' | 'trip'): StoryTimeline {
  const chapters = (mode === 'story' ? rawChapters.map(simplifyChapterForStory) : rawChapters).filter(
    c => c.stops.length > 0,
  );
  const rawSegs: Omit<TimelineSegment, 'startSec' | 'endSec'>[] = [];

  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci];
    const isMoveIn = ch.key.startsWith('movein:');
    const isFamily = isAfterBirthDay(ch);

    if (ci > 0) {
      const prevCh = chapters[ci - 1];
      const prevEnd = prevCh.stops[prevCh.stops.length - 1];
      const nextStart = ch.stops[0];
      // 다음 장이 같은 집(반경 0.7km 이내)에서 시작하면 장 사이 전환을 없애고 그 집에서 바로 출발!
      const sameHome =
        prevEnd.role === 'home' &&
        nextStart.role === 'home' &&
        haversineKm(prevEnd.lat, prevEnd.lng, nextStart.lat, nextStart.lng) <= 0.7;
      if (!sameHome) {
        const d = haversineKm(prevEnd.lat, prevEnd.lng, nextStart.lat, nextStart.lng);
        const transDur = Math.max(0.85, Math.min(1.15, 0.85 + Math.log10(Math.max(1, d) + 1) * 0.08));
        rawSegs.push({
          kind: 'transition',
          chapterIdx: ci,
          fromChapterIdx: ci - 1,
          stopIdx: 0,
          durSec: transDur,
        });
      }
    }

    const n = ch.stops.length;
    const solo = n === 1;

    // 출가 구간(앞쪽 home/pickup → 첫 목적지)과 귀가 구간(마지막 목적지 → dropoff/home) 경계 파악
    let outEndIdx = 0;
    if (!isMoveIn) {
      while (outEndIdx < n - 1 && isHomeRole(ch.stops[outEndIdx].role) && ch.stops[outEndIdx].count === 0) {
        outEndIdx++;
      }
    }
    let retStartIdx = n - 1;
    if (!isMoveIn) {
      while (retStartIdx > outEndIdx && isHomeRole(ch.stops[retStartIdx].role) && ch.stops[retStartIdx].count === 0) {
        retStartIdx--;
      }
    }

    // 처음 세 장(ci < 3)은 집→태우기→첫 장소를 여유 있게(각 2.8초), 4번째 장부터는 쉬지 않고 이어서
    const fastOutbound = !isMoveIn && mode === 'story' && ci >= 3 && outEndIdx > 0;
    const fastReturn = !isMoveIn && mode === 'story' && ci >= 3 && retStartIdx < n - 1;

    // 4번째 장 이후 출가/귀가 세부 시간 배분
    const outLegCount = outEndIdx;
    const retLegCount = n - 1 - retStartIdx;

    for (let si = 0; si < n; si++) {
      const st = ch.stops[si];
      let dDur: number;
      let isFastDwell = false;

      if (isMoveIn) {
        // 'movein:' 특별 장: 새 집 도착 시 4.0초 축하 머묾
        if (si === n - 1) dDur = 4.0;
        else if (st.role === 'pickup') dDur = 0.95;
        else dDur = 0.55;
      } else if (fastOutbound && si < outEndIdx) {
        isFastDwell = true;
        if (outLegCount >= 2) {
          dDur = st.role === 'pickup' ? 0.6 : 1; // 첫 자리는 새 하루의 경로가 화면에 다 들어올 때까지 기다렸다 출발
        } else {
          dDur = 1;
        }
      } else if (fastReturn && si > retStartIdx) {
        isFastDwell = true;
        if (retLegCount >= 2) {
          dDur = st.role === 'dropoff' ? 0.40 : 0.12;
        } else {
          dDur = 0.16;
        }
      } else {
        dDur = dwellDurationSec(st, solo);
        if (isFamily && st.count > 0) dDur = ch.key.startsWith('birth:') ? 4 : Math.min(1.2, dDur);
      }

      rawSegs.push({
        kind: 'dwell',
        chapterIdx: ci,
        stopIdx: si,
        fastCommute: isFastDwell || undefined,
        durSec: dDur,
      });

      if (si < n - 1) {
        const legMode = ch.legs[si]?.mode ?? 'car';
        let mDur: number;
        let isFastMove = false;

        if (isMoveIn) {
          mDur = 3;
        } else if (isFamily && legMode !== 'plane') {
          isFastMove = si < outEndIdx ? fastOutbound : si >= retStartIdx && fastReturn;
          mDur = familyMoveSec(st, ch.stops[si + 1]);
        } else if (si < outEndIdx) {
          if (fastOutbound) {
            isFastMove = true;
            // 집·태우기·첫 장소를 한 화면에 담은 채 지나가고 첫 장소에서만 확대
            mDur = outLegCount >= 2 ? 2 : 3;
          } else {
            // 처음 세 장: 집→태우기→첫 장소 각 2.8초
            mDur = 2.8;
          }
        } else if (si >= retStartIdx) {
          if (fastReturn) {
            isFastMove = true;
            mDur = retLegCount >= 2 ? 1.8 : 2.8;
          } else {
            mDur = 2.8;
          }
        } else {
          mDur = legDurationSec(st, ch.stops[si + 1], legMode);
        }

        // 멀어지기 → 출발 → 도착 → 확대 순서. 멀어진 채 이어 가는 집 앞 길은 생략하고, 비행기는 자체 상승·하강 연출을 쓴다.
        const next = ch.stops[si + 1];
        const zoom = legMode === 'plane' ? 0 : isFamily ? Math.min(0.6, zoomSec(st, next)) : zoomSec(st, next);
        const leadSec = isFastMove && isHomeRole(st.role) ? 0 : zoom;
        const tailSec = isFastMove && isHomeRole(next.role) ? 0 : zoom;

        rawSegs.push({
          kind: 'move',
          leadSec,
          tailSec,
          chapterIdx: ci,
          stopIdx: si,
          toStopIdx: si + 1,
          legIdx: si,
          fastCommute: isFastMove || undefined,
          durSec: leadSec + mDur + tailSec,
        });
      }
    }
  }

  // 전체 이야기 재생이 대규모(예: 61장)일 때도 35분(2배속 17분 반) 이내로 쾌적하게 끝나도록 자동 호흡 조정(머무는 시간만 줄이고 이동 속도는 그대로).
  // 태어난 뒤 하루 장은 처음부터 짧게 잡았으니 빼고 잰다 — 날이 늘어도 앞 이야기가 빨라지지 않는다.
  if (mode === 'story') {
    const pacedSegs = rawSegs.filter(seg => !isAfterBirthDay(chapters[seg.chapterIdx]));
    const rawTotal = pacedSegs.reduce((s, seg) => s + seg.durSec, 0);
    const MAX_STORY_SEC = 2100;
    if (rawTotal > MAX_STORY_SEC) {
      let fixedSec = 0;
      let flexSec = 0;
      for (const seg of pacedSegs) {
        const ch = chapters[seg.chapterIdx];
        const locked = seg.kind === 'move' || ch.key.startsWith('movein:') || seg.chapterIdx < 3;
        if (locked) fixedSec += seg.durSec;
        else flexSec += seg.durSec;
      }
      if (flexSec > 1) {
        const targetFlex = Math.max(120, MAX_STORY_SEC - fixedSec);
        const ratio = Math.min(1, targetFlex / flexSec);
        for (const seg of pacedSegs) {
          const ch = chapters[seg.chapterIdx];
          if (seg.kind === 'move' || ch.key.startsWith('movein:') || seg.chapterIdx < 3) continue;
          seg.durSec = Math.max(0.10, Number((seg.durSec * ratio).toFixed(3)));
        }
      }
    }
  }

  // 누적 시간 및 장 경계 확정
  const segments: TimelineSegment[] = [];
  const chapterSpans: ChapterSpanInfo[] = [];
  let cursor = 0;
  const spanMap = new Map<number, ChapterSpanInfo>();

  for (const rs of rawSegs) {
    const startSec = cursor;
    const endSec = cursor + rs.durSec;
    segments.push({ ...rs, startSec, endSec });

    let sp = spanMap.get(rs.chapterIdx);
    if (!sp) {
      sp = {
        chapterIdx: rs.chapterIdx,
        startSec,
        endSec,
        firstStopSec: rs.kind === 'transition' ? endSec : startSec,
      };
      spanMap.set(rs.chapterIdx, sp);
      chapterSpans.push(sp);
    } else {
      sp.endSec = endSec;
      if (rs.kind === 'dwell' && rs.stopIdx === 0 && sp.firstStopSec === sp.startSec) {
        sp.firstStopSec = startSec;
      }
    }
    cursor = endSec;
  }

  return { chapters, segments, chapterSpans, totalSec: Math.max(0.01, cursor) };
}

/** 부드러운 출발·도착 가감속. 가운데 속도가 평균의 1.57배라 이동이 휙 지나가지 않는다(cubic은 3배였다). */
export function easeInOutSine(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));
}

/** 여러 좌표가 한 화면에 여유 있게 들어오는 카메라를 계산한다. */
export function fitStopsCamera(
  stops: { lat: number; lng: number }[],
  w: number,
  h: number,
  padFactor = 1.65,
  minSpan = 0.12,
): Camera {
  if (!stops.length) return { mx: 127.8, my: latToMercY(36.3), span: 6 };
  if (stops.length === 1) return { mx: stops[0].lng, my: latToMercY(stops[0].lat), span: Math.max(minSpan, 0.25) };

  // 첫 지점 기준으로 최단 경도 델타를 누적해 태평양 횡단 시에도 중심이 뒤집히지 않게 한다.
  const refLng = stops[0].lng;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of stops) {
    const x = refLng + shortestLngDelta(refLng, s.lng);
    const y = latToMercY(s.lat);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  let mx = (minX + maxX) * 0.5;
  while (mx > 180) mx -= 360;
  while (mx < -180) mx += 360;
  const my = (minY + maxY) * 0.5;

  const short = Math.min(w || 360, h || 600);
  const availW = Math.max(120, (w || 360) * 0.86);
  const availH = Math.max(120, (h || 600) * 0.68);
  const needX = (maxX - minX) * padFactor * (short / availW);
  const needY = (maxY - minY) * padFactor * (short / availH);
  const span = Math.max(minSpan, Math.min(170, Math.max(needX, needY)));
  return { mx, my, span };
}

/** 한 머문 곳 주변의 적정 확대 폭(가까운 이동이면 가까이, 광역이면 여유 있게). */
function stopFocusSpan(chapter: StoryChapter, stopIdx: number): number {
  const s = chapter.stops[stopIdx];
  let nearest = Infinity;
  if (stopIdx > 0) {
    const p = chapter.stops[stopIdx - 1];
    nearest = Math.min(nearest, haversineKm(p.lat, p.lng, s.lat, s.lng));
  }
  if (stopIdx < chapter.stops.length - 1) {
    const n = chapter.stops[stopIdx + 1];
    nearest = Math.min(nearest, haversineKm(s.lat, s.lng, n.lat, n.lng));
  }
  if (!Number.isFinite(nearest)) {
    return chapter.kind === 'day' && !chapter.overseas ? 0.36 : 1.4;
  }
  if (nearest < 2) return 0.24;
  if (nearest < 8) return 0.38;
  if (nearest < 25) return 0.7;
  if (nearest < 80) return 1.5;
  if (nearest < 250) return 3.2;
  return 5.5;
}

export interface PlaybackSample {
  chapterIdx: number;
  chapter: StoryChapter;
  phase: SegmentKind;
  stopIdx: number;
  legIdx: number | null;
  rawProgress: number;
  easedProgress: number;
  activeStopIdx: number | null; // 폴라로이드·안내 카드를 띄울 머문 곳
  fastCommute?: boolean;
  /** 0 = 가까이, 1 = 출발지·도착지가 다 보이게 멀어진 상태(move만) */
  routeZoom?: number;
  targetCam: Camera;
}

export function sampleTimeline(
  tl: StoryTimeline,
  timeSec: number,
  w: number,
  h: number,
): PlaybackSample | null {
  if (!tl.segments.length) return null;
  const t = Math.max(0, Math.min(tl.totalSec, timeSec));

  // 이진 탐색으로 현재 구간 찾기
  let lo = 0;
  let hi = tl.segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tl.segments[mid].endSec <= t) lo = mid + 1;
    else hi = mid;
  }
  const seg = tl.segments[lo];
  const ch = tl.chapters[seg.chapterIdx];
  const raw = seg.durSec > 0 ? Math.max(0, Math.min(1, (t - seg.startSec) / seg.durSec)) : 1;
  const eased = easeInOutSine(raw);

  if (seg.kind === 'dwell') {
    const stop = ch.stops[seg.stopIdx];
    const span = stopFocusSpan(ch, seg.stopIdx);
    return {
      chapterIdx: seg.chapterIdx,
      chapter: ch,
      phase: 'dwell',
      stopIdx: seg.stopIdx,
      legIdx: null,
      rawProgress: raw,
      easedProgress: eased,
      activeStopIdx: seg.stopIdx,
      fastCommute: seg.fastCommute,
      targetCam: { mx: stop.lng, my: latToMercY(stop.lat), span },
    };
  }

  if (seg.kind === 'move' && seg.toStopIdx !== undefined && seg.legIdx !== undefined) {
    const lead = seg.leadSec ?? 0;
    const tail = seg.tailSec ?? 0;
    const at = t - seg.startSec;
    // 탈것은 멀어지기가 끝난 뒤 떠나서, 확대가 시작되기 전에 도착한다
    const travel = Math.max(0, Math.min(1, (at - lead) / Math.max(0.01, seg.durSec - lead - tail)));
    const moved = easeInOutSine(travel);
    // 카메라가 목표를 조금 늦게 따라오므로 목표는 0.25초쯤 먼저 끝낸다
    const ramp = (sec: number, len: number) => easeInOutSine(sec / Math.max(0.01, len - 0.25));
    const routeZoom = Math.min(lead > 0 ? ramp(at, lead) : 1, tail > 0 ? 1 - ramp(at - (seg.durSec - tail), tail) : 1);
    const a = ch.stops[seg.stopIdx];
    const b = ch.stops[seg.toStopIdx];
    const leg = ch.legs[seg.legIdx];
    const fromSpan = stopFocusSpan(ch, seg.stopIdx);
    const toSpan = stopFocusSpan(ch, seg.toStopIdx);
    const pairFit = fitStopsCamera([a, b], w, h, leg?.mode === 'plane' ? 1.8 : 1.6, 0.12);
    const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng);

    const aY = latToMercY(a.lat);
    const bY = latToMercY(b.lat);
    const dLng = shortestLngDelta(a.lng, b.lng);

    // 먼 이동(비행 등)은 출발·도착이 함께 보이도록 중간에 물러났다가 도착지로 다가간다.
    const peakSpan = Math.max(fromSpan, toSpan, pairFit.span);
    const baseSpan = Math.exp(Math.log(fromSpan) + (Math.log(toSpan) - Math.log(fromSpan)) * moved);
    const pullOut = leg?.mode === 'plane' ? Math.sin(Math.PI * travel) : routeZoom;
    const span = distKm > 25
      ? Math.exp(Math.log(baseSpan) + (Math.log(peakSpan) - Math.log(baseSpan)) * pullOut * 0.92)
      : Math.max(baseSpan, pairFit.span * (0.75 + 0.25 * pullOut));

    const vehX = a.lng + dLng * moved;
    const vehY = aY + (bY - aY) * moved;
    const midX = a.lng + dLng * 0.5;
    const midY = (aY + bY) * 0.5;
    const midBlend = distKm > 150 ? pullOut * 0.55 : pullOut * 0.2;
    // 다가갈수록(span이 작을수록) 덜 비켜서, 탈것이 화면 밖으로 나가지 않게 한다.
    const maxOff = span * 0.22;
    const clampOff = (v: number) => Math.max(-maxOff, Math.min(maxOff, v));
    let mx = vehX + clampOff((midX - vehX) * midBlend);
    while (mx > 180) mx -= 360;
    while (mx < -180) mx += 360;
    const my = vehY + clampOff((midY - vehY) * midBlend);

    return {
      chapterIdx: seg.chapterIdx,
      chapter: ch,
      phase: 'move',
      stopIdx: seg.stopIdx,
      legIdx: seg.legIdx,
      rawProgress: travel,
      easedProgress: moved,
      routeZoom,
      activeStopIdx: null,
      fastCommute: seg.fastCommute,
      targetCam: { mx, my, span },
    };
  }

  // 장 전환(이전 장 끝 → 다음 장 시작)
  const prevCh = tl.chapters[seg.fromChapterIdx ?? Math.max(0, seg.chapterIdx - 1)];
  const a = prevCh.stops[prevCh.stops.length - 1];
  const b = ch.stops[0];
  const fromSpan = stopFocusSpan(prevCh, prevCh.stops.length - 1);
  const toSpan = stopFocusSpan(ch, 0);
  const pairFit = fitStopsCamera([a, b], w, h, 1.7, 0.2);
  const dLng = shortestLngDelta(a.lng, b.lng);
  const aY = latToMercY(a.lat);
  const bY = latToMercY(b.lat);

  let mx = a.lng + dLng * eased;
  while (mx > 180) mx -= 360;
  while (mx < -180) mx += 360;
  const my = aY + (bY - aY) * eased;
  const baseSpan = Math.exp(Math.log(fromSpan) + (Math.log(toSpan) - Math.log(fromSpan)) * eased);
  const peakSpan = Math.max(baseSpan, pairFit.span);
  const span = Math.exp(Math.log(baseSpan) + (Math.log(peakSpan) - Math.log(baseSpan)) * Math.sin(Math.PI * raw) * 0.85);

  return {
    chapterIdx: seg.chapterIdx,
    chapter: ch,
    phase: 'transition',
    stopIdx: 0,
    legIdx: null,
    rawProgress: raw,
    easedProgress: eased,
    activeStopIdx: null,
    targetCam: { mx, my, span },
  };
}
