// Singapore 3D Architectural Diorama Models — Nature & Wildlife Series
// Models: zooGate, birdAviary, nightSafari, riverBoat, rainforest, treeCluster, bandstand, orchid

import * as THREE from 'three';
import {
  C,
  stdMat,
  glowMat,
  glassMat,
  waterMat,
  mesh,
  addBaseDisc,
  addBaseBox,
  makeStylizedTree,
  makePalmTree,
  type Landmark,
} from './landmarks3d';

void C;
void glassMat;
void waterMat;
void addBaseDisc;
void addBaseBox;
void makeStylizedTree;
void makePalmTree;

// ============================================================================
// ARCHITECTURAL DIORAMA PALETTE (Natural, restrained, zero plastic primaries)
// ============================================================================
const P = {
  // Foliage (roughness 0.90, metalness 0)
  leafDeep: 0x315637,
  leafMid: 0x487445,
  leafBright: 0x648f50,
  leafOlive: 0x7ea157,
  leafDarkNight: 0x2b4d42,
  leafMidNight: 0x3b6450,
  leafSoftNight: 0x527a5d,
  grassLawn: 0x78a85c,
  grassLight: 0x89b86b,
  mossEarth: 0x6f9456,
  bambooDark: 0x507c43,
  bambooMid: 0x6e9854,
  bambooLight: 0x8bb066,
  goldLeafDeep: 0x8a9c46,
  goldLeafMid: 0xadb549,
  goldLeafBright: 0xc9c250,
  goldLeafSun: 0xd9cf62,

  // Timber & Thatch (roughness 0.75, metalness 0)
  barkDark: 0x543d2d,
  barkMid: 0x6d503a,
  woodWarm: 0x8a6443,
  woodLight: 0xa9845c,
  woodPlank: 0xb8966d,
  thatchDark: 0x725638,
  thatchMid: 0x91724b,
  thatchLight: 0xad8e63,

  // Stone, Soil, Concrete (roughness 0.85, metalness 0)
  rockDark: 0x5c5f5a,
  rockMid: 0x7a776f,
  rockLight: 0x9a9488,
  limestone: 0xc9beab,
  sandstone: 0xd4c8b2,
  gravel: 0xc4b69c,
  earth: 0x725f4a,
  nightFloor: 0x567354,
  nightPath: 0x99876c,

  // Architectural Plaster, Slate, Metals
  whiteWall: 0xf2eee5,
  ivoryTrim: 0xe3dccd,
  slateRoof: 0x515f6b,
  slateDark: 0x414d58,
  steelLight: 0xb2bcc4,
  steelMid: 0x7e8a94,
  ironDark: 0x3f474d,
  brassGold: 0xc79e4a,

  // Glass & Water
  windowDark: 0x2b4457,
  glassTint: 0xaad8ea,
  waterBed: 0x265d6d,
  waterShallow: 0x438492,
  waterSurf: 0x6bbbd0,
  foam: 0xedf6f8,

  // Botanical Orchid & Boat Accents (muted natural diorama tones)
  orchidMagenta: 0xc85891,
  orchidViolet: 0x8a4894,
  orchidGold: 0xdcb246,
  orchidBlush: 0xf1e2e8,
  boatHull: 0x8f5b3a,
  boatStripe: 0xc25b44,
  boatCanopy: 0xeee7d7,
  pandaWhite: 0xf2eee6,
  karstWarm: 0x8e8679,
  karstDark: 0x66635b,
  karstLight: 0xaba293,

  // Wildlife (muted natural diorama tones)
  giraffeCoat: 0xd7a754,
  giraffeSpot: 0x6d4224,
  elephantHide: 0x7a7e80,
  elephantDark: 0x626668,
  ivory: 0xebe3d0,
  orangutanFur: 0xa84d25,
  orangutanDark: 0x4b3529,
  flamingoCoral: 0xe07c80,
  flamingoPale: 0xefa7a6,
  parrotRed: 0xc84338,
  parrotBlue: 0x316fa8,
  parrotGold: 0xd9aa3c,
  tigerAmber: 0xcc762e,
  tigerCream: 0xe6dcc8,
  charcoal: 0x2c2b2c,

  // Warm Lantern & Tram
  lanternCore: 0xffe07d,
  lanternEmissive: 0xffa624,
  tramGreen: 0x3d5c4c,
  tramRoof: 0xaba084,
} as const;

// ============================================================================
// SEEDED PRNG & ORGANIC GEOMETRY HELPERS
// ============================================================================

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth watertight organic displaced icosahedron (position-based noise -> zero cracks, soft botanical shading). */
function makeOrganicPuffGeo(
  radius: number,
  seed: number,
  scaleX = 1,
  scaleY = 0.72,
  scaleZ = 1,
  amp = 0.11,
  detail = 1,
  flattenBottom = 0.28,
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.getAttribute('position');
  const s1 = seed * 1.37 + 0.5;
  const s2 = seed * 2.91 + 1.7;
  const s3 = seed * 4.13 + 3.1;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    const n =
      Math.sin(nx * 2.8 + s1) * Math.cos(ny * 2.5 + s2) * 0.55 +
      Math.sin(nz * 3.2 + s2) * Math.cos(nx * 2.7 + s3) * 0.45 +
      Math.sin((nx + ny + nz) * 3.8 + s3) * 0.20;
    const disp = 1 + n * amp;

    let py = y * disp * scaleY;
    if (flattenBottom > 0 && ny < -0.15) {
      const f = (-ny - 0.15) / 0.85;
      py *= 1 - flattenBottom * f * f;
    }
    pos.setXYZ(i, x * disp * scaleX, py, z * disp * scaleZ);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Organic craggy boulder with flattened ground contact (bottom at y = 0). */
function makeRockGeo(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  detail = 1,
  crag = 0.22,
  ledgeSteps = 0,
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.getAttribute('position');
  const s1 = seed * 1.9 + 0.3;
  const s2 = seed * 3.3 + 1.1;
  let minY = Infinity;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      Math.sin(x * 2.8 + s1) * Math.cos(z * 2.6 + s2) * 0.6 +
      Math.sin(y * 4.2 + s2) * 0.4;
    const d = 1 + n * crag;
    let py = y * ry * d;
    if (ledgeSteps > 0) {
      const q = (y + 1) * 0.5 * ledgeSteps;
      const stepped = (Math.floor(q) + Math.pow(q - Math.floor(q), 0.55)) / ledgeSteps;
      py = THREE.MathUtils.lerp(py, (stepped * 2 - 1) * ry, 0.38);
    }
    if (py < -ry * 0.28) py = -ry * 0.28 + (py + ry * 0.28) * 0.22;
    const px = x * rx * d;
    const pz = z * rz * d;
    pos.setXYZ(i, px, py, pz);
    if (py < minY) minY = py;
  }
  geo.translate(0, -minY, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Parallel-transport tapered tube along any 3D curve (outward FrontSide winding guaranteed).
 */
function makeTaperedTubeGeo(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegs: number,
  rStart: number,
  rEnd: number,
  radialSegs: number,
  capStart = false,
  capEnd = true,
  radiusFn?: (t: number) => number,
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    pts.push(curve.getPoint(t));
    tangents.push(curve.getTangent(t).normalize());
  }

  const Ns: THREE.Vector3[] = [];
  const Bs: THREE.Vector3[] = [];
  const initUp =
    Math.abs(tangents[0].y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const b0 = new THREE.Vector3().crossVectors(tangents[0], initUp).normalize();
  const n0 = new THREE.Vector3().crossVectors(b0, tangents[0]).normalize();
  Ns.push(n0);
  Bs.push(b0);

  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 1; i <= tubularSegs; i++) {
    const prevT = tangents[i - 1];
    const curT = tangents[i];
    const nPrev = Ns[i - 1].clone();
    axis.crossVectors(prevT, curT);
    const sinA = axis.length();
    if (sinA > 1e-5) {
      axis.normalize();
      const cosA = THREE.MathUtils.clamp(prevT.dot(curT), -1, 1);
      q.setFromAxisAngle(axis, Math.acos(cosA));
      nPrev.applyQuaternion(q);
    }
    nPrev.addScaledVector(curT, -nPrev.dot(curT)).normalize();
    const bCur = new THREE.Vector3().crossVectors(curT, nPrev).normalize();
    Ns.push(nPrev);
    Bs.push(bCur);
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const ringStride = radialSegs;

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const r = radiusFn ? radiusFn(t) : THREE.MathUtils.lerp(rStart, rEnd, t);
    const p = pts[i];
    const N = Ns[i];
    const B = Bs[i];
    for (let j = 0; j < radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(
        p.x + r * (ca * N.x + sa * B.x),
        p.y + r * (ca * N.y + sa * B.y),
        p.z + r * (ca * N.z + sa * B.z),
      );
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    const row0 = i * ringStride;
    const row1 = (i + 1) * ringStride;
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      const a = row0 + j;
      const b = row0 + jNext;
      const c = row1 + jNext;
      const d = row1 + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  if (capStart) {
    const cIdx = positions.length / 3;
    positions.push(pts[0].x, pts[0].y, pts[0].z);
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      indices.push(cIdx, jNext, j);
    }
  }
  if (capEnd) {
    const cIdx = positions.length / 3;
    const lastRow = tubularSegs * ringStride;
    positions.push(pts[tubularSegs].x, pts[tubularSegs].y, pts[tubularSegs].z);
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      indices.push(cIdx, lastRow + j, lastRow + jNext);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Ultra-lightweight tapered terrain skirt in XZ plane (zero hidden underside faces, ~100 tris).
 * Top sits at y = height, sloped outer lip merges smoothly down into y = 0.
 */
function makeLightweightPadGeo(
  ptsXZ: Array<[number, number]>,
  height: number,
  skirtOut = 0.04,
  subdivPerSeg = 3,
): THREE.BufferGeometry {
  const ctrl = ptsXZ.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal');
  const count = ptsXZ.length * subdivPerSeg;
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    ring.push(curve.getPoint(i / count));
  }

  let area2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < count; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % count];
    area2 += b.x * a.z - a.x * b.z;
    cx += a.x;
    cz += a.z;
  }
  cx /= count;
  cz /= count;
  if (area2 < 0) ring.reverse();

  const positions: number[] = [];
  const indices: number[] = [];

  positions.push(cx, height, cz);
  for (let i = 0; i < count; i++) {
    positions.push(ring[i].x, height, ring[i].z);
  }
  for (let i = 0; i < count; i++) {
    const dx = ring[i].x - cx;
    const dz = ring[i].z - cz;
    const d = Math.hypot(dx, dz) || 1;
    positions.push(ring[i].x + (dx / d) * skirtOut, 0, ring[i].z + (dz / d) * skirtOut);
  }

  for (let i = 0; i < count; i++) {
    const iNext = (i + 1) % count;
    indices.push(0, 1 + i, 1 + iNext);
  }
  for (let i = 0; i < count; i++) {
    const iNext = (i + 1) % count;
    const t0 = 1 + i;
    const t1 = 1 + iNext;
    const b0 = 1 + count + i;
    const b1 = 1 + count + iNext;
    indices.push(t0, b0, b1, t0, b1, t1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Flat horizontal surface polygon in XZ at y = 0 facing strictly +Y. */
function makeFlatShapeXZGeo(
  ptsXZ: Array<[number, number]>,
  curveSegments = 10,
): THREE.BufferGeometry {
  const mapped: Array<[number, number]> = ptsXZ.map(([x, z]) => [x, -z]);
  let area2 = 0;
  for (let i = 0; i < mapped.length; i++) {
    const [x0, y0] = mapped[i];
    const [x1, y1] = mapped[(i + 1) % mapped.length];
    area2 += x0 * y1 - x1 * y0;
  }
  if (area2 < 0) mapped.reverse();

  const shape = new THREE.Shape();
  const n = mapped.length;
  const mid = (i: number): [number, number] => {
    const a = mapped[i % n];
    const b = mapped[(i + 1) % n];
    return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  };
  const m0 = mid(n - 1);
  shape.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const ctrl = mapped[i];
    const m = mid(i);
    shape.quadraticCurveTo(ctrl[0], ctrl[1], m[0], m[1]);
  }
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape, curveSegments);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** Two-layer diorama water: opaque recessed teal bed + glossy translucent water skin. */
function addWaterPool(
  parent: THREE.Group,
  ptsXZ: Array<[number, number]>,
  yBed: number,
  ySurf: number,
  bedColor: number = P.waterBed,
  surfColor: number = P.waterSurf,
  curveSegments = 10,
): void {
  const bedGeo = makeFlatShapeXZGeo(ptsXZ, curveSegments);
  const bed = mesh(bedGeo, stdMat(bedColor, { roughness: 0.42, metalness: 0 }), false, true);
  bed.position.y = yBed;
  parent.add(bed);

  const surfGeo = makeFlatShapeXZGeo(ptsXZ, curveSegments);
  const surf = mesh(
    surfGeo,
    stdMat(surfColor, { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.85 }),
    false,
    false,
  );
  surf.position.y = ySurf;
  parent.add(surf);
}

/** Add a tapered timber/steel strut between two 3D points. */
function addStrut(
  parent: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  rA: number,
  rB: number,
  mat: THREE.Material,
  radialSegs = 6,
  cast = true,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rB, rA, len, radialSegs, 1, false);
  const m = mesh(geo, mat, cast, false);
  m.position.addVectors(a, b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(m);
  return m;
}

/** Slender reed / marsh grass tuft for wetland banks. */
function addReedTuft(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  height: number,
  seed: number,
  mat: THREE.Material,
  blades = 5,
): void {
  const rng = createRng(seed);
  for (let i = 0; i < blades; i++) {
    const ang = (i / blades) * Math.PI * 2 + rng() * 0.5;
    const h = height * (0.72 + rng() * 0.45);
    const b = mesh(new THREE.ConeGeometry(0.006, h, 3), mat, false, false);
    b.position.set(x + Math.cos(ang) * 0.014, y + h * 0.46, z + Math.sin(ang) * 0.014);
    b.rotation.set((rng() - 0.5) * 0.32, ang, (rng() - 0.5) * 0.32);
    parent.add(b);
  }
}

// ============================================================================
// ARTISANAL BOTANICAL BUILDERS (Rain Trees, Palms, Shrubs, Ferns)
// ============================================================================

interface RainTreeOpts {
  height: number;
  spread: number;
  trunkRadius?: number;
  seed: number;
  trunkMat: THREE.Material;
  leafMats: THREE.Material[];
  puffs?: number;
  boughs?: number;
  buttresses?: number;
  leanX?: number;
  leanZ?: number;
}

/** Iconic Singapore Rain Tree (Samanea saman): flared trunk, spreading boughs, soft velvety layered umbrella crown. */
function makeRainTree(opts: RainTreeOpts): THREE.Group {
  const {
    height,
    spread,
    trunkRadius = height * 0.062,
    seed,
    trunkMat,
    leafMats,
    puffs = 9,
    boughs = 4,
    buttresses = 0,
    leanX = 0,
    leanZ = 0,
  } = opts;
  const rng = createRng(seed);
  const g = new THREE.Group();

  const forkY = height * 0.44;
  const forkX = leanX * 0.45;
  const forkZ = leanZ * 0.45;

  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(forkX * 0.35 + (rng() - 0.5) * 0.016, forkY * 0.45, forkZ * 0.35 + (rng() - 0.5) * 0.016),
    new THREE.Vector3(forkX, forkY, forkZ),
  ]);
  const trunkGeo = makeTaperedTubeGeo(trunkCurve, 5, trunkRadius * 1.42, trunkRadius * 0.68, 7, false, true, (t) => {
    const flare = t < 0.28 ? Math.pow(1 - t / 0.28, 2) * 0.62 : 0;
    return trunkRadius * (1.0 - t * 0.28 + flare);
  });
  g.add(mesh(trunkGeo, trunkMat, true, false));

  if (buttresses > 0) {
    for (let i = 0; i < buttresses; i++) {
      const ang = (i / buttresses) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const finLen = trunkRadius * (2.5 + rng() * 0.8);
      const finH = height * (0.20 + rng() * 0.07);
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(finLen, 0);
      shape.quadraticCurveTo(finLen * 0.35, finH * 0.30, trunkRadius * 0.4, finH);
      shape.lineTo(0, finH);
      shape.closePath();
      const finGeo = new THREE.ExtrudeGeometry(shape, {
        depth: trunkRadius * 0.34,
        curveSegments: 4,
        bevelEnabled: false,
      });
      finGeo.translate(0, 0, -trunkRadius * 0.17);
      const fin = mesh(finGeo, trunkMat, true, false);
      fin.rotation.y = -ang;
      g.add(fin);
    }
  }

  for (let i = 0; i < boughs; i++) {
    const ang = (i / boughs) * Math.PI * 2 + (rng() - 0.5) * 0.42;
    const reach = spread * (0.48 + rng() * 0.18);
    const tipY = height * (0.71 + rng() * 0.08);
    const midPt = new THREE.Vector3(
      forkX + Math.cos(ang) * reach * 0.52,
      forkY + (tipY - forkY) * 0.62,
      forkZ + Math.sin(ang) * reach * 0.52,
    );
    const tipPt = new THREE.Vector3(
      forkX + Math.cos(ang) * reach + leanX * 0.22,
      tipY,
      forkZ + Math.sin(ang) * reach + leanZ * 0.22,
    );
    const bCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(forkX, forkY * 0.94, forkZ),
      midPt,
      tipPt,
    ]);
    g.add(mesh(makeTaperedTubeGeo(bCurve, 4, trunkRadius * 0.52, trunkRadius * 0.17, 5, false, true), trunkMat, true, false));
  }

  const crownCenterX = forkX + leanX * 0.32;
  const crownCenterZ = forkZ + leanZ * 0.32;

  // Soft overlapping perimeter puffs forming a cohesive billowing Samanea saman umbrella
  const outerCount = Math.max(4, puffs - 2);
  for (let i = 0; i < outerCount; i++) {
    const ang = (i / outerCount) * Math.PI * 2 + (rng() - 0.5) * 0.24;
    const dist = spread * (0.34 + rng() * 0.16);
    const r = spread * (0.34 + rng() * 0.08);
    const px = crownCenterX + Math.cos(ang) * dist;
    const pz = crownCenterZ + Math.sin(ang) * dist;
    const py = height * (0.73 + (i % 2) * 0.045 + rng() * 0.03);
    const matIdx = Math.min(leafMats.length - 1, i % Math.max(1, leafMats.length - 1));
    const puffGeo = makeOrganicPuffGeo(r, seed + i * 17, 1.18, 0.54 + rng() * 0.09, 1.12, 0.11, 1, 0.30);
    const puff = mesh(puffGeo, leafMats[matIdx], true, true);
    puff.position.set(px, py, pz);
    puff.rotation.y = rng() * Math.PI * 2;
    g.add(puff);
  }

  // Soft upper sunlit dome clouds uniting the whole crown
  for (let i = 0; i < 2; i++) {
    const r = spread * (i === 0 ? 0.45 : 0.35);
    const matIdx = leafMats.length - 1 - (i % Math.min(2, leafMats.length));
    const puffGeo = makeOrganicPuffGeo(r, seed + 101 + i * 29, 1.20, 0.48, 1.14, 0.10, 1, 0.25);
    const puff = mesh(puffGeo, leafMats[Math.max(0, matIdx)], true, true);
    puff.position.set(
      crownCenterX + (i === 0 ? -0.02 * spread : 0.14 * spread),
      height * (i === 0 ? 0.86 : 0.82),
      crownCenterZ + (i === 0 ? 0.02 * spread : -0.10 * spread),
    );
    g.add(puff);
  }

  return g;
}

/** Graceful curved palm frond geometry: arched V-folded pinnate blade tapering to a clean drooping tip. */
function makePalmFrondGeo(length: number, width: number, droop: number): THREE.BufferGeometry {
  const segs = 5;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * length;
    const y = Math.sin(t * Math.PI * 0.72) * length * 0.22 - t * t * droop;
    const rem = Math.max(0, 1 - (t - 0.18) / 0.82);
    const wProfile = t < 0.18 ? 0.24 + (t / 0.18) * 0.76 : Math.pow(rem, 0.72);
    const halfW = width * 0.5 * Math.max(0.015, wProfile);
    const vDrop = halfW * 0.34;

    positions.push(-halfW, y - vDrop, z);
    positions.push(0, y, z);
    positions.push(halfW, y - vDrop, z);
  }

  const baseCount = (segs + 1) * 3;
  for (let i = 0; i <= segs; i++) {
    const idx = i * 3;
    for (let k = 0; k < 3; k++) {
      positions.push(
        positions[(idx + k) * 3],
        positions[(idx + k) * 3 + 1] - 0.0035,
        positions[(idx + k) * 3 + 2],
      );
    }
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0 + 0, r1 + 0, r1 + 1, r0 + 0, r1 + 1, r0 + 1);
    indices.push(r0 + 1, r1 + 1, r1 + 2, r0 + 1, r1 + 2, r0 + 2);

    const b0 = baseCount + r0;
    const b1 = baseCount + r1;
    indices.push(b0 + 0, b1 + 1, b1 + 0, b0 + 0, b0 + 1, b1 + 1);
    indices.push(b0 + 1, b1 + 2, b1 + 1, b0 + 1, b0 + 2, b1 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Graceful tropical coconut/royal palm with slender curved ringed trunk, crownshaft, coconuts & arching fronds. */
function makeArtisanPalm(
  height: number,
  leanX: number,
  leanZ: number,
  seed: number,
  trunkMat: THREE.Material,
  frondMats: THREE.Material[],
  frondCount = 7,
): THREE.Group {
  const rng = createRng(seed);
  const g = new THREE.Group();

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.24, height * 0.36, leanZ * 0.24),
    new THREE.Vector3(leanX * 0.72, height * 0.72, leanZ * 0.72),
    new THREE.Vector3(leanX, height, leanZ),
  ]);

  const baseR = height * 0.040;
  const topR = height * 0.019;
  const trunkGeo = makeTaperedTubeGeo(curve, 8, baseR, topR, 6, false, true, (t) => {
    const base = THREE.MathUtils.lerp(baseR, topR, t);
    const flare = t < 0.16 ? (1 - t / 0.16) * baseR * 0.38 : 0;
    return base + flare + Math.sin(t * Math.PI * 8) * base * 0.05;
  });
  g.add(mesh(trunkGeo, trunkMat, true, false));

  const crown = new THREE.Group();
  crown.position.set(leanX, height, leanZ);

  const shaft = mesh(new THREE.CylinderGeometry(topR * 1.15, topR * 0.95, height * 0.075, 6), frondMats[0]);
  shaft.position.y = height * 0.02;
  crown.add(shaft);

  const nutMat = stdMat(P.barkDark, { roughness: 0.8 });
  const nutGeo = new THREE.IcosahedronGeometry(topR * 0.72, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rng();
    const nut = mesh(nutGeo, nutMat);
    nut.position.set(Math.cos(a) * topR * 1.15, -topR * 0.3, Math.sin(a) * topR * 1.15);
    crown.add(nut);
  }

  const fLen = height * 0.48;
  const fW = height * 0.145;
  const frondGeoLong = makePalmFrondGeo(fLen, fW, fLen * 0.56);
  const frondGeoUpper = makePalmFrondGeo(fLen * 0.78, fW * 0.85, fLen * 0.28);

  for (let i = 0; i < frondCount; i++) {
    const a = (i / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.22;
    const isUpper = i % 3 === 0;
    const holder = new THREE.Group();
    holder.rotation.y = a;
    holder.position.y = height * 0.04;
    const frond = mesh(isUpper ? frondGeoUpper : frondGeoLong, frondMats[i % frondMats.length], true, false);
    frond.rotation.x = isUpper ? -0.35 : 0.05 + (rng() - 0.5) * 0.12;
    holder.add(frond);
    crown.add(holder);
  }

  g.add(crown);
  return g;
}

