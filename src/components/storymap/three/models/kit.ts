// 스토리맵 3D 모형 공용 제작·병합 키트
// 텍스처 파일 없이 Three.js 지오메트리와 정점 색·정점 속성 aRM(거칠기·금속성)만으로
// 건축 미니어처 수준의 재질 대비와 1~2 드로콜 성능을 동시에 달성한다.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ============================================================================
// 결정적 난수 생성기 (시드 기반 재현성 보장)
// ============================================================================

export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// 표준 재질 생성 및 팔레트 (guide.md 재질 대비 기준 반영)
// 콘크리트 0.85/0, 흰 외벽 0.55/0, 나무 0.75/0, 잎 0.88/0,
// 강철 0.36/0.75, 유리 0.08/0.08, 물 0.12/0
// ============================================================================

export interface MatOpts {
  roughness?: number;
  metalness?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  depthWrite?: boolean;
}

export function stdMat(color: number, opts: MatOpts = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.68,
    metalness: opts.metalness ?? 0.0,
    emissive: opts.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
    depthWrite: opts.depthWrite ?? !(opts.transparent && (opts.opacity ?? 1) < 0.96),
  });
}

export function glassMat(color = 0x7cb8d8, opacity = 0.38): THREE.MeshStandardMaterial {
  return stdMat(color, {
    roughness: 0.08,
    metalness: 0.08,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

/** 건축·탈것 공용 재질 팔레트(새 인스턴스 생성) */
export const PAL = {
  // 땅콩패밀리 브랜드 색 (따뜻한 주황 계열)
  peanutOrange: () => stdMat(0xe8743b, { roughness: 0.32, metalness: 0.14 }),
  peanutOrangeMatte: () => stdMat(0xe8743b, { roughness: 0.56, metalness: 0.04 }),
  peanutCream: () => stdMat(0xf7efe4, { roughness: 0.42, metalness: 0.05 }),
  peanutShell: () => stdMat(0xc98a4b, { roughness: 0.58, metalness: 0.02 }),

  // 외벽·석재·콘크리트
  white: () => stdMat(0xf4f2ec, { roughness: 0.52, metalness: 0.0 }),
  ivory: () => stdMat(0xeae2d3, { roughness: 0.58, metalness: 0.0 }),
  cream: () => stdMat(0xdfd3be, { roughness: 0.68, metalness: 0.0 }),
  sandstone: () => stdMat(0xd5be96, { roughness: 0.82, metalness: 0.0 }),
  ochreStone: () => stdMat(0xc99c68, { roughness: 0.84, metalness: 0.0 }),
  limestone: () => stdMat(0xd9d2c4, { roughness: 0.82, metalness: 0.0 }),
  granite: () => stdMat(0xa9a59d, { roughness: 0.85, metalness: 0.0 }),
  graniteDark: () => stdMat(0x6e6d69, { roughness: 0.86, metalness: 0.0 }),
  basalt: () => stdMat(0x4a4d52, { roughness: 0.88, metalness: 0.0 }),
  concrete: () => stdMat(0xcbc6bc, { roughness: 0.85, metalness: 0.0 }),
  concreteDark: () => stdMat(0x88857f, { roughness: 0.86, metalness: 0.0 }),
  asphalt: () => stdMat(0x464c54, { roughness: 0.9, metalness: 0.0 }),

  // 전통 지붕·벽돌·목재
  hanokTile: () => stdMat(0x444b54, { roughness: 0.72, metalness: 0.06 }),
  hanokRidge: () => stdMat(0x5b636e, { roughness: 0.68, metalness: 0.05 }),
  hanokRed: () => stdMat(0xa83a2d, { roughness: 0.62, metalness: 0.0 }),
  hanokGreen: () => stdMat(0x3a6f59, { roughness: 0.66, metalness: 0.0 }),
  terracotta: () => stdMat(0xc96444, { roughness: 0.76, metalness: 0.0 }),
  brickRed: () => stdMat(0xa94a38, { roughness: 0.8, metalness: 0.0 }),
  wood: () => stdMat(0x9b6d46, { roughness: 0.75, metalness: 0.0 }),
  woodLight: () => stdMat(0xc49a6c, { roughness: 0.74, metalness: 0.0 }),
  woodDark: () => stdMat(0x5e412a, { roughness: 0.78, metalness: 0.0 }),
  thatch: () => stdMat(0xcbb279, { roughness: 0.9, metalness: 0.0 }),

  // 금속·유리
  steelLight: () => stdMat(0xcfd7df, { roughness: 0.36, metalness: 0.72 }),
  steelMid: () => stdMat(0x8e9aa6, { roughness: 0.38, metalness: 0.74 }),
  steelDark: () => stdMat(0x3f4a56, { roughness: 0.4, metalness: 0.72 }),
  chrome: () => stdMat(0xe2e8ee, { roughness: 0.32, metalness: 0.82 }),
  gold: () => stdMat(0xdcb252, { roughness: 0.34, metalness: 0.76 }),
  goldGlass: () => stdMat(0xdca84a, { roughness: 0.14, metalness: 0.58 }),
  copperGreen: () => stdMat(0x5a9984, { roughness: 0.46, metalness: 0.42 }),
  redSteel: () => stdMat(0xc83c34, { roughness: 0.42, metalness: 0.25 }),
  pinkMetal: () => stdMat(0xd45b88, { roughness: 0.36, metalness: 0.48 }),

  // 창문·유리·물
  windowDark: () => stdMat(0x21384d, { roughness: 0.1, metalness: 0.16 }),
  windowBlue: () => stdMat(0x37668a, { roughness: 0.1, metalness: 0.22 }),
  windowSilver: () => stdMat(0x8eb4cc, { roughness: 0.12, metalness: 0.36 }),
  glassClear: (hex = 0x8cc6e4, op = 0.36) => glassMat(hex, op),
  water: (hex = 0x3b9ec2) => stdMat(hex, { roughness: 0.12, metalness: 0.06 }),
  waterTurquoise: () => stdMat(0x34b2b8, { roughness: 0.12, metalness: 0.05 }),
  waterGlass: (hex = 0x4eb8d4, op = 0.58) => glassMat(hex, op),
  foam: () => stdMat(0xf0f7fb, { roughness: 0.35, metalness: 0.0 }),

  // 자연·식생·눈
  grass: () => stdMat(0x63944c, { roughness: 0.9, metalness: 0.0 }),
  leafDark: () => stdMat(0x2d5832, { roughness: 0.88, metalness: 0.0 }),
  leafMid: () => stdMat(0x467942, { roughness: 0.88, metalness: 0.0 }),
  leafLight: () => stdMat(0x6b9a52, { roughness: 0.88, metalness: 0.0 }),
  cherryPink: () => stdMat(0xf3b8ca, { roughness: 0.84, metalness: 0.0 }),
  cherryDeep: () => stdMat(0xe893ae, { roughness: 0.84, metalness: 0.0 }),
  sand: () => stdMat(0xe8d5a8, { roughness: 0.9, metalness: 0.0 }),
  snow: () => stdMat(0xf0f5fa, { roughness: 0.62, metalness: 0.0 }),
  rockWarm: () => stdMat(0x9a7d64, { roughness: 0.9, metalness: 0.0 }),
  sulfurRock: () => stdMat(0xb8824c, { roughness: 0.9, metalness: 0.0 }),

  // 포인트 색 (깃발·지붕·장식)
  skyBlue: () => stdMat(0x3a88c8, { roughness: 0.45, metalness: 0.12 }),
  navy: () => stdMat(0x1f3a5c, { roughness: 0.46, metalness: 0.15 }),
  rubber: () => stdMat(0x2d3138, { roughness: 0.84, metalness: 0.02 }),
  warmGlow: () => stdMat(0xffe6b2, { roughness: 0.3, metalness: 0.0, emissive: 0xffc864, emissiveIntensity: 0.85 }),
};

// ============================================================================
// 메시 생성·배치 단축 도우미
// ============================================================================

export function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos?: [number, number, number],
  rot?: [number, number, number],
  scale?: [number, number, number],
  creaseAngle?: number,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  if (scale) m.scale.set(scale[0], scale[1], scale[2]);
  if (creaseAngle !== undefined) m.userData.creaseAngle = creaseAngle;
  parent.add(m);
  return m;
}

/** 두 3D 지점 사이에 원통 기둥/버팀대를 배치한다(숨은 끝면 생략). */
export function addStrut(
  parent: THREE.Object3D,
  a: THREE.Vector3,
  b: THREE.Vector3,
  rTop: number,
  mat: THREE.Material,
  rBot = rTop,
  radialSegs = 6,
): THREE.Mesh | null {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-5) return null;
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, radialSegs, 1, true);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  parent.add(m);
  return m;
}

