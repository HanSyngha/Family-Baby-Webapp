// 싱가포르 랜드마크 건축 미니어처 — 도시·센토사·창이 (heroCity.ts)
// 공용 도우미는 landmarks3d.ts 에서 import 하여 사용.

import * as THREE from 'three';
import {
  stdMat,
  glowMat,
  glassMat,
  mesh,
  type Landmark,
} from './landmarks3d';

// ============================================================================
// SHARED PROCEDURAL HELPERS (deterministic PRNG, materials, organic geometry)
// ============================================================================

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Restrained architectural diorama material palette
// Concrete 0.85/0, White facade 0.55/0, Wood 0.75/0, Foliage 0.9/0,
// Steel 0.38/0.7, Opaque window 0.12/0.1, Water 0.12/0.
const MAT = {
  concreteLight: () => stdMat(0xdad4c9, { roughness: 0.85, metalness: 0 }),
  concreteMid: () => stdMat(0xbdb7ac, { roughness: 0.85, metalness: 0 }),
  concreteDark: () => stdMat(0x8a867e, { roughness: 0.85, metalness: 0 }),
  asphalt: () => stdMat(0x4a5057, { roughness: 0.88, metalness: 0 }),
  whiteWall: () => stdMat(0xf1eee7, { roughness: 0.55, metalness: 0 }),
  ivoryWall: () => stdMat(0xe6dfd3, { roughness: 0.58, metalness: 0 }),
  stoneWarm: () => stdMat(0xd4c9b8, { roughness: 0.84, metalness: 0 }),
  stoneDark: () => stdMat(0x6e7377, { roughness: 0.85, metalness: 0 }),
  woodDeck: () => stdMat(0xa97d54, { roughness: 0.75, metalness: 0 }),
  woodPale: () => stdMat(0xc49c70, { roughness: 0.75, metalness: 0 }),
  woodDark: () => stdMat(0x6c4c33, { roughness: 0.78, metalness: 0 }),
  steelLight: () => stdMat(0xcbd3da, { roughness: 0.38, metalness: 0.7 }),
  steelMid: () => stdMat(0x8e99a4, { roughness: 0.38, metalness: 0.7 }),
  steelDark: () => stdMat(0x424d58, { roughness: 0.38, metalness: 0.7 }),
  brass: () => stdMat(0xc7a768, { roughness: 0.34, metalness: 0.75 }),
  bronze: () => stdMat(0x7d684f, { roughness: 0.38, metalness: 0.7 }),
  windowGlass: () => stdMat(0x233a4e, { roughness: 0.12, metalness: 0.1 }),
  windowDeep: () => stdMat(0x192b3b, { roughness: 0.12, metalness: 0.1 }),
  clearGlass: (hex = 0x9ecae0) => glassMat(hex, 0.36),
  waterClear: (hex = 0x4ca9c4) =>
    stdMat(hex, { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.6 }),
  foamOpaque: () => stdMat(0xf2f7fa, { roughness: 0.3, metalness: 0 }),
  foamSoft: () => stdMat(0xe2eef4, { roughness: 0.38, metalness: 0 }),
  mistGlass: () => glassMat(0xeaf5fb, 0.34),
  redAccent: () => stdMat(0xc24c3e, { roughness: 0.52, metalness: 0.05 }),
  leafPalette: () => [
    stdMat(0x2f5a34, { roughness: 0.9, metalness: 0 }),
    stdMat(0x3f713e, { roughness: 0.9, metalness: 0 }),
    stdMat(0x548548, { roughness: 0.9, metalness: 0 }),
    stdMat(0x6c9954, { roughness: 0.9, metalness: 0 }),
  ],
  meadow: () => stdMat(0x6b9454, { roughness: 0.9, metalness: 0 }),
};

/** Watertight perturbed icosahedron (detail 1 = 80 tris) for lush organic foliage puffs. */
function makeFoliageGeo(radius: number, seed: number, sx = 1, sy = 0.85, sz = 1, amp = 0.18): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 1);
  const pos = geo.getAttribute('position');
  const rng = makeRng(seed);
  const offsetMap = new Map<string, number>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
    let k = offsetMap.get(key);
    if (k === undefined) {
      const wave =
        Math.sin(x * 7.3 + seed) * 0.35 +
        Math.cos(y * 8.1 - seed * 0.7) * 0.35 +
        (rng() * 2 - 1) * 0.65;
      k = 1 + wave * amp;
      offsetMap.set(key, k);
    }
    pos.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Add a slender cylinder strut directly between two 3D points (no wasted hidden end caps). */
function addStrut(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
  radialSegs = 5,
  cast = true,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegs, 1, true);
  const m = mesh(geo, mat, cast, false);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(m);
  return m;
}

/** Thin beveled architectural plinth disc (<= 0.025 height, never a bulky toy puck). */
function addThinDisc(
  parent: THREE.Object3D,
  radius: number,
  height: number,
  mat: THREE.Material,
  segs = 40,
  scaleX = 1,
  scaleZ = 1,
  yOffset = 0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(radius * 0.99, radius, height, segs);
  const m = mesh(geo, mat, false, true);
  m.position.y = yOffset + height * 0.5;
  m.scale.set(scaleX, 1, scaleZ);
  parent.add(m);
  return m;
}

/** Smooth open-ended beveled ring using LatheGeometry. */
function makeBeveledRingGeo(
  rIn: number,
  rOut: number,
  yBot: number,
  yTop: number,
  segs = 40,
  chamfer = 0.005,
): THREE.BufferGeometry {
  const c = Math.min(chamfer, (rOut - rIn) * 0.3, (yTop - yBot) * 0.3);
  const pts = [
    new THREE.Vector2(rOut, yBot),
    new THREE.Vector2(rOut, yTop - c),
    new THREE.Vector2(rOut - c, yTop),
    new THREE.Vector2(rIn + c, yTop),
    new THREE.Vector2(rIn, yTop - c),
    new THREE.Vector2(rIn, yBot),
  ];
  return new THREE.LatheGeometry(pts, segs);
}

// ============================================================================
// 1. JEWEL CHANGI AIRPORT
// Real architecture (Safdie Architects):
// - Wide, low-slung toroidal glass-and-steel shell (approx 1 : 0.86 oval plan,
//   sleek flattened vaulted shoulder dipping cleanly into an inverted central
//   funnel oculus).
// - Dense crisp triangular diagrid steel lattice (white-silver structural ribs
//   forming true counter-spiraling triangles + horizontal ring purlins).
// - Stepped stone/concrete base drum with 4 cardinal glazed terminal portals.
// - Lush multi-tiered Shiseido Forest Valley inside (concentric curved pale
//   concrete terraces + deep rainforest canopy puffs + Canopy Bridge + Skytrain).
// - Dramatic central HSBC Rain Vortex plunging from the oculus into a slate
//   catch basin with bright frothy aerated white water core & billowing mist.
// ============================================================================
export function buildJewel(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(701);

  const concrete = MAT.concreteLight();
  const concreteDark = MAT.concreteDark();
  const whiteSteel = MAT.whiteWall();
  const steelMat = MAT.steelLight();
  const windowM = MAT.windowGlass();
  const domeGlass = MAT.clearGlass(0x9bcce3);
  const poolBedM = stdMat(0x113347, { roughness: 0.72, metalness: 0 });
  const waterTopM = MAT.waterClear(0x4ca9c4);
  const foamM = MAT.foamOpaque();
  const foamSoftM = MAT.foamSoft();
  const mistM = MAT.mistGlass();
  const leaves = [
    stdMat(0x234c29, { roughness: 0.9, metalness: 0 }),
    stdMat(0x326434, { roughness: 0.9, metalness: 0 }),
    stdMat(0x477b40, { roughness: 0.9, metalness: 0 }),
    stdMat(0x61914d, { roughness: 0.9, metalness: 0 }),
  ];
  const trunkM = MAT.woodDark();

  const RX = 0.73;
  const RZ = 0.625;
  const zRatio = RZ / RX;

  // Ultra-thin oval plinth (0.016 high)
  addThinDisc(g, RX + 0.018, 0.016, concrete, 36, 1, zRatio, 0);

  // Single unified stepped lower perimeter drum + cornice via LatheGeometry
  const drumPts = [
    new THREE.Vector2(RX * 1.0, 0.016),
    new THREE.Vector2(RX * 0.992, 0.036),
    new THREE.Vector2(RX * 0.985, 0.038),
    new THREE.Vector2(RX * 0.985, 0.078),
    new THREE.Vector2(RX * 1.008, 0.082),
    new THREE.Vector2(RX * 1.008, 0.098),
    new THREE.Vector2(RX * 0.955, 0.102),
  ];
  const drum = mesh(new THREE.LatheGeometry(drumPts, 36), concrete, true, true);
  drum.scale.set(1, 1, zRatio);
  g.add(drum);

  // Recessed dark glass band wrapping the lower concourse perimeter
  const concourseGlass = mesh(
    new THREE.CylinderGeometry(RX * 0.989, RX * 0.989, 0.036, 36, 1, true),
    windowM,
    false,
    false,
  );
  concourseGlass.scale.set(1, 1, zRatio);
  concourseGlass.position.y = 0.058;
  g.add(concourseGlass);

  // 4 cardinal entrance / terminal link canopies (N, S, E, W)
  for (const ang of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    const px = Math.cos(ang) * RX * 0.98;
    const pz = Math.sin(ang) * RZ * 0.98;
    const portal = new THREE.Group();
    portal.position.set(px, 0.016, pz);
    portal.rotation.y = -ang + Math.PI / 2;
    const pRoof = mesh(new THREE.BoxGeometry(0.175, 0.015, 0.072), whiteSteel);
    pRoof.position.set(0, 0.068, 0.025);
    portal.add(pRoof);
    const pGlass = mesh(new THREE.BoxGeometry(0.146, 0.058, 0.048), windowM);
    pGlass.position.set(0, 0.031, 0.014);
    portal.add(pGlass);
    for (const sx of [-0.07, 0.07]) {
      const pier = mesh(new THREE.BoxGeometry(0.013, 0.064, 0.06), concreteDark);
      pier.position.set(sx, 0.033, 0.02);
      portal.add(pier);
    }
    g.add(portal);
  }

  // ---- Interior Central Catch Pool + Unified Stepped Shiseido Forest Amphitheater ----
  const poolBed = mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.014, 28), poolBedM, false, true);
  poolBed.position.y = 0.023;
  g.add(poolBed);
  const poolWater = mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.008, 28), waterTopM, false, false);
  poolWater.position.y = 0.038;
  g.add(poolWater);

  // Single unified stepped amphitheater bowl (4 clean terraces inside + architectural gallery walls outside!)
  const amphPts = [
    new THREE.Vector2(0.15, 0.02),
    new THREE.Vector2(0.152, 0.052),
    new THREE.Vector2(0.185, 0.052),
    new THREE.Vector2(0.19, 0.088),
    new THREE.Vector2(0.275, 0.092),
    new THREE.Vector2(0.28, 0.155),
    new THREE.Vector2(0.365, 0.16),
    new THREE.Vector2(0.37, 0.225),
    new THREE.Vector2(0.455, 0.23),
    new THREE.Vector2(0.46, 0.285),
    new THREE.Vector2(0.56, 0.288),
    new THREE.Vector2(0.565, 0.24),
    new THREE.Vector2(0.625, 0.235),
    new THREE.Vector2(0.63, 0.165),
    new THREE.Vector2(0.675, 0.16),
    new THREE.Vector2(0.68, 0.095),
  ];
  const amphitheater = mesh(new THREE.LatheGeometry(amphPts, 28), concrete, false, true);
  amphitheater.scale.set(1, 1, zRatio);
  g.add(amphitheater);

  // Recessed interior retail/gallery glass bands visible behind the lower outer dome
  for (const [gr, gy, gh] of [
    [0.678, 0.128, 0.036],
    [0.628, 0.20, 0.036],
  ]) {
    const band = mesh(new THREE.CylinderGeometry(gr, gr, gh, 28, 1, true), windowM, false, false);
    band.scale.set(1, 1, zRatio);
    band.position.y = gy;
    g.add(band);
  }

  // Dark soil / moss forest floor skin hugging the terraced slope (single lathe)
  const mossPts = [
    new THREE.Vector2(0.195, 0.092),
    new THREE.Vector2(0.282, 0.158),
    new THREE.Vector2(0.372, 0.228),
    new THREE.Vector2(0.462, 0.288),
    new THREE.Vector2(0.558, 0.292),
  ];
  const mossSlope = mesh(new THREE.LatheGeometry(mossPts, 24), leaves[0], false, true);
  mossSlope.scale.set(1, 1, zRatio);
  g.add(mossSlope);

  // Lush multi-tone perturbed tropical forest canopy clusters (28 rich puffs spanning inner to outer terraces)
  const treeRings: Array<{ count: number; rMin: number; rMax: number; yBase: number; rPuff: number }> = [
    { count: 7, rMin: 0.21, rMax: 0.27, yBase: 0.108, rPuff: 0.080 },
    { count: 10, rMin: 0.31, rMax: 0.39, yBase: 0.185, rPuff: 0.088 },
    { count: 11, rMin: 0.43, rMax: 0.54, yBase: 0.258, rPuff: 0.084 },
  ];
  let puffSeed = 100;
  for (const ring of treeRings) {
    for (let i = 0; i < ring.count; i++) {
      const ang = ((i + (rng() - 0.5) * 0.45) / ring.count) * Math.PI * 2;
      const rad = ring.rMin + rng() * (ring.rMax - ring.rMin);
      const px = Math.cos(ang) * rad;
      const pz = Math.sin(ang) * rad * zRatio;
      const pr = ring.rPuff * (0.84 + rng() * 0.34);
      const sy = 0.78 + rng() * 0.34;
      const py = ring.yBase + pr * sy * 0.68;

      if (i % 3 === 0) {
        const tk = mesh(new THREE.CylinderGeometry(0.007, 0.011, 0.07, 5, 1, true), trunkM, false, false);
        tk.position.set(px, ring.yBase + 0.025, pz);
        g.add(tk);
      }

      const puff = mesh(
        makeFoliageGeo(pr, puffSeed++, 1.12, sy, 1.04, 0.22),
        leaves[Math.floor(rng() * leaves.length)],
        false,
        true,
      );
      puff.position.set(px, py, pz);
      g.add(puff);
    }
  }

  // Iconic Jewel Canopy Bridge + Skytrain Viaduct Beam arching across upper interior canyon
  const bridgePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const u = i / 10;
    const x = -0.35 + u * 0.70;
    const z = -0.21 - Math.sin(u * Math.PI) * 0.045;
    const y = 0.32 + Math.sin(u * Math.PI) * 0.024;
    bridgePts.push(new THREE.Vector3(x, y, z));
  }
  const bridgeDeck = mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(bridgePts.map((p) => new THREE.Vector3(p.x, p.y / 0.32, p.z))),
      12,
      0.016,
      4,
      false,
    ),
    steelMat,
    false,
    false,
  );
  bridgeDeck.scale.set(1, 0.32, 1);
  g.add(bridgeDeck);

  // Subtle elevated Skytrain guideway beam threading through the front-side foliage
  const skytrainBeam = mesh(new THREE.BoxGeometry(0.86, 0.018, 0.028), concrete, false, false);
  skytrainBeam.position.set(0.0, 0.265, 0.28);
  skytrainBeam.rotation.y = 0.06;
  g.add(skytrainBeam);
  // Miniature sleek Skytrain carriage gliding on the beam
  const trainCar = mesh(new THREE.BoxGeometry(0.13, 0.032, 0.032), whiteSteel, false, false);
  trainCar.position.set(0.16, 0.29, 0.27);
  trainCar.rotation.y = 0.06;
  g.add(trainCar);
  const trainWin = mesh(new THREE.BoxGeometry(0.11, 0.014, 0.034), windowM, false, false);
  trainWin.position.set(0.16, 0.294, 0.27);
  trainWin.rotation.y = 0.06;
  g.add(trainWin);

  // ---- Central HSBC Rain Vortex (fluted opaque aerated waterfall core + misty shroud + foam pool) ----
  const vortexProfile: Array<[number, number]> = [
    [0.064, 0.032],
    [0.048, 0.11],
    [0.040, 0.22],
    [0.048, 0.31],
    [0.084, 0.368],
    [0.132, 0.402],
  ];
  // Build sculpted fluted waterfall column (single custom mesh with crisp vertical water ribbons)
  const vRadSegs = 28;
  const vPos: number[] = [];
  const vIdx: number[] = [];
  for (let j = 0; j < vortexProfile.length; j++) {
    const [r0, y] = vortexProfile[j];
    const fluteAmp = j === 0 || j === vortexProfile.length - 1 ? 0.002 : 0.0045;
    for (let i = 0; i <= vRadSegs; i++) {
      const ang = (i / vRadSegs) * Math.PI * 2;
      const r = r0 + fluteAmp * Math.cos(ang * 10 + j * 0.4);
      vPos.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
    }
  }
  const vStride = vRadSegs + 1;
  for (let j = 0; j < vortexProfile.length - 1; j++) {
    for (let i = 0; i < vRadSegs; i++) {
      const a = j * vStride + i;
      const b = a + 1;
      const c = (j + 1) * vStride + i;
      const d = c + 1;
      vIdx.push(a, c, b);
      vIdx.push(b, c, d);
    }
  }
  const vortexGeo = new THREE.BufferGeometry();
  vortexGeo.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
  vortexGeo.setIndex(vIdx);
  vortexGeo.computeVertexNormals();
  g.add(mesh(vortexGeo, foamM, false, false));

  // Translucent glossy water shroud around core
  const vortexSheathPts = vortexProfile.map(([r, y]) => new THREE.Vector2(r + 0.011, y));
  g.add(mesh(new THREE.LatheGeometry(vortexSheathPts, 24), mistM, false, false));

  // Billowing white splash foam & mist rings at base of waterfall
  const splashBase = mesh(new THREE.TorusGeometry(0.072, 0.020, 7, 24), foamM, false, false);
  splashBase.rotation.x = Math.PI / 2;
  splashBase.scale.set(1, 1, 0.65);
  splashBase.position.y = 0.044;
  g.add(splashBase);

  const splashRing2 = mesh(new THREE.TorusGeometry(0.112, 0.0085, 5, 24), foamSoftM, false, false);
  splashRing2.rotation.x = Math.PI / 2;
  splashRing2.scale.set(1, 1, 0.48);
  splashRing2.position.y = 0.042;
  g.add(splashRing2);

  // ---- Wide Flattened Toroidal Glass Dome + Crisp Triangular Diagrid ----
  // Sleeker, authentically wide-and-low Jewel profile (peak y = 0.485, funnel dip to 0.398)
  const profileRadii: Array<[number, number]> = [
    [0.72, 0.095],
    [0.705, 0.20],
    [0.645, 0.325],
    [0.525, 0.43],
    [0.375, 0.485],
    [0.245, 0.468],
    [0.168, 0.43],
    [0.132, 0.398],
  ];

  const glassDome = mesh(
    new THREE.LatheGeometry(
      profileRadii.map(([r, y]) => new THREE.Vector2(r, y)),
      36,
    ),
    domeGlass,
    false,
    false,
  );
  glassDome.scale.set(1, 1, zRatio);
  g.add(glassDome);

  // Crisp metallic compression ring + subtle cascading water lip at the oculus opening
  const oculusRing = mesh(new THREE.TorusGeometry(0.135, 0.010, 6, 32), whiteSteel, true, false);
  oculusRing.rotation.x = Math.PI / 2;
  oculusRing.scale.set(1, zRatio, 0.85);
  oculusRing.position.y = 0.402;
  g.add(oculusRing);

  const waterLip = mesh(new THREE.TorusGeometry(0.122, 0.008, 5, 24), foamM, false, false);
  waterLip.rotation.x = Math.PI / 2;
  waterLip.scale.set(1, 1, 0.65);
  waterLip.position.y = 0.398;
  g.add(waterLip);

  // True Triangular Diagrid Steel Lattice (staggered alternating rings + exact node-to-node hoops!)
  const spline2d = new THREE.SplineCurve(profileRadii.map(([r, y]) => new THREE.Vector2(r, y)));
  const tiers = 5;
  const nSegs = 20;
  const ringNodes: THREE.Vector3[][] = [];

  for (let j = 0; j <= tiers; j++) {
    const t = j / tiers;
    const p2 = spline2d.getPoint(t);
    const r = p2.x * 1.005;
    const y = p2.y + 0.002;
    const phase = (j % 2) * (Math.PI / nSegs);
    const nodes: THREE.Vector3[] = [];
    for (let i = 0; i < nSegs; i++) {
      const ang = (i / nSegs) * Math.PI * 2 + phase;
      nodes.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r * zRatio));
    }
    ringNodes.push(nodes);

    // Exact node-to-node horizontal ring purlins (3-sided crisp steel ribs -> exact alignment + huge tri savings!)
    if (j > 0 && j < tiers) {
      const hoopR = j >= tiers - 1 ? 0.0042 : 0.0048;
      for (let i = 0; i < nSegs; i++) {
        addStrut(g, nodes[i], nodes[(i + 1) % nSegs], hoopR, whiteSteel, 3, true);
      }
    }
  }

  for (let j = 0; j < tiers; j++) {
    const rowA = ringNodes[j];
    const rowB = ringNodes[j + 1];
    const shift = j % 2 === 0 ? 0 : 1;
    const strutR = j >= tiers - 1 ? 0.004 : 0.005;
    for (let i = 0; i < nSegs; i++) {
      const a = rowA[i];
      const b1 = rowB[(i + nSegs - (1 - shift)) % nSegs];
      const b2 = rowB[(i + shift) % nSegs];
      addStrut(g, a, b1, strutR, whiteSteel, 3, true);
      addStrut(g, a, b2, strutR, whiteSteel, 3, true);
    }
  }

  g.userData = { kind: 'jewel' };
  return g as Landmark;
}