/** Multi-puff layered tropical bush / understory shrub. */
function addShrub(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  radius: number,
  seed: number,
  leafMats: THREE.Material[],
  lobes = 3,
): void {
  const rng = createRng(seed);
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rng() * 0.8;
    const d = i === 0 ? 0 : radius * (0.42 + rng() * 0.22);
    const r = radius * (i === 0 ? 0.74 : 0.52 + rng() * 0.16);
    const geo = makeOrganicPuffGeo(r, seed + i * 13, 1.15, 0.72, 1.08, 0.13, 1, 0.32);
    const m = mesh(geo, leafMats[i % leafMats.length], true, true);
    m.position.set(x + Math.cos(a) * d, y + r * 0.36, z + Math.sin(a) * d);
    m.rotation.y = rng() * Math.PI * 2;
    parent.add(m);
  }
}

/** Tropical broad-leaf fern rosette (5 arched thin blades). */
function addFernRosette(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  scale: number,
  seed: number,
  mat: THREE.Material,
): void {
  const rng = createRng(seed);
  const fGeo = makePalmFrondGeo(0.14 * scale, 0.052 * scale, 0.065 * scale);
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const blades = 5;
  for (let i = 0; i < blades; i++) {
    const holder = new THREE.Group();
    holder.rotation.y = (i / blades) * Math.PI * 2 + rng() * 0.3;
    const b = mesh(fGeo, mat, false, false);
    b.rotation.x = -0.22 - rng() * 0.2;
    holder.add(b);
    g.add(holder);
  }
  parent.add(g);
}

// ============================================================================
// 1. TREE CLUSTER (<= 4,000 triangles, natural seamless tropical Rain Tree + Palms + Shrubs)
// ============================================================================
export function buildTreeCluster(): Landmark {
  const g = new THREE.Group();

  const barkDark = stdMat(P.barkDark, { roughness: 0.82, metalness: 0 });
  const barkMid = stdMat(P.barkMid, { roughness: 0.78, metalness: 0 });
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });
  const leafMats = [leafDeep, leafMid, leafBright, leafOlive];
  const rockMat = stdMat(P.rockMid, { roughness: 0.88, metalness: 0 });
  const rockLightMat = stdMat(P.rockLight, { roughness: 0.86, metalness: 0 });

  // Zero thick base disc! Irregular dappled moss root-mound blending softly into the meadow (h = 0.006)
  const mossGeo = makeLightweightPadGeo(
    [
      [-0.42, -0.22],
      [-0.08, -0.44],
      [0.30, -0.34],
      [0.48, 0.06],
      [0.24, 0.38],
      [-0.22, 0.38],
      [-0.46, 0.10],
    ],
    0.006,
    0.065,
    3,
  );
  g.add(mesh(mossGeo, stdMat(P.mossEarth, { roughness: 0.92, metalness: 0 }), false, true));

  // Hero Singapore Rain Tree (sweeping soft umbrella canopy, buttressed roots & articulated boughs)
  const rainTree = makeRainTree({
    height: 0.90,
    spread: 0.50,
    trunkRadius: 0.050,
    seed: 104,
    trunkMat: barkDark,
    leafMats,
    puffs: 9,
    boughs: 4,
    buttresses: 4,
    leanX: -0.06,
    leanZ: -0.02,
  });
  rainTree.position.set(-0.16, 0.004, -0.08);
  g.add(rainTree);

  // Companion mid-height tropical broadleaf tree tucked cleanly behind-right (separated from palm!)
  const midTree = makeRainTree({
    height: 0.66,
    spread: 0.28,
    trunkRadius: 0.034,
    seed: 218,
    trunkMat: barkMid,
    leafMats: [leafDeep, leafMid, leafBright, leafOlive],
    puffs: 6,
    boughs: 3,
    leanX: 0.03,
    leanZ: -0.05,
  });
  midTree.position.set(0.14, 0.004, -0.26);
  g.add(midTree);

  // Two gracefully leaning Palms separated cleanly from the umbrella silhouettes
  const palm1 = makeArtisanPalm(0.75, 0.22, 0.14, 311, barkMid, [leafMid, leafBright, leafOlive], 7);
  palm1.position.set(0.32, 0.004, 0.12);
  g.add(palm1);

  const palm2 = makeArtisanPalm(0.50, -0.14, 0.12, 419, barkMid, [leafDeep, leafMid, leafBright], 6);
  palm2.position.set(-0.34, 0.004, 0.22);
  g.add(palm2);

  // Rich tropical understory shrubs & fern clusters anchoring the roots naturally
  addShrub(g, -0.34, 0.004, -0.22, 0.14, 501, [leafDeep, leafMid, leafBright], 3);
  addShrub(g, 0.12, 0.004, 0.26, 0.13, 523, [leafMid, leafBright, leafOlive], 3);
  addShrub(g, -0.16, 0.004, 0.26, 0.11, 547, [leafDeep, leafMid], 2);
  addFernRosette(g, 0.28, 0.006, 0.24, 0.90, 563, leafBright);
  addFernRosette(g, -0.26, 0.006, 0.06, 0.85, 577, leafOlive);

  // Moss-touched granite boulders beside tree roots
  const r1 = mesh(makeRockGeo(0.092, 0.058, 0.080, 601, 1, 0.22), rockMat, true, true);
  r1.position.set(-0.04, 0.001, 0.30);
  r1.rotation.y = 0.5;
  g.add(r1);

  const r2 = mesh(makeRockGeo(0.064, 0.040, 0.054, 617, 0, 0.24), rockLightMat, true, true);
  r2.position.set(0.08, 0.001, 0.34);
  r2.rotation.y = 1.8;
  g.add(r2);

  g.userData = { kind: 'treeCluster' };
  return g as Landmark;
}

// ============================================================================
// 2. SINGAPORE ZOO GATE (Stepped Malayan Timber & Thatch Entrance Pavilion,
//    Lush Rainforest, Lakeside Moat & Rocks, Giraffe, Drinking Elephant, Swinging Orangutan)
// ============================================================================

function makeDetailedGiraffe(): THREE.Group {
  const g = new THREE.Group();
  const coat = stdMat(P.giraffeCoat, { roughness: 0.78, metalness: 0 });
  const spot = stdMat(P.giraffeSpot, { roughness: 0.82, metalness: 0 });
  const hoof = stdMat(P.charcoal, { roughness: 0.7, metalness: 0 });
  const muzzleMat = stdMat(0xc49448, { roughness: 0.8, metalness: 0 });

  const legSpecs: Array<[number, number, number, number]> = [
    [-0.040, 0.082, 0.27, 0.015],
    [0.040, 0.068, 0.27, -0.010],
    [-0.038, -0.072, 0.24, -0.012],
    [0.038, -0.082, 0.24, 0.010],
  ];
  for (const [lx, lz, lh, stride] of legSpecs) {
    const legCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(lx, 0.016, lz + stride),
      new THREE.Vector3(lx, lh * 0.52, lz + stride * 0.4),
      new THREE.Vector3(lx * 0.92, lh, lz),
    ]);
    g.add(mesh(makeTaperedTubeGeo(legCurve, 4, 0.011, 0.022, 6, false, true), coat));
    const hf = mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.018, 5), hoof);
    hf.position.set(lx, 0.009, lz + stride);
    g.add(hf);
  }

  const bodyCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.24, -0.11),
    new THREE.Vector3(0, 0.265, -0.01),
    new THREE.Vector3(0, 0.30, 0.095),
  ]);
  const bodyGeo = makeTaperedTubeGeo(bodyCurve, 6, 0.046, 0.068, 8, true, true, (t) => {
    const belly = Math.sin(t * Math.PI) * 0.018;
    return THREE.MathUtils.lerp(0.050, 0.066, t) + belly;
  });
  g.add(mesh(bodyGeo, coat));

  const patchCoords: Array<[number, number, number, number, number, number]> = [
    [0.056, 0.295, 0.045, 0.016, 0.034, 0.044],
    [-0.056, 0.295, 0.045, 0.016, 0.034, 0.044],
    [0.055, 0.268, -0.028, 0.015, 0.032, 0.042],
    [-0.055, 0.268, -0.028, 0.015, 0.032, 0.042],
    [0.046, 0.255, -0.088, 0.014, 0.028, 0.034],
    [-0.046, 0.255, -0.088, 0.014, 0.028, 0.034],
    [0.026, 0.415, 0.115, 0.013, 0.032, 0.026],
    [-0.026, 0.415, 0.115, 0.013, 0.032, 0.026],
    [0.022, 0.525, 0.138, 0.012, 0.030, 0.024],
    [-0.022, 0.525, 0.138, 0.012, 0.030, 0.024],
  ];
  for (const [px, py, pz, sx, sy, sz] of patchCoords) {
    const pt = mesh(new THREE.IcosahedronGeometry(1, 0), spot, false, false);
    pt.scale.set(sx, sy, sz);
    pt.position.set(px, py, pz);
    g.add(pt);
  }

  const neckCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.30, 0.088),
    new THREE.Vector3(0, 0.48, 0.130),
    new THREE.Vector3(0, 0.66, 0.162),
  ]);
  g.add(mesh(makeTaperedTubeGeo(neckCurve, 6, 0.046, 0.021, 7, false, true), coat));

  const maneCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.33, 0.054),
    new THREE.Vector3(0, 0.49, 0.100),
    new THREE.Vector3(0, 0.64, 0.136),
  ]);
  g.add(mesh(makeTaperedTubeGeo(maneCurve, 5, 0.011, 0.007, 4, true, true), spot));

  const head = new THREE.Group();
  head.position.set(0, 0.665, 0.168);
  head.rotation.x = 0.22;
  const skull = mesh(new THREE.SphereGeometry(0.032, 7, 5), coat);
  skull.scale.set(0.88, 0.92, 1.15);
  head.add(skull);

  const snout = mesh(new THREE.CylinderGeometry(0.015, 0.026, 0.074, 6), muzzleMat);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, -0.006, 0.048);
  head.add(snout);

  for (const side of [-1, 1]) {
    const oss = mesh(new THREE.CylinderGeometry(0.0055, 0.007, 0.042, 5), spot);
    oss.position.set(side * 0.014, 0.036, -0.006);
    oss.rotation.z = -side * 0.12;
    head.add(oss);
    const tip = mesh(new THREE.SphereGeometry(0.007, 5, 4), spot);
    tip.position.set(side * 0.016, 0.058, -0.006);
    head.add(tip);

    const ear = mesh(new THREE.ConeGeometry(0.011, 0.036, 4), coat);
    ear.scale.set(0.55, 1, 1);
    ear.position.set(side * 0.032, 0.014, -0.014);
    ear.rotation.z = -side * 1.15;
    head.add(ear);
  }
  g.add(head);

  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.25, -0.11),
    new THREE.Vector3(0, 0.18, -0.13),
    new THREE.Vector3(0, 0.10, -0.122),
  ]);
  g.add(mesh(makeTaperedTubeGeo(tailCurve, 4, 0.008, 0.004, 4, false, true), coat));
  const tuft = mesh(new THREE.ConeGeometry(0.012, 0.032, 4), spot);
  tuft.position.set(0, 0.09, -0.122);
  tuft.rotation.x = Math.PI;
  g.add(tuft);

  return g;
}

function makeDetailedElephant(): THREE.Group {
  const g = new THREE.Group();
  const hide = stdMat(P.elephantHide, { roughness: 0.84, metalness: 0 });
  const hideDark = stdMat(P.elephantDark, { roughness: 0.86, metalness: 0 });
  const ivory = stdMat(P.ivory, { roughness: 0.42, metalness: 0 });

  const legPos: Array<[number, number]> = [
    [-0.068, 0.075],
    [0.068, 0.075],
    [-0.064, -0.085],
    [0.064, -0.085],
  ];
  for (const [lx, lz] of legPos) {
    const leg = mesh(new THREE.CylinderGeometry(0.034, 0.040, 0.155, 7), hide);
    leg.position.set(lx, 0.077, lz);
    g.add(leg);
    const foot = mesh(new THREE.CylinderGeometry(0.041, 0.043, 0.022, 7), hideDark);
    foot.position.set(lx, 0.011, lz);
    g.add(foot);
  }

  const torso = mesh(new THREE.SphereGeometry(0.118, 10, 8), hide);
  torso.scale.set(0.92, 0.94, 1.32);
  torso.position.set(0, 0.215, -0.01);
  g.add(torso);

  const shoulder = mesh(new THREE.SphereGeometry(0.096, 9, 7), hide);
  shoulder.scale.set(0.95, 1.0, 0.92);
  shoulder.position.set(0, 0.242, 0.065);
  g.add(shoulder);

  const head = mesh(new THREE.SphereGeometry(0.086, 9, 7), hide);
  head.scale.set(0.92, 1.06, 0.96);
  head.position.set(0, 0.268, 0.155);
  g.add(head);

  for (const side of [-1, 1]) {
    const dome = mesh(new THREE.SphereGeometry(0.042, 6, 5), hide);
    dome.position.set(side * 0.028, 0.322, 0.145);
    g.add(dome);
  }

  const earShape = new THREE.Shape();
  earShape.moveTo(0, 0.06);
  earShape.quadraticCurveTo(0.085, 0.075, 0.092, 0.01);
  earShape.quadraticCurveTo(0.085, -0.075, 0.015, -0.095);
  earShape.quadraticCurveTo(-0.01, -0.04, 0, 0.06);
  const earGeo = new THREE.ExtrudeGeometry(earShape, {
    depth: 0.014,
    curveSegments: 5,
    bevelEnabled: false,
  });
  earGeo.translate(0, 0, -0.007);

  for (const side of [-1, 1]) {
    const ear = mesh(earGeo, hideDark);
    ear.position.set(side * 0.076, 0.27, 0.125);
    ear.rotation.y = side === 1 ? -0.45 : Math.PI + 0.45;
    ear.rotation.x = 0.08;
    g.add(ear);
  }

  // Graceful S-trunk reaching forward and down toward the water surface
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.232, 0.215),
    new THREE.Vector3(0, 0.165, 0.265),
    new THREE.Vector3(0, 0.085, 0.285),
    new THREE.Vector3(0, 0.032, 0.312),
    new THREE.Vector3(0, 0.046, 0.335),
  ]);
  g.add(mesh(makeTaperedTubeGeo(trunkCurve, 8, 0.036, 0.013, 7, false, true), hide));

  for (const side of [-1, 1]) {
    const tuskCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.044, 0.205, 0.205),
      new THREE.Vector3(side * 0.056, 0.185, 0.255),
      new THREE.Vector3(side * 0.048, 0.198, 0.295),
    ]);
    g.add(mesh(makeTaperedTubeGeo(tuskCurve, 4, 0.012, 0.003, 5, false, true), ivory));
  }

  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.205, -0.155),
    new THREE.Vector3(0, 0.14, -0.172),
    new THREE.Vector3(0, 0.085, -0.168),
  ]);
  g.add(mesh(makeTaperedTubeGeo(tailCurve, 4, 0.010, 0.005, 4, false, true), hideDark));

  return g;
}

function makeHangingOrangutan(): THREE.Group {
  const g = new THREE.Group();
  const fur = stdMat(P.orangutanFur, { roughness: 0.88, metalness: 0 });
  const face = stdMat(P.orangutanDark, { roughness: 0.78, metalness: 0 });

  const leftArm = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.072, 0.005, 0),
    new THREE.Vector3(-0.058, -0.055, 0.006),
    new THREE.Vector3(-0.038, -0.115, 0.004),
  ]);
  g.add(mesh(makeTaperedTubeGeo(leftArm, 5, 0.013, 0.019, 6, true, true), fur));

  const rightArm = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.068, -0.002, 0),
    new THREE.Vector3(0.060, -0.062, 0.006),
    new THREE.Vector3(0.038, -0.115, 0.004),
  ]);
  g.add(mesh(makeTaperedTubeGeo(rightArm, 5, 0.013, 0.019, 6, true, true), fur));

  const torso = mesh(makeOrganicPuffGeo(0.058, 777, 0.94, 1.22, 0.86, 0.12, 1, 0), fur);
  torso.position.set(0, -0.158, 0.006);
  g.add(torso);

  const head = mesh(new THREE.SphereGeometry(0.038, 7, 5), fur);
  head.position.set(0, -0.095, 0.024);
  g.add(head);

  const cheekFlange = mesh(new THREE.CylinderGeometry(0.040, 0.038, 0.018, 8), face);
  cheekFlange.rotation.x = Math.PI / 2;
  cheekFlange.position.set(0, -0.097, 0.038);
  g.add(cheekFlange);

  for (const side of [-1, 1]) {
    const legCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.030, -0.212, 0.004),
      new THREE.Vector3(side * 0.044, -0.258, 0.032),
      new THREE.Vector3(side * 0.018, -0.285, 0.008),
    ]);
    g.add(mesh(makeTaperedTubeGeo(legCurve, 4, 0.017, 0.012, 5, false, true), fur));
  }

  return g;
}