/** 모서리에 미세한 베벨을 넣은 상자(하이라이트가 걸려 장난감 느낌을 줄인다). */
export function makeBeveledBox(w: number, h: number, d: number, bevel?: number): THREE.BufferGeometry {
  const b = bevel ?? Math.min(w, h, d) * 0.06;
  const bw = Math.max(0.001, w - b * 2);
  const bd = Math.max(0.001, d - b * 2);
  const bh = Math.max(0.001, h - b * 2);
  const shape = new THREE.Shape();
  const hw = bw * 0.5;
  const hd = bd * 0.5;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: bh,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

/** 모서리가 둥근 직사각형 판/건물체(평면 위 Extrude). */
export function makeRoundedBox(
  w: number,
  h: number,
  d: number,
  radius: number,
  bevel = 0,
  curveSegs = 6,
): THREE.BufferGeometry {
  const r = Math.min(radius, w * 0.45, d * 0.45);
  const hw = w * 0.5;
  const hd = d * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -hd);
  s.lineTo(hw - r, -hd);
  s.quadraticCurveTo(hw, -hd, hw, -hd + r);
  s.lineTo(hw, hd - r);
  s.quadraticCurveTo(hw, hd, hw - r, hd);
  s.lineTo(-hw + r, hd);
  s.quadraticCurveTo(-hw, hd, -hw, hd - r);
  s.lineTo(-hw, -hd + r);
  s.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.001, h - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: bevel > 0 ? 2 : 0,
    curveSegments: curveSegs,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

/**
 * 단면 링 배열을 부드럽게 연결하는 3D 로프트 지오메트리.
 * 비행기 동체·고속열차 선두부·선박 선체·비틀린 초고층 타워 제작에 사용한다.
 */
export function makeLoftGeo(rings: THREE.Vector3[][], closedEnds = true): THREE.BufferGeometry {
  const numRings = rings.length;
  const segs = rings[0].length;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < numRings; r++) {
    for (let i = 0; i < segs; i++) {
      const p = rings[r][i];
      positions.push(p.x, p.y, p.z);
    }
  }

  // 중간 링 기준으로 와인딩 방향이 바깥쪽을 향하는지 자동 판정
  const midR = Math.min(numRings - 2, Math.floor((numRings - 1) * 0.5));
  const midCenter = new THREE.Vector3();
  for (let i = 0; i < segs; i++) midCenter.add(rings[midR][i]);
  midCenter.divideScalar(segs);
  const pa = rings[midR][0];
  const pb = rings[midR][1 % segs];
  const pc = rings[midR + 1][0];
  const e1 = new THREE.Vector3().subVectors(pc, pa);
  const e2 = new THREE.Vector3().subVectors(pb, pa);
  const testN = new THREE.Vector3().crossVectors(e1, e2);
  const outward = new THREE.Vector3().subVectors(pa, midCenter);
  const flip = testN.dot(outward) < 0;

  for (let r = 0; r < numRings - 1; r++) {
    for (let i = 0; i < segs; i++) {
      const nextI = (i + 1) % segs;
      const a = r * segs + i;
      const b = r * segs + nextI;
      const c = (r + 1) * segs + i;
      const d = (r + 1) * segs + nextI;
      if (flip) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  if (closedEnds) {
    // 시작 캡
    const cStart = new THREE.Vector3();
    for (let i = 0; i < segs; i++) cStart.add(rings[0][i]);
    cStart.divideScalar(segs);
    const sIdx = positions.length / 3;
    positions.push(cStart.x, cStart.y, cStart.z);
    for (let i = 0; i < segs; i++) {
      if (flip) indices.push(sIdx, (i + 1) % segs, i);
      else indices.push(sIdx, i, (i + 1) % segs);
    }

    // 끝 캡
    const last = numRings - 1;
    const cEnd = new THREE.Vector3();
    for (let i = 0; i < segs; i++) cEnd.add(rings[last][i]);
    cEnd.divideScalar(segs);
    const eIdx = positions.length / 3;
    positions.push(cEnd.x, cEnd.y, cEnd.z);
    for (let i = 0; i < segs; i++) {
      if (flip) indices.push(eIdx, last * segs + i, last * segs + ((i + 1) % segs));
      else indices.push(eIdx, last * segs + ((i + 1) % segs), last * segs + i);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 한국 전통 팔작/우진각 기와지붕을 생성한다.
 * 처마 끝(추녀)이 우아하게 들리고 지붕 면이 완만히 오목하게 처지는 곡선을 표현한다.
 */
export function buildKoreanRoof(opts: {
  width: number;
  depth: number;
  height: number;
  ridgeRatio?: number; // 용마루 길이 비율(0~0.75)
  eaveLift?: number;   // 추녀 들림
  sag?: number;        // 지붕 허리 오목함
  tileMat?: THREE.Material;
  ridgeMat?: THREE.Material;
  gableMat?: THREE.Material;
  ribCount?: number;
}): THREE.Group {
  const g = new THREE.Group();
  const W = opts.width;
  const D = opts.depth;
  const H = opts.height;
  const rRatio = opts.ridgeRatio ?? 0.56;
  const eLift = opts.eaveLift ?? H * 0.24;
  const sag = opts.sag ?? H * 0.22;
  const tileM = opts.tileMat ?? PAL.hanokTile();
  const ridgeM = opts.ridgeMat ?? PAL.hanokRidge();
  const gableM = opts.gableMat ?? PAL.ivory();

  const hw = W * 0.5;
  const hd = D * 0.5;
  const rhw = hw * rRatio;

  // 4면 곡면 지붕을 격자(8×6)로 세밀하게 생성
  const makeSlope = (
    uSegs: number,
    vSegs: number,
    evalPt: (u: number, v: number) => THREE.Vector3,
    flip = false,
  ) => {
    const pos: number[] = [];
    const idx: number[] = [];
    for (let iv = 0; iv <= vSegs; iv++) {
      const v = iv / vSegs;
      for (let iu = 0; iu <= uSegs; iu++) {
        const u = iu / uSegs;
        const p = evalPt(u, v);
        pos.push(p.x, p.y, p.z);
      }
    }
    const stride = uSegs + 1;
    for (let iv = 0; iv < vSegs; iv++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = iv * stride + iu;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        if (flip) {
          idx.push(a, b, c, b, d, c);
        } else {
          idx.push(a, c, b, b, c, d);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  };

  // 앞·뒤 경사면 (v=0 처마, v=1 용마루)
  for (const sz of [-1, 1]) {
    const evalFrontBack = (u: number, v: number) => {
      const s = u * 2 - 1; // -1..1
      const edgeX = s * hw;
      const topX = s * rhw;
      const x = edgeX + (topX - edgeX) * v;
      const z = sz * hd * (1 - v);
      const cornerLift = eLift * Math.pow(Math.abs(s), 2.3) * Math.pow(1 - v, 1.5);
      const curveY = H * Math.pow(v, 1.15) - sag * Math.sin(Math.PI * v) * (1 - 0.35 * s * s);
      // 처마 끝을 살짝 말아올림
      return new THREE.Vector3(x, curveY + cornerLift, z);
    };
    addMesh(g, makeSlope(12, 6, evalFrontBack, sz > 0), tileM);
    // 처마 밑면(두께감)
    const under = makeSlope(12, 6, (u, v) => {
      const p = evalFrontBack(u, v);
      p.y -= H * 0.08;
      return p;
    }, sz < 0);
    addMesh(g, under, PAL.woodDark());
  }

  // 좌·우 경사면 (팔작지붕 합각 포함)
  for (const sx of [-1, 1]) {
    const evalSide = (u: number, v: number) => {
      const s = u * 2 - 1; // -1..1 (z 방향)
      const edgeZ = s * hd;
      const topZ = 0;
      const z = edgeZ + (topZ - edgeZ) * v;
      const x = sx * (hw + (rhw - hw) * v);
      const cornerLift = eLift * Math.pow(Math.abs(s), 2.3) * Math.pow(1 - v, 1.5);
      const curveY = H * Math.pow(v, 1.15) - sag * Math.sin(Math.PI * v) * (1 - 0.3 * s * s);
      return new THREE.Vector3(x, curveY + cornerLift, z);
    };
    addMesh(g, makeSlope(8, 6, evalSide, sx < 0), tileM);
    // 팔작 합각 삼각 벽(상부)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-hd * 0.42, 0);
    gableShape.lineTo(hd * 0.42, 0);
    gableShape.lineTo(0, H * 0.44);
    gableShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: W * 0.03, bevelEnabled: false });
    gableGeo.rotateY(Math.PI / 2);
    gableGeo.center();
    addMesh(g, gableGeo, gableM, [sx * rhw, H * 0.72, 0]);
  }

  // 용마루 (곡선 들림 포함)
  const ridgePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const s = (i / 10) * 2 - 1;
    ridgePts.push(new THREE.Vector3(s * (rhw + W * 0.02), H + H * 0.07 * s * s + H * 0.04, 0));
  }
  const ridgeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ridgePts), 14, H * 0.065, 6, false);
  addMesh(g, ridgeGeo, ridgeM);

  // 추녀마루(4개 모서리 능선)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const hipPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const v = i / 6;
        const x = sx * (hw + (rhw - hw) * v);
        const z = sz * hd * (1 - v);
        const y = H * Math.pow(v, 1.15) - sag * 0.65 * Math.sin(Math.PI * v) + eLift * Math.pow(1 - v, 1.5) + H * 0.035;
        hipPts.push(new THREE.Vector3(x, y, z));
      }
      addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hipPts), 8, H * 0.042, 5, false), ridgeM);
    }
  }

  // 기와골(기와 줄무늬 리브)
  const ribs = opts.ribCount ?? 9;
  for (const sz of [-1, 1]) {
    for (let i = 1; i < ribs; i++) {
      const u = i / ribs;
      const s = u * 2 - 1;
      const p0 = new THREE.Vector3(s * hw, eLift * Math.pow(Math.abs(s), 2.3) + H * 0.015, sz * hd);
      const p1 = new THREE.Vector3(s * rhw, H + H * 0.015, 0);
      const pMid = p0.clone().lerp(p1, 0.5);
      pMid.y -= sag * 0.72 * (1 - 0.35 * s * s);
      const c = new THREE.QuadraticBezierCurve3(p0, pMid, p1);
      addMesh(g, new THREE.TubeGeometry(c, 5, Math.min(W, D) * 0.008, 4, false), ridgeM);
    }
  }

  return g;
}