// ============================================================================
// 2. CHANGI AIRPORT CONTROL TOWER
// Real architecture (78m icon):
// - Slender white cylindrical concrete shaft with subtle architectural flutes
//   rising from a stepped circular glazed podium & sleek curved airport plaza.
// - Signature Changi stacked overhanging circular saucer rings stepping
//   dramatically outward below the control cab, separated by recessed dark
//   mechanical shadow bands.
// - Cantilevered circular catwalk gallery with fine steel guardrail.
// - Outward-canted panoramic dark blue-grey control room glazing with slender
//   inclined mullions, wafer-crisp beveled roof, spherical radome, and tall
//   red-and-white aviation obstruction mast.
// ============================================================================
export function buildControlTower(): Landmark {
  const g = new THREE.Group();

  const concrete = MAT.concreteLight();
  const concreteMid = MAT.concreteMid();
  const concreteDark = MAT.concreteDark();
  const asphalt = MAT.asphalt();
  const whiteWall = MAT.whiteWall();
  const ivoryWall = MAT.ivoryWall();
  const woodAccent = MAT.woodDeck();
  const steel = MAT.steelLight();
  const steelDark = MAT.steelDark();
  const cabGlass = MAT.windowGlass();
  const darkRecess = MAT.windowDeep();
  const redAccent = MAT.redAccent();
  const leaves = MAT.leafPalette();

  // Sleek rounded-stadium architectural airport plaza (ultra-thin 0.015, never a chunky box)
  const plazaShape = new THREE.Shape();
  const pw = 0.56;
  const pd = 0.37;
  const cr = 0.14;
  plazaShape.moveTo(-pw + cr, -pd);
  plazaShape.lineTo(pw - cr, -pd);
  plazaShape.quadraticCurveTo(pw, -pd, pw, -pd + cr);
  plazaShape.lineTo(pw, pd - cr);
  plazaShape.quadraticCurveTo(pw, pd, pw - cr, pd);
  plazaShape.lineTo(-pw + cr, pd);
  plazaShape.quadraticCurveTo(-pw, pd, -pw, pd - cr);
  plazaShape.lineTo(-pw, -pd + cr);
  plazaShape.quadraticCurveTo(-pw, -pd, -pw + cr, -pd);

  const plazaGeo = new THREE.ExtrudeGeometry(plazaShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.006,
    bevelSegments: 1,
    curveSegments: 12,
  });
  plazaGeo.rotateX(Math.PI / 2);
  const plinth = mesh(plazaGeo, concreteMid, false, true);
  plinth.position.set(0, 0.016, 0.01);
  g.add(plinth);

  // Sleek dark airport boulevard apron spanning the front edge cleanly with pale stone curbs
  const apronShape = new THREE.Shape();
  const aw = 0.54;
  apronShape.moveTo(-aw + 0.06, -0.085);
  apronShape.lineTo(aw - 0.06, -0.085);
  apronShape.quadraticCurveTo(aw, -0.085, aw, -0.025);
  apronShape.lineTo(aw, 0.025);
  apronShape.quadraticCurveTo(aw, 0.085, aw - 0.06, 0.085);
  apronShape.lineTo(-aw + 0.06, 0.085);
  apronShape.quadraticCurveTo(-aw, 0.085, -aw, 0.025);
  apronShape.lineTo(-aw, -0.025);
  apronShape.quadraticCurveTo(-aw, -0.085, -aw + 0.06, -0.085);
  const apronGeo = new THREE.ExtrudeGeometry(apronShape, { depth: 0.004, bevelEnabled: false, curveSegments: 8 });
  apronGeo.rotateX(Math.PI / 2);
  const apron = mesh(apronGeo, asphalt, false, true);
  apron.position.set(0, 0.021, 0.22);
  g.add(apron);

  const centerLine = mesh(new THREE.BoxGeometry(0.92, 0.0025, 0.008), stdMat(0xcfa64c, { roughness: 0.72, metalness: 0 }), false, false);
  centerLine.position.set(0, 0.0225, 0.22);
  g.add(centerLine);
  // Crisp white curb/shoulder guide stripes
  for (const sz of [0.152, 0.288]) {
    const shoulder = mesh(new THREE.BoxGeometry(0.94, 0.002, 0.005), ivoryWall, false, false);
    shoulder.position.set(0, 0.0225, sz);
    g.add(shoulder);
  }

  // Sleek Changi terminal concourse wing flanking tower (+x) with ribbed roof, skylight monitor & warm timber soffit
  const wing = new THREE.Group();
  wing.position.set(0.24, 0.016, -0.09);
  const wingGlass = mesh(new THREE.BoxGeometry(0.46, 0.098, 0.25), cabGlass, true, true);
  wingGlass.position.y = 0.049;
  wing.add(wingGlass);
  const wingSoffit = mesh(new THREE.BoxGeometry(0.51, 0.008, 0.31), woodAccent, false, false);
  wingSoffit.position.y = 0.098;
  wing.add(wingSoffit);
  const wingRoof = mesh(new THREE.BoxGeometry(0.52, 0.018, 0.32), whiteWall, true, true);
  wingRoof.position.y = 0.11;
  wing.add(wingRoof);
  // Glazed clerestory skylight monitor along roof center
  const skylight = mesh(new THREE.BoxGeometry(0.36, 0.016, 0.09), cabGlass, false, false);
  skylight.position.set(0.02, 0.125, -0.01);
  wing.add(skylight);
  const skylightCap = mesh(new THREE.BoxGeometry(0.38, 0.007, 0.105), whiteWall, true, false);
  skylightCap.position.set(0.02, 0.136, -0.01);
  wing.add(skylightCap);
  // Subtle architectural roof ribs
  for (let i = -3; i <= 3; i++) {
    const rib = mesh(new THREE.BoxGeometry(0.01, 0.007, 0.29), concrete, false, false);
    rib.position.set(i * 0.068, 0.122, 0);
    wing.add(rib);
  }
  for (let i = 0; i < 6; i++) {
    const mx = -0.20 + i * 0.08;
    const mul = mesh(new THREE.BoxGeometry(0.008, 0.10, 0.256), steel, false, false);
    mul.position.set(mx, 0.05, 0);
    wing.add(mul);
    if (i % 2 === 0) {
      const col = mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.098, 6, 1, true), steel);
      col.position.set(mx, 0.049, 0.14);
      wing.add(col);
    }
  }
  g.add(wing);

  // Subtle tropical boulevard greenery + slender airport lamp standards
  let seed = 410;
  for (const [tx, tz, tr] of [
    [-0.43, -0.02, 0.054],
    [-0.38, -0.22, 0.06],
    [-0.29, -0.26, 0.046],
    [0.44, 0.05, 0.044],
  ]) {
    const planter = mesh(new THREE.CylinderGeometry(tr * 1.15, tr * 1.2, 0.018, 14), concreteDark, false, true);
    planter.position.set(tx, 0.025, tz);
    g.add(planter);
    const bush = mesh(makeFoliageGeo(tr, seed++, 1.05, 0.78, 1.05, 0.18), leaves[seed % leaves.length], true, true);
    bush.position.set(tx, 0.032 + tr * 0.65, tz);
    g.add(bush);
  }
  for (const lx of [-0.34, 0.34]) {
    const pole = mesh(new THREE.CylinderGeometry(0.003, 0.004, 0.09, 6, 1, true), steel);
    pole.position.set(lx, 0.062, 0.11);
    g.add(pole);
    const arm = mesh(new THREE.BoxGeometry(0.006, 0.004, 0.026), steel);
    arm.position.set(lx, 0.106, 0.122);
    g.add(arm);
  }

  // ---- HERO: CHANGI CONTROL TOWER ----
  const tower = new THREE.Group();
  tower.position.set(-0.12, 0.016, -0.07);
  g.add(tower);

  // 1. Stepped circular architectural base podium (y = 0..0.18)
  const pod1 = mesh(new THREE.CylinderGeometry(0.205, 0.22, 0.028, 36), concrete, true, true);
  pod1.position.y = 0.014;
  tower.add(pod1);

  const lobbyGlass = mesh(new THREE.CylinderGeometry(0.16, 0.166, 0.08, 36), cabGlass, true, false);
  lobbyGlass.position.y = 0.066;
  tower.add(lobbyGlass);

  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const col = mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.082, 6, 1, true), whiteWall);
    col.position.set(Math.cos(ang) * 0.178, 0.068, Math.sin(ang) * 0.178);
    tower.add(col);
  }

  // Smooth flared concrete podium canopy & sweeping neck collar (real Changi smooth trumpet skirt)
  const skirtPts = [
    new THREE.Vector2(0.196, 0.104),
    new THREE.Vector2(0.198, 0.124),
    new THREE.Vector2(0.185, 0.132),
    new THREE.Vector2(0.138, 0.155),
    new THREE.Vector2(0.102, 0.195),
    new THREE.Vector2(0.082, 0.245),
    new THREE.Vector2(0.070, 0.80),
  ];
  const shaftCore = mesh(new THREE.LatheGeometry(skirtPts, 40), whiteWall, true, true);
  tower.add(shaftCore);

  // Crisp subtle vertical architectural concrete ribs (slimmer, refined — real Changi shaft articulation)
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const pBot = new THREE.Vector3(Math.cos(ang) * 0.081, 0.245, Math.sin(ang) * 0.081);
    const pTop = new THREE.Vector3(Math.cos(ang) * 0.069, 0.80, Math.sin(ang) * 0.069);
    addStrut(tower, pBot, pTop, 0.0042, ivoryWall, 4, false);
  }

  // Subtle horizontal expansion-joint concrete rings along the slender shaft
  for (const ry of [0.36, 0.49, 0.62, 0.74]) {
    const t = (ry - 0.245) / (0.80 - 0.245);
    const r = 0.082 * (1 - t) + 0.070 * t + 0.004;
    const band = mesh(new THREE.CylinderGeometry(r, r, 0.008, 36, 1, true), concreteMid, false, false);
    band.position.y = ry;
    tower.add(band);
  }

  // 2. Signature Changi Double-Saucer Stacked Overhanging Rings (y = 0.78..0.965)
  // Smoothly flaring concrete saucer tiers with deep dark louvered shadow bands!
  const stackRings: Array<{ y: number; rBot: number; rTop: number; h: number; louverR: number; louverH: number }> = [
    { y: 0.785, rBot: 0.074, rTop: 0.118, h: 0.025, louverR: 0.094, louverH: 0.022 },
    { y: 0.832, rBot: 0.105, rTop: 0.164, h: 0.026, louverR: 0.136, louverH: 0.026 },
    { y: 0.884, rBot: 0.146, rTop: 0.208, h: 0.028, louverR: 0.178, louverH: 0.026 },
    { y: 0.938, rBot: 0.186, rTop: 0.238, h: 0.026, louverR: 0.204, louverH: 0.016 },
  ];
  for (const sr of stackRings) {
    const ringGeo = new THREE.LatheGeometry(
      [
        new THREE.Vector2(sr.rBot * 0.92, sr.y),
        new THREE.Vector2(sr.rTop, sr.y + sr.h * 0.62),
        new THREE.Vector2(sr.rTop, sr.y + sr.h),
        new THREE.Vector2(sr.louverR, sr.y + sr.h),
      ],
      40,
    );
    tower.add(mesh(ringGeo, whiteWall, true, true));

    const louver = mesh(
      new THREE.CylinderGeometry(sr.louverR, sr.louverR, sr.louverH, 36, 1, true),
      darkRecess,
      false,
      false,
    );
    louver.position.y = sr.y + sr.h + sr.louverH * 0.5;
    tower.add(louver);
  }

  // Radial concrete structural fins supporting the sweeping saucer cantilever
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const pA = new THREE.Vector3(Math.cos(ang) * 0.074, 0.77, Math.sin(ang) * 0.074);
    const pB = new THREE.Vector3(Math.cos(ang) * 0.205, 0.915, Math.sin(ang) * 0.205);
    addStrut(tower, pA, pB, 0.005, concreteMid, 4, true);
  }

  // 3. External Catwalk Balcony & Guardrail around Control Cab (y = 0.964)
  const catwalk = mesh(
    makeBeveledRingGeo(0.184, 0.252, 0.96, 0.976, 44, 0.003),
    concrete,
    true,
    true,
  );
  tower.add(catwalk);

  for (const ry of [1.006, 0.991]) {
    const rail = mesh(new THREE.TorusGeometry(0.249, 0.0026, 4, 40), steel, false, false);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = ry;
    tower.add(rail);
  }
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    const post = mesh(new THREE.CylinderGeometry(0.0024, 0.0024, 0.032, 4, 1, true), steel, false, false);
    post.position.set(Math.cos(ang) * 0.249, 0.992, Math.sin(ang) * 0.249);
    tower.add(post);
  }

  // 4. Outward-Canted Panoramic Control Room Glass + Inclined Mullions (y = 0.976..1.072)
  const cabWall = mesh(
    new THREE.CylinderGeometry(0.228, 0.190, 0.096, 40, 1, true),
    cabGlass,
    true,
    false,
  );
  cabWall.position.y = 1.024;
  tower.add(cabWall);

  const cabSill = mesh(new THREE.CylinderGeometry(0.194, 0.194, 0.012, 36, 1, true), steelDark, false, false);
  cabSill.position.y = 0.981;
  tower.add(cabSill);

  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    const pBot = new THREE.Vector3(Math.cos(ang) * 0.192, 0.976, Math.sin(ang) * 0.192);
    const pTop = new THREE.Vector3(Math.cos(ang) * 0.23, 1.072, Math.sin(ang) * 0.23);
    addStrut(tower, pBot, pTop, 0.0036, steel, 4, false);
  }

  // 5. Crisp Wafer-Beveled Overhanging Cab Roof with Dark Shadow Fascia & Penthouse Drum (y = 1.07..1.168)
  const roofPts = [
    new THREE.Vector2(0.222, 1.07),
    new THREE.Vector2(0.258, 1.08),
    new THREE.Vector2(0.258, 1.105),
    new THREE.Vector2(0.232, 1.122),
    new THREE.Vector2(0.148, 1.128),
    new THREE.Vector2(0.142, 1.16),
    new THREE.Vector2(0.125, 1.168),
    new THREE.Vector2(0.0, 1.168),
  ];
  tower.add(mesh(new THREE.LatheGeometry(roofPts, 44), whiteWall, true, true));

  // Crisp dark metallic trim reveal hugging the cab roof fascia
  const roofFasciaTrim = mesh(new THREE.CylinderGeometry(0.259, 0.259, 0.007, 40, 1, true), steelDark, false, false);
  roofFasciaTrim.position.y = 1.092;
  tower.add(roofFasciaTrim);

  const pentLouver = mesh(new THREE.CylinderGeometry(0.149, 0.149, 0.02, 36, 1, true), darkRecess, false, false);
  pentLouver.position.y = 1.144;
  tower.add(pentLouver);

  const roofRail = mesh(new THREE.TorusGeometry(0.235, 0.0024, 4, 40), steel, false, false);
  roofRail.rotation.x = Math.PI / 2;
  roofRail.position.y = 1.132;
  tower.add(roofRail);

  // 6. Central Spherical Radome & Red-White Aviation Antenna Array (y = 1.168..1.37)
  const radomeBase = mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.024, 20), concreteMid);
  radomeBase.position.y = 1.178;
  tower.add(radomeBase);
  const radome = mesh(new THREE.SphereGeometry(0.056, 22, 14), whiteWall, true, false);
  radome.position.y = 1.226;
  tower.add(radome);

  const radome2 = mesh(new THREE.SphereGeometry(0.023, 12, 8), ivoryWall);
  radome2.position.set(-0.088, 1.184, 0.032);
  tower.add(radome2);

  // Tall red-and-white banded aviation obstruction spire
  const mastX = 0.076;
  const mastZ = -0.022;
  const mastSegs: Array<[number, number, number, number, THREE.Material]> = [
    [1.168, 1.214, 0.0085, 0.011, steel],
    [1.214, 1.258, 0.0068, 0.0085, redAccent],
    [1.258, 1.30, 0.0052, 0.0068, whiteWall],
    [1.30, 1.34, 0.0038, 0.0052, redAccent],
    [1.34, 1.368, 0.0022, 0.0038, whiteWall],
  ];
  for (const [y0, y1, rT, rB, m] of mastSegs) {
    const seg = mesh(new THREE.CylinderGeometry(rT, rB, y1 - y0, 8, 1, true), m);
    seg.position.set(mastX, (y0 + y1) * 0.5, mastZ);
    tower.add(seg);
  }
  for (const cy of [1.262, 1.312]) {
    const arm = mesh(new THREE.BoxGeometry(0.042, 0.004, 0.004), steel);
    arm.position.set(mastX, cy, mastZ);
    tower.add(arm);
  }
  const beacon = mesh(new THREE.SphereGeometry(0.0072, 8, 6), glowMat(0xff5242, 0xff4232, 0.9), false, false);
  beacon.position.set(mastX, 1.37, mastZ);
  tower.add(beacon);

  for (const [wx, wz, wh] of [
    [-0.074, -0.055, 0.09],
    [0.02, 0.086, 0.075],
  ]) {
    const whip = mesh(new THREE.CylinderGeometry(0.002, 0.0036, wh, 5, 1, true), steel);
    whip.position.set(wx, 1.166 + wh * 0.5, wz);
    tower.add(whip);
  }

  g.userData = { kind: 'controlTower' };
  return g as Landmark;
}

