// 국내 명소 1부: 서울·수도권 13종
// N서울타워, 경복궁 근정전, 롯데월드타워, 63빌딩, 반포대교, 여의도, 수원화성 화홍문,
// 광교호수공원 고층, 에버랜드 대관람차와 성, 서울식물원 온실, 인천공항, 영종 파라다이스시티, 파주출판도시.

import * as THREE from 'three';
import {
  PAL,
  addMesh,
  addStrut,
  buildFerrisWheel,
  buildKoreanRoof,
  makeArchSpanGeo,
  makeBeveledBox,
  makeFoliagePuff,
  makeLoftGeo,
  makeRng,
  makeRoundedBox,
  stdMat,
} from './kit';

// 1. N서울타워 (남산 팔각정 기단 + 슬림 원통 탑신 + 다단 전망대 포드 + 적백 송신탑)
export function buildNSeoulTower(): THREE.Group {
  const g = new THREE.Group();
  const whiteM = PAL.white();
  const concreteM = PAL.concrete();
  const darkM = PAL.steelDark();
  const glassM = PAL.windowBlue();
  const redM = PAL.redSteel();
  const woodM = PAL.hanokRed();
  const tileM = PAL.hanokTile();
  const leaf1 = PAL.leafDark();
  const leaf2 = PAL.leafMid();

  // 남산 정상 석축 기단 + 데크 광장
  addMesh(g, new THREE.CylinderGeometry(0.24, 0.28, 0.06, 8), PAL.granite(), [0, 0.03, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.22, 0.23, 0.035, 16), concreteM, [0, 0.075, 0]);
  // 작은 남산 팔각정(옆 포인트)
  const pav = new THREE.Group();
  pav.position.set(0.16, 0.09, 0.08);
  addMesh(pav, new THREE.CylinderGeometry(0.052, 0.055, 0.018, 8), PAL.granite(), [0, 0.009, 0]);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addMesh(pav, new THREE.CylinderGeometry(0.0045, 0.0045, 0.045, 6), woodM, [Math.cos(a) * 0.044, 0.04, Math.sin(a) * 0.044]);
  }
  addMesh(pav, new THREE.ConeGeometry(0.072, 0.036, 8), tileM, [0, 0.078, 0]);
  g.add(pav);

  // 남산 소나무 숲 덩어리
  for (const [tx, tz, tr, s] of [
    [-0.17, 0.10, 0.055, 11],
    [-0.19, -0.06, 0.048, 12],
    [0.05, -0.17, 0.052, 13],
    [0.17, -0.11, 0.046, 14],
  ]) {
    addMesh(g, makeFoliagePuff(tr, s, 1.1, 0.78, 1.1, 0.22), s % 2 ? leaf1 : leaf2, [tx, 0.075, tz], undefined, undefined, 0.0);
  }

  // 타워 플라자 2층 기단
  addMesh(g, new THREE.CylinderGeometry(0.105, 0.118, 0.075, 24), whiteM, [0, 0.128, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.110, 0.110, 0.028, 24, 1, true), glassM, [0, 0.128, 0]);

  // 슬림 콘크리트 탑신 + 수직 리브 12줄
  addMesh(g, new THREE.CylinderGeometry(0.036, 0.042, 0.56, 24), whiteM, [0, 0.44, 0]);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    addStrut(g, new THREE.Vector3(Math.cos(a) * 0.042, 0.16, Math.sin(a) * 0.042), new THREE.Vector3(Math.cos(a) * 0.036, 0.71, Math.sin(a) * 0.036), 0.0024, concreteM, 0.0024, 4);
  }

  // 다단 전망대 포드 (실제 N서울타워의 둥근 원통 3단 + 붉은 조명 띠 + 파노라마 전망 유리)
  const podPts: THREE.Vector2[] = [
    new THREE.Vector2(0.036, 0.70),
    new THREE.Vector2(0.078, 0.735),
    new THREE.Vector2(0.098, 0.750),
    new THREE.Vector2(0.102, 0.790),
    new THREE.Vector2(0.116, 0.808),
    new THREE.Vector2(0.116, 0.875),
    new THREE.Vector2(0.096, 0.892),
    new THREE.Vector2(0.088, 0.916),
    new THREE.Vector2(0.056, 0.922),
  ];
  addMesh(g, new THREE.LatheGeometry(podPts, 32), whiteM);
  // 전망대 2단 파노라마 창 띠 + 수직 멀리언
  addMesh(g, new THREE.CylinderGeometry(0.118, 0.118, 0.038, 32, 1, true), glassM, [0, 0.842, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.104, 0.104, 0.022, 32, 1, true), glassM, [0, 0.770, 0]);
  addMesh(g, new THREE.TorusGeometry(0.116, 0.0045, 6, 32), PAL.peanutOrange(), [0, 0.808, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    addMesh(g, new THREE.BoxGeometry(0.004, 0.044, 0.008), darkM, [Math.cos(a) * 0.118, 0.842, Math.sin(a) * 0.118], [0, -a, 0]);
  }

  // 상단 철골 송신탑 (적·백 교대 마디 + 방송 안테나 링)
  const mastY = [0.92, 0.98, 1.04, 1.10, 1.16, 1.24];
  for (let i = 0; i < mastY.length - 1; i++) {
    const r0 = 0.024 * (1 - i * 0.17);
    const r1 = 0.024 * (1 - (i + 1) * 0.17);
    const h = mastY[i + 1] - mastY[i];
    addMesh(g, new THREE.CylinderGeometry(Math.max(0.003, r1), r0, h, 10), i % 2 === 0 ? redM : whiteM, [0, mastY[i] + h * 0.5, 0]);
  }
  addMesh(g, new THREE.TorusGeometry(0.036, 0.0035, 6, 18), darkM, [0, 0.96, 0], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.TorusGeometry(0.024, 0.003, 6, 16), darkM, [0, 1.04, 0], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.SphereGeometry(0.008, 8, 6), PAL.warmGlow(), [0, 1.245, 0]);

  return g;
}

