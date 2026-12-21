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
const C = {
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

function stdMat(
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

function glowMat(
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

function glassMat(
  color: number = C.glassBlue,
  opacity = 0.42,
  side: THREE.Side = THREE.DoubleSide,
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.16,
    metalness: 0.05,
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

function waterMat(color: number = C.water, opacity = 0.86): THREE.MeshStandardMaterial {
  return stdMat(color, {
    roughness: 0.25,
    metalness: 0.08,
    flatShading: true,
    transparent: opacity < 1,
    opacity,
  });
}

function mesh(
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

function addBaseDisc(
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

function addBaseBox(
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
function makeStylizedTree(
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
function makePalmTree(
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

// Reusable Supertree builder (used in supertrees, observatory, skyway)
function makeSingleSupertree(
  height: number,
  canopyRadius: number,
  ribCount: number,
  mats: {
    core: THREE.Material;
    rib: THREE.Material;
    foliage: THREE.Material;
    canopy: THREE.Material;
    glow: THREE.Material;
  },
): THREE.Group {
  const g = new THREE.Group();

  // Funnel profile via LatheGeometry
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(canopyRadius * 0.34, 0),
    new THREE.Vector2(canopyRadius * 0.24, height * 0.16),
    new THREE.Vector2(canopyRadius * 0.17, height * 0.48),
    new THREE.Vector2(canopyRadius * 0.22, height * 0.70),
    new THREE.Vector2(canopyRadius * 0.52, height * 0.86),
    new THREE.Vector2(canopyRadius * 0.96, height * 0.96),
    new THREE.Vector2(canopyRadius * 1.0, height),
  ];
  const coreGeo = new THREE.LatheGeometry(pts, 12);
  const core = mesh(coreGeo, mats.core);
  g.add(core);

  // Lush foliage band around lower-mid trunk
  const folPts: THREE.Vector2[] = [
    new THREE.Vector2(canopyRadius * 0.36, height * 0.04),
    new THREE.Vector2(canopyRadius * 0.30, height * 0.24),
    new THREE.Vector2(canopyRadius * 0.22, height * 0.54),
    new THREE.Vector2(canopyRadius * 0.25, height * 0.68),
  ];
  const fol = mesh(new THREE.LatheGeometry(folPts, 10), mats.foliage);
  g.add(fol);

  // Shallow canopy dish + inner darker cup + glowing rim
  const disc = mesh(
    new THREE.CylinderGeometry(canopyRadius * 1.02, canopyRadius * 0.68, height * 0.055, 14),
    mats.canopy,
  );
  disc.position.y = height * 0.96;
  g.add(disc);

  const innerCup = mesh(
    new THREE.CylinderGeometry(canopyRadius * 0.62, canopyRadius * 0.45, height * 0.02, 12),
    mats.core,
    false,
    false,
  );
  innerCup.position.y = height * 0.985;
  g.add(innerCup);

  const glowRing = mesh(
    new THREE.TorusGeometry(canopyRadius * 0.96, Math.max(0.015, canopyRadius * 0.055), 6, 18),
    mats.glow,
    false,
    false,
  );
  glowRing.rotation.x = Math.PI / 2;
  glowRing.position.y = height * 0.978;
  g.add(glowRing);

  // Magenta-purple vertical lattice ribs along the funnel
  const ribCurvePts = pts.map((p) => new THREE.Vector3(p.x * 1.06, p.y, 0));
  const ribCurve = new THREE.CatmullRomCurve3(ribCurvePts);
  const ribGeo = new THREE.TubeGeometry(ribCurve, 10, Math.max(0.008, canopyRadius * 0.032), 4, false);
  for (let i = 0; i < ribCount; i++) {
    const rMesh = mesh(ribGeo, mats.rib);
    rMesh.rotation.y = (i / ribCount) * Math.PI * 2;
    g.add(rMesh);
  }

  return g;
}

// ============================================================================
// 24 LANDMARK BUILDERS
// ============================================================================

// 1. Marina Bay Sands
function buildMBS(): Landmark {
  const g = new THREE.Group();
  addBaseBox(g, 1.52, 0.72, C.stone, 0.04);

  // Waterfront promenade accent on +z
  const waterStrip = mesh(new THREE.BoxGeometry(1.52, 0.025, 0.14), waterMat(C.water, 0.92), false, true);
  waterStrip.position.set(0, 0.015, 0.34);
  g.add(waterStrip);

  const glassM = stdMat(0x74b8d8, { roughness: 0.28, metalness: 0.22 });
  const frameM = stdMat(C.ivory, { roughness: 0.65 });
  const darkM = stdMat(C.darkSlate, { roughness: 0.7 });
  const poolM = glowMat(0x4dd8eb, 0x3ec8de, 0.45);
  const deckM = stdMat(C.white, { roughness: 0.6 });
  const greenM = stdMat(C.grass, { roughness: 0.8 });

  // 3 towers with characteristic two leaning slabs + blue-glass facades & side mullions
  const towerXs = [-0.42, 0, 0.42];
  const legGeo = new THREE.BoxGeometry(0.24, 1.08, 0.10);
  const sideFrameGeo = new THREE.BoxGeometry(0.032, 1.08, 0.115);
  const ribGeo = new THREE.BoxGeometry(0.25, 0.018, 0.112);

  for (const tx of towerXs) {
    const tower = new THREE.Group();
    tower.position.set(tx, 0.04, -0.02);

    // Front leg leaning backward, back leg leaning slightly forward
    const legFront = mesh(legGeo, glassM);
    legFront.position.set(0, 0.53, 0.10);
    legFront.rotation.x = -0.14;
    tower.add(legFront);

    // Crisp side pillars flanking the blue glass (so glass stays fully visible!)
    for (const sx of [-0.115, 0.115]) {
      const sf = mesh(sideFrameGeo, frameM);
      sf.position.set(sx, 0.53, 0.10);
      sf.rotation.x = -0.14;
      tower.add(sf);
    }

    // Subtle horizontal architectural floor bands on front face
    for (const ry of [0.34, 0.56, 0.78]) {
      const band = mesh(ribGeo, frameM, false, false);
      band.position.set(0, ry, 0.10 + (0.53 - ry) * 0.14);
      band.rotation.x = -0.14;
      tower.add(band);
    }

    const legBack = mesh(legGeo, glassM);
    legBack.position.set(0, 0.53, -0.10);
    legBack.rotation.x = 0.06;
    tower.add(legBack);

    // Atrium base connector between legs
    const podium = mesh(new THREE.BoxGeometry(0.27, 0.20, 0.34), frameM);
    podium.position.set(0, 0.10, 0);
    tower.add(podium);

    // Top bridge block under SkyPark
    const cap = mesh(new THREE.BoxGeometry(0.26, 0.07, 0.22), darkM);
    cap.position.set(0, 1.06, -0.01);
    tower.add(cap);

    g.add(tower);
  }

  // Sands SkyPark — iconic ship-shaped hull spanning all 3 towers + dramatic cantilever on -x
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-0.88, 0.0);
  hullShape.quadraticCurveTo(-0.64, 0.17, -0.14, 0.155);
  hullShape.lineTo(0.56, 0.125);
  hullShape.quadraticCurveTo(0.70, 0.09, 0.70, 0.0);
  hullShape.quadraticCurveTo(0.70, -0.09, 0.56, -0.125);
  hullShape.lineTo(-0.14, -0.155);
  hullShape.quadraticCurveTo(-0.64, -0.17, -0.88, 0.0);

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  hullGeo.rotateX(Math.PI / 2);

  const skyPark = mesh(hullGeo, deckM);
  skyPark.position.set(0.05, 1.20, -0.02);
  g.add(skyPark);

  // Dark underside trim for SkyPark
  const underHull = mesh(new THREE.BoxGeometry(1.36, 0.04, 0.20), darkM);
  underHull.position.set(0.02, 1.11, -0.02);
  g.add(underHull);

  // Infinity pool on SkyPark
  const pool = mesh(new THREE.BoxGeometry(0.66, 0.02, 0.11), poolM, false, false);
  pool.position.set(0.06, 1.225, 0.02);
  g.add(pool);

  // Tiny trees on SkyPark deck
  const treeGeo = new THREE.IcosahedronGeometry(0.038, 0);
  for (const px of [-0.50, -0.36, 0.44, 0.56]) {
    const t = mesh(treeGeo, greenM);
    t.position.set(px, 1.25, -0.04);
    g.add(t);
  }

  g.userData = { kind: 'mbs' };
  return g as Landmark;
}

// 2. Supertree Grove
function buildSupertrees(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.74, C.grass, 0.04, 24);

  const mats = {
    core: stdMat(C.supertreeDark, { roughness: 0.7 }),
    rib: stdMat(C.supertreePink, { roughness: 0.6 }),
    foliage: stdMat(C.leafMid, { roughness: 0.85 }),
    canopy: stdMat(C.supertreePink, { roughness: 0.65 }),
    glow: glowMat(C.supertreeGlow, C.supertreeGlow, 0.9),
  };

  const specs: Array<[number, number, number, number]> = [
    [0.0, -0.05, 1.32, 0.30],    // Tallest central hero
    [-0.44, 0.14, 1.04, 0.24],   // Left-front
    [0.44, 0.12, 1.00, 0.23],    // Right-front
    [-0.36, -0.38, 0.86, 0.20],  // Back-left
    [0.34, -0.36, 0.82, 0.19],   // Back-right
    [0.02, 0.44, 0.72, 0.18],    // Front small
  ];

  for (const [x, z, h, r] of specs) {
    const st = makeSingleSupertree(h, r, 8, mats);
    st.position.set(x, 0.04, z);
    g.add(st);
  }

  // 2 OCBC Skyway bridges between tallest central tree and left/right tall trees
  const bridgeMat = stdMat(C.ivory, { roughness: 0.65 });
  const railMat = glowMat(C.lanternGlow, C.lanternGlow, 0.55);

  const addBridge = (a: THREE.Vector3, mid: THREE.Vector3, b: THREE.Vector3) => {
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const deckReal = mesh(new THREE.TubeGeometry(curve, 12, 0.022, 5, false), bridgeMat);
    g.add(deckReal);
    const railCurve = new THREE.QuadraticBezierCurve3(
      a.clone().add(new THREE.Vector3(0, 0.032, 0)),
      mid.clone().add(new THREE.Vector3(0, 0.032, 0)),
      b.clone().add(new THREE.Vector3(0, 0.032, 0)),
    );
    const rail = mesh(new THREE.TubeGeometry(railCurve, 12, 0.008, 4, false), railMat, false, false);
    g.add(rail);
  };

  addBridge(
    new THREE.Vector3(0, 0.72, -0.05),
    new THREE.Vector3(-0.24, 0.68, 0.16),
    new THREE.Vector3(-0.44, 0.66, 0.14),
  );
  addBridge(
    new THREE.Vector3(0, 0.72, -0.05),
    new THREE.Vector3(0.24, 0.68, 0.15),
    new THREE.Vector3(0.44, 0.65, 0.12),
  );

  g.userData = { kind: 'supertrees' };
  return g as Landmark;
}

// 3. Flower Dome
function buildFlowerDome(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24, 1.06, 0.76);

  const wallMat = stdMat(C.ivory, { roughness: 0.75 });
  const ribMat = stdMat(C.white, { roughness: 0.55 });
  const domeGlass = glassMat(C.glassBlue, 0.44);

  // Low perimeter wall
  const rim = mesh(new THREE.CylinderGeometry(0.68, 0.70, 0.08, 22), wallMat);
  rim.scale.set(1.04, 1, 0.70);
  rim.position.y = 0.08;
  g.add(rim);

  // Colourful flower beds visible inside
  const bedColors = [C.orchidPink, C.gold, C.coral, 0xa87de8, C.grassLight];
  const bedPositions: Array<[number, number, number]> = [
    [-0.32, 0.06, 0.18],
    [0.0, 0.10, 0.22],
    [0.32, -0.04, 0.17],
    [-0.14, -0.18, 0.16],
    [0.18, 0.18, 0.14],
  ];
  bedPositions.forEach(([bx, bz, br], idx) => {
    const mound = mesh(
      new THREE.SphereGeometry(br, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2),
      stdMat(bedColors[idx % bedColors.length], { roughness: 0.85 }),
      false,
      false,
    );
    mound.scale.set(1.1, 0.65, 0.9);
    mound.position.set(bx, 0.04, bz);
    g.add(mound);
  });

  // Elongated shell-like glass dome
  const domeGeo = new THREE.SphereGeometry(0.66, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const dome = mesh(domeGeo, domeGlass, true, false);
  dome.scale.set(1.06, 0.68, 0.70);
  dome.position.y = 0.10;
  g.add(dome);

  // White structural arches hugging the shell
  const archCount = 8;
  for (let i = 0; i < archCount; i++) {
    const t = -0.82 + (i / (archCount - 1)) * 1.64; // -0.82 .. 0.82 along x
    const xPos = t * 0.66 * 1.06;
    const factor = Math.sqrt(Math.max(0.05, 1 - t * t));
    const archPts: THREE.Vector3[] = [];
    const steps = 12;
    for (let s = 0; s <= steps; s++) {
      const ang = (s / steps) * Math.PI;
      const z = Math.cos(ang) * 0.67 * 0.70 * factor;
      const y = 0.10 + Math.sin(ang) * 0.67 * 0.68 * factor;
      archPts.push(new THREE.Vector3(xPos, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(archPts);
    const rib = mesh(new THREE.TubeGeometry(curve, 12, 0.014, 5, false), ribMat);
    g.add(rib);
  }

  // Longitudinal spine arch
  const spinePts: THREE.Vector3[] = [];
  for (let s = 0; s <= 14; s++) {
    const ang = (s / 14) * Math.PI;
    spinePts.push(
      new THREE.Vector3(
        Math.cos(ang) * 0.67 * 1.06,
        0.10 + Math.sin(ang) * 0.67 * 0.68,
        0,
      ),
    );
  }
  const spine = mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spinePts), 16, 0.016, 5, false),
    ribMat,
  );
  g.add(spine);

  g.userData = { kind: 'flowerDome' };
  return g as Landmark;
}

// 4. Cloud Forest
function buildCloudForest(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.64, C.grass, 0.04, 22);

  const rimMat = stdMat(C.ivory, { roughness: 0.7 });
  const ribMat = stdMat(C.white, { roughness: 0.55 });
  const mtnMat = stdMat(C.leafMid, { roughness: 0.88 });
  const mtnDarkMat = stdMat(C.leafDark, { roughness: 0.9 });
  const walkwayMat = stdMat(C.cream, { roughness: 0.6 });
  const domeGlass = glassMat(C.glassBlue, 0.40);
  const fallMat = stdMat(C.foam, { roughness: 0.2, transparent: true, opacity: 0.82 });
  const dropMat = glowMat(C.white, C.foam, 0.4, { transparent: true, opacity: 0.9 });

  // Base rim
  const rim = mesh(new THREE.CylinderGeometry(0.56, 0.58, 0.08, 20), rimMat);
  rim.scale.set(1.02, 1, 0.92);
  rim.position.y = 0.08;
  g.add(rim);

  // Mist pool at front inside dome
  const pool = mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 14), waterMat(C.water, 0.9), false, false);
  pool.position.set(0, 0.055, 0.20);
  g.add(pool);

  // Lush Cloud Mountain inside the dome
  const mtn1 = mesh(new THREE.ConeGeometry(0.36, 0.72, 9), mtnMat);
  mtn1.position.set(-0.02, 0.40, -0.04);
  g.add(mtn1);
  const mtn2 = mesh(new THREE.ConeGeometry(0.24, 0.52, 8), mtnDarkMat);
  mtn2.position.set(0.14, 0.30, -0.10);
  g.add(mtn2);
  const mtnTop = mesh(new THREE.DodecahedronGeometry(0.14, 0), stdMat(C.grassLight, { roughness: 0.85 }));
  mtnTop.position.set(-0.02, 0.72, -0.04);
  g.add(mtnTop);

  // Spiraling Cloud Walk ring around the mountain
  const walkPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const f = i / 14;
    const ang = -0.5 + f * Math.PI * 1.4;
    const rad = 0.30 - f * 0.08;
    walkPts.push(new THREE.Vector3(Math.cos(ang) * rad, 0.32 + f * 0.26, Math.sin(ang) * rad - 0.02));
  }
  const walk = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(walkPts), 14, 0.018, 4, false), walkwayMat);
  g.add(walk);

  // Thin white waterfall line down the front (+z) of the mountain
  const fall = mesh(new THREE.CylinderGeometry(0.022, 0.036, 0.60, 6), fallMat, false, false);
  fall.position.set(0, 0.36, 0.18);
  fall.rotation.x = 0.14;
  g.add(fall);

  // Animated waterfall foam streaks
  const streaks: THREE.Mesh[] = [];
  const streakGeo = new THREE.BoxGeometry(0.046, 0.06, 0.022);
  for (let i = 0; i < 4; i++) {
    const s = mesh(streakGeo, dropMat, false, false);
    g.add(s);
    streaks.push(s);
  }

  // Tall glass dome
  const domeGeo = new THREE.SphereGeometry(0.56, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.54);
  const dome = mesh(domeGeo, domeGlass, true, false);
  dome.scale.set(1.02, 1.48, 0.92);
  dome.position.y = 0.10;
  g.add(dome);

  // White external ribs arcing over the tall dome
  const ribCount = 7;
  for (let i = 0; i < ribCount; i++) {
    const angY = (i / ribCount) * Math.PI;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 14; s++) {
      const a = (s / 14) * Math.PI;
      const r = Math.cos(a) * 0.57;
      const y = 0.10 + Math.sin(a) * 0.57 * 1.48;
      pts.push(new THREE.Vector3(r * Math.cos(angY) * 1.02, y, r * Math.sin(angY) * 0.92));
    }
    const rib = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.013, 4, false), ribMat);
    g.add(rib);
  }

  g.userData = {
    kind: 'cloudForest',
    tick: (t: number) => {
      for (let i = 0; i < streaks.length; i++) {
        const phase = (t * 0.9 + i / streaks.length) % 1;
        const y = 0.66 - phase * 0.58;
        const z = 0.14 + phase * 0.08;
        streaks[i].position.set(0, y, z);
        const sc = 0.7 + Math.sin(phase * Math.PI) * 0.5;
        streaks[i].scale.set(sc, 1, sc);
      }
    },
  };
  return g as Landmark;
}