// ============================================================================
// 3. MERLION STATUE (MERLION PARK)
// Real sculpture (Lim Nang Seng, 8.6m):
// - Noble heraldic carved white-limestone sculpture: swept-back cascading stone
//   mane locks (NEVER spiky!), regal sculpted lion face with deep-set stone
//   brow & open roaring mouth (no toy black button eyes!).
// - Dramatic graceful S-curved fish torso with scalloped overlapping scale
//   relief sweeping back into a grand, high-arching forked fish tail fin.
// - Carved curling white-stone wave crest pedestal atop a stepped granite
//   viewing promontory over Marina Bay.
// - Angled at 1.02 rad so BOTH az=0.4 and az=-0.6 showcase the iconic S-curve
//   silhouette AND full leaping parabolic frothy water arc cleanly!
// ============================================================================
function buildLoftedMerlionBody(
  slices: Array<{ y: number; z: number; rx: number; rz: number; scaleAmp: number }>,
  radialSegs = 24,
): THREE.BufferGeometry {
  const rings = slices.length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j < rings; j++) {
    const s = slices[j];
    const phase = (j % 2) * (Math.PI / 5);
    for (let i = 0; i <= radialSegs; i++) {
      const ang = (i / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      // Staggered scalloped overlapping fish-scale relief (stronger on flanks & lower body)
      const flank = 0.45 + 0.55 * Math.abs(ca);
      const scaleRelief = s.scaleAmp * flank * Math.max(0, Math.cos(ang * 5 + phase));
      // Subtle sculpted dorsal crest along spine (-z)
      const dorsal = sa < -0.7 ? Math.pow((-sa - 0.7) / 0.3, 2) * 0.016 * (1 - (j / rings) * 0.6) : 0;
      const x = ca * (s.rx + scaleRelief);
      const z = s.z + sa * (s.rz + scaleRelief) - dorsal;
      const y = s.y;
      positions.push(x, y, z);
    }
  }

  const stride = radialSegs + 1;
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildMerlion(): Landmark {
  const g = new THREE.Group();

  const bayBedDeep = stdMat(0x1f5973, { roughness: 0.78, metalness: 0 });
  const bayBedMid = stdMat(0x2d7490, { roughness: 0.75, metalness: 0 });
  const bayWater = MAT.waterClear(0x4aa8c2);
  const granite = MAT.concreteMid();
  const graniteLight = MAT.concreteLight();
  const statueWhite = stdMat(0xf4f1eb, { roughness: 0.5, metalness: 0 });
  const statueCream = stdMat(0xe8e2d7, { roughness: 0.56, metalness: 0 });
  const statueShadow = stdMat(0xd5cec2, { roughness: 0.62, metalness: 0 });
  const mouthDark = stdMat(0x524e48, { roughness: 0.75, metalness: 0 });
  const waveStone = stdMat(0xeae5dc, { roughness: 0.6, metalness: 0 });
  const foamM = MAT.foamOpaque();
  const foamSoftM = MAT.foamSoft();
  const jetSheathM = MAT.mistGlass();
  const steelDark = MAT.steelDark();

  // Thin layered Marina Bay water disc (<= 0.022)
  addThinDisc(g, 0.66, 0.014, bayBedDeep, 40, 1, 1, 0);
  addThinDisc(g, 0.45, 0.005, bayBedMid, 32, 1, 1, 0.011);
  const waterSheet = mesh(new THREE.CylinderGeometry(0.655, 0.658, 0.007, 40), bayWater, false, false);
  waterSheet.position.y = 0.019;
  g.add(waterSheet);

  // Angled ~58 deg (+x,+z) so BOTH az=0.4 and az=-0.6 show the iconic side-3/4 S-curve AND sweeping water arc!
  const sg = new THREE.Group();
  sg.rotation.y = 1.02;
  sg.position.set(-0.14, 0, -0.06);
  g.add(sg);

  // ---- Merlion Park Stepped Granite Viewing Promontory & Pedestal (unified LatheGeometry) ----
  const pedPts = [
    new THREE.Vector2(0.32, 0.014),
    new THREE.Vector2(0.312, 0.056),
    new THREE.Vector2(0.32, 0.06),
    new THREE.Vector2(0.32, 0.072),
    new THREE.Vector2(0.248, 0.076),
    new THREE.Vector2(0.236, 0.122),
    new THREE.Vector2(0.242, 0.126),
    new THREE.Vector2(0.242, 0.138),
    new THREE.Vector2(0.195, 0.142),
    new THREE.Vector2(0.0, 0.142),
  ];
  const pedestal = mesh(new THREE.LatheGeometry(pedPts, 32), graniteLight, true, true);
  pedestal.position.set(0, 0, -0.13);
  sg.add(pedestal);

  // Darker lower granite waterline collar
  const waterlineCollar = mesh(new THREE.CylinderGeometry(0.318, 0.326, 0.036, 32, 1, true), granite, false, true);
  waterlineCollar.position.set(0, 0.032, -0.13);
  sg.add(waterlineCollar);

  // Subtle architectural bronze railing along rear edge of pier
  for (let i = -3; i <= 3; i++) {
    const ang = Math.PI + i * 0.24;
    const rx = Math.sin(ang) * 0.298;
    const rz = -0.13 + Math.cos(ang) * 0.298;
    const post = mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.034, 5, 1, true), steelDark);
    post.position.set(rx, 0.088, rz);
    sg.add(post);
  }
  const pierRail = mesh(new THREE.TorusGeometry(0.298, 0.0036, 5, 16, 1.44), steelDark);
  pierRail.rotation.x = Math.PI / 2;
  pierRail.rotation.z = Math.PI - 0.72 + Math.PI / 2;
  pierRail.position.set(0, 0.104, -0.13);
  sg.add(pierRail);

  // ---- Carved White-Stone Rolling Wave Crest Pedestal (y = 0.14..0.24) ----
  const waveBase = mesh(new THREE.CylinderGeometry(0.18, 0.205, 0.062, 24), waveStone, true, true);
  waveBase.scale.set(0.95, 1, 1.18);
  waveBase.position.set(0, 0.168, -0.13);
  sg.add(waveBase);

  for (const side of [-1, 1]) {
    const curlCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.12, 0.148, 0.03),
      new THREE.Vector3(side * 0.185, 0.188, -0.08),
      new THREE.Vector3(side * 0.165, 0.23, -0.20),
      new THREE.Vector3(side * 0.085, 0.215, -0.26),
    ]);
    sg.add(mesh(new THREE.TubeGeometry(curlCurve, 12, 0.025, 6, false), statueWhite, true, true));
  }

  // ---- Dramatic Graceful S-Curve Sculpted Fish Torso (y = 0.19..0.77) ----
  // Authentic graceful Merlion S-curve: deep sweeping lower curve -> proud arched chest -> upright noble neck
  const bodySlices = [
    { y: 0.185, z: -0.22, rx: 0.072, rz: 0.095, scaleAmp: 0.005 },
    { y: 0.235, z: -0.27, rx: 0.085, rz: 0.112, scaleAmp: 0.007 },
    { y: 0.295, z: -0.265, rx: 0.098, rz: 0.124, scaleAmp: 0.008 },
    { y: 0.36, z: -0.22, rx: 0.108, rz: 0.13, scaleAmp: 0.0085 },
    { y: 0.43, z: -0.16, rx: 0.116, rz: 0.132, scaleAmp: 0.008 },
    { y: 0.50, z: -0.108, rx: 0.12, rz: 0.128, scaleAmp: 0.007 },
    { y: 0.57, z: -0.076, rx: 0.122, rz: 0.126, scaleAmp: 0.006 },
    { y: 0.64, z: -0.064, rx: 0.12, rz: 0.124, scaleAmp: 0.0035 },
    { y: 0.71, z: -0.056, rx: 0.11, rz: 0.115, scaleAmp: 0.0015 },
    { y: 0.77, z: -0.042, rx: 0.084, rz: 0.088, scaleAmp: 0.0 },
  ];
  sg.add(mesh(buildLoftedMerlionBody(bodySlices, 24), statueWhite, true, true));

  // ---- Grand Sweeping Curved Forked Fish Tail Fin Curling Proudly Behind Base ----
  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.quadraticCurveTo(0.088, 0.065, 0.18, 0.255);
  tailShape.quadraticCurveTo(0.135, 0.295, 0.068, 0.23);
  tailShape.quadraticCurveTo(0.02, 0.16, 0, 0.145);
  tailShape.quadraticCurveTo(-0.02, 0.16, -0.068, 0.23);
  tailShape.quadraticCurveTo(-0.135, 0.295, -0.18, 0.255);
  tailShape.quadraticCurveTo(-0.088, 0.065, 0, 0);
  const tailGeo = new THREE.ExtrudeGeometry(tailShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 2,
    curveSegments: 10,
  });
  tailGeo.translate(0, 0, -0.011);
  // Gracefully bend the tail fin upward in an organic C-curl so it never looks like a flat paddle!
  const tPos = tailGeo.getAttribute('position');
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const y = tPos.getY(i);
    const z = tPos.getZ(i);
    const bend = y * y * 1.45; // curls smoothly upward & forward at the tips
    const rib = Math.sin(Math.abs(x) * 32) * 0.003 * Math.min(1, y * 4);
    tPos.setXYZ(i, x, y - bend * 0.16, z + bend * 0.85 + rib);
  }
  tailGeo.computeVertexNormals();
  const tailFin = mesh(tailGeo, statueCream, true, true);
  tailFin.position.set(0, 0.195, -0.325);
  tailFin.rotation.x = -0.78;
  sg.add(tailFin);

  // Flowing sculpted dorsal fin crest along back curve
  const dorsalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.25, -0.35),
    new THREE.Vector3(0, 0.37, -0.34),
    new THREE.Vector3(0, 0.50, -0.25),
    new THREE.Vector3(0, 0.63, -0.195),
  ]);
  const dorsalFin = mesh(new THREE.TubeGeometry(dorsalCurve, 12, 0.018, 5, false), statueCream);
  dorsalFin.scale.set(0.42, 1, 1);
  sg.add(dorsalFin);

  // ---- Noble Swept-Back Classical Lion Mane (smoothly tapered carved stone locks!) ----
  const maneHood = mesh(new THREE.SphereGeometry(0.132, 16, 12), statueCream, true, true);
  maneHood.scale.set(1.0, 1.15, 1.12);
  maneHood.position.set(0, 0.802, -0.068);
  sg.add(maneHood);

  const chestMane = mesh(new THREE.SphereGeometry(0.11, 14, 10), statueCream, true, true);
  chestMane.scale.set(0.94, 1.32, 0.82);
  chestMane.position.set(0, 0.682, 0.014);
  chestMane.rotation.x = 0.24;
  sg.add(chestMane);

  // Helper: smoothly tapered carved stone mane lock along a curve (outward-facing winding: a,b,c / b,d,c!)
  const makeTaperedLock = (
    curve: THREE.Curve<THREE.Vector3>,
    rRoot: number,
    rTip: number,
    segs = 8,
    radSegs = 6,
  ): THREE.BufferGeometry => {
    const pos: number[] = [];
    const idx: number[] = [];
    const frames = curve.computeFrenetFrames(segs, false);
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const pt = curve.getPoint(u);
      // Full sculptural lock body tapering cleanly to a carved point at the end
      const profile = Math.pow(1 - u, 0.72) * (0.85 + 0.3 * Math.sin(u * Math.PI));
      const r = Math.max(0.003, rTip + (rRoot - rTip) * profile);
      const N = frames.normals[j];
      const B = frames.binormals[j];
      for (let i = 0; i <= radSegs; i++) {
        const ang = (i / radSegs) * Math.PI * 2;
        pos.push(
          pt.x + (Math.cos(ang) * N.x + Math.sin(ang) * B.x) * r,
          pt.y + (Math.cos(ang) * N.y + Math.sin(ang) * B.y) * r,
          pt.z + (Math.cos(ang) * N.z + Math.sin(ang) * B.z) * r,
        );
      }
    }
    const stride = radSegs + 1;
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < radSegs; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = (j + 1) * stride + i;
        const d = c + 1;
        idx.push(a, b, c);
        idx.push(b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  const maneWaveConfigs: Array<{ x0: number; y0: number; z0: number; dx: number; dy: number; dz: number; r: number }> = [
    // Top crown waves sweeping grandly back over cranium
    { x0: 0.0, y0: 0.922, z0: 0.036, dx: 0.0, dy: 0.005, dz: -0.20, r: 0.044 },
    { x0: 0.056, y0: 0.908, z0: 0.030, dx: 0.042, dy: -0.025, dz: -0.195, r: 0.042 },
    { x0: -0.056, y0: 0.908, z0: 0.030, dx: -0.042, dy: -0.025, dz: -0.195, r: 0.042 },
    // Upper cheek curls framing the noble face & sweeping down-back
    { x0: 0.095, y0: 0.858, z0: 0.036, dx: 0.042, dy: -0.10, dz: -0.185, r: 0.044 },
    { x0: -0.095, y0: 0.858, z0: 0.036, dx: -0.042, dy: -0.10, dz: -0.185, r: 0.044 },
    // Mid cheek waves cascading boldly across the shoulders
    { x0: 0.105, y0: 0.788, z0: 0.038, dx: 0.030, dy: -0.155, dz: -0.16, r: 0.046 },
    { x0: -0.105, y0: 0.788, z0: 0.038, dx: -0.030, dy: -0.155, dz: -0.16, r: 0.046 },
    // Lower jaw/neck mane curls flowing gracefully onto chest
    { x0: 0.076, y0: 0.722, z0: 0.045, dx: 0.022, dy: -0.145, dz: -0.07, r: 0.038 },
    { x0: -0.076, y0: 0.722, z0: 0.045, dx: -0.022, dy: -0.145, dz: -0.07, r: 0.038 },
    // Rear shoulder mane cascade tapering snugly down the upper spine
    { x0: 0.0, y0: 0.855, z0: -0.115, dx: 0.0, dy: -0.22, dz: -0.09, r: 0.048 },
    { x0: 0.068, y0: 0.822, z0: -0.095, dx: 0.032, dy: -0.21, dz: -0.085, r: 0.044 },
    { x0: -0.068, y0: 0.822, z0: -0.095, dx: -0.032, dy: -0.21, dz: -0.085, r: 0.044 },
  ];
  for (let i = 0; i < maneWaveConfigs.length; i++) {
    const mw = maneWaveConfigs[i];
    const start = new THREE.Vector3(mw.x0, mw.y0, mw.z0);
    const mid = new THREE.Vector3(mw.x0 + mw.dx * 0.62, mw.y0 + mw.dy * 0.32 + 0.028, mw.z0 + mw.dz * 0.55);
    const end = new THREE.Vector3(mw.x0 + mw.dx, mw.y0 + mw.dy, mw.z0 + mw.dz);
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    sg.add(mesh(makeTaperedLock(curve, mw.r, 0.004, 8, 6), i % 2 === 0 ? statueCream : statueWhite, true, false));
  }

  // ---- Dignified Heraldic Sculpted Lion Head (pure smooth carved stone, ZERO boxiness!) ----
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.838, 0.025);
  headGroup.rotation.x = -0.10;
  sg.add(headGroup);

  const cranium = mesh(new THREE.SphereGeometry(0.088, 16, 12), statueWhite, true, true);
  cranium.scale.set(0.92, 1.06, 1.12);
  headGroup.add(cranium);

  // Smooth sculpted brow ridge (curved ellipsoid instead of box!)
  const browArch = mesh(new THREE.SphereGeometry(0.056, 12, 8), statueWhite, true, false);
  browArch.scale.set(1.12, 0.36, 0.65);
  browArch.position.set(0, 0.045, 0.064);
  browArch.rotation.x = 0.16;
  headGroup.add(browArch);

  for (const side of [-1, 1]) {
    const socket = mesh(new THREE.SphereGeometry(0.021, 8, 6), statueShadow, false, false);
    socket.scale.set(1.12, 0.7, 0.55);
    socket.position.set(side * 0.038, 0.022, 0.078);
    headGroup.add(socket);

    const eyeStone = mesh(new THREE.SphereGeometry(0.012, 8, 6), statueCream, false, false);
    eyeStone.position.set(side * 0.038, 0.021, 0.086);
    headGroup.add(eyeStone);

    const cheek = mesh(new THREE.SphereGeometry(0.034, 8, 6), statueWhite, true, false);
    cheek.scale.set(0.88, 0.82, 1.15);
    cheek.position.set(side * 0.052, -0.01, 0.056);
    headGroup.add(cheek);

    const ear = mesh(new THREE.SphereGeometry(0.024, 8, 6), statueCream, true, false);
    ear.scale.set(0.88, 1.0, 0.55);
    ear.position.set(side * 0.066, 0.082, -0.012);
    headGroup.add(ear);
  }

  // Smoothly tapered carved lion muzzle & bridge of nose (cylinder + sculpted whisker pads)
  const snoutBridge = mesh(new THREE.CylinderGeometry(0.028, 0.042, 0.095, 14), statueWhite, true, false);
  snoutBridge.rotation.x = Math.PI / 2 - 0.14;
  snoutBridge.scale.set(1.12, 1, 0.82);
  snoutBridge.position.set(0, 0.01, 0.096);
  headGroup.add(snoutBridge);

  for (const side of [-1, 1]) {
    const pad = mesh(new THREE.SphereGeometry(0.028, 10, 8), statueWhite, true, false);
    pad.scale.set(0.88, 0.78, 1.18);
    pad.position.set(side * 0.024, -0.016, 0.124);
    headGroup.add(pad);
  }

  const noseTip = mesh(new THREE.SphereGeometry(0.021, 8, 6), statueCream, false, false);
  noseTip.scale.set(1.25, 0.7, 0.85);
  noseTip.position.set(0, 0.008, 0.148);
  headGroup.add(noseTip);

  // Open roaring mouth recess + smooth curved sculpted lower jaw + heraldic beard tuft
  const mouthCavity = mesh(new THREE.SphereGeometry(0.027, 8, 6), mouthDark, false, false);
  mouthCavity.scale.set(0.95, 0.86, 1.12);
  mouthCavity.position.set(0, -0.044, 0.106);
  headGroup.add(mouthCavity);

  const lowerJaw = mesh(new THREE.SphereGeometry(0.036, 10, 8), statueWhite, true, false);
  lowerJaw.scale.set(0.92, 0.52, 1.38);
  lowerJaw.position.set(0, -0.074, 0.112);
  lowerJaw.rotation.x = 0.24;
  headGroup.add(lowerJaw);

  const chinBeard = mesh(new THREE.ConeGeometry(0.030, 0.068, 8), statueCream);
  chinBeard.position.set(0, -0.108, 0.098);
  chinBeard.rotation.x = Math.PI + 0.14;
  headGroup.add(chinBeard);

  // ---- Bold Pressurized Parabolic Water Jet & Marina Bay Splash ----
  const p0 = new THREE.Vector3(0, 0.798, 0.132);
  const p1 = new THREE.Vector3(0, 0.865, 0.375);
  const p2 = new THREE.Vector3(0, 0.02, 0.56);
  const jetCurve = new THREE.QuadraticBezierCurve3(p0, p1, p2);

  const makeTaperedJet = (rStart: number, rEnd: number, wobble: number, segs: number, radSegs: number): THREE.BufferGeometry => {
    const pos: number[] = [];
    const idx: number[] = [];
    const frames = jetCurve.computeFrenetFrames(segs, false);
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const pt = jetCurve.getPoint(u);
      const rBase = rStart + (rEnd - rStart) * Math.pow(u, 1.25);
      const N = frames.normals[j];
      const B = frames.binormals[j];
      for (let i = 0; i <= radSegs; i++) {
        const ang = (i / radSegs) * Math.PI * 2;
        const ripple = 1 + wobble * Math.sin(u * 24 + ang * 3) * u;
        const r = rBase * ripple;
        pos.push(
          pt.x + (Math.cos(ang) * N.x + Math.sin(ang) * B.x) * r,
          pt.y + (Math.cos(ang) * N.y + Math.sin(ang) * B.y) * r,
          pt.z + (Math.cos(ang) * N.z + Math.sin(ang) * B.z) * r,
        );
      }
    }
    const stride = radSegs + 1;
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < radSegs; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = (j + 1) * stride + i;
        const d = c + 1;
        idx.push(a, b, c);
        idx.push(b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  sg.add(mesh(makeTaperedJet(0.012, 0.025, 0.14, 24, 10), foamM, false, false));
  sg.add(mesh(makeTaperedJet(0.017, 0.036, 0.08, 20, 8), jetSheathM, false, false));

  // Splash crown & concentric frothy ripples on Marina Bay
  const splashCrown = mesh(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.022, 0.02),
        new THREE.Vector2(0.055, 0.03),
        new THREE.Vector2(0.072, 0.068),
        new THREE.Vector2(0.048, 0.05),
        new THREE.Vector2(0.022, 0.022),
      ],
      18,
    ),
    foamM,
    false,
    false,
  );
  splashCrown.position.set(p2.x, 0.004, p2.z);
  sg.add(splashCrown);

  for (const [rr, tr, m] of [
    [0.084, 0.01, foamM],
    [0.128, 0.0065, foamSoftM],
    [0.168, 0.0042, jetSheathM],
  ] as Array<[number, number, THREE.Material]>) {
    const ring = mesh(new THREE.TorusGeometry(rr, tr, 5, 28), m, false, false);
    ring.rotation.x = Math.PI / 2;
    ring.scale.set(1, 1, 0.45);
    ring.position.set(p2.x, 0.023, p2.z);
    sg.add(ring);
  }

  g.userData = { kind: 'merlion' };
  return g as Landmark;
}

// ============================================================================
// 4. UNIVERSAL STUDIOS SINGAPORE GLOBE
// Real landmark (Resorts World Sentosa):
// - Centered strictly on Y axis (entire landmark rotates smoothly around Y).
// - Tiered circular granite fountain basin with recessed deep blue pool,
//   12 parabolic fountain water arcs, and billowing sculpted water mist clouds.
// - Fluted dark bronze-steel tapered pedestal with metallic collar moldings.
// - Deep metallic ocean-blue sphere covered with real simplified world
//   continent polygons projected & raised cleanly onto the spherical surface
//   (with recursive geodesic subdivision so zero triangles clip inside!).
// - Sleek tilted metallic equatorial ribbon band (NO fake block letters!)
//   with beveled upper/lower chrome trim rails and delicate radial struts.
// ============================================================================

/** Project a [lonDeg, latDeg] polygon onto a sphere of radius R + lift with
 *  boundary resampling + uniform 1-to-4 subdivision (ZERO T-junction cracks!)
 *  and crisp vertical raised relief walls down to R - 0.002. */
function buildSphericalContinentGeo(
  lonLatDeg: Array<[number, number]>,
  R: number,
  lift: number,
  subdivPasses = 1,
): THREE.BufferGeometry {
  // Resample long boundary spans (> 18 deg) so every initial triangle is compact
  const resampled: Array<[number, number]> = [];
  for (let i = 0; i < lonLatDeg.length; i++) {
    const a = lonLatDeg[i];
    const b = lonLatDeg[(i + 1) % lonLatDeg.length];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(dist / 18));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      resampled.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
    }
  }

  const contour = resampled.map(([lon, lat]) => new THREE.Vector2(lon, lat));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);

  const toSphere = (lonDeg: number, latDeg: number, rad: number): THREE.Vector3 => {
    const lon = (lonDeg * Math.PI) / 180;
    const lat = (latDeg * Math.PI) / 180;
    const cl = Math.cos(lat);
    return new THREE.Vector3(
      cl * Math.sin(lon) * rad,
      Math.sin(lat) * rad,
      cl * Math.cos(lon) * rad,
    );
  };

  const rTop = R + lift;
  const rBot = R - 0.002;
  const outPos: number[] = [];

  const pushTriOutward = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const n = new THREE.Vector3().crossVectors(ab, ac);
    const center = new THREE.Vector3().add(a).add(b).add(c);
    if (n.dot(center) >= 0) {
      outPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    } else {
      outPos.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    }
  };

  // Uniform 1-to-4 subdivision splits EVERY shared edge identically -> 100% watertight, ZERO cracks!
  const uniformSubdiv = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, passes: number) => {
    if (passes <= 0) {
      pushTriOutward(a, b, c);
      return;
    }
    const mab = new THREE.Vector3().addVectors(a, b).normalize().multiplyScalar(rTop);
    const mbc = new THREE.Vector3().addVectors(b, c).normalize().multiplyScalar(rTop);
    const mca = new THREE.Vector3().addVectors(c, a).normalize().multiplyScalar(rTop);
    uniformSubdiv(a, mab, mca, passes - 1);
    uniformSubdiv(mab, b, mbc, passes - 1);
    uniformSubdiv(mbc, c, mca, passes - 1);
    uniformSubdiv(mab, mbc, mca, passes - 1);
  };

  for (const [i0, i1, i2] of tris) {
    const a = toSphere(resampled[i0][0], resampled[i0][1], rTop);
    const b = toSphere(resampled[i1][0], resampled[i1][1], rTop);
    const c = toSphere(resampled[i2][0], resampled[i2][1], rTop);
    uniformSubdiv(a, b, c, subdivPasses);
  }

  // Match outer skirt boundary vertices to the exact same subdivided perimeter midpoints!
  let area2 = 0;
  for (let i = 0; i < resampled.length; i++) {
    const [x1, y1] = resampled[i];
    const [x2, y2] = resampled[(i + 1) % resampled.length];
    area2 += x1 * y2 - x2 * y1;
  }
  const ccw = area2 > 0;
  const edgeDivs = 1 << subdivPasses;

  for (let i = 0; i < resampled.length; i++) {
    const pA = resampled[i];
    const pB = resampled[(i + 1) % resampled.length];
    const vStart = toSphere(pA[0], pA[1], 1);
    const vEnd = toSphere(pB[0], pB[1], 1);
    for (let s = 0; s < edgeDivs; s++) {
      const u0 = s / edgeDivs;
      const u1 = (s + 1) / edgeDivs;
      const d0 = new THREE.Vector3().lerpVectors(vStart, vEnd, u0).normalize();
      const d1 = new THREE.Vector3().lerpVectors(vStart, vEnd, u1).normalize();
      const t0 = d0.clone().multiplyScalar(rTop);
      const t1 = d1.clone().multiplyScalar(rTop);
      const b0 = d0.clone().multiplyScalar(rBot);
      const b1 = d1.clone().multiplyScalar(rBot);
      if (ccw) {
        outPos.push(t0.x, t0.y, t0.z, b0.x, b0.y, b0.z, b1.x, b1.y, b1.z);
        outPos.push(t0.x, t0.y, t0.z, b1.x, b1.y, b1.z, t1.x, t1.y, t1.z);
      } else {
        outPos.push(t0.x, t0.y, t0.z, b1.x, b1.y, b1.z, b0.x, b0.y, b0.z);
        outPos.push(t0.x, t0.y, t0.z, t1.x, t1.y, t1.z, b1.x, b1.y, b1.z);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildUssGlobe(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(808);

  const stoneLight = MAT.concreteLight();
  const stoneMid = MAT.concreteMid();
  const poolBedM = stdMat(0x163f5a, { roughness: 0.72, metalness: 0 });
  const waterM = MAT.waterClear(0x46a4c2);
  const foamM = MAT.foamOpaque();
  const mistM = MAT.mistGlass();
  const pedDark = MAT.steelDark();
  const bronze = MAT.bronze();
  const brass = MAT.brass();
  const chrome = MAT.steelLight();
  const oceanM = stdMat(0x16447a, { roughness: 0.22, metalness: 0.24 });
  const landM = stdMat(0xcebc8e, { roughness: 0.42, metalness: 0.28 });

  // ---- 1. Circular Tiered Granite Fountain Plaza (thin outer rim <= 0.022) ----
  const basinPts = [
    new THREE.Vector2(0.58, 0.0),
    new THREE.Vector2(0.576, 0.018),
    new THREE.Vector2(0.535, 0.022),
    new THREE.Vector2(0.525, 0.064),
    new THREE.Vector2(0.495, 0.072),
    new THREE.Vector2(0.468, 0.068),
    new THREE.Vector2(0.462, 0.026),
    new THREE.Vector2(0.0, 0.026),
  ];
  g.add(mesh(new THREE.LatheGeometry(basinPts, 36), stoneLight, true, true));

  const rimBand = mesh(new THREE.CylinderGeometry(0.53, 0.534, 0.022, 36, 1, true), stoneMid, false, true);
  rimBand.position.y = 0.036;
  g.add(rimBand);

  const poolBed = mesh(new THREE.CylinderGeometry(0.465, 0.465, 0.01, 32), poolBedM, false, true);
  poolBed.position.y = 0.028;
  g.add(poolBed);
  const poolWater = mesh(new THREE.CylinderGeometry(0.464, 0.464, 0.008, 32), waterM, false, false);
  poolWater.position.y = 0.052;
  g.add(poolWater);

  // ---- 2. Fountain Water Jets & Delicate Layered Translucent Water Mist (물안개) ----
  const jetCount = 12;
  for (let i = 0; i < jetCount; i++) {
    const ang = (i / jetCount) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const c = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(ca * 0.415, 0.054, sa * 0.415),
      new THREE.Vector3(ca * 0.30, 0.225, sa * 0.30),
      new THREE.Vector3(ca * 0.175, 0.062, sa * 0.175),
    );
    g.add(mesh(new THREE.TubeGeometry(c, 8, 0.0058, 4, false), foamM, false, false));
  }

  // Crisp aerated splash foam ring where jets meet pool water
  const splashRing = mesh(new THREE.TorusGeometry(0.185, 0.0085, 5, 28), foamM, false, false);
  splashRing.rotation.x = Math.PI / 2;
  splashRing.scale.set(1, 1, 0.45);
  splashRing.position.y = 0.058;
  g.add(splashRing);

  // Delicate billowing translucent mist veils rising around the fountain pedestal
  const mistRingLow = mesh(new THREE.TorusGeometry(0.22, 0.048, 6, 24), mistM, false, false);
  mistRingLow.rotation.x = Math.PI / 2;
  mistRingLow.scale.set(1, 1, 0.62);
  mistRingLow.position.y = 0.088;
  g.add(mistRingLow);

  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + rng() * 0.3;
    const rad = 0.20 + rng() * 0.07;
    const rPuff = 0.055 + rng() * 0.022;
    const puff = mesh(
      makeFoliageGeo(rPuff, 850 + i, 1.38, 0.68, 1.22, 0.22),
      mistM,
      false,
      false,
    );
    puff.position.set(Math.cos(ang) * rad, 0.085 + rng() * 0.038, Math.sin(ang) * rad);
    g.add(puff);
  }

  // ---- 3. Sculpted Fluted Dark Metallic Pedestal & Cradle (y = 0.03..0.38) ----
  const pedPts = [
    new THREE.Vector2(0.195, 0.03),
    new THREE.Vector2(0.185, 0.085),
    new THREE.Vector2(0.165, 0.105),
    new THREE.Vector2(0.155, 0.135),
    new THREE.Vector2(0.118, 0.17),
    new THREE.Vector2(0.105, 0.31),
    new THREE.Vector2(0.132, 0.34),
    new THREE.Vector2(0.145, 0.365),
    new THREE.Vector2(0.115, 0.378),
    new THREE.Vector2(0.055, 0.372),
  ];
  g.add(mesh(new THREE.LatheGeometry(pedPts, 32), pedDark, true, true));

  for (const [ry, rr, tr] of [
    [0.105, 0.168, 0.008],
    [0.17, 0.122, 0.007],
    [0.34, 0.135, 0.008],
  ]) {
    const ring = mesh(new THREE.TorusGeometry(rr, tr, 5, 28), brass, true, false);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    g.add(ring);
  }
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const fl = mesh(new THREE.CylinderGeometry(0.0058, 0.0078, 0.145, 4, 1, true), bronze);
    fl.position.set(Math.cos(ang) * 0.114, 0.24, Math.sin(ang) * 0.114);
    g.add(fl);
  }

  // ---- 4. Deep Metallic Blue Globe + Real Watertight Simplified World Continents ----
  const globeY = 0.675;
  const R = 0.312;
  const globeGroup = new THREE.Group();
  globeGroup.position.y = globeY;
  globeGroup.rotation.z = -0.18;
  globeGroup.rotation.y = -0.5;
  g.add(globeGroup);

  const ocean = mesh(new THREE.SphereGeometry(R, 32, 20), oceanM, true, true);
  globeGroup.add(ocean);

  const polePin = mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.04, 10), brass);
  polePin.position.y = -R - 0.01;
  globeGroup.add(polePin);

  // Real simplified continent outlines split into compact regional plates (<55 deg span)
  // so 1 uniform subdivision pass keeps EVERY triangle strictly above R (ZERO ocean holes, ZERO cracks!)
  const continents: Array<{ pts: Array<[number, number]>; passes: number }> = [
    // North America — West
    {
      passes: 1,
      pts: [
        [-165, 65], [-145, 70], [-120, 68], [-105, 64], [-105, 45], [-105, 20],
        [-113, 30], [-118, 34], [-124, 42], [-130, 54], [-150, 60],
      ],
    },
    // North America — East + Central America
    {
      passes: 1,
      pts: [
        [-105, 64], [-95, 62], [-80, 62], [-65, 52], [-55, 48], [-70, 42],
        [-76, 35], [-81, 25], [-85, 29], [-97, 26], [-96, 19], [-88, 16],
        [-80, 9], [-84, 9], [-93, 15], [-105, 20], [-105, 45],
      ],
    },
    // Greenland
    { passes: 0, pts: [[-52, 60], [-36, 66], [-20, 76], [-34, 82], [-58, 78], [-55, 68]] },
    // South America — North & South
    {
      passes: 1,
      pts: [
        [-79, 9], [-68, 11], [-52, 4], [-35, -6], [-40, -18], [-70, -18], [-81, -5],
      ],
    },
    {
      passes: 1,
      pts: [
        [-70, -18], [-40, -18], [-52, -33], [-65, -44], [-68, -55], [-74, -48], [-71, -30],
      ],
    },
    // Africa — North & South
    {
      passes: 1,
      pts: [
        [-16, 15], [-6, 35], [10, 37], [32, 31], [43, 12], [51, 11],
        [43, 4], [9, 4], [-8, 5], [-17, 14],
      ],
    },
    {
      passes: 1,
      pts: [
        [9, 4], [43, 4], [41, -3], [36, -24], [20, -35], [13, -18],
      ],
    },
    // Eurasia Plate 1: Europe & Western Eurasia (-9..50 E)
    {
      passes: 1,
      pts: [
        [-9, 37], [-9, 43], [-2, 48], [6, 54], [10, 60], [25, 70], [50, 71],
        [50, 50], [50, 32], [44, 13], [35, 29], [36, 37], [27, 38], [22, 40],
        [14, 44], [5, 43], [-5, 36],
      ],
    },
    // Eurasia Plate 2: Central Asia, Arabia-East & India (50..96 E)
    {
      passes: 1,
      pts: [
        [50, 71], [75, 73], [96, 74], [96, 52], [96, 22], [92, 22],
        [80, 10], [77, 8], [72, 21], [62, 25], [56, 22], [50, 32], [50, 50],
      ],
    },
    // Eurasia Plate 3: East Asia, Siberia & SE Asia / Malay Peninsula (96..172 E)
    {
      passes: 1,
      pts: [
        [96, 74], [125, 73], [150, 69], [172, 65], [160, 55], [140, 52],
        [130, 42], [122, 38], [121, 24], [109, 20], [104, 10], [103, 2],
        [99, 10], [96, 22], [96, 52],
      ],
    },
    // Australia
    {
      passes: 1,
      pts: [
        [114, -22], [129, -14], [142, -11], [153, -27], [149, -37],
        [138, -35], [129, -32], [115, -34], [113, -26],
      ],
    },
    // Japan, Sumatra, Borneo, Madagascar, UK
    { passes: 0, pts: [[130, 32], [136, 34], [141, 38], [144, 43], [140, 42], [136, 37], [131, 34]] },
    { passes: 0, pts: [[96, 5], [102, 1], [106, -6], [103, -6], [98, 1]] },
    { passes: 0, pts: [[109, 2], [116, 6], [118, 1], [115, -3], [110, -2]] },
    { passes: 0, pts: [[44, -25], [47, -25], [50, -13], [48, -14], [44, -21]] },
    { passes: 0, pts: [[-5, 50], [1, 51], [-1, 58], [-6, 57]] },
  ];

  for (const c of continents) {
    const cGeo = buildSphericalContinentGeo(c.pts, R, 0.010, c.passes);
    globeGroup.add(mesh(cGeo, landM, true, true));
  }

  // ---- 5. Sleek Tilted Metallic Equatorial Ribbon Band (NO fake letters!) ----
  const bandGroup = new THREE.Group();
  bandGroup.position.y = globeY;
  bandGroup.rotation.z = 0.24;
  bandGroup.rotation.x = 0.08;
  g.add(bandGroup);

  const bandR = R + 0.068;
  const bandRibbon = mesh(
    makeBeveledRingGeo(bandR - 0.006, bandR + 0.006, -0.036, 0.036, 40, 0.002),
    brass,
    true,
    true,
  );
  bandGroup.add(bandRibbon);

  for (const ry of [-0.040, 0.040]) {
    const rail = mesh(new THREE.TorusGeometry(bandR + 0.003, 0.0068, 5, 40), chrome, true, false);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = ry;
    bandGroup.add(rail);
  }
  for (const gy of [-0.018, 0.018]) {
    const groove = mesh(new THREE.TorusGeometry(bandR + 0.0062, 0.0022, 4, 36), bronze, false, false);
    groove.rotation.x = Math.PI / 2;
    groove.position.y = gy;
    bandGroup.add(groove);
  }

  // 4 slender metallic radial support struts anchoring the ring gracefully to the globe
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pIn = new THREE.Vector3(Math.cos(ang) * (R - 0.004), 0, Math.sin(ang) * (R - 0.004));
    const pOut = new THREE.Vector3(Math.cos(ang) * (bandR - 0.004), 0, Math.sin(ang) * (bandR - 0.004));
    addStrut(bandGroup, pIn, pOut, 0.0045, chrome, 5, false);
  }

  g.userData = { kind: 'ussGlobe' };
  return g as Landmark;
}