// 2. 경복궁 근정전 (2단 화강암 월대 + 중앙 답도 계단 + 주홍 기둥·단청 + 중층 팔작 기와지붕)
export function buildGyeongbokgung(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.granite();
  const stoneLightM = PAL.limestone();
  const redColM = PAL.hanokRed();
  const greenM = PAL.hanokGreen();
  const wallM = PAL.ivory();
  const woodM = PAL.wood();
  const tileM = PAL.hanokTile();

  // 1단·2단 월대(화강암 기단) + 석조 난간(하엽·동자석)
  addMesh(g, makeBeveledBox(0.96, 0.075, 0.78, 0.008), stoneLightM, [0, 0.038, 0]);
  addMesh(g, makeBeveledBox(0.80, 0.075, 0.62, 0.008), stoneM, [0, 0.112, 0]);

  // 월대 둘레 석조 난간 기둥
  for (const [bx, bz, yTop, nX, nZ] of [
    [0.46, 0.37, 0.088, 9, 7],
    [0.38, 0.29, 0.162, 7, 5],
  ] as const) {
    for (let i = 0; i < nX; i++) {
      const x = -bx + (i / (nX - 1)) * bx * 2;
      for (const sz of [-1, 1]) {
        if (sz === -1 && Math.abs(x) < 0.09) continue; // 정면 계단 비우기
        addMesh(g, new THREE.BoxGeometry(0.016, 0.032, 0.016), stoneLightM, [x, yTop, sz * bz]);
      }
    }
    for (let j = 1; j < nZ - 1; j++) {
      const z = -bz + (j / (nZ - 1)) * bz * 2;
      for (const sx of [-1, 1]) {
        addMesh(g, new THREE.BoxGeometry(0.016, 0.032, 0.016), stoneLightM, [sx * bx, yTop, z]);
      }
    }
  }

  // 정면(-Z) 중앙 어도·답도(봉황조각 경사판) + 양옆 계단
  addMesh(g, makeBeveledBox(0.16, 0.15, 0.16, 0.006), stoneLightM, [0, 0.075, -0.35], [0.58, 0, 0]);
  for (const sx of [-0.085, 0.085]) {
    addMesh(g, makeBeveledBox(0.022, 0.16, 0.18, 0.004), stoneM, [sx, 0.08, -0.35], [0.58, 0, 0]);
  }

  // 근정전 1층 몸체(정면 5칸 × 측면 4칸) + 주홍 두리기둥 + 창호 격자
  addMesh(g, makeBeveledBox(0.56, 0.17, 0.40, 0.006), wallM, [0, 0.235, 0]);
  // 녹색 창호문 띠
  addMesh(g, new THREE.BoxGeometry(0.566, 0.10, 0.34), greenM, [0, 0.225, 0]);
  addMesh(g, new THREE.BoxGeometry(0.48, 0.10, 0.406), greenM, [0, 0.225, 0]);
  // 외진 주홍 기둥 18개 + 공포(단청 처마 장식 띠)
  for (let i = 0; i < 6; i++) {
    const x = -0.28 + i * 0.112;
    for (const sz of [-0.205, 0.205]) {
      addMesh(g, new THREE.CylinderGeometry(0.012, 0.013, 0.175, 8), redColM, [x, 0.238, sz]);
    }
  }
  for (let j = 1; j < 4; j++) {
    const z = -0.205 + j * 0.102;
    for (const sx of [-0.28, 0.28]) {
      addMesh(g, new THREE.CylinderGeometry(0.012, 0.013, 0.175, 8), redColM, [sx, 0.238, z]);
    }
  }
  addMesh(g, makeBeveledBox(0.60, 0.032, 0.44, 0.004), greenM, [0, 0.326, 0]);
  addMesh(g, makeBeveledBox(0.58, 0.016, 0.42, 0.003), redColM, [0, 0.308, 0]);

  // 하층 기와지붕 (추녀 들림)
  const lowerRoof = buildKoreanRoof({
    width: 0.78,
    depth: 0.58,
    height: 0.13,
    ridgeRatio: 0.62,
    eaveLift: 0.038,
    sag: 0.022,
    tileMat: tileM,
    ribCount: 9,
  });
  lowerRoof.position.y = 0.335;
  g.add(lowerRoof);

  // 상층 몸체 + 주홍 기둥 + 단청 공포
  addMesh(g, makeBeveledBox(0.42, 0.125, 0.28, 0.005), wallM, [0, 0.47, 0]);
  addMesh(g, new THREE.BoxGeometry(0.36, 0.075, 0.286), woodM, [0, 0.465, 0]);
  for (let i = 0; i < 5; i++) {
    const x = -0.21 + i * 0.105;
    for (const sz of [-0.142, 0.142]) {
      addMesh(g, new THREE.CylinderGeometry(0.010, 0.011, 0.125, 8), redColM, [x, 0.47, sz]);
    }
  }
  addMesh(g, makeBeveledBox(0.45, 0.026, 0.31, 0.004), greenM, [0, 0.54, 0]);

  // 웅장한 상층 팔작 기와지붕
  const upperRoof = buildKoreanRoof({
    width: 0.64,
    depth: 0.45,
    height: 0.185,
    ridgeRatio: 0.50,
    eaveLift: 0.052,
    sag: 0.038,
    tileMat: tileM,
    ribCount: 9,
  });
  upperRoof.position.y = 0.548;
  g.add(upperRoof);

  return g;
}

// 3. 롯데월드타워 (555m 우아한 볼록 곡선 사각->원형 테이퍼 + 은청색 커튼월 핀 + 대각선 분할 랜턴 왕관)
export function buildLotteWorldTower(): THREE.Group {
  const g = new THREE.Group();
  const glassM = stdMat(0x88b4cc, { roughness: 0.12, metalness: 0.42 });
  const finM = PAL.steelLight();
  const silverM = PAL.chrome();
  const podiumM = PAL.ivory();
  const darkWinM = PAL.windowDark();

  // 하부 롯데월드몰 곡면 포디움
  addMesh(g, makeRoundedBox(0.34, 0.055, 0.26, 0.04, 0.006, 8), podiumM, [0, 0.028, 0.02]);
  addMesh(g, makeRoundedBox(0.32, 0.022, 0.24, 0.036, 0.002, 6), darkWinM, [0, 0.032, 0.02]);

  // 메인 타워 곡면 로프트 (부드러운 붓끝 실루엣, 아래 둥근 정사각형 -> 위로 원형 수렴)
  const rings: THREE.Vector3[][] = [];
  const segs = 20;
  const levels = 18;
  for (let l = 0; l <= levels; l++) {
    const t = l / levels;
    const y = 0.04 + t * 0.90;
    const r = 0.115 * Math.pow(1 - t * 0.68, 0.72);
    const nExp = 3.4 - t * 1.4;
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2 + Math.PI / 4;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / nExp);
      const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / nExp);
      ring.push(new THREE.Vector3(sx * r, y, sz * r));
    }
    rings.push(ring);
  }
  addMesh(g, makeLoftGeo(rings, true), glassM, undefined, undefined, undefined, 0.9);

  // 시그니처 수직 메탈 커튼월 핀 12줄
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
    const pts: THREE.Vector3[] = [];
    for (let l = 0; l <= 9; l++) {
      const t = l / 9;
      const y = 0.05 + t * 0.89;
      const r = 0.117 * Math.pow(1 - t * 0.68, 0.72);
      const nExp = 3.4 - t * 1.4;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / nExp);
      const sz = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / nExp);
      pts.push(new THREE.Vector3(sx * r, y, sz * r));
    }
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.0028, 4, false), i % 3 === 0 ? silverM : finM);
  }

  // 수평 기계층 띠 (8단)
  for (let k = 1; k <= 8; k++) {
    const t = k / 9;
    const y = 0.04 + t * 0.88;
    const r = 0.116 * Math.pow(1 - t * 0.68, 0.72);
    addMesh(g, new THREE.TorusGeometry(r * 0.96, 0.0028, 4, 18), silverM, [0, y, 0], [Math.PI / 2, 0, 0]);
  }

  // 시그니처 대각선으로 갈라진 최상단 트윈 랜턴 크라운 (좌우가 엇갈려 솟은 뚜렷한 V자 갈라짐!)
  for (const [sx, topH] of [[-1, 1.09], [1, 1.04]]) {
    const cPts: THREE.Vector3[][] = [];
    for (let l = 0; l <= 5; l++) {
      const u = l / 5;
      const y = 0.92 + u * (topH - 0.92);
      const r = 0.050 * (1 - u * 0.46);
      const ring: THREE.Vector3[] = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 9) * Math.PI * 0.80 - Math.PI * 0.40 + (sx > 0 ? 0 : Math.PI);
        ring.push(new THREE.Vector3(Math.cos(a) * r + sx * 0.011, y, Math.sin(a) * r));
      }
      cPts.push(ring);
    }
    addMesh(g, makeLoftGeo(cPts, true), silverM);
  }
  // 정상 내부 발광 코어
  addMesh(g, new THREE.CylinderGeometry(0.018, 0.028, 0.08, 12), PAL.warmGlow(), [0, 0.96, 0]);

  return g;
}