/** 유기적으로 일그러뜨린 나뭇잎/수관 덩어리(인스턴스·명소 공용). */
export function makeFoliagePuff(
  radius: number,
  seed: number,
  sx = 1,
  sy = 0.85,
  sz = 1,
  amp = 0.2,
  detail = 1,
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.getAttribute('position');
  const rng = makeRng(seed);
  const offsets = new Map<string, number>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
    let k = offsets.get(key);
    if (k === undefined) {
      const w =
        Math.sin(x * 6.5 + seed) * 0.35 +
        Math.cos(y * 7.2 - seed * 0.8) * 0.35 +
        (rng() * 2 - 1) * 0.6;
      k = 1 + w * amp;
      offsets.set(key, k);
    }
    pos.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 대칭 박공 지붕(삼각 단면 Extrude + 처마 돌출 + 용마루). 유럽 성당·시계탑·창고·주택 공용. */
export function makeGableRoof(
  width: number,
  height: number,
  length: number,
  ridgeAlongZ = true,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(hw, 0);
  s.lineTo(0, height);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: length,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -length * 0.5);
  if (!ridgeAlongZ) {
    geo.rotateY(Math.PI / 2);
  }
  return geo;
}

/** 4면 모임지붕(지붕 상단 용마루가 있는 사각 지붕 — 유럽 저택·성벽 구시가지용). */
export function makeHipRoof(
  width: number,
  height: number,
  depth: number,
  ridgeLen?: number,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const rHalf = Math.min(hw * 0.85, (ridgeLen ?? Math.max(0.001, width - depth * 0.72)) * 0.5);
  const pos = new Float32Array([
    // 앞면 (-Z)
    -hw, 0, -hd,   hw, 0, -hd,   rHalf, height, 0,
    -hw, 0, -hd,   rHalf, height, 0,  -rHalf, height, 0,
    // 뒷면 (+Z)
     hw, 0,  hd,  -hw, 0,  hd,  -rHalf, height, 0,
     hw, 0,  hd,  -rHalf, height, 0,   rHalf, height, 0,
    // 좌면 (-X)
    -hw, 0,  hd,  -hw, 0, -hd,  -rHalf, height, 0,
    // 우면 (+X)
     hw, 0, -hd,   hw, 0,  hd,   rHalf, height, 0,
    // 바닥
    -hw, 0, -hd,  -hw, 0,  hd,   hw, 0,  hd,
    -hw, 0, -hd,   hw, 0,  hd,   hw, 0, -hd,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 리브가 살아있는 이슬람·유럽 돔(양파형·반구형 선택 가능). */
export function buildRibbedDome(opts: {
  radius: number;
  height: number;
  drumHeight?: number;
  onion?: boolean;
  ribs?: number;
  latheSegs?: number;
  domeMat: THREE.Material;
  ribMat?: THREE.Material;
  finialMat?: THREE.Material;
}): THREE.Group {
  const g = new THREE.Group();
  const R = opts.radius;
  const H = opts.height;
  const drumH = opts.drumHeight ?? H * 0.28;
  const lSegs = opts.latheSegs ?? 18;
  const pts: THREE.Vector2[] = [];
  if (drumH > 0) {
    pts.push(new THREE.Vector2(R * 0.96, 0));
    pts.push(new THREE.Vector2(R * 0.96, drumH));
  }
  const steps = 9;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let r: number;
    let y: number;
    if (opts.onion) {
      const ang = t * Math.PI * 0.95;
      r = R * (Math.sin(ang) * 0.82 + Math.sin(t * Math.PI) * 0.28) * (1 - Math.pow(t, 3.5) * 0.98);
      if (i === steps) r = 0.001;
      y = drumH + H * Math.pow(t, 0.88);
    } else {
      const ang = t * (Math.PI * 0.5);
      r = Math.max(0.001, Math.cos(ang) * R * (1 + 0.04 * Math.sin(t * Math.PI)));
      y = drumH + Math.sin(ang) * H;
    }
    pts.push(new THREE.Vector2(r, y));
  }
  addMesh(g, new THREE.LatheGeometry(pts, lSegs), opts.domeMat, undefined, undefined, undefined, 1.0);

  // 돔 외벽 리브
  const ribCount = opts.ribs ?? 10;
  if (ribCount > 0 && opts.ribMat) {
    for (let i = 0; i < ribCount; i++) {
      const ang = (i / ribCount) * Math.PI * 2;
      const ribPts: THREE.Vector3[] = [];
      for (let j = 0; j <= 5; j++) {
        const p2 = pts[Math.min(pts.length - 1, Math.floor((j / 5) * (pts.length - 1)))];
        if (p2.y < drumH * 0.95) continue;
        ribPts.push(new THREE.Vector3(Math.cos(ang) * (p2.x + R * 0.025), p2.y, Math.sin(ang) * (p2.x + R * 0.025)));
      }
      if (ribPts.length >= 2) {
        addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 6, R * 0.024, 4, false), opts.ribMat);
      }
    }
  }

  // 상단 첨탑(피니얼)
  if (opts.finialMat) {
    const topY = drumH + H;
    addMesh(g, new THREE.CylinderGeometry(R * 0.02, R * 0.045, H * 0.34, 7), opts.finialMat, [0, topY + H * 0.16, 0]);
    addMesh(g, new THREE.SphereGeometry(R * 0.065, 7, 5), opts.finialMat, [0, topY + H * 0.12, 0]);
    addMesh(g, new THREE.SphereGeometry(R * 0.045, 7, 5), opts.finialMat, [0, topY + H * 0.26, 0]);
  }
  return g;
}

