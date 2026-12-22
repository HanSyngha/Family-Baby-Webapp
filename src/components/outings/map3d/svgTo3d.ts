// Fast SVG path (M/L/Z) -> Three.js 3D extruded slabs, ribbons, and tree-scatter utilities.
// Map coordinates (x right, y down) map to Three.js world (X = (x - cx) * scale, Z = (y - cy) * scale, Y up).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ZoneShape } from '../types';

export interface MapTransform {
  cx: number;
  cy: number;
  scale: number;
}

export function makeTransform(viewBox: readonly [number, number, number, number], targetSpan = 42): MapTransform {
  const [vx, vy, vw, vh] = viewBox;
  const maxDim = Math.max(vw, vh, 1);
  return {
    cx: vx + vw * 0.5,
    cy: vy + vh * 0.5,
    scale: targetSpan / maxDim,
  };
}

export function toWorldXZ(x: number, y: number, tf: MapTransform): [number, number] {
  return [(x - tf.cx) * tf.scale, (y - tf.cy) * tf.scale];
}

export interface PolyRing {
  pts: [number, number][];
  closed: boolean;
  area: number; // signed area
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Parse SVG path string using M/L/Z commands into rings in world (X, Z) coordinates. */
export function parseSvgRings(d: string, tf: MapTransform): PolyRing[] {
  const rings: PolyRing[] = [];
  let i = 0;
  const len = d.length;
  let cur: [number, number][] | null = null;
  let closed = false;

  const pushRing = () => {
    if (!cur || cur.length < 2) {
      cur = null;
      return;
    }
    // Remove consecutive duplicate points
    const pts: [number, number][] = [cur[0]];
    for (let k = 1; k < cur.length; k++) {
      const prev = pts[pts.length - 1];
      const p = cur[k];
      if (Math.abs(p[0] - prev[0]) > 1e-4 || Math.abs(p[1] - prev[1]) > 1e-4) {
        pts.push(p);
      }
    }
    if (closed && pts.length > 2) {
      const f = pts[0];
      const l = pts[pts.length - 1];
      if (Math.abs(f[0] - l[0]) < 1e-4 && Math.abs(f[1] - l[1]) < 1e-4) {
        pts.pop();
      }
    }
    if (pts.length >= (closed ? 3 : 2)) {
      let area = 0;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        const [x1, y1] = pts[k];
        if (x1 < minX) minX = x1;
        if (x1 > maxX) maxX = x1;
        if (y1 < minY) minY = y1;
        if (y1 > maxY) maxY = y1;
        const [x2, y2] = pts[(k + 1) % pts.length];
        area += x1 * y2 - x2 * y1;
      }
      rings.push({ pts, closed, area: area * 0.5, minX, maxX, minY, maxY });
    }
    cur = null;
    closed = false;
  };

