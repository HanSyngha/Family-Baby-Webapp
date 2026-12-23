// 공용 환경·UI 3D 부품 (도시 건물 뭉치, 침엽수·활엽수·야자수, 뭉게구름, 주황 물방울 핀)
// 도시 건물 뭉치와 나무 3종은 InstancedMesh로 바로 쓸 수 있도록 geometry·material과 group을 함께 반환한다.

import * as THREE from 'three';
import {
  PAL,
  addMesh,
  bakeRawToGeos,
  createBakedMaterial,
  makeBeveledBox,
  makeFoliagePuff,
  makeLoftGeo,
  makeRng,
  stdMat,
} from './kit';

export type TreeKind = 'conifer' | 'broadleaf' | 'palm';

export interface PropAsset {
  group: THREE.Group;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface PinModel {
  group: THREE.Group;
  update(tSec: number): void;
  dispose(): void;
}

function wrapSingleAsset(
  raw: THREE.Group,
  aoHeight = 0.28,
  aoStrength = 0.24,
  defaultCrease = 0.58,
  nightWindows = false,
): PropAsset {
  const baked = bakeRawToGeos(raw, {
    normalizeSize: 1.0,
    alignBottomY: true,
    centerXZ: true,
    aoHeight,
    aoStrength,
    defaultCrease,
  });
  const geometry = baked.solid ?? new THREE.BufferGeometry();
  const material = createBakedMaterial({ glass: false, nightWindows });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.add(mesh);
  return {
    group,
    geometry,
    material,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

// ============================================================================
// 1. 도시 건물 뭉치 (createCityBlock(seed) — 인스턴싱·스카이라인 배치용)
//    따뜻한 흰·베이지·연회색 외벽 + 어둡지 않은 청회색 창(야간엔 따뜻한 실내 불빛 점등)
// ============================================================================

export function createCityBlock(seed = 1): PropAsset {
  const rng = makeRng(seed * 9173 + 17);
  const raw = new THREE.Group();

  // 멀리서도 보랏빛 점 무늬가 되지 않도록 따뜻한 흰·아이보리·베이지·연회색 무광 외벽만 사용
  const facadeMats = [
    stdMat(0xf7f4ee, { roughness: 0.62, metalness: 0.0 }), // 따뜻한 흰색
    stdMat(0xf0e7d8, { roughness: 0.64, metalness: 0.0 }), // 따뜻한 아이보리
    stdMat(0xe7d8c2, { roughness: 0.68, metalness: 0.0 }), // 부드러운 베이지
    stdMat(0xdfdbd3, { roughness: 0.72, metalness: 0.0 }), // 따뜻한 연회색
    stdMat(0xd6d2c9, { roughness: 0.74, metalness: 0.0 }), // 차분한 연회색
    stdMat(0xebe2d2, { roughness: 0.66, metalness: 0.0 }), // 크림 베이지
  ];
  // 어둡지 않은 부드러운 청회색 창(낮은 roughness 0.16으로 야간 발광 셰이더 마스크 겸용)
  const glassMats = [
    stdMat(0x7c92a4, { roughness: 0.16, metalness: 0.08 }),
    stdMat(0x8ba0b0, { roughness: 0.16, metalness: 0.08 }),
    stdMat(0x98aab8, { roughness: 0.18, metalness: 0.10 }),
  ];
  const roofAccentMats = [
    stdMat(0xcac4ba, { roughness: 0.80, metalness: 0.0 }),
    stdMat(0xd4c7b4, { roughness: 0.76, metalness: 0.0 }),
    stdMat(0xbdb9b2, { roughness: 0.82, metalness: 0.0 }),
  ];

  // 얇은 따뜻한 보도 블록 기단
  addMesh(raw, makeBeveledBox(0.96, 0.024, 0.96, 0.006), stdMat(0xc8c2b8, { roughness: 0.84, metalness: 0.0 }), [0, 0.012, 0]);

  const grid = [-0.29, 0.0, 0.29];
  for (let gx = 0; gx < 3; gx++) {
    for (let gz = 0; gz < 3; gz++) {
      if (rng() < 0.16) {
        addMesh(raw, makeBeveledBox(0.24, 0.010, 0.24, 0.002), PAL.grass(), [grid[gx], 0.028, grid[gz]]);
        addMesh(raw, makeFoliagePuff(0.055, seed * 31 + gx * 7 + gz, 1.1, 0.85, 1.1, 0.2), PAL.leafMid(), [grid[gx], 0.072, grid[gz]], undefined, undefined, 0);
        continue;
      }

      const bw = 0.19 + rng() * 0.08;
      const bd = 0.19 + rng() * 0.08;
      const isCenter = gx === 1 && gz === 1;
      const bh = (isCenter ? 0.56 : 0.22) + rng() * (isCenter ? 0.42 : 0.46);
      const px = grid[gx] + (rng() - 0.5) * 0.03;
      const pz = grid[gz] + (rng() - 0.5) * 0.03;

      const fMat = facadeMats[Math.floor(rng() * facadeMats.length)];
      const gMat = glassMats[Math.floor(rng() * glassMats.length)];
      const rMat = roofAccentMats[Math.floor(rng() * roofAccentMats.length)];

      addMesh(raw, makeBeveledBox(bw, bh, bd, 0.006), fMat, [px, 0.024 + bh * 0.5, pz]);

      // 층별 부드러운 청회색 유리 창 띠(밤에는 따뜻한 불빛으로 켜짐)
      const floors = Math.max(2, Math.min(7, Math.floor(bh / 0.098)));
      for (let f = 0; f < floors; f++) {
        const fy = 0.068 + (f / floors) * (bh - 0.075);
        addMesh(raw, new THREE.BoxGeometry(bw + 0.006, 0.030, bd - 0.026), gMat, [px, fy, pz]);
        addMesh(raw, new THREE.BoxGeometry(bw - 0.026, 0.030, bd + 0.006), gMat, [px, fy, pz]);
      }

      // 옥상 난간·스텝백 펜트하우스·공조기
      if (bh > 0.42) {
        const sh = 0.055 + rng() * 0.065;
        addMesh(raw, makeBeveledBox(bw * 0.66, sh, bd * 0.66, 0.004), fMat, [px, 0.024 + bh + sh * 0.5, pz]);
        addMesh(raw, makeBeveledBox(bw * 0.28, 0.028, bd * 0.28, 0.003), rMat, [px + bw * 0.12, 0.024 + bh + sh + 0.014, pz]);
      } else {
        addMesh(raw, makeBeveledBox(bw * 0.94, 0.014, bd * 0.94, 0.003), rMat, [px, 0.024 + bh + 0.007, pz]);
      }
    }
  }

  return wrapSingleAsset(raw, 0.24, 0.20, 0.52, true);
}

// ============================================================================
// 1b. 우리 집 3D 모형 (buildHomeBuilding — 따뜻한 불 켜진 아파트 동 + 하트 지붕 간판, ~2천 삼각형)
// ============================================================================

export function buildHomeBuilding(): THREE.Group {
  const g = new THREE.Group();

  const wallCream = stdMat(0xf5ede1, { roughness: 0.58, metalness: 0.0 });
  const wallWarm = stdMat(0xe8dac6, { roughness: 0.64, metalness: 0.0 });
  const trimStone = stdMat(0xd5c7b4, { roughness: 0.72, metalness: 0.0 });
  const roofMat = stdMat(0xbdb4a7, { roughness: 0.80, metalness: 0.0 });
  const glassSoft = stdMat(0x7d9bb0, { roughness: 0.18, metalness: 0.12 });
  const warmWin = stdMat(0xffe096, { roughness: 0.22, metalness: 0.0, emissive: 0xffb848, emissiveIntensity: 0.92 });
  const warmWinBright = stdMat(0xfff0be, { roughness: 0.20, metalness: 0.0, emissive: 0xffce6b, emissiveIntensity: 1.05 });
  const signFrame = stdMat(0xfaf6f0, { roughness: 0.36, metalness: 0.12 });
  const heartCoral = stdMat(0xf05a46, { roughness: 0.30, metalness: 0.06, emissive: 0xd94230, emissiveIntensity: 0.38 });
  const heartHighlight = stdMat(0xff9280, { roughness: 0.28, metalness: 0.04, emissive: 0xf4604a, emissiveIntensity: 0.35 });

  // 1) 화단이 있는 따뜻한 마당 기단
  addMesh(g, makeBeveledBox(0.96, 0.042, 0.72, 0.008), trimStone, [0, 0.021, 0]);
  addMesh(g, makeBeveledBox(0.86, 0.014, 0.62, 0.004), PAL.grass(), [0, 0.046, 0]);

  // 작은 정원 나무 3그루(따뜻한 주거 단지 분위기)
  for (const [tx, tz, tr] of [[-0.36, -0.22, 0.055], [0.37, -0.21, 0.052], [0.36, 0.21, 0.048]] as const) {
    addMesh(g, new THREE.CylinderGeometry(0.010, 0.014, 0.065, 6), PAL.woodDark(), [tx, 0.082, tz]);
    addMesh(g, makeFoliagePuff(tr, Math.round((tx + 1) * 97), 1.05, 0.92, 1.05, 0.16, 0), PAL.leafMid(), [tx, 0.135, tz], undefined, undefined, 0);
  }

  // 2) 아파트 메인 동(좌측 7층 주동 + 우측 5층 보조동 + 중앙 로비 코어)
  const mainW = 0.44, mainH = 0.62, mainD = 0.34, mainX = -0.10;
  addMesh(g, makeBeveledBox(mainW, mainH, mainD, 0.010), wallCream, [mainX, 0.048 + mainH * 0.5, 0]);
  // 우측 보조동
  const subW = 0.28, subH = 0.44, subD = 0.30, subX = 0.22;
  addMesh(g, makeBeveledBox(subW, subH, subD, 0.009), wallWarm, [subX, 0.048 + subH * 0.5, 0.02]);

  // 1층 따뜻한 불빛 로비 현관 캐노피
  addMesh(g, makeBeveledBox(0.18, 0.095, 0.065, 0.006), warmWinBright, [mainX, 0.096, -mainD * 0.5 - 0.02]);
  addMesh(g, makeBeveledBox(0.22, 0.020, 0.10, 0.005), trimStone, [mainX, 0.150, -mainD * 0.5 - 0.032]);

  // 3) 발코니 슬래브 + 따뜻한 불 켜진 아파트 창문들(앞/뒤 + 측면)
  const rng = makeRng(202503);
  const addAptWindows = (cx: number, bw: number, bh: number, bd: number, cz: number, floors: number, cols: number) => {
    for (let fl = 0; fl < floors; fl++) {
      const fy = 0.175 + fl * ((bh - 0.16) / Math.max(1, floors));
      // 얇은 발코니 띠
      if (fl % 2 === 1) {
        addMesh(g, new THREE.BoxGeometry(bw + 0.016, 0.011, bd + 0.016), trimStone, [cx, fy - 0.028, cz]);
      }
      for (let c = 0; c < cols; c++) {
        const u = cols === 1 ? 0 : (c / (cols - 1) - 0.5) * (bw - 0.10);
        const litRoll = rng();
        const wMat = litRoll < 0.42 ? warmWin : litRoll < 0.72 ? warmWinBright : glassSoft;
        // 앞면·뒷면 창
        addMesh(g, new THREE.BoxGeometry(0.062, 0.044, 0.010), wMat, [cx + u, fy, cz - bd * 0.5 - 0.003]);
        const backMat = rng() < 0.65 ? warmWin : glassSoft;
        addMesh(g, new THREE.BoxGeometry(0.062, 0.044, 0.010), backMat, [cx + u, fy, cz + bd * 0.5 + 0.003]);
      }
      // 좌/우 측면 창
      const sideMat = rng() < 0.6 ? warmWin : glassSoft;
      addMesh(g, new THREE.BoxGeometry(0.010, 0.040, 0.088), sideMat, [cx - bw * 0.5 - 0.003, fy, cz]);
      addMesh(g, new THREE.BoxGeometry(0.010, 0.040, 0.088), sideMat, [cx + bw * 0.5 + 0.003, fy, cz]);
    }
  };
  addAptWindows(mainX, mainW, mainH, mainD, 0, 5, 3);
  addAptWindows(subX, subW, subH, subD, 0.02, 3, 2);

  // 옥상 파라펫 테두리
  const mainTop = 0.048 + mainH;
  const subTop = 0.048 + subH;
  addMesh(g, makeBeveledBox(mainW + 0.022, 0.024, mainD + 0.022, 0.005), roofMat, [mainX, mainTop + 0.010, 0]);
  addMesh(g, makeBeveledBox(subW + 0.020, 0.022, subD + 0.020, 0.005), roofMat, [subX, subTop + 0.009, 0.02]);

  // 4) 하트 지붕 간판(어느 방향에서 봐도 '우리 집'이 단번에 읽히는 상징!)
  const signBaseY = mainTop + 0.022;
  // 지붕 간판 지지 기둥 2개 + 받침대
  addMesh(g, makeBeveledBox(0.24, 0.018, 0.075, 0.004), signFrame, [mainX, signBaseY + 0.009, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.011, 0.012, 0.072, 6), signFrame, [mainX - 0.072, signBaseY + 0.048, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.011, 0.012, 0.072, 6), signFrame, [mainX + 0.072, signBaseY + 0.048, 0]);
  // 간판 둥근 흰색 테두리 보드
  addMesh(g, makeBeveledBox(0.26, 0.21, 0.036, 0.010), signFrame, [mainX, signBaseY + 0.165, 0]);

  // 3D 하트 형상(양면 앞/뒤 모두 도드라지게)
  const heartShape = new THREE.Shape();
  heartShape.moveTo(0, -0.068);
  heartShape.bezierCurveTo(0.014, -0.056, 0.088, -0.002, 0.088, 0.040);
  heartShape.bezierCurveTo(0.088, 0.078, 0.052, 0.094, 0.022, 0.078);
  heartShape.bezierCurveTo(0.008, 0.070, 0.002, 0.056, 0, 0.048);
  heartShape.bezierCurveTo(-0.002, 0.056, -0.008, 0.070, -0.022, 0.078);
  heartShape.bezierCurveTo(-0.052, 0.094, -0.088, 0.078, -0.088, 0.040);
  heartShape.bezierCurveTo(-0.088, -0.002, -0.014, -0.056, 0, -0.068);

  const heartGeo = new THREE.ExtrudeGeometry(heartShape, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.007,
    bevelSegments: 1,
    curveSegments: 8,
  });
  heartGeo.center();
  addMesh(g, heartGeo, heartCoral, [mainX, signBaseY + 0.165, 0]);
  // 하트 상단 은은한 포인트 하이라이트
  addMesh(g, new THREE.SphereGeometry(0.018, 8, 6), heartHighlight, [mainX - 0.036, signBaseY + 0.198, -0.028], undefined, [1.2, 0.7, 0.5]);
  addMesh(g, new THREE.SphereGeometry(0.018, 8, 6), heartHighlight, [mainX - 0.036, signBaseY + 0.198, 0.028], undefined, [1.2, 0.7, 0.5]);

  return g;
}

// ============================================================================
// 2. 나무 3종: 침엽수 · 활엽수 · 야자수 (인스턴싱용, 1드로콜)
// ============================================================================

export function createConiferTree(seed = 1): PropAsset {
  const rng = makeRng(seed * 7919 + 3);
  const raw = new THREE.Group();
  const trunkM = PAL.woodDark();
  const pineDeep = stdMat(0x234a2b, { roughness: 0.9, metalness: 0.0 });
  const pineMid = PAL.leafDark();
  const pineTip = PAL.leafMid();

  // 뿌리 퍼짐 있는 줄기
  addMesh(raw, new THREE.CylinderGeometry(0.024, 0.064, 0.36, 8), trunkM, [0, 0.18, 0]);

  // 5단 물결형(Scalloped) 가지 실루엣을 가진 입체 침엽수 수관!
  const tiers: Array<[number, number, number, number]> = [
    [0.20, 0.31, 0.28, 0.0],
    [0.37, 0.265, 0.26, 0.35],
    [0.54, 0.215, 0.24, 0.72],
    [0.70, 0.155, 0.22, 1.1],
    [0.85, 0.095, 0.19, 1.45],
  ];
  for (let i = 0; i < tiers.length; i++) {
    const [y, r, h, rot] = tiers[i];
    const segs = 14;
    const geo = new THREE.ConeGeometry(r, h, segs, 2);
    const pos = geo.getAttribute('position');
    for (let v = 0; v < pos.count; v++) {
      const px = pos.getX(v);
      const py = pos.getY(v);
      const pz = pos.getZ(v);
      const rad = Math.hypot(px, pz);
      if (rad > 0.005) {
        const ang = Math.atan2(pz, px);
        // 7갈래로 퍼져 살짝 늘어지는 전나무/가문비 가지 곡선
        const star = 1 + 0.22 * Math.cos(ang * 7 + i * 1.1) + (rng() - 0.5) * 0.08;
        const droop = py < 0 ? -0.028 * (star - 0.85) : 0;
        pos.setXYZ(v, px * star, py + droop, pz * star);
      }
    }
    const mat = i === 0 ? pineDeep : i < 3 ? pineMid : pineTip;
    addMesh(raw, geo, mat, [0, y + h * 0.44, 0], [0, rot, 0], undefined, 0.0);
  }

  return wrapSingleAsset(raw, 0.38, 0.32, 0.0);
}

export function createBroadleafTree(seed = 1): PropAsset {
  const rng = makeRng(seed * 5381 + 11);
  const raw = new THREE.Group();
  const trunkM = PAL.woodDark();
  const leaves = [PAL.leafDark(), PAL.leafMid(), PAL.leafLight()];

  // 뿌리 퍼짐 + 자연스러운 Y자 분기 줄기
  addMesh(raw, new THREE.CylinderGeometry(0.036, 0.076, 0.44, 8), trunkM, [0, 0.22, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rng() * 0.5;
    addMesh(raw, new THREE.CylinderGeometry(0.016, 0.028, 0.22, 6), trunkM, [Math.cos(a) * 0.075, 0.46, Math.sin(a) * 0.075], [Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45]);
  }

  // 6개 유기적 수관 덩어리 조합(아래쪽은 깊고 어둡게, 위쪽은 햇빛 밝게)
  const puffs: Array<[number, number, number, number, number]> = [
    [0.0, 0.67, 0.0, 0.27, 1],
    [-0.18, 0.57, 0.11, 0.20, 0],
    [0.19, 0.59, -0.09, 0.21, 1],
    [0.03, 0.80, -0.04, 0.20, 2],
    [-0.08, 0.61, -0.16, 0.18, 0],
    [0.10, 0.66, 0.15, 0.17, 2],
  ];
  for (let i = 0; i < puffs.length; i++) {
    const [px, py, pz, pr, ci] = puffs[i];
    addMesh(raw, makeFoliagePuff(pr, seed * 97 + i * 13, 1.08, 0.86, 1.04, 0.22, 1), leaves[ci], [px, py, pz], undefined, undefined, 0.0);
  }

  return wrapSingleAsset(raw, 0.46, 0.34, 0.0);
}

export function createPalmTree(seed = 1): PropAsset {
  const rng = makeRng(seed * 6133 + 5);
  const raw = new THREE.Group();
  const trunkM = PAL.wood();
  const trunkDarkM = PAL.woodDark();
  const palmDark = PAL.leafDark();
  const palmMid = PAL.leafMid();
  const palmBright = PAL.leafLight();

  // 마디가 살아있는 우아하게 휜 야자수 줄기(10마디 곡선)
  const segs = 10;
  let curX = -0.06;
  let curY = 0;
  let curZ = 0;
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const h = 0.082;
    const r0 = 0.056 * (1 - t * 0.48);
    const r1 = 0.056 * (1 - (t + 1 / segs) * 0.48);
    const tilt = 0.04 + t * 0.34;
    const ny = curY + Math.cos(tilt) * h;
    const nx = curX + Math.sin(tilt) * h;
    addMesh(raw, new THREE.CylinderGeometry(r1 * 1.06, r0, h * 1.06, 8), i % 2 === 0 ? trunkM : trunkDarkM, [(curX + nx) * 0.5, (curY + ny) * 0.5, curZ], [0, 0, -tilt]);
    curX = nx;
    curY = ny;
  }

  // 코코넛 4알
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    addMesh(raw, new THREE.SphereGeometry(0.032, 8, 6), trunkDarkM, [curX + Math.cos(a) * 0.036, curY - 0.025, curZ + Math.sin(a) * 0.036]);
  }

  // 2단 풍성하게 늘어지는 아치형 야자잎 10장 (하단 6장 길게 처짐 + 상단 4장 경쾌하게 솟음!)
  const addFrond = (ang: number, len: number, archH: number, drop: number, maxW: number, mat: THREE.Material) => {
    const fGroup = new THREE.Group();
    fGroup.position.set(curX, curY, curZ);
    fGroup.rotation.y = ang;

    const fRings: THREE.Vector3[][] = [];
    for (let s = 0; s <= 8; s++) {
      const u = s / 8;
      const z = u * len;
      const y = Math.sin(u * Math.PI * 0.72) * archH - Math.pow(u, 1.85) * drop;
      // 톱니형 깃털 리듬 + 뾰족한 잎 끝
      const rib = 1 + 0.14 * Math.sin(u * Math.PI * 5);
      const w = (Math.sin(Math.pow(u, 0.72) * Math.PI) * maxW + 0.003) * rib;
      const vDrop = w * 0.28; // 양쪽 잎이 V자로 살짝 접힘
      fRings.push([
        new THREE.Vector3(-w, y - vDrop, z),
        new THREE.Vector3(0, y + 0.010, z),
        new THREE.Vector3(w, y - vDrop, z),
        new THREE.Vector3(0, y - 0.005, z),
      ]);
    }
    addMesh(fGroup, makeLoftGeo(fRings, true), mat, undefined, undefined, undefined, 0.4);
    raw.add(fGroup);
  };

  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + rng() * 0.18;
    addFrond(ang, 0.44 + (i % 2) * 0.05, 0.11, 0.22, 0.088, i % 2 === 0 ? palmMid : palmDark);
  }
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + 0.42 + rng() * 0.18;
    addFrond(ang, 0.34, 0.17, 0.08, 0.072, palmBright);
  }

  return wrapSingleAsset(raw, 0.28, 0.22, 0.45);
}

