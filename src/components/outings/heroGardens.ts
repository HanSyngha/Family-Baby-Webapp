// 싱가포르 마리나 베이 & 가든스 바이 더 베이 고급 건축 미니어처(디오라마) 모형 7종.
// 모든 메시는 landmarkOpt.ts에서 불투명 1개 + 투명 1개로 합쳐진다 (THREE.Mesh + stdMat/glassMat/waterMat/glowMat만 사용).

import * as THREE from 'three';
import {
  C,
  stdMat,
  glowMat,
  glassMat,
  waterMat,
  mesh,
  type Landmark,
} from './landmarks3d';

// ============================================================================
// DETERMINISTIC PRNG & RESTRAINED ARCHITECTURAL PALETTE
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAL = {
  // Architectural concrete & stone (roughness 0.85, metalness 0)
  concreteLight: 0xd8d2c7,
  concreteMid: 0xbcb5a9,
  concreteDark: 0x8a857d,
  limestone: 0xe3dcd0,
  pavingWarm: 0xcfc7b8,
  rockDark: 0x52575b,
  rockMid: 0x686d70,

  // White exterior cladding & structural ribs (roughness 0.55, metalness 0)
  whiteArch: 0xf2efe9,
  whitePure: 0xf6f4ef,
  ivoryArch: 0xe6e0d4,
  champagne: 0xd6cfc2,

  // Steel & structural metals (roughness 0.38, metalness 0.7)
  steelLight: 0xc2cbd2,
  steelMid: 0x8e9aa4,
  steelDark: 0x4b555f,
  steelCharcoal: 0x343c44,

  // Supertree architectural painted steel (restrained plum-burgundy, not neon pink)
  stSteel: 0x8f3e64,
  stSteelDark: 0x652947,
  stSteelHighlight: 0xa64e76,
  stGlowWarm: 0xe8a8c0,

  // Opaque curtain-wall glass (roughness 0.12, metalness 0.1)
  windowDeep: 0x294459,
  windowMid: 0x355770,
  windowLight: 0x456d87,

  // Transparent glazing tint (glassMat)
  domeGlass: 0xc8e3f0,
  domeGlassCool: 0xbddceb,
  capsuleGlass: 0xcce5f2,

  // Water (roughness 0.12, metalness 0)
  bayWater: 0x2c6f8a,
  poolWater: 0x39a2bf,
  mistPool: 0x3b8fa3,
  waterfallAqua: 0x7ac3d4,
  waterfallFoam: 0xe8f5f8,

  // Timber & bark (roughness 0.75, metalness 0)
  teak: 0xa47a52,
  barkDark: 0x674b36,
  baobabBark: 0x8c7b6c,

  // Natural multi-tone foliage (roughness 0.90, metalness 0)
  leafDeep: 0x2d5736,
  leafMid: 0x457445,
  leafOlive: 0x628b4d,
  leafSage: 0x7a9c64,
  oliveSilver: 0x7b9172,
  turfMuted: 0x6f9658,

  // Restrained botanical flower tones (roughness 0.85, metalness 0)
  flowerRose: 0xc45c72,
  flowerOchre: 0xd6a145,
  flowerLavender: 0x8b72b2,
  flowerCoral: 0xd2785b,
  flowerCream: 0xeae3d5,
} as const;

const LEAF_TONES = [PAL.leafDeep, PAL.leafMid, PAL.leafOlive, PAL.leafSage] as const;

function matConcrete(color: number = PAL.concreteLight): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.85, metalness: 0.0 });
}

function matWhite(color: number = PAL.whiteArch): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.55, metalness: 0.0 });
}

function matWood(color: number = PAL.teak): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.75, metalness: 0.0 });
}

function matLeaf(color: number = PAL.leafMid): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.90, metalness: 0.0 });
}

function matSteel(color: number = PAL.steelLight): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.38, metalness: 0.70 });
}

function matWindow(color: number = PAL.windowDeep): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.12, metalness: 0.10 });
}

function matWaterGloss(color: number = PAL.bayWater): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.12, metalness: 0.0 });
}

function matSupertreeSteel(color: number = PAL.stSteel): THREE.MeshStandardMaterial {
  return stdMat(color, { roughness: 0.42, metalness: 0.52 });
}

// ============================================================================
// PROCEDURAL GEOMETRY HELPERS (guaranteed outward winding, zero wasted faces)
// ============================================================================

/**
 * Watertight perturbed icosahedron blob for organic foliage clusters.
 * Displaces vertices purely as a smooth deterministic function of unit direction
 * so coincident vertices across non-indexed faces never tear apart.
 */