// 5. Singapore Flyer
function buildFlyer(): Landmark {
  const g = new THREE.Group();
  addBaseBox(g, 1.12, 0.68, C.stone, 0.04);

  const termMat = stdMat(C.ivory, { roughness: 0.7 });
  const roofGreen = stdMat(C.grass, { roughness: 0.8 });
  const steelMat = stdMat(C.white, { roughness: 0.5, metalness: 0.15 });
  const legMat = stdMat(C.steel, { roughness: 0.55, metalness: 0.2 });
  const capMat = stdMat(C.glassBlue, { roughness: 0.3, metalness: 0.15 });
  const capTrim = stdMat(C.slate, { roughness: 0.6 });

  // Terminal building base
  const terminal = mesh(new THREE.BoxGeometry(0.86, 0.14, 0.44), termMat);
  terminal.position.set(0, 0.11, 0);
  g.add(terminal);
  const termRoof = mesh(new THREE.BoxGeometry(0.76, 0.025, 0.34), roofGreen);
  termRoof.position.set(0, 0.19, 0);
  g.add(termRoof);

  // Two A-frame support legs
  const hubY = 0.80;
  const legGeo = new THREE.CylinderGeometry(0.022, 0.036, 0.68, 6);
  const legSpecs: Array<[number, number, number]> = [
    [-0.20, 0.09, -0.26],
    [0.20, 0.09, 0.26],
    [-0.20, -0.09, -0.26],
    [0.20, -0.09, 0.26],
  ];
  for (const [lx, lz, rz] of legSpecs) {
    const leg = mesh(legGeo, legMat);
    leg.position.set(lx, 0.48, lz);
    leg.rotation.z = rz;
    g.add(leg);
  }

  // Hub axle
  const axle = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.24, 12), legMat);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(0, hubY, 0);
  g.add(axle);

  // Rotating wheel group
  const wheel = new THREE.Group();
  wheel.position.set(0, hubY, 0);
  g.add(wheel);

  const R = 0.53;
  // Double outer rim + inner structural ring
  const outerRimGeo = new THREE.TorusGeometry(R, 0.018, 6, 28);
  const rimF = mesh(outerRimGeo, steelMat);
  rimF.position.z = 0.042;
  wheel.add(rimF);
  const rimB = mesh(outerRimGeo, steelMat);
  rimB.position.z = -0.042;
  wheel.add(rimB);

  const innerRim = mesh(new THREE.TorusGeometry(R * 0.72, 0.011, 5, 24), legMat);
  wheel.add(innerRim);

  // Spokes & capsules
  const capCount = 14;
  const spokeGeo = new THREE.CylinderGeometry(0.007, 0.007, R * 2, 4);
  const capBodyGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.095, 8);
  capBodyGeo.rotateX(Math.PI / 2);
  const capRingGeo = new THREE.TorusGeometry(0.036, 0.007, 4, 8);

  const capsules: THREE.Group[] = [];
  for (let i = 0; i < capCount; i++) {
    const ang = (i / capCount) * Math.PI * 2;
    if (i < capCount / 2) {
      const spoke = mesh(spokeGeo, legMat);
      spoke.rotation.z = ang;
      wheel.add(spoke);
    }
    const cap = new THREE.Group();
    cap.position.set(Math.cos(ang) * (R + 0.035), Math.sin(ang) * (R + 0.035), 0);
    const body = mesh(capBodyGeo, capMat);
    cap.add(body);
    const ring = mesh(capRingGeo, capTrim, false, false);
    cap.add(ring);
    wheel.add(cap);
    capsules.push(cap);
  }

  g.userData = {
    kind: 'flyer',
    tick: (t: number) => {
      const rot = t * 0.24;
      wheel.rotation.z = rot;
      for (const c of capsules) {
        c.rotation.z = -rot;
      }
    },
  };
  return g as Landmark;
}

// 6. Merlion Statue
function buildMerlion(): Landmark {
  const g = new THREE.Group();

  // Bay water disc
  const waterDisc = mesh(new THREE.CylinderGeometry(0.64, 0.66, 0.035, 24), waterMat(C.water, 0.92), false, true);
  waterDisc.position.y = 0.018;
  g.add(waterDisc);

  // Rotate statue + water jet 34 deg so the iconic S-curve silhouette & water arc read unmistakably from +z
  const statueGroup = new THREE.Group();
  statueGroup.rotation.y = 0.58;
  statueGroup.position.set(-0.07, 0, -0.05);
  g.add(statueGroup);

  const stoneMat = stdMat(C.stone, { roughness: 0.8 });
  const whiteMat = stdMat(C.white, { roughness: 0.5 });
  const maneMat = stdMat(C.cream, { roughness: 0.6 });
  const darkMat = stdMat(C.charcoal, { roughness: 0.5 });
  const jetMat = stdMat(C.foam, { roughness: 0.18, transparent: true, opacity: 0.85 });
  const splashMat = glowMat(C.white, C.foam, 0.45, { transparent: true, opacity: 0.9 });

  // Stepped wave pedestal
  const ped1 = mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.10, 14), stoneMat, true, true);
  ped1.position.set(0, 0.075, -0.14);
  statueGroup.add(ped1);
  const ped2 = mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.08, 14), stdMat(C.cream, { roughness: 0.75 }), true, true);
  ped2.position.set(0, 0.16, -0.14);
  statueGroup.add(ped2);

  // Merlion body (graceful curved fish tail rising to chest)
  const bodyPts: Array<[number, number, number]> = [
    [-0.24, 0.24, 0.125],
    [-0.21, 0.34, 0.13],
    [-0.15, 0.46, 0.13],
    [-0.10, 0.58, 0.125],
    [-0.07, 0.70, 0.115],
  ];
  for (const [z, y, r] of bodyPts) {
    const seg = mesh(new THREE.SphereGeometry(r, 9, 7), whiteMat);
    seg.scale.set(0.86, 1.05, 1.15);
    seg.position.set(0, y, z);
    statueGroup.add(seg);
  }

  // Flared fish tail fin curling up at back-bottom
  const tailFin = mesh(new THREE.ConeGeometry(0.14, 0.24, 4), maneMat);
  tailFin.scale.set(1.25, 1, 0.35);
  tailFin.position.set(0, 0.28, -0.37);
  tailFin.rotation.x = -1.05;
  statueGroup.add(tailFin);

  // Sculpted Lion Mane (ring of chunky mane tufts)
  const mane = mesh(new THREE.DodecahedronGeometry(0.18, 0), maneMat);
  mane.scale.set(0.98, 1.15, 0.92);
  mane.position.set(0, 0.82, -0.09);
  statueGroup.add(mane);

  // Proud Lion head & snout
  const head = mesh(new THREE.BoxGeometry(0.15, 0.15, 0.17), whiteMat);
  head.position.set(0, 0.84, 0.02);
  statueGroup.add(head);

  const snout = mesh(new THREE.BoxGeometry(0.11, 0.085, 0.10), whiteMat);
  snout.position.set(0, 0.805, 0.12);
  statueGroup.add(snout);

  // Ears & eyes
  const earGeo = new THREE.ConeGeometry(0.032, 0.055, 4);
  for (const ex of [-0.06, 0.06]) {
    const ear = mesh(earGeo, maneMat);
    ear.position.set(ex, 0.94, 0.0);
    statueGroup.add(ear);
    const eye = mesh(new THREE.BoxGeometry(0.022, 0.022, 0.02), darkMat, false, false);
    eye.position.set(ex * 0.85, 0.86, 0.105);
    statueGroup.add(eye);
  }

  // Prominent parabolic water jet arc from mouth down into the bay
  const p0 = new THREE.Vector3(0, 0.79, 0.16);
  const p1 = new THREE.Vector3(0, 0.84, 0.44);
  const p2 = new THREE.Vector3(0, 0.04, 0.54);
  const jetCurve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
  const jetTube = mesh(new THREE.TubeGeometry(jetCurve, 16, 0.024, 6, false), jetMat, false, false);
  statueGroup.add(jetTube);

  // Animated water droplets along the jet + splash ring on bay
  const drops: THREE.Mesh[] = [];
  const dropGeo = new THREE.SphereGeometry(0.030, 6, 5);
  for (let i = 0; i < 5; i++) {
    const d = mesh(dropGeo, splashMat, false, false);
    statueGroup.add(d);
    drops.push(d);
  }

  const splashRing = mesh(new THREE.TorusGeometry(0.08, 0.014, 5, 14), splashMat, false, false);
  splashRing.rotation.x = Math.PI / 2;
  splashRing.position.set(0, 0.042, 0.54);
  statueGroup.add(splashRing);

  g.userData = {
    kind: 'merlion',
    tick: (t: number) => {
      for (let i = 0; i < drops.length; i++) {
        const u = (t * 1.15 + i / drops.length) % 1;
        jetCurve.getPoint(u, drops[i].position);
        const s = 0.72 + u * 0.65;
        drops[i].scale.setScalar(s);
      }
      const pulse = (t * 1.4) % 1;
      splashRing.scale.setScalar(0.55 + pulse * 1.25);
    },
  };
  return g as Landmark;
}

