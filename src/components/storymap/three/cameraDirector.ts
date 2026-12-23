// 영화 같은 3D 시네마 카메라 연출기:
// - 머문 곳(dwell): 천천히 도는 궤도, 하단 폴라로이드에 핀이 가리지 않게 광학 중심 위로 이동
// - 출발·이동(move): 차·기차·배는 출발지와 도착지가 한 화면에 다 들어올 만큼 멀어졌다가 도착하면 다시 가까워진다, 비행기는 뒤쪽 위 3/4 추적
// - 먼 비행: 이륙 → 지구가 휘어 보이는 고도 상승 → 목적지 지형으로 하강 착륙(한 번의 끊김 없는 움직임)
// - 장 전환(transition): 하늘로 올라갔다 내려오는 0.9~1.2초 전환
// - 전체 경로(overview): 대한민국 한눈에 3D 부감(또는 단일 여행 전체 부감)
// - 지형 뚫림 방지(DEM 고도 검사), z13 한계 근접 제한, S곡선 속도·급회전 없음.

import * as THREE from 'three';
import type { StoryChapter, StoryMode, StoryStop } from '../../../api';
import {
  DEG2RAD,
  EARTH_RADIUS_KM,
  curvatureDropKm,
  curvatureFactor,
  elevationExaggeration,
  haversineKm,
  lngLatToMercKm,
  mercKmToLngLat,
  metersToWorldY,
  shortestAngleDelta,
  smootherstep,
  smoothstep,
  tileSizeKm,
  wrapMercKm,
} from './coords';
import { evalLegPath, evalSmoothedLegElevationMeters, type CompiledLegPath } from './routesAndEffects';
import { getLoadedModelsModule } from './modelBridge';
import { journeyStops } from './regionOverlay';
import type { StoryTileManager } from './tileManager';

export interface CameraState {
  targetX: number; // 메르카토르 km
  targetZ: number;
  targetY: number; // 지표/비행 고도(km)
  azimuth: number; // 라디안 (연속 누적, ±π 튐 없음)
  pitch: number;   // 지평선 위 앙각 (0.20 .. 1.32 rad)
  distance: number; // 카메라~타깃 거리 (km)
  viewOffsetRatio: number; // 화면 중심 위로 이동 비율 (0..0.18)
}

export interface CameraOutput {
  originX: number;
  originZ: number;
  originLat: number;
  cosLat: number;
  curveMul: number;
  camAltKm: number;
  exag: number;
  targetMercX: number;
  targetMercZ: number;
  localTarget: THREE.Vector3;
  vehicleWorldPos: { mercX: number; mercZ: number; lat: number; altKm: number } | null;
  vehicleHeadingRad: number;
  vehiclePitchRad: number;
  vehicleBankRad: number;
  vehicleMode: StoryMode | null;
  vehicleSpeed01: number;
  /** 0 = 가까이, 1 = 출발지·도착지가 한 화면에 다 보이게 멀어진 상태 */
  routeZoom: number;
}

const FOV_DEG = 38;
const MIN_CLEARANCE_KM = 0.42;

/** 대한민국 범위 판별(전체 경로 3D 부감용). */
export function isInKorea(lat: number, lng: number): boolean {
  return lat >= 33.0 && lat <= 38.7 && lng >= 124.5 && lng <= 131.9;
}

export class CinemaCameraDirector {
  public readonly state: CameraState = {
    targetX: 0,
    targetZ: 0,
    targetY: 0,
    azimuth: 0.32,
    pitch: 0.54,
    distance: 8,
    viewOffsetRatio: 0.14,
  };

  private initialized = false;
  private orbitAccum = 0;
  private lastStopKey = '';
  private baseOrbitAz = 0.28;
  private scenicCacheKey = '';
  private scenicCacheDemLoaded = false;
  private scenicCache: { sideSign: 1 | -1; peakAz: number | null; hasPeak: boolean; hasCoast: boolean } = {
    sideSign: 1,
    peakAz: null,
    hasPeak: false,
    hasCoast: false,
  };

  // 수동 조작 상태(사용자가 화면을 만지면 true)
  public manualMode = false;

  public reset(): void {
    this.initialized = false;
    this.manualMode = false;
    this.orbitAccum = 0;
    this.lastStopKey = '';
    this.scenicCacheKey = '';
    this.scenicCacheDemLoaded = false;
  }