function makeDeformedBlobGeo(
  radius: number,
  seed: number,
  amp = 0.17,
  sx = 1,
  sy = 1,
  sz = 1,
  detail = 1,
): THREE.BufferGeometry {
  const rng = mulberry32(seed);
  const p1 = rng() * Math.PI * 2;
  const p2 = rng() * Math.PI * 2;
  const p3 = rng() * Math.PI * 2;
  const p4 = rng() * Math.PI * 2;

  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;
    const n1 = Math.sin(nx * 3.4 + p1) * Math.cos(ny * 3.8 + p2);
    const n2 = Math.sin(nz * 4.3 + p3) * Math.cos((nx + ny) * 2.9 + p4);
    const factor = 1 + amp * (0.62 * n1 + 0.38 * n2);
    pos.setXYZ(i, x * factor * sx, y * factor * sy, z * factor * sz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Add a rich multi-blob organic foliage clump in 3-4 varied natural greens. */
function addFoliageCluster(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  radius: number,
  blobCount: number,
  seed: number,
  leafMats: THREE.Material[],
  detail = 1,
  spreadY = 0.55,
): void {
  const rng = mulberry32(seed);
  for (let i = 0; i < blobCount; i++) {
    const frac = i === 0 ? 1.0 : 0.62 + rng() * 0.35;
    const ang = (i / Math.max(1, blobCount - 1)) * Math.PI * 2 + rng() * 0.8;
    const dist = i === 0 ? 0 : radius * (0.38 + rng() * 0.42);
    const bx = x + Math.cos(ang) * dist;
    const bz = z + Math.sin(ang) * dist;
    const by = y + (i === 0 ? radius * 0.35 : (rng() - 0.25) * radius * spreadY);
    const geo = makeDeformedBlobGeo(
      radius * frac * 0.68,
      seed + i * 97 + 13,
      0.18,
      1.0 + (rng() - 0.5) * 0.28,
      0.78 + rng() * 0.32,
      1.0 + (rng() - 0.5) * 0.28,
      detail,
    );
    const m = mesh(geo, leafMats[(i + Math.floor(rng() * leafMats.length)) % leafMats.length]);
    m.position.set(bx, by, bz);
    parent.add(m);
  }
}

/**
 * Build a zero-twist parallel-transport open-ended tapered tube along 3D points.
 * Outward normal verified: tangent_theta x T = +R.
 */
function makeOpenTubeGeo(
  pts: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs = 4,
  closedLoop = false,
): THREE.BufferGeometry {
  const n = pts.length;
  const ringCount = closedLoop ? n : n;
  const positions: number[] = [];
  const indices: number[] = [];

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[closedLoop ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const next = pts[closedLoop ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(next, prev);
    if (t.lengthSq() < 1e-10) t.set(0, 1, 0);
    else t.normalize();
    tangents.push(t);
  }

  // Initial normal perpendicular to tangent[0]
  const ref = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let normal = new THREE.Vector3().crossVectors(tangents[0], ref).normalize();
  let binormal = new THREE.Vector3().crossVectors(tangents[0], normal).normalize();
  // Ensure N x B = T: since B = T x N, N x B = N x (T x N) = T! Verified!

  for (let i = 0; i < ringCount; i++) {
    if (i > 0) {
      const prevT = tangents[i - 1];
      const curT = tangents[i];
      const axis = new THREE.Vector3().crossVectors(prevT, curT);
      const sinA = axis.length();
      if (sinA > 1e-6) {
        axis.divideScalar(sinA);
        const angle = Math.atan2(sinA, prevT.dot(curT));
        normal.applyAxisAngle(axis, angle);
      }
      // Re-orthogonalize
      normal.addScaledVector(curT, -normal.dot(curT)).normalize();
      binormal = new THREE.Vector3().crossVectors(curT, normal).normalize();
    }

    const u = n > 1 ? i / (n - 1) : 0;
    const rad = closedLoop ? rStart : rStart + (rEnd - rStart) * u;
    const c = pts[i];

    for (let j = 0; j < radialSegs; j++) {
      const th = (j / radialSegs) * Math.PI * 2;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      positions.push(
        c.x + rad * (cs * normal.x + sn * binormal.x),
        c.y + rad * (cs * normal.y + sn * binormal.y),
        c.z + rad * (cs * normal.z + sn * binormal.z),
      );
    }
  }

  const segLimit = closedLoop ? n : n - 1;
  for (let i = 0; i < segLimit; i++) {
    const iNext = (i + 1) % n;
    const rowA = i * radialSegs;
    const rowB = iNext * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      const a = rowA + j;
      const b = rowA + jNext;
      const c = rowB + j;
      const d = rowB + jNext;
      // Verified outward: (b-a) x (c-a) = tangent_theta x T = +R
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Fast open-ended tapered strut between two 3D points (radialSegs * 2 triangles). */
function makeStrutGeo(
  pA: THREE.Vector3,
  pB: THREE.Vector3,
  rA: number,
  rB = rA,
  radialSegs = 3,
): THREE.BufferGeometry {
  return makeOpenTubeGeo([pA, pB], rA, rB, radialSegs, false);
}

/**
 * Curved horizontal architectural ribbon/bridge deck with crisp rectangular section.
 * Top surface sits along `pts`, extending downward by `thickness`, width `2 * halfWidth`.
 * Outward normals numerically verified for all 4 sides + optional end caps.
 */
function makeRibbonDeckGeo(
  pts: THREE.Vector3[],
  halfWidth: number | ((u: number) => number),
  thickness: number,
  capEnds = true,
): THREE.BufferGeometry {
  const n = pts.length;
  const positions: number[] = [];
  const indices: number[] = [];
  const worldUp = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    const tang = new THREE.Vector3().subVectors(next, prev);
    tang.y = 0;
    if (tang.lengthSq() < 1e-10) tang.set(1, 0, 0);
    else tang.normalize();

    // right = T x UP -> for T=(1,0,0), UP=(0,1,0), right=(0,0,1)
    const right = new THREE.Vector3().crossVectors(tang, worldUp).normalize();
    const u = n > 1 ? i / (n - 1) : 0;
    const hw = typeof halfWidth === 'function' ? halfWidth(u) : halfWidth;
    const c = pts[i];

    // 4 corners in verified outward order:
    // 0: top-left, 1: top-right, 2: bot-right, 3: bot-left
    positions.push(
      c.x - right.x * hw, c.y, c.z - right.z * hw,
      c.x + right.x * hw, c.y, c.z + right.z * hw,
      c.x + right.x * hw, c.y - thickness, c.z + right.z * hw,
      c.x - right.x * hw, c.y - thickness, c.z - right.z * hw,
    );
  }

  for (let i = 0; i < n - 1; i++) {
    const r0 = i * 4;
    const r1 = (i + 1) * 4;
    for (let k = 0; k < 4; k++) {
      const kNext = (k + 1) % 4;
      const a = r0 + k;
      const b = r0 + kNext;
      const c = r1 + k;
      const d = r1 + kNext;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  if (capEnds && n >= 2) {
    // Start cap facing -T: (0, 3, 2) and (0, 2, 1)
    indices.push(0, 3, 2, 0, 2, 1);
    // End cap facing +T: (r+0, r+1, r+2) and (r+0, r+2, r+3)
    const e = (n - 1) * 4;
    indices.push(e, e + 1, e + 2, e, e + 2, e + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build an indexed surface mesh from a 2D grid `grid[i][j]`.
 * Default triangle winding: (a, b, c) where b = grid[i][j+1], c = grid[i+1][j].
 * Outward normal = (dP/dj) x (dP/di). Pass flip=true to invert.
 */
function makeGridSurfaceGeo(
  grid: THREE.Vector3[][],
  flip = false,
): THREE.BufferGeometry {
  const ni = grid.length;
  const nj = grid[0].length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < ni; i++) {
    for (let j = 0; j < nj; j++) {
      const p = grid[i][j];
      positions.push(p.x, p.y, p.z);
    }
  }

  for (let i = 0; i < ni - 1; i++) {
    for (let j = 0; j < nj - 1; j++) {
      const a = i * nj + j;
      const b = i * nj + (j + 1);
      const c = (i + 1) * nj + j;
      const d = (i + 1) * nj + (j + 1);
      if (!flip) {
        indices.push(a, b, c);
        indices.push(b, d, c);
      } else {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a solid curved vertical slab (for MBS curved tower legs & fins). */
function makeCurvedSlabGeo(
  widthX: number,
  thicknessZ: number,
  y0: number,
  y1: number,
  zCenterFn: (t: number) => number,
  steps = 12,
): THREE.BufferGeometry {
  const hw = widthX * 0.5;
  const ht = thicknessZ * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  // 4 corners per height slice in verified outward order for +y upward sweep:
  // Wait: tangent T = (0, +1, dz). Let's verify cross product with exact vectors!
  // For T = +y = (0,1,0):
  //   Front face (+z) wants normal (0,0,1). Need V x (0,1,0) = (0,0,1) -> V = (+1,0,0) = +x!
  //   Right face (+x) wants normal (1,0,0). Need V x (0,1,0) = (1,0,0) -> V = (0,0,-1) = -z!
  //   Back face (-z) wants normal (0,0,-1). Need V x (0,1,0) = (0,0,-1) -> V = (-1,0,0) = -x!
  //   Left face (-x) wants normal (-1,0,0). Need V x (0,1,0) = (-1,0,0) -> V = (0,0,+1) = +z!
  // So corner order around each slice:
  //   0: (-hw, +ht) front-left
  //   1: (+hw, +ht) front-right -> 0->1 is +x, (+x) x (+y) = +z (FRONT!)
  //   2: (+hw, -ht) back-right  -> 1->2 is -z, (-z) x (+y) = +x (RIGHT!)
  //   3: (-hw, -ht) back-left   -> 2->3 is -x, (-x) x (+y) = -z (BACK!)
  //   3->0 is +z, (+z) x (+y) = -x (LEFT!)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = y0 + (y1 - y0) * t;
    const zc = zCenterFn(t);
    positions.push(
      -hw, y, zc + ht,
      hw, y, zc + ht,
      hw, y, zc - ht,
      -hw, y, zc - ht,
    );
  }

  for (let i = 0; i < steps; i++) {
    const r0 = i * 4;
    const r1 = (i + 1) * 4;
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      indices.push(r0 + k, r0 + kn, r1 + k);
      indices.push(r0 + kn, r1 + kn, r1 + k);
    }
  }

  // Top cap (+y normal): (0,1,2) & (0,2,3) -> (1-0)=(+x), (2-0)=(+x,-z) -> (+x)x(-z) = +y! Verified!
  const top = steps * 4;
  indices.push(top, top + 1, top + 2, top, top + 2, top + 3);
  // Bottom cap (-y normal): (0,2,1) & (0,3,2)
  indices.push(0, 2, 1, 0, 3, 2);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a slim curved tropical palm tree with natural arching multi-frond crown. */
function addMiniPalm(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  height: number,
  leanX: number,
  leanZ: number,
  trunkMat: THREE.Material,
  frondMat: THREE.Material,
  frondCount = 7,
): void {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    pts.push(new THREE.Vector3(x + leanX * t * t, y + height * t, z + leanZ * t * t));
  }
  parent.add(mesh(makeOpenTubeGeo(pts, height * 0.052, height * 0.024, 5, false), trunkMat));

  const top = pts[pts.length - 1];
  const frondGeo = new THREE.ConeGeometry(height * 0.088, height * 0.46, 3);
  frondGeo.scale(1.0, 1.0, 0.22);
  frondGeo.translate(0, height * 0.23, 0);
  for (let i = 0; i < frondCount; i++) {
    const ang = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.18;
    const holder = new THREE.Group();
    holder.position.copy(top);
    holder.rotation.y = ang;
    const f = mesh(frondGeo, frondMat);
    f.rotation.z = i % 2 === 0 ? -1.08 : -1.28;
    holder.add(f);
    parent.add(holder);
  }
}

// ============================================================================
// SHARED ARCHITECTURAL SUPERTREE BUILDER (open-filigree umbrella canopy!)
// ============================================================================

interface SupertreeOpts {
  x: number;
  z: number;
  baseY?: number;
  height: number;
  canopyRadius: number;
  ribCount: number;       // >= 24 for signature filigree
  ringCount?: number;     // 2 or 3 concentric rings
  outerRingSegs?: number; // >= 32 for main curves
  seed: number;
  foliageBlobs?: number;
  foliageDetail?: number;
  hasObservatoryMount?: boolean;
  slimMode?: boolean;     // trim micro-segments in multi-tree grove while keeping >= 24 branches
  mats: {
    concrete: THREE.Material;
    steel: THREE.Material;
    steelDark: THREE.Material;
    steelHighlight: THREE.Material;
    solar: THREE.Material;
    glow: THREE.Material;
    leaves: THREE.Material[];
  };
}

function addArchitecturalSupertree(parent: THREE.Group, o: SupertreeOpts): void {
  const g = new THREE.Group();
  g.position.set(o.x, o.baseY ?? 0, o.z);

  const H = o.height;
  const R = o.canopyRadius;
  const rng = mulberry32(o.seed);
  const slim = o.slimMode ?? false;

  // 1. Sculpted concrete base plinth + continuous organic living-wall trunk (Lathe profile!)
  // Real Supertree trunks are slender, gently waisted, and densely cloaked in continuous vertical greenery
  // tucked inside a burgundy steel lattice (not bulbous blobs glued onto a dark pole!).
  const plinthH = H * 0.052;
  const vegTopY = H * 0.63;
  const coreTopY = H * 0.89;

  const plinth = mesh(
    new THREE.CylinderGeometry(R * 0.24, R * 0.30, plinthH, slim ? 10 : 14),
    o.mats.concrete,
  );
  plinth.position.y = plinthH * 0.5;
  g.add(plinth);

  // Inner dark structural core rising from waist to canopy mechanical hub
  const upperCoreH = coreTopY - vegTopY * 0.92;
  const upperCore = mesh(
    new THREE.CylinderGeometry(R * 0.125, R * 0.165, upperCoreH, slim ? 8 : 12),
    o.mats.steelDark,
  );
  upperCore.position.y = vegTopY * 0.92 + upperCoreH * 0.5;
  g.add(upperCore);

  // Continuous gently undulating multi-layer living-garden trunk sheath (tucked cleanly inside trellis!)
  const trunkPts: THREE.Vector2[] = slim
    ? [
        new THREE.Vector2(R * 0.235, plinthH * 0.9),
        new THREE.Vector2(R * 0.212, H * 0.28),
        new THREE.Vector2(R * 0.184, H * 0.48),
        new THREE.Vector2(R * 0.162, vegTopY),
      ]
    : [
        new THREE.Vector2(R * 0.235, plinthH * 0.9),
        new THREE.Vector2(R * 0.228, H * 0.16),
        new THREE.Vector2(R * 0.205, H * 0.28),
        new THREE.Vector2(R * 0.195, H * 0.42),
        new THREE.Vector2(R * 0.175, H * 0.54),
        new THREE.Vector2(R * 0.162, vegTopY),
      ];
  const trunkSheath = mesh(new THREE.LatheGeometry(trunkPts, slim ? 8 : 14), o.mats.leaves[0]);
  g.add(trunkSheath);

  // Lush overlapping vertical-garden foliage cushions hugging the trunk closely in 4 natural greens
  const blobTotal = o.foliageBlobs ?? (slim ? 6 : 18);
  const detail = o.foliageDetail ?? 0;
  for (let i = 0; i < blobTotal; i++) {
    const t = (i + 0.5) / blobTotal;
    const py = plinthH + 0.02 * H + t * (vegTopY - plinthH - 0.04 * H);
    const ang = i * 2.39996 + rng() * 0.35;
    const trunkR = R * (0.228 - t * 0.062);
    // Richly textured hanging fern/bromeliad cushions tucked neatly inside the steel cage
    const puffR = R * (0.076 + rng() * 0.024) * (1 - t * 0.16);
    const geo = makeDeformedBlobGeo(
      puffR,
      o.seed + i * 71,
      0.20,
      1.12,
      1.55,
      1.12,
      detail,
    );
    const matIdx = 1 + ((i + Math.floor(rng() * 3)) % (o.mats.leaves.length - 1));
    const puff = mesh(geo, o.mats.leaves[matIdx]);
    puff.position.set(Math.cos(ang) * trunkR * 0.94, py, Math.sin(ang) * trunkR * 0.94);
    g.add(puff);
  }

  // 2. Exposed burgundy steel trellis exoskeleton around the vegetated trunk
  const ribR = Math.max(0.0030, R * 0.0135);
  const trunkRibCount = slim ? 8 : 12;
  for (let i = 0; i < trunkRibCount; i++) {
    const ang = (i / trunkRibCount) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const pBot = new THREE.Vector3(ca * R * 0.275, plinthH * 0.4, sa * R * 0.275);
    const pTop = new THREE.Vector3(ca * R * 0.195, H * 0.61, sa * R * 0.195);
    g.add(mesh(makeStrutGeo(pBot, pTop, ribR * 1.1, ribR * 0.95, 3), o.mats.steelDark));
  }

  // Slender structural trunk collar bands
  const collarLevels: ReadonlyArray<readonly [number, number]> = slim
    ? [[0.42, 0.225]]
    : [[0.24, 0.248], [0.44, 0.220], [0.60, 0.196]];
  for (const [fy, fr] of collarLevels) {
    const ringPts: THREE.Vector3[] = [];
    const segs = slim ? 12 : 16;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * R * fr, H * fy, Math.sin(a) * R * fr));
    }
    g.add(mesh(makeOpenTubeGeo(ringPts, ribR * 0.85, ribR * 0.85, 3, true), o.mats.steelDark));
  }

  // 3. OPEN-FILIGREE HORIZONTAL-FLARING UMBRELLA CANOPY (sky clearly visible through every branch!)
  // True morning-glory / palm-frond flare: slim waist at 0.60H -> dramatic wide saucer sweep to 1.00H!
  const ribProfile: ReadonlyArray<readonly [number, number]> = slim
    ? [
        [0.18, 0.61],
        [0.30, 0.79],
        [0.64, 0.94],
        [1.00, 1.00],
      ]
    : [
        [0.175, 0.60],
        [0.245, 0.76],
        [0.52, 0.90],
        [0.82, 0.975],
        [1.00, 1.00],
      ];

  const nRibs = o.ribCount;
  // Subtle crisscross near waist that lands EVENLY SPACED around the outer perimeter (no bunched pairs!)
  const twistAmp = (Math.PI / nRibs) * 0.75;
  for (let i = 0; i < nRibs; i++) {
    const baseAng = (i / nRibs) * Math.PI * 2;
    const dir = i % 2 === 0 ? 1 : -1;
    const pts: THREE.Vector3[] = ribProfile.map(([rf, yf], idx) => {
      const frac = idx / (ribProfile.length - 1);
      // Slight woven offset at mid-flare, arriving cleanly evenly distributed at rim!
      const ang = baseAng + dir * twistAmp * Math.sin(frac * Math.PI * 0.75);
      const rad = R * rf;
      return new THREE.Vector3(Math.cos(ang) * rad, H * yf, Math.sin(ang) * rad);
    });
    const branchMat = i % 2 === 0 ? o.mats.steel : o.mats.steelHighlight;
    g.add(mesh(makeOpenTubeGeo(pts, ribR * 1.12, ribR * 0.65, 3, false), branchMat));
  }

  // 4. Concentric slender steel canopy rings (NO solid purple saucer or closed funnel!)
  const ringSpecs: Array<[number, number, number, number, THREE.Material]> =
    (o.ringCount ?? 3) === 2
      ? [
          [0.64, 0.935, slim ? 20 : 24, ribR * 0.85, o.mats.steelDark],
          [0.995, 0.998, o.outerRingSegs ?? 32, ribR * 1.15, o.mats.steelHighlight],
        ]
      : [
          [0.44, 0.875, slim ? 16 : 20, ribR * 0.8, o.mats.steelDark],
          [0.74, 0.958, slim ? 24 : 28, ribR * 0.92, o.mats.steel],
          [0.995, 0.998, o.outerRingSegs ?? 32, ribR * 1.18, o.mats.steelHighlight],
        ];

  for (const [rf, yf, segs, radTube, rMat] of ringSpecs) {
    const loopPts: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      loopPts.push(new THREE.Vector3(Math.cos(a) * R * rf, H * yf, Math.sin(a) * R * rf));
    }
    g.add(mesh(makeOpenTubeGeo(loopPts, radTube, radTube, 3, true), rMat));
  }

  // 5. Compact central mechanical & solar photovoltaic hub atop the core (outer 75% stays open to sky!)
  if (!o.hasObservatoryMount) {
    const hubDisk = mesh(
      new THREE.CylinderGeometry(R * 0.21, R * 0.15, H * 0.026, slim ? 10 : 16),
      o.mats.concrete,
    );
    hubDisk.position.y = H * 0.905;
    g.add(hubDisk);

    // Subtle warm crown rim around central hub + radial dark-blue solar panel slivers
    const hubAccent = mesh(
      new THREE.CylinderGeometry(R * 0.14, R * 0.14, H * 0.010, slim ? 10 : 14),
      o.mats.glow,
      false,
      false,
    );
    hubAccent.position.y = H * 0.922;
    g.add(hubAccent);

    if (!slim) {
      const pvGeo = new THREE.BoxGeometry(R * 0.14, H * 0.007, R * 0.068);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const pv = mesh(pvGeo, o.mats.solar);
        pv.position.set(Math.cos(a) * R * 0.30, H * 0.922, Math.sin(a) * R * 0.30);
        pv.rotation.y = -a;
        pv.rotation.z = 0.20;
        g.add(pv);
      }
    }
  }

  parent.add(g);
}

// ============================================================================
// 1. MARINA BAY SANDS + ARTSCIENCE MUSEUM + WATERFRONT PROMENADE
// ============================================================================

export function buildMBS(): Landmark {
  const g = new THREE.Group();

  const stoneMat = matConcrete(PAL.limestone);
  const concreteMat = matConcrete(PAL.concreteLight);
  const concreteDarkMat = matConcrete(PAL.concreteDark);
  const whiteMat = matWhite(PAL.whiteArch);
  const ivoryMat = matWhite(PAL.ivoryArch);
  const champagneMat = matWhite(PAL.champagne);
  const steelDarkMat = matSteel(PAL.steelDark);
  const steelMat = matSteel(PAL.steelLight);
  const windowFrontMat = matWindow(PAL.windowMid);
  const windowDeepMat = matWindow(PAL.windowDeep);
  const atriumGlass = glassMat(PAL.domeGlass, 0.34);
  const bayMat = matWaterGloss(PAL.bayWater);
  const poolMat = matWaterGloss(PAL.poolWater);
  const poolGlowRim = glowMat(0x6bd4e8, 0x4cc4dc, 0.22, { roughness: 0.18 });
  const teakMat = matWood(PAL.teak);
  const barkMat = matWood(PAL.barkDark);
  const leafMats = LEAF_TONES.map((c) => matLeaf(c));

  // --- Thin architectural waterfront plinth (<= 0.020) & Marina Bay water edge ---
  const baseH = 0.018;
  const plinth = mesh(new THREE.BoxGeometry(1.52, baseH, 0.68), stoneMat, false, true);
  plinth.position.set(0, baseH * 0.5, -0.02);
  g.add(plinth);

  // Subtle stepped waterfront quay & bay water strip along +z
  const quayWall = mesh(new THREE.BoxGeometry(1.52, 0.022, 0.028), concreteMat, false, true);
  quayWall.position.set(0, 0.011, 0.326);
  g.add(quayWall);

  const bayWater = mesh(new THREE.BoxGeometry(1.52, 0.010, 0.21), bayMat, false, true);
  bayWater.position.set(0, 0.005, 0.445);
  g.add(bayWater);

  // --- Three Iconic Sweeping Curved Leaning Towers ---
  const towerXs = [-0.34, 0.04, 0.42];
  const towerH = 1.03;
  const towerW = 0.246;

  // Front (+z) sweeping curved leg profile: ~26° Safdie flare at base, merging into vertical upper shaft
  const zFrontCenter = (t: number) => {
    const k = Math.pow(Math.max(0, 1 - t / 0.62), 2.15);
    return 0.022 + 0.165 * k;
  };
  // Back (-z) straight gently inclined east leg profile
  const zBackCenter = (t: number) => -0.122 + 0.072 * t;

  // Custom tapered glass atrium wedge strictly fitted BETWEEN front curved leg and back leg (zero poke-out!)
  const makeAtriumWedgeGeo = (w: number, tMax: number, steps = 8): THREE.BufferGeometry => {
    const hw = w * 0.5;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * tMax;
      const y = baseH + t * towerH;
      const zF = zFrontCenter(t) - 0.024;
      const zB = zBackCenter(t) + 0.024;
      positions.push(
        -hw, y, zF,
        hw, y, zF,
        hw, y, zB,
        -hw, y, zB,
      );
    }
    for (let i = 0; i < steps; i++) {
      const r0 = i * 4;
      const r1 = (i + 1) * 4;
      for (let k = 0; k < 4; k++) {
        const kn = (k + 1) % 4;
        indices.push(r0 + k, r0 + kn, r1 + k);
        indices.push(r0 + kn, r1 + kn, r1 + k);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const frontGlassGeo = makeCurvedSlabGeo(towerW - 0.032, 0.060, baseH, baseH + towerH, zFrontCenter, 14);
  const frontSidePierGeo = makeCurvedSlabGeo(0.022, 0.074, baseH, baseH + towerH, zFrontCenter, 14);
  const frontFinGeo = makeCurvedSlabGeo(0.006, 0.068, baseH, baseH + towerH, zFrontCenter, 14);
  const backGlassGeo = makeCurvedSlabGeo(towerW - 0.032, 0.060, baseH, baseH + towerH, zBackCenter, 6);
  const backSidePierGeo = makeCurvedSlabGeo(0.022, 0.074, baseH, baseH + towerH, zBackCenter, 6);
  const atriumWedgeGeo = makeAtriumWedgeGeo(towerW - 0.056, 0.48, 8);

  // Horizontal front spandrel floor bands (20 crisp architectural lines + floor-23 sky-lobby double band!)
  const floorBandCount = 20;
  const bandGeo = new THREE.BoxGeometry(towerW - 0.012, 0.0068, 0.012);
  const skyLobbyBandGeo = new THREE.BoxGeometry(towerW - 0.008, 0.014, 0.016);

  // Back facade green planted balcony terraces (10 levels!)
  const balconyCount = 10;
  const balconySlabGeo = new THREE.BoxGeometry(towerW - 0.026, 0.009, 0.030);
  const balconyPlantGeo = new THREE.BoxGeometry(towerW - 0.042, 0.013, 0.021);
  const backMullGeo = new THREE.BoxGeometry(0.006, towerH, 0.008);

  for (let ti = 0; ti < towerXs.length; ti++) {
    const tx = towerXs[ti];
    const tower = new THREE.Group();
    tower.position.set(tx, 0, -0.05);

    // Front sweeping curved glass body
    tower.add(mesh(frontGlassGeo, windowFrontMat));

    // Left & right crisp architectural shear-wall piers framing the curved edge
    for (const sx of [-towerW * 0.5 + 0.011, towerW * 0.5 - 0.011]) {
      const pier = mesh(frontSidePierGeo, ivoryMat);
      pier.position.x = sx;
      tower.add(pier);

      const bPier = mesh(backSidePierGeo, concreteMat);
      bPier.position.x = sx;
      tower.add(bPier);
    }

    // 3 ultra-slim vertical curtain-wall blade fins dividing the front glass cleanly into 4 bays
    for (const fx of [-towerW * 0.22, 0, towerW * 0.22]) {
      const fin = mesh(frontFinGeo, champagneMat);
      fin.position.x = fx;
      tower.add(fin);
    }

    // 20 horizontal floor slab bands hugging the exact curved front surface
    for (let f = 1; f <= floorBandCount; f++) {
      const t = f / (floorBandCount + 1);
      const y = baseH + t * towerH;
      const zSurf = zFrontCenter(t) + 0.030;
      const isSkyLobby = f === 9; // ~Floor 23 where splayed legs unite!
      const band = mesh(isSkyLobby ? skyLobbyBandGeo : bandGeo, isSkyLobby ? whiteMat : champagneMat);
      band.position.set(0, y, zSurf);
      const dzdt = (zFrontCenter(Math.min(1, t + 0.02)) - zFrontCenter(Math.max(0, t - 0.02))) / 0.04;
      band.rotation.x = Math.atan2(dzdt, towerH);
      tower.add(band);
    }

    // Back leg glass + vertical bay fins + 10 stepped green planted sky-terraces (-z elevation)
    tower.add(mesh(backGlassGeo, windowDeepMat));
    for (const fx of [-towerW * 0.17, towerW * 0.17]) {
      const bm = mesh(backMullGeo, concreteMat);
      bm.position.set(fx, baseH + towerH * 0.5, -0.088);
      bm.rotation.x = Math.atan2(0.072, towerH);
      tower.add(bm);
    }
    for (let b = 0; b < balconyCount; b++) {
      const t = 0.10 + (b / (balconyCount - 1)) * 0.80;
      const y = baseH + t * towerH;
      const zb = zBackCenter(t) - 0.034;
      const slab = mesh(balconySlabGeo, concreteMat);
      slab.position.set(0, y, zb);
      tower.add(slab);

      const greenery = mesh(balconyPlantGeo, leafMats[(b + ti) % leafMats.length]);
      greenery.position.set(0, y + 0.011, zb - 0.002);
      tower.add(greenery);
    }

    // Fitted tapered translucent glass atrium strictly inside the splayed ㅅ opening!
    tower.add(mesh(atriumWedgeGeo, atriumGlass, false, false));

    // Three delicate horizontal atrium skybridge walkways spanning between the lower legs
    for (const bt of [0.18, 0.31, 0.44]) {
      const yB = baseH + bt * towerH;
      const zF = zFrontCenter(bt) - 0.025;
      const zB = zBackCenter(bt) + 0.025;
      const span = Math.max(0.02, zF - zB);
      const bridge = mesh(new THREE.BoxGeometry(towerW - 0.044, 0.012, span), concreteMat);
      bridge.position.set(0, yB, (zF + zB) * 0.5);
      tower.add(bridge);
    }

    // Upper tower core connecting front & back legs cleanly above floor 23 (t = 0.48..1.0)
    const upperJoinH = towerH * 0.52;
    const upperJoin = mesh(
      new THREE.BoxGeometry(towerW - 0.044, upperJoinH, 0.072),
      windowDeepMat,
    );
    upperJoin.position.set(0, baseH + towerH * 0.48 + upperJoinH * 0.5, -0.020);
    tower.add(upperJoin);

    // Recessed dark structural transfer truss neck under SkyPark hull
    const collar = mesh(new THREE.BoxGeometry(towerW - 0.022, 0.044, 0.155), steelDarkMat);
    collar.position.set(0, baseH + towerH + 0.018, -0.018);
    tower.add(collar);

    g.add(tower);
  }

  // --- Sands SkyPark: Sleek Sculpted Ship Hull + Exact Contoured Deck & Railing ---
  const hullStations = 36;
  const hullSpanLeft = -0.77;  // dramatic overhanging prow past Tower 1
  const hullSpanRight = 0.63;  // sleek rounded stern past Tower 3
  const deckY = 1.148;
  const hullZOff = -0.062;

  const evalHullX = (u: number) => hullSpanLeft + (hullSpanRight - hullSpanLeft) * u;
  const evalHullHalfZ = (u: number): number => {
    if (u < 0.36) {
      const s = u / 0.36;
      return 0.012 + 0.148 * Math.pow(Math.sin(s * Math.PI * 0.5), 0.74);
    }
    if (u < 0.86) {
      const s = (u - 0.36) / 0.50;
      return 0.160 - 0.028 * s;
    }
    const s = (u - 0.86) / 0.14;
    return 0.132 * Math.sqrt(Math.max(0.010, 1 - s * s));
  };
  const evalHullTopY = (u: number): number => {
    const prowLift = u < 0.28 ? Math.pow(1 - u / 0.28, 2) * 0.018 : 0;
    return deckY + prowLift;
  };

  const hullGrid: THREE.Vector3[][] = [];
  for (let i = 0; i <= hullStations; i++) {
    const u = i / hullStations;
    const x = evalHullX(u);
    const halfZ = evalHullHalfZ(u);
    const topY = evalHullTopY(u);
    const keelEnv = Math.pow(Math.sin(u * Math.PI), 0.62);
    const bellyDepth = 0.016 + 0.068 * keelEnv;

    const ring: THREE.Vector3[] = [];
    const bellySteps = 6;
    for (let b = 0; b <= bellySteps; b++) {
      const ang = (b / bellySteps) * Math.PI;
      const lz = Math.cos(ang) * halfZ;
      const ly = topY - Math.pow(Math.sin(ang), 0.76) * bellyDepth;
      ring.push(new THREE.Vector3(x, ly, hullZOff + lz));
    }
    ring.push(new THREE.Vector3(x, topY, hullZOff));
    ring.push(new THREE.Vector3(x, topY, hullZOff + halfZ));
    hullGrid.push(ring);
  }

  g.add(mesh(makeGridSurfaceGeo(hullGrid, false), whiteMat));

  // Sleek dark-steel keel spine & shadow reveal along underside of boat hull
  const keelPts: THREE.Vector3[] = [];
  for (let i = 1; i < hullStations; i++) {
    keelPts.push(hullGrid[i][3].clone().add(new THREE.Vector3(0, -0.002, 0)));
  }
  g.add(mesh(makeOpenTubeGeo(keelPts, 0.007, 0.007, 4, false), steelDarkMat));

  // Contoured inset teak promenade deck strictly following hull plan shape (zero corner poke-out!)
  const teakPts: THREE.Vector3[] = [];
  for (let i = 3; i <= hullStations - 3; i++) {
    const u = i / hullStations;
    teakPts.push(new THREE.Vector3(evalHullX(u), evalHullTopY(u) + 0.005, hullZOff));
  }
  g.add(
    mesh(
      makeRibbonDeckGeo(
        teakPts,
        (t) => {
          const u = (3 + t * (hullStations - 6)) / hullStations;
          return evalHullHalfZ(u) * 0.83;
        },
        0.005,
        true,
      ),
      teakMat,
    ),
  );

  // Iconic 150m Infinity Pool cleanly tucked inside front (+z) half of SkyPark deck
  const poolCoping = mesh(new THREE.BoxGeometry(0.76, 0.010, 0.088), whiteMat);
  poolCoping.position.set(0.06, deckY + 0.007, hullZOff + 0.056);
  g.add(poolCoping);

  const poolSurface = mesh(new THREE.BoxGeometry(0.73, 0.012, 0.070), poolMat);
  poolSurface.position.set(0.06, deckY + 0.009, hullZOff + 0.058);
  g.add(poolSurface);

  const poolEdge = mesh(new THREE.BoxGeometry(0.73, 0.005, 0.009), poolGlowRim, false, false);
  poolEdge.position.set(0.06, deckY + 0.014, hullZOff + 0.091);
  g.add(poolEdge);

  // Transparent glass infinity windbreak along the front deck rim
  const windbreak = mesh(new THREE.BoxGeometry(0.84, 0.022, 0.005), atriumGlass, false, false);
  windbreak.position.set(0.04, deckY + 0.019, hullZOff + 0.106);
  g.add(windbreak);

  // Exact-contour Cantilever Observation Deck railing strictly hugging the pointed -x bow!
  const prowRailPts: THREE.Vector3[] = [];
  const prowStanchionUs = [0.02, 0.06, 0.11, 0.17, 0.23];
  for (let i = 10; i >= 0; i--) {
    const u = (i / 10) * 0.25;
    prowRailPts.push(new THREE.Vector3(evalHullX(u), evalHullTopY(u) + 0.024, hullZOff + evalHullHalfZ(u) * 0.88));
  }
  for (let i = 1; i <= 10; i++) {
    const u = (i / 10) * 0.25;
    prowRailPts.push(new THREE.Vector3(evalHullX(u), evalHullTopY(u) + 0.024, hullZOff - evalHullHalfZ(u) * 0.88));
  }
  g.add(mesh(makeOpenTubeGeo(prowRailPts, 0.0028, 0.0028, 3, false), steelMat));
  for (const u of prowStanchionUs) {
    const x = evalHullX(u);
    const y0 = evalHullTopY(u);
    const hz = evalHullHalfZ(u) * 0.88;
    for (const s of [-1, 1]) {
      g.add(
        mesh(
          makeStrutGeo(new THREE.Vector3(x, y0, hullZOff + s * hz), new THREE.Vector3(x, y0 + 0.024, hullZOff + s * hz), 0.002, 0.002, 3),
          steelDarkMat,
          false,
          false,
        ),
      );
    }
  }

  // Sculpted SkyPark restaurant/bar pavilion (cantilevered thin canopy + glazed lounge)
  const skyPav = mesh(new THREE.BoxGeometry(0.18, 0.026, 0.066), windowDeepMat);
  skyPav.position.set(0.19, deckY + 0.020, hullZOff - 0.052);
  g.add(skyPav);
  const skyPavRoof = mesh(new THREE.BoxGeometry(0.24, 0.007, 0.094), whiteMat);
  skyPavRoof.position.set(0.19, deckY + 0.036, hullZOff - 0.052);
  g.add(skyPavRoof);

  // Lush SkyPark palms & rooftop tropical gardens
  addMiniPalm(g, -0.37, deckY + 0.008, hullZOff - 0.044, 0.088, -0.016, 0.010, barkMat, leafMats[1], 7);
  addMiniPalm(g, -0.25, deckY + 0.008, hullZOff - 0.060, 0.075, 0.012, -0.010, barkMat, leafMats[2], 6);
  addMiniPalm(g, 0.41, deckY + 0.008, hullZOff - 0.040, 0.084, 0.014, 0.010, barkMat, leafMats[1], 7);
  addMiniPalm(g, 0.49, deckY + 0.008, hullZOff + 0.018, 0.070, 0.016, 0.012, barkMat, leafMats[0], 6);
  addFoliageCluster(g, -0.32, deckY + 0.015, hullZOff - 0.052, 0.038, 3, 101, leafMats, 1);
  addFoliageCluster(g, -0.02, deckY + 0.015, hullZOff - 0.070, 0.036, 3, 107, leafMats, 1);
  addFoliageCluster(g, 0.45, deckY + 0.015, hullZOff - 0.015, 0.038, 3, 113, leafMats, 1);

  // --- Low Glazed Waterfront Podium (The Shoppes — sloped Safdie skylight bays!) ---
  const podGroup = new THREE.Group();
  podGroup.position.set(0.20, baseH, 0.195);

  const podBody = mesh(new THREE.BoxGeometry(0.76, 0.076, 0.165), windowFrontMat);
  podBody.position.y = 0.038;
  podGroup.add(podBody);

  // Crisp overhanging waterfront canopy fascia
  const podRoof1 = mesh(new THREE.BoxGeometry(0.81, 0.010, 0.192), whiteMat);
  podRoof1.position.set(0, 0.080, 0.006);
  podGroup.add(podRoof1);

  // Sloped angular Shoppes skylight atrium pavilion roofs (3 rhythmic glazed skylights!)
  for (const sx of [-0.21, 0.04, 0.27]) {
    const skyBase = mesh(new THREE.BoxGeometry(0.18, 0.026, 0.105), windowDeepMat);
    skyBase.position.set(sx, 0.098, -0.022);
    podGroup.add(skyBase);
    const skyCap = mesh(new THREE.BoxGeometry(0.195, 0.008, 0.118), ivoryMat);
    skyCap.position.set(sx, 0.114, -0.022);
    skyCap.rotation.x = 0.14;
    podGroup.add(skyCap);
  }

  // Slender angled architectural steel piers along the waterfront promenade gallery
  const shopRibGeo = new THREE.BoxGeometry(0.007, 0.082, 0.012);
  for (let i = 0; i < 9; i++) {
    const r = mesh(shopRibGeo, whiteMat);
    r.position.set(-0.35 + i * 0.088, 0.041, 0.088);
    podGroup.add(r);
  }
  // Low bayfront boardwalk steps
  const promStep = mesh(new THREE.BoxGeometry(0.68, 0.008, 0.042), concreteMat);
  promStep.position.set(0, 0.004, 0.106);
  podGroup.add(promStep);
  g.add(podGroup);

  // --- Iconic Lotus-Shaped ArtScience Museum (10 Broad Cupped Parabolic Petals!) ---
  const lotus = new THREE.Group();
  lotus.position.set(-0.525, baseH, 0.275);

  // Dark reflective circular lotus pond + crisp stone coping ring
  const pondRim = mesh(new THREE.CylinderGeometry(0.188, 0.195, 0.013, 32), concreteDarkMat, false, true);
  pondRim.position.y = 0.0065;
  lotus.add(pondRim);
  const pondWater = mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.015, 32), bayMat, false, true);
  pondWater.position.y = 0.0075;
  lotus.add(pondWater);

  // Recessed dark glazed waist & sculptural cupped lotus base bowl
  const waist = mesh(new THREE.CylinderGeometry(0.066, 0.056, 0.040, 20), windowDeepMat);
  waist.position.y = 0.030;
  lotus.add(waist);
  const bowl = mesh(new THREE.CylinderGeometry(0.108, 0.064, 0.036, 24), whiteMat);
  bowl.position.y = 0.056;
  lotus.add(bowl);

  // Sculpted broad cupped parabolic lotus petal ("Welcoming Hand of Singapore")
  const makeLotusPetal = (
    angle: number,
    height: number,
    reach: number,
    maxHalfW: number,
    tipHalfW: number,
  ) => {
    const pGroup = new THREE.Group();
    pGroup.rotation.y = angle;

    const segs = 7;
    const positions: number[] = [];
    const indices: number[] = [];
    const thick = 0.014;

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      // Parabolic outward flare then graceful gentle upward cup curve!
      const rOut = 0.062 + reach * (1.28 * t - 0.28 * t * t);
      const py = 0.048 + height * Math.pow(t, 1.38);
      // Petal swells broad around mid-height (t ~ 0.35), then tapers gracefully to skylight tip
      const swell = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.85);
      const hw = tipHalfW * t + maxHalfW * (0.45 * (1 - t) + 0.55 * swell);
      const inR = rOut - thick * (1 - t * 0.28);
      const inY = py + thick * 0.42 * (1 - t * 0.28);
      // Slight cupped hollow on inner surface
      positions.push(
        rOut, py, hw,
        rOut, py, -hw,
        inR, inY, -hw * 0.86,
        inR, inY, hw * 0.86,
      );
    }

    for (let i = 0; i < segs; i++) {
      const r0 = i * 4;
      const r1 = (i + 1) * 4;
      for (let k = 0; k < 4; k++) {
        const kn = (k + 1) % 4;
        indices.push(r0 + k, r0 + kn, r1 + k);
        indices.push(r0 + kn, r1 + kn, r1 + k);
      }
    }
    const top = segs * 4;
    indices.push(top, top + 1, top + 2, top, top + 2, top + 3);

    const petalGeo = new THREE.BufferGeometry();
    petalGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    petalGeo.setIndex(indices);
    petalGeo.computeVertexNormals();
    pGroup.add(mesh(petalGeo, whiteMat));

    // Recessed dark skylight glazing tucked flush inside the petal tip
    const rTip = 0.062 + reach;
    const yTip = 0.048 + height;
    const tipWindow = mesh(new THREE.BoxGeometry(0.010, 0.005, tipHalfW * 1.35), windowDeepMat);
    tipWindow.position.set(rTip - 0.008, yTip - 0.001, 0);
    tipWindow.rotation.z = -0.28;
    pGroup.add(tipWindow);

    lotus.add(pGroup);
  };

  // 10 asymmetrical cupping lotus petals (alternating outer broader + inner taller fingers!)
  const petalHeights = [0.135, 0.195, 0.130, 0.215, 0.145, 0.185, 0.138, 0.220, 0.150, 0.180];
  const petalReaches = [0.118, 0.102, 0.122, 0.098, 0.116, 0.104, 0.120, 0.096, 0.114, 0.102];
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 + 0.18;
    const isTall = i % 2 === 1;
    makeLotusPetal(
      ang,
      petalHeights[i],
      petalReaches[i],
      isTall ? 0.028 : 0.034,
      isTall ? 0.012 : 0.014,
    );
  }
  g.add(lotus);

  // Accent promenade trees & tropical landscaping flanking the towers
  addFoliageCluster(g, -0.68, baseH + 0.015, 0.06, 0.050, 3, 131, leafMats, 1);
  addFoliageCluster(g, 0.65, baseH + 0.015, 0.14, 0.048, 3, 139, leafMats, 1);

  g.userData = { kind: 'mbs' };
  return g as Landmark;
}

// ============================================================================
// 2. SUPERTREE GROVE (6-7 Open-Filigree Supertrees + Curved Skyway + Garden)
// ============================================================================

export function buildSupertrees(): Landmark {
  const g = new THREE.Group();

  const concreteMat = matConcrete(PAL.concreteLight);
  const pavingMat = matConcrete(PAL.pavingWarm);
  const turfMat = matLeaf(PAL.turfMuted);
  const stMats = {
    concrete: matConcrete(PAL.concreteMid),
    steel: matSupertreeSteel(PAL.stSteel),
    steelDark: matSupertreeSteel(PAL.stSteelDark),
    steelHighlight: matSupertreeSteel(PAL.stSteelHighlight),
    solar: matWindow(PAL.windowDeep),
    glow: glowMat(PAL.stGlowWarm, PAL.stGlowWarm, 0.45, { roughness: 0.4 }),
    leaves: LEAF_TONES.map((c) => matLeaf(c)),
  };

  // Very thin contoured garden base (height 0.016, NOT a chunky toy disc!)
  const baseH = 0.016;
  const gardenBase = mesh(new THREE.CylinderGeometry(0.73, 0.74, baseH, 32), turfMat, false, true);
  gardenBase.position.y = baseH * 0.5;
  g.add(gardenBase);

  // Meandering pale limestone garden promenade loop flush on the garden ground
  const pathPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const ang = -0.35 + t * Math.PI * 1.42;
    const rad = 0.42 + Math.sin(t * Math.PI * 3) * 0.085;
    pathPts.push(new THREE.Vector3(Math.cos(ang) * rad, baseH + 0.005, Math.sin(ang) * rad));
  }
  g.add(mesh(makeRibbonDeckGeo(pathPts, 0.042, 0.006, true), pavingMat, false, true));

  // 6 Majestic Varied-Height Open-Filigree Supertrees (each >= 24 slender branches + 2-3 rings!)
  const specs: Array<[number, number, number, number, number, number, number]> = [
    // [x, z, height, canopyR, ribCount, ringCount, outerRingSegs]
    [0.0, -0.06, 1.34, 0.31, 28, 3, 32],     // 0: Tallest central hero (50m)
    [-0.43, 0.16, 1.08, 0.25, 24, 2, 32],    // 1: Tall left-front
    [0.44, 0.12, 1.02, 0.24, 24, 2, 32],     // 2: Tall right-front
    [-0.36, -0.38, 0.88, 0.21, 24, 2, 24],   // 3: Mid back-left
    [0.36, -0.36, 0.84, 0.20, 24, 2, 24],    // 4: Mid back-right
    [-0.03, 0.44, 0.72, 0.18, 24, 2, 24],    // 5: Foreground companion
  ];

  specs.forEach(([x, z, h, r, ribs, rings, segs], idx) => {
    addArchitecturalSupertree(g, {
      x,
      z,
      baseY: baseH,
      height: h,
      canopyRadius: r,
      ribCount: ribs,
      ringCount: rings,
      outerRingSegs: segs,
      seed: 200 + idx * 53,
      foliageBlobs: idx === 0 ? 8 : 5,
      foliageDetail: 0,
      slimMode: true,
      mats: stMats,
    });
  });

  // Circular Skyway landing collar around the central hero trunk so both curved bridge spans unite seamlessly!
  const skywayDeckMat = matWhite(PAL.ivoryArch);
  const railSteelMat = matSteel(PAL.steelLight);
  const cableMat = matSteel(PAL.steelMid);
  const centerLanding = mesh(new THREE.CylinderGeometry(0.092, 0.088, 0.014, 18), skywayDeckMat);
  centerLanding.position.set(0.0, 0.645, -0.06);
  g.add(centerLanding);

  const canopyAnchor = (treeIdx: number, towardsTreeIdx: number): THREE.Vector3 => {
    const [tx, tz, th, tr] = specs[treeIdx];
    const [ox, oz] = specs[towardsTreeIdx];
    const dir = new THREE.Vector2(ox - tx, oz - tz).normalize();
    // Anchor right on the canopy inner/mid steel ring (r = 0.62*R, y = baseH + 0.92*H)!
    return new THREE.Vector3(tx + dir.x * tr * 0.60, baseH + th * 0.925, tz + dir.y * tr * 0.60);
  };

  const addGroveSkywaySpan = (
    idxA: number,
    idxB: number,
    midOffset: THREE.Vector3,
    deckY: number,
  ) => {
    const [ax, az] = specs[idxA];
    const [bx, bz] = specs[idxB];
    const p0 = new THREE.Vector3(ax, deckY, az);
    const p1 = new THREE.Vector3(bx, deckY, bz);
    const pMid = new THREE.Vector3((ax + bx) * 0.5, deckY - 0.015, (az + bz) * 0.5).add(midOffset);
    const curve = new THREE.QuadraticBezierCurve3(p0, pMid, p1);
    const pts = curve.getPoints(14);
    g.add(mesh(makeRibbonDeckGeo(pts, 0.022, 0.011, true), skywayDeckMat));

    const up = new THREE.Vector3(0, 1, 0);
    for (const side of [-1, 1]) {
      const railPts = pts.map((p, idx) => {
        const prev = pts[Math.max(0, idx - 1)];
        const next = pts[Math.min(pts.length - 1, idx + 1)];
        const t = new THREE.Vector3().subVectors(next, prev);
        t.y = 0;
        t.normalize();
        const right = new THREE.Vector3().crossVectors(t, up).normalize();
        return p.clone().addScaledVector(right, side * 0.020).add(new THREE.Vector3(0, 0.025, 0));
      });
      g.add(mesh(makeOpenTubeGeo(railPts, 0.0026, 0.0026, 3, false), railSteelMat));
    }

    const ancA = canopyAnchor(idxA, idxB);
    const ancB = canopyAnchor(idxB, idxA);
    for (const u of [0.28, 0.44]) {
      g.add(mesh(makeStrutGeo(ancA, curve.getPoint(u), 0.0022, 0.0022, 3), cableMat, false, false));
    }
    for (const u of [0.56, 0.72]) {
      g.add(mesh(makeStrutGeo(ancB, curve.getPoint(u), 0.0022, 0.0022, 3), cableMat, false, false));
    }
  };

  addGroveSkywaySpan(1, 0, new THREE.Vector3(-0.04, 0, 0.14), 0.65);
  addGroveSkywaySpan(0, 2, new THREE.Vector3(0.04, 0, 0.14), 0.65);

  // Sculpted tropical garden beds & low limestone seating planter on the grove floor
  const gardenSpots: Array<[number, number, number]> = [
    [-0.19, 0.25, 0.068],
    [0.23, 0.29, 0.064],
    [-0.52, -0.10, 0.062],
    [0.04, -0.44, 0.070],
    [0.24, -0.14, 0.056],
    [-0.22, -0.18, 0.054],
  ];
  gardenSpots.forEach(([bx, bz, br], idx) => {
    addFoliageCluster(g, bx, baseH + 0.015, bz, br, 3, 280 + idx * 31, stMats.leaves, 0, 0.45);
  });

  const seatCurb = mesh(new THREE.CylinderGeometry(0.105, 0.115, 0.020, 18), concreteMat);
  seatCurb.position.set(0.26, baseH + 0.010, 0.42);
  g.add(seatCurb);
  addFoliageCluster(g, 0.26, baseH + 0.026, 0.42, 0.052, 3, 299, stMats.leaves, 0);

  g.userData = { kind: 'supertrees' };
  return g as Landmark;
}

// ============================================================================
// 3. FLOWER DOME (Low Elongated Asymmetric Seashell Gridshell Conservatory)
// ============================================================================

export function buildFlowerDome(): Landmark {
  const g = new THREE.Group();

  const stoneMat = matConcrete(PAL.limestone);
  const concreteMat = matConcrete(PAL.concreteLight);
  const curbMat = matConcrete(PAL.concreteMid);
  const rockMat = matConcrete(PAL.rockMid);
  const ribWhiteMat = matWhite(PAL.whitePure);
  const domeGlass = glassMat(PAL.domeGlass, 0.34);
  const barkMat = matWood(PAL.barkDark);
  const baobabMat = matWood(PAL.baobabBark);
  const leafMats = LEAF_TONES.map((c) => matLeaf(c));
  const oliveLeafMat = matLeaf(PAL.oliveSilver);
  const turfMat = matLeaf(PAL.turfMuted);

  // Razor-thin contoured plinth (<= 0.016) with subtle landscaped rim
  const baseH = 0.015;
  const plinth = mesh(new THREE.CylinderGeometry(0.73, 0.74, baseH, 36), stoneMat, false, true);
  plinth.scale.set(1.03, 1, 0.75);
  plinth.position.y = baseH * 0.5;
  g.add(plinth);

  // --- Parametric Asymmetric Seashell Surface ---
  // High broad shoulder on -x (s ~ -0.34), long sweeping ridge sloping gracefully down toward +x!
  const shellLen = 0.69;
  const wallBaseY = baseH + 0.052;

  const evalFlowerShell = (s: number, theta: number, radialOut = 0): THREE.Vector3 => {
    const env = Math.pow(Math.max(0.0001, 1 - s * s), 0.50);
    const zCenter = -0.055 * (1 - s * s);
    const halfZ = (0.435 * (1 - 0.16 * s) * env) + radialOut;
    const ridgeH = (0.465 * (1 - 0.34 * s + 0.08 * (1 - s * s)) * Math.pow(Math.max(0.0001, 1 - s * s), 0.44)) + radialOut;
    const x = s * (shellLen + radialOut);
    const z = zCenter - Math.cos(theta) * halfZ;
    const archY = Math.sin(theta) * ridgeH * (1 + 0.07 * Math.cos(theta));
    return new THREE.Vector3(x, wallBaseY + archY, z);
  };

  // --- Low Curved Concrete Perimeter Base Wall (follows exact shell footprint!) ---
  const wallSteps = 40;
  const wallGrid: THREE.Vector3[][] = [];
  for (let i = 0; i <= wallSteps; i++) {
    const phi = (i / wallSteps) * Math.PI * 2;
    const s = Math.cos(phi);
    const isFront = Math.sin(phi) >= 0;
    const ptTop = evalFlowerShell(s, isFront ? Math.PI : 0, 0.004);
    const pLow = new THREE.Vector3(ptTop.x * 1.015, baseH, ptTop.z * 1.015);
    wallGrid.push([pLow, ptTop]);
  }
  g.add(mesh(makeGridSurfaceGeo(wallGrid, false), concreteMat));

  const wallRimPts = wallGrid.slice(0, wallSteps).map((pair) => pair[1]);
  g.add(mesh(makeOpenTubeGeo(wallRimPts, 0.010, 0.010, 4, true), ribWhiteMat));

  // --- RICH BOTANICAL INTERIOR (Winding Paths, Terraced Flower Beds, Olive/Baobab/Cypress Trees!) ---
  const floorDisk = mesh(new THREE.CylinderGeometry(0.64, 0.65, 0.012, 32), matConcrete(PAL.pavingWarm), false, true);
  floorDisk.scale.set(1.02, 1, 0.62);
  floorDisk.position.set(-0.01, baseH + 0.007, -0.02);
  g.add(floorDisk);

  // Curved stepped green Mediterranean hillside rising along back (-z) interior
  const backHill = mesh(
    new THREE.SphereGeometry(0.47, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45),
    turfMat,
    false,
    true,
  );
  backHill.scale.set(1.08, 0.36, 0.50);
  backHill.position.set(-0.12, baseH + 0.010, -0.17);
  g.add(backHill);

  // Sculpted stone retaining terrace curve separating upper Mediterranean garden & sunken Flower Field
  const terraceCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.50, baseH + 0.036, 0.02),
    new THREE.Vector3(-0.04, baseH + 0.044, -0.06),
    new THREE.Vector3(0.46, baseH + 0.032, -0.01),
  );
  g.add(mesh(makeRibbonDeckGeo(terraceCurve.getPoints(14), 0.016, 0.028, true), curbMat));

  // Winding pale limestone garden walkway looping gracefully through the Flower Field
  const walkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.46, baseH + 0.018, 0.14),
    new THREE.Vector3(-0.14, baseH + 0.018, 0.04),
    new THREE.Vector3(0.18, baseH + 0.018, 0.14),
    new THREE.Vector3(0.46, baseH + 0.018, 0.06),
  ]);
  g.add(mesh(makeRibbonDeckGeo(walkCurve.getPoints(16), 0.024, 0.006, true), stoneMat, false, true));

  // Sculpted Botanical Flower Beds: rich dark-green foliage bedding + dense crisp clusters of varied small blooms!
  const flowerMats = [
    stdMat(PAL.flowerRose, { roughness: 0.85, metalness: 0 }),
    stdMat(PAL.flowerOchre, { roughness: 0.85, metalness: 0 }),
    stdMat(PAL.flowerLavender, { roughness: 0.85, metalness: 0 }),
    stdMat(PAL.flowerCoral, { roughness: 0.85, metalness: 0 }),
    stdMat(PAL.flowerCream, { roughness: 0.85, metalness: 0 }),
  ];

  const bedZones: Array<[number, number, number, number, number, number]> = [
    // [cx, cz, rx, rz, primaryColorIdx, secondaryColorIdx]
    [-0.31, 0.14, 0.11, 0.065, 2, 4], // Lavender & cream border
    [-0.08, 0.16, 0.13, 0.070, 0, 3], // Rose & coral flower bed
    [0.14, 0.04, 0.11, 0.060, 1, 4],  // Golden ochre & ivory display
    [0.32, 0.12, 0.10, 0.055, 0, 2],  // Rose & lavender bed
    [-0.22, -0.02, 0.12, 0.060, 3, 1],// Coral & marigold bed
    [0.38, -0.05, 0.09, 0.050, 4, 1], // Cream & gold bed
  ];
  const rngF = mulberry32(333);
  bedZones.forEach(([cx, cz, rx, rz, c1, c2], zIdx) => {
    // Low rich herbaceous greenery base bed
    const greenBase = mesh(makeDeformedBlobGeo(1.0, 340 + zIdx * 23, 0.12, rx, 0.024, rz, 0), leafMats[zIdx % 2]);
    greenBase.position.set(cx, baseH + 0.018, cz);
    g.add(greenBase);

    // 6-7 crisp clustered floral bloom tufts nestled across each bed (NOT big smooth balloons!)
    const tufts = 6;
    for (let k = 0; k < tufts; k++) {
      const a = (k / tufts) * Math.PI * 2 + rngF() * 0.7;
      const dist = k === 0 ? 0.12 : 0.45 + rngF() * 0.38;
      const tx = cx + Math.cos(a) * rx * dist;
      const tz = cz + Math.sin(a) * rz * dist;
      const tr = 0.026 + rngF() * 0.014;
      const tuft = mesh(
        makeDeformedBlobGeo(tr, 370 + zIdx * 41 + k * 13, 0.22, 1.15, 0.72, 1.15, 0),
        flowerMats[k % 3 === 0 ? c2 : c1],
      );
      tuft.position.set(tx, baseH + 0.032 + rngF() * 0.012, tz);
      g.add(tuft);
    }
  });

  // Iconic African Baobab / Bottle Trees inside the tall -x section
  const addBaobabTree = (bx: number, bz: number, h: number, seed: number) => {
    const pts: THREE.Vector2[] = [
      new THREE.Vector2(h * 0.13, 0),
      new THREE.Vector2(h * 0.185, h * 0.26),
      new THREE.Vector2(h * 0.165, h * 0.52),
      new THREE.Vector2(h * 0.088, h * 0.74),
      new THREE.Vector2(h * 0.052, h * 0.88),
    ];
    const trunk = mesh(new THREE.LatheGeometry(pts, 10), baobabMat);
    trunk.position.set(bx, baseH + 0.020, bz);
    g.add(trunk);

    for (let b = 0; b < 4; b++) {
      const a = (b / 4) * Math.PI * 2 + 0.35;
      const p0 = new THREE.Vector3(bx, baseH + 0.020 + h * 0.78, bz);
      const p1 = new THREE.Vector3(
        bx + Math.cos(a) * h * 0.28,
        baseH + 0.020 + h * (0.94 + (b % 2) * 0.05),
        bz + Math.sin(a) * h * 0.26,
      );
      g.add(mesh(makeStrutGeo(p0, p1, h * 0.030, h * 0.013, 4), baobabMat));
      addFoliageCluster(g, p1.x, p1.y, p1.z, h * 0.17, 2, seed + b * 23, [leafMats[2], oliveLeafMat], 0, 0.38);
    }
  };
  addBaobabTree(-0.34, -0.14, 0.28, 340);
  addBaobabTree(-0.17, -0.22, 0.23, 355);

  // Gnarled Ancient Mediterranean Olive Trees (twisting dark trunks + broad silvery-sage canopies!)
  const addOliveTree = (ox: number, oz: number, h: number, seed: number) => {
    const trunkPts = [
      new THREE.Vector3(ox, baseH + 0.025, oz),
      new THREE.Vector3(ox + 0.016, baseH + 0.025 + h * 0.42, oz - 0.010),
      new THREE.Vector3(ox - 0.010, baseH + 0.025 + h * 0.74, oz + 0.008),
    ];
    g.add(mesh(makeOpenTubeGeo(trunkPts, h * 0.095, h * 0.048, 5, false), barkMat));
    addFoliageCluster(
      g,
      ox,
      baseH + 0.025 + h * 0.78,
      oz,
      h * 0.36,
      4,
      seed,
      [oliveLeafMat, leafMats[1], leafMats[3]],
      1,
      0.40,
    );
  };
  addOliveTree(0.05, -0.18, 0.22, 370);
  addOliveTree(0.28, -0.14, 0.18, 385);
  addOliveTree(-0.45, 0.03, 0.17, 395);
  addOliveTree(-0.08, -0.09, 0.18, 401);

  // Slender tall Mediterranean Cypress columns + terraced shrubs filling the central hillside!
  const cypressSpecs: Array<[number, number, number]> = [
    [-0.03, -0.22, 0.27],
    [0.16, -0.20, 0.24],
    [-0.24, -0.22, 0.25],
    [0.10, -0.11, 0.21],
  ];
  for (const [cx, cz, ch] of cypressSpecs) {
    const cyp = mesh(new THREE.ConeGeometry(ch * 0.145, ch, 7), leafMats[0]);
    cyp.position.set(cx, baseH + 0.042 + ch * 0.5, cz);
    g.add(cyp);
  }
  // Natural sculpted limestone boulders & lush hillside rosemary/succulent mounds (no bare middle lawn!)
  for (const [rx, rz, rr, s] of [
    [-0.06, -0.13, 0.042, 461],
    [0.18, -0.10, 0.036, 467],
    [-0.36, -0.02, 0.038, 473],
    [-0.18, -0.11, 0.034, 479],
  ] as const) {
    const b = mesh(makeDeformedBlobGeo(rr, s, 0.22, 1.35, 0.75, 1.1, 0), rockMat);
    b.position.set(rx, baseH + 0.044, rz);
    g.add(b);
  }

  // Framing lush foliage banks & botanical accents across the Mediterranean hillside
  addFoliageCluster(g, 0.08, baseH + 0.060, -0.22, 0.078, 3, 405, leafMats, 0);
  addFoliageCluster(g, -0.44, baseH + 0.036, -0.12, 0.072, 3, 415, leafMats, 0);
  addFoliageCluster(g, -0.14, baseH + 0.064, -0.14, 0.066, 3, 421, [oliveLeafMat, leafMats[2], leafMats[3]], 0);
  addFoliageCluster(g, 0.03, baseH + 0.056, -0.08, 0.058, 2, 427, [leafMats[1], oliveLeafMat], 0);

  // --- Transparent Asymmetric Glass Shell (30 x 14 silky smooth grid!) ---
  const uSegs = 30;
  const vSegs = 14;
  const glassGrid: THREE.Vector3[][] = [];
  for (let i = 0; i <= uSegs; i++) {
    const alpha = (i / uSegs) * Math.PI;
    const s = -Math.cos(alpha);
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= vSegs; j++) {
      const theta = (j / vSegs) * Math.PI;
      row.push(evalFlowerShell(s, theta, 0));
    }
    glassGrid.push(row);
  }
  g.add(mesh(makeGridSurfaceGeo(glassGrid, false), domeGlass, false, false));

  // --- 18 Fine External White Steel Arches (WilkinsonEyre exoskeleton!) ---
  const archCount = 18;
  const archSteps = 16;
  for (let a = 0; a < archCount; a++) {
    const frac = (a + 0.5) / archCount;
    const s = -Math.cos(frac * Math.PI);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= archSteps; k++) {
      const theta = (k / archSteps) * Math.PI;
      pts.push(evalFlowerShell(s, theta, 0.010));
    }
    const rTube = a === 0 || a === archCount - 1 ? 0.0046 : 0.0056;
    g.add(mesh(makeOpenTubeGeo(pts, rTube, rTube, 3, false), ribWhiteMat));
  }

  // 5 Slender Longitudinal Gridshell Purlins / Spine Ribs across the shell
  for (const thFrac of [0.16, 0.34, 0.50, 0.66, 0.84]) {
    const theta = thFrac * Math.PI;
    const pts: THREE.Vector3[] = [];
    const lSteps = 26;
    for (let i = 0; i <= lSteps; i++) {
      const s = -Math.cos((i / lSteps) * Math.PI);
      pts.push(evalFlowerShell(s, theta, 0.005));
    }
    const rPurlin = thFrac === 0.50 ? 0.0056 : 0.0036;
    g.add(mesh(makeOpenTubeGeo(pts, rPurlin, rPurlin, 3, false), ribWhiteMat));
  }

  // Sleek closed-oval cantilevered entrance vestibule tucked seamlessly into the +x/+z contour!
  const entCanopy = mesh(new THREE.CylinderGeometry(0.074, 0.074, 0.010, 16), ribWhiteMat);
  entCanopy.scale.set(1.32, 1, 0.82);
  entCanopy.position.set(0.42, baseH + 0.086, 0.255);
  entCanopy.rotation.y = -0.58;
  g.add(entCanopy);
  const entGlass = mesh(new THREE.CylinderGeometry(0.060, 0.062, 0.074, 14), matWindow(PAL.windowDeep));
  entGlass.scale.set(1.26, 1, 0.78);
  entGlass.position.set(0.41, baseH + 0.043, 0.246);
  entGlass.rotation.y = -0.58;
  g.add(entGlass);

  // Subtle low landscaped foliage cushion nestled cleanly on the left apron
  addFoliageCluster(g, -0.46, baseH + 0.018, 0.34, 0.048, 3, 445, leafMats, 0);

  g.userData = { kind: 'flowerDome' };
  return g as Landmark;
}

