// 싱가폴 지도 3D — 대표 건물 로우폴리 모델(agy 작성, 2026-12-21). 크기: 높이 약 1, 바닥 y=0, 정면 +z.

import * as THREE from 'three';

export type LandmarkKind =
  | 'mbs'
  | 'supertrees'
  | 'flowerDome'
  | 'cloudForest'
  | 'flyer'
  | 'merlion'
  | 'jewel'
  | 'ussGlobe'
  | 'oceanarium'
  | 'sentosaBeach'
  | 'cableCar'
  | 'luge'
  | 'zooGate'
  | 'birdAviary'
  | 'nightSafari'
  | 'riverBoat'
  | 'rainforest'
  | 'bandstand'
  | 'orchid'
  | 'childrenGarden'
  | 'controlTower'
  | 'observatory'
  | 'skyway'
  | 'treeCluster';

export interface Landmark extends THREE.Group {
  userData: {
    kind: LandmarkKind;
    /** call every frame with elapsed seconds; animate rotating/moving parts. Must be cheap. */
    tick?: (t: number) => void;
  };
}

interface SavedMatState {
  color: number;
  emissive: number;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  alwaysGlow: boolean;
}

type StatefulMaterial = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;

// --- Shared palette (soft pastel-diorama / Monument Valley / Apple Maps 3D) ---
export const C = {
  ivory: 0xf4efe6,
  cream: 0xeae2d4,
  stone: 0xd6cdc0,
  warmGrey: 0xb7b0a5,
  slate: 0x6f7f90,
  darkSlate: 0x455362,
  steel: 0xaab7c4,
  white: 0xfaf8f5,
  glassBlue: 0x8fd4f2,
  glassTeal: 0x76ced4,
  water: 0x5abed8,
  waterDeep: 0x3b96b8,
  foam: 0xebf8ff,
  grass: 0x7cc06e,
  grassLight: 0x97d17e,
  leafMid: 0x5ba35a,
  leafDark: 0x3f7f48,
  supertreePink: 0xb84c8e,
  supertreeDark: 0x8c356d,
  supertreeGlow: 0xf48cc8,
  terracotta: 0xdf7b54,
  coral: 0xea6d62,
  wood: 0xb88456,
  woodDark: 0x8a5d3b,
  sand: 0xf2ddb0,
  gold: 0xf2c14e,
  lanternGlow: 0xffd066,
  nightGround: 0x263452,
  nightTree: 0x2f5357,
  orchidPink: 0xe673b8,
  orchidPurple: 0xa44296,
  flamingo: 0xff7da8,
  parrotRed: 0xe6534a,
  parrotYellow: 0xf6c945,
  parrotBlue: 0x3b99e8,
  tiger: 0xeb8834,
  charcoal: 0x2a2b30,
  giraffe: 0xebb955,
  elephant: 0x96a0aa,
  globeBlue: 0x327ec7,
  mantaBlue: 0x2f6d96,
} as const;

// --- Material helpers (always fresh per instance, stores original state) ---

function recordMat(mat: StatefulMaterial, alwaysGlow = false): StatefulMaterial {
  const saved: SavedMatState = {
    color: mat.color.getHex(),
    emissive: mat.emissive.getHex(),
    emissiveIntensity: mat.emissiveIntensity,
    opacity: mat.opacity,
    transparent: mat.transparent,
    alwaysGlow,
  };
  mat.userData.orig = saved;
  return mat;
}

export function stdMat(
  color: number,
  opts?: {
    roughness?: number;
    metalness?: number;
    flatShading?: boolean;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    wireframe?: boolean;
    depthWrite?: boolean;
  },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: opts?.roughness ?? 0.75,
    metalness: opts?.metalness ?? 0.06,
    flatShading: opts?.flatShading ?? true,
    transparent: opts?.transparent ?? false,
    opacity: opts?.opacity ?? 1,
    side: opts?.side ?? THREE.FrontSide,
    wireframe: opts?.wireframe ?? false,
    depthWrite: opts?.depthWrite ?? true,
  });
  recordMat(mat, false);
  return mat;
}

export function glowMat(
  color: number,
  emissive: number,
  emissiveIntensity = 0.85,
  opts?: { transparent?: boolean; opacity?: number; roughness?: number },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity,
    roughness: opts?.roughness ?? 0.45,
    metalness: 0.05,
    flatShading: true,
    transparent: opts?.transparent ?? false,
    opacity: opts?.opacity ?? 1,
  });
  recordMat(mat, true);
  return mat;
}

