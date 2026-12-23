// 쿼드트리 LOD 3D 지형 시스템:
// - 화면 오차(SSE) 기반으로 z0~z13 타일을 자동 분할·병합
// - 부모→자식 부드러운 크로스페이드(0.24초), 타일 틈을 치마(skirt)로 완전 차폐
// - DEM RGBA16F 텍스처에서 정점 고도와 128×128 픽셀 법선을 실시간 계산
// - 지구 곡률(-d²·cos(lat)/2R), 바다 물결·프레넬·해 반사·해안 얕은 띠,
//   근접 숲/암반 디테일 노이즈, 알프스 골짜기 그늘 보정, 구름 그림자, 야간 도시 불빛 포함.

import * as THREE from 'three';
import {
  HALF_WORLD_KM,
  TWO_PI_OVER_WORLD,
  WORLD_KM,
  curvatureDropKm,
  invCosLatFromMercZ,
  tileBoundsKm,
} from './coords';
import type { AtmosphereState } from './skyAndClouds';
import { getSharedTextures } from './textures';
import type { DemTileEntry, SatTileEntry, StoryTileManager } from './tileManager';

const MAX_ACTIVE_LEAVES = 86; // 드로콜 ≤ 120, 삼각형 ≤ 35만 예산 준수
// 256px 타일이 화면 물리 픽셀 기준 320px(텍셀당 1.25px ≤ 1.3px)을 넘지 않도록 분할
const MAX_TILE_DEVICE_PX = 256 * 1.25;
const BLEND_DURATION_SEC = 0.24;

export interface TerrainDiagnostics {
  centerTileZ: number;
  centerTargetZ: number;
  edgeMinTileZ: number;
  edgeMaxTileZ: number;
  maxTexelPx: number;
}

/**
 * 단위 평면([0,1]×[0,1]) + 4변 치마(skirt) 공유 지오메트리 생성.
 * aSkirt = 0(지표면), 1(아래로 늘어뜨린 치마 끝).
 */
