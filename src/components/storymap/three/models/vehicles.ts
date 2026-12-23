// 스토리맵 3D 주인공 탈것 4종 (비행기·자동차·기차·배)
// Pass 2 개량: 각 모형 9,500~12,500 삼각형 엄수, 비례·곡면·실루엣·브랜드 디테일 완성.
// 모든 모형은 정지 기준 크기 1(가장 긴 변), 바닥 y=0, 앞 -Z 규약을 정확히 따른다.

import * as THREE from 'three';
import {
  PAL,
  addMesh,
  addStrut,
  bakeRawToGeos,
  createBakedMaterial,
  instantiateBaked,
  makeBeveledBox,
  makeLoftGeo,
  makeRoundedBox,
  stdMat,
} from './kit';

export type VehicleKind = 'car' | 'plane' | 'train' | 'ship';

export interface VehicleModel {
  group: THREE.Group;
  update(tSec: number, speed01: number, bank: number): void;
  dispose(): void;
}

// 공용 헬퍼: 에어포일 날개·꼬리날개 3D 로프트 생성 (앞이 -Z)
function makeAirfoilWing(opts: {
  stations: Array<{
    x: number;
    y: number;
    zLead: number;
    chord: number;
    thick: number;
    camber?: number;
  }>;
  profileSegs?: number;
}): THREE.BufferGeometry {
  const nProf = opts.profileSegs ?? 16;
  const rings: THREE.Vector3[][] = [];

  for (const st of opts.stations) {
    const ring: THREE.Vector3[] = [];
    const camber = st.camber ?? 0.024;
    for (let i = 0; i < nProf; i++) {
      const ang = (i / nProf) * Math.PI * 2;
      const u = 0.5 * (1 - Math.cos(ang));
      const sign = Math.sin(ang) >= 0 ? 1 : -1;
      const yt =
        5 *
        st.thick *
        (0.2969 * Math.sqrt(Math.max(0, u)) -
          0.126 * u -
          0.3516 * u * u +
          0.2843 * u * u * u -
          0.1015 * u * u * u * u);
      const yc = camber * st.chord * Math.sin(Math.PI * u);
      const y = st.y + yc + sign * yt;
      const z = st.zLead + u * st.chord;
      ring.push(new THREE.Vector3(st.x, y, z));
    }
    rings.push(ring);
  }
  return makeLoftGeo(rings, true);
}

// ============================================================================
// 1. 비행기 (쌍발 여객기 — 둥근 기수, 연속 6면 조종석 창, 전진 배치 엔진 팬, 선명한 땅콩 꼬리)
// ============================================================================

function createPlane(): VehicleModel {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const rawStatic = new THREE.Group();

  const whiteM = stdMat(0xf8f6f2, { roughness: 0.34, metalness: 0.08 });
  const bellyM = stdMat(0xdce2e8, { roughness: 0.44, metalness: 0.16 });
  const orangeM = PAL.peanutOrange();
  const goldTrimM = stdMat(0xf5b456, { roughness: 0.34, metalness: 0.25 });
  const peanutBodyM = stdMat(0xf9e5c2, { roughness: 0.44, metalness: 0.04 });
  const peanutOutlineM = stdMat(0x7c451c, { roughness: 0.56, metalness: 0.05 });
  const darkGlassM = stdMat(0x16293d, { roughness: 0.07, metalness: 0.24 });
  const silverM = PAL.steelLight();
  const chromeM = PAL.chrome();
  const darkMetalM = PAL.steelDark();

  const CY = 0.145;
  const R = 0.064;

  // 1) 동체 메인 로프트 (더 친근하고 둥근 비-뾰족 기수, 28 원주 세그먼트)
  const fuseStations: Array<[number, number, number, number]> = [
    [-0.495, 0.012, 0.011, -0.014],
    [-0.486, 0.028, 0.025, -0.012],
    [-0.468, 0.042, 0.039, -0.008],
    [-0.442, 0.054, 0.051, -0.004],
    [-0.408, 0.061, 0.060, -0.001],
    [-0.365, 0.064, 0.065, 0.001],
    [-0.300, 0.064, 0.067, 0.0],
    [-0.160, 0.064, 0.067, 0.0],
    [0.0, 0.064, 0.067, 0.0],
    [0.140, 0.064, 0.067, 0.0],
    [0.230, 0.061, 0.064, 0.002],
    [0.310, 0.052, 0.055, 0.008],
    [0.380, 0.040, 0.043, 0.015],
    [0.435, 0.025, 0.029, 0.023],
    [0.478, 0.013, 0.015, 0.029],
    [0.498, 0.005, 0.006, 0.032],
  ];
  const fSegs = 28;
  const fuseRings: THREE.Vector3[][] = [];
  for (const [z, rx, ry, yo] of fuseStations) {
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < fSegs; i++) {
      const a = (i / fSegs) * Math.PI * 2;
      const sy = Math.sin(a);
      const yMul = sy < 0 ? 0.94 : 1.03;
      ring.push(new THREE.Vector3(Math.cos(a) * rx, CY + yo + sy * ry * yMul, z));
    }
    fuseRings.push(ring);
  }
  addMesh(rawStatic, makeLoftGeo(fuseRings, true), whiteM, undefined, undefined, undefined, 1.3);

  // 따뜻한 주황 치트라인 띠 + 골드 얇은 상단선 (꼬리 날개로 우아하게 솟아오름)
  for (const sx of [-1, 1]) {
    const stripePts: THREE.Vector3[] = [];
    const goldPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const u = i / 18;
      const z = -0.455 + u * 0.87;
      let rx = R;
      let yo = 0;
      for (let k = 0; k < fuseStations.length - 1; k++) {
        const a = fuseStations[k];
        const b = fuseStations[k + 1];
        if (z >= a[0] && z <= b[0]) {
          const t = (z - a[0]) / (b[0] - a[0]);
          rx = a[1] + (b[1] - a[1]) * t;
          yo = a[3] + (b[3] - a[3]) * t;
          break;
        }
      }
      const tailRise = Math.max(0, (z - 0.16) / 0.28);
      const yMid = CY + yo - 0.011 + tailRise * tailRise * 0.056;
      const ang = Math.asin(Math.max(-0.85, Math.min(0.85, (yMid - (CY + yo)) / Math.max(0.01, rx))));
      const xSurf = sx * Math.cos(ang) * (rx + 0.0018);
      stripePts.push(new THREE.Vector3(xSurf, yMid, z));
      goldPts.push(new THREE.Vector3(sx * Math.cos(ang) * (rx + 0.0015), yMid + 0.010, z));
    }
    addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stripePts), 22, 0.0076, 5, false), orangeM, undefined, undefined, undefined, 1.1);
    addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(goldPts), 18, 0.0024, 4, false), goldTrimM, undefined, undefined, undefined, 1.1);
  }

  // 수직 꼬리날개 앞전 등지느러미 필렛(Dorsal Fin Fillet — 실제 여객기 연결부 유선형 디테일)
  addMesh(rawStatic, makeBeveledBox(0.010, 0.030, 0.11, 0.003), orangeM, [0, CY + 0.052, 0.255], [0.22, 0, 0]);
  // 주익 위 에일러론·플랩 제어면 미세 경계선
  for (const sx of [-1, 1]) {
    addStrut(rawStatic, new THREE.Vector3(sx * 0.09, CY - 0.008, 0.042), new THREE.Vector3(sx * 0.44, CY + 0.032, 0.105), 0.0018, silverM, 0.0018, 4);
  }
  addMesh(rawStatic, new THREE.SphereGeometry(0.070, 16, 12), bellyM, [0, CY - 0.044, -0.02], undefined, [1.04, 0.42, 3.0], 1.2);
  addMesh(rawStatic, new THREE.SphereGeometry(0.015, 10, 8), whiteM, [0, CY + 0.067, 0.14], undefined, [0.85, 0.46, 2.3], 1.2);
  addMesh(rawStatic, makeBeveledBox(0.003, 0.016, 0.020, 0.001), orangeM, [0, CY + 0.074, -0.21], [0.22, 0, 0]);
  addMesh(rawStatic, new THREE.CylinderGeometry(0.004, 0.006, 0.016, 8), darkMetalM, [0, CY + 0.032, 0.502], [Math.PI / 2, 0, 0]);

  // 2) 연속 곡면 조종석 랩어라운드 창 (A350/B787 스타일의 둥근 기수 밀착 파노라마 글라스 + 세로 필러!)
  const ckPts: THREE.Vector3[][] = [];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI * 0.42 + (i / 12) * Math.PI * 0.84; // -75°..+75°
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const zBot = -0.448 + (1 - ca) * 0.062;
    const zTop = -0.422 + (1 - ca) * 0.056;
    const rBot = 0.054 + (1 - ca) * 0.008;
    const rTop = 0.056 + (1 - ca) * 0.008;
    ckPts.push([
      new THREE.Vector3(sa * rBot, CY + 0.008 + (1 - ca) * 0.004, zBot),
      new THREE.Vector3(sa * (rBot + 0.004), CY + 0.010 + (1 - ca) * 0.004, zBot - 0.002),
      new THREE.Vector3(sa * (rTop + 0.004), CY + 0.027 + (1 - ca) * 0.004, zTop - 0.002),
      new THREE.Vector3(sa * rTop, CY + 0.029 + (1 - ca) * 0.004, zTop),
    ]);
  }
  addMesh(rawStatic, makeLoftGeo(ckPts, true), darkGlassM, undefined, undefined, undefined, 1.0);
  // 조종석 흰색 중앙·측면 창틀 기둥 5개
  for (const ang of [-0.95, -0.45, 0, 0.45, 0.95]) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const z0 = -0.450 + (1 - ca) * 0.062;
    const z1 = -0.424 + (1 - ca) * 0.056;
    const r0 = 0.058 + (1 - ca) * 0.008;
    const r1 = 0.060 + (1 - ca) * 0.008;
    addStrut(rawStatic, new THREE.Vector3(sa * r0, CY + 0.009 + (1 - ca) * 0.004, z0), new THREE.Vector3(sa * r1, CY + 0.028 + (1 - ca) * 0.004, z1), 0.0022, whiteM, 0.0022, 4);
  }

  // 3) 객실 창 줄 (양쪽 각 20개 둥근 타원 창 + 은색 테두리 + 승객문 3쌍)
  const winGeo = new THREE.CylinderGeometry(0.0062, 0.0062, 0.005, 8);
  winGeo.rotateZ(Math.PI / 2);
  const frameGeo = new THREE.CylinderGeometry(0.0076, 0.0076, 0.003, 8);
  frameGeo.rotateZ(Math.PI / 2);

  for (const sx of [-1, 1]) {
    for (let i = 0; i < 20; i++) {
      const z = -0.305 + i * 0.0285;
      if (i === 1 || i === 11) continue;
      addMesh(rawStatic, frameGeo, silverM, [sx * (R - 0.0004), CY + 0.015, z], undefined, [1, 1.28, 0.88]);
      addMesh(rawStatic, winGeo, darkGlassM, [sx * (R + 0.0006), CY + 0.015, z], undefined, [1, 1.24, 0.84]);
    }
    for (const dz of [-0.34, 0.0, 0.275]) {
      const rDoor = dz > 0.25 ? 0.057 : R;
      addMesh(rawStatic, new THREE.BoxGeometry(0.003, 0.044, 0.022), silverM, [sx * (rDoor - 0.0002), CY + 0.008, dz]);
      addMesh(rawStatic, winGeo, darkGlassM, [sx * (rDoor + 0.0008), CY + 0.018, dz], undefined, [1, 1.1, 0.72]);
    }
  }

  // 4) 당당하고 우아한 후퇴 주익 (B787/A350 비례로 익현·날개폭 보강 + 주황 윙렛)
  for (const sx of [-1, 1]) {
    const wingGeo = makeAirfoilWing({
      profileSegs: 16,
      stations: [
        { x: sx * 0.045, y: CY - 0.022, zLead: -0.170, chord: 0.235, thick: 0.027, camber: 0.02 },
        { x: sx * 0.160, y: CY - 0.010, zLead: -0.115, chord: 0.172, thick: 0.020, camber: 0.022 },
        { x: sx * 0.300, y: CY + 0.006, zLead: -0.038, chord: 0.118, thick: 0.014, camber: 0.02 },
        { x: sx * 0.430, y: CY + 0.024, zLead: 0.036, chord: 0.072, thick: 0.0095, camber: 0.016 },
        { x: sx * 0.478, y: CY + 0.033, zLead: 0.068, chord: 0.052, thick: 0.007, camber: 0.01 },
      ],
    });
    addMesh(rawStatic, wingGeo, whiteM, undefined, undefined, undefined, 1.0);

    // 주황 블렌디드 윙렛 (Sharklet)
    const wingletGeo = makeAirfoilWing({
      profileSegs: 12,
      stations: [
        { x: sx * 0.476, y: CY + 0.033, zLead: 0.068, chord: 0.052, thick: 0.0068, camber: 0 },
        { x: sx * 0.490, y: CY + 0.048, zLead: 0.078, chord: 0.045, thick: 0.0056, camber: 0 },
        { x: sx * 0.498, y: CY + 0.075, zLead: 0.094, chord: 0.035, thick: 0.0044, camber: 0 },
        { x: sx * 0.502, y: CY + 0.104, zLead: 0.110, chord: 0.024, thick: 0.0030, camber: 0 },
      ],
    });
    addMesh(rawStatic, wingletGeo, orangeM, undefined, undefined, undefined, 1.0);

    // 주익 아래 플랩 트랙 페어링 3개
    for (const [fx, fy, fz, fLen] of [
      [0.145, CY - 0.022, 0.050, 0.058],
      [0.250, CY - 0.010, 0.072, 0.048],
      [0.355, CY + 0.006, 0.092, 0.038],
    ]) {
      addMesh(rawStatic, new THREE.SphereGeometry(0.0072, 8, 6), bellyM, [sx * fx, fy, fz], undefined, [0.7, 0.85, fLen / 0.015], 1.1);
    }

    // 수평 꼬리날개
    const hTailGeo = makeAirfoilWing({
      profileSegs: 12,
      stations: [
        { x: sx * 0.014, y: CY + 0.034, zLead: 0.345, chord: 0.118, thick: 0.012, camber: 0 },
        { x: sx * 0.100, y: CY + 0.044, zLead: 0.398, chord: 0.080, thick: 0.0085, camber: 0 },
        { x: sx * 0.192, y: CY + 0.056, zLead: 0.455, chord: 0.042, thick: 0.0052, camber: 0 },
      ],
    });
    addMesh(rawStatic, hTailGeo, whiteM, undefined, undefined, undefined, 1.0);
  }

  // 5) 수직 꼬리날개 (주황색 + 양면 선명한 갈색 테두리 입체 땅콩 엠블럼!)
  const vTailRings: THREE.Vector3[][] = [];
  const vStations: Array<[number, number, number, number]> = [
    [CY + 0.042, 0.262, 0.192, 0.014],
    [CY + 0.105, 0.312, 0.154, 0.012],
    [CY + 0.175, 0.368, 0.118, 0.0095],
    [CY + 0.242, 0.418, 0.084, 0.007],
    [CY + 0.276, 0.444, 0.066, 0.005],
  ];
  const vProf = 14;
  for (const [y, zL, ch, th] of vStations) {
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < vProf; i++) {
      const ang = (i / vProf) * Math.PI * 2;
      const u = 0.5 * (1 - Math.cos(ang));
      const sign = Math.sin(ang) >= 0 ? 1 : -1;
      const xt = 4.6 * th * (0.2969 * Math.sqrt(Math.max(0, u)) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * u * u * u * u);
      ring.push(new THREE.Vector3(sign * xt, y, zL + u * ch));
    }
    vTailRings.push(ring);
  }
  addMesh(rawStatic, makeLoftGeo(vTailRings, true), orangeM, undefined, undefined, undefined, 1.0);

  // 수직 꼬리날개 양면 또렷한 땅콩 무늬 (진갈색 테두리 + 따뜻한 구운 땅콩 황금 크림색 + 허리 음영)
  const roastedPeanutM = stdMat(0xf4d398, { roughness: 0.42, metalness: 0.05 });
  for (const sx of [-1, 1]) {
    const peanutG = new THREE.Group();
    peanutG.position.set(sx * 0.0082, CY + 0.165, 0.412);
    peanutG.rotation.x = -0.50;
    addMesh(peanutG, new THREE.SphereGeometry(0.030, 12, 10), peanutOutlineM, [0, 0.023, 0], undefined, [0.22, 1.04, 0.94], 1.1);
    addMesh(peanutG, new THREE.SphereGeometry(0.033, 12, 10), peanutOutlineM, [0, -0.023, 0], undefined, [0.22, 1.06, 0.98], 1.1);
    addMesh(peanutG, new THREE.CylinderGeometry(0.020, 0.021, 0.024, 10), peanutOutlineM, [0, 0, 0], undefined, [0.22, 1, 0.86], 1.1);
    const offX = sx * 0.0024;
    addMesh(peanutG, new THREE.SphereGeometry(0.0245, 12, 10), roastedPeanutM, [offX, 0.023, 0], undefined, [0.24, 1.02, 0.90], 1.1);
    addMesh(peanutG, new THREE.SphereGeometry(0.0275, 12, 10), roastedPeanutM, [offX, -0.023, 0], undefined, [0.24, 1.04, 0.94], 1.1);
    addMesh(peanutG, new THREE.CylinderGeometry(0.0155, 0.0165, 0.022, 10), peanutBodyM, [offX, 0, 0], undefined, [0.24, 1, 0.82], 1.1);
    rawStatic.add(peanutG);
  }

  // 6) 전진 배치된 당당한 쌍발 터보팬 엔진 (실제 여객기처럼 주익 앞전 앞으로 뻗어 나옴!)
  const enginePositions: [number, number, number][] = [
    [-0.180, CY - 0.052, -0.135],
    [0.180, CY - 0.052, -0.135],
  ];

  for (const [ex, ey, ez] of enginePositions) {
    addMesh(rawStatic, makeBeveledBox(0.016, 0.044, 0.132, 0.004), bellyM, [ex, ey + 0.032, ez + 0.052], [-0.10, 0, 0]);

    const nacPts: THREE.Vector2[] = [
      new THREE.Vector2(0.027, -0.056),
      new THREE.Vector2(0.032, -0.080),
      new THREE.Vector2(0.036, -0.084),
      new THREE.Vector2(0.043, -0.068),
      new THREE.Vector2(0.046, -0.018),
      new THREE.Vector2(0.044, 0.034),
      new THREE.Vector2(0.035, 0.074),
      new THREE.Vector2(0.025, 0.076),
    ];
    const nacGeo = new THREE.LatheGeometry(nacPts, 22);
    nacGeo.rotateX(Math.PI / 2);
    addMesh(rawStatic, nacGeo, whiteM, [ex, ey, ez], undefined, undefined, 1.3);

    const lip = new THREE.TorusGeometry(0.0355, 0.0038, 8, 22);
    addMesh(rawStatic, lip, chromeM, [ex, ey, ez - 0.082], undefined, undefined, 1.3);

    const band = new THREE.CylinderGeometry(0.0456, 0.0448, 0.025, 22, 1, true);
    band.rotateX(Math.PI / 2);
    addMesh(rawStatic, band, orangeM, [ex, ey, ez - 0.042], undefined, undefined, 1.3);

    const innerDuct = new THREE.CylinderGeometry(0.031, 0.029, 0.05, 16, 1, true);
    innerDuct.rotateX(Math.PI / 2);
    addMesh(rawStatic, innerDuct, darkMetalM, [ex, ey, ez - 0.052]);

    const coreNozzle = new THREE.CylinderGeometry(0.022, 0.017, 0.048, 16);
    coreNozzle.rotateX(Math.PI / 2);
    addMesh(rawStatic, coreNozzle, darkMetalM, [ex, ey, ez + 0.086]);

    const exhaustCone = new THREE.ConeGeometry(0.011, 0.036, 12);
    exhaustCone.rotateX(Math.PI / 2);
    addMesh(rawStatic, exhaustCone, silverM, [ex, ey, ez + 0.118]);
  }

  // 정점 기준 정밀 바운딩 박스 계산 -> 정적 본체 + 회전 팬 + 항법등 완벽 정렬
  rawStatic.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vv = new THREE.Vector3();
  rawStatic.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry) return;
    const p = o.geometry.getAttribute('position');
    if (!p) return;
    for (let i = 0; i < p.count; i++) {
      vv.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      box.expandByPoint(vv);
    }
  });
  const sz = new THREE.Vector3();
  const cen = new THREE.Vector3();
  box.getSize(sz);
  box.getCenter(cen);
  const normScale = 1.0 / Math.max(sz.x, sz.y, sz.z);
  const toNorm = (x: number, y: number, z: number): [number, number, number] => [
    (x - cen.x) * normScale,
    (y - box.min.y) * normScale,
    (z - cen.z) * normScale,
  ];

  const bakedBody = bakeRawToGeos(rawStatic, {
    normalizeSize: 1.0,
    alignBottomY: true,
    centerXZ: true,
    aoHeight: 0.14,
    aoStrength: 0.15,
    defaultCrease: 0.85,
  });
  const bodyInst = instantiateBaked(bakedBody);
  bodyPivot.add(bodyInst.group);

  // 회전하는 쌍발 엔진 팬 (각 16개 곡면 블레이드 + 중앙 스피너)
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const fanGroups: THREE.Group[] = [];
  const bladeMat = createBakedMaterial({ glass: false });
  ownedMats.push(bladeMat);

  for (const [ex, ey, ez] of enginePositions) {
    const rawFan = new THREE.Group();
    const sp = new THREE.ConeGeometry(0.0108, 0.026, 12);
    sp.rotateX(-Math.PI / 2);
    addMesh(rawFan, sp, darkMetalM, [0, 0, -0.008], undefined, undefined, 1.2);
    addMesh(rawFan, new THREE.SphereGeometry(0.004, 8, 6), whiteM, [0, 0, -0.019]);

    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const bHolder = new THREE.Group();
      bHolder.rotation.z = ang;
      addMesh(bHolder, new THREE.BoxGeometry(0.0026, 0.023, 0.013), i % 2 === 0 ? chromeM : silverM, [0, 0.019, 0], [0, 0.42, 0]);
      rawFan.add(bHolder);
    }

    const fanBaked = bakeRawToGeos(rawFan, {
      normalizeSize: undefined,
      alignBottomY: false,
      centerXZ: false,
      aoHeight: 0,
      aoStrength: 0,
    });
    const fanG = new THREE.Group();
    if (fanBaked.solid) {
      fanBaked.solid.scale(normScale, normScale, normScale);
      const fm = new THREE.Mesh(fanBaked.solid, bladeMat);
      fanG.add(fm);
      ownedGeos.push(fanBaked.solid);
    }
    fanG.position.set(...toNorm(ex, ey, ez - 0.058));
    bodyPivot.add(fanG);
    fanGroups.push(fanG);
  }

  // 깜빡이는 항법등 (윙팁 좌 빨강·우 초록 + 스트로브 + 상하 비콘)
  const makeLightDot = (hex: number, radius: number, pos: [number, number, number]) => {
    const g = new THREE.SphereGeometry(radius * normScale, 8, 6);
    const m = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 1.8,
      roughness: 0.2,
      metalness: 0,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...toNorm(pos[0], pos[1], pos[2]));
    bodyPivot.add(mesh);
    ownedGeos.push(g);
    ownedMats.push(m);
    return m;
  };

  makeLightDot(0xff2e2e, 0.0068, [-0.495, CY + 0.100, 0.108]);
  makeLightDot(0x28e858, 0.0068, [0.495, CY + 0.100, 0.108]);
  const strobeL = makeLightDot(0xffffff, 0.0060, [-0.495, CY + 0.090, 0.128]);
  const strobeR = makeLightDot(0xffffff, 0.0060, [0.495, CY + 0.090, 0.128]);
  const strobeTail = makeLightDot(0xffffff, 0.0058, [0, CY + 0.036, 0.494]);
  const beaconTop = makeLightDot(0xff2820, 0.0066, [0, CY + 0.068, -0.08]);
  const beaconBot = makeLightDot(0xff2820, 0.0066, [0, CY - 0.056, 0.02]);

  return {
    group: root,
    update(tSec: number, speed01: number, bank: number) {
      const clampedBank = Math.max(-0.75, Math.min(0.75, bank));
      bodyPivot.rotation.z = -clampedBank * 0.52;
      bodyPivot.rotation.x = 0.035 * speed01 + Math.sin(tSec * 2.1) * 0.016;
      bodyPivot.position.y = Math.sin(tSec * 2.4) * 0.010;

      const spin = tSec * (14 + speed01 * 24);
      fanGroups[0].rotation.z = spin;
      fanGroups[1].rotation.z = -spin;

      const cyc = tSec % 1.35;
      const strobeOn = cyc < 0.08 || (cyc > 0.16 && cyc < 0.24) ? 4.2 : 0.25;
      strobeL.emissiveIntensity = strobeOn;
      strobeR.emissiveIntensity = strobeOn;
      strobeTail.emissiveIntensity = strobeOn * 0.9;

      const bCyc = (tSec + 0.55) % 1.1;
      const beaconOn = bCyc < 0.14 ? 3.8 : 0.2;
      beaconTop.emissiveIntensity = beaconOn;
      beaconBot.emissiveIntensity = beaconOn;
    },
    dispose() {
      bodyInst.dispose();
      bakedBody.solid?.dispose();
      bakedBody.glass?.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
    },
  };
}