export function createTree(kind: TreeKind, seed = 1): PropAsset {
  switch (kind) {
    case 'conifer':
      return createConiferTree(seed);
    case 'broadleaf':
      return createBroadleafTree(seed);
    case 'palm':
      return createPalmTree(seed);
  }
}

// ============================================================================
// 3. 뭉게구름 (createCloud(seed) — 따뜻한 햇빛 상단 + 부드러운 하늘빛 하단)
// ============================================================================

export function createCloud(seed = 1): PropAsset {
  const rng = makeRng(seed * 3571 + 29);
  const raw = new THREE.Group();
  const topWhite = stdMat(0xffffff, { roughness: 0.92, metalness: 0.0 });
  const midWhite = stdMat(0xf4f7fb, { roughness: 0.93, metalness: 0.0 });
  const baseCloud = stdMat(0xdfeaf5, { roughness: 0.95, metalness: 0.0 });

  // 서로 촘촘히 겹쳐 경계선이 부드럽게 녹아드는 몽실몽실 적운 9개 퍼프
  const puffs: Array<[number, number, number, number, number]> = [
    [0.0, 0.21, 0.0, 0.27, 2],
    [-0.16, 0.17, 0.03, 0.22, 1],
    [0.17, 0.18, -0.02, 0.23, 1],
    [-0.08, 0.26, -0.04, 0.19, 2],
    [0.09, 0.25, 0.05, 0.19, 2],
    [-0.29, 0.12, -0.01, 0.16, 0],
    [0.30, 0.13, 0.02, 0.16, 0],
    [-0.05, 0.13, 0.11, 0.16, 0],
    [0.07, 0.13, -0.10, 0.16, 0],
  ];

  const mats = [baseCloud, midWhite, topWhite];
  for (let i = 0; i < puffs.length; i++) {
    const [px, py, pz, pr, mi] = puffs[i];
    const jx = (rng() - 0.5) * 0.025;
    const jz = (rng() - 0.5) * 0.025;
    const geo = new THREE.IcosahedronGeometry(pr * (0.96 + rng() * 0.08), 2);
    const pos = geo.getAttribute('position');
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v);
      if (y < 0) pos.setY(v, y * 0.42);
    }
    addMesh(raw, geo, mats[mi], [px + jx, py, pz + jz], undefined, undefined, 1.6);
  }

  return wrapSingleAsset(raw, 0.12, 0.07, 1.6);
}

