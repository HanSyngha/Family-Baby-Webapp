// Canvas 2D 고급 그림지도 렌더러: 따뜻한 종이빛 땅, 맑은 청록 바다, 해안 음영, Path2D 캐시 재사용, 화면 밖 컬링.

import type { StoryChapter, StoryMode } from '../../api';
import {
  boxesIntersect,
  ensureRegionsForView,
  getLoadedRegions,
  getLoadedWorld,
  latToMercY,
  shortestLngDelta,
  type CompiledFeature,
  type CompiledLayer,
} from './geoLoader';
import { COUNTRY_ANCHOR_OVERRIDE, COUNTRY_KO, MAJOR_CITIES } from './labels';
import type { Camera, PlaybackSample } from './timeline';
import {
  computeLegCurve,
  drawCar,
  drawPlane,
  drawPlaneContrail,
  drawRailTrack,
  drawShip,
  drawShipWake,
  drawTrain,
  evalQuad,
  evalQuadTangent,
  strokePartialQuad,
  type Pt,
} from './vehicles';

export interface MapPalette {
  seaTop: string;
  seaBottom: string;
  graticule: string;
  coastGlow: string;
  land: string;
  landAlt: string;
  coast: string;
  border: string;
  admin1: string;
  lake: string;
  pastTrail: string;
  upcomingHalo: string;
  upcomingLine: string;
  traveledHalo: string;
  modeColor: Record<StoryMode, string>;
  stopFill: string;
  stopStroke: string;
  stopActiveFill: string;
  stopVisitedFill: string;
  waypointFill: string;
  countryText: string;
  countryHalo: string;
  provinceText: string;
  cityText: string;
  cityDot: string;
  cityHalo: string;
}

const LIGHT_PALETTE: MapPalette = {
  seaTop: '#CEE8EC',
  seaBottom: '#B4DBE2',
  graticule: 'rgba(54, 108, 122, 0.09)',
  coastGlow: 'rgba(130, 194, 206, 0.42)',
  land: '#F5EFE1',
  landAlt: '#EFE7D4',
  coast: '#BEA37A',
  border: 'rgba(168, 142, 102, 0.48)',
  admin1: 'rgba(176, 150, 112, 0.45)',
  lake: '#C1E2E8',
  pastTrail: 'rgba(162, 75, 32, 0.22)',
  upcomingHalo: 'rgba(255, 252, 245, 0.72)',
  upcomingLine: 'rgba(138, 86, 52, 0.42)',
  traveledHalo: 'rgba(255, 252, 245, 0.92)',
  modeColor: {
    car: '#B34D1E',
    plane: '#1C7D8F',
    train: '#3B5E96',
    ship: '#168599',
  },
  stopFill: '#FFFDF8',
  stopStroke: '#A24B20',
  stopActiveFill: '#A24B20',
  stopVisitedFill: '#C2653A',
  waypointFill: '#1C7D8F',
  countryText: '#7D6340',
  countryHalo: 'rgba(248, 243, 231, 0.92)',
  provinceText: '#8E7552',
  cityText: '#4F3E2A',
  cityDot: '#8C6D46',
  cityHalo: 'rgba(250, 246, 236, 0.94)',
};

const DARK_PALETTE: MapPalette = {
  seaTop: '#132731',
  seaBottom: '#0D1D26',
  graticule: 'rgba(130, 198, 214, 0.07)',
  coastGlow: 'rgba(46, 128, 146, 0.24)',
  land: '#282520',
  landAlt: '#2E2A24',
  coast: '#635644',
  border: 'rgba(132, 116, 94, 0.36)',
  admin1: 'rgba(128, 112, 92, 0.35)',
  lake: '#132832',
  pastTrail: 'rgba(227, 138, 88, 0.24)',
  upcomingHalo: 'rgba(16, 26, 32, 0.65)',
  upcomingLine: 'rgba(232, 206, 178, 0.34)',
  traveledHalo: 'rgba(16, 26, 32, 0.85)',
  modeColor: {
    car: '#E48956',
    plane: '#5AC4D8',
    train: '#8AA9E8',
    ship: '#4CC7B8',
  },
  stopFill: '#24201C',
  stopStroke: '#E48956',
  stopActiveFill: '#E48956',
  stopVisitedFill: '#C97242',
  waypointFill: '#5AC4D8',
  countryText: '#B7A790',
  countryHalo: 'rgba(26, 23, 20, 0.9)',
  provinceText: '#9B8C76',
  cityText: '#DDD2C0',
  cityDot: '#B39F82',
  cityHalo: 'rgba(26, 23, 20, 0.92)',
};

