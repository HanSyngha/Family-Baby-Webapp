// 3D 이동 경로 및 교통수단별 시각 효과:
// - 화면 기준 일정 두께의 빛나는 지나온 길(산에 가려지면 옅은 고스트 통과)
// - 갈 길 점선
// - 비행: 하늘 위 부드러운 호 + 땅의 그림자 선 + 이중 비행운(contrail)
// - 기차: 땅에 붙은 침목·레일 선로 무늬
// - 배: 수면 위 V자 거품 물살(wake)
// - 자동차: 바다를 건너는 구간도 자연스럽게 이어지는 따뜻한 산호빛 빛나는 길

import * as THREE from 'three';
import type { StoryChapter, StoryMode, StoryStop } from '../../../api';
import {
  curvatureDropKm,
  haversineKm,
  invCosLat,
  lngLatToMercKm,
  metersToWorldY,
  wrapMercKm,
} from './coords';
import type { StoryTileManager } from './tileManager';

export interface RouteSamplePoint {
  mercX: number;
  mercZ: number;
  lat: number;
  lng: number;
  arcKm: number; // 구간 시작으로부터 누적 거리
  altKm: number; // 지표 위 추가 고도(비행 아치 등)
}

export interface CompiledLegPath {
  chapterIdx: number;
  legIdx: number;
  mode: StoryMode;
  distKm: number;
  from: StoryStop;
  to: StoryStop;
  peakArcKm: number; // 비행기 정점 고도(지표 위 메르카토르 km)
  /** 집으로 오가는 통근 구간(전체 경로 화면에서 아주 옅게 그려 수십 번 겹쳐도 두꺼워지지 않게) */
  isHomeCommute: boolean;
  samples: RouteSamplePoint[];
  /** DEM 기반 매끈하게 보정된(이동 평균 + 최대 경사 6% + 교각 띄움) 고도 캐시 */
  smoothElevRev: number;
  smoothElevM: Float32Array;
  rawElevM: Float32Array;
}

const isHomeRole = (r?: StoryStop['role']): boolean =>
  r === 'home' || r === 'pickup' || r === 'dropoff';

/** 두 정점 사이의 3D 경로 샘플 배열 생성(태평양 최단 경도 랩어라운드 포함). */
export function buildLegPath(
  chapterIdx: number,
  legIdx: number,
  from: StoryStop,
  to: StoryStop,
  mode: StoryMode,
): CompiledLegPath {
  const distKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
  const a = lngLatToMercKm(from.lng, from.lat);
  const b = lngLatToMercKm(to.lng, to.lat);
  const dx = wrapMercKm(b.x - a.x);
  const dz = b.z - a.z;

  // 장거리 이동일수록 매끄러운 곡선과 정확한 산악 지형 추종을 위해 샘플 수 충분히 확보
  const steps = mode === 'plane' ? 72 : distKm > 40 ? 56 : 36;

  // 비행 아치 최고 고도: 80~200km 카메라 순항 감각에 맞춰 구름층(12.5km) 위로 60~85km 상승
  const peakArcKm =
    mode === 'plane'
      ? Math.max(6, Math.min(82, Math.pow(Math.max(10, distKm), 0.52) * 0.72))
      : 0;

  // 자동차/기차/배는 직선보다 우아한 미세 곡률(길거리/해로 느낌) 부여
  const mercDist = Math.hypot(dx, dz);
  const perpX = mercDist > 1e-4 ? -dz / mercDist : 0;
  const perpZ = mercDist > 1e-4 ? dx / mercDist : 0;
  const sideBend =
    mode === 'plane'
      ? -Math.min(mercDist * 0.08, 420) // 북반구 대권항로 느낌으로 북쪽 호
      : mode === 'ship'
        ? mercDist * 0.055
        : mercDist * (distKm < 20 ? 0.014 : 0.028) * ((legIdx % 2 === 0 ? 1 : -1));

  const samples: RouteSamplePoint[] = [];
  let accKm = 0;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const bell = Math.sin(Math.PI * t);
    // 비행기 대권 북쪽 휨은 양쪽 모두 북반구일 때 북쪽(-Z)으로 자연스럽게 휘게
    const bendSign = mode === 'plane' && (from.lat + to.lat) > 0 ? (dx < 0 ? 1 : -1) : 1;
    const mx = a.x + dx * t + perpX * sideBend * bell * bendSign;
    const mz = a.z + dz * t + perpZ * sideBend * bell * bendSign;

    // 위도는 선형 근사(메르카토르 Z에서 역변환)
    const lat = from.lat + (to.lat - from.lat) * t;
    const lng = from.lng + ((to.lng - from.lng + 540) % 360 - 180) * t;
    // 비행 이륙·착륙 프로파일: 양끝에서 부드럽게 낮게 이륙·착륙하고 중앙 순항에서 고고도 도달
    const altKm = mode === 'plane' ? peakArcKm * Math.pow(bell, 1.35) : 0;

    if (i > 0) {
      const prev = samples[i - 1];
      accKm += Math.hypot(mx - prev.mercX, mz - prev.mercZ);
    }

    samples.push({ mercX: mx, mercZ: mz, lat, lng, arcKm: accKm, altKm });
  }

  const isHomeCommute =
    mode !== 'plane' && (isHomeRole(from.role) || isHomeRole(to.role));
  return {
    chapterIdx,
    legIdx,
    mode,
    distKm,
    from,
    to,
    peakArcKm,
    isHomeCommute,
    samples,
    smoothElevRev: -1,
    smoothElevM: new Float32Array(samples.length),
    rawElevM: new Float32Array(samples.length),
  };
}