/** 대관람차 공용 빌더 (에버랜드·속초아이·홍콩 대관람차) */
export function buildFerrisWheel(opts: {
  radius: number;
  hubY: number;
  gondolas?: number;
  rimMat: THREE.Material;
  legMat: THREE.Material;
  podMats: THREE.Material[];
}): THREE.Group {
  const g = new THREE.Group();
  const R = opts.radius;
  const hy = opts.hubY;
  const n = opts.gondolas ?? 18;
  const depth = R * 0.14;

  // 앞·뒤 2중 림 + 내부 보조 림
  for (const dz of [-depth * 0.5, depth * 0.5]) {
    addMesh(g, new THREE.TorusGeometry(R, R * 0.024, 6, 36), opts.rimMat, [0, hy, dz]);
    addMesh(g, new THREE.TorusGeometry(R * 0.72, R * 0.014, 5, 28), opts.rimMat, [0, hy, dz * 0.85]);
  }
  // 중앙 허브
  const hub = new THREE.CylinderGeometry(R * 0.11, R * 0.11, depth * 1.6, 16);
  hub.rotateX(Math.PI / 2);
  addMesh(g, hub, opts.legMat, [0, hy, 0]);

  // 살대 & 곤돌라
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2;
    const cx = Math.cos(ang) * R;
    const cy = hy + Math.sin(ang) * R;
    for (const dz of [-depth * 0.5, depth * 0.5]) {
      addStrut(g, new THREE.Vector3(0, hy, dz * 0.7), new THREE.Vector3(cx, cy, dz), R * 0.01, opts.rimMat, R * 0.01, 4);
    }
    // 횡축 + 곤돌라 캐빈
    addStrut(g, new THREE.Vector3(cx, cy, -depth * 0.55), new THREE.Vector3(cx, cy, depth * 0.55), R * 0.011, opts.rimMat, R * 0.011, 4);
    const podM = opts.podMats[i % opts.podMats.length];
    addMesh(g, new THREE.SphereGeometry(R * 0.062, 8, 6), podM, [cx, cy - R * 0.055, 0], undefined, [0.95, 1.12, 1.1]);
  }

  // A자형 양쪽 지지대
  for (const dz of [-depth * 0.9, depth * 0.9]) {
    const spreadX = R * 0.44;
    const spreadZ = dz * 1.45;
    addStrut(g, new THREE.Vector3(-spreadX, 0, spreadZ), new THREE.Vector3(0, hy, dz), R * 0.036, opts.legMat, R * 0.048, 8);
    addStrut(g, new THREE.Vector3(spreadX, 0, spreadZ), new THREE.Vector3(0, hy, dz), R * 0.036, opts.legMat, R * 0.048, 8);
    // 수평 보강대
    addStrut(g, new THREE.Vector3(-spreadX * 0.56, hy * 0.42, spreadZ * 0.8), new THREE.Vector3(spreadX * 0.56, hy * 0.42, spreadZ * 0.8), R * 0.022, opts.legMat, R * 0.022, 6);
  }

  return g;
}

