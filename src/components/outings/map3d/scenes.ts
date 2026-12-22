// 3D scene builders for the Singapore aerial overview and all 5 detailed place front views.
// Round 2: Premium warm tilt-shift diorama craft — sunlit sky dome, turquoise-cerulean ocean,
// bold iconic landmarks, true hero front-views, unmistakable glowing included-zone auras,
// and an instantly recognizable Jewel Changi glass-diagrid doughnut dome + Rain Vortex.
// Every scene stays well under 100 draw calls (typically 35-72) via layer merging, instanced trees,
// and 1-2 draw-call merged landmarks.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SG_MAP } from '../sgMap';
import { PLACES } from '../places';
import { accessOf, type Access } from '../access';
import type { Ticket, Venue, Zone } from '../types';
import type { LandmarkKind } from '../landmarks3d';
import { createOptimizedLandmark, getGlowBeamTexture, type OptimizedLandmark } from './landmarkOpt';
import {
  buildBuildingBlocks,
  parseSvgRings,
  pointInRing,
  type PolyRing,
  buildExtrudedLayer,
  buildInstancedTrees,
  buildLineRibbon,
  buildZoneGeometry,
  makeTransform,
  sampleTreePositions,
  toWorldXZ,
  type MapTransform,
} from './svgTo3d';

export type QualityTier = 'high' | 'med' | 'low';

export interface LabelAnchor {
  id: string;
  text: string;
  shortText: string;
  emoji: string;
  /** 3D point where the label prefers to float (above/beside the landmark) */
  pos: THREE.Vector3;
  /** 3D point on the landmark itself where the leader line pin connects */
  pinBase: THREE.Vector3;
  /** Optional screen-space offset preference in px [dx, dy] so labels never cover landmarks */
  screenOffset?: [number, number];
  access?: Access;
  evening?: boolean;
  minor?: boolean;
}

export interface ZoneVisual {
  zone: Zone;
  slabMesh?: THREE.Mesh;
  slabMat?: THREE.MeshStandardMaterial;
  borderMesh?: THREE.Mesh;
  borderMat?: THREE.MeshStandardMaterial;
  beaconRing?: THREE.Mesh;
  beaconMat?: THREE.MeshBasicMaterial;
  glowBeam?: THREE.Mesh;
  glowBeamMat?: THREE.MeshBasicMaterial;
  landmarks: OptimizedLandmark[];
  customMeshes: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; origHex: number }[];
  baseY: number;
  targetY: number;
  currentY: number;
  baseScale: number;
  anchorPos: THREE.Vector3;
  access: Access;
}

export interface BuiltScene {
  root: THREE.Group;
  mode: 'overview' | 'place';
  placeId?: string;
  /** Bounding radius on XZ plane for responsive camera framing */
  boundsRadius: number;
  /** Default camera spherical angles (azimuth rad, polar rad from +Y, distance multiplier) */
  defaultCam: { azimuth: number; polar: number; distMult: number; target: THREE.Vector3 };
  /** Place positions in overview world space */
  placePositions?: Record<string, THREE.Vector3>;
  /** Label anchors projected to 2D */
  anchors: LabelAnchor[];
  /** Raycastable objects with userData.placeId or userData.zoneId */
  pickables: THREE.Object3D[];
  /** Per-frame cheap animation callback */
  tick: (elapsed: number, dt: number) => void;
  /** Update ticket highlight states (place mode only) */
  applyTicket?: (ticket: Ticket, selectedId: string | null) => void;
  /** Dispose all GPU resources owned by this scene */
  dispose: () => void;
}

// ============================================================================
// SHARED HELPERS — ATMOSPHERE, OCEAN, GLOW BEAMS, RIBBONS
// ============================================================================

function disposeGroupResources(group: THREE.Object3D) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  group.traverse(obj => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) geos.add(obj.geometry);
      const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of ms) {
        if (m) mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

/** 안개·바다 끝·하늘 아래쪽이 모두 같은 색이어야 이음매가 안 보인다. */
export const HORIZON_HEX = 0xd3ebf5;

/** 하늘: 지평선에서 위로 파래지는 그라데이션 + 옅은 구름결 (1드로콜). */
function createSkyDome(radius = 220): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x3f93d8) },
      uMid: { value: new THREE.Color(0x92cdf0) },
      uHorizon: { value: new THREE.Color(HORIZON_HEX) },
      uWave: { value: getWaveTexture() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith, uMid, uHorizon;
      uniform sampler2D uWave;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.02, 0.22, h));
        col = mix(col, uZenith, smoothstep(0.18, 0.8, h));
        vec2 q = d.xz / (h + 0.22);
        float c = texture2D(uWave, q * 0.05 + 0.3).z * 0.65 + texture2D(uWave, q * 0.13).z * 0.35;
        col = mix(col, vec3(1.0), smoothstep(0.5, 0.78, c) * smoothstep(0.03, 0.16, h) * 0.75);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  return mesh;
}