export function buildZooGate(): Landmark {
  const g = new THREE.Group();

  const barkDark = stdMat(P.barkDark, { roughness: 0.82, metalness: 0 });
  const timber = stdMat(P.woodWarm, { roughness: 0.75, metalness: 0 });
  const timberLight = stdMat(P.woodLight, { roughness: 0.75, metalness: 0 });
  const thatchDark = stdMat(P.thatchDark, { roughness: 0.88, metalness: 0 });
  const thatchMid = stdMat(P.thatchMid, { roughness: 0.86, metalness: 0 });
  const thatchLight = stdMat(P.thatchLight, { roughness: 0.86, metalness: 0 });
  const stoneMat = stdMat(P.limestone, { roughness: 0.85, metalness: 0 });
  const rockDark = stdMat(P.rockDark, { roughness: 0.88, metalness: 0 });
  const rockMid = stdMat(P.rockMid, { roughness: 0.86, metalness: 0 });
  const gravelMat = stdMat(P.gravel, { roughness: 0.88, metalness: 0 });
  const goldSign = stdMat(P.brassGold, { roughness: 0.42, metalness: 0.55 });
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });
  const leafMats = [leafDeep, leafMid, leafBright, leafOlive];

  // 1. Thin contoured terrain + gravel entry walkway + glistening lakeside reservoir cove
  const groundGeo = makeLightweightPadGeo(
    [
      [-0.66, -0.34],
      [-0.26, -0.60],
      [0.34, -0.58],
      [0.66, -0.22],
      [0.66, 0.34],
      [0.20, 0.62],
      [-0.44, 0.56],
      [-0.68, 0.14],
    ],
    0.012,
    0.048,
    3,
  );
  g.add(mesh(groundGeo, stdMat(P.grassLawn, { roughness: 0.9, metalness: 0 }), false, true));

  const pathGeo = makeLightweightPadGeo(
    [
      [-0.20, -0.48],
      [0.14, -0.48],
      [0.12, 0.08],
      [-0.08, 0.54],
      [-0.36, 0.46],
      [-0.24, 0.00],
    ],
    0.017,
    0.016,
    3,
  );
  g.add(mesh(pathGeo, gravelMat, false, true));

  // Lakeside water cove tucked gracefully on front-right (+x, +z), clear of elephant's dry bank!
  const lakePts: Array<[number, number]> = [
    [0.20, 0.24],
    [0.52, 0.12],
    [0.66, 0.32],
    [0.50, 0.56],
    [0.18, 0.58],
    [0.08, 0.42],
  ];
  addWaterPool(g, lakePts, 0.015, 0.025, P.waterBed, P.waterSurf, 10);

  // Stratified lakeside boulders & wetland reeds framing the moat
  const lakeRocks: Array<[number, number, number, number, number, number, boolean]> = [
    [0.58, 0.12, 0.105, 0.082, 0.088, 11, true],
    [0.62, 0.34, 0.082, 0.056, 0.075, 22, false],
    [0.44, 0.52, 0.090, 0.055, 0.074, 33, true],
    [0.08, 0.48, 0.068, 0.044, 0.060, 44, false],
    [0.34, 0.10, 0.076, 0.048, 0.064, 55, true],
  ];
  for (const [rx, rz, sx, sy, sz, seed, dark] of lakeRocks) {
    const rk = mesh(makeRockGeo(sx, sy, sz, seed, 1, 0.24, 2), dark ? rockDark : rockMid, true, true);
    rk.position.set(rx, 0.011, rz);
    rk.rotation.y = seed * 0.7;
    g.add(rk);
  }
  addReedTuft(g, 0.50, 0.016, 0.42, 0.11, 71, leafMid, 5);
  addReedTuft(g, 0.16, 0.016, 0.52, 0.095, 79, leafBright, 4);

  // 2. Stepped Malayan Timber & Layered Thatch Entrance Pavilion (back-center, z = -0.26)
  const gate = new THREE.Group();
  gate.position.set(-0.04, 0.015, -0.26);

  const colXs = [-0.34, 0.34];
  const colZs = [-0.085, 0.085];
  for (const cx of colXs) {
    const pl1 = mesh(new THREE.BoxGeometry(0.16, 0.052, 0.28), stoneMat, true, true);
    pl1.position.set(cx, 0.026, 0);
    gate.add(pl1);
    const pl2 = mesh(new THREE.BoxGeometry(0.13, 0.028, 0.24), stdMat(P.sandstone, { roughness: 0.85 }), true, true);
    pl2.position.set(cx, 0.066, 0);
    gate.add(pl2);

    for (const cz of colZs) {
      const col = mesh(new THREE.CylinderGeometry(0.034, 0.042, 0.44, 8), barkDark);
      col.position.set(cx, 0.295, cz);
      gate.add(col);
      const cap = mesh(new THREE.BoxGeometry(0.084, 0.026, 0.084), timber);
      cap.position.set(cx, 0.51, cz);
      gate.add(cap);
    }

    const tie = mesh(new THREE.BoxGeometry(0.052, 0.044, 0.22), timber);
    tie.position.set(cx, 0.465, 0);
    gate.add(tie);
  }

  // Low timber & stone planter balustrade wings extending slightly outside each entrance pier
  for (const side of [-1, 1]) {
    const wall = mesh(new THREE.BoxGeometry(0.12, 0.072, 0.075), stoneMat, true, true);
    wall.position.set(side * 0.47, 0.036, 0.02);
    gate.add(wall);
    const coping = mesh(new THREE.BoxGeometry(0.132, 0.016, 0.088), stdMat(P.sandstone, { roughness: 0.85 }));
    coping.position.set(side * 0.47, 0.078, 0.02);
    gate.add(coping);
  }

  // Main horizontal timber lintels + projecting exposed rafter tails + diagonal knee braces
  for (const bz of [-0.085, 0.085]) {
    const beam = mesh(new THREE.BoxGeometry(0.88, 0.060, 0.054), timber);
    beam.position.set(0, 0.54, bz);
    gate.add(beam);
  }
  for (let i = -4; i <= 4; i++) {
    const rafter = mesh(new THREE.BoxGeometry(0.020, 0.026, 0.40), timberLight);
    rafter.position.set(i * 0.112, 0.576, 0);
    gate.add(rafter);
  }
  for (const sx of [-1, 1]) {
    for (const bz of [-0.085, 0.085]) {
      addStrut(
        gate,
        new THREE.Vector3(sx * 0.33, 0.385, bz),
        new THREE.Vector3(sx * 0.17, 0.52, bz),
        0.017,
        0.015,
        timber,
        5,
      );
    }
  }

  // Carved hardwood welcome sign plaque slung cleanly below front beam
  const signBack = mesh(new THREE.BoxGeometry(0.46, 0.098, 0.030), barkDark);
  signBack.position.set(0, 0.495, 0.132);
  gate.add(signBack);
  const signPlate = mesh(new THREE.BoxGeometry(0.41, 0.068, 0.016), stdMat(P.ivoryTrim, { roughness: 0.65 }));
  signPlate.position.set(0, 0.495, 0.148);
  gate.add(signPlate);
  const signGold = mesh(new THREE.BoxGeometry(0.32, 0.024, 0.010), goldSign);
  signGold.position.set(0, 0.496, 0.158);
  gate.add(signGold);

  // Layered stepped thatched hip-roof builder (authentic multi-band shingle/alang-alang thickness + hip ridges!)
  const addLayeredThatchTier = (
    yBase: number,
    botW: number,
    botD: number,
    topW: number,
    topD: number,
    h: number,
    steps: number,
    mats: [THREE.Material, THREE.Material],
  ) => {
    // Stepped overlapping thatch bands for crisp architectural horizontal shadow lines
    for (let s = 0; s < steps; s++) {
      const f0 = s / steps;
      const f1 = (s + 1) / steps;
      const w0 = THREE.MathUtils.lerp(botW, topW, f0) * 1.03;
      const d0 = THREE.MathUtils.lerp(botD, topD, f0) * 1.03;
      const w1 = THREE.MathUtils.lerp(botW, topW, f1);
      const d1 = THREE.MathUtils.lerp(botD, topD, f1);
      const y0 = yBase + f0 * h;
      const y1 = yBase + f1 * h + 0.008;

      const hw0 = w0 * 0.5;
      const hd0 = d0 * 0.5;
      const hw1 = w1 * 0.5;
      const hd1 = d1 * 0.5;
      const verts = new Float32Array([
        -hw0, y0, hd0,   hw0, y0, hd0,   hw0, y0, -hd0,   -hw0, y0, -hd0,
        -hw1, y1, hd1,   hw1, y1, hd1,   hw1, y1, -hd1,   -hw1, y1, -hd1,
      ]);
      const idx = [
        0, 1, 5,  0, 5, 4,
        1, 2, 6,  1, 6, 5,
        2, 3, 7,  2, 7, 6,
        3, 0, 4,  3, 4, 7,
        4, 5, 6,  4, 6, 7,
        0, 3, 2,  0, 2, 1,
      ];
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      rGeo.setIndex(idx);
      rGeo.computeVertexNormals();
      gate.add(mesh(rGeo, mats[s % 2], true, true));
    }
    // 4 crisp corner hip ridges running down from top corners to eave corners
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addStrut(
          gate,
          new THREE.Vector3(sx * botW * 0.51, yBase + 0.005, sz * botD * 0.51),
          new THREE.Vector3(sx * topW * 0.50, yBase + h + 0.008, sz * topD * 0.50),
          0.011,
          0.010,
          barkDark,
          4,
        );
      }
    }
  };

  // Lower 3-band layered thatched eaves
  addLayeredThatchTier(0.58, 1.08, 0.45, 0.72, 0.24, 0.145, 3, [thatchDark, thatchMid]);

  // Recessed louvered timber clerestory between roof tiers
  const clere = mesh(new THREE.BoxGeometry(0.64, 0.056, 0.20), barkDark);
  clere.position.y = 0.745;
  gate.add(clere);
  for (let i = -3; i <= 3; i++) {
    const mullion = mesh(new THREE.BoxGeometry(0.016, 0.062, 0.215), timberLight);
    mullion.position.set(i * 0.095, 0.745, 0);
    gate.add(mullion);
  }

  // Upper 3-band steep thatched crown + heavy ridge beam + Malay crossed horn finials
  addLayeredThatchTier(0.76, 0.78, 0.30, 0.34, 0.026, 0.195, 3, [thatchMid, thatchLight]);

  const ridge = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.46, 8), barkDark);
  ridge.rotation.z = Math.PI / 2;
  ridge.position.y = 0.962;
  gate.add(ridge);

  for (const side of [-1, 1]) {
    const fin = mesh(new THREE.ConeGeometry(0.018, 0.090, 5), timberLight);
    fin.position.set(side * 0.22, 0.995, 0);
    fin.rotation.z = -side * 0.35;
    gate.add(fin);
  }
  g.add(gate);

  // 3. Lush Tropical Rainforest Backdrop flanking & rising behind the Zoo Pavilion
  const leftTree = makeRainTree({
    height: 0.92,
    spread: 0.34,
    trunkRadius: 0.042,
    seed: 801,
    trunkMat: barkDark,
    leafMats,
    puffs: 7,
    boughs: 3,
    leanX: -0.05,
    leanZ: -0.02,
  });
  leftTree.position.set(-0.54, 0.012, -0.22);
  g.add(leftTree);

  const backMidTree = makeRainTree({
    height: 0.80,
    spread: 0.28,
    trunkRadius: 0.032,
    seed: 811,
    trunkMat: barkDark,
    leafMats: [leafDeep, leafMid, leafBright],
    puffs: 5,
    boughs: 3,
  });
  backMidTree.position.set(-0.24, 0.012, -0.48);
  g.add(backMidTree);

  const rightPalm = makeArtisanPalm(0.82, 0.14, -0.08, 821, timber, [leafDeep, leafMid, leafBright], 7);
  rightPalm.position.set(0.50, 0.012, -0.28);
  g.add(rightPalm);

  addShrub(g, 0.20, 0.012, -0.48, 0.14, 839, [leafDeep, leafMid, leafBright], 3);
  addShrub(g, -0.50, 0.012, 0.02, 0.11, 851, [leafDeep, leafMid], 2);
  addShrub(g, 0.50, 0.012, -0.06, 0.10, 863, [leafMid, leafBright], 2);
  addFernRosette(g, 0.44, 0.016, 0.04, 0.9, 871, leafBright);

  // 4. Overhead Orangutan Climbing Pole & Rope spanning CLEAR OPEN AIR from EVERY viewing angle!
  const poleBot = new THREE.Vector3(0.58, 0.012, 0.04);
  const poleTop = new THREE.Vector3(0.58, 0.72, 0.04);
  addStrut(g, poleBot, poleTop, 0.022, 0.016, barkDark, 6);
  const perch = mesh(new THREE.CylinderGeometry(0.055, 0.046, 0.016, 8), timberLight);
  perch.position.set(0.58, 0.65, 0.04);
  g.add(perch);

  const ropeCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0.30, 0.60, -0.16),
    new THREE.Vector3(0.45, 0.58, -0.05),
    new THREE.Vector3(0.58, 0.70, 0.04),
  );
  g.add(mesh(makeTaperedTubeGeo(ropeCurve, 9, 0.0075, 0.0075, 4, false, false), stdMat(P.thatchLight, { roughness: 0.9 })));

  const orangutan = makeHangingOrangutan();
  const oPos = ropeCurve.getPoint(0.46);
  orangutan.position.copy(oPos);
  orangutan.rotation.y = 0.25;
  g.add(orangutan);

  // 5. Iconic Wildlife Silhouettes:
  // Giraffe in unmistakable 3/4 side profile on front-left
  const giraffe = makeDetailedGiraffe();
  giraffe.position.set(-0.34, 0.015, 0.26);
  giraffe.rotation.y = 1.15;
  giraffe.scale.setScalar(1.04);
  g.add(giraffe);

  // Asian Elephant standing solidly on the dry bank beside the lake, reaching its trunk toward the water!
  const elephant = makeDetailedElephant();
  elephant.position.set(0.11, 0.016, 0.14);
  elephant.rotation.y = 0.55;
  elephant.scale.setScalar(0.96);
  g.add(elephant);

  g.userData = { kind: 'zooGate' };
  return g as Landmark;
}

// ============================================================================
// 3. BIRD PARADISE AVIARY (Dramatic Varied-Height Masts, Scalloped Tensile Cable Net,
//    Braided Rainforest Waterfall Cliff, Boardwalk, Reeds, Flamingo Wetland & Macaws)
// ============================================================================

function makeDetailedFlamingo(scale: number, pose: 'stand' | 'bend'): THREE.Group {
  const g = new THREE.Group();
  const coral = stdMat(P.flamingoCoral, { roughness: 0.68, metalness: 0 });
  const pale = stdMat(P.flamingoPale, { roughness: 0.72, metalness: 0 });
  const beakDark = stdMat(P.charcoal, { roughness: 0.5, metalness: 0 });

  const leg1 = mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.18, 4), coral);
  leg1.position.set(-0.012, 0.09, 0);
  g.add(leg1);

  const leg2Curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.012, 0.175, 0),
    new THREE.Vector3(0.014, 0.105, -0.022),
    new THREE.Vector3(0.012, pose === 'stand' ? 0.075 : 0.0, pose === 'stand' ? 0.015 : 0.008),
  ]);
  g.add(mesh(makeTaperedTubeGeo(leg2Curve, 4, 0.0045, 0.004, 4, false, true), coral));

  const body = mesh(new THREE.SphereGeometry(0.056, 8, 6), coral);
  body.scale.set(0.75, 0.72, 1.38);
  body.position.set(0, 0.195, 0);
  g.add(body);

  const wing = mesh(new THREE.SphereGeometry(0.048, 7, 5), pale);
  wing.scale.set(0.84, 0.58, 1.15);
  wing.position.set(0, 0.205, -0.012);
  g.add(wing);

  const neckPts =
    pose === 'stand'
      ? [
          new THREE.Vector3(0, 0.205, 0.058),
          new THREE.Vector3(0, 0.255, 0.088),
          new THREE.Vector3(0, 0.315, 0.056),
          new THREE.Vector3(0, 0.355, 0.078),
        ]
      : [
          new THREE.Vector3(0, 0.20, 0.055),
          new THREE.Vector3(0, 0.16, 0.105),
          new THREE.Vector3(0, 0.095, 0.118),
          new THREE.Vector3(0, 0.055, 0.095),
        ];
  const neckCurve = new THREE.CatmullRomCurve3(neckPts);
  g.add(mesh(makeTaperedTubeGeo(neckCurve, 7, 0.013, 0.009, 5, false, true), coral));

  const headPos = neckPts[3];
  const head = mesh(new THREE.SphereGeometry(0.020, 6, 5), coral);
  head.position.copy(headPos);
  g.add(head);

  const bill = mesh(new THREE.ConeGeometry(0.010, 0.036, 4), beakDark);
  bill.position.set(headPos.x, headPos.y - 0.016, headPos.z + (pose === 'stand' ? 0.020 : -0.012));
  bill.rotation.x = pose === 'stand' ? 2.45 : -2.6;
  g.add(bill);

  g.scale.setScalar(scale);
  return g;
}

function makePerchedParrot(bodyHex: number, wingHex: number): THREE.Group {
  const p = new THREE.Group();
  const bodyM = stdMat(bodyHex, { roughness: 0.65, metalness: 0 });
  const wingM = stdMat(wingHex, { roughness: 0.65, metalness: 0 });
  const beakM = stdMat(P.charcoal, { roughness: 0.5, metalness: 0 });

  const body = mesh(new THREE.SphereGeometry(0.032, 7, 5), bodyM);
  body.scale.set(0.76, 1.32, 0.90);
  p.add(body);

  // Contrasting folded wing panels
  for (const side of [-1, 1]) {
    const wing = mesh(new THREE.SphereGeometry(0.024, 6, 4), wingM);
    wing.scale.set(0.42, 1.15, 0.78);
    wing.position.set(side * 0.020, -0.005, -0.004);
    p.add(wing);
  }

  const head = mesh(new THREE.SphereGeometry(0.024, 6, 5), bodyM);
  head.position.set(0, 0.042, 0.012);
  p.add(head);

  // Graceful long macaw tail plume
  const tail = mesh(new THREE.ConeGeometry(0.013, 0.145, 4), wingM);
  tail.position.set(0, -0.095, -0.030);
  tail.rotation.x = -0.32;
  p.add(tail);

  const beak = mesh(new THREE.ConeGeometry(0.011, 0.028, 4), beakM);
  beak.position.set(0, 0.040, 0.038);
  beak.rotation.x = 1.9;
  p.add(beak);
  return p;
}