// ============================================================================
// 5. SINGAPORE OCEANARIUM (RESORTS WORLD SENTOSA)
// Real architecture:
// - Contemporary coastal aquarium pavilion with sweeping intersecting organic
//   wave-like roof shells (crisp white roof fascia, warm timber soffit under
//   cantilevered eaves, subtle curved architectural standing-seam ribs).
// - Dramatic recessed panoramic Open-Ocean viewing tank window facing +z
//   framed by dark steel structural mullions & architectural concrete piers.
// - Richly detailed illuminated underwater diorama VISIBLE INSIDE the tank:
//   sculpted coral reef terrace, swaying sea kelp, gliding hero manta rays,
//   and a shimmering school of reef fish against a deep marine-blue backdrop!
// ============================================================================
function buildWaveShellRoof(
  w: number,
  d: number,
  archH: number,
  tiltBack: number,
  thickness: number,
  segsX = 24,
  segsZ = 14,
): THREE.BufferGeometry {
  // Custom smooth doubly-curved sweeping wave shell with crisp top, bottom, and perimeter fascia
  const nx = segsX + 1;
  const nz = segsZ + 1;
  const topPts: THREE.Vector3[] = [];
  const botPts: THREE.Vector3[] = [];

  for (let j = 0; j < nz; j++) {
    const v = j / segsZ; // 0 (back -z) to 1 (front +z)
    const z = (v - 0.5) * d;
    for (let i = 0; i < nx; i++) {
      const u = i / segsX; // 0 (-x) to 1 (+x)
      const x = (u - 0.5) * w;
      const sx = Math.sin(u * Math.PI);
      const sz = Math.sin(v * Math.PI * 0.88 + 0.12);
      // Graceful wave crest rising slightly higher toward front-center (+z)
      const crest = Math.pow(sx, 0.85) * (0.35 + 0.65 * sz) * archH;
      const slope = (v - 0.5) * tiltBack;
      const y = crest + slope;
      topPts.push(new THREE.Vector3(x, y + thickness, z));
      botPts.push(new THREE.Vector3(x, y, z));
    }
  }

  const pos: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  // Top surface (+Y normal) & bottom soffit (-Y normal)
  for (let j = 0; j < segsZ; j++) {
    for (let i = 0; i < segsX; i++) {
      const i00 = j * nx + i;
      const i10 = i00 + 1;
      const i01 = i00 + nx;
      const i11 = i01 + 1;
      // Top: (i00, i01, i10) -> (+z) x (+x) = +y!
      pushTri(topPts[i00], topPts[i01], topPts[i10]);
      pushTri(topPts[i10], topPts[i01], topPts[i11]);
      // Bottom: reversed
      pushTri(botPts[i00], botPts[i10], botPts[i01]);
      pushTri(botPts[i10], botPts[i11], botPts[i01]);
    }
  }

  // Front & back curved fascia edges
  for (let i = 0; i < segsX; i++) {
    // Front edge (j = segsZ, outward +z)
    const f0 = segsZ * nx + i;
    const f1 = f0 + 1;
    pushTri(botPts[f0], botPts[f1], topPts[f0]);
    pushTri(botPts[f1], topPts[f1], topPts[f0]);
    // Back edge (j = 0, outward -z)
    const b0 = i;
    const b1 = i + 1;
    pushTri(botPts[b0], topPts[b0], botPts[b1]);
    pushTri(botPts[b1], topPts[b0], topPts[b1]);
  }
  // Left & right eaves
  for (let j = 0; j < segsZ; j++) {
    const l0 = j * nx;
    const l1 = l0 + nx;
    pushTri(botPts[l0], botPts[l1], topPts[l0]);
    pushTri(botPts[l1], topPts[l1], topPts[l0]);
    const r0 = j * nx + segsX;
    const r1 = r0 + nx;
    pushTri(botPts[r0], topPts[r0], botPts[r1]);
    pushTri(botPts[r1], topPts[r0], topPts[r1]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeMantaRay(scale: number, topMat: THREE.Material, bellyMat: THREE.Material): THREE.Group {
  const m = new THREE.Group();
  // Graceful diamond manta wing with curved arched tips
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0.13);
  wingShape.quadraticCurveTo(0.06, 0.11, 0.27, 0.01);
  wingShape.quadraticCurveTo(0.24, -0.05, 0.06, -0.10);
  wingShape.lineTo(0.012, -0.32);
  wingShape.lineTo(-0.012, -0.32);
  wingShape.lineTo(-0.06, -0.10);
  wingShape.quadraticCurveTo(-0.24, -0.05, -0.27, 0.01);
  wingShape.quadraticCurveTo(-0.06, 0.11, 0, 0.13);

  const geo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.rotateX(Math.PI / 2);
  // Subtle graceful gliding wing arch (wingtips gently curl down/up organically)
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const arch = Math.sin(Math.abs(x) * 9.5) * 0.022 - Math.abs(x) * Math.abs(x) * 0.22;
    p.setXYZ(i, x, y + arch, z);
  }
  geo.computeVertexNormals();
  const body = mesh(geo, topMat, false, false);
  m.add(body);

  // Pale underside belly patch
  const belly = mesh(new THREE.SphereGeometry(0.065, 10, 8), bellyMat, false, false);
  belly.scale.set(1.5, 0.24, 1.3);
  belly.position.set(0, -0.014, 0.0);
  m.add(belly);

  // Iconic twin forward cephalic fins
  for (const side of [-1, 1]) {
    const lobe = mesh(new THREE.ConeGeometry(0.014, 0.055, 5), topMat, false, false);
    lobe.rotation.x = Math.PI / 2;
    lobe.position.set(side * 0.032, -0.002, -0.135);
    m.add(lobe);
  }

  m.scale.setScalar(scale);
  return m;
}

export function buildOceanarium(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(909);

  const stoneLight = MAT.concreteLight();
  const stoneMid = MAT.concreteMid();
  const whiteRoof = MAT.whiteWall();
  const ivoryWall = MAT.ivoryWall();
  const soffitWood = MAT.woodPale();
  const steelDark = MAT.steelDark();
  const steelLight = MAT.steelLight();
  const tankGlass = MAT.clearGlass(0x7acae6);
  const windowM = MAT.windowGlass();
  const harbourBed = stdMat(0x21637e, { roughness: 0.78, metalness: 0 });
  const waterM = MAT.waterClear(0x47a9c7);

  const tankWallDeep = glowMat(0x1a5f85, 0x16557a, 0.55);
  const tankWallLit = glowMat(0x3ba6ca, 0x2c94b8, 0.72);
  const sandBed = glowMat(0xdac8a0, 0x9e8c68, 0.22);
  const rockM = stdMat(0x6d746d, { roughness: 0.88, metalness: 0 });
  const coralTerra = glowMat(0xd46a55, 0x8f3a2a, 0.25);
  const coralOchre = glowMat(0xdfa852, 0x996d24, 0.25);
  const coralRose = glowMat(0xb87498, 0x7a4262, 0.25);
  const kelpM = stdMat(0x378568, { roughness: 0.85, metalness: 0 });
  const mantaTop = stdMat(0x162b42, { roughness: 0.35, metalness: 0.12 });
  const mantaBelly = glowMat(0xf0f4f7, 0xd8e8f0, 0.35);
  const fishSilver = glowMat(0xbce2f2, 0x7cb8d4, 0.45);
  const fishGold = glowMat(0xf2ba4c, 0xc98c24, 0.45);
  const fishCoral = glowMat(0xeb7456, 0xb8462c, 0.4);
  const leaves = MAT.leafPalette();

  // ---- 1. Thin Coastal Waterfront Plaza & Layered Harbour Edge (<= 0.022) ----
  addThinDisc(g, 0.73, 0.012, harbourBed, 44, 1.0, 0.76, 0);
  addThinDisc(g, 0.68, 0.004, stdMat(0x2f87a2, { roughness: 0.78, metalness: 0 }), 40, 1.0, 0.75, 0.011);
  const harbourWater = mesh(new THREE.CylinderGeometry(0.725, 0.728, 0.007, 44), waterM, false, false);
  harbourWater.scale.set(1.0, 1, 0.76);
  harbourWater.position.y = 0.017;
  g.add(harbourWater);

  // Curved pale stone promenade terrace stepping cleanly out over the harbour
  const promPts = [
    new THREE.Vector2(0.67, 0.012),
    new THREE.Vector2(0.665, 0.036),
    new THREE.Vector2(0.635, 0.038),
    new THREE.Vector2(0.63, 0.052),
    new THREE.Vector2(0.0, 0.052),
  ];
  const promenade = mesh(new THREE.LatheGeometry(promPts, 40), stoneLight, true, true);
  promenade.scale.set(1.0, 1, 0.72);
  promenade.position.set(-0.02, 0, -0.05);
  g.add(promenade);

  // ---- 2. Main Modern Oceanarium Building Volume & Giant Illuminated Open-Ocean Tank ----
  const tankW = 0.78;
  const tankH = 0.34;
  const tankD = 0.34;
  const tankX = -0.10;
  const tankZ = -0.02;

  // Sculpted concrete outer architectural shell strictly tucked UNDER the curved wave roof (ZERO pokethrough!)
  const backWall = mesh(new THREE.BoxGeometry(tankW + 0.06, tankH + 0.02, 0.065), ivoryWall, true, true);
  backWall.position.set(tankX, 0.05 + (tankH + 0.02) * 0.5, tankZ - tankD * 0.5 - 0.02);
  g.add(backWall);

  // Sculpted concrete flank walls kissing smoothly underneath the sweeping wave roof eaves
  for (const side of [-1, 1]) {
    const pier = mesh(new THREE.BoxGeometry(0.062, tankH + 0.02, tankD + 0.06), stoneLight, true, true);
    pier.position.set(tankX + side * (tankW * 0.5 + 0.028), 0.05 + (tankH + 0.02) * 0.5, tankZ);
    g.add(pier);
  }

  // Arched recessed dark-glazed transom smoothly sealing the curved soffit arch (stays strictly inside shell!)
  const archShape = new THREE.Shape();
  archShape.moveTo(-0.41, 0);
  archShape.quadraticCurveTo(0, 0.16, 0.41, 0);
  archShape.lineTo(0.41, -0.02);
  archShape.lineTo(-0.41, -0.02);
  archShape.closePath();
  const archGeo = new THREE.ExtrudeGeometry(archShape, { depth: 0.34, bevelEnabled: false, curveSegments: 14 });
  archGeo.translate(0, 0, -0.17);
  const archInfill = mesh(archGeo, windowM, true, false);
  archInfill.position.set(tankX, 0.05 + tankH + 0.01, tankZ);
  g.add(archInfill);

  // Luminous glowing underwater tank backdrop (sunlit aqua top fading to deep glowing ocean blue!)
  const tankBackDeep = mesh(new THREE.BoxGeometry(tankW - 0.01, tankH * 0.52, 0.018), tankWallDeep, false, false);
  tankBackDeep.position.set(tankX, 0.05 + tankH * 0.26, tankZ - tankD * 0.5 + 0.022);
  g.add(tankBackDeep);

  const tankBackLit = mesh(new THREE.BoxGeometry(tankW - 0.01, tankH * 0.52, 0.018), tankWallLit, false, false);
  tankBackLit.position.set(tankX, 0.05 + tankH * 0.74, tankZ - tankD * 0.5 + 0.022);
  g.add(tankBackLit);

  for (const side of [-1, 1]) {
    const innerSide = mesh(new THREE.BoxGeometry(0.015, tankH, tankD - 0.03), tankWallDeep, false, false);
    innerSide.position.set(tankX + side * (tankW * 0.5 - 0.008), 0.05 + tankH * 0.5, tankZ);
    g.add(innerSide);
  }

  // Sunlit sandy aquarium seabed inside the tank
  const seabed = mesh(new THREE.BoxGeometry(tankW - 0.01, 0.03, tankD - 0.02), sandBed, false, true);
  seabed.position.set(tankX, 0.065, tankZ);
  g.add(seabed);

  // ---- 3. Sculpted Coral Reef, Branching Staghorn Corals, Hero Mantas & Schooling Fish ----
  const reefClusters: Array<[number, number, number, number, THREE.Material]> = [
    [-0.38, 0.095, 0.02, 0.072, rockM],
    [-0.33, 0.135, 0.04, 0.045, coralTerra],
    [-0.22, 0.092, -0.02, 0.065, rockM],
    [0.14, 0.098, -0.03, 0.076, rockM],
    [0.18, 0.138, 0.03, 0.048, coralRose],
  ];
  let cSeed = 300;
  for (const [rx, ry, rz, rr, mat] of reefClusters) {
    const coral = mesh(makeFoliageGeo(rr, cSeed++, 1.25, 0.72, 1.0, 0.26), mat, false, true);
    coral.position.set(rx, ry, rz);
    g.add(coral);
  }

  // Sculpted upright branching staghorn coral clusters (unmistakably coral, NOT smooth pillows!)
  const addStaghornCoral = (x: number, y: number, z: number, mat: THREE.Material, scale: number) => {
    const branches: Array<[number, number, number]> = [
      [0, 0.065, 0],
      [-0.028, 0.058, 0.012],
      [0.026, 0.062, -0.008],
      [0.014, 0.048, 0.026],
      [-0.016, 0.052, -0.022],
    ];
    for (const [dx, dy, dz] of branches) {
      addStrut(
        g,
        new THREE.Vector3(x, y, z),
        new THREE.Vector3(x + dx * scale, y + dy * scale, z + dz * scale),
        0.007 * scale,
        mat,
        5,
        false,
      );
    }
  };
  addStaghornCoral(-0.27, 0.095, 0.06, coralTerra, 1.15);
  addStaghornCoral(-0.14, 0.088, 0.05, coralOchre, 1.05);
  addStaghornCoral(0.08, 0.092, 0.06, coralRose, 1.12);
  addStaghornCoral(0.22, 0.095, 0.05, coralOchre, 0.95);

  // Tiered table coral discs & swaying sea kelp
  for (const [tx, ty, tz, tr, mat] of [
    [-0.35, 0.138, 0.07, 0.045, coralOchre],
    [0.14, 0.142, 0.06, 0.046, coralTerra],
  ] as Array<[number, number, number, number, THREE.Material]>) {
    const plate = mesh(new THREE.CylinderGeometry(tr, tr * 0.35, 0.012, 12), mat, false, false);
    plate.position.set(tx, ty, tz);
    g.add(plate);
  }
  for (let i = 0; i < 6; i++) {
    const kx = -0.40 + (i < 3 ? i * 0.06 : 0.46 + (i - 3) * 0.055);
    const kz = -0.08 + rng() * 0.12;
    const kh = 0.095 + rng() * 0.055;
    const kelp = mesh(new THREE.ConeGeometry(0.013, kh, 5), kelpM, false, false);
    kelp.position.set(kx, 0.08 + kh * 0.45, kz);
    kelp.rotation.z = (rng() - 0.5) * 0.3;
    g.add(kelp);
  }

  // HERO Giant Manta Ray banking gracefully right behind the panoramic viewing pane!
  const heroManta = makeMantaRay(0.66, mantaTop, mantaBelly);
  heroManta.position.set(-0.07, 0.255, 0.08);
  heroManta.rotation.set(0.68, 0.32, -0.34);
  g.add(heroManta);

  // Sleek white chevron shoulder markings on hero manta
  for (const side of [-1, 1]) {
    const mark = mesh(new THREE.SphereGeometry(0.024, 7, 5), mantaBelly, false, false);
    mark.scale.set(1.5, 0.16, 0.52);
    mark.position.set(side * 0.055, 0.012, -0.025);
    heroManta.add(mark);
  }

  // Second smaller Manta Ray gliding higher-left inside the tank
  const manta2 = makeMantaRay(0.36, mantaTop, mantaBelly);
  manta2.position.set(-0.31, 0.305, 0.02);
  manta2.rotation.set(0.58, 0.58, 0.24);
  g.add(manta2);

  // Bright schooling reef fish clearly visible near the viewing pane
  const fishSpecs: Array<[number, number, number, number, number, THREE.Material]> = [
    [-0.26, 0.22, 0.095, 0.036, 0.25, fishGold],
    [-0.19, 0.195, 0.105, 0.032, 0.18, fishGold],
    [-0.31, 0.245, 0.085, 0.030, 0.3, fishCoral],
    [0.10, 0.25, 0.095, 0.038, -0.22, fishSilver],
    [0.16, 0.28, 0.075, 0.034, -0.18, fishSilver],
    [0.21, 0.225, 0.10, 0.032, -0.28, fishSilver],
    [0.03, 0.17, 0.105, 0.030, 0.12, fishCoral],
    [-0.04, 0.158, 0.108, 0.028, 0.22, fishGold],
  ];
  for (const [fx, fy, fz, fs, fry, fmat] of fishSpecs) {
    const fGroup = new THREE.Group();
    fGroup.position.set(fx, fy, fz);
    fGroup.rotation.y = fry;
    const fBody = mesh(new THREE.SphereGeometry(fs, 8, 6), fmat, false, false);
    fBody.scale.set(1.45, 0.72, 0.35);
    fGroup.add(fBody);
    const fTail = mesh(new THREE.ConeGeometry(fs * 0.6, fs * 0.9, 4), fmat, false, false);
    fTail.rotation.z = -Math.PI / 2;
    fTail.scale.set(1, 1, 0.3);
    fTail.position.x = -fs * 1.35;
    fGroup.add(fTail);
    g.add(fGroup);
  }

  // ---- 4. Crystal-Clear Panoramic Tank Glass & Sleek Dark Steel Mullions ----
  const glassZ = tankZ + tankD * 0.5;
  const frontGlass = mesh(new THREE.BoxGeometry(tankW, tankH, 0.01), tankGlass, false, false);
  frontGlass.position.set(tankX, 0.05 + tankH * 0.5, glassZ);
  g.add(frontGlass);

  const sillBeam = mesh(new THREE.BoxGeometry(tankW + 0.14, 0.028, 0.06), stoneMid, true, true);
  sillBeam.position.set(tankX, 0.062, glassZ + 0.018);
  g.add(sillBeam);
  const topHeader = mesh(new THREE.BoxGeometry(tankW + 0.14, 0.024, 0.05), steelDark, true, false);
  topHeader.position.set(tankX, 0.05 + tankH + 0.01, glassZ + 0.008);
  g.add(topHeader);

  for (const mx of [-0.28, 0.08]) {
    const mullion = mesh(new THREE.BoxGeometry(0.008, tankH, 0.022), steelDark, true, false);
    mullion.position.set(mx, 0.05 + tankH * 0.5, glassZ + 0.005);
    g.add(mullion);
  }

  // ---- 5. Sweeping Intersecting Contemporary Wave Shell Roofs ----
  const mainRoofGeo = buildWaveShellRoof(1.08, 0.62, 0.23, 0.055, 0.024, 24, 12);
  const mainRoof = mesh(mainRoofGeo, whiteRoof, true, true);
  mainRoof.position.set(-0.10, 0.395, -0.02);
  mainRoof.rotation.y = 0.04;
  g.add(mainRoof);

  const soffitGeo = buildWaveShellRoof(1.02, 0.56, 0.225, 0.053, 0.006, 16, 8);
  const soffit = mesh(soffitGeo, soffitWood, false, false);
  soffit.position.set(-0.10, 0.389, -0.02);
  soffit.rotation.y = 0.04;
  g.add(soffit);

  // Subtle curved architectural standing-seam steel ribs along the main wave roof
  for (let r = -3; r <= 3; r++) {
    const u = 0.5 + r * 0.135;
    const rx = (u - 0.5) * 1.06;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 10; s++) {
      const v = s / 10;
      const z = (v - 0.5) * 0.61;
      const sx = Math.sin(u * Math.PI);
      const sz = Math.sin(v * Math.PI * 0.88 + 0.12);
      const y = 0.395 + Math.pow(sx, 0.85) * (0.35 + 0.65 * sz) * 0.23 + (v - 0.5) * 0.055 + 0.027;
      pts.push(new THREE.Vector3(rx - 0.10, y, z - 0.02));
    }
    const rib = mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.004, 4, false), steelLight, false, false);
    g.add(rib);
  }

  // Secondary overlapping lower wave pavilion on right (+x) housing the modern glazed entrance foyer
  const foyer = new THREE.Group();
  foyer.position.set(0.36, 0.05, 0.06);
  foyer.rotation.y = -0.18;
  const foyerGlass = mesh(new THREE.BoxGeometry(0.34, 0.175, 0.26), windowM, true, false);
  foyerGlass.position.y = 0.088;
  foyer.add(foyerGlass);
  for (let i = -2; i <= 2; i++) {
    const mul = mesh(new THREE.BoxGeometry(0.008, 0.178, 0.27), steelLight);
    mul.position.set(i * 0.078, 0.089, 0);
    foyer.add(mul);
  }
  const wingRoofGeo = buildWaveShellRoof(0.50, 0.42, 0.145, 0.04, 0.02, 16, 8);
  const wingRoof = mesh(wingRoofGeo, whiteRoof, true, true);
  wingRoof.position.set(0.02, 0.188, 0.01);
  foyer.add(wingRoof);
  // Matching subtle standing-seam steel ribs on secondary wave roof
  for (let r = -1; r <= 1; r++) {
    const u = 0.5 + r * 0.24;
    const rx = (u - 0.5) * 0.48;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 6; s++) {
      const v = s / 6;
      const z = (v - 0.5) * 0.41;
      const sx = Math.sin(u * Math.PI);
      const sz = Math.sin(v * Math.PI * 0.88 + 0.12);
      const y = 0.188 + Math.pow(sx, 0.85) * (0.35 + 0.65 * sz) * 0.145 + (v - 0.5) * 0.04 + 0.022;
      pts.push(new THREE.Vector3(rx + 0.02, y, z + 0.01));
    }
    foyer.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 6, 0.0032, 4, false), steelLight, false, false));
  }
  g.add(foyer);

  // Subtle coastal greenery planters framing the outer promenade corners
  for (const [px, pz, pr, sd] of [
    [-0.55, 0.06, 0.042, 920],
    [0.50, -0.06, 0.040, 921],
  ]) {
    const shrub = mesh(makeFoliageGeo(pr, sd, 1.15, 0.78, 1.1, 0.2), leaves[sd % leaves.length], true, true);
    shrub.position.set(px, 0.05 + pr * 0.55, pz);
    g.add(shrub);
  }

  // Sleek waterfront promenade guardrail along front edge (+z)
  const railPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const ang = 0.28 + (i / 14) * (Math.PI - 0.56);
    const rx = -0.02 + Math.cos(ang) * 0.61;
    const rz = -0.05 + Math.sin(ang) * 0.61 * 0.72;
    railPts.push(new THREE.Vector3(rx, 0.086, rz));
    if (i % 2 === 0) {
      const post = mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.036, 5, 1, true), steelLight);
      post.position.set(rx, 0.068, rz);
      g.add(post);
    }
  }
  g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 16, 0.0035, 4, false), steelLight, false, false));

  g.userData = { kind: 'oceanarium' };
  return g as Landmark;
}

