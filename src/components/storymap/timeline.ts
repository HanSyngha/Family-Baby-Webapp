// 전체 이야기 재생 일정표·카메라 계산·전체 이야기용 여행 대표 장소 축약(장당 최대 10곳).

import type { StoryChapter, StoryLeg, StoryMode, StoryStop } from '../../api';
import { haversineKm, latToMercY, shortestLngDelta } from './geoLoader';

export interface Camera {
  mx: number;
  my: number;
  span: number; // 화면 짧은 변에 담기는 메르카토르 도 폭
}

const STORY_MAX_TRIP_STOPS = 10;

const MODE_PRIORITY: Record<StoryMode, number> = {
  car: 0,
  train: 1,
  ship: 2,
  plane: 3,
};

/**
 * 전체 이야기 재생에서는 여행 장이 너무 길지 않게 대표 장소 최대 10곳만 남긴다.
 * 첫 곳·마지막 곳·비행기/기차/배 구간의 양끝은 반드시 유지하고, 나머지는 사진 많은 순으로 고른다.
 */
export function simplifyChapterForStory(chapter: StoryChapter): StoryChapter {
  if (chapter.kind !== 'trip' || chapter.stops.length <= STORY_MAX_TRIP_STOPS) {
    return chapter;
  }
  const n = chapter.stops.length;
  const must = new Set<number>([0, n - 1]);
  for (const leg of chapter.legs) {
    if (leg.mode !== 'car') {
      must.add(leg.from);
      must.add(leg.to);
    }
  }

  let kept: number[];
  if (must.size >= STORY_MAX_TRIP_STOPS) {
    // 필수 지점이 10곳을 넘으면 첫·끝을 포함해 고르게 고른다.
    const sortedMust = [...must].sort((a, b) => a - b);
    const pick = new Set<number>([sortedMust[0], sortedMust[sortedMust.length - 1]]);
    const rest = sortedMust.slice(1, -1).sort(
      (a, b) => chapter.stops[b].count - chapter.stops[a].count || a - b,
    );
    for (const idx of rest) {
      if (pick.size >= STORY_MAX_TRIP_STOPS) break;
      pick.add(idx);
    }
    kept = [...pick].sort((a, b) => a - b);
  } else {
    const others = Array.from({ length: n }, (_, i) => i)
      .filter(i => !must.has(i))
      .sort((a, b) => chapter.stops[b].count - chapter.stops[a].count || a - b);
    for (const idx of others) {
      if (must.size >= STORY_MAX_TRIP_STOPS) break;
      must.add(idx);
    }
    kept = [...must].sort((a, b) => a - b);
  }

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

/** 이동 시간: 거리 로그 비례 1.2 ~ 3.2초. */
export function legDurationSec(a: StoryStop, b: StoryStop): number {
  const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
  const sec = 1.2 + Math.log10(Math.max(1, distKm) + 1) * 0.52;
  return Math.max(1.2, Math.min(3.2, sec));
}

/** 머묾 시간: 일반 1.6초, 사진 적은 경유지는 짧게. */
export function dwellDurationSec(stop: StoryStop, onlyStop: boolean): number {
  if (onlyStop) return 2.0;
  if (stop.count === 0) return 0.55;
  if (stop.count <= 2) return 0.95;
  return 1.6;
}

export function buildStoryTimeline(rawChapters: StoryChapter[], mode: 'story' | 'trip'): StoryTimeline {
  const chapters = (mode === 'story' ? rawChapters.map(simplifyChapterForStory) : rawChapters).filter(
    c => c.stops.length > 0,
  );
  const segments: TimelineSegment[] = [];
  const chapterSpans: ChapterSpanInfo[] = [];
  let cursor = 0;

  for (let ci = 0; ci < chapters.length; ci++) {
    const ch = chapters[ci];
    const chStart = cursor;

    if (ci > 0) {
      const prevCh = chapters[ci - 1];
      const prevEnd = prevCh.stops[prevCh.stops.length - 1];
      const nextStart = ch.stops[0];
      const d = haversineKm(prevEnd.lat, prevEnd.lng, nextStart.lat, nextStart.lng);
      const transDur = Math.max(0.65, Math.min(1.25, 0.65 + Math.log10(Math.max(1, d) + 1) * 0.16));
      segments.push({
        kind: 'transition',
        chapterIdx: ci,
        fromChapterIdx: ci - 1,
        stopIdx: 0,
        startSec: cursor,
        endSec: cursor + transDur,
        durSec: transDur,
      });
      cursor += transDur;
    }

    const firstStopSec = cursor;
    const solo = ch.stops.length === 1;

    for (let si = 0; si < ch.stops.length; si++) {
      const dDur = dwellDurationSec(ch.stops[si], solo);
      segments.push({
        kind: 'dwell',
        chapterIdx: ci,
        stopIdx: si,
        startSec: cursor,
        endSec: cursor + dDur,
        durSec: dDur,
      });
      cursor += dDur;

      if (si < ch.stops.length - 1) {
        const mDur = legDurationSec(ch.stops[si], ch.stops[si + 1]);
        segments.push({
          kind: 'move',
          chapterIdx: ci,
          stopIdx: si,
          toStopIdx: si + 1,
          legIdx: si,
          startSec: cursor,
          endSec: cursor + mDur,
          durSec: mDur,
        });
        cursor += mDur;
      }
    }

    chapterSpans.push({
      chapterIdx: ci,
      startSec: chStart,
      endSec: cursor,
      firstStopSec,
    });
  }

  return { chapters, segments, chapterSpans, totalSec: Math.max(0.01, cursor) };
}

/** 부드러운 출발·도착 가감속(cubic easeInOut). */
export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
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
  activeStopIdx: number | null; // 폴라로이드 카드를 띄울 머문 곳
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
  const eased = easeInOutCubic(raw);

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
      targetCam: { mx: stop.lng, my: latToMercY(stop.lat), span },
    };
  }

  if (seg.kind === 'move' && seg.toStopIdx !== undefined && seg.legIdx !== undefined) {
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
    const baseSpan = Math.exp(Math.log(fromSpan) + (Math.log(toSpan) - Math.log(fromSpan)) * eased);
    const pullOut = Math.sin(Math.PI * raw);
    const span = distKm > 25
      ? Math.exp(Math.log(baseSpan) + (Math.log(peakSpan) - Math.log(baseSpan)) * pullOut * 0.92)
      : Math.max(baseSpan, pairFit.span * (0.75 + 0.25 * pullOut));

    const vehX = a.lng + dLng * eased;
    const vehY = aY + (bY - aY) * eased;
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
      rawProgress: raw,
      easedProgress: eased,
      activeStopIdx: null,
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