  /**
   * 이동 장면 일반 규칙: 경로 좌우·전방에서 DEM 최고봉(눈 덮인 산)·바다/해안·명소를 탐색해
   * 더 볼 만한 풍경이 화면 위쪽 배경에 담기도록 카메라 위치(좌/우·낮은 앙각)를 자동 선정한다.
   */
  private analyzeScenicVista(
    legKey: string,
    mercX: number,
    mercZ: number,
    dirX: number,
    dirZ: number,
    tiles: StoryTileManager,
  ): { sideSign: 1 | -1; peakAz: number | null; hasPeak: boolean; hasCoast: boolean } {
    if (this.scenicCacheKey === legKey && this.scenicCacheDemLoaded) return this.scenicCache;

    // 진행 방향 기준 오른쪽 수직 벡터(right = (-dirZ, dirX) — x=동, z=남 좌표계에서 진행 북(-Z)이면 오른쪽은 동(+X)!)
    const rightX = -dirZ;
    const rightZ = dirX;
    const centerElev = Math.max(0, tiles.sampleElevationMeters(mercX, mercZ));

    let leftScore = 0;
    let rightScore = 0;
    let bestPeakElev = centerElev + 420;
    let bestPeakX = 0;
    let bestPeakZ = 0;
    let foundPeak = false;
    let foundCoast = false;
    let demHits = 0;

    // 1) 좌·우·전방 6~28km 반경의 DEM 고도·해안(바다) 샘플링
    const probes: Array<[number, number, number]> = [
      [4, 8, 1.0], [10, 14, 1.2], [18, 22, 1.0], [14, 6, 0.8],
      [4, -8, 1.0], [10, -14, 1.2], [18, -22, 1.0], [14, -6, 0.8],
      [10, 0, 0.9], [20, 0, 1.1], [28, 0, 1.0],
    ];
    for (const [fwd, rgt, w] of probes) {
      const px = wrapMercKm(mercX + dirX * fwd + rightX * rgt);
      const pz = mercZ + dirZ * fwd + rightZ * rgt;
      const d = tiles.sampleDemInfo(px, pz);
      if (!d) continue;
      if (d.z >= 7) demHits++;
      if (d.elevM > bestPeakElev) {
        bestPeakElev = d.elevM;
        bestPeakX = px;
        bestPeakZ = pz;
        foundPeak = true;
      }
      const isSea = d.elevM <= 1.0 && d.coast < 0.72;
      if (isSea) foundCoast = true;

      const scenicVal = (Math.max(0, d.elevM - centerElev) * 0.0022 + (isSea ? 1.8 : 0)) * w;
      if (rgt > 0) rightScore += scenicVal;
      else if (rgt < 0) leftScore += scenicVal;
    }

    // 2) 주변 28km 이내 대표 명소(LANDMARKS) 가산점
    const mod = getLoadedModelsModule();
    for (const lm of mod.LANDMARKS) {
      const mp = lngLatToMercKm(lm.lng, lm.lat);
      const dx = wrapMercKm(mp.x - mercX);
      const dz = mp.z - mercZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 28 || dist < 0.6) continue;
      const sideProj = dx * rightX + dz * rightZ;
      const bonus = (1 - dist / 28) * 2.2;
      if (sideProj > 0) rightScore += bonus;
      else leftScore += bonus;
    }

    // 볼 만한 풍경이 오른쪽(rightScore > leftScore)에 있으면 카메라는 왼쪽(-1)에 두어 오른쪽 풍경을 배경으로 비춘다!
    const sideSign: 1 | -1 = rightScore >= leftScore ? -1 : 1;
    let peakAz: number | null = null;
    if (foundPeak && bestPeakElev > 1350) {
      // 최고봉이 화면 위쪽(카메라 정면)에 오도록 하면서도, 카메라~탈것 사이 전경 능선이 가장 낮은 열린 계곡 쪽을 선택
      const toPeakX = wrapMercKm(bestPeakX - mercX);
      const toPeakZ = bestPeakZ - mercZ;
      const directPeakAz = Math.atan2(-toPeakX, -toPeakZ);
      const candidates = [
        directPeakAz,
        directPeakAz + 0.36,
        directPeakAz - 0.36,
        directPeakAz + 0.72,
        directPeakAz - 0.72,
        directPeakAz + 1.10,
        directPeakAz - 1.10,
      ];
      let bestAz = directPeakAz;
      let bestScore = -Infinity;
      const trackElevM = Math.max(centerElev, tiles.sampleElevationMeters(mercX, mercZ));
      for (const az of candidates) {
        // 카메라 쪽 방향 벡터(+sin(az), +cos(az))로 1.5~11km 구간의 전경 능선 차폐 정도를 꼼꼼히 검사
        const camDirX = Math.sin(az);
        const camDirZ = Math.cos(az);
        let maxObstruction = 0;
        for (const rKm of [1.8, 3.2, 5.0, 7.2, 9.5]) {
          const fg = tiles.sampleElevationMeters(wrapMercKm(mercX + camDirX * rKm), mercZ + camDirZ * rKm);
          // 18° 시선 기준 예상 시선 높이보다 높은 능선에 강한 패널티(기차가 산비탈에 가리는 현상 원천 차단)
          const sightM = trackElevM + rKm * 320;
          const excess = Math.max(0, fg - sightM);
          if (excess > maxObstruction) maxObstruction = excess;
        }
        // 봉우리 방향 일치도(화면 상단에 설산 유지) - 시선 차폐 패널티(열린 계곡 쪽 최우선)
        const alignBonus = Math.cos(shortestAngleDelta(az, directPeakAz)) * 900;
        const sc = alignBonus - maxObstruction * 3.2;
        if (sc > bestScore) {
          bestScore = sc;
          bestAz = az;
        }
      }
      peakAz = bestAz;
    }