export function buildBirdAviary(): Landmark {
  const g = new THREE.Group();

  const steelMat = stdMat(P.steelLight, { roughness: 0.38, metalness: 0.7 });
  const steelDark = stdMat(P.steelMid, { roughness: 0.42, metalness: 0.68 });
  const netCableMat = stdMat(0xd4dce2, { roughness: 0.38, metalness: 0.65 });
  const kerbMat = stdMat(P.limestone, { roughness: 0.85, metalness: 0 });
  const rockDark = stdMat(P.rockDark, { roughness: 0.88, metalness: 0 });
  const rockMid = stdMat(P.rockMid, { roughness: 0.86, metalness: 0 });
  const woodMat = stdMat(P.woodWarm, { roughness: 0.75, metalness: 0 });
  const plankMat = stdMat(P.woodPlank, { roughness: 0.75, metalness: 0 });
  const barkDark = stdMat(P.barkDark, { roughness: 0.84, metalness: 0 });
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });
  const leafMats = [leafDeep, leafMid, leafBright, leafOlive];

  // 1. Lightweight contoured terrain & smooth 36-segment perimeter architectural kerb
  const rimRx = 0.68;
  const rimRz = 0.60;
  const rimAt = (ang: number, y = 0.044): THREE.Vector3 => {
    const w = 1 + Math.sin(ang * 3 + 0.5) * 0.035;
    return new THREE.Vector3(Math.cos(ang) * rimRx * w, y, Math.sin(ang) * rimRz * w);
  };

  const rimPts: Array<[number, number]> = [];
  for (let i = 0; i < 12; i++) {
    const p = rimAt((i / 12) * Math.PI * 2, 0);
    rimPts.push([p.x, p.z]);
  }
  g.add(mesh(makeLightweightPadGeo(rimPts, 0.014, 0.036, 3), stdMat(P.grassLawn, { roughness: 0.9 }), false, true));

  const ringPts3: THREE.Vector3[] = [];
  for (let i = 0; i < 36; i++) {
    ringPts3.push(rimAt((i / 36) * Math.PI * 2, 0.032));
  }
  const ringCurve = new THREE.CatmullRomCurve3(ringPts3, true);
  g.add(mesh(new THREE.TubeGeometry(ringCurve, 36, 0.015, 5, true), kerbMat, true, true));

  // 2. Five Raked Stainless-Steel Masts with Dramatic Rhythmic Height Hierarchy!
  // (1.04 hero -> 0.84 right cliff -> 0.72 left -> 0.62 front-right -> 0.50 front-low entrance!)
  const mastSpecs: Array<[number, number, number, number, number]> = [
    [-0.20, -0.22, -0.24, -0.27, 1.04], // Tallest hero peak
    [0.32, -0.18, 0.39, -0.22, 0.84],   // Secondary right cliff peak
    [-0.46, 0.14, -0.53, 0.17, 0.72],   // Left shoulder mast
    [0.42, 0.22, 0.48, 0.26, 0.62],     // Front-right mast
    [-0.10, 0.36, -0.12, 0.42, 0.50],   // Low graceful front entrance mast
  ];

  const mastTops: THREE.Vector3[] = [];
  for (const [bx, bz, tx, tz, ty] of mastSpecs) {
    const bot = new THREE.Vector3(bx, 0.014, bz);
    const top = new THREE.Vector3(tx, ty, tz);
    mastTops.push(top);

    const foot = mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.030, 7), kerbMat);
    foot.position.set(bx, 0.029, bz);
    g.add(foot);

    addStrut(g, bot, top, 0.017, 0.009, steelMat, 7);

    const collar = mesh(new THREE.TorusGeometry(0.023, 0.005, 4, 10), steelDark);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(tx, ty - 0.010, tz);
    g.add(collar);
    const finial = mesh(new THREE.ConeGeometry(0.007, 0.048, 5), steelMat);
    finial.position.set(tx, ty + 0.024, tz);
    g.add(finial);
  }

  // External tension guy-wires anchored to perimeter tension blocks
  const guyAngles = [Math.PI * 1.24, -0.40, Math.PI * 0.90, 0.44, Math.PI * 0.54];
  for (let i = 0; i < mastTops.length; i++) {
    const anchor = rimAt(guyAngles[i], 0.02);
    anchor.multiplyScalar(1.07);
    anchor.y = 0.018;
    const block = mesh(new THREE.BoxGeometry(0.038, 0.026, 0.038), kerbMat);
    block.position.copy(anchor);
    g.add(block);
    addStrut(g, mastTops[i], anchor, 0.0038, 0.0038, steelDark, 3, false);
  }

  // Low perimeter steel anchor posts & scalloped catenary eave arch cables (real tensile architecture!)
  const eavePostCount = 9;
  const eaveTops: THREE.Vector3[] = [];
  for (let i = 0; i < eavePostCount; i++) {
    const ang = (i / eavePostCount) * Math.PI * 2 + 0.15;
    const base = rimAt(ang, 0.036);
    const top = rimAt(ang, 0.145);
    eaveTops.push(top);
    addStrut(g, base, top, 0.0065, 0.0055, steelDark, 4, false);
  }
  const addSagCable = (a: THREE.Vector3, b: THREE.Vector3, sag: number, rad: number, segs = 7, mat = netCableMat) => {
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    mid.y -= sag;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    g.add(mesh(makeTaperedTubeGeo(curve, segs, rad, rad, 3, false, false), mat, false, false));
    return curve;
  };
  for (let i = 0; i < eavePostCount; i++) {
    const a = eaveTops[i];
    const b = eaveTops[(i + 1) % eavePostCount];
    // Gently upward-arched catenary scallop along the lower net hem
    addSagCable(a, b, -0.055, 0.005, 6, steelDark);
  }

  // 3. Sweeping Catenary Tensile Net Canopy
  const ridgePairs: Array<[number, number, number]> = [
    [0, 1, 0.15],
    [0, 2, 0.13],
    [1, 3, 0.12],
    [2, 4, 0.10],
    [3, 4, 0.10],
    [0, 4, 0.18],
    [1, 4, 0.15],
  ];
  const ridgeCurves: THREE.QuadraticBezierCurve3[] = [];
  for (const [ia, ib, sag] of ridgePairs) {
    ridgeCurves.push(addSagCable(mastTops[ia], mastTops[ib], sag, 0.0068, 8, steelDark));
  }

  const radialCables: THREE.QuadraticBezierCurve3[] = [];
  const totalRimSpokes = 18;
  for (let i = 0; i < totalRimSpokes; i++) {
    const ang = (i / totalRimSpokes) * Math.PI * 2;
    const rimPt = rimAt(ang, 0.042);
    let bestTop = mastTops[0];
    let bestDist = Infinity;
    for (const top of mastTops) {
      const d = Math.hypot(top.x - rimPt.x, top.z - rimPt.z) - top.y * 0.08;
      if (d < bestDist) {
        bestDist = d;
        bestTop = top;
      }
    }
    const mid = new THREE.Vector3(
      THREE.MathUtils.lerp(bestTop.x, rimPt.x, 0.54),
      THREE.MathUtils.lerp(bestTop.y, rimPt.y, 0.54) + 0.042,
      THREE.MathUtils.lerp(bestTop.z, rimPt.z, 0.54),
    );
    const curve = new THREE.QuadraticBezierCurve3(bestTop, mid, rimPt);
    radialCables.push(curve);
    g.add(mesh(makeTaperedTubeGeo(curve, 6, 0.0035, 0.0035, 3, false, false), netCableMat, false, false));
  }

  // 3 horizontal catenary cross-mesh rings
  for (const u of [0.28, 0.54, 0.78]) {
    const loopPts = radialCables.map((c) => c.getPoint(u));
    const loopCurve = new THREE.CatmullRomCurve3(loopPts, true);
    g.add(mesh(makeTaperedTubeGeo(loopCurve, 34, 0.0029, 0.0029, 3, false, false), netCableMat, false, false));
  }

  // Overhead catenary web filaments
  for (const u of [0.28, 0.52, 0.74]) {
    addSagCable(ridgeCurves[0].getPoint(u), ridgeCurves[5].getPoint(u), 0.04, 0.0028, 5);
    addSagCable(ridgeCurves[1].getPoint(u), ridgeCurves[5].getPoint(u), 0.035, 0.0028, 5);
    addSagCable(ridgeCurves[2].getPoint(u), ridgeCurves[6].getPoint(u), 0.035, 0.0028, 5);
  }

  // 4. INTERIOR HABITAT — Stepped Rainforest Waterfall Cliff, Wetland Lagoon, Reeds, Boardwalk, Flamingos
  const lagoonPts: Array<[number, number]> = [
    [-0.46, 0.02],
    [-0.14, -0.08],
    [0.16, 0.02],
    [0.20, 0.34],
    [-0.12, 0.44],
    [-0.42, 0.30],
  ];
  addWaterPool(g, lagoonPts, 0.016, 0.028, P.waterBed, P.waterSurf, 10);

  // Smooth river stepping stones & wetland reed tufts along pond edge
  for (const [sx, sz, sr] of [[-0.40, 0.24, 0.045], [-0.30, 0.34, 0.038], [0.14, 0.34, 0.042]]) {
    const st = mesh(makeRockGeo(sr, 0.024, sr * 0.85, Math.round(sx * 100 + 500), 0, 0.2), rockMid, false, true);
    st.position.set(sx, 0.015, sz);
    g.add(st);
  }
  addReedTuft(g, -0.38, 0.018, 0.28, 0.11, 201, leafMid, 5);
  addReedTuft(g, -0.14, 0.018, 0.38, 0.10, 211, leafBright, 5);
  addReedTuft(g, 0.15, 0.018, 0.26, 0.095, 223, leafDeep, 4);

  // Terraced stratified limestone cliff (more angular horizontal rock ledges + lush mossy top cap!)
  const cliffRocks: Array<[number, number, number, number, number, number, number, boolean]> = [
    [0.24, 0.013, -0.22, 0.22, 0.21, 0.17, 101, true],
    [0.36, 0.013, -0.06, 0.15, 0.14, 0.14, 113, false],
    [0.12, 0.013, -0.32, 0.16, 0.18, 0.14, 127, false],
    [0.26, 0.17, -0.24, 0.14, 0.15, 0.12, 139, true],
    [0.14, 0.013, -0.10, 0.11, 0.10, 0.09, 149, true],
  ];
  for (const [x, y, z, sx, sy, sz, seed, dark] of cliffRocks) {
    const rk = mesh(makeRockGeo(sx, sy, sz, seed, 1, 0.20, 4), dark ? rockDark : rockMid, true, true);
    rk.position.set(x, y, z);
    rk.rotation.y = seed * 0.4;
    g.add(rk);
  }

  // Natural braided two-tier rainforest waterfall (two delicate water ribbons + aerated white foam crests)
  const foamMat = stdMat(P.foam, { roughness: 0.28, metalness: 0 });
  const cascadeMat = stdMat(0xaadfee, { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.85 });

  // Main upper stream & parallel slender side trickle
  const wfUpper1 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.24, 0.30, -0.18),
    new THREE.Vector3(0.20, 0.22, -0.13),
    new THREE.Vector3(0.16, 0.15, -0.09),
  ]);
  g.add(mesh(makeTaperedTubeGeo(wfUpper1, 5, 0.013, 0.018, 5, true, true), foamMat));

  const wfUpper2 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.19, 0.28, -0.20),
    new THREE.Vector3(0.15, 0.21, -0.15),
    new THREE.Vector3(0.12, 0.14, -0.10),
  ]);
  g.add(mesh(makeTaperedTubeGeo(wfUpper2, 5, 0.009, 0.014, 4, true, true), cascadeMat, false, false));

  // Ledge pool mist puff
  const midSplash = mesh(makeOrganicPuffGeo(0.030, 401, 1.3, 0.42, 1.0, 0.18, 0, 0.4), foamMat, false, false);
  midSplash.position.set(0.15, 0.150, -0.085);
  g.add(midSplash);

  // Braided lower curtain dropping gracefully into the lagoon
  for (const offset of [-0.018, 0.018]) {
    const wfLow = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.15 + offset, 0.150, -0.08),
      new THREE.Vector3(0.11 + offset * 1.1, 0.09, -0.02),
      new THREE.Vector3(0.07 + offset * 1.3, 0.026, 0.035),
    ]);
    g.add(mesh(makeTaperedTubeGeo(wfLow, 5, 0.012, 0.022, 4, true, false), offset < 0 ? foamMat : cascadeMat, false, false));
  }

  const splash = mesh(makeOrganicPuffGeo(0.052, 409, 1.35, 0.28, 1.15, 0.18, 1, 0.5), foamMat, false, false);
  splash.position.set(0.07, 0.028, 0.042);
  g.add(splash);

  // Curved timber walk-in boardwalk with slim handrail
  const walkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.02, 0.052, 0.44),
    new THREE.Vector3(0.18, 0.056, 0.30),
    new THREE.Vector3(0.32, 0.062, 0.12),
    new THREE.Vector3(0.36, 0.068, -0.02),
  ]);
  const plankCount = 13;
  const railPts: THREE.Vector3[] = [];
  for (let i = 0; i < plankCount; i++) {
    const u = i / (plankCount - 1);
    const p = walkCurve.getPoint(u);
    const tan = walkCurve.getTangent(u).normalize();
    const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
    const pl = mesh(new THREE.BoxGeometry(0.095, 0.012, 0.034), plankMat, true, true);
    pl.position.copy(p);
    pl.rotation.y = Math.atan2(tan.x, tan.z);
    g.add(pl);
    if (i % 4 === 0) {
      const stilt = mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.052, 4), woodMat);
      stilt.position.set(p.x, p.y - 0.026, p.z);
      g.add(stilt);
      const rPostPos = p.clone().addScaledVector(right, 0.044);
      const rPost = mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.062, 4), woodMat);
      rPost.position.set(rPostPos.x, p.y + 0.032, rPostPos.z);
      g.add(rPost);
      railPts.push(new THREE.Vector3(rPostPos.x, p.y + 0.060, rPostPos.z));
    }
  }
  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(railPts), 10, 0.0055, 0.0055, 4, true, true), woodMat, false, false));

  // Lush rainforest trees & mossy cliff crest foliage inside the aviary
  const aviaryTree1 = makeRainTree({
    height: 0.64,
    spread: 0.27,
    trunkRadius: 0.030,
    seed: 911,
    trunkMat: barkDark,
    leafMats,
    puffs: 6,
    boughs: 3,
    leanX: -0.04,
  });
  aviaryTree1.position.set(-0.22, 0.014, -0.26);
  g.add(aviaryTree1);

  const aviaryPalm = makeArtisanPalm(0.58, -0.08, 0.05, 929, woodMat, [leafMid, leafBright, leafOlive], 6);
  aviaryPalm.position.set(0.02, 0.014, -0.34);
  g.add(aviaryPalm);

  addShrub(g, 0.26, 0.26, -0.24, 0.11, 941, [leafMid, leafBright, leafOlive], 3);
  addShrub(g, 0.35, 0.13, -0.05, 0.08, 947, [leafDeep, leafMid], 2);
  addShrub(g, -0.40, 0.014, -0.14, 0.11, 953, [leafDeep, leafMid, leafBright], 2);
  addFernRosette(g, 0.24, 0.30, -0.19, 0.85, 961, leafOlive);

  // Flock of 3 graceful coral-pink Flamingos in the wetland lagoon
  const flam1 = makeDetailedFlamingo(1.06, 'stand');
  flam1.position.set(-0.20, 0.020, 0.20);
  flam1.rotation.y = 0.55;
  g.add(flam1);

  const flam2 = makeDetailedFlamingo(0.92, 'bend');
  flam2.position.set(-0.11, 0.020, 0.30);
  flam2.rotation.y = -0.85;
  g.add(flam2);

  const flam3 = makeDetailedFlamingo(0.86, 'stand');
  flam3.position.set(-0.32, 0.020, 0.10);
  flam3.rotation.y = 1.15;
  g.add(flam3);

  // Two vivid long-tailed macaws perched in the canopy
  const p1 = makePerchedParrot(P.parrotRed, P.parrotGold);
  p1.position.set(-0.08, 0.42, -0.18);
  p1.rotation.y = 0.35;
  g.add(p1);

  const p2 = makePerchedParrot(P.parrotBlue, P.parrotGold);
  p2.position.set(0.18, 0.36, -0.16);
  p2.rotation.y = -0.55;
  g.add(p2);

  g.userData = { kind: 'birdAviary' };
  return g as Landmark;
}

// ============================================================================
// 4. NIGHT SAFARI (Layered Twilight Rainforest, Unobstructed Open-Sided Tram,
//    Luminous Trail Lanterns + Twin-Torch Timber Portal, Prowling Malayan Tiger)
// ============================================================================

function makeDetailedSafariTram(): THREE.Group {
  const tram = new THREE.Group();
  const bodyGreen = stdMat(P.tramGreen, { roughness: 0.62, metalness: 0.06 });
  const trimWood = stdMat(P.woodWarm, { roughness: 0.74, metalness: 0 });
  const roofKhaki = stdMat(P.tramRoof, { roughness: 0.74, metalness: 0 });
  const iron = stdMat(P.ironDark, { roughness: 0.42, metalness: 0.65 });
  const tireMat = stdMat(P.charcoal, { roughness: 0.85, metalness: 0 });
  const winGlass = stdMat(P.windowDark, { roughness: 0.12, metalness: 0.10 });
  const lampGlow = glowMat(P.lanternCore, P.lanternEmissive, 1.45);

  const chassis = mesh(new THREE.BoxGeometry(0.20, 0.030, 0.46), iron);
  chassis.position.set(0, 0.042, 0);
  tram.add(chassis);

  const wheelGeo = new THREE.CylinderGeometry(0.031, 0.031, 0.024, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [[-0.098, 0.15], [0.098, 0.15], [-0.098, -0.15], [0.098, -0.15]]) {
    const w = mesh(wheelGeo, tireMat);
    w.position.set(wx, 0.031, wz);
    tram.add(w);
  }

  const frontCowling = mesh(new THREE.BoxGeometry(0.208, 0.092, 0.12), bodyGreen);
  frontCowling.position.set(0, 0.095, 0.175);
  tram.add(frontCowling);

  const bonnet = mesh(new THREE.BoxGeometry(0.194, 0.036, 0.072), bodyGreen);
  bonnet.position.set(0, 0.142, 0.205);
  bonnet.rotation.x = 0.22;
  tram.add(bonnet);

  const windscreen = mesh(new THREE.BoxGeometry(0.178, 0.074, 0.012), winGlass);
  windscreen.position.set(0, 0.182, 0.155);
  windscreen.rotation.x = -0.18;
  tram.add(windscreen);

  for (const side of [-1, 1]) {
    const skirt = mesh(new THREE.BoxGeometry(0.018, 0.054, 0.33), bodyGreen);
    skirt.position.set(side * 0.095, 0.082, -0.04);
    tram.add(skirt);
    const rail = mesh(new THREE.BoxGeometry(0.024, 0.014, 0.34), trimWood);
    rail.position.set(side * 0.095, 0.112, -0.04);
    tram.add(rail);
  }

  const rear = mesh(new THREE.BoxGeometry(0.208, 0.092, 0.026), bodyGreen);
  rear.position.set(0, 0.095, -0.215);
  tram.add(rear);

  for (const bz of [0.055, -0.05, -0.15]) {
    const seat = mesh(new THREE.BoxGeometry(0.17, 0.016, 0.046), trimWood);
    seat.position.set(0, 0.086, bz);
    tram.add(seat);
    const back = mesh(new THREE.BoxGeometry(0.17, 0.044, 0.014), trimWood);
    back.position.set(0, 0.11, bz - 0.022);
    back.rotation.x = -0.15;
    tram.add(back);
  }

  const postGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.13, 5);
  for (const side of [-1, 1]) {
    for (const pz of [0.15, 0.035, -0.085, -0.205]) {
      const p = mesh(postGeo, iron);
      p.position.set(side * 0.094, 0.172, pz);
      tram.add(p);
    }
  }

  const roofMain = mesh(new THREE.BoxGeometry(0.228, 0.016, 0.47), roofKhaki);
  roofMain.position.set(0, 0.240, -0.01);
  tram.add(roofMain);

  const roofCrown = mesh(new THREE.BoxGeometry(0.175, 0.014, 0.43), roofKhaki);
  roofCrown.position.set(0, 0.252, -0.01);
  tram.add(roofCrown);

  for (const rz of [0.14, 0.02, -0.10, -0.20]) {
    const rib = mesh(new THREE.BoxGeometry(0.232, 0.008, 0.014), bodyGreen);
    rib.position.set(0, 0.250, rz);
    tram.add(rib);
  }
  const destSign = mesh(new THREE.BoxGeometry(0.11, 0.020, 0.012), lampGlow, false, false);
  destSign.position.set(0, 0.232, 0.228);
  tram.add(destSign);

  const valance = mesh(new THREE.BoxGeometry(0.234, 0.012, 0.476), bodyGreen);
  valance.position.set(0, 0.232, -0.01);
  tram.add(valance);

  const bumper = mesh(new THREE.BoxGeometry(0.214, 0.015, 0.022), iron);
  bumper.position.set(0, 0.054, 0.242);
  tram.add(bumper);

  for (const hx of [-0.064, 0.064]) {
    const bezel = mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.014, 7), iron);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(hx, 0.094, 0.236);
    tram.add(bezel);
    const bulb = mesh(new THREE.SphereGeometry(0.016, 6, 4), lampGlow, false, false);
    bulb.position.set(hx, 0.094, 0.243);
    tram.add(bulb);
  }

  return tram;
}

/** Detailed timber trail lantern post with prominent jewel-like glowing amber glass housing. */
function makeTrailLantern(height: number): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(P.barkDark, { roughness: 0.8, metalness: 0 });
  const iron = stdMat(P.ironDark, { roughness: 0.42, metalness: 0.65 });
  const stone = stdMat(P.rockMid, { roughness: 0.85, metalness: 0 });
  const glow = glowMat(P.lanternCore, P.lanternEmissive, 1.55);

  const plinth = mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.028, 6), stone);
  plinth.position.y = 0.014;
  g.add(plinth);

  const post = mesh(new THREE.CylinderGeometry(0.010, 0.014, height, 6), wood);
  post.position.y = 0.026 + height * 0.5;
  g.add(post);

  const ly = 0.026 + height;
  const basePlate = mesh(new THREE.CylinderGeometry(0.032, 0.018, 0.014, 6), iron);
  basePlate.position.y = ly + 0.007;
  g.add(basePlate);

  // Tall glowing amber lantern core clearly visible even from high isometric camera angle!
  const flame = mesh(new THREE.CylinderGeometry(0.028, 0.024, 0.078, 8), glow, false, false);
  flame.position.y = ly + 0.052;
  g.add(flame);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const bar = mesh(new THREE.CylinderGeometry(0.0024, 0.0024, 0.080, 4), iron);
    bar.position.set(Math.cos(a) * 0.030, ly + 0.052, Math.sin(a) * 0.030);
    g.add(bar);
  }

  // Sleek slim lantern cap set slightly higher so glowing amber glass gleams all around
  const cap = mesh(new THREE.ConeGeometry(0.046, 0.032, 6), iron);
  cap.position.y = ly + 0.106;
  g.add(cap);

  return g;
}

function makeDetailedTiger(): THREE.Group {
  const g = new THREE.Group();
  const coat = stdMat(P.tigerAmber, { roughness: 0.78, metalness: 0 });
  const stripe = stdMat(P.charcoal, { roughness: 0.82, metalness: 0 });
  const cream = stdMat(P.tigerCream, { roughness: 0.80, metalness: 0 });

  const legs: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(-0.042, 0.145, 0.075), new THREE.Vector3(-0.044, 0.075, 0.105), new THREE.Vector3(-0.042, 0.012, 0.118)],
    [new THREE.Vector3(0.042, 0.145, 0.068), new THREE.Vector3(0.044, 0.075, 0.058), new THREE.Vector3(0.042, 0.012, 0.066)],
    [new THREE.Vector3(-0.040, 0.142, -0.078), new THREE.Vector3(-0.044, 0.078, -0.108), new THREE.Vector3(-0.040, 0.012, -0.088)],
    [new THREE.Vector3(0.040, 0.142, -0.078), new THREE.Vector3(0.044, 0.078, -0.082), new THREE.Vector3(0.040, 0.012, -0.062)],
  ];
  for (const [p0, p1, p2] of legs) {
    const c = new THREE.CatmullRomCurve3([p0, p1, p2]);
    g.add(mesh(makeTaperedTubeGeo(c, 5, 0.022, 0.013, 6, false, true), coat));
    const paw = mesh(new THREE.SphereGeometry(0.015, 5, 4), cream);
    paw.scale.set(1.0, 0.62, 1.3);
    paw.position.copy(p2);
    g.add(paw);
  }

  const spineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.152, -0.11),
    new THREE.Vector3(0, 0.148, -0.01),
    new THREE.Vector3(0, 0.165, 0.095),
  ]);
  const torsoGeo = makeTaperedTubeGeo(spineCurve, 7, 0.045, 0.055, 8, true, true, (t) => {
    return t < 0.45 ? THREE.MathUtils.lerp(0.047, 0.043, t / 0.45) : THREE.MathUtils.lerp(0.043, 0.056, (t - 0.45) / 0.55);
  });
  g.add(mesh(torsoGeo, coat));

  const chest = mesh(new THREE.SphereGeometry(0.042, 6, 5), cream);
  chest.scale.set(0.80, 0.76, 1.50);
  chest.position.set(0, 0.130, 0.045);
  g.add(chest);

  const stripeZs = [-0.076, -0.034, 0.008, 0.050, 0.088];
  for (let i = 0; i < stripeZs.length; i++) {
    const sz = stripeZs[i];
    const rad = i >= 3 ? 0.053 : 0.046;
    const band = mesh(new THREE.TorusGeometry(rad, 0.0055, 4, 10, Math.PI * 1.2), stripe);
    band.position.set(0, 0.156, sz);
    band.rotation.z = -Math.PI * 0.1;
    g.add(band);
  }

  const head = new THREE.Group();
  head.position.set(0, 0.180, 0.155);
  head.rotation.x = 0.08;
  const skull = mesh(new THREE.SphereGeometry(0.045, 8, 6), coat);
  skull.scale.set(1.02, 0.90, 1.06);
  head.add(skull);

  const ruff = mesh(new THREE.SphereGeometry(0.036, 7, 5), cream);
  ruff.scale.set(1.12, 0.62, 0.65);
  ruff.position.set(0, -0.014, 0.004);
  head.add(ruff);

  const muzzle = mesh(new THREE.SphereGeometry(0.022, 6, 5), cream);
  muzzle.scale.set(0.95, 0.78, 1.15);
  muzzle.position.set(0, -0.012, 0.042);
  head.add(muzzle);

  const nose = mesh(new THREE.SphereGeometry(0.009, 5, 4), stripe);
  nose.position.set(0, -0.004, 0.064);
  head.add(nose);

  const browStripe = mesh(new THREE.BoxGeometry(0.046, 0.007, 0.010), stripe);
  browStripe.position.set(0, 0.026, 0.032);
  head.add(browStripe);

  for (const side of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.014, 5, 4), coat);
    ear.scale.set(0.9, 1.0, 0.55);
    ear.position.set(side * 0.034, 0.034, -0.010);
    head.add(ear);
    const earBack = mesh(new THREE.SphereGeometry(0.010, 4, 4), stripe);
    earBack.position.set(side * 0.035, 0.036, -0.016);
    head.add(earBack);
  }
  g.add(head);

  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.152, -0.11),
    new THREE.Vector3(0.015, 0.132, -0.175),
    new THREE.Vector3(0.045, 0.162, -0.222),
    new THREE.Vector3(0.062, 0.212, -0.235),
  ]);
  g.add(mesh(makeTaperedTubeGeo(tailCurve, 7, 0.011, 0.0075, 5, false, true), coat));
  for (const u of [0.45, 0.72, 0.94]) {
    const tp = tailCurve.getPoint(u);
    const ring = mesh(new THREE.SphereGeometry(0.010, 4, 4), stripe);
    ring.position.copy(tp);
    g.add(ring);
  }

  return g;
}