/** 아치형 석조 벽체/다리 1경간을 생성한다. */
export function makeArchSpanGeo(
  width: number,
  height: number,
  depth: number,
  archRadius: number,
  archSpringY: number,
  curveSegs = 12,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const r = Math.min(archRadius, hw * 0.82);
  const s = new THREE.Shape();
  s.moveTo(-hw, 0);
  s.lineTo(-r, 0);
  s.lineTo(-r, archSpringY);
  s.absarc(0, archSpringY, r, Math.PI, 0, true);
  s.lineTo(r, 0);
  s.lineTo(hw, 0);
  s.lineTo(hw, height);
  s.lineTo(-hw, height);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: false,
    curveSegments: curveSegs,
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

// ============================================================================
// 정점 법선 다듬기 (creaseNormals) + 정점 색·aRM 굽기 + 드로콜 병합
// (landmarkOpt.ts 방식 계승: 둥근 면은 매끈하게, 모서리는 또렷하게)
// ============================================================================

export function creaseNormals(g: THREE.BufferGeometry, angle = 0.58): void {
  const p = g.getAttribute('position').array as Float32Array;
  const nV = p.length / 3;
  const nF = nV / 3;
  const cosA = Math.cos(angle);
  const fn = new Float32Array(nF * 3);

  for (let f = 0; f < nF; f++) {
    const i = f * 9;
    const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
    const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
    const x = ay * bz - az * by;
    const y = az * bx - ax * bz;
    const z = ax * by - ay * bx;
    const l = Math.hypot(x, y, z) || 1;
    fn[f * 3] = x / l;
    fn[f * 3 + 1] = y / l;
    fn[f * 3 + 2] = z / l;
  }

  if (angle <= 0.01) {
    // 각진 바위·나뭇잎 등은 면 법선 그대로 유지
    const out = new Float32Array(nV * 3);
    for (let f = 0; f < nF; f++) {
      const nx = fn[f * 3], ny = fn[f * 3 + 1], nz = fn[f * 3 + 2];
      for (let k = 0; k < 3; k++) {
        const o = (f * 3 + k) * 3;
        out[o] = nx; out[o + 1] = ny; out[o + 2] = nz;
      }
    }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    return;
  }

  const head = new Map<number, number>();
  const next = new Int32Array(nV).fill(-1);
  const keys = new Int32Array(nV);
  for (let v = 0; v < nV; v++) {
    const k =
      (Math.round(p[v * 3] * 1e4) * 73856093) ^
      (Math.round(p[v * 3 + 1] * 1e4) * 19349663) ^
      (Math.round(p[v * 3 + 2] * 1e4) * 83492791);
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
      if (fn[h] * nx + fn[h + 1] * ny + fn[h + 2] * nz > cosA) {
        x += fn[h];
        y += fn[h + 1];
        z += fn[h + 2];
      }
    }
    const l = Math.hypot(x, y, z) || 1;
    out[v * 3] = x / l;
    out[v * 3 + 1] = y / l;
    out[v * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
}

const _tmpCol = new THREE.Color();

export interface PatchOptions {
  glass?: boolean;
  opacity?: number;
  side?: THREE.Side;
  /** 야간 시 유리 창(vRM.x < 0.25)에 따뜻한 실내 불빛을 켜는 유니폼 지원 */
  nightWindows?: boolean;
}

/**
 * 합쳐진 지오메트리의 정점 속성 aRM(roughness, metalness)을 복원하는 표준 재질 생성.
 * InstancedMesh에서도 그대로 동작한다.
 */
export function createBakedMaterial(opts: PatchOptions = {}): THREE.MeshStandardMaterial {
  const isGlass = !!opts.glass;
  const nightWin = !!opts.nightWindows;
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    transparent: isGlass,
    opacity: isGlass ? (opts.opacity ?? 0.36) : 1.0,
    depthWrite: !isGlass,
    side: opts.side ?? (isGlass ? THREE.DoubleSide : THREE.FrontSide),
  });
  const uNightMix = { value: 0 };
  if (nightWin) {
    mat.userData.uNightMix = uNightMix;
    mat.envMapIntensity = 0.36;
  }
  mat.onBeforeCompile = (sh) => {
    if (nightWin) {
      sh.uniforms.uNightMix = uNightMix;
    }
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aRM;\nvarying vec2 vRM;' + (nightWin ? '\nvarying vec3 vLocalWinPos;' : ''),
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRM = aRM;' + (nightWin ? '\nvLocalWinPos = position;' : ''),
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vRM;' + (nightWin ? '\nuniform float uNightMix;\nvarying vec3 vLocalWinPos;' : ''),
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
    if (nightWin) {
      // 밤(uNightMix > 0)에는 유리 창(낮은 거칠기 vRM.x < 0.26)에 층·동별 변화를 준 따뜻한 호박빛 불빛 점등
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
         if (uNightMix > 0.01) {
           float winMask = smoothstep(0.30, 0.18, vRM.x);
           float cell = fract(sin(dot(floor(vLocalWinPos * 14.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
           float lit = smoothstep(0.12, 0.45, cell);
           vec3 warmWin = mix(vec3(1.0, 0.72, 0.28), vec3(1.0, 0.90, 0.56), cell);
           totalEmissiveRadiance += warmWin * winMask * (0.45 + 1.05 * lit) * uNightMix * 2.65;
         }`,
      );
    }
    if (isGlass) {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <dithering_fragment>',
        `float gRim = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.5);
         gl_FragColor.a = mix(gl_FragColor.a, min(0.92, gl_FragColor.a + 0.48), gRim);
         #include <dithering_fragment>`,
      );
    }
  };
  mat.customProgramCacheKey = () =>
    isGlass ? 'story-baked-glass' : nightWin ? 'story-baked-city-night' : 'story-baked-solid';
  return mat;
}

export interface BakeOptions {
  /** 가장 긴 변을 이 크기로 정규화(undefined면 원본 크기 유지) */
  normalizeSize?: number;
  /** 바닥을 y=0에 맞출지 여부 (기본 true) */
  alignBottomY?: boolean;
  /** X/Z 중심을 0에 맞출지 여부 (기본 true) */
  centerXZ?: boolean;
  /** 높이 기반 가짜 AO 구간(정규화 후 높이 기준, 기본 0.28) */
  aoHeight?: number;
  /** 가짜 AO 강도(기본 0.24) */
  aoStrength?: number;
  /** 기본 크리즈 각도(라디안, 기본 0.58) */
  defaultCrease?: number;
  /** 유리 투명도(기본 0.38) */
  glassOpacity?: number;
}

export interface BakedGeos {
  solid: THREE.BufferGeometry | null;
  glass: THREE.BufferGeometry | null;
  glassOpacity: number;
}

function bakeSingleMesh(
  srcGeo: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  std: THREE.MeshStandardMaterial,
  creaseAngle: number,
  aoHeight: number,
  aoStrength: number,
): THREE.BufferGeometry {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g.applyMatrix4(worldMatrix);
  creaseNormals(g, creaseAngle);

  const existingColor = g.getAttribute('color') as THREE.BufferAttribute | undefined;

  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal') {
      g.deleteAttribute(name);
    }
  }

  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const rm = new Float32Array(count * 2);

  _tmpCol.copy(std.color ?? new THREE.Color(0xffffff));
  if (std.emissiveIntensity > 0.01 && std.emissive) {
    _tmpCol.r = Math.min(1, _tmpCol.r + std.emissive.r * std.emissiveIntensity * 0.65);
    _tmpCol.g = Math.min(1, _tmpCol.g + std.emissive.g * std.emissiveIntensity * 0.65);
    _tmpCol.b = Math.min(1, _tmpCol.b + std.emissive.b * std.emissiveIntensity * 0.65);
  }
  const br = _tmpCol.r;
  const bg = _tmpCol.g;
  const bb = _tmpCol.b;
  const rough = std.roughness ?? 0.68;
  const metal = std.metalness ?? 0.0;

  for (let i = 0; i < count; i++) {
    const ny = nor.getY(i);
    const py = pos.getY(i);
    // 높이 기반 가짜 AO + 아랫면 음영 + 윗면 미세 하늘 반사
    const side = 1 - Math.max(0, ny);
    const low = aoHeight > 1e-4 ? 1 - Math.min(1, Math.max(0, py) / aoHeight) : 0;
    const baseAo = 1 - aoStrength * low * low * side;
    const underAo = ny < -0.25 ? 0.78 : ny > 0.65 ? 1.04 : 1.0;
    const ao = baseAo * underAo;

    const vr = existingColor ? existingColor.getX(i) * br : br;
    const vg = existingColor ? existingColor.getY(i) * bg : bg;
    const vb = existingColor ? existingColor.getZ(i) * bb : bb;

    const idx = i * 3;
    colors[idx] = Math.min(1, vr * ao);
    colors[idx + 1] = Math.min(1, vg * ao);
    colors[idx + 2] = Math.min(1, vb * ao);

    rm[i * 2] = rough;
    rm[i * 2 + 1] = metal;
  }

  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2));
  return g;
}