// 7. Jewel Changi
function buildJewel(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.74, C.stone, 0.04, 26);

  const domeGlass = glassMat(C.glassBlue, 0.40);
  const ribMat = stdMat(C.white, { roughness: 0.5 });
  const green1 = stdMat(C.grass, { roughness: 0.85 });
  const green2 = stdMat(C.leafMid, { roughness: 0.85 });
  const fallMat = stdMat(C.foam, { roughness: 0.18, transparent: true, opacity: 0.78 });
  const ringMat = glowMat(C.white, C.foam, 0.45, { transparent: true, opacity: 0.85 });

  // Central pool at bottom of Rain Vortex
  const pool = mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.025, 16), waterMat(C.water, 0.92), false, false);
  pool.position.y = 0.05;
  g.add(pool);

  // Terraced green forest valley inside
  const terraceSpecs: Array<[number, number, number, THREE.Material]> = [
    [0.58, 0.30, 0.11, green1],
    [0.50, 0.25, 0.21, green2],
    [0.42, 0.22, 0.30, green1],
  ];
  for (const [rOut, rIn, y, mat] of terraceSpecs) {
    const ring = mesh(new THREE.TorusGeometry((rOut + rIn) * 0.5, (rOut - rIn) * 0.42, 6, 20), mat);
    ring.rotation.x = Math.PI / 2;
    ring.scale.set(1, 1, 0.45);
    ring.position.y = y;
    g.add(ring);
  }

  // Tiny trees scattered on the terraced valley
  const miniTreeGeo = new THREE.ConeGeometry(0.045, 0.10, 5);
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const rad = 0.36 + (i % 2) * 0.10;
    const tr = mesh(miniTreeGeo, i % 2 === 0 ? green2 : stdMat(C.leafDark, { roughness: 0.85 }));
    tr.position.set(Math.cos(ang) * rad, 0.28 + (i % 2) * 0.06, Math.sin(ang) * rad);
    g.add(tr);
  }

  // Central Rain Vortex waterfall (funnel from top oculus down to pool)
  const vortexPts: THREE.Vector2[] = [
    new THREE.Vector2(0.065, 0.05),
    new THREE.Vector2(0.055, 0.34),
    new THREE.Vector2(0.085, 0.52),
    new THREE.Vector2(0.155, 0.63),
  ];
  const vortex = mesh(new THREE.LatheGeometry(vortexPts, 14), fallMat, false, false);
  g.add(vortex);

  // Animated falling water rings inside the Rain Vortex
  const vortexRings: THREE.Mesh[] = [];
  const vRingGeo = new THREE.TorusGeometry(0.068, 0.011, 5, 14);
  vRingGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const vr = mesh(vRingGeo, ringMat, false, false);
    g.add(vr);
    vortexRings.push(vr);
  }

  // Flattened torus-like glass dome with oculus hole at top
  const domePts: THREE.Vector2[] = [
    new THREE.Vector2(0.68, 0.04),
    new THREE.Vector2(0.70, 0.24),
    new THREE.Vector2(0.62, 0.48),
    new THREE.Vector2(0.42, 0.66),
    new THREE.Vector2(0.24, 0.69),
    new THREE.Vector2(0.155, 0.62),
  ];
  const glassDome = mesh(new THREE.LatheGeometry(domePts, 24), domeGlass, true, false);
  g.add(glassDome);

  // Crisp white structural meridian ribs + oculus rim
  const ribCurve = new THREE.CatmullRomCurve3(domePts.map((p) => new THREE.Vector3(p.x * 1.01, p.y, 0)));
  const ribGeo = new THREE.TubeGeometry(ribCurve, 12, 0.011, 4, false);
  const ribCount = 12;
  for (let i = 0; i < ribCount; i++) {
    const r = mesh(ribGeo, ribMat);
    r.rotation.y = (i / ribCount) * Math.PI * 2;
    g.add(r);
  }
  const oculusRim = mesh(new THREE.TorusGeometry(0.155, 0.015, 6, 20), ribMat);
  oculusRim.rotation.x = Math.PI / 2;
  oculusRim.position.y = 0.62;
  g.add(oculusRim);

  g.userData = {
    kind: 'jewel',
    tick: (t: number) => {
      for (let i = 0; i < vortexRings.length; i++) {
        const u = (t * 0.95 + i / vortexRings.length) % 1;
        const y = 0.61 - u * 0.54;
        const rScale = u < 0.22 ? 2.0 - u * 4.5 : 0.85 + (u - 0.22) * 0.35;
        vortexRings[i].position.y = y;
        vortexRings[i].scale.set(rScale, 1, rScale);
      }
    },
  };
  return g as Landmark;
}

// 8. Universal Studios Globe
function buildUssGlobe(): Landmark {
  const g = new THREE.Group();

  // Fountain basin base
  addBaseDisc(g, 0.58, C.stone, 0.06, 24);
  const basinWater = mesh(new THREE.CylinderGeometry(0.50, 0.50, 0.04, 22), waterMat(C.water, 0.92), false, true);
  basinWater.position.y = 0.055;
  g.add(basinWater);

  // 4 subtle fountain water arcs around the pedestal
  const fJetMat = stdMat(C.foam, { roughness: 0.25, transparent: true, opacity: 0.72 });
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const c = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(Math.cos(ang) * 0.42, 0.07, Math.sin(ang) * 0.42),
      new THREE.Vector3(Math.cos(ang) * 0.28, 0.22, Math.sin(ang) * 0.28),
      new THREE.Vector3(Math.cos(ang) * 0.16, 0.10, Math.sin(ang) * 0.16),
    );
    g.add(mesh(new THREE.TubeGeometry(c, 8, 0.010, 4, false), fJetMat, false, false));
  }

  // Pedestal column
  const pedMat = stdMat(C.darkSlate, { roughness: 0.65 });
  const ped = mesh(new THREE.CylinderGeometry(0.13, 0.20, 0.26, 14), pedMat);
  ped.position.y = 0.20;
  g.add(ped);
  const collar = mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.05, 14), stdMat(C.steel, { roughness: 0.5 }));
  collar.position.y = 0.34;
  g.add(collar);

  // Rotating globe group
  const globeGroup = new THREE.Group();
  globeGroup.position.y = 0.68;
  g.add(globeGroup);

  const globeRadius = 0.32;
  const ocean = mesh(new THREE.SphereGeometry(globeRadius, 18, 14), stdMat(C.globeBlue, { roughness: 0.55, flatShading: false }));
  globeGroup.add(ocean);

  // Stylized raised continents on the globe
  const landMat = stdMat(0x7fd19a, { roughness: 0.7 });
  const landSpecs: Array<[number, number, number, number]> = [
    [0.2, 0.4, 0.13, 0.10],
    [1.4, -0.2, 0.12, 0.14],
    [2.6, 0.35, 0.15, 0.11],
    [4.0, -0.3, 0.11, 0.12],
    [5.1, 0.2, 0.14, 0.09],
  ];
  for (const [lon, lat, sx, sy] of landSpecs) {
    const patch = mesh(new THREE.SphereGeometry(0.11, 7, 5), landMat, false, false);
    patch.scale.set(sx / 0.11, sy / 0.11, 0.35);
    const r = globeRadius * 0.96;
    patch.position.set(
      Math.cos(lat) * Math.sin(lon) * r,
      Math.sin(lat) * r,
      Math.cos(lat) * Math.cos(lon) * r,
    );
    patch.lookAt(0, 0, 0);
    globeGroup.add(patch);
  }

  // Orbiting lettering / latitude banner ring (iconic UNIVERSAL band)
  const bannerGroup = new THREE.Group();
  bannerGroup.position.y = 0.68;
  bannerGroup.rotation.z = 0.20;
  g.add(bannerGroup);

  const ringMat = stdMat(C.gold, { roughness: 0.45, metalness: 0.2 });
  const letterMat = stdMat(C.white, { roughness: 0.45 });

  const trackTop = mesh(new THREE.TorusGeometry(globeRadius + 0.085, 0.010, 5, 28), ringMat);
  trackTop.rotation.x = Math.PI / 2;
  trackTop.position.y = 0.042;
  bannerGroup.add(trackTop);

  const trackBot = mesh(new THREE.TorusGeometry(globeRadius + 0.085, 0.010, 5, 28), ringMat);
  trackBot.rotation.x = Math.PI / 2;
  trackBot.position.y = -0.042;
  bannerGroup.add(trackBot);

  // Stylized bold block-letter segments around the band
  const letterGeo = new THREE.BoxGeometry(0.055, 0.068, 0.018);
  const letterCount = 12;
  for (let i = 0; i < letterCount; i++) {
    const ang = (i / letterCount) * Math.PI * 2;
    const block = mesh(letterGeo, letterMat);
    const rr = globeRadius + 0.085;
    block.position.set(Math.sin(ang) * rr, 0, Math.cos(ang) * rr);
    block.rotation.y = ang;
    bannerGroup.add(block);
  }

  g.userData = {
    kind: 'ussGlobe',
    tick: (t: number) => {
      globeGroup.rotation.y = t * 0.45;
      bannerGroup.rotation.y = -t * 0.28;
    },
  };
  return g as Landmark;
}

// 9. Singapore Oceanarium
function buildOceanarium(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.water, 0.04, 24, 1.06, 0.78);

  const plaza = mesh(new THREE.CylinderGeometry(0.62, 0.64, 0.03, 20), stdMat(C.stone, { roughness: 0.8 }), false, true);
  plaza.scale.set(1.04, 1, 0.72);
  plaza.position.set(0, 0.045, -0.04);
  g.add(plaza);

  const roofMat = stdMat(C.white, { roughness: 0.55 });
  const tealGlass = glassMat(C.glassTeal, 0.52);
  const deepGlass = stdMat(C.waterDeep, { roughness: 0.3, metalness: 0.12 });

  // Modern sweeping wave/shell building (2 overlapping curved shells)
  const makeShell = (r: number, sx: number, sy: number, sz: number, x: number, z: number, ry: number) => {
    const shellGroup = new THREE.Group();
    shellGroup.position.set(x, 0.06, z);
    shellGroup.rotation.y = ry;

    const glassCore = mesh(
      new THREE.SphereGeometry(r * 0.92, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      tealGlass,
    );
    glassCore.scale.set(sx, sy, sz);
    shellGroup.add(glassCore);

    // Sweeping white roof cap tilted back like a breaking wave
    const roof = mesh(
      new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.38),
      roofMat,
    );
    roof.scale.set(sx * 1.04, sy * 1.04, sz * 1.04);
    roof.rotation.x = -0.22;
    roof.position.y = 0.02;
    shellGroup.add(roof);

    return shellGroup;
  };

  g.add(makeShell(0.46, 1.15, 0.92, 0.78, -0.10, -0.06, 0.12));
  g.add(makeShell(0.32, 1.08, 0.78, 0.74, 0.30, 0.06, -0.22));

  // Teal entrance arch window facing +z
  const facade = mesh(new THREE.BoxGeometry(0.48, 0.22, 0.08), deepGlass);
  facade.position.set(-0.08, 0.17, 0.26);
  g.add(facade);

  // Iconic Manta Ray gliding above/in front of the wave
  const manta = new THREE.Group();
  manta.position.set(0.06, 0.62, 0.22);
  manta.rotation.set(-0.18, -0.35, 0.12);

  const mantaShape = new THREE.Shape();
  mantaShape.moveTo(0, 0.14);
  mantaShape.lineTo(0.28, -0.02);
  mantaShape.lineTo(0.05, -0.11);
  mantaShape.lineTo(0.012, -0.34);
  mantaShape.lineTo(-0.012, -0.34);
  mantaShape.lineTo(-0.05, -0.11);
  mantaShape.lineTo(-0.28, -0.02);
  mantaShape.closePath();

  const mantaGeo = new THREE.ExtrudeGeometry(mantaShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 1,
  });
  mantaGeo.rotateX(Math.PI / 2);
  const mantaMesh = mesh(mantaGeo, stdMat(C.mantaBlue, { roughness: 0.45 }));
  manta.add(mantaMesh);
  g.add(manta);

  // 2 tiny bright coral reef fish in the front water
  const fishMat = stdMat(C.coral, { roughness: 0.5 });
  for (const [fx, fz, ry] of [[-0.36, 0.34, 0.4], [0.34, 0.36, -0.5]]) {
    const f = mesh(new THREE.SphereGeometry(0.036, 6, 5), fishMat);
    f.scale.set(1.5, 0.85, 0.55);
    f.position.set(fx, 0.055, fz);
    f.rotation.y = ry;
    g.add(f);
  }

  g.userData = {
    kind: 'oceanarium',
    tick: (t: number) => {
      manta.position.y = 0.62 + Math.sin(t * 1.6) * 0.04;
      manta.rotation.z = 0.12 + Math.sin(t * 1.6 + 0.5) * 0.08;
    },
  };
  return g as Landmark;
}