export function buildNightSafari(): Landmark {
  const g = new THREE.Group();

  const floorMat = stdMat(P.nightFloor, { roughness: 0.92, metalness: 0 });
  const pathMat = stdMat(P.nightPath, { roughness: 0.88, metalness: 0 });
  const barkDark = stdMat(P.barkDark, { roughness: 0.84, metalness: 0 });
  const leaf1 = stdMat(P.leafDarkNight, { roughness: 0.9, metalness: 0 });
  const leaf2 = stdMat(P.leafMidNight, { roughness: 0.9, metalness: 0 });
  const leaf3 = stdMat(P.leafSoftNight, { roughness: 0.9, metalness: 0 });
  const leafNightMats = [leaf1, leaf2, leaf3];
  const rockDark = stdMat(P.rockDark, { roughness: 0.88, metalness: 0 });
  const rockMid = stdMat(P.rockMid, { roughness: 0.86, metalness: 0 });
  const timber = stdMat(P.woodWarm, { roughness: 0.76, metalness: 0 });
  const flameGlow = glowMat(P.lanternCore, P.lanternEmissive, 1.55);

  // 1. Softly blended mossy twilight forest floor + curving compacted gravel tram trail
  const floorGeo = makeLightweightPadGeo(
    [
      [-0.64, -0.28],
      [-0.24, -0.58],
      [0.34, -0.54],
      [0.62, -0.18],
      [0.62, 0.34],
      [0.18, 0.58],
      [-0.38, 0.54],
      [-0.64, 0.16],
    ],
    0.012,
    0.055,
    3,
  );
  g.add(mesh(floorGeo, floorMat, false, true));

  const roadGeo = makeLightweightPadGeo(
    [
      [-0.56, 0.28],
      [-0.16, 0.42],
      [0.16, 0.12],
      [0.32, -0.26],
      [0.12, -0.44],
      [-0.12, -0.08],
      [-0.38, 0.08],
    ],
    0.017,
    0.018,
    3,
  );
  g.add(mesh(roadGeo, pathMat, false, true));

  // 2. Staggered, Multi-Tiered Twilight Rainforest Canopy (natural depth & height hierarchy!)
  const treeBackL = makeRainTree({
    height: 0.98,
    spread: 0.36,
    trunkRadius: 0.044,
    seed: 1201,
    trunkMat: barkDark,
    leafMats: leafNightMats,
    puffs: 7,
    boughs: 3,
    buttresses: 3,
    leanX: -0.05,
  });
  treeBackL.position.set(-0.42, 0.012, -0.26);
  g.add(treeBackL);

  const treeBackC = makeRainTree({
    height: 0.72,
    spread: 0.27,
    trunkRadius: 0.032,
    seed: 1217,
    trunkMat: barkDark,
    leafMats: [leaf2, leaf3, leaf1],
    puffs: 5,
    boughs: 3,
  });
  treeBackC.position.set(-0.04, 0.012, -0.48);
  g.add(treeBackC);

  const treeBackR = makeRainTree({
    height: 0.86,
    spread: 0.31,
    trunkRadius: 0.038,
    seed: 1231,
    trunkMat: barkDark,
    leafMats: leafNightMats,
    puffs: 6,
    boughs: 3,
    leanX: 0.06,
  });
  treeBackR.position.set(0.42, 0.012, -0.32);
  g.add(treeBackR);

  const nightPalmL = makeArtisanPalm(0.66, -0.14, -0.04, 1249, barkDark, [leaf2, leaf3], 6);
  nightPalmL.position.set(-0.52, 0.012, 0.06);
  g.add(nightPalmL);

  const nightPalmR = makeArtisanPalm(0.54, 0.14, 0.06, 1253, barkDark, [leaf1, leaf2], 5);
  nightPalmR.position.set(0.50, 0.012, -0.06);
  g.add(nightPalmR);

  // Lush understory shrubs & mossy ferns softening forest floor edges
  addShrub(g, -0.24, 0.012, -0.32, 0.14, 1259, leafNightMats, 3);
  addShrub(g, 0.28, 0.012, -0.36, 0.13, 1265, [leaf1, leaf2], 2);
  addShrub(g, 0.48, 0.012, 0.08, 0.10, 1277, leafNightMats, 2);
  addShrub(g, -0.48, 0.012, 0.34, 0.09, 1281, [leaf1, leaf2], 2);
  addFernRosette(g, 0.18, 0.015, 0.44, 0.95, 1283, leaf3);
  addFernRosette(g, -0.36, 0.015, 0.44, 0.88, 1291, leaf2);
  addFernRosette(g, 0.50, 0.015, 0.28, 0.85, 1297, leaf3);

  // 3. Signature Night Safari Rustic Twin-Torch Timber Portal + 4 Unobstructed Luminous Trail Lanterns
  const portal = new THREE.Group();
  portal.position.set(0.08, 0.015, -0.15);
  portal.rotation.y = 0.58;
  for (const sx of [-0.18, 0.18]) {
    const post = mesh(new THREE.CylinderGeometry(0.020, 0.026, 0.36, 7), barkDark);
    post.position.set(sx, 0.18, 0);
    portal.add(post);
    const bowl = mesh(new THREE.CylinderGeometry(0.048, 0.024, 0.032, 8), stdMat(P.ironDark, { roughness: 0.45, metalness: 0.65 }));
    bowl.position.set(sx, 0.37, 0);
    portal.add(bowl);
    const flame = mesh(new THREE.ConeGeometry(0.032, 0.095, 6), flameGlow, false, false);
    flame.position.set(sx, 0.43, 0);
    portal.add(flame);
  }
  const crossLog = mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.44, 6), timber);
  crossLog.rotation.z = Math.PI / 2;
  crossLog.position.set(0, 0.31, 0);
  portal.add(crossLog);
  // Small carved golden timber trail sign hanging from crossbar
  const pSign = mesh(new THREE.BoxGeometry(0.22, 0.044, 0.016), barkDark);
  pSign.position.set(0, 0.275, 0.010);
  portal.add(pSign);
  const pGold = mesh(new THREE.BoxGeometry(0.17, 0.018, 0.010), stdMat(P.brassGold, { roughness: 0.45, metalness: 0.5 }));
  pGold.position.set(0, 0.275, 0.018);
  portal.add(pGold);
  g.add(portal);

  // 4 warm glowing trail lanterns cleanly flanking the road WITHOUT blocking the tram's front!
  const lanternCoords: Array<[number, number, number]> = [
    [-0.48, 0.24, 0.26],
    [0.13, 0.48, 0.25],
    [-0.22, -0.10, 0.28],
    [0.44, -0.12, 0.27],
  ];
  for (const [lx, lz, lh] of lanternCoords) {
    const l = makeTrailLantern(lh);
    l.position.set(lx, 0.012, lz);
    g.add(l);
  }

  // Rustic timber habitat rail bordering the tiger rock
  for (let i = 0; i < 3; i++) {
    const px = 0.14 + i * 0.15;
    const pz = 0.04 + i * 0.12;
    const post = mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.095, 5), timber);
    post.position.set(px, 0.060, pz);
    g.add(post);
  }
  addStrut(g, new THREE.Vector3(0.14, 0.090, 0.04), new THREE.Vector3(0.44, 0.090, 0.28), 0.0085, 0.0085, timber, 5);

  // 4. Open-Sided Night Safari Tram cruising unobstructed in front-left 3/4 view!
  const tram = makeDetailedSafariTram();
  tram.position.set(-0.22, 0.017, 0.18);
  tram.rotation.y = 0.72;
  g.add(tram);

  // 5. Layered Granite Rock Outcrop & Prowling Malayan Tiger (front-right)
  const rMain = mesh(makeRockGeo(0.22, 0.12, 0.19, 1301, 1, 0.20, 2), rockDark, true, true);
  rMain.position.set(0.32, 0.011, 0.22);
  rMain.rotation.y = 0.35;
  g.add(rMain);

  const rSide = mesh(makeRockGeo(0.13, 0.082, 0.12, 1319, 1, 0.24), rockMid, true, true);
  rSide.position.set(0.46, 0.011, 0.10);
  rSide.rotation.y = 1.4;
  g.add(rSide);

  const rStep = mesh(makeRockGeo(0.11, 0.052, 0.10, 1327, 0, 0.22), rockMid, true, true);
  rStep.position.set(0.18, 0.011, 0.34);
  g.add(rStep);

  const tiger = makeDetailedTiger();
  tiger.position.set(0.30, 0.112, 0.22);
  tiger.rotation.y = -0.78;
  tiger.scale.setScalar(1.12);
  g.add(tiger);

  g.userData = { kind: 'nightSafari' };
  return g as Landmark;
}

// ============================================================================
// 5. RIVER WONDERS (Winding S-Curved River, Tapered Canopied River Boat,
//    Timber Jetty, Lush Segmented Bamboo Forest & Sculpted Giant Panda)
// ============================================================================

/** Lightweight 3-segment curved narrow bamboo leaf blade (~12 tris vs 40 for palm fronds!). */
function makeBambooLeafGeo(length: number, width: number): THREE.BufferGeometry {
  const segs = 3;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * length;
    const y = Math.sin(t * Math.PI * 0.78) * length * 0.16 - t * t * length * 0.28;
    const w = width * 0.5 * Math.sin(Math.max(0.05, t) * Math.PI * 0.92);
    positions.push(-w, y, z, w, y, z);
  }
  const base = (segs + 1) * 2;
  for (let i = 0; i <= segs; i++) {
    positions.push(positions[i * 4], positions[i * 4 + 1] - 0.002, positions[i * 4 + 2]);
    positions.push(positions[i * 4 + 3], positions[i * 4 + 4] - 0.002, positions[i * 4 + 5]);
  }
  for (let i = 0; i < segs; i++) {
    const r0 = i * 2;
    const r1 = (i + 1) * 2;
    // Top (+Y)
    indices.push(r0, r1, r1 + 1, r0, r1 + 1, r0 + 1);
    // Underside (-Y)
    const b0 = base + r0;
    const b1 = base + r1;
    indices.push(b0, b1 + 1, b1, b0, b0 + 1, b1 + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeDetailedRiverBoat(): THREE.Group {
  const boat = new THREE.Group();
  const hullWood = stdMat(P.boatHull, { roughness: 0.68, metalness: 0 });
  const gunwale = stdMat(P.barkDark, { roughness: 0.72, metalness: 0 });
  const stripeMat = stdMat(P.boatStripe, { roughness: 0.58, metalness: 0 });
  const deckWood = stdMat(P.woodPlank, { roughness: 0.75, metalness: 0 });
  const canopyMat = stdMat(P.boatCanopy, { roughness: 0.72, metalness: 0 });
  const steel = stdMat(P.steelLight, { roughness: 0.38, metalness: 0.7 });
  const glassWin = stdMat(P.windowDark, { roughness: 0.12, metalness: 0.1 });

  const makeHullShape = (scaleW: number, scaleL: number): THREE.Shape => {
    const s = new THREE.Shape();
    s.moveTo(-0.20 * scaleL, -0.072 * scaleW);
    s.lineTo(0.06 * scaleL, -0.088 * scaleW);
    s.quadraticCurveTo(0.18 * scaleL, -0.068 * scaleW, 0.24 * scaleL, 0);
    s.quadraticCurveTo(0.18 * scaleL, 0.068 * scaleW, 0.06 * scaleL, 0.088 * scaleW);
    s.lineTo(-0.20 * scaleL, 0.072 * scaleW);
    s.closePath();
    return s;
  };

  const lowerGeo = new THREE.ExtrudeGeometry(makeHullShape(0.92, 0.96), {
    depth: 0.036,
    curveSegments: 8,
    bevelEnabled: false,
  });
  lowerGeo.rotateX(-Math.PI / 2);
  boat.add(mesh(lowerGeo, gunwale, true, true));

  const mainGeo = new THREE.ExtrudeGeometry(makeHullShape(1.0, 1.0), {
    depth: 0.042,
    curveSegments: 8,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 1,
  });
  mainGeo.rotateX(-Math.PI / 2);
  mainGeo.translate(0, 0.028, 0);
  boat.add(mesh(mainGeo, hullWood, true, true));

  const stripeGeo = new THREE.ExtrudeGeometry(makeHullShape(1.03, 1.01), {
    depth: 0.015,
    curveSegments: 8,
    bevelEnabled: false,
  });
  stripeGeo.rotateX(-Math.PI / 2);
  stripeGeo.translate(0, 0.052, 0);
  boat.add(mesh(stripeGeo, stripeMat, false, false));

  const deckGeo = new THREE.ExtrudeGeometry(makeHullShape(0.84, 0.88), {
    depth: 0.010,
    curveSegments: 7,
    bevelEnabled: false,
  });
  deckGeo.rotateX(-Math.PI / 2);
  deckGeo.translate(0, 0.068, 0);
  boat.add(mesh(deckGeo, deckWood, false, true));

  for (const bx of [-0.125, -0.04, 0.045]) {
    const bench = mesh(new THREE.BoxGeometry(0.036, 0.018, 0.132), deckWood);
    bench.position.set(bx, 0.092, 0);
    boat.add(bench);
    const back = mesh(new THREE.BoxGeometry(0.012, 0.034, 0.132), gunwale);
    back.position.set(bx - 0.018, 0.112, 0);
    boat.add(back);
  }

  const helm = mesh(new THREE.BoxGeometry(0.038, 0.046, 0.075), gunwale);
  helm.position.set(0.115, 0.098, 0);
  boat.add(helm);

  const wScreen = mesh(new THREE.BoxGeometry(0.010, 0.044, 0.112), glassWin);
  wScreen.position.set(0.135, 0.135, 0);
  wScreen.rotation.z = 0.25;
  boat.add(wScreen);

  // Small bow mooring bollard, wooden bow cleat & helm wheel
  const bollard = mesh(new THREE.CylinderGeometry(0.008, 0.010, 0.022, 6), steel);
  bollard.position.set(0.195, 0.082, 0);
  boat.add(bollard);

  const helmWheel = mesh(new THREE.TorusGeometry(0.016, 0.003, 4, 10), gunwale);
  helmWheel.rotation.y = Math.PI / 2;
  helmWheel.position.set(0.095, 0.122, 0);
  boat.add(helmWheel);

  // Small coral-red lifebuoy mounted neatly on starboard side rail
  const buoy = mesh(new THREE.TorusGeometry(0.016, 0.0055, 5, 10), stripeMat);
  buoy.position.set(-0.08, 0.095, 0.078);
  boat.add(buoy);

  for (const sx of [-0.155, -0.025, 0.105]) {
    for (const sz of [-0.068, 0.068]) {
      const st = mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.122, 5), steel);
      st.position.set(sx, 0.134, sz);
      boat.add(st);
    }
  }

  const roofCurveShape = new THREE.Shape();
  roofCurveShape.moveTo(-0.088, 0);
  roofCurveShape.quadraticCurveTo(0, 0.024, 0.088, 0);
  roofCurveShape.lineTo(0.088, 0.012);
  roofCurveShape.quadraticCurveTo(0, 0.036, -0.088, 0.012);
  roofCurveShape.closePath();

  const canopyGeo = new THREE.ExtrudeGeometry(roofCurveShape, {
    depth: 0.31,
    curveSegments: 7,
    bevelEnabled: false,
  });
  canopyGeo.rotateY(Math.PI / 2);
  canopyGeo.translate(-0.18, 0.188, 0);
  boat.add(mesh(canopyGeo, canopyMat, true, true));

  // Transverse awning ribs & terracotta valance trim
  for (const rx of [-0.16, -0.025, 0.11]) {
    const rib = mesh(new THREE.BoxGeometry(0.010, 0.008, 0.178), gunwale);
    rib.position.set(rx, 0.214, 0);
    boat.add(rib);
  }
  for (const sz of [-0.088, 0.088]) {
    const trim = mesh(new THREE.BoxGeometry(0.314, 0.012, 0.006), stripeMat);
    trim.position.set(-0.025, 0.188, sz);
    boat.add(trim);
  }

  return boat;
}

function makeDetailedPanda(): THREE.Group {
  const panda = new THREE.Group();
  const white = stdMat(P.pandaWhite, { roughness: 0.84, metalness: 0 });
  const black = stdMat(P.charcoal, { roughness: 0.86, metalness: 0 });
  const bamMat = stdMat(P.bambooLight, { roughness: 0.82, metalness: 0 });
  const leafMat = stdMat(P.bambooMid, { roughness: 0.9, metalness: 0 });

  const belly = mesh(new THREE.SphereGeometry(0.145, 11, 8), white);
  belly.scale.set(1.04, 1.06, 0.98);
  belly.position.set(0, 0.145, 0);
  panda.add(belly);

  const saddle = mesh(new THREE.CylinderGeometry(0.118, 0.138, 0.088, 11), black);
  saddle.scale.set(1.06, 1, 0.96);
  saddle.position.set(0, 0.232, 0.002);
  panda.add(saddle);

  for (const side of [-1, 1]) {
    const leg = mesh(new THREE.SphereGeometry(0.058, 8, 6), black);
    leg.scale.set(0.92, 0.82, 1.45);
    leg.position.set(side * 0.098, 0.056, 0.118);
    leg.rotation.y = side * 0.28;
    panda.add(leg);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.118, 0.245, 0.01),
      new THREE.Vector3(side * 0.132, 0.195, 0.088),
      new THREE.Vector3(side * 0.068, 0.185, 0.148),
    ]);
    panda.add(mesh(makeTaperedTubeGeo(armCurve, 5, 0.042, 0.032, 6, true, true), black));
  }

  const head = new THREE.Group();
  head.position.set(0, 0.355, 0.022);
  head.rotation.x = 0.06;

  const skull = mesh(new THREE.SphereGeometry(0.112, 11, 8), white);
  skull.scale.set(1.10, 0.98, 1.02);
  head.add(skull);

  const muzzle = mesh(new THREE.SphereGeometry(0.048, 8, 6), white);
  muzzle.scale.set(1.15, 0.85, 0.95);
  muzzle.position.set(0, -0.025, 0.095);
  head.add(muzzle);

  const nose = mesh(new THREE.SphereGeometry(0.019, 6, 5), black);
  nose.scale.set(1.25, 0.78, 0.8);
  nose.position.set(0, -0.012, 0.138);
  head.add(nose);

  for (const side of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.038, 7, 5), black);
    ear.scale.set(1.0, 1.0, 0.65);
    ear.position.set(side * 0.092, 0.092, -0.012);
    head.add(ear);

    const eyePatch = mesh(new THREE.SphereGeometry(0.030, 7, 5), black, false, false);
    eyePatch.scale.set(0.88, 1.28, 0.45);
    eyePatch.position.set(side * 0.048, 0.014, 0.098);
    eyePatch.rotation.z = side * 0.30;
    eyePatch.rotation.y = side * 0.25;
    head.add(eyePatch);
  }
  panda.add(head);

  const tail = mesh(new THREE.SphereGeometry(0.028, 6, 4), white);
  tail.position.set(0, 0.088, -0.138);
  panda.add(tail);

  const stalkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.02, 0.08, 0.155),
    new THREE.Vector3(0.06, 0.20, 0.165),
    new THREE.Vector3(0.14, 0.34, 0.155),
  ]);
  panda.add(mesh(makeTaperedTubeGeo(stalkCurve, 5, 0.011, 0.008, 5, true, true), bamMat));
  const sprigGeo = makeBambooLeafGeo(0.10, 0.028);
  for (const a of [0.4, 2.2, 4.1]) {
    const lf = mesh(sprigGeo, leafMat, false, false);
    lf.position.set(0.135, 0.33, 0.155);
    lf.rotation.set(-0.2, a, 0.2);
    panda.add(lf);
  }

  return panda;
}

/** Graceful segmented bamboo stalk with subtle node bumps & lightweight feathery leaf sprays. */
function makeBambooCulm(
  height: number,
  leanX: number,
  leanZ: number,
  seed: number,
  stemMat: THREE.Material,
  leafMat: THREE.Material,
): THREE.Group {
  const rng = createRng(seed);
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(leanX * 0.28, height * 0.45, leanZ * 0.28),
    new THREE.Vector3(leanX, height, leanZ),
  ]);
  const r0 = 0.014 + rng() * 0.004;
  const r1 = r0 * 0.52;
  const nodes = Math.max(4, Math.round(height * 8));
  const stemGeo = makeTaperedTubeGeo(curve, 6, r0, r1, 5, false, true, (t) => {
    const base = THREE.MathUtils.lerp(r0, r1, t);
    const ring = Math.pow(Math.abs(Math.sin(t * Math.PI * nodes)), 8) * base * 0.24;
    return base + ring;
  });
  g.add(mesh(stemGeo, stemMat, true, false));

  const bladeGeo = makeBambooLeafGeo(0.17 + rng() * 0.05, 0.042);
  for (const u of [0.56, 0.72, 0.86, 0.98]) {
    const pt = curve.getPoint(u);
    const sprays = u > 0.82 ? 4 : 3;
    for (let k = 0; k < sprays; k++) {
      const a = (k / sprays) * Math.PI * 2 + rng() * 0.8;
      const lf = mesh(bladeGeo, leafMat, false, false);
      lf.position.copy(pt);
      lf.rotation.set(-0.22 + (rng() - 0.5) * 0.35, a, 0);
      g.add(lf);
    }
  }
  return g;
}