export interface ProjectionView {
  w: number;
  h: number;
  dpr: number;
  scale: number;
  camMx: number;
  camMy: number;
  centerY: number;
  visMinX: number;
  visMinY: number;
  visMaxX: number;
  visMaxY: number;
  project: (lat: number, lng: number, refLng?: number) => Pt;
  projectMerc: (mx: number, my: number) => Pt;
}

export function createView(
  w: number,
  h: number,
  dpr: number,
  cam: Camera,
  verticalOffsetRatio = 0,
): ProjectionView {
  const scale = Math.min(w, h) / Math.max(0.015, cam.span);
  const centerY = h * (0.5 + verticalOffsetRatio);
  const halfW = w / (2 * scale);
  const topDeg = centerY / scale;
  const botDeg = (h - centerY) / scale;

  const projectMerc = (mx: number, my: number): Pt => ({
    x: (mx - cam.mx) * scale + w * 0.5,
    y: (my - cam.my) * scale + centerY,
  });

  const project = (lat: number, lng: number, refLng?: number): Pt => {
    const base = refLng !== undefined ? refLng : cam.mx;
    const adjLng = base + shortestLngDelta(base, lng);
    return {
      x: (adjLng - cam.mx) * scale + w * 0.5,
      y: (latToMercY(lat) - cam.my) * scale + centerY,
    };
  };

  return {
    w,
    h,
    dpr,
    scale,
    camMx: cam.mx,
    camMy: cam.my,
    centerY,
    visMinX: cam.mx - halfW,
    visMaxX: cam.mx + halfW,
    visMinY: cam.my - topDeg,
    visMaxY: cam.my + botDeg,
    project,
    projectMerc,
  };
}

function drawFeatureSet(
  ctx: CanvasRenderingContext2D,
  features: CompiledFeature[],
  view: ProjectionView,
  wrapOffset: number,
  draw: (f: CompiledFeature) => void,
): void {
  const { w, centerY, scale, dpr, camMx, camMy, visMinX, visMinY, visMaxX, visMaxY } = view;
  const minX = visMinX - wrapOffset;
  const maxX = visMaxX - wrapOffset;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (!boxesIntersect(f.minX, f.minY, f.maxX, f.maxY, minX, visMinY, maxX, visMaxY)) {
      continue;
    }
    const dx = (f.ox + wrapOffset - camMx) * scale + w * 0.5;
    const dy = (f.oy - camMy) * scale + centerY;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, dx * dpr, dy * dpr);
    draw(f);
  }
}

function drawGraticule(ctx: CanvasRenderingContext2D, view: ProjectionView, palette: MapPalette): void {
  const { w, h, dpr, scale, visMinX, visMaxX, visMinY, visMaxY } = view;
  const span = Math.min(w, h) / scale;
  const step = span > 45 ? 20 : span > 18 ? 10 : span > 6 ? 5 : span > 2 ? 2 : 1;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = palette.graticule;
  ctx.lineWidth = 1;
  ctx.beginPath();

  const startLng = Math.floor(visMinX / step) * step;
  for (let lng = startLng; lng <= visMaxX + step; lng += step) {
    const p = view.projectMerc(lng, view.camMy);
    ctx.moveTo(p.x, 0);
    ctx.lineTo(p.x, h);
  }

  for (let lat = -60; lat <= 80; lat += step) {
    const my = latToMercY(lat);
    if (my < visMinY - step || my > visMaxY + step) continue;
    const p = view.projectMerc(view.camMx, my);
    ctx.moveTo(0, p.y);
    ctx.lineTo(w, p.y);
  }
  ctx.stroke();
}

