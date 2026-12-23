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
// 2. 자동차 (둥글고 귀여운 주황 SUV — 매끈한 A필러, 밝은 헤드라이트, 여행 가방, ~11,500 tris)
// ============================================================================

function createCar(): VehicleModel {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const rawBody = new THREE.Group();

  const bodyOrangeM = stdMat(0xe66e34, { roughness: 0.23, metalness: 0.22 });
  const roofCreamM = stdMat(0xf7efe4, { roughness: 0.34, metalness: 0.08 });
  const claddingM = stdMat(0x323840, { roughness: 0.78, metalness: 0.04 });
  const pianoBlackM = stdMat(0x1f252e, { roughness: 0.16, metalness: 0.18 });
  const glassTintM = stdMat(0x1b364d, { roughness: 0.07, metalness: 0.26 });
  const silverM = PAL.steelLight();
  const chromeM = PAL.chrome();
  const headlightM = stdMat(0xfff9e6, { roughness: 0.12, metalness: 0.1, emissive: 0xffe8a8, emissiveIntensity: 1.0 });
  const taillightM = stdMat(0xe8352e, { roughness: 0.16, metalness: 0.1, emissive: 0xd92620, emissiveIntensity: 0.75 });
  const leatherM = stdMat(0x7c4a26, { roughness: 0.65, metalness: 0.04 });
  const suitcaseCreamM = stdMat(0xf4e7d0, { roughness: 0.44, metalness: 0.05 });
  const suitcaseTealM = stdMat(0x3a8d99, { roughness: 0.42, metalness: 0.08 });
  const brassM = PAL.gold();

  const makeSuperEllipseRing = (
    z: number,
    hw: number,
    yBot: number,
    yTop: number,
    nExp: number,
    segs: number,
    taperTop = 0.92,
  ): THREE.Vector3[] => {
    const ring: THREE.Vector3[] = [];
    const yc = (yBot + yTop) * 0.5;
    const hh = (yTop - yBot) * 0.5;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / nExp);
      const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / nExp);
      const wScale = sy > 0 ? 1 - (1 - taperTop) * sy : 1;
      ring.push(new THREE.Vector3(sx * hw * wScale, yc + sy * hh, z));
    }
    return ring;
  };

  // 1) 하부 차체 로프트 (좀 더 콤팩트하고 통통하게 귀여운 최신 SUV 비례!)
  const lowerRings: THREE.Vector3[][] = [
    makeSuperEllipseRing(-0.480, 0.175, 0.148, 0.248, 2.5, 28, 0.90),
    makeSuperEllipseRing(-0.455, 0.222, 0.125, 0.292, 2.9, 28, 0.93),
    makeSuperEllipseRing(-0.400, 0.244, 0.118, 0.318, 3.2, 28, 0.95),
    makeSuperEllipseRing(-0.310, 0.252, 0.116, 0.330, 3.4, 28, 0.96),
    makeSuperEllipseRing(-0.180, 0.254, 0.115, 0.338, 3.5, 28, 0.96),
    makeSuperEllipseRing(0.020, 0.254, 0.115, 0.340, 3.6, 28, 0.96),
    makeSuperEllipseRing(0.220, 0.254, 0.116, 0.340, 3.6, 28, 0.96),
    makeSuperEllipseRing(0.360, 0.248, 0.120, 0.336, 3.4, 28, 0.95),
    makeSuperEllipseRing(0.445, 0.232, 0.132, 0.326, 3.1, 28, 0.92),
    makeSuperEllipseRing(0.482, 0.195, 0.155, 0.295, 2.7, 28, 0.88),
  ];
  addMesh(rawBody, makeLoftGeo(lowerRings, true), bodyOrangeM, undefined, undefined, undefined, 1.3);

  // 2) 상부 그린하우스 — 유리 랩어라운드를 로프트 본체로 매끈하게 감싸 틈새 제로!
  const glassGreenhouseRings: THREE.Vector3[][] = [
    makeSuperEllipseRing(-0.245, 0.220, 0.320, 0.346, 3.2, 24, 0.94),
    makeSuperEllipseRing(-0.155, 0.214, 0.325, 0.445, 3.3, 24, 0.90),
    makeSuperEllipseRing(-0.080, 0.208, 0.328, 0.506, 3.5, 24, 0.90),
    makeSuperEllipseRing(0.100, 0.208, 0.328, 0.512, 3.6, 24, 0.91),
    makeSuperEllipseRing(0.290, 0.208, 0.328, 0.508, 3.6, 24, 0.91),
    makeSuperEllipseRing(0.405, 0.204, 0.326, 0.492, 3.4, 24, 0.89),
    makeSuperEllipseRing(0.456, 0.192, 0.320, 0.410, 3.0, 24, 0.89),
    makeSuperEllipseRing(0.470, 0.180, 0.315, 0.342, 2.8, 24, 0.92),
  ];
  addMesh(rawBody, makeLoftGeo(glassGreenhouseRings, true), glassTintM, undefined, undefined, undefined, 1.1);

  // 투톤 크림 루프 캡 + 매끈한 A·B·C·D 필러 (윈드실드와 지붕을 빈틈없이 연결!)
  addMesh(rawBody, makeRoundedBox(0.405, 0.036, 0.545, 0.072, 0.008, 6), roofCreamM, [0, 0.508, 0.155], undefined, undefined, 1.2);
  addMesh(rawBody, makeBeveledBox(0.35, 0.016, 0.056, 0.004), roofCreamM, [0, 0.506, 0.435], [-0.14, 0, 0]);
  // 파노라마 선루프 + 샤크핀
  addMesh(rawBody, makeBeveledBox(0.26, 0.008, 0.25, 0.002), glassTintM, [0, 0.525, 0.12]);
  addMesh(rawBody, makeBeveledBox(0.014, 0.026, 0.042, 0.003), bodyOrangeM, [0, 0.532, 0.34], [-0.30, 0, 0]);

  for (const sx of [-1, 1]) {
    // 굵고 매끈한 곡선 A필러(주황 -> 피아노블랙 플로팅 루프 효과)
    addStrut(rawBody, new THREE.Vector3(sx * 0.206, 0.332, -0.232), new THREE.Vector3(sx * 0.188, 0.504, -0.078), 0.018, pianoBlackM, 0.022, 8);
    // B·C·D 필러
    addStrut(rawBody, new THREE.Vector3(sx * 0.208, 0.334, 0.055), new THREE.Vector3(sx * 0.194, 0.504, 0.055), 0.016, pianoBlackM, 0.018, 6);
    addStrut(rawBody, new THREE.Vector3(sx * 0.208, 0.334, 0.265), new THREE.Vector3(sx * 0.194, 0.504, 0.265), 0.018, pianoBlackM, 0.020, 6);
    addStrut(rawBody, new THREE.Vector3(sx * 0.198, 0.334, 0.452), new THREE.Vector3(sx * 0.184, 0.498, 0.402), 0.024, bodyOrangeM, 0.028, 8);
    // 사이드 미러
    addStrut(rawBody, new THREE.Vector3(sx * 0.228, 0.342, -0.140), new THREE.Vector3(sx * 0.278, 0.362, -0.130), 0.009, claddingM, 0.010, 6);
    addMesh(rawBody, new THREE.SphereGeometry(0.029, 12, 8), bodyOrangeM, [sx * 0.286, 0.365, -0.122], undefined, [1.1, 0.74, 0.86], 1.2);
    // 은색 도어 핸들 + 하부 사이드 스커트
    addMesh(rawBody, makeBeveledBox(0.016, 0.014, 0.054, 0.003), silverM, [sx * 0.255, 0.300, -0.01]);
    addMesh(rawBody, makeBeveledBox(0.016, 0.014, 0.054, 0.003), silverM, [sx * 0.255, 0.300, 0.19]);
    addMesh(rawBody, makeBeveledBox(0.024, 0.044, 0.41, 0.005), claddingM, [sx * 0.248, 0.126, 0.01]);
    addMesh(rawBody, new THREE.BoxGeometry(0.028, 0.012, 0.37), silverM, [sx * 0.250, 0.126, 0.01]);
  }
  // 전면 와이퍼 2개 + 매트블랙 카울 벤트 + 루프 앞 4구 원형 캠핑 보조등(가족 로드트립 감성!)
  addMesh(rawBody, makeBeveledBox(0.36, 0.014, 0.045, 0.003), claddingM, [0, 0.336, -0.242]);
  for (const wx of [-0.072, 0.055]) {
    addMesh(rawBody, new THREE.BoxGeometry(0.11, 0.006, 0.008), claddingM, [wx, 0.348, -0.238], [0, 0.16, 0.06]);
  }
  for (const lx of [-0.095, -0.032, 0.032, 0.095]) {
    const pod = new THREE.CylinderGeometry(0.019, 0.019, 0.018, 12);
    pod.rotateX(Math.PI / 2);
    addMesh(rawBody, pod, claddingM, [lx, 0.562, -0.036]);
    const lens = new THREE.CylinderGeometry(0.015, 0.015, 0.008, 12);
    lens.rotateX(Math.PI / 2);
    addMesh(rawBody, lens, headlightM, [lx, 0.562, -0.045]);
  }

  // 3) 휠아치 플레어 + 내부 휠하우스
  const wheelZFront = -0.295;
  const wheelZRear = 0.295;
  const wheelX = 0.228;
  const wheelR = 0.116;

  for (const sx of [-1, 1]) {
    for (const wz of [wheelZFront, wheelZRear]) {
      const arch = new THREE.TorusGeometry(wheelR + 0.023, 0.022, 8, 18, Math.PI * 1.12);
      arch.rotateY(Math.PI / 2);
      arch.rotateX(-0.18);
      addMesh(rawBody, arch, claddingM, [sx * 0.248, wheelR + 0.008, wz], undefined, [0.95, 1, 1], 1.0);
      const well = new THREE.CylinderGeometry(wheelR + 0.014, wheelR + 0.014, 0.08, 14);
      well.rotateZ(Math.PI / 2);
      addMesh(rawBody, well, pianoBlackM, [sx * 0.198, wheelR + 0.005, wz]);
    }
  }

  // 4) 친근하고 귀여운 SUV 전면 표정 (큰 원형 LED 헤드라이트 + 크롬 테두리 + 슬랫 그릴 + 스키드플레이트)
  addMesh(rawBody, makeRoundedBox(0.22, 0.082, 0.026, 0.024, 0.004, 5), pianoBlackM, [0, 0.225, -0.472]);
  for (const gy of [0.204, 0.225, 0.246]) {
    addMesh(rawBody, new THREE.BoxGeometry(0.19, 0.008, 0.012), silverM, [0, gy, -0.484]);
  }
  // 전면 중앙 크롬 땅콩 엠블럼
  addMesh(rawBody, new THREE.SphereGeometry(0.015, 8, 6), chromeM, [0, 0.228, -0.488], undefined, [1.25, 0.72, 0.45]);

  for (const sx of [-1, 1]) {
    const hlRing = new THREE.TorusGeometry(0.044, 0.007, 8, 18);
    addMesh(rawBody, hlRing, chromeM, [sx * 0.168, 0.252, -0.460], [0, sx * 0.22, 0]);
    addMesh(rawBody, new THREE.SphereGeometry(0.040, 12, 10), headlightM, [sx * 0.168, 0.252, -0.458], undefined, [1.0, 0.94, 0.45]);
    addMesh(rawBody, new THREE.CylinderGeometry(0.016, 0.016, 0.012, 10), headlightM, [sx * 0.164, 0.164, -0.465], [Math.PI / 2, 0, 0]);
  }
  // 전·후 범퍼 + 은색 스키드플레이트 + 전면 번호판 + 후면 와이퍼
  addMesh(rawBody, makeBeveledBox(0.42, 0.052, 0.052, 0.008), claddingM, [0, 0.134, -0.462]);
  addMesh(rawBody, makeBeveledBox(0.24, 0.036, 0.028, 0.005), silverM, [0, 0.130, -0.478]);
  addMesh(rawBody, makeBeveledBox(0.105, 0.026, 0.010, 0.002), roofCreamM, [0, 0.168, -0.484]);
  addMesh(rawBody, makeBeveledBox(0.42, 0.056, 0.052, 0.008), claddingM, [0, 0.138, 0.462]);
  addMesh(rawBody, makeBeveledBox(0.25, 0.036, 0.028, 0.005), silverM, [0, 0.134, 0.478]);
  addMesh(rawBody, new THREE.BoxGeometry(0.088, 0.006, 0.008), claddingM, [0.02, 0.362, 0.470], [0, 0, 0.16]);

  // 후면 귀여운 테일게이트 스페어 타이어 커버 + LED 리어램프!
  const spare = new THREE.CylinderGeometry(0.095, 0.095, 0.048, 18);
  spare.rotateX(Math.PI / 2);
  addMesh(rawBody, spare, claddingM, [0, 0.255, 0.486]);
  const spareCap = new THREE.CylinderGeometry(0.072, 0.072, 0.052, 16);
  spareCap.rotateX(Math.PI / 2);
  addMesh(rawBody, spareCap, roofCreamM, [0, 0.255, 0.488]);
  for (const sx of [-1, 1]) {
    addMesh(rawBody, makeBeveledBox(0.084, 0.044, 0.020, 0.005), taillightM, [sx * 0.168, 0.278, 0.476], [0, -sx * 0.12, 0]);
  }

  // 5) 루프랙 + 빈티지 여행 가방 2개!
  for (const sx of [-1, 1]) {
    addMesh(rawBody, makeBeveledBox(0.016, 0.016, 0.44, 0.004), silverM, [sx * 0.155, 0.548, 0.155]);
    for (const rz of [-0.04, 0.155, 0.35]) {
      addMesh(rawBody, new THREE.CylinderGeometry(0.008, 0.010, 0.026, 6), claddingM, [sx * 0.155, 0.530, rz]);
    }
  }
  for (const rz of [-0.02, 0.155, 0.33]) {
    addMesh(rawBody, makeBeveledBox(0.32, 0.012, 0.016, 0.003), claddingM, [0, 0.554, rz]);
  }
  const bag1 = new THREE.Group();
  bag1.position.set(-0.02, 0.602, 0.175);
  bag1.rotation.y = 0.06;
  addMesh(bag1, makeBeveledBox(0.24, 0.084, 0.168, 0.012), suitcaseCreamM);
  for (const bx of [-0.065, 0.065]) {
    addMesh(bag1, new THREE.BoxGeometry(0.018, 0.088, 0.174), leatherM, [bx, 0, 0]);
    addMesh(bag1, new THREE.BoxGeometry(0.022, 0.014, 0.014), brassM, [bx, 0.01, -0.086]);
  }
  addMesh(bag1, new THREE.TorusGeometry(0.022, 0.005, 5, 10, Math.PI), leatherM, [0, 0.005, -0.086], [Math.PI / 2, 0, 0]);
  rawBody.add(bag1);

  const bag2 = new THREE.Group();
  bag2.position.set(0.036, 0.672, 0.155);
  bag2.rotation.y = -0.18;
  addMesh(bag2, makeBeveledBox(0.168, 0.062, 0.124, 0.010), suitcaseTealM);
  for (const bx of [-0.044, 0.044]) {
    addMesh(bag2, new THREE.BoxGeometry(0.014, 0.066, 0.130), leatherM, [bx, 0, 0]);
  }
  addMesh(bag2, new THREE.BoxGeometry(0.042, 0.010, 0.014), brassM, [0, 0.033, 0]);
  rawBody.add(bag2);

  for (const sz of [0.10, 0.25]) {
    addStrut(rawBody, new THREE.Vector3(-0.155, 0.554, sz), new THREE.Vector3(-0.115, 0.642, sz), 0.0045, claddingM, 0.0045, 4);
    addStrut(rawBody, new THREE.Vector3(0.155, 0.554, sz), new THREE.Vector3(0.115, 0.642, sz), 0.0045, claddingM, 0.0045, 4);
  }

  const bakedBody = bakeRawToGeos(rawBody, {
    normalizeSize: undefined,
    alignBottomY: false,
    centerXZ: false,
    aoHeight: 0.22,
    aoStrength: 0.18,
    defaultCrease: 0.9,
  });
  const bodyInst = instantiateBaked(bakedBody);
  bodyPivot.add(bodyInst.group);

  // 6) 4개 디테일 5-트윈스포크 회전 휠 (트라이 최적화로 4개 합 약 5,200 tris)
  const buildWheelGeo = (): THREE.BufferGeometry => {
    const rawW = new THREE.Group();
    const tireM = PAL.rubber();
    const rimM = chromeM;
    const diskM = silverM;
    const calM = bodyOrangeM;

    const tPts: THREE.Vector2[] = [
      new THREE.Vector2(wheelR * 0.56, -0.046),
      new THREE.Vector2(wheelR * 0.92, -0.048),
      new THREE.Vector2(wheelR, -0.035),
      new THREE.Vector2(wheelR, 0.035),
      new THREE.Vector2(wheelR * 0.92, 0.048),
      new THREE.Vector2(wheelR * 0.56, 0.046),
    ];
    const tireGeo = new THREE.LatheGeometry(tPts, 20);
    tireGeo.rotateZ(Math.PI / 2);
    addMesh(rawW, tireGeo, tireM, undefined, undefined, undefined, 1.1);

    const barrel = new THREE.CylinderGeometry(wheelR * 0.60, wheelR * 0.60, 0.072, 16, 1, true);
    barrel.rotateZ(Math.PI / 2);
    addMesh(rawW, barrel, pianoBlackM);

    const lipRing = new THREE.TorusGeometry(wheelR * 0.60, 0.008, 6, 18);
    lipRing.rotateY(Math.PI / 2);
    addMesh(rawW, lipRing, rimM, [0.040, 0, 0]);
    addMesh(rawW, lipRing.clone(), rimM, [-0.040, 0, 0]);

    for (let i = 0; i < 5; i++) {
      const a0 = (i / 5) * Math.PI * 2;
      for (const da of [-0.14, 0.14]) {
        const a = a0 + da;
        addMesh(rawW, new THREE.BoxGeometry(0.016, wheelR * 0.52, 0.013), rimM, [0.032, Math.cos(a) * wheelR * 0.30, Math.sin(a) * wheelR * 0.30], [a, 0, 0]);
      }
    }
    const hub = new THREE.CylinderGeometry(wheelR * 0.18, wheelR * 0.20, 0.082, 12);
    hub.rotateZ(Math.PI / 2);
    addMesh(rawW, hub, rimM);
    const cap = new THREE.CylinderGeometry(wheelR * 0.10, wheelR * 0.10, 0.088, 10);
    cap.rotateZ(Math.PI / 2);
    addMesh(rawW, cap, calM);

    const disc = new THREE.CylinderGeometry(wheelR * 0.45, wheelR * 0.45, 0.016, 14);
    disc.rotateZ(Math.PI / 2);
    addMesh(rawW, disc, diskM, [0.005, 0, 0]);
    addMesh(rawW, new THREE.BoxGeometry(0.026, 0.036, 0.022), calM, [0.012, wheelR * 0.28, -0.022]);

    const b = bakeRawToGeos(rawW, {
      normalizeSize: undefined,
      alignBottomY: false,
      centerXZ: false,
      aoHeight: 0,
      aoStrength: 0,
      defaultCrease: 0.75,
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

  // 정지 상태 정밀 정규화 (크기 1.0, 바닥 y=0.0)
  root.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(root);
  const fullSz = new THREE.Vector3();
  fullBox.getSize(fullSz);
  const sFit = 1.0 / Math.max(fullSz.x, fullSz.y, fullSz.z);
  root.scale.setScalar(sFit);
  root.position.y = -fullBox.min.y * sFit;

  let wheelAngle = 0;
  let lastT = 0;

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
      bodyInst.dispose();
      bakedBody.solid?.dispose();
      bakedBody.glass?.dispose();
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