// 10. Sentosa Beach
function buildSentosaBeach(): Landmark {
  const g = new THREE.Group();

  // Base disc split: turquoise ocean on +z, golden sand strip on -z
  const oceanBase = mesh(new THREE.CylinderGeometry(0.72, 0.74, 0.035, 24), waterMat(C.water, 0.92), false, true);
  oceanBase.scale.set(1.06, 1, 0.88);
  oceanBase.position.y = 0.018;
  g.add(oceanBase);

  // Curved sand beach mound on back half
  const sandShape = new THREE.Shape();
  sandShape.moveTo(-0.72, 0.10);
  sandShape.quadraticCurveTo(0, 0.24, 0.72, 0.08);
  sandShape.quadraticCurveTo(0.64, -0.58, 0, -0.60);
  sandShape.quadraticCurveTo(-0.64, -0.58, -0.72, 0.10);
  const sandGeo = new THREE.ExtrudeGeometry(sandShape, { depth: 0.045, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.015, bevelSegments: 1 });
  sandGeo.rotateX(Math.PI / 2);
  const sand = mesh(sandGeo, stdMat(C.sand, { roughness: 0.92 }), false, true);
  sand.position.y = 0.06;
  g.add(sand);

  // Shoreline foam strip
  const foamCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.66, 0.042, 0.12),
    new THREE.Vector3(0, 0.042, 0.26),
    new THREE.Vector3(0.66, 0.042, 0.10),
  );
  const foam = mesh(new THREE.TubeGeometry(foamCurve, 14, 0.018, 4, false), stdMat(C.foam, { roughness: 0.4, transparent: true, opacity: 0.85 }), false, false);
  g.add(foam);

  // 3 Palm trees
  const trunkMat = stdMat(C.wood, { roughness: 0.85 });
  const frondMat = stdMat(C.grass, { roughness: 0.75 });
  const p1 = makePalmTree(0.68, 0.16, 0.14, trunkMat, frondMat);
  p1.position.set(-0.46, 0.05, -0.18);
  g.add(p1);
  const p2 = makePalmTree(0.56, -0.10, 0.16, trunkMat, frondMat);
  p2.position.set(-0.22, 0.05, -0.34);
  g.add(p2);
  const p3 = makePalmTree(0.50, -0.14, 0.10, trunkMat, frondMat);
  p3.position.set(0.46, 0.05, -0.26);
  g.add(p3);

  // 1 Beach Parasol (coral + cream)
  const parasol = new THREE.Group();
  parasol.position.set(-0.04, 0.06, 0.02);
  parasol.rotation.z = -0.14;
  const pole = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.30, 6), stdMat(C.cream));
  pole.position.y = 0.15;
  parasol.add(pole);
  const canopy = mesh(new THREE.ConeGeometry(0.20, 0.09, 8), stdMat(C.coral, { roughness: 0.75 }));
  canopy.position.y = 0.30;
  parasol.add(canopy);
  const canopyTrim = mesh(new THREE.ConeGeometry(0.204, 0.04, 8), stdMat(C.white, { roughness: 0.75 }));
  canopyTrim.position.y = 0.275;
  parasol.add(canopyTrim);
  g.add(parasol);

  // Small Lifeguard Tower (right side)
  const tower = new THREE.Group();
  tower.position.set(0.32, 0.05, -0.02);
  const stiltGeo = new THREE.BoxGeometry(0.024, 0.24, 0.024);
  for (const [sx, sz] of [[-0.08, -0.08], [0.08, -0.08], [-0.08, 0.08], [0.08, 0.08]]) {
    const st = mesh(stiltGeo, trunkMat);
    st.position.set(sx, 0.12, sz);
    tower.add(st);
  }
  const deck = mesh(new THREE.BoxGeometry(0.24, 0.025, 0.24), trunkMat);
  deck.position.y = 0.24;
  tower.add(deck);
  const cabin = mesh(new THREE.BoxGeometry(0.18, 0.16, 0.18), stdMat(C.white, { roughness: 0.65 }));
  cabin.position.y = 0.33;
  tower.add(cabin);
  const roof = mesh(new THREE.ConeGeometry(0.17, 0.09, 4), stdMat(C.coral, { roughness: 0.7 }));
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 0.455;
  tower.add(roof);
  g.add(tower);

  g.userData = {
    kind: 'sentosaBeach',
    tick: (t: number) => {
      foam.position.z = Math.sin(t * 1.8) * 0.02;
    },
  };
  return g as Landmark;
}

// 11. Cable Car
function buildCableCar(): Landmark {
  const g = new THREE.Group();
  addBaseBox(g, 1.54, 0.76, C.grass, 0.04);

  const pylonMat = stdMat(C.steel, { roughness: 0.55, metalness: 0.2 });
  const darkMat = stdMat(C.darkSlate, { roughness: 0.65 });
  const hillMat = stdMat(C.leafMid, { roughness: 0.85 });

  // Two small green mounds under pylons
  const moundGeo = new THREE.ConeGeometry(0.28, 0.14, 10);
  const mL = mesh(moundGeo, hillMat, false, true);
  mL.position.set(-0.56, 0.10, 0);
  g.add(mL);
  const mR = mesh(moundGeo, hillMat, false, true);
  mR.position.set(0.56, 0.10, 0);
  g.add(mR);

  // 2 tall pylons
  const makePylon = (x: number) => {
    const p = new THREE.Group();
    p.position.set(x, 0.12, 0);
    const legGeo = new THREE.CylinderGeometry(0.020, 0.036, 0.94, 6);
    const l1 = mesh(legGeo, pylonMat);
    l1.position.set(0, 0.46, 0.065);
    l1.rotation.x = -0.10;
    p.add(l1);
    const l2 = mesh(legGeo, pylonMat);
    l2.position.set(0, 0.46, -0.065);
    l2.rotation.x = 0.10;
    p.add(l2);
    // Cross-arm at top
    const arm = mesh(new THREE.BoxGeometry(0.07, 0.045, 0.34), pylonMat);
    arm.position.y = 0.91;
    p.add(arm);
    // Sheave wheels
    const wheelGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.025, 10);
    wheelGeo.rotateX(Math.PI / 2);
    for (const wz of [-0.14, 0.14]) {
      const w = mesh(wheelGeo, darkMat);
      w.position.set(0, 0.91, wz);
      p.add(w);
    }
    return p;
  };
  g.add(makePylon(-0.56));
  g.add(makePylon(0.56));

  // Two parallel slightly sagging cables
  const cableCurves: THREE.QuadraticBezierCurve3[] = [];
  for (const cz of [0.14, -0.14]) {
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.56, 1.03, cz),
      new THREE.Vector3(0, 0.93, cz),
      new THREE.Vector3(0.56, 1.03, cz),
    );
    cableCurves.push(curve);
    const cable = mesh(new THREE.TubeGeometry(curve, 16, 0.008, 4, false), darkMat, false, false);
    g.add(cable);
  }

  // 3 colourful hanging gondolas moving along the cables
  const cabinColors = [C.coral, C.gold, C.glassTeal];
  const gondolas: Array<{ group: THREE.Group; lane: number; offset: number }> = [];
  const winMat = stdMat(C.darkSlate, { roughness: 0.3 });

  for (let i = 0; i < 3; i++) {
    const gon = new THREE.Group();
    const hanger = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.11, 4), darkMat);
    hanger.position.y = -0.055;
    gon.add(hanger);
    const cabin = mesh(new THREE.BoxGeometry(0.16, 0.145, 0.11), stdMat(cabinColors[i], { roughness: 0.52 }));
    cabin.position.y = -0.17;
    gon.add(cabin);
    const win = mesh(new THREE.BoxGeometry(0.165, 0.06, 0.08), winMat, false, false);
    win.position.y = -0.155;
    gon.add(win);
    g.add(gon);
    gondolas.push({ group: gon, lane: i % 2, offset: i / 3 });
  }

  g.userData = {
    kind: 'cableCar',
    tick: (t: number) => {
      for (const item of gondolas) {
        const raw = (t * 0.14 + item.offset) % 1;
        // Smoothly glide along front or back cable (ping-pong or directional)
        const u = item.lane === 0 ? raw : 1 - raw;
        cableCurves[item.lane].getPoint(u, item.group.position);
        item.group.rotation.z = Math.sin(t * 2.2 + item.offset * 6) * 0.04;
      }
    },
  };
  return g as Landmark;
}

// 12. Skyline Luge
function buildLuge(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24);

  const hill1Mat = stdMat(C.leafMid, { roughness: 0.85 });
  const hill2Mat = stdMat(C.grassLight, { roughness: 0.85 });
  const trackMat = stdMat(C.terracotta, { roughness: 0.72 });
  const curbMat = stdMat(C.white, { roughness: 0.7 });
  const poleMat = stdMat(C.steel, { roughness: 0.55 });
  const cableMat = stdMat(C.darkSlate, { roughness: 0.6 });

  // Layered hillside rising at back (-z)
  const h1 = mesh(new THREE.ConeGeometry(0.56, 0.68, 10), hill1Mat, true, true);
  h1.scale.set(1.15, 1, 0.95);
  h1.position.set(-0.06, 0.36, -0.14);
  g.add(h1);

  const h2 = mesh(new THREE.ConeGeometry(0.42, 0.44, 9), hill2Mat, true, true);
  h2.position.set(0.24, 0.24, -0.02);
  g.add(h2);

  // Winding coloured luge track curving down the hillside
  const trackPts = [
    new THREE.Vector3(-0.08, 0.66, -0.18),
    new THREE.Vector3(-0.34, 0.50, 0.02),
    new THREE.Vector3(0.18, 0.34, 0.16),
    new THREE.Vector3(-0.22, 0.18, 0.34),
    new THREE.Vector3(0.24, 0.07, 0.48),
  ];
  const trackCurve = new THREE.CatmullRomCurve3(trackPts);
  const trackGeo = new THREE.TubeGeometry(trackCurve, 28, 0.055, 5, false);
  const track = mesh(trackGeo, trackMat);
  track.scale.set(1, 0.42, 1);
  // Shift up slightly so scaling doesn't sink it
  const trackRealPts = trackPts.map((p) => new THREE.Vector3(p.x, p.y / 0.42, p.z));
  const trackRealGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trackRealPts), 28, 0.058, 5, false);
  track.geometry.dispose();
  track.geometry = trackRealGeo;
  g.add(track);

  // White racing stripes / center curb dots + 2 tiny luge carts
  const cartColors = [C.parrotBlue, C.gold];
  const carts: Array<{ m: THREE.Mesh; offset: number }> = [];
  for (let i = 0; i < 2; i++) {
    const cart = mesh(new THREE.BoxGeometry(0.07, 0.045, 0.10), stdMat(cartColors[i], { roughness: 0.55 }));
    g.add(cart);
    carts.push({ m: cart, offset: i * 0.5 });
  }

  // Chairlift poles & diagonal cable on the right side
  const pBot = new THREE.Vector3(0.48, 0.04, 0.38);
  const pTop = new THREE.Vector3(0.12, 0.64, -0.24);

  const postBot = mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.30, 6), poleMat);
  postBot.position.set(pBot.x, pBot.y + 0.15, pBot.z);
  g.add(postBot);
  const postTop = mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.24, 6), poleMat);
  postTop.position.set(pTop.x, pTop.y + 0.12, pTop.z);
  g.add(postTop);

  const liftStart = new THREE.Vector3(pBot.x, pBot.y + 0.29, pBot.z);
  const liftEnd = new THREE.Vector3(pTop.x, pTop.y + 0.23, pTop.z);
  const liftCurve = new THREE.LineCurve3(liftStart, liftEnd);
  const liftCable = mesh(new THREE.TubeGeometry(liftCurve, 6, 0.007, 4, false), cableMat, false, false);
  g.add(liftCable);

  // 3 hanging chairlift seats
  const chairs: THREE.Group[] = [];
  const chairMat = stdMat(C.coral, { roughness: 0.6 });
  for (let i = 0; i < 3; i++) {
    const ch = new THREE.Group();
    const rod = mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.07, 4), cableMat);
    rod.position.y = -0.035;
    ch.add(rod);
    const seat = mesh(new THREE.BoxGeometry(0.065, 0.04, 0.045), chairMat);
    seat.position.y = -0.08;
    ch.add(seat);
    g.add(ch);
    chairs.push(ch);
  }

  // Tiny accent tree
  const accentTree = makeStylizedTree(0.32, 0.10, stdMat(C.woodDark), stdMat(C.leafDark));
  accentTree.position.set(-0.46, 0.04, -0.22);
  g.add(accentTree);

  g.userData = {
    kind: 'luge',
    tick: (t: number) => {
      for (let i = 0; i < chairs.length; i++) {
        const u = (t * 0.18 + i / chairs.length) % 1;
        liftCurve.getPoint(u, chairs[i].position);
      }
      for (const c of carts) {
        const u = (t * 0.22 + c.offset) % 1;
        trackCurve.getPoint(u, c.m.position);
        c.m.position.y += 0.04;
      }
    },
  };
  return g as Landmark;
}