/** 땅 재질: 월드 좌표 노이즈로 색을 미세하게 흔들어 단색 판처럼 보이지 않게 한다. */
function groundMat(color: number, amp = 0.16, freq = 0.11, roughness = 0.95): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNoise = { value: getWaveTexture() };
    sh.uniforms.uAmp = { value: amp };
    sh.uniforms.uFreq = { value: freq };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nuniform sampler2D uNoise;\nuniform float uAmp;\nuniform float uFreq;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float gn = texture2D(uNoise, vWp.xz * uFreq).z - 0.5;
        float gf = texture2D(uNoise, vWp.zx * uFreq * 5.3).z - 0.5;
        diffuseColor.rgb *= 1.0 + (gn * 1.3 + gf * 0.8) * uAmp * 2.0;
        diffuseColor.r *= 1.0 + gn * uAmp * 0.9;`);
  };
  mat.customProgramCacheKey = () => 'ground';
  return mat;
}

/** 건물 재질: 위치로 층띠·창 격자를 그린다(텍스처 없음). 멀리서는 저절로 흐려진다. */
function buildingMat(floorH: number, instanced = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0, vertexColors: !instanced });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uFloor = { value: floorH };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vWp = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
          vWn = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
        #else
          vWp = (modelMatrix * vec4(position, 1.0)).xyz;
          vWn = mat3(modelMatrix) * normal;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;\nvarying vec3 vWn;\nuniform float uFloor;\nfloat gWin;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wn = normalize(vWn);
        float wall = 1.0 - step(0.5, abs(wn.y));
        float along = dot(vWp.xz, normalize(vec2(-wn.z, wn.x) + 1e-5));
        vec2 g = vec2(along / (uFloor * 1.15), vWp.y / uFloor);
        vec2 fw = fwidth(g) + 1e-4;
        vec2 f = abs(fract(g) - 0.5);
        vec2 e = smoothstep(vec2(0.36) + fw, vec2(0.36) - fw, f);
        float vis = 1.0 - smoothstep(0.35, 0.9, max(fw.x, fw.y));
        gWin = wall * mix(0.5, e.x * e.y, vis);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.29, 0.38), gWin * 0.62);
        diffuseColor.rgb *= mix(1.0, 0.74, wall * (1.0 - smoothstep(0.2, 0.55, vWp.y)));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.18, gWin);');
  };
  mat.customProgramCacheKey = () => (instanced ? 'bldI' : 'bld');
  return mat;
}

/** 해안까지의 거리를 두 단계로 흐린 그림(R 가까이, G 멀리) — 얕은 바다색과 파도 거품에 쓴다. */
function bakeCoastTexture(land: string, tf: MapTransform, span: number): THREE.DataTexture {
  const N = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  const k = (N / span) * tf.scale;
  ctx.setTransform(k, 0, 0, k, N / 2 - tf.cx * k, N / 2 - tf.cy * k);
  ctx.fillStyle = '#fff';
  ctx.fill(new Path2D(land), 'evenodd');
  const src = ctx.getImageData(0, 0, N, N).data;
  const base = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) base[i] = src[i * 4 + 3];
  const blur = (inp: Float32Array, rad: number) => {
    let a: Float32Array = inp.slice(), b: Float32Array = new Float32Array(N * N);
    for (let pass = 0; pass < 6; pass++) {
      const horiz = pass % 2 === 0;
      for (let y = 0; y < N; y++) {
        let sum = 0;
        const at = (t: number) => { const u = Math.min(N - 1, Math.max(0, t)); return horiz ? a[y * N + u] : a[u * N + y]; };
        for (let t = -rad; t <= rad; t++) sum += at(t);
        for (let x = 0; x < N; x++) {
          b[horiz ? y * N + x : x * N + y] = sum / (rad * 2 + 1);
          sum += at(x + rad + 1) - at(x - rad);
        }
      }
      [a, b] = [b, a];
    }
    return a;
  };
  const near = blur(base, 1), far = blur(base, 9);
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) { data[i * 4] = near[i]; data[i * 4 + 1] = far[i]; data[i * 4 + 3] = 255; }
  const tex = new THREE.DataTexture(data, N, N);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** 환경맵용 작은 장면: 하늘 그라데이션 + 따뜻한 해 + 흰 구름 띠. PMREM으로 한 번 굽고 버린다. */
export function buildEnvScene(): { scene: THREE.Scene; dispose: () => void } {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vD;
      void main() {
        vec3 d = normalize(vD);
        vec3 c = mix(vec3(0.86,0.93,0.98), vec3(0.16,0.42,0.80), smoothstep(0.0, 0.75, d.y));
        c = mix(vec3(0.26,0.34,0.30), c, smoothstep(-0.12, 0.03, d.y));
        float band = smoothstep(0.10,0.22,d.y) * (1.0 - smoothstep(0.30,0.52,d.y));
        c += vec3(0.9) * band * smoothstep(0.25, 0.8, 0.5 + 0.5*sin(atan(d.x,d.z)*5.0 + d.y*9.0));
        float s = max(0.0, dot(d, normalize(vec3(-30.0,34.0,22.0))));
        c += vec3(1.0,0.82,0.55) * (pow(s, 420.0) * 38.0 + pow(s, 14.0) * 0.9);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(geo, mat));
  return { scene, dispose: () => { geo.dispose(); mat.dispose(); } };
}

/** 물결 노멀 텍스처(이음매 없음) — 바다 두 겹으로 흘려 쓴다. */
let waveTex: THREE.DataTexture | null = null;
function getWaveTexture(): THREE.DataTexture {
  if (waveTex) return waveTex;
  const N = 128;
  const hgt = new Float32Array(N * N);
  const waves: [number, number, number, number][] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 26; k++) {
    const fx = Math.round((rnd() - 0.5) * 18), fy = Math.round((rnd() - 0.5) * 18);
    if (!fx && !fy) continue;
    waves.push([fx, fy, rnd() * Math.PI * 2, 1 / Math.pow(Math.hypot(fx, fy), 0.9)]);
  }
  // 주파수가 정수라 한 주기 표만 만들면 된다
  const tables = waves.map(([, , ph, amp]) => Float32Array.from({ length: N }, (_, i) => amp * Math.sin((i / N) * Math.PI * 2 + ph)));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let h = 0;
    for (let w = 0; w < waves.length; w++) h += tables[w][(waves[w][0] * x + waves[w][1] * y) & (N - 1)];
    hgt[y * N + x] = h;
  }
  const data = new Uint8Array(N * N * 4);
  const at = (x: number, y: number) => hgt[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    data[i] = 128 + Math.max(-127, Math.min(127, (at(x + 1, y) - at(x - 1, y)) * 150));
    data[i + 1] = 128 + Math.max(-127, Math.min(127, (at(x, y + 1) - at(x, y - 1)) * 150));
    data[i + 2] = 128 + Math.max(-127, Math.min(127, at(x, y) * 40));
    data[i + 3] = 255;
  }
  waveTex = new THREE.DataTexture(data, N, N);
  waveTex.wrapS = waveTex.wrapT = THREE.RepeatWrapping;
  waveTex.magFilter = THREE.LinearFilter;
  waveTex.minFilter = THREE.LinearMipmapLinearFilter;
  waveTex.generateMipmaps = true;
  waveTex.needsUpdate = true;
  return waveTex;
}

/** 바다: 물결 노멀 두 겹 + 하늘 반사(프레넬) + 햇빛 반짝임. 1드로콜, 텍스처 2번 읽기. */
function createSeaPlane(
  size: number,
  y: number,
  coast?: { land: string; tf: MapTransform; span: number },
): { mesh: THREE.Mesh; tick: (t: number) => void; dispose: () => void } {
  const geo = new THREE.PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const coastTex = coast ? bakeCoastTexture(coast.land, coast.tf, coast.span) : null;
  const uniforms = {
    uTime: { value: 0 },
    uCoast: { value: coastTex },
    uSpan: { value: coast?.span ?? 1 },
    uWave: { value: getWaveTexture() },
    uShallow: { value: new THREE.Color(0x5fd6d2) },
    uMidC: { value: new THREE.Color(0x1f9fbd) },
    uDeep: { value: new THREE.Color(0x12719f) },
    uSky: { value: new THREE.Color(0xa9d8f0) },
    uHorizon: { value: new THREE.Color(HORIZON_HEX) },
    uSun: { value: new THREE.Vector3(-30, 34, 22).normalize() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uWave, uCoast;
      uniform float uSpan;
      uniform vec3 uShallow, uMidC, uDeep, uSky, uHorizon, uSun;
      varying vec3 vWorld;
      void main() {
        float dist = length(vWorld.xz);
        vec3 a = texture2D(uWave, vWorld.xz * 0.075 + vec2(uTime * 0.012, uTime * 0.008)).xyz - 0.5;
        vec3 b = texture2D(uWave, vWorld.zx * 0.19 - vec2(uTime * 0.016, uTime * 0.011)).xyz - 0.5;
        float calm = 1.0 - smoothstep(30.0, 110.0, dist) * 0.75;
        vec3 n = normalize(vec3((a.x + b.x * 0.7) * 0.34 * calm, 1.0, (a.y + b.y * 0.7) * 0.34 * calm));
        vec3 v = normalize(cameraPosition - vWorld);
        float fres = 0.03 + 0.72 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
        vec3 body = uDeep;
        float foam = 0.0;
        ${coast ? `
        vec2 cu = vWorld.xz / uSpan + 0.5;
        vec2 cst = texture2D(uCoast, cu + (a.xy + b.xy) * 0.004).rg;
        body = mix(uDeep, uMidC, smoothstep(0.0, 0.2, cst.g));
        body = mix(body, uShallow, smoothstep(0.08, 0.5, cst.g) * 0.7 + smoothstep(0.05, 0.6, cst.r) * 0.3);
        float ph = cst.r * 9.0 - uTime * 0.55 + a.z * 3.0;
        foam = smoothstep(0.34, 0.5, cst.r) * 0.75 + smoothstep(0.78, 1.0, sin(ph)) * smoothstep(0.03, 0.2, cst.r) * (1.0 - smoothstep(0.3, 0.45, cst.r)) * 0.4;` : ''}
        body *= 0.94 + 0.22 * (a.z + b.z * 0.6);
        vec3 col = mix(body, uSky, fres);
        float sp = pow(max(dot(reflect(-uSun, n), v), 0.0), 90.0);
        col += vec3(1.0, 0.93, 0.78) * sp * 0.55 * calm;
        col = mix(col, vec3(0.97, 1.0, 1.0), clamp(foam, 0.0, 0.85));
        col = mix(col, uHorizon, smoothstep(48.0, 132.0, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;
  return {
    mesh,
    tick: (t: number) => { uniforms.uTime.value = t; },
    dispose: () => { geo.dispose(); mat.dispose(); coastTex?.dispose(); },
  };
}

/** Merge multiple colored line ribbons into 1 single vertex-colored Mesh (1 draw call). */
function buildMergedColoredRibbons(
  items: { d: string; color: string; halfWidth: number }[],
  tf: MapTransform,
  y: number,
): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  const tmpCol = new THREE.Color();
  for (const it of items) {
    const g = buildLineRibbon(it.d, tf, it.halfWidth, y, 0);
    if (!g) continue;
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();
    const count = nonIdx.getAttribute('position').count;
    const cols = new Float32Array(count * 3);
    tmpCol.set(it.color);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = tmpCol.r;
      cols[i * 3 + 1] = tmpCol.g;
      cols[i * 3 + 2] = tmpCol.b;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geos.push(nonIdx);
  }
  if (geos.length === 0) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const m = new THREE.Mesh(merged, mat);
  m.receiveShadow = true;
  return m;
}

function tagPickable(obj: THREE.Object3D, key: 'placeId' | 'zoneId', val: string) {
  obj.traverse(o => {
    o.userData[key] = val;
  });
}

let haloTex: THREE.CanvasTexture | null = null;
function getHaloTexture(): THREE.CanvasTexture {
  if (haloTex) return haloTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.14)');
  g.addColorStop(0.74, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  haloTex = new THREE.CanvasTexture(c);
  return haloTex;
}

/** 바닥에 깔리는 부드러운 빛 원판(가장자리 고리 + 바깥으로 옅어짐). */
function createPulseRing(radius: number, color: number, y: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const geo = new THREE.PlaneGeometry(radius * 2.6, radius * 2.6);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color, map: getHaloTexture(), transparent: true, opacity: 0.8, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/** Soft upward spotlight aura around an included landmark (1 draw call, shared texture, FrontSide for low overdraw). */
function createGlowBeam(radius: number, height: number, color: number): {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
} {
  const geo = new THREE.CylinderGeometry(radius * 1.18, radius * 0.88, height, 12, 1, true);
  geo.translate(0, height * 0.5, 0);
  const mat = new THREE.MeshBasicMaterial({
    color,
    map: getGlowBeamTexture(),
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return { mesh, mat };
}

function normalizeForMerge(p: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = p.index ? p.toNonIndexed() : p;
  if (g !== p) p.dispose();
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

// ============================================================================
// 1. SINGAPORE AERIAL OVERVIEW SCENE — LANDMARKS ARE THE STAR!
// ============================================================================

const OVERVIEW_LANDMARKS: Record<
  string,
  { kind: LandmarkKind; dx: number; dz: number; scale: number; rotY?: number }[]
> = {
  // 장소끼리 5 km 남짓이라 크게 세우면 서로 겹친다 — 장소마다 대표 1~2개만, 겹치지 않는 크기로
  gardens: [{ kind: 'supertrees', dx: 0.6, dz: 0.1, scale: 3.1 }],
  mandai: [{ kind: 'zooGate', dx: 0, dz: 0, scale: 3.3 }],
  sentosa: [{ kind: 'ussGlobe', dx: -0.2, dz: 0.5, scale: 3.0 }],
  botanic: [{ kind: 'bandstand', dx: -0.3, dz: -0.2, scale: 3.1 }],
  jewel: [
    { kind: 'jewel', dx: -0.3, dz: 0.2, scale: 3.4 },
    { kind: 'controlTower', dx: 1.9, dz: -1.3, scale: 2.6 },
  ],
};

// 마리나베이 쪽 배경(누르지 않음)
const OVERVIEW_DECOR_LANDMARKS: { kind: LandmarkKind; x: number; y: number; scale: number; rotY?: number }[] = [
  { kind: 'mbs', x: 318, y: 640, scale: 2.5, rotY: 0.25 },
  { kind: 'flyer', x: 445, y: 520, scale: 2.0, rotY: -0.4 },
];

// Explicit non-occluding screen-space offsets [dx, dy] in px for each overview place tag
// so labels sit cleanly OUTSIDE the landmark silhouettes with thin leader lines!
const OVERVIEW_LABEL_OFFSETS: Record<string, [number, number]> = {
  mandai: [-12, -52],
  botanic: [-64, -22],
  gardens: [64, 8],
  sentosa: [-48, 38],
  jewel: [14, -56],
};

let landRings: PolyRing[] | null = null;
function insideLand(x: number, z: number, tf: MapTransform): boolean {
  landRings ??= parseSvgRings(SG_MAP.land, tf);
  let inside = false;
  for (const rg of landRings) if (pointInRing(x, z, rg)) inside = !inside;
  return inside;
}

/** 아파트 단지(낮고 넓게)와 도심 빌딩(높게)을 인스턴스 하나로 (1드로콜). */
function buildCity(blocks: [number, number, number][], towers: [number, number, number][]): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const total = blocks.length + towers.length;
  const m = new THREE.InstancedMesh(geo, buildingMat(0.085, true), total);
  m.castShadow = m.receiveShadow = true;
  m.frustumCulled = false;
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  const pal = [0xffffff, 0xf7f3ec, 0xffeedd, 0xf0f5f8, 0xf6cdb4, 0xffffff];
  const glass = [0xa9c3d1, 0xbfd0d8, 0x8fb0c2, 0xd9dedf];
  const h01 = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < total; i++) {
    const tw = i >= blocks.length;
    const [x, z] = tw ? towers[i - blocks.length] : blocks[i];
    const a = h01(i + 1), b = h01(i + 7.3), d = h01(i + 19.7);
    o.position.set(x, 0.17, z);
    // 같은 동네끼리는 같은 방향으로
    o.rotation.y = tw ? (a - 0.5) * 0.6 : Math.sin(x * 0.5) + Math.cos(z * 0.6) + (d > 0.5 ? Math.PI / 2 : 0);
    if (tw) o.scale.set(0.2 + a * 0.14, 0.75 + b * b * 1.35, 0.2 + d * 0.14);
    else o.scale.set(0.2 + a * 0.16, 0.12 + b * b * 0.4, 0.085 + d * 0.06);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    m.setColorAt(i, c.setHex(tw ? glass[Math.floor(a * 4)] : pal[Math.floor(d * 6)]));
  }
  return m;
}

/** 화물선·여객선 몇 척 + 물살 (1드로콜, 천천히 움직인다). */
function buildShips(tf: MapTransform): { mesh: THREE.InstancedMesh; tick: (t: number) => void } {
  const part = (g: THREE.BufferGeometry, hex: number) => {
    const n = normalizeForMerge(g);
    const c = new THREE.Color(hex), cnt = n.getAttribute('position').count, arr = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return n;
  };
  const box = (w: number, h: number, d: number, x: number, y: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, 0); return g; };
  const hull = new THREE.Shape();
  hull.moveTo(-0.5, -0.09); hull.lineTo(0.34, -0.09); hull.lineTo(0.54, 0); hull.lineTo(0.34, 0.09); hull.lineTo(-0.5, 0.09);
  const hg = new THREE.ExtrudeGeometry(hull, { depth: 0.1, bevelEnabled: false });
  hg.rotateX(-Math.PI / 2);
  const wake = new THREE.Shape();
  wake.moveTo(-0.5, 0.05); wake.lineTo(-1.7, 0.24); wake.lineTo(-1.35, 0); wake.lineTo(-1.7, -0.24); wake.lineTo(-0.5, -0.05);
  const wg = new THREE.ShapeGeometry(wake);
  wg.rotateX(-Math.PI / 2);
  wg.translate(0, 0.012, 0);
  const geo = mergeGeometries([
    part(hg, 0x9c4438), part(box(0.72, 0.035, 0.17, -0.06, 0.115), 0xf1efe8), part(box(0.12, 0.17, 0.15, -0.36, 0.2), 0xfafafa),
    part(box(0.16, 0.09, 0.15, -0.13, 0.175), 0x3d7ea6), part(box(0.16, 0.07, 0.15, 0.05, 0.165), 0xd98b3f), part(box(0.14, 0.09, 0.13, 0.22, 0.175), 0x5b9c7a),
    part(wg, 0xe4f6f8),
  ], false);
  const spots: [number, number, number, number][] = [ // 지도 x, y, 방향(rad), 크기
    [-900, 1250, 0.12, 0.9], [-300, 1390, 0.05, 1.15], [420, 1290, 3.2, 0.95], [980, 1080, 0.3, 1.1], [1500, 900, 3.4, 1],
    [1950, 640, 0.42, 0.85], [760, 1430, 0.15, 0.8], [1720, 1240, 3.35, 1.2], [-1500, 1330, 3.1, 1], [2250, 1000, 0.35, 1], [250, 1480, 3.2, 0.7],
  ];
  const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length);
  m.frustumCulled = false;
  const o = new THREE.Object3D();
  const tick = (t: number) => {
    spots.forEach(([mx, my, dir, s], i) => {
      const [x, z] = toWorldXZ(mx, my, tf);
      const go = Math.sin(t * 0.02 + i * 1.7) * 0.9; // 아주 천천히 앞뒤로(되돌아가는 구간은 눈에 안 띄는 속도)
      o.position.set(x + Math.cos(dir) * go, -0.42, z - Math.sin(dir) * go);
      o.rotation.y = dir;
      o.scale.setScalar(s * 0.62);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  };
  tick(0);
  return { mesh: m, tick };
}

export function buildSgOverviewScene(quality: QualityTier): BuiltScene {
  const root = new THREE.Group();
  const tf = makeTransform(SG_MAP.viewBox, 48);
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const pulseRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  const anchors: LabelAnchor[] = [];
  const placePositions: Record<string, THREE.Vector3> = {};

  // 1. Sky Dome + Vibrant Tropical Ocean
  root.add(createSkyDome(220));
  const sea = createSeaPlane(320, -0.42, { land: SG_MAP.land, tf, span: 72 });
  root.add(sea.mesh);

  // 2. Sculpted Two-Tone Singapore Island Diorama Plinth (coastal turquoise shallows + warm sandstone base + cream top)
  // 위쪽 가장자리에 걸린 고리 = 말레이시아 조호르. 싱가포르가 도드라지게 옅은 색으로만
  const topEdge = (SG_MAP.viewBox[1] - tf.cy) * tf.scale + 0.05;
  const isJohor = (rg: PolyRing) => rg.minY <= topEdge;
  const isSg = (rg: PolyRing) => !isJohor(rg);
  const baseSkirtGeo = buildExtrudedLayer(SG_MAP.land, tf, 0.42, -0.36, 0.004);
  if (baseSkirtGeo) {
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0xdccaa8,
      roughness: 0.88,
      metalness: 0.02,
    });
    root.add(new THREE.Mesh(baseSkirtGeo, skirtMat));
  }

  for (const [filter, color] of [[isSg, 0x93b56a], [isJohor, 0xa9b48c]] as const) {
    const g = buildExtrudedLayer(SG_MAP.land, tf, 0.14, 0.04, 0.004, filter);
    if (!g) continue;
    const m = new THREE.Mesh(g, groundMat(color, 0.14, 0.09));
    m.receiveShadow = true;
    root.add(m);
  }

  // 3. 자연보호구역·공원
  const greenGeo = buildExtrudedLayer(SG_MAP.green, tf, 0.12, 0.13, 0.004);
  if (greenGeo) {
    const greenMesh = new THREE.Mesh(greenGeo, groundMat(0x5b8f41, 0.24, 0.16));
    greenMesh.receiveShadow = true;
    root.add(greenMesh);
  }

  // 4. Changi Airport Apron
  const apGeo = buildExtrudedLayer(SG_MAP.airport, tf, 0.07, 0.17, 0.004);
  if (apGeo) {
    const apMat = new THREE.MeshStandardMaterial({ color: 0xe3dccb, roughness: 0.88 });
    root.add(new THREE.Mesh(apGeo, apMat));
  }

  // 5. Sparkling Reservoirs & Inland Water
  const waterGeo = buildExtrudedLayer(SG_MAP.water, tf, 0.05, 0.19, 0.002);
  if (waterGeo) {
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x2b8fb0,
      roughness: 0.08,
      metalness: 0,
    });
    root.add(new THREE.Mesh(waterGeo, waterMat));
  }

  // 6. Expressways
  const roadGeo = buildLineRibbon(SG_MAP.roads, tf, 0.085, 0.245);
  if (roadGeo) {
    const roadMat = new THREE.MeshLambertMaterial({ color: 0xf0d08a, side: THREE.DoubleSide });
    root.add(new THREE.Mesh(roadGeo, roadMat));
  }

  // 7. MRT Lines (1 draw call)
  const mrtMesh = buildMergedColoredRibbons(
    SG_MAP.mrt.map(m => ({ d: m.d, color: m.c, halfWidth: 0.045 })),
    tf,
    0.265,
  );
  if (mrtMesh) root.add(mrtMesh);

  // 8. Place Landmarks & Interactive Pedestals
  const avoidTrees: [number, number, number][] = [];
  const PLACE_COLORS: Record<string, number> = {
    gardens: 0xe05895,
    mandai: 0x34a85a,
    sentosa: 0xf08538,
    botanic: 0x4eb848,
    jewel: 0x2697de,
  };

  PLACES.forEach((place, idx) => {
    const rawPt = SG_MAP.places[place.id as keyof typeof SG_MAP.places];
    if (!rawPt) return;
    const [wx, wz] = toWorldXZ(rawPt[0], rawPt[1], tf);
    const basePos = new THREE.Vector3(wx, 0.22, wz);
    placePositions[place.id] = basePos.clone();
    avoidTrees.push([wx, wz, 2.2]);

    const colHex = PLACE_COLORS[place.id] ?? 0xe0457b;
    const ring = createPulseRing(2.3, colHex, 0.31);
    ring.mesh.position.set(wx, 0.31, wz);
    root.add(ring.mesh);
    pulseRings.push({ mesh: ring.mesh, mat: ring.mat, phase: idx * 1.1 });

    // Generous invisible tap cylinder
    const hitGeo = new THREE.CylinderGeometry(3.4, 3.4, 6.2, 12);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(wx, 3.1, wz);
    hitMesh.userData.placeId = place.id;
    root.add(hitMesh);
    pickables.push(hitMesh);

    const specs = OVERVIEW_LANDMARKS[place.id] ?? [];
    for (const sp of specs) {
      const lm = createOptimizedLandmark(sp.kind, true);
      lm.group.position.set(wx + sp.dx, 0.24, wz + sp.dz);
      lm.group.scale.setScalar(sp.scale);
      if (sp.rotY) lm.group.rotation.y = sp.rotY;
      tagPickable(lm.group, 'placeId', place.id);
      root.add(lm.group);
      ownedLandmarks.push(lm);
      pickables.push(lm.group);
    }

    anchors.push({
      id: place.id,
      text: place.name,
      shortText: place.short,
      emoji: place.emoji,
      pos: new THREE.Vector3(wx, 4.6, wz),
      pinBase: new THREE.Vector3(wx, 2.2, wz),
      screenOffset: OVERVIEW_LABEL_OFFSETS[place.id] ?? [0, -36],
    });
  });

  // 9. Iconic Marina Bay Skyline Neighbours (MBS, Flyer, Merlion)
  for (const dec of OVERVIEW_DECOR_LANDMARKS) {
    const [wx, wz] = toWorldXZ(dec.x, dec.y, tf);
    avoidTrees.push([wx, wz, 2.8]);
    const lm = createOptimizedLandmark(dec.kind, true);
    lm.group.position.set(wx, 0.24, wz);
    lm.group.scale.setScalar(dec.scale);
    if (dec.rotY) lm.group.rotation.y = dec.rotY;
    tagPickable(lm.group, 'placeId', 'gardens');
    root.add(lm.group);
    ownedLandmarks.push(lm);
    pickables.push(lm.group);
  }

  // 10. 숲과 도시 — 섬이 빈 판으로 보이지 않게
  const dens = quality === 'high' ? 1.3 : quality === 'med' ? 1 : 0.5;
  const treePts = [
    ...sampleTreePositions(SG_MAP.green, tf, Math.round(520 * dens), 2026, avoidTrees, { exclude: [SG_MAP.water], ringFilter: isSg }),
    ...sampleTreePositions(SG_MAP.land, tf, Math.round(130 * dens), 77, avoidTrees, { exclude: [SG_MAP.water, SG_MAP.airport], ringFilter: isJohor }),
  ];
  if (treePts.length > 0) root.add(buildInstancedTrees(treePts, 0.2, 0.62));

  const [cbdX, cbdZ] = toWorldXZ(250, 640, tf);
  const cityPts = sampleTreePositions(SG_MAP.land, tf, Math.round(900 * dens), 4242, avoidTrees, {
    exclude: [SG_MAP.green, SG_MAP.water, SG_MAP.airport], ringFilter: isSg, minDist: 0.42,
  });
  const cbdPts: [number, number, number][] = [];
  for (let i = 0; i < 46; i++) {
    const a = i * 2.39996, rr = 0.34 * Math.sqrt(i);
    cbdPts.push([cbdX - 1.5 + Math.cos(a) * rr * 0.72, cbdZ - 0.4 + Math.sin(a) * rr, 1]);
  }
  root.add(buildCity(cityPts, cbdPts.filter(([x, z]) => insideLand(x, z, tf) && !avoidTrees.some(([ax, az, ar]) => (x - ax) ** 2 + (z - az) ** 2 < (ar * 0.8) ** 2))));

  // 11. 싱가포르 해협의 배
  const ships = buildShips(tf);
  root.add(ships.mesh);

  return {
    root,
    mode: 'overview',
    boundsRadius: 21.5,
    defaultCam: {
      azimuth: 0.1,
      polar: 0.74,
      distMult: 0.81,
      target: new THREE.Vector3(1.7, 0.4, 0.9),
    },
    placePositions,
    anchors,
    pickables,
    tick: (elapsed: number) => {
      sea.tick(elapsed);
      ships.tick(elapsed);
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      for (const r of pulseRings) {
        const s = 0.88 + 0.24 * ((Math.sin(elapsed * 2.1 + r.phase) + 1) * 0.5);
        r.mesh.scale.setScalar(s);
        r.mat.opacity = 0.55 - (s - 0.88) * 1.2;
      }
    },
    dispose: () => {
      sea.dispose();
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

// ============================================================================
// 2. PLACE FRONT-VIEW SCENES (OSM-BACKED + HERO FRONT FRAMING + GLOW AURAS)
// ============================================================================

interface ZoneLandmarkSpec {
  kind: LandmarkKind;
  scale: number;
  dx?: number;
  dz?: number;
  rotY?: number;
}

const PLACE_ZONE_LANDMARKS: Record<string, Record<string, ZoneLandmarkSpec[]>> = {
  gardens: {
    flowerDome: [{ kind: 'flowerDome', scale: 4.8, rotY: 0.35 }],
    cloudForest: [{ kind: 'cloudForest', scale: 5.0, rotY: -0.25 }],
    grove: [{ kind: 'supertrees', scale: 5.4 }],
    observatory: [{ kind: 'observatory', scale: 4.6 }],
    skyway: [{ kind: 'skyway', scale: 4.2, rotY: 0.55 }],
    floralFantasy: [{ kind: 'orchid', scale: 3.6 }],
    children: [{ kind: 'childrenGarden', scale: 3.6 }],
    meadow: [{ kind: 'treeCluster', scale: 3.0 }],
  },
  mandai: {
    zoo: [{ kind: 'zooGate', scale: 5.2, rotY: 0.2 }],
    birdParadise: [{ kind: 'birdAviary', scale: 5.2, rotY: -0.2 }],
    nightSafari: [{ kind: 'nightSafari', scale: 4.8 }],
    riverWonders: [{ kind: 'riverBoat', scale: 4.6, rotY: 0.4 }],
    rwaWest: [{ kind: 'rainforest', scale: 4.8 }],
    rwaEast: [{ kind: 'treeCluster', scale: 4.3, rotY: 0.8 }],
    boardwalk: [{ kind: 'treeCluster', scale: 2.5 }],
  },
  sentosa: {
    uss: [{ kind: 'ussGlobe', scale: 5.6 }],
    oceanarium: [{ kind: 'oceanarium', scale: 4.9, rotY: 0.25 }],
    adventureCove: [{ kind: 'childrenGarden', scale: 4.5, rotY: -0.4 }],
    skylineLuge: [{ kind: 'luge', scale: 4.6, rotY: 0.3 }],
    cableCar: [{ kind: 'cableCar', scale: 4.7, rotY: -0.35 }],
    sensoryscape: [{ kind: 'orchid', scale: 3.6 }],
    palawanBeach: [{ kind: 'sentosaBeach', scale: 4.6, rotY: 0.15 }],
    silosoTanjong: [{ kind: 'sentosaBeach', scale: 4.5, rotY: -0.45 }],
  },
  botanic: {
    nationalOrchidGarden: [{ kind: 'orchid', scale: 5.4 }],
    swanLake: [{ kind: 'bandstand', scale: 4.5, rotY: 0.2 }],
    symphonyLake: [{ kind: 'bandstand', scale: 4.2, rotY: -0.5 }],
    jacobBallas: [{ kind: 'childrenGarden', scale: 4.5 }],
    evolutionGarden: [{ kind: 'treeCluster', scale: 4.2 }],
    rainForest: [{ kind: 'rainforest', scale: 5.2 }],
  },
};

// Per-place hero front-view camera tuning (low 22-27° elevation looking across landmarks!)
const PLACE_CAM_TUNING: Record<
  string,
  { azimuth: number; polar: number; distMult: number; targetY: number }
> = {
  gardens: { azimuth: 0.22, polar: 1.06, distMult: 0.72, targetY: 1.5 },
  mandai: { azimuth: 0.14, polar: 1.0, distMult: 0.82, targetY: 1.2 },
  sentosa: { azimuth: 0.1, polar: 1.0, distMult: 0.72, targetY: 1.2 },
  botanic: { azimuth: 0.2, polar: 1.03, distMult: 0.7, targetY: 1.2 },
};

// Optional per-zone screen-space offsets [dx, dy] so hero buildings (domes, USS globe, Supertrees) stay 100% uncovered!
const ZONE_SCREEN_OFFSETS: Record<string, Record<string, [number, number]>> = {
  gardens: {
    flowerDome: [-14, -28],
    cloudForest: [18, -26],
    grove: [40, 10],
    skyway: [-24, 2],
    observatory: [-26, -18],
  },
  sentosa: {
    uss: [14, -26],
    sensoryscape: [26, 8],
    silosoTanjong: [-22, 22],
    palawanBeach: [26, -6],
  },
};

function zoneCenterWorld(zone: Zone, tf: MapTransform): [number, number] {
  if (zone.label) return toWorldXZ(zone.label.x, zone.label.y, tf);
  const s = zone.shape;
  if (!s) return [0, 0];
  if (s.kind === 'ellipse' || s.kind === 'circle') return toWorldXZ(s.cx, s.cy, tf);
  const nums = (s.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  let x = 0, y = 0, n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    x += nums[i];
    y += nums[i + 1];
    n++;
  }
  return n ? toWorldXZ(x / n, y / n, tf) : [0, 0];
}

/** Custom lightweight 1-draw-call pavilion for special zones (Mandai Indoor / Wings of Time / Xmas). */
function createCustomPavilion(kind: 'indoor' | 'fireworks' | 'xmas', scale: number): {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  origHex: number;
} {
  const parts: THREE.BufferGeometry[] = [];
  let origHex = 0x67b8d8;
  if (kind === 'indoor') {
    origHex = 0x5ab2d8;
    const base = new THREE.CylinderGeometry(0.45, 0.52, 0.25, 8);
    base.translate(0, 0.125, 0);
    const dome = new THREE.SphereGeometry(0.42, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
    dome.translate(0, 0.24, 0);
    parts.push(base, dome);
  } else if (kind === 'fireworks') {
    origHex = 0xf2a649;
    const stage = new THREE.CylinderGeometry(0.48, 0.56, 0.16, 12);
    stage.translate(0, 0.08, 0);
    const arch = new THREE.TorusGeometry(0.36, 0.06, 6, 16, Math.PI);
    arch.translate(0, 0.18, 0);
    const star = new THREE.OctahedronGeometry(0.16, 0);
    star.translate(0, 0.68, 0);
    parts.push(stage, arch, star);
  } else {
    origHex = 0xd64545;
    const c1 = new THREE.ConeGeometry(0.4, 0.45, 7);
    c1.translate(0, 0.26, 0);
    const c2 = new THREE.ConeGeometry(0.3, 0.4, 7);
    c2.translate(0, 0.52, 0);
    const c3 = new THREE.ConeGeometry(0.18, 0.32, 7);
    c3.translate(0, 0.76, 0);
    const star = new THREE.OctahedronGeometry(0.1, 0);
    star.translate(0, 0.96, 0);
    parts.push(c1, c2, c3, star);
  }

  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  merged.scale(scale, scale, scale);

  const mat = new THREE.MeshStandardMaterial({
    color: origHex,
    roughness: 0.5,
    metalness: 0.08,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  return { mesh, mat, origHex };
}

function applyZoneAccessVisuals(zv: ZoneVisual, access: Access, ticketColor: string, isSelected: boolean) {
  zv.access = access;
  const col = new THREE.Color(ticketColor);
  const freeCol = new THREE.Color(0x47bd5e);
  const outCol = new THREE.Color(0xb6b2aa);

  // 건물 재질은 그대로 두고, 바닥 테두리·빛 원판·가장자리 빛으로만 알린다. 빛기둥은 고른 한 곳만.
  const inOrFree = access !== 'out';
  const zoneCol = access === 'in' ? col : access === 'free' ? freeCol : outCol;
  zv.targetY = zv.baseY + (isSelected ? 0.06 : 0);
  if (zv.slabMat) {
    zv.slabMat.color.copy(zoneCol);
    zv.slabMat.emissive.copy(zoneCol);
    zv.slabMat.emissiveIntensity = access === 'in' ? 0.14 : 0;
    zv.slabMat.opacity = access === 'in' ? (isSelected ? 0.34 : 0.2) : access === 'free' ? 0.14 : zv.zone.evening ? 0.04 : 0.16;
  }
  if (zv.borderMat) {
    zv.borderMat.color.copy(zoneCol);
    zv.borderMat.emissive.copy(zoneCol);
    zv.borderMat.emissiveIntensity = access === 'in' ? 0.7 : access === 'free' ? 0.15 : 0;
    zv.borderMat.opacity = access === 'in' ? 1 : access === 'free' ? 0.75 : 0.35;
  }
  const grow = isSelected ? 1.08 : 1;
  for (const lm of zv.landmarks) {
    lm.setState(access === 'in' ? 'on' : access === 'free' ? 'free' : 'off', access === 'in' ? ticketColor : undefined, isSelected ? 1 : 0.85);
    lm.group.scale.setScalar(zv.baseScale * grow);
  }
  for (const cm of zv.customMeshes) {
    cm.mat.color.setHex(cm.origHex);
    if (!inOrFree) {
      const l = cm.mat.color.r * 0.2126 + cm.mat.color.g * 0.7152 + cm.mat.color.b * 0.0722;
      cm.mat.color.lerp(new THREE.Color(l, l, l), 0.8).multiplyScalar(0.75);
    }
    cm.mat.emissive.copy(col);
    cm.mat.emissiveIntensity = access === 'in' ? 0.12 : 0;
    cm.mesh.scale.setScalar(grow);
  }
  if (zv.beaconRing && zv.beaconMat) {
    zv.beaconRing.visible = access === 'in' || isSelected;
    zv.beaconMat.color.set(isSelected ? 0xffd15c : ticketColor);
    zv.beaconMat.opacity = isSelected ? 1 : 0.92;
  }
  if (zv.glowBeam && zv.glowBeamMat) {
    zv.glowBeam.visible = isSelected;
    zv.glowBeamMat.color.set(access === 'in' ? ticketColor : 0xffd56b);
    zv.glowBeamMat.opacity = 0.5;
  }
}

/** 내륙 장소용: 지평선까지 이어지는 풀밭 + 지도 가장자리를 가리는 숲 띠. */
function addInlandGround(root: THREE.Group, halfW: number, halfH: number, y: number, trees: number) {
  const geo = new THREE.CircleGeometry(200, 48);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, groundMat(0x86ab64, 0.2, 0.05));
  m.position.y = y;
  m.receiveShadow = true;
  root.add(m);
  const pts: [number, number, number][] = [];
  const h01 = (n: number) => { const v = Math.sin(n * 91.7) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < trees; i++) {
    // 테두리를 따라 고르게, 바깥쪽으로 갈수록 성글게
    const t = (i + h01(i)) / trees * 4;
    const side = Math.floor(t) % 4, f = (t % 1) * 2 - 1;
    const out = Math.pow(h01(i + 0.5), 3) * 26 - 0.4;
    const x = side === 0 ? f * (halfW + out) : side === 1 ? halfW + out : side === 2 ? -f * (halfW + out) : -halfW - out;
    const z = side === 0 ? -halfH - out : side === 1 ? f * (halfH + out) : side === 2 ? halfH + out : -f * (halfH + out);
    if (z > halfH + 4) continue; // 카메라 앞은 비운다
    pts.push([x, z, 1.0 + h01(i + 3.1) * 0.7]);
  }
  root.add(buildInstancedTrees(pts, y, 1.15));
}

/** 가든스 뒤로 보이는 마리나 도심 스카이라인(1드로콜). */
function buildSkyline(halfW: number, halfH: number): THREE.InstancedMesh {
  const h01 = (n: number) => { const v = Math.sin(n * 57.31) * 43758.5453; return v - Math.floor(v); };
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const N = 190;
  const m = new THREE.InstancedMesh(geo, buildingMat(0.42, true), N);
  m.frustumCulled = false;
  const o = new THREE.Object3D(), c = new THREE.Color();
  const sky = new THREE.Color(HORIZON_HEX);
  const pal = [0x9fbccb, 0xc4d3da, 0x86a9bc, 0xe8e6df, 0xd9dcdb, 0xb4c6cc];
  for (let i = 0; i < N; i++) {
    const a = h01(i + 1), b = h01(i + 5.5), d = h01(i + 11.2);
    const x = -halfW - 14 + a * (halfW * 2 + 30);
    const z = -halfH - 3 - b * 24;
    // 왼쪽(래플스 플레이스)이 가장 높고 오른쪽(칼랑·카통)으로 갈수록 낮다
    const core = Math.exp(-(((x + halfW * 0.75) / (halfW * 0.62)) ** 2));
    const w = 0.9 + d * 0.9;
    const haze = Math.min(1, b * 1.1);
    o.position.set(x, -0.05, z);
    o.rotation.y = (d - 0.5) * 0.5;
    o.scale.set(w, 0.9 + d * 1.3 + core * (2.5 + 6.5 * h01(i + 3.3)), 0.9 + h01(i + 8) * 0.8);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
    m.setColorAt(i, c.setHex(pal[Math.floor(h01(i + 21) * 6)]).lerp(sky, haze * 0.55));
  }
  return m;
}

function buildOsmPlaceScene(venue: Venue, quality: QualityTier): BuiltScene {
  const real = venue.real!;
  const root = new THREE.Group();
  const tf = makeTransform(venue.viewBox, 38);
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const zoneVisuals: ZoneVisual[] = [];
  const anchors: LabelAnchor[] = [];

  // 1. Sky Dome + Vibrant Tropical Ocean
  root.add(createSkyDome(220));
  const sea = createSeaPlane(320, -0.45, real.sea && real.layers.land ? { land: real.layers.land, tf, span: 60 } : undefined);
  if (real.sea) root.add(sea.mesh);

  const [, , vw, vh] = venue.viewBox;
  const worldW = vw * tf.scale;
  const worldH = vh * tf.scale;

  if (!real.sea) {
    const g = new THREE.PlaneGeometry(worldW, worldH);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, groundMat(0x8fb06a, 0.16));
    m.position.y = 0.06;
    m.receiveShadow = true;
    root.add(m);
    addInlandGround(root, worldW / 2, worldH / 2, 0, (quality === 'low' ? 0.4 : 1) * (venue.id === 'gardens' ? 130 : 420));
    if (venue.id === 'gardens') root.add(buildSkyline(worldW / 2, worldH / 2));
  } else if (real.layers.land) {
    // Coastal turquoise shallows + warm sandstone skirt + sunlit cream landmass (Gardens, Sentosa)
    const skirtGeo = buildExtrudedLayer(real.layers.land, tf, 0.36, -0.38, 0.002);
    if (skirtGeo) {
      const skirtMat = new THREE.MeshStandardMaterial({ color: 0xdccaa8, roughness: 0.88 });
      root.add(new THREE.Mesh(skirtGeo, skirtMat));
    }

    const landGeo = buildExtrudedLayer(real.layers.land, tf, 0.14, -0.04, 0.002);
    if (landGeo) {
      const landMat = groundMat(0xb9bd94, 0.12);
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.receiveShadow = true;
      root.add(landMesh);
    }
  }

  // 2. Real OSM Layers (lush warm tropical palette)
  const addLayer = (d: string | undefined, color: number, h: number, y: number, roughness = 0.84) => {
    const geo = buildExtrudedLayer(d, tf, h, y, 0.001);
    if (!geo) return;
    const mat = roughness > 0.5 ? groundMat(color, 0.2, 0.13, roughness) : new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    if (h > 0.25) m.castShadow = true;
    root.add(m);
  };

  addLayer(real.layers.grass, 0x8fb566, 0.04, 0.08, 0.86);
  addLayer(real.layers.wood, 0x68954f, 0.06, 0.09, 0.86);
  addLayer(real.layers.parking, 0xc9c6bd, 0.02, 0.09, 0.9);
  addLayer(real.layers.water, 0x2f93ad, 0.03, 0.1, 0.1);
  addLayer(real.layers.bridge, 0xe4dfd3, 0.08, 0.11, 0.82);
  addLayer(real.layers.pier, 0xc9ac84, 0.07, 0.1, 0.82);
  const blocks = buildBuildingBlocks(real.layers.building, tf, 0.11, 0.28, venue.id === 'botanic' ? 0.8 : 1.5);
  if (blocks) {
    const m = new THREE.Mesh(blocks, buildingMat(0.2));
    m.castShadow = m.receiveShadow = true;
    root.add(m);
  }

  const roadParts: { d: string; color: string; halfWidth: number }[] = [];
  if (real.lines.river) roadParts.push({ d: real.lines.river, color: '#2f93ad', halfWidth: 0.14 });
  if (real.lines.major) roadParts.push({ d: real.lines.major, color: '#8d9299', halfWidth: 0.2 });
  if (real.lines.minor) roadParts.push({ d: real.lines.minor, color: '#a3a6aa', halfWidth: 0.13 });
  if (real.lines.service) roadParts.push({ d: real.lines.service, color: '#b9b6ae', halfWidth: 0.08 });
  if (real.lines.path) roadParts.push({ d: real.lines.path, color: '#e6d9bb', halfWidth: 0.055 });
  const roadsMesh = buildMergedColoredRibbons(roadParts, tf, 0.155);
  if (roadsMesh) root.add(roadsMesh);

  // 3. Zones: 3D highlight slabs + borders + spotlight aura beams + bold landmarks
  const avoidTrees: [number, number, number][] = [];
  const lmSpecsForVenue = PLACE_ZONE_LANDMARKS[venue.id] ?? {};
  const mapZones = venue.zones.filter(z => z.shape && !z.offMap);

  // Track tight bounding box around actual zones so camera frames the attractions tightly (fixes Sentosa!)
  let minZX = Infinity, maxZX = -Infinity, minZZ = Infinity, maxZZ = -Infinity;

  for (const zone of mapZones) {
    const [wx, wz] = zoneCenterWorld(zone, tf);
    avoidTrees.push([wx, wz, lmSpecsForVenue[zone.id] ? 2.6 : 1.2]);
    if (wx < minZX) minZX = wx;
    if (wx > maxZX) maxZX = wx;
    if (wz < minZZ) minZZ = wz;
    if (wz > maxZZ) maxZZ = wz;

    const { slab, border } = buildZoneGeometry(zone.shape!, tf, zone.under ? 0.1 : 0.22, 0.15);
    let slabMesh: THREE.Mesh | undefined;
    let slabMat: THREE.MeshStandardMaterial | undefined;
    if (slab) {
      slabMat = new THREE.MeshStandardMaterial({
        color: 0xb6b2aa,
        roughness: 0.52,
        metalness: 0.05,
        transparent: true,
        opacity: 0.45,
      });
      slabMesh = new THREE.Mesh(slab, slabMat);
      slabMesh.position.y = zone.under ? 0.12 : 0.16;
      slabMesh.receiveShadow = true;
      slabMesh.userData.zoneId = zone.id;
      root.add(slabMesh);
      pickables.push(slabMesh);
    }

    let borderMesh: THREE.Mesh | undefined;
    let borderMat: THREE.MeshStandardMaterial | undefined;
    if (border) {
      borderMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.35,
        transparent: true,
        opacity: 0.85,
      });
      borderMesh = new THREE.Mesh(border, borderMat);
      borderMesh.position.y = zone.under ? 0.13 : 0.17;
      root.add(borderMesh);
    }

    // Pulsing ground energy ring + luminous vertical spotlight aura beam
    const beacon = createPulseRing(Math.max(2.55, (lmSpecsForVenue[zone.id]?.[0]?.scale ?? 0) * 0.8), 0x2f6fd0, 0.35);
    beacon.mesh.position.set(wx, 0.46, wz);
    beacon.mesh.visible = false;
    root.add(beacon.mesh);

    const beam = createGlowBeam(2.35, 5.4, 0x2f6fd0);
    beam.mesh.position.set(wx, 0.22, wz);
    beam.mesh.visible = false;
    root.add(beam.mesh);

    const zLandmarks: OptimizedLandmark[] = [];
    const customMeshes: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; origHex: number }[] = [];
    const specs = lmSpecsForVenue[zone.id] ?? [];
    let baseScale = 3.6;

    for (const sp of specs) {
      baseScale = sp.scale;
      const lm = createOptimizedLandmark(sp.kind, true);
      lm.group.position.set(wx + (sp.dx ?? 0), 0.26, wz + (sp.dz ?? 0));
      lm.group.scale.setScalar(sp.scale);
      if (sp.rotY) lm.group.rotation.y = sp.rotY;
      tagPickable(lm.group, 'zoneId', zone.id);
      root.add(lm.group);
      ownedLandmarks.push(lm);
      zLandmarks.push(lm);
      pickables.push(lm.group);
    }

    if (venue.id === 'mandai' && zone.id === 'indoor') {
      const p = createCustomPavilion('indoor', 3.4);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    } else if (venue.id === 'sentosa' && zone.id === 'wingsOfTime') {
      const p = createCustomPavilion('fireworks', 2.4);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    } else if (venue.id === 'gardens' && zone.id === 'xmas') {
      const p = createCustomPavilion('xmas', 2.4);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    }

    // Float label cleanly ABOVE the landmark top, with pinBase pointing to the landmark!
    const topY = specs.length > 0 ? baseScale * 1.15 + 1.35 : 2.6;
    const pinY = specs.length > 0 ? baseScale * 0.65 + 0.4 : 1.1;
    const anchorPos = new THREE.Vector3(wx, topY, wz);
    const pinBase = new THREE.Vector3(wx, pinY, wz);

    zoneVisuals.push({
      zone,
      slabMesh,
      slabMat,
      borderMesh,
      borderMat,
      beaconRing: beacon.mesh,
      beaconMat: beacon.mat,
      glowBeam: beam.mesh,
      glowBeamMat: beam.mat,
      landmarks: zLandmarks,
      customMeshes,
      baseY: zone.under ? 0.12 : 0.16,
      targetY: zone.under ? 0.12 : 0.16,
      currentY: zone.under ? 0.12 : 0.16,
      baseScale,
      anchorPos,
      access: 'out',
    });

    anchors.push({
      id: zone.id,
      text: zone.name,
      shortText: zone.short.replace('\n', ' '),
      emoji: zone.emoji,
      pos: anchorPos,
      pinBase,
      screenOffset: ZONE_SCREEN_OFFSETS[venue.id]?.[zone.id],
      access: 'out',
      evening: zone.evening,
      minor: zone.minorLabel,
    });
  }

  // 4. Context backdrop landmarks for Gardens by the Bay (Marina Bay Sands + Flyer!)
  if (venue.id === 'gardens') {
    const mbs = createOptimizedLandmark('mbs', true);
    mbs.group.position.set(-14.2, 0.18, -6.2);
    mbs.group.scale.setScalar(6.4);
    mbs.group.rotation.y = 0.55;
    root.add(mbs.group);
    ownedLandmarks.push(mbs);

    const flyer = createOptimizedLandmark('flyer', true);
    flyer.group.position.set(-9.5, 0.18, -16.2);
    flyer.group.scale.setScalar(5.4);
    flyer.group.rotation.y = -0.3;
    root.add(flyer.group);
    ownedLandmarks.push(flyer);
  }

  // 5. 나무 — 숲은 빽빽하게, 잔디밭은 듬성듬성
  const treeCount = quality === 'high' ? 620 : quality === 'med' ? 460 : 200;
  const exclude = [real.layers.water, real.layers.building, real.layers.parking];
  const seed = venue.id.length * 97 + 17;
  const treePts = [
    ...sampleTreePositions(real.layers.wood, tf, Math.round(treeCount * 0.7), seed, avoidTrees, { exclude }),
    ...sampleTreePositions(real.layers.grass, tf, Math.round(treeCount * 0.4), seed + 1, avoidTrees, { exclude }),
  ];
  if (treePts.length > 0) root.add(buildInstancedTrees(treePts, 0.12, 1.0));

  // Compute tight zone-centered framing so no place looks tiny in a sea of empty margin!
  const hasZoneBounds = Number.isFinite(minZX) && Number.isFinite(maxZX);
  const centerX = hasZoneBounds ? (minZX + maxZX) * 0.5 : 0;
  const centerZ = hasZoneBounds ? (minZZ + maxZZ) * 0.5 : 0;
  const zoneRadius = hasZoneBounds
    ? Math.hypot((maxZX - minZX) * 0.5, (maxZZ - minZZ) * 0.5) + 4.8
    : Math.max(worldW, worldH) * 0.48;
  const boundsRadius = Math.min(Math.max(worldW, worldH) * 0.5, Math.max(12.5, zoneRadius));

  const cam = PLACE_CAM_TUNING[venue.id] ?? { azimuth: 0.15, polar: 1.12, distMult: 0.82, targetY: 1.2 };

  return {
    root,
    mode: 'place',
    placeId: venue.id,
    boundsRadius,
    defaultCam: {
      azimuth: cam.azimuth,
      polar: cam.polar,
      distMult: cam.distMult,
      target: new THREE.Vector3(centerX, cam.targetY, centerZ - 1.2),
    },
    anchors,
    pickables,
    applyTicket: (ticket: Ticket, selectedId: string | null) => {
      for (let i = 0; i < zoneVisuals.length; i++) {
        const zv = zoneVisuals[i];
        const a = accessOf(zv.zone, ticket);
        applyZoneAccessVisuals(zv, a, ticket.color, selectedId === zv.zone.id);
        anchors[i].access = a;
      }
    },
    tick: (elapsed: number, dt: number) => {
      sea.tick(elapsed);
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      const lerpK = Math.min(1, dt * 8.5);
      for (const zv of zoneVisuals) {
        if (Math.abs(zv.currentY - zv.targetY) > 0.002) {
          zv.currentY += (zv.targetY - zv.currentY) * lerpK;
          if (zv.slabMesh) zv.slabMesh.position.y = zv.currentY;
          if (zv.borderMesh) zv.borderMesh.position.y = zv.currentY + 0.015;
        }
        if (zv.beaconRing && zv.beaconRing.visible) {
          const pulse = 0.92 + 0.18 * Math.sin(elapsed * 2.8);
          zv.beaconRing.scale.setScalar(pulse);
        }
        if (zv.glowBeam && zv.glowBeam.visible) {
          const bp = 0.94 + 0.08 * Math.sin(elapsed * 2.4 + zv.anchorPos.x);
          zv.glowBeam.scale.set(bp, 1.0, bp);
        }
      }
    },
    dispose: () => {
      sea.dispose();
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

// ============================================================================
// 3. JEWEL CHANGI AIRPORT — ICONIC TOROIDAL GLASS-DIAGRID DOME + RAIN VORTEX!
// ============================================================================

const JEWEL_SX = 1.12, JEWEL_SZ = 0.92;
/** 주얼 지붕 단면: 가운데가 움푹한 납작한 유리 돔. t 0(가운데 구멍) → 1(바깥 처마). */
function jewelProfile(t: number): [number, number] {
  const r = 1.9 + 12.3 * t;
  const inner = Math.min(1, t / 0.4);
  const y = t < 0.4
    ? 6.3 + 3.0 * Math.sin(inner * Math.PI * 0.5)
    : 0.5 + 8.8 * Math.pow(Math.max(0, 1 - Math.pow((t - 0.4) / 0.6, 2.3)), 0.62);
  return [r, y];
}

/** 삼각 격자 철골(1드로콜). */
function buildJewelDiagridMesh(): THREE.Mesh {
  const N = 40, M = 11;
  const node = (k: number, i: number) => {
    const [rad, y] = jewelProfile(k / M);
    const a = ((i + (k % 2) * 0.5) / N) * Math.PI * 2;
    return new THREE.Vector3(Math.cos(a) * rad * JEWEL_SX, y, Math.sin(a) * rad * JEWEL_SZ);
  };
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), d = new THREE.Vector3(), mt = new THREE.Matrix4();
  const bar = (a: THREE.Vector3, b: THREE.Vector3, w: number) => {
    d.subVectors(b, a);
    const len = d.length();
    const g = new THREE.CylinderGeometry(w, w, len, 4, 1, true);
    q.setFromUnitVectors(up, d.normalize());
    mt.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(mt);
    parts.push(normalizeForMerge(g));
  };
  for (let k = 0; k < M; k++) for (let i = 0; i < N; i++) {
    const a = node(k, i);
    const o = k % 2;
    bar(a, node(k + 1, i + o), 0.036);
    bar(a, node(k + 1, i + o - 1), 0.036);
    if (k > 0) bar(a, node(k, i + 1), 0.024);
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  return new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: 0xf6f8fa, roughness: 0.42, metalness: 0.1 }));
}

/** 비스듬히 볼수록 진해지는 유리(투과 렌더 없이). */
function fresnelGlassMat(color: number, opacity: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.06, metalness: 0, transparent: true, opacity, depthWrite: false, envMapIntensity: 1.6 });
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>',
      `float fz = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.4);
       diffuseColor.a = mix(diffuseColor.a, 0.72, fz);`);
  };
  mat.customProgramCacheKey = () => 'fzglass';
  return mat;
}

/** 물기둥: 위에서 좁아지며 쏟아지는 흰 물줄기(1드로콜). */
function buildRainVortex(): { mesh: THREE.Mesh; tick: (t: number) => void } {
  const pts: THREE.Vector2[] = [];
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    pts.push(new THREE.Vector2(0.62 + 1.35 * Math.pow(t, 3.2) + 0.25 * Math.pow(1 - t, 4), 0.5 + 6.1 * t));
  }
  const geo = new THREE.LatheGeometry(pts, 40);
  const u = { uTime: { value: 0 }, uWave: { value: getWaveTexture() } };
  const mat = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime; uniform sampler2D uWave; varying vec2 vUv;
      void main() {
        float n = texture2D(uWave, vec2(vUv.x * 5.0, vUv.y * 0.5 + uTime * 0.34)).z;
        float m = texture2D(uWave, vec2(vUv.x * 11.0, vUv.y * 0.9 + uTime * 0.6)).z;
        float s = smoothstep(0.36, 0.7, n * 0.6 + m * 0.4);
        gl_FragColor = vec4(mix(vec3(0.55, 0.8, 0.9), vec3(1.0), s), 0.32 + 0.6 * s);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return { mesh, tick: t => { u.uTime.value = t; } };
}

/** 주기된 비행기(1드로콜). */
function buildPlanes(spots: [number, number, number, number][]): THREE.InstancedMesh {
  const col = (g: THREE.BufferGeometry, hex: number) => {
    const n = normalizeForMerge(g), c = new THREE.Color(hex), k = n.getAttribute('position').count, a = new Float32Array(k * 3);
    for (let i = 0; i < k; i++) a.set([c.r, c.g, c.b], i * 3);
    n.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return n;
  };
  const body = new THREE.CapsuleGeometry(0.3, 4.2, 6, 14); body.rotateZ(Math.PI / 2); body.translate(0, 0.62, 0);
  const wing = new THREE.Shape(); wing.moveTo(0.7, 0); wing.lineTo(-0.9, 2.5); wing.lineTo(-1.3, 2.5); wing.lineTo(-0.5, 0); wing.lineTo(-1.3, -2.5); wing.lineTo(-0.9, -2.5);
  const wg = new THREE.ExtrudeGeometry(wing, { depth: 0.07, bevelEnabled: false }); wg.rotateX(-Math.PI / 2); wg.translate(0.1, 0.5, 0);
  const tail = new THREE.Shape(); tail.moveTo(-1.6, 0.7); tail.lineTo(-2.5, 1.75); tail.lineTo(-2.85, 1.75); tail.lineTo(-2.45, 0.7);
  const tg = new THREE.ExtrudeGeometry(tail, { depth: 0.07, bevelEnabled: false }); tg.translate(0, 0, -0.035);
  const st = new THREE.BoxGeometry(0.4, 0.05, 1.7); st.translate(-2.3, 0.75, 0);
  const parts = [col(body, 0xfbfbf9), col(wg, 0xd9dee2), col(tg, 0x1f3f7a), col(st, 0xd9dee2)];
  for (const z of [0.85, -0.85]) { const e = new THREE.CylinderGeometry(0.17, 0.14, 0.6, 12); e.rotateZ(Math.PI / 2); e.translate(0.25, 0.36, z); parts.push(col(e, 0x9aa5ae)); }
  const m = new THREE.InstancedMesh(mergeGeometries(parts, false), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 }), spots.length);
  m.castShadow = true;
  m.frustumCulled = false;
  const o = new THREE.Object3D();
  spots.forEach(([x, z, ry, sc], i) => { o.position.set(x, -0.1, z); o.rotation.y = ry; o.scale.setScalar(sc); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  return m;
}

function buildJewelDioramaScene(venue: Venue, quality: QualityTier): BuiltScene {
  const root = new THREE.Group();
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const zoneVisuals: ZoneVisual[] = [];
  const anchors: LabelAnchor[] = [];

  // 1. 하늘 + 공항 땅(풀밭 → 주기장 → 도로)
  root.add(createSkyDome(220));
  addInlandGround(root, 34, 30, -0.3, quality === 'low' ? 90 : 220);
  const flat = (geo: THREE.BufferGeometry, color: number, y: number, amp = 0.08) => {
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, groundMat(color, amp, 0.1));
    m.position.y = y;
    m.receiveShadow = true;
    root.add(m);
  };
  flat(new THREE.PlaneGeometry(120, 17).translate(0, 25, 0), 0xb3b5b2, -0.22);   // 뒤쪽 주기장
  flat(new THREE.PlaneGeometry(120, 2.2).translate(0, 38, 0), 0x6f757b, -0.2);     // 활주로
  flat(new THREE.PlaneGeometry(120, 0.16).translate(0, 38, 0), 0xf5f5f0, -0.17, 0);
  flat(new THREE.RingGeometry(1.14, 1.27, 64).scale(15.2, 14, 1), 0x83888d, -0.2);  // 순환 도로
  const stripes = new THREE.RingGeometry(1.2, 1.208, 64).scale(15.2, 14, 1);
  flat(stripes, 0xf5f5f0, -0.17, 0);

  // 터미널 건물(낮고 긴 지붕)
  const termParts: THREE.BufferGeometry[] = [];
  for (const [x, z, w, d, h] of [[-27, -14, 20, 5, 2.4], [27, -15, 18, 5, 2.4], [-29, -8.5, 9, 6, 1.7], [28, -9.5, 8, 5, 1.7]]) {
    const b = new THREE.BoxGeometry(w, h, d); b.translate(x, h / 2 - 0.25, z); termParts.push(normalizeForMerge(b));
    const rf = new THREE.BoxGeometry(w + 0.8, 0.22, d + 0.8); rf.translate(x, h - 0.1, z); termParts.push(normalizeForMerge(rf));
  }
  const termGeo = mergeGeometries(termParts, false);
  termGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(termGeo.getAttribute('position').count * 3).fill(0.93), 3));
  const term = new THREE.Mesh(termGeo, buildingMat(0.7));
  term.castShadow = term.receiveShadow = true;
  root.add(term);
  root.add(buildPlanes([[-26, -21, -1.35, 0.95], [-18, -21.5, -1.5, 0.95], [-9, -22, -1.6, 1.05], [19, -22, -1.6, 0.95], [27, -21.5, -1.7, 0.95], [4, -37.5, 0, 1.1]]));

  // 바닥 대리석과 층층 숲
  const deckGeo = new THREE.CylinderGeometry(14.5, 14.7, 0.5, 64);
  deckGeo.scale(JEWEL_SX, 1, JEWEL_SZ);
  const deck = new THREE.Mesh(deckGeo, new THREE.MeshStandardMaterial({ color: 0xe9e2d4, roughness: 0.5 }));
  deck.position.y = 0.05;
  deck.receiveShadow = true;
  root.add(deck);

  const terraceLevels = [
    { rOut: 12.9, rIn: 5.4, y: 0.3, h: 0.5 },
    { rOut: 12.6, rIn: 7.2, y: 0.8, h: 1.1 },
    { rOut: 12.1, rIn: 8.8, y: 1.9, h: 1.2 },
    { rOut: 11.3, rIn: 9.9, y: 3.1, h: 1.2 },
  ];
  // 앞은 낮고 뒤로 갈수록 높아지는 그릇 — 정면에서 물기둥이 보인다
  const lift = (y: number, z: number) => {
    const k = Math.min(1, Math.max(0, (7 - z) / 13));
    return 0.3 + (y - 0.3) * (0.16 + 0.84 * k * k * (3 - 2 * k));
  };
  /** (x,z) 자리의 층 윗면 높이 */
  const floorAt = (x: number, z: number) => {
    const rad = Math.hypot(x / 1.06, z / 0.88);
    let y = 0.3;
    for (const tl of terraceLevels) if (rad >= tl.rIn && rad <= tl.rOut) y = tl.y + tl.h;
    return lift(y, z);
  };
  const terraceParts: THREE.BufferGeometry[] = [];
  for (const tl of terraceLevels) {
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, tl.rOut * 1.06, tl.rOut * 0.88, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, tl.rIn * 1.06, tl.rIn * 0.88, 0, Math.PI * 2, true, 0);
    shape.holes.push(hole);
    const eg = new THREE.ExtrudeGeometry(shape, { depth: tl.h, bevelEnabled: false, curveSegments: 40 });
    eg.rotateX(-Math.PI / 2);
    eg.translate(0, tl.y, 0);
    const ep = eg.getAttribute('position');
    for (let i = 0; i < ep.count; i++) ep.setY(i, lift(ep.getY(i), ep.getZ(i)));
    const g = normalizeForMerge(eg);
    const nr = g.getAttribute('normal'), cnt = nr.count, c = new Float32Array(cnt * 3);
    const top = new THREE.Color(0x5d9a48), wall = new THREE.Color(0xcfc6b2);
    for (let i = 0; i < cnt; i++) { const k = nr.getY(i) > 0.5 ? top : wall; c.set([k.r, k.g, k.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    terraceParts.push(g);
  }
  const terraceMerged = mergeGeometries(terraceParts, false);
  for (const g of terraceParts) g.dispose();
  const terraceMesh = new THREE.Mesh(terraceMerged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  terraceMesh.receiveShadow = true;
  terraceMesh.castShadow = true;
  root.add(terraceMesh);
  const palmPts: [number, number, number, number][] = [];
  const palmN = quality === 'low' ? 90 : 230;
  for (let i = 0; i < palmN; i++) {
    const lv = terraceLevels[i % 4], nx = terraceLevels[(i % 4) + 1];
    const f = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);
    const rad = lv.rIn + 0.35 + f * ((nx ? nx.rIn : lv.rOut) - lv.rIn - 0.7);
    const a = i * 2.39996;
    const px = Math.cos(a) * rad * 1.06, pz = Math.sin(a) * rad * 0.88;
    palmPts.push([px, pz, 0.6 + f * 0.7, lift(lv.y + lv.h, pz)]);
  }
  root.add(buildInstancedTrees(palmPts, 0, 1.15));

  const tower = createOptimizedLandmark('controlTower', true);
  tower.group.position.set(15.5, -0.2, -17);
  tower.group.scale.setScalar(10);
  root.add(tower.group);
  ownedLandmarks.push(tower);

  // 유리 돔 + 삼각 격자 골조 + 물기둥
  const prof: THREE.Vector2[] = [];
  for (let k = 0; k <= 28; k++) { const [rad, y] = jewelProfile(k / 28); prof.push(new THREE.Vector2(rad, y)); }
  const shellGeo = new THREE.LatheGeometry(prof, 72);
  shellGeo.scale(JEWEL_SX, 1, JEWEL_SZ);
  const shell = new THREE.Mesh(shellGeo, fresnelGlassMat(0xb4dcee, 0.2));
  shell.renderOrder = 5;
  root.add(shell);
  root.add(buildJewelDiagridMesh());
  const vortex = buildRainVortex();
  root.add(vortex.mesh);

  // Helper to create a clickable, DRAMATICALLY glowable 3D zone module inside Jewel
  const addJewelZone = (
    zoneId: string,
    pos: [number, number, number],
    buildMesh: () => { geo: THREE.BufferGeometry; origHex: number; padR: number; labelYOff: number; screenOff?: [number, number] },
  ) => {
    const zone = venue.zones.find(z => z.id === zoneId);
    if (!zone) return;
    const { geo, origHex, padR, labelYOff, screenOff } = buildMesh();
    if (zoneId !== 'rainVortex' && zoneId !== 'canopyBridge') pos = [pos[0], floorAt(pos[0], pos[2]) + 0.12, pos[2]];

    const mat = new THREE.MeshStandardMaterial({
      color: origHex,
      roughness: 0.38,
      metalness: 0.1,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = true;
    mesh.userData.zoneId = zone.id;
    root.add(mesh);
    pickables.push(mesh);

    const slabGeo = new THREE.CylinderGeometry(padR, padR * 1.06, 0.22, 24);
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0xb6b2aa,
      roughness: 0.5,
      transparent: true,
      opacity: 0.55,
    });
    const slabMesh = new THREE.Mesh(slabGeo, slabMat);
    slabMesh.position.set(pos[0], pos[1] - 0.12, pos[2]);
    slabMesh.userData.zoneId = zone.id;
    root.add(slabMesh);
    pickables.push(slabMesh);

    const borderGeo = new THREE.RingGeometry(padR * 0.9, padR * 1.14, 24);
    borderGeo.rotateX(-Math.PI / 2);
    const borderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      transparent: true,
      opacity: 0.9,
    });
    const borderMesh = new THREE.Mesh(borderGeo, borderMat);
    borderMesh.position.set(pos[0], pos[1] + 0.02, pos[2]);
    root.add(borderMesh);

    const beacon = createPulseRing(padR * 1.32, 0x2f6fd0, pos[1] + 0.04);
    beacon.mesh.position.set(pos[0], pos[1] + 0.04, pos[2]);
    beacon.mesh.visible = false;
    root.add(beacon.mesh);

    const beam = createGlowBeam(padR * 0.95, 4.4, 0x2f6fd0);
    beam.mesh.position.set(pos[0], pos[1] - 0.05, pos[2]);
    beam.mesh.visible = false;
    root.add(beam.mesh);

    const anchorPos = new THREE.Vector3(pos[0], pos[1] + labelYOff, pos[2]);
    const pinBase = new THREE.Vector3(pos[0], pos[1] + 0.7, pos[2]);

    zoneVisuals.push({
      zone,
      slabMesh,
      slabMat,
      borderMesh,
      borderMat,
      beaconRing: beacon.mesh,
      beaconMat: beacon.mat,
      glowBeam: beam.mesh,
      glowBeamMat: beam.mat,
      landmarks: [],
      customMeshes: [{ mesh, mat, origHex }],
      baseY: pos[1] - 0.12,
      targetY: pos[1] - 0.12,
      currentY: pos[1] - 0.12,
      baseScale: 1,
      anchorPos,
      access: 'out',
    });

    anchors.push({
      id: zone.id,
      text: zone.name,
      shortText: zone.short,
      emoji: zone.emoji,
      pos: anchorPos,
      pinBase,
      screenOffset: screenOff,
      access: 'out',
    });
  };

  // 1. HSBC RAIN VORTEX — dramatic glowing 40m turquoise-white cascading waterfall in exact center!
  addJewelZone('rainVortex', [0, 0.32, 0], () => {
    const core = new THREE.CylinderGeometry(2.3, 2.5, 0.3, 32);
    core.translate(0, 0.2, 0);
    const flare = new THREE.TorusGeometry(1.95, 0.12, 8, 40);
    flare.rotateX(Math.PI / 2);
    flare.translate(0, 5.98, 0);
    const pool = new THREE.CylinderGeometry(3.3, 3.4, 0.25, 24);
    pool.translate(0, 0.12, 0);
    const g = mergeGeometries([normalizeForMerge(core), normalizeForMerge(flare), normalizeForMerge(pool)], false);
    return { geo: g, origHex: 0x8fcfe0, padR: 3.3, labelYOff: 4.0, screenOff: [-82, 8] };
  });

  // 2. Shiseido Forest Valley (L1-L4 terraced indoor rainforest)
  addJewelZone('forestValley', [-5.8, 1.1, 5.6], () => {
    const t1 = new THREE.CylinderGeometry(2.2, 2.6, 0.75, 12);
    t1.translate(0, 0.38, 0);
    const t2 = new THREE.CylinderGeometry(1.5, 1.9, 0.7, 12);
    t2.translate(0, 1.05, 0);
    const g = mergeGeometries([normalizeForMerge(t1), normalizeForMerge(t2)], false);
    return { geo: g, origHex: 0x5a9b4c, padR: 2.6, labelYOff: 2.0, screenOff: [-34, 30] };
  });

  // 3. Canopy Park (L5 front garden deck + sculptural Discovery Slides)
  addJewelZone('canopyPark', [0.6, 5.6, 8.0], () => {
    const deckP = new THREE.CylinderGeometry(2.3, 2.4, 0.45, 16);
    deckP.translate(0, 0.22, 0);
    const slide = new THREE.TorusGeometry(1.1, 0.28, 8, 16, Math.PI * 1.15);
    slide.translate(0, 0.85, 0);
    const g = mergeGeometries([normalizeForMerge(deckP), normalizeForMerge(slide)], false);
    return { geo: g, origHex: 0xd8a48c, padR: 2.5, labelYOff: 1.6, screenOff: [16, 42] };
  });

  // 4. Mastercard Canopy Bridge (L5 sweeping suspended glass bridge across front of Rain Vortex)
  addJewelZone('canopyBridge', [0, 3.3, 3.1], () => {
    const span = new THREE.BoxGeometry(7.8, 0.32, 1.2);
    span.translate(0, 0.16, 0);
    const rail1 = new THREE.BoxGeometry(7.8, 0.48, 0.08);
    rail1.translate(0, 0.52, 0.56);
    const rail2 = new THREE.BoxGeometry(7.8, 0.48, 0.08);
    rail2.translate(0, 0.52, -0.56);
    const g = mergeGeometries([normalizeForMerge(span), normalizeForMerge(rail1), normalizeForMerge(rail2)], false);
    return { geo: g, origHex: 0xa9d3e2, padR: 2.1, labelYOff: 1.9, screenOff: [10, -40] };
  });

  // 5. Hedge Maze (L5 west green labyrinth)
  addJewelZone('hedgeMaze', [-8.0, 5.6, -0.3], () => {
    const b1 = new THREE.BoxGeometry(3.2, 0.95, 2.5);
    b1.translate(0, 0.48, 0);
    const towerM = new THREE.CylinderGeometry(0.62, 0.72, 1.65, 8);
    towerM.translate(0, 0.82, 0);
    const g = mergeGeometries([normalizeForMerge(b1), normalizeForMerge(towerM)], false);
    return { geo: g, origHex: 0x4d8f47, padR: 2.3, labelYOff: 2.2, screenOff: [-34, -10] };
  });

  // 6. Mirror Maze (L5 east prismatic crystal pavilion)
  addJewelZone('mirrorMaze', [8.0, 5.6, -0.3], () => {
    const prism = new THREE.CylinderGeometry(1.75, 1.9, 1.55, 6);
    prism.translate(0, 0.78, 0);
    return { geo: normalizeForMerge(prism), origHex: 0xb9b2dc, padR: 2.3, labelYOff: 2.2, screenOff: [34, -10] };
  });

  // 7. Walking Net (L5 north-west sky net)
  addJewelZone('walkingNet', [-5.4, 6.2, -5.8], () => {
    const net = new THREE.BoxGeometry(3.8, 0.36, 1.7);
    net.rotateY(0.42);
    net.translate(0, 0.22, 0);
    return { geo: normalizeForMerge(net), origHex: 0xd9b073, padR: 2.2, labelYOff: 1.9, screenOff: [-28, -28] };
  });

  // 8. Bouncing Net (L5 north-east trampoline dome net)
  addJewelZone('bouncingNet', [5.4, 6.2, -5.8], () => {
    const dome = new THREE.SphereGeometry(1.9, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    dome.scale(1.1, 0.78, 1.0);
    return { geo: normalizeForMerge(dome), origHex: 0xd48a72, padR: 2.3, labelYOff: 2.1, screenOff: [28, -28] };
  });

  // 9. Changi Experience Studio (L4 front-right aviation pavilion)
  addJewelZone('ces', [7.8, 2.2, 6.0], () => {
    const hall = new THREE.BoxGeometry(3.6, 1.25, 2.4);
    hall.rotateY(-0.35);
    hall.translate(0, 0.62, 0);
    const wing = new THREE.BoxGeometry(2.9, 0.16, 0.7);
    wing.rotateY(-0.35);
    wing.translate(0, 1.55, 0);
    const g = mergeGeometries([normalizeForMerge(hall), normalizeForMerge(wing)], false);
    return { geo: g, origHex: 0x6f97bd, padR: 2.4, labelYOff: 2.2, screenOff: [28, 18] };
  });

  return {
    root,
    mode: 'place',
    placeId: venue.id,
    boundsRadius: 16.4,
    defaultCam: {
      azimuth: 0.1,
      polar: 1.02, // ~28° dramatic architectural hero angle showing glass doughnut + Rain Vortex + L5!
      distMult: 0.86,
      target: new THREE.Vector3(0, 3.0, -0.6),
    },
    anchors,
    pickables,
    applyTicket: (ticket: Ticket, selectedId: string | null) => {
      for (let i = 0; i < zoneVisuals.length; i++) {
        const zv = zoneVisuals[i];
        const a = accessOf(zv.zone, ticket);
        applyZoneAccessVisuals(zv, a, ticket.color, selectedId === zv.zone.id);
        anchors[i].access = a;
      }
    },
    tick: (elapsed: number, dt: number) => {
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      vortex.tick(elapsed);
      const lerpK = Math.min(1, dt * 8.5);
      for (const zv of zoneVisuals) {
        if (Math.abs(zv.currentY - zv.targetY) > 0.002) {
          zv.currentY += (zv.targetY - zv.currentY) * lerpK;
          if (zv.slabMesh) zv.slabMesh.position.y = zv.currentY;
          if (zv.borderMesh) zv.borderMesh.position.y = zv.currentY + 0.12;
        }
        if (zv.beaconRing && zv.beaconRing.visible) {
          zv.beaconRing.scale.setScalar(0.92 + 0.16 * Math.sin(elapsed * 2.8));
        }
        if (zv.glowBeam && zv.glowBeam.visible) {
          const bp = 0.94 + 0.08 * Math.sin(elapsed * 2.4 + zv.anchorPos.x);
          zv.glowBeam.scale.set(bp, 1.0, bp);
        }
      }
    },
    dispose: () => {
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

export function buildPlaceScene(venue: Venue, quality: QualityTier): BuiltScene {
  if (!venue.real || venue.id === 'jewel') {
    return buildJewelDioramaScene(venue, quality);
  }
  return buildOsmPlaceScene(venue, quality);
}