// 4. 63빌딩 (황금빛 유리 사다리꼴 테이퍼 슬래브 + 정밀 멀리언 격자 + 3단 크라운 + 한강변 별관)
export function buildBuilding63(): THREE.Group {
  const g = new THREE.Group();
  const goldM = PAL.goldGlass();
  const goldFrameM = PAL.gold();
  const stoneM = PAL.concrete();
  const ivoryM = PAL.ivory();
  const darkM = PAL.windowDark();

  // 여의도 한강변 석조 광장 + 별관(아쿠아플라넷/컨벤션) + 정면 캐노피
  addMesh(g, makeRoundedBox(0.56, 0.024, 0.42, 0.05, 0.004, 8), stoneM, [0, 0.012, 0.01]);
  addMesh(g, makeBeveledBox(0.46, 0.072, 0.28, 0.008), ivoryM, [0, 0.058, 0.02]);
  addMesh(g, makeBeveledBox(0.42, 0.032, 0.29, 0.003), darkM, [0, 0.062, 0.02]);
  addMesh(g, makeBeveledBox(0.24, 0.020, 0.12, 0.004), goldFrameM, [0, 0.088, -0.13]);
  for (const cx of [-0.09, -0.03, 0.03, 0.09]) {
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.007, 0.068, 8), ivoryM, [cx, 0.056, -0.175]);
  }
  // 광장 조경 가로수 4그루
  for (const [tx, tz, s] of [[-0.24, -0.12, 631], [0.24, -0.12, 632], [-0.24, 0.15, 633], [0.24, 0.15, 634]]) {
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.007, 0.04, 5), PAL.woodDark(), [tx, 0.044, tz]);
    addMesh(g, makeFoliagePuff(0.036, s, 1.1, 0.85, 1.1, 0.22), s % 2 ? PAL.leafMid() : PAL.leafLight(), [tx, 0.078, tz], undefined, undefined, 0);
  }

  // 시그니처 사다리꼴 테이퍼 황금 타워 (아래 넓고 위로 날렵하게 경사진 63빌딩 고유 실루엣)
  const rings: THREE.Vector3[][] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = 0.09 + t * 0.87;
    const hw = 0.21 - t * 0.022;
    const hd = 0.115 * (1 - t * 0.62);
    const b = 0.014;
    rings.push([
      new THREE.Vector3(-hw + b, y, -hd),
      new THREE.Vector3(hw - b, y, -hd),
      new THREE.Vector3(hw, y, -hd + b),
      new THREE.Vector3(hw, y, hd - b),
      new THREE.Vector3(hw - b, y, hd),
      new THREE.Vector3(-hw + b, y, hd),
      new THREE.Vector3(-hw, y, hd - b),
      new THREE.Vector3(-hw, y, -hd + b),
    ]);
  }
  addMesh(g, makeLoftGeo(rings, true), goldM, undefined, undefined, undefined, 0.5);

  // 정·후면 정밀 수직 골드 멀리언 리브 11줄 + 측면 3줄
  for (let i = -5; i <= 5; i++) {
    const u = i / 5;
    for (const sz of [-1, 1]) {
      const p0 = new THREE.Vector3(u * 0.192, 0.09, sz * 0.117);
      const p1 = new THREE.Vector3(u * 0.172, 0.96, sz * 0.046);
      addStrut(g, p0, p1, 0.0032, goldFrameM, 0.0032, 6);
    }
  }
  for (const sx of [-1, 1]) {
    for (const uz of [-0.55, 0, 0.55]) {
      addStrut(g, new THREE.Vector3(sx * 0.212, 0.09, uz * 0.105), new THREE.Vector3(sx * 0.190, 0.96, uz * 0.040), 0.0030, goldFrameM, 0.0030, 6);
    }
  }
  // 수평 기계층·커튼월 띠 15단
  for (let k = 1; k <= 15; k++) {
    const t = k / 16;
    const y = 0.09 + t * 0.87;
    const hw = (0.21 - t * 0.022) * 2 + 0.007;
    const hd = 0.115 * (1 - t * 0.62) * 2 + 0.007;
    addMesh(g, makeBeveledBox(hw, 0.007, hd, 0.0015), k % 5 === 0 ? darkM : goldFrameM, [0, y, 0]);
  }

  // 상단 3단 계단식 스카이아트 전망 크라운 + 옥상 안테나
  addMesh(g, makeBeveledBox(0.35, 0.042, 0.084, 0.005), goldFrameM, [0, 0.980, 0]);
  addMesh(g, makeBeveledBox(0.32, 0.022, 0.088, 0.003), darkM, [0, 0.982, 0]);
  addMesh(g, makeBeveledBox(0.26, 0.028, 0.062, 0.004), goldM, [0, 1.015, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.003, 0.006, 0.085, 8), PAL.steelLight(), [0, 1.068, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.002, 0.004, 0.055, 6), PAL.steelLight(), [0.06, 1.045, 0]);

  return g;
}

// 5. 한강 반포대교 (잠수교+반포대교 2층 교량 + 달빛무지개분수 양측 물줄기 포물선 아치)
export function buildBanpoBridge(): THREE.Group {
  const g = new THREE.Group();
  const waterM = PAL.water(0x2f7ea6);
  const concreteM = PAL.concrete();
  const roadM = PAL.asphalt();
  const railM = PAL.steelLight();
  const foamM = PAL.foam();
  const rainbowCols = [0xff8c66, 0xffd166, 0x7be0ad, 0x6ec6ff, 0xb592ff];

  // 한강 수면 베이스 판
  addMesh(g, makeRoundedBox(0.98, 0.024, 0.48, 0.04, 0.004, 8), waterM, [0, 0.012, 0]);

  // 7개 교각(하부 잠수교 + 상부 반포대교 지지, 경량 베벨 박스)
  for (let i = -3; i <= 3; i++) {
    const px = i * 0.145;
    addMesh(g, makeBeveledBox(0.038, 0.14, 0.15, 0.005), concreteM, [px, 0.08, 0]);
    addMesh(g, new THREE.BoxGeometry(0.052, 0.006, 0.165), foamM, [px, 0.026, 0]);
  }

  // 하층 잠수교 상판
  addMesh(g, makeBeveledBox(0.98, 0.016, 0.135, 0.003), concreteM, [0, 0.072, 0]);
  addMesh(g, new THREE.BoxGeometry(0.98, 0.006, 0.11), roadM, [0, 0.082, 0]);

  // 상층 반포대교 상판 + 난간 + 가로등
  addMesh(g, makeBeveledBox(0.98, 0.022, 0.165, 0.004), concreteM, [0, 0.152, 0]);
  addMesh(g, new THREE.BoxGeometry(0.98, 0.007, 0.140), roadM, [0, 0.165, 0]);
  for (const sz of [-0.078, 0.078]) {
    addMesh(g, new THREE.BoxGeometry(0.98, 0.012, 0.006), railM, [0, 0.172, sz]);
  }
  for (let i = -4; i <= 4; i++) {
    const lx = i * 0.11;
    addMesh(g, new THREE.CylinderGeometry(0.003, 0.004, 0.055, 6), railM, [lx, 0.195, 0]);
    addMesh(g, new THREE.BoxGeometry(0.005, 0.004, 0.044), railM, [lx, 0.220, 0]);
  }

  // 시그니처 달빛무지개분수! (양쪽 12줄기 무지개 포물선 물줄기 + 물보라 -> 약 4,400 tris)
  for (let i = 0; i < 12; i++) {
    const x = -0.42 + (i / 11) * 0.84;
    const mat = stdMat(rainbowCols[i % rainbowCols.length], { roughness: 0.2, metalness: 0.05, emissive: rainbowCols[i % rainbowCols.length], emissiveIntensity: 0.42 });
    for (const sz of [-1, 1]) {
      const arcPts = [
        new THREE.Vector3(x, 0.158, sz * 0.084),
        new THREE.Vector3(x, 0.178, sz * 0.145),
        new THREE.Vector3(x, 0.125, sz * 0.195),
        new THREE.Vector3(x, 0.026, sz * 0.222),
      ];
      addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arcPts), 6, 0.0068, 4, false), mat);
      addMesh(g, new THREE.SphereGeometry(0.014, 5, 4), foamM, [x, 0.028, sz * 0.222], undefined, [1.2, 0.45, 1.1]);
    }
  }

  return g;
}