// 13. Singapore Zoo Gate + Giraffe + Elephant
function buildZooGate(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24);

  const path = mesh(new THREE.BoxGeometry(0.34, 0.015, 0.92), stdMat(C.sand, { roughness: 0.9 }), false, true);
  path.position.set(0, 0.042, 0.08);
  g.add(path);

  const woodMat = stdMat(C.woodDark, { roughness: 0.85 });
  const thatchMat = stdMat(C.terracotta, { roughness: 0.85 });
  const leafMat = stdMat(C.leafMid, { roughness: 0.85 });
  const signMat = stdMat(C.gold, { roughness: 0.65 });

  // Tropical entrance arch
  const pGeo = new THREE.CylinderGeometry(0.055, 0.072, 0.54, 7);
  const pL = mesh(pGeo, woodMat);
  pL.position.set(-0.34, 0.31, -0.18);
  g.add(pL);
  const pR = mesh(pGeo, woodMat);
  pR.position.set(0.34, 0.31, -0.18);
  g.add(pR);

  const beam = mesh(new THREE.BoxGeometry(0.84, 0.11, 0.12), woodMat);
  beam.position.set(0, 0.56, -0.18);
  g.add(beam);

  const sign = mesh(new THREE.BoxGeometry(0.46, 0.09, 0.04), signMat);
  sign.position.set(0, 0.57, -0.105);
  g.add(sign);

  // Symmetric gabled thatched tropical roof over arch
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-0.50, 0);
  gableShape.lineTo(0, 0.24);
  gableShape.lineTo(0.50, 0);
  gableShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(gableShape, {
    depth: 0.26,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 1,
  });
  roofGeo.translate(0, 0, -0.13);
  const roof = mesh(roofGeo, thatchMat);
  roof.position.set(0, 0.61, -0.18);
  g.add(roof);

  // Tropical flanking trees
  const t1 = makeStylizedTree(0.42, 0.14, woodMat, leafMat, 'round');
  t1.position.set(-0.52, 0.04, -0.24);
  g.add(t1);
  const t2 = makeStylizedTree(0.38, 0.13, woodMat, stdMat(C.leafDark), 'round');
  t2.position.set(0.52, 0.04, -0.22);
  g.add(t2);

  // Low-poly Giraffe (left-front)
  const giraffe = new THREE.Group();
  giraffe.position.set(-0.28, 0.04, 0.24);
  giraffe.rotation.y = 0.45;
  const gMat = stdMat(C.giraffe, { roughness: 0.75 });
  const spotMat = stdMat(C.woodDark, { roughness: 0.8 });

  const gLegGeo = new THREE.BoxGeometry(0.036, 0.28, 0.036);
  for (const [lx, lz] of [[-0.055, -0.07], [0.055, -0.07], [-0.055, 0.07], [0.055, 0.07]]) {
    const leg = mesh(gLegGeo, gMat);
    leg.position.set(lx, 0.14, lz);
    giraffe.add(leg);
  }
  const gBody = mesh(new THREE.BoxGeometry(0.15, 0.14, 0.24), gMat);
  gBody.position.set(0, 0.30, 0);
  giraffe.add(gBody);
  const gSpot = mesh(new THREE.BoxGeometry(0.158, 0.06, 0.08), spotMat);
  gSpot.position.set(0, 0.31, -0.02);
  giraffe.add(gSpot);
  const gNeck = mesh(new THREE.BoxGeometry(0.065, 0.38, 0.075), gMat);
  gNeck.position.set(0, 0.52, 0.09);
  gNeck.rotation.x = 0.14;
  giraffe.add(gNeck);
  const gHead = mesh(new THREE.BoxGeometry(0.075, 0.07, 0.13), gMat);
  gHead.position.set(0, 0.71, 0.14);
  giraffe.add(gHead);
  for (const hx of [-0.022, 0.022]) {
    const horn = mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.045, 4), spotMat);
    horn.position.set(hx, 0.76, 0.11);
    giraffe.add(horn);
  }
  g.add(giraffe);

  // Low-poly Elephant (right-front)
  const elephant = new THREE.Group();
  elephant.position.set(0.28, 0.04, 0.24);
  elephant.rotation.y = -0.45;
  const eMat = stdMat(C.elephant, { roughness: 0.8 });
  const tuskMat = stdMat(C.white, { roughness: 0.5 });

  const eLegGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.16, 6);
  for (const [lx, lz] of [[-0.075, -0.08], [0.075, -0.08], [-0.075, 0.08], [0.075, 0.08]]) {
    const leg = mesh(eLegGeo, eMat);
    leg.position.set(lx, 0.08, lz);
    elephant.add(leg);
  }
  const eBody = mesh(new THREE.BoxGeometry(0.22, 0.20, 0.28), eMat);
  eBody.position.set(0, 0.23, 0);
  elephant.add(eBody);
  const eHead = mesh(new THREE.BoxGeometry(0.18, 0.18, 0.16), eMat);
  eHead.position.set(0, 0.27, 0.16);
  elephant.add(eHead);
  // Big ears
  const earGeo = new THREE.BoxGeometry(0.03, 0.16, 0.13);
  for (const side of [-1, 1]) {
    const ear = mesh(earGeo, eMat);
    ear.position.set(side * 0.115, 0.28, 0.12);
    ear.rotation.y = side * 0.35;
    elephant.add(ear);
  }
  // Curved trunk
  const trunk = mesh(new THREE.CylinderGeometry(0.035, 0.022, 0.22, 6), eMat);
  trunk.position.set(0, 0.18, 0.26);
  trunk.rotation.x = 0.28;
  elephant.add(trunk);
  // Tiny tusks
  const tuskGeo = new THREE.ConeGeometry(0.014, 0.09, 5);
  for (const side of [-1, 1]) {
    const tusk = mesh(tuskGeo, tuskMat);
    tusk.position.set(side * 0.055, 0.20, 0.25);
    tusk.rotation.x = 1.25;
    elephant.add(tusk);
  }
  g.add(elephant);

  g.userData = { kind: 'zooGate' };
  return g as Landmark;
}

// 14. Bird Paradise Aviary
function buildBirdAviary(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.68, C.grass, 0.04, 24);

  // Small pond on front-left
  const pond = mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.02, 14), waterMat(C.water, 0.92), false, true);
  pond.position.set(-0.20, 0.045, 0.20);
  g.add(pond);

  // Wireframe net aviary dome
  const netMat = stdMat(C.white, { roughness: 0.5, wireframe: true, transparent: true, opacity: 0.72 });
  const netDome = mesh(
    new THREE.SphereGeometry(0.60, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.52),
    netMat,
    false,
    false,
  );
  netDome.scale.set(1, 1.18, 1);
  netDome.position.y = 0.04;
  g.add(netDome);

  // 3 solid slim structural arches + base ring for architectural clarity
  const archMat = stdMat(C.steel, { roughness: 0.55 });
  const baseRing = mesh(new THREE.TorusGeometry(0.60, 0.018, 6, 24), archMat);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.055;
  g.add(baseRing);

  for (let i = 0; i < 3; i++) {
    const angY = (i / 3) * Math.PI;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 12; s++) {
      const a = (s / 12) * Math.PI;
      pts.push(
        new THREE.Vector3(
          Math.cos(a) * 0.605 * Math.cos(angY),
          0.04 + Math.sin(a) * 0.605 * 1.18,
          Math.cos(a) * 0.605 * Math.sin(angY),
        ),
      );
    }
    const arch = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.014, 4, false), archMat);
    g.add(arch);
  }

  // Perch tree inside aviary
  const perchTree = makeStylizedTree(0.46, 0.16, stdMat(C.woodDark), stdMat(C.leafMid), 'round');
  perchTree.position.set(0.18, 0.04, -0.12);
  g.add(perchTree);

  // Pink Flamingo standing by the pond (scaled generously so it pops inside the net)
  const flam = new THREE.Group();
  flam.position.set(-0.20, 0.05, 0.20);
  flam.scale.setScalar(1.22);
  const fPink = stdMat(C.flamingo, { roughness: 0.58 });
  const fBeak = stdMat(C.charcoal, { roughness: 0.5 });

  const fLeg = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.22, 4), fPink);
  fLeg.position.y = 0.11;
  flam.add(fLeg);
  const fBody = mesh(new THREE.SphereGeometry(0.085, 8, 6), fPink);
  fBody.scale.set(0.85, 0.8, 1.35);
  fBody.position.set(0, 0.24, 0);
  flam.add(fBody);
  const fNeck = mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.20, 6), fPink);
  fNeck.position.set(0, 0.36, 0.07);
  fNeck.rotation.x = 0.18;
  flam.add(fNeck);
  const fHead = mesh(new THREE.SphereGeometry(0.036, 7, 5), fPink);
  fHead.position.set(0, 0.45, 0.09);
  flam.add(fHead);
  const fBill = mesh(new THREE.ConeGeometry(0.018, 0.06, 4), fBeak);
  fBill.position.set(0, 0.43, 0.13);
  fBill.rotation.x = 2.0;
  flam.add(fBill);
  g.add(flam);

  // 2 Colourful Parrots (scarlet & blue-gold)
  const makeParrot = (bodyCol: number, wingCol: number) => {
    const p = new THREE.Group();
    const body = mesh(new THREE.SphereGeometry(0.065, 7, 6), stdMat(bodyCol, { roughness: 0.6 }));
    body.scale.set(0.85, 1.25, 0.9);
    p.add(body);
    const tail = mesh(new THREE.ConeGeometry(0.03, 0.14, 4), stdMat(wingCol, { roughness: 0.6 }));
    tail.position.set(0, -0.10, -0.04);
    tail.rotation.x = -0.35;
    p.add(tail);
    const beak = mesh(new THREE.ConeGeometry(0.022, 0.05, 4), stdMat(C.gold));
    beak.position.set(0, 0.04, 0.065);
    beak.rotation.x = 1.6;
    p.add(beak);
    return p;
  };

  const pRed = makeParrot(C.parrotRed, C.parrotYellow);
  pRed.position.set(0.24, 0.42, 0.05);
  pRed.rotation.y = -0.5;
  g.add(pRed);

  const pBlue = makeParrot(C.parrotBlue, C.parrotYellow);
  pBlue.position.set(0.04, 0.34, -0.22);
  pBlue.rotation.y = 0.4;
  g.add(pBlue);

  g.userData = { kind: 'birdAviary' };
  return g as Landmark;
}