function drawLayerLand(
  ctx: CanvasRenderingContext2D,
  layer: CompiledLayer,
  view: ProjectionView,
  palette: MapPalette,
  wrapOffset: number,
  isDetailed: boolean,
): void {
  const invScale = 1 / view.scale;

  // 1) 해안선 바깥 은은한 청록 수심 음영(땅 채우기 전에 그려 국경에는 번지지 않는다)
  ctx.strokeStyle = palette.coastGlow;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = (isDetailed ? 8 : 9.5) * invScale;
  drawFeatureSet(ctx, layer.land, view, wrapOffset, f => ctx.stroke(f.path));

  // 2) 따뜻한 종이빛 대륙 채우기 + 또렷한 해안·국경선
  ctx.lineWidth = (isDetailed ? 1.05 : 0.9) * invScale;
  drawFeatureSet(ctx, layer.land, view, wrapOffset, f => {
    ctx.fillStyle = palette.land;
    ctx.fill(f.path);
    ctx.strokeStyle = palette.coast;
    ctx.stroke(f.path);
  });

  // 3) 호수
  if (layer.lakes.length > 0) {
    ctx.fillStyle = palette.lake;
    ctx.strokeStyle = palette.coast;
    ctx.lineWidth = 0.65 * invScale;
    drawFeatureSet(ctx, layer.lakes, view, wrapOffset, f => {
      ctx.fill(f.path);
      ctx.stroke(f.path);
    });
  }

  // 4) 시도·행정 경계(확대 시 은은하게)
  if (layer.borders.length > 0 && view.scale > 18) {
    ctx.strokeStyle = palette.admin1;
    ctx.lineWidth = 0.85 * invScale;
    ctx.setLineDash([]);
    drawFeatureSet(ctx, layer.borders, view, wrapOffset, f => ctx.stroke(f.path));
  }
}

export interface DrawStoryOptions {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  dpr: number;
  cam: Camera;
  chapters: StoryChapter[];
  sample: PlaybackSample | null;
  overview: boolean;
  dark: boolean;
  animPhase: number;
  verticalOffsetRatio: number;
  onRegionLoaded: () => void;
}

export interface ScreenStopHit {
  chapterIdx: number;
  stopIdx: number;
  x: number;
  y: number;
}