/**
 * 기차·자동차 경로 높이를 경로를 따라 매끈하게(이동 평균 + 최대 경사 6% 제한 + 지형 위 교각 띄움) 계산·캐시한다.
 * 알프스 등 급경사 산악에서도 선로·기차가 산비탈에 파묻히지 않고 매끈한 고가교(viaduct)처럼 통과한다.
 */
export function ensureSmoothedLegElevations(leg: CompiledLegPath, tiles: StoryTileManager): void {
  if (leg.smoothElevRev === tiles.detailRevision) return;
  const s = leg.samples;
  const n = s.length;
  const raw = leg.rawElevM;
  const sm = leg.smoothElevM;

  for (let i = 0; i < n; i++) {
    const m = Math.max(0, tiles.sampleElevationMeters(s[i].mercX, s[i].mercZ));
    raw[i] = m;
    sm[i] = m;
  }

  if (leg.mode === 'ship' || leg.mode === 'plane' || n < 3) {
    leg.smoothElevRev = tiles.detailRevision;
    return;
  }

  // 구간별 실제 수평 거리(m)
  const dsM = new Float32Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dsM[i] = Math.max(40, haversineKm(s[i].lat, s[i].lng, s[i + 1].lat, s[i + 1].lng) * 1000);
  }

  // 1) 6회 가중 이동 평균으로 급격한 DEM 요철 완화
  const tmp = new Float32Array(n);
  for (let pass = 0; pass < 6; pass++) {
    tmp[0] = sm[0];
    tmp[n - 1] = sm[n - 1];
    for (let i = 1; i < n - 1; i++) {
      tmp[i] = sm[i - 1] * 0.25 + sm[i] * 0.5 + sm[i + 1] * 0.25;
    }
    sm.set(tmp);
  }

  // 2) 최대 경사 6%(0.06 m/m) 양방향 완화(기차가 절벽을 수직 등반하지 않게)
  const MAX_GRADE = 0.06;
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < n - 1; i++) {
      const cap = dsM[i] * MAX_GRADE;
      if (sm[i + 1] > sm[i] + cap) sm[i + 1] = sm[i] + cap;
      else if (sm[i + 1] < sm[i] - cap) sm[i + 1] = sm[i] - cap;
    }
    for (let i = n - 2; i >= 0; i--) {
      const cap = dsM[i] * MAX_GRADE;
      if (sm[i] > sm[i + 1] + cap) sm[i] = sm[i + 1] + cap;
      else if (sm[i] < sm[i + 1] - cap) sm[i] = sm[i + 1] - cap;
    }
  }

  // 3) 지형 파묻힘 방지:
  //    - 자동차는 도로가 공중에 붕 뜨지 않게 지형 위 14~55m 안에서 매끈하게 밀착
  //    - 기차는 계곡 위를 고가교(viaduct)처럼 부드럽게 횡단하되 과도한 공중 부양(최대 220m)은 절제
  const minLiftM = leg.mode === 'train' ? 24 : 14;
  const maxFloatM = leg.mode === 'train' ? 220 : 52;
  for (let i = 0; i < n; i++) {
    if (sm[i] < raw[i] + minLiftM) sm[i] = raw[i] + minLiftM;
  }
  if (leg.mode === 'train') {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n - 1; i++) {
        const cap = dsM[i] * MAX_GRADE;
        if (sm[i + 1] < sm[i] - cap) sm[i + 1] = sm[i] - cap;
      }
      for (let i = n - 2; i >= 0; i--) {
        const cap = dsM[i] * MAX_GRADE;
        if (sm[i] < sm[i + 1] - cap) sm[i] = sm[i + 1] - cap;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (sm[i] > raw[i] + maxFloatM) sm[i] = raw[i] + maxFloatM;
  }
  // 마지막 3회 미세 이동 평균(땅 위 최소 여유 유지하면서 매끈한 곡선)
  for (let pass = 0; pass < 3; pass++) {
    tmp[0] = sm[0];
    tmp[n - 1] = sm[n - 1];
    for (let i = 1; i < n - 1; i++) {
      tmp[i] = Math.max(raw[i] + minLiftM, sm[i - 1] * 0.22 + sm[i] * 0.56 + sm[i + 1] * 0.22);
    }
    sm.set(tmp);
  }

  leg.smoothElevRev = tiles.detailRevision;
}

/** 정규화 진행도 u∈[0,1]에서 매끈하게 보정된 경로 고도(m)와 지면 고도(m)를 반환한다. */
export function evalSmoothedLegElevationMeters(
  leg: CompiledLegPath,
  u: number,
  tiles: StoryTileManager,
): { elevM: number; rawM: number } {
  ensureSmoothedLegElevations(leg, tiles);
  const n = leg.samples.length - 1;
  const f = Math.max(0, Math.min(1, u)) * n;
  const i0 = Math.min(n - 1, Math.floor(f));
  const frac = f - i0;
  return {
    elevM: leg.smoothElevM[i0] + (leg.smoothElevM[i0 + 1] - leg.smoothElevM[i0]) * frac,
    rawM: leg.rawElevM[i0] + (leg.rawElevM[i0 + 1] - leg.rawElevM[i0]) * frac,
  };
}