export function buildRiverBoat(): Landmark {
  const g = new THREE.Group();

  const lawnMat = stdMat(P.grassLawn, { roughness: 0.9, metalness: 0 });
  const bankMoss = stdMat(P.mossEarth, { roughness: 0.9, metalness: 0 });
  const rockMid = stdMat(P.rockMid, { roughness: 0.86, metalness: 0 });
  const rockLight = stdMat(P.rockLight, { roughness: 0.86, metalness: 0 });
  const woodMat = stdMat(P.woodWarm, { roughness: 0.76, metalness: 0 });
  const plankMat = stdMat(P.woodPlank, { roughness: 0.76, metalness: 0 });
  const bamDark = stdMat(P.bambooDark, { roughness: 0.82, metalness: 0 });
  const bamMid = stdMat(P.bambooMid, { roughness: 0.84, metalness: 0 });
  const bamLight = stdMat(P.bambooLight, { roughness: 0.85, metalness: 0 });
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });

  // 1. Cohesive sculpted river valley with rich deep-teal winding S-river!
  const riverChannelPts: Array<[number, number]> = [
    [-0.58, 0.08],
    [-0.24, 0.14],
    [0.10, 0.24],
    [0.44, 0.18],
    [0.62, 0.30],
    [0.50, 0.50],
    [0.14, 0.54],
    [-0.26, 0.48],
    [-0.56, 0.34],
  ];
  addWaterPool(g, riverChannelPts, 0.008, 0.022, 0x1e5363, P.waterSurf, 12);

  const northBankGeo = makeLightweightPadGeo(
    [
      [-0.64, -0.22],
      [-0.24, -0.58],
      [0.34, -0.56],
      [0.66, -0.18],
      [0.64, 0.18],
      [0.32, 0.12],
      [-0.04, 0.17],
      [-0.44, 0.06],
      [-0.62, 0.08],
    ],
    0.036,
    0.048,
    3,
  );
  g.add(mesh(northBankGeo, lawnMat, false, true));

  const pandaTerraceGeo = makeLightweightPadGeo(
    [
      [-0.04, -0.36],
      [0.38, -0.38],
      [0.54, -0.10],
      [0.34, 0.08],
      [-0.02, 0.04],
    ],
    0.046,
    0.035,
    3,
  );
  g.add(mesh(pandaTerraceGeo, bankMoss, false, true));

  const southBankGeo = makeLightweightPadGeo(
    [
      [-0.56, 0.36],
      [-0.20, 0.48],
      [0.18, 0.52],
      [0.48, 0.46],
      [0.24, 0.62],
      [-0.24, 0.62],
      [-0.54, 0.52],
    ],
    0.028,
    0.038,
    3,
  );
  g.add(mesh(southBankGeo, lawnMat, false, true));

  const riverRocks: Array<[number, number, number, number, number, number, boolean]> = [
    [-0.52, 0.10, 0.085, 0.052, 0.070, 11, false],
    [-0.06, 0.14, 0.075, 0.048, 0.062, 23, true],
    [0.46, 0.12, 0.105, 0.072, 0.085, 37, false],
    [0.54, -0.02, 0.11, 0.095, 0.09, 43, true],
    [0.10, -0.32, 0.12, 0.085, 0.095, 51, true],
    [-0.36, 0.52, 0.075, 0.045, 0.065, 67, false],
    [0.46, 0.48, 0.072, 0.042, 0.062, 73, false],
  ];
  for (const [rx, rz, sx, sy, sz, seed, light] of riverRocks) {
    const rk = mesh(makeRockGeo(sx, sy, sz, seed, 1, 0.22, 2), light ? rockLight : rockMid, true, true);
    rk.position.set(rx, 0.022, rz);
    rk.rotation.y = seed * 0.6;
    g.add(rk);
  }
  addReedTuft(g, -0.46, 0.020, 0.40, 0.11, 81, leafMid, 5);
  addReedTuft(g, 0.50, 0.022, 0.18, 0.12, 89, leafBright, 5);
  addReedTuft(g, 0.36, 0.022, 0.48, 0.10, 93, leafMid, 4);
  addReedTuft(g, -0.14, 0.020, 0.48, 0.095, 97, leafDeep, 4);

  // 2. Rustic Timber Mooring Jetty + Viewing Railing positioned cleanly left of the panda!
  const jetty = new THREE.Group();
  jetty.position.set(-0.36, 0.044, 0.08);
  jetty.rotation.y = -0.28;
  for (let i = 0; i < 6; i++) {
    const pl = mesh(new THREE.BoxGeometry(0.135, 0.012, 0.024), plankMat, true, true);
    pl.position.set(0, 0, -0.055 + i * 0.028);
    jetty.add(pl);
  }
  for (const [px, pz] of [[-0.06, -0.05], [0.06, -0.05], [-0.06, 0.085], [0.06, 0.085]]) {
    const piling = mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.105, 6), woodMat);
    piling.position.set(px, -0.008, pz);
    jetty.add(piling);
  }
  g.add(jetty);

  // Timber viewing fence linking jetty toward panda bank without blocking panda feet!
  const railPosts = [
    new THREE.Vector3(-0.22, 0.036, 0.05),
    new THREE.Vector3(-0.08, 0.038, 0.08),
    new THREE.Vector3(0.05, 0.044, 0.07),
  ];
  for (const rp of railPosts) {
    const post = mesh(new THREE.CylinderGeometry(0.0085, 0.0095, 0.076, 5), woodMat);
    post.position.set(rp.x, rp.y + 0.038, rp.z);
    g.add(post);
  }
  addStrut(g, railPosts[0].clone().add(new THREE.Vector3(0, 0.066, 0)), railPosts[1].clone().add(new THREE.Vector3(0, 0.066, 0)), 0.0065, 0.0065, plankMat, 4);
  addStrut(g, railPosts[1].clone().add(new THREE.Vector3(0, 0.066, 0)), railPosts[2].clone().add(new THREE.Vector3(0, 0.066, 0)), 0.0065, 0.0065, plankMat, 4);

  // 3. Detailed Canopied River Boat gliding mid-stream + crisp white V-wake!
  const boat = makeDetailedRiverBoat();
  boat.position.set(-0.06, 0.018, 0.32);
  boat.rotation.y = -0.14;
  g.add(boat);

  const wakeMat = stdMat(P.foam, { roughness: 0.25, metalness: 0 });
  for (const side of [-1, 1]) {
    const wakeCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.26, 0.025, 0.29 + side * 0.036),
      new THREE.Vector3(-0.38, 0.024, 0.26 + side * 0.068),
      new THREE.Vector3(-0.50, 0.023, 0.22 + side * 0.095),
    );
    g.add(mesh(makeTaperedTubeGeo(wakeCurve, 6, 0.007, 0.0025, 3, true, true), wakeMat, false, false));
  }

  // 4. Giant Panda Forest — Pure Authentic Feathery Bamboo Grove (18 swaying culms, ZERO saucer puffs!) & Sculpted Panda!
  const panda = makeDetailedPanda();
  panda.position.set(0.24, 0.046, -0.08);
  panda.rotation.y = -0.58;
  panda.scale.setScalar(1.08);
  g.add(panda);

  const bambooSpecs: Array<[number, number, number, number, number, number]> = [
    [-0.26, -0.32, 0.88, -0.08, -0.04, 201],
    [-0.16, -0.40, 0.78, -0.04, -0.06, 207],
    [-0.34, -0.26, 0.70, -0.10, 0.02, 213],
    [-0.06, -0.45, 0.94, 0.01, -0.05, 221],
    [0.04, -0.48, 0.82, 0.03, -0.07, 229],
    [0.16, -0.46, 0.90, 0.05, -0.06, 237],
    [0.28, -0.42, 0.82, 0.07, -0.04, 243],
    [0.40, -0.34, 0.92, 0.10, -0.03, 251],
    [0.48, -0.24, 0.78, 0.11, 0.02, 259],
    [0.48, -0.12, 0.66, 0.09, 0.05, 267],
    [-0.40, -0.16, 0.60, -0.08, 0.04, 273],
    [-0.14, -0.26, 0.68, -0.05, -0.02, 281],
    [0.34, -0.28, 0.72, 0.06, -0.02, 289],
    [0.54, -0.18, 0.62, 0.10, 0.04, 297],
    [-0.22, -0.46, 0.84, -0.06, -0.06, 303],
    [0.18, -0.36, 0.80, 0.04, -0.05, 313],
  ];
  const stemMats = [bamDark, bamMid, bamLight];
  const bLeafMats = [leafDeep, leafMid, leafBright, leafOlive];
  bambooSpecs.forEach(([bx, bz, bh, lx, lz, seed], idx) => {
    const culm = makeBambooCulm(bh, lx, lz, seed, stemMats[idx % 3], bLeafMats[idx % 4]);
    culm.position.set(bx, 0.036, bz);
    g.add(culm);
  });

  addShrub(g, -0.42, 0.036, -0.22, 0.13, 311, [leafDeep, leafMid, leafBright], 3);
  addShrub(g, 0.04, 0.036, -0.28, 0.11, 323, [leafMid, leafBright], 2);
  addShrub(g, 0.50, 0.036, -0.04, 0.10, 331, [leafDeep, leafMid], 2);
  addFernRosette(g, 0.04, 0.046, 0.02, 0.9, 341, leafBright);
  addFernRosette(g, 0.42, 0.046, 0.02, 0.85, 349, leafMid);

  g.userData = { kind: 'riverBoat' };
  return g as Landmark;
}

// ============================================================================
// 6. RAINFOREST WILD (Soaring Buttress-Root Emergent Trees with Full Stratified Canopies,
//    Angular Stratified Karst Cliff + Cavern + Two-Tier Waterfall, Braced Suspension Bridge)
// ============================================================================

/** Tall Southeast Asian Dipterocarp emergent rainforest tree with dramatic buttress roots & rich 2-tier canopy! */
function makeEmergentRainforestTree(
  height: number,
  spread: number,
  seed: number,
  trunkMat: THREE.Material,
  leafMats: THREE.Material[],
  buttressCount = 5,
): THREE.Group {
  const rng = createRng(seed);
  const g = new THREE.Group();
  const trunkR = height * 0.048;

  const boleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3((rng() - 0.5) * 0.03, height * 0.42, (rng() - 0.5) * 0.03),
    new THREE.Vector3((rng() - 0.5) * 0.04, height * 0.80, (rng() - 0.5) * 0.04),
  ]);
  g.add(mesh(makeTaperedTubeGeo(boleCurve, 7, trunkR * 1.32, trunkR * 0.52, 7, false, true), trunkMat, true, false));

  // Sculptural flaring Buttress Roots (판근)
  for (let i = 0; i < buttressCount; i++) {
    const ang = (i / buttressCount) * Math.PI * 2 + (rng() - 0.5) * 0.32;
    const finLen = trunkR * (3.2 + rng() * 0.95);
    const finH = height * (0.25 + rng() * 0.07);
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(finLen, 0);
    shape.quadraticCurveTo(finLen * 0.34, finH * 0.24, trunkR * 0.55, finH);
    shape.lineTo(0, finH);
    shape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(shape, {
      depth: trunkR * 0.30,
      curveSegments: 5,
      bevelEnabled: false,
    });
    finGeo.translate(0, 0, -trunkR * 0.15);
    const fin = mesh(finGeo, trunkMat, true, true);
    fin.rotation.y = -ang;
    g.add(fin);
  }

  // Tier 1: Cohesive 3-lobe mid-story canopy collar (stratified rainforest story!)
  const midPt = boleCurve.getPoint(0.66);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rng() * 0.7;
    const reach = spread * (0.44 + rng() * 0.16);
    const tip = new THREE.Vector3(midPt.x + Math.cos(a) * reach, midPt.y + height * 0.06, midPt.z + Math.sin(a) * reach);
    addStrut(g, midPt, tip, trunkR * 0.34, trunkR * 0.14, trunkMat, 5);
    const pGeo = makeOrganicPuffGeo(spread * 0.38, seed + 40 + i * 19, 1.24, 0.48, 1.15, 0.11, 1, 0.30);
    const pf = mesh(pGeo, leafMats[i % 2], true, true);
    pf.position.set(tip.x, tip.y + 0.015, tip.z);
    g.add(pf);
  }

  // Tier 2: High emergent billowing umbrella crown
  const topPt = boleCurve.getPoint(0.95);
  const limbs = 4;
  for (let i = 0; i < limbs; i++) {
    const a = (i / limbs) * Math.PI * 2 + rng() * 0.45;
    const reach = spread * (0.50 + rng() * 0.15);
    const tip = new THREE.Vector3(topPt.x + Math.cos(a) * reach, height * (0.90 + rng() * 0.06), topPt.z + Math.sin(a) * reach);
    addStrut(g, topPt, tip, trunkR * 0.38, trunkR * 0.14, trunkMat, 5);
    const puffGeo = makeOrganicPuffGeo(spread * (0.38 + rng() * 0.07), seed + 100 + i * 23, 1.22, 0.48, 1.16, 0.11, 1, 0.28);
    const pf = mesh(puffGeo, leafMats[(i + 1) % leafMats.length], true, true);
    pf.position.set(tip.x, tip.y + 0.015, tip.z);
    g.add(pf);
  }

  const capGeo = makeOrganicPuffGeo(spread * 0.46, seed + 211, 1.24, 0.46, 1.16, 0.10, 1, 0.26);
  const cap = mesh(capGeo, leafMats[leafMats.length - 1], true, true);
  cap.position.set(topPt.x, height * 0.98, topPt.z);
  g.add(cap);

  return g;
}

/** Angular stratified karst limestone cliff block (crisp horizontal rock strata, not smooth egg!). */
function makeKarstLedgeGeo(
  rx: number,
  h: number,
  rz: number,
  seed: number,
  sides = 7,
): THREE.BufferGeometry {
  const rng = createRng(seed);
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + (rng() - 0.5) * 0.22;
    const rad = 0.78 + rng() * 0.34;
    pts.push([Math.cos(a) * rx * rad, Math.sin(a) * rz * rad]);
  }
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: true,
    bevelThickness: Math.min(0.022, h * 0.16),
    bevelSize: Math.min(0.020, Math.min(rx, rz) * 0.14),
    bevelSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, Math.min(0.022, h * 0.16), 0);
  // Subtle angular rock face taper toward top
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const f = THREE.MathUtils.clamp(py / Math.max(0.01, h), 0, 1);
    const taper = 1 - f * 0.14;
    pos.setX(i, pos.getX(i) * taper);
    pos.setZ(i, pos.getZ(i) * taper);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildRainforest(): Landmark {
  const g = new THREE.Group();

  const floorMat = stdMat(P.mossEarth, { roughness: 0.92, metalness: 0 });
  const barkPale = stdMat(P.barkMid, { roughness: 0.84, metalness: 0 });
  const barkDark = stdMat(P.barkDark, { roughness: 0.86, metalness: 0 });
  const karstWarm = stdMat(P.karstWarm, { roughness: 0.88, metalness: 0 });
  const karstDark = stdMat(P.karstDark, { roughness: 0.90, metalness: 0 });
  const karstLight = stdMat(P.karstLight, { roughness: 0.86, metalness: 0 });
  const caveMat = stdMat(0x2d3230, { roughness: 0.95, metalness: 0 });
  const woodBridge = stdMat(P.woodPlank, { roughness: 0.76, metalness: 0 });
  const woodPost = stdMat(P.woodWarm, { roughness: 0.78, metalness: 0 });
  const cableMat = stdMat(P.steelLight, { roughness: 0.42, metalness: 0.65 });
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });
  const leafMats = [leafDeep, leafMid, leafBright, leafOlive];
  const foamMat = stdMat(P.foam, { roughness: 0.28, metalness: 0 });
  const cascadeMat = stdMat(0xaadfee, { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.85 });

  // 1. Contoured rainforest gorge floor + wider emerald plunge pool
  const floorGeo = makeLightweightPadGeo(
    [
      [-0.66, -0.32],
      [-0.24, -0.60],
      [0.36, -0.58],
      [0.66, -0.20],
      [0.64, 0.34],
      [0.20, 0.60],
      [-0.42, 0.56],
      [-0.68, 0.16],
    ],
    0.014,
    0.048,
    3,
  );
  g.add(mesh(floorGeo, floorMat, false, true));

  const poolPts: Array<[number, number]> = [
    [-0.14, 0.12],
    [0.28, 0.06],
    [0.52, 0.28],
    [0.36, 0.54],
    [-0.08, 0.52],
    [-0.26, 0.32],
  ];
  addWaterPool(g, poolPts, 0.016, 0.028, P.waterBed, P.waterSurf, 10);

  // 2. Dramatic Angular Stratified Karst Limestone Cliff + Cavern Overhang + Tall Two-Stage Waterfall!
  const cliffStrata: Array<[number, number, number, number, number, number, number, THREE.Material]> = [
    [0.32, 0.012, -0.22, 0.30, 0.20, 0.25, 401, karstDark],
    [0.44, 0.012, 0.02, 0.20, 0.16, 0.18, 413, karstWarm],
    [0.14, 0.012, -0.34, 0.22, 0.18, 0.18, 427, karstDark],
    [0.30, 0.18, -0.22, 0.26, 0.19, 0.21, 439, karstWarm],
    [0.43, 0.15, 0.00, 0.16, 0.17, 0.15, 451, karstLight],
    [0.32, 0.34, -0.24, 0.21, 0.20, 0.17, 463, karstLight],
    [0.18, 0.16, -0.34, 0.16, 0.18, 0.15, 471, karstWarm],
    [0.42, 0.29, -0.06, 0.12, 0.13, 0.11, 477, karstWarm],
  ];
  for (const [x, y, z, rx, h, rz, seed, mat] of cliffStrata) {
    const slab = mesh(makeKarstLedgeGeo(rx, h, rz, seed, 7), mat, true, true);
    slab.position.set(x, y, z);
    g.add(slab);
  }

  // Prominent dark shadowed karst cavern mouth opening clearly beside the plunge pool!
  const caveArch = mesh(new THREE.CylinderGeometry(0.072, 0.078, 0.09, 10, 1, false, 0, Math.PI), caveMat);
  caveArch.rotation.z = Math.PI / 2;
  caveArch.rotation.y = 0.55;
  caveArch.scale.set(1, 1.15, 1);
  caveArch.position.set(0.39, 0.038, 0.18);
  g.add(caveArch);
  // Overhanging karst brow slab framing the cave entrance
  const caveBrow = mesh(makeKarstLedgeGeo(0.11, 0.055, 0.095, 483, 6), karstWarm, true, true);
  caveBrow.position.set(0.40, 0.125, 0.15);
  g.add(caveBrow);

  // Loose mossy stream boulders edging the plunge pool
  for (const [rx, rz, sx, sy, sz, seed, mat] of [
    [0.48, 0.32, 0.095, 0.068, 0.085, 479, karstDark],
    [-0.18, 0.38, 0.095, 0.065, 0.082, 487, karstWarm],
    [0.02, 0.10, 0.085, 0.060, 0.075, 491, karstDark],
  ] as Array<[number, number, number, number, number, number, THREE.Material]>) {
    const rk = mesh(makeRockGeo(sx, sy, sz, seed, 1, 0.22, 2), mat, true, true);
    rk.position.set(rx, 0.012, rz);
    g.add(rk);
  }

  // Tall Two-Stage Braided Rainforest Waterfall with glistening upper crest pool lip!
  const crestFoam = mesh(makeOrganicPuffGeo(0.036, 499, 1.4, 0.35, 1.0, 0.18, 0, 0.4), foamMat, false, false);
  crestFoam.position.set(0.27, 0.545, -0.14);
  g.add(crestFoam);

  const wf1 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.28, 0.54, -0.14),
    new THREE.Vector3(0.24, 0.39, -0.07),
    new THREE.Vector3(0.20, 0.24, -0.02),
  ]);
  g.add(mesh(makeTaperedTubeGeo(wf1, 6, 0.022, 0.030, 5, true, true), foamMat));
  const wf1Side = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.22, 0.52, -0.16),
    new THREE.Vector3(0.18, 0.37, -0.09),
    new THREE.Vector3(0.15, 0.24, -0.04),
  ]);
  g.add(mesh(makeTaperedTubeGeo(wf1Side, 5, 0.014, 0.019, 4, true, true), cascadeMat, false, false));

  const ledgeFoam = mesh(makeOrganicPuffGeo(0.044, 501, 1.35, 0.42, 1.0, 0.18, 0, 0.4), foamMat, false, false);
  ledgeFoam.position.set(0.19, 0.235, -0.015);
  g.add(ledgeFoam);

  for (const dx of [-0.024, 0.0, 0.024]) {
    const wfLow = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.19 + dx, 0.235, -0.005),
      new THREE.Vector3(0.18 + dx * 1.15, 0.135, 0.08),
      new THREE.Vector3(0.16 + dx * 1.3, 0.026, 0.17),
    ]);
    const mat = dx === 0 ? foamMat : cascadeMat;
    g.add(mesh(makeTaperedTubeGeo(wfLow, 5, 0.014, 0.024, 4, true, false), mat, false, false));
  }

  const plungeFoam = mesh(makeOrganicPuffGeo(0.072, 509, 1.4, 0.26, 1.15, 0.18, 1, 0.5), foamMat, false, false);
  plungeFoam.position.set(0.16, 0.030, 0.185);
  g.add(plungeFoam);

  // 3. Towering Emergent Rainforest Trees with Dramatic Buttress Roots (판근) & Lush Stratified Canopies!
  const giantLeft = makeEmergentRainforestTree(1.06, 0.35, 601, barkPale, leafMats, 5);
  giantLeft.position.set(-0.40, 0.014, -0.06);
  g.add(giantLeft);

  const giantBack = makeEmergentRainforestTree(1.14, 0.36, 619, barkDark, [leafDeep, leafMid, leafBright, leafOlive], 5);
  giantBack.position.set(-0.08, 0.014, -0.40);
  g.add(giantBack);

  const cliffTree = makeRainTree({
    height: 0.54,
    spread: 0.28,
    trunkRadius: 0.028,
    seed: 641,
    trunkMat: barkDark,
    leafMats: [leafDeep, leafMid, leafBright, leafOlive],
    puffs: 7,
    boughs: 3,
    leanX: 0.04,
  });
  cliffTree.position.set(0.34, 0.50, -0.26);
  g.add(cliffTree);

  const underPalm = makeArtisanPalm(0.56, -0.10, 0.10, 653, barkDark, [leafDeep, leafMid, leafBright], 6);
  underPalm.position.set(-0.46, 0.014, 0.26);
  g.add(underPalm);

  // Mossy cliff-shelf greenery, shrubs & cliff-crevice ferns softening karst strata
  addShrub(g, 0.22, 0.48, -0.20, 0.11, 661, [leafBright, leafOlive], 3);
  addShrub(g, 0.48, 0.34, -0.04, 0.095, 673, [leafMid, leafBright], 2);
  addShrub(g, 0.46, 0.17, 0.12, 0.075, 675, [leafDeep, leafMid, leafBright], 2);
  addShrub(g, 0.28, 0.33, -0.08, 0.072, 677, [leafMid, leafOlive], 2);
  addShrub(g, 0.12, 0.28, -0.34, 0.10, 679, [leafDeep, leafMid], 2);
  addShrub(g, -0.24, 0.014, -0.26, 0.13, 683, [leafDeep, leafMid], 2);
  addFernRosette(g, -0.28, 0.018, 0.36, 1.0, 691, leafBright);
  addFernRosette(g, 0.44, 0.018, 0.38, 0.9, 697, leafOlive);
  addFernRosette(g, 0.30, 0.52, -0.14, 0.85, 703, leafOlive);
  addFernRosette(g, 0.42, 0.165, 0.14, 0.78, 707, leafBright);
  addReedTuft(g, -0.12, 0.018, 0.46, 0.10, 711, leafMid, 5);

  // Trailing hanging jungle vines draping between emergent trees & down karst cliff
  const vineMat = stdMat(P.leafDeep, { roughness: 0.9 });
  const vine1 = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.34, 0.78, -0.02),
    new THREE.Vector3(-0.22, 0.56, -0.22),
    new THREE.Vector3(-0.10, 0.84, -0.34),
  );
  g.add(mesh(makeTaperedTubeGeo(vine1, 8, 0.0055, 0.0055, 4, false, false), vineMat, false, false));

  const vine2 = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0.46, 0.42, 0.02),
    new THREE.Vector3(0.50, 0.26, 0.06),
    new THREE.Vector3(0.46, 0.12, 0.04),
  );
  g.add(mesh(makeTaperedTubeGeo(vine2, 6, 0.0045, 0.004, 3, false, false), vineMat, false, false));

  // 4. Elevated Suspension Canopy Bridge (구름다리) with Timber Treehouse Deck Rail & Cliff Overlook!
  const leftDeckPos = new THREE.Vector3(-0.40, 0.46, -0.06);
  const leftDeck = mesh(new THREE.CylinderGeometry(0.118, 0.108, 0.024, 6), woodBridge, true, true);
  leftDeck.position.copy(leftDeckPos);
  g.add(leftDeck);
  // Crisp safety balustrade posts & rail wrapping the back of the hexagonal tree platform
  const deckRailPts: THREE.Vector3[] = [];
  for (let i = 1; i <= 5; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.5;
    const px = leftDeckPos.x + Math.cos(a) * 0.105;
    const pz = leftDeckPos.z + Math.sin(a) * 0.105;
    const pPost = mesh(new THREE.CylinderGeometry(0.005, 0.0055, 0.068, 4), woodPost);
    pPost.position.set(px, leftDeckPos.y + 0.044, pz);
    g.add(pPost);
    deckRailPts.push(new THREE.Vector3(px, leftDeckPos.y + 0.072, pz));
  }
  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(deckRailPts), 8, 0.0045, 0.0045, 4, true, true), woodPost, false, false));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    addStrut(
      g,
      new THREE.Vector3(leftDeckPos.x, leftDeckPos.y - 0.11, leftDeckPos.z),
      new THREE.Vector3(leftDeckPos.x + Math.cos(a) * 0.095, leftDeckPos.y - 0.01, leftDeckPos.z + Math.sin(a) * 0.095),
      0.009,
      0.008,
      woodPost,
      4,
    );
  }

  // Timber cliff-edge landing deck + engineered angled support struts bracing it into the karst wall!
  const rightDeckPos = new THREE.Vector3(0.42, 0.40, 0.04);
  const rightDeck = mesh(new THREE.BoxGeometry(0.15, 0.024, 0.14), woodBridge, true, true);
  rightDeck.position.copy(rightDeckPos);
  rightDeck.rotation.y = -0.35;
  g.add(rightDeck);
  addStrut(g, new THREE.Vector3(0.36, 0.26, 0.00), new THREE.Vector3(0.38, 0.39, 0.09), 0.010, 0.009, woodPost, 5);
  addStrut(g, new THREE.Vector3(0.46, 0.26, 0.02), new THREE.Vector3(0.46, 0.39, 0.08), 0.010, 0.009, woodPost, 5);

  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.33, 0.46, 0.01),
    new THREE.Vector3(-0.12, 0.40, 0.22),
    new THREE.Vector3(0.16, 0.38, 0.22),
    new THREE.Vector3(0.38, 0.40, 0.08),
  ]);

  const plankN = 18;
  const halfW = 0.044;
  const cableL: THREE.Vector3[] = [];
  const cableR: THREE.Vector3[] = [];
  const railL: THREE.Vector3[] = [];
  const railR: THREE.Vector3[] = [];

  for (let i = 0; i < plankN; i++) {
    const u = i / (plankN - 1);
    const p = bridgeCurve.getPoint(u);
    const tan = bridgeCurve.getTangent(u).normalize();
    const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

    const plank = mesh(new THREE.BoxGeometry(0.088, 0.011, 0.028), woodBridge, true, true);
    plank.position.copy(p);
    plank.rotation.y = Math.atan2(tan.x, tan.z);
    g.add(plank);

    const endLift = Math.pow((u - 0.5) * 2, 2);
    const cableH = 0.082 + endLift * 0.105;
    const cL = p.clone().addScaledVector(right, -halfW).add(new THREE.Vector3(0, cableH, 0));
    const cR = p.clone().addScaledVector(right, halfW).add(new THREE.Vector3(0, cableH, 0));
    cableL.push(cL);
    cableR.push(cR);

    railL.push(p.clone().addScaledVector(right, -halfW).add(new THREE.Vector3(0, 0.056, 0)));
    railR.push(p.clone().addScaledVector(right, halfW).add(new THREE.Vector3(0, 0.056, 0)));

    if (i === 0 || i === plankN - 1) {
      for (const side of [-1, 1]) {
        const base = p.clone().addScaledVector(right, side * halfW);
        const top = base.clone().add(new THREE.Vector3(0, cableH + 0.025, 0));
        addStrut(g, base, top, 0.010, 0.008, woodPost, 5);
      }
      addStrut(
        g,
        cL.clone().add(new THREE.Vector3(0, 0.018, 0)),
        cR.clone().add(new THREE.Vector3(0, 0.018, 0)),
        0.008,
        0.008,
        woodPost,
        4,
      );
    } else if (i % 3 === 0) {
      const bL = p.clone().addScaledVector(right, -halfW);
      const bR = p.clone().addScaledVector(right, halfW);
      addStrut(g, bL, cL, 0.0032, 0.0032, cableMat, 3, false);
      addStrut(g, bR, cR, 0.0032, 0.0032, cableMat, 3, false);
    }
  }

  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(cableL), 16, 0.0052, 0.0052, 4, false, false), cableMat, false, false));
  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(cableR), 16, 0.0052, 0.0052, 4, false, false), cableMat, false, false));
  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(railL), 14, 0.0040, 0.0040, 3, false, false), woodPost, false, false));
  g.add(mesh(makeTaperedTubeGeo(new THREE.CatmullRomCurve3(railR), 14, 0.0040, 0.0040, 3, false, false), woodPost, false, false));

  g.userData = { kind: 'rainforest' };
  return g as Landmark;
}