export function drawStoryMap(opts: DrawStoryOptions): ScreenStopHit[] {
  const { ctx, w, h, dpr, cam, chapters, sample, overview, dark, animPhase, verticalOffsetRatio, onRegionLoaded } = opts;
  if (w <= 0 || h <= 0) return [];

  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
  const view = createView(w, h, dpr, cam, verticalOffsetRatio);
  const span = Math.min(w, h) / view.scale;

  // 필요한 상세 지역 JSON 동적 import 예약
  ensureRegionsForView(view.visMinX, view.visMinY, view.visMaxX, view.visMaxY, span, onRegionLoaded);

  // 1) 바다 바탕 그라데이션
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const seaGrad = ctx.createLinearGradient(0, 0, 0, h);
  seaGrad.addColorStop(0, palette.seaTop);
  seaGrad.addColorStop(1, palette.seaBottom);
  ctx.fillStyle = seaGrad;
  ctx.fillRect(0, 0, w, h);

  // 2) 은은한 경위선
  drawGraticule(ctx, view, palette);

  // 화면에 걸리는 경도 랩오프셋 목록(-360, 0, +360)
  const wraps: number[] = [0];
  if (view.visMinX < -180) wraps.push(-360);
  if (view.visMaxX > 180) wraps.push(360);

  // 3) 세계 지도 (50m)
  const world = getLoadedWorld();
  if (world) {
    for (const wo of wraps) {
      drawLayerLand(ctx, world, view, palette, wo, false);
    }
  }

  // 4) 확대 시 10m 상세 지역 레이어(영역 클립 후 바다·경위선을 이어 그려 50m 이중 해안선·이음새 방지)
  const loadedRegions = span < 22 ? getLoadedRegions() : [];
  for (const reg of loadedRegions) {
    for (const wo of wraps) {
      if (
        !boxesIntersect(
          reg.minX + wo, reg.minY, reg.maxX + wo, reg.maxY,
          view.visMinX, view.visMinY, view.visMaxX, view.visMaxY,
        )
      ) {
        continue;
      }
      const tl = view.projectMerc(reg.minX + wo, reg.minY);
      const br = view.projectMerc(reg.maxX + wo, reg.maxY);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      ctx.rect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      ctx.clip();

      ctx.fillStyle = seaGrad;
      ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      drawGraticule(ctx, view, palette);

      drawLayerLand(ctx, reg, view, palette, wo, true);
      ctx.restore();
    }
  }

  // 이후 경로·탈것·지명은 화면 픽셀 좌표계로 그린다.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 5) 한국어 지명(나라 · 대한민국 시도 · 주요 도시) — 서로 겹치지 않게 배치
  const occupied: { x: number; y: number; hw: number; hh: number }[] = [];
  const tryPlaceLabel = (x: number, y: number, text: string, padX = 8, padY = 6): boolean => {
    if (x < 16 || x > w - 16 || y < 18 || y > h - 22) return false;
    const hw = Math.max(18, text.length * 5.8) + padX;
    const hh = 8 + padY;
    for (const b of occupied) {
      if (Math.abs(x - b.x) < hw + b.hw && Math.abs(y - b.y) < hh + b.hh) return false;
    }
    occupied.push({ x, y, hw, hh });
    return true;
  };

  // 현재 표시되는 머문 곳 점 주변은 지명 겹침을 피한다.
  const activeChapterIdx = sample?.chapterIdx ?? 0;
  const activeChapter = chapters[activeChapterIdx];
  const labelAvoidChapters = overview ? chapters : activeChapter ? [activeChapter] : [];
  for (const ch of labelAvoidChapters) {
    for (let si = 0; si < ch.stops.length; si++) {
      const s = ch.stops[si];
      const sp = view.project(s.lat, s.lng);
      if (sp.x < -20 || sp.x > w + 20 || sp.y < -20 || sp.y > h + 20) continue;
      const isFocus = !overview && ch === activeChapter && sample?.stopIdx === si;
      occupied.push({ x: sp.x, y: sp.y, hw: isFocus ? 28 : 14, hh: isFocus ? 22 : 12 });
    }
  }

  const fontFamily = "Pretendard, -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // 5-a) 나라 이름 (광역~국가 배율)
  if (world && span > 4.5) {
    ctx.font = `700 ${span > 35 ? 11 : 12}px ${fontFamily}`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    for (const f of world.land) {
      const ko = COUNTRY_KO[f.id];
      if (!ko) continue;
      // 좁은 나라는 아주 멀리서 숨긴다.
      const areaApprox = (f.maxX - f.minX) * (f.maxY - f.minY);
      if (span > 55 && areaApprox < 22 && f.id !== 'KR' && f.id !== 'JP' && f.id !== 'SG') continue;
      if (span > 24 && areaApprox < 3 && f.id !== 'KR' && f.id !== 'SG' && f.id !== 'CH' && f.id !== 'TW') continue;

      const ov = COUNTRY_ANCHOR_OVERRIDE[f.id];
      const ax = ov ? ov[0] : f.cx;
      const ay = ov ? latToMercY(ov[1]) : f.cy;
      if (ax === undefined || ay === undefined) continue;
      const p = view.projectMerc(ax, ay);
      if (!tryPlaceLabel(p.x, p.y, ko, 10, 6)) continue;
      ctx.strokeStyle = palette.countryHalo;
      ctx.fillStyle = palette.countryText;
      ctx.strokeText(ko, p.x, p.y);
      ctx.fillText(ko, p.x, p.y);
    }
  }

  // 5-b) 대한민국 시도 이름(한국 상세 지도가 열렸을 때)
  if (span <= 8 && span >= 0.45) {
    const krLayer = loadedRegions.find(r => r.key === 'korea');
    if (krLayer && krLayer.borders.length > 0) {
      ctx.font = `600 10.5px ${fontFamily}`;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      for (const b of krLayer.borders) {
        if (!b.name || b.cx === undefined || b.cy === undefined) continue;
        const p = view.projectMerc(b.cx, b.cy);
        if (!tryPlaceLabel(p.x, p.y, b.name, 6, 4)) continue;
        ctx.strokeStyle = palette.countryHalo;
        ctx.fillStyle = palette.provinceText;
        ctx.strokeText(b.name, p.x, p.y);
        ctx.fillText(b.name, p.x, p.y);
      }
    }
  }

  // 5-c) 주요 도시 이름
  const maxTier = span < 5.5 ? 3 : span < 22 ? 2 : 1;
  ctx.font = `600 ${span < 8 ? 11 : 10.5}px ${fontFamily}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2;
  for (const city of MAJOR_CITIES) {
    if (city.tier > maxTier) continue;
    const p = view.project(city.lat, city.lng);
    if (!tryPlaceLabel(p.x, p.y - 8, city.name, 6, 4)) continue;
    ctx.fillStyle = palette.cityDot;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette.cityHalo;
    ctx.fillStyle = palette.cityText;
    ctx.strokeText(city.name, p.x, p.y - 9);
    ctx.fillText(city.name, p.x, p.y - 9);
  }

  // 6) 지나온 이전 장의 경로(전체 이야기 모드에서 은은하게 누적 흔적)
  if (chapters.length > 1) {
    const upto = overview ? chapters.length : activeChapterIdx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.pastTrail;
    ctx.lineWidth = 2.2;
    for (let ci = 0; ci < upto; ci++) {
      if (!overview && ci === activeChapterIdx) continue;
      const ch = chapters[ci];
      for (let li = 0; li < ch.legs.length; li++) {
        const leg = ch.legs[li];
        const aStop = ch.stops[leg.from];
        const bStop = ch.stops[leg.to];
        const pa = view.project(aStop.lat, aStop.lng);
        const pb = view.project(bStop.lat, bStop.lng, aStop.lng);
        const { cp } = computeLegCurve(pa, pb, leg.mode, li);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.quadraticCurveTo(cp.x, cp.y, pb.x, pb.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 7) 현재 장(또는 전체 보기 시 모든 장)의 경로와 머문 곳 핀
  const hits: ScreenStopHit[] = [];
  const drawChapters = overview ? chapters.map((ch, idx) => ({ ch, idx })) : activeChapter ? [{ ch: activeChapter, idx: activeChapterIdx }] : [];

  for (const { ch, idx: ci } of drawChapters) {
    const isCurrent = ci === activeChapterIdx;

    // 7-a) 구간별 선 그리기 (앞으로 갈 길 = 점선, 지나온 길 = 진한 실선/선로)
    for (let li = 0; li < ch.legs.length; li++) {
      const leg = ch.legs[li];
      const aStop = ch.stops[leg.from];
      const bStop = ch.stops[leg.to];
      const pa = view.project(aStop.lat, aStop.lng);
      const pb = view.project(bStop.lat, bStop.lng, aStop.lng);
      const { cp, groundCp } = computeLegCurve(pa, pb, leg.mode, li);

      let legProg = 0;
      if (overview) {
        legProg = 1;
      } else if (isCurrent && sample) {
        if (sample.phase === 'transition') {
          legProg = 0;
        } else if (sample.phase === 'move') {
          if (li < (sample.legIdx ?? -1)) legProg = 1;
          else if (li === sample.legIdx) legProg = sample.easedProgress;
        } else {
          // dwell at sample.stopIdx: 모든 이전 구간은 완료
          legProg = li < sample.stopIdx ? 1 : 0;
        }
      }

      // 앞으로 갈 길(점선)
      if (legProg < 0.999) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.setLineDash([5, 7]);
        ctx.strokeStyle = palette.upcomingHalo;
        ctx.lineWidth = 4.6;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.quadraticCurveTo(cp.x, cp.y, pb.x, pb.y);
        ctx.stroke();

        ctx.strokeStyle = palette.upcomingLine;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      }

      // 지나온 길(진하게)
      if (legProg > 0.001) {
        if (leg.mode === 'train') {
          drawRailTrack(ctx, pa, cp, pb, legProg, dark);
        } else {
          ctx.save();
          ctx.lineCap = 'round';
          if (leg.mode === 'plane') {
            // 비행기 지면 투영 선(은은하게)
            ctx.strokeStyle = dark ? 'rgba(0, 0, 0, 0.24)' : 'rgba(26, 76, 92, 0.14)';
            ctx.lineWidth = 2.2;
            ctx.setLineDash([4, 6]);
            strokePartialQuad(ctx, pa, groundCp, pb, legProg);
            ctx.setLineDash([]);
          }

          // 밝은 테두리 + 본선
          ctx.strokeStyle = palette.traveledHalo;
          ctx.lineWidth = 6.2;
          strokePartialQuad(ctx, pa, cp, pb, legProg);

          ctx.strokeStyle = palette.modeColor[leg.mode];
          ctx.lineWidth = leg.mode === 'plane' ? 2.9 : 3.4;
          if (leg.mode === 'ship') ctx.setLineDash([8, 4]);
          strokePartialQuad(ctx, pa, cp, pb, legProg);
          ctx.restore();
        }
      }
    }

    // 7-b) 머문 곳 점
    for (let si = 0; si < ch.stops.length; si++) {
      const s = ch.stops[si];
      const p = view.project(s.lat, s.lng);
      hits.push({ chapterIdx: ci, stopIdx: si, x: p.x, y: p.y });
      if (p.x < -24 || p.x > w + 24 || p.y < -24 || p.y > h + 24) continue;

      const isActive = !overview && isCurrent && sample?.activeStopIdx === si;
      const isVisited =
        overview ||
        (isCurrent &&
          sample != null &&
          sample.phase !== 'transition' &&
          (sample.phase === 'dwell' ? si <= sample.stopIdx : si <= (sample.legIdx ?? -1)));

      if (s.count === 0) {
        // 사진 없는 수동 경유지: 작은 다이아몬드 표시
        const r = isActive ? 5.5 : 4.2;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = palette.waypointFill;
        ctx.strokeStyle = palette.traveledHalo;
        ctx.lineWidth = 2;
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.strokeRect(-r, -r, r * 2, r * 2);
        ctx.restore();
        continue;
      }

      // 활성 지점 은은한 파동 링
      if (isActive) {
        const pulse = 0.5 + 0.5 * Math.sin(animPhase * 4.5);
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11 + pulse * 6, 0, Math.PI * 2);
        ctx.fillStyle = dark
          ? `rgba(228, 137, 86, ${0.26 - pulse * 0.14})`
          : `rgba(162, 75, 32, ${0.22 - pulse * 0.12})`;
        ctx.fill();
        ctx.restore();
      }

      const r = isActive ? 7.2 : overview ? 5.2 : isVisited ? 5.8 : 4.6;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 2, 0, Math.PI * 2);
      ctx.fillStyle = palette.traveledHalo;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? palette.stopActiveFill : isVisited ? palette.stopVisitedFill : palette.stopFill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isActive ? '#FFFFFF' : palette.stopStroke;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 8) 이동 중인 탈것 그리기(4종, 폰 기준 36~42px)
  if (!overview && activeChapter && sample && sample.phase === 'move' && sample.legIdx !== null) {
    const leg = activeChapter.legs[sample.legIdx];
    if (leg) {
      const aStop = activeChapter.stops[leg.from];
      const bStop = activeChapter.stops[leg.to];
      const pa = view.project(aStop.lat, aStop.lng);
      const pb = view.project(bStop.lat, bStop.lng, aStop.lng);
      const { cp, groundCp } = computeLegCurve(pa, pb, leg.mode, sample.legIdx);
      const t = sample.easedProgress;
      const pos = evalQuad(pa, cp, pb, t);
      const ang = evalQuadTangent(pa, cp, pb, t);
      const vehicleSize = w < 320 ? 35 : w < 768 ? 39 : 42;

      if (leg.mode === 'plane') {
        const shadowPos = evalQuad(pa, groundCp, pb, t);
        const altitude = Math.sin(Math.PI * t);
        drawPlaneContrail(ctx, pa, cp, pb, t, dark);
        drawPlane(ctx, pos.x, pos.y, shadowPos.x, shadowPos.y, ang, vehicleSize, altitude, dark);
      } else if (leg.mode === 'ship') {
        drawShipWake(ctx, pa, cp, pb, t, animPhase, dark);
        drawShip(ctx, pos.x, pos.y, ang, vehicleSize, animPhase, dark);
      } else if (leg.mode === 'train') {
        drawTrain(ctx, pa, cp, pb, t, vehicleSize, dark);
      } else {
        drawCar(ctx, pos.x, pos.y, ang, vehicleSize, dark);
      }
    }
  }

  return hits;
}