// 6. 여의도 (붉은 외골격 파크원 타워 + IFC 각면 유리 빌딩 + 국회의사당 청동 돔)
export function buildYeouido(): THREE.Group {
  const g = new THREE.Group();
  const baseM = PAL.concrete();
  const grassM = PAL.grass();
  const redSteelM = PAL.redSteel();
  const blueGlassM = PAL.windowBlue();
  const silverGlassM = PAL.windowSilver();
  const whiteM = PAL.ivory();
  const copperM = PAL.copperGreen();

  // 여의도 한강섬 타원 기단 + 여의도공원 녹지 띠
  addMesh(g, new THREE.CylinderGeometry(0.46, 0.48, 0.032, 24), baseM, [0, 0.016, 0], undefined, [1.1, 1, 0.72]);
  addMesh(g, makeRoundedBox(0.16, 0.010, 0.48, 0.03, 0.002, 6), grassM, [-0.04, 0.034, 0]);

  // 1) 파크원 (Parc1) — 시그니처 붉은색 철골 외골격 쌍둥이 타워!
  const addParc1 = (x: number, z: number, w: number, h: number, d: number) => {
    addMesh(g, makeBeveledBox(w, h, d, 0.006), silverGlassM, [x, 0.032 + h * 0.5, z]);
    // 4개 모서리 붉은 기둥 + 수평 띠 + 지붕 크라운 프레임
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addMesh(g, new THREE.BoxGeometry(0.016, h + 0.035, 0.016), redSteelM, [x + sx * (w * 0.5 + 0.003), 0.032 + (h + 0.035) * 0.5, z + sz * (d * 0.5 + 0.003)]);
      }
    }
    for (let k = 1; k <= 5; k++) {
      addMesh(g, new THREE.BoxGeometry(w + 0.022, 0.010, d + 0.022), redSteelM, [x, 0.032 + (h * k) / 5.2, z]);
    }
    // 옥상 붉은 프레임
    addMesh(g, new THREE.BoxGeometry(w + 0.024, 0.014, 0.014), redSteelM, [x, 0.032 + h + 0.03, z - d * 0.5]);
    addMesh(g, new THREE.BoxGeometry(w + 0.024, 0.014, 0.014), redSteelM, [x, 0.032 + h + 0.03, z + d * 0.5]);
  };
  addParc1(0.16, -0.04, 0.16, 0.68, 0.14);
  addParc1(0.32, 0.06, 0.13, 0.52, 0.12);

  // 2) IFC 서울 — 사선 지붕의 푸른 다면체 유리 타워 2동
  for (const [ix, iz, ih, iw] of [
    [0.06, 0.14, 0.48, 0.11],
    [0.22, -0.17, 0.40, 0.10],
  ]) {
    addMesh(g, makeBeveledBox(iw, ih, iw * 0.9, 0.006), blueGlassM, [ix, 0.032 + ih * 0.5, iz]);
    addMesh(g, new THREE.ConeGeometry(iw * 0.62, 0.075, 4), blueGlassM, [ix, 0.032 + ih + 0.036, iz], [0, Math.PI / 4, 0]);
  }

  // 3) 국회의사당 (기둥 열주 + 시그니처 청록 구리 돔)
  const asm = new THREE.Group();
  asm.position.set(-0.25, 0.032, 0.0);
  addMesh(asm, makeBeveledBox(0.26, 0.11, 0.20, 0.006), whiteM, [0, 0.055, 0]);
  for (let i = -3; i <= 3; i++) {
    addMesh(asm, new THREE.CylinderGeometry(0.007, 0.007, 0.105, 6), whiteM, [i * 0.036, 0.055, -0.105]);
    addMesh(asm, new THREE.CylinderGeometry(0.007, 0.007, 0.105, 6), whiteM, [i * 0.036, 0.055, 0.105]);
  }
  addMesh(asm, new THREE.CylinderGeometry(0.088, 0.092, 0.025, 20), whiteM, [0, 0.122, 0]);
  addMesh(asm, new THREE.SphereGeometry(0.088, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), copperM, [0, 0.132, 0]);
  // 돔 리브 8줄
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = new THREE.TorusGeometry(0.089, 0.003, 4, 14, Math.PI * 0.52);
    r.rotateY(a);
    addMesh(asm, r, PAL.steelLight(), [0, 0.132, 0]);
  }
  g.add(asm);

  return g;
}

