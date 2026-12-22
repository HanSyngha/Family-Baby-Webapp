// Draw-call optimizer for landmarks3d.ts models.
// Merges ALL opaque meshes of a Landmark into 1 BufferGeometry (1 draw call) and ALL transparent
// meshes into 1 BufferGeometry (1 draw call), with pre-baked 'on/free' and 'off' (greyscale)
// vertex-color attributes.
// Result: EVERY landmark costs strictly 1-2 draw calls (never 20-50), keeping entire scenes < 60 draw calls!

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeLandmark, type Landmark, type LandmarkKind } from '../landmarks3d';

import { buildMBS, buildSupertrees, buildFlowerDome, buildCloudForest, buildFlyer, buildSkyway, buildObservatory } from '../heroGardens';
import { buildZooGate, buildBirdAviary, buildNightSafari, buildRiverBoat, buildRainforest, buildTreeCluster, buildBandstand, buildOrchid } from '../heroNature';
import { buildUssGlobe, buildOceanarium, buildSentosaBeach, buildCableCar, buildLuge, buildChildrenGarden, buildJewel, buildControlTower, buildMerlion } from '../heroCity';

const MODELS: Record<LandmarkKind, () => Landmark> = {
  mbs: buildMBS,
  supertrees: buildSupertrees,
  flowerDome: buildFlowerDome,
  cloudForest: buildCloudForest,
  flyer: buildFlyer,
  skyway: buildSkyway,
  observatory: buildObservatory,
  zooGate: buildZooGate,
  birdAviary: buildBirdAviary,
  nightSafari: buildNightSafari,
  riverBoat: buildRiverBoat,
  rainforest: buildRainforest,
  treeCluster: buildTreeCluster,
  bandstand: buildBandstand,
  orchid: buildOrchid,
  ussGlobe: buildUssGlobe,
  oceanarium: buildOceanarium,
  sentosaBeach: buildSentosaBeach,
  cableCar: buildCableCar,
  luge: buildLuge,
  childrenGarden: buildChildrenGarden,
  jewel: buildJewel,
  controlTower: buildControlTower,
  merlion: buildMerlion,
};

export type HighlightState = 'on' | 'off';

export interface OptimizedLandmark {
  group: THREE.Group;
  kind: LandmarkKind;
  tick?: (t: number) => void;
  setState: (state: HighlightState, color?: THREE.ColorRepresentation, strength?: number) => void;
  dispose: () => void;
}

const GLASS_OPACITY = 0.34;
const _tmpColor = new THREE.Color();
const _glowColor = new THREE.Color();