// 15. Night Safari
function buildNightSafari(): Landmark {
  const g = new THREE.Group();

  // Moon-ish dark-blue ground disc
  addBaseDisc(g, 0.72, C.nightGround, 0.045, 24);

  const darkTreeMat = stdMat(C.nightTree, { roughness: 0.85 });
  const trunkMat = stdMat(0x3a3230, { roughness: 0.9 });
  const postMat = stdMat(C.charcoal, { roughness: 0.7 });
  const lanternMat = glowMat(C.lanternGlow, C.lanternGlow, 1.1);
  const moonMat = glowMat(0xfff3c4, 0xffe49e, 0.85);

  // Dark forest trees in background
  const t1 = makeStylizedTree(0.52, 0.16, trunkMat, darkTreeMat, 'cone');
  t1.position.set(-0.42, 0.04, -0.26);
  g.add(t1);
  const t2 = makeStylizedTree(0.46, 0.14, trunkMat, darkTreeMat, 'cone');
  t2.position.set(0.40, 0.04, -0.30);
  g.add(t2);
  const t3 = makeStylizedTree(0.36, 0.12, trunkMat, darkTreeMat, 'round');
  t3.position.set(-0.08, 0.04, -0.44);
  g.add(t3);

  // Glowing crescent moon perched at back
  const moon = mesh(new THREE.TorusGeometry(0.11, 0.036, 7, 14, Math.PI * 1.25), moonMat, false, false);
  moon.position.set(0.18, 0.66, -0.34);
  moon.rotation.z = 0.55;
  g.add(moon);

  // 3 Glowing warm lantern posts + warm ground light pools
  const lanternCoords: Array<[number, number]> = [
    [-0.44, 0.24],
    [0.44, 0.20],
    [0.02, -0.14],
  ];
  const poolGlowMat = glowMat(C.lanternGlow, C.lanternGlow, 0.55, { transparent: true, opacity: 0.38 });
  for (const [lx, lz] of lanternCoords) {
    const post = mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.34, 5), postMat);
    post.position.set(lx, 0.21, lz);
    g.add(post);
    const bulb = mesh(new THREE.OctahedronGeometry(0.055, 0), lanternMat, false, false);
    bulb.position.set(lx, 0.40, lz);
    g.add(bulb);
    const lightPool = mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.008, 12), poolGlowMat, false, false);
    lightPool.position.set(lx, 0.048, lz);
    g.add(lightPool);
  }

  // Night Safari Tram (front-left)
  const tram = new THREE.Group();
  tram.position.set(-0.18, 0.045, 0.18);
  tram.rotation.y = 0.28;
  const tramBody = mesh(new THREE.BoxGeometry(0.22, 0.11, 0.42), stdMat(0x526b5c, { roughness: 0.7 }));
  tramBody.position.y = 0.095;
  tram.add(tramBody);
  const tramRoof = mesh(new THREE.BoxGeometry(0.24, 0.028, 0.44), stdMat(C.cream, { roughness: 0.7 }));
  tramRoof.position.y = 0.24;
  tram.add(tramRoof);
  // Roof pillars
  const pilGeo = new THREE.BoxGeometry(0.018, 0.11, 0.018);
  for (const [px, pz] of [[-0.095, -0.18], [0.095, -0.18], [-0.095, 0.18], [0.095, 0.18]]) {
    const pil = mesh(pilGeo, postMat);
    pil.position.set(px, 0.19, pz);
    tram.add(pil);
  }
  // Glowing headlights
  for (const hx of [-0.065, 0.065]) {
    const hl = mesh(new THREE.SphereGeometry(0.022, 6, 5), lanternMat, false, false);
    hl.position.set(hx, 0.10, 0.215);
    tram.add(hl);
  }
  g.add(tram);

  // Low-poly Tiger (front-right)
  const tiger = new THREE.Group();
  tiger.position.set(0.26, 0.045, 0.16);
  tiger.rotation.y = -0.55;
  const tOrange = stdMat(C.tiger, { roughness: 0.7 });
  const tStripe = stdMat(C.charcoal, { roughness: 0.8 });

  const tLegGeo = new THREE.BoxGeometry(0.042, 0.12, 0.042);
  for (const [lx, lz] of [[-0.055, -0.09], [0.055, -0.09], [-0.055, 0.09], [0.055, 0.09]]) {
    const l = mesh(tLegGeo, tOrange);
    l.position.set(lx, 0.06, lz);
    tiger.add(l);
  }
  const tBody = mesh(new THREE.BoxGeometry(0.15, 0.12, 0.28), tOrange);
  tBody.position.set(0, 0.16, 0);
  tiger.add(tBody);
  // Stripes
  for (const sz of [-0.07, 0, 0.07]) {
    const st = mesh(new THREE.BoxGeometry(0.156, 0.124, 0.025), tStripe);
    st.position.set(0, 0.16, sz);
    tiger.add(st);
  }
  const tHead = mesh(new THREE.BoxGeometry(0.13, 0.12, 0.13), tOrange);
  tHead.position.set(0, 0.21, 0.17);
  tiger.add(tHead);
  const tTail = mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.18, 5), tOrange);
  tTail.position.set(0, 0.18, -0.19);
  tTail.rotation.x = -0.7;
  tiger.add(tTail);
  g.add(tiger);

  g.userData = { kind: 'nightSafari' };
  return g as Landmark;
}

// 16. River Wonders (River Boat + Giant Panda)
function buildRiverBoat(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24);

  // Winding turquoise river strip across the disc
  const riverCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, 0.042, 0.14),
    new THREE.Vector3(-0.18, 0.042, 0.30),
    new THREE.Vector3(0.24, 0.042, 0.16),
    new THREE.Vector3(0.62, 0.042, 0.24),
  ]);
  const river = mesh(
    new THREE.TubeGeometry(riverCurve, 18, 0.16, 6, false),
    waterMat(C.water, 0.92),
    false,
    true,
  );
  river.scale.set(1, 0.12, 1);
  river.position.y = 0.036;
  g.add(river);

  // Small river tour boat (brighter hull stripe + crisp canopy)
  const boat = new THREE.Group();
  boat.position.set(-0.22, 0.06, 0.24);
  boat.rotation.y = 0.22;
  const hull = mesh(new THREE.BoxGeometry(0.36, 0.07, 0.17), stdMat(C.wood, { roughness: 0.72 }));
  hull.position.y = 0.032;
  boat.add(hull);
  const stripe = mesh(new THREE.BoxGeometry(0.368, 0.022, 0.174), stdMat(C.coral, { roughness: 0.6 }));
  stripe.position.y = 0.055;
  boat.add(stripe);
  const canopy = mesh(new THREE.BoxGeometry(0.25, 0.028, 0.16), stdMat(C.white, { roughness: 0.6 }));
  canopy.position.y = 0.165;
  boat.add(canopy);
  const postGeo = new THREE.BoxGeometry(0.016, 0.10, 0.016);
  for (const [px, pz] of [[-0.10, -0.062], [0.10, -0.062], [-0.10, 0.062], [0.10, 0.062]]) {
    const p = mesh(postGeo, stdMat(C.woodDark));
    p.position.set(px, 0.11, pz);
    boat.add(p);
  }
  g.add(boat);

  // Giant Panda sitting on the back-right bank
  const panda = new THREE.Group();
  panda.position.set(0.20, 0.04, -0.14);
  panda.rotation.y = -0.35;
  const pWhite = stdMat(C.white, { roughness: 0.72 });
  const pBlack = stdMat(C.charcoal, { roughness: 0.75 });
  const bambooMat = stdMat(C.grassLight, { roughness: 0.7 });

  // Chubby white belly & black shoulder band
  const belly = mesh(new THREE.SphereGeometry(0.18, 10, 8), pWhite);
  belly.scale.set(1.0, 1.05, 0.95);
  belly.position.y = 0.18;
  panda.add(belly);

  const shoulders = mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.10, 10), pBlack);
  shoulders.position.y = 0.28;
  panda.add(shoulders);

  // Sitting black legs sticking forward
  const legGeo = new THREE.SphereGeometry(0.068, 7, 6);
  for (const side of [-1, 1]) {
    const leg = mesh(legGeo, pBlack);
    leg.scale.set(0.9, 0.85, 1.3);
    leg.position.set(side * 0.11, 0.07, 0.13);
    panda.add(leg);
    const arm = mesh(new THREE.SphereGeometry(0.058, 7, 5), pBlack);
    arm.scale.set(0.85, 1.25, 0.9);
    arm.position.set(side * 0.16, 0.24, 0.08);
    arm.rotation.x = -0.5;
    panda.add(arm);
  }

  // Round white head + black ears + eye patches
  const head = mesh(new THREE.SphereGeometry(0.14, 10, 8), pWhite);
  head.position.set(0, 0.43, 0.02);
  panda.add(head);

  const earGeo = new THREE.SphereGeometry(0.048, 7, 5);
  const eyeGeo = new THREE.SphereGeometry(0.032, 6, 5);
  for (const side of [-1, 1]) {
    const ear = mesh(earGeo, pBlack);
    ear.position.set(side * 0.11, 0.54, 0.0);
    panda.add(ear);
    const eye = mesh(eyeGeo, pBlack, false, false);
    eye.scale.set(1.0, 1.25, 0.5);
    eye.position.set(side * 0.052, 0.44, 0.135);
    panda.add(eye);
  }
  const nose = mesh(new THREE.SphereGeometry(0.022, 6, 5), pBlack, false, false);
  nose.position.set(0, 0.40, 0.155);
  panda.add(nose);

  // Bamboo stalk held by panda
  const stalk = mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.34, 5), bambooMat);
  stalk.position.set(0.11, 0.28, 0.16);
  stalk.rotation.z = -0.25;
  panda.add(stalk);
  g.add(panda);

  // Background bamboo clump
  for (const [bx, bz, bh] of [[-0.22, -0.34, 0.56], [-0.14, -0.38, 0.48], [-0.28, -0.28, 0.42], [0.46, -0.22, 0.52]]) {
    const b = mesh(new THREE.CylinderGeometry(0.018, 0.022, bh, 5), bambooMat);
    b.position.set(bx, 0.04 + bh / 2, bz);
    g.add(b);
  }

  g.userData = {
    kind: 'riverBoat',
    tick: (t: number) => {
      boat.position.y = 0.06 + Math.sin(t * 2.0) * 0.012;
      boat.rotation.z = Math.sin(t * 1.7) * 0.04;
    },
  };
  return g as Landmark;
}

// 17. Rainforest Wild
function buildRainforest(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.leafDark, 0.04, 24);

  const trunkMat = stdMat(C.woodDark, { roughness: 0.88 });
  const leaf1 = stdMat(C.grass, { roughness: 0.82 });
  const leaf2 = stdMat(C.leafMid, { roughness: 0.85 });
  const leaf3 = stdMat(C.leafDark, { roughness: 0.88 });
  const woodBridge = stdMat(C.sand, { roughness: 0.72 });
  const ropeMat = stdMat(C.white, { roughness: 0.65 });

  // 6 dense tall jungle trees
  const treeSpecs: Array<[number, number, number, number, 'umbrella' | 'round', THREE.Material]> = [
    [-0.44, -0.14, 1.06, 0.28, 'umbrella', leaf1],
    [0.02, -0.32, 1.12, 0.30, 'umbrella', leaf2],
    [0.44, -0.08, 0.98, 0.26, 'umbrella', leaf1],
    [-0.32, 0.32, 0.76, 0.21, 'round', leaf2],
    [0.36, 0.30, 0.72, 0.20, 'round', leaf3],
    [-0.04, 0.08, 0.62, 0.18, 'round', leaf3],
  ];

  for (const [x, z, h, r, st, lm] of treeSpecs) {
    const tr = makeStylizedTree(h, r, trunkMat, lm, st);
    tr.position.set(x, 0.04, z);
    g.add(tr);
  }

  // Elevated canopy walkway / treetop bridge curving between the 3 tall trees
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.44, 0.56, -0.14),
    new THREE.Vector3(-0.22, 0.52, 0.14),
    new THREE.Vector3(0.04, 0.55, 0.22),
    new THREE.Vector3(0.28, 0.52, 0.12),
    new THREE.Vector3(0.44, 0.54, -0.08),
  ]);
  const walkway = mesh(new THREE.TubeGeometry(bridgeCurve, 20, 0.032, 5, false), woodBridge);
  g.add(walkway);

  // Handrail line above walkway
  const railPts = bridgeCurve.getPoints(16).map((p) => p.clone().add(new THREE.Vector3(0, 0.055, 0)));
  const rail = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 16, 0.008, 4, false), ropeMat, false, false);
  g.add(rail);

  // Treehouse platform rings at the two outer bridge anchors
  const platGeo = new THREE.CylinderGeometry(0.11, 0.10, 0.035, 8);
  for (const [px, py, pz] of [[-0.44, 0.55, -0.14], [0.44, 0.53, -0.08]]) {
    const pl = mesh(platGeo, woodBridge);
    pl.position.set(px, py, pz);
    g.add(pl);
  }

  g.userData = { kind: 'rainforest' };
  return g as Landmark;
}