export function glassMat(
  color: number = C.glassBlue,
  opacity = 0.42,
  side: THREE.Side = THREE.DoubleSide,
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.08,
    metalness: 0,
    reflectivity: 0.65,
    transparent: true,
    opacity,
    side,
    depthWrite: false,
    flatShading: false,
  });
  recordMat(mat, false);
  return mat;
}

export function waterMat(color: number = C.water, opacity = 0.86): THREE.MeshStandardMaterial {
  return stdMat(color, {
    roughness: 0.25,
    metalness: 0.08,
    flatShading: true,
    transparent: opacity < 1,
    opacity,
  });
}

export function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  cast = true,
  receive = false,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

export function addBaseDisc(
  parent: THREE.Group,
  radius: number,
  color: number,
  height = 0.04,
  segments = 20,
  scaleX = 1,
  scaleZ = 1,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.03, height, segments);
  const m = mesh(geo, stdMat(color, { roughness: 0.85 }), false, true);
  m.position.y = height / 2;
  m.scale.set(scaleX, 1, scaleZ);
  parent.add(m);
  return m;
}

export function addBaseBox(
  parent: THREE.Group,
  w: number,
  d: number,
  color: number,
  height = 0.04,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, height, d);
  const m = mesh(geo, stdMat(color, { roughness: 0.85 }), false, true);
  m.position.y = height / 2;
  parent.add(m);
  return m;
}

// Reusable stylized low-poly tree builder
export function makeStylizedTree(
  height: number,
  crownRadius: number,
  trunkMat: THREE.Material,
  leafMat: THREE.Material,
  style: 'round' | 'umbrella' | 'cone' = 'round',
): THREE.Group {
  const g = new THREE.Group();
  const trunkH = height * (style === 'umbrella' ? 0.62 : 0.42);
  const trunk = mesh(
    new THREE.CylinderGeometry(crownRadius * 0.14, crownRadius * 0.24, trunkH, 6),
    trunkMat,
    true,
    false,
  );
  trunk.position.y = trunkH / 2;
  g.add(trunk);

  if (style === 'umbrella') {
    const c1 = mesh(new THREE.CylinderGeometry(crownRadius * 0.72, crownRadius, height * 0.24, 9), leafMat);
    c1.position.y = trunkH + height * 0.08;
    g.add(c1);
    const c2 = mesh(new THREE.SphereGeometry(crownRadius * 0.62, 8, 5), leafMat);
    c2.scale.set(1.15, 0.45, 1.15);
    c2.position.y = trunkH + height * 0.22;
    g.add(c2);
  } else if (style === 'cone') {
    const c1 = mesh(new THREE.ConeGeometry(crownRadius, height * 0.45, 7), leafMat);
    c1.position.y = trunkH + height * 0.15;
    g.add(c1);
    const c2 = mesh(new THREE.ConeGeometry(crownRadius * 0.75, height * 0.36, 7), leafMat);
    c2.position.y = trunkH + height * 0.34;
    g.add(c2);
  } else {
    const c1 = mesh(new THREE.IcosahedronGeometry(crownRadius, 1), leafMat);
    c1.scale.set(1, 0.88, 1);
    c1.position.y = trunkH + crownRadius * 0.68;
    g.add(c1);
  }
  return g;
}

// Reusable palm tree builder
export function makePalmTree(
  height: number,
  leanX: number,
  leanZ: number,
  trunkMat: THREE.Material,
  frondMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const segs = 5;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const segH = height / segs;

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const rBot = 0.042 * (1 - t0 * 0.45);
    const rTop = 0.042 * (1 - t1 * 0.45);
    const seg = mesh(new THREE.CylinderGeometry(rTop, rBot, segH * 1.12, 6), trunkMat);
    const nx = leanX * t1 * t1;
    const nz = leanZ * t1 * t1;
    seg.position.set((cx + nx) * 0.5, cy + segH * 0.5, (cz + nz) * 0.5);
    seg.rotation.z = -(nx - cx) / segH;
    seg.rotation.x = (nz - cz) / segH;
    g.add(seg);
    cx = nx;
    cy += segH;
    cz = nz;
  }

  const crown = new THREE.Group();
  crown.position.set(cx, cy, cz);
  const frondCount = 6;
  const frondGeo = new THREE.ConeGeometry(0.065, 0.28, 4);
  frondGeo.scale(1, 1, 0.28);
  frondGeo.translate(0, 0.14, 0);
  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2;
    const holder = new THREE.Group();
    holder.rotation.y = angle;
    const frond = mesh(frondGeo, frondMat);
    frond.rotation.z = -1.12;
    holder.add(frond);
    crown.add(holder);
  }
  g.add(crown);
  return g;
}

export function disposeLandmark(lm: Landmark): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();

  lm.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) geos.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m) mats.add(m);
      }
    }
  });

  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}