/** 둥근 면은 매끈하게, 꺾인 각이 큰 모서리는 살린다(three의 toCreasedNormals와 같은 결과, 문자열 키가 없어 빠르다). */
function creaseNormals(g: THREE.BufferGeometry, angle: number) {
  const p = g.getAttribute('position').array as Float32Array;
  const nV = p.length / 3, nF = nV / 3, cosA = Math.cos(angle);
  const fn = new Float32Array(nF * 3);
  for (let f = 0; f < nF; f++) {
    const i = f * 9;
    const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
    const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const l = Math.hypot(x, y, z) || 1;
    fn[f * 3] = x / l; fn[f * 3 + 1] = y / l; fn[f * 3 + 2] = z / l;
  }
  // 같은 자리 꼭짓점끼리 이어 둔다
  const head = new Map<number, number>();
  const next = new Int32Array(nV).fill(-1);
  const keys = new Int32Array(nV);
  for (let v = 0; v < nV; v++) {
    const k = (Math.round(p[v * 3] * 2e4) * 73856093) ^ (Math.round(p[v * 3 + 1] * 2e4) * 19349663) ^ (Math.round(p[v * 3 + 2] * 2e4) * 83492791);
    keys[v] = k;
    next[v] = head.get(k) ?? -1;
    head.set(k, v);
  }
  const out = new Float32Array(nV * 3);
  for (let v = 0; v < nV; v++) {
    const f = ((v / 3) | 0) * 3;
    const nx = fn[f], ny = fn[f + 1], nz = fn[f + 2];
    let x = 0, y = 0, z = 0;
    for (let o = head.get(keys[v])!; o >= 0; o = next[o]) {
      const h = ((o / 3) | 0) * 3;
      if (fn[h] * nx + fn[h + 1] * ny + fn[h + 2] * nz > cosA) { x += fn[h]; y += fn[h + 1]; z += fn[h + 2]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    out[v * 3] = x / l; out[v * 3 + 1] = y / l; out[v * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

function bakeVertexColors(
  srcGeo: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  baseHex: number,
  emissiveHex: number,
  emissiveIntensity: number,
  roughness: number,
  metalness: number,
): { geo: THREE.BufferGeometry; origColors: Float32Array; offColors: Float32Array } {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g.applyMatrix4(worldMatrix);
  creaseNormals(g, 0.6);

  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') {
      g.deleteAttribute(name);
    }
  }

  const pos = g.getAttribute('position');
  const count = pos.count;
  const origColors = new Float32Array(count * 3);
  const offColors = new Float32Array(count * 3);

  _tmpColor.setHex(baseHex);
  if (emissiveIntensity > 0.01 && emissiveHex !== 0) {
    const em = new THREE.Color(emissiveHex);
    _tmpColor.r = Math.min(1, _tmpColor.r + em.r * emissiveIntensity * 0.55);
    _tmpColor.g = Math.min(1, _tmpColor.g + em.g * emissiveIntensity * 0.55);
    _tmpColor.b = Math.min(1, _tmpColor.b + em.b * emissiveIntensity * 0.55);
  }
  // 어두운 색도 배경 숲보다 밝게 — 폰에서 검은 덩어리로 뭉치지 않게 바닥값을 둔다
  const lum0 = _tmpColor.r * 0.2126 + _tmpColor.g * 0.7152 + _tmpColor.b * 0.0722;
  if (lum0 < 0.16) {
    const k = Math.min(3.2, (0.075 + lum0 * 0.53) / Math.max(lum0, 0.004));
    _tmpColor.multiplyScalar(k).addScalar(0.012);
  }
  const r = _tmpColor.r;
  const gr = _tmpColor.g;
  const b = _tmpColor.b;

  // 못 가는 곳: 빨간색으로 칠한다(2026-12-22 승하). 밝기 차이는 남겨 모양이 보이게
  const lum = r * 0.2126 + gr * 0.7152 + b * 0.0722;
  const shade = Math.min(1, 0.32 + Math.sqrt(lum) * 0.75);
  const or = 0.82 * shade;
  const og = 0.07 * shade + lum * 0.1;
  const ob = 0.055 * shade + lum * 0.09;
  const nor = g.getAttribute('normal');
  const rm = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const idx = i * 3;
    // 가짜 AO: 옆면은 땅 가까이에서, 아랫면은 전체를 어둡게
    const ny = nor.getY(i);
    const side = 1 - Math.max(0, ny);
    const low = 1 - Math.min(1, Math.max(0, pos.getY(i)) / 0.3);
    const ao = (1 - 0.18 * low * low * side) * (ny < -0.2 ? 0.8 : 1);
    origColors[idx] = r * ao;
    origColors[idx + 1] = gr * ao;
    origColors[idx + 2] = b * ao;
    offColors[idx] = or * ao;
    offColors[idx + 1] = og * ao;
    offColors[idx + 2] = ob * ao;
    rm[i * 2] = roughness;
    rm[i * 2 + 1] = metalness;
  }

  g.setAttribute('color', new THREE.BufferAttribute(origColors, 3));
  g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
  return { geo: g, origColors, offColors };
}

interface RimUniforms {
  uRim: { value: THREE.Color };
  uRimK: { value: number };
}

/** 합친 재질에 정점별 roughness·metalness를 되살리고, 가장자리에만 표 색 빛을 얹는다(드로콜 그대로). */
function patchMaterial(mat: THREE.MeshStandardMaterial, glass: boolean): RimUniforms {
  const u: RimUniforms = { uRim: { value: new THREE.Color(0xffffff) }, uRimK: { value: 0 } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRM;\nvarying vec2 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;\nuniform vec3 uRim;\nuniform float uRimK;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace(
        '#include <emissivemap_fragment>',
        `float rimF = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.6);
         totalEmissiveRadiance += uRim * rimF * uRimK;
         ${glass ? 'diffuseColor.a = mix(diffuseColor.a, min(1.0, diffuseColor.a + 0.5), rimF);' : ''}`,
      );
  };
  mat.customProgramCacheKey = () => (glass ? 'lm-glass' : 'lm-solid');
  return u;
}

function concatFloat32(arrays: Float32Array[]): Float32Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

let sharedShadowGeo: THREE.PlaneGeometry | null = null;
let sharedShadowMat: THREE.MeshBasicMaterial | null = null;
let sharedBeamTex: THREE.CanvasTexture | null = null;

function createSoftShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(18, 32, 48, 0.38)');
  grad.addColorStop(0.55, 'rgba(18, 32, 48, 0.16)');
  grad.addColorStop(1, 'rgba(18, 32, 48, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Shared soft vertical-fade texture for luminous "included" spotlight auras (zero extra textures per zone). */
export function getGlowBeamTexture(): THREE.CanvasTexture {
  if (sharedBeamTex) return sharedBeamTex;
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 64, 0, 0);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  grad.addColorStop(0.12, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.34)');
  grad.addColorStop(0.82, 'rgba(255, 255, 255, 0.08)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 64);
  sharedBeamTex = new THREE.CanvasTexture(c);
  sharedBeamTex.needsUpdate = true;
  return sharedBeamTex;
}

function getContactShadowMesh(): THREE.Mesh {
  if (!sharedShadowGeo) {
    sharedShadowGeo = new THREE.PlaneGeometry(1.38, 1.38);
    sharedShadowGeo.rotateX(-Math.PI / 2);
  }
  if (!sharedShadowMat) {
    sharedShadowMat = new THREE.MeshBasicMaterial({
      map: createSoftShadowTexture(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
  }
  const m = new THREE.Mesh(sharedShadowGeo, sharedShadowMat);
  m.position.y = 0.012;
  m.renderOrder = 1;
  return m;
}

interface BakedPart { geo: THREE.BufferGeometry; orig: Float32Array; off: Float32Array }
/** 한 번 구운 모형은 기억해 둔다 — 장소와 항공뷰를 오갈 때 다시 만들지 않는다. */
const bakedCache = new Map<LandmarkKind, { solid: BakedPart | null; glass: BakedPart | null }>();

function bakeLandmark(kind: LandmarkKind) {
  const hit = bakedCache.get(kind);
  if (hit) return hit;
  const raw = MODELS[kind]();
  raw.updateMatrixWorld(true);
  const solid: ReturnType<typeof bakeVertexColors>[] = [];
  const glass: ReturnType<typeof bakeVertexColors>[] = [];
  raw.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const std = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.MeshStandardMaterial;
    if (!std) return;
    const isGlass = !!std.transparent && (std.opacity ?? 1) < 0.96;
    (isGlass ? glass : solid).push(bakeVertexColors(
      obj.geometry, obj.matrixWorld,
      std.color?.getHex() ?? 0xffffff, std.emissive?.getHex() ?? 0, std.emissiveIntensity ?? 0,
      std.roughness ?? 0.7, std.metalness ?? 0,
    ));
  });
  disposeLandmark(raw);
  const join = (list: typeof solid): BakedPart | null => {
    if (!list.length) return null;
    const geo = mergeGeometries(list.map(b => b.geo), false);
    for (const b of list) b.geo.dispose();
    return geo && { geo, orig: concatFloat32(list.map(b => b.origColors)), off: concatFloat32(list.map(b => b.offColors)) };
  };
  const out = { solid: join(solid), glass: join(glass) };
  bakedCache.set(kind, out);
  return out;
}

/** 모형 하나 = 불투명 1 + 유리 1, 최대 2드로콜. */
export function createOptimizedLandmark(kind: LandmarkKind, addShadowDisc = true): OptimizedLandmark {
  const baked = bakeLandmark(kind);
  const group = new THREE.Group();
  group.userData.kind = kind;
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  const addPart = (part: BakedPart | null, isGlass: boolean) => {
    if (!part) return null;
    // 같은 모형이 한 장면에 둘 있어도 색 상태가 섞이지 않게 속성만 나눠 쓴다
    const geo = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'aRM']) geo.setAttribute(k, part.geo.getAttribute(k));
    const orig = new THREE.BufferAttribute(part.orig, 3);
    const off = new THREE.BufferAttribute(part.off, 3);
    geo.setAttribute('color', orig);
    const mat = new THREE.MeshStandardMaterial(
      isGlass ? { vertexColors: true, transparent: true, opacity: GLASS_OPACITY, depthWrite: false } : { vertexColors: true },
    );
    const rim = patchMaterial(mat, isGlass);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = !isGlass;
    group.add(m);
    ownedGeos.push(geo);
    ownedMats.push(mat);
    return { m, mat, rim, orig, off };
  };
  const solid = addPart(baked.solid, false);
  const glass = addPart(baked.glass, true);

  if (addShadowDisc) {
    group.add(getContactShadowMesh());
  }

  let curState: HighlightState | null = null;
  let curColorHex = -1;
  let curStrength = -1;

  const setState = (state: HighlightState, color?: THREE.ColorRepresentation, strength = 1) => {
    const s = Math.max(0, Math.min(1, strength));
    if (color !== undefined) _glowColor.set(color);
    else _glowColor.setHex(0xe8833a);
    const hex = _glowColor.getHex();

    if (curState === state && curColorHex === hex && Math.abs(curStrength - s) < 0.02) return;
    curState = state;
    curColorHex = hex;
    curStrength = s;

    // 재질은 그대로 두고 가장자리 빛과 아주 약한 자체 발광으로만 알린다
    const on = state === 'on';
    for (const [p, glow] of [[solid, 0.05], [glass, 0.08]] as const) {
      if (!p) continue;
      p.m.geometry.setAttribute('color', state === 'off' ? p.off : p.orig);
      p.mat.emissive.copy(_glowColor);
      p.mat.emissiveIntensity = on ? glow * s : 0;
      if (p === glass) p.mat.opacity = state === 'off' ? 0.55 : GLASS_OPACITY;
      p.rim.uRim.value.copy(_glowColor);
      p.rim.uRimK.value = on ? 0.55 * s : 0;
    }
  };

  // Zero-draw-call subtle animation for hero landmarks
  const tick =
    kind === 'ussGlobe'
      ? (t: number) => {
          group.rotation.y = t * 0.45;
        }
      : undefined;

  const dispose = () => {
    for (const g of ownedGeos) g.dispose();
    for (const m of ownedMats) m.dispose();
  };

  return {
    group,
    kind,
    tick,
    setState,
    dispose,
  };
}