// 18. Botanic Gardens Bandstand + Swan Lake
function buildBandstand(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24);

  // Small rolling hillock for the bandstand (back-left)
  const hill = mesh(
    new THREE.SphereGeometry(0.46, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.45),
    stdMat(C.grassLight, { roughness: 0.85 }),
    false,
    true,
  );
  hill.scale.set(1.05, 0.45, 1.0);
  hill.position.set(-0.10, 0.02, -0.12);
  g.add(hill);

  // Swan Lake pond (front-right)
  const pond = mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.025, 16), waterMat(C.water, 0.92), false, true);
  pond.scale.set(1.15, 1, 0.85);
  pond.position.set(0.24, 0.04, 0.28);
  g.add(pond);

  // White Octagonal Victorian Gazebo (Bandstand)
  const gazebo = new THREE.Group();
  gazebo.position.set(-0.10, 0.20, -0.12);
  const whiteMat = stdMat(C.white, { roughness: 0.55 });
  const roofMat = stdMat(C.slate, { roughness: 0.65 });

  // Stepped octagonal base
  const step1 = mesh(new THREE.CylinderGeometry(0.27, 0.29, 0.05, 8), stdMat(C.cream, { roughness: 0.75 }));
  step1.position.y = 0.025;
  gazebo.add(step1);
  const step2 = mesh(new THREE.CylinderGeometry(0.23, 0.25, 0.05, 8), whiteMat);
  step2.position.y = 0.075;
  gazebo.add(step2);

  // 8 slender white columns
  const colGeo = new THREE.CylinderGeometry(0.014, 0.016, 0.28, 6);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const col = mesh(colGeo, whiteMat);
    col.position.set(Math.cos(ang) * 0.20, 0.24, Math.sin(ang) * 0.20);
    gazebo.add(col);
  }

  // Cornice + octagonal pitched roof + finial
  const cornice = mesh(new THREE.CylinderGeometry(0.25, 0.23, 0.04, 8), whiteMat);
  cornice.position.y = 0.39;
  gazebo.add(cornice);

  const roof = mesh(new THREE.ConeGeometry(0.29, 0.19, 8), roofMat);
  roof.position.y = 0.505;
  gazebo.add(roof);

  const finial = mesh(new THREE.CylinderGeometry(0.008, 0.018, 0.09, 6), whiteMat);
  finial.position.y = 0.63;
  gazebo.add(finial);
  g.add(gazebo);

  // Heritage trees framing the gazebo
  const trunkMat = stdMat(C.woodDark);
  const t1 = makeStylizedTree(0.46, 0.15, trunkMat, stdMat(C.leafMid), 'umbrella');
  t1.position.set(-0.48, 0.04, -0.02);
  g.add(t1);
  const t2 = makeStylizedTree(0.42, 0.14, trunkMat, stdMat(C.leafDark), 'round');
  t2.position.set(0.38, 0.04, -0.26);
  g.add(t2);

  // White Swan gliding on Swan Lake (scaled generously for readability)
  const swan = new THREE.Group();
  swan.position.set(0.24, 0.06, 0.28);
  swan.scale.setScalar(1.25);
  const sBody = mesh(new THREE.SphereGeometry(0.062, 8, 6), whiteMat);
  sBody.scale.set(0.85, 0.72, 1.35);
  sBody.position.y = 0.025;
  swan.add(sBody);
  const sNeck = mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.11, 6), whiteMat);
  sNeck.position.set(0, 0.09, 0.055);
  sNeck.rotation.x = -0.2;
  swan.add(sNeck);
  const sHead = mesh(new THREE.SphereGeometry(0.024, 6, 5), whiteMat);
  sHead.position.set(0, 0.145, 0.065);
  swan.add(sHead);
  const sBeak = mesh(new THREE.ConeGeometry(0.011, 0.032, 4), stdMat(C.terracotta));
  sBeak.position.set(0, 0.14, 0.092);
  sBeak.rotation.x = Math.PI / 2;
  swan.add(sBeak);
  g.add(swan);

  g.userData = {
    kind: 'bandstand',
    tick: (t: number) => {
      const ang = t * 0.55;
      swan.position.x = 0.24 + Math.cos(ang) * 0.10;
      swan.position.z = 0.28 + Math.sin(ang) * 0.07;
      swan.rotation.y = -ang;
    },
  };
  return g as Landmark;
}

// 19. National Orchid Garden
function buildOrchid(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.68, C.grass, 0.04, 24);

  const stemMat = stdMat(C.leafDark, { roughness: 0.75 });
  const petalPink = stdMat(C.orchidPink, { roughness: 0.55 });
  const petalPurple = stdMat(C.orchidPurple, { roughness: 0.55 });
  const lipGold = stdMat(C.gold, { roughness: 0.5 });

  // Helper for stylized 5-petal orchid blossom
  const makeOrchidFlower = (scale: number) => {
    const fl = new THREE.Group();
    const petalGeo = new THREE.SphereGeometry(0.14 * scale, 7, 5);
    petalGeo.scale(1.0, 1.35, 0.24);
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + Math.PI / 10;
      const p = mesh(petalGeo, i % 2 === 0 ? petalPink : petalPurple);
      p.position.set(Math.cos(ang) * 0.15 * scale, Math.sin(ang) * 0.15 * scale, 0);
      p.rotation.z = ang - Math.PI / 2;
      fl.add(p);
    }
    const lip = mesh(new THREE.SphereGeometry(0.075 * scale, 7, 5), lipGold);
    lip.scale.set(1.1, 1.25, 0.65);
    lip.position.z = 0.03 * scale;
    fl.add(lip);
    return fl;
  };

  // Arching main orchid stem + hero flower
  const stem1Curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.22, 0.04, 0.05),
    new THREE.Vector3(-0.30, 0.54, 0.0),
    new THREE.Vector3(-0.10, 0.80, 0.14),
  );
  g.add(mesh(new THREE.TubeGeometry(stem1Curve, 12, 0.020, 5, false), stemMat));

  const fl1 = makeOrchidFlower(1.15);
  fl1.position.set(-0.10, 0.80, 0.14);
  fl1.rotation.set(-0.35, 0.25, 0);
  g.add(fl1);

  // Secondary orchid stem + companion flower
  const stem2Curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.26, 0.04, -0.06),
    new THREE.Vector3(-0.42, 0.38, -0.14),
    new THREE.Vector3(-0.34, 0.56, 0.06),
  );
  g.add(mesh(new THREE.TubeGeometry(stem2Curve, 10, 0.016, 5, false), stemMat));

  const fl2 = makeOrchidFlower(0.78);
  fl2.position.set(-0.34, 0.56, 0.06);
  fl2.rotation.set(-0.3, -0.35, 0);
  g.add(fl2);

  // Basal orchid leaves
  const leafGeo = new THREE.ConeGeometry(0.07, 0.28, 4);
  leafGeo.scale(1, 1, 0.25);
  for (const ang of [-0.6, 0.4, 2.2, 3.2]) {
    const lf = mesh(leafGeo, stdMat(C.leafMid));
    lf.position.set(-0.22 + Math.cos(ang) * 0.12, 0.10, 0.0 + Math.sin(ang) * 0.12);
    lf.rotation.set(Math.sin(ang) * 1.1, 0, -Math.cos(ang) * 1.1);
    g.add(lf);
  }

  // Small Glasshouse (Cool House) on right side
  const gh = new THREE.Group();
  gh.position.set(0.28, 0.04, -0.06);
  gh.rotation.y = -0.25;
  const ghGlass = glassMat(C.glassBlue, 0.45);
  const ghFrame = stdMat(C.white, { roughness: 0.55 });

  const ghBase = mesh(new THREE.BoxGeometry(0.42, 0.06, 0.34), stdMat(C.stone));
  ghBase.position.y = 0.03;
  gh.add(ghBase);

  const ghWalls = mesh(new THREE.BoxGeometry(0.38, 0.22, 0.30), ghGlass);
  ghWalls.position.y = 0.17;
  gh.add(ghWalls);

  // Arched glass roof
  const ghRoof = mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.39, 10, 1, false, 0, Math.PI), ghGlass);
  ghRoof.rotation.z = Math.PI / 2;
  ghRoof.position.y = 0.28;
  gh.add(ghRoof);

  // White structural frame ribs
  for (const rx of [-0.19, 0, 0.19]) {
    const arch = mesh(new THREE.TorusGeometry(0.162, 0.010, 4, 12, Math.PI), ghFrame);
    arch.rotation.y = Math.PI / 2;
    arch.position.set(rx, 0.28, 0);
    gh.add(arch);
  }
  // Tiny plants inside Cool House
  const innerPlant = mesh(new THREE.DodecahedronGeometry(0.08, 0), stdMat(C.grassLight), false, false);
  innerPlant.position.set(0, 0.12, 0);
  gh.add(innerPlant);
  g.add(gh);

  g.userData = { kind: 'orchid' };
  return g as Landmark;
}

// 20. Children's Garden (Treehouse + Slide + Water-Play Fountain)
function buildChildrenGarden(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.72, C.grass, 0.04, 24);

  const trunkMat = stdMat(C.woodDark, { roughness: 0.85 });
  const woodMat = stdMat(C.wood, { roughness: 0.8 });
  const leafMat = stdMat(C.grassLight, { roughness: 0.8 });
  const roofMat = stdMat(C.coral, { roughness: 0.7 });
  const slideMat = stdMat(C.gold, { roughness: 0.5 });

  // Treehouse (back-left)
  const th = new THREE.Group();
  th.position.set(-0.20, 0.04, -0.14);
  const trunk = mesh(new THREE.CylinderGeometry(0.09, 0.13, 0.42, 7), trunkMat);
  trunk.position.y = 0.21;
  th.add(trunk);

  const deck = mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.04, 8), woodMat);
  deck.position.y = 0.40;
  th.add(deck);

  const hut = mesh(new THREE.BoxGeometry(0.26, 0.22, 0.24), stdMat(C.cream, { roughness: 0.75 }));
  hut.position.y = 0.53;
  th.add(hut);

  const hutRoof = mesh(new THREE.ConeGeometry(0.25, 0.16, 4), roofMat);
  hutRoof.rotation.y = Math.PI / 4;
  hutRoof.position.y = 0.72;
  th.add(hutRoof);

  // Leafy tree canopy peeking behind/above treehouse
  const canopy = mesh(new THREE.IcosahedronGeometry(0.22, 1), leafMat);
  canopy.position.set(-0.14, 0.68, -0.14);
  th.add(canopy);
  g.add(th);

  // Playful yellow slide curving down from treehouse toward front-left
  const slideCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.08, 0.44, 0.02),
    new THREE.Vector3(-0.18, 0.26, 0.22),
    new THREE.Vector3(-0.34, 0.08, 0.36),
  ]);
  const slide = mesh(new THREE.TubeGeometry(slideCurve, 12, 0.042, 5, false), slideMat);
  g.add(slide);

  // Small water-play splash fountain (front-right)
  const pad = mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.03, 16), waterMat(C.water, 0.9), false, true);
  pad.position.set(0.26, 0.05, 0.18);
  g.add(pad);
  const nozzle = mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.08, 8), stdMat(C.white));
  nozzle.position.set(0.26, 0.08, 0.18);
  g.add(nozzle);

  // 4 playful water arcs + animated spray drops
  const sprayMat = glowMat(C.white, C.foam, 0.35, { transparent: true, opacity: 0.85 });
  const arcCurves: THREE.QuadraticBezierCurve3[] = [];
  const drops: THREE.Mesh[] = [];
  const dropGeo = new THREE.SphereGeometry(0.022, 6, 5);

  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0.26, 0.12, 0.18),
      new THREE.Vector3(0.26 + Math.cos(ang) * 0.11, 0.38, 0.18 + Math.sin(ang) * 0.11),
      new THREE.Vector3(0.26 + Math.cos(ang) * 0.20, 0.06, 0.18 + Math.sin(ang) * 0.20),
    );
    arcCurves.push(curve);
    const arc = mesh(new THREE.TubeGeometry(curve, 10, 0.010, 4, false), stdMat(C.foam, { transparent: true, opacity: 0.72 }), false, false);
    g.add(arc);
    const d = mesh(dropGeo, sprayMat, false, false);
    g.add(d);
    drops.push(d);
  }

  g.userData = {
    kind: 'childrenGarden',
    tick: (t: number) => {
      for (let i = 0; i < drops.length; i++) {
        const u = (t * 1.3 + i * 0.25) % 1;
        arcCurves[i].getPoint(u, drops[i].position);
      }
    },
  };
  return g as Landmark;
}