// 7. 수원화성 화홍문 (7칸 화강암 홍예 수문 다리 + 전돌 여장 성곽 + 정면 3칸 누각 팔작지붕)
export function buildHwahongmun(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.granite();
  const brickM = PAL.graniteDark();
  const waterM = PAL.water(0x3a94b8);
  const foamM = PAL.foam();
  const woodM = PAL.wood();
  const redM = PAL.hanokRed();
  const tileM = PAL.hanokTile();

  // 수원천 수면
  addMesh(g, makeRoundedBox(0.86, 0.020, 0.46, 0.03, 0.003, 6), waterM, [0, 0.010, 0]);

  // 7칸 아치 수문 석교 (화홍문 시그니처 7홍예)
  const spanW = 0.11;
  for (let i = -3; i <= 3; i++) {
    const archGeo = makeArchSpanGeo(spanW, 0.165, 0.22, 0.036, 0.058, 10);
    addMesh(g, archGeo, stoneM, [i * spanW, 0.020, 0]);
    // 수문 아래 흐르는 하얀 물보라
    addMesh(g, makeRoundedBox(0.055, 0.007, 0.34, 0.015, 0.002, 5), foamM, [i * spanW, 0.023, -0.05]);
  }
  // 좌우 성벽 날개
  for (const sx of [-1, 1]) {
    addMesh(g, makeBeveledBox(0.11, 0.185, 0.24, 0.006), stoneM, [sx * 0.435, 0.102, 0]);
  }

  // 회색 벽돌 여장(성가퀴 총안)
  for (let i = -6; i <= 6; i++) {
    for (const sz of [-0.098, 0.098]) {
      if (Math.abs(i) <= 3 && sz === -0.098) continue; // 누각 정면은 탁 트이게
      addMesh(g, makeBeveledBox(0.052, 0.044, 0.020, 0.003), brickM, [i * 0.072, 0.206, sz]);
    }
  }

  // 화홍문 상부 누각 (정면 3칸 × 측면 2칸 + 목조 난간 + 기둥 + 팔작지붕)
  addMesh(g, makeBeveledBox(0.46, 0.024, 0.24, 0.004), woodM, [0, 0.198, 0]);
  // 계자난간(붉은 난간)
  for (const sz of [-0.112, 0.112]) {
    addMesh(g, new THREE.BoxGeometry(0.45, 0.022, 0.008), redM, [0, 0.224, sz]);
  }
  // 누각 기둥 10개
  for (let i = 0; i < 4; i++) {
    const x = -0.195 + i * 0.13;
    for (const sz of [-0.092, 0.092]) {
      addMesh(g, new THREE.CylinderGeometry(0.010, 0.011, 0.135, 8), redM, [x, 0.275, sz]);
    }
  }
  addMesh(g, makeBeveledBox(0.42, 0.022, 0.21, 0.004), PAL.hanokGreen(), [0, 0.348, 0]);

  const roof = buildKoreanRoof({
    width: 0.60,
    depth: 0.36,
    height: 0.165,
    ridgeRatio: 0.56,
    eaveLift: 0.044,
    sag: 0.032,
    tileMat: tileM,
    ribCount: 7,
  });
  roof.position.y = 0.358;
  g.add(roof);

  // 옆 버드나무 한 그루(수원천 감성)
  addMesh(g, new THREE.CylinderGeometry(0.008, 0.012, 0.09, 6), PAL.woodDark(), [-0.42, 0.23, 0.02]);
  addMesh(g, makeFoliagePuff(0.068, 701, 1.15, 0.95, 1.0, 0.24), PAL.leafLight(), [-0.42, 0.29, 0.02], undefined, undefined, 0);

  return g;
}

// 8. 광교호수공원 고층 (호수 반원 수변 데크 + 갤러리아 광교 다면 석재·유리 루프 + 호수변 스카이타워)
export function buildGwanggyoLake(): THREE.Group {
  const g = new THREE.Group();
  const waterM = PAL.water(0x3795ba);
  const woodM = PAL.woodLight();
  const stoneM = PAL.ochreStone();
  const whiteM = PAL.white();
  const glassM = PAL.windowBlue();
  const silverM = PAL.windowSilver();

  // 광교 호수 베이스 + 반원형 수변 보드워크 데크(어반레비)
  addMesh(g, new THREE.CylinderGeometry(0.46, 0.48, 0.024, 32), waterM, [0, 0.012, 0.04]);
  const pier = new THREE.TorusGeometry(0.32, 0.026, 6, 24, Math.PI * 0.9);
  pier.rotateX(Math.PI / 2);
  addMesh(g, pier, woodM, [0, 0.030, 0.06], [0, 0.15, 0]);
  // 육지 반달 공원 언덕
  addMesh(g, new THREE.CylinderGeometry(0.42, 0.45, 0.036, 24, 1, false, Math.PI * 0.85, Math.PI * 1.3), PAL.grass(), [0, 0.018, -0.04]);

  // 시그니처 '갤러리아 광교' 다면 석재 큐브 + 대각선 유리 스카이루프 띠
  const gal = new THREE.Group();
  gal.position.set(-0.20, 0.036, -0.08);
  addMesh(gal, makeBeveledBox(0.22, 0.20, 0.20, 0.010), stoneM, [0, 0.10, 0]);
  // 외벽을 감싸는 사선 유리 통로(프리즘 루프)
  addMesh(gal, makeBeveledBox(0.236, 0.042, 0.214, 0.005), silverM, [0, 0.095, 0], [0.16, 0.08, -0.14]);
  addMesh(gal, makeBeveledBox(0.236, 0.036, 0.214, 0.005), glassM, [0, 0.155, 0], [-0.14, 0.04, 0.12]);
  g.add(gal);

  // 호수변 고층 스카이타워 3동 (시그니처 스텝 테라스형 초고층)
  const towers: Array<[number, number, number, number, number]> = [
    [0.06, -0.14, 0.14, 0.68, 0.13],
    [0.24, -0.06, 0.13, 0.56, 0.12],
    [-0.04, -0.25, 0.12, 0.46, 0.11],
  ];
  for (const [tx, tz, tw, th, td] of towers) {
    addMesh(g, makeBeveledBox(tw, th, td, 0.006), glassM, [tx, 0.036 + th * 0.5, tz]);
    // 밝은 흰색 스텝 테라스 층판 6단
    for (let k = 1; k <= 6; k++) {
      const y = 0.036 + (th * k) / 6.3;
      addMesh(g, makeBeveledBox(tw + 0.016, 0.010, td + 0.016, 0.002), whiteM, [tx, y, tz]);
    }
    // 옥상 크라운 + 포인트 조명 띠
    addMesh(g, makeBeveledBox(tw * 0.78, 0.04, td * 0.78, 0.004), whiteM, [tx, 0.036 + th + 0.02, tz]);
  }

  // 광교 호수변 명물 '프라이부르크 전망대' 목조 타워 + 수변 가로등 + 호수변 나무 7그루
  const fry = new THREE.Group();
  fry.position.set(0.32, 0.036, 0.16);
  addMesh(fry, new THREE.CylinderGeometry(0.036, 0.044, 0.14, 10), woodM, [0, 0.07, 0]);
  addMesh(fry, new THREE.CylinderGeometry(0.048, 0.042, 0.016, 12), PAL.woodDark(), [0, 0.145, 0]);
  addMesh(fry, new THREE.CylinderGeometry(0.038, 0.038, 0.036, 12), glassM, [0, 0.168, 0]);
  addMesh(fry, new THREE.ConeGeometry(0.056, 0.042, 10), woodM, [0, 0.205, 0]);
  g.add(fry);

  for (const [nx, nz, s] of [
    [-0.35, 0.02, 81], [-0.28, 0.10, 82], [-0.10, 0.03, 83],
    [0.37, 0.04, 84], [0.16, 0.04, 85], [-0.32, -0.18, 86], [0.32, -0.20, 87],
  ]) {
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.008, 0.036, 5), PAL.woodDark(), [nx, 0.052, nz]);
    addMesh(g, makeFoliagePuff(0.042, s, 1.08, 0.86, 1.04, 0.22), s % 2 ? PAL.leafMid() : PAL.leafLight(), [nx, 0.088, nz], undefined, undefined, 0);
  }
  // 수변 산책 데크 조명등 5개
  for (let i = 0; i < 5; i++) {
    const a = 0.35 + (i / 4) * 2.1;
    const lx = Math.cos(a) * 0.32;
    const lz = 0.06 + Math.sin(a) * 0.32;
    addMesh(g, new THREE.CylinderGeometry(0.003, 0.004, 0.048, 5), PAL.steelDark(), [lx, 0.056, lz]);
    addMesh(g, new THREE.SphereGeometry(0.009, 6, 5), PAL.warmGlow(), [lx, 0.082, lz]);
  }

  return g;
}