/** 임시 생성 그룹의 지오메트리·재질 메모리 정리 */
export function disposeRawGroup(root: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      if (o.geometry) geos.add(o.geometry);
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) if (m) mats.add(m);
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

/**
 * 원본 Group을 정점 좌표 기준으로 정확히 정규화(크기 1, 바닥 y=0, 중심 XZ=0)하고
 * 불투명 1개 + 반투명 유리 1개의 합쳐진 지오메트리로 굽는다.
 */
export function bakeRawToGeos(raw: THREE.Group, opts: BakeOptions = {}): BakedGeos {
  raw.updateMatrixWorld(true);

  // 회전된 메시의 AABB 과대 추정을 피하기 위해 모든 정점을 월드 좌표로 직접 변환해 정확한 바운딩 박스 계산
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  raw.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const pos = obj.geometry.getAttribute('position');
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      box.expandByPoint(v);
    }
  });

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const normMatrix = new THREE.Matrix4();
  const maxDim = Math.max(size.x, size.y, size.z, 1e-5);
  const scale = opts.normalizeSize !== undefined ? opts.normalizeSize / maxDim : 1;
  const tx = opts.centerXZ !== false ? -center.x : 0;
  const ty = opts.alignBottomY !== false ? -box.min.y : 0;
  const tz = opts.centerXZ !== false ? -center.z : 0;

  normMatrix.makeScale(scale, scale, scale).multiply(new THREE.Matrix4().makeTranslation(tx, ty, tz));

  const aoH = opts.aoHeight ?? 0.28;
  const aoS = opts.aoStrength ?? 0.24;
  const defCrease = opts.defaultCrease ?? 0.58;

  const solids: THREE.BufferGeometry[] = [];
  const glasses: THREE.BufferGeometry[] = [];
  let glassOpacity = opts.glassOpacity ?? 0.38;

  const worldMat = new THREE.Matrix4();
  raw.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mat = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.MeshStandardMaterial;
    if (!mat) return;
    worldMat.multiplyMatrices(normMatrix, obj.matrixWorld);
    const crease = typeof obj.userData.creaseAngle === 'number' ? obj.userData.creaseAngle : defCrease;
    const isGlass = !!mat.transparent && (mat.opacity ?? 1) < 0.96;
    if (isGlass && opts.glassOpacity === undefined) {
      glassOpacity = mat.opacity;
    }
    const baked = bakeSingleMesh(obj.geometry, worldMat, mat, crease, aoH, aoS);
    (isGlass ? glasses : solids).push(baked);
  });

  disposeRawGroup(raw);

  const join = (list: THREE.BufferGeometry[]): THREE.BufferGeometry | null => {
    if (!list.length) return null;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    return merged;
  };

  return {
    solid: join(solids),
    glass: join(glasses),
    glassOpacity,
  };
}