function createSkirtedTileGeometry(segs: number): THREE.BufferGeometry {
  const cols = segs + 1;
  const surfaceVerts = cols * cols;
  // 치마 4변: 각 변마다 cols개 정점 추가
  const skirtVerts = cols * 4;
  const totalVerts = surfaceVerts + skirtVerts;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const skirts = new Float32Array(totalVerts);

  // 지표면 정점
  let ptr = 0;
  for (let j = 0; j < cols; j++) {
    const v = j / segs;
    for (let i = 0; i < cols; i++) {
      const u = i / segs;
      positions[ptr * 3] = u;
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = v;
      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = v;
      skirts[ptr] = 0;
      ptr++;
    }
  }

  const indices: number[] = [];
  // 지표면 삼각형
  for (let j = 0; j < segs; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // 4변 치마 추가 헬퍼
  const addSkirtEdge = (edgeSurfaceIndices: number[], flipWinding: boolean) => {
    const base = ptr;
    for (let k = 0; k < edgeSurfaceIndices.length; k++) {
      const si = edgeSurfaceIndices[k];
      positions[ptr * 3] = positions[si * 3];
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = positions[si * 3 + 2];
      uvs[ptr * 2] = uvs[si * 2];
      uvs[ptr * 2 + 1] = uvs[si * 2 + 1];
      skirts[ptr] = 1;
      ptr++;
    }
    for (let k = 0; k < edgeSurfaceIndices.length - 1; k++) {
      const top0 = edgeSurfaceIndices[k];
      const top1 = edgeSurfaceIndices[k + 1];
      const bot0 = base + k;
      const bot1 = base + k + 1;
      if (flipWinding) {
        indices.push(top0, top1, bot0, top1, bot1, bot0);
      } else {
        indices.push(top0, bot0, top1, top1, bot0, bot1);
      }
    }
  };

  const north: number[] = [];
  const south: number[] = [];
  const west: number[] = [];
  const east: number[] = [];
  for (let k = 0; k < cols; k++) {
    north.push(k);
    south.push(segs * cols + k);
    west.push(k * cols);
    east.push(k * cols + segs);
  }
  addSkirtEdge(north, true);
  addSkirtEdge(south, false);
  addSkirtEdge(west, false);
  addSkirtEdge(east, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aSkirt', new THREE.BufferAttribute(skirts, 1));
  geo.setIndex(indices);
  return geo;
}

const TERRAIN_VERTEX_SHADER = /* glsl */ `
  attribute float aSkirt;

  uniform sampler2D uDemTex;
  uniform vec4 uDemRect;
  uniform vec2 uTileLocalOrigin;  // 카메라 부동 원점 기준 타일 북서 모서리 (km)
  uniform float uTileWorldZMin;   // 타일 북쪽의 실제 메르카토르 Z (km, 위도 보정용)
  uniform float uTileSizeKm;
  uniform float uExag;
  uniform float uCosLat;
  uniform float uCurveMul;

  varying vec2 vUv;
  varying vec2 vLocalXZ;
  varying float vWorldY;
  varying float vElevKm;
  varying float vCamDist;
  varying float vSkirt;

  void main() {
    vUv = uv;
    vSkirt = aSkirt;

    // DEM DataTexture(128x128, flipY=false): 반텍셀 안쪽 매핑으로 경계 잡음 방지
    vec2 demUv = uDemRect.xy + uv * uDemRect.zw;
    vec2 demSampleUv = (vec2(0.5) + demUv * 127.0) / 128.0;
    vec4 dem = texture2D(uDemTex, demSampleUv);

    float elevKm = max(0.0, dem.r);
    vElevKm = dem.r;

    vec2 localXZ = uTileLocalOrigin + uv * uTileSizeKm;
    // 정점별 정확한 위도 보정 1/cos(lat) = cosh(2π·z / WORLD_KM)
    float mercZ = uTileWorldZMin + uv.y * uTileSizeKm;
    float invCos = cosh(clamp(mercZ * ${TWO_PI_OVER_WORLD.toFixed(10)}, -3.1, 3.1));

    float y = elevKm * invCos * uExag;
    // 치마 정점은 타일 크기에 비례해 아래로 내려 LOD 경계 틈을 완전히 가림
    y -= aSkirt * (uTileSizeKm * 0.055 + 0.14);

    // 지구 곡률: 카메라 바로 아래로부터 수평 거리 d에 대해 -d²·cos(lat)·curveMul/(2R)
    float drop = min(4600.0, dot(localXZ, localXZ) * uCosLat * uCurveMul / (2.0 * 6371.0));
    vec3 worldPos = vec3(localXZ.x, y - drop, localXZ.y);

    vLocalXZ = localXZ;
    vWorldY = worldPos.y;
    vCamDist = length(cameraPosition - worldPos);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uSatTex;
  uniform sampler2D uSatPrevTex;
  uniform vec4 uSatRect;
  uniform vec4 uSatPrevRect;
  uniform float uSatBlend;

  uniform sampler2D uDemTex;
  uniform vec4 uDemRect;
  uniform sampler2D uWaveTex;
  uniform sampler2D uDetailTex;

  uniform float uExag;
  uniform float uCosLat;
  uniform float uCurveMul;
  uniform float uTileSizeKm;
  uniform float uCamAltKm;
  uniform float uTime;
  uniform float uNightMix;
  uniform vec2 uDetailOffset;   // 배정밀도 모듈로 된 월드 오프셋(km)
  uniform vec2 uCloudOffset;    // 구름층과 동기화된 월드 오프셋(km)
  uniform vec2 uWaveOffset;     // 물결 월드 오프셋(km)

  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform float uHemiIntensity;
  uniform vec3 uFogColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uWaterDeep;
  uniform vec3 uWaterMid;
  uniform vec3 uWaterShallow;

  varying vec2 vUv;
  varying vec2 vLocalXZ;
  varying float vWorldY;
  varying float vElevKm;
  varying float vCamDist;
  varying float vSkirt;

  void main() {
    // 1) 위성 텍스처 샘플링(flipY=false 통일: V=0 북쪽, V=1 남쪽) + 부모→자식 크로스페이드
    vec2 satUv = uSatRect.xy + vUv * uSatRect.zw;
    vec3 satCurr = texture2D(uSatTex, satUv).rgb;
    vec3 satRaw = satCurr;
    if (uSatBlend < 0.999) {
      vec2 prevUv = uSatPrevRect.xy + vUv * uSatPrevRect.zw;
      vec3 satPrev = texture2D(uSatPrevTex, prevUv).rgb;
      satRaw = mix(satPrev, satCurr, uSatBlend);
    }

    // 2) DEM RGBA16F 샘플링(고도km, 기울기X, 기울기Z, 해안근접도)
    vec2 demUv = uDemRect.xy + vUv * uDemRect.zw;
    vec2 demSampleUv = (vec2(0.5) + demUv * 127.0) / 128.0;
    vec4 dem = texture2D(uDemTex, demSampleUv);
    float elevM = dem.r * 1000.0;
    float coast = clamp(dem.a, 0.0, 1.0);

    // 3) 지형 법선(기울기 × 실시간 과장 배율 + 지구 곡률 기울기)
    vec2 curveTilt = vLocalXZ * (uCosLat * uCurveMul / 6371.0);
    vec3 terrainN = normalize(vec3(-dem.g * uExag - curveTilt.x, 1.0, -dem.b * uExag - curveTilt.y));

    vec3 viewDir = normalize(cameraPosition - vec3(vLocalXZ.x, vWorldY, vLocalXZ.y));

    // 4) Sentinel-2 cloudless 2022 기준 휘도 적응형 색 보정:
    //    2022년판은 2016년판보다 조금 어둡고 진하므로 암부 이득을 2.38로 높이고 채도 과장을 줄여 자연스럽게 살림.
    //    밝은 사막·설원은 이득을 자동 낮춰 노랗게 날아가지 않게 보호한다.
    float rawLuma = dot(satRaw, vec3(0.299, 0.587, 0.114));
    float rawMax = max(satRaw.r, max(satRaw.g, satRaw.b));
    float rawMin = min(satRaw.r, min(satRaw.g, satRaw.b));
    float rawChroma = rawMax - rawMin;

    // 2016 폴백 타일에서만 나타날 수 있는 저고도 잔여 구름 띠 완화(고산 설원 elevM > 1200m 와 도심 근접은 보존)
    float highOverview = smoothstep(55.0, 180.0, uCamAltKm);
    float residualCloud = highOverview
      * smoothstep(1150.0, 620.0, elevM)
      * smoothstep(0.32, 0.54, rawLuma)
      * smoothstep(0.10, 0.025, rawChroma);
    vec3 decloudedRaw = satRaw;
    if (residualCloud > 0.005) {
      float hillShade = clamp(0.65 + terrainN.y * 0.35, 0.5, 1.0);
      vec3 lowlandFallback = vec3(0.058, 0.088, 0.050) * hillShade;
      decloudedRaw = mix(satRaw, lowlandFallback, residualCloud * 0.84);
      rawLuma = dot(decloudedRaw, vec3(0.299, 0.587, 0.114));
    }

    float brightDamp = smoothstep(0.12, 0.42, rawLuma);
    float gain = mix(2.38, 1.08, brightDamp);
    float gammaExp = mix(0.84, 0.98, brightDamp);
    vec3 k = pow(max(decloudedRaw * gain, vec3(0.0)), vec3(gammaExp));
    float luma = dot(k, vec3(0.30, 0.59, 0.11));
    float satBoost = mix(1.18, 1.04, brightDamp);
    vec3 warmTint = mix(vec3(1.03, 1.00, 0.95), vec3(1.00, 1.00, 1.00), brightDamp);
    k = mix(vec3(luma), k, satBoost) * warmTint;
    // 고휘도 부드러운 숄더 압축으로 사막·설원 질감 보존
    k = k / (vec3(1.0) + max(k - vec3(0.76), vec3(0.0)) * 0.52);

    // 5) 근접 시에만 은은하게 드러나는 미세 디테일(숲 결 + 도시 미세 포장 결)
    float closeAmt = (1.0 - smoothstep(2.2, 26.0, vCamDist)) * (1.0 - vSkirt);
    vec2 dPos = vLocalXZ + uDetailOffset;
    vec4 det1 = texture2D(uDetailTex, dPos * 0.65);
    vec4 det2 = texture2D(uDetailTex, dPos * 2.8);
    float vegMask = smoothstep(0.004, 0.048, decloudedRaw.g - max(decloudedRaw.r, decloudedRaw.b) * 0.94)
                  * smoothstep(0.28, 0.04, decloudedRaw.r);
    float urbanGrain = (det2.a - 0.35) * 0.14;
    float forestGrain = (det1.g * 0.60 + det2.g * 0.40) - 0.48;
    float rockGrain = (det1.r * 0.55 + det2.r * 0.45) - 0.5;
    float microMod = mix(mix(rockGrain * 0.14, urbanGrain, smoothstep(0.18, 0.05, length(dem.gb))), forestGrain * 0.30, vegMask) * closeAmt;
    k *= (1.0 + microMod);
    vec3 microN = normalize(terrainN + vec3(
      (det2.g - 0.5) * 0.22 * mix(0.32, 0.92, vegMask) * closeAmt,
      0.0,
      (det2.r - 0.5) * 0.22 * mix(0.32, 0.92, vegMask) * closeAmt
    ));

    // 6) 구름 그림자(하늘 저층 구름과 동일 좌표·속도로 동기화)
    vec2 sunProj = uSunDir.xz * (4.4 / max(uSunDir.y, 0.28));
    vec2 cUv = (vLocalXZ + uCloudOffset - sunProj) * 0.011;
    vec2 cDrift = vec2(uTime * 0.0045, uTime * 0.0018);
    float cn1 = texture2D(uDetailTex, cUv + cDrift).b;
    float cn2 = texture2D(uDetailTex, cUv * 2.35 - cDrift * 1.4).b;
    float cloudDensity = smoothstep(0.53, 0.78, cn1 * 0.65 + cn2 * 0.35);
    float cloudVis = 1.0 - smoothstep(220.0, 520.0, uCamAltKm);
    float cloudShadow = 1.0 - cloudDensity * 0.26 * cloudVis * (1.0 - uNightMix * 0.7);

    // 7) 4단계 DEM 산 그림자(해 방향으로 능선 차폐 검사 → 입체적인 산악 음영)
    float mountainShadow = 1.0;
    if (uCamAltKm < 140.0 && elevM > 2.0) {
      vec2 sunHoriz = normalize(uSunDir.xz + vec2(1e-5));
      float raySlope = uSunDir.y / max(0.08, length(uSunDir.xz));
      // 타일 경계 안쪽에서만 안전하게 샘플링
      vec2 duvPerKm = uDemRect.zw / max(0.5, uTileSizeKm * uCosLat);
      float selfElev = max(0.0, dem.r) * uExag;
      float occ = 0.0;
      float baseStep = max(0.18, min(1.8, uTileSizeKm * 0.022));
      for (int s = 1; s <= 4; s++) {
        float distS = baseStep * float(s * s) * 0.52;
        vec2 suv = demUv + sunHoriz * (distS * duvPerKm);
        vec2 csuv = clamp(suv, vec2(0.004), vec2(0.996));
        float inBounds = step(0.002, suv.x) * step(suv.x, 0.998) * step(0.002, suv.y) * step(suv.y, 0.998);
        float sElev = max(0.0, texture2D(uDemTex, (vec2(0.5) + csuv * 127.0) / 128.0).r) * uExag;
        float excess = (sElev - selfElev) - distS * raySlope * 0.92;
        occ = max(occ, smoothstep(0.015, 0.22, excess) * inBounds);
      }
      mountainShadow = 1.0 - occ * 0.64;
    }

    // 8) 육지 조명: 해 방향 뚜렷한 대비 + 따뜻한 햇빛 / 차가운 하늘 그늘(골짜기 새까매짐 방지)
    const float INV_PI = 0.31831;
    float ndl = dot(microN, uSunDir);
    float sunLit = clamp((ndl + 0.08) / 1.08, 0.0, 1.0);
    sunLit = pow(sunLit, 1.08) * mountainShadow;
    float slopeAO = mix(0.76, 1.0, clamp(terrainN.y, 0.0, 1.0));
    vec3 skyFill = mix(uHemiGround * 0.78, uHemiSky * 1.12, clamp(microN.y * 0.55 + 0.45, 0.0, 1.0)) * (uHemiIntensity * INV_PI * 1.15);
    // 그늘진 산 사면과 알프스 골짜기에 차갑고 맑은 푸른 하늘 채움빛(따뜻한 해 vs 차가운 그늘 대비)
    vec3 coolShadowFill = mix(vec3(0.46, 0.68, 0.98), uHemiSky, 0.45) * (1.0 - sunLit) * 0.145 * (1.0 - uNightMix * 0.55);
    vec3 directSun = uSunColor * (uSunIntensity * INV_PI * 1.12) * sunLit * cloudShadow;
    vec3 landCol = k * (skyFill * slopeAO + directSun + coolShadowFill);

    // 푸른 저녁(야경) 시 지형에 깊은 황혼 감청 톤을 얹고 도심 구역에 따뜻한 불빛
    if (uNightMix > 0.01) {
      landCol = mix(landCol, landCol * vec3(0.34, 0.50, 0.86), uNightMix * 0.74);
      float urbanMask = (1.0 - vegMask)
        * smoothstep(700.0, 90.0, elevM)
        * smoothstep(0.03, 0.11, luma)
        * smoothstep(0.58, 0.20, luma)
        * smoothstep(0.15, 0.03, abs(satRaw.r - satRaw.b));
      float dot1 = texture2D(uDetailTex, dPos * 1.35).a;
      float dot2 = texture2D(uDetailTex, dPos * 5.2).a;
      float spark = smoothstep(0.44, 0.82, dot1 * 0.48 + dot2 * 0.52);
      float streetGlow = smoothstep(0.28, 0.72, dot1) * 0.30;
      vec3 cityGlow = mix(vec3(1.0, 0.60, 0.22), vec3(1.0, 0.88, 0.60), dot2);
      landCol += cityGlow * urbanMask * (spark * 1.4 + streetGlow) * uNightMix;
    }

    // 9) 수면 판별: DEM <= 0 바다(위성 구름 덮임 포함) + 내륙 강·호수(파란/어두운 저지대)
    float seaElev = smoothstep(1.8, -0.35, elevM);
    float demOcean = smoothstep(0.4, -0.35, elevM) * smoothstep(0.56, 0.24, coast);
    float deepSea = smoothstep(-2.0, -7.0, elevM);
    float blueRatio = smoothstep(0.032, -0.012, satRaw.r - satRaw.b * 1.06);
    float notGreen = smoothstep(0.055, 0.0, satRaw.g - max(satRaw.b, satRaw.r) * 1.08);
    float darkWater = smoothstep(0.14, 0.03, max(satRaw.r, satRaw.g * 0.95));
    float waterMask = clamp(max(max(deepSea, demOcean), seaElev * max(blueRatio * notGreen * smoothstep(0.36, 0.10, satRaw.r), darkWater)), 0.0, 1.0);

    vec3 finalCol = landCol;
    if (waterMask > 0.005) {
      vec2 wPos = vLocalXZ + uWaveOffset;
      float waveCalm = 1.0 - smoothstep(14.0, 140.0, vCamDist) * 0.82;
      // 잔잔하고 세밀한 물결(큰 흰 얼룩 제거 — 미세 노멀 진폭 0.085)
      vec3 w1 = texture2D(uWaveTex, wPos * 0.46 + vec2(uTime * 0.012, uTime * 0.008)).xyz - 0.5;
      vec3 w2 = texture2D(uWaveTex, wPos.yx * 1.18 - vec2(uTime * 0.016, uTime * 0.011)).xyz - 0.5;
      vec3 w3 = texture2D(uWaveTex, wPos * 2.6 + vec2(-uTime * 0.020, uTime * 0.014)).xyz - 0.5;
      vec3 waterN = normalize(vec3(
        (w1.x * 0.6 + w2.x * 0.5 + w3.x * 0.3) * 0.088 * waveCalm - curveTilt.x,
        1.0,
        (w1.y * 0.6 + w2.y * 0.5 + w3.y * 0.3) * 0.088 * waveCalm - curveTilt.y
      ));

      // 잔잔한 깊은 청록 → 해안 옅은 에메랄드 띠(해안선 바로 인접 영역으로 절제)
      float closeCoast = 1.0 - smoothstep(20.0, 150.0, uCamAltKm);
      float shallow = smoothstep(0.24, 0.58, coast) * closeCoast;
      float midBand = smoothstep(0.05, 0.40, coast) * mix(0.25, 0.92, closeCoast);
      vec3 waterBody = mix(uWaterDeep, uWaterMid, midBand);
      waterBody = mix(waterBody, uWaterShallow, shallow * 0.78);
      waterBody = mix(waterBody, k * 0.75, shallow * 0.14);
      waterBody *= (0.97 + 0.06 * (w1.z + w2.z * 0.5) * waveCalm);
      waterBody *= (0.80 + 0.20 * cloudShadow);

      // 절제된 프레넬 하늘 반사(바다 청록색이 하얗게 날아가지 않게 유지)
      float ndv = max(dot(waterN, viewDir), 0.0);
      float fresnel = 0.02 + 0.34 * pow(1.0 - ndv, 4.6);
      vec3 skyRefl = mix(uHorizonColor, uHemiSky, 0.62);
      vec3 seaCol = mix(waterBody, skyRefl, fresnel * mix(0.38, 0.85, closeCoast));

      // 해 방향 좁은 반짝임 띠만 섬세하게 표현(넓은 흰 얼룩 금지)
      vec3 halfV = normalize(uSunDir + viewDir);
      float ndh = max(dot(waterN, halfV), 0.0);
      float sunPath = smoothstep(0.96, 0.999, ndh);
      float specSparkle = pow(ndh, 360.0) * 1.25 * (0.65 + 0.55 * max(0.0, w3.z + 0.5));
      float specGlint = pow(ndh, 110.0) * 0.14 * sunPath;
      seaCol += uSunColor * (specSparkle * waveCalm + specGlint) * (1.0 - uNightMix * 0.65) * cloudShadow;

      // 해안선 아주 얇은 흰 파도 띠
      float foamPhase = coast * 26.0 - uTime * 1.0 + w1.z * 2.0;
      float shoreLine = smoothstep(0.46, 0.57, coast) * (1.0 - smoothstep(0.60, 0.70, coast));
      float rippleFoam = smoothstep(0.78, 1.0, sin(foamPhase)) * smoothstep(0.32, 0.48, coast) * (1.0 - smoothstep(0.50, 0.60, coast)) * 0.22;
      float foam = clamp((shoreLine * 0.38 + rippleFoam) * waveCalm * closeCoast, 0.0, 0.46);
      seaCol = mix(seaCol, mix(vec3(0.95, 0.99, 1.0), uSunColor, 0.12), foam * (1.0 - uNightMix * 0.6));

      finalCol = mix(landCol, seaCol, waterMask);
    }

    // 10) 대기 원근(근·중경 선명하게 유지) + 고고도(80~200km) 지평선 푸른 대기 띠
    float fogStart = max(26.0, uCamAltKm * 3.1);
    float fogEnd = max(190.0, uCamAltKm * 12.2 + 135.0);
    float fogT = smoothstep(fogStart, fogEnd, vCamDist);
    // 초광역 세계 전체보기(>900km)에서는 짙은 파란 림 안개를 줄여 대륙이 또렷하게 보이게 함
    float highSpace = smoothstep(38.0, 130.0, uCamAltKm) * (1.0 - smoothstep(650.0, 1800.0, uCamAltKm));
    float limbFactor = pow(clamp(1.0 - max(dot(normalize(vec3(-curveTilt.x, 1.0, -curveTilt.y)), viewDir), 0.0), 0.0, 1.0), 2.4);
    float worldAtmo = smoothstep(650.0, 2200.0, uCamAltKm);
    float effectiveFog = mix(
      fogT * (0.76 - worldAtmo * 0.45),
      clamp(fogT * 0.14 + limbFactor * 0.90, 0.0, 0.94),
      highSpace
    );
    vec3 atmoColor = mix(uFogColor, vec3(0.20, 0.66, 1.0), highSpace * smoothstep(0.08, 0.72, limbFactor) * 0.95);
    finalCol = mix(finalCol, atmoColor, effectiveFog);

    gl_FragColor = vec4(finalCol, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface TileSlot {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  assignedKey: string;
  satKey: string;
  prevSatTex: THREE.Texture;
  prevSatRect: [number, number, number, number];
  blendStartSec: number;
}

interface LeafSpec {
  z: number;
  x: number;
  y: number;
  wrapOffset: number; // -1, 0, +1 (경도 랩어라운드)
  distKm: number;
  focusDistKm: number; // 화면 중앙·탈것·머문 곳으로부터의 수평 거리(우선순위 계산용)
  screenPx: number;    // 물리 픽셀 기준 화면 타일 폭
  localXMin: number;
  localZMin: number;
  worldZMin: number;
  sizeKm: number;
}

export class TerrainQuadtree {
  public readonly group = new THREE.Group();
  private geoNear: THREE.BufferGeometry;
  private geoFar: THREE.BufferGeometry;
  private pool: TileSlot[] = [];
  private slotByKey = new Map<string, TileSlot>();
  private activeCount = 0;
  private diag: TerrainDiagnostics = {
    centerTileZ: 0,
    centerTargetZ: 0,
    edgeMinTileZ: 0,
    edgeMaxTileZ: 0,
    maxTexelPx: 0,
  };

  // 재사용 프러스텀(매 프레임 GC 제로)
  private frustum = new THREE.Frustum();
  private projScreenMat = new THREE.Matrix4();
  private tmpBox = new THREE.Box3();
  private tmpMin = new THREE.Vector3();
  private tmpMax = new THREE.Vector3();

  private tileManager: StoryTileManager;

  constructor(tileManager: StoryTileManager) {
    this.tileManager = tileManager;
    this.geoNear = createSkirtedTileGeometry(32);
    this.geoFar = createSkirtedTileGeometry(16);

    const tex = getSharedTextures();
    // 리프 슬롯 풀을 미리 만들어 두어 드로콜·GC 흔들림 없이 재사용
    for (let i = 0; i < MAX_ACTIVE_LEAVES; i++) {
      const uniforms: Record<string, THREE.IUniform> = {
        uSatTex: { value: tileManager.fallbackSat },
        uSatPrevTex: { value: tileManager.fallbackSat },
        uSatRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uSatPrevRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uSatBlend: { value: 1 },
        uDemTex: { value: tileManager.fallbackDem },
        uDemRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uWaveTex: { value: tex.waveTex },
        uDetailTex: { value: tex.detailTex },
        uTileLocalOrigin: { value: new THREE.Vector2(0, 0) },
        uTileWorldZMin: { value: 0 },
        uTileSizeKm: { value: 10 },
        uExag: { value: 1.8 },
        uCosLat: { value: 0.8 },
        uCurveMul: { value: 1.0 },
        uCamAltKm: { value: 10 },
        uTime: { value: 0 },
        uNightMix: { value: 0 },
        uDetailOffset: { value: new THREE.Vector2(0, 0) },
        uCloudOffset: { value: new THREE.Vector2(0, 0) },
        uWaveOffset: { value: new THREE.Vector2(0, 0) },
        uSunDir: { value: new THREE.Vector3(-0.56, 0.44, -0.26).normalize() },
        uSunColor: { value: new THREE.Color(0xffe6be) },
        uSunIntensity: { value: 3.1 },
        uHemiSky: { value: new THREE.Color(0xdceeff) },
        uHemiGround: { value: new THREE.Color(0x76745e) },
        uHemiIntensity: { value: 1.0 },
        uFogColor: { value: new THREE.Color(0xd2e7f4) },
        uHorizonColor: { value: new THREE.Color(0xd5ebf7) },
        uWaterDeep: { value: new THREE.Color(0x0c4d7a) },
        uWaterMid: { value: new THREE.Color(0x1581a8) },
        uWaterShallow: { value: new THREE.Color(0x47cac4) },
      };

      const mat = new THREE.ShaderMaterial({
        vertexShader: TERRAIN_VERTEX_SHADER,
        fragmentShader: TERRAIN_FRAGMENT_SHADER,
        uniforms,
        side: THREE.FrontSide,
      });

      const mesh = new THREE.Mesh(this.geoNear, mat);
      mesh.visible = false;
      mesh.renderOrder = -10; // 지역 경계(-2·-1)와 탈것보다 먼저
      mesh.frustumCulled = false; // 직접 쿼드트리 곡률 AABB 컬링 수행
      this.group.add(mesh);

      this.pool.push({
        mesh,
        uniforms,
        assignedKey: '',
        satKey: '',
        prevSatTex: tileManager.fallbackSat,
        prevSatRect: [0, 0, 1, 1],
        blendStartSec: -10,
      });
    }
  }

  public get leafCount(): number {
    return this.activeCount;
  }

  public getDiagnostics(): TerrainDiagnostics {
    return this.diag;
  }

  /**
   * 매 프레임 쿼드트리 LOD 선택(텍셀 1.25px 이하 유지), 화면 중앙·탈것·머문 곳 최우선 바인딩, 부모→자식 페이드 갱신.
   */
  public update(
    camera: THREE.PerspectiveCamera,
    viewportH: number,
    originX: number,
    originZ: number,
    cosLat: number,
    camAltKm: number,
    exag: number,
    atmo: AtmosphereState,
    tSec: number,
    curveMul = 1.0,
    dpr = 1.5,
    focusLocalX = 0,
    focusLocalZ = 0,
  ): void {
    camera.updateMatrixWorld();
    this.projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreenMat);

    // 물리 디스플레이 픽셀 기준 초점 거리 → 256px 위성 타일 1텍셀이 화면 1.3px을 넘지 않게 z12/z13까지 정확 분할
    const focalDevicePx = (viewportH * Math.max(1, dpr)) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const camPos = camera.position;

    // 1) 쿼드트리 우선순위 확장(가장 화면 오차가 큰 리프부터 분할)
    const leaves: LeafSpec[] = [];
    const evalNode = (z: number, x: number, y: number, wrapOffset: number): LeafSpec | null => {
      const b = tileBoundsKm(z, x, y);
      const localXMin = b.xMin + wrapOffset * WORLD_KM - originX;
      const localZMin = b.zMin - originZ;
      const localXMax = localXMin + b.size;
      const localZMax = localZMin + b.size;

      // 타일 4모서리 + 중심의 곡률 낙차 포함 AABB로 프러스텀 컬링
      const clampX = Math.max(localXMin, Math.min(localXMax, camPos.x));
      const clampZ = Math.max(localZMin, Math.min(localZMax, camPos.z));
      const nearDrop = curvatureDropKm(clampX, clampZ, cosLat, curveMul);
      const farX = Math.abs(localXMin) > Math.abs(localXMax) ? localXMin : localXMax;
      const farZ = Math.abs(localZMin) > Math.abs(localZMax) ? localZMin : localZMax;
      const farDrop = curvatureDropKm(farX, farZ, cosLat, curveMul);

      const invCos = invCosLatFromMercZ(b.cz);
      const maxPeakY = 9.2 * invCos * exag; // 에베레스트 + 여유
      const skirtDrop = b.size * 0.06 + 0.2;

      this.tmpMin.set(localXMin, -farDrop - skirtDrop, localZMin);
      this.tmpMax.set(localXMax, maxPeakY - nearDrop, localZMax);
      this.tmpBox.set(this.tmpMin, this.tmpMax);

      if (z >= 1 && !this.frustum.intersectsBox(this.tmpBox)) {
        return null;
      }

      const dx = clampX - camPos.x;
      const dz = clampZ - camPos.z;
      const dy = Math.max(0, camPos.y - (2.0 * exag - nearDrop));
      const distKm = Math.max(0.25, Math.hypot(dx, dy, dz));
      const screenPx = (b.size / distKm) * focalDevicePx;

      // 화면 아래 절반(카메라 바로 앞 전경: 0.12~1.0 * focusLocal)과 화면 중앙을 동등한 최우선 관심 구역으로 측정
      // → 강릉 자동차(3번)·취리히 착륙(6번)의 화면 하단 가까운 땅이 중앙과 똑같이 선명하게 분할·우선 다운로드됨!
      const fgStartX = focusLocalX * 0.14;
      const fgStartZ = focusLocalZ * 0.14;
      const segX = focusLocalX * 1.05 - fgStartX;
      const segZ = focusLocalZ * 1.05 - fgStartZ;
      const segLenSq = segX * segX + segZ * segZ;
      const tileCx = (localXMin + localXMax) * 0.5;
      const tileCz = (localZMin + localZMax) * 0.5;
      const projT = segLenSq > 1e-4
        ? Math.max(0, Math.min(1, ((tileCx - fgStartX) * segX + (tileCz - fgStartZ) * segZ) / segLenSq))
        : 1;
      const nearestSegX = fgStartX + segX * projT;
      const nearestSegZ = fgStartZ + segZ * projT;
      const fClampX = Math.max(localXMin, Math.min(localXMax, nearestSegX));
      const fClampZ = Math.max(localZMin, Math.min(localZMax, nearestSegZ));
      const focusDistKm = Math.hypot(fClampX - nearestSegX, fClampZ - nearestSegZ);

      return {
        z,
        x,
        y,
        wrapOffset,
        distKm,
        focusDistKm,
        screenPx,
        localXMin,
        localZMin,
        worldZMin: b.zMin,
        sizeKm: b.size,
      };
    };

    // 루트 z=1 (2×2 = 4타일)을 중앙 및 태평양 횡단 래핑(-1, 0, +1)에 대해 씨앗으로 투입
    for (const wrap of [-1, 0, 1]) {
      for (let ry = 0; ry < 2; ry++) {
        for (let rx = 0; rx < 2; rx++) {
          const node = evalNode(1, rx, ry, wrap);
          if (node) leaves.push(node);
        }
      }
    }

    // 화면 물리 픽셀 기준 텍셀 1.25px(320px/타일) 초과 노드를 화면 중앙+하단 전경 최우선으로 분할
    const targetDistHoriz = Math.hypot(focusLocalX, focusLocalZ);
    const nearZoneKm = Math.max(18, Math.max(camAltKm * 1.8, targetDistHoriz * 1.25));
    let guard = 0;
    while (leaves.length + 3 <= MAX_ACTIVE_LEAVES && guard++ < 140) {
      let bestIdx = -1;
      let bestScore = MAX_TILE_DEVICE_PX;

      for (let i = 0; i < leaves.length; i++) {
        const lf = leaves[i];
        const maxZ = this.tileManager.maxZoomAtTile(lf.z, lf.x, lf.y);
        if (lf.z >= maxZ) continue;
        // 화면 하단 가까운 땅(카메라 앞 전경)과 화면 중앙을 모두 1.45배 우선 분할하고,
        // 85km 밖 지평선 타일이 리프 슬롯(86개)을 잠식해 가까운 땅을 굶기지 않도록 완만히 감쇠
        const isForegroundOrCenter = lf.focusDistKm < Math.max(12, camAltKm * 1.05) || lf.distKm < nearZoneKm;
        const horizonDamp = lf.distKm > Math.max(90, camAltKm * 5.0) ? 0.68 : 1.0;
        const boost = (isForegroundOrCenter ? 1.45 : 1.0) * horizonDamp;
        const score = lf.screenPx * boost;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;

      const parent = leaves[bestIdx];
      leaves.splice(bestIdx, 1);
      const cz = parent.z + 1;
      const bx = parent.x * 2;
      const by = parent.y * 2;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const child = evalNode(cz, bx + dx, by + dy, parent.wrapOffset);
          if (child) leaves.push(child);
        }
      }
    }

    // 2) 슬롯 매칭(화면 아래 전경 + 중앙 가까운 리프를 먼저 바인딩해 요청·업로드 우선순위 보장)
    leaves.sort((a, b) => (a.focusDistKm + a.distKm * 0.25) - (b.focusDistKm + b.distKm * 0.25));

    const usedSlots = new Set<TileSlot>();
    const nextSlotMap = new Map<string, TileSlot>();
    const unmatchedLeaves: { key: string; lf: LeafSpec }[] = [];

    let centerTileZ = 0;
    let centerTargetZ = 0;
    let centerBestFocus = Infinity;
    let edgeMinTileZ = 99;
    let edgeMaxTileZ = 0;
    let maxTexelPx = 0;

    const recordDiag = (lf: LeafSpec, actualZ: number) => {
      if (lf.focusDistKm < centerBestFocus) {
        centerBestFocus = lf.focusDistKm;
        centerTileZ = actualZ;
        centerTargetZ = lf.z;
      }
      if (actualZ < edgeMinTileZ) edgeMinTileZ = actualZ;
      if (actualZ > edgeMaxTileZ) edgeMaxTileZ = actualZ;
      const zoomGap = Math.max(0, lf.z - actualZ);
      const effectiveTexelPx = (lf.screenPx / 256) * Math.pow(2, zoomGap);
      if (lf.focusDistKm < Math.max(25, camAltKm * 1.8) && effectiveTexelPx > maxTexelPx) {
        maxTexelPx = effectiveTexelPx;
      }
    };

    for (const lf of leaves) {
      const k = `${lf.z}/${lf.x}/${lf.y}/${lf.wrapOffset}`;
      const existing = this.slotByKey.get(k);
      if (existing) {
        usedSlots.add(existing);
        nextSlotMap.set(k, existing);
        const az = this.bindLeafToSlot(existing, lf, originX, originZ, cosLat, camAltKm, exag, atmo, tSec, curveMul);
        recordDiag(lf, az);
      } else {
        unmatchedLeaves.push({ key: k, lf });
      }
    }

    // 남은 리프에 미사용 슬롯 배정
    let freePtr = 0;
    for (const item of unmatchedLeaves) {
      while (freePtr < this.pool.length && usedSlots.has(this.pool[freePtr])) {
        freePtr++;
      }
      if (freePtr >= this.pool.length) break;
      const slot = this.pool[freePtr++];
      usedSlots.add(slot);
      slot.assignedKey = item.key;
      slot.satKey = '';
      slot.blendStartSec = -10;
      nextSlotMap.set(item.key, slot);
      const az = this.bindLeafToSlot(slot, item.lf, originX, originZ, cosLat, camAltKm, exag, atmo, tSec, curveMul);
      recordDiag(item.lf, az);
    }

    // 안 쓰는 슬롯 숨김
    for (const slot of this.pool) {
      if (!usedSlots.has(slot)) {
        slot.mesh.visible = false;
        slot.assignedKey = '';
      }
    }

    this.slotByKey = nextSlotMap;
    this.activeCount = usedSlots.size;
    this.diag = {
      centerTileZ,
      centerTargetZ,
      edgeMinTileZ: edgeMinTileZ === 99 ? 0 : edgeMinTileZ,
      edgeMaxTileZ,
      maxTexelPx: Number(maxTexelPx.toFixed(2)),
    };
  }

  private bindLeafToSlot(
    slot: TileSlot,
    lf: LeafSpec,
    originX: number,
    originZ: number,
    cosLat: number,
    camAltKm: number,
    exag: number,
    atmo: AtmosphereState,
    tSec: number,
    curveMul: number,
  ): number {
    // 가까운 타일은 32×32, 원거리 타일은 16×16 공유 메쉬로 삼각형 수 절감
    const wantNear = lf.distKm < Math.max(45, camAltKm * 2.8);
    slot.mesh.geometry = wantNear ? this.geoNear : this.geoFar;
    slot.mesh.visible = true;

    // 화면 중앙 + 하단 가까운 전경(focusDistKm == 0 또는 distKm 작음)이 최우선(prio=0..4)
    const normFocus = (lf.focusDistKm + lf.distKm * 0.16) / Math.max(4.0, camAltKm * 0.55);
    const prio = Math.round(Math.min(34, normFocus * 5.2));
    const satRes = this.tileManager.resolveSat(lf.z, lf.x, lf.y, prio);
    // 근·중경(45km 이내)은 최대 z11 DEM, 원거리 지평선 타일은 z9/z7 DEM으로 절약해 위성 업로드를 가속
    const demMaxForDist = lf.distKm > 120 ? 7 : lf.distKm > 45 ? 9 : 11;
    let dz = lf.z;
    let dx = lf.x;
    let dy = lf.y;
    let demSubOx = 0;
    let demSubOy = 0;
    let demSubScale = 1;
    while (dz > demMaxForDist) {
      demSubOx = demSubOx * 0.5 + (dx & 1) * 0.5;
      demSubOy = demSubOy * 0.5 + (dy & 1) * 0.5;
      demSubScale *= 0.5;
      dz -= 1;
      dx >>= 1;
      dy >>= 1;
    }
    const demResRaw = this.tileManager.resolveDem(dz, dx, dy, Math.max(0, prio - 1));
    const demRes = demResRaw
      ? {
          entry: demResRaw.entry,
          rect: [
            demResRaw.rect[0] + demSubOx * demResRaw.rect[2],
            demResRaw.rect[1] + demSubOy * demResRaw.rect[3],
            demResRaw.rect[2] * demSubScale,
            demResRaw.rect[3] * demSubScale,
          ] as [number, number, number, number],
          isExact: demResRaw.isExact,
        }
      : null;

    const satTex: THREE.Texture = satRes ? satRes.entry.texture : this.tileManager.fallbackSat;
    const satRect: [number, number, number, number] = satRes ? satRes.rect : [0, 0, 1, 1];
    const satKey = satRes ? `${satRes.entry.key}@${satRect[0].toFixed(3)},${satRect[1].toFixed(3)}` : 'fallback';
    const actualSatZ = satRes ? satRes.entry.z : 0;

    const u = slot.uniforms;

    // 부모 텍스처에서 더 선명한 자식 텍스처로 바뀔 때 0.26초 크로스페이드
    if (slot.satKey && slot.satKey !== satKey && slot.satKey !== 'fallback') {
      slot.prevSatTex = u.uSatTex.value as THREE.Texture;
      const curR = u.uSatRect.value as THREE.Vector4;
      slot.prevSatRect = [curR.x, curR.y, curR.z, curR.w];
      u.uSatPrevTex.value = slot.prevSatTex;
      (u.uSatPrevRect.value as THREE.Vector4).set(...slot.prevSatRect);
      slot.blendStartSec = tSec;
    } else if (!slot.satKey) {
      u.uSatPrevTex.value = satTex;
      (u.uSatPrevRect.value as THREE.Vector4).set(...satRect);
      slot.blendStartSec = -10;
    }
    slot.satKey = satKey;

    const blend = slot.blendStartSec > 0 ? Math.min(1, (tSec - slot.blendStartSec) / BLEND_DURATION_SEC) : 1;
    u.uSatTex.value = satTex;
    if (blend >= 1) u.uSatPrevTex.value = satTex; // 전환이 끝난 옛 타일을 붙잡고 있지 않게(버려진 뒤 다시 올리지 않게)
    (u.uSatRect.value as THREE.Vector4).set(...satRect);
    u.uSatBlend.value = blend * blend * (3 - 2 * blend);

    const demEntry: DemTileEntry | null = demRes ? demRes.entry : null;
    u.uDemTex.value = demEntry ? demEntry.texture : this.tileManager.fallbackDem;
    if (demRes) {
      (u.uDemRect.value as THREE.Vector4).set(...demRes.rect);
    } else {
      (u.uDemRect.value as THREE.Vector4).set(0, 0, 1, 1);
    }

    (u.uTileLocalOrigin.value as THREE.Vector2).set(lf.localXMin, lf.localZMin);
    u.uTileWorldZMin.value = lf.worldZMin;
    u.uTileSizeKm.value = lf.sizeKm;
    u.uExag.value = exag;
    u.uCosLat.value = cosLat;
    u.uCurveMul.value = curveMul;
    u.uCamAltKm.value = camAltKm;
    u.uTime.value = tSec;
    u.uNightMix.value = atmo.nightMix;

    // 노이즈/구름/물결 월드 오프셋을 JS 배정밀도 모듈로로 전달(float32 떨림 제로)
    const mod = (v: number, p: number) => ((v % p) + p) % p;
    (u.uDetailOffset.value as THREE.Vector2).set(mod(originX, 200), mod(originZ, 200));
    const cloudPeriod = 1 / 0.011;
    (u.uCloudOffset.value as THREE.Vector2).set(mod(originX, cloudPeriod), mod(originZ, cloudPeriod));
    const wavePeriod = 1 / 0.16;
    (u.uWaveOffset.value as THREE.Vector2).set(mod(originX, wavePeriod), mod(originZ, wavePeriod));

    (u.uSunDir.value as THREE.Vector3).copy(atmo.sunDir);
    (u.uSunColor.value as THREE.Color).copy(atmo.sunColor);
    u.uSunIntensity.value = atmo.sunIntensity;
    (u.uHemiSky.value as THREE.Color).copy(atmo.hemiSky);
    (u.uHemiGround.value as THREE.Color).copy(atmo.hemiGround);
    u.uHemiIntensity.value = atmo.hemiIntensity;
    (u.uFogColor.value as THREE.Color).copy(atmo.fogColor);
    (u.uHorizonColor.value as THREE.Color).copy(atmo.horizon);
    (u.uWaterDeep.value as THREE.Color).copy(atmo.waterDeep);
    (u.uWaterMid.value as THREE.Color).copy(atmo.waterMid);
    (u.uWaterShallow.value as THREE.Color).copy(atmo.waterShallow);
    return actualSatZ;
  }

  public dispose(): void {
    this.geoNear.dispose();
    this.geoFar.dispose();
    for (const s of this.pool) {
      (s.mesh.material as THREE.Material).dispose();
    }
    this.pool.length = 0;
    this.slotByKey.clear();
  }
}

export { HALF_WORLD_KM };