// ============================================================================
// 2. 자동차 — 르노삼성 '뉴 QM5' (LE 트림, 푸른빛 짙은 회색 펄 실차 사진 기준)
// 전장 4,525 × 전폭 1,855 × 전고 1,710 × 축거 2,690mm 비례, 삼각형 16,000 이하.
// 번호판·후면 'QM5'/'LE' 배지는 512×192 공유 캔버스 텍스처 1장·재질 1개로 처리(+1 드로콜).
// ============================================================================

const PLATE_CANVAS_W = 512;
const PLATE_CANVAS_H = 192;
const PLATE_BAND_H = 108;

let currentCarPlateText: string | null = null;
let sharedPlateCanvas: HTMLCanvasElement | null = null;
let sharedPlateTex: THREE.CanvasTexture | null = null;
let sharedPlateMat: THREE.MeshStandardMaterial | null = null;
let plateRefCount = 0;

/**
 * 상단(512×108)에 한국 흰색 긴 번호판(520×110 비율)을,
 * 하단 투명 영역(512×84)에 후면 은색 'QM5' / 'LE' 배지를 한 캔버스에 그린다.
 */
function drawCarPlateCanvas(canvas: HTMLCanvasElement, rawText: string | null): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = PLATE_BAND_H;
  ctx.clearRect(0, 0, W, canvas.height);

  // ---- 상단: 한국 흰색 번호판 (불투명) ----
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fafbfc');
  bg.addColorStop(0.5, '#f2f4f7');
  bg.addColorStop(1, '#e5e8ee');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // 바깥 검은 테두리 (한국 번호판 규격 감각의 둥근 직사각 테두리)
  const pad = 5;
  const r = 10;
  ctx.strokeStyle = '#15181e';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(pad + r, pad);
  ctx.lineTo(W - pad - r, pad);
  ctx.quadraticCurveTo(W - pad, pad, W - pad, pad + r);
  ctx.lineTo(W - pad, H - pad - r);
  ctx.quadraticCurveTo(W - pad, H - pad, W - pad - r, H - pad);
  ctx.lineTo(pad + r, H - pad);
  ctx.quadraticCurveTo(pad, H - pad, pad, H - pad - r);
  ctx.lineTo(pad, pad + r);
  ctx.quadraticCurveTo(pad, pad, pad + r, pad);
  ctx.closePath();
  ctx.stroke();

  // 좌우 고정 볼트 캡
  for (const bx of [26, W - 26]) {
    ctx.fillStyle = '#c5cbd4';
    ctx.beginPath();
    ctx.arc(bx, H * 0.5, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#7e8692';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // 글자는 코드에 절대 넣지 않으며, setCarPlate로 전달된 값이 있을 때만 또렷하게 그린다.
  const text = (rawText ?? '').trim();
  if (text) {
    ctx.fillStyle = '#111419';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font =
      "800 68px 'Noto Sans KR', 'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', 'WenQuanYi Zen Hei', sans-serif";

    const maxTextW = W - 88;
    const measured = ctx.measureText(text).width;
    const scaleX = measured > maxTextW ? maxTextW / measured : 1;

    ctx.save();
    ctx.translate(W * 0.5, H * 0.53);
    ctx.scale(scaleX, 1.0);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // ---- 하단 투명 칸: 후면 크롬 은색 'QM5' (좌) / 'LE' (우) 레터링 ----
  const drawChromeBadge = (label: string, cx: number, cy: number, stretchX: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.transform(stretchX, 0, -0.18, 1.0, 0, 0); // 실차 크롬 레터링의 살짝 기울어진 넓은 자간
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = "800 50px 'DejaVu Sans', 'Liberation Sans', 'Noto Sans', Arial, sans-serif";
    // 입체감을 살리는 어두운 외곽 베벨 + 상하 메탈릭 실버 그라데이션
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#3c434d';
    ctx.strokeText(label, 0, 1);

    const grad = ctx.createLinearGradient(0, -24, 0, 24);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.35, '#e6ecf4');
    grad.addColorStop(0.55, '#aeb8c6');
    grad.addColorStop(0.78, '#eef3f9');
    grad.addColorStop(1.0, '#9ba5b3');
    ctx.fillStyle = grad;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  };

  drawChromeBadge('QM5', 128, 152, 1.15);
  drawChromeBadge('LE', 384, 152, 1.22);
}

function acquireSharedPlateMaterial(): THREE.MeshStandardMaterial {
  if (!sharedPlateMat) {
    if (typeof document !== 'undefined') {
      sharedPlateCanvas = document.createElement('canvas');
      sharedPlateCanvas.width = PLATE_CANVAS_W;
      sharedPlateCanvas.height = PLATE_CANVAS_H;
      drawCarPlateCanvas(sharedPlateCanvas, currentCarPlateText);

      sharedPlateTex = new THREE.CanvasTexture(sharedPlateCanvas);
      sharedPlateTex.colorSpace = THREE.SRGBColorSpace;
      sharedPlateTex.generateMipmaps = true;
      sharedPlateTex.minFilter = THREE.LinearMipmapLinearFilter;
      sharedPlateTex.magFilter = THREE.LinearFilter;
      sharedPlateTex.anisotropy = 8;
      sharedPlateTex.needsUpdate = true;
    }
    sharedPlateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedPlateTex,
      roughness: 0.30,
      metalness: 0.14,
      alphaTest: 0.32,
    });
  }
  plateRefCount++;
  return sharedPlateMat;
}

function releaseSharedPlateMaterial(): void {
  plateRefCount = Math.max(0, plateRefCount - 1);
  if (plateRefCount === 0) {
    sharedPlateTex?.dispose();
    sharedPlateMat?.dispose();
    sharedPlateTex = null;
    sharedPlateMat = null;
    sharedPlateCanvas = null;
  }
}

/**
 * 자동차 앞뒤 번호판 글자를 설정/갱신한다(null 또는 빈 문자열이면 글자 없는 흰 판).
 * 모형 생성 전·후 어느 시점에 불러도 즉시 반영되며, 공유 텍스처 1장만 다시 그린다.
 */
export function setCarPlate(text: string | null): void {
  const normalized = text && text.trim() ? text.trim() : null;
  if (normalized === currentCarPlateText && sharedPlateTex) return;
  currentCarPlateText = normalized;
  if (sharedPlateCanvas && sharedPlateTex) {
    drawCarPlateCanvas(sharedPlateCanvas, currentCarPlateText);
    sharedPlateTex.needsUpdate = true;
  }
}

/** 표면 점 + 바깥 법선 타입 */
interface SurfPt {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
}
type SurfEval = (u: number, v: number) => SurfPt;

/**
 * (uSegs+1)×(vSegs+1) 격자를 바깥 법선 기준으로 자동 와인딩해 BufferGeometry로 만든다.
 * flip을 수동으로 맞출 필요 없이 항상 FrontSide가 바깥을 향한다.
 */