  const skipSep = () => {
    while (i < len) {
      const c = d.charCodeAt(i);
      if (c === 32 || c === 44 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };

  const readNum = (): number | null => {
    skipSep();
    if (i >= len) return null;
    const start = i;
    if (d[i] === '-' || d[i] === '+') i++;
    let hasDigit = false;
    while (i < len && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) {
      i++;
      hasDigit = true;
    }
    if (i < len && d[i] === '.') {
      i++;
      while (i < len && d.charCodeAt(i) >= 48 && d.charCodeAt(i) <= 57) {
        i++;
        hasDigit = true;
      }
    }
    if (!hasDigit) {
      i = start;
      return null;
    }
    return parseFloat(d.slice(start, i));
  };

  while (i < len) {
    skipSep();
    if (i >= len) break;
    const ch = d[i];
    if (ch === 'M' || ch === 'm') {
      pushRing();
      i++;
      cur = [];
      closed = false;
    } else if (ch === 'L' || ch === 'l') {
      i++;
      if (!cur) cur = [];
    } else if (ch === 'Z' || ch === 'z') {
      i++;
      closed = true;
      pushRing();
    } else {
      const x = readNum();
      const y = readNum();
      if (x === null || y === null) {
        i++;
        continue;
      }
      if (!cur) cur = [];
      cur.push(toWorldXZ(x, y, tf));
    }
  }
  pushRing();
  return rings;
}

export function pointInRing(x: number, y: number, ring: PolyRing): boolean {
  if (x < ring.minX || x > ring.maxX || y < ring.minY || y > ring.maxY) return false;
  const pts = ring.pts;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Convert closed rings into THREE.Shape[] with proper even-odd hole nesting.
 * Note: Shapes live in 2D (x, -z) so that rotating X by -PI/2 maps (x, y_shape, depth) -> (x, depth, -y_shape) = (x, depth, z)!
 */
function ringsToShapes(rings: PolyRing[], minAbsArea = 0.002): THREE.Shape[] {
  const closed = rings.filter(r => r.pts.length >= 3 && Math.abs(r.area) >= minAbsArea);
  if (closed.length === 0) return [];

  // Sort largest absolute area first so parents precede holes
  closed.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));

  const depthOf: number[] = new Array(closed.length).fill(0);
  const parentOf: number[] = new Array(closed.length).fill(-1);

  for (let i = 0; i < closed.length; i++) {
    const sample = closed[i].pts[0];
    for (let j = i - 1; j >= 0; j--) {
      if (pointInRing(sample[0], sample[1], closed[j])) {
        parentOf[i] = j;
        depthOf[i] = depthOf[j] + 1;
        break;
      }
    }
  }

  const shapeByIdx = new Map<number, THREE.Shape>();
  const shapes: THREE.Shape[] = [];

  for (let i = 0; i < closed.length; i++) {
    const r = closed[i];
    if (depthOf[i] % 2 === 0) {
      const sh = new THREE.Shape();
      sh.moveTo(r.pts[0][0], -r.pts[0][1]);
      for (let k = 1; k < r.pts.length; k++) sh.lineTo(r.pts[k][0], -r.pts[k][1]);
      sh.closePath();
      shapeByIdx.set(i, sh);
      shapes.push(sh);
    } else {
      const p = parentOf[i];
      const host = shapeByIdx.get(p);
      if (host) {
        const hole = new THREE.Path();
        hole.moveTo(r.pts[0][0], -r.pts[0][1]);
        for (let k = 1; k < r.pts.length; k++) hole.lineTo(r.pts[k][0], -r.pts[k][1]);
        hole.closePath();
        host.holes.push(hole);
      }
    }
  }
  return shapes;
}

/** Build a single merged ExtrudeGeometry (or flat ShapeGeometry if height <= 0) from an SVG path string.
 * Placed with bottom at yBase and top at yBase + height.
 */
export function buildExtrudedLayer(
  d: string | undefined,
  tf: MapTransform,
  height: number,
  yBase = 0,
  minAbsArea = 0.002,
  ringFilter?: (r: PolyRing) => boolean,
): THREE.BufferGeometry | null {
  if (!d) return null;
  const rings = parseSvgRings(d, tf);
  const shapes = ringsToShapes(ringFilter ? rings.filter(ringFilter) : rings, minAbsArea);
  if (shapes.length === 0) return null;

  let geo: THREE.BufferGeometry;
  if (height > 0.001) {
    geo = new THREE.ExtrudeGeometry(shapes, {
      depth: height,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
  } else {
    geo = new THREE.ShapeGeometry(shapes, 1);
  }
  // Rotate so shape (x, -z) + extrude +z_local becomes world (x, y_up, z)
  geo.rotateX(-Math.PI / 2);
  if (yBase !== 0) geo.translate(0, yBase, 0);
  return geo;
}

/** Build a single merged flat ribbon BufferGeometry along SVG polylines (roads, rivers, MRT, skyway). */
export function buildLineRibbon(
  d: string | undefined,
  tf: MapTransform,
  halfWidth: number,
  y: number,
  thickness = 0,
): THREE.BufferGeometry | null {
  if (!d) return null;
  const rings = parseSvgRings(d, tf);
  if (rings.length === 0) return null;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vCount = 0;

  const addQuad = (
    ax: number, az: number, bx: number, bz: number,
    cx: number, cz: number, dx: number, dz: number,
    yTop: number,
  ) => {
    const base = vCount;
    positions.push(
      ax, yTop, az,
      bx, yTop, bz,
      cx, yTop, cz,
      dx, yTop, dz,
    );
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    vCount += 4;
  };

  const yTop = y + thickness;
  for (const r of rings) {
    const pts = r.pts;
    const count = r.closed ? pts.length : pts.length - 1;
    for (let k = 0; k < count; k++) {
      const [x1, z1] = pts[k];
      const [x2, z2] = pts[(k + 1) % pts.length];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1e-4) continue;
      const nx = (-dz / segLen) * halfWidth;
      const nz = (dx / segLen) * halfWidth;
      // Extend endpoints slightly for seamless round-ish joins
      const ex = (dx / segLen) * (halfWidth * 0.45);
      const ez = (dz / segLen) * (halfWidth * 0.45);
      addQuad(
        x1 - ex + nx, z1 - ez + nz,
        x1 - ex - nx, z1 - ez - nz,
        x2 + ex + nx, z2 + ez + nz,
        x2 + ex - nx, z2 + ez - nz,
        yTop,
      );
    }
  }

  if (vCount === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Build a crisp outline border ribbon around closed polygon rings (for glowing zone borders). */
export function buildOutlineRibbon(
  d: string | undefined,
  tf: MapTransform,
  halfWidth: number,
  y: number,
): THREE.BufferGeometry | null {
  return buildLineRibbon(d, tf, halfWidth, y, 0);
}

/** Build 3D highlight slab + border ribbon for a Venue ZoneShape. */
export function buildZoneGeometry(
  shape: ZoneShape,
  tf: MapTransform,
  slabHeight = 0.16,
  borderWidth = 0.14,
): { slab: THREE.BufferGeometry | null; border: THREE.BufferGeometry | null } {
  if (shape.kind === 'path') {
    const slab = buildExtrudedLayer(shape.d, tf, slabHeight, 0, 0.0005);
    const border = buildOutlineRibbon(shape.d, tf, borderWidth, slabHeight + 0.015);
    return { slab, border };
  }
  if (shape.kind === 'stroke') {
    const w = Math.max(borderWidth * 1.4, shape.width * tf.scale * 0.75);
    const slab = buildLineRibbon(shape.d, tf, w, slabHeight * 0.65, 0);
    const border = buildLineRibbon(shape.d, tf, w * 1.35, slabHeight * 0.55, 0);
    return { slab, border };
  }
  if (shape.kind === 'circle' || shape.kind === 'ellipse') {
    const [wx, wz] = toWorldXZ(shape.cx, shape.cy, tf);
    const rx = (shape.kind === 'circle' ? shape.r : shape.rx) * tf.scale;
    const rz = (shape.kind === 'circle' ? shape.r : shape.ry) * tf.scale;
    const sh = new THREE.Shape();
    sh.absellipse(0, 0, rx, rz, 0, Math.PI * 2, false, 0);
    const slab = new THREE.ExtrudeGeometry(sh, { depth: slabHeight, bevelEnabled: false, curveSegments: 20 });
    slab.rotateX(-Math.PI / 2);
    if (shape.kind === 'ellipse' && shape.rot) slab.rotateY(-(shape.rot * Math.PI) / 180);
    slab.translate(wx, 0, wz);

    const ringGeo = new THREE.RingGeometry(Math.max(0.05, rx - borderWidth), rx + borderWidth, 28);
    ringGeo.rotateX(-Math.PI / 2);
    ringGeo.scale(1, 1, rz / Math.max(0.05, rx));
    if (shape.kind === 'ellipse' && shape.rot) ringGeo.rotateY(-(shape.rot * Math.PI) / 180);
    ringGeo.translate(wx, slabHeight + 0.015, wz);
    return { slab, border: ringGeo };
  }
  return { slab: null, border: null };
}

/** Deterministic PRNG for repeatable tree scatter */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sample deterministic world (x, z, scale) positions inside SVG wood/green polygons for instanced trees. */
/** 지붕 색(선형): 연한 테라코타·회색·베이지 */
const ROOFS = [[0.46, 0.25, 0.17], [0.36, 0.37, 0.38], [0.52, 0.46, 0.37], [0.42, 0.42, 0.41]];

/** 건물 윤곽마다 높이를 다르게 세워 하나로 합친다(1드로콜). 높이는 바닥 넓이와 고정 난수로 정한다. */
export function buildBuildingBlocks(
  d: string | undefined,
  tf: MapTransform,
  yBase: number,
  minH: number,
  maxH: number,
): THREE.BufferGeometry | null {
  if (!d) return null;
  const shapes = ringsToShapes(parseSvgRings(d, tf), 0.004);
  if (!shapes.length) return null;
  const rand = mulberry32(911);
  const geos = shapes.map(sh => {
    const area = Math.abs(THREE.ShapeUtils.area(sh.getPoints(1)));
    const k = Math.min(1, Math.sqrt(area) / 1.4);
    const h = minH + (maxH - minH) * k * (0.35 + 0.65 * rand());
    const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, yBase, 0);
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    const tint = 0.5 + rand() * 0.1, warm = 0.05 + rand() * 0.03;
    const roof = ROOFS[Math.floor(rand() * ROOFS.length)];
    const c = new Float32Array(n * 3);
    const nr = g.getAttribute('normal');
    for (let i = 0; i < n; i++) {
      const top = nr.getY(i) > 0.9;
      c[i * 3] = top ? roof[0] : tint + warm; c[i * 3 + 1] = top ? roof[1] : tint; c[i * 3 + 2] = top ? roof[2] : tint - warm;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  });
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/** 경로 안쪽에 고르게 점을 뿌린다. exclude 경로 안이나 avoid 원 안은 뺀다. */
export function sampleTreePositions(
  d: string | undefined,
  tf: MapTransform,
  maxTrees: number,
  seed = 1337,
  avoidPoints?: [number, number, number][], // [wx, wz, minRadius]
  opts: { exclude?: (string | undefined)[]; ringFilter?: (r: PolyRing) => boolean; minDist?: number } = {},
): [number, number, number][] {
  if (!d || maxTrees <= 0) return [];
  let rings = parseSvgRings(d, tf).filter(r => r.pts.length >= 3 && Math.abs(r.area) > 0.03);
  if (opts.ringFilter) rings = rings.filter(opts.ringFilter);
  if (rings.length === 0) return [];
  const exRings = (opts.exclude ?? []).flatMap(e => (e ? parseSvgRings(e, tf).filter(r => r.pts.length >= 3) : []));
  const insideOf = (x: number, z: number, rs: PolyRing[]) => {
    let inside = false;
    for (const r of rs) if (pointInRing(x, z, r)) inside = !inside;
    return inside;
  };

  const rand = mulberry32(seed);
  // 넓은 고리에 더 많이 — 고리를 넓이에 비례해 고른 뒤 그 안에서 뽑는다(빈 곳을 헛돌지 않음)
  const cum: number[] = [];
  let total = 0;
  for (const r of rings) cum.push((total += Math.abs(r.area)));
  const minD = opts.minDist ?? Math.max(0.3, Math.sqrt(total / maxTrees) * 0.62);
  const cell = new Map<string, [number, number][]>();
  const key = (a: number, b: number) => a + ',' + b;

  const out: [number, number, number][] = [];
  const attempts = maxTrees * 8;
  for (let a = 0; a < attempts && out.length < maxTrees; a++) {
    const pick = rand() * total;
    const r = rings[cum.findIndex(c => c >= pick)] ?? rings[0];
    const x = r.minX + rand() * (r.maxX - r.minX);
    const z = r.minY + rand() * (r.maxY - r.minY);
    if (!pointInRing(x, z, r) || !insideOf(x, z, rings)) continue;
    if (avoidPoints?.some(([ax, az, ar]) => (x - ax) ** 2 + (z - az) ** 2 < ar * ar)) continue;
    const cx = Math.floor(x / minD), cz = Math.floor(z / minD);
    let crowd = false;
    for (let i = -1; i <= 1 && !crowd; i++) for (let j = -1; j <= 1 && !crowd; j++) {
      crowd = !!cell.get(key(cx + i, cz + j))?.some(q => (q[0] - x) ** 2 + (q[1] - z) ** 2 < minD * minD);
    }
    if (crowd || (exRings.length && insideOf(x, z, exRings))) continue;
    const k = key(cx, cz);
    const list = cell.get(k);
    if (list) list.push([x, z]); else cell.set(k, [[x, z]]);
    out.push([x, z, 0.7 + rand() * 0.6]);
  }
  return out;
}

/** 나무 숲: 줄기 1 + 뭉게뭉게한 수관 1 = 2드로콜. 수관은 아래가 어둡고 위가 밝다. */
export function buildInstancedTrees(
  positions: ([number, number, number] | [number, number, number, number])[], // x, z, 크기, (선택) 바닥 높이
  baseY: number,
  treeHeight = 0.95,
): THREE.Group {
  const group = new THREE.Group();
  if (positions.length === 0) return group;
  const H = treeHeight;
  const trunkGeo = new THREE.CylinderGeometry(0.035 * H, 0.06 * H, 0.42 * H, 5, 1, true);
  trunkGeo.translate(0, 0.21 * H, 0);

  const lobes: [number, number, number, number, number][] = [
    [0, 0.6, 0, 0.31, 1], [0.2, 0.5, 0.1, 0.21, 0], [-0.17, 0.52, 0.13, 0.2, 0], [0.02, 0.5, -0.2, 0.21, 0],
  ];
  const parts = lobes.map(([x, y, z, rad, det]) => {
    const g = new THREE.IcosahedronGeometry(rad * H, det);
    g.scale(1, 0.84, 1);
    g.translate(x * H, y * H, z * H);
    return g;
  });
  const crownGeo = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  // 수관 전체를 하나의 둥근 덩어리처럼 비추도록 법선을 중심에서 바깥으로, 색은 아래로 갈수록 어둡게
  const pos = crownGeo.getAttribute('position');
  const nor = crownGeo.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    v.y -= 0.46 * H;
    n.multiplyScalar(0.55).add(v.normalize()).normalize();
    nor.setXYZ(i, n.x, n.y, n.z);
    const sh = 0.5 + 0.6 * Math.min(1, Math.max(0, (pos.getY(i) / H - 0.34) / 0.5));
    col[i * 3] = sh; col[i * 3 + 1] = sh; col[i * 3 + 2] = sh * 0.94;
  }
  crownGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x7a5a40 }), positions.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), positions.length);
  trunks.frustumCulled = crowns.frustumCulled = false;
  crowns.castShadow = true;

  const dummy = new THREE.Object3D();
  // 배경이라 채도와 명암 차이를 낮춘다 — 대표 건물이 먼저 보여야 한다
  const palette = [0x5f9a52, 0x74a85a, 0x528a4c, 0x85b560, 0x4a7f48, 0x689f58];
  const c = new THREE.Color();
  const rand = mulberry32(positions.length * 13 + 5);
  for (let i = 0; i < positions.length; i++) {
    const [x, z, s, y] = positions[i];
    dummy.position.set(x, y ?? baseY, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.88 + rand() * 0.3), s * (0.85 + rand() * 0.4), s * (0.88 + rand() * 0.3));
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    c.setHex(palette[Math.floor(rand() * palette.length)]).multiplyScalar(0.92 + rand() * 0.16);
    crowns.setColorAt(i, c);
  }
  group.add(trunks, crowns);
  return group;
}