// ============================================================================
// 6. SENTOSA BEACH (PALAWAN / SILOSO BEACH)
// Real place:
// - Layered shallow-to-deep tropical lagoon (wet sand -> crystal pale aqua ->
//   turquoise -> deeper coastal marine teal beneath a glossy water sheet).
// - Golden curved sandy beach + small offshore sandy islet (Southernmost Point
//   of Continental Asia!).
// - Iconic Palawan rope-and-timber suspension bridge crossing the turquoise
//   lagoon channel from main beach to the islet.
// - Authentic dark-timber stilted viewing tower with X-bracing, timber stairs,
//   perimeter railings, and hipped shingled tropical roof on the islet.
// - Elevated slatted wooden boardwalk deck, canvas beach parasols & slatted
//   wooden sunbeds with linen cushions, and gracefully arching coconut palms.
// ============================================================================

/** Museum-grade curving coconut palm with segmented tapered trunk, coconuts,
 *  and gracefully arched curved feather fronds (NOT toy spiky cones!). */
function makeRealisticPalm(
  height: number,
  leanX: number,
  leanZ: number,
  trunkMat: THREE.Material,
  frondMats: THREE.Material[],
  seed: number,
): THREE.Group {
  const g = new THREE.Group();
  const rng = makeRng(seed);

  // Smooth curving trunk path
  const p0 = new THREE.Vector3(0, 0, 0);
  const p1 = new THREE.Vector3(leanX * 0.35, height * 0.55, leanZ * 0.35);
  const p2 = new THREE.Vector3(leanX, height, leanZ);
  const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);

  // Custom tapered ringed palm trunk (outward-facing winding: a,b,c / b,d,c)
  const segs = 12;
  const radSegs = 8;
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= segs; j++) {
    const u = j / segs;
    const pt = curve.getPoint(u);
    const rBase = 0.030 * (1 - u * 0.58) + (j === 0 ? 0.01 : 0);
    const notch = 1 + 0.08 * Math.sin(j * Math.PI * 0.9);
    const r = rBase * notch;
    const N = frames.normals[j];
    const B = frames.binormals[j];
    for (let i = 0; i <= radSegs; i++) {
      const ang = (i / radSegs) * Math.PI * 2;
      pos.push(
        pt.x + (Math.cos(ang) * N.x + Math.sin(ang) * B.x) * r,
        pt.y + (Math.cos(ang) * N.y + Math.sin(ang) * B.y) * r,
        pt.z + (Math.cos(ang) * N.z + Math.sin(ang) * B.z) * r,
      );
    }
  }
  const stride = radSegs + 1;
  for (let j = 0; j < segs; j++) {
    for (let i = 0; i < radSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      idx.push(a, b, c);
      idx.push(b, d, c);
    }
  }
  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trunkGeo.setIndex(idx);
  trunkGeo.computeVertexNormals();
  g.add(mesh(trunkGeo, trunkMat, true, false));

  const crown = new THREE.Group();
  crown.position.copy(p2);
  g.add(crown);

  // Cluster of 3 tiny coconuts tucked under the crown
  const cocoMat = MAT.woodDark();
  for (let c = 0; c < 3; c++) {
    const ca = (c / 3) * Math.PI * 2 + seed;
    const coco = mesh(new THREE.SphereGeometry(0.013, 6, 5), cocoMat, false, false);
    coco.position.set(Math.cos(ca) * 0.016, -0.014, Math.sin(ca) * 0.016);
    crown.add(coco);
  }

  // Build reusable gracefully arched & folded double-sided-looking palm frond blade geometry
  const makeFrondGeo = (len: number, width: number, droop: number): THREE.BufferGeometry => {
    const steps = 6;
    const fPos: number[] = [];
    const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
      fPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    };
    const spine: THREE.Vector3[] = [];
    const left: THREE.Vector3[] = [];
    const right: THREE.Vector3[] = [];
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const r = u * len;
      const y = Math.sin(u * Math.PI * 0.72) * (len * 0.24) - u * u * droop;
      const w = Math.sin(Math.pow(u, 0.7) * Math.PI) * width;
      spine.push(new THREE.Vector3(r, y + 0.008 * (1 - u * 0.5), 0));
      left.push(new THREE.Vector3(r, y - w * 0.28, -w));
      right.push(new THREE.Vector3(r, y - w * 0.28, w));
    }
    for (let s = 0; s < steps; s++) {
      // Upper face of arched V-fold (both wings)
      pushTri(spine[s], left[s], left[s + 1]);
      pushTri(spine[s], left[s + 1], spine[s + 1]);
      pushTri(spine[s], right[s + 1], right[s]);
      pushTri(spine[s], spine[s + 1], right[s + 1]);
      // Underside face so drooping tips are visible from below too!
      pushTri(spine[s], left[s + 1], left[s]);
      pushTri(spine[s], spine[s + 1], left[s + 1]);
      pushTri(spine[s], right[s], right[s + 1]);
      pushTri(spine[s], right[s + 1], spine[s + 1]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
    geo.computeVertexNormals();
    return geo;
  };

  // 8–9 gracefully drooping layered palm fronds (lower tier drooping + upper tier arching)
  const frondCount = 9;
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const upper = i % 3 === 0;
    const fLen = (upper ? 0.22 : 0.28) * (0.88 + rng() * 0.24);
    const fDroop = upper ? 0.07 : 0.145;
    const fGeo = makeFrondGeo(fLen, 0.044, fDroop);
    const frond = mesh(fGeo, frondMats[i % frondMats.length], true, false);
    frond.rotation.y = ang;
    frond.rotation.z = upper ? 0.26 : -0.04;
    crown.add(frond);
  }

  return g;
}

export function buildSentosaBeach(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(1010);

  // Natural restrained coastal diorama palette (rich 3-step shallow-to-deep ocean contrast)
  const deepWaterBed = stdMat(0x1a5f82, { roughness: 0.78, metalness: 0 });
  const midWaterBed = stdMat(0x349bb2, { roughness: 0.78, metalness: 0 });
  const shallowWaterBed = stdMat(0x74d2ce, { roughness: 0.8, metalness: 0 });
  const wetSandM = stdMat(0xcbb382, { roughness: 0.85, metalness: 0 });
  const drySandM = stdMat(0xe8d5ab, { roughness: 0.92, metalness: 0 });
  const waterSheetM = MAT.waterClear(0x4cb0c8);
  const foamM = MAT.foamOpaque();

  const woodDeckM = MAT.woodDeck();
  const woodDarkM = MAT.woodDark();
  const woodPaleM = MAT.woodPale();
  const shingleRoofM = stdMat(0x7c553b, { roughness: 0.82, metalness: 0 });
  const ropeM = stdMat(0xc4b08e, { roughness: 0.85, metalness: 0 });
  const linenM = stdMat(0xf0eadc, { roughness: 0.78, metalness: 0 });
  const coralCanvasM = stdMat(0xc46752, { roughness: 0.75, metalness: 0 });
  const tealCanvasM = stdMat(0x4c8a8c, { roughness: 0.75, metalness: 0 });
  const leaves = MAT.leafPalette();

  // ---- 1. Thin Oval Coastal Lagoon with Multi-Zone Shallow-to-Deep Color Gradient ----
  const RX = 0.72;
  const zRatio = 0.86;
  // Deep coastal water outer bed (thickness 0.013)
  addThinDisc(g, RX, 0.013, deepWaterBed, 44, 1, zRatio, 0);

  // Mid turquoise lagoon shelf covering inner-back 75%
  const midShelf = mesh(new THREE.CylinderGeometry(0.62, 0.64, 0.005, 36), midWaterBed, false, true);
  midShelf.scale.set(1.02, 1, 0.78);
  midShelf.position.set(-0.04, 0.0135, -0.06);
  g.add(midShelf);

  // Shallow pale crystal-aqua sandbar around main beach & islet channel
  const shallowShelf = mesh(new THREE.CylinderGeometry(0.52, 0.55, 0.005, 32), shallowWaterBed, false, true);
  shallowShelf.scale.set(1.06, 1, 0.72);
  shallowShelf.position.set(-0.06, 0.0155, -0.10);
  g.add(shallowShelf);

  const isletShallow = mesh(new THREE.CylinderGeometry(0.28, 0.30, 0.005, 24), shallowWaterBed, false, true);
  isletShallow.position.set(0.36, 0.0155, 0.14);
  g.add(isletShallow);

  // Single glossy translucent lagoon water surface covering entire sea (roughness 0.12, metalness 0)
  const waterSurface = mesh(new THREE.CylinderGeometry(RX - 0.004, RX, 0.007, 44), waterSheetM, false, false);
  waterSurface.scale.set(1, 1, zRatio);
  waterSurface.position.y = 0.021;
  g.add(waterSurface);

  // ---- 2. Main Curving Golden Sand Beach (-x, -z) + Palawan Offshore Islet (+x, +z) ----
  const beachShape = new THREE.Shape();
  beachShape.moveTo(-0.60, 0.08);
  beachShape.quadraticCurveTo(-0.26, 0.19, 0.02, 0.02);
  beachShape.quadraticCurveTo(0.24, -0.14, 0.39, -0.34);
  beachShape.quadraticCurveTo(0.14, -0.56, -0.22, -0.56);
  beachShape.quadraticCurveTo(-0.56, -0.46, -0.60, 0.08);

  // Wet sand tidal skirt peeking gently above shallow aqua water
  const wetGeo = new THREE.ExtrudeGeometry(beachShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.028,
    bevelSegments: 2,
    curveSegments: 14,
  });
  wetGeo.rotateX(Math.PI / 2);
  const wetBeach = mesh(wetGeo, wetSandM, false, true);
  wetBeach.position.y = 0.031;
  g.add(wetBeach);

  // Dry sculpted golden sand dune beach
  const dryGeo = new THREE.ExtrudeGeometry(beachShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 14,
  });
  dryGeo.rotateX(Math.PI / 2);
  const dryBeach = mesh(dryGeo, drySandM, true, true);
  dryBeach.scale.set(0.94, 1, 0.94);
  dryBeach.position.set(-0.02, 0.05, -0.02);
  g.add(dryBeach);

  // Delicate shoreline white wave foam hugging main beach curve + islet rim
  const foamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, 0.024, 0.12),
    new THREE.Vector3(-0.32, 0.024, 0.21),
    new THREE.Vector3(-0.02, 0.024, 0.07),
    new THREE.Vector3(0.22, 0.024, -0.11),
    new THREE.Vector3(0.42, 0.024, -0.30),
  ]);
  const shorelineFoam = mesh(new THREE.TubeGeometry(foamCurve, 22, 0.011, 4, false), foamM, false, false);
  shorelineFoam.scale.set(1, 0.28, 1);
  shorelineFoam.position.y = 0.019;
  g.add(shorelineFoam);

  const isletFoam = mesh(new THREE.TorusGeometry(0.245, 0.007, 4, 28), foamM, false, false);
  isletFoam.rotation.x = Math.PI / 2;
  isletFoam.scale.set(1.08, 0.92, 0.35);
  isletFoam.position.set(0.36, 0.023, 0.15);
  g.add(isletFoam);

  // Offshore Palawan Islet (front-right sandy mound with wet rim)
  const isletWet = mesh(new THREE.CylinderGeometry(0.22, 0.242, 0.018, 24), wetSandM, false, true);
  isletWet.scale.set(1.08, 1, 0.92);
  isletWet.position.set(0.36, 0.023, 0.15);
  g.add(isletWet);
  const isletSand = mesh(new THREE.CylinderGeometry(0.18, 0.212, 0.03, 24), drySandM, true, true);
  isletSand.scale.set(1.06, 1, 0.9);
  isletSand.position.set(0.36, 0.043, 0.15);
  g.add(isletSand);

  // ---- 3. Elevated Slatted Wooden Beach Deck / Boardwalk visibly framing back-left beach ----
  const deckGroup = new THREE.Group();
  deckGroup.position.set(-0.32, 0.05, -0.34);
  deckGroup.rotation.y = 0.48;
  g.add(deckGroup);

  for (const sz of [-0.095, 0.095]) {
    const stringer = mesh(new THREE.BoxGeometry(0.48, 0.016, 0.016), woodDarkM, true, false);
    stringer.position.set(0, 0.016, sz);
    deckGroup.add(stringer);
  }
  for (const sx of [-0.21, 0, 0.21]) {
    for (const sz of [-0.085, 0.085]) {
      const post = mesh(new THREE.BoxGeometry(0.016, 0.032, 0.016), woodDarkM);
      post.position.set(sx, 0.008, sz);
      deckGroup.add(post);
    }
  }
  const plankCount = 13;
  for (let i = 0; i < plankCount; i++) {
    const px = -0.23 + (i / (plankCount - 1)) * 0.46;
    const plank = mesh(new THREE.BoxGeometry(0.029, 0.011, 0.21), i % 3 === 0 ? woodPaleM : woodDeckM, true, true);
    plank.position.set(px, 0.028, 0);
    deckGroup.add(plank);
  }
  // Low timber balustrade along back edge of boardwalk + wide timber step down to sand
  for (const rx of [-0.22, -0.07, 0.08, 0.22]) {
    const post = mesh(new THREE.BoxGeometry(0.011, 0.06, 0.011), woodDarkM);
    post.position.set(rx, 0.058, -0.095);
    deckGroup.add(post);
  }
  const deckRail = mesh(new THREE.BoxGeometry(0.46, 0.009, 0.012), woodPaleM, true, false);
  deckRail.position.set(0, 0.086, -0.095);
  deckGroup.add(deckRail);

  const stepPlank = mesh(new THREE.BoxGeometry(0.18, 0.01, 0.055), woodPaleM, true, true);
  stepPlank.position.set(0.04, 0.014, 0.13);
  deckGroup.add(stepPlank);

  // Restrained vintage cream-and-teal surfboard propped beside the wooden boardwalk!
  const board = mesh(new THREE.SphereGeometry(0.024, 8, 6), linenM, true, false);
  board.scale.set(0.42, 3.1, 0.95);
  board.position.set(-0.23, 0.078, 0.055);
  board.rotation.z = -0.22;
  deckGroup.add(board);

  // ---- 4. Beach Parasols & Slatted Wooden Sunbeds cleanly on open golden sand (ZERO overlap!) ----
  const addParasolAndSunbed = (
    x: number,
    z: number,
    rotY: number,
    canopyMat: THREE.Material,
    tiltZ: number,
  ) => {
    const set = new THREE.Group();
    set.position.set(x, 0.052, z);
    set.rotation.y = rotY;

    const umb = new THREE.Group();
    umb.position.set(-0.07, 0, -0.02);
    umb.rotation.z = tiltZ;
    const pole = mesh(new THREE.CylinderGeometry(0.0055, 0.0065, 0.21, 6, 1, true), woodDarkM);
    pole.position.y = 0.105;
    umb.add(pole);
    const canopy = mesh(new THREE.ConeGeometry(0.125, 0.048, 8), canopyMat, true, true);
    canopy.position.y = 0.212;
    umb.add(canopy);
    const valance = mesh(new THREE.CylinderGeometry(0.126, 0.128, 0.013, 8, 1, true), linenM, false, false);
    valance.position.y = 0.185;
    umb.add(valance);
    const finial = mesh(new THREE.SphereGeometry(0.007, 6, 5), woodDarkM);
    finial.position.y = 0.24;
    umb.add(finial);
    set.add(umb);

    for (const bx of [0.028, 0.105]) {
      const bed = new THREE.Group();
      bed.position.set(bx, 0, 0.025);
      const base = mesh(new THREE.BoxGeometry(0.054, 0.011, 0.138), woodDeckM, true, true);
      base.position.set(0, 0.023, 0.008);
      bed.add(base);
      const cushion = mesh(new THREE.BoxGeometry(0.048, 0.011, 0.09), linenM, true, true);
      cushion.position.set(0, 0.032, 0.028);
      bed.add(cushion);
      const back = mesh(new THREE.BoxGeometry(0.052, 0.011, 0.058), woodDeckM, true, true);
      back.position.set(0, 0.046, -0.04);
      back.rotation.x = 0.58;
      bed.add(back);
      const backPad = mesh(new THREE.BoxGeometry(0.046, 0.01, 0.05), linenM, false, false);
      backPad.position.set(0, 0.053, -0.036);
      backPad.rotation.x = 0.58;
      bed.add(backPad);
      for (const [lx, lz] of [
        [-0.022, -0.046],
        [0.022, -0.046],
        [-0.022, 0.066],
        [0.022, 0.066],
      ]) {
        const leg = mesh(new THREE.BoxGeometry(0.0065, 0.023, 0.0065), woodDarkM);
        leg.position.set(lx, 0.0115, lz);
        bed.add(leg);
      }
      set.add(bed);
    }

    g.add(set);
  };

  addParasolAndSunbed(-0.36, 0.01, 0.25, coralCanvasM, -0.1);
  addParasolAndSunbed(-0.07, -0.18, 0.65, tealCanvasM, 0.08);

  // ---- 5. Iconic Palawan Rope-and-Timber Suspension Bridge (흔들다리) ----
  const bStart = new THREE.Vector3(-0.02, 0.062, -0.04);
  const bEnd = new THREE.Vector3(0.25, 0.062, 0.11);
  const bDir = new THREE.Vector3().subVectors(bEnd, bStart);
  const bRight = new THREE.Vector3(-bDir.z, 0, bDir.x).normalize();

  // Timber portal towers on each shore
  for (const anchor of [bStart, bEnd]) {
    for (const side of [-1, 1]) {
      const pPos = anchor.clone().addScaledVector(bRight, side * 0.048);
      const towerPost = mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.165, 6), woodDarkM, true, false);
      towerPost.position.set(pPos.x, pPos.y + 0.078, pPos.z);
      g.add(towerPost);
    }
    // Crossbar tying the twin tower posts
    const pL = anchor.clone().addScaledVector(bRight, -0.054).add(new THREE.Vector3(0, 0.145, 0));
    const pR = anchor.clone().addScaledVector(bRight, 0.054).add(new THREE.Vector3(0, 0.145, 0));
    addStrut(g, pL, pR, 0.007, woodDarkM, 5, true);
  }

  // Gently sagging timber-plank walkway deck crossing the turquoise lagoon channel
  const plankSteps = 12;
  const deckMid = (u: number) => {
    const p = new THREE.Vector3().lerpVectors(bStart, bEnd, u);
    // Gentle catenary arch/sag clearing the turquoise lagoon below
    p.y = 0.075 - Math.sin(u * Math.PI) * 0.016 + 0.018;
    return p;
  };
  for (let i = 0; i <= plankSteps; i++) {
    const u = i / plankSteps;
    const p = deckMid(u);
    const plank = mesh(new THREE.BoxGeometry(0.022, 0.008, 0.088), i % 2 === 0 ? woodDeckM : woodPaleM, true, false);
    plank.position.copy(p);
    plank.rotation.y = -Math.atan2(bDir.z, bDir.x);
    g.add(plank);
  }

  // Sweeping catenary main suspension cables & vertical rope suspenders on both sides!
  for (const side of [-1, 1]) {
    const c0 = bStart.clone().addScaledVector(bRight, side * 0.048).add(new THREE.Vector3(0, 0.148, 0));
    const c2 = bEnd.clone().addScaledVector(bRight, side * 0.048).add(new THREE.Vector3(0, 0.148, 0));
    const c1 = new THREE.Vector3().lerpVectors(c0, c2, 0.5);
    c1.y = 0.11;
    const cableCurve = new THREE.QuadraticBezierCurve3(c0, c1, c2);
    g.add(mesh(new THREE.TubeGeometry(cableCurve, 14, 0.0042, 4, false), ropeM, true, false));

    // Lower handrail rope
    const r0 = bStart.clone().addScaledVector(bRight, side * 0.045).add(new THREE.Vector3(0, 0.095, 0));
    const r2 = bEnd.clone().addScaledVector(bRight, side * 0.045).add(new THREE.Vector3(0, 0.095, 0));
    const r1 = new THREE.Vector3().lerpVectors(r0, r2, 0.5);
    r1.y = 0.08;
    g.add(mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(r0, r1, r2), 12, 0.0028, 4, false), ropeM, false, false));

    // Vertical suspender ropes connecting catenary cable down to plank deck
    for (let s = 1; s < 6; s++) {
      const u = s / 6;
      const pTop = cableCurve.getPoint(u);
      const pBot = deckMid(u).addScaledVector(bRight, side * 0.045);
      addStrut(g, pTop, pBot, 0.002, ropeM, 4, false);
    }
  }

  // ---- 6. Small Timber Viewing Tower on Palawan Islet (stairs facing bridge landing with clean clearance!) ----
  const tower = new THREE.Group();
  tower.position.set(0.425, 0.05, 0.17);
  tower.rotation.y = -0.95;
  g.add(tower);

  const halfS = 0.068;
  const deckY = 0.22;
  const roofY = 0.39;

  // 4 dark-timber stilts from sand up to roof eaves + crisp diagonal X-bracing
  const corners: Array<[number, number]> = [
    [-halfS, -halfS],
    [halfS, -halfS],
    [halfS, halfS],
    [-halfS, halfS],
  ];
  for (const [cx, cz] of corners) {
    const stilt = mesh(new THREE.CylinderGeometry(0.008, 0.011, roofY, 6), woodDarkM, true, false);
    stilt.position.set(cx, roofY * 0.5, cz);
    tower.add(stilt);
  }
  // Structural X-bracing on all 4 lower faces
  for (let side = 0; side < 4; side++) {
    const [x1, z1] = corners[side];
    const [x2, z2] = corners[(side + 1) % 4];
    addStrut(tower, new THREE.Vector3(x1, 0.02, z1), new THREE.Vector3(x2, deckY - 0.01, z2), 0.0045, woodDarkM, 4, false);
    addStrut(tower, new THREE.Vector3(x2, 0.02, z2), new THREE.Vector3(x1, deckY - 0.01, z1), 0.0045, woodDarkM, 4, false);
  }

  // Cantilevered wooden viewing deck + timber perimeter guardrails
  const viewDeck = mesh(new THREE.BoxGeometry(0.21, 0.018, 0.21), woodDeckM, true, true);
  viewDeck.position.y = deckY;
  tower.add(viewDeck);

  const railR = 0.098;
  for (const ry of [deckY + 0.055, deckY + 0.028]) {
    for (let side = 0; side < 4; side++) {
      const a = new THREE.Vector3(
        side === 0 || side === 3 ? -railR : railR,
        ry,
        side < 2 ? -railR : railR,
      );
      const b = new THREE.Vector3(
        side === 0 || side === 1 ? railR : -railR,
        ry,
        side === 1 || side === 2 ? railR : -railR,
      );
      addStrut(tower, a, b, 0.0038, woodPaleM, 4, false);
    }
  }
  for (const [rx, rz] of [
    [-railR, -railR],
    [railR, -railR],
    [railR, railR],
    [-railR, railR],
  ]) {
    const rPost = mesh(new THREE.BoxGeometry(0.009, 0.058, 0.009), woodDarkM);
    rPost.position.set(rx, deckY + 0.032, rz);
    tower.add(rPost);
  }

  // Angled timber access stair ladder climbing from islet sand up to viewing deck
  for (const sx of [-0.025, 0.025]) {
    addStrut(tower, new THREE.Vector3(sx, 0.0, 0.175), new THREE.Vector3(sx, deckY, 0.095), 0.0055, woodDarkM, 4, true);
  }
  for (let st = 1; st <= 5; st++) {
    const u = st / 6;
    const tread = mesh(new THREE.BoxGeometry(0.052, 0.007, 0.022), woodPaleM, false, false);
    tread.position.set(0, u * deckY, 0.175 * (1 - u) + 0.095 * u);
    tower.add(tread);
  }

  // Pitched overhanging tropical timber-shingle hipped roof with ridge finial
  const roofLower = mesh(new THREE.ConeGeometry(0.185, 0.088, 4), shingleRoofM, true, true);
  roofLower.rotation.y = Math.PI / 4;
  roofLower.position.y = roofY + 0.036;
  tower.add(roofLower);

  const roofUpper = mesh(new THREE.ConeGeometry(0.115, 0.068, 4), woodDarkM, true, false);
  roofUpper.rotation.y = Math.PI / 4;
  roofUpper.position.y = roofY + 0.092;
  tower.add(roofUpper);

  const roofFinial = mesh(new THREE.CylinderGeometry(0.003, 0.007, 0.042, 6), woodDarkM);
  roofFinial.position.y = roofY + 0.135;
  tower.add(roofFinial);

  // ---- 7. Gracefully Arching Coconut Palm Trees & Coastal Shrubs ----
  const palmTrunkM = stdMat(0x8c6848, { roughness: 0.82, metalness: 0 });
  const palmSpecs: Array<[number, number, number, number, number, number]> = [
    [-0.50, -0.18, 0.62, 0.12, 0.15, 11], // Tall palm leaning over beach
    [-0.22, -0.46, 0.56, -0.08, 0.12, 22], // Back-center palm behind boardwalk
    [0.14, -0.32, 0.52, 0.15, 0.14, 33], // Leaning romantically over lagoon channel
    [0.49, 0.04, 0.44, 0.11, -0.10, 44], // Islet coconut palm leaning seaward cleanly away from tower roof
  ];
  for (const [px, pz, ph, lx, lz, s] of palmSpecs) {
    const palm = makeRealisticPalm(ph, lx, lz, palmTrunkM, leaves, s);
    palm.position.set(px, 0.048, pz);
    g.add(palm);
  }

  // Natural coastal tropical dune bushes anchoring the boardwalk & headland
  let bushSeed = 610;
  for (const [bx, bz, br] of [
    [-0.58, -0.32, 0.068],
    [-0.46, -0.44, 0.075],
    [-0.10, -0.48, 0.064],
    [0.24, -0.36, 0.058],
    [0.48, 0.22, 0.046],
  ]) {
    const bush = mesh(
      makeFoliageGeo(br, bushSeed++, 1.2, 0.72, 1.1, 0.22),
      leaves[Math.floor(rng() * leaves.length)],
      true,
      true,
    );
    bush.position.set(bx, 0.045 + br * 0.52, bz);
    g.add(bush);
  }

  g.userData = { kind: 'sentosaBeach' };
  return g as Landmark;
}