// ============================================================================
// 4. CLOUD FOREST (Tall Asymmetric Peaked Shell + Green Mountain + Waterfall + Cloud Walk)
// ============================================================================

export function buildCloudForest(): Landmark {
  const g = new THREE.Group();

  const stoneMat = matConcrete(PAL.limestone);
  const concreteMat = matConcrete(PAL.concreteLight);
  const rockDarkMat = matConcrete(PAL.rockDark);
  const ribWhiteMat = matWhite(PAL.whitePure);
  const walkwayMat = matWhite(PAL.whiteArch);
  const steelMat = matSteel(PAL.steelLight);
  const domeGlass = glassMat(PAL.domeGlassCool, 0.34);
  const poolMat = matWaterGloss(PAL.mistPool);
  const waterfallMat = stdMat(PAL.waterfallAqua, { roughness: 0.14, metalness: 0.0 });
  const foamMat = glowMat(PAL.waterfallFoam, PAL.waterfallFoam, 0.22, { roughness: 0.26 });
  const leafMats = LEAF_TONES.map((c) => matLeaf(c));
  const mossyCoreMat = matLeaf(0x25492e);

  // Razor-thin contoured plinth (<= 0.016)
  const baseH = 0.015;
  const plinth = mesh(new THREE.CylinderGeometry(0.64, 0.65, baseH, 36), stoneMat, false, true);
  plinth.scale.set(1.06, 1, 0.92);
  plinth.position.y = baseH * 0.5;
  g.add(plinth);

  // --- Parametric Tall Asymmetric Peaked Clam-Shell Conservatory ---
  const shellLen = 0.58;
  const wallBaseY = baseH + 0.054;

  const evalCloudShell = (s: number, theta: number, radialOut = 0): THREE.Vector3 => {
    const env = Math.pow(Math.max(0.0001, 1 - s * s), 0.48);
    const zCenter = -0.038 * (1 - s * s);
    const halfZ = (0.475 * (1 - 0.14 * s) * env) + radialOut;
    const peakBoost = Math.exp(-Math.pow((s + 0.30) / 0.52, 2)) * 0.24;
    const ridgeH = ((0.72 * (1 - 0.34 * s) + peakBoost) * Math.pow(Math.max(0.0001, 1 - s * s), 0.44)) + radialOut;

    const x = s * (shellLen + radialOut);
    const z = zCenter - Math.cos(theta) * halfZ;
    const sinT = Math.max(0, Math.sin(theta));
    const archY = Math.pow(sinT, 0.84) * ridgeH * (1 + 0.06 * Math.cos(theta));
    return new THREE.Vector3(x, wallBaseY + archY, z);
  };

  // Curved concrete base wall matching shell perimeter
  const wallSteps = 38;
  const wallGrid: THREE.Vector3[][] = [];
  for (let i = 0; i <= wallSteps; i++) {
    const phi = (i / wallSteps) * Math.PI * 2;
    const s = Math.cos(phi);
    const isFront = Math.sin(phi) >= 0;
    const ptTop = evalCloudShell(s, isFront ? Math.PI : 0, 0.004);
    const pLow = new THREE.Vector3(ptTop.x * 1.015, baseH, ptTop.z * 1.015);
    wallGrid.push([pLow, ptTop]);
  }
  g.add(mesh(makeGridSurfaceGeo(wallGrid, false), concreteMat));

  const wallRimPts = wallGrid.slice(0, wallSteps).map((pair) => pair[1]);
  g.add(mesh(makeOpenTubeGeo(wallRimPts, 0.010, 0.010, 4, true), ribWhiteMat));

  // --- INTERIOR FLOOR, MIST POOL & LUSH VELVETY RAINFOREST CLOUD MOUNTAIN ---
  const floor = mesh(new THREE.CylinderGeometry(0.53, 0.54, 0.012, 30), matConcrete(PAL.concreteDark), false, true);
  floor.scale.set(1.04, 1, 0.84);
  floor.position.set(-0.01, baseH + 0.007, -0.01);
  g.add(floor);

  // Turquoise mist plunge pool + wet stone rim boulders at foot of the waterfall cliff
  const mistPool = mesh(new THREE.CylinderGeometry(0.22, 0.23, 0.018, 24), poolMat, false, true);
  mistPool.scale.set(1.16, 1, 0.88);
  mistPool.position.set(-0.02, baseH + 0.013, 0.21);
  g.add(mistPool);

  // Subtle concentric ripple ring on the turquoise plunge pool surface
  const ripplePts: THREE.Vector3[] = [];
  for (let s = 0; s < 20; s++) {
    const a = (s / 20) * Math.PI * 2;
    ripplePts.push(new THREE.Vector3(-0.025 + Math.cos(a) * 0.105, baseH + 0.023, 0.205 + Math.sin(a) * 0.082));
  }
  g.add(mesh(makeOpenTubeGeo(ripplePts, 0.004, 0.004, 3, true), foamMat, false, false));

  // Sculpted mossy rainforest core mountain (deep emerald-moss base instead of bare flat grey cylinder!)
  const mtnCorePts: THREE.Vector2[] = [
    new THREE.Vector2(0.25, 0),
    new THREE.Vector2(0.23, 0.22),
    new THREE.Vector2(0.18, 0.46),
    new THREE.Vector2(0.135, 0.66),
    new THREE.Vector2(0.085, 0.76),
  ];
  const mtnMain = mesh(new THREE.LatheGeometry(mtnCorePts, 10), mossyCoreMat);
  mtnMain.position.set(-0.11, baseH + 0.01, -0.07);
  g.add(mtnMain);

  const mtnShoulderL = mesh(new THREE.CylinderGeometry(0.085, 0.19, 0.56, 8), mossyCoreMat);
  mtnShoulderL.position.set(-0.25, baseH + 0.29, -0.03);
  g.add(mtnShoulderL);

  const mtnShoulderR = mesh(new THREE.CylinderGeometry(0.09, 0.20, 0.60, 8), mossyCoreMat);
  mtnShoulderR.position.set(0.06, baseH + 0.31, -0.14);
  g.add(mtnShoulderR);

  // Dark wet volcanic cliff chute framing strictly behind the waterfall cascade!
  const cliffBack = mesh(new THREE.BoxGeometry(0.125, 0.72, 0.065), rockDarkMat);
  cliffBack.position.set(-0.04, baseH + 0.37, 0.068);
  cliffBack.rotation.x = -0.12;
  g.add(cliffBack);

  // Dense multi-shade overhanging tropical foliage blanketing ~90% of Cloud Mountain!
  // Hero front & summit clusters use detail=1, rear/filler cushions use detail=0 for crisp lush volume!
  const mtnFoliageSpecs: Array<[number, number, number, number, number, number]> = [
    // [x, y, z, radius, blobs, detail]
    [-0.11, 0.78, -0.06, 0.14, 4, 1],   // Lost World summit peak canopy!
    [-0.20, 0.66, -0.06, 0.13, 3, 1],
    [0.04, 0.64, -0.10, 0.12, 3, 1],
    [-0.24, 0.54, 0.03, 0.14, 3, 1],    // Front-left lush overhang beside waterfall!
    [0.06, 0.52, -0.02, 0.13, 3, 1],    // Front-right lush overhang beside waterfall!
    [-0.14, 0.46, 0.06, 0.11, 2, 1],    // Left waterfall cliff drapery!
    [-0.28, 0.38, 0.05, 0.14, 3, 1],
    [0.08, 0.36, 0.02, 0.13, 3, 1],
    [-0.15, 0.28, 0.09, 0.12, 2, 1],    // Lower waterfall cliff greenery!
    [0.06, 0.22, 0.09, 0.12, 2, 1],
    [-0.31, 0.20, -0.04, 0.14, 3, 0],
    [-0.16, 0.44, -0.22, 0.15, 3, 0],
    [-0.18, 0.24, -0.24, 0.15, 3, 0],
    [0.14, 0.22, -0.16, 0.14, 3, 0],
    [-0.24, 0.13, 0.15, 0.11, 3, 0],    // Lush ferns flanking left pool bank
    [0.18, 0.11, 0.11, 0.10, 3, 0],     // Lush ferns flanking right pool bank
    [-0.31, 0.10, 0.04, 0.12, 3, 0],    // Lower-left lush mountain skirt (covers base cylinder!)
    [-0.12, 0.72, 0.06, 0.065, 2, 0],   // Mossy drape left of waterfall brink
    [0.04, 0.71, 0.05, 0.065, 2, 0],    // Mossy drape right of waterfall brink
  ];
  mtnFoliageSpecs.forEach(([fx, fy, fz, fr, bc, det], idx) => {
    addFoliageCluster(g, fx, baseH + fy, fz, fr, bc, 500 + idx * 37, leafMats, det, 0.72);
  });

  // --- Iconic 35m Indoor Waterfall (recessed mossy cliff lip + cascading aqua & white mist!) ---
  const fallLip = mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.024, 10), rockDarkMat);
  fallLip.scale.set(1.15, 1, 0.75);
  fallLip.position.set(-0.04, baseH + 0.718, 0.072);
  g.add(fallLip);

  const fallCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.04, baseH + 0.72, 0.095),
    new THREE.Vector3(-0.035, baseH + 0.48, 0.140),
    new THREE.Vector3(-0.03, baseH + 0.24, 0.178),
    new THREE.Vector3(-0.025, baseH + 0.022, 0.206),
  ]);
  const fallPts = fallCurve.getPoints(12);
  g.add(mesh(makeOpenTubeGeo(fallPts, 0.024, 0.048, 6, false), waterfallMat, false, false));

  for (const [dx, rTop, rBot] of [[-0.013, 0.011, 0.021], [0.014, 0.009, 0.017]] as const) {
    const streakPts = fallPts.map((p) => new THREE.Vector3(p.x + dx, p.y, p.z + 0.015));
    g.add(mesh(makeOpenTubeGeo(streakPts, rTop, rBot, 4, false), foamMat, false, false));
  }

  // Sculpted misty foam cloud & dark wet pool boulders at waterfall base
  const mistPuffs: Array<[number, number, number, number]> = [
    [-0.03, baseH + 0.046, 0.21, 0.060],
    [-0.08, baseH + 0.035, 0.22, 0.044],
    [0.03, baseH + 0.035, 0.22, 0.044],
    [-0.02, baseH + 0.078, 0.19, 0.038],
  ];
  mistPuffs.forEach(([mx, my, mz, mr], i) => {
    const puff = mesh(makeDeformedBlobGeo(mr, 590 + i * 17, 0.22, 1.38, 0.62, 1.15, 0), foamMat, false, false);
    puff.position.set(mx, my, mz);
    g.add(puff);
  });
  for (const [bx, bz, br, s] of [[-0.17, 0.25, 0.036, 621], [0.14, 0.24, 0.034, 627]] as const) {
    const boulder = mesh(makeDeformedBlobGeo(br, s, 0.22, 1.3, 0.72, 1.1, 0), rockDarkMat);
    boulder.position.set(bx, baseH + 0.025, bz);
    g.add(boulder);
  }

  // --- Iconic Cantilevered Aerial Walkways (Cloud Walk & Treetop Walk!) ---
  const addAerialWalkway = (
    ctrlPts: THREE.Vector3[],
    strutTargets: Array<[number, THREE.Vector3]>,
  ) => {
    const curve = new THREE.CatmullRomCurve3(ctrlPts);
    const pts = curve.getPoints(18);
    g.add(mesh(makeRibbonDeckGeo(pts, 0.025, 0.013, true), walkwayMat));

    const up = new THREE.Vector3(0, 1, 0);
    for (const side of [-1, 1]) {
      const railPts = pts.map((p, idx) => {
        const prev = pts[Math.max(0, idx - 1)];
        const next = pts[Math.min(pts.length - 1, idx + 1)];
        const t = new THREE.Vector3().subVectors(next, prev);
        t.y = 0;
        if (t.lengthSq() < 1e-8) t.set(1, 0, 0);
        else t.normalize();
        const right = new THREE.Vector3().crossVectors(t, up).normalize();
        return p.clone().addScaledVector(right, side * 0.022).add(new THREE.Vector3(0, 0.023, 0));
      });
      g.add(mesh(makeOpenTubeGeo(railPts, 0.0024, 0.0024, 3, false), steelMat));
    }

    for (const [u, anchor] of strutTargets) {
      const pDeck = curve.getPoint(u).add(new THREE.Vector3(0, -0.010, 0));
      g.add(mesh(makeStrutGeo(pDeck, anchor, 0.0052, 0.0068, 4), walkwayMat));
    }
  };

  // Upper Cloud Walk curving dramatically out from the cliff around the dome volume!
  addAerialWalkway(
    [
      new THREE.Vector3(-0.24, baseH + 0.62, 0.02),
      new THREE.Vector3(-0.18, baseH + 0.59, 0.25),
      new THREE.Vector3(0.08, baseH + 0.55, 0.28),
      new THREE.Vector3(0.28, baseH + 0.50, 0.14),
      new THREE.Vector3(0.24, baseH + 0.45, -0.10),
      new THREE.Vector3(0.06, baseH + 0.43, -0.22),
    ],
    [
      [0.24, new THREE.Vector3(-0.14, baseH + 0.48, 0.02)],
      [0.48, new THREE.Vector3(0.02, baseH + 0.44, -0.02)],
      [0.72, new THREE.Vector3(0.08, baseH + 0.38, -0.10)],
    ],
  );

  // Lower Treetop Walk curving gracefully around the front & tucking back cleanly into the left cliffside!
  addAerialWalkway(
    [
      new THREE.Vector3(0.10, baseH + 0.34, -0.16),
      new THREE.Vector3(0.32, baseH + 0.31, -0.02),
      new THREE.Vector3(0.30, baseH + 0.27, 0.19),
      new THREE.Vector3(0.10, baseH + 0.23, 0.31),
      new THREE.Vector3(-0.16, baseH + 0.21, 0.27),
      new THREE.Vector3(-0.26, baseH + 0.20, 0.08),
    ],
    [
      [0.26, new THREE.Vector3(0.12, baseH + 0.22, -0.06)],
      [0.52, new THREE.Vector3(0.14, baseH + 0.16, 0.06)],
      [0.76, new THREE.Vector3(-0.12, baseH + 0.13, 0.14)],
    ],
  );

  // --- Transparent Tall Asymmetric Glass Shell (28 x 14 silky smooth grid!) ---
  const uSegs = 28;
  const vSegs = 14;
  const glassGrid: THREE.Vector3[][] = [];
  for (let i = 0; i <= uSegs; i++) {
    const alpha = (i / uSegs) * Math.PI;
    const s = -Math.cos(alpha);
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= vSegs; j++) {
      const theta = (j / vSegs) * Math.PI;
      row.push(evalCloudShell(s, theta, 0));
    }
    glassGrid.push(row);
  }
  g.add(mesh(makeGridSurfaceGeo(glassGrid, false), domeGlass, false, false));

  // --- 16 Fine External White Steel Arches + 5 Longitudinal Gridshell Purlins ---
  const archCount = 16;
  const archSteps = 16;
  for (let a = 0; a < archCount; a++) {
    const frac = (a + 0.5) / archCount;
    const s = -Math.cos(frac * Math.PI);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= archSteps; k++) {
      const theta = (k / archSteps) * Math.PI;
      pts.push(evalCloudShell(s, theta, 0.010));
    }
    const rTube = a === 0 || a === archCount - 1 ? 0.0048 : 0.0058;
    g.add(mesh(makeOpenTubeGeo(pts, rTube, rTube, 3, false), ribWhiteMat));
  }

  for (const thFrac of [0.16, 0.34, 0.50, 0.66, 0.84]) {
    const theta = thFrac * Math.PI;
    const pts: THREE.Vector3[] = [];
    const lSteps = 24;
    for (let i = 0; i <= lSteps; i++) {
      const s = -Math.cos((i / lSteps) * Math.PI);
      pts.push(evalCloudShell(s, theta, 0.005));
    }
    const rPurlin = thFrac === 0.50 ? 0.0058 : 0.0038;
    g.add(mesh(makeOpenTubeGeo(pts, rPurlin, rPurlin, 3, false), ribWhiteMat));
  }

  // Sleek closed-oval cantilevered entrance portal integrated seamlessly into the +x/+z perimeter!
  const entCanopy = mesh(new THREE.CylinderGeometry(0.070, 0.070, 0.010, 16), ribWhiteMat);
  entCanopy.scale.set(1.28, 1, 0.82);
  entCanopy.position.set(0.38, baseH + 0.086, 0.27);
  entCanopy.rotation.y = -0.66;
  g.add(entCanopy);
  const entGlass = mesh(new THREE.CylinderGeometry(0.056, 0.058, 0.074, 14), matWindow(PAL.windowDeep));
  entGlass.scale.set(1.22, 1, 0.78);
  entGlass.position.set(0.37, baseH + 0.043, 0.26);
  entGlass.rotation.y = -0.66;
  g.add(entGlass);

  addFoliageCluster(g, -0.44, baseH + 0.020, 0.33, 0.052, 3, 610, leafMats, 0);

  g.userData = { kind: 'cloudForest' };
  return g as Landmark;
}