    this.scenicCacheKey = legKey;
    this.scenicCacheDemLoaded = demHits >= 5;
    this.scenicCache = { sideSign, peakAz, hasPeak: foundPeak && bestPeakElev > 1350, hasCoast: foundCoast };
    return this.scenicCache;
  }

  /** 현재 위치의 위성 최대 줌(z13/z12)에 따른 최소 접근 거리(흐릿한 픽셀 노출 차단). */
  public minDistanceForLocation(lng: number, lat: number, tiles: StoryTileManager): number {
    const maxZ = Math.max(10, tiles.maxZoomAtLngLat(lng, lat));
    // z13 타일 폭 4.89km → 최소 거리 약 3.1km, z12 타일 폭 9.78km → 최소 거리 약 5.2km
    const tKm = tileSizeKm(maxZ);
    return Math.max(3.0, tKm * 0.62);
  }

  /** 한 손가락 드래그: 궤도 회전(방위각 + 앙각). */
  public applyOrbitDrag(dxPx: number, dyPx: number, viewportW: number, viewportH: number): void {
    this.manualMode = true;
    const scale = Math.max(240, Math.min(viewportW, viewportH));
    this.state.azimuth -= (dxPx / scale) * 2.4;
    this.state.pitch = Math.max(0.22, Math.min(1.36, this.state.pitch + (dyPx / scale) * 1.7));
  }

  /** 두 손가락 핀치 확대/축소 + 지면 팬. */
  public applyPinchPan(
    zoomRatio: number,
    panDxPx: number,
    panDyPx: number,
    viewportW: number,
    viewportH: number,
    tiles: StoryTileManager,
  ): void {
    this.manualMode = true;
    const ll = mercKmToLngLat(this.state.targetX, this.state.targetZ);
    const minDist = this.minDistanceForLocation(ll.lng, ll.lat, tiles);
    this.state.distance = Math.max(minDist, Math.min(4800, this.state.distance * zoomRatio));

    // 카메라 방향 기준 수평 팬
    const short = Math.max(240, Math.min(viewportW, viewportH));
    const kmPerPx = (this.state.distance * 0.95) / short;
    const rightX = Math.cos(this.state.azimuth);
    const rightZ = -Math.sin(this.state.azimuth);
    const fwdX = -Math.sin(this.state.azimuth);
    const fwdZ = -Math.cos(this.state.azimuth);

    this.state.targetX = wrapMercKm(this.state.targetX - (rightX * panDxPx - fwdX * panDyPx) * kmPerPx);
    this.state.targetZ = Math.max(-18000, Math.min(18000, this.state.targetZ - (rightZ * panDxPx - fwdZ * panDyPx) * kmPerPx));
  }

  /** 마우스 휠 줌. */
  public applyWheelZoom(deltaY: number, tiles: StoryTileManager): void {
    this.manualMode = true;
    const ll = mercKmToLngLat(this.state.targetX, this.state.targetZ);
    const minDist = this.minDistanceForLocation(ll.lng, ll.lat, tiles);
    const factor = Math.exp(deltaY * 0.0012);
    this.state.distance = Math.max(minDist, Math.min(4800, this.state.distance * factor));
  }

  /**
   * 매 프레임 시네마 목표 카메라 포즈를 계산하고 감쇠 보간 + 지형 충돌 방지를 적용한다.
   */
  public update(params: {
    camera: THREE.PerspectiveCamera;
    chapters: StoryChapter[];
    compiledByChapter: CompiledLegPath[][];
    mode: 'story' | 'trip';
    overview: boolean;
    overviewScope?: 'korea' | 'world';
    chapterIdx: number;
    stopIdx: number;
    legIdx: number | null;
    phase: 'dwell' | 'move' | 'transition';
    rawProgress: number;
    easedProgress: number;
    fastCommute?: boolean;
    playing: boolean;
    reducedMotion: boolean;
    tiles: StoryTileManager;
    viewportW: number;
    viewportH: number;
    dt: number;
  }): CameraOutput {
    const {
      camera,
      chapters,
      compiledByChapter,
      mode,
      overview,
      overviewScope = 'korea',
      chapterIdx,
      stopIdx,
      legIdx,
      phase,
      rawProgress,
      easedProgress,
      fastCommute = false,
      playing,
      reducedMotion,
      tiles,
      viewportW,
      viewportH,
      dt,
    } = params;

    const aspect = Math.max(0.35, viewportW / Math.max(1, viewportH));
    // 세로가 긴 모바일 화면(360×800)에서는 지형이 넓게 보이도록 거리 소폭 보정
    const portraitBoost = aspect < 0.7 ? 1 + (0.7 - aspect) * 0.75 : 1;
    const halfTanV = Math.tan((FOV_DEG * DEG2RAD) * 0.5);
    const halfTanH = halfTanV * aspect;

    let vehicleWorldPos: CameraOutput['vehicleWorldPos'] = null;
    let vehicleHeadingRad = 0;
    let vehiclePitchRad = 0;
    let vehicleBankRad = 0;
    let vehicleMode: StoryMode | null = null;
    let vehicleSpeed01 = 0;
    let routeZoom = 0;

    const goal: CameraState = { ...this.state };

    if (!this.manualMode) {
      if (overview) {
        // 전체 경로: '한국'은 대한민국 한눈에 3D 부감, '세계'는 해외 길까지 지구 전체 부감
        const allStops = chapters.flatMap(c => c.stops);
        const krStops = allStops.filter(s => isInKorea(s.lat, s.lng));
        const useKorea = overviewScope === 'korea' && mode === 'story' && krStops.length >= 2;
        const fitList = useKorea ? krStops : allStops;
        this.computeOverviewGoal(fitList, useKorea, aspect, goal);
      } else {
        const ch = chapters[chapterIdx];
        if (ch) {
          if (phase === 'dwell') {
            const st = ch.stops[stopIdx] ?? ch.stops[0];
            const mp = lngLatToMercKm(st.lng, st.lat);
            const stopKey = `${chapterIdx}:${stopIdx}`;
            if (stopKey !== this.lastStopKey) {
              this.lastStopKey = stopKey;
              this.orbitAccum = 0;
              // 현재 방위각에서 자연스럽게 이어서 천천히 궤도 회전(급회전 없음)
              this.baseOrbitAz = this.initialized ? this.state.azimuth : 0.38;
            }
            if (playing && !reducedMotion) {
              this.orbitAccum += dt * 0.16; // 약 9°/초의 영화 같은 느린 궤도
            }
            const minD = this.minDistanceForLocation(st.lng, st.lat, tiles);
            const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
            const approxExag = 1.65;
            const maxZ = tiles.maxZoomAtLngLat(st.lng, st.lat);
            const isMoveInArrival = ch.key.startsWith('movein:') && stopIdx === ch.stops.length - 1;
            const isHomeStop = st.role === 'home' || st.role === 'pickup' || st.role === 'dropoff';

            // 머문 곳: 더 높고 내려다보는 각도(38~50° → 42.5° ≈ 0.74 rad), 화면 폭 땅에서 6~9km 유지
            // 합친 날(movein:) 새 집 도착이나 집 출발/태우기에서는 집 모형과 얼굴 배지가 친근하게 보이도록 살짝 가까이
            const targetGroundWidthKm = isMoveInArrival ? 5.8 : isHomeStop && fastCommute ? 8.2 : maxZ >= 13 ? 7.0 : 8.4;
            const distForWidth = targetGroundWidthKm / (2 * Math.max(0.11, halfTanH));

            goal.targetX = mp.x;
            goal.targetZ = mp.z;
            goal.targetY = metersToWorldY(groundM, st.lat, approxExag) + 0.14;
            goal.distance = Math.max(minD * 1.35, Math.max(7.2, Math.min(26.5, distForWidth)));
            goal.pitch = isMoveInArrival ? 0.64 : fastCommute ? 0.56 : 0.74;
            goal.azimuth = this.baseOrbitAz + this.orbitAccum;
            // 하단 폴라로이드/축하 배너가 핀·집 모형을 가리지 않게 카메라 중심을 위로 이동
            goal.viewOffsetRatio = isMoveInArrival ? 0.10 : st.count > 0 ? 0.15 : 0.04;
            // 집→태우기→첫 장소처럼 빠르게 지나는 자리에서는 멀어진 채로 둔다(확대·축소 반복 방지)
            if (fastCommute && ch.stops.length > 1) {
              routeZoom = 1;
              goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, 0);
              this.blendToFit(goal, journeyStops(ch, stopIdx, false, true), 1, halfTanV, halfTanH, viewportH, tiles);
            }
          } else if (phase === 'move' && legIdx !== null) {
            const leg = compiledByChapter[chapterIdx]?.[legIdx];
            if (leg) {
              const ev = evalLegPath(leg, easedProgress);
              vehicleMode = leg.mode;
              vehicleWorldPos = {
                mercX: ev.mercX,
                mercZ: ev.mercZ,
                lat: ev.lat,
                altKm: ev.altKm,
              };
              // Three.js 모형 앞이 -Z이므로 진행 방향 (dirX, dirZ)을 향하는 Y 회전각
              vehicleHeadingRad = Math.atan2(-ev.dirX, -ev.dirZ);
              vehiclePitchRad = leg.mode === 'plane' ? ev.pitchRad * 0.55 : 0;
              // S곡선 양끝(이륙/정지)에서 부드러운 속도 프로파일
              vehicleSpeed01 = Math.sin(Math.PI * rawProgress);
              vehicleBankRad = Math.max(-0.5, Math.min(0.5, ev.turnRate * 2.2)) * vehicleSpeed01;

              const baseBehind = Math.atan2(-ev.dirX, -ev.dirZ);
              const minD = this.minDistanceForLocation(
                mercKmToLngLat(ev.mercX, ev.mercZ).lng,
                ev.lat,
                tiles,
              );
              const groundM =
                leg.mode === 'train' || leg.mode === 'car'
                  ? evalSmoothedLegElevationMeters(leg, easedProgress, tiles).elevM
                  : Math.max(0, tiles.sampleElevationMeters(ev.mercX, ev.mercZ));

              if (leg.mode === 'plane') {
                // 먼 비행: 이륙 → 카메라 고도 80~200km 느낌(지평선 뚜렷이 휘고 파란 대기 띠·아래 구름층) → 목적지 하강
                const bell = Math.sin(Math.PI * rawProgress);
                const cruiseCurve = Math.pow(bell, 1.85);
                const maxCruiseDist = Math.max(
                  95,
                  Math.min(255, Math.pow(Math.max(40, leg.distKm), 0.61) * 0.88),
                );
                const takeoffDist = Math.max(minD * 1.5, 10.5);
                const dist = (takeoffDist + (maxCruiseDist - takeoffDist) * cruiseCurve) * portraitBoost;
                const ex = elevationExaggeration(dist * 0.55);
                const groundY = metersToWorldY(groundM, ev.lat, ex);

                // 비행기가 화면 중앙에 안정적으로 자리 잡도록 전방 오프셋 최소화
                const leadKm = Math.min(dist * 0.055, leg.distKm * 0.03);
                goal.targetX = wrapMercKm(ev.mercX + ev.dirX * leadKm);
                goal.targetZ = ev.mercZ + ev.dirZ * leadKm;
                goal.targetY = groundY + ev.altKm * 0.96;
                goal.distance = dist;
                goal.pitch = 0.34 - 0.16 * cruiseCurve; // 이륙/착륙 19° → 순항 10°(둥근 지평선·대기 띠 강조)
                const sweep = Math.sin((rawProgress - 0.5) * Math.PI) * 0.14;
                goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, baseBehind + 0.34 + sweep);
                goal.viewOffsetRatio = 0.05;
              } else if (leg.mode === 'train') {
                // 기차: DEM 최고봉(알프스 설산 등)이 뒤쪽 화면 상단에 웅장하게 솟도록 낮은 앙각 + 봉우리 방향 자동 조준
                const scenic = this.analyzeScenicVista(
                  `${chapterIdx}:${legIdx}`,
                  ev.mercX,
                  ev.mercZ,
                  ev.dirX,
                  ev.dirZ,
                  tiles,
                );
                const bell = Math.sin(Math.PI * rawProgress);
                const baseD = Math.max(minD * 1.32, 7.6);
                const midPull = Math.min(13, Math.sqrt(Math.max(1, leg.distKm)) * 1.0);
                const dist = (baseD + midPull * bell * 0.38) * portraitBoost;
                const ex = elevationExaggeration(dist * 0.48);
                const groundY = metersToWorldY(groundM, ev.lat, ex);

                const leadKm = Math.min(dist * 0.015, Math.max(0.1, leg.distKm * 0.01));
                goal.targetX = wrapMercKm(ev.mercX + ev.dirX * leadKm);
                goal.targetZ = ev.mercZ + ev.dirZ * leadKm;
                goal.targetY = groundY + (scenic.hasPeak ? 0.55 : 0.22);
                goal.distance = dist;
                // 매끈한 교각 선로 위 5량 기차 전체가 절대 가리지 않으면서 뒤로 눈 덮인 알프스 봉우리가 솟는 20° 앙각
                goal.pitch = scenic.hasPeak ? 0.35 + 0.03 * bell : 0.40 + 0.05 * bell;
                // 최고봉 방향과 비스듬한 옆앞 3/4을 조화롭게 섞어 5량 기차 디테일 + 뒤쪽 설산을 동시에 담음
                const defaultSideAz = baseBehind + scenic.sideSign * (0.95 + 0.45 * smootherstep(0.10, 0.90, rawProgress));
                let targetAz = defaultSideAz;
                if (scenic.peakAz !== null) {
                  // 기차 진행선과 완전히 평행하지 않게 최소 0.58 rad 사선각 유지하면서 열린 계곡에서 설산을 배경으로 담음
                  const diffFromBehind = shortestAngleDelta(baseBehind, scenic.peakAz);
                  const minSide = Math.abs(diffFromBehind) < 0.58 ? (diffFromBehind >= 0 ? 0.62 : -0.62) : diffFromBehind;
                  targetAz = baseBehind + Math.max(-1.65, Math.min(1.65, minSide));
                }
                goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, targetAz);
                goal.viewOffsetRatio = scenic.hasPeak ? -0.10 : 0.02;
              } else if (leg.mode === 'ship') {
                // 배: 앞쪽 목적지 섬·해안선이 화면 위쪽에 들어오도록 낮은 앙각 + 비스듬한 3/4 구도
                const scenic = this.analyzeScenicVista(
                  `${chapterIdx}:${legIdx}`,
                  ev.mercX,
                  ev.mercZ,
                  ev.dirX,
                  ev.dirZ,
                  tiles,
                );
                const bell = Math.sin(Math.PI * rawProgress);
                const baseD = Math.max(minD * 1.35, 8.2);
                const midPull = Math.min(18, Math.sqrt(Math.max(1, leg.distKm)) * 1.25);
                const dist = (baseD + midPull * bell * 0.46) * portraitBoost;
                const ex = elevationExaggeration(dist * 0.48);
                const groundY = metersToWorldY(groundM, ev.lat, ex);

                // 앞쪽 목적지 섬·해안이 자연스럽게 화면 상단에 걸리도록 살짝 앞쪽 조준
                const leadKm = Math.min(dist * 0.055, Math.max(0.25, leg.distKm * 0.03));
                goal.targetX = wrapMercKm(ev.mercX + ev.dirX * leadKm);
                goal.targetZ = ev.mercZ + ev.dirZ * leadKm;
                goal.targetY = groundY + 0.18;
                goal.distance = dist;
                goal.pitch = 0.22 + 0.03 * bell; // 약 12.5~14°로 앞쪽 목적지 섬(레당섬)과 해안이 화면 상단에 선명히 들어옴
                const shipAz = baseBehind + scenic.sideSign * (0.48 + 0.30 * smootherstep(0.12, 0.88, rawProgress));
                goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, shipAz);
                goal.viewOffsetRatio = -0.05;
              } else {
                // 자동차: 머문 곳을 보던 높이에서 차를 따라 나섰다가, 아래 '이동 줌'이 출발지·도착지가 한눈에 보이게 멀어진다.
                // 지도처럼 늘 북쪽을 위로 두어 어느 쪽으로 가는지 헷갈리지 않게 한다.
                const st = easedProgress < 0.5 ? leg.from : leg.to;
                goal.targetX = ev.mercX;
                goal.targetZ = ev.mercZ;
                goal.targetY = metersToWorldY(groundM, ev.lat, 1.65) + 0.14;
                goal.distance = this.dwellDistance(st.lng, st.lat, halfTanH, tiles, 7.6);
                goal.pitch = 0.74;
                goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, 0);
                goal.viewOffsetRatio = 0.08;
              }

              // 이동 줌: 출발 직후 멀어져 두 곳을 모두 담고, 도착 직전에 다시 가까워진다(비행기는 자체 상승·하강 연출)
              if (leg.mode !== 'plane') {
                const homeward = (r?: StoryStop['role']) => r === 'home' || r === 'pickup' || r === 'dropoff';
                const zoomOut = fastCommute && homeward(leg.from.role) ? 1 : smootherstep(0, 0.34, rawProgress);
                const zoomIn = fastCommute && homeward(leg.to.role) ? 1 : 1 - smootherstep(0.7, 1, rawProgress);
                routeZoom = Math.min(zoomOut, zoomIn);
                this.blendToFit(goal, journeyStops(ch, stopIdx, true, fastCommute), routeZoom, halfTanV, halfTanH, viewportH, tiles);
              }
            }
          } else {
            // 하루 장 사이 전환(0.9~1.2초): 하늘로 올라갔다 다음 장으로 내려오는 호
            const prevCh = chapters[Math.max(0, chapterIdx - 1)];
            const a = prevCh.stops[prevCh.stops.length - 1];
            const b = ch.stops[0];
            const ma = lngLatToMercKm(a.lng, a.lat);
            const mb = lngLatToMercKm(b.lng, b.lat);
            const dx = wrapMercKm(mb.x - ma.x);
            const dz = mb.z - ma.z;
            const dKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
            const u = smootherstep(0, 1, rawProgress);
            const arc = Math.sin(Math.PI * rawProgress);

            const mx = wrapMercKm(ma.x + dx * u);
            const mz = ma.z + dz * u;
            const lat = a.lat + (b.lat - a.lat) * u;
            const minD = this.minDistanceForLocation(b.lng, b.lat, tiles);
            const peakDist = Math.max(minD * 2.5, Math.min(1400, 16 + dKm * 0.65));
            const endDist = Math.max(minD * 1.42, 5.4);
            const dist = (endDist + (peakDist - endDist) * Math.pow(arc, 0.85)) * portraitBoost;
            const groundM = Math.max(0, tiles.sampleElevationMeters(mx, mz));

            goal.targetX = mx;
            goal.targetZ = mz;
            goal.targetY = metersToWorldY(groundM, lat, elevationExaggeration(dist * 0.5)) + 0.15;
            goal.distance = dist;
            goal.pitch = 0.46 + 0.36 * arc; // 정점에서 부감으로 넓게 본 뒤 부드럽게 하강
            goal.azimuth = this.state.azimuth + shortestAngleDelta(this.state.azimuth, 0.3 + u * 0.15);
            goal.viewOffsetRatio = 0.08;
          }
        }
      }

      // 첫 프레임 또는 reduced-motion이면 즉시 스냅, 평소에는 부드러운 지수 감쇠(급회전 없음)
      if (!this.initialized || reducedMotion) {
        Object.assign(this.state, goal);
        this.initialized = true;
      } else {
        const posAlpha = 1 - Math.exp(-dt * (overview ? 8.0 : phase === 'move' ? 6.5 : 4.8));
        const angAlpha = 1 - Math.exp(-dt * (overview ? 6.5 : phase === 'move' ? 3.4 : 3.8));
        const distAlpha = 1 - Math.exp(-dt * (overview ? 8.2 : 4.5));

        const dx = wrapMercKm(goal.targetX - this.state.targetX);
        const dz = goal.targetZ - this.state.targetZ;
        this.state.targetX = wrapMercKm(this.state.targetX + dx * posAlpha);
        this.state.targetZ += dz * posAlpha;
        this.state.targetY += (goal.targetY - this.state.targetY) * posAlpha;

        // 방위각 최대 회전 속도를 제한해 급회전 완벽 차단
        const dAz = shortestAngleDelta(this.state.azimuth, goal.azimuth);
        const maxAzStep = Math.max(0.05, dt * 1.35);
        const stepAz = Math.max(-maxAzStep, Math.min(maxAzStep, dAz * angAlpha));
        this.state.azimuth += stepAz;

        this.state.pitch += (goal.pitch - this.state.pitch) * angAlpha;
        // 거리는 로그 공간에서 보간해 줌 인/아웃 속도가 체감상 균일하게
        const logCur = Math.log(Math.max(1, this.state.distance));
        const logGoal = Math.log(Math.max(1, goal.distance));
        this.state.distance = Math.exp(logCur + (logGoal - logCur) * distAlpha);
        this.state.viewOffsetRatio += (goal.viewOffsetRatio - this.state.viewOffsetRatio) * (1 - Math.exp(-dt * 5.0));
      }
    } else {
      // 수동 조작 중에는 뷰 오프셋을 0으로 부드럽게 되돌림
      this.state.viewOffsetRatio += (0 - this.state.viewOffsetRatio) * (1 - Math.exp(-dt * 6));
    }

    // 카메라 월드 좌표 계산
    const horizDist = Math.cos(this.state.pitch) * this.state.distance;
    const vertDist = Math.sin(this.state.pitch) * this.state.distance;
    const camOffsetX = Math.sin(this.state.azimuth) * horizDist;
    const camOffsetZ = Math.cos(this.state.azimuth) * horizDist;

    const camWorldX = wrapMercKm(this.state.targetX + camOffsetX);
    const camWorldZ = Math.max(-19500, Math.min(19500, this.state.targetZ + camOffsetZ));
    const camLL = mercKmToLngLat(camWorldX, camWorldZ);
    const cosLat = Math.max(0.14, Math.cos(camLL.lat * DEG2RAD));

    // 카메라 고도 기준 실시간 지형 과장 배율(1.6 ~ 2.6)
    const roughAltKm = Math.max(0.5, this.state.targetY + vertDist);
    const exag = elevationExaggeration(roughAltKm);

    // 지형 뚫림 방지: 카메라 바로 아래 + 주변 4점 + 카메라↔타깃 시선상 3점 DEM 고도를 확인해 능선이 탈것을 가리지 않게 함
    let maxGroundM = tiles.sampleElevationMeters(camWorldX, camWorldZ);
    const probeR = Math.min(2.5, Math.max(0.35, this.state.distance * 0.06));
    for (const [ox, oz] of [
      [probeR, 0],
      [-probeR, 0],
      [0, probeR],
      [0, -probeR],
    ]) {
      const m = tiles.sampleElevationMeters(wrapMercKm(camWorldX + ox), camWorldZ + oz);
      if (m > maxGroundM) maxGroundM = m;
    }
    const camGroundY = metersToWorldY(Math.max(0, maxGroundM), camLL.lat, exag);
    let desiredCamY = this.state.targetY + vertDist;

    // 시선 경로 중간 능선 차폐 검사(기차 전체 5량이 앞 산비탈에 가리지 않게 확실히 넘기되 설산 배경 유지)
    if (this.state.distance < 90) {
      const segDx = wrapMercKm(this.state.targetX - camWorldX);
      const segDz = this.state.targetZ - camWorldZ;
      const segLen = Math.max(0.1, Math.hypot(segDx, segDz));
      const perpX = -segDz / segLen;
      const perpZ = segDx / segLen;
      const clearKm = vehicleMode === 'train' ? 0.68 : 0.45;
      const maxLiftCamY = desiredCamY + Math.max(3.2, vertDist * 1.15);
      for (const f of [0.16, 0.32, 0.48, 0.64, 0.78]) {
        const bx = wrapMercKm(camWorldX + segDx * f);
        const bz = camWorldZ + segDz * f;
        let pm = Math.max(0, tiles.sampleElevationMeters(bx, bz));
        const halfCheck = vehicleMode === 'train' ? 0.75 : 0.42;
        for (const side of [-halfCheck, halfCheck]) {
          const sm = Math.max(0, tiles.sampleElevationMeters(wrapMercKm(bx + perpX * side), bz + perpZ * side));
          if (sm > pm) pm = sm;
        }
        const pLat = mercKmToLngLat(bx, bz).lat;
        const peakY = metersToWorldY(pm, pLat, exag) + clearKm;
        const neededCamY = (peakY - this.state.targetY * f) / Math.max(0.24, 1 - f);
        if (neededCamY > desiredCamY) desiredCamY = Math.min(maxLiftCamY, neededCamY);
      }
    }
    const safeCamY = Math.max(desiredCamY, camGroundY + MIN_CLEARANCE_KM);
    const camAltKm = Math.max(0.3, safeCamY - camGroundY);
    const curveMul = curvatureFactor(camAltKm);

    // 부동 원점을 카메라 수평 위치(camWorldX, camWorldZ)에 고정 → 카메라 로컬 XZ = (0, 0), float32 떨림 제로!
    const originX = camWorldX;
    const originZ = camWorldZ;
    const localTargetX = wrapMercKm(this.state.targetX - originX);
    const localTargetZ = this.state.targetZ - originZ;
    const targetDrop = curvatureDropKm(localTargetX, localTargetZ, cosLat, curveMul);
    const localTarget = new THREE.Vector3(localTargetX, this.state.targetY - targetDrop, localTargetZ);

    // 고고도 비행 순항 시 화각을 38° → 48°로 부드럽게 넓혀 둥근 지구 지평선의 웅장함을 살림
    const cruiseFovBoost = !overview && phase === 'move' && vehicleMode === 'plane'
      ? smoothstep(32, 125, camAltKm) * 10.0
      : 0;
    camera.fov = FOV_DEG + cruiseFovBoost;
    camera.aspect = aspect;
    camera.near = Math.max(0.08, Math.min(80, safeCamY * 0.035));
    const horizonDist = Math.sqrt(2 * (EARTH_RADIUS_KM / Math.max(0.18, curveMul)) * Math.max(10, safeCamY) + safeCamY * safeCamY);
    camera.far = Math.max(520, Math.min(36000, horizonDist * 2.8 + safeCamY * 3.0 + 420));

    // 하단 폴라로이드 카드가 핀을 가리지 않게 광학 중심 위로 이동(시프트 렌즈 기법)
    if (Math.abs(this.state.viewOffsetRatio) > 0.002) {
      const offY = Math.round(viewportH * this.state.viewOffsetRatio);
      camera.setViewOffset(viewportW, viewportH, 0, offY, viewportW, viewportH);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();

    camera.position.set(0, safeCamY, 0);
    camera.lookAt(localTarget);
    camera.updateMatrixWorld();

    return {
      originX,
      originZ,
      originLat: camLL.lat,
      cosLat,
      curveMul,
      camAltKm,
      exag,
      targetMercX: this.state.targetX,
      targetMercZ: this.state.targetZ,
      localTarget,
      vehicleWorldPos,
      vehicleHeadingRad,
      vehiclePitchRad,
      vehicleBankRad,
      vehicleMode,
      vehicleSpeed01,
      routeZoom,
    };
  }

  /** 머문 곳을 볼 때의 카메라 거리(화면 폭에 땅 widthKm가 담기게). */
  private dwellDistance(lng: number, lat: number, halfTanH: number, tiles: StoryTileManager, widthKm: number): number {
    const minD = this.minDistanceForLocation(lng, lat, tiles);
    return Math.max(minD * 1.35, Math.max(7.2, Math.min(26.5, widthKm / (2 * Math.max(0.11, halfTanH)))));
  }

  /** 여러 장소가 위아래 화면 요소(제목 줄·재생 막대)를 피해 한 화면에 들어오는 카메라 목표. */
  public fitStops(
    stops: { lat: number; lng: number }[],
    azimuth: number,
    halfTanV: number,
    halfTanH: number,
    viewportH: number,
  ): { x: number; z: number; distance: number; pitch: number } {
    const pitch = 1.08; // 약 62° — 지도처럼 내려다보되 산의 높낮이는 남긴다
    const first = lngLatToMercKm(stops[0].lng, stops[0].lat);
    const sinA = Math.sin(azimuth);
    const cosA = Math.cos(azimuth);
    // 카메라 기준 오른쪽(u)·앞쪽(v) 땅 좌표
    const uv = stops.map(s => {
      const m = lngLatToMercKm(s.lng, s.lat);
      const dx = wrapMercKm(m.x - first.x);
      const dz = m.z - first.z;
      return [dx * cosA - dz * sinA, -dx * sinA - dz * cosA];
    });
    // 이름표가 핀 위로 솟으므로 위쪽 여백을 더 둔다
    const top = 1 - (2 * Math.min(190, viewportH * 0.27)) / viewportH;
    const bottom = -1 + (2 * Math.min(170, viewportH * 0.24)) / viewportH;
    const side = 0.66;
    let cu = 0;
    let cv = 0;
    let d = 10;
    for (let i = 0; i < 24; i++) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [u, v] of uv) {
        const depth = Math.max(d * 0.15, d + (v - cv) * Math.cos(pitch));
        const sx = (u - cu) / (depth * halfTanH);
        const sy = ((v - cv) * Math.sin(pitch)) / (depth * halfTanV);
        x0 = Math.min(x0, sx);
        x1 = Math.max(x1, sx);
        y0 = Math.min(y0, sy);
        y1 = Math.max(y1, sy);
      }
      cu += ((x0 + x1) / 2) * d * halfTanH;
      cv += (((y0 + y1) / 2 - (top + bottom) / 2) * d * halfTanV) / Math.sin(pitch);
      d = Math.max(4, d * Math.max(0.3, Math.max((x1 - x0) / (2 * side), (y1 - y0) / (top - bottom))));
    }
    return {
      x: wrapMercKm(first.x + cu * cosA - cv * sinA),
      z: first.z - cu * sinA - cv * cosA,
      distance: Math.min(4200, d),
      pitch,
    };
  }

  /** goal을 '모든 장소가 보이는' 자세 쪽으로 w만큼 옮긴다. 이미 가까이서 다 보이는 짧은 이동은 거의 그대로다. */
  private blendToFit(
    goal: CameraState,
    stops: StoryStop[],
    w: number,
    halfTanV: number,
    halfTanH: number,
    viewportH: number,
    tiles: StoryTileManager,
  ): void {
    const fit = this.fitStops(stops, goal.azimuth, halfTanV, halfTanH, viewportH);
    const far = Math.max(goal.distance, fit.distance);
    const ll = mercKmToLngLat(fit.x, fit.z);
    const fitY = metersToWorldY(Math.max(0, tiles.sampleElevationMeters(fit.x, fit.z)), ll.lat, elevationExaggeration(far));
    goal.targetX = wrapMercKm(goal.targetX + wrapMercKm(fit.x - goal.targetX) * w);
    goal.targetZ += (fit.z - goal.targetZ) * w;
    goal.targetY += (fitY - goal.targetY) * w;
    goal.distance *= Math.pow(far / goal.distance, w);
    goal.pitch += (fit.pitch - goal.pitch) * w;
    goal.viewOffsetRatio *= 1 - w;
  }

  /** 전체 경로 3D 부감 카메라 목표 계산. */
  private computeOverviewGoal(
    stops: { lat: number; lng: number }[],
    isKoreaOverview: boolean,
    aspect: number,
    goal: CameraState,
  ): void {
    if (isKoreaOverview) {
      // 남한 전체(제주~휴전선, 서해~동해)가 세로 화면에 똑바로 꽉 차는 선명한 3D 부감
      const center = lngLatToMercKm(127.75, 35.82);
      goal.targetX = center.x;
      goal.targetZ = center.z;
      goal.targetY = 0.6;
      goal.azimuth = 0.0; // 북쪽이 정위(똑바로)
      goal.pitch = 1.18;  // 약 68° 3D 입체 부감(지형 요철은 살리고 한반도 전체 왜곡 없이 꽉 채움)
      const halfTanV = Math.tan((FOV_DEG * DEG2RAD) * 0.5);
      const halfTanH = halfTanV * Math.max(0.38, aspect);
      // 남한 폭 ~540km, 세로 ~860km가 화면에 꽉 차도록 자동 계산
      const needW = 540 / (2 * halfTanH);
      const needH = 880 / (2 * halfTanV);
      goal.distance = Math.max(920, Math.min(1820, Math.max(needW, needH)));
      goal.viewOffsetRatio = 0.02;
      return;
    }

    if (stops.length === 0) {
      const c = lngLatToMercKm(127.8, 36.3);
      goal.targetX = c.x;
      goal.targetZ = c.z;
      goal.targetY = 0;
      goal.azimuth = 0.1;
      goal.pitch = 0.85;
      goal.distance = 980;
      goal.viewOffsetRatio = 0;
      return;
    }

    const first = lngLatToMercKm(stops[0].lng, stops[0].lat);
    let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
    for (const s of stops) {
      const p = lngLatToMercKm(s.lng, s.lat);
      const dx = wrapMercKm(p.x - first.x);
      const dz = p.z - first.z;
      if (dx < minX) minX = dx;
      if (dx > maxX) maxX = dx;
      if (dz < minZ) minZ = dz;
      if (dz > maxZ) maxZ = dz;
    }

    const spanX = Math.max(12, maxX - minX);
    const spanZ = Math.max(12, maxZ - minZ);
    const radius = Math.hypot(spanX, spanZ) * 0.5;
    const halfFovV = (FOV_DEG * DEG2RAD) * 0.5;
    const halfFovH = Math.atan(Math.tan(halfFovV) * Math.max(0.45, aspect));
    const minHalf = Math.min(halfFovV, halfFovH);

    goal.targetX = wrapMercKm(first.x + (minX + maxX) * 0.5);
    goal.targetZ = first.z + (minZ + maxZ) * 0.5;
    goal.targetY = 0.5;
    goal.azimuth = 0.06;
    goal.pitch = spanX > 3500 ? 1.18 : 0.80;
    goal.distance = Math.max(18, Math.min(14500, (radius / Math.sin(minHalf)) * (spanX > 3500 ? 1.12 : 1.44)));
    goal.viewOffsetRatio = 0.02;
  }
}

export { smoothstep };