// 9. 에버랜드 대관람차와 성 (파스텔 원뿔 첨탑 성 + 알록달록 대관람차)
export function buildEverland(): THREE.Group {
  const g = new THREE.Group();
  const ivoryM = PAL.ivory();
  const blueRoofM = PAL.skyBlue();
  const roseRoofM = stdMat(0xd9687c, { roughness: 0.48, metalness: 0.05 });
  const goldM = PAL.gold();
  const grassM = PAL.grass();

  // 테마파크 언덕 기단
  addMesh(g, new THREE.CylinderGeometry(0.46, 0.49, 0.036, 28), grassM, [0, 0.018, 0]);
  addMesh(g, makeRoundedBox(0.28, 0.010, 0.24, 0.04, 0.002, 6), PAL.cream(), [-0.14, 0.038, 0.14]);

  // 1) 동화 속 파스텔 성 (글로벌페어/매직캐슬 실루엣)
  const castle = new THREE.Group();
  castle.position.set(-0.18, 0.036, 0.02);
  // 중앙 성벽 + 아치 성문
  addMesh(castle, makeArchSpanGeo(0.28, 0.19, 0.20, 0.048, 0.072, 10), ivoryM, [0, 0, 0]);
  addMesh(castle, makeBeveledBox(0.18, 0.16, 0.16, 0.006), ivoryM, [0, 0.26, 0]);
  // 중앙 주탑 + 높은 코발트 블루 원뿔 지붕 + 황금 깃대
  addMesh(castle, new THREE.CylinderGeometry(0.048, 0.054, 0.22, 14), ivoryM, [0, 0.40, 0]);
  addMesh(castle, new THREE.ConeGeometry(0.064, 0.17, 14), blueRoofM, [0, 0.59, 0]);
  addMesh(castle, new THREE.SphereGeometry(0.012, 8, 6), goldM, [0, 0.678, 0]);
  // 4개 모서리 터렛(로즈·블루 교대 원뿔 첨탑)
  const turrets: Array<[number, number, number, boolean]> = [
    [-0.14, -0.09, 0.27, true],
    [0.14, -0.09, 0.27, true],
    [-0.13, 0.09, 0.34, false],
    [0.13, 0.09, 0.34, false],
  ];
  for (const [tx, tz, th, isRose] of turrets) {
    addMesh(castle, new THREE.CylinderGeometry(0.034, 0.038, th, 12), ivoryM, [tx, th * 0.5, tz]);
    addMesh(castle, new THREE.ConeGeometry(0.046, 0.115, 12), isRose ? roseRoofM : blueRoofM, [tx, th + 0.055, tz]);
    addMesh(castle, new THREE.SphereGeometry(0.008, 6, 5), goldM, [tx, th + 0.115, tz]);
  }
  g.add(castle);

  // 2) 에버랜드 시그니처 알록달록 대관람차
  const wheel = buildFerrisWheel({
    radius: 0.265,
    hubY: 0.34,
    gondolas: 16,
    rimMat: PAL.white(),
    legMat: PAL.steelLight(),
    podMats: [PAL.peanutOrange(), blueRoofM, roseRoofM, goldM, PAL.leafLight()],
  });
  wheel.position.set(0.22, 0.036, -0.04);
  wheel.rotation.y = -0.35;
  g.add(wheel);

  return g;
}

// 10. 서울식물원 온실 (오목한 꽃잎 그릇 모양 유리 돔 + 방사형 철골 리브 + 내부 열대 숲)
export function buildSeoulBotanic(): THREE.Group {
  const g = new THREE.Group();
  const whiteSteelM = PAL.white();
  const concreteM = PAL.concrete();
  const glassM = PAL.glassClear(0x98d0e8, 0.36);
  const darkGlassM = PAL.windowBlue();
  const leaves = [PAL.leafDark(), PAL.leafMid(), PAL.leafLight()];

  // 호수변 광장 기단
  addMesh(g, new THREE.CylinderGeometry(0.49, 0.51, 0.032, 36), concreteM, [0, 0.016, 0]);
  // 하부 유리 외벽 드럼
  addMesh(g, new THREE.CylinderGeometry(0.42, 0.39, 0.095, 36), darkGlassM, [0, 0.080, 0]);
  addMesh(g, new THREE.TorusGeometry(0.425, 0.010, 6, 36), whiteSteelM, [0, 0.128, 0], [Math.PI / 2, 0, 0]);

  // 내부 열대·지중해 식물원 숲(유리 지붕 아래로 비쳐 보이는 울창한 녹색 수관)
  const rng = makeRng(1001);
  addMesh(g, new THREE.CylinderGeometry(0.37, 0.37, 0.018, 28), PAL.grass(), [0, 0.042, 0]);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const rad = 0.08 + rng() * 0.22;
    const pr = 0.055 + rng() * 0.035;
    addMesh(g, makeFoliagePuff(pr, 1010 + i, 1.15, 0.9, 1.05, 0.22), leaves[i % 3], [Math.cos(a) * rad, 0.09 + pr * 0.65, Math.sin(a) * rad], undefined, undefined, 0);
  }
  // 내부 공중 스카이워크 링
  addMesh(g, new THREE.TorusGeometry(0.24, 0.012, 5, 28), whiteSteelM, [0, 0.155, 0], [Math.PI / 2, 0, 0]);

  // 시그니처 오목한 꽃잎 그릇 모양 유리 지붕(가운데가 오목하게 들어가고 가장자리가 우아하게 솟음!)
  const roofPts: THREE.Vector2[] = [
    new THREE.Vector2(0.002, 0.195), // 오목한 중앙 오큘러스
    new THREE.Vector2(0.11, 0.215),
    new THREE.Vector2(0.24, 0.255),
    new THREE.Vector2(0.36, 0.275),  // 가장자리 최고점
    new THREE.Vector2(0.45, 0.252),  // 꽃잎 처마 끝
    new THREE.Vector2(0.465, 0.228),
    new THREE.Vector2(0.425, 0.130),
  ];
  addMesh(g, new THREE.LatheGeometry(roofPts, 32), glassM, undefined, undefined, undefined, 1.1);

  // 방사형 흰색 철골 다이아그리드 리브 16개 + 동심원 링 3개
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pts = roofPts.map((p) => new THREE.Vector3(Math.cos(a) * p.x, p.y + 0.005, Math.sin(a) * p.x));
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 9, 0.0052, 4, false), whiteSteelM);
  }
  for (const [rr, ry] of [[0.14, 0.224], [0.29, 0.268], [0.445, 0.254]]) {
    addMesh(g, new THREE.TorusGeometry(rr, 0.0055, 4, 28), whiteSteelM, [0, ry, 0], [Math.PI / 2, 0, 0]);
  }
  // 외곽 경사 V-기둥 12쌍
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const a1 = a - 0.12;
    const a2 = a + 0.12;
    const pBase = new THREE.Vector3(Math.cos(a) * 0.43, 0.032, Math.sin(a) * 0.43);
    addStrut(g, pBase, new THREE.Vector3(Math.cos(a1) * 0.45, 0.245, Math.sin(a1) * 0.45), 0.0055, whiteSteelM, 0.006, 5);
    addStrut(g, pBase, new THREE.Vector3(Math.cos(a2) * 0.45, 0.245, Math.sin(a2) * 0.45), 0.0055, whiteSteelM, 0.006, 5);
  }

  return g;
}