// 21. Changi Control Tower + Small Plane
function buildControlTower(): Landmark {
  const g = new THREE.Group();
  addBaseBox(g, 1.44, 0.96, C.stone, 0.04);

  // Runway tarmac strip on front
  const runway = mesh(new THREE.BoxGeometry(1.38, 0.012, 0.30), stdMat(C.darkSlate, { roughness: 0.85 }), false, true);
  runway.position.set(0, 0.045, 0.24);
  g.add(runway);
  const dashMat = stdMat(C.white, { roughness: 0.7 });
  for (const dx of [-0.46, -0.15, 0.16, 0.47]) {
    const dash = mesh(new THREE.BoxGeometry(0.16, 0.015, 0.028), dashMat, false, false);
    dash.position.set(dx, 0.047, 0.24);
    g.add(dash);
  }

  // Iconic Changi Control Tower (back-left)
  const tower = new THREE.Group();
  tower.position.set(-0.26, 0.04, -0.16);
  const whiteMat = stdMat(C.white, { roughness: 0.55 });
  const creamMat = stdMat(C.cream, { roughness: 0.65 });
  const cabGlass = stdMat(0x2d4a63, { roughness: 0.22, metalness: 0.2 });
  const redMat = stdMat(C.coral, { roughness: 0.6 });

  // Flared base
  const base = mesh(new THREE.CylinderGeometry(0.12, 0.20, 0.14, 12), creamMat);
  base.position.y = 0.07;
  tower.add(base);

  // Tall slender shaft (balanced height ~1.30 total)
  const shaft = mesh(new THREE.CylinderGeometry(0.088, 0.105, 0.70, 12), whiteMat);
  shaft.position.y = 0.48;
  tower.add(shaft);

  // Signature Changi rounded/chamfered double-drum control cab
  const lowerDrum = mesh(new THREE.CylinderGeometry(0.21, 0.11, 0.12, 16), whiteMat);
  lowerDrum.position.y = 0.88;
  tower.add(lowerDrum);

  const windowBand = mesh(new THREE.CylinderGeometry(0.22, 0.21, 0.10, 16), cabGlass);
  windowBand.position.y = 0.99;
  tower.add(windowBand);

  const upperCap = mesh(new THREE.CylinderGeometry(0.13, 0.22, 0.08, 16), whiteMat);
  upperCap.position.y = 1.08;
  tower.add(upperCap);

  // Radar dome & red-white spire
  const radome = mesh(new THREE.SphereGeometry(0.065, 10, 8), whiteMat);
  radome.position.y = 1.15;
  tower.add(radome);
  const spire = mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.13, 6), redMat);
  spire.position.y = 1.24;
  tower.add(spire);
  g.add(tower);

  // Cute stylized airplane taking off / banking above runway
  const plane = new THREE.Group();
  plane.position.set(0.26, 0.36, 0.20);
  plane.rotation.set(0.08, -0.35, 0.24);

  const fuselage = mesh(new THREE.CylinderGeometry(0.052, 0.038, 0.52, 10), whiteMat);
  fuselage.rotation.z = Math.PI / 2;
  plane.add(fuselage);

  const nose = mesh(new THREE.SphereGeometry(0.052, 8, 6), whiteMat);
  nose.scale.set(1.4, 1, 1);
  nose.position.x = 0.26;
  plane.add(nose);

  const wing = mesh(new THREE.BoxGeometry(0.14, 0.02, 0.52), stdMat(C.parrotBlue, { roughness: 0.48 }));
  wing.position.set(0.02, -0.01, 0);
  plane.add(wing);

  const tailFin = mesh(new THREE.BoxGeometry(0.10, 0.13, 0.02), stdMat(C.coral, { roughness: 0.5 }));
  tailFin.position.set(-0.22, 0.065, 0);
  tailFin.rotation.z = 0.25;
  plane.add(tailFin);

  const hStab = mesh(new THREE.BoxGeometry(0.06, 0.014, 0.20), whiteMat);
  hStab.position.set(-0.22, 0.01, 0);
  plane.add(hStab);
  g.add(plane);

  g.userData = {
    kind: 'controlTower',
    tick: (t: number) => {
      plane.position.y = 0.34 + Math.sin(t * 1.8) * 0.03;
      plane.rotation.z = 0.24 + Math.sin(t * 1.4) * 0.05;
    },
  };
  return g as Landmark;
}

// 22. Supertree Observatory (single grand supertree + glowing top platform)
function buildObservatory(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.56, C.grass, 0.04, 22);

  const mats = {
    core: stdMat(C.supertreeDark, { roughness: 0.7 }),
    rib: stdMat(C.supertreePink, { roughness: 0.55 }),
    foliage: stdMat(C.leafMid, { roughness: 0.85 }),
    canopy: stdMat(C.supertreePink, { roughness: 0.6 }),
    glow: glowMat(C.supertreeGlow, C.supertreeGlow, 0.95),
  };

  // Taller single hero supertree with richer 12-rib lattice
  const tree = makeSingleSupertree(1.10, 0.42, 12, mats);
  tree.position.y = 0.04;
  g.add(tree);

  // Glowing Observatory Platform / Disc perched prominently on top
  const platGlow = glowMat(C.lanternGlow, C.lanternGlow, 1.05);
  const deck = mesh(new THREE.CylinderGeometry(0.36, 0.31, 0.075, 18), platGlow);
  deck.position.y = 1.19;
  g.add(deck);

  // Glass rooftop pavilion
  const pavGlass = glassMat(C.glassBlue, 0.55);
  const pav = mesh(new THREE.CylinderGeometry(0.20, 0.22, 0.095, 14), pavGlass);
  pav.position.y = 1.27;
  g.add(pav);

  const pavRoof = mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.028, 14), stdMat(C.white, { roughness: 0.5 }));
  pavRoof.position.y = 1.33;
  g.add(pavRoof);

  g.userData = { kind: 'observatory' };
  return g as Landmark;
}

// 23. OCBC Skyway (curving walkway between two supertrees)
function buildSkyway(): Landmark {
  const g = new THREE.Group();
  addBaseBox(g, 1.52, 0.86, C.grass, 0.04);

  const mats = {
    core: stdMat(C.supertreeDark, { roughness: 0.7 }),
    rib: stdMat(C.supertreePink, { roughness: 0.6 }),
    foliage: stdMat(C.leafMid, { roughness: 0.85 }),
    canopy: stdMat(C.supertreePink, { roughness: 0.65 }),
    glow: glowMat(C.supertreeGlow, C.supertreeGlow, 0.9),
  };

  const stL = makeSingleSupertree(1.10, 0.28, 8, mats);
  stL.position.set(-0.52, 0.04, -0.06);
  g.add(stL);

  const stR = makeSingleSupertree(1.04, 0.26, 8, mats);
  stR.position.set(0.52, 0.04, -0.06);
  g.add(stR);

  // Elevated curving walkway sweeping gracefully forward (+z)
  const deckCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.52, 0.58, -0.06),
    new THREE.Vector3(0, 0.56, 0.34),
    new THREE.Vector3(0.52, 0.56, -0.06),
  );
  const deckMat = stdMat(C.ivory, { roughness: 0.6 });
  const deck = mesh(new THREE.TubeGeometry(deckCurve, 20, 0.042, 6, false), deckMat);
  deck.scale.set(1, 0.35, 1);
  // Keep vertical alignment exact
  const deckPts = deckCurve.getPoints(16).map((p) => new THREE.Vector3(p.x, p.y / 0.35, p.z));
  deck.geometry.dispose();
  deck.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(deckPts), 20, 0.045, 6, false);
  g.add(deck);

  // Glowing golden handrail along the skyway
  const railPts = deckCurve.getPoints(16).map((p) => p.clone().add(new THREE.Vector3(0, 0.048, 0)));
  const railMat = glowMat(C.lanternGlow, C.lanternGlow, 0.75);
  const rail = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 18, 0.011, 4, false), railMat, false, false);
  g.add(rail);

  // Suspension cables from canopies down to the curved walkway
  const cableMat = stdMat(C.steel, { roughness: 0.5 });
  const cablePairs: Array<[THREE.Vector3, number]> = [
    [new THREE.Vector3(-0.34, 1.04, 0.08), 0.28],
    [new THREE.Vector3(-0.28, 1.06, 0.06), 0.42],
    [new THREE.Vector3(0.28, 1.00, 0.06), 0.58],
    [new THREE.Vector3(0.34, 0.98, 0.08), 0.72],
  ];
  for (const [top, u] of cablePairs) {
    const bot = deckCurve.getPoint(u);
    const c = mesh(new THREE.TubeGeometry(new THREE.LineCurve3(top, bot), 2, 0.006, 4, false), cableMat, false, false);
    g.add(c);
  }

  g.userData = { kind: 'skyway' };
  return g as Landmark;
}

// 24. Generic Tropical Tree Cluster
function buildTreeCluster(): Landmark {
  const g = new THREE.Group();
  addBaseDisc(g, 0.58, C.grass, 0.04, 20);

  const trunkMat = stdMat(C.woodDark, { roughness: 0.85 });
  const leaf1 = stdMat(C.grassLight, { roughness: 0.82 });
  const leaf2 = stdMat(C.leafMid, { roughness: 0.85 });
  const leaf3 = stdMat(C.leafDark, { roughness: 0.88 });

  const specs: Array<[number, number, number, number, 'umbrella' | 'round' | 'cone', THREE.Material]> = [
    [-0.14, -0.10, 0.84, 0.25, 'umbrella', leaf2],
    [0.22, -0.14, 0.72, 0.21, 'round', leaf1],
    [-0.24, 0.22, 0.56, 0.17, 'round', leaf3],
    [0.14, 0.24, 0.62, 0.18, 'cone', leaf2],
  ];

  for (const [x, z, h, r, st, lm] of specs) {
    const tr = makeStylizedTree(h, r, trunkMat, lm, st);
    tr.position.set(x, 0.04, z);
    g.add(tr);
  }

  // Cute palm accent
  const palm = makePalmTree(0.60, 0.10, 0.08, stdMat(C.wood), leaf1);
  palm.position.set(0.32, 0.04, 0.08);
  g.add(palm);

  // Two small decorative boulders
  const rockMat = stdMat(C.warmGrey, { roughness: 0.9 });
  const r1 = mesh(new THREE.DodecahedronGeometry(0.075, 0), rockMat);
  r1.scale.set(1.2, 0.7, 1.0);
  r1.position.set(-0.04, 0.06, 0.34);
  g.add(r1);

  g.userData = { kind: 'treeCluster' };
  return g as Landmark;
}

// ============================================================================
// PUBLIC API
// ============================================================================

export function makeLandmark(kind: LandmarkKind): Landmark {
  switch (kind) {
    case 'mbs':
      return buildMBS();
    case 'supertrees':
      return buildSupertrees();
    case 'flowerDome':
      return buildFlowerDome();
    case 'cloudForest':
      return buildCloudForest();
    case 'flyer':
      return buildFlyer();
    case 'merlion':
      return buildMerlion();
    case 'jewel':
      return buildJewel();
    case 'ussGlobe':
      return buildUssGlobe();
    case 'oceanarium':
      return buildOceanarium();
    case 'sentosaBeach':
      return buildSentosaBeach();
    case 'cableCar':
      return buildCableCar();
    case 'luge':
      return buildLuge();
    case 'zooGate':
      return buildZooGate();
    case 'birdAviary':
      return buildBirdAviary();
    case 'nightSafari':
      return buildNightSafari();
    case 'riverBoat':
      return buildRiverBoat();
    case 'rainforest':
      return buildRainforest();
    case 'bandstand':
      return buildBandstand();
    case 'orchid':
      return buildOrchid();
    case 'childrenGarden':
      return buildChildrenGarden();
    case 'controlTower':
      return buildControlTower();
    case 'observatory':
      return buildObservatory();
    case 'skyway':
      return buildSkyway();
    case 'treeCluster':
      return buildTreeCluster();
  }
}

const _tmpColor = new THREE.Color();
const _glowColor = new THREE.Color();

function forEachStatefulMat(lm: Landmark, fn: (mat: StatefulMaterial, orig: SavedMatState) => void): void {
  const seen = new Set<THREE.Material>();
  lm.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || seen.has(m)) continue;
      seen.add(m);
      if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
        const orig = m.userData.orig as SavedMatState | undefined;
        if (orig) fn(m, orig);
      }
    }
  });
}

export function setLandmarkState(
  lm: Landmark,
  state: 'on' | 'free' | 'off',
  color?: THREE.ColorRepresentation,
  strength?: number,
): void {
  const s = Math.max(0, Math.min(1, strength ?? 1));
  if (color !== undefined) {
    _glowColor.set(color);
  } else {
    _glowColor.setHex(0xe8833a);
  }

  forEachStatefulMat(lm, (mat, orig) => {
    if (state === 'free') {
      mat.color.setHex(orig.color);
      mat.emissive.setHex(orig.emissive);
      mat.emissiveIntensity = orig.emissiveIntensity;
      mat.opacity = orig.opacity;
      mat.transparent = orig.transparent;
      mat.needsUpdate = true;
    } else if (state === 'on') {
      mat.color.setHex(orig.color);
      mat.opacity = orig.opacity;
      mat.transparent = orig.transparent;
      if (orig.alwaysGlow) {
        mat.emissive.setHex(orig.emissive).lerp(_glowColor, 0.35 * s);
        mat.emissiveIntensity = Math.max(orig.emissiveIntensity, orig.emissiveIntensity + 0.35 * s);
      } else {
        mat.emissive.copy(_glowColor);
        mat.emissiveIntensity = 0.42 * s;
      }
      mat.needsUpdate = true;
    } else {
      // 'off': desaturated grey-ish, slightly transparent (~0.55)
      _tmpColor.setHex(orig.color);
      const lum = _tmpColor.r * 0.299 + _tmpColor.g * 0.587 + _tmpColor.b * 0.114;
      const gVal = lum * 0.55 + 0.34;
      mat.color.setRGB(gVal * 0.96, gVal * 0.98, gVal * 1.02);
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
      mat.transparent = true;
      mat.opacity = Math.min(orig.opacity, 0.55);
      mat.needsUpdate = true;
    }
  });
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