function buildOrientedGridGeo(
  grid: THREE.Vector3[][],
  outwardRef: THREE.Vector3,
): THREE.BufferGeometry {
  const rows = grid.length;
  const cols = grid[0].length;
  const positions: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = grid[r][c];
      positions.push(p.x, p.y, p.z);
    }
  }

  // 중앙 셀에서 삼각형 법선 방향 자동 판정
  const mr = Math.min(rows - 2, Math.floor((rows - 1) * 0.5));
  const mc = Math.min(cols - 2, Math.floor((cols - 1) * 0.5));
  const pa = grid[mr][mc];
  const pb = grid[mr][mc + 1];
  const pc = grid[mr + 1][mc];
  const e1 = new THREE.Vector3().subVectors(pb, pa);
  const e2 = new THREE.Vector3().subVectors(pc, pa);
  const testN = new THREE.Vector3().crossVectors(e1, e2);
  const flip = testN.dot(outwardRef) < 0;

  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      if (flip) {
        indices.push(a, d, b, b, d, e);
      } else {
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 2D 영역 (s, t) ∈ [0,1]×[0,1] -> (u, v) 를 표면 함수 evalSurf(u, v)에 투영하고
 * 바깥 법선으로 offset(0.002~0.006) 띄운 얇은 입체 판(측면 스커트 포함)을 만든다.
 */
function makeProjectedPatchGeo(
  evalUV: (s: number, t: number) => [number, number],
  evalSurf: SurfEval,
  offset: number,
  backOffset: number,
  sSegs: number,
  tSegs: number,
  withSkirt = true,
  domeBoost = 0,
): THREE.BufferGeometry {
  const rows = tSegs + 1;
  const cols = sSegs + 1;
  const frontPts: THREE.Vector3[][] = [];
  const backPts: THREE.Vector3[][] = [];
  const midNormal = new THREE.Vector3();

  for (let r = 0; r < rows; r++) {
    const t = r / tSegs;
    const fRow: THREE.Vector3[] = [];
    const bRow: THREE.Vector3[] = [];
    for (let c = 0; c < cols; c++) {
      const s = c / sSegs;
      const [u, v] = evalUV(s, t);
      const sp = evalSurf(u, v);
      const dome = domeBoost > 0 ? domeBoost * Math.sin(Math.PI * s) * Math.sin(Math.PI * t) : 0;
      fRow.push(sp.pos.clone().addScaledVector(sp.normal, offset + dome));
      bRow.push(sp.pos.clone().addScaledVector(sp.normal, backOffset));
      if (r === Math.floor(tSegs * 0.5) && c === Math.floor(sSegs * 0.5)) {
        midNormal.copy(sp.normal);
      }
    }
    frontPts.push(fRow);
    backPts.push(bRow);
  }

  const positions: number[] = [];
  const indices: number[] = [];

  const pushVert = (p: THREE.Vector3): number => {
    const idx = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    return idx;
  };

  // 앞면 그리드
  const mr = Math.min(rows - 2, Math.floor((rows - 1) * 0.5));
  const mc = Math.min(cols - 2, Math.floor((cols - 1) * 0.5));
  const e1 = new THREE.Vector3().subVectors(frontPts[mr][mc + 1], frontPts[mr][mc]);
  const e2 = new THREE.Vector3().subVectors(frontPts[mr + 1][mc], frontPts[mr][mc]);
  const flipFront = new THREE.Vector3().crossVectors(e1, e2).dot(midNormal) < 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      pushVert(frontPts[r][c]);
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      if (flipFront) indices.push(a, d, b, b, d, e);
      else indices.push(a, b, d, b, e, d);
    }
  }

  // 둘레 스커트 (판이 떠 보이지 않도록 표면 안쪽 backOffset까지 깔끔하게 감쌈)
  if (withSkirt && offset > backOffset + 1e-5) {
    const center3D = frontPts[Math.floor(rows * 0.5)][Math.floor(cols * 0.5)];
    const addEdgeStrip = (fLine: THREE.Vector3[], bLine: THREE.Vector3[]) => {
      const n = fLine.length;
      if (n < 2) return;
      const base = positions.length / 3;
      for (let i = 0; i < n; i++) pushVert(fLine[i]);
      for (let i = 0; i < n; i++) pushVert(bLine[i]);
      // 외곽 방향 판정
      const mid = Math.min(n - 2, Math.floor((n - 1) * 0.5));
      const v0 = fLine[mid];
      const v1 = fLine[mid + 1];
      const v2 = bLine[mid];
      const triN = new THREE.Vector3().crossVectors(
        new THREE.Vector3().subVectors(v1, v0),
        new THREE.Vector3().subVectors(v2, v0),
      );
      const outDir = new THREE.Vector3().subVectors(v0, center3D);
      const flipEdge = triN.dot(outDir) < 0;
      for (let i = 0; i < n - 1; i++) {
        const a = base + i;
        const b = base + i + 1;
        const c = base + n + i;
        const d = base + n + i + 1;
        if (flipEdge) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    };

    // 하단·상단·좌측·우측 테두리
    addEdgeStrip(frontPts[0], backPts[0]);
    addEdgeStrip(frontPts[rows - 1], backPts[rows - 1]);
    addEdgeStrip(
      frontPts.map((row) => row[0]),
      backPts.map((row) => row[0]),
    );
    addEdgeStrip(
      frontPts.map((row) => row[cols - 1]),
      backPts.map((row) => row[cols - 1]),
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 2D 경로(열림 또는 닫힘)를 표면 함수 evalSurf(u, v)에 투영하고
 * 폭 2*halfW(t), 돌출 offset 의 입체 띠(크롬 테두리·가로 살·안개등 바·몰딩·이음선)로 만든다.
 */
function makeProjectedRibbonGeo(
  pts2D: Array<[number, number]>,
  halfW: number | ((t: number) => number),
  evalSurf: SurfEval,
  offset: number,
  backOffset: number,
  closed: boolean,
  samples: number,
): THREE.BufferGeometry {
  const hwFn = typeof halfW === 'number' ? () => halfW : halfW;

  // CatmullRom 보간으로 매끄러운 2D 경로 샘플링
  const curve3 = new THREE.CatmullRomCurve3(
    pts2D.map(([u, v]) => new THREE.Vector3(u, v, 0)),
    closed,
    'centripetal',
  );
  const count = closed ? samples : samples + 1;
  const surfPts: SurfPt[] = [];
  const tVals: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / samples;
    const p2 = curve3.getPoint(t);
    surfPts.push(evalSurf(p2.x, p2.y));
    tVals.push(t);
  }

  const rings: THREE.Vector3[][] = [];
  const n = surfPts.length;
  for (let i = 0; i < n; i++) {
    const sp = surfPts[i];
    const prev = surfPts[(i - 1 + n) % n].pos;
    const next = surfPts[(i + 1) % n].pos;
    const tang = new THREE.Vector3();
    if (!closed && i === 0) tang.subVectors(surfPts[1].pos, sp.pos);
    else if (!closed && i === n - 1) tang.subVectors(sp.pos, surfPts[n - 2].pos);
    else tang.subVectors(next, prev);
    if (tang.lengthSq() < 1e-10) tang.set(1, 0, 0);
    tang.normalize();

    const bitang = new THREE.Vector3().crossVectors(sp.normal, tang);
    if (bitang.lengthSq() < 1e-10) bitang.set(0, 1, 0);
    bitang.normalize();

    const hw = hwFn(tVals[i]);
    const hwTop = hw * 0.78;
    const cFront = sp.pos.clone().addScaledVector(sp.normal, offset);
    const cBack = sp.pos.clone().addScaledVector(sp.normal, backOffset);

    rings.push([
      cBack.clone().addScaledVector(bitang, -hw),
      cFront.clone().addScaledVector(bitang, -hwTop),
      cFront.clone().addScaledVector(bitang, hwTop),
      cBack.clone().addScaledVector(bitang, hw),
    ]);
  }

  if (closed) {
    rings.push(rings[0].map((v) => v.clone()));
    return makeLoftGeo(rings, false);
  }
  return makeLoftGeo(rings, true);
}

/**
 * 2D 타원 원판 또는 링(전조등 렌즈 2개, 안개등, 크롬 링 베젤)을 표면에 투영해 만든다.
 */
function makeProjectedDiskGeo(
  uCenter: number,
  vCenter: number,
  rx: number,
  ry: number,
  evalSurf: SurfEval,
  offset: number,
  backOffset: number,
  segs = 14,
  innerRatio = 0,
  domeBoost = 0,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const centerSp = evalSurf(uCenter, vCenter);
  const refN = centerSp.normal.clone();

  const evalRing = (radScale: number, off: number): THREE.Vector3[] => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const u = uCenter + Math.cos(a) * rx * radScale;
      const v = vCenter + Math.sin(a) * ry * radScale;
      const sp = evalSurf(u, v);
      out.push(sp.pos.clone().addScaledVector(sp.normal, off));
    }
    return out;
  };

  const addRingStrip = (rA: THREE.Vector3[], rB: THREE.Vector3[], outHint?: THREE.Vector3) => {
    const base = positions.length / 3;
    for (const p of rA) positions.push(p.x, p.y, p.z);
    for (const p of rB) positions.push(p.x, p.y, p.z);
    const e1 = new THREE.Vector3().subVectors(rA[1], rA[0]);
    const e2 = new THREE.Vector3().subVectors(rB[0], rA[0]);
    const hint = outHint ?? refN;
    const flip = new THREE.Vector3().crossVectors(e1, e2).dot(hint) < 0;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const a = base + i;
      const b = base + j;
      const c = base + segs + i;
      const d = base + segs + j;
      if (flip) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  };

  const outerF = evalRing(1.0, offset);
  const outerB = evalRing(1.02, backOffset);
  if (innerRatio > 0.02) {
    const innerF = evalRing(innerRatio, offset);
    const innerB = evalRing(innerRatio * 0.98, backOffset);
    addRingStrip(innerF, outerF, refN);
    const outDir0 = new THREE.Vector3().subVectors(outerF[0], centerSp.pos);
    addRingStrip(outerF, outerB, outDir0);
    const inDir0 = new THREE.Vector3().subVectors(centerSp.pos, innerF[0]);
    addRingStrip(innerF, innerB, inDir0);
  } else {
    const midF = evalRing(0.55, offset + domeBoost * 0.72);
    const cPt = centerSp.pos.clone().addScaledVector(centerSp.normal, offset + domeBoost);
    addRingStrip(midF, outerF, refN);
    // 중심 팬
    const cIdx = positions.length / 3;
    positions.push(cPt.x, cPt.y, cPt.z);
    const baseM = positions.length / 3;
    for (const p of midF) positions.push(p.x, p.y, p.z);
    const e1 = new THREE.Vector3().subVectors(midF[0], cPt);
    const e2 = new THREE.Vector3().subVectors(midF[1], cPt);
    const flipFan = new THREE.Vector3().crossVectors(e1, e2).dot(refN) < 0;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      if (flipFan) indices.push(cIdx, baseM + j, baseM + i);
      else indices.push(cIdx, baseM + i, baseM + j);
    }
    const outDir0 = new THREE.Vector3().subVectors(outerF[0], centerSp.pos);
    addRingStrip(outerF, outerB, outDir0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 르노삼성 '태풍의 눈' 가로형 타원 엠블럼을 표면 함수에 직접 투영해 만든다.
 */
function addProjectedTyphoonEmblem(
  parent: THREE.Object3D,
  uCenter: number,
  vCenter: number,
  ry: number,
  evalSurf: SurfEval,
  offset: number,
  chromeM: THREE.Material,
  darkM: THREE.Material,
  withPedestal = true,
): void {
  // 두 갈래 태풍의 눈 크롬 초승달 팔 (매끄럽고 도톰한 가로형 타원 소용돌이)
  const rx = ry * 1.5;
  // 어두운 타원 바탕 받침
  if (withPedestal) {
    addMesh(
      parent,
      makeProjectedDiskGeo(uCenter, vCenter, rx * 1.06, ry * 1.06, evalSurf, offset, offset - 0.004, 18, 0, 0.0010),
      darkM,
      undefined,
      undefined,
      undefined,
      1.2,
    );
  } else {
    addMesh(
      parent,
      makeProjectedDiskGeo(uCenter, vCenter, rx * 0.78, ry * 0.74, evalSurf, offset - 0.0005, offset - 0.003, 16, 0, 0.0004),
      darkM,
      undefined,
      undefined,
      undefined,
      1.2,
    );
  }

  const addArm = (aStart: number, aEnd: number) => {
    const pts: Array<[number, number]> = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = aStart + (aEnd - aStart) * t;
      // 바깥 타원을 따라 매끄럽게 감아 돌다 끝단(10:30, 4:30)에서 안쪽으로 살짝 말려듦
      const rad = 0.88 - 0.15 * Math.pow(t, 2.5);
      pts.push([uCenter + Math.cos(a) * rx * rad, vCenter + Math.sin(a) * ry * rad]);
    }
    addMesh(
      parent,
      makeProjectedRibbonGeo(
        pts,
        (t) => ry * (0.22 * Math.sin(Math.PI * (0.12 + 0.76 * t)) + 0.055),
        evalSurf,
        offset + 0.0022,
        offset - 0.0012,
        false,
        16,
      ),
      chromeM,
      undefined,
      undefined,
      undefined,
      1.40,
    );
  };

  // 상단-우측 팔 (11시 -> 4시30분) & 하단-좌측 팔 (5시 -> 10시30분)
  addArm(Math.PI * 0.70, -Math.PI * 0.17);
  addArm(-Math.PI * 0.30, -Math.PI * 1.17);
}

/**
 * 앞(-Z)·뒤(+Z) 번호판과 후면 'QM5'/'LE' 은색 배지를 표면 함수로 투영해
 * 하나의 BufferGeometry(1드로콜)로 합쳐 만든다.
 */
function makeProjectedPlatesAndBadgesGeo(
  items: Array<{
    uLeft: number;
    uRight: number;
    yBot: number;
    yTop: number;
    evalSurf: SurfEval;
    offset: number;
    uvU0: number;
    uvU1: number;
    uvV0: number;
    uvV1: number;
    sSegs: number;
    tSegs: number;
  }>,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const it of items) {
    const rows = it.tSegs + 1;
    const cols = it.sSegs + 1;
    const base = positions.length / 3;
    const gridPos: THREE.Vector3[][] = [];
    const midNormal = new THREE.Vector3();

    for (let r = 0; r < rows; r++) {
      const t = r / it.tSegs;
      const y = it.yBot + (it.yTop - it.yBot) * t;
      const rowP: THREE.Vector3[] = [];
      for (let c = 0; c < cols; c++) {
        const s = c / it.sSegs;
        const x = it.uLeft + (it.uRight - it.uLeft) * s;
        const sp = it.evalSurf(x, y);
        const p = sp.pos.clone().addScaledVector(sp.normal, it.offset);
        rowP.push(p);
        positions.push(p.x, p.y, p.z);
        normals.push(sp.normal.x, sp.normal.y, sp.normal.z);
        uvs.push(it.uvU0 + (it.uvU1 - it.uvU0) * s, it.uvV0 + (it.uvV1 - it.uvV0) * t);
        if (r === Math.floor(it.tSegs * 0.5) && c === Math.floor(it.sSegs * 0.5)) {
          midNormal.copy(sp.normal);
        }
      }
      gridPos.push(rowP);
    }

    const mr = Math.min(rows - 2, Math.floor((rows - 1) * 0.5));
    const mc = Math.min(cols - 2, Math.floor((cols - 1) * 0.5));
    const e1 = new THREE.Vector3().subVectors(gridPos[mr][mc + 1], gridPos[mr][mc]);
    const e2 = new THREE.Vector3().subVectors(gridPos[mr + 1][mc], gridPos[mr][mc]);
    const flip = new THREE.Vector3().crossVectors(e1, e2).dot(midNormal) < 0;

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = base + r * cols + c;
        const b = a + 1;
        const d = base + (r + 1) * cols + c;
        const e = d + 1;
        if (flip) indices.push(a, d, b, b, d, e);
        else indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** 17인치 5스포크 알로이용 홈 파인 두 갈래 스포크 1가닥(좌·우 리브 중 하나, 12삼각형) */
function makeSplitSpokeRibGeo(
  thickX: number,
  lenY: number,
  wInnerZ: number,
  wOuterZ: number,
  zOffsetInner: number,
  zOffsetOuter: number,
): THREE.BufferGeometry {
  const hx = thickX * 0.5;
  const hy = lenY * 0.5;
  const hi = wInnerZ * 0.5;
  const ho = wOuterZ * 0.5;
  const v = [
    -hx, -hy, zOffsetInner - hi,   hx, -hy, zOffsetInner - hi,
    hx, -hy, zOffsetInner + hi,   -hx, -hy, zOffsetInner + hi,
    -hx * 0.80, hy, zOffsetOuter - ho,   hx * 0.85, hy, zOffsetOuter - ho,
    hx * 0.85, hy, zOffsetOuter + ho,   -hx * 0.80, hy, zOffsetOuter + ho,
  ];
  const idx = [
    1, 5, 6, 1, 6, 2,
    0, 3, 7, 0, 7, 4,
    0, 4, 5, 0, 5, 1,
    3, 2, 6, 3, 6, 7,
    4, 7, 6, 4, 6, 5,
    0, 1, 2, 0, 2, 3,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createCar(): VehicleModel {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const rawBody = new THREE.Group();

  // ---- 재질 정의 ----
  // 실차 도장: 거의 검정에 가까운 짙은 남회색 펄 (파랗지 않고 깊은 차콜-슬레이트, 곡면 하이라이트 살림)
  const bodyPaintM = stdMat(0x292d35, { roughness: 0.17, metalness: 0.38 });
  const bodyRecessM = stdMat(0x16191e, { roughness: 0.30, metalness: 0.24 });
  const fogBezelM = stdMat(0x282c33, { roughness: 0.40, metalness: 0.20 });
  const trimBlackM = stdMat(0x111317, { roughness: 0.76, metalness: 0.05 });
  const rubberBlackM = stdMat(0x0b0d10, { roughness: 0.90, metalness: 0.02 });
  const pianoBlackM = stdMat(0x0d1014, { roughness: 0.10, metalness: 0.22 });
  // 진한 회색 틴팅 유리 (파란색 기운 없이 밝은 흐린 하늘을 반사해 검은 B/C필러·창틀·차체와 선명히 구분됨)
  const glassTintM = stdMat(0x2b3138, { roughness: 0.06, metalness: 0.32 });
  // 전조등 투명 회백색 외부 유리 (glass 레이어 1드로콜 — 맑은 회백색 유리 광택 속에 둥근 렌즈 2개 투과)
  const headlampGlassM = stdMat(0xdce2e8, {
    roughness: 0.03,
    metalness: 0.22,
    transparent: true,
    opacity: 0.23,
    side: THREE.FrontSide,
    depthWrite: false,
  });
  const chromeM = stdMat(0xf4f7fc, { roughness: 0.09, metalness: 0.95 });
  const silverM = stdMat(0xd6dde5, { roughness: 0.22, metalness: 0.80 });
  const smokedSilverM = stdMat(0x5c6470, { roughness: 0.18, metalness: 0.70 });
  const skidSilverM = stdMat(0xc4cbd3, { roughness: 0.30, metalness: 0.68 });
  const exhaustMetalM = stdMat(0x7c848e, { roughness: 0.28, metalness: 0.84 });
  const reflectorSilverM = stdMat(0xdce4ed, { roughness: 0.12, metalness: 0.88, emissive: 0xbcc8d6, emissiveIntensity: 0.14 });
  const lampBrightM = stdMat(0xf2f6fa, { roughness: 0.08, metalness: 0.26, emissive: 0xdce4ef, emissiveIntensity: 0.28 });
  // 프로젝터 렌즈: 깊은 암회색 볼록 유리 눈동자 (실차 face.jpg의 뚜렷한 대비!)
  const projectorLensM = stdMat(0x1c232e, { roughness: 0.03, metalness: 0.76, emissive: 0x425268, emissiveIntensity: 0.20 });
  const fogLensM = stdMat(0x6e7885, { roughness: 0.06, metalness: 0.56, emissive: 0x56606e, emissiveIntensity: 0.14 });
  const taillightRedM = stdMat(0x981018, { roughness: 0.08, metalness: 0.20, emissive: 0x64080e, emissiveIntensity: 0.26 });
  const taillightDarkRedM = stdMat(0x52090e, { roughness: 0.16, metalness: 0.14, emissive: 0x2e0407, emissiveIntensity: 0.16 });
  const taillightClearM = stdMat(0xcfd7e0, { roughness: 0.06, metalness: 0.48, emissive: 0xb6c2ce, emissiveIntensity: 0.16 });
  const reflectorRedM = stdMat(0x9e141b, { roughness: 0.14, metalness: 0.16, emissive: 0x760c12, emissiveIntensity: 0.24 });

  // ============================================================================
  // 1) 차체 표면 해석 함수 정의 (앞면 frontZ, 뒷면 rearZ, 옆면 sideX, 보닛 hoodY)
  //    껍데기 정점도, 모든 부품 투영도 정확히 이 같은 함수를 사용한다.
  // ============================================================================
  // 실차 비례 (전장 4,525 × 전폭 1,855 × 전고 1,710 × 축거 2,690mm):
  // 길이 ~0.992 (-0.496..+0.496), 차체 폭 ~0.410 (hw=0.205), 지붕 ~0.376, 루프랙 ~0.400
  const wheelZFront = -0.292;
  const wheelZRear = 0.302;
  const wheelX = 0.178;
  const wheelR = 0.080;
  const archR = wheelR + 0.009; // 0.089 (타이어가 아치를 꽉 채우는 실차 SUV 간격!)

  const zFC = -0.394; // 앞 모서리 -> 옆면 이음 Z (앞 휠아치 -0.385 앞쪽)
  const zRC = 0.404;  // 옆면 -> 뒷 모서리 이음 Z (뒤 휠아치 +0.395 뒤쪽)
  const pFront = 3.35; // 초타원 지수: 앞면은 거의 평평하고 모서리만 매끈하게 둥긂
  const pRear = 3.55;  // 뒷면도 거의 평평하고 모서리만 매끈하게 둥긂

  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  const evalPiecewise = (pts: ReadonlyArray<[number, number]>, x: number): number => {
    if (x <= pts[0][0]) return pts[0][1];
    const last = pts.length - 1;
    if (x >= pts[last][0]) return pts[last][1];
    for (let i = 0; i < last; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      if (x >= x0 && x <= x1) {
        const t = (x - x0) / Math.max(1e-6, x1 - x0);
        // 부드러운 S자 완충 보간으로 단차 없는 표면 유지
        const s = t * t * (3 - 2 * t);
        return y0 + (y1 - y0) * (0.65 * t + 0.35 * s);
      }
    }
    return pts[last][1];
  };

  // 벨트라인 높이 (짧은 보닛 · 높고 넓은 유리 비중을 위해 허리선을 낮추고 뒤로 살짝 올라감)
  const yBeltPts: ReadonlyArray<[number, number]> = [
    [-0.394, 0.214], // 앞 코너 (헤드램프 상단 높이)
    [-0.310, 0.226], // 앞 펜더 위
    [-0.244, 0.232], // A필러 밑 카울 모서리 (더 짧은 SUV 보닛!)
    [-0.080, 0.236], // 앞문
    [0.080, 0.242],  // 뒷문 앞
    [0.240, 0.250],  // 뒷문 뒤
    [0.360, 0.255],  // 뒤 쿼터창 아래
    [0.404, 0.250],  // 뒤 코너
  ];
  const yBeltSide = (z: number) => evalPiecewise(yBeltPts, z);
  const yBotSide = 0.056;

  // 앞·뒤 상하단 경계 높이 (초타원 각도 파라미터 absS ∈ [0,1])
  const yBotFront = (absS: number) => 0.062 - 0.006 * smoothstep(0.55, 1.0, absS);
  const yTopFront = (absS: number) => 0.200 + 0.014 * Math.pow(absS, 1.8);
  const yBotRear = (absS: number) => 0.065 - 0.009 * smoothstep(0.55, 1.0, absS);
  const yTopRear = (absS: number) => 0.244 + 0.006 * Math.pow(absS, 1.8);

  // 단면 폭 프로파일 (v ∈ [0,1]: 바닥 -> 엉덩이/허리 -> 벨트라인)
  const wProfilePts: ReadonlyArray<[number, number]> = [
    [0.00, 0.184],
    [0.16, 0.199],
    [0.42, 0.205],
    [0.72, 0.202],
    [1.00, 0.194],
  ];
  const baseHalfW = (y: number, yLo: number, yHi: number): number => {
    const v = clamp01((y - yLo) / Math.max(1e-5, yHi - yLo));
    return evalPiecewise(wProfilePts, v);
  };

  // 앞면 중앙 세로 프로필 zFrontCenter(y) — 범퍼가 살짝 나오고 그릴은 완만히 뒤로 누움
  const zFrontCenterPts: ReadonlyArray<[number, number]> = [
    [0.056, -0.474], // 맨 아래 스키드 밑
    [0.070, -0.488], // 은색 하단 립
    [0.095, -0.496], // 범퍼·번호판 자리 (가장 앞)
    [0.122, -0.495], // 그릴 하단
    [0.162, -0.489], // 그릴 중앙
    [0.198, -0.476], // 그릴 상단 / 보닛 앞선
    [0.220, -0.464], // 코너 상단 연장
  ];
  const zFrontCenter = (y: number) => evalPiecewise(zFrontCenterPts, y);

  // 뒷면 중앙 세로 프로필 zRearCenter(y) — 두툼한 뒷범퍼 턱 + 평탄한 테일게이트
  const zRearCenterPts: ReadonlyArray<[number, number]> = [
    [0.056, 0.472], // 하단 안쪽
    [0.076, 0.488], // 은색 스키드 플레이트
    [0.104, 0.496], // 두툼한 뒷범퍼 외곽
    [0.123, 0.494], // 뒷범퍼 상단 턱
    [0.134, 0.485], // 테일게이트 하단 진입
    [0.170, 0.482], // 번호판·QM5/LE 자리
    [0.214, 0.476], // 테일램프·엠블럼 자리
    [0.252, 0.466], // 뒷유리 하단
  ];
  const zRearCenter = (y: number) => evalPiecewise(zRearCenterPts, y);

  // 앞면 표면 함수: z = frontZ(x, y)
  const frontWAtY = (y: number) => baseHalfW(y, 0.056, 0.214);
  const frontZ = (x: number, y: number): number => {
    const W = frontWAtY(y);
    const u = Math.min(0.9999, Math.abs(x) / Math.max(1e-5, W));
    const aF = Math.max(0.02, zFC - zFrontCenter(y));
    return zFC - aF * Math.pow(Math.max(0, 1 - Math.pow(u, pFront)), 1 / pFront);
  };

  // 뒷면 표면 함수: z = rearZ(x, y)
  const rearWAtY = (y: number) => baseHalfW(y, 0.056, 0.250);
  const rearZ = (x: number, y: number): number => {
    const W = rearWAtY(y);
    const u = Math.min(0.9999, Math.abs(x) / Math.max(1e-5, W));
    const aR = Math.max(0.02, zRearCenter(y) - zRC);
    return zRC + aR * Math.pow(Math.max(0, 1 - Math.pow(u, pRear)), 1 / pRear);
  };

  // 옆면 표면 함수: x = sideX(z, y) (매끈하게 차체와 이어진 펜더 미세 팽창 포함 — 덧댄 관 없음!)
  const sideX = (z: number, y: number): number => {
    const yHi = yBeltSide(z);
    let w = baseHalfW(y, yBotSide, yHi);

    // 앞·뒤 바퀴 덮개(펜더): 차체 표면 자체에 녹아든 부드럽고 미세한 볼륨 (+0.0062)
    for (const wz of [wheelZFront, wheelZRear]) {
      const r = Math.hypot(z - wz, y - wheelR);
      if (r >= archR - 0.006 && r <= archR + 0.044 && y >= wheelR - 0.020) {
        const u = clamp01((r - (archR - 0.002)) / 0.046);
        const swell = Math.sin(Math.PI * Math.pow(1 - u, 1.35));
        const topFade = smoothstep(wheelR - 0.020, wheelR + 0.022, y);
        w += 0.0062 * swell * swell * topFade;
      }
    }

    // 측면 어깨 캐릭터라인 (도어 손잡이 높이 부근 완만한 수평 능선으로 광택 대비 형성)
    const yShoulder = yHi - 0.026;
    if (z > -0.26 && z < 0.36) {
      const sRidge = Math.exp(-Math.pow((y - yShoulder) / 0.018, 2));
      w += 0.0024 * sRidge;
    }

    // 도어 하단 차체색 클래딩 띠 (앞뒤 바퀴 사이 y=0.070..0.116에 실차 front34.jpg 같은 은은한 단차)
    if (z > -0.192 && z < 0.200 && y > 0.066 && y < 0.120) {
      const zMask = smoothstep(-0.192, -0.172, z) * (1 - smoothstep(0.180, 0.200, z));
      const yMask = smoothstep(0.066, 0.075, y) * (1 - smoothstep(0.111, 0.120, y));
      w += 0.0040 * zMask * yMask;
    }
    return w;
  };

  // 앞·뒤·옆 표면 평가기 (위치 + 정확한 수치 바깥 법선)
  const evalFront: SurfEval = (x, y) => {
    const eps = 0.0025;
    const z0 = frontZ(x, y);
    const W = frontWAtY(y);
    const x1 = Math.max(-W * 0.992, Math.min(W * 0.992, x - eps));
    const x2 = Math.max(-W * 0.992, Math.min(W * 0.992, x + eps));
    const dzdx = (frontZ(x2, y) - frontZ(x1, y)) / Math.max(1e-5, x2 - x1);
    const dzdy = (frontZ(x, y + eps) - frontZ(x, y - eps)) / (2 * eps);
    // 앞면 바깥은 -Z 방향: z - frontZ(x,y) = 0 의 -Z쪽 법선 = (dzdx, dzdy, -1)
    const n = new THREE.Vector3(dzdx, dzdy, -1).normalize();
    return { pos: new THREE.Vector3(x, y, z0), normal: n };
  };

  const evalRear: SurfEval = (x, y) => {
    const eps = 0.0025;
    const z0 = rearZ(x, y);
    const W = rearWAtY(y);
    const x1 = Math.max(-W * 0.992, Math.min(W * 0.992, x - eps));
    const x2 = Math.max(-W * 0.992, Math.min(W * 0.992, x + eps));
    const dzdx = (rearZ(x2, y) - rearZ(x1, y)) / Math.max(1e-5, x2 - x1);
    const dzdy = (rearZ(x, y + eps) - rearZ(x, y - eps)) / (2 * eps);
    // 뒷면 바깥은 +Z 방향: (-dzdx, -dzdy, +1)
    const n = new THREE.Vector3(-dzdx, -dzdy, 1).normalize();
    return { pos: new THREE.Vector3(x, y, z0), normal: n };
  };

  const makeEvalSide = (sx: number): SurfEval => (z, y) => {
    const eps = 0.0025;
    const x0 = sx * sideX(z, y);
    const dxdz = (sideX(z + eps, y) - sideX(z - eps, y)) / (2 * eps);
    const dxdy = (sideX(z, y + eps) - sideX(z, y - eps)) / (2 * eps);
    const n = new THREE.Vector3(sx, -dxdy, -dxdz).normalize();
    return { pos: new THREE.Vector3(x0, y, z), normal: n };
  };

  // 앞/뒤 모서리를 옆면까지 연속으로 감싸는 평가기 (전조등·테일램프·반사등용!)
  // u ∈ [0, π/2]: 초타원 앞/뒤 모서리 (u=0 정중앙, u=π/2 옆면 이음)
  // u > π/2: 옆면으로 자연 연장 (1라디안당 sideStep 만큼 Z 이동)
  const makeEvalWrapFront = (sx: number): SurfEval => {
    const posAt = (theta: number, y: number): THREE.Vector3 => {
      const W = frontWAtY(y);
      const aF = Math.max(0.02, zFC - zFrontCenter(y));
      if (theta <= Math.PI * 0.5) {
        const s = Math.max(0, Math.sin(theta));
        const c = Math.max(0, Math.cos(theta));
        const x = sx * W * Math.pow(s, 2 / pFront);
        const z = zFC - aF * Math.pow(c, 2 / pFront);
        return new THREE.Vector3(x, y, z);
      } else {
        const z = zFC + (theta - Math.PI * 0.5) * 0.12;
        const x = sx * sideX(z, y);
        return new THREE.Vector3(x, y, z);
      }
    };
    return (theta, y) => {
      const epsT = 0.008;
      const epsY = 0.0025;
      const p0 = posAt(theta, y);
      const pT1 = posAt(theta + epsT, y);
      const pT0 = posAt(Math.max(0.001, theta - epsT), y);
      const pY1 = posAt(theta, y + epsY);
      const pY0 = posAt(theta, y - epsY);
      const dT = new THREE.Vector3().subVectors(pT1, pT0);
      const dY = new THREE.Vector3().subVectors(pY1, pY0);
      const n = new THREE.Vector3().crossVectors(dY, dT);
      if (sx < 0) n.negate();
      n.normalize();
      return { pos: p0, normal: n };
    };
  };

  const makeEvalWrapRear = (sx: number): SurfEval => {
    const posAt = (theta: number, y: number): THREE.Vector3 => {
      const W = rearWAtY(y);
      const aR = Math.max(0.02, zRearCenter(y) - zRC);
      if (theta <= Math.PI * 0.5) {
        const s = Math.max(0, Math.sin(theta));
        const c = Math.max(0, Math.cos(theta));
        const x = sx * W * Math.pow(s, 2 / pRear);
        const z = zRC + aR * Math.pow(c, 2 / pRear);
        return new THREE.Vector3(x, y, z);
      } else {
        const z = zRC - (theta - Math.PI * 0.5) * 0.12;
        const x = sx * sideX(z, y);
        return new THREE.Vector3(x, y, z);
      }
    };
    return (theta, y) => {
      const epsT = 0.008;
      const epsY = 0.0025;
      const p0 = posAt(theta, y);
      const pT1 = posAt(theta + epsT, y);
      const pT0 = posAt(Math.max(0.001, theta - epsT), y);
      const pY1 = posAt(theta, y + epsY);
      const pY0 = posAt(theta, y - epsY);
      const dT = new THREE.Vector3().subVectors(pT1, pT0);
      const dY = new THREE.Vector3().subVectors(pY1, pY0);
      const n = new THREE.Vector3().crossVectors(dT, dY);
      if (sx < 0) n.negate();
      n.normalize();
      return { pos: p0, normal: n };
    };
  };

  // ============================================================================
  // 2) 하부 차체 껍데기 메쉬 생성 (앞면·뒷면·좌우 옆면·보닛·바닥판 — 전부 위 함수 직접 샘플링!)
  // ============================================================================

  // (2a) 앞면 껍데기 (20×10 격자: 모서리까지 초타원으로 매끈, 앞면은 거의 평평)
  const fCols = 20;
  const fRows = 10;
  const frontGrid: THREE.Vector3[][] = [];
  for (let r = 0; r <= fRows; r++) {
    const v = r / fRows;
    const row: THREE.Vector3[] = [];
    for (let c = 0; c <= fCols; c++) {
      const ang = -Math.PI * 0.5 + (c / fCols) * Math.PI; // -π/2..+π/2
      const sgn = ang < 0 ? -1 : 1;
      const sSin = Math.abs(Math.sin(ang));
      const cCos = Math.max(0, Math.cos(ang));
      const absU = Math.pow(sSin, 2 / pFront);
      const y = yBotFront(absU) + (yTopFront(absU) - yBotFront(absU)) * v;
      const W = frontWAtY(y);
      const aF = Math.max(0.02, zFC - zFrontCenter(y));
      const x = sgn * W * absU;
      const z = zFC - aF * Math.pow(cCos, 2 / pFront);
      row.push(new THREE.Vector3(x, y, z));
    }
    frontGrid.push(row);
  }
  addMesh(rawBody, buildOrientedGridGeo(frontGrid, new THREE.Vector3(0, 0, -1)), bodyPaintM, undefined, undefined, undefined, 1.50);

  // (2b) 뒷면 껍데기 (18×10 격자: 테일게이트 + 두툼한 뒷범퍼)
  const rCols = 18;
  const rRows = 10;
  const rearGrid: THREE.Vector3[][] = [];
  for (let r = 0; r <= rRows; r++) {
    const v = r / rRows;
    const row: THREE.Vector3[] = [];
    for (let c = 0; c <= rCols; c++) {
      const ang = -Math.PI * 0.5 + (c / rCols) * Math.PI;
      const sgn = ang < 0 ? -1 : 1;
      const sSin = Math.abs(Math.sin(ang));
      const cCos = Math.max(0, Math.cos(ang));
      const absU = Math.pow(sSin, 2 / pRear);
      const y = yBotRear(absU) + (yTopRear(absU) - yBotRear(absU)) * v;
      const W = rearWAtY(y);
      const aR = Math.max(0.02, zRearCenter(y) - zRC);
      const x = sgn * W * absU;
      const z = zRC + aR * Math.pow(cCos, 2 / pRear);
      row.push(new THREE.Vector3(x, y, z));
    }
    rearGrid.push(row);
  }
  addMesh(rawBody, buildOrientedGridGeo(rearGrid, new THREE.Vector3(0, 0, 1)), bodyPaintM, undefined, undefined, undefined, 1.50);

  // (2c) 좌·우 옆면 껍데기 (앞/뒤 모서리와 정확히 같은 정점 공유 + 매끈한 원형 휠아치 개구부 + 내부 라이너)
  const archSteps = 10;
  const sideZs: number[] = [zFC];
  for (let k = 0; k <= archSteps; k++) {
    sideZs.push(wheelZFront - archR * Math.cos((k / archSteps) * Math.PI));
  }
  sideZs.push(-0.145, -0.060, 0.025, 0.110, 0.180);
  for (let k = 0; k <= archSteps; k++) {
    sideZs.push(wheelZRear - archR * Math.cos((k / archSteps) * Math.PI));
  }
  sideZs.push(zRC);

  const yArchBottom = (z: number): number => {
    for (const wz of [wheelZFront, wheelZRear]) {
      const dz = Math.abs(z - wz);
      if (dz < archR - 1e-4) {
        return Math.max(yBotSide, wheelR + Math.sqrt(Math.max(0, archR * archR - dz * dz)));
      }
    }
    return yBotSide;
  };

  const sRows = 10; // 앞/뒤 그리드와 동일한 세로 분할로 모서리 이음선 정점 100% 일치!
  for (const sx of [-1, 1]) {
    const sideGrid: THREE.Vector3[][] = [];
    for (let r = 0; r <= sRows; r++) {
      const v = r / sRows;
      const row: THREE.Vector3[] = [];
      for (let i = 0; i < sideZs.length; i++) {
        const z = sideZs[i];
        const yLo = yArchBottom(z);
        const yHi = yBeltSide(z);
        const y = yLo + (yHi - yLo) * v;
        // 앞·뒤 이음 열은 frontGrid/rearGrid 끝점과 정확히 일치
        const x = sx * (i === 0 ? frontWAtY(y) : i === sideZs.length - 1 ? rearWAtY(y) : sideX(z, y));
        row.push(new THREE.Vector3(x, y, z));
      }
      sideGrid.push(row);
    }
    addMesh(rawBody, buildOrientedGridGeo(sideGrid, new THREE.Vector3(sx, 0, 0)), bodyPaintM, undefined, undefined, undefined, 1.50);

    // 앞·뒤 휠하우스 내부 어두운 라이너 (구멍 없음 + 차체색 깔끔한 아치 내측 접힘 립)
    for (const wz of [wheelZFront, wheelZRear]) {
      const lipGrid: THREE.Vector3[][] = [[], []];
      const wellGrid: THREE.Vector3[][] = [[], []];
      const backFanPts: THREE.Vector3[] = [];
      const xWellIn = sx * 0.122;
      for (let k = 0; k <= archSteps; k++) {
        const z = wz - archR * Math.cos((k / archSteps) * Math.PI);
        const y = Math.max(yBotSide, wheelR + Math.sqrt(Math.max(0, archR * archR - (z - wz) * (z - wz))));
        const xOut = sx * sideX(z, y);
        const xLip = sx * (sideX(z, y) - 0.006);
        lipGrid[0].push(new THREE.Vector3(xOut, y, z));
        lipGrid[1].push(new THREE.Vector3(xLip, y - 0.002, z));
        wellGrid[0].push(new THREE.Vector3(xLip, y - 0.002, z));
        wellGrid[1].push(new THREE.Vector3(xWellIn, y - 0.002, z));
        backFanPts.push(new THREE.Vector3(xWellIn, y - 0.002, z));
      }
      addMesh(rawBody, buildOrientedGridGeo(lipGrid, new THREE.Vector3(0, -1, 0)), bodyPaintM, undefined, undefined, undefined, 0.9);
      addMesh(rawBody, buildOrientedGridGeo(wellGrid, new THREE.Vector3(0, -1, 0)), rubberBlackM, undefined, undefined, undefined, 0.8);
      // 휠하우스 안쪽 어두운 막음판
      const wallPos: number[] = [xWellIn, yBotSide, wz];
      const wallIdx: number[] = [];
      for (const p of backFanPts) wallPos.push(p.x, p.y, p.z);
      for (let k = 0; k < archSteps; k++) {
        if (sx > 0) wallIdx.push(0, k + 1, k + 2);
        else wallIdx.push(0, k + 2, k + 1);
      }
      const wallGeo = new THREE.BufferGeometry();
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      wallGeo.setIndex(wallIdx);
      wallGeo.computeVertexNormals();
      addMesh(rawBody, wallGeo, rubberBlackM);
    }
  }

  // (2d) 보닛 상판 (짧고 도톰한 SUV 보닛 + 실차 좌우 V자 보닛 주름선 2줄!)
  // 앞 카울(앞유리 하단): z = -0.262 (중앙) -> -0.244 (좌우 끝) — 짧은 보닛, 넓은 앞유리!
  const cowlZ = (u: number) => -0.262 + 0.018 * u * u;
  const cowlY = (u: number) => 0.232 + 0.003 * (1 - u * u);
  const cowlW = 0.194;

  const hCols = fCols; // frontGrid와 동일한 가로 분할 -> 앞선 정점 100% 일치!
  const hRows = 8;
  const hoodGrid: THREE.Vector3[][] = [];
  for (let r = 0; r <= hRows; r++) {
    const t = r / hRows; // 0 = 앞코 상단, 1 = 앞유리 하단 카울
    const row: THREE.Vector3[] = [];
    for (let c = 0; c <= hCols; c++) {
      const fTop = frontGrid[fRows][c];
      const s = (c / hCols) * 2 - 1; // -1..1
      const u = Math.abs(s);
      const backPt = new THREE.Vector3(s * cowlW, cowlY(u), cowlZ(u));
      // 좌·우 가장자리는 옆면 펜더 상단선(yBeltSide, sideX)에 정확히 일치시킴
      let x = fTop.x + (backPt.x - fTop.x) * t;
      const z = fTop.z + (backPt.z - fTop.z) * t;
      let y = fTop.y + (backPt.y - fTop.y) * t;
      if (c === 0 || c === hCols) {
        const sxEdge = c === 0 ? -1 : 1;
        y = yBeltSide(z);
        x = sxEdge * sideX(z, y);
      } else {
        // 보닛 중앙 볼록함 + 실차 QM5 좌우 V자 보닛 주름선(그릴 양 모서리 -> A필러)
        const env = Math.sin(Math.PI * Math.pow(t, 0.85)) * (1 - u * u * 0.82);
        const uCrease = 0.54 + 0.18 * t;
        const powerDome = 1 - smoothstep(uCrease - 0.026, uCrease + 0.026, u);
        // 뚜렷한 V자 보닛 주름 능선으로 front34·face 하늘 반사에 보닛 주름선 선명히 형성
        const ridge = Math.exp(-Math.pow((u - uCrease) / 0.022, 2)) * 0.0044;
        y += (0.0062 * (1 - u * u) + 0.0052 * powerDome + ridge) * env;
      }
      row.push(new THREE.Vector3(x, y, z));
    }
    hoodGrid.push(row);
  }
  addMesh(rawBody, buildOrientedGridGeo(hoodGrid, new THREE.Vector3(0, 1, 0)), bodyPaintM, undefined, undefined, undefined, 0.90);

  // 보닛 앞쪽 파팅라인 (그릴·헤드램프 바로 위 선명한 검은 보닛 틈선, face.jpg)
  const hoodSeamPts: Array<[number, number]> = [];
  for (let i = -6; i <= 6; i++) {
    const u = i / 6;
    const x = u * 0.178;
    const y = 0.200 + 0.011 * Math.pow(Math.abs(u), 1.8);
    hoodSeamPts.push([x, y]);
  }
  addMesh(rawBody, makeProjectedRibbonGeo(hoodSeamPts, 0.0014, evalFront, 0.0020, -0.001, false, 12), rubberBlackM);

  // (2e) 어두운 하부 바닥판 (밑에서 보거나 각도 낮을 때 구멍 없음)
  addMesh(rawBody, new THREE.BoxGeometry(0.352, 0.012, 0.910), rubberBlackM, [0, yBotSide + 0.006, 0.004]);

  // ============================================================================
  // 3) 일체형 그린하우스(앞유리·옆창·큰 사다리꼴 뒷유리 + 차체 일체형 A/D기둥 + 평평한 지붕 + 스포일러)
  //    A기둥이 뜨거나 D기둥이 비늘처럼 벌어지지 않도록 같은 곡면 위를 분할해 만든다.
  // ============================================================================

  // 지붕 외곽선 (높고 넓으며 뒤까지 거의 수평!)
  const roofFrontZ = (u: number) => -0.074 + 0.016 * u * u;
  const roofFrontY = (u: number) => 0.369 + 0.005 * (1 - u * u);
  const roofFrontW = 0.163;

  const roofRearZ = (u: number) => 0.382 - 0.014 * u * u;
  const roofRearY = (u: number) => 0.360 + 0.006 * (1 - u * u);
  const roofRearW = 0.149;

  const roofSideYPts: ReadonlyArray<[number, number]> = [
    [-0.058, 0.369],
    [0.060, 0.374],
    [0.200, 0.373],
    [0.310, 0.368],
    [0.368, 0.360],
  ];
  const roofSideWPts: ReadonlyArray<[number, number]> = [
    [-0.058, 0.163],
    [0.060, 0.165],
    [0.200, 0.162],
    [0.310, 0.155],
    [0.368, 0.149],
  ];
  const roofSideY = (z: number) => evalPiecewise(roofSideYPts, z);
  const roofSideW = (z: number) => evalPiecewise(roofSideWPts, z);

  // (3a) 앞유리 + 양쪽 일체형 A필러 (u ∈ [-1,1], v ∈ [0,1] 연속 곡면!)
  // u = ±1 에서 bow=0, 옆면 tZ=0 에서 sideBow=0 -> 앞면·옆면 A필러 경계 정점 0.0000mm 완전 일치 (틈 0!)
  const evalWindshield = (s: number, v: number): THREE.Vector3 => {
    const u = Math.abs(s);
    const bot = new THREE.Vector3(s * cowlW, cowlY(u), cowlZ(u));
    const top = new THREE.Vector3(s * roofFrontW, roofFrontY(u), roofFrontZ(u));
    const p = bot.lerp(top, v);
    const bow = Math.sin(Math.PI * v) * 0.0055 * (1 - u * u);
    p.z -= bow * 0.72;
    p.y += bow * 0.55;
    return p;
  };
  const buildCabinStrip = (
    evalPt: (s: number, v: number) => THREE.Vector3,
    sList: number[],
    vList: number[],
    mat: THREE.Material,
    outDir: THREE.Vector3,
    crease = 1.30,
  ) => {
    const g: THREE.Vector3[][] = [];
    for (const v of vList) {
      const row: THREE.Vector3[] = [];
      for (const s of sList) row.push(evalPt(s, v));
      g.push(row);
    }
    addMesh(rawBody, buildOrientedGridGeo(g, outDir), mat, undefined, undefined, undefined, crease);
  };

  const wsV = [0, 0.16, 0.35, 0.55, 0.75, 0.92, 1.0];
  // 앞유리 본체 (넓고 높음)
  buildCabinStrip(
    evalWindshield,
    [-0.87, -0.66, -0.44, -0.22, 0, 0.22, 0.44, 0.66, 0.87],
    [0.04, 0.22, 0.42, 0.62, 0.82, 0.96],
    glassTintM,
    new THREE.Vector3(0, 0.55, -0.82),
    1.35,
  );
  // 앞유리 하단 검은 카울 띠 & 상단 지붕 헤더 이음 (구멍 방지)
  buildCabinStrip(evalWindshield, [-0.87, -0.44, 0, 0.44, 0.87], [0, 0.045], rubberBlackM, new THREE.Vector3(0, 0.55, -0.82), 0.9);
  buildCabinStrip(evalWindshield, [-0.87, -0.44, 0, 0.44, 0.87], [0.955, 1.0], bodyPaintM, new THREE.Vector3(0, 0.55, -0.82), 1.35);
  // 좌·우 A필러 앞면 스트립 (앞유리·보닛·지붕·옆면과 정점 100% 일치 — 번쩍이는 각진 이음선 없음!)
  for (const sx of [-1, 1]) {
    const sA = sx < 0 ? [-1.0, -0.935, -0.87] : [0.87, 0.935, 1.0];
    buildCabinStrip(
      evalWindshield,
      sA,
      wsV,
      bodyPaintM,
      new THREE.Vector3(sx * 0.4, 0.5, -0.75),
      1.45,
    );
  }

  // 앞유리 와이퍼 2개 (카울 위에 깔끔히 밀착)
  const wL0 = evalWindshield(-0.62, 0.055);
  const wL1 = evalWindshield(-0.08, 0.075);
  const wR0 = evalWindshield(0.06, 0.055);
  const wR1 = evalWindshield(0.58, 0.075);
  wL0.z -= 0.003; wL1.z -= 0.003; wR0.z -= 0.003; wR1.z -= 0.003;
  addStrut(rawBody, wL0, wL1, 0.0024, rubberBlackM, 0.0028, 4);
  addStrut(rawBody, wR0, wR1, 0.0024, rubberBlackM, 0.0028, 4);

  // (3b) 좌·우 측면 그린하우스 (일체형 A필러 측면 · 큰 앞창/뒷창/쿼터창 · 검은 창틀 · B/C필러 · 일체형 D필러 측면)
  for (const sx of [-1, 1]) {
    // 측면 그린하우스 보간 함수: tZ=0에서 evalWindshield(±1,v)와, tZ=1에서 evalRearCabin(±1,v)와 정점 100% 일치!
    const evalSideCabin = (tZ: number, v: number): THREE.Vector3 => {
      const zBot = -0.244 + (zRC - -0.244) * tZ;
      const zTop = -0.058 + (0.368 - -0.058) * tZ;
      const yBot = yBeltSide(zBot);
      const yTop = roofSideY(zTop);
      const xBot = sx * (tZ <= 1e-5 ? cowlW : tZ >= 1 - 1e-5 ? rearWAtY(yTopRear(1)) : sideX(zBot, yBot));
      const xTop = sx * roofSideW(zTop);
      const p = new THREE.Vector3(
        xBot + (xTop - xBot) * v,
        yBot + (yTop - yBot) * v,
        zBot + (zTop - zBot) * v,
      );
      // 양끝(tZ=0, 1)에서 0으로 수렴하는 매끈한 측면 텀블홈 곡률 -> A/D기둥 모서리 틈 0!
      p.x += sx * Math.sin(Math.PI * v) * Math.sin(Math.PI * tZ) * 0.0065;
      return p;
    };

    const sV = [0, 0.04, 0.25, 0.50, 0.75, 0.90, 1.0];
    // 앞쪽 차체색 A필러 측면 (tZ: 0.00..0.065) — 앞면 A필러와 정점 100% 공유!
    buildCabinStrip(evalSideCabin, [0.0, 0.035, 0.065], sV, bodyPaintM, new THREE.Vector3(sx, 0.2, 0), 1.35);
    // 뒤쪽 차체색 D필러 측면 (tZ: 0.915..1.00) — 뒷면 D필러와 정점 100% 공유!
    buildCabinStrip(evalSideCabin, [0.915, 0.958, 1.0], sV, bodyPaintM, new THREE.Vector3(sx, 0.2, 0), 1.35);
    // 상단 지붕 캔트레일 차체색 테두리 (v: 0.90..1.00)
    buildCabinStrip(
      evalSideCabin,
      [0.065, 0.18, 0.34, 0.50, 0.66, 0.80, 0.915],
      [0.90, 0.95, 1.0],
      bodyPaintM,
      new THREE.Vector3(sx, 0.35, 0),
      1.35,
    );
    // 창문 하단 검은 고무 몰딩 (크롬 없음! v: 0.00..0.04)
    buildCabinStrip(
      evalSideCabin,
      [0.065, 0.22, 0.40, 0.58, 0.76, 0.915],
      [0.0, 0.04],
      trimBlackM,
      new THREE.Vector3(sx, 0.15, 0),
      0.9,
    );
    // 창문 상단 검은 고무 테두리 (크롬 없음! v: 0.865..0.90)
    buildCabinStrip(
      evalSideCabin,
      [0.065, 0.22, 0.40, 0.58, 0.76, 0.915],
      [0.865, 0.90],
      trimBlackM,
      new THREE.Vector3(sx, 0.25, 0),
      0.9,
    );
    // 옆 유리 전체 구간 (앞창 + B필러 + 뒷창 + C필러 + 큰 쿼터창)
    // tZ 구간: 앞창 0.065..0.385, B필러 0.385..0.435, 뒷창 0.435..0.710, C필러 0.710..0.742, 쿼터창 0.742..0.915
    buildCabinStrip(evalSideCabin, [0.065, 0.17, 0.28, 0.385], [0.04, 0.30, 0.60, 0.865], glassTintM, new THREE.Vector3(sx, 0.2, 0), 1.35);
    buildCabinStrip(evalSideCabin, [0.385, 0.410, 0.435], [0.04, 0.45, 0.865], pianoBlackM, new THREE.Vector3(sx, 0.2, 0), 1.0);
    buildCabinStrip(evalSideCabin, [0.435, 0.525, 0.620, 0.710], [0.04, 0.30, 0.60, 0.865], glassTintM, new THREE.Vector3(sx, 0.2, 0), 1.35);
    buildCabinStrip(evalSideCabin, [0.710, 0.726, 0.742], [0.04, 0.45, 0.865], pianoBlackM, new THREE.Vector3(sx, 0.2, 0), 1.0);
    // 뒤 쿼터창 (하단이 뒤로 갈수록 살짝 치켜 올라가는 실차 QM5 모양 + 차체색 삼각 모서리)
    const qGridGlass: THREE.Vector3[][] = [];
    const qGridBody: THREE.Vector3[][] = [];
    const qTs = [0.742, 0.80, 0.86, 0.915];
    for (let rv = 0; rv <= 3; rv++) {
      const f = rv / 3;
      const gRow: THREE.Vector3[] = [];
      for (const tz of qTs) {
        const uq = (tz - 0.742) / (0.915 - 0.742);
        const vLo = 0.04 + 0.16 * uq * uq;
        const vHi = 0.865 - 0.10 * uq * uq;
        gRow.push(evalSideCabin(tz, vLo + (vHi - vLo) * f));
      }
      qGridGlass.push(gRow);
    }
    addMesh(rawBody, buildOrientedGridGeo(qGridGlass, new THREE.Vector3(sx, 0.2, 0)), glassTintM, undefined, undefined, undefined, 1.35);
    // 쿼터창 아래/위 삼각 테두리 마감 (구멍 없이 완전히 밀봉!)
    for (let rv = 0; rv <= 1; rv++) {
      const rowB: THREE.Vector3[] = [];
      for (const tz of qTs) {
        const uq = (tz - 0.742) / (0.915 - 0.742);
        const vLo = 0.04 + 0.16 * uq * uq;
        rowB.push(evalSideCabin(tz, rv === 0 ? 0.04 : vLo));
      }
      qGridBody.push(rowB);
    }
    addMesh(rawBody, buildOrientedGridGeo(qGridBody, new THREE.Vector3(sx, 0.2, 0)), bodyPaintM, undefined, undefined, undefined, 1.35);
    const qTopBody: THREE.Vector3[][] = [[], []];
    for (const tz of qTs) {
      const uq = (tz - 0.742) / (0.915 - 0.742);
      const vHi = 0.865 - 0.10 * uq * uq;
      qTopBody[0].push(evalSideCabin(tz, vHi));
      qTopBody[1].push(evalSideCabin(tz, 0.865));
    }
    addMesh(rawBody, buildOrientedGridGeo(qTopBody, new THREE.Vector3(sx, 0.2, 0)), bodyPaintM, undefined, undefined, undefined, 1.35);
  }

  // (3c) 뒷유리(위가 좁은 큰 사다리꼴) + 매끈한 일체형 D필러 (비늘처럼 벌어짐 0!)
  // 하단은 rearGrid[rRows]와, 상단은 roofRear와, 좌우는 측면 D필러와 정점 100% 공유!
  const evalRearCabin = (s: number, v: number): THREE.Vector3 => {
    const sgn = s < 0 ? -1 : 1;
    const absS = Math.abs(s);
    // 하단: 뒷면 초타원 상단선 (rearGrid[rRows]와 동일 공식!)
    const ang = absS * Math.PI * 0.5;
    const absU = Math.pow(Math.sin(ang), 2 / pRear);
    const yBot = yTopRear(absU);
    const wBot = rearWAtY(yBot);
    const aR = Math.max(0.02, zRearCenter(yBot) - zRC);
    const bot = new THREE.Vector3(
      sgn * wBot * absU,
      yBot,
      zRC + aR * Math.pow(Math.max(0, Math.cos(ang)), 2 / pRear),
    );
    // 상단: 지붕 뒤선 (roofRearW/Y/Z — 위가 좁은 사다리꼴!)
    const uTop = absS;
    const top = new THREE.Vector3(
      sgn * roofRearW * uTop,
      roofRearY(uTop),
      roofRearZ(uTop),
    );
    const p = bot.lerp(top, v);
    // |s|=1에서 0으로 수렴해 측면 D필러와 0.0000mm 완전 밀착!
    const bow = Math.sin(Math.PI * v) * 0.004 * (1 - absS * absS);
    p.z += bow;
    return p;
  };

  // 사다리꼴 뒷유리 영역: 하단 |s| <= 0.78 -> 상단 |s| <= 0.78 (이미 상단 폭이 0.149 vs 하단 0.194라 자연스러운 사다리꼴!)
  // 더 뚜렷한 위가 좁은 사다리꼴을 위해 상단 비율을 0.74로 살짝 더 좁힘
  const rearGlassS = (v: number) => 0.80 - 0.06 * v;
  const rgRows = 6;
  const rgCols = 10;
  const rgGrid: THREE.Vector3[][] = [];
  for (let r = 0; r <= rgRows; r++) {
    const v = 0.03 + 0.91 * (r / rgRows);
    const sMax = rearGlassS(v);
    const row: THREE.Vector3[] = [];
    for (let c = 0; c <= rgCols; c++) {
      const f = (c / rgCols) * 2 - 1;
      row.push(evalRearCabin(f * sMax, v));
    }
    rgGrid.push(row);
  }
  addMesh(rawBody, buildOrientedGridGeo(rgGrid, new THREE.Vector3(0, 0.45, 0.88)), glassTintM, undefined, undefined, undefined, 1.35);

  // 뒷유리 아래/위 테두리 밀봉
  const rgBotSeal: THREE.Vector3[][] = [[], []];
  const rgTopSeal: THREE.Vector3[][] = [[], []];
  for (let c = 0; c <= rgCols; c++) {
    const f = (c / rgCols) * 2 - 1;
    rgBotSeal[0].push(evalRearCabin(f * rearGlassS(0), 0));
    rgBotSeal[1].push(evalRearCabin(f * rearGlassS(0.03), 0.03));
    rgTopSeal[0].push(evalRearCabin(f * rearGlassS(0.94), 0.94));
    rgTopSeal[1].push(evalRearCabin(f * rearGlassS(1.0), 1.0));
  }
  addMesh(rawBody, buildOrientedGridGeo(rgBotSeal, new THREE.Vector3(0, 0.4, 0.9)), bodyPaintM, undefined, undefined, undefined, 1.35);
  addMesh(rawBody, buildOrientedGridGeo(rgTopSeal, new THREE.Vector3(0, 0.4, 0.9)), bodyPaintM, undefined, undefined, undefined, 1.35);

  // 좌·우 일체형 D필러 후면부 (뒷유리 양끝 sMax..1.00 — 측면 D필러·지붕·뒷펜더와 100% 매끈하게 연결!)
  for (const sx of [-1, 1]) {
    const dGrid: THREE.Vector3[][] = [];
    const vListD = [0, 0.03, 0.20, 0.40, 0.60, 0.80, 0.94, 1.0];
    for (const v of vListD) {
      const sIn = rearGlassS(v);
      const row: THREE.Vector3[] = [];
      for (const f of [0, 0.35, 0.70, 1.0]) {
        const s = sx * (sIn + (1.0 - sIn) * f);
        row.push(evalRearCabin(s, v));
      }
      dGrid.push(row);
    }
    addMesh(rawBody, buildOrientedGridGeo(dGrid, new THREE.Vector3(sx * 0.45, 0.35, 0.82)), bodyPaintM, undefined, undefined, undefined, 1.40);
  }

  // (3d) 차체색 지붕 상판 (앞·뒤·좌우 그린하우스 상단과 정점 100% 일치 + 뒤까지 거의 수평!)
  const rfRows = 8;
  const rfCols = 10;
  const roofGrid: THREE.Vector3[][] = [];
  for (let r = 0; r <= rfRows; r++) {
    const t = r / rfRows; // 0 = 앞유리 상단, 1 = 뒷유리 상단
    const row: THREE.Vector3[] = [];
    for (let c = 0; c <= rfCols; c++) {
      const s = (c / rfCols) * 2 - 1;
      const u = Math.abs(s);
      const zF = roofFrontZ(u);
      const zB = roofRearZ(u);
      const z = zF + (zB - zF) * t;
      const hw = roofSideW(z);
      const yEdge = roofSideY(z);
      // 중앙 볼록함 (+0.007) — 앞뒤 끝은 경계 높이에 매끈히 맞춤
      const endBlend = Math.sin(Math.PI * t);
      const crown = (0.0055 + 0.003 * endBlend) * (1 - u * u);
      row.push(new THREE.Vector3(s * hw, yEdge + crown, z));
    }
    roofGrid.push(row);
  }
  addMesh(rawBody, buildOrientedGridGeo(roofGrid, new THREE.Vector3(0, 1, 0)), bodyPaintM, undefined, undefined, undefined, 1.40);

  // (3e) 일체형 후면 루프 스포일러 (지붕 뒤에서 매끈하게 이어져 뒷유리 상단을 덮음) + 가늘고 긴 빨간 보조제동등
  const spStations: Array<[number, number, number, number]> = [
    // [z, yBot, yTop, hw]
    [0.356, 0.356, 0.366, 0.149],
    [0.382, 0.352, 0.365, 0.146],
    [0.402, 0.347, 0.359, 0.138],
    [0.412, 0.346, 0.352, 0.126],
  ];
  const spRings: THREE.Vector3[][] = [];
  for (const [z, yb, yt, hw] of spStations) {
    const pts: Array<[number, number]> = [
      [0, yb + 0.003],
      [hw * 0.72, yb + 0.001],
      [hw, (yb + yt) * 0.5],
      [hw * 0.80, yt],
      [0, yt + 0.004],
    ];
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length; i++) ring.push(new THREE.Vector3(pts[i][0], pts[i][1], z));
    for (let i = pts.length - 2; i >= 1; i--) ring.push(new THREE.Vector3(-pts[i][0], pts[i][1], z));
    spRings.push(ring);
  }
  addMesh(rawBody, makeLoftGeo(spRings, true), bodyPaintM, undefined, undefined, undefined, 1.35);
  // 스포일러 중앙 가늘고 긴 빨간 보조제동등 (rear.jpg: 스포일러 아래 살짝 오목하게 자리함)
  addMesh(rawBody, new THREE.BoxGeometry(0.080, 0.0065, 0.006), taillightRedM, [0, 0.351, 0.411], [-0.18, 0, 0]);

  // 지붕 뒤 가운데 짧은 검은 안테나 (rear.jpg: 루프랙보다 살짝만 높은 짧은 로드 안테나)
  addMesh(rawBody, new THREE.CylinderGeometry(0.005, 0.0075, 0.006, 8), trimBlackM, [0, 0.371, 0.312]);
  addStrut(
    rawBody,
    new THREE.Vector3(0, 0.373, 0.312),
    new THREE.Vector3(0, 0.399, 0.322),
    0.0016,
    rubberBlackM,
    0.0026,
    5,
  );

  // (3f) 은색 루프랙 2줄 (front34·side_rear_door·rear.jpg: 뒤에서도 양옆 은색 아치와 지붕 틈이 선명히 보임)
  for (const sx of [-1, 1]) {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.144, 0.369, -0.044),
      new THREE.Vector3(sx * 0.145, 0.394, 0.008),
      new THREE.Vector3(sx * 0.146, 0.401, 0.095),
      new THREE.Vector3(sx * 0.145, 0.401, 0.215),
      new THREE.Vector3(sx * 0.141, 0.398, 0.302),
      new THREE.Vector3(sx * 0.137, 0.384, 0.346),
      new THREE.Vector3(sx * 0.133, 0.364, 0.368),
    ]);
    const railSamples = 12;
    const railRings: THREE.Vector3[][] = [];
    for (let i = 0; i <= railSamples; i++) {
      const t = i / railSamples;
      const p = railCurve.getPoint(t);
      const flare = t < 0.14 ? 1.28 - t * 2.0 : t > 0.84 ? 1.0 + (t - 0.84) * 2.0 : 1.0;
      const rx = 0.0074 * flare;
      const ry = 0.0058;
      const ring: THREE.Vector3[] = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ring.push(new THREE.Vector3(p.x + Math.cos(a) * rx, p.y + Math.sin(a) * ry, p.z));
      }
      railRings.push(ring);
    }
    addMesh(rawBody, makeLoftGeo(railRings, true), silverM, undefined, undefined, undefined, 1.35);
    addMesh(rawBody, new THREE.BoxGeometry(0.015, 0.007, 0.036), trimBlackM, [sx * 0.144, 0.368, -0.034], [0.22, 0, 0]);
    addMesh(rawBody, new THREE.BoxGeometry(0.015, 0.007, 0.040), trimBlackM, [sx * 0.134, 0.362, 0.354], [-0.22, 0, 0]);
  }

  // ============================================================================
  // 4) 옆면 디테일 (문 이음선 · 크롬 손잡이 · 사이드미러 — 덧댄 휠아치 관 없음!)
  // ============================================================================
  for (const sx of [-1, 1]) {
    const evalSide = makeEvalSide(sx);

    // 문 이음선 3줄 + 도어 하단 클래딩 경계선 (sideX 표면 +0.0018 투영)
    const addSideSeam = (pts: Array<[number, number]>, hw = 0.0016, segs = 5) => {
      addMesh(rawBody, makeProjectedRibbonGeo(pts, hw, evalSide, 0.0018, -0.001, false, segs), rubberBlackM);
    };
    // 앞문 앞선
    addSideSeam([[-0.184, 0.068], [-0.184, 0.150], [-0.184, 0.230]], 0.0016, 4);
    // 앞/뒷문 사이 중앙선 (B필러 아래)
    addSideSeam([[0.024, 0.064], [0.024, 0.150], [0.024, 0.238]], 0.0016, 4);
    // 뒷문 뒤선 (뒷바퀴 아치를 따라 자연스럽게 감아 내려감)
    addSideSeam([[0.214, 0.246], [0.216, 0.190], [0.198, 0.132], [0.192, 0.072]], 0.0016, 6);
    // 도어 하단 몰딩 윗선
    addSideSeam([[-0.184, 0.115], [0.006, 0.117], [0.194, 0.119]], 0.0017, 4);

    // 크롬 도어 손잡이 2개 (sideX 표면에 밀착된 날렵한 유선형 크롬 손잡이)
    for (const [hz, hy] of [[-0.020, 0.210], [0.172, 0.218]] as const) {
      // 어두운 손잡이 오목 컵
      addMesh(
        rawBody,
        makeProjectedPatchGeo(
          (s, t) => [hz - 0.020 + s * 0.040, hy - 0.007 + t * 0.014],
          evalSide,
          0.0015,
          -0.001,
          2,
          2,
          false,
        ),
        bodyRecessM,
      );
      // 날렵한 유선형 크롬 손잡이 바 (표면 투영 +0.0062)
      addMesh(
        rawBody,
        makeProjectedRibbonGeo(
          [[hz - 0.021, hy], [hz - 0.008, hy], [hz + 0.008, hy], [hz + 0.021, hy]],
          (t) => 0.0042 * (0.76 + 0.24 * Math.sin(Math.PI * t)),
          evalSide,
          0.0062,
          0.0010,
          false,
          6,
        ),
        chromeM,
        undefined,
        undefined,
        undefined,
        1.30,
      );
    }

    // 사이드 미러 (front34.jpg: 검은 삼각 받침 + 차체색 캡 + 아래쪽 은색 방향지시등 줄)
    addMesh(rawBody, new THREE.BoxGeometry(0.012, 0.022, 0.030), trimBlackM, [sx * 0.190, 0.243, -0.176], [0, sx * 0.22, 0]);
    addStrut(
      rawBody,
      new THREE.Vector3(sx * 0.192, 0.242, -0.170),
      new THREE.Vector3(sx * 0.220, 0.251, -0.162),
      0.0058,
      trimBlackM,
      0.0066,
      5,
    );
    addMesh(
      rawBody,
      new THREE.SphereGeometry(0.0195, 12, 8),
      bodyPaintM,
      [sx * 0.225, 0.255, -0.158],
      [0, sx * 0.12, 0],
      [1.14, 0.76, 0.86],
      1.45,
    );
    addMesh(rawBody, new THREE.BoxGeometry(0.031, 0.0050, 0.020), trimBlackM, [sx * 0.225, 0.243, -0.158], [0, sx * 0.12, 0]);
    const mirrorStripPts = [
      new THREE.Vector3(sx * 0.210, 0.247, -0.173),
      new THREE.Vector3(sx * 0.229, 0.247, -0.175),
      new THREE.Vector3(sx * 0.246, 0.247, -0.167),
      new THREE.Vector3(sx * 0.247, 0.248, -0.153),
    ];
    addMesh(rawBody, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(mirrorStripPts), 8, 0.0021, 4, false), silverM);
  }

  // ============================================================================
  // 5) 전면 얼굴 — 모든 부품을 frontZ(x,y) / evalWrapFront 표면으로 투영 + 0.002~0.006 띄움!
  // ============================================================================

  // (5a) 큰 육각형 그릴 (폭 = 차체 폭 0.410 의 약 55% = 0.226 -> 반폭 0.113!)
  const gHalfWAtY = (y: number): number => {
    const pts: ReadonlyArray<[number, number]> = [
      [0.124, 0.046],
      [0.130, 0.066],
      [0.140, 0.092],
      [0.150, 0.105],
      [0.160, 0.110],
      [0.178, 0.113],
      [0.193, 0.111],
    ];
    return evalPiecewise(pts, y);
  };
  const gTopYAtX = (x: number) => 0.194 - 0.003 * Math.pow(x / 0.113, 2);
  const gBotYAtX = (x: number) => 0.124 + 0.003 * Math.pow(x / 0.060, 2);

  // 검은 바탕 육각형 판 (+0.0022)
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const y = 0.124 + t * (0.194 - 0.124);
        const hw = gHalfWAtY(y);
        const x = (s * 2 - 1) * hw;
        const yClamped = Math.max(gBotYAtX(x), Math.min(gTopYAtX(x), y));
        return [x, yClamped];
      },
      evalFront,
      0.0022,
      -0.002,
      10,
      6,
      true,
    ),
    rubberBlackM,
    undefined,
    undefined,
    undefined,
    0.7,
  );

  // 굵은 크롬 육각형 테두리 (+0.0048)
  const grilleRim2D: Array<[number, number]> = [
    [-0.111, 0.192],
    [-0.056, 0.195],
    [0.0, 0.196],
    [0.056, 0.195],
    [0.111, 0.192],
    [0.114, 0.178],
    [0.112, 0.161],
    [0.106, 0.149],
    [0.092, 0.139],
    [0.066, 0.1295],
    [0.034, 0.1255],
    [0.0, 0.124],
    [-0.034, 0.1255],
    [-0.066, 0.1295],
    [-0.092, 0.139],
    [-0.106, 0.149],
    [-0.112, 0.161],
    [-0.114, 0.178],
  ];
  addMesh(
    rawBody,
    makeProjectedRibbonGeo(grilleRim2D, 0.0025, evalFront, 0.0048, -0.001, true, 26),
    chromeM,
    undefined,
    undefined,
    undefined,
    1.30,
  );

  // 위로 살짝 휜 가로 크롬 살 3개 (face.jpg 그대로: 깔끔한 상단 헤더 바 + 중단 좌우 살 + 하단 웃는 살)
  // 살 1: 상단 크롬 바 (군더더기 이중 겹침 없이 깔끔하고 당당한 상단 헤더!)
  addMesh(
    rawBody,
    makeProjectedRibbonGeo(
      [[-0.110, 0.187], [-0.055, 0.1895], [0, 0.1905], [0.055, 0.1895], [0.110, 0.187]],
      0.0078,
      evalFront,
      0.0052,
      0.0005,
      false,
      12,
    ),
    chromeM,
    undefined,
    undefined,
    undefined,
    1.25,
  );
  // 살 2: 가운데 크롬 가로 살 (중앙 태풍의 눈 양옆에서 바깥으로 살짝 치켜 올라감)
  for (const sx of [-1, 1]) {
    addMesh(
      rawBody,
      makeProjectedRibbonGeo(
        [[sx * 0.020, 0.1555], [sx * 0.065, 0.1610], [sx * 0.110, 0.1705]],
        (t) => 0.0052 - 0.0016 * t,
        evalFront,
        0.0050,
        0.0005,
        false,
        8,
      ),
      chromeM,
      undefined,
      undefined,
      undefined,
      1.25,
    );
  }
  // 살 3: 하단 크롬 가로 살 (양끝이 위로 살짝 휜 웃는 곡선)
  addMesh(
    rawBody,
    makeProjectedRibbonGeo(
      [[-0.104, 0.1525], [-0.052, 0.1415], [0, 0.1375], [0.052, 0.1415], [0.104, 0.1525]],
      0.0044,
      evalFront,
      0.0048,
      0.0005,
      false,
      12,
    ),
    chromeM,
    undefined,
    undefined,
    undefined,
    1.25,
  );

  // 그릴 한가운데 큰 은색 태풍의 눈 엠블럼 (+0.0056)
  addProjectedTyphoonEmblem(rawBody, 0, 0.161, 0.0166, evalFront, 0.0056, chromeM, pianoBlackM, true);

  // (5b) 큰 아몬드 모양 전조등 (그릴 바로 옆 x=0.116에서 시작해 옆면 펜더까지 매끈하게 감김!)
  // 높이는 그릴과 거의 같고, 맑은 투명 회백색 유리 속에 은색 반사판 둥근 렌즈 + 크롬 베젤 프로젝터 렌즈 2개!
  for (const sx of [-1, 1]) {
    const evalWrap = makeEvalWrapFront(sx);
    const hlThMin = 0.40;
    const hlThMax = 1.88;
    const hlProfile: ReadonlyArray<[number, number, number]> = [
      [0.00, 0.157, 0.186], // 그릴 바로 옆 안쪽 둥근 변 (그릴 모서리에 바짝 밀착!)
      [0.08, 0.151, 0.198],
      [0.24, 0.150, 0.207], // 안쪽 둥근 반사판 렌즈 자리
      [0.48, 0.155, 0.213], // 바깥쪽 둥근 프로젝터 렌즈 자리
      [0.70, 0.164, 0.214], // 바깥 코너 완만한 아치
      [0.88, 0.180, 0.208], // 펜더 측면 꼬리
      [1.00, 0.192, 0.200], // 옆면 둥근 끝단
    ];
    const hlBounds = (s: number): [number, number] => {
      const yb = evalPiecewise(hlProfile.map(([u, lo]) => [u, lo]), s);
      const yt = evalPiecewise(hlProfile.map(([u, , hi]) => [u, hi]), s);
      return [yb, yt];
    };
    const hlUV = (s: number, t: number): [number, number] => {
      const th = hlThMin + (hlThMax - hlThMin) * s;
      const [yb, yt] = hlBounds(s);
      return [th, yb + (yt - yb) * t];
    };

    // 레이어 1: 깊은 검은 하우징 바닥 판 (+0.0020)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(hlUV, evalWrap, 0.0020, -0.002, 10, 4, true),
      pianoBlackM,
      undefined,
      undefined,
      undefined,
      1.25,
    );

    // 레이어 1b: 선명한 검은 외곽 고무 몰딩 테두리 (face.jpg의 또렷한 검은 헤드램프 윤곽선!)
    const hlBorder2D: Array<[number, number]> = [];
    for (let i = 0; i <= 6; i++) {
      const s = i / 6;
      hlBorder2D.push([hlThMin + (hlThMax - hlThMin) * s, hlBounds(s)[1]]);
    }
    for (let i = 6; i >= 0; i--) {
      const s = i / 6;
      hlBorder2D.push([hlThMin + (hlThMax - hlThMin) * s, hlBounds(s)[0]]);
    }
    addMesh(rawBody, makeProjectedRibbonGeo(hlBorder2D, 0.0014, evalWrap, 0.0044, 0.0005, true, 24), pianoBlackM);

    // 레이어 2a: 안쪽~중간 스모크 실버 슈라우드 (바깥 꼬리는 어두운 검은 하우징 대비 유지!)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const sEff = 0.06 + 0.62 * s;
          const th = hlThMin + (hlThMax - hlThMin) * sEff;
          const [yb, yt] = hlBounds(sEff);
          const h = yt - yb;
          return [th, yb + h * (0.12 + 0.62 * t)];
        },
        evalWrap,
        0.0026,
        0.0010,
        7,
        3,
        false,
      ),
      smokedSilverM,
      undefined,
      undefined,
      undefined,
      1.25,
    );

    // 레이어 2b: 상단 밝은 회백색/은색 눈썹 반사 띠 (face.jpg 상단부의 밝게 빛나는 아치)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const sEff = 0.07 + 0.85 * s;
          const th = hlThMin + (hlThMax - hlThMin) * sEff;
          const [yb, yt] = hlBounds(sEff);
          const h = yt - yb;
          return [th, yt - h * (0.27 - 0.22 * t)];
        },
        evalWrap,
        0.0033,
        0.0014,
        8,
        2,
        false,
      ),
      lampBrightM,
      undefined,
      undefined,
      undefined,
      1.30,
    );

    // 레이어 2c: 하단 은색 반사판 경계 라인 (face.jpg)
    const hlLowerSilver: Array<[number, number]> = [
      [hlThMin + (hlThMax - hlThMin) * 0.07, 0.157],
      [hlThMin + (hlThMax - hlThMin) * 0.28, 0.156],
      [hlThMin + (hlThMax - hlThMin) * 0.50, 0.161],
      [hlThMin + (hlThMax - hlThMin) * 0.72, 0.171],
    ];
    addMesh(
      rawBody,
      makeProjectedRibbonGeo(hlLowerSilver, 0.0018, evalWrap, 0.0034, 0.0014, false, 8),
      silverM,
    );

    // 레이어 2d: 전조등 속 둥근 렌즈 2개 (안쪽 대형 은색 멀티반사 렌즈 + 바깥쪽 크롬 베젤 프로젝터 렌즈!)
    // 렌즈 1 (안쪽, 그릴 쪽): 입체적인 은색 반사판 접시 + 얇은 메탈릭 내측 링 + 밝은 반사 전구
    const thLens1 = hlThMin + (hlThMax - hlThMin) * 0.24;
    const yLens1 = 0.176;
    addMesh(rawBody, makeProjectedDiskGeo(thLens1, yLens1, 0.145, 0.0160, evalWrap, 0.0033, 0.0015, 12, 0.78), chromeM, undefined, undefined, undefined, 1.3);
    addMesh(rawBody, makeProjectedDiskGeo(thLens1, yLens1, 0.114, 0.0126, evalWrap, 0.0036, 0.0018, 12, 0, 0.0008), reflectorSilverM, undefined, undefined, undefined, 1.35);
    addMesh(rawBody, makeProjectedDiskGeo(thLens1, yLens1, 0.072, 0.0080, evalWrap, 0.0040, 0.0020, 10, 0.76), smokedSilverM);
    addMesh(rawBody, makeProjectedDiskGeo(thLens1, yLens1, 0.044, 0.0050, evalWrap, 0.0043, 0.0022, 8, 0, 0.0008), lampBrightM);

    // 렌즈 2 (바깥쪽): 굵은 크롬 프로젝터 베젤 + 깊은 검은 경통 + 크고 영롱한 암회색 유리 프로젝터 렌즈!
    const thLens2 = hlThMin + (hlThMax - hlThMin) * 0.49;
    const yLens2 = 0.181;
    addMesh(rawBody, makeProjectedDiskGeo(thLens2, yLens2, 0.148, 0.0158, evalWrap, 0.0036, 0.0015, 14, 0.72), chromeM, undefined, undefined, undefined, 1.35);
    addMesh(rawBody, makeProjectedDiskGeo(thLens2, yLens2, 0.108, 0.0116, evalWrap, 0.0035, 0.0016, 12, 0), pianoBlackM);
    addMesh(rawBody, makeProjectedDiskGeo(thLens2, yLens2, 0.086, 0.0094, evalWrap, 0.0042, 0.0020, 12, 0, 0.0014), projectorLensM, undefined, undefined, undefined, 1.45);
    addMesh(rawBody, makeProjectedDiskGeo(thLens2 - 0.020, yLens2 + 0.0030, 0.022, 0.0024, evalWrap, 0.0049, 0.0036, 6, 0), lampBrightM);

    // 레이어 3: 투명 회백색 외부 유리 덮개 (+0.0055, withSkirt=false -> 프레넬 흰 테두리 헤일로 완전 제거!)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(hlUV, evalWrap, 0.0055, 0.0018, 10, 4, false, 0.0012),
      headlampGlassM,
      undefined,
      undefined,
      undefined,
      1.45,
    );
  }

  // (5c) 그릴 아래 범퍼 번호판 검은 틀 (frontZ +0.0028, 그릴 바로 아래 밀착)
  const fPlateY = 0.1065;
  const fPlateW = 0.122;
  const fPlateH = fPlateW * (110 / 520); // 0.0258 (정확한 520×110 비율)
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => [-0.065 + s * 0.130, fPlateY - 0.0175 + t * 0.033],
      evalFront,
      0.0028,
      -0.002,
      6,
      2,
      true,
    ),
    trimBlackM,
  );

  // (5d) 번호판 밑 검은 흡입구 (face.jpg: 번호판 아래~은색 립 사이의 선명한 검은 사다리꼴 흡입구 + 내부 가로 살)
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const y = 0.072 + t * 0.0175;
        const hw = 0.098 - (1 - t) * 0.012;
        return [(s * 2 - 1) * hw, y];
      },
      evalFront,
      0.0024,
      -0.002,
      6,
      2,
      true,
    ),
    rubberBlackM,
  );
  addMesh(
    rawBody,
    makeProjectedRibbonGeo([[-0.088, 0.081], [0, 0.081], [0.088, 0.081]], 0.0014, evalFront, 0.0032, 0.001, false, 6),
    fogBezelM,
  );

  // (5e) 은색 하단 립 (face.jpg & front34.jpg: 앞 범퍼 맨 아래 당당한 활 모양 은색 스키드 립)
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const u = s * 2 - 1; // -1..1
        const x = u * 0.130;
        const arch = 0.009 * u * u;
        const thick = 0.0145 * (1 - 0.50 * Math.pow(Math.abs(u), 1.8));
        const y = 0.058 + arch + t * thick;
        return [x, y];
      },
      evalFront,
      0.0042,
      -0.002,
      10,
      2,
      true,
    ),
    skidSilverM,
    undefined,
    undefined,
    undefined,
    1.30,
  );

  // (5f) 양 끝 움푹한 검은 안개등 자리 + 둥근 안개등 + 그 위 가로 은색 줄 (face.jpg)
  for (const sx of [-1, 1]) {
    const evalWrap = makeEvalWrapFront(sx);
    const fgTh0 = 0.42;
    const fgTh1 = 1.06;
    // 움푹한 자리 입체감을 살리는 어두운 베젤 테두리 (+0.0020)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const th = fgTh0 + (fgTh1 - fgTh0) * s;
          const yBot = 0.093 - 0.021 * smoothstep(0.0, 0.48, s);
          const yTop = 0.107 + 0.002 * s;
          return [th, yBot + (yTop - yBot) * t];
        },
        evalWrap,
        0.0020,
        -0.002,
        6,
        2,
        true,
      ),
      fogBezelM,
      undefined,
      undefined,
      undefined,
      0.7,
    );
    // 깊은 검은 안개등 홈 (+0.0027)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const th = fgTh0 + 0.02 + (fgTh1 - fgTh0 - 0.04) * s;
          const yBot = 0.095 - 0.020 * smoothstep(0.0, 0.48, s);
          const yTop = 0.105 + 0.002 * s;
          return [th, yBot + (yTop - yBot) * t];
        },
        evalWrap,
        0.0027,
        0.0005,
        6,
        2,
        false,
      ),
      rubberBlackM,
      undefined,
      undefined,
      undefined,
      0.7,
    );

    // 검은 포켓 바로 위 가로 은색 줄 (바깥 끝을 포켓 윤곽과 딱 맞춤, +0.0048)
    const barPts: Array<[number, number]> = [
      [fgTh0 - 0.03, 0.1085],
      [fgTh0 + (fgTh1 - fgTh0) * 0.48, 0.1095],
      [fgTh1 - 0.01, 0.1100],
    ];
    addMesh(
      rawBody,
      makeProjectedRibbonGeo(barPts, 0.0021, evalWrap, 0.0048, 0.0005, false, 8),
      silverM,
      undefined,
      undefined,
      undefined,
      1.2,
    );

    // 포켓 바깥쪽 둥근 안개등 (오목한 짙은 회색 베젤 링 + 유리 질감 둥근 안개등, +0.0038)
    const fgLensTh = fgTh0 + (fgTh1 - fgTh0) * 0.72;
    const fgLensY = 0.091;
    addMesh(rawBody, makeProjectedDiskGeo(fgLensTh, fgLensY, 0.130, 0.0125, evalWrap, 0.0036, 0.0012, 12, 0.68), fogBezelM);
    addMesh(rawBody, makeProjectedDiskGeo(fgLensTh, fgLensY, 0.088, 0.0086, evalWrap, 0.0042, 0.0018, 12, 0, 0.0010), fogLensM, undefined, undefined, undefined, 1.35);
  }

  // ============================================================================
  // 6) 후면 디테일 — 모든 부품을 rearZ(x,y) / evalWrapRear 표면으로 투영 + 0.002~0.006 띄움!
  // ============================================================================

  // (6a) 뒷유리 아래 중앙 역사다리꼴 오목 판 + 은색 태풍의 눈 엠블럼 + 검은 트렁크 버튼
  const rEmbY = 0.222;
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const y = 0.200 + t * 0.044;
        const hw = 0.030 + t * 0.034; // 아래 0.030, 위 0.064 역사다리꼴
        return [(s * 2 - 1) * hw, y];
      },
      evalRear,
      0.0018,
      -0.002,
      4,
      2,
      true,
    ),
    bodyRecessM,
    undefined,
    undefined,
    undefined,
    0.8,
  );
  // 역사다리꼴 양옆 V자 윤곽 강조선
  for (const sx of [-1, 1]) {
    addMesh(
      rawBody,
      makeProjectedRibbonGeo([[sx * 0.064, 0.244], [sx * 0.031, 0.200]], 0.0015, evalRear, 0.0028, 0.0, false, 4),
      rubberBlackM,
    );
  }
  // 후면 은색 태풍의 눈 엠블럼 (+0.0044 — 실차 rear.jpg 크기에 맞춘 가로형 타원)
  addProjectedTyphoonEmblem(rawBody, 0, rEmbY, 0.0124, evalRear, 0.0042, chromeM, bodyRecessM, false);

  // 엠블럼 아래 작은 검은 트렁크 열림 버튼/카메라
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => [-0.0065 + s * 0.013, 0.191 + t * 0.010],
      evalRear,
      0.0036,
      -0.001,
      2,
      2,
      true,
    ),
    trimBlackM,
  );

  // (6b) 뒷유리 와이퍼 (rear.jpg: 뒷유리 하단에 가깝게 누운 검은 와이퍼)
  const rwBase = evalRearCabin(-0.18, 0.035);
  const rwMid = evalRearCabin(0.10, 0.102);
  const rwTip = evalRearCabin(0.36, 0.092);
  rwBase.z += 0.005; rwMid.z += 0.005; rwTip.z += 0.005;
  addMesh(rawBody, new THREE.CylinderGeometry(0.0055, 0.0068, 0.008, 8), trimBlackM, [rwBase.x, rwBase.y, rwBase.z], [Math.PI / 2, 0, 0]);
  addMesh(
    rawBody,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3([rwBase, rwMid, rwTip]), 8, 0.0046, 5, false),
    rubberBlackM,
  );

  // (6c) 크고 넓은 가로형 테일램프 (rear.jpg: 안쪽은 둥근 사각·바깥은 풍성하게 옆면까지 감김, 위·테두리 빨강 · 아래쪽 흰/투명!)
  for (const sx of [-1, 1]) {
    const evalWrapR = makeEvalWrapRear(sx);
    const tlTh0 = 0.22;
    const tlTh1 = 1.88;
    const tlProfile: ReadonlyArray<[number, number, number]> = [
      // [s(0..1), yBot, yTop] — 바깥 코너가 둥글고 풍성하게 감싸는 실차 rear.jpg 테일램프 윤곽!
      [0.00, 0.200, 0.222], // 안쪽 둥근 변
      [0.07, 0.194, 0.232], // 안쪽 둥근 어깨
      [0.24, 0.193, 0.237], // 뒷문 내측
      [0.44, 0.192, 0.243], // 분할선 바깥
      [0.62, 0.196, 0.247], // 바깥쪽 코너 (아래도 부드럽게 치켜 올라가 둥긂!)
      [0.78, 0.203, 0.243], // 옆면 감아 도는 구간
      [0.92, 0.215, 0.236], // 옆 펜더
      [1.00, 0.224, 0.230], // 측면 둥근 끝단
    ];
    const tlBounds = (s: number): [number, number] => {
      const yb = evalPiecewise(tlProfile.map(([u, lo]) => [u, lo]), s);
      const yt = evalPiecewise(tlProfile.map(([u, , hi]) => [u, hi]), s);
      return [yb, yt];
    };

    // 빨간 테일램프 외곽 전체 (+0.0038 + 미세한 입체 돔 볼륨 0.0020)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const th = tlTh0 + (tlTh1 - tlTh0) * s;
          const [yb, yt] = tlBounds(s);
          return [th, yb + (yt - yb) * t];
        },
        evalWrapR,
        0.0038,
        -0.002,
        10,
        4,
        true,
        0.0020,
      ),
      taillightRedM,
      undefined,
      undefined,
      undefined,
      1.35,
    );

    // 하단 짙은 붉은 테두리 음영 (입체감)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const sEff = 0.04 + 0.66 * s;
          const th = tlTh0 + (tlTh1 - tlTh0) * sEff;
          const [yb, yt] = tlBounds(sEff);
          const h = yt - yb;
          return [th, yb + h * (0.04 + 0.14 * t)];
        },
        evalWrapR,
        0.0046,
        0.0020,
        8,
        2,
        false,
        0.0008,
      ),
      taillightDarkRedM,
    );

    // 빨간 테두리 안쪽에 깔끔하게 들어앉은 아래쪽 가로 흰색/투명 칸 (후진등·방향지시등, +0.0056)
    // rear.jpg: 정뒤에서 볼 때 바깥쪽에도 빨간 테두리가 뚜렷하게 남도록 sEff=0.09..0.48 범위로 안착!
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const sEff = 0.09 + 0.39 * s;
          const th = tlTh0 + (tlTh1 - tlTh0) * sEff;
          const [yb, yt] = tlBounds(sEff);
          const h = yt - yb;
          const endPinch = 1 - 0.25 * Math.pow(Math.abs(s * 2 - 1), 3.0);
          const yMid = yb + h * 0.36;
          const halfH = h * 0.16 * endPinch;
          return [th, yMid + (t * 2 - 1) * halfH];
        },
        evalWrapR,
        0.0056,
        0.0020,
        8,
        2,
        false,
        0.0008,
      ),
      taillightClearM,
      undefined,
      undefined,
      undefined,
      1.25,
    );

    // 테일게이트 세로 분할선 (rear.jpg: 테일램프를 가로질러 범퍼 위까지 깔끔하게 내려옴)
    addMesh(
      rawBody,
      makeProjectedRibbonGeo(
        [[sx * 0.156, 0.246], [sx * 0.158, 0.215], [sx * 0.156, 0.184], [sx * 0.152, 0.132]],
        0.0014,
        evalRear,
        0.0066,
        0.0010,
        false,
        6,
      ),
      rubberBlackM,
    );
  }

  // 조개식 테일게이트 가로 분할선 (테일램프 아래~번호판 위를 가로지름)
  addMesh(
    rawBody,
    makeProjectedRibbonGeo(
      [[-0.158, 0.190], [0, 0.189], [0.158, 0.190]],
      0.0014,
      evalRear,
      0.0030,
      -0.001,
      false,
      8,
    ),
    rubberBlackM,
  );

  // (6d) 뒷문 가운데 번호판 오목 자리 + 검은 번호판 틀 (rear.jpg)
  const rPlateY = 0.163;
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const y = rPlateY - 0.022 + t * 0.044;
        const hw = 0.072 + t * 0.010;
        return [(s * 2 - 1) * hw, y];
      },
      evalRear,
      0.0018,
      -0.002,
      4,
      2,
      true,
    ),
    bodyRecessM,
    undefined,
    undefined,
    undefined,
    0.8,
  );
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => [-0.066 + s * 0.132, rPlateY - 0.0175 + t * 0.033],
      evalRear,
      0.0032,
      0.0005,
      4,
      2,
      true,
    ),
    trimBlackM,
  );

  // (6e) 뒷범퍼 양옆 둥근 사각 빨간 반사등 + 주차 센서 (rear.jpg)
  for (const sx of [-1, 1]) {
    const evalWrapR = makeEvalWrapRear(sx);
    const rfTh0 = 0.72;
    const rfTh1 = 1.08;
    // 검은 테두리 (+0.0028)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const pinch = 1 - 0.20 * Math.pow(Math.abs(s * 2 - 1), 3.0);
          const yMid = 0.106 + 0.004 * s;
          return [rfTh0 + (rfTh1 - rfTh0) * s, yMid + (t - 0.5) * 0.0155 * pinch];
        },
        evalWrapR,
        0.0028,
        -0.002,
        4,
        2,
        true,
      ),
      trimBlackM,
    );
    // 빨간 반사 렌즈 (+0.0042)
    addMesh(
      rawBody,
      makeProjectedPatchGeo(
        (s, t) => {
          const pinch = 1 - 0.22 * Math.pow(Math.abs(s * 2 - 1), 3.0);
          const yMid = 0.106 + 0.004 * s;
          return [rfTh0 + 0.025 + (rfTh1 - rfTh0 - 0.05) * s, yMid + (t - 0.5) * 0.0120 * pinch];
        },
        evalWrapR,
        0.0042,
        0.0015,
        4,
        2,
        false,
      ),
      reflectorRedM,
    );
    // 후방 주차 센서 2개
    addMesh(rawBody, makeProjectedDiskGeo(sx * 0.064, 0.095, 0.0032, 0.0032, evalRear, 0.0026, -0.001, 6), trimBlackM);
  }

  // (6f) 하단 은색 스키드 플레이트 (rear.jpg: 차체 폭 0.410 의 약 70% = 0.288 -> 반폭 0.144!)
  // 가운데가 사다리꼴로 살짝 파여 내려앉은 실차 QM5 후면 은색 스키드!
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => {
        const u = s * 2 - 1; // -1..1
        const au = Math.abs(u);
        const x = u * 0.146;
        const endDrop = 0.007 * Math.pow(au, 3.2);
        // 중앙 사다리꼴 얕은 홈 (|u| < 0.20)
        const midNotch = 0.0078 * (1 - smoothstep(0.11, 0.23, au));
        const yBot = 0.066 - endDrop - midNotch * 0.30;
        const yTop = 0.086 - endDrop * 0.7 - midNotch;
        return [x, yBot + (yTop - yBot) * t];
      },
      evalRear,
      0.0042,
      -0.002,
      14,
      2,
      true,
    ),
    skidSilverM,
    undefined,
    undefined,
    undefined,
    1.25,
  );
  // 스키드 중앙 윗홈 어두운 포인트 (rear.jpg)
  addMesh(
    rawBody,
    makeProjectedPatchGeo(
      (s, t) => [-0.024 + s * 0.048, 0.079 + t * 0.0062],
      evalRear,
      0.0048,
      0.0015,
      3,
      2,
      false,
    ),
    taillightDarkRedM,
  );

  // (6g) 왼쪽 아래 타원 배기구 하나 (rear.jpg)
  const exhaustOuter = new THREE.CylinderGeometry(0.0115, 0.0115, 0.024, 14);
  exhaustOuter.rotateX(Math.PI / 2);
  addMesh(rawBody, exhaustOuter, exhaustMetalM, [-0.120, 0.056, rearZ(-0.120, 0.065) - 0.006], undefined, [1.35, 0.76, 1], 1.3);
  const exhaustHole = new THREE.CylinderGeometry(0.0090, 0.0090, 0.005, 12);
  exhaustHole.rotateX(Math.PI / 2);
  addMesh(rawBody, exhaustHole, rubberBlackM, [-0.120, 0.056, rearZ(-0.120, 0.065) + 0.005], undefined, [1.35, 0.76, 1]);

  const bakedBody = bakeRawToGeos(rawBody, {
    normalizeSize: undefined,
    alignBottomY: false,
    centerXZ: false,
    aoHeight: 0.14,
    aoStrength: 0.10,
    defaultCrease: 1.05,
    glassOpacity: 0.23,
  });
  const bodyInst = instantiateBaked(bakedBody);
  bodyPivot.add(bodyInst.group);

  // ============================================================================
  // 7) 앞뒤 한국 흰색 번호판('12가3456') + 후면 은색 'QM5'(좌) / 'LE'(우)
  //    모두 frontZ/rearZ 표면에 투영해 +0.0042~0.0048 띄워 절대 묻히지 않음 (공유 텍스처 1드로콜)
  // ============================================================================
  const vPlateBot = (PLATE_CANVAS_H - PLATE_BAND_H) / PLATE_CANVAS_H;
  const platesGeo = makeProjectedPlatesAndBadgesGeo([
    // 앞 번호판 (-Z 방향을 바라볼 때 +X가 왼쪽!)
    {
      uLeft: fPlateW * 0.5,
      uRight: -fPlateW * 0.5,
      yBot: fPlateY - fPlateH * 0.5,
      yTop: fPlateY + fPlateH * 0.5,
      evalSurf: evalFront,
      offset: 0.0046,
      uvU0: 0,
      uvU1: 1,
      uvV0: vPlateBot,
      uvV1: 1,
      sSegs: 6,
      tSegs: 2,
    },
    // 뒤 번호판 (+Z 방향을 바라볼 때 -X가 왼쪽!)
    {
      uLeft: -fPlateW * 0.5,
      uRight: fPlateW * 0.5,
      yBot: rPlateY - fPlateH * 0.5,
      yTop: rPlateY + fPlateH * 0.5,
      evalSurf: evalRear,
      offset: 0.0048,
      uvU0: 0,
      uvU1: 1,
      uvV0: vPlateBot,
      uvV1: 1,
      sSegs: 6,
      tSegs: 2,
    },
    // 뒤 왼쪽 'QM5' 은색 레터링 (rear.jpg: 번호판 왼쪽 아래, 테일램프 밑)
    {
      uLeft: -0.158,
      uRight: -0.108,
      yBot: 0.148,
      yTop: 0.167,
      evalSurf: evalRear,
      offset: 0.0042,
      uvU0: 8 / PLATE_CANVAS_W,
      uvU1: 248 / PLATE_CANVAS_W,
      uvV0: 6 / PLATE_CANVAS_H,
      uvV1: 74 / PLATE_CANVAS_H,
      sSegs: 4,
      tSegs: 2,
    },
    // 뒤 오른쪽 'LE' 은색 레터링 (rear.jpg: 번호판 오른쪽 아래)
    {
      uLeft: 0.114,
      uRight: 0.154,
      yBot: 0.148,
      yTop: 0.167,
      evalSurf: evalRear,
      offset: 0.0042,
      uvU0: 268 / PLATE_CANVAS_W,
      uvU1: 500 / PLATE_CANVAS_W,
      uvV0: 6 / PLATE_CANVAS_H,
      uvV1: 74 / PLATE_CANVAS_H,
      sSegs: 4,
      tSegs: 2,
    },
  ]);
  const sharedPlateMaterial = acquireSharedPlateMaterial();
  const platesMesh = new THREE.Mesh(platesGeo, sharedPlateMaterial);
  platesMesh.castShadow = false;
  platesMesh.receiveShadow = true;
  bodyPivot.add(platesMesh);

  // ============================================================================
  // 8) 은색 5스포크(가운데 홈 파인 두 갈래) 17인치 휠 4개 — 타이어 36각 (>=32각)
  // ============================================================================
  const buildWheelGeo = (): THREE.BufferGeometry => {
    const rawW = new THREE.Group();
    const tireM = stdMat(0x1c1f24, { roughness: 0.85, metalness: 0.03 });
    const rimM = silverM;
    const rimBrightM = chromeM;
    // 홈 파인 5스포크가 어두운 휠 내부와 선명히 대비되도록 디스크·홈을 어둡게!
    const grooveDarkM = stdMat(0x4a525e, { roughness: 0.44, metalness: 0.58 });
    const diskM = stdMat(0x2a2f37, { roughness: 0.52, metalness: 0.50 });
    const calM = stdMat(0x3a404a, { roughness: 0.62, metalness: 0.22 });

    const rimR = wheelR * 0.65;
    const tPts: THREE.Vector2[] = [
      new THREE.Vector2(rimR * 0.94, -0.0245),
      new THREE.Vector2(wheelR * 0.89, -0.0268),
      new THREE.Vector2(wheelR, -0.0190),
      new THREE.Vector2(wheelR, 0.0190),
      new THREE.Vector2(wheelR * 0.89, 0.0268),
      new THREE.Vector2(rimR * 0.94, 0.0245),
    ];
    const tireGeo = new THREE.LatheGeometry(tPts, 32);
    tireGeo.rotateZ(Math.PI / 2);
    addMesh(rawW, tireGeo, tireM, undefined, undefined, undefined, 1.45);

    const barrel = new THREE.CylinderGeometry(rimR, rimR, 0.044, 16, 1, true);
    barrel.rotateZ(Math.PI / 2);
    addMesh(rawW, barrel, trimBlackM);

    const lipRing = new THREE.TorusGeometry(rimR, 0.0042, 4, 28);
    lipRing.rotateY(Math.PI / 2);
    addMesh(rawW, lipRing, rimBrightM, [0.021, 0, 0], undefined, undefined, 1.35);

    const spokeLen = rimR * 0.80;
    const ribLGeo = makeSplitSpokeRibGeo(0.0074, spokeLen, 0.0046, 0.0042, -0.0038, -0.0046);
    const ribRGeo = makeSplitSpokeRibGeo(0.0074, spokeLen, 0.0046, 0.0042, 0.0038, 0.0046);
    const webGeo = new THREE.BoxGeometry(0.0032, spokeLen * 0.92, 0.0042);

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const sy = Math.cos(a) * (rimR * 0.56);
      const sz = Math.sin(a) * (rimR * 0.56);
      addMesh(rawW, ribLGeo.clone(), rimM, [0.020, sy, sz], [a, 0, 0]);
      addMesh(rawW, ribRGeo.clone(), rimM, [0.020, sy, sz], [a, 0, 0]);
      addMesh(rawW, webGeo.clone(), grooveDarkM, [0.017, sy, sz], [a, 0, 0]);

      const lug = new THREE.CylinderGeometry(0.0019, 0.0019, 0.0044, 5);
      lug.rotateZ(Math.PI / 2);
      addMesh(
        rawW,
        lug,
        trimBlackM,
        [0.0228, Math.cos(a + 0.314) * (rimR * 0.21), Math.sin(a + 0.314) * (rimR * 0.21)],
      );
    }
    ribLGeo.dispose();
    ribRGeo.dispose();
    webGeo.dispose();

    const hub = new THREE.CylinderGeometry(rimR * 0.25, rimR * 0.29, 0.044, 12);
    hub.rotateZ(Math.PI / 2);
    addMesh(rawW, hub, rimM, undefined, undefined, undefined, 1.2);
    const cap = new THREE.CylinderGeometry(rimR * 0.145, rimR * 0.145, 0.0465, 10);
    cap.rotateZ(Math.PI / 2);
    addMesh(rawW, cap, trimBlackM);
    const capDot = new THREE.CylinderGeometry(rimR * 0.080, rimR * 0.080, 0.048, 8);
    capDot.rotateZ(Math.PI / 2);
    addMesh(rawW, capDot, rimBrightM);

    const disc = new THREE.CylinderGeometry(rimR * 0.72, rimR * 0.72, 0.006, 10);
    disc.rotateZ(Math.PI / 2);
    addMesh(rawW, disc, diskM, [0.002, 0, 0]);
    addMesh(rawW, new THREE.BoxGeometry(0.012, 0.021, 0.013), calM, [0.006, rimR * 0.44, -0.013]);

    const b = bakeRawToGeos(rawW, {
      normalizeSize: undefined,
      alignBottomY: false,
      centerXZ: false,
      aoHeight: 0,
      aoStrength: 0,
      defaultCrease: 0.95,
    });
    return b.solid!;
  };

  const sharedWheelGeo = buildWheelGeo();
  const wheelMat = createBakedMaterial({ glass: false });
  const spinWheels: THREE.Group[] = [];
  const frontSteers: THREE.Group[] = [];

  for (const [sx, wz, isFront] of [
    [-1, wheelZFront, true],
    [1, wheelZFront, true],
    [-1, wheelZRear, false],
    [1, wheelZRear, false],
  ] as const) {
    const steerG = new THREE.Group();
    steerG.position.set(sx * wheelX, wheelR, wz);
    const spinG = new THREE.Group();
    const wm = new THREE.Mesh(sharedWheelGeo, wheelMat);
    wm.castShadow = true;
    wm.receiveShadow = true;
    if (sx < 0) wm.rotation.y = Math.PI;
    spinG.add(wm);
    steerG.add(spinG);
    root.add(steerG);
    spinWheels.push(spinG);
    if (isFront) frontSteers.push(steerG);
  }

  // 정지 상태 정밀 정규화 (크기 1.0, 바닥 y=0.0, XZ 중심 0.0)
  root.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(root);
  const fullSz = new THREE.Vector3();
  const fullCen = new THREE.Vector3();
  fullBox.getSize(fullSz);
  fullBox.getCenter(fullCen);
  const sFit = 1.0 / Math.max(fullSz.x, fullSz.y, fullSz.z);
  root.scale.setScalar(sFit);
  root.position.set(-fullCen.x * sFit, -fullBox.min.y * sFit, -fullCen.z * sFit);

  // StoryMap3D의 이삿날 지붕 상자·얼굴 배지가 뉴 QM5 루프랙 높이에 딱 맞게 얹히도록 기준 높이 기록
  root.userData.roofCargoY = (0.390 - fullBox.min.y) * sFit;
  root.userData.roofTopY = (0.394 - fullBox.min.y) * sFit;

  let wheelAngle = 0;
  let lastT = 0;
  let disposed = false;

  return {
    group: root,
    update(tSec: number, speed01: number, bank: number) {
      const dt = Math.max(0, Math.min(0.1, tSec - lastT));
      lastT = tSec;
      wheelAngle -= dt * (2.5 + speed01 * 18);
      for (const w of spinWheels) w.rotation.x = wheelAngle;

      const steer = Math.max(-0.42, Math.min(0.42, -bank * 0.45));
      for (const st of frontSteers) st.rotation.y = steer;

      const bob = Math.sin(tSec * (6.5 + speed01 * 7)) * 0.008 * (0.25 + speed01);
      bodyPivot.position.y = bob;
      bodyPivot.rotation.z = Math.max(-0.20, Math.min(0.20, bank * 0.22));
      bodyPivot.rotation.x = Math.cos(tSec * 5.2) * 0.011 * speed01;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      bodyInst.dispose();
      bakedBody.solid?.dispose();
      bakedBody.glass?.dispose();
      platesGeo.dispose();
      releaseSharedPlateMaterial();
      sharedWheelGeo.dispose();
      wheelMat.dispose();
    },
  };
}