// 11. 인천공항 (제1터미널 갈매기 날개 곡선 지붕 + 아치 트러스 + 사선 관제탑 + 탑승교)
export function buildIncheonAirport(): THREE.Group {
  const g = new THREE.Group();
  const whiteM = PAL.white();
  const silverM = PAL.steelLight();
  const glassM = PAL.windowBlue();
  const asphaltM = PAL.asphalt();
  const orangeM = PAL.peanutOrange();

  // 공항 계류장 에이프런 기단(밝은 항공 콘크리트 + 유도로 황색선 + 게이트 주기 작은 여객기 포인트!)
  const apronM = stdMat(0x6c747e, { roughness: 0.86, metalness: 0.0 });
  addMesh(g, makeRoundedBox(0.96, 0.022, 0.62, 0.05, 0.004, 8), apronM, [0, 0.011, 0]);
  addMesh(g, new THREE.BoxGeometry(0.84, 0.004, 0.010), PAL.gold(), [0, 0.024, -0.22]);
  for (let i = -3; i <= 3; i++) {
    addMesh(g, new THREE.BoxGeometry(0.055, 0.004, 0.008), whiteM, [i * 0.12, 0.024, -0.265]);
  }
  // 주기장에 계류한 작은 흰·주황 여객기 미니어처
  const miniJet = new THREE.Group();
  miniJet.position.set(0.28, 0.036, -0.20);
  miniJet.rotation.y = 0.28;
  addMesh(miniJet, new THREE.CylinderGeometry(0.009, 0.009, 0.11, 8), whiteM, [0, 0, 0], [Math.PI / 2, 0, 0]);
  addMesh(miniJet, new THREE.BoxGeometry(0.11, 0.004, 0.024), whiteM, [0, -0.002, 0.005]);
  addMesh(miniJet, new THREE.BoxGeometry(0.004, 0.028, 0.022), orangeM, [0, 0.016, 0.045]);
  g.add(miniJet);

  // 제1터미널 완만한 초승달 본관 + 갈매기 날개 곡면 지붕
  const wingSegs = 22;
  const roofRings: THREE.Vector3[][] = [];
  for (let i = 0; i <= wingSegs; i++) {
    const u = (i / wingSegs) * 2 - 1; // -1..1
    const x = u * 0.44;
    const zCurve = 0.06 + u * u * 0.12; // 우아하게 휘어진 여객터미널 평면
    const hCenter = 0.155 - Math.abs(u) * 0.042 + Math.cos(u * Math.PI * 0.5) * 0.032;
    const depth = 0.165 - Math.abs(u) * 0.05;
    roofRings.push([
      new THREE.Vector3(x, hCenter - 0.016, zCurve - depth),
      new THREE.Vector3(x, hCenter + 0.024, zCurve - depth * 0.35),
      new THREE.Vector3(x, hCenter + 0.036, zCurve + depth * 0.1),
      new THREE.Vector3(x, hCenter + 0.010, zCurve + depth),
      new THREE.Vector3(x, hCenter - 0.014, zCurve + depth * 0.8),
      new THREE.Vector3(x, hCenter - 0.018, zCurve - depth * 0.75),
    ]);
  }
  addMesh(g, makeLoftGeo(roofRings, true), whiteM, undefined, undefined, undefined, 0.9);

  // 터미널 하부 유리 파사드 + 외곽 철골 아치 리브
  for (let i = -4; i <= 4; i++) {
    const u = i / 4.4;
    const x = u * 0.41;
    const zc = 0.06 + u * u * 0.12;
    const h = 0.135 - Math.abs(u) * 0.035;
    addMesh(g, makeBeveledBox(0.095, h, 0.145, 0.004), glassM, [x, 0.022 + h * 0.5, zc], [0, -u * 0.35, 0]);
    // 지붕 위 시그니처 흰 아치형 강관 트러스
    const aPts = [
      new THREE.Vector3(x, h + 0.02, zc - 0.13),
      new THREE.Vector3(x, h + 0.078, zc),
      new THREE.Vector3(x, h + 0.02, zc + 0.13),
    ];
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(aPts), 10, 0.0055, 5, false), silverM);
  }

  // 계류장 쪽 탑승교(보딩 브리지) 4개
  for (const bx of [-0.30, -0.10, 0.10, 0.30]) {
    const u = bx / 0.44;
    const zc = 0.06 + u * u * 0.12;
    addMesh(g, makeBeveledBox(0.026, 0.028, 0.135, 0.004), silverM, [bx, 0.056, zc - 0.145]);
    addMesh(g, new THREE.CylinderGeometry(0.010, 0.012, 0.044, 8), whiteM, [bx, 0.044, zc - 0.205]);
  }

  // 인천공항 시그니처 사선 지지대 관제탑 (뒤편 중앙 우측)
  const tc = new THREE.Group();
  tc.position.set(0.02, 0.022, 0.20);
  // 중앙 타원형 기둥 + 양옆 경사 보강 아치
  addMesh(tc, new THREE.CylinderGeometry(0.026, 0.034, 0.38, 16), whiteM, [0, 0.19, 0], undefined, [1.25, 1, 0.85]);
  for (const sx of [-1, 1]) {
    addStrut(tc, new THREE.Vector3(sx * 0.058, 0, 0), new THREE.Vector3(sx * 0.032, 0.36, 0), 0.007, silverM, 0.010, 6);
  }
  // 관제실 포드(역사다리꼴 파노라마 유리 + 원반 지붕 + 레이돔)
  addMesh(tc, new THREE.CylinderGeometry(0.064, 0.042, 0.048, 20), glassM, [0, 0.40, 0]);
  addMesh(tc, new THREE.CylinderGeometry(0.072, 0.066, 0.016, 20), whiteM, [0, 0.432, 0]);
  addMesh(tc, new THREE.TorusGeometry(0.068, 0.004, 6, 20), orangeM, [0, 0.432, 0], [Math.PI / 2, 0, 0]);
  addMesh(tc, new THREE.SphereGeometry(0.022, 12, 8), whiteM, [0, 0.455, 0]);
  g.add(tc);

  return g;
}