// ============================================================================
// 7. BOTANIC GARDENS BANDSTAND (Authentic 1930 White Octagonal Gazebo Proportions,
//    Recessed Plinth Panels, Louvered Clerestory, Smooth Hill Path & Asymmetric Golden Rain Trees)
// ============================================================================

export function buildBandstand(): Landmark {
  const g = new THREE.Group();

  const lawnHillMat = stdMat(P.grassLawn, { roughness: 0.9, metalness: 0 });
  const lawnTopMat = stdMat(P.grassLight, { roughness: 0.9, metalness: 0 });
  const gravelMat = stdMat(P.gravel, { roughness: 0.88, metalness: 0 });
  const whiteMat = stdMat(P.whiteWall, { roughness: 0.55, metalness: 0 });
  const ivoryMat = stdMat(P.ivoryTrim, { roughness: 0.68, metalness: 0 });
  const stoneMat = stdMat(P.limestone, { roughness: 0.85, metalness: 0 });
  const roofSlate = stdMat(P.slateRoof, { roughness: 0.65, metalness: 0.05 });
  const roofDark = stdMat(P.slateDark, { roughness: 0.68, metalness: 0.05 });
  const barkDark = stdMat(P.barkDark, { roughness: 0.82, metalness: 0 });

  const goldDeep = stdMat(P.goldLeafDeep, { roughness: 0.9, metalness: 0 });
  const goldMid = stdMat(P.goldLeafMid, { roughness: 0.9, metalness: 0 });
  const goldBright = stdMat(P.goldLeafBright, { roughness: 0.9, metalness: 0 });
  const goldSun = stdMat(P.goldLeafSun, { roughness: 0.9, metalness: 0 });
  const goldLeafMats = [goldDeep, goldMid, goldBright, goldSun];

  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });

  // 1. Smooth Manicured Bandstand Knoll (36-segment LatheGeometry blending tangentially to y=0!)
  const hillR = 0.66;
  const hillH = 0.165;
  const hillYAt = (dist: number): number => {
    const t = THREE.MathUtils.clamp(dist / hillR, 0, 1);
    return t < 0.36 ? hillH : hillH * 0.5 * (1 + Math.cos(((t - 0.36) / 0.64) * Math.PI));
  };
  const hillPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 9; i++) {
    const r = (i / 9) * hillR;
    hillPts.push(new THREE.Vector2(r, hillYAt(r)));
  }
  const hill = mesh(new THREE.LatheGeometry(hillPts, 36), lawnHillMat, false, true);
  hill.scale.set(1.06, 1, 0.98);
  hill.position.set(0.0, 0, -0.02);
  g.add(hill);

  const summitRing = mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.010, 32), lawnTopMat, false, true);
  summitRing.position.set(0, hillH - 0.001, -0.02);
  g.add(summitRing);

  // Smooth hill-hugging curved sandstone garden path tapering & feathering cleanly down to y=0.002!
  const pathSegs = 12;
  const pPos: number[] = [];
  const pIdx: number[] = [];
  for (let i = 0; i <= pathSegs; i++) {
    const u = i / pathSegs;
    const z = 0.26 + u * 0.34;
    const x = Math.sin(u * Math.PI * 0.72) * 0.10;
    const dist = Math.hypot(x / 1.06, (z + 0.02) / 0.98);
    const y = hillYAt(dist) + THREE.MathUtils.lerp(0.008, 0.003, u * u);
    const pHalfW = 0.070 * (1 - Math.pow(u, 3) * 0.28);
    const dx = Math.cos(u * Math.PI * 0.72) * 0.10 * Math.PI * 0.72;
    const dz = 0.34;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len;
    const nz = -dx / len;
    pPos.push(x - nx * pHalfW, y, z - nz * pHalfW);
    pPos.push(x + nx * pHalfW, y, z + nz * pHalfW);
  }
  for (let i = 0; i < pathSegs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    // CCW from +Y: (a, d, c), (a, c, b)
    pIdx.push(a, d, c, a, c, b);
  }
  const pathGeo = new THREE.BufferGeometry();
  pathGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
  pathGeo.setIndex(pIdx);
  pathGeo.computeVertexNormals();
  g.add(mesh(pathGeo, gravelMat, false, true));

  // 2. Iconic 1930 White Octagonal Victorian Bandstand (true architectural roof & plinth proportions!)
  const gazebo = new THREE.Group();
  gazebo.position.set(0.0, hillH, -0.02);
  const octRot = Math.PI / 8;

  // Stepped octagonal masonry & white-plaster plinth + recessed architectural vent panels on each face!
  const plinthBot = mesh(new THREE.CylinderGeometry(0.285, 0.305, 0.052, 8), stoneMat, true, true);
  plinthBot.rotation.y = octRot;
  plinthBot.position.y = 0.026;
  gazebo.add(plinthBot);

  const plinthMid = mesh(new THREE.CylinderGeometry(0.268, 0.275, 0.048, 8), ivoryMat, true, true);
  plinthMid.rotation.y = octRot;
  plinthMid.position.y = 0.075;
  gazebo.add(plinthMid);

  // Subtle recessed darker plaster panels on the 7 non-stair plinth faces
  for (let i = 0; i < 8; i++) {
    const midAng = (i / 8) * Math.PI * 2;
    if (Math.cos(midAng) > 0.9) continue; // front stair face
    const px = Math.sin(midAng) * 0.252;
    const pz = Math.cos(midAng) * 0.252;
    const pan = mesh(new THREE.BoxGeometry(0.115, 0.028, 0.008), stoneMat, false, true);
    pan.position.set(px, 0.074, pz);
    pan.rotation.y = midAng;
    gazebo.add(pan);
  }

  const deckSlab = mesh(new THREE.CylinderGeometry(0.276, 0.272, 0.018, 8), whiteMat, true, true);
  deckSlab.rotation.y = octRot;
  deckSlab.position.y = 0.108;
  gazebo.add(deckSlab);

  // Warm inlaid sandstone/terracotta octagonal interior pavilion floor (prevents blown-out white center!)
  const innerFloor = mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.005, 8), stdMat(0xdcd0bc, { roughness: 0.72 }), false, true);
  innerFloor.rotation.y = octRot;
  innerFloor.position.y = 0.119;
  gazebo.add(innerFloor);

  const deckY = 0.117;

  // Front entry stone staircase (4 crisp steps + white stepped cheek walls + newel caps)
  for (let s = 0; s < 4; s++) {
    const sy = 0.015 + s * 0.025;
    const sz = 0.335 - s * 0.024;
    const step = mesh(new THREE.BoxGeometry(0.142, 0.024, 0.036), s % 2 === 0 ? ivoryMat : whiteMat, true, true);
    step.position.set(0, sy, sz);
    gazebo.add(step);
  }
  for (const side of [-1, 1]) {
    const cheek = mesh(new THREE.BoxGeometry(0.020, 0.092, 0.115), whiteMat, true, true);
    cheek.position.set(side * 0.080, 0.052, 0.295);
    gazebo.add(cheek);
    const newel = mesh(new THREE.BoxGeometry(0.028, 0.122, 0.028), whiteMat);
    newel.position.set(side * 0.080, 0.068, 0.352);
    gazebo.add(newel);
    const capBall = mesh(new THREE.SphereGeometry(0.012, 6, 5), whiteMat);
    capBall.position.set(side * 0.080, 0.136, 0.352);
    gazebo.add(capBall);
  }

  // 8 Slender White Victorian Columns + Base Plinths + Capitals + Decorative Spandrel Brackets
  const colR = 0.242;
  const colH = 0.285;
  const colPts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const ang = octRot + (i / 8) * Math.PI * 2;
    const cx = Math.sin(ang) * colR;
    const cz = Math.cos(ang) * colR;
    colPts.push([cx, cz]);

    const cBase = mesh(new THREE.BoxGeometry(0.026, 0.030, 0.026), whiteMat);
    cBase.position.set(cx, deckY + 0.015, cz);
    cBase.rotation.y = ang;
    gazebo.add(cBase);

    const shaft = mesh(new THREE.CylinderGeometry(0.0085, 0.0105, colH, 10), whiteMat);
    shaft.position.set(cx, deckY + 0.030 + colH * 0.5, cz);
    gazebo.add(shaft);

    const neckRing = mesh(new THREE.TorusGeometry(0.011, 0.003, 5, 10), whiteMat);
    neckRing.rotation.x = Math.PI / 2;
    neckRing.position.set(cx, deckY + colH + 0.012, cz);
    gazebo.add(neckRing);

    const cap = mesh(new THREE.BoxGeometry(0.026, 0.016, 0.026), whiteMat);
    cap.position.set(cx, deckY + colH + 0.026, cz);
    cap.rotation.y = ang;
    gazebo.add(cap);
  }

  // Crisp White Octagonal Balustrades & Spandrel Brackets
  const railH = 0.095;
  const eaveY = deckY + colH + 0.034;
  for (let i = 0; i < 8; i++) {
    const [x0, z0] = colPts[i];
    const [x1, z1] = colPts[(i + 1) % 8];
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    const segAng = Math.atan2(x1 - x0, z1 - z0);

    const frieze = mesh(new THREE.BoxGeometry(0.018, 0.028, segLen), whiteMat);
    frieze.position.set(mx, eaveY + 0.014, mz);
    frieze.rotation.y = segAng;
    gazebo.add(frieze);

    const pA = new THREE.Vector3(x0, eaveY - 0.048, z0);
    const pMidA = new THREE.Vector3(THREE.MathUtils.lerp(x0, x1, 0.24), eaveY, THREE.MathUtils.lerp(z0, z1, 0.24));
    addStrut(gazebo, pA, pMidA, 0.0042, 0.0042, whiteMat, 4);
    const pB = new THREE.Vector3(x1, eaveY - 0.048, z1);
    const pMidB = new THREE.Vector3(THREE.MathUtils.lerp(x1, x0, 0.24), eaveY, THREE.MathUtils.lerp(z1, z0, 0.24));
    addStrut(gazebo, pB, pMidB, 0.0042, 0.0042, whiteMat, 4);

    if (mz > 0.20) continue;

    const topRail = mesh(new THREE.BoxGeometry(0.016, 0.012, segLen), whiteMat);
    topRail.position.set(mx, deckY + railH, mz);
    topRail.rotation.y = segAng;
    gazebo.add(topRail);

    const botRail = mesh(new THREE.BoxGeometry(0.014, 0.010, segLen), whiteMat);
    botRail.position.set(mx, deckY + 0.018, mz);
    botRail.rotation.y = segAng;
    gazebo.add(botRail);

    const bals = 4;
    for (let b = 1; b <= bals; b++) {
      const f = b / (bals + 1);
      const bx = THREE.MathUtils.lerp(x0, x1, f);
      const bz = THREE.MathUtils.lerp(z0, z1, f);
      const bal = mesh(new THREE.CylinderGeometry(0.0036, 0.0042, railH - 0.020, 5), whiteMat);
      bal.position.set(bx, deckY + 0.018 + (railH - 0.020) * 0.5, bz);
      gazebo.add(bal);
    }
  }

  // Authentic 1930 Bandstand Two-Tiered Octagonal Roof (wider gentle lower eaves + crisp louvered clerestory + refined cap!)
  const roofBaseY = eaveY + 0.026;

  const cornice = mesh(new THREE.CylinderGeometry(0.342, 0.295, 0.022, 8), whiteMat, true, true);
  cornice.rotation.y = octRot;
  cornice.position.y = roofBaseY + 0.011;
  gazebo.add(cornice);

  // Wider, graceful lower octagonal hip-roof skirt
  const lowerRoof = mesh(new THREE.CylinderGeometry(0.168, 0.354, 0.112, 8), roofSlate, true, true);
  lowerRoof.rotation.y = octRot;
  lowerRoof.position.y = roofBaseY + 0.022 + 0.056;
  gazebo.add(lowerRoof);

  for (let i = 0; i < 8; i++) {
    const ang = octRot + (i / 8) * Math.PI * 2;
    addStrut(
      gazebo,
      new THREE.Vector3(Math.sin(ang) * 0.356, roofBaseY + 0.022, Math.cos(ang) * 0.356),
      new THREE.Vector3(Math.sin(ang) * 0.170, roofBaseY + 0.134, Math.cos(ang) * 0.170),
      0.0055,
      0.005,
      whiteMat,
      4,
    );
  }

  // Recessed octagonal white-louvered clerestory drum
  const clereY = roofBaseY + 0.134;
  const clereDark = mesh(new THREE.CylinderGeometry(0.150, 0.150, 0.052, 8), roofDark);
  clereDark.rotation.y = octRot;
  clereDark.position.y = clereY + 0.026;
  gazebo.add(clereDark);

  // Crisp white horizontal louver rings + corner mullions
  for (const ly of [0.016, 0.036]) {
    const lRing = mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.006, 8), whiteMat);
    lRing.rotation.y = octRot;
    lRing.position.y = clereY + ly;
    gazebo.add(lRing);
  }
  for (let i = 0; i < 8; i++) {
    const ang = octRot + (i / 8) * Math.PI * 2;
    const cm = mesh(new THREE.BoxGeometry(0.015, 0.056, 0.015), whiteMat);
    cm.position.set(Math.sin(ang) * 0.154, clereY + 0.028, Math.cos(ang) * 0.154);
    cm.rotation.y = ang;
    gazebo.add(cm);
  }

  // Refined proportional upper octagonal cap roof (not overly tall!)
  const upCornice = mesh(new THREE.CylinderGeometry(0.200, 0.170, 0.016, 8), whiteMat);
  upCornice.rotation.y = octRot;
  upCornice.position.y = clereY + 0.060;
  gazebo.add(upCornice);

  const upperRoof = mesh(new THREE.ConeGeometry(0.206, 0.108, 8), roofSlate, true, true);
  upperRoof.rotation.y = octRot;
  upperRoof.position.y = clereY + 0.068 + 0.054;
  gazebo.add(upperRoof);

  for (let i = 0; i < 8; i++) {
    const ang = octRot + (i / 8) * Math.PI * 2;
    addStrut(
      gazebo,
      new THREE.Vector3(Math.sin(ang) * 0.206, clereY + 0.068, Math.cos(ang) * 0.206),
      new THREE.Vector3(0, clereY + 0.176, 0),
      0.005,
      0.0035,
      whiteMat,
      4,
    );
  }

  const finY = clereY + 0.176;
  const finBase = mesh(new THREE.SphereGeometry(0.017, 8, 6), whiteMat);
  finBase.position.y = finY + 0.009;
  gazebo.add(finBase);
  const finSpire = mesh(new THREE.ConeGeometry(0.0085, 0.082, 8), whiteMat);
  finSpire.position.y = finY + 0.056;
  gazebo.add(finSpire);

  g.add(gazebo);

  // 3. Asymmetric Grand Yellow / Golden Rain Trees (노란 레인트리) Framing Bandstand Hill!
  const goldenHero = makeRainTree({
    height: 0.90,
    spread: 0.46,
    trunkRadius: 0.044,
    seed: 1401,
    trunkMat: barkDark,
    leafMats: goldLeafMats,
    puffs: 9,
    boughs: 4,
    buttresses: 3,
    leanX: -0.04,
    leanZ: -0.03,
  });
  goldenHero.position.set(-0.48, 0.038, -0.22);
  g.add(goldenHero);

  // Companion wider-spreading Golden Rain Tree tucked back-right + emerald heritage accent behind knoll
  const goldenBackR = makeRainTree({
    height: 0.72,
    spread: 0.40,
    trunkRadius: 0.036,
    seed: 1423,
    trunkMat: barkDark,
    leafMats: [goldDeep, goldMid, goldBright, goldSun],
    puffs: 8,
    boughs: 4,
    leanX: 0.05,
    leanZ: -0.04,
  });
  goldenBackR.position.set(0.42, 0.034, -0.34);
  g.add(goldenBackR);

  // Subtle emerald-green heritage shrub-tree tucked behind the gazebo for rich depth
  addShrub(g, 0.02, 0.042, -0.46, 0.16, 1447, [leafDeep, leafMid, leafBright], 3);

  // Low manicured multi-lobe garden border hedges hugging the hill slope & path entry
  addShrub(g, -0.44, 0.032, 0.14, 0.13, 1459, [leafDeep, leafMid, leafBright], 3);
  addShrub(g, -0.34, 0.025, 0.30, 0.10, 1465, [leafMid, leafBright], 2);
  addShrub(g, 0.44, 0.036, 0.08, 0.12, 1471, [leafDeep, leafMid, goldDeep], 3);
  addShrub(g, 0.36, 0.022, 0.28, 0.095, 1479, [leafMid, leafBright], 2);
  addFernRosette(g, -0.18, 0.026, 0.44, 0.85, 1487, leafBright);
  addFernRosette(g, 0.24, 0.022, 0.46, 0.80, 1493, leafMid);

  g.userData = { kind: 'bandstand' };
  return g as Landmark;
}