// ============================================================================
// 7. SINGAPORE CABLE CAR (MOUNT FABER / SENTOSA LINE)
// Real landmark:
// - Modern hillside cable car station perched on a stone/green slope (-x)
//   with glazed concourse, cantilevered winged canopy roof & open cable portal.
// - Tall slender 4-leg open galvanized steel lattice pylon (+x, height ~1.12)
//   with 7 X-braced lattice bays, cantilevered steel cross-arm truss,
//   maintenance catwalk railing, and multi-wheel sheave roller batteries.
// - Dual parallel catenary steel cables soaring dynamically upward from the
//   station across a wooded valley over the tall pylon.
// - 3 sleek panoramic glass gondolas placed statically in hero mid-air poses
//   with curved steel J-hangers, chamfered cabs, clear glass & interior seats!
// ============================================================================
function makeGlassGondola(
  trimMat: THREE.Material,
  steelDark: THREE.Material,
  steelLight: THREE.Material,
  glassM: THREE.Material,
  seatMat: THREE.Material,
): THREE.Group {
  const gon = new THREE.Group();

  // Cable grip clamp & curved J-hanger arm descending to cabin roof pivot
  const clamp = mesh(new THREE.BoxGeometry(0.036, 0.014, 0.016), steelDark);
  gon.add(clamp);

  const hangerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.028, 0.022),
    new THREE.Vector3(0, -0.068, 0.018),
    new THREE.Vector3(0, -0.095, 0),
  ]);
  gon.add(mesh(new THREE.TubeGeometry(hangerCurve, 8, 0.0042, 4, false), steelLight, true, false));

  // Cabin assembly hanging cleanly below pivot at y = -0.165
  const cabY = -0.165;
  // Lower beveled chassis skirt (8-sided sleek octagonal gondola footprint!)
  const skirt = mesh(new THREE.CylinderGeometry(0.072, 0.062, 0.052, 8), trimMat, true, true);
  skirt.scale.set(1.18, 1, 0.84);
  skirt.rotation.y = Math.PI / 8;
  skirt.position.y = cabY - 0.038;
  gon.add(skirt);

  // Interior twin wooden/charcoal bench seats clearly visible through the panoramic glass!
  for (const sx of [-0.042, 0.042]) {
    const seat = mesh(new THREE.BoxGeometry(0.024, 0.018, 0.074), seatMat, false, false);
    seat.position.set(sx, cabY - 0.012, 0);
    gon.add(seat);
  }

  // Panoramic 360-degree clear glass cabin walls
  const cabinGlass = mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.076, 8, 1, true), glassM, false, false);
  cabinGlass.scale.set(1.16, 1, 0.82);
  cabinGlass.rotation.y = Math.PI / 8;
  cabinGlass.position.y = cabY + 0.022;
  gon.add(cabinGlass);

  // 4 slender dark-steel corner mullions framing the glass walls
  for (const [mx, mz] of [
    [-0.066, -0.042],
    [0.066, -0.042],
    [0.066, 0.042],
    [-0.066, 0.042],
  ]) {
    const mul = mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.078, 4, 1, true), steelDark, false, false);
    mul.position.set(mx, cabY + 0.022, mz);
    gon.add(mul);
  }

  // Sleek chamfered dark-metallic roof cap & top ventilation pod
  const roofCap = mesh(new THREE.CylinderGeometry(0.056, 0.07, 0.024, 8), steelDark, true, true);
  roofCap.scale.set(1.16, 1, 0.84);
  roofCap.rotation.y = Math.PI / 8;
  roofCap.position.y = cabY + 0.07;
  gon.add(roofCap);

  const bumper = mesh(new THREE.TorusGeometry(0.068, 0.0045, 4, 8), steelLight, false, false);
  bumper.rotation.x = Math.PI / 2;
  bumper.rotation.z = Math.PI / 8;
  bumper.scale.set(1.18, 0.84, 1);
  bumper.position.y = cabY - 0.014;
  gon.add(bumper);

  return gon;
}

export function buildCableCar(): Landmark {
  const g = new THREE.Group();

  const meadowM = MAT.meadow();
  const hillDarkM = stdMat(0x557c44, { roughness: 0.9, metalness: 0 });
  const concrete = MAT.concreteLight();
  const concreteMid = MAT.concreteMid();
  const whiteRoof = MAT.whiteWall();
  const soffitWood = MAT.woodPale();
  const steelLight = MAT.steelLight();
  const steelMid = MAT.steelMid();
  const steelDark = MAT.steelDark();
  const windowM = MAT.windowGlass();
  const cabGlass = MAT.clearGlass(0x9bd2ea);
  const seatWood = MAT.woodDeck();
  const leaves = MAT.leafPalette();
  const trunkM = MAT.woodDark();

  // ---- 1. Thin Rounded Coastal-Hillside Base Contour (<= 0.018, NO chunky rectangle!) ----
  const baseShape = new THREE.Shape();
  const bw = 0.72;
  const bd = 0.36;
  const br = 0.16;
  baseShape.moveTo(-bw + br, -bd);
  baseShape.lineTo(bw - br, -bd);
  baseShape.quadraticCurveTo(bw, -bd, bw, -bd + br);
  baseShape.lineTo(bw, bd - br);
  baseShape.quadraticCurveTo(bw, bd, bw - br, bd);
  baseShape.lineTo(-bw + br, bd);
  baseShape.quadraticCurveTo(-bw, bd, -bw, bd - br);
  baseShape.lineTo(-bw, -bd + br);
  baseShape.quadraticCurveTo(-bw, -bd, -bw + br, -bd);
  const baseGeo = new THREE.ExtrudeGeometry(baseShape, {
    depth: 0.015,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.008,
    bevelSegments: 1,
    curveSegments: 10,
  });
  baseGeo.rotateX(Math.PI / 2);
  const basePlinth = mesh(baseGeo, meadowM, false, true);
  basePlinth.position.y = 0.018;
  g.add(basePlinth);

  // Mount Faber gentle wooded hillside ridge under the left station (-x)
  const stationHill = mesh(
    new THREE.SphereGeometry(0.36, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
    hillDarkM,
    false,
    true,
  );
  stationHill.scale.set(1.12, 0.56, 0.92);
  stationHill.position.set(-0.42, 0.012, 0);
  g.add(stationHill);

  // Subtle green embankment under the tall lattice pylon (+x)
  const pylonMound = mesh(
    new THREE.SphereGeometry(0.22, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45),
    hillDarkM,
    false,
    true,
  );
  pylonMound.scale.set(1.05, 0.32, 1.0);
  pylonMound.position.set(0.42, 0.012, 0);
  g.add(pylonMound);

  // Lush multi-cluster tropical trees in the valley below the cables (2-3 overlapping varied-green puffs per tree!)
  let tSeed = 1150;
  for (const [tx, tz, tr, th] of [
    [-0.14, -0.20, 0.088, 0.16],
    [0.08, -0.22, 0.10, 0.19],
    [0.24, -0.18, 0.08, 0.14],
    [-0.08, 0.22, 0.078, 0.13],
    [0.18, 0.23, 0.086, 0.15],
    [-0.64, -0.18, 0.076, 0.18],
    [-0.62, 0.19, 0.072, 0.16],
  ]) {
    const tk = mesh(new THREE.CylinderGeometry(0.008, 0.014, th, 5, 1, true), trunkM, true, false);
    tk.position.set(tx, 0.018 + th * 0.5, tz);
    g.add(tk);
    // Main canopy puff + 2 organic offset sub-clusters in varied natural greens
    const topY = 0.018 + th + tr * 0.45;
    const c1 = mesh(makeFoliageGeo(tr, tSeed++, 1.15, 0.78, 1.08, 0.2), leaves[tSeed % leaves.length], true, true);
    c1.position.set(tx, topY, tz);
    g.add(c1);
    const c2 = mesh(makeFoliageGeo(tr * 0.74, tSeed++, 1.1, 0.76, 1.05, 0.22), leaves[(tSeed + 1) % leaves.length], true, true);
    c2.position.set(tx + tr * 0.52, topY - tr * 0.18, tz + tr * 0.28);
    g.add(c2);
    const c3 = mesh(makeFoliageGeo(tr * 0.68, tSeed++, 1.05, 0.75, 1.1, 0.22), leaves[(tSeed + 2) % leaves.length], true, true);
    c3.position.set(tx - tr * 0.44, topY - tr * 0.12, tz - tr * 0.30);
    g.add(c3);
  }

  // ---- 2. Modern Hillside Cable Car Station (승강장) on Left (x = -0.47) ----
  const station = new THREE.Group();
  station.position.set(-0.47, 0.175, 0);
  g.add(station);

  // Architectural concrete retaining podium, stepped entry stairs & viewing terrace
  const stPod = mesh(new THREE.BoxGeometry(0.36, 0.15, 0.44), concreteMid, true, true);
  stPod.position.set(-0.02, 0.03, 0);
  station.add(stPod);
  const stDeck = mesh(new THREE.BoxGeometry(0.40, 0.022, 0.48), concrete, true, true);
  stDeck.position.set(0.0, 0.11, 0);
  station.add(stDeck);

  // Crisp concrete architectural entrance steps with sloped side cheek walls & steel handrail (+z)
  for (let s = 0; s < 3; s++) {
    const step = mesh(new THREE.BoxGeometry(0.14, 0.022, 0.032), concrete, true, true);
    step.position.set(-0.06, 0.088 - s * 0.024, 0.245 + s * 0.026);
    station.add(step);
  }
  for (const side of [-1, 1]) {
    const sx = -0.06 + side * 0.075;
    addStrut(station, new THREE.Vector3(sx, 0.11, 0.232), new THREE.Vector3(sx, 0.032, 0.312), 0.011, concreteMid, 4, true);
    addStrut(station, new THREE.Vector3(sx, 0.148, 0.232), new THREE.Vector3(sx, 0.072, 0.312), 0.0032, steelLight, 4, false);
  }

  // Subtle steel handrail around station front viewing deck
  const deckRailF = mesh(new THREE.BoxGeometry(0.24, 0.005, 0.005), steelLight);
  deckRailF.position.set(0.07, 0.15, 0.23);
  station.add(deckRailF);
  for (const rx of [-0.04, 0.07, 0.18]) {
    const rp = mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.034, 4, 1, true), steelLight);
    rp.position.set(rx, 0.135, 0.23);
    station.add(rp);
  }

  // Glazed upper boarding hall with dark recessed cable exit bay facing +x
  const hallCore = mesh(new THREE.BoxGeometry(0.28, 0.20, 0.36), windowM, true, false);
  hallCore.position.set(-0.03, 0.22, 0);
  station.add(hallCore);

  // Open steel portal frame columns & angled cantilevered steel roof struts at the cable exit (+x)
  for (const pz of [-0.17, 0, 0.17]) {
    const col = mesh(new THREE.BoxGeometry(0.016, 0.21, 0.016), steelDark, true, false);
    col.position.set(0.115, 0.225, pz);
    station.add(col);
    if (pz !== 0) {
      addStrut(station, new THREE.Vector3(0.115, 0.26, pz), new THREE.Vector3(0.21, 0.34, pz), 0.0055, steelLight, 4, false);
    }
  }
  // Vertical mullions on front & back glazed walls
  for (const mx of [-0.14, -0.06, 0.02, 0.10]) {
    const mul = mesh(new THREE.BoxGeometry(0.008, 0.202, 0.368), steelLight, false, false);
    mul.position.set(mx, 0.22, 0);
    station.add(mul);
  }

  // Interior horizontal bullwheel & cable guide beam peeking inside the station portal
  const bullwheel = mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.018, 20), steelDark);
  bullwheel.position.set(0.08, 0.295, 0);
  station.add(bullwheel);

  // Dramatic cantilevered winged station roof canopy + subtle standing-seam ribs
  const stRoof = mesh(buildWaveShellRoof(0.48, 0.54, 0.078, 0.02, 0.02, 14, 8), whiteRoof, true, true);
  stRoof.position.set(0.015, 0.325, 0);
  stRoof.rotation.z = 0.08;
  station.add(stRoof);

  const stSoffit = mesh(buildWaveShellRoof(0.44, 0.50, 0.075, 0.018, 0.005, 10, 6), soffitWood, false, false);
  stSoffit.position.set(0.015, 0.319, 0);
  stSoffit.rotation.z = 0.08;
  station.add(stSoffit);

  // Curved standing-seam steel ribs conforming seamlessly to the winged station roof curvature!
  const roofRibGroup = new THREE.Group();
  roofRibGroup.position.set(0.015, 0.325, 0);
  roofRibGroup.rotation.z = 0.08;
  for (const rFrac of [0.18, 0.39, 0.61, 0.82]) {
    const rz = (rFrac - 0.5) * 0.52;
    const sz = Math.sin(rFrac * Math.PI * 0.88 + 0.12);
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 10; s++) {
      const u = s / 10;
      const rx = (u - 0.5) * 0.47;
      const sx = Math.sin(u * Math.PI);
      const y = Math.pow(sx, 0.85) * (0.35 + 0.65 * sz) * 0.078 + (rFrac - 0.5) * 0.02 + 0.022;
      pts.push(new THREE.Vector3(rx, y, rz));
    }
    roofRibGroup.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.0034, 4, false), steelLight, false, false));
  }
  station.add(roofRibGroup);

  // ---- 3. Tall Slender 4-Leg Galvanized Steel Lattice Pylon (가늘고 높은 철탑) ----
  const pylonX = 0.45;
  const pylon = new THREE.Group();
  pylon.position.set(pylonX, 0.04, 0);
  g.add(pylon);

  // Chamfered concrete pylon pedestal foundation
  const pyFoot = mesh(new THREE.CylinderGeometry(0.105, 0.13, 0.07, 8), concrete, true, true);
  pyFoot.position.y = 0.035;
  pylon.add(pyFoot);

  // 4 tapered slender steel corner legs rising cleanly from y=0.06 up to y=0.98 (world y=1.02!)
  const y0 = 0.065;
  const yTop = 0.98;
  const wBot = 0.078;
  const wTop = 0.034;
  const bays = 7;

  const legPt = (cx: number, cz: number, u: number) => {
    const w = wBot * (1 - u) + wTop * u;
    return new THREE.Vector3(cx * w, y0 + (yTop - y0) * u, cz * w);
  };
  const cornerSigns: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];

  for (const [cx, cz] of cornerSigns) {
    addStrut(pylon, legPt(cx, cz, 0), legPt(cx, cz, 1), 0.0068, steelLight, 5, true);
  }

  for (let b = 0; b < bays; b++) {
    const u0 = b / bays;
    const u1 = (b + 1) / bays;
    for (let f = 0; f < 4; f++) {
      const [x1, z1] = cornerSigns[f];
      const [x2, z2] = cornerSigns[(f + 1) % 4];
      const a0 = legPt(x1, z1, u0);
      const b0 = legPt(x2, z2, u0);
      const a1 = legPt(x1, z1, u1);
      const b1 = legPt(x2, z2, u1);
      addStrut(pylon, a1, b1, 0.0038, steelMid, 4, true);
      addStrut(pylon, a0, b1, 0.003, steelMid, 3, false);
      addStrut(pylon, b0, a1, 0.003, steelMid, 3, false);
    }
  }

  const crossArmY = 0.965;
  const cableHalfZ = 0.165;
  const armBeam = mesh(new THREE.BoxGeometry(0.056, 0.032, cableHalfZ * 2 + 0.06), steelLight, true, true);
  armBeam.position.y = crossArmY;
  pylon.add(armBeam);

  for (const side of [-1, 1]) {
    addStrut(
      pylon,
      new THREE.Vector3(0, crossArmY - 0.125, side * 0.036),
      new THREE.Vector3(0, crossArmY - 0.01, side * (cableHalfZ - 0.01)),
      0.0055,
      steelLight,
      5,
      true,
    );
  }

  const catwalk = mesh(new THREE.BoxGeometry(0.088, 0.008, cableHalfZ * 2 + 0.04), steelMid, true, false);
  catwalk.position.y = crossArmY + 0.02;
  pylon.add(catwalk);
  for (const rx of [-0.04, 0.04]) {
    const rail = mesh(new THREE.BoxGeometry(0.004, 0.004, cableHalfZ * 2 + 0.02), steelLight, false, false);
    rail.position.set(rx, crossArmY + 0.052, 0);
    pylon.add(rail);
    for (const rz of [-cableHalfZ, 0, cableHalfZ]) {
      const post = mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.032, 4, 1, true), steelLight, false, false);
      post.position.set(rx, crossArmY + 0.036, rz);
      pylon.add(post);
    }
  }
  const lightningSpire = mesh(new THREE.CylinderGeometry(0.0022, 0.005, 0.11, 6, 1, true), steelLight);
  lightningSpire.position.y = crossArmY + 0.075;
  pylon.add(lightningSpire);

  const wheelGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.014, 12);
  wheelGeo.rotateX(Math.PI / 2);
  for (const sz of [-cableHalfZ, cableHalfZ]) {
    const rocker = mesh(new THREE.BoxGeometry(0.14, 0.016, 0.022), steelDark, true, false);
    rocker.position.set(0, crossArmY + 0.005, sz);
    rocker.rotation.z = 0.24;
    pylon.add(rocker);
    for (let w = -1.5; w <= 1.5; w += 1) {
      const wh = mesh(wheelGeo, steelDark, false, false);
      wh.position.set(w * 0.036, crossArmY + 0.016 + w * 0.009, sz);
      pylon.add(wh);
    }
  }

  // Low sleek architectural concrete cable tension-anchor blocks at far right edge (x = +0.67, NO clunky tall goalposts!)
  for (const sz of [-cableHalfZ, cableHalfZ]) {
    const block = mesh(new THREE.BoxGeometry(0.068, 0.065, 0.056), concrete, true, true);
    block.position.set(0.66, 0.048, sz);
    block.rotation.z = 0.25;
    g.add(block);
    const lug = mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.04, 6), steelDark);
    lug.position.set(0.65, 0.088, sz);
    lug.rotation.z = 0.25;
    g.add(lug);
  }

  // ---- 4. Dual Parallel Catenary Cables (station -> soaring upward -> tall pylon -> low tension anchor) ----
  const mainCurves: THREE.QuadraticBezierCurve3[] = [];
  for (const cz of [cableHalfZ, -cableHalfZ]) {
    const pStart = new THREE.Vector3(-0.36, 0.47, cz);
    const pEnd = new THREE.Vector3(pylonX, 0.04 + crossArmY + 0.022, cz);
    const pMid = new THREE.Vector3(0.05, 0.65, cz);
    const spanCurve = new THREE.QuadraticBezierCurve3(pStart, pMid, pEnd);
    mainCurves.push(spanCurve);
    g.add(mesh(new THREE.TubeGeometry(spanCurve, 22, 0.0052, 5, false), steelDark, false, false));

    const upperCurve = new THREE.QuadraticBezierCurve3(
      pStart.clone().add(new THREE.Vector3(0, 0.024, 0)),
      pMid.clone().add(new THREE.Vector3(0, 0.022, 0)),
      pEnd.clone().add(new THREE.Vector3(0, 0.022, 0)),
    );
    g.add(mesh(new THREE.TubeGeometry(upperCurve, 16, 0.0022, 4, false), steelMid, false, false));

    // Clean taut guy/tension cable descending steeply into low concrete anchor block
    const backSpan = new THREE.LineCurve3(pEnd, new THREE.Vector3(0.65, 0.095, cz));
    g.add(mesh(new THREE.TubeGeometry(backSpan, 6, 0.0042, 4, false), steelDark, false, false));
  }

  // ---- 5. 3 Sleek Panoramic Glass Gondolas Staggered Cleanly (ZERO visual overlap from both angles!) ----
  const liveryMats = [
    stdMat(0x2f3a45, { roughness: 0.42, metalness: 0.45 }), // Modern Singapore Cable Car graphite slate
    stdMat(0x9a483c, { roughness: 0.46, metalness: 0.35 }), // Refined heritage crimson-terracotta accent
    stdMat(0x7c684e, { roughness: 0.42, metalness: 0.52 }), // Brushed champagne-bronze accent
  ];
  const gondolaSpecs: Array<{ lane: number; u: number; matIdx: number }> = [
    { lane: 0, u: 0.20, matIdx: 0 }, // Front line low emerging from station
    { lane: 0, u: 0.78, matIdx: 1 }, // Front line high approaching tall lattice pylon
    { lane: 1, u: 0.36, matIdx: 2 }, // Back line floating clearly separated in the open middle gap!
  ];
  for (const gs of gondolaSpecs) {
    const gon = makeGlassGondola(liveryMats[gs.matIdx], steelDark, steelLight, cabGlass, seatWood);
    const pt = mainCurves[gs.lane].getPoint(gs.u);
    gon.position.copy(pt);
    g.add(gon);
  }

  g.userData = { kind: 'cableCar' };
  return g as Landmark;
}