// ============================================================================
// 3. 기차 (유선형 고속열차 5량 — 곡선 꺾임용 userData.cars 배열, ~11,500 tris)
// ============================================================================

function createTrain(): VehicleModel {
  const root = new THREE.Group();
  const cars: THREE.Group[] = [];
  const carBodys: THREE.Group[] = [];
  const disposers: Array<() => void> = [];

  const CAR_LEN = 0.194;
  const CAR_SPACING = 0.200;
  const HALF_W = 0.044;
  const ROOF_Y = 0.106;
  const FLOOR_Y = 0.022;

  const whiteM = stdMat(0xf7f6f2, { roughness: 0.32, metalness: 0.08 });
  const redM = stdMat(0xd63432, { roughness: 0.32, metalness: 0.14 });
  const darkRedM = stdMat(0x9e2224, { roughness: 0.4, metalness: 0.12 });
  const skirtM = stdMat(0x4b535d, { roughness: 0.56, metalness: 0.24 });
  const glassM = stdMat(0x162b40, { roughness: 0.07, metalness: 0.26 });
  const steelM = PAL.steelLight();
  const bogieM = PAL.steelDark();
  const headLightM = stdMat(0xfff7dc, { roughness: 0.14, metalness: 0.1, emissive: 0xffe49e, emissiveIntensity: 1.0 });
  const tailLightM = stdMat(0xff2a2a, { roughness: 0.18, metalness: 0.1, emissive: 0xe61e1e, emissiveIntensity: 0.95 });

  // 고속열차 매끈한 단면 링 (20 정점으로 곡면 하이라이트 대폭 개선 -> 5량 합 ~10,800 tris!)
  const trainSection = (z: number, wScale: number, hScale: number, noseDrop = 0): THREE.Vector3[] => {
    const hw = HALF_W * wScale;
    const h = (ROOF_Y - FLOOR_Y) * hScale;
    const y0 = FLOOR_Y + noseDrop;
    const profile: [number, number][] = [
      [-0.78, 0.0], [-0.92, 0.08], [-0.99, 0.24], [-1.00, 0.46],
      [-0.99, 0.66], [-0.92, 0.82], [-0.76, 0.93], [-0.52, 0.985],
      [-0.20, 1.00], [0.20, 1.00], [0.52, 0.985], [0.76, 0.93],
      [0.92, 0.82], [0.99, 0.66], [1.00, 0.46], [0.99, 0.24],
      [0.92, 0.08], [0.78, 0.0], [0.38, -0.04], [-0.38, -0.04],
    ];
    return profile.map(([px, py]) => new THREE.Vector3(px * hw, y0 + py * h, z));
  };

  const addBogie = (parent: THREE.Group, zPos: number) => {
    addMesh(parent, makeBeveledBox(0.068, 0.015, 0.044, 0.003), bogieM, [0, 0.015, zPos]);
    for (const sx of [-1, 1]) {
      addMesh(parent, new THREE.CylinderGeometry(0.0055, 0.0055, 0.014, 8), redM, [sx * 0.036, 0.016, zPos]);
    }
    for (const dz of [-0.015, 0.015]) {
      const axle = new THREE.CylinderGeometry(0.0038, 0.0038, 0.072, 8);
      axle.rotateZ(Math.PI / 2);
      addMesh(parent, axle, steelM, [0, 0.011, zPos + dz]);
      for (const sx of [-1, 1]) {
        const wh = new THREE.CylinderGeometry(0.0115, 0.0115, 0.0085, 14);
        wh.rotateZ(Math.PI / 2);
        addMesh(parent, wh, bogieM, [sx * 0.032, 0.0115, zPos + dz]);
        const hub = new THREE.CylinderGeometry(0.0055, 0.0055, 0.010, 10);
        hub.rotateZ(Math.PI / 2);
        addMesh(parent, hub, steelM, [sx * 0.032, 0.0115, zPos + dz]);
      }
    }
  };

  const addPantograph = (parent: THREE.Group, zPos: number) => {
    addMesh(parent, makeBeveledBox(0.044, 0.008, 0.038, 0.002), skirtM, [0, ROOF_Y + 0.003, zPos]);
    for (const [ix, iz] of [[-0.015, -0.011], [0.015, -0.011], [0, 0.013]]) {
      addMesh(parent, new THREE.CylinderGeometry(0.0035, 0.0045, 0.008, 8), darkRedM, [ix, ROOF_Y + 0.009, zPos + iz]);
    }
    addStrut(parent, new THREE.Vector3(0, ROOF_Y + 0.011, zPos + 0.010), new THREE.Vector3(0, ROOF_Y + 0.026, zPos - 0.014), 0.0024, redM, 0.0024, 6);
    addStrut(parent, new THREE.Vector3(0, ROOF_Y + 0.026, zPos - 0.014), new THREE.Vector3(0, ROOF_Y + 0.038, zPos + 0.006), 0.002, steelM, 0.002, 6);
    addMesh(parent, makeBeveledBox(0.058, 0.0035, 0.008, 0.001), steelM, [0, ROOF_Y + 0.039, zPos + 0.006]);
    addMesh(parent, makeBeveledBox(0.050, 0.0025, 0.004, 0.0008), bogieM, [0, ROOF_Y + 0.041, zPos + 0.006]);
  };

  for (let idx = 0; idx < 5; idx++) {
    const carGroup = new THREE.Group();
    carGroup.name = `train_car_${idx}`;
    carGroup.position.set(0, 0, (idx - 2) * CAR_SPACING);

    const carPivot = new THREE.Group();
    carGroup.add(carPivot);

    const rawCar = new THREE.Group();
    const isLead = idx === 0;
    const isTail = idx === 4;
    const hl = CAR_LEN * 0.5;

    if (isLead || isTail) {
      const dir = isLead ? 1 : -1;
      // 더 길고 매끈한 KTX-청룡 / 신칸센 유선형 노즈 로프트
      const rings: THREE.Vector3[][] = [
        trainSection(-hl * 1.05 * dir, 0.16, 0.18, 0.007),
        trainSection(-hl * 0.96 * dir, 0.44, 0.34, 0.005),
        trainSection(-hl * 0.80 * dir, 0.72, 0.54, 0.002),
        trainSection(-hl * 0.58 * dir, 0.92, 0.78, 0.0),
        trainSection(-hl * 0.36 * dir, 1.00, 0.96, 0.0),
        trainSection(-hl * 0.16 * dir, 1.00, 1.00, 0.0),
        trainSection(hl * 0.36 * dir, 1.00, 1.00, 0.0),
        trainSection(hl * 0.96 * dir, 0.98, 0.99, 0.0),
      ];
      if (isTail) rings.reverse();
      addMesh(rawCar, makeLoftGeo(rings, true), whiteM, undefined, undefined, undefined, 1.15);

      // 빨강 유선형 치트라인 + 상단 라인
      for (const sx of [-1, 1]) {
        const sPts: THREE.Vector3[] = [
          new THREE.Vector3(sx * HALF_W * 0.42, FLOOR_Y + 0.018, -hl * 0.96 * dir),
          new THREE.Vector3(sx * HALF_W * 0.84, FLOOR_Y + 0.025, -hl * 0.64 * dir),
          new THREE.Vector3(sx * HALF_W * 1.01, FLOOR_Y + 0.030, -hl * 0.28 * dir),
          new THREE.Vector3(sx * HALF_W * 1.01, FLOOR_Y + 0.030, hl * 0.95 * dir),
        ];
        addMesh(rawCar, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sPts), 12, 0.0056, 5, false), redM);
        addMesh(rawCar, new THREE.BoxGeometry(0.004, 0.007, CAR_LEN * 0.66), redM, [sx * (HALF_W * 0.92), ROOF_Y - 0.011, hl * 0.28 * dir]);
      }

      // 유선형 곡면 운전석 캐노피 바이저 + 전조등/후미등
      addMesh(rawCar, new THREE.SphereGeometry(HALF_W * 0.86, 14, 10), glassM, [0, FLOOR_Y + 0.056, -hl * 0.56 * dir], [dir * 0.45, 0, 0], [0.95, 0.55, 1.15], 1.2);
      addMesh(rawCar, new THREE.BoxGeometry(HALF_W * 1.05, 0.013, 0.034), redM, [0, FLOOR_Y + 0.020, -hl * 0.88 * dir], [dir * 0.24, 0, 0]);
      for (const sx of [-1, 1]) {
        addMesh(
          rawCar,
          new THREE.BoxGeometry(0.016, 0.008, 0.015),
          isLead ? headLightM : tailLightM,
          [sx * 0.024, FLOOR_Y + 0.030, -hl * 0.82 * dir],
          [dir * 0.25, -sx * dir * 0.34, 0],
        );
      }

      // 측면 입체 창문 프레임 + 4개 유리창 + 승강문
      for (const sx of [-1, 1]) {
        addMesh(rawCar, makeBeveledBox(0.0035, 0.023, CAR_LEN * 0.54, 0.001), bogieM, [sx * (HALF_W + 0.0005), FLOOR_Y + 0.056, hl * 0.34 * dir]);
        for (let w = 0; w < 4; w++) {
          const wz = (0.016 + w * 0.022) * dir;
          addMesh(rawCar, makeBeveledBox(0.005, 0.018, 0.017, 0.0015), glassM, [sx * (HALF_W + 0.0012), FLOOR_Y + 0.056, wz]);
        }
        addMesh(rawCar, makeBeveledBox(0.004, 0.062, 0.018, 0.001), steelM, [sx * (HALF_W + 0.0005), FLOOR_Y + 0.042, -0.014 * dir]);
      }

      addMesh(rawCar, makeBeveledBox(0.044, 0.011, 0.072, 0.003), redM, [0, ROOF_Y + 0.003, hl * 0.36 * dir]);
      addMesh(rawCar, makeBeveledBox(HALF_W * 1.82, 0.014, CAR_LEN * 0.72, 0.003), skirtM, [0, FLOOR_Y - 0.002, hl * 0.14 * dir]);
    } else {
      const rings: THREE.Vector3[][] = [
        trainSection(-hl, 0.98, 0.99),
        trainSection(-hl * 0.85, 1.0, 1.0),
        trainSection(0, 1.0, 1.0),
        trainSection(hl * 0.85, 1.0, 1.0),
        trainSection(hl, 0.98, 0.99),
      ];
      addMesh(rawCar, makeLoftGeo(rings, true), whiteM, undefined, undefined, undefined, 1.1);

      for (const sx of [-1, 1]) {
        addMesh(rawCar, makeBeveledBox(0.004, 0.011, CAR_LEN * 0.98, 0.001), redM, [sx * (HALF_W + 0.0006), FLOOR_Y + 0.030, 0]);
        addMesh(rawCar, makeBeveledBox(0.004, 0.007, CAR_LEN * 0.98, 0.001), redM, [sx * (HALF_W * 0.92), ROOF_Y - 0.011, 0]);
        addMesh(rawCar, makeBeveledBox(0.0035, 0.023, CAR_LEN * 0.78, 0.001), bogieM, [sx * (HALF_W + 0.0005), FLOOR_Y + 0.056, 0]);
        for (let w = -3; w <= 3; w++) {
          addMesh(rawCar, makeBeveledBox(0.005, 0.018, 0.0165, 0.0015), glassM, [sx * (HALF_W + 0.0012), FLOOR_Y + 0.056, w * 0.021]);
        }
        for (const dz of [-hl * 0.86, hl * 0.86]) {
          addMesh(rawCar, makeBeveledBox(0.004, 0.062, 0.017, 0.001), steelM, [sx * (HALF_W + 0.0005), FLOOR_Y + 0.042, dz]);
          addMesh(rawCar, makeBeveledBox(0.005, 0.020, 0.008, 0.001), glassM, [sx * (HALF_W + 0.0012), FLOOR_Y + 0.054, dz]);
        }
      }

      addMesh(rawCar, makeBeveledBox(0.046, 0.011, 0.088, 0.003), redM, [0, ROOF_Y + 0.003, 0]);
      addMesh(rawCar, new THREE.CylinderGeometry(0.0022, 0.0022, CAR_LEN * 0.94, 6), steelM, [0.024, ROOF_Y + 0.004, 0], [Math.PI / 2, 0, 0]);
      if (idx === 1 || idx === 3) {
        addPantograph(rawCar, idx === 1 ? -0.058 : 0.058);
      }
      addMesh(rawCar, makeBeveledBox(HALF_W * 1.84, 0.014, CAR_LEN * 0.92, 0.003), skirtM, [0, FLOOR_Y - 0.002, 0]);
    }

    addBogie(rawCar, -0.056);
    addBogie(rawCar, 0.056);

    // 아코디언 연결 통로 (앞·뒤 양끝에 부착해 곡선에서도 자연스럽게 연결!)
    if (idx < 4) {
      for (let k = 0; k < 2; k++) {
        addMesh(rawCar, makeBeveledBox(0.072, 0.072, 0.0042, 0.001), bogieM, [0, FLOOR_Y + 0.040, hl + 0.002 + k * 0.0036]);
      }
    }
    if (idx > 0) {
      addMesh(rawCar, makeBeveledBox(0.070, 0.070, 0.004, 0.001), bogieM, [0, FLOOR_Y + 0.040, -hl - 0.002]);
    }

    const bakedCar = bakeRawToGeos(rawCar, {
      normalizeSize: undefined,
      alignBottomY: false,
      centerXZ: false,
      aoHeight: 0.03,
      aoStrength: 0.22,
      defaultCrease: 0.85,
    });
    const inst = instantiateBaked(bakedCar);
    carPivot.add(inst.group);
    disposers.push(() => {
      inst.dispose();
      bakedCar.solid?.dispose();
      bakedCar.glass?.dispose();
    });

    root.add(carGroup);
    cars.push(carGroup);
    carBodys.push(carPivot);
  }

  root.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(root);
  const fullSz = new THREE.Vector3();
  fullBox.getSize(fullSz);
  const sFit = 1.0 / Math.max(fullSz.x, fullSz.y, fullSz.z);
  const yShift = -fullBox.min.y;
  for (const c of cars) {
    c.scale.setScalar(sFit);
    c.position.multiplyScalar(sFit);
    c.position.y += yShift * sFit;
  }

  root.userData.cars = cars;
  root.userData.carSpacing = CAR_SPACING * sFit;
  root.userData.carLength = CAR_LEN * sFit;

  return {
    group: root,
    update(tSec: number, speed01: number, bank: number) {
      const tilt = Math.max(-0.22, Math.min(0.22, -bank * 0.2));
      for (let i = 0; i < carBodys.length; i++) {
        const phase = tSec * (8 + speed01 * 12) - i * 0.65;
        carBodys[i].position.y = Math.sin(phase) * 0.0018 * (0.2 + speed01);
        carBodys[i].rotation.z = tilt;
      }
    },
    dispose() {
      for (const d of disposers) d();
    },
  };
}

