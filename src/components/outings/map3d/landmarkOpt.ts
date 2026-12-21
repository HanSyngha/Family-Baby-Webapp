// Draw-call optimizer for landmarks3d.ts models.
// Merges ALL opaque meshes of a Landmark into 1 BufferGeometry (1 draw call) and ALL transparent
// meshes into 1 BufferGeometry (1 draw call), with pre-baked 'on/free' and 'off' (greyscale)
// vertex-color attributes.
// Result: EVERY landmark costs strictly 1-2 draw calls (never 20-50), keeping entire scenes < 60 draw calls!

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeLandmark, makeLandmark, type Landmark, type LandmarkKind } from '../landmarks3d';

export type HighlightState = 'on' | 'free' | 'off';

export interface OptimizedLandmark {
  group: THREE.Group;
  kind: LandmarkKind;
  tick?: (t: number) => void;
  setState: (state: HighlightState, color?: THREE.ColorRepresentation, strength?: number) => void;
  dispose: () => void;
}

const _tmpColor = new THREE.Color();
const _glowColor = new THREE.Color();

function bakeVertexColors(
  srcGeo: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  baseHex: number,
  emissiveHex: number,
  emissiveIntensity: number,
): { geo: THREE.BufferGeometry; origColors: Float32Array; offColors: Float32Array } {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g.applyMatrix4(worldMatrix);
  if (!g.getAttribute('normal')) g.computeVertexNormals();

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
  const r = _tmpColor.r;
  const gr = _tmpColor.g;
  const b = _tmpColor.b;

  // Desaturated cool frosted-mist greyscale for 'off' state (clearly recedes!)
  const lum = r * 0.299 + gr * 0.587 + b * 0.114;
  const gv = lum * 0.42 + 0.44;
  const or = gv * 0.93;
  const og = gv * 0.96;
  const ob = gv * 1.03;

  for (let i = 0; i < count; i++) {
    const idx = i * 3;
    origColors[idx] = r;
    origColors[idx + 1] = gr;
    origColors[idx + 2] = b;
    offColors[idx] = or;
    offColors[idx + 1] = og;
    offColors[idx + 2] = ob;
  }

  g.setAttribute('color', new THREE.BufferAttribute(origColors, 3));
  return { geo: g, origColors, offColors };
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

/** Build a strictly 1-2 draw-call version of any landmark from landmarks3d.ts. */
export function createOptimizedLandmark(kind: LandmarkKind, addShadowDisc = true): OptimizedLandmark {
  const raw: Landmark = makeLandmark(kind);
  raw.updateMatrixWorld(true);

  const opaqueGeos: THREE.BufferGeometry[] = [];
  const opaqueOrig: Float32Array[] = [];
  const opaqueOff: Float32Array[] = [];

  const transGeos: THREE.BufferGeometry[] = [];
  const transOrig: Float32Array[] = [];
  const transOff: Float32Array[] = [];

  raw.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!mat) return;

    const std = mat as THREE.MeshStandardMaterial;
    const baseHex = std.color ? std.color.getHex() : 0xffffff;
    const emHex = std.emissive ? std.emissive.getHex() : 0x000000;
    const emInt = std.emissiveIntensity ?? 0;
    const isTrans = !!std.transparent && (std.opacity ?? 1) < 0.96;

    const baked = bakeVertexColors(obj.geometry, obj.matrixWorld, baseHex, emHex, emInt);
    if (isTrans) {
      transGeos.push(baked.geo);
      transOrig.push(baked.origColors);
      transOff.push(baked.offColors);
    } else {
      opaqueGeos.push(baked.geo);
      opaqueOrig.push(baked.origColors);
      opaqueOff.push(baked.offColors);
    }
  });

  // Dispose raw unmerged landmark immediately — zero wasted GPU memory!
  disposeLandmark(raw);

  const group = new THREE.Group();
  group.userData.kind = kind;

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  let opaqueMesh: THREE.Mesh | null = null;
  let opaqueOrigAttr: THREE.BufferAttribute | null = null;
  let opaqueOffAttr: THREE.BufferAttribute | null = null;
  let opaqueMat: THREE.MeshStandardMaterial | null = null;

  if (opaqueGeos.length > 0) {
    const merged = mergeGeometries(opaqueGeos, false);
    for (const g of opaqueGeos) g.dispose();
    if (merged) {
      opaqueOrigAttr = new THREE.BufferAttribute(concatFloat32(opaqueOrig), 3);
      opaqueOffAttr = new THREE.BufferAttribute(concatFloat32(opaqueOff), 3);
      merged.setAttribute('color', opaqueOrigAttr);
      opaqueMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.7,
        metalness: 0.06,
        flatShading: true,
      });
      opaqueMesh = new THREE.Mesh(merged, opaqueMat);
      opaqueMesh.castShadow = true;
      opaqueMesh.receiveShadow = true;
      group.add(opaqueMesh);
      ownedGeos.push(merged);
      ownedMats.push(opaqueMat);
    }
  }

  let transMesh: THREE.Mesh | null = null;
  let transOrigAttr: THREE.BufferAttribute | null = null;
  let transOffAttr: THREE.BufferAttribute | null = null;
  let transMat: THREE.MeshStandardMaterial | null = null;

  if (transGeos.length > 0) {
    const merged = mergeGeometries(transGeos, false);
    for (const g of transGeos) g.dispose();
    if (merged) {
      transOrigAttr = new THREE.BufferAttribute(concatFloat32(transOrig), 3);
      transOffAttr = new THREE.BufferAttribute(concatFloat32(transOff), 3);
      merged.setAttribute('color', transOrigAttr);
      transMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.18,
        metalness: 0.14,
        transparent: true,
        opacity: 0.64,
        depthWrite: false,
      });
      transMesh = new THREE.Mesh(merged, transMat);
      group.add(transMesh);
      ownedGeos.push(merged);
      ownedMats.push(transMat);
    }
  }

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

    if (opaqueMesh && opaqueMat && opaqueOrigAttr && opaqueOffAttr) {
      if (state === 'free') {
        opaqueMesh.geometry.setAttribute('color', opaqueOrigAttr);
        opaqueMat.emissive.setHex(0x1e4d26);
        opaqueMat.emissiveIntensity = 0.06;
        opaqueMat.transparent = false;
        opaqueMat.opacity = 1;
      } else if (state === 'on') {
        opaqueMesh.geometry.setAttribute('color', opaqueOrigAttr);
        opaqueMat.emissive.copy(_glowColor);
        opaqueMat.emissiveIntensity = 0.64 * s;
        opaqueMat.transparent = false;
        opaqueMat.opacity = 1;
      } else {
        opaqueMesh.geometry.setAttribute('color', opaqueOffAttr);
        opaqueMat.emissive.setHex(0x000000);
        opaqueMat.emissiveIntensity = 0;
        // 안 되는 곳도 건물은 그대로 보이게(회색으로만) — 반투명이면 돔처럼 유리가 많은 건물은 사라져 보였다
        opaqueMat.transparent = false;
        opaqueMat.opacity = 1;
      }
      opaqueMat.needsUpdate = true;
    }

    if (transMesh && transMat && transOrigAttr && transOffAttr) {
      if (state === 'free') {
        transMesh.geometry.setAttribute('color', transOrigAttr);
        transMat.emissive.setHex(0x000000);
        transMat.emissiveIntensity = 0;
        transMat.opacity = 0.68;
      } else if (state === 'on') {
        transMesh.geometry.setAttribute('color', transOrigAttr);
        transMat.emissive.copy(_glowColor);
        transMat.emissiveIntensity = 0.72 * s;
        transMat.opacity = 0.88;
      } else {
        transMesh.geometry.setAttribute('color', transOffAttr);
        transMat.emissive.setHex(0x000000);
        transMat.emissiveIntensity = 0;
        transMat.opacity = 0.5;
      }
      transMat.needsUpdate = true;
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