// ============================================================================
// 8. SKYLINE LUGE & SKYRIDE SENTOSA
// Real landmark:
// - Sculpted lush organic grassy hillside (NOT sharp toy cones!) contoured
//   naturally around a sweeping 3-hairpin S-curve downhill concrete luge track.
// - Continuous flat-topped banked S-curve road ribbon with stone curbs, center
//   dashes, and curved outer hairpin safety guardrails / Jersey barriers.
// - 3 detailed low-slung luge carts with bucket seats, 4 wheels & T-handlebars
//   aligned cleanly tangent to the downhill S-curve!
// - Overhead Skyride 4-seater chairlift ascending diagonally over the hillside:
//   lower boarding deck, 3 slender galvanized T-pylons with sheaves, hilltop
//   unloading deck & start arch, dual cables, and 4 hanging chairlift seats!
// ============================================================================

/** Flat-topped extruded road ribbon following a 3D spline with crisp road thickness & curbs! */
function buildRoadRibbonGeo(
  curve: THREE.Curve<THREE.Vector3>,
  halfWidth: number,
  thickness: number,
  segs = 44,
): THREE.BufferGeometry {
  const topL: THREE.Vector3[] = [];
  const topR: THREE.Vector3[] = [];
  const botL: THREE.Vector3[] = [];
  const botR: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  for (let j = 0; j <= segs; j++) {
    const u = j / segs;
    const pt = curve.getPoint(u);
    const tan = curve.getTangent(u);
    const right = new THREE.Vector3().crossVectors(tan, up).normalize();
    topL.push(pt.clone().addScaledVector(right, -halfWidth));
    topR.push(pt.clone().addScaledVector(right, halfWidth));
    botL.push(pt.clone().addScaledVector(right, -halfWidth * 1.08).add(new THREE.Vector3(0, -thickness, 0)));
    botR.push(pt.clone().addScaledVector(right, halfWidth * 1.08).add(new THREE.Vector3(0, -thickness, 0)));
  }

  const pos: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let j = 0; j < segs; j++) {
    // Road deck top (+Y outward normal: right x tan = +up!)
    pushTri(topL[j], topR[j], topL[j + 1]);
    pushTri(topR[j], topR[j + 1], topL[j + 1]);
    // Left vertical curb / retaining side (-right outward normal: up x tan = -right!)
    pushTri(botL[j], topL[j], botL[j + 1]);
    pushTri(topL[j], topL[j + 1], botL[j + 1]);
    // Right vertical curb / retaining side (+right outward normal: tan x up = +right!)
    pushTri(botR[j], botR[j + 1], topR[j]);
    pushTri(topR[j], botR[j + 1], topR[j + 1]);
  }
  // End caps
  pushTri(botL[0], botR[0], topL[0]);
  pushTri(topL[0], botR[0], topR[0]);
  pushTri(botL[segs], topL[segs], botR[segs]);
  pushTri(topL[segs], topR[segs], botR[segs]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeLugeCart(bodyMat: THREE.Material, darkMat: THREE.Material, steelMat: THREE.Material): THREE.Group {
  const cart = new THREE.Group();
  // Low-slung molded chassis & curved front fairing
  const chassis = mesh(new THREE.BoxGeometry(0.052, 0.016, 0.095), bodyMat, true, false);
  chassis.position.set(0, 0.015, 0);
  cart.add(chassis);
  const nose = mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.022, 8), bodyMat);
  nose.scale.set(1.1, 0.72, 1.0);
  nose.position.set(0, 0.017, 0.045);
  cart.add(nose);
  // Bucket backrest
  const seatBack = mesh(new THREE.BoxGeometry(0.044, 0.036, 0.012), bodyMat, true, false);
  seatBack.position.set(0, 0.035, -0.032);
  seatBack.rotation.x = -0.25;
  cart.add(seatBack);
  // 4 tiny dark rubber wheels
  const wheelGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.008, 8);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-0.029, -0.03],
    [0.029, -0.03],
    [-0.029, 0.032],
    [0.029, 0.032],
  ]) {
    const w = mesh(wheelGeo, darkMat, false, false);
    w.position.set(wx, 0.011, wz);
    cart.add(w);
  }
  // Angled steering column & T-handlebar
  const stem = mesh(new THREE.CylinderGeometry(0.0032, 0.0038, 0.042, 5, 1, true), steelMat);
  stem.position.set(0, 0.038, 0.026);
  stem.rotation.x = -0.35;
  cart.add(stem);
  const bar = mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.042, 5, 1, true), darkMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 0.056, 0.018);
  cart.add(bar);
  return cart;
}

export function buildLuge(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(1212);

  const meadowM = MAT.meadow();
  const hillGreenM = stdMat(0x5c8b48, { roughness: 0.9, metalness: 0 });
  const roadConcreteM = stdMat(0x95999c, { roughness: 0.85, metalness: 0 }); // Bright architectural concrete luge road!
  const curbConcreteM = MAT.concreteLight();
  const barrierRedM = MAT.redAccent();
  const barrierWhiteM = MAT.whiteWall();
  const steelLight = MAT.steelLight();
  const steelDark = MAT.steelDark();
  const woodDeckM = MAT.woodDeck();
  const woodDarkM = MAT.woodDark();
  const canopyRoofM = stdMat(0x7a573d, { roughness: 0.78, metalness: 0 });
  const leaves = MAT.leafPalette();

  // Thin circular meadow base (h = 0.016)
  addThinDisc(g, 0.72, 0.016, meadowM, 40, 1, 1, 0);

  // ---- 1. Broad Organic Front-Facing Lush Hillside (high ridge at back -z, sloping cleanly down toward +z!) ----
  const hillHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    const edgeFade = Math.pow(Math.max(0, 1 - (r / 0.70) * (r / 0.70)), 0.72);
    // Broad natural terraced slope peaking gently at back-left (-0.16, -0.32) and sloping smoothly down toward +z!
    const slope = Math.max(0, (-z + 0.36) / 0.92);
    const ridgePeak = 0.56 * Math.pow(slope, 1.35) * Math.exp(-Math.pow((x + 0.10) * 1.15, 2));
    const shoulder = 0.14 * Math.exp(-Math.pow((x - 0.24) * 2.1, 2) - Math.pow((z + 0.20) * 2.0, 2));
    return 0.016 + (ridgePeak + shoulder) * edgeFade;
  };
  // Custom radial mesh matching the exact hillHeight formula cleanly
  const hRings = 16;
  const hSegs = 36;
  const hPos: number[] = [0, hillHeight(0, 0), 0];
  const hIdx: number[] = [];
  for (let r = 1; r <= hRings; r++) {
    const rad = (r / hRings) * 0.70;
    for (let i = 0; i < hSegs; i++) {
      const ang = (i / hSegs) * Math.PI * 2;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      hPos.push(x, hillHeight(x, z), z);
    }
  }
  for (let i = 0; i < hSegs; i++) hIdx.push(0, 1 + ((i + 1) % hSegs), 1 + i);
  for (let r = 1; r < hRings; r++) {
    const bA = 1 + (r - 1) * hSegs;
    const bB = 1 + r * hSegs;
    for (let i = 0; i < hSegs; i++) {
      const iN = (i + 1) % hSegs;
      hIdx.push(bA + i, bA + iN, bB + i);
      hIdx.push(bA + iN, bB + iN, bB + i);
    }
  }
  const hillGeo = new THREE.BufferGeometry();
  hillGeo.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
  hillGeo.setIndex(hIdx);
  hillGeo.computeVertexNormals();
  g.add(mesh(hillGeo, hillGreenM, true, true));

  // ---- 2. Sweeping S-Curve Concrete Luge Track STRICTLY ABOVE `hillHeight(x, z)`! ----
  // Every waypoint derives its Y directly from hillHeight + clearance so 100% of the S-curve sits proudly visible!
  const track2D: Array<[number, number, number]> = [
    [-0.14, -0.36, 0.030], // Hilltop Start Gate
    [-0.36, -0.22, 0.032], // Sweep left upper corner
    [-0.14, -0.06, 0.032], // Diagonal across upper-mid face
    [0.14, 0.04, 0.034],   // Dramatic sweeping right hairpin!
    [0.02, 0.20, 0.034],   // Sweeping back left-center
    [-0.30, 0.26, 0.032],  // Lower-left sweeping hairpin!
    [-0.14, 0.42, 0.028],  // Sweeping into front straight
    [0.18, 0.50, 0.024],   // Finish runout zone
  ];
  const rawPts = track2D.map(([x, z, lift]) => new THREE.Vector3(x, hillHeight(x, z) + lift, z));
  // Sample dense smooth curve and guarantee every sample clears terrain beneath it!
  const baseCurve = new THREE.CatmullRomCurve3(rawPts);
  const refinedPts: THREE.Vector3[] = [];
  for (let s = 0; s <= 24; s++) {
    const p = baseCurve.getPoint(s / 24);
    const minY = Math.max(
      hillHeight(p.x, p.z),
      hillHeight(p.x - 0.06, p.z),
      hillHeight(p.x + 0.06, p.z),
      hillHeight(p.x, p.z - 0.06),
      hillHeight(p.x, p.z + 0.06),
    ) + 0.022;
    p.y = Math.max(p.y, minY);
    refinedPts.push(p);
  }
  const trackCurve = new THREE.CatmullRomCurve3(refinedPts);

  const roadHalfW = 0.072;
  // Concrete road ribbon with solid retaining depth (0.068) grounding seamlessly into the grass slope!
  g.add(mesh(buildRoadRibbonGeo(trackCurve, roadHalfW, 0.068, 48), roadConcreteM, true, true));

  // Crisp pale curbs along both edges + dashed white racing centerline!
  const up = new THREE.Vector3(0, 1, 0);
  for (const side of [-1, 1]) {
    const curbPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 36; s++) {
      const u = s / 36;
      const pt = trackCurve.getPoint(u);
      const tan = trackCurve.getTangent(u);
      const right = new THREE.Vector3().crossVectors(tan, up).normalize();
      curbPts.push(pt.clone().addScaledVector(right, side * (roadHalfW + 0.004)).add(new THREE.Vector3(0, 0.004, 0)));
    }
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curbPts), 36, 0.006, 4, false), curbConcreteM, false, false));
  }
  // Dashed white center markings down the S-curve track
  for (let d = 1; d < 20; d += 2) {
    const pA = trackCurve.getPoint(d / 21).add(new THREE.Vector3(0, 0.003, 0));
    const pB = trackCurve.getPoint((d + 0.8) / 21).add(new THREE.Vector3(0, 0.003, 0));
    addStrut(g, pA, pB, 0.004, barrierWhiteM, 4, false);
  }

  // ---- 3. Authentic Curved Outer-Turn Safety Barriers / Guardrails (커브 난간) ----
  const guardrailRanges: Array<{ u0: number; u1: number; side: number }> = [
    { u0: 0.07, u1: 0.25, side: 1 },  // Outer rim of upper-left curve
    { u0: 0.34, u1: 0.58, side: -1 }, // Outer rim of sweeping right hairpin
    { u0: 0.65, u1: 0.89, side: 1 },  // Outer rim of lower-left hairpin
  ];
  for (const gr of guardrailRanges) {
    const steps = 10;
    const railPts: THREE.Vector3[] = [];
    for (let s = 0; s <= steps; s++) {
      const u = gr.u0 + (gr.u1 - gr.u0) * (s / steps);
      const pt = trackCurve.getPoint(u);
      const tan = trackCurve.getTangent(u);
      const right = new THREE.Vector3().crossVectors(tan, up).normalize();
      const basePt = pt.clone().addScaledVector(right, gr.side * (roadHalfW + 0.011));
      railPts.push(basePt.clone().add(new THREE.Vector3(0, 0.036, 0)));
      if (s % 2 === 0) {
        const post = mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.042, 4, 1, true), steelDark, false, false);
        post.position.copy(basePt).add(new THREE.Vector3(0, 0.02, 0));
        g.add(post);
      }
      if (s < steps) {
        const uNext = gr.u0 + (gr.u1 - gr.u0) * ((s + 1) / steps);
        const ptN = trackCurve.getPoint(uNext);
        const tanN = trackCurve.getTangent(uNext);
        const rightN = new THREE.Vector3().crossVectors(tanN, up).normalize();
        const bNext = ptN.clone().addScaledVector(rightN, gr.side * (roadHalfW + 0.011));
        addStrut(
          g,
          basePt.clone().add(new THREE.Vector3(0, 0.018, 0)),
          bNext.clone().add(new THREE.Vector3(0, 0.018, 0)),
          0.0075,
          s % 2 === 0 ? barrierRedM : barrierWhiteM,
          4,
          true,
        );
      }
    }
    g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 12, 0.0038, 4, false), steelLight, false, false));
  }

  // ---- 4. 3 Detailed Low-Slung Luge Carts Racing Down the S-Curve Track! ----
  const cartColors = [
    stdMat(0x366aa2, { roughness: 0.45, metalness: 0.1 }),
    stdMat(0xc44f3d, { roughness: 0.45, metalness: 0.1 }),
    stdMat(0xd9a443, { roughness: 0.45, metalness: 0.1 }),
  ];
  const cartPositions: Array<{ u: number; lateral: number; colIdx: number }> = [
    { u: 0.19, lateral: -0.014, colIdx: 0 },
    { u: 0.49, lateral: 0.015, colIdx: 1 },
    { u: 0.79, lateral: -0.012, colIdx: 2 },
  ];
  for (const cp of cartPositions) {
    const cart = makeLugeCart(cartColors[cp.colIdx], steelDark, steelLight);
    cart.scale.setScalar(1.22);
    const pt = trackCurve.getPoint(cp.u);
    const tan = trackCurve.getTangent(cp.u).normalize();
    const right = new THREE.Vector3().crossVectors(tan, up).normalize();
    cart.position.copy(pt).addScaledVector(right, cp.lateral).add(new THREE.Vector3(0, 0.004, 0));
    cart.lookAt(cart.position.clone().add(tan));
    g.add(cart);
  }

  // ---- 5. Hilltop Start Gate + Skyride Upper Unloading Shelter & Lower Boarding Shelter ----
  const startPt = trackCurve.getPoint(0);
  const startDeck = mesh(new THREE.BoxGeometry(0.32, 0.032, 0.20), woodDeckM, true, true);
  startDeck.position.set(startPt.x + 0.08, startPt.y - 0.008, startPt.z - 0.03);
  startDeck.rotation.y = 0.22;
  g.add(startDeck);
  // Sleek hilltop unloading shelter canopy beside start gate
  for (const [cx, cz] of [
    [startPt.x + 0.14, startPt.z - 0.09],
    [startPt.x + 0.22, startPt.z - 0.06],
  ]) {
    const col = mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.135, 5), woodDarkM);
    col.position.set(cx, startPt.y + 0.068, cz);
    g.add(col);
  }
  const topCanopy = mesh(new THREE.BoxGeometry(0.14, 0.014, 0.14), canopyRoofM, true, true);
  topCanopy.position.set(startPt.x + 0.17, startPt.y + 0.14, startPt.z - 0.07);
  topCanopy.rotation.set(0.1, 0.22, -0.08);
  g.add(topCanopy);

  for (const [dx, dz] of [
    [-0.07, 0.04],
    [0.04, -0.06],
  ]) {
    const gPost = mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.13, 6), steelLight);
    gPost.position.set(startPt.x + dx, startPt.y + 0.065, startPt.z + dz);
    g.add(gPost);
  }
  addStrut(
    g,
    new THREE.Vector3(startPt.x - 0.07, startPt.y + 0.13, startPt.z + 0.04),
    new THREE.Vector3(startPt.x + 0.04, startPt.y + 0.13, startPt.z - 0.06),
    0.010,
    barrierRedM,
    6,
    true,
  );

  // Lower Skyride boarding station deck & timber shelter canopy at front-right
  const botStation = new THREE.Group();
  botStation.position.set(0.46, 0.018, 0.34);
  botStation.rotation.y = -0.58;
  const botDeck = mesh(new THREE.BoxGeometry(0.22, 0.024, 0.18), woodDeckM, true, true);
  botDeck.position.y = 0.012;
  botStation.add(botDeck);
  for (const [px, pz] of [
    [0.08, -0.07],
    [0.08, 0.07],
  ]) {
    const col = mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.15, 5), woodDarkM);
    col.position.set(px, 0.095, pz);
    botStation.add(col);
  }
  const shelterRoof = mesh(new THREE.BoxGeometry(0.11, 0.014, 0.19), canopyRoofM, true, true);
  shelterRoof.position.set(0.07, 0.172, 0);
  shelterRoof.rotation.z = -0.14;
  botStation.add(shelterRoof);
  g.add(botStation);

  // ---- 6. Overhead Skyride Chairlift (3 Galvanized T-Pylons, Dual Cables, 4 Chairlift Seats!) ----
  const liftP0 = new THREE.Vector3(0.44, 0.24, 0.34);
  const liftP1 = new THREE.Vector3(0.25, 0.56, -0.02);
  const liftP2 = new THREE.Vector3(0.04, 0.76, -0.36);
  const liftAxis = new THREE.Vector3().subVectors(liftP2, liftP0).setY(0).normalize();
  const liftRight = new THREE.Vector3(-liftAxis.z, 0, liftAxis.x).normalize();

  const pylonBases: Array<{ top: THREE.Vector3; groundY: number; rPole: number }> = [
    { top: liftP0, groundY: 0.02, rPole: 0.015 },
    { top: liftP1, groundY: hillHeight(liftP1.x, liftP1.z) - 0.02, rPole: 0.014 },
    { top: liftP2, groundY: hillHeight(liftP2.x, liftP2.z) - 0.02, rPole: 0.015 },
  ];
  const cableHalfSep = 0.068;
  const sheaveGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.012, 10);
  sheaveGeo.rotateX(Math.PI / 2);

  for (const pb of pylonBases) {
    const h = pb.top.y - pb.groundY;
    const pole = mesh(new THREE.CylinderGeometry(pb.rPole * 0.82, pb.rPole * 1.15, h, 10), steelLight, true, false);
    pole.position.set(pb.top.x, pb.groundY + h * 0.5, pb.top.z);
    g.add(pole);

    const cL = pb.top.clone().addScaledVector(liftRight, -cableHalfSep - 0.016);
    const cR = pb.top.clone().addScaledVector(liftRight, cableHalfSep + 0.016);
    addStrut(g, cL, cR, 0.0085, steelLight, 6, true);
    // Diagonal steel braces supporting T-crossbar
    for (const side of [-1, 1]) {
      addStrut(
        g,
        pb.top.clone().add(new THREE.Vector3(0, -0.06, 0)),
        pb.top.clone().addScaledVector(liftRight, side * cableHalfSep * 0.85),
        0.0045,
        steelLight,
        4,
        false,
      );
      const sh = mesh(sheaveGeo, steelDark, false, false);
      sh.position.copy(pb.top).addScaledVector(liftRight, side * cableHalfSep);
      sh.rotation.y = Math.atan2(liftAxis.x, liftAxis.z);
      g.add(sh);
    }
  }

  const liftCurves: THREE.CatmullRomCurve3[] = [];
  for (const side of [-1, 1]) {
    const off = liftRight.clone().multiplyScalar(side * cableHalfSep);
    const curve = new THREE.CatmullRomCurve3([
      liftP0.clone().add(off).add(new THREE.Vector3(0, 0.015, 0)),
      liftP1.clone().add(off).add(new THREE.Vector3(0, 0.015, 0)),
      liftP2.clone().add(off).add(new THREE.Vector3(0, 0.015, 0)),
    ]);
    liftCurves.push(curve);
    g.add(mesh(new THREE.TubeGeometry(curve, 20, 0.0042, 4, false), steelDark, false, false));
  }

  const chairMat = stdMat(0xba4f3e, { roughness: 0.52, metalness: 0.12 });
  const chairPositions: Array<{ lane: number; u: number }> = [
    { lane: 0, u: 0.24 },
    { lane: 0, u: 0.72 },
    { lane: 1, u: 0.42 },
    { lane: 1, u: 0.86 },
  ];
  const chairYaw = Math.atan2(liftAxis.x, liftAxis.z);
  for (const chp of chairPositions) {
    const ch = new THREE.Group();
    ch.position.copy(liftCurves[chp.lane].getPoint(chp.u));
    ch.rotation.y = chp.lane === 0 ? chairYaw : chairYaw + Math.PI;
    const rod = mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.072, 4, 1, true), steelLight);
    rod.position.y = -0.036;
    ch.add(rod);
    const seat = mesh(new THREE.BoxGeometry(0.078, 0.014, 0.038), chairMat, true, false);
    seat.position.set(0, -0.076, 0.004);
    ch.add(seat);
    const back = mesh(new THREE.BoxGeometry(0.078, 0.038, 0.011), chairMat, true, false);
    back.position.set(0, -0.058, -0.014);
    ch.add(back);
    const foot = mesh(new THREE.BoxGeometry(0.066, 0.0045, 0.005), steelDark);
    foot.position.set(0, -0.102, 0.016);
    ch.add(foot);
    g.add(ch);
  }

  // ---- 7. Lush Multi-Puff Tropical Rainforest Trees Framing the Hillside (cleanly clear of S-curve track!) ----
  let lSeed = 1280;
  const hillTrees: Array<[number, number, number, number]> = [
    [-0.50, -0.32, 0.088, 0.12],
    [-0.36, -0.46, 0.086, 0.13],
    [-0.08, -0.54, 0.084, 0.12],
    [0.24, -0.44, 0.082, 0.12],
    [-0.56, 0.06, 0.084, 0.11],
    [-0.48, 0.28, 0.074, 0.10],
    [0.44, -0.18, 0.084, 0.12],
    [0.52, 0.08, 0.072, 0.10],
  ];
  for (const [tx, tz, tr, th] of hillTrees) {
    const gy = hillHeight(tx, tz) - 0.015;
    const tk = mesh(new THREE.CylinderGeometry(0.008, 0.013, th, 5, 1, true), woodDarkM, true, false);
    tk.position.set(tx, gy + th * 0.5, tz);
    g.add(tk);
    const cy = gy + th + tr * 0.42;
    const p1 = mesh(makeFoliageGeo(tr, lSeed++, 1.15, 0.8, 1.1, 0.22), leaves[Math.floor(rng() * leaves.length)], true, true);
    p1.position.set(tx, cy, tz);
    g.add(p1);
    const p2 = mesh(makeFoliageGeo(tr * 0.72, lSeed++, 1.1, 0.76, 1.05, 0.22), leaves[Math.floor(rng() * leaves.length)], true, true);
    p2.position.set(tx + tr * 0.48, cy - tr * 0.16, tz + tr * 0.22);
    g.add(p2);
  }

  g.userData = { kind: 'luge' };
  return g as Landmark;
}