// ============================================================================
// 4. 지도 핀 (createPin — 완전한 구형 상단을 가진 유리 같은 주황 물방울 + 바닥 고리)
// ============================================================================

export function createPin(color: THREE.ColorRepresentation = 0xe86c2c): PinModel {
  const group = new THREE.Group();
  const dropPivot = new THREE.Group();
  group.add(dropPivot);

  const mainCol = new THREE.Color(color);
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  // 1) 완벽한 C1 연속 클래식 지도 물방울 핀(상단은 매끈한 구형 반구, 하단은 우아한 오목-볼록 테이퍼!)
  const R = 0.285;
  const cy = 0.715; // cy + R = 1.000
  const yTip = 0.055;
  const dropPts: THREE.Vector2[] = [];

  // 하단 테이퍼(yTip -> cy, 각도 접선 일치 큐빅 베지어!)
  const p0 = new THREE.Vector2(0.002, yTip);
  const p1 = new THREE.Vector2(0.032, yTip + 0.16);
  const p2 = new THREE.Vector2(R, cy - 0.24);
  const p3 = new THREE.Vector2(R, cy);
  const lowerSteps = 18;
  for (let i = 0; i <= lowerSteps; i++) {
    const t = i / lowerSteps;
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
    const y = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y;
    dropPts.push(new THREE.Vector2(x, y));
  }
  // 상단 완벽한 구형 반구(cy -> 1.000)
  const upperSteps = 14;
  for (let i = 1; i <= upperSteps; i++) {
    const phi = (i / upperSteps) * (Math.PI * 0.5);
    const x = Math.max(0.001, Math.cos(phi) * R);
    const y = cy + Math.sin(phi) * R;
    dropPts.push(new THREE.Vector2(x, y));
  }

  const dropGeo = new THREE.LatheGeometry(dropPts, 28);
  const dropMat = new THREE.MeshPhysicalMaterial({
    color: mainCol,
    roughness: 0.05,
    metalness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 0.98,
    transparent: true,
    opacity: 0.84,
    emissive: mainCol,
    emissiveIntensity: 0.24,
  });
  const dropMesh = new THREE.Mesh(dropGeo, dropMat);
  dropMesh.castShadow = true;
  dropPivot.add(dropMesh);
  ownedGeos.push(dropGeo);
  ownedMats.push(dropMat);

  // 2) 유리 물방울 속에 은은히 빛나는 백금·진주 코어(앞뒤 떠 보이는 링 제거 -> 보석 같은 유리 깊이감!)
  const coreGeo = new THREE.SphereGeometry(0.128, 16, 12);
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xfffaf2,
    emissive: 0xffe4b2,
    emissiveIntensity: 0.72,
    roughness: 0.14,
    metalness: 0.12,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.y = cy;
  dropPivot.add(coreMesh);
  ownedGeos.push(coreGeo);
  ownedMats.push(coreMat);

  // 3) 바닥 고리 (접지 주황 고리 + 은은한 파동 고리, y=0)
  const innerRingGeo = new THREE.TorusGeometry(0.22, 0.022, 8, 28);
  innerRingGeo.rotateX(Math.PI / 2);
  const innerRingMat = new THREE.MeshStandardMaterial({
    color: mainCol,
    emissive: mainCol,
    emissiveIntensity: 0.45,
    roughness: 0.22,
    metalness: 0.25,
  });
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.position.y = 0.022;
  group.add(innerRing);
  ownedGeos.push(innerRingGeo);
  ownedMats.push(innerRingMat);

  const outerRingGeo = new THREE.TorusGeometry(0.36, 0.012, 6, 28);
  outerRingGeo.rotateX(Math.PI / 2);
  const outerRingMat = new THREE.MeshStandardMaterial({
    color: mainCol,
    emissive: mainCol,
    emissiveIntensity: 0.32,
    transparent: true,
    opacity: 0.52,
    roughness: 0.28,
    metalness: 0.1,
    depthWrite: false,
  });
  const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
  outerRing.position.y = 0.012;
  group.add(outerRing);
  ownedGeos.push(outerRingGeo);
  ownedMats.push(outerRingMat);

  return {
    group,
    update(tSec: number) {
      dropPivot.position.y = Math.sin(tSec * 2.6) * 0.028;
      dropPivot.rotation.y = tSec * 0.65;
      const pulse = 1 + Math.sin(tSec * 2.6) * 0.14;
      outerRing.scale.set(pulse, 1, pulse);
      outerRingMat.opacity = 0.58 - Math.sin(tSec * 2.6) * 0.22;
    },
    dispose() {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}