// ============================================================================
// 4. 배 (쾌속 여객선 — 2층 선실, 창, 난간, 펄럭이는 깃발, ~10,400 tris)
// ============================================================================

function createShip(): VehicleModel {
  const root = new THREE.Group();
  const hullPivot = new THREE.Group();
  root.add(hullPivot);

  const rawStatic = new THREE.Group();

  const whiteM = stdMat(0xf8f7f3, { roughness: 0.34, metalness: 0.06 });
  const hullNavyM = stdMat(0x1f3d5e, { roughness: 0.38, metalness: 0.14 });
  const hullRedM = stdMat(0xc44836, { roughness: 0.46, metalness: 0.08 });
  const orangeM = PAL.peanutOrange();
  const teakM = stdMat(0xb88958, { roughness: 0.72, metalness: 0.0 });
  const glassM = stdMat(0x16344d, { roughness: 0.07, metalness: 0.26 });
  const steelM = PAL.steelLight();
  const chromeM = PAL.chrome();
  const darkM = PAL.steelDark();

  const hullStations: Array<[number, number, number, number, number]> = [
    [-0.500, 0.004, 0.055, 0.095, 0.142],
    [-0.465, 0.036, 0.025, 0.072, 0.136],
    [-0.405, 0.078, 0.008, 0.058, 0.128],
    [-0.315, 0.118, 0.002, 0.050, 0.120],
    [-0.190, 0.144, 0.000, 0.046, 0.114],
    [-0.040, 0.152, 0.000, 0.046, 0.110],
    [0.140, 0.152, 0.002, 0.048, 0.108],
    [0.320, 0.146, 0.006, 0.050, 0.106],
    [0.440, 0.134, 0.012, 0.054, 0.105],
    [0.496, 0.122, 0.018, 0.058, 0.104],
  ];

  const buildHullLayer = (
    yLowFn: (st: [number, number, number, number, number]) => number,
    yHighFn: (st: [number, number, number, number, number]) => number,
    wMultLow: number,
    wMultHigh: number,
  ): THREE.BufferGeometry => {
    const rings: THREE.Vector3[][] = [];
    for (const st of hullStations) {
      const [z, hw] = st;
      const yL = yLowFn(st);
      const yH = yHighFn(st);
      const wL = hw * wMultLow;
      const wH = hw * wMultHigh;
      const ym = (yL + yH) * 0.5;
      const wm = (wL + wH) * 0.52;
      rings.push([
        new THREE.Vector3(0, yL, z),
        new THREE.Vector3(wL * 0.55, yL + (ym - yL) * 0.25, z),
        new THREE.Vector3(wm, ym, z),
        new THREE.Vector3(wH, yH, z),
        new THREE.Vector3(wH * 0.55, yH + 0.003, z),
        new THREE.Vector3(0, yH + 0.004, z),
        new THREE.Vector3(-wH * 0.55, yH + 0.003, z),
        new THREE.Vector3(-wH, yH, z),
        new THREE.Vector3(-wm, ym, z),
        new THREE.Vector3(-wL * 0.55, yL + (ym - yL) * 0.25, z),
      ]);
    }
    return makeLoftGeo(rings, true);
  };

  addMesh(rawStatic, buildHullLayer((s) => s[2], (s) => s[3], 0.55, 0.90), hullRedM, undefined, undefined, undefined, 1.1);
  addMesh(rawStatic, buildHullLayer((s) => s[3] - 0.004, (s) => s[3] + 0.018, 0.89, 0.96), hullNavyM, undefined, undefined, undefined, 1.1);
  addMesh(rawStatic, buildHullLayer((s) => s[3] + 0.015, (s) => s[4], 0.95, 1.02), whiteM, undefined, undefined, undefined, 1.1);

  for (const sx of [-1, 1]) {
    const stPts = hullStations.map((s) => new THREE.Vector3(sx * (s[1] * 1.02 + 0.002), s[4] - 0.014, s[0]));
    addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stPts), 24, 0.0068, 6, false), orangeM);
  }

  // 티크 갑판 + 선수 닻·체인 + 양현 크롬 닻 포켓 + 볼라드 + 선미 워터제트 + 브리지 차양 바이저
  addMesh(rawStatic, makeRoundedBox(0.245, 0.008, 0.82, 0.075, 0.002, 8), teakM, [0, 0.112, 0.04]);
  addMesh(rawStatic, new THREE.CylinderGeometry(0.016, 0.020, 0.022, 12), darkM, [0, 0.132, -0.355]);
  addMesh(rawStatic, makeBeveledBox(0.145, 0.008, 0.032, 0.002), whiteM, [0, 0.276, -0.148], [0.14, 0, 0]);
  for (const sx of [-1, 1]) {
    addMesh(rawStatic, new THREE.CylinderGeometry(0.007, 0.008, 0.018, 8), chromeM, [sx * 0.068, 0.132, -0.315]);
    addMesh(rawStatic, new THREE.CylinderGeometry(0.007, 0.008, 0.018, 8), chromeM, [sx * 0.105, 0.118, 0.445]);
    addMesh(rawStatic, makeBeveledBox(0.008, 0.018, 0.022, 0.002), chromeM, [sx * 0.072, 0.095, -0.412], [0, sx * 0.42, 0]);
    const jet = new THREE.CylinderGeometry(0.018, 0.022, 0.036, 12);
    jet.rotateX(Math.PI / 2);
    addMesh(rawStatic, jet, darkM, [sx * 0.056, 0.038, 0.502]);
  }

  // 1층 메인 여객 선실 (모서리 모따기 8각 단면으로 더욱 유선형!)
  const makeCabinSection = (zBot: number, zTop: number, hwBot: number, hwTop: number, y0: number, y1: number): THREE.Vector3[] => [
    new THREE.Vector3(-hwBot, y0, zBot),
    new THREE.Vector3(hwBot, y0, zBot),
    new THREE.Vector3(hwBot * 0.98, y0 + (y1 - y0) * 0.25, zBot * 0.98 + zTop * 0.02),
    new THREE.Vector3(hwTop, y1, zTop),
    new THREE.Vector3(hwTop * 0.72, y1 + 0.005, zTop),
    new THREE.Vector3(-hwTop * 0.72, y1 + 0.005, zTop),
    new THREE.Vector3(-hwTop, y1, zTop),
    new THREE.Vector3(-hwBot * 0.98, y0 + (y1 - y0) * 0.25, zBot * 0.98 + zTop * 0.02),
  ];
  const d1Rings: THREE.Vector3[][] = [
    makeCabinSection(-0.265, -0.220, 0.088, 0.078, 0.112, 0.194),
    makeCabinSection(-0.145, -0.135, 0.122, 0.114, 0.112, 0.196),
    makeCabinSection(0.180, 0.180, 0.124, 0.116, 0.110, 0.196),
    makeCabinSection(0.365, 0.345, 0.118, 0.110, 0.108, 0.194),
  ];
  addMesh(rawStatic, makeLoftGeo(d1Rings, true), whiteM, undefined, undefined, undefined, 0.6);

  addMesh(rawStatic, makeRoundedBox(0.254, 0.014, 0.61, 0.048, 0.004, 8), whiteM, [0, 0.198, 0.075]);
  addMesh(rawStatic, makeRoundedBox(0.228, 0.006, 0.56, 0.042, 0.002, 6), teakM, [0, 0.205, 0.095]);

  addMesh(rawStatic, makeRoundedBox(0.148, 0.042, 0.014, 0.008, 0.002, 5), glassM, [0, 0.156, -0.244], [-0.48, 0, 0]);
  for (const sx of [-1, 1]) {
    addMesh(rawStatic, makeRoundedBox(0.010, 0.042, 0.455, 0.008, 0.002, 5), glassM, [sx * 0.120, 0.155, 0.085], [0, 0, sx * 0.08]);
    for (let i = 0; i < 6; i++) {
      const wz = -0.11 + i * 0.082;
      addMesh(rawStatic, makeBeveledBox(0.013, 0.048, 0.012, 0.002), whiteM, [sx * 0.121, 0.155, wz], [0.22, 0, sx * 0.08]);
    }
    for (const lz of [-0.04, 0.28]) {
      const ring = new THREE.TorusGeometry(0.012, 0.0038, 8, 16);
      ring.rotateY(Math.PI / 2);
      addMesh(rawStatic, ring, orangeM, [sx * 0.128, 0.132, lz]);
    }
  }

  // 2층 선실 + 전방 브리지 + 후방 선데크 의자
  const d2Rings: THREE.Vector3[][] = [
    makeCabinSection(-0.175, -0.125, 0.076, 0.068, 0.204, 0.278),
    makeCabinSection(-0.050, -0.045, 0.096, 0.088, 0.204, 0.282),
    makeCabinSection(0.185, 0.165, 0.096, 0.086, 0.204, 0.278),
  ];
  addMesh(rawStatic, makeLoftGeo(d2Rings, true), whiteM, undefined, undefined, undefined, 0.6);

  addMesh(rawStatic, makeRoundedBox(0.194, 0.012, 0.345, 0.036, 0.004, 8), whiteM, [0, 0.282, 0.025]);
  for (const sx of [-1, 1]) {
    addMesh(rawStatic, makeBeveledBox(0.010, 0.014, 0.31, 0.002), orangeM, [sx * 0.092, 0.284, 0.035]);
    addMesh(rawStatic, makeRoundedBox(0.010, 0.038, 0.265, 0.006, 0.002, 5), glassM, [sx * 0.092, 0.244, 0.035], [0, 0, sx * 0.10]);
    for (let i = 0; i < 4; i++) {
      addMesh(rawStatic, makeBeveledBox(0.013, 0.042, 0.010, 0.002), whiteM, [sx * 0.093, 0.244, -0.065 + i * 0.068], [0.22, 0, sx * 0.10]);
    }
    addMesh(rawStatic, makeBeveledBox(0.034, 0.014, 0.026, 0.003), whiteM, [sx * 0.102, 0.250, -0.105]);
    addMesh(rawStatic, new THREE.SphereGeometry(0.007, 10, 8), stdMat(sx < 0 ? 0xff2c2c : 0x2ae056, { roughness: 0.2, emissive: sx < 0 ? 0xff2020 : 0x1fd048, emissiveIntensity: 1.0 }), [sx * 0.118, 0.258, -0.105]);
  }
  addMesh(rawStatic, makeRoundedBox(0.132, 0.040, 0.014, 0.008, 0.002, 5), glassM, [0, 0.245, -0.152], [-0.54, 0, 0]);
  for (const bx of [-0.036, 0.036]) {
    addMesh(rawStatic, makeBeveledBox(0.007, 0.044, 0.016, 0.001), whiteM, [bx, 0.245, -0.152], [-0.54, 0, 0]);
  }

  for (const bz of [0.225, 0.275, 0.325]) {
    for (const sx of [-1, 1]) {
      addMesh(rawStatic, makeBeveledBox(0.064, 0.016, 0.022, 0.003), orangeM, [sx * 0.054, 0.218, bz]);
      addMesh(rawStatic, makeBeveledBox(0.064, 0.018, 0.006, 0.002), whiteM, [sx * 0.054, 0.230, bz + 0.010]);
    }
  }
  for (const sx of [-1, 1]) {
    const raft = new THREE.CylinderGeometry(0.012, 0.012, 0.034, 12);
    raft.rotateX(Math.PI / 2);
    addMesh(rawStatic, raft, whiteM, [sx * 0.072, 0.296, 0.115]);
  }

  // 레이더 아치 + 마스트 + 위성 레이돔 + 쌍연돌
  const archPts = [
    new THREE.Vector3(-0.084, 0.282, 0.06),
    new THREE.Vector3(-0.062, 0.355, 0.105),
    new THREE.Vector3(0, 0.372, 0.118),
    new THREE.Vector3(0.062, 0.355, 0.105),
    new THREE.Vector3(0.084, 0.282, 0.06),
  ];
  addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 20, 0.012, 8, false), whiteM);
  addStrut(rawStatic, new THREE.Vector3(0, 0.370, 0.115), new THREE.Vector3(0, 0.448, 0.132), 0.0045, steelM, 0.007, 8);
  addMesh(rawStatic, makeBeveledBox(0.068, 0.007, 0.011, 0.002), whiteM, [0, 0.415, 0.120]);
  addMesh(rawStatic, new THREE.SphereGeometry(0.018, 12, 10), whiteM, [0, 0.386, 0.118]);
  for (const sx of [-1, 1]) {
    addMesh(rawStatic, new THREE.SphereGeometry(0.011, 10, 8), whiteM, [sx * 0.044, 0.368, 0.106]);
    addMesh(rawStatic, makeBeveledBox(0.022, 0.046, 0.036, 0.005), hullNavyM, [sx * 0.056, 0.305, 0.145], [0.24, 0, 0]);
    addMesh(rawStatic, makeBeveledBox(0.024, 0.010, 0.038, 0.002), orangeM, [sx * 0.056, 0.324, 0.150], [0.24, 0, 0]);
  }

  // 난간 체인
  const addRailChain = (pts: THREE.Vector3[], h: number) => {
    const topPts = pts.map((p) => new THREE.Vector3(p.x, p.y + h, p.z));
    const midPts = pts.map((p) => new THREE.Vector3(p.x, p.y + h * 0.52, p.z));
    addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topPts), Math.max(8, pts.length * 4), 0.0028, 5, false), chromeM);
    addMesh(rawStatic, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(midPts), Math.max(8, pts.length * 4), 0.0018, 4, false), steelM);
    for (const p of pts) {
      addStrut(rawStatic, p, new THREE.Vector3(p.x, p.y + h, p.z), 0.0020, steelM, 0.0020, 5);
    }
  };
  addRailChain(
    [
      new THREE.Vector3(-0.138, 0.114, -0.21),
      new THREE.Vector3(-0.116, 0.120, -0.31),
      new THREE.Vector3(-0.072, 0.128, -0.405),
      new THREE.Vector3(0.0, 0.140, -0.488),
      new THREE.Vector3(0.072, 0.128, -0.405),
      new THREE.Vector3(0.116, 0.120, -0.31),
      new THREE.Vector3(0.138, 0.114, -0.21),
    ],
    0.026,
  );
  addRailChain(
    [
      new THREE.Vector3(-0.118, 0.205, 0.14),
      new THREE.Vector3(-0.118, 0.205, 0.25),
      new THREE.Vector3(-0.114, 0.205, 0.365),
      new THREE.Vector3(0.0, 0.205, 0.372),
      new THREE.Vector3(0.114, 0.205, 0.365),
      new THREE.Vector3(0.118, 0.205, 0.25),
      new THREE.Vector3(0.118, 0.205, 0.14),
    ],
    0.026,
  );
  for (const sx of [-1, 1]) {
    addRailChain(
      [
        new THREE.Vector3(sx * 0.144, 0.110, 0.10),
        new THREE.Vector3(sx * 0.140, 0.107, 0.28),
        new THREE.Vector3(sx * 0.126, 0.105, 0.465),
      ],
      0.025,
    );
  }
  addStrut(rawStatic, new THREE.Vector3(0, 0.205, 0.370), new THREE.Vector3(0, 0.340, 0.405), 0.0032, chromeM, 0.0042, 8);

  rawStatic.updateMatrixWorld(true);
  const sBox = new THREE.Box3();
  const sv = new THREE.Vector3();
  rawStatic.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry) return;
    const p = o.geometry.getAttribute('position');
    if (!p) return;
    for (let i = 0; i < p.count; i++) {
      sv.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      sBox.expandByPoint(sv);
    }
  });
  const sSz = new THREE.Vector3();
  const sCen = new THREE.Vector3();
  sBox.getSize(sSz);
  sBox.getCenter(sCen);
  const normScale = 1.0 / Math.max(sSz.x, sSz.y, sSz.z);
  const toNorm = (x: number, y: number, z: number): [number, number, number] => [
    (x - sCen.x) * normScale,
    (y - sBox.min.y) * normScale,
    (z - sCen.z) * normScale,
  ];

  const bakedShip = bakeRawToGeos(rawStatic, {
    normalizeSize: 1.0,
    alignBottomY: true,
    centerXZ: true,
    aoHeight: 0.16,
    aoStrength: 0.22,
    defaultCrease: 0.72,
  });
  const shipInst = instantiateBaked(bakedShip);
  hullPivot.add(shipInst.group);

  // 펄럭이는 깃발 (선미 깃대에서 뒤쪽 +Z로 펄럭이되 전체 길이 1.0 넘지 않도록 조정)
  const flagSegsX = 12;
  const flagSegsY = 4;
  const flagLen = 0.095 * normScale;
  const flagH = 0.052 * normScale;
  const flagGeo = new THREE.PlaneGeometry(flagLen, flagH, flagSegsX, flagSegsY);
  flagGeo.translate(flagLen * 0.5, 0, 0);
  flagGeo.rotateY(-Math.PI / 2);
  const fPos = flagGeo.getAttribute('position') as THREE.BufferAttribute;
  const fBasePos = new Float32Array(fPos.array.length);
  const fCol = new Float32Array(fPos.count * 3);
  const fC1 = new THREE.Color(0xe8743b);
  const fC2 = new THREE.Color(0xfdf8f0);
  for (let i = 0; i < fPos.count; i++) {
    const z = fPos.getZ(i);
    const y = fPos.getY(i);
    const u = z / flagLen;
    fPos.setY(i, y * (1 - 0.22 * u));
    fBasePos[i * 3] = fPos.getX(i);
    fBasePos[i * 3 + 1] = fPos.getY(i);
    fBasePos[i * 3 + 2] = fPos.getZ(i);
    const isStripe = Math.abs(y) < flagH * 0.14;
    const c = isStripe ? fC2 : fC1;
    fCol[i * 3] = c.r;
    fCol[i * 3 + 1] = c.g;
    fCol[i * 3 + 2] = c.b;
  }
  flagGeo.setAttribute('color', new THREE.BufferAttribute(fCol, 3));
  flagGeo.computeVertexNormals();

  const flagMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(...toNorm(0, 0.312, 0.398));
  hullPivot.add(flagMesh);

  return {
    group: root,
    update(tSec: number, speed01: number, bank: number) {
      const wavePitch = Math.sin(tSec * 2.5) * 0.030 + speed01 * 0.048;
      const waveRoll = Math.sin(tSec * 1.9 + 0.8) * 0.044 - Math.max(-0.4, Math.min(0.4, bank)) * 0.24;
      hullPivot.rotation.x = wavePitch;
      hullPivot.rotation.z = waveRoll;
      hullPivot.position.y = Math.sin(tSec * 2.5 - 0.5) * 0.008;

      const pArr = flagGeo.getAttribute('position') as THREE.BufferAttribute;
      const freq = 9 + speed01 * 8;
      for (let i = 0; i < pArr.count; i++) {
        const bx = fBasePos[i * 3];
        const by = fBasePos[i * 3 + 1];
        const bz = fBasePos[i * 3 + 2];
        const u = bz / flagLen;
        const amp = u * u * 0.016 * (0.65 + speed01 * 0.7);
        const wave = Math.sin(u * 6.8 - tSec * freq) * amp;
        pArr.setXYZ(i, bx + wave, by + Math.cos(u * 4.5 - tSec * freq * 0.8) * amp * 0.28, bz);
      }
      pArr.needsUpdate = true;
      flagGeo.computeVertexNormals();
    },
    dispose() {
      shipInst.dispose();
      bakedShip.solid?.dispose();
      bakedShip.glass?.dispose();
      flagGeo.dispose();
      flagMat.dispose();
    },
  };
}

export function createVehicle(kind: VehicleKind): VehicleModel {
  switch (kind) {
    case 'plane':
      return createPlane();
    case 'car':
      return createCar();
    case 'train':
      return createTrain();
    case 'ship':
      return createShip();
  }
}