/**
 * 구워진 지오메트리로부터 경량 인스턴스 Group을 만든다.
 * 공유 원본 BufferGeometry의 속성만 참조하므로 캐시된 원본을 안전하게 보존하면서 dispose할 수 있다.
 */
export function instantiateBaked(baked: BakedGeos): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  if (baked.solid) {
    const geo = new THREE.BufferGeometry();
    for (const k of Object.keys(baked.solid.attributes)) {
      geo.setAttribute(k, baked.solid.getAttribute(k));
    }
    const mat = createBakedMaterial({ glass: false });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    ownedGeos.push(geo);
    ownedMats.push(mat);
  }

  if (baked.glass) {
    const geo = new THREE.BufferGeometry();
    for (const k of Object.keys(baked.glass.attributes)) {
      geo.setAttribute(k, baked.glass.getAttribute(k));
    }
    const mat = createBakedMaterial({ glass: true, opacity: baked.glassOpacity });
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = false;
    m.receiveShadow = false;
    m.renderOrder = 2;
    group.add(m);
    ownedGeos.push(geo);
    ownedMats.push(mat);
  }

  return {
    group,
    dispose() {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}

/** 객체 트리 내 총 삼각형 수를 계산한다(검증용). */
export function countTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const idx = obj.geometry.index;
      if (idx) {
        total += idx.count / 3;
      } else {
        const pos = obj.geometry.getAttribute('position');
        if (pos) total += pos.count / 3;
      }
    }
  });
  return Math.round(total);
}