// ============================================================================
// 8. NATIONAL ORCHID GARDEN (Grand Colonnade of 5 Golden Orchid Arches Along
//    Curving Garden Promenade + Colorful Terraced Orchid Beds + Architectural Cool House)
// ============================================================================

export function buildOrchid(): Landmark {
  const g = new THREE.Group();

  const lawnMat = stdMat(P.grassLawn, { roughness: 0.9, metalness: 0 });
  const sandstone = stdMat(P.sandstone, { roughness: 0.85, metalness: 0 });
  const limestone = stdMat(P.limestone, { roughness: 0.85, metalness: 0 });
  const gravelMat = stdMat(P.gravel, { roughness: 0.88, metalness: 0 });
  const earthMat = stdMat(P.earth, { roughness: 0.92, metalness: 0 });
  const brassGold = stdMat(P.brassGold, { roughness: 0.34, metalness: 0.74 });
  const whiteSteel = stdMat(P.whiteWall, { roughness: 0.48, metalness: 0.22 });
  const consGlass = glassMat(P.glassTint, 0.40);
  const leafDeep = stdMat(P.leafDeep, { roughness: 0.9, metalness: 0 });
  const leafMid = stdMat(P.leafMid, { roughness: 0.9, metalness: 0 });
  const leafBright = stdMat(P.leafBright, { roughness: 0.9, metalness: 0 });
  const leafOlive = stdMat(P.leafOlive, { roughness: 0.9, metalness: 0 });
  const leafMats = [leafDeep, leafMid, leafBright, leafOlive];

  const oMagenta = stdMat(P.orchidMagenta, { roughness: 0.62, metalness: 0 });
  const oViolet = stdMat(P.orchidViolet, { roughness: 0.62, metalness: 0 });
  const oGold = stdMat(P.orchidGold, { roughness: 0.58, metalness: 0 });
  const oBlush = stdMat(P.orchidBlush, { roughness: 0.60, metalness: 0 });
  const orchidMats = [oMagenta, oViolet, oGold, oBlush];

  // 1. Thin manicured garden lawn + smooth curving warm gravel promenade with inset flagstones!
  const groundGeo = makeLightweightPadGeo(
    [
      [-0.66, -0.32],
      [-0.26, -0.60],
      [0.36, -0.58],
      [0.68, -0.20],
      [0.66, 0.34],
      [0.20, 0.62],
      [-0.44, 0.58],
      [-0.68, 0.16],
    ],
    0.012,
    0.045,
    3,
  );
  g.add(mesh(groundGeo, lawnMat, false, true));

  const walkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.016, 0.54),
    new THREE.Vector3(-0.28, 0.016, 0.20),
    new THREE.Vector3(-0.20, 0.016, -0.14),
    new THREE.Vector3(-0.10, 0.016, -0.46),
  ]);

  // Continuous smooth curving gravel walkway bed
  const pathBedGeo = makeLightweightPadGeo(
    [
      [-0.46, 0.54],
      [-0.22, 0.54],
      [-0.16, 0.18],
      [-0.08, -0.16],
      [0.02, -0.48],
      [-0.22, -0.48],
      [-0.32, -0.14],
      [-0.40, 0.20],
    ],
    0.016,
    0.010,
    3,
  );
  g.add(mesh(pathBedGeo, gravelMat, false, true));

  // Natural warm-sandstone inset stepping flagstones along the center of the path
  for (let i = 0; i < 10; i++) {
    const u = 0.05 + (i / 9) * 0.90;
    const p = walkCurve.getPoint(u);
    const tan = walkCurve.getTangent(u);
    const slab = mesh(new THREE.BoxGeometry(0.175, 0.008, 0.058), i % 2 === 0 ? sandstone : limestone, false, true);
    slab.position.set(p.x, 0.019, p.z);
    slab.rotation.y = Math.atan2(tan.x, tan.z);
    g.add(slab);
  }

  // 2. GRAND COLONNADE OF 5 GOLDEN ORCHID ARCHES (taller, clearer gleaming brass curves + graceful orchid garlands!)
  const archUs = [0.08, 0.29, 0.50, 0.71, 0.92];
  const archSpan = 0.175;
  const archWallH = 0.27;
  const archCrownR = 0.195; // Total arch height ~0.465 -> proud readable silhouette!
  const purlinRings: THREE.Vector3[][] = [[], [], []];
  const rng = createRng(1601);

  const makeOrchidClusterGeo = (r: number, seed: number) =>
    makeOrganicPuffGeo(r, seed, 1.15, 0.92, 1.08, 0.20, 0, 0);

  for (let ai = 0; ai < archUs.length; ai++) {
    const u = archUs[ai];
    const center = walkCurve.getPoint(u);
    const tan = walkCurve.getTangent(u).normalize();
    const right = new THREE.Vector3(-tan.z, 0, tan.x).normalize();

    const archPts: THREE.Vector3[] = [];
    const halfSegs = 12;
    archPts.push(center.clone().addScaledVector(right, -archSpan).setY(0.016));
    archPts.push(center.clone().addScaledVector(right, -archSpan).setY(archWallH));
    for (let s = 1; s < halfSegs; s++) {
      const a = Math.PI - (s / halfSegs) * Math.PI;
      const ox = Math.cos(a) * archSpan;
      const oy = archWallH + Math.sin(a) * archCrownR;
      archPts.push(center.clone().addScaledVector(right, ox).setY(oy));
    }
    archPts.push(center.clone().addScaledVector(right, archSpan).setY(archWallH));
    archPts.push(center.clone().addScaledVector(right, archSpan).setY(0.016));

    const archCurve = new THREE.CatmullRomCurve3(archPts, false, 'centripetal');
    // Lustrous golden brass main arch tube (clearly readable golden frame!)
    g.add(mesh(makeTaperedTubeGeo(archCurve, 18, 0.014, 0.014, 5, false, false), brassGold));

    // Delicate golden apex finial bud crowning each arch
    const apex = archCurve.getPoint(0.5);
    const fin = mesh(new THREE.OctahedronGeometry(0.018, 0), brassGold);
    fin.scale.set(0.75, 1.45, 0.75);
    fin.position.set(apex.x, apex.y + 0.022, apex.z);
    g.add(fin);

    // Cut-stone plinth boots at arch feet
    for (const side of [-1, 1]) {
      const fp = center.clone().addScaledVector(right, side * archSpan);
      const foot = mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.042, 6), limestone);
      foot.position.set(fp.x, 0.032, fp.z);
      g.add(foot);
    }

    purlinRings[0].push(archCurve.getPoint(0.28));
    purlinRings[1].push(archCurve.getPoint(0.50));
    purlinRings[2].push(archCurve.getPoint(0.72));

    // Organic cascading orchid raceme garlands (elongated drooping floret clusters + vibrant crest sprays!)
    const drapeUs = [0.22, 0.38, 0.62, 0.78];
    for (let di = 0; di < drapeUs.length; di++) {
      const dp = archCurve.getPoint(drapeUs[di]);
      const lf = mesh(
        makeOrganicPuffGeo(0.028 + rng() * 0.008, 1700 + ai * 31 + di * 7, 1.25, 0.68, 1.1, 0.18, 0, 0),
        leafMats[(ai + di) % leafMats.length],
        true,
        false,
      );
      lf.position.set(dp.x + (rng() - 0.5) * 0.014, dp.y - 0.004, dp.z + (rng() - 0.5) * 0.014);
      g.add(lf);

      const blMat = orchidMats[(ai + di) % orchidMats.length];
      const blTop = mesh(
        makeOrganicPuffGeo(0.025 + rng() * 0.005, 1900 + ai * 19 + di * 11, 0.92, 1.35, 0.92, 0.18, 0, 0),
        blMat,
        false,
        false,
      );
      const ox = (rng() - 0.5) * 0.024;
      const oz = (rng() - 0.5) * 0.024;
      blTop.position.set(dp.x + ox, dp.y - 0.006, dp.z + oz);
      g.add(blTop);

      const blTip = mesh(
        makeOrganicPuffGeo(0.017, 1950 + ai * 17 + di * 13, 0.85, 1.45, 0.85, 0.18, 0, 0),
        orchidMats[(ai + di + 2) % orchidMats.length],
        false,
        false,
      );
      blTip.position.set(dp.x + ox * 1.15, dp.y - 0.032, dp.z + oz * 1.15);
      g.add(blTip);
    }
  }

  // Longitudinal brass trellis purlins with subtle trailing orchid sprays bridging between arches
  for (let pi = 0; pi < purlinRings.length; pi++) {
    const pCurve = new THREE.CatmullRomCurve3(purlinRings[pi]);
    g.add(mesh(makeTaperedTubeGeo(pCurve, 12, 0.0075, 0.0075, 4, true, true), brassGold));
    if (pi !== 1) {
      for (const u of [0.18, 0.44, 0.72]) {
        const pt = pCurve.getPoint(u);
        const bl = mesh(makeOrganicPuffGeo(0.020, 1980 + pi * 29 + Math.round(u * 100), 0.85, 1.45, 0.85, 0.18, 0, 0), orchidMats[(pi + Math.round(u * 10)) % orchidMats.length], false, false);
        bl.position.set(pt.x, pt.y - 0.016, pt.z);
        g.add(bl);
      }
    }
  }

  // 3. Lush Multi-Tiered Stone-Edged Orchid Flowerbeds (색색 난초 화단)!
  const addOrchidBed = (
    ptsXZ: Array<[number, number]>,
    h: number,
    bloomAnchors: Array<[number, number, number]>,
    seedBase: number,
  ) => {
    g.add(mesh(makeLightweightPadGeo(ptsXZ, h, 0.018, 2), limestone, true, true));
    let cx = 0;
    let cz = 0;
    for (const [px, pz] of ptsXZ) {
      cx += px;
      cz += pz;
    }
    cx /= ptsXZ.length;
    cz /= ptsXZ.length;
    const innerPts: Array<[number, number]> = ptsXZ.map(([x, z]) => [cx + (x - cx) * 0.84, cz + (z - cz) * 0.84]);
    g.add(mesh(makeLightweightPadGeo(innerPts, h + 0.006, 0.008, 2), earthMat, false, true));

    bloomAnchors.forEach(([bx, bz, r], idx) => {
      const bush = mesh(
        makeOrganicPuffGeo(r, seedBase + idx * 17, 1.24, 0.60, 1.14, 0.14, 1, 0.36),
        leafMats[idx % leafMats.length],
        true,
        true,
      );
      bush.position.set(bx, h + r * 0.34, bz);
      g.add(bush);

      // Rich cascading multi-colored orchid blossom mounds
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + idx * 0.9;
        const dist = k === 0 ? 0 : r * 0.48;
        const fl = mesh(
          makeOrchidClusterGeo(0.025 + (k % 2) * 0.007, seedBase + 100 + idx * 13 + k),
          orchidMats[(idx + k) % orchidMats.length],
          false,
          false,
        );
        fl.position.set(bx + Math.cos(a) * dist, h + r * (k === 0 ? 0.86 : 0.62), bz + Math.sin(a) * dist);
        g.add(fl);
      }
    });
  };

  addOrchidBed(
    [
      [-0.64, 0.04],
      [-0.46, 0.08],
      [-0.48, 0.44],
      [-0.62, 0.34],
    ],
    0.046,
    [
      [-0.55, 0.16, 0.068],
      [-0.56, 0.30, 0.064],
    ],
    2101,
  );

  addOrchidBed(
    [
      [-0.12, 0.22],
      [0.24, 0.18],
      [0.36, 0.44],
      [0.08, 0.56],
      [-0.14, 0.46],
    ],
    0.052,
    [
      [0.02, 0.30, 0.078],
      [0.18, 0.32, 0.074],
      [0.10, 0.46, 0.068],
      [-0.04, 0.42, 0.060],
    ],
    2201,
  );

  addOrchidBed(
    [
      [-0.56, -0.36],
      [-0.36, -0.44],
      [-0.38, -0.08],
      [-0.58, -0.10],
    ],
    0.044,
    [
      [-0.47, -0.28, 0.070],
      [-0.48, -0.16, 0.062],
    ],
    2301,
  );

  // Balanced garden framing: leaning left-edge ornamental palm + back-right tropical foliage + miniature stone reflection basin!
  const gardenPalmL = makeArtisanPalm(0.52, -0.15, -0.06, 2401, stdMat(P.barkMid, { roughness: 0.8 }), [leafMid, leafBright, leafOlive], 6);
  gardenPalmL.position.set(-0.54, 0.012, -0.34);
  g.add(gardenPalmL);

  const gardenPalmR = makeArtisanPalm(0.46, 0.12, -0.06, 2411, stdMat(P.barkMid, { roughness: 0.8 }), [leafDeep, leafMid, leafBright], 5);
  gardenPalmR.position.set(0.48, 0.012, -0.40);
  g.add(gardenPalmR);

  addShrub(g, 0.08, 0.012, -0.46, 0.12, 2423, [leafDeep, leafMid, leafBright], 2);
  addShrub(g, 0.54, 0.012, 0.14, 0.10, 2437, [leafMid, leafBright, leafOlive], 2);
  addFernRosette(g, 0.36, 0.016, 0.36, 0.88, 2447, leafBright);

  // Miniature cut-stone reflection pool / orchid fountain basin beside front-right flowerbed!
  const basinRim = mesh(new THREE.TorusGeometry(0.078, 0.012, 4, 14), limestone, true, true);
  basinRim.rotation.x = Math.PI / 2;
  basinRim.position.set(0.42, 0.028, 0.24);
  g.add(basinRim);
  const basinWater = mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.012, 14), stdMat(P.waterBed, { roughness: 0.35 }), false, true);
  basinWater.position.set(0.42, 0.022, 0.24);
  g.add(basinWater);
  const basinGloss = mesh(new THREE.CylinderGeometry(0.070, 0.070, 0.004, 14), stdMat(P.waterSurf, { roughness: 0.12, metalness: 0, transparent: true, opacity: 0.85 }), false, false);
  basinGloss.position.set(0.42, 0.030, 0.24);
  g.add(basinGloss);

  // Spur stepping stones linking the main golden-arch promenade to the conservatory entry portico
  for (const [sx, sz] of [[-0.08, -0.04], [0.00, -0.08]]) {
    const step = mesh(new THREE.BoxGeometry(0.068, 0.008, 0.072), sandstone, false, true);
    step.position.set(sx, 0.017, sz);
    step.rotation.y = -0.22;
    g.add(step);
  }

  // 4. Architectural Miniature Glass Conservatory / Cool House (작은 온실) on the right!
  const gh = new THREE.Group();
  gh.position.set(0.30, 0.014, -0.14);
  gh.rotation.y = -0.22;

  const ghW = 0.44;
  const ghD = 0.32;
  const wallH = 0.165;
  const plinthH = 0.055;
  const vaultR = ghD * 0.5;

  const ghPlinth = mesh(new THREE.BoxGeometry(ghW + 0.03, plinthH, ghD + 0.03), sandstone, true, true);
  ghPlinth.position.y = plinthH * 0.5;
  gh.add(ghPlinth);
  const ghCoping = mesh(new THREE.BoxGeometry(ghW + 0.042, 0.012, ghD + 0.042), limestone, true, true);
  ghCoping.position.y = plinthH + 0.006;
  gh.add(ghCoping);

  // Lush tall interior orchid & fern botanical terrace glowing visibly inside the glasshouse!
  const innerBed = mesh(new THREE.BoxGeometry(ghW - 0.06, 0.026, ghD - 0.06), earthMat, false, true);
  innerBed.position.y = plinthH + 0.014;
  gh.add(innerBed);

  const innerMounds: Array<[number, number, number, number]> = [
    [-0.10, -0.02, 0.095, 0],
    [0.03, 0.02, 0.108, 1],
    [0.14, -0.04, 0.082, 2],
    [-0.02, -0.07, 0.084, 3],
  ];
  for (const [ix, iz, ir, idx] of innerMounds) {
    const plant = mesh(makeOrganicPuffGeo(ir, 2500 + idx * 19, 1.05, 1.18, 1.0, 0.15, 1, 0.25), leafMats[idx], false, false);
    plant.position.set(ix, plinthH + 0.02 + ir * 0.85, iz);
    gh.add(plant);
    // Vivid bright orchid blooms perched high inside the vault
    const bloom = mesh(makeOrchidClusterGeo(0.034, 2600 + idx * 13), orchidMats[idx % orchidMats.length], false, false);
    bloom.position.set(ix + 0.015, plinthH + 0.05 + ir * 1.55, iz + 0.02);
    gh.add(bloom);
  }
  addFernRosette(gh, 0.0, plinthH + 0.15, 0.0, 1.0, 2650, leafBright);

  // Clear glazed walls + smooth 32-segment barrel-vaulted glass roof
  const glassWalls = mesh(new THREE.BoxGeometry(ghW - 0.006, wallH, ghD - 0.006), consGlass, false, false);
  glassWalls.position.y = plinthH + 0.010 + wallH * 0.5;
  gh.add(glassWalls);

  const vaultY = plinthH + 0.010 + wallH;
  const vaultGlassGeo = new THREE.CylinderGeometry(vaultR - 0.003, vaultR - 0.003, ghW - 0.006, 24, 1, true, 0, Math.PI);
  vaultGlassGeo.rotateZ(Math.PI / 2);
  const vaultGlass = mesh(vaultGlassGeo, consGlass, false, false);
  vaultGlass.position.y = vaultY;
  gh.add(vaultGlass);

  const gableSemi = new THREE.Shape();
  gableSemi.absarc(0, 0, vaultR - 0.004, 0, Math.PI, false);
  gableSemi.closePath();
  const gableGlassGeo = new THREE.ExtrudeGeometry(gableSemi, {
    depth: 0.006,
    curveSegments: 10,
    bevelEnabled: false,
  });
  gableGlassGeo.rotateY(Math.PI / 2);
  for (const gx of [-ghW * 0.5, ghW * 0.5 - 0.006]) {
    const gg = mesh(gableGlassGeo, consGlass, false, false);
    gg.position.set(gx, vaultY, 0);
    gh.add(gg);
  }

  // Crisp Dense White Steel Conservatory Ribs (7 arches + purlins + mullions + ridge crest)
  const ribCount = 7;
  const archRibGeo = new THREE.TorusGeometry(vaultR + 0.002, 0.0052, 4, 14, Math.PI);
  archRibGeo.rotateY(Math.PI / 2);

  for (let i = 0; i < ribCount; i++) {
    const rx = -ghW * 0.5 + (i / (ribCount - 1)) * ghW;
    const rib = mesh(archRibGeo, whiteSteel, true, false);
    rib.position.set(rx, vaultY, 0);
    gh.add(rib);

    for (const sz of [-vaultR, vaultR]) {
      const col = mesh(new THREE.BoxGeometry(0.010, wallH + 0.008, 0.010), whiteSteel);
      col.position.set(rx, plinthH + 0.010 + wallH * 0.5, sz);
      gh.add(col);
    }
  }

  for (const sz of [-vaultR, vaultR]) {
    const eaveBeam = mesh(new THREE.BoxGeometry(ghW + 0.014, 0.012, 0.012), whiteSteel);
    eaveBeam.position.set(0, vaultY, sz);
    gh.add(eaveBeam);
    const transom = mesh(new THREE.BoxGeometry(ghW + 0.008, 0.008, 0.008), whiteSteel);
    transom.position.set(0, plinthH + 0.010 + wallH * 0.5, sz);
    gh.add(transom);
  }
  for (const ang of [Math.PI * 0.22, Math.PI * 0.5, Math.PI * 0.78]) {
    const purlin = mesh(new THREE.BoxGeometry(ghW + 0.012, 0.0085, 0.0085), whiteSteel);
    purlin.position.set(0, vaultY + Math.sin(ang) * (vaultR + 0.003), Math.cos(ang) * (vaultR + 0.003));
    gh.add(purlin);
  }
  const crest = mesh(new THREE.BoxGeometry(ghW + 0.018, 0.016, 0.006), whiteSteel);
  crest.position.set(0, vaultY + vaultR + 0.010, 0);
  gh.add(crest);

  for (const gx of [-ghW * 0.5, ghW * 0.5]) {
    for (const mz of [-0.075, 0, 0.075]) {
      const topH = Math.sqrt(Math.max(0, vaultR * vaultR - mz * mz));
      const mul = mesh(new THREE.BoxGeometry(0.008, wallH + topH, 0.008), whiteSteel);
      mul.position.set(gx, plinthH + 0.010 + (wallH + topH) * 0.5, mz);
      gh.add(mul);
    }
  }

  // Arched entry vestibule projecting toward the garden path
  const port = new THREE.Group();
  port.position.set(-ghW * 0.5 - 0.042, 0, 0);
  const portStep = mesh(new THREE.BoxGeometry(0.095, 0.022, 0.145), limestone, true, true);
  portStep.position.y = 0.011;
  port.add(portStep);
  for (const pz of [-0.056, 0.056]) {
    const post = mesh(new THREE.BoxGeometry(0.011, 0.19, 0.011), whiteSteel);
    post.position.set(-0.035, 0.115, pz);
    port.add(post);
  }
  const portArch = mesh(new THREE.TorusGeometry(0.058, 0.0055, 4, 12, Math.PI), whiteSteel);
  portArch.rotation.y = Math.PI / 2;
  portArch.position.set(-0.035, 0.21, 0);
  port.add(portArch);
  const portRoof = mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.088, 12, 1, true, 0, Math.PI), consGlass, false, false);
  portRoof.rotation.z = Math.PI / 2;
  portRoof.position.set(0.008, 0.21, 0);
  port.add(portRoof);
  gh.add(port);

  g.add(gh);

  g.userData = { kind: 'orchid' };
  return g as Landmark;
}