/** 경로 위 정규화 위치 u∈[0,1]의 보간 좌표·접선(진행 방향)·고도를 반환한다. */
export function evalLegPath(path: CompiledLegPath, u: number): {
  mercX: number;
  mercZ: number;
  lat: number;
  altKm: number;
  dirX: number;
  dirZ: number;
  pitchRad: number;
  turnRate: number;
} {
  const s = path.samples;
  const n = s.length - 1;
  const clamped = Math.max(0, Math.min(1, u));
  const f = clamped * n;
  const i0 = Math.min(n - 1, Math.floor(f));
  const frac = f - i0;

  const p0 = s[i0];
  const p1 = s[i0 + 1];
  const mercX = p0.mercX + (p1.mercX - p0.mercX) * frac;
  const mercZ = p0.mercZ + (p1.mercZ - p0.mercZ) * frac;
  const lat = p0.lat + (p1.lat - p0.lat) * frac;
  const altKm = p0.altKm + (p1.altKm - p0.altKm) * frac;

  const dx = p1.mercX - p0.mercX;
  const dz = p1.mercZ - p0.mercZ;
  const dHoriz = Math.max(1e-5, Math.hypot(dx, dz));
  const dirX = dx / dHoriz;
  const dirZ = dz / dHoriz;

  const dAlt = p1.altKm - p0.altKm;
  const pitchRad = Math.atan2(dAlt, dHoriz);

  // 곡률(좌우 선회 각속도) 추정 — 비행기·자동차 뱅크 각도용
  const ip = Math.max(0, i0 - 1);
  const inx = Math.min(n, i0 + 2);
  const prevAng = Math.atan2(s[i0].mercX - s[ip].mercX, -(s[i0].mercZ - s[ip].mercZ));
  const nextAng = Math.atan2(s[inx].mercX - s[i0 + 1].mercX, -(s[inx].mercZ - s[i0 + 1].mercZ));
  let turn = nextAng - prevAng;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;

  return { mercX, mercZ, lat, altKm, dirX, dirZ, pitchRad, turnRate: turn };
}

// 화면 픽셀 두께가 일정한 동적 리본 버퍼 최대 정점 수(전체 경로 60장 모든 길 수용)
const MAX_RIBBON_SEGS = 4200;

interface ScreenRibbon {
  meshVisible: THREE.Mesh;
  meshOccluded?: THREE.Mesh;
  geo: THREE.BufferGeometry;
  posArr: Float32Array;
  nextArr: Float32Array;
  prevArr: Float32Array;
  sideArr: Float32Array;
  uvArr: Float32Array;
  uniforms: Record<string, THREE.IUniform>;
  uniformsOcc?: Record<string, THREE.IUniform>;
  cursorSeg: number;
}

const RIBBON_VERT = /* glsl */ `
  attribute vec3 aPrev;
  attribute vec3 aNext;
  attribute float aSide;
  attribute vec2 aLineUv;

  uniform vec2 uResolution;
  uniform float uPixelWidth;

  varying vec2 vLineUv;

  void main() {
    vLineUv = aLineUv;

    vec4 clipCurr = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vec4 clipPrev = projectionMatrix * modelViewMatrix * vec4(aPrev, 1.0);
    vec4 clipNext = projectionMatrix * modelViewMatrix * vec4(aNext, 1.0);

    vec2 ndcCurr = clipCurr.xy / max(0.001, abs(clipCurr.w));
    vec2 ndcPrev = clipPrev.xy / max(0.001, abs(clipPrev.w));
    vec2 ndcNext = clipNext.xy / max(0.001, abs(clipNext.w));

    float aspect = uResolution.x / max(1.0, uResolution.y);
    vec2 dir = (ndcNext - ndcPrev) * vec2(aspect, 1.0);
    float len = length(dir);
    if (len < 1e-5) {
      dir = vec2(1.0, 0.0);
    } else {
      dir /= len;
    }

    vec2 perp = vec2(-dir.y, dir.x);
    vec2 pxToNdc = (2.0 * uPixelWidth) / uResolution;
    clipCurr.xy += perp * aSide * pxToNdc * clipCurr.w;
    // Z-fighting 방지를 위해 아주 미세하게 카메라 쪽으로 당김
    clipCurr.z -= 0.00018 * clipCurr.w;

    gl_Position = clipCurr;
  }
`;