// ============================================================================
// 5. SINGAPORE FLYER (Ultra-Fine Wheel + 28 Glass Capsules + A-Legs + 3-Story Terminal)
// ============================================================================

export function buildFlyer(): Landmark {
  const g = new THREE.Group();

  const stoneMat = matConcrete(PAL.limestone);
  const concreteMat = matConcrete(PAL.concreteLight);
  const whiteMat = matWhite(PAL.whiteArch);
  const ivoryMat = matWhite(PAL.ivoryArch);
  const teakMat = matWood(PAL.teak);
  const steelBrightMat = matSteel(PAL.steelLight);
  const steelMidMat = matSteel(PAL.steelMid);
  const steelDarkMat = matSteel(PAL.steelDark);
  const windowMat = matWindow(PAL.windowDeep);
  const windowLightMat = matWindow(PAL.windowMid);
  const capGlassMat = glassMat(PAL.capsuleGlass, 0.34);
  const bayMat = matWaterGloss(PAL.bayWater);
  const barkMat = matWood(PAL.barkDark);
  const leafMats = LEAF_TONES.map((c) => matLeaf(c));

  // --- Thin Waterfront Plaza (<= 0.018) + Marina Bay Water Edge ---
  const baseH = 0.018;
  const plaza = mesh(new THREE.BoxGeometry(1.28, baseH, 0.64), stoneMat, false, true);
  plaza.position.set(0, baseH * 0.5, -0.02);
  g.add(plaza);

  const quayEdge = mesh(new THREE.BoxGeometry(1.28, 0.022, 0.022), concreteMat, false, true);
  quayEdge.position.set(0, 0.011, 0.305);
  g.add(quayEdge);

  const bayEdge = mesh(new THREE.BoxGeometry(1.28, 0.010, 0.15), bayMat, false, true);
  bayEdge.position.set(0, 0.005, 0.388);
  g.add(bayEdge);

  // --- 3-Story Modern Curved Architectural Terminal Building ---
  // Gently bowed bayfront pavilion (Kisho Kurokawa) with 3 crisp overhanging white cantilevered eaves,
  // dark glazed curtain walls, sunken central rainforest garden & curved boarding sky-bridge!
  const term = new THREE.Group();
  term.position.set(0, baseH, -0.02);

  // Helper to build a sleek chamfered/curved-front stadium-shaped architectural slab
  const makeCurvedTerminalPrism = (w: number, d: number, h: number, yBot: number, bow = 0.048): THREE.BufferGeometry => {
    const hw = w * 0.5;
    const hd = d * 0.5;
    const shape = new THREE.Shape();
    shape.moveTo(-hw + 0.06, -hd);
    shape.lineTo(hw - 0.06, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + 0.06);
    shape.lineTo(hw, hd - 0.06);
    shape.quadraticCurveTo(hw, hd, hw - 0.06, hd);
    shape.quadraticCurveTo(0, hd + bow, -hw + 0.06, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - 0.06);
    shape.lineTo(-hw, -hd + 0.06);
    shape.quadraticCurveTo(-hw, -hd, -hw + 0.06, -hd);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 5 });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, yBot, 0);
    return geo;
  };

  const floorSpecs: Array<[number, number, number, number]> = [
    [0.000, 0.96, 0.40, 0.058],
    [0.068, 0.92, 0.37, 0.058],
    [0.136, 0.86, 0.34, 0.054],
  ];
  for (const [yb, fw, fd, fh] of floorSpecs) {
    term.add(mesh(makeCurvedTerminalPrism(fw - 0.045, fd - 0.042, fh, yb, 0.042), windowMat));
    // Crisp overhanging white cantilevered slab
    term.add(mesh(makeCurvedTerminalPrism(fw + 0.016, fd + 0.016, 0.011, yb + fh, 0.050), whiteMat));

    // Per-floor slender vertical facade mullions hugging each floor's exact curved glazing!
    const fMullGeo = new THREE.BoxGeometry(0.0055, fh + 0.002, 0.007);
    const spanX = (fw - 0.16) * 0.5;
    for (let i = 0; i < 7; i++) {
      const u = (i / 6) * 2 - 1;
      const mx = u * spanX;
      const zFront = (fd - 0.042) * 0.5 + (1 - u * u) * 0.021;
      const mF = mesh(fMullGeo, ivoryMat);
      mF.position.set(mx, yb + fh * 0.5, zFront);
      term.add(mF);
    }
  }

  // Upper rooftop teak viewing terrace & sunken tropical rainforest garden atrium!
  const roofY = 0.201;
  const roofDeck = mesh(makeCurvedTerminalPrism(0.78, 0.28, 0.006, roofY, 0.036), teakMat);
  term.add(roofDeck);

  // Curved passenger boarding sky-bridge & covered translucent loading arch directly beneath lowest capsule!
  const boardBridge = mesh(new THREE.BoxGeometry(0.36, 0.014, 0.145), concreteMat);
  boardBridge.position.set(0, roofY + 0.012, 0);
  term.add(boardBridge);
  const boardCanopy = mesh(new THREE.BoxGeometry(0.24, 0.007, 0.045), whiteMat);
  boardCanopy.position.set(0, roofY + 0.040, 0.072);
  term.add(boardCanopy);

  // Lush rooftop rainforest atrium clusters flanking the central boarding bay
  addFoliageCluster(term, -0.27, roofY + 0.012, 0.01, 0.068, 3, 701, leafMats, 1, 0.45);
  addFoliageCluster(term, 0.27, roofY + 0.012, -0.01, 0.068, 3, 711, leafMats, 1, 0.45);
  addFoliageCluster(term, -0.09, roofY + 0.014, -0.10, 0.048, 2, 719, leafMats, 0);
  addFoliageCluster(term, 0.09, roofY + 0.014, -0.10, 0.048, 2, 727, leafMats, 0);

  // Curved entrance promenade steps & lush tropical coconut palms flanking the terminal
  const steps1 = mesh(new THREE.BoxGeometry(0.36, 0.010, 0.058), concreteMat);
  steps1.position.set(0, 0.005, 0.238);
  term.add(steps1);
  addMiniPalm(g, -0.54, baseH, 0.18, 0.19, -0.022, 0.018, barkMat, leafMats[1], 7);
  addMiniPalm(g, 0.54, baseH, 0.16, 0.18, 0.022, 0.018, barkMat, leafMats[2], 7);

  g.add(term);

  // --- Twin Tapered Steel A-Frame Support Legs + Cross Bracing ---
  const hubY = 0.845; // raised cleanly so lowest capsule clears the boarding sky-bridge!
  const hubZ = -0.02;
  const legSpreadX = 0.265;
  const legSpreadZ = 0.145;
  const legBaseY = baseH + 0.195;

  for (const sideZ of [-1, 1]) {
    const pHub = new THREE.Vector3(0, hubY, hubZ + sideZ * 0.090);
    const pL = new THREE.Vector3(-legSpreadX, legBaseY, hubZ + sideZ * legSpreadZ);
    const pR = new THREE.Vector3(legSpreadX, legBaseY, hubZ + sideZ * legSpreadZ);

    g.add(mesh(makeStrutGeo(pL, pHub, 0.021, 0.013, 10), steelMidMat));
    g.add(mesh(makeStrutGeo(pR, pHub, 0.021, 0.013, 10), steelMidMat));

    // Stepped concrete foundation plinth shoes anchoring each A-leg into the terminal
    for (const px of [-legSpreadX, legSpreadX]) {
      const pier = mesh(new THREE.BoxGeometry(0.056, 0.036, 0.056), concreteMat);
      pier.position.set(px, legBaseY + 0.012, hubZ + sideZ * legSpreadZ);
      g.add(pier);
    }

    // Horizontal A-frame structural crossbeam + subtle upper collar beam
    for (const frac of [0.36, 0.68]) {
      const mL = new THREE.Vector3().lerpVectors(pL, pHub, frac);
      const mR = new THREE.Vector3().lerpVectors(pR, pHub, frac);
      g.add(mesh(makeStrutGeo(mL, mR, 0.0068, 0.0068, 5), steelDarkMat));
    }
  }

  // --- Machined Central Hub Drum, Nose Caps & Spoke Flanges ---
  const axle = mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.225, 24), steelDarkMat);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(0, hubY, hubZ);
  g.add(axle);

  for (const fz of [-0.074, 0.074]) {
    const flange = mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.014, 24), steelBrightMat);
    flange.rotation.x = Math.PI / 2;
    flange.position.set(0, hubY, hubZ + fz);
    g.add(flange);
  }
  for (const nz of [-0.114, 0.114]) {
    const nose = mesh(new THREE.CylinderGeometry(0.028, 0.038, 0.014, 20), steelBrightMat);
    nose.rotation.x = nz > 0 ? Math.PI / 2 : -Math.PI / 2;
    nose.position.set(0, hubY, hubZ + nz);
    g.add(nose);
  }

  // --- Ultra-Slender Double Ladder-Truss Rim & Bicycle Tension Spokes ---
  const wheel = new THREE.Group();
  wheel.position.set(0, hubY, hubZ);
  g.add(wheel);

  const R = 0.530;
  const rInner = R * 0.908;
  const rimSegs = 48; // silky smooth >= 32!
  const rimHalfZ = 0.034;

  const makeCirclePts = (rad: number, zOff: number, segs: number): THREE.Vector3[] => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad, zOff));
    }
    return pts;
  };

  for (const rz of [-rimHalfZ, rimHalfZ]) {
    wheel.add(mesh(makeOpenTubeGeo(makeCirclePts(R, rz, rimSegs), 0.0068, 0.0068, 4, true), steelBrightMat));
    wheel.add(mesh(makeOpenTubeGeo(makeCirclePts(rInner, rz * 0.85, rimSegs), 0.0044, 0.0044, 4, true), steelMidMat));
  }

  // 28 Panoramic Transparent Glass Capsules + 56 Razor-Thin Tension Spokes + Rim Truss
  const capCount = 28;
  const rCap = R + 0.038;

  // Shared capsule sub-geometries (efficient flat metallic rim rings + dark tinted glass end-windows!)
  const capGlassGeo = new THREE.CylinderGeometry(0.0235, 0.0235, 0.076, 8, 1, true);
  capGlassGeo.rotateX(Math.PI / 2);

  // Crisp flat metallic end-collar ring (16 tris) + dark tinted panoramic end-window disc (8 tris)
  const capCollarFrontGeo = new THREE.RingGeometry(0.0185, 0.0245, 8);
  const capCollarBackGeo = new THREE.RingGeometry(0.0185, 0.0245, 8);
  capCollarBackGeo.rotateY(Math.PI);

  const capEndWinFrontGeo = new THREE.CircleGeometry(0.0188, 8);
  const capEndWinBackGeo = new THREE.CircleGeometry(0.0188, 8);
  capEndWinBackGeo.rotateY(Math.PI);

  const capFloorGeo = new THREE.BoxGeometry(0.030, 0.008, 0.068);
  const capSpineGeo = new THREE.BoxGeometry(0.011, 0.005, 0.078);

  for (let i = 0; i < capCount; i++) {
    const ang = (i / capCount) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    for (const sz of [-1, 1]) {
      const pHubSpoke = new THREE.Vector3(ca * 0.054, sa * 0.054, sz * 0.072);
      const pRimSpoke = new THREE.Vector3(ca * rInner, sa * rInner, sz * rimHalfZ * 0.85);
      wheel.add(mesh(makeStrutGeo(pHubSpoke, pRimSpoke, 0.0019, 0.0019, 3), steelBrightMat, false, false));

      const pOuter = new THREE.Vector3(ca * R, sa * R, sz * rimHalfZ);
      wheel.add(mesh(makeStrutGeo(pRimSpoke, pOuter, 0.0030, 0.0030, 3), steelMidMat, false, false));
    }

    wheel.add(
      mesh(
        makeStrutGeo(
          new THREE.Vector3(ca * R, sa * R, -rimHalfZ),
          new THREE.Vector3(ca * R, sa * R, rimHalfZ),
          0.0030,
          0.0030,
          3,
        ),
        steelMidMat,
        false,
        false,
      ),
    );

    const cx = ca * rCap;
    const cy = sa * rCap;
    for (const ez of [-0.034, 0.034]) {
      wheel.add(
        mesh(
          makeStrutGeo(
            new THREE.Vector3(ca * R, sa * R, ez),
            new THREE.Vector3(cx, cy, ez),
            0.0030,
            0.0026,
            3,
          ),
          steelDarkMat,
          false,
          false,
        ),
      );
    }

    const cap = new THREE.Group();
    cap.position.set(cx, cy, 0);

    // Transparent panoramic glass pod cylinder
    cap.add(mesh(capGlassGeo, capGlassMat, false, false));

    // Visible interior floor chassis & sleek slim roof spine
    const floor = mesh(capFloorGeo, steelDarkMat, false, false);
    floor.position.y = -0.015;
    cap.add(floor);

    const roofSpine = mesh(capSpineGeo, whiteMat, false, false);
    roofSpine.position.y = 0.0235;
    cap.add(roofSpine);

    // Metallic hollow rim collars + recessed dark-tinted panoramic glass end-windows (both sides outward!)
    const cFront = mesh(capCollarFrontGeo, steelBrightMat, false, false);
    cFront.position.z = 0.0385;
    cap.add(cFront);
    const wFront = mesh(capEndWinFrontGeo, windowLightMat, false, false);
    wFront.position.z = 0.0380;
    cap.add(wFront);

    const cBack = mesh(capCollarBackGeo, steelBrightMat, false, false);
    cBack.position.z = -0.0385;
    cap.add(cBack);
    const wBack = mesh(capEndWinBackGeo, windowLightMat, false, false);
    wBack.position.z = -0.0380;
    cap.add(wBack);

    wheel.add(cap);
  }

  g.userData = { kind: 'flyer' };
  return g as Landmark;
}