// 12. 영종 파라다이스시티 (Y자 곡면 샴페인골드 리조트 + 중앙 거울연못 + 선명한 노란 점박이 호박)
export function buildParadiseCity(): THREE.Group {
  const g = new THREE.Group();
  const creamM = PAL.ivory();
  const goldM = PAL.gold();
  const glassM = PAL.windowBlue();
  const plazaM = PAL.limestone();
  const waterM = PAL.water(0x40a4c4);
  const pumpkinYellowM = stdMat(0xf4c22c, { roughness: 0.32, metalness: 0.08 });
  const dotDarkM = PAL.steelDark();

  addMesh(g, new THREE.CylinderGeometry(0.47, 0.49, 0.026, 28), plazaM, [0, 0.013, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.16, 0.16, 0.008, 20), waterM, [0, 0.028, -0.15]);

  // 시그니처 Y자 3날개 럭셔리 호텔 본관 (경량 베벨 박스로 선명한 층별 샴페인골드 발코니 리듬!)
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const wing = new THREE.Group();
    wing.rotation.y = ang;
    addMesh(wing, makeBeveledBox(0.145, 0.24, 0.38, 0.008), creamM, [0, 0.146, 0.19]);
    for (let k = 0; k < 5; k++) {
      const y = 0.06 + k * 0.042;
      addMesh(wing, new THREE.BoxGeometry(0.154, 0.016, 0.36), glassM, [0, y, 0.19]);
      addMesh(wing, new THREE.BoxGeometry(0.158, 0.007, 0.37), goldM, [0, y + 0.016, 0.19]);
    }
    addMesh(wing, makeBeveledBox(0.150, 0.014, 0.385, 0.003), goldM, [0, 0.272, 0.19]);
    g.add(wing);
  }
  addMesh(g, new THREE.CylinderGeometry(0.115, 0.125, 0.255, 20), creamM, [0, 0.152, 0]);
  addMesh(g, new THREE.SphereGeometry(0.105, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), PAL.glassClear(0xa6d8ee, 0.42), [0, 0.275, 0]);

  // 파라다이스시티 대표 포토존: 중앙 노란 점박이 호박 조형물 (확대 강조!)
  const pump = new THREE.Group();
  pump.position.set(0, 0.036, -0.15);
  pump.scale.setScalar(1.38);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addMesh(pump, new THREE.SphereGeometry(0.034, 9, 7), pumpkinYellowM, [Math.cos(a) * 0.024, 0.036, Math.sin(a) * 0.024], undefined, [0.9, 1.15, 0.9]);
    addMesh(pump, new THREE.SphereGeometry(0.008, 6, 5), dotDarkM, [Math.cos(a) * 0.056, 0.038, Math.sin(a) * 0.056]);
  }
  addMesh(pump, new THREE.CylinderGeometry(0.007, 0.012, 0.024, 6), dotDarkM, [0, 0.082, 0], [0.22, 0, 0.15]);
  g.add(pump);

  // 입구 조경 나무 4그루
  for (const [tx, tz, s] of [[-0.32, -0.22, 121], [0.32, -0.22, 122], [-0.22, -0.32, 123], [0.22, -0.32, 124]]) {
    addMesh(g, makeFoliagePuff(0.042, s, 1.1, 0.85, 1.1, 0.22), PAL.leafMid(), [tx, 0.06, tz], undefined, undefined, 0);
  }

  return g;
}

// 13. 파주출판도시 (지혜의 숲 천창 서가 파빌리온 + 코르텐강 책 모양 갤러리 + 샛강 목조 아치 보행교)
export function buildPajuBookcity(): THREE.Group {
  const g = new THREE.Group();
  const concreteM = PAL.concrete();
  const cortenM = stdMat(0xa64e2e, { roughness: 0.76, metalness: 0.28 });
  const woodM = PAL.woodLight();
  const glassM = PAL.windowDark();
  const waterM = PAL.water(0x428ca4);
  const bookCols = [PAL.peanutOrangeMatte(), PAL.skyBlue(), PAL.gold(), PAL.leafMid(), PAL.ivory()];

  // 샛강 수로가 가로지르는 문화단지 기단
  addMesh(g, makeBeveledBox(0.92, 0.028, 0.66, 0.008), concreteM, [0, 0.014, 0]);
  addMesh(g, makeBeveledBox(0.90, 0.012, 0.14, 0.003), waterM, [0, 0.026, 0.16]);

  // 샛강 위 아치형 목조·철골 보행교 + 난간
  addMesh(g, makeBeveledBox(0.12, 0.012, 0.19, 0.003), woodM, [0.06, 0.040, 0.16]);
  for (const sx of [0.005, 0.115]) {
    const aPts = [
      new THREE.Vector3(sx, 0.042, 0.07),
      new THREE.Vector3(sx, 0.088, 0.16),
      new THREE.Vector3(sx, 0.042, 0.25),
    ];
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(aPts), 10, 0.005, 5, false), PAL.steelDark());
  }

  // 1) '지혜의 숲' 높은 책장 유리 아트리움 파빌리온 + 아치 유리 천창
  addMesh(g, makeBeveledBox(0.44, 0.26, 0.25, 0.008), concreteM, [-0.14, 0.158, -0.08]);
  addMesh(g, makeBeveledBox(0.38, 0.21, 0.256, 0.004), glassM, [-0.14, 0.158, -0.08]);
  // 지붕 아치 천창 볼트
  const vault = new THREE.CylinderGeometry(0.082, 0.082, 0.36, 14, 1, false, 0, Math.PI);
  vault.rotateZ(Math.PI / 2);
  addMesh(g, vault, PAL.windowSilver(), [-0.14, 0.288, -0.08]);
  for (let i = -3; i <= 3; i++) {
    const rib = new THREE.TorusGeometry(0.084, 0.0045, 5, 14, Math.PI);
    rib.rotateY(Math.PI / 2);
    addMesh(g, rib, PAL.steelLight(), [-0.14 + i * 0.056, 0.288, -0.08]);
  }
  // 유리창 너머로 보이는 알록달록 책장 서가 층
  for (let row = 0; row < 4; row++) {
    const y = 0.085 + row * 0.048;
    addMesh(g, new THREE.BoxGeometry(0.37, 0.006, 0.260), woodM, [-0.14, y, -0.08]);
    for (let b = 0; b < 7; b++) {
      const bx = -0.30 + b * 0.050;
      addMesh(g, new THREE.BoxGeometry(0.036, 0.032, 0.008), bookCols[(row * 3 + b) % bookCols.length], [bx, y + 0.018, -0.212]);
    }
  }
  // 목재 루버 세로 차양 11개
  for (let i = -5; i <= 5; i++) {
    addMesh(g, new THREE.BoxGeometry(0.008, 0.24, 0.018), woodM, [-0.14 + i * 0.038, 0.158, -0.215]);
  }

  // 2) 코르텐강 붉은 녹슨 철판 책 모양 갤러리(기대어 선 책 4권 실루엣!)
  const books: Array<[number, number, number, number, number, number]> = [
    [0.17, -0.10, 0.082, 0.35, 0.22, 0.0],
    [0.26, -0.09, 0.076, 0.30, 0.20, -0.07],
    [0.35, -0.08, 0.072, 0.25, 0.19, -0.15],
    [0.42, -0.07, 0.058, 0.19, 0.17, -0.22],
  ];
  for (const [bx, bz, bw, bh, bd, rotZ] of books) {
    addMesh(g, makeBeveledBox(bw, bh, bd, 0.006), cortenM, [bx, 0.028 + bh * 0.5, bz], [0, 0, rotZ]);
    addMesh(g, new THREE.BoxGeometry(bw * 0.55, bh * 0.85, 0.010), PAL.ivory(), [bx, 0.028 + bh * 0.5, bz - bd * 0.5 - 0.002], [0, 0, rotZ]);
  }

  // 3) 샛강변 갈대·버드나무 숲 6그루
  for (const [tx, tz, s] of [
    [-0.38, 0.25, 1301], [-0.24, 0.26, 1302], [-0.10, 0.26, 1303],
    [0.24, 0.25, 1304], [0.36, 0.25, 1305], [-0.39, -0.18, 1306],
  ]) {
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.009, 0.072, 5), PAL.woodDark(), [tx, 0.062, tz]);
    addMesh(g, makeFoliagePuff(0.050, s, 1.05, 1.05, 1.0, 0.22), s % 2 ? PAL.leafMid() : PAL.leafLight(), [tx, 0.115, tz], undefined, undefined, 0);
  }

  return g;
}