// ============================================================================
// 9. JACOB BALLAS CHILDREN'S GARDEN
// Real place (Singapore Botanic Gardens):
// - Monumental sculpted gnarled heritage rain tree with buttress roots,
//   spreading boughs & lush multi-cluster 4-tone green umbrella canopy
//   embracing an elevated slatted timber treehouse pavilion!
// - Elevated octagonal wooden wrap-around deck with timber balustrades,
//   angled timber access staircase, recessed glazed treehouse cabin & pitched
//   shingled overhanging roof.
// - Graceful sweeping curved U-trough park slide (real open U-channel with
//   side safety walls & steel stanchions — NOT a solid tube!) descending to a
//   soft sand landing pit.
// - Circular concrete-rimmed water-play splash arena with two-tone aqua wading
//   floor, glossy water surface, central sculptural water umbrella canopy with
//   falling water veil, and 6 playful arching frothy white water jets!
// ============================================================================

/** Sweeping curved open U-channel slide geometry (real recessed sliding trough + raised side safety walls!). */
function buildUChannelSlideGeo(
  curve: THREE.Curve<THREE.Vector3>,
  halfWidth: number,
  wallHeight: number,
  segs = 24,
): THREE.BufferGeometry {
  // 6-point U-profile cross section (outer left -> inner left -> inner right -> outer right)
  const wOut = halfWidth + 0.008;
  const wIn = halfWidth;
  const prof: Array<[number, number]> = [
    [-wOut, wallHeight],
    [-wIn, wallHeight],
    [-wIn * 0.85, 0.006],
    [wIn * 0.85, 0.006],
    [wIn, wallHeight],
    [wOut, wallHeight],
    [wOut * 0.9, -0.008],
    [-wOut * 0.9, -0.008],
  ];
  const nP = prof.length;
  const rings: THREE.Vector3[][] = [];
  const up = new THREE.Vector3(0, 1, 0);

  for (let j = 0; j <= segs; j++) {
    const u = j / segs;
    const pt = curve.getPoint(u);
    const tan = curve.getTangent(u).normalize();
    const right = new THREE.Vector3().crossVectors(tan, up).normalize();
    const localUp = new THREE.Vector3().crossVectors(right, tan).normalize();
    const ring: THREE.Vector3[] = [];
    for (const [px, py] of prof) {
      ring.push(
        pt.clone().addScaledVector(right, px).addScaledVector(localUp, py),
      );
    }
    rings.push(ring);
  }

  const pos: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let j = 0; j < segs; j++) {
    for (let k = 0; k < nP; k++) {
      const kNext = (k + 1) % nP;
      const a0 = rings[j][k];
      const a1 = rings[j][kNext];
      const b0 = rings[j + 1][k];
      const b1 = rings[j + 1][kNext];
      // Outward facing around U-profile perimeter
      pushTri(a0, a1, b0);
      pushTri(a1, b1, b0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildChildrenGarden(): Landmark {
  const g = new THREE.Group();
  const rng = makeRng(1313);

  const meadowM = MAT.meadow();
  const stonePathM = MAT.concreteLight();
  const curbM = MAT.concreteMid();
  const sandPitM = stdMat(0xe6d3aa, { roughness: 0.92, metalness: 0 });
  const woodDeckM = MAT.woodDeck();
  const woodPaleM = MAT.woodPale();
  const woodDarkM = MAT.woodDark();
  const cabinWallM = MAT.ivoryWall();
  const shingleRoofM = stdMat(0x88573d, { roughness: 0.8, metalness: 0 });
  const slideSteelM = stdMat(0xd4a44a, { roughness: 0.34, metalness: 0.38 }); // Brushed warm ochre-gold metal slide
  const steelLight = MAT.steelLight();
  const windowM = MAT.windowGlass();
  const aquaOuterM = stdMat(0x62c4cb, { roughness: 0.72, metalness: 0 });
  const aquaInnerM = stdMat(0x3a9db6, { roughness: 0.72, metalness: 0 });
  const waterSheetM = MAT.waterClear(0x52b6cf);
  const umbrellaCapM = stdMat(0xc46450, { roughness: 0.62, metalness: 0.05 });
  const foamM = MAT.foamOpaque();
  const waterVeilM = MAT.mistGlass();
  const leaves = MAT.leafPalette();

  // ---- 1. Thin Botanical Park Meadow Base & Curved Garden Footpath (<= 0.018) ----
  addThinDisc(g, 0.72, 0.018, meadowM, 44, 1, 1, 0);

  // Winding limestone footpath clearly visible above lawn linking treehouse stairs, sandpit & water play pad!
  const pathCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.14, 0.025, 0.56),
    new THREE.Vector3(-0.08, 0.025, 0.26),
    new THREE.Vector3(0.02, 0.025, 0.04),
    new THREE.Vector3(0.22, 0.025, -0.16),
  ]);
  g.add(mesh(buildRoadRibbonGeo(pathCurve, 0.056, 0.009, 20), stonePathM, false, true));

  // Soft golden sand landing pit at bottom of slide
  const sandPit = mesh(new THREE.CylinderGeometry(0.132, 0.142, 0.014, 22), sandPitM, false, true);
  sandPit.position.set(-0.36, 0.022, 0.34);
  g.add(sandPit);

  // ---- 2. Monumental Heritage Rain Tree & Elevated Timber Treehouse (cleanly clear of splash pool!) ----
  const th = new THREE.Group();
  th.position.set(-0.26, 0.018, -0.18);
  g.add(th);

  // Gnarled heritage tree trunk with 5 buttress root flares anchoring cleanly into the lawn!
  const trunkPts = [
    new THREE.Vector2(0.135, 0.0),
    new THREE.Vector2(0.105, 0.06),
    new THREE.Vector2(0.082, 0.16),
    new THREE.Vector2(0.074, 0.34),
    new THREE.Vector2(0.065, 0.56),
    new THREE.Vector2(0.046, 0.68),
  ];
  th.add(mesh(new THREE.LatheGeometry(trunkPts, 14), woodDarkM, true, true));

  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2 + 0.3;
    const rootCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(Math.cos(ang) * 0.075, 0.11, Math.sin(ang) * 0.075),
      new THREE.Vector3(Math.cos(ang) * 0.13, 0.045, Math.sin(ang) * 0.13),
      new THREE.Vector3(Math.cos(ang) * 0.175, 0.0, Math.sin(ang) * 0.175),
    );
    th.add(mesh(new THREE.TubeGeometry(rootCurve, 6, 0.02, 5, false), woodDarkM, true, false));
  }

  // Elevated Octagonal Wrap-Around Timber Treehouse Deck (y = 0.32) + diagonal timber knee-braces!
  const deckY = 0.32;
  const deckR = 0.255;
  const deckSlab = mesh(new THREE.CylinderGeometry(deckR, deckR * 0.96, 0.026, 8), woodDeckM, true, true);
  deckSlab.position.y = deckY;
  th.add(deckSlab);

  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    addStrut(
      th,
      new THREE.Vector3(Math.cos(ang) * 0.072, 0.14, Math.sin(ang) * 0.072),
      new THREE.Vector3(Math.cos(ang) * (deckR - 0.04), deckY - 0.008, Math.sin(ang) * (deckR - 0.04)),
      0.011,
      woodDarkM,
      5,
      true,
    );
  }

  // Octagonal timber perimeter balustrade with vertical wooden picket balusters!
  const railR = deckR - 0.018;
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
    const p0 = new THREE.Vector3(Math.cos(a0) * railR, deckY + 0.012, Math.sin(a0) * railR);
    const p1 = new THREE.Vector3(Math.cos(a1) * railR, deckY + 0.012, Math.sin(a1) * railR);
    const post = mesh(new THREE.BoxGeometry(0.012, 0.072, 0.012), woodDarkM, true, false);
    post.position.set(p0.x, deckY + 0.046, p0.z);
    th.add(post);
    if (i !== 0 && i !== 2) {
      addStrut(th, p0.clone().add(new THREE.Vector3(0, 0.068, 0)), p1.clone().add(new THREE.Vector3(0, 0.068, 0)), 0.0055, woodPaleM, 4, false);
      addStrut(th, p0.clone().add(new THREE.Vector3(0, 0.036, 0)), p1.clone().add(new THREE.Vector3(0, 0.036, 0)), 0.004, woodDeckM, 4, false);
      // 2 intermediate wooden picket balusters per rail panel
      for (const frac of [0.33, 0.67]) {
        const bp = new THREE.Vector3().lerpVectors(p0, p1, frac);
        const bal = mesh(new THREE.BoxGeometry(0.006, 0.064, 0.006), woodDeckM, false, false);
        bal.position.set(bp.x, deckY + 0.042, bp.z);
        th.add(bal);
      }
    }
  }

  // Charming Architectural Timber Treehouse Pavilion Cabin with mullioned windows & roof ridge beam
  const cabin = new THREE.Group();
  cabin.position.set(0.02, deckY + 0.013, -0.02);
  cabin.rotation.y = 0.25;
  th.add(cabin);

  const hutBody = mesh(new THREE.BoxGeometry(0.22, 0.19, 0.20), cabinWallM, true, true);
  hutBody.position.y = 0.095;
  cabin.add(hutBody);

  for (const [cx, cz] of [
    [-0.108, -0.098],
    [0.108, -0.098],
    [0.108, 0.098],
    [-0.108, 0.098],
  ]) {
    const beam = mesh(new THREE.BoxGeometry(0.016, 0.195, 0.016), woodDarkM);
    beam.position.set(cx, 0.098, cz);
    cabin.add(beam);
  }
  // Recessed dark treehouse windows with crisp wood sill & cross mullions
  const winF = mesh(new THREE.BoxGeometry(0.075, 0.065, 0.012), windowM);
  winF.position.set(-0.042, 0.11, 0.098);
  cabin.add(winF);
  const winFMulV = mesh(new THREE.BoxGeometry(0.007, 0.068, 0.016), woodPaleM);
  winFMulV.position.set(-0.042, 0.11, 0.099);
  cabin.add(winFMulV);
  const winFMulH = mesh(new THREE.BoxGeometry(0.08, 0.007, 0.016), woodPaleM);
  winFMulH.position.set(-0.042, 0.11, 0.099);
  cabin.add(winFMulH);

  const doorF = mesh(new THREE.BoxGeometry(0.055, 0.125, 0.012), woodDarkM);
  doorF.position.set(0.045, 0.065, 0.098);
  cabin.add(doorF);
  const winSide = mesh(new THREE.BoxGeometry(0.012, 0.065, 0.085), windowM);
  winSide.position.set(0.108, 0.11, 0);
  cabin.add(winSide);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-0.165, 0);
  roofShape.lineTo(0, 0.125);
  roofShape.lineTo(0.165, 0);
  roofShape.lineTo(0.145, -0.012);
  roofShape.lineTo(0, 0.102);
  roofShape.lineTo(-0.145, -0.012);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 0.27, bevelEnabled: false });
  roofGeo.translate(0, 0, -0.135);
  const hutRoof = mesh(roofGeo, shingleRoofM, true, true);
  hutRoof.position.y = 0.188;
  cabin.add(hutRoof);

  // Crisp timber ridge cap beam along roof peak
  const ridgeCap = mesh(new THREE.BoxGeometry(0.018, 0.016, 0.285), woodDarkM);
  ridgeCap.position.y = 0.314;
  cabin.add(ridgeCap);

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-0.115, 0);
  gableShape.lineTo(0, 0.098);
  gableShape.lineTo(0.115, 0);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.20, bevelEnabled: false });
  gableGeo.translate(0, 0, -0.10);
  const gableFill = mesh(gableGeo, woodPaleM, false, false);
  gableFill.position.y = 0.188;
  cabin.add(gableFill);

  // Access wooden staircase landing cleanly ON the limestone footpath (zero touch with splash pool!)
  const stBot = new THREE.Vector3(0.24, 0.0, 0.24);
  const stTop = new THREE.Vector3(0.20, deckY, 0.09);
  const stRight = new THREE.Vector3().subVectors(stTop, stBot).cross(new THREE.Vector3(0, 1, 0)).normalize();
  for (const side of [-1, 1]) {
    addStrut(th, stBot.clone().addScaledVector(stRight, side * 0.036), stTop.clone().addScaledVector(stRight, side * 0.036), 0.007, woodDarkM, 4, true);
    addStrut(
      th,
      stBot.clone().addScaledVector(stRight, side * 0.036).add(new THREE.Vector3(0, 0.068, 0)),
      stTop.clone().addScaledVector(stRight, side * 0.036).add(new THREE.Vector3(0, 0.068, 0)),
      0.0045,
      woodPaleM,
      4,
      false,
    );
  }
  const stYaw = Math.atan2(stTop.x - stBot.x, stTop.z - stBot.z);
  for (let s = 1; s <= 7; s++) {
    const u = s / 8;
    const tread = mesh(new THREE.BoxGeometry(0.072, 0.009, 0.028), woodDeckM, true, false);
    tread.position.lerpVectors(stBot, stTop, u);
    tread.rotation.y = stYaw;
    th.add(tread);
  }

  // Lush layered heritage Rain Tree umbrella canopy (10 varied-scale organic foliage clusters!)
  const canopySpecs: Array<[number, number, number, number, number]> = [
    [-0.12, 0.66, -0.10, 0.145, 0.80],
    [0.06, 0.72, -0.14, 0.15, 0.76],
    [-0.22, 0.56, 0.02, 0.125, 0.78],
    [-0.02, 0.62, -0.24, 0.135, 0.76],
    [0.16, 0.60, -0.12, 0.12, 0.75],
    [-0.16, 0.68, -0.22, 0.13, 0.78],
    [0.0, 0.76, -0.04, 0.125, 0.72],
    [-0.24, 0.60, -0.16, 0.115, 0.80],
    [0.20, 0.66, -0.02, 0.095, 0.72],
    [-0.14, 0.74, 0.04, 0.092, 0.70],
  ];
  let cSeed = 1340;
  for (const [cx, cy, cz, cr, sy] of canopySpecs) {
    if (cSeed % 2 === 0) {
      addStrut(th, new THREE.Vector3(-0.02, 0.52, -0.05), new THREE.Vector3(cx * 0.8, cy - 0.06, cz * 0.8), 0.018, woodDarkM, 5, true);
    }
    const puff = mesh(
      makeFoliageGeo(cr, cSeed++, 1.18, sy, 1.12, 0.22),
      leaves[Math.floor(rng() * leaves.length)],
      true,
      true,
    );
    puff.position.set(cx, cy, cz);
    th.add(puff);
  }

  // ---- 3. Graceful Sweeping Curved U-Channel Park Slide (smooth level runout into sandpit!) ----
  const slideCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.26, 0.34, 0.05),  // Deck entry lip
    new THREE.Vector3(-0.21, 0.255, 0.19), // Sweeping outward curve
    new THREE.Vector3(-0.29, 0.125, 0.28), // Curving gracefully inward
    new THREE.Vector3(-0.36, 0.030, 0.34), // Smooth grounded runout right into golden sand pit!
  ]);
  g.add(mesh(buildUChannelSlideGeo(slideCurve, 0.036, 0.026, 22), slideSteelM, true, true));

  for (const u of [0.35, 0.72]) {
    const pt = slideCurve.getPoint(u);
    const leg = mesh(new THREE.CylinderGeometry(0.0055, 0.007, pt.y - 0.015, 6, 1, true), steelLight);
    leg.position.set(pt.x, (pt.y + 0.015) * 0.5, pt.z);
    g.add(leg);
  }
  const archTop = mesh(new THREE.TorusGeometry(0.04, 0.005, 5, 12, Math.PI), steelLight);
  archTop.position.set(-0.26, 0.375, 0.05);
  archTop.rotation.y = 0.22;
  g.add(archTop);

  // ---- 4. Circular Water-Play Splash Arena & Dynamic Water Jets (둥근 물놀이장 & 물줄기) ----
  const poolX = 0.26;
  const poolZ = 0.20;
  const poolGroup = new THREE.Group();
  poolGroup.position.set(poolX, 0.018, poolZ);
  g.add(poolGroup);

  const poolCurb = mesh(makeBeveledRingGeo(0.245, 0.292, 0.0, 0.045, 40, 0.005), stonePathM, true, true);
  poolGroup.add(poolCurb);
  const curbTrim = mesh(new THREE.CylinderGeometry(0.293, 0.295, 0.014, 40, 1, true), curbM, false, false);
  curbTrim.position.y = 0.012;
  poolGroup.add(curbTrim);

  const outerFloor = mesh(new THREE.CylinderGeometry(0.248, 0.248, 0.01, 36), aquaOuterM, false, true);
  outerFloor.position.y = 0.008;
  poolGroup.add(outerFloor);
  const innerFloor = mesh(new THREE.CylinderGeometry(0.138, 0.138, 0.012, 32), aquaInnerM, false, true);
  innerFloor.position.y = 0.009;
  poolGroup.add(innerFloor);
  const poolWater = mesh(new THREE.CylinderGeometry(0.246, 0.246, 0.008, 36), waterSheetM, false, false);
  poolWater.position.y = 0.026;
  poolGroup.add(poolWater);

  // Central sculptural ribbed Water Umbrella / Mushroom Fountain Canopy!
  const umbPole = mesh(new THREE.CylinderGeometry(0.015, 0.021, 0.22, 12), steelLight, true, false);
  umbPole.position.y = 0.12;
  poolGroup.add(umbPole);

  const umbCap = mesh(
    new THREE.SphereGeometry(0.102, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.44),
    umbrellaCapM,
    true,
    true,
  );
  umbCap.scale.set(1, 0.62, 1);
  umbCap.position.y = 0.21;
  poolGroup.add(umbCap);

  // Crisp white radial ribs on the water umbrella cap
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const rCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0.273, 0),
      new THREE.Vector3(Math.cos(ang) * 0.062, 0.256, Math.sin(ang) * 0.062),
      new THREE.Vector3(Math.cos(ang) * 0.102, 0.218, Math.sin(ang) * 0.102),
    );
    poolGroup.add(mesh(new THREE.TubeGeometry(rCurve, 6, 0.0038, 4, false), stonePathM, false, false));
  }
  const umbTip = mesh(new THREE.SphereGeometry(0.014, 8, 6), foamM, false, false);
  umbTip.position.y = 0.276;
  poolGroup.add(umbTip);

  // Shimmering translucent curtain veil of water cascading from umbrella rim down into white foam ring!
  const veilPts = [
    new THREE.Vector2(0.098, 0.215),
    new THREE.Vector2(0.108, 0.14),
    new THREE.Vector2(0.118, 0.028),
  ];
  poolGroup.add(mesh(new THREE.LatheGeometry(veilPts, 24), waterVeilM, false, false));

  const umbFoam = mesh(new THREE.TorusGeometry(0.116, 0.009, 5, 28), foamM, false, false);
  umbFoam.rotation.x = Math.PI / 2;
  umbFoam.scale.set(1, 1, 0.45);
  umbFoam.position.y = 0.03;
  poolGroup.add(umbFoam);

  // Iconic Jacob Ballas stainless-steel Splash Spray Arch Ring + 3 fine mist sprays cascading beneath it!
  const sprayArchGroup = new THREE.Group();
  sprayArchGroup.position.set(0.06, 0.03, -0.14);
  sprayArchGroup.rotation.y = -0.55;
  const sprayArch = mesh(new THREE.TorusGeometry(0.135, 0.007, 6, 20, Math.PI), steelLight, true, false);
  sprayArchGroup.add(sprayArch);
  for (const ang of [Math.PI * 0.32, Math.PI * 0.5, Math.PI * 0.68]) {
    const pTop = new THREE.Vector3(Math.cos(ang) * 0.13, Math.sin(ang) * 0.13, 0);
    const pBot = new THREE.Vector3(Math.cos(ang) * 0.06, 0.0, 0.02);
    addStrut(sprayArchGroup, pTop, pBot, 0.0032, foamM, 4, false);
  }
  poolGroup.add(sprayArchGroup);

  // Two small architectural timber park benches overlooking the circular water-play splash pad!
  for (const [bx, bz, bry] of [
    [0.02, 0.50, 0.35],
    [0.54, -0.02, -1.2],
  ]) {
    const bench = new THREE.Group();
    bench.position.set(bx, 0.018, bz);
    bench.rotation.y = bry;
    const seat = mesh(new THREE.BoxGeometry(0.11, 0.011, 0.042), woodDeckM, true, true);
    seat.position.y = 0.032;
    bench.add(seat);
    const back = mesh(new THREE.BoxGeometry(0.11, 0.03, 0.009), woodPaleM, true, false);
    back.position.set(0, 0.052, -0.018);
    back.rotation.x = -0.15;
    bench.add(back);
    for (const lx of [-0.042, 0.042]) {
      const leg = mesh(new THREE.BoxGeometry(0.01, 0.032, 0.036), woodDarkM);
      leg.position.set(lx, 0.016, 0);
      bench.add(leg);
    }
    g.add(bench);
  }

  // 6 playful parabolic arching frothy-white water jets spraying inward from perimeter floor nozzles!
  const jetN = 6;
  for (let i = 0; i < jetN; i++) {
    const ang = (i / jetN) * Math.PI * 2 + 0.25;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const noz = mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.018, 6), steelLight, false, false);
    noz.position.set(ca * 0.21, 0.024, sa * 0.21);
    poolGroup.add(noz);

    const jCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(ca * 0.21, 0.032, sa * 0.21),
      new THREE.Vector3(ca * 0.135, 0.27, sa * 0.135),
      new THREE.Vector3(ca * 0.062, 0.032, sa * 0.062),
    );
    poolGroup.add(mesh(new THREE.TubeGeometry(jCurve, 12, 0.0068, 5, false), foamM, false, false));

    const sp = mesh(new THREE.TorusGeometry(0.019, 0.004, 4, 12), foamM, false, false);
    sp.rotation.x = Math.PI / 2;
    sp.scale.set(1, 1, 0.4);
    sp.position.set(ca * 0.062, 0.03, sa * 0.062);
    poolGroup.add(sp);
  }

  // ---- 5. Lush Botanical Park Shrubs Framing the Garden Perimeter ----
  let gSeed = 1390;
  for (const [bx, bz, br] of [
    [-0.52, 0.06, 0.062],
    [-0.48, -0.34, 0.072],
    [0.14, -0.44, 0.076],
    [0.32, -0.32, 0.068],
    [0.48, -0.18, 0.062],
    [-0.46, 0.22, 0.052],
  ]) {
    const bush = mesh(
      makeFoliageGeo(br, gSeed++, 1.2, 0.74, 1.1, 0.22),
      leaves[Math.floor(rng() * leaves.length)],
      true,
      true,
    );
    bush.position.set(bx, 0.018 + br * 0.52, bz);
    g.add(bush);
  }

  g.userData = { kind: 'childrenGarden' };
  return g as Landmark;
}