const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uCoreColor;
  uniform float uOpacity;
  uniform float uStyle; // 0=빛나는 지나온 길, 1=점선 갈 길, 2=기차 선로, 3=비행 그림자, 4=비행운
  uniform float uTime;

  varying vec2 vLineUv; // x=길이 누적(화면·월드), y=가로 0..1

  void main() {
    float across = abs(vLineUv.y - 0.5) * 2.0; // 중심 0, 가장자리 1

    if (uStyle < 0.5) {
      // 빛나는 지나온 길: 선명한 밝은 심 + 부드러운 글로우 테두리
      float core = 1.0 - smoothstep(0.0, 0.44, across);
      float glow = 1.0 - smoothstep(0.28, 1.0, across);
      float pulse = 0.92 + 0.08 * sin(vLineUv.x * 6.0 - uTime * 3.8);
      vec3 col = mix(uColor, uCoreColor, core * 0.78) * pulse;
      float alpha = clamp((glow * 0.82 + core * 0.35) * uOpacity, 0.0, 1.0);
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(col, alpha);
    } else if (uStyle < 1.5) {
      // 갈 길 점선
      float dash = smoothstep(0.45, 0.52, fract(vLineUv.x * 2.4 - uTime * 0.35));
      float lineMask = (1.0 - smoothstep(0.32, 0.95, across)) * (1.0 - dash);
      if (lineMask < 0.05) discard;
      gl_FragColor = vec4(uColor, lineMask * uOpacity);
    } else if (uStyle < 2.5) {
      // 기차 선로 무늬(양쪽 강철 레일 + 리듬감 있는 침목)
      float rail = smoothstep(0.18, 0.06, abs(across - 0.56));
      float tie = smoothstep(0.62, 0.74, abs(sin(vLineUv.x * 16.0))) * (1.0 - smoothstep(0.75, 0.96, across));
      float base = (1.0 - smoothstep(0.72, 1.0, across)) * 0.28;
      vec3 col = mix(vec3(0.26, 0.22, 0.19), uCoreColor, rail * 0.92);
      col = mix(col, uColor, base * 0.4);
      float alpha = clamp((max(max(rail, tie * 0.85), base)) * uOpacity, 0.0, 1.0);
      if (alpha < 0.04) discard;
      gl_FragColor = vec4(col, alpha);
    } else if (uStyle < 3.5) {
      // 비행기 땅 그림자 선
      float soft = 1.0 - smoothstep(0.0, 1.0, across);
      float alpha = soft * soft * uOpacity;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(uColor, alpha);
    } else {
      // 비행운(꼬리 쪽으로 갈수록 옅어지고 흩어지는 흰 구름줄)
      float twin = max(
        1.0 - smoothstep(0.0, 0.38, abs(across - 0.42)),
        (1.0 - smoothstep(0.0, 0.9, across)) * 0.35
      );
      float fadeTail = smoothstep(0.0, 0.85, vLineUv.x);
      float alpha = twin * fadeTail * uOpacity;
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(uCoreColor, alpha);
    }

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createScreenRibbon(
  colorHex: number,
  coreHex: number,
  pixelWidth: number,
  opacity: number,
  style: number,
  withOccludedPass: boolean,
  renderOrder: number,
): ScreenRibbon {
  const maxVerts = MAX_RIBBON_SEGS * 4;
  const maxIndices = MAX_RIBBON_SEGS * 6;
  const posArr = new Float32Array(maxVerts * 3);
  const prevArr = new Float32Array(maxVerts * 3);
  const nextArr = new Float32Array(maxVerts * 3);
  const sideArr = new Float32Array(maxVerts);
  const uvArr = new Float32Array(maxVerts * 2);
  const indices = new Uint32Array(maxIndices);

  for (let i = 0; i < MAX_RIBBON_SEGS; i++) {
    const v = i * 4;
    const k = i * 6;
    indices[k] = v;
    indices[k + 1] = v + 1;
    indices[k + 2] = v + 2;
    indices[k + 3] = v + 1;
    indices[k + 4] = v + 3;
    indices[k + 5] = v + 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('aPrev', new THREE.BufferAttribute(prevArr, 3));
  geo.setAttribute('aNext', new THREE.BufferAttribute(nextArr, 3));
  geo.setAttribute('aSide', new THREE.BufferAttribute(sideArr, 1));
  geo.setAttribute('aLineUv', new THREE.BufferAttribute(uvArr, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);

  const uniforms: Record<string, THREE.IUniform> = {
    uResolution: { value: new THREE.Vector2(360, 800) },
    uPixelWidth: { value: pixelWidth },
    uColor: { value: new THREE.Color(colorHex) },
    uCoreColor: { value: new THREE.Color(coreHex) },
    uOpacity: { value: opacity },
    uStyle: { value: style },
    uTime: { value: 0 },
  };

  const matVis = new THREE.ShaderMaterial({
    vertexShader: RIBBON_VERT,
    fragmentShader: RIBBON_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    side: THREE.DoubleSide,
  });

  const meshVisible = new THREE.Mesh(geo, matVis);
  meshVisible.frustumCulled = false;
  meshVisible.renderOrder = renderOrder;

  let meshOccluded: THREE.Mesh | undefined;
  let uniformsOcc: Record<string, THREE.IUniform> | undefined;
  if (withOccludedPass) {
    // 산/지형 뒤에 가려진 길은 옅게(투명도 0.24) 투시되어 흐름이 끊기지 않음
    uniformsOcc = {
      ...uniforms,
      uOpacity: { value: opacity * 0.26 },
    };
    const matOcc = new THREE.ShaderMaterial({
      vertexShader: RIBBON_VERT,
      fragmentShader: RIBBON_FRAG,
      uniforms: uniformsOcc,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      side: THREE.DoubleSide,
    });
    meshOccluded = new THREE.Mesh(geo, matOcc);
    meshOccluded.frustumCulled = false;
    meshOccluded.renderOrder = renderOrder - 1;
  }

  return {
    meshVisible,
    meshOccluded,
    geo,
    posArr,
    nextArr,
    prevArr,
    sideArr,
    uvArr,
    uniforms,
    uniformsOcc,
    cursorSeg: 0,
  };
}

function resetRibbon(r: ScreenRibbon): void {
  r.cursorSeg = 0;
}

function appendPolyline(r: ScreenRibbon, pts: [number, number, number, number][]): void {
  if (pts.length < 2) return;
  for (let i = 0; i < pts.length - 1; i++) {
    if (r.cursorSeg >= MAX_RIBBON_SEGS) break;
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(pts.length - 1, i + 2)];

    const base = r.cursorSeg * 4;
    const setV = (
      vi: number,
      pos: [number, number, number, number],
      prv: [number, number, number, number],
      nxt: [number, number, number, number],
      side: number,
      u: number,
      v: number,
    ) => {
      const o3 = vi * 3;
      r.posArr[o3] = pos[0];
      r.posArr[o3 + 1] = pos[1];
      r.posArr[o3 + 2] = pos[2];
      r.prevArr[o3] = prv[0];
      r.prevArr[o3 + 1] = prv[1];
      r.prevArr[o3 + 2] = prv[2];
      r.nextArr[o3] = nxt[0];
      r.nextArr[o3 + 1] = nxt[1];
      r.nextArr[o3 + 2] = nxt[2];
      r.sideArr[vi] = side;
      r.uvArr[vi * 2] = u;
      r.uvArr[vi * 2 + 1] = v;
    };

    setV(base, p0, pPrev, p1, -1, p0[3], 0);
    setV(base + 1, p0, pPrev, p1, 1, p0[3], 1);
    setV(base + 2, p1, p0, pNext, -1, p1[3], 0);
    setV(base + 3, p1, p0, pNext, 1, p1[3], 1);
    r.cursorSeg++;
  }
}

function commitRibbon(r: ScreenRibbon, w: number, h: number, tSec: number): void {
  const activeVerts = r.cursorSeg * 4;
  r.geo.setDrawRange(0, r.cursorSeg * 6);
  if (activeVerts > 0) {
    (r.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (r.geo.attributes.aPrev as THREE.BufferAttribute).needsUpdate = true;
    (r.geo.attributes.aNext as THREE.BufferAttribute).needsUpdate = true;
    (r.geo.attributes.aSide as THREE.BufferAttribute).needsUpdate = true;
    (r.geo.attributes.aLineUv as THREE.BufferAttribute).needsUpdate = true;
  }
  (r.uniforms.uResolution.value as THREE.Vector2).set(w, h);
  r.uniforms.uTime.value = tSec;
  if (r.uniformsOcc) {
    (r.uniformsOcc.uResolution.value as THREE.Vector2).set(w, h);
    r.uniformsOcc.uTime.value = tSec;
  }
  const vis = r.cursorSeg > 0;
  r.meshVisible.visible = vis;
  if (r.meshOccluded) r.meshOccluded.visible = vis;
}

export class RoutesAndEffectsSystem {
  public readonly group = new THREE.Group();

  private traveledRibbon: ScreenRibbon;
  private upcomingRibbon: ScreenRibbon;
  private railRibbon: ScreenRibbon;
  private flightShadowRibbon: ScreenRibbon;
  private contrailRibbon: ScreenRibbon;
  private pastChapterRibbon: ScreenRibbon;
  private homeCommuteRibbon: ScreenRibbon;
  // 산악 계곡을 건너는 기차·도로 선로 아래 교각(viaduct) 기둥 인스턴스(1드로콜)
  private viaductPiers: THREE.InstancedMesh;
  private pierDummy = new THREE.Object3D();

  // 배 물살(V자 거품 꼬리) 메쉬
  private wakeMesh: THREE.Mesh;
  private wakeUniforms: Record<string, THREE.IUniform>;

  public readonly compiledByChapter: CompiledLegPath[][] = [];

  constructor(chapters: StoryChapter[]) {
    for (let ci = 0; ci < chapters.length; ci++) {
      const ch = chapters[ci];
      const list: CompiledLegPath[] = [];
      for (let li = 0; li < ch.legs.length; li++) {
        const leg = ch.legs[li];
        const a = ch.stops[leg.from];
        const b = ch.stops[leg.to];
        if (!a || !b) continue;
        list.push(buildLegPath(ci, li, a, b, leg.mode));
      }
      this.compiledByChapter.push(list);
    }

    // 1) 지나온 길(따뜻한 빛나는 코랄-오렌지, 산 뒤 가려지면 옅게)
    this.traveledRibbon = createScreenRibbon(0xff5a32, 0xfff3d4, 5.8, 0.98, 0, true, 12);
    // 2) 이전 장들 / 전체 보기용(60장 모든 길이 남한·세계 부감에서 또렷이 빛나도록 선명한 굵기와 밝기)
    this.pastChapterRibbon = createScreenRibbon(0xff843d, 0xfff0cc, 4.6, 0.88, 0, true, 10);
    // 2b) 전체 경로 화면에서 집으로 오가는 통근 길(아주 옅게 그려 수십 번 겹쳐도 두꺼워지지 않게)
    this.homeCommuteRibbon = createScreenRibbon(0xffb584, 0xfff2e0, 2.2, 0.14, 0, false, 9);
    // 3) 갈 길 점선
    this.upcomingRibbon = createScreenRibbon(0xfff6e3, 0xffffff, 2.9, 0.80, 1, false, 10);
    // 4) 기차 선로 무늬(고속열차 아래 세련된 강철 레일·침목)
    this.railRibbon = createScreenRibbon(0x4c586b, 0xdce4f0, 5.6, 0.92, 2, true, 11);
    // 5) 비행기 땅 그림자 선
    this.flightShadowRibbon = createScreenRibbon(0x162436, 0x162436, 5.8, 0.34, 3, false, 8);
    // 6) 비행운(contrail)
    this.contrailRibbon = createScreenRibbon(0xffffff, 0xffffff, 9.5, 0.78, 4, false, 14);

    for (const r of [
      this.homeCommuteRibbon,
      this.pastChapterRibbon,
      this.flightShadowRibbon,
      this.upcomingRibbon,
      this.railRibbon,
      this.traveledRibbon,
      this.contrailRibbon,
    ]) {
      if (r.meshOccluded) this.group.add(r.meshOccluded);
      this.group.add(r.meshVisible);
    }

    // 6b) 산악 계곡 철도 고가교(viaduct) 석재 교각 인스턴스(차분한 석재 톤, 1드로콜)
    const pierGeo = new THREE.BoxGeometry(1, 1, 1);
    pierGeo.translate(0, -0.5, 0); // 상단 y=0에서 아래로 뻗는 기둥
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0x7e7a72,
      roughness: 0.86,
      metalness: 0.04,
      transparent: true,
      opacity: 0.72,
    });
    this.viaductPiers = new THREE.InstancedMesh(pierGeo, pierMat, 96);
    this.viaductPiers.count = 0;
    this.viaductPiers.visible = false;
    this.viaductPiers.frustumCulled = false;
    this.viaductPiers.renderOrder = 9;
    this.group.add(this.viaductPiers);

    // 7) 배 V자 물살(wake)
    const wakeGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    wakeGeo.rotateX(-Math.PI / 2);
    // 배 뒤(+Z)로 뻗도록 오프셋
    wakeGeo.translate(0, 0, 0.5);
    this.wakeUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    };
    const wakeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.wakeUniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime, uOpacity;
        varying vec2 vUv;
        void main() {
          // vUv.y: 0=배 바로 뒤, 1=꼬리 끝 / vUv.x: 0.5=중심선
          float along = vUv.y;
          float side = abs(vUv.x - 0.5) * 2.0;
          float spread = mix(0.06, 0.88, pow(along, 0.82));
          float arm = 1.0 - smoothstep(0.0, 0.24, abs(side - spread));
          float centerFoam = (1.0 - smoothstep(0.0, spread * 0.75, side)) * 0.42;
          float ripples = 0.65 + 0.35 * sin(along * 26.0 - uTime * 7.5 + side * 6.0);
          float fade = smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.28, 1.0, along));
          float alpha = clamp((arm + centerFoam) * ripples * fade * uOpacity, 0.0, 0.92);
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(0.94, 0.99, 1.0, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
    this.wakeMesh.visible = false;
    this.wakeMesh.renderOrder = 11;
    this.group.add(this.wakeMesh);
  }

  /** 월드 좌표를 카메라 부동 원점·곡률 적용 로컬 3D 좌표로 변환한다. */
  private toLocal3D(
    mercX: number,
    mercZ: number,
    lat: number,
    altKm: number,
    originX: number,
    originZ: number,
    cosLat: number,
    curveMul: number,
    exag: number,
    tiles: StoryTileManager,
    surfaceLiftKm: number,
  ): [number, number, number] {
    const lx = wrapMercKm(mercX - originX);
    const lz = mercZ - originZ;
    const groundM = Math.max(0, tiles.sampleElevationMeters(mercX, mercZ));
    const groundY = metersToWorldY(groundM, lat, exag);
    const drop = curvatureDropKm(lx, lz, cosLat, curveMul);
    return [lx, groundY + altKm + surfaceLiftKm - drop, lz];
  }

  /**
   * 매 프레임 현재 장·이동 진행도·전체 경로 여부에 맞춰 모든 길과 효과를 갱신한다.
   */
  public update(params: {
    overview: boolean;
    chapterIdx: number;
    phase: 'dwell' | 'move' | 'transition';
    stopIdx: number;
    legIdx: number | null;
    easedProgress: number;
    originX: number;
    originZ: number;
    cosLat: number;
    curveMul?: number;
    camAltKm: number;
    /** 이동 중 멀어진 정도(0~1) — 지금 가는 길만 또렷하게 지난 길을 흐린다 */
    routeZoom?: number;
    exag: number;
    tiles: StoryTileManager;
    viewportW: number;
    viewportH: number;
    tSec: number;
    shipPose?: { localPos: THREE.Vector3; headingRad: number; scaleKm: number } | null;
  }): void {
    const {
      overview,
      chapterIdx,
      phase,
      stopIdx,
      legIdx,
      easedProgress,
      originX,
      originZ,
      cosLat,
      curveMul = 1.0,
      camAltKm,
      exag,
      tiles,
      viewportW,
      viewportH,
      tSec,
      shipPose,
    } = params;

    resetRibbon(this.traveledRibbon);
    resetRibbon(this.pastChapterRibbon);
    resetRibbon(this.homeCommuteRibbon);
    resetRibbon(this.upcomingRibbon);
    resetRibbon(this.railRibbon);
    resetRibbon(this.flightShadowRibbon);
    resetRibbon(this.contrailRibbon);

    // 고도에 비례해 지표 위 살짝 띄워 산악 지형과 깔끔히 분리
    const groundLift = Math.max(0.075, Math.min(2.6, camAltKm * 0.0075));
    const uvScale = 1 / Math.max(1.2, camAltKm * 0.14);
    this.pastChapterRibbon.uniforms.uOpacity.value = 0.88 * (1 - 0.82 * (params.routeZoom ?? 0));

    const buildSlice = (
      leg: CompiledLegPath,
      uStart: number,
      uEnd: number,
      forceGround = false,
      normalizeU = false,
      stride = 1,
      arcBoost = 1,
    ): [number, number, number, number][] => {
      const useSmoothed = !overview && !forceGround && (leg.mode === 'train' || leg.mode === 'car');
      if (useSmoothed) ensureSmoothedLegElevations(leg, tiles);
      const out: [number, number, number, number][] = [];
      const s = leg.samples;
      const n = s.length - 1;
      const pushAt = (u: number) => {
        const f = Math.max(0, Math.min(1, u)) * n;
        const i0 = Math.min(n - 1, Math.floor(f));
        const frac = f - i0;
        const a = s[i0];
        const b = s[i0 + 1];
        const mx = a.mercX + (b.mercX - a.mercX) * frac;
        const mz = a.mercZ + (b.mercZ - a.mercZ) * frac;
        const lat = a.lat + (b.lat - a.lat) * frac;
        const alt = forceGround ? 0 : (a.altKm + (b.altKm - a.altKm) * frac) * arcBoost;
        const arc = a.arcKm + (b.arcKm - a.arcKm) * frac;
        let x: number, y: number, z: number;
        if (useSmoothed) {
          const lx = wrapMercKm(mx - originX);
          const lz = mz - originZ;
          const elevM = leg.smoothElevM[i0] + (leg.smoothElevM[i0 + 1] - leg.smoothElevM[i0]) * frac;
          const drop = curvatureDropKm(lx, lz, cosLat, curveMul);
          x = lx;
          y = metersToWorldY(elevM, lat, exag) + groundLift - drop;
          z = lz;
        } else {
          [x, y, z] = this.toLocal3D(mx, mz, lat, alt, originX, originZ, cosLat, curveMul, exag, tiles, groundLift);
        }
        const uVal = normalizeU ? (u - uStart) / Math.max(1e-4, uEnd - uStart) : arc * uvScale;
        out.push([x, y, z, uVal]);
      };

      pushAt(uStart);
      for (let i = stride; i < n; i += stride) {
        const ui = i / n;
        if (ui > uStart && ui < uEnd) pushAt(ui);
      }
      pushAt(uEnd);
      return out;
    };

    if (overview) {
      // 전체 경로 모드: 집으로 오가는 통근 길은 아주 옅게(homeCommuteRibbon), 실제 여행·데이트 길은 또렷하게!
      const totalLegs = this.compiledByChapter.reduce((sum, l) => sum + l.length, 0);
      const ovStride = totalLegs > 400 ? 6 : totalLegs > 40 ? 4 : totalLegs > 16 ? 3 : 2;
      for (let ci = 0; ci < this.compiledByChapter.length; ci++) {
        const legs = this.compiledByChapter[ci];
        for (const leg of legs) {
          const ribbon = leg.isHomeCommute
            ? this.homeCommuteRibbon
            : ci === chapterIdx
              ? this.traveledRibbon
              : this.pastChapterRibbon;
          const ovArcBoost = leg.mode === 'plane' && leg.peakArcKm > 0
            ? Math.max(1.0, Math.min(5.0, (leg.distKm * 0.048) / leg.peakArcKm))
            : 1.0;
          appendPolyline(ribbon, buildSlice(leg, 0, 1, false, false, ovStride, ovArcBoost));
          if (leg.mode === 'plane') {
            appendPolyline(this.flightShadowRibbon, buildSlice(leg, 0, 1, true, false, ovStride));
          }
        }
      }
    } else {
      // 이전 장들은 현재 카메라와 같은 권역(160km 이내)의 것만 은은한 배경 길로 남긴다(지구 반대편 경로가 바다 밑으로 투시되는 현상 차단)
      for (let ci = Math.max(0, chapterIdx - 8); ci < chapterIdx; ci++) {
        const legs = this.compiledByChapter[ci];
        for (const leg of legs) {
          const pFirst = leg.samples[0];
          const pLast = leg.samples[leg.samples.length - 1];
          const nearFirst = Math.hypot(wrapMercKm(pFirst.mercX - originX), pFirst.mercZ - originZ);
          const nearLast = Math.hypot(wrapMercKm(pLast.mercX - originX), pLast.mercZ - originZ);
          if (Math.min(nearFirst, nearLast) > 160) continue;
          appendPolyline(this.pastChapterRibbon, buildSlice(leg, 0, 1));
        }
      }

      // 현재 장의 각 구간 처리
      const curLegs = this.compiledByChapter[chapterIdx] ?? [];
      for (let li = 0; li < curLegs.length; li++) {
        const leg = curLegs[li];
        const isCurrentMove = phase === 'move' && legIdx === li;
        const isCompleted =
          (phase === 'dwell' && li < stopIdx) ||
          (phase === 'move' && legIdx !== null && li < legIdx);

        if (isCompleted) {
          if (leg.mode === 'train') {
            appendPolyline(this.railRibbon, buildSlice(leg, 0, 1));
          }
          appendPolyline(this.traveledRibbon, buildSlice(leg, 0, 1));
          if (leg.mode === 'plane') {
            appendPolyline(this.flightShadowRibbon, buildSlice(leg, 0, 1, true));
          }
        } else if (isCurrentMove) {
          const p = Math.max(0.005, easedProgress);
          if (leg.mode === 'train') {
            // 기차는 전체 선로 + 지나온 빛나는 선
            appendPolyline(this.railRibbon, buildSlice(leg, 0, 1));
            appendPolyline(this.traveledRibbon, buildSlice(leg, 0, p));
          } else {
            appendPolyline(this.traveledRibbon, buildSlice(leg, 0, p));
            if (p < 0.995) {
              appendPolyline(this.upcomingRibbon, buildSlice(leg, p, 1));
            }
          }
          if (leg.mode === 'plane') {
            appendPolyline(this.flightShadowRibbon, buildSlice(leg, 0, p, true));
            // 비행기 꼬리 뒤로 흩어지는 이중 비행운(최근 26% 구간)
            const trailStart = Math.max(0, p - 0.28);
            if (p - trailStart > 0.01) {
              appendPolyline(this.contrailRibbon, buildSlice(leg, trailStart, p, false, true));
            }
          }
        } else {
          // 앞으로 갈 길
          if (leg.mode === 'train') {
            appendPolyline(this.railRibbon, buildSlice(leg, 0, 1));
          } else {
            appendPolyline(this.upcomingRibbon, buildSlice(leg, 0, 1));
          }
        }
      }
    }

    // 지나온 길 색상을 이동 수단에 맞춰 미묘하게 조정(비행은 청록-금빛, 배는 에메랄드, 자동차는 코랄)
    const activeLeg = phase === 'move' && legIdx !== null ? this.compiledByChapter[chapterIdx]?.[legIdx] : null;
    if (activeLeg?.mode === 'plane') {
      (this.traveledRibbon.uniforms.uColor.value as THREE.Color).setHex(0x38b6d4);
      (this.traveledRibbon.uniforms.uCoreColor.value as THREE.Color).setHex(0xe8fbff);
    } else if (activeLeg?.mode === 'ship') {
      (this.traveledRibbon.uniforms.uColor.value as THREE.Color).setHex(0x22b8b0);
      (this.traveledRibbon.uniforms.uCoreColor.value as THREE.Color).setHex(0xe2fffd);
    } else if (activeLeg?.mode === 'train') {
      (this.traveledRibbon.uniforms.uColor.value as THREE.Color).setHex(0xff743d);
      (this.traveledRibbon.uniforms.uCoreColor.value as THREE.Color).setHex(0xfff1d2);
    } else {
      (this.traveledRibbon.uniforms.uColor.value as THREE.Color).setHex(0xff5e36);
      (this.traveledRibbon.uniforms.uCoreColor.value as THREE.Color).setHex(0xfff0cc);
    }

    // 배 물살 배치
    if (!overview && shipPose) {
      this.wakeMesh.visible = true;
      this.wakeMesh.position.copy(shipPose.localPos);
      this.wakeMesh.position.y += 0.015;
      this.wakeMesh.rotation.set(0, shipPose.headingRad, 0);
      const wakeLen = shipPose.scaleKm * 4.2;
      const wakeW = shipPose.scaleKm * 1.45;
      this.wakeMesh.scale.set(wakeW, 1, wakeLen);
      this.wakeUniforms.uTime.value = tSec;
      this.wakeUniforms.uOpacity.value = 0.88;
    } else {
      this.wakeMesh.visible = false;
    }

    // 산악 철도 고가교(viaduct) 교각 기둥 배치: 기차 선로가 계곡 위로 48m 이상 떠 있는 지점에만 차분한 석재 교각 배치(자동차 구간은 지형 밀착)
    let pierCount = 0;
    if (!overview && activeLeg && activeLeg.mode === 'train' && camAltKm < 38) {
      ensureSmoothedLegElevations(activeLeg, tiles);
      const s = activeLeg.samples;
      const step = Math.max(2, Math.floor(s.length / 18));
      const pierThick = Math.max(0.028, Math.min(0.058, camAltKm * 0.0065));
      for (let i = 2; i < s.length - 2 && pierCount < 96; i += step) {
        const gapM = activeLeg.smoothElevM[i] - activeLeg.rawElevM[i];
        if (gapM < 48) continue;
        const pt = s[i];
        const lx = wrapMercKm(pt.mercX - originX);
        const lz = pt.mercZ - originZ;
        if (Math.hypot(lx, lz) > 38) continue;
        const drop = curvatureDropKm(lx, lz, cosLat, curveMul);
        const topY = metersToWorldY(activeLeg.smoothElevM[i], pt.lat, exag) + groundLift - drop;
        const botY = metersToWorldY(activeLeg.rawElevM[i], pt.lat, exag) - drop - 0.06;
        const h = topY - botY;
        if (h < 0.08) continue;
        this.pierDummy.position.set(lx, topY, lz);
        this.pierDummy.rotation.set(0, 0, 0);
        this.pierDummy.scale.set(pierThick, h, pierThick);
        this.pierDummy.updateMatrix();
        this.viaductPiers.setMatrixAt(pierCount++, this.pierDummy.matrix);
      }
    }
    this.viaductPiers.count = pierCount;
    this.viaductPiers.visible = pierCount > 0;
    if (pierCount > 0) this.viaductPiers.instanceMatrix.needsUpdate = true;

    commitRibbon(this.traveledRibbon, viewportW, viewportH, tSec);
    commitRibbon(this.pastChapterRibbon, viewportW, viewportH, tSec);
    commitRibbon(this.homeCommuteRibbon, viewportW, viewportH, tSec);
    // 비-전체보기 재생 중에는 이전 장의 가려진 고스트 투시를 꺼서 원경·바다 위 잔선 완전 차단
    if (!overview && this.pastChapterRibbon.meshOccluded) {
      this.pastChapterRibbon.meshOccluded.visible = false;
    }
    commitRibbon(this.upcomingRibbon, viewportW, viewportH, tSec);
    commitRibbon(this.railRibbon, viewportW, viewportH, tSec);
    commitRibbon(this.flightShadowRibbon, viewportW, viewportH, tSec);
    commitRibbon(this.contrailRibbon, viewportW, viewportH, tSec);
  }

  public dispose(): void {
    for (const r of [
      this.homeCommuteRibbon,
      this.traveledRibbon,
      this.pastChapterRibbon,
      this.upcomingRibbon,
      this.railRibbon,
      this.flightShadowRibbon,
      this.contrailRibbon,
    ]) {
      r.geo.dispose();
      (r.meshVisible.material as THREE.Material).dispose();
      if (r.meshOccluded) (r.meshOccluded.material as THREE.Material).dispose();
    }
    this.viaductPiers.geometry.dispose();
    (this.viaductPiers.material as THREE.Material).dispose();
    this.wakeMesh.geometry.dispose();
    (this.wakeMesh.material as THREE.Material).dispose();
  }
}

export { invCosLat };