// ============================================================================
// 6. OCBC SKYWAY (Two Full-Detail Filigree Supertrees + Curved Suspension Walkway)
// ============================================================================

export function buildSkyway(): Landmark {
  const g = new THREE.Group();

  const pavingMat = matConcrete(PAL.pavingWarm);
  const turfMat = matLeaf(PAL.turfMuted);
  const deckMat = matWhite(PAL.ivoryArch);
  const teakMat = matWood(PAL.teak);
  const steelLightMat = matSteel(PAL.steelLight);
  const steelDarkMat = matSteel(PAL.steelDark);
  const stMats = {
    concrete: matConcrete(PAL.concreteMid),
    steel: matSupertreeSteel(PAL.stSteel),
    steelDark: matSupertreeSteel(PAL.stSteelDark),
    steelHighlight: matSupertreeSteel(PAL.stSteelHighlight),
    solar: matWindow(PAL.windowDeep),
    glow: glowMat(PAL.stGlowWarm, PAL.stGlowWarm, 0.45, { roughness: 0.4 }),
    leaves: LEAF_TONES.map((c) => matLeaf(c)),
  };

  // Very thin organic park terrace (<= 0.018)
  const baseH = 0.016;
  const ground = mesh(new THREE.CylinderGeometry(0.75, 0.76, baseH, 36), turfMat, false, true);
  ground.scale.set(1.02, 1, 0.62);
  ground.position.y = baseH * 0.5;
  g.add(ground);

  // Curved ground limestone garden path echoing the Skyway arc above
  const groundPathCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.56, baseH + 0.005, 0.08),
    new THREE.Vector3(0, baseH + 0.005, 0.28),
    new THREE.Vector3(0.56, baseH + 0.005, 0.08),
  );
  g.add(mesh(makeRibbonDeckGeo(groundPathCurve.getPoints(16), 0.046, 0.006, true), pavingMat, false, true));

  // Two full-detail architectural open-filigree Supertrees (28 ribs, 32-seg outer rings!)
  addArchitecturalSupertree(g, {
    x: -0.50,
    z: -0.09,
    baseY: baseH,
    height: 1.16,
    canopyRadius: 0.31,
    ribCount: 28,
    ringCount: 3,
    outerRingSegs: 32,
    seed: 801,
    foliageBlobs: 16,
    foliageDetail: 0,
    mats: stMats,
  });

  addArchitecturalSupertree(g, {
    x: 0.50,
    z: -0.08,
    baseY: baseH,
    height: 1.08,
    canopyRadius: 0.29,
    ribCount: 28,
    ringCount: 3,
    outerRingSegs: 32,
    seed: 853,
    foliageBlobs: 16,
    foliageDetail: 0,
    mats: stMats,
  });

  // --- Iconic Curving OCBC Skyway Suspension Bridge ---
  const deckCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.50, 0.58, -0.09),
    new THREE.Vector3(0.0, 0.55, 0.36),
    new THREE.Vector3(0.50, 0.56, -0.08),
  );
  const deckSegs = 24;
  const deckPts = deckCurve.getPoints(deckSegs);

  // Subtle widening viewing alcove at mid-span!
  const halfWidthFn = (u: number) => 0.036 + 0.014 * Math.pow(Math.sin(u * Math.PI), 2);

  // Structural steel box girder underside + pale teak walkway surface
  const soffitPts = deckPts.map((p) => p.clone().add(new THREE.Vector3(0, -0.008, 0)));
  g.add(mesh(makeRibbonDeckGeo(soffitPts, (u) => halfWidthFn(u) * 0.72, 0.020, true), steelDarkMat));
  g.add(mesh(makeRibbonDeckGeo(deckPts, halfWidthFn, 0.009, true), deckMat));
  const walkPts = deckPts.map((p) => p.clone().add(new THREE.Vector3(0, 0.003, 0)));
  g.add(mesh(makeRibbonDeckGeo(walkPts, (u) => halfWidthFn(u) * 0.80, 0.004, true), teakMat));

  // Twin curved steel handrails (top & mid bars) + slim vertical stanchion posts
  const up = new THREE.Vector3(0, 1, 0);
  const getEdgePoint = (idx: number, side: number, yOff: number) => {
    const p = deckPts[idx];
    const prev = deckPts[Math.max(0, idx - 1)];
    const next = deckPts[Math.min(deckPts.length - 1, idx + 1)];
    const t = new THREE.Vector3().subVectors(next, prev);
    t.y = 0;
    t.normalize();
    const right = new THREE.Vector3().crossVectors(t, up).normalize();
    const hw = halfWidthFn(idx / deckSegs) - 0.003;
    return p.clone().addScaledVector(right, side * hw).add(new THREE.Vector3(0, yOff, 0));
  };

  for (const side of [-1, 1]) {
    const topRail: THREE.Vector3[] = [];
    const midRail: THREE.Vector3[] = [];
    for (let i = 0; i <= deckSegs; i++) {
      topRail.push(getEdgePoint(i, side, 0.038));
      midRail.push(getEdgePoint(i, side, 0.019));
      if (i % 2 === 0 && i > 0 && i < deckSegs) {
        g.add(
          mesh(
            makeStrutGeo(getEdgePoint(i, side, 0.0), getEdgePoint(i, side, 0.038), 0.0022, 0.0022, 3),
            steelLightMat,
            false,
            false,
          ),
        );
      }
    }
    g.add(mesh(makeOpenTubeGeo(topRail, 0.0034, 0.0034, 3, false), steelLightMat));
    g.add(mesh(makeOpenTubeGeo(midRail, 0.0020, 0.0020, 3, false), steelDarkMat));
  }

  // Fanned Steel Suspension Hanger Cables anchored cleanly to each tree's exact canopy mid-ring!
  const leftAnchorFront = new THREE.Vector3(-0.34, baseH + 1.16 * 0.945, 0.08);
  const leftAnchorBack = new THREE.Vector3(-0.33, baseH + 1.16 * 0.945, -0.02);
  const rightAnchorFront = new THREE.Vector3(0.35, baseH + 1.08 * 0.945, 0.08);
  const rightAnchorBack = new THREE.Vector3(0.34, baseH + 1.08 * 0.945, -0.02);

  const cablePairs: Array<[THREE.Vector3, number, number]> = [
    [leftAnchorFront, 5, 1],
    [leftAnchorBack, 5, -1],
    [leftAnchorFront, 8, 1],
    [leftAnchorBack, 8, -1],
    [leftAnchorFront, 11, 1],
    [leftAnchorBack, 11, -1],
    [rightAnchorFront, 13, 1],
    [rightAnchorBack, 13, -1],
    [rightAnchorFront, 16, 1],
    [rightAnchorBack, 16, -1],
    [rightAnchorFront, 19, 1],
    [rightAnchorBack, 19, -1],
  ];
  for (const [topAnchor, idx, side] of cablePairs) {
    const bot = getEdgePoint(idx, side, 0.002);
    g.add(mesh(makeStrutGeo(topAnchor, bot, 0.0026, 0.0022, 3), steelLightMat, false, false));
  }

  // Sculpted tropical garden shrubs around both Supertree bases
  addFoliageCluster(g, -0.58, baseH + 0.020, 0.14, 0.068, 3, 881, stMats.leaves, 1);
  addFoliageCluster(g, -0.28, baseH + 0.018, -0.22, 0.064, 3, 887, stMats.leaves, 1);
  addFoliageCluster(g, 0.56, baseH + 0.020, 0.14, 0.066, 3, 893, stMats.leaves, 1);
  addFoliageCluster(g, 0.28, baseH + 0.018, -0.22, 0.062, 3, 899, stMats.leaves, 1);

  g.userData = { kind: 'skyway' };
  return g as Landmark;
}

