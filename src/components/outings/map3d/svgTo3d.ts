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
): THREE.BufferGeometry | null {
  if (!d) return null;
  const rings = parseSvgRings(d, tf);
  const shapes = ringsToShapes(rings, minAbsArea);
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
export function sampleTreePositions(
  d: string | undefined,
  tf: MapTransform,
  maxTrees: number,
  seed = 1337,
  avoidPoints?: [number, number, number][], // [wx, wz, minRadius]
): [number, number, number][] {
  if (!d || maxTrees <= 0) return [];
  const rings = parseSvgRings(d, tf).filter(r => r.pts.length >= 3 && Math.abs(r.area) > 0.08);
  if (rings.length === 0) return [];

  const rand = mulberry32(seed);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const r of rings) {
    if (r.minX < minX) minX = r.minX;
    if (r.maxX > maxX) maxX = r.maxX;
    if (r.minY < minY) minY = r.minY;
    if (r.maxY > maxY) maxY = r.maxY;
  }

  const out: [number, number, number][] = [];
  const attempts = maxTrees * 9;
  const minDistSq = Math.pow(Math.max(0.45, Math.hypot(maxX - minX, maxY - minY) / Math.sqrt(maxTrees * 3.5)), 2);

  for (let a = 0; a < attempts && out.length < maxTrees; a++) {
    const x = minX + rand() * (maxX - minX);
    const z = minY + rand() * (maxY - minY);
    // Even-odd inside check across rings
    let inside = false;
    for (const r of rings) {
      if (pointInRing(x, z, r)) inside = !inside;
    }
    if (!inside) continue;

    if (avoidPoints) {
      let tooClose = false;
      for (const [ax, az, ar] of avoidPoints) {
        const dx = x - ax, dz = z - az;
        if (dx * dx + dz * dz < ar * ar) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
    }

    let crowd = false;
    for (let k = Math.max(0, out.length - 40); k < out.length; k++) {
      const dx = x - out[k][0], dz = z - out[k][1];
      if (dx * dx + dz * dz < minDistSq) {
        crowd = true;
        break;
      }
    }
    if (crowd) continue;

    out.push([x, z, 0.72 + rand() * 0.56]);
  }
  return out;
}

/** Build a 2-draw-call instanced tropical tree forest (trunks + stylized layered foliage crowns). */
export function buildInstancedTrees(
  positions: [number, number, number][],
  baseY: number,
  treeHeight = 0.95,
): THREE.Group {
  const group = new THREE.Group();
  if (positions.length === 0) return group;

  const trunkGeo = new THREE.CylinderGeometry(0.055 * treeHeight, 0.095 * treeHeight, 0.36 * treeHeight, 5);
  trunkGeo.translate(0, 0.18 * treeHeight, 0);

  // Merge two stacked low-poly foliage spheres/cones into 1 crown geometry
  const c1 = new THREE.DodecahedronGeometry(0.32 * treeHeight, 0);
  c1.scale(1.05, 0.85, 1.05);
  c1.translate(0, 0.52 * treeHeight, 0);
  const c2 = new THREE.DodecahedronGeometry(0.22 * treeHeight, 0);
  c2.scale(1.0, 0.88, 1.0);
  c2.translate(0.04 * treeHeight, 0.76 * treeHeight, -0.02 * treeHeight);
  const crownGeo = mergeGeometries([c1, c2], false);
  c1.dispose();
  c2.dispose();

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8e6746, roughness: 0.92, metalness: 0 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.02, flatShading: true });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, positions.length);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, positions.length);
  trunks.frustumCulled = false;
  crowns.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const palette = [0x4ba84f, 0x62be5b, 0x3b8f48, 0x76c963, 0x2f8245];
  const col = new THREE.Color();

  for (let i = 0; i < positions.length; i++) {
    const [x, z, s] = positions[i];
    dummy.position.set(x, baseY, z);
    dummy.rotation.set(0, (i * 2.39996) % (Math.PI * 2), 0);
    dummy.scale.set(s, s * (0.92 + (i % 5) * 0.05), s);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    crowns.setMatrixAt(i, dummy.matrix);
    col.setHex(palette[i % palette.length]);
    crowns.setColorAt(i, col);
  }
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

  group.add(trunks, crowns);
  return group;
}