// ============================================================================
// 7. SUPERTREE OBSERVATORY (Monumental 50m Hero Supertree + 2-Level Glass Crown)
// ============================================================================

export function buildObservatory(): Landmark {
  const g = new THREE.Group();

  const stoneMat = matConcrete(PAL.limestone);
  const concreteMat = matConcrete(PAL.concreteLight);
  const whiteMat = matWhite(PAL.whitePure);
  const teakMat = matWood(PAL.teak);
  const steelLightMat = matSteel(PAL.steelLight);
  const steelDarkMat = matSteel(PAL.steelDark);
  const obsGlassMat = glassMat(PAL.domeGlass, 0.34);
  const warmCoveMat = glowMat(0xf5d6a4, 0xf2c87d, 0.55, { roughness: 0.4 });
  const turfMat = matLeaf(PAL.turfMuted);

  const stMats = {
    concrete: matConcrete(PAL.concreteMid),
    steel: matSupertreeSteel(PAL.stSteel),
    steelDark: matSupertreeSteel(PAL.stSteelDark),
    steelHighlight: matSupertreeSteel(PAL.stSteelHighlight),
    solar: matWindow(PAL.windowDeep),
    glow: glowMat(PAL.stGlowWarm, PAL.stGlowWarm, 0.45, { roughness: 0.4 }),
    leaves: LEAF_TONES.map((c) => matLeaf(c)),
  };

  // Thin circular garden terrace (<= 0.018) with radial limestone plaza
  const baseH = 0.016;
  const lawn = mesh(new THREE.CylinderGeometry(0.58, 0.59, baseH, 36), turfMat, false, true);
  lawn.position.y = baseH * 0.5;
  g.add(lawn);

  const plaza = mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.008, 32), stoneMat, false, true);
  plaza.position.y = baseH + 0.004;
  g.add(plaza);

  // Monumental single 50m hero Supertree (32 wide-flared open curving branches, 36-seg outer rings!)
  const treeH = 1.08;
  const treeR = 0.47;
  addArchitecturalSupertree(g, {
    x: 0,
    z: 0,
    baseY: baseH,
    height: treeH,
    canopyRadius: treeR,
    ribCount: 32,
    ringCount: 3,
    outerRingSegs: 36,
    seed: 911,
    foliageBlobs: 22,
    foliageDetail: 0,
    hasObservatoryMount: true,
    mats: stMats,
  });

  // Curved cylindrical glass & concrete lift-lobby collar hugging the trunk base cleanly (no boxy shed!)
  const lobbyCyl = mesh(new THREE.CylinderGeometry(0.145, 0.155, 0.095, 24), matWindow(PAL.windowDeep));
  lobbyCyl.position.set(0, baseH + 0.052, 0.045);
  g.add(lobbyCyl);
  const lobbyRoof = mesh(new THREE.CylinderGeometry(0.168, 0.162, 0.013, 24), whiteMat);
  lobbyRoof.position.set(0, baseH + 0.105, 0.048);
  g.add(lobbyRoof);

  // --- 2-Level Circular Supertree Observatory Crown Perched Within the Canopy ---
  const obsY = baseH + treeH * 0.99;

  // Radial steel transfer struts supporting the cantilevered observatory soffit
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const pIn = new THREE.Vector3(Math.cos(a) * 0.095, obsY - 0.12, Math.sin(a) * 0.095);
    const pOut = new THREE.Vector3(Math.cos(a) * 0.295, obsY + 0.01, Math.sin(a) * 0.295);
    g.add(mesh(makeStrutGeo(pIn, pOut, 0.007, 0.006, 4), steelDarkMat));
  }

  // Lower Observatory structural soffit & cantilevered deck slab (36-sided!)
  const soffit = mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.036, 36), steelDarkMat);
  soffit.position.y = obsY + 0.012;
  g.add(soffit);

  const lowerRim = mesh(new THREE.CylinderGeometry(0.335, 0.325, 0.018, 36), whiteMat);
  lowerRim.position.y = obsY + 0.036;
  g.add(lowerRim);

  // Subtle warm architectural cove ring under the observatory overhang
  const covePts: THREE.Vector3[] = [];
  for (let s = 0; s < 32; s++) {
    const a = (s / 32) * Math.PI * 2;
    covePts.push(new THREE.Vector3(Math.cos(a) * 0.305, obsY + 0.025, Math.sin(a) * 0.305));
  }
  g.add(mesh(makeOpenTubeGeo(covePts, 0.0055, 0.0055, 3, true), warmCoveMat, false, false));

  // Level 1: 360° Enclosed Glass Observatory Lounge (real glass + visible interior core!)
  const loungeH = 0.105;
  const loungeR = 0.285;
  // Visible warm-lit interior core & bar ring inside the transparent glass!
  const innerCore = mesh(new THREE.CylinderGeometry(0.115, 0.125, loungeH * 0.96, 20), concreteMat);
  innerCore.position.y = obsY + 0.045 + loungeH * 0.48;
  g.add(innerCore);
  const innerFloor = mesh(new THREE.CylinderGeometry(loungeR - 0.012, loungeR - 0.012, 0.008, 32), teakMat);
  innerFloor.position.y = obsY + 0.048;
  g.add(innerFloor);
  const innerGlowCeiling = mesh(new THREE.CylinderGeometry(loungeR - 0.02, loungeR - 0.02, 0.008, 28), warmCoveMat, false, false);
  innerGlowCeiling.position.y = obsY + 0.045 + loungeH - 0.008;
  g.add(innerGlowCeiling);

  // Transparent outer glass cylinder
  const loungeGlass = mesh(new THREE.CylinderGeometry(loungeR, loungeR, loungeH, 32, 1, true), obsGlassMat, false, false);
  loungeGlass.position.y = obsY + 0.045 + loungeH * 0.5;
  g.add(loungeGlass);

  // 16 ultra-slim dark steel window mullions framing the 360° glass curtain wall
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const p0 = new THREE.Vector3(Math.cos(a) * (loungeR + 0.003), obsY + 0.044, Math.sin(a) * (loungeR + 0.003));
    const p1 = new THREE.Vector3(Math.cos(a) * (loungeR + 0.003), obsY + 0.046 + loungeH, Math.sin(a) * (loungeR + 0.003));
    g.add(mesh(makeStrutGeo(p0, p1, 0.0032, 0.0032, 3), steelDarkMat));
  }

  // Level 2: Open-Air Rooftop Viewing Deck Slab (cantilevered wide ring!)
  const roofDeckY = obsY + 0.045 + loungeH + 0.010;
  const roofDeck = mesh(new THREE.CylinderGeometry(0.345, 0.332, 0.022, 36), whiteMat);
  roofDeck.position.y = roofDeckY;
  g.add(roofDeck);
  const roofTeak = mesh(new THREE.CylinderGeometry(0.325, 0.325, 0.006, 36), teakMat);
  roofTeak.position.y = roofDeckY + 0.013;
  g.add(roofTeak);

  // Transparent glass perimeter wind-barrier & sleek top steel handrail around open rooftop deck
  const roofRailGlass = mesh(new THREE.CylinderGeometry(0.336, 0.336, 0.036, 32, 1, true), obsGlassMat, false, false);
  roofRailGlass.position.y = roofDeckY + 0.030;
  g.add(roofRailGlass);

  const roofRailPts: THREE.Vector3[] = [];
  for (let s = 0; s < 36; s++) {
    const a = (s / 36) * Math.PI * 2;
    roofRailPts.push(new THREE.Vector3(Math.cos(a) * 0.336, roofDeckY + 0.049, Math.sin(a) * 0.336));
  }
  g.add(mesh(makeOpenTubeGeo(roofRailPts, 0.0034, 0.0034, 3, true), steelLightMat));

  // Central Rooftop Skylight Pavilion + Slim Floating Disc Canopy
  const topPavCore = mesh(new THREE.CylinderGeometry(0.145, 0.155, 0.072, 24), matWindow(PAL.windowMid));
  topPavCore.position.y = roofDeckY + 0.048;
  g.add(topPavCore);

  const topCanopy = mesh(new THREE.CylinderGeometry(0.215, 0.200, 0.016, 32), whiteMat);
  topCanopy.position.y = roofDeckY + 0.092;
  g.add(topCanopy);

  // Subtle architectural rooftop terrace planter cushions on the open-air Observatory ring
  for (const ang of [0.6, 2.5, 4.1, 5.4]) {
    const px = Math.cos(ang) * 0.245;
    const pz = Math.sin(ang) * 0.245;
    const planter = mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.018, 8), concreteMat);
    planter.position.set(px, roofDeckY + 0.022, pz);
    g.add(planter);
    const bush = mesh(makeDeformedBlobGeo(0.024, 960 + Math.round(ang * 10), 0.18, 1.2, 0.7, 1.2, 0), stMats.leaves[2]);
    bush.position.set(px, roofDeckY + 0.036, pz);
    g.add(bush);
  }

  // Lush garden shrubs framing the circular base plaza
  const baseShrubs: Array<[number, number, number]> = [
    [-0.36, 0.20, 0.072],
    [0.36, 0.18, 0.070],
    [-0.28, -0.32, 0.076],
    [0.30, -0.30, 0.074],
  ];
  baseShrubs.forEach(([sx, sz, sr], idx) => {
    addFoliageCluster(g, sx, baseH + 0.022, sz, sr, 3, 940 + idx * 29, stMats.leaves, 1);
  });

  // Unused C import guard (keep C available for shared palette consistency)
  void C;
  void waterMat;

  g.userData = { kind: 'observatory' };
  return g as Landmark;
}
