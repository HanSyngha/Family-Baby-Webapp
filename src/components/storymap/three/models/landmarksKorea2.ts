// 국내 명소 2부: 강원·영남·호남·제주 13종
// 춘천 소양강댐, 속초 설악산 쏘라노/대관람차, 강릉·동해 등대, 삼척 해변,
// 부산 광안대교, 부산 해운대 고층, 부산 동백섬 누리마루, 울산 대왕암 출렁다리,
// 경주 첨성대, 안동 하회마을 기와집, 문경새재 관문, 여수·남도 벚꽃길, 제주 한라산 돌하르방.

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

// 14. 춘천 소양강댐 (거대 사력댐 제방 + 에메랄드 소양호 + 콘크리트 여수로 방류 물줄기 + 정상 팔각정)
export function buildSoyangDam(): THREE.Group {
  const g = new THREE.Group();
  const rockM = PAL.granite();
  const rockDarkM = PAL.graniteDark();
  const concreteM = PAL.concrete();
  const lakeM = PAL.water(0x288ca8);
  const foamM = PAL.foam();
  const grassM = PAL.grass();
  const leafM = PAL.leafDark();

  // 하류 강물 + 상류 높은 에메랄드 소양호
  addMesh(g, makeRoundedBox(0.92, 0.022, 0.36, 0.04, 0.003, 6), lakeM, [0, 0.011, -0.24]);
  addMesh(g, makeRoundedBox(0.86, 0.175, 0.32, 0.04, 0.004, 6), lakeM, [0, 0.095, 0.24]);

  // 거대 사다리꼴 사력댐 본체(로프트로 사선 경사면 표현)
  const damRings: THREE.Vector3[][] = [];
  for (let i = 0; i <= 10; i++) {
    const u = (i / 10) * 2 - 1;
    const x = u * 0.44;
    const zCurve = -0.02 + u * u * 0.06;
    damRings.push([
      new THREE.Vector3(x, 0.015, zCurve - 0.17),
      new THREE.Vector3(x, 0.235, zCurve - 0.02),
      new THREE.Vector3(x, 0.235, zCurve + 0.045),
      new THREE.Vector3(x, 0.015, zCurve + 0.15),
    ]);
  }
  addMesh(g, makeLoftGeo(damRings, true), rockM);
  // 댐 상단 도로
  addMesh(g, makeBeveledBox(0.88, 0.012, 0.062, 0.003), PAL.asphalt(), [0, 0.240, 0.02]);

  // 콘크리트 여수로 수문 5칸 + 폭포처럼 뿜어져 나오는 하얀 방류 물줄기!
  addMesh(g, makeBeveledBox(0.32, 0.045, 0.085, 0.005), concreteM, [0.06, 0.248, 0.01]);
  for (let i = 0; i < 6; i++) {
    const gx = -0.09 + i * 0.06;
    addMesh(g, makeBeveledBox(0.014, 0.068, 0.095, 0.002), concreteM, [gx, 0.258, 0.005]);
  }
  // 경사 여수로 슬라이드 + 5줄기 방류수
  addMesh(g, makeBeveledBox(0.30, 0.020, 0.26, 0.004), concreteM, [0.06, 0.132, -0.095], [0.78, 0, 0]);
  for (let i = 0; i < 5; i++) {
    const wx = -0.06 + i * 0.06;
    const pts = [
      new THREE.Vector3(wx, 0.228, -0.01),
      new THREE.Vector3(wx, 0.145, -0.095),
      new THREE.Vector3(wx, 0.068, -0.175),
      new THREE.Vector3(wx, 0.028, -0.235),
    ];
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.016, 6, false), foamM);
    addMesh(g, makeFoliagePuff(0.032, 1400 + i, 1.3, 0.65, 1.3, 0.25), foamM, [wx, 0.035, -0.245], undefined, undefined, 0);
  }

  // 좌·우 자연스러운 다층 산능선 바위와 숲 + 정상 팔각정 전망대
  addMesh(g, makeFoliagePuff(0.17, 1401, 1.0, 1.35, 1.15, 0.24), rockDarkM, [-0.36, 0.14, 0.06], undefined, undefined, 0);
  addMesh(g, makeFoliagePuff(0.15, 1402, 1.0, 1.25, 1.10, 0.24), grassM, [0.36, 0.13, 0.08], undefined, undefined, 0);
  for (const [fx, fy, fz, s] of [
    [-0.36, 0.24, -0.04, 141], [-0.28, 0.26, 0.04, 142],
    [0.35, 0.23, 0.05, 143], [0.38, 0.21, -0.05, 144],
  ]) {
    addMesh(g, makeFoliagePuff(0.056, s, 1.1, 0.85, 1.1, 0.22), s % 2 ? leafM : PAL.leafMid(), [fx, fy, fz], undefined, undefined, 0);
  }
  // 정상 팔각정
  const pav = new THREE.Group();
  pav.position.set(-0.34, 0.295, 0.04);
  addMesh(pav, new THREE.CylinderGeometry(0.042, 0.045, 0.04, 8), PAL.hanokRed(), [0, 0.02, 0]);
  addMesh(pav, new THREE.ConeGeometry(0.062, 0.038, 8), PAL.hanokTile(), [0, 0.055, 0]);
  g.add(pav);

  return g;
}

// 15. 속초 설악산 쏘라노/대관람차 (장엄한 울산바위 화강암 6봉 + 테라코타 리조트 + 해변 속초아이 대관람차)
export function buildSokchoSeorak(): THREE.Group {
  const g = new THREE.Group();
  const graniteM = PAL.limestone();
  const graniteDarkM = PAL.granite();
  const seaM = PAL.water(0x2884b0);
  const sandM = PAL.sand();
  const terraM = PAL.terracotta();
  const creamM = PAL.ivory();

  // 속초 해변 모래사장 + 동해 바다 기단
  addMesh(g, makeRoundedBox(0.92, 0.024, 0.54, 0.06, 0.004, 8), sandM, [0, 0.012, 0]);
  addMesh(g, makeRoundedBox(0.92, 0.016, 0.22, 0.04, 0.003, 6), seaM, [0, 0.018, -0.17]);

  // 1) 뒤편 설악산 울산바위 6개 암봉 병풍 실루엣
  const peaks: Array<[number, number, number, number]> = [
    [-0.36, 0.12, 0.24, 0.095],
    [-0.24, 0.14, 0.36, 0.105],
    [-0.11, 0.15, 0.44, 0.115],
    [0.02, 0.15, 0.39, 0.105],
    [0.14, 0.13, 0.31, 0.095],
    [0.26, 0.12, 0.22, 0.085],
  ];
  for (let i = 0; i < peaks.length; i++) {
    const [px, pz, ph, pr] = peaks[i];
    addMesh(g, new THREE.ConeGeometry(pr, ph, 6), i % 2 === 0 ? graniteM : graniteDarkM, [px, 0.024 + ph * 0.5, pz], [0, i * 0.5, 0], [0.95, 1, 0.78], 0);
  }
  // 산기슭 침엽수 숲
  for (let i = 0; i < 8; i++) {
    const x = -0.36 + i * 0.095;
    addMesh(g, new THREE.ConeGeometry(0.036, 0.095, 6), i % 2 ? PAL.leafDark() : PAL.leafMid(), [x, 0.068, 0.04], undefined, undefined, 0);
  }

  // 2) 유러피안 테라코타 지붕 설악 쏘라노 리조트
  const res = new THREE.Group();
  res.position.set(-0.21, 0.024, -0.02);
  addMesh(res, makeBeveledBox(0.28, 0.11, 0.11, 0.005), creamM, [0, 0.055, 0]);
  addMesh(res, new THREE.ConeGeometry(0.11, 0.065, 4), terraM, [-0.07, 0.142, 0], [0, Math.PI / 4, 0], [1.3, 1, 0.9]);
  addMesh(res, new THREE.ConeGeometry(0.11, 0.065, 4), terraM, [0.07, 0.142, 0], [0, Math.PI / 4, 0], [1.3, 1, 0.9]);
  addMesh(res, new THREE.BoxGeometry(0.24, 0.028, 0.116), PAL.windowDark(), [0, 0.068, 0]);
  g.add(res);

  // 3) 해변 앞 시그니처 '속초아이' 대관람차
  const wheel = buildFerrisWheel({
    radius: 0.22,
    hubY: 0.285,
    gondolas: 18,
    rimMat: PAL.white(),
    legMat: PAL.skyBlue(),
    podMats: [PAL.white(), PAL.peanutOrange(), PAL.skyBlue()],
  });
  wheel.position.set(0.22, 0.024, -0.08);
  wheel.rotation.y = 0.25;
  g.add(wheel);

  return g;
}

// 16. 강릉·동해 등대 (동해안 해안 절벽 위 순백 원통 등대 + 붉은 띠 + 발광 렌즈 등롱 + 파도)
export function buildGangneungLighthouse(): THREE.Group {
  const g = new THREE.Group();
  const rockM = PAL.graniteDark();
  const seaM = PAL.water(0x1f739e);
  const foamM = PAL.foam();
  const whiteM = PAL.white();
  const redM = PAL.redSteel();
  const glassM = PAL.glassClear(0xfff0c2, 0.55);
  const darkM = PAL.steelDark();

  // 동해 바다 + 해안 방파제·암반 언덕
  addMesh(g, new THREE.CylinderGeometry(0.36, 0.39, 0.024, 28), seaM, [0, 0.012, 0]);
  addMesh(g, new THREE.TorusGeometry(0.24, 0.016, 6, 24), foamM, [0, 0.026, 0], [Math.PI / 2, 0, 0]);
  // 해안 암반 절벽
  addMesh(g, new THREE.CylinderGeometry(0.175, 0.24, 0.18, 9), rockM, [0, 0.10, 0], undefined, undefined, 0);
  addMesh(g, new THREE.CylinderGeometry(0.165, 0.175, 0.032, 16), PAL.grass(), [0, 0.195, 0]);

  // 등대지기 작은 흰 부속 건물 (붉은 지붕)
  addMesh(g, makeBeveledBox(0.12, 0.085, 0.10, 0.005), whiteM, [0.11, 0.245, 0.03]);
  addMesh(g, new THREE.ConeGeometry(0.088, 0.048, 4), redM, [0.11, 0.312, 0.03], [0, Math.PI / 4, 0], [1.15, 1, 0.95]);

  // 시그니처 등대 탑신 (팔각 하부 -> 슬림 원통 테이퍼 + 붉은 띠)
  const towerPts: THREE.Vector2[] = [
    new THREE.Vector2(0.088, 0.205),
    new THREE.Vector2(0.082, 0.28),
    new THREE.Vector2(0.072, 0.45),
    new THREE.Vector2(0.062, 0.68),
    new THREE.Vector2(0.086, 0.715), // 상부 전망 갤러리 돌출
    new THREE.Vector2(0.088, 0.740),
    new THREE.Vector2(0.056, 0.742),
  ];
  addMesh(g, new THREE.LatheGeometry(towerPts, 24), whiteM, [-0.03, 0, -0.02]);
  // 빨간 가로 띠 2줄
  addMesh(g, new THREE.CylinderGeometry(0.069, 0.072, 0.068, 24, 1, true), redM, [-0.03, 0.48, -0.02]);
  addMesh(g, new THREE.CylinderGeometry(0.063, 0.065, 0.048, 24, 1, true), redM, [-0.03, 0.63, -0.02]);

  // 전망대 난간 기둥 + 유리 등롱(프레넬 렌즈 발광 코어) + 빨간 돔 지붕 + 피뢰침
  addMesh(g, new THREE.TorusGeometry(0.085, 0.004, 5, 24), darkM, [-0.03, 0.775, -0.02], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    addMesh(g, new THREE.CylinderGeometry(0.0028, 0.0028, 0.036, 4), darkM, [-0.03 + Math.cos(a) * 0.084, 0.758, -0.02 + Math.sin(a) * 0.084]);
  }
  addMesh(g, new THREE.CylinderGeometry(0.046, 0.048, 0.085, 16), glassM, [-0.03, 0.785, -0.02]);
  addMesh(g, new THREE.CylinderGeometry(0.028, 0.028, 0.058, 12), PAL.warmGlow(), [-0.03, 0.785, -0.02]);
  addMesh(g, new THREE.SphereGeometry(0.054, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), redM, [-0.03, 0.825, -0.02]);
  addMesh(g, new THREE.CylinderGeometry(0.0025, 0.005, 0.065, 6), darkM, [-0.03, 0.905, -0.02]);

  // 등대지기 전망 테라스 난간 + 해안 암초 3개 + 소나무 4그루
  addMesh(g, new THREE.TorusGeometry(0.165, 0.006, 6, 24), whiteM, [0, 0.222, 0], [Math.PI / 2, 0, 0]);
  for (const [rx, rz, rr, rh] of [[-0.26, -0.10, 0.062, 0.08], [0.27, -0.06, 0.055, 0.07], [0.08, -0.25, 0.052, 0.065]]) {
    addMesh(g, new THREE.ConeGeometry(rr, rh, 6), rockM, [rx, 0.036, rz], undefined, undefined, 0);
    addMesh(g, new THREE.TorusGeometry(rr * 1.05, 0.008, 5, 12), foamM, [rx, 0.024, rz], [Math.PI / 2, 0, 0]);
  }
  for (const [px, pz, s] of [[-0.13, 0.08, 161], [-0.07, 0.13, 162], [-0.14, -0.04, 163], [0.06, 0.14, 164]]) {
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.009, 0.048, 5), PAL.woodDark(), [px, 0.22, pz]);
    addMesh(g, makeFoliagePuff(0.042, s, 1.15, 0.72, 1.1, 0.22), PAL.leafDark(), [px, 0.258, pz], undefined, undefined, 0);
  }

  return g;
}

// 17. 삼척 해변 (추암 촛대바위 + 에메랄드 해변·파라솔 + 산토리니풍 흰색·파란 돔 쏠비치 실루엣)
export function buildSamcheokBeach(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.waterTurquoise();
  const deepSeaM = PAL.water(0x2884ad);
  const sandM = PAL.sand();
  const foamM = PAL.foam();
  const rockM = PAL.rockWarm();
  const whiteM = PAL.white();
  const blueM = PAL.skyBlue();

  // 에메랄드 바다 + 깊은 동해 + 곡선 백사장
  addMesh(g, makeRoundedBox(0.94, 0.022, 0.62, 0.07, 0.004, 8), deepSeaM, [0, 0.011, 0]);
  addMesh(g, makeRoundedBox(0.86, 0.010, 0.34, 0.06, 0.002, 6), seaM, [0, 0.020, 0.02]);
  addMesh(g, makeRoundedBox(0.84, 0.022, 0.28, 0.07, 0.005, 8), sandM, [0, 0.025, 0.14]);
  // 파도 흰 포말 띠
  addMesh(g, makeRoundedBox(0.76, 0.005, 0.032, 0.012, 0.001, 6), foamM, [0, 0.027, 0.00]);

  // 1) 시그니처 추암 촛대바위 + 거친 다층 해안 기암괴석!
  addMesh(g, makeFoliagePuff(0.068, 1701, 0.92, 1.15, 0.88, 0.28), rockM, [-0.26, 0.08, -0.11], undefined, undefined, 0);
  addMesh(g, makeFoliagePuff(0.046, 1702, 0.78, 2.25, 0.76, 0.26), rockM, [-0.26, 0.23, -0.11], undefined, undefined, 0);
  addMesh(g, makeFoliagePuff(0.026, 1703, 0.65, 1.85, 0.65, 0.26), PAL.granite(), [-0.26, 0.36, -0.11], undefined, undefined, 0);
  addMesh(g, makeFoliagePuff(0.072, 1704, 0.95, 1.45, 0.88, 0.28), PAL.graniteDark(), [-0.36, 0.11, -0.05], undefined, undefined, 0);
  addMesh(g, new THREE.TorusGeometry(0.088, 0.010, 5, 16), foamM, [-0.26, 0.026, -0.11], [Math.PI / 2, 0, 0]);

  // 2) 해변 언덕 위 산토리니풍 흰색+파란 돔(삼척 쏠비치 감성)
  const resort = new THREE.Group();
  resort.position.set(0.24, 0.034, 0.16);
  addMesh(resort, makeBeveledBox(0.32, 0.14, 0.16, 0.006), whiteM, [0, 0.07, 0]);
  addMesh(resort, makeBeveledBox(0.18, 0.09, 0.12, 0.006), whiteM, [-0.03, 0.175, 0]);
  addMesh(resort, new THREE.SphereGeometry(0.058, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), blueM, [-0.03, 0.218, 0]);
  addMesh(resort, new THREE.SphereGeometry(0.036, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), blueM, [0.10, 0.138, -0.01]);
  // 파란 창문 아치 4개
  for (let i = -1.5; i <= 1.5; i++) {
    addMesh(resort, new THREE.BoxGeometry(0.028, 0.042, 0.008), blueM, [i * 0.072, 0.072, -0.082]);
  }
  g.add(resort);

  // 3) 백사장 알록달록 해변 파라솔 3개 + 나무 데크
  const paraCols = [PAL.peanutOrange(), blueM, PAL.gold()];
  for (let i = 0; i < 3; i++) {
    const px = -0.16 + i * 0.12;
    const pz = 0.09 + (i % 2) * 0.03;
    addMesh(g, new THREE.CylinderGeometry(0.004, 0.004, 0.075, 6), whiteM, [px, 0.072, pz]);
    addMesh(g, new THREE.ConeGeometry(0.048, 0.026, 8), paraCols[i], [px, 0.112, pz]);
  }

  return g;
}

// 18. 부산 광안대교 (다이아몬드형 쌍둥이 흰 주탑 + 2층 교량 상판 + 주케이블·수직 현수재 + 바다)
export function buildGwanganBridge(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x1f6e9c);
  const whiteM = PAL.white();
  const steelM = PAL.steelLight();
  const roadM = PAL.asphalt();
  const orangeGlowM = PAL.peanutOrange();

  // 부산 앞바다 베이스
  addMesh(g, makeRoundedBox(0.98, 0.020, 0.34, 0.04, 0.003, 6), seaM, [0, 0.010, 0]);

  // 2층 교량 상판(복층 현수교)
  addMesh(g, makeBeveledBox(0.98, 0.014, 0.105, 0.003), steelM, [0, 0.095, 0]);
  addMesh(g, makeBeveledBox(0.98, 0.016, 0.115, 0.003), whiteM, [0, 0.128, 0]);
  addMesh(g, new THREE.BoxGeometry(0.98, 0.005, 0.092), roadM, [0, 0.138, 0]);
  // 상판 측면 트러스 바
  for (let i = -14; i <= 14; i++) {
    const x = i * 0.033;
    for (const sz of [-0.052, 0.052]) {
      addMesh(g, new THREE.BoxGeometry(0.005, 0.034, 0.005), steelM, [x, 0.112, sz]);
    }
  }

  // 쌍둥이 흰색 H-다이아몬드 주탑 2개 (x = -0.24, +0.24)
  const towerXs = [-0.24, 0.24];
  const towerTopY = 0.43;
  for (const tx of towerXs) {
    // 수중 콘크리트 기초
    addMesh(g, makeRoundedBox(0.068, 0.055, 0.175, 0.016, 0.004, 6), PAL.concrete(), [tx, 0.036, 0]);
    // 좌·우 탑주(위로 갈수록 살짝 안으로 모임)
    for (const sz of [-1, 1]) {
      addStrut(g, new THREE.Vector3(tx, 0.055, sz * 0.072), new THREE.Vector3(tx, towerTopY, sz * 0.052), 0.011, whiteM, 0.014, 8);
    }
    // 수평 가로보 3단 + X자 가새
    for (const cy of [0.165, 0.295, 0.415]) {
      const spanZ = 0.144 - (cy / towerTopY) * 0.036;
      addMesh(g, makeBeveledBox(0.018, 0.016, spanZ, 0.003), whiteM, [tx, cy, 0]);
    }
    addStrut(g, new THREE.Vector3(tx, 0.17, -0.062), new THREE.Vector3(tx, 0.29, 0.056), 0.0055, steelM, 0.0055, 5);
    addStrut(g, new THREE.Vector3(tx, 0.17, 0.062), new THREE.Vector3(tx, 0.29, -0.056), 0.0055, steelM, 0.0055, 5);
    // 주탑 상단 조명 포인트
    addMesh(g, new THREE.BoxGeometry(0.022, 0.010, 0.112), orangeGlowM, [tx, towerTopY + 0.004, 0]);
  }

  // 현수교 주케이블(양쪽 현수선 포물선) + 수직 행거 케이블
  for (const sz of [-1, 1]) {
    const cablePts: THREE.Vector3[] = [];
    const evalCableY = (x: number): number => {
      if (Math.abs(x) <= 0.24) {
        const u = x / 0.24;
        return 0.158 + u * u * (towerTopY - 0.158);
      }
      const d = (Math.abs(x) - 0.24) / 0.25;
      return towerTopY - Math.pow(d, 0.82) * (towerTopY - 0.138);
    };
    const evalCableZ = (x: number) => sz * (0.054 + (1 - Math.min(1, Math.abs(Math.abs(x) - 0.24) / 0.24)) * 0.002);

    for (let i = 0; i <= 32; i++) {
      const x = -0.49 + (i / 32) * 0.98;
      cablePts.push(new THREE.Vector3(x, evalCableY(x), evalCableZ(x)));
    }
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cablePts), 36, 0.0072, 6, false), whiteM);

    // 수직 행거 케이블 19개
    for (let i = -9; i <= 9; i++) {
      const x = i * 0.048;
      if (Math.abs(Math.abs(x) - 0.24) < 0.025) continue;
      const cy = evalCableY(x);
      const cz = evalCableZ(x);
      addStrut(g, new THREE.Vector3(x, 0.132, cz), new THREE.Vector3(x, cy, cz), 0.0022, steelM, 0.0022, 4);
    }
  }

  return g;
}

// 19. 부산 해운대 고층 (초승달 해운대 백사장 + 엘시티 3동 초고층 랜드마크 + 마린시티 곡선 타워)
export function buildHaeundaeTowers(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x2884b4);
  const sandM = PAL.sand();
  const glassBlueM = PAL.windowBlue();
  const glassSilverM = PAL.windowSilver();
  const whiteM = PAL.white();
  const goldM = PAL.gold();

  // 해운대 해변·바다 기단
  addMesh(g, makeRoundedBox(0.86, 0.024, 0.56, 0.07, 0.004, 8), seaM, [0, 0.012, -0.04]);
  addMesh(g, makeRoundedBox(0.84, 0.026, 0.34, 0.07, 0.004, 8), sandM, [0, 0.020, 0.07]);
  addMesh(g, makeRoundedBox(0.80, 0.010, 0.032, 0.010, 0.002, 5), PAL.foam(), [0, 0.026, -0.095]);

  // 1) 해운대 LCT (엘시티 랜드마크타워 101층 + 주거타워 2동) — 은청색 날렵한 곡면 돛 실루엣
  const addLctTower = (x: number, z: number, h: number, w: number, mat: THREE.Material) => {
    const rings: THREE.Vector3[][] = [];
    for (let l = 0; l <= 10; l++) {
      const t = l / 10;
      const y = 0.032 + t * h;
      const taper = 1 - t * 0.24;
      const hw = w * 0.5 * taper;
      const hd = w * 0.42 * taper;
      rings.push([
        new THREE.Vector3(x - hw, y, z - hd * 0.7),
        new THREE.Vector3(x, y, z - hd * 1.15),
        new THREE.Vector3(x + hw, y, z - hd * 0.7),
        new THREE.Vector3(x + hw * 0.9, y, z + hd),
        new THREE.Vector3(x - hw * 0.9, y, z + hd),
      ]);
    }
    addMesh(g, makeLoftGeo(rings, true), mat);
    // 수평 스카이 띠
    for (let k = 1; k <= 5; k++) {
      const y = 0.032 + (h * k) / 5.5;
      addMesh(g, new THREE.BoxGeometry(w * 0.96, 0.008, w * 0.88), whiteM, [x, y, z]);
    }
  };
  // 엘시티 포디움 + 3개 동
  addMesh(g, makeBeveledBox(0.42, 0.06, 0.16, 0.006), whiteM, [0.18, 0.062, 0.12]);
  addLctTower(0.28, 0.12, 0.78, 0.115, glassSilverM); // 101층 랜드마크
  addLctTower(0.14, 0.14, 0.64, 0.10, glassBlueM);
  addLctTower(0.02, 0.11, 0.60, 0.10, glassBlueM);

  // 2) 마린시티 곡선형 웨이브 타워(아이파크/두산위브더제니스 오마주)
  const waveRings: THREE.Vector3[][] = [];
  for (let l = 0; l <= 10; l++) {
    const t = l / 10;
    const y = 0.032 + t * 0.56;
    const dx = Math.sin(t * Math.PI) * 0.028;
    const r = 0.068 * (1 - t * 0.28);
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ring.push(new THREE.Vector3(-0.24 + dx + Math.cos(a) * r * 1.25, y, 0.10 + Math.sin(a) * r * 0.85));
    }
    waveRings.push(ring);
  }
  addMesh(g, makeLoftGeo(waveRings, true), glassBlueM, undefined, undefined, undefined, 0.9);
  addMesh(g, makeBeveledBox(0.10, 0.44, 0.09, 0.006), goldM, [-0.36, 0.25, 0.13]);

  // 해변 파라솔 5개 + 목재 해변 산책로 데크 + 해운대 야자/소나무
  addMesh(g, makeBeveledBox(0.76, 0.008, 0.045, 0.002), PAL.woodLight(), [0, 0.036, 0.04]);
  for (let i = 0; i < 5; i++) {
    const px = -0.28 + i * 0.14;
    addMesh(g, new THREE.CylinderGeometry(0.0035, 0.0035, 0.042, 6), whiteM, [px, 0.048, -0.02]);
    addMesh(g, new THREE.ConeGeometry(0.036, 0.022, 8), i % 2 ? PAL.peanutOrange() : PAL.skyBlue(), [px, 0.072, -0.02]);
  }
  for (const [tx, tz, s] of [[-0.38, 0.04, 191], [0.38, 0.04, 192], [-0.14, 0.18, 193]]) {
    addMesh(g, makeFoliagePuff(0.036, s, 1.1, 0.85, 1.1, 0.2), PAL.leafMid(), [tx, 0.068, tz], undefined, undefined, 0);
  }

  return g;
}

// 20. 부산 동백섬 누리마루 (한국 정자를 현대화한 원형 유리 파빌리온 + 방사형 은회색 원뿔 지붕 + 해안 소나무)
export function buildNurimaru(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x1f729c);
  const rockM = PAL.graniteDark();
  const grassM = PAL.grass();
  const whiteM = PAL.white();
  const steelM = PAL.steelLight();
  const slateM = PAL.hanokTile();
  const glassM = PAL.windowBlue();

  // 동백섬 곶 바다 + 깎아지른 해안 암반
  addMesh(g, new THREE.CylinderGeometry(0.47, 0.49, 0.022, 28), seaM, [0, 0.011, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.32, 0.40, 0.14, 11), rockM, [0, 0.085, 0.02], undefined, [1.1, 1, 0.95], 0);
  addMesh(g, new THREE.CylinderGeometry(0.31, 0.33, 0.028, 18), grassM, [0, 0.162, 0.02], undefined, [1.08, 1, 0.94]);

  // 누리마루 1층 석조 기단 + 캔틸레버 테라스 데크
  addMesh(g, new THREE.CylinderGeometry(0.24, 0.26, 0.055, 28), PAL.granite(), [0, 0.195, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.28, 0.26, 0.016, 32), whiteM, [0, 0.228, 0]);

  // 원형 전면 유리 벽체 + 12개 흰색 외곽 원형 기둥(정자 기둥 모티브)
  addMesh(g, new THREE.CylinderGeometry(0.205, 0.205, 0.115, 28), glassM, [0, 0.292, 0]);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    addMesh(g, new THREE.CylinderGeometry(0.0085, 0.0095, 0.125, 8), whiteM, [Math.cos(a) * 0.232, 0.295, Math.sin(a) * 0.232]);
  }

  // 시그니처 방사형 원뿔 지붕(전통 정자의 둥근 지붕을 현대 알루미늄 패널로 재해석)
  const roofPts: THREE.Vector2[] = [
    new THREE.Vector2(0.315, 0.348),
    new THREE.Vector2(0.310, 0.365),
    new THREE.Vector2(0.220, 0.408),
    new THREE.Vector2(0.110, 0.452),
    new THREE.Vector2(0.042, 0.478),
    new THREE.Vector2(0.002, 0.486),
  ];
  addMesh(g, new THREE.LatheGeometry(roofPts, 32), slateM);
  // 지붕 방사형 은색 리브 16줄 + 중앙 천창 링
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    addStrut(
      g,
      new THREE.Vector3(Math.cos(a) * 0.312, 0.362, Math.sin(a) * 0.312),
      new THREE.Vector3(Math.cos(a) * 0.042, 0.480, Math.sin(a) * 0.042),
      0.0042,
      steelM,
      0.0042,
      4,
    );
  }
  addMesh(g, new THREE.TorusGeometry(0.044, 0.006, 6, 20), whiteM, [0, 0.478, 0], [Math.PI / 2, 0, 0]);

  // 동백섬 해송 + 붉은 동백꽃 포인트
  for (const [px, pz, s] of [
    [-0.27, 0.14, 201],
    [0.26, 0.15, 202],
    [0.24, -0.15, 203],
    [-0.24, -0.16, 204],
  ]) {
    addMesh(g, new THREE.CylinderGeometry(0.008, 0.011, 0.065, 5), PAL.woodDark(), [px, 0.19, pz]);
    addMesh(g, makeFoliagePuff(0.056, s, 1.2, 0.68, 1.1, 0.24), PAL.leafDark(), [px, 0.235, pz], undefined, undefined, 0);
  }

  return g;
}

// 21. 울산 대왕암 출렁다리 (붉은 기암 절벽 사이를 잇는 현수 보행 출렁다리 + 소나무 암섬 + 파도)
export function buildDaewangamBridge(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x1f7ca4);
  const foamM = PAL.foam();
  const rockM = stdMat(0x7c5b48, { roughness: 0.9, metalness: 0.0 }); // 대왕암 특유의 적갈색 화강암
  const rockDarkM = PAL.graniteDark();
  const redM = PAL.redSteel();
  const whiteM = PAL.white();
  const woodM = PAL.wood();

  // 동해 바다 + 부서지는 파도
  addMesh(g, makeRoundedBox(0.96, 0.022, 0.46, 0.06, 0.004, 8), seaM, [0, 0.011, 0]);

  // 양쪽 해안 기암 절벽(대왕암 용추암 실루엣)
  for (const [rx, rz, rw, rh, rd] of [
    [-0.36, 0.0, 0.24, 0.24, 0.30],
    [-0.24, -0.05, 0.14, 0.18, 0.18],
    [0.36, 0.0, 0.24, 0.25, 0.30],
    [0.24, 0.06, 0.14, 0.17, 0.18],
    [0.0, 0.11, 0.15, 0.11, 0.14], // 해협 아래 바위섬
  ]) {
    addMesh(g, new THREE.ConeGeometry(rw * 0.62, rh, 7), rx < 0 ? rockM : rockDarkM, [rx, 0.022 + rh * 0.45, rz], [0, rx * 4, 0], [1.1, 1, rd / rw], 0);
    addMesh(g, new THREE.TorusGeometry(rw * 0.56, 0.010, 5, 14), foamM, [rx, 0.024, rz], [Math.PI / 2, 0, 0]);
  }
  // 절벽 위 해송 소나무
  for (const [px, py, pz, s] of [
    [-0.38, 0.24, 0.06, 211],
    [0.38, 0.25, -0.05, 212],
    [0.32, 0.22, 0.09, 213],
  ]) {
    addMesh(g, new THREE.CylinderGeometry(0.007, 0.010, 0.055, 5), PAL.woodDark(), [px, py, pz]);
    addMesh(g, makeFoliagePuff(0.052, s, 1.25, 0.65, 1.1, 0.22), PAL.leafDark(), [px, py + 0.036, pz], undefined, undefined, 0);
  }

  // 시그니처 무주탑 현수 출렁다리 (우아하게 아래로 처진 보행 데크 + 주케이블 + 붉은 입구 아치)
  for (const sx of [-1, 1]) {
    const ax = sx * 0.31;
    // 양쪽 붉은 강관 A-문주
    addStrut(g, new THREE.Vector3(ax, 0.19, -0.058), new THREE.Vector3(ax, 0.32, -0.042), 0.010, redM, 0.012, 6);
    addStrut(g, new THREE.Vector3(ax, 0.19, 0.058), new THREE.Vector3(ax, 0.32, 0.042), 0.010, redM, 0.012, 6);
    addMesh(g, makeBeveledBox(0.018, 0.016, 0.10, 0.003), whiteM, [ax, 0.32, 0]);
  }

  // 처진 출렁다리 보행 데크(목재 판재 22칸) + 양측 난간 케이블
  const deckY = (x: number) => 0.205 - Math.cos((x / 0.31) * (Math.PI * 0.5)) * 0.032;
  const cableY = (x: number) => 0.315 - Math.cos((x / 0.31) * (Math.PI * 0.5)) * 0.088;

  for (let i = 0; i <= 20; i++) {
    const x = -0.30 + (i / 20) * 0.60;
    addMesh(g, makeBeveledBox(0.026, 0.008, 0.072, 0.001), woodM, [x, deckY(x), 0]);
  }
  for (const sz of [-1, 1]) {
    const cPts: THREE.Vector3[] = [];
    const rPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const x = -0.31 + (i / 20) * 0.62;
      cPts.push(new THREE.Vector3(x, cableY(x), sz * 0.045));
      rPts.push(new THREE.Vector3(x, deckY(x) + 0.026, sz * 0.038));
    }
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cPts), 22, 0.0055, 5, false), redM);
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rPts), 22, 0.0032, 4, false), whiteM);
    for (let i = 1; i < 12; i++) {
      const x = -0.28 + (i / 12) * 0.56;
      addStrut(g, new THREE.Vector3(x, deckY(x), sz * 0.038), new THREE.Vector3(x, cableY(x), sz * 0.045), 0.0020, whiteM, 0.0020, 4);
    }
  }

  return g;
}

// 22. 경주 첨성대 (신라 화강암 27단 병 모양 곡선 석축 + 남향 정사각 창구 + 우물 정(#) 자 정상석)
export function buildCheomseongdae(): THREE.Group {
  const g = new THREE.Group();
  const granite1 = PAL.granite();
  const granite2 = PAL.limestone();
  const darkRecessM = PAL.basalt();
  const grassM = PAL.grass();

  // 잔디 원형 기단 + 2단 사각 지대석(방형 기단)
  addMesh(g, new THREE.CylinderGeometry(0.36, 0.39, 0.024, 24), grassM, [0, 0.012, 0]);
  addMesh(g, makeBeveledBox(0.46, 0.045, 0.46, 0.006), granite1, [0, 0.045, 0]);
  addMesh(g, makeBeveledBox(0.39, 0.042, 0.39, 0.006), granite2, [0, 0.088, 0]);

  // 시그니처 병 모양(호리병 실루엣) 27단 화강암 층층 석축!
  const tiers = 22;
  const hTotal = 0.66;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = 0.112 + t * hTotal;
    // 아래 넓고 위로 오목하게 좁아지는 우아한 곡선
    const r = 0.178 - Math.pow(t, 0.72) * 0.072;
    const h = hTotal / tiers + 0.001;
    // 홀짝 단 미세 색상 차이로 석조 줄눈 감각 살리기
    addMesh(g, new THREE.CylinderGeometry(r * 0.985, r, h * 0.92, 20), i % 2 === 0 ? granite2 : granite1, [0, y + h * 0.5, 0]);
    // 얇은 줄눈 그림자 링
    addMesh(g, new THREE.CylinderGeometry(r * 0.96, r * 0.96, h * 0.12, 16), darkRecessM, [0, y + h, 0]);
  }

  // 정면(-Z) 중앙 사각 출입 창구 (제13~15단) + 양옆 문설주 돌출
  addMesh(g, makeBeveledBox(0.088, 0.105, 0.045, 0.004), darkRecessM, [0, 0.44, -0.128]);
  for (const sx of [-0.048, 0.048]) {
    addMesh(g, makeBeveledBox(0.018, 0.118, 0.036, 0.003), granite2, [sx, 0.44, -0.138]);
  }
  addMesh(g, makeBeveledBox(0.118, 0.018, 0.038, 0.003), granite2, [0, 0.502, -0.138]);
  addMesh(g, makeBeveledBox(0.118, 0.018, 0.038, 0.003), granite2, [0, 0.378, -0.138]);

  // 관통 장대석 끝부분 돌출 (첨성대의 디테일 포인트)
  for (const py of [0.58, 0.72]) {
    addMesh(g, makeBeveledBox(0.28, 0.018, 0.026, 0.003), granite1, [0, py, 0]);
    addMesh(g, makeBeveledBox(0.026, 0.018, 0.28, 0.003), granite1, [0, py, 0]);
  }

  // 시그니처 최상단 이중 우물 정(#) 자형 정자석(井字石)!
  for (let tier = 0; tier < 2; tier++) {
    const y = 0.798 + tier * 0.042;
    for (const off of [-0.082, 0.082]) {
      addMesh(g, makeBeveledBox(0.255, 0.034, 0.034, 0.004), granite2, [0, y, off]);
      addMesh(g, makeBeveledBox(0.034, 0.034, 0.255, 0.004), granite1, [off, y + 0.008, 0]);
    }
  }

  return g;
}

// 23. 안동 하회마을 기와집 (ㅁ자 양반 기와집 + 황토 담장 + 옆 초가집 + 삼신당 느티나무)
export function buildHahoeVillage(): THREE.Group {
  const g = new THREE.Group();
  const earthM = PAL.sandstone();
  const wallM = PAL.ivory();
  const mudWallM = PAL.ochreStone();
  const woodM = PAL.wood();
  const woodDarkM = PAL.woodDark();
  const tileM = PAL.hanokTile();
  const thatchM = PAL.thatch();

  // 마을 마당 기단
  addMesh(g, makeRoundedBox(0.92, 0.028, 0.68, 0.06, 0.005, 8), earthM, [0, 0.014, 0]);

  // 1) 안채 양반 기와집 (높은 기단 + 대청마루 + 팔작 기와지붕)
  const main = new THREE.Group();
  main.position.set(-0.08, 0.028, 0.08);
  addMesh(main, makeBeveledBox(0.46, 0.038, 0.26, 0.005), PAL.granite(), [0, 0.019, 0]);
  addMesh(main, makeBeveledBox(0.42, 0.125, 0.22, 0.005), wallM, [0, 0.10, 0]);
  // 중앙 대청마루 목재 바닥 + 창호문
  addMesh(main, makeBeveledBox(0.16, 0.014, 0.23, 0.002), woodM, [0, 0.046, 0]);
  addMesh(main, new THREE.BoxGeometry(0.14, 0.085, 0.224), woodDarkM, [0, 0.095, 0]);
  for (let i = -2; i <= 2; i++) {
    addMesh(main, new THREE.BoxGeometry(0.014, 0.13, 0.014), woodDarkM, [i * 0.098, 0.10, -0.112]);
  }
  const mainRoof = buildKoreanRoof({
    width: 0.56,
    depth: 0.34,
    height: 0.145,
    ridgeRatio: 0.58,
    eaveLift: 0.036,
    sag: 0.026,
    tileMat: tileM,
    ribCount: 9,
  });
  mainRoof.position.y = 0.162;
  main.add(mainRoof);
  g.add(main);

  // 사랑채 행랑(ㄱ자 꺾임) + 황토 돌담장 + 기와 얹은 솟을대문
  addMesh(g, makeBeveledBox(0.24, 0.095, 0.14, 0.004), wallM, [-0.26, 0.075, -0.14]);
  const sideRoof = buildKoreanRoof({ width: 0.30, depth: 0.20, height: 0.088, tileMat: tileM, ribCount: 6 });
  sideRoof.position.set(-0.26, 0.122, -0.14);
  g.add(sideRoof);
  // 황토 돌담장
  addMesh(g, makeBeveledBox(0.42, 0.056, 0.026, 0.004), mudWallM, [0.06, 0.056, -0.22]);
  addMesh(g, makeBeveledBox(0.44, 0.014, 0.038, 0.003), tileM, [0.06, 0.090, -0.22]);

  // 2) 둥글고 포근한 짚신 모양 초가집 (오른쪽)
  const choga = new THREE.Group();
  choga.position.set(0.27, 0.028, 0.04);
  addMesh(choga, makeBeveledBox(0.22, 0.092, 0.16, 0.005), wallM, [0, 0.046, 0]);
  addMesh(choga, new THREE.BoxGeometry(0.05, 0.06, 0.165), woodDarkM, [0, 0.042, 0]);
  // 둥근 황금빛 초가지붕(로프트 돔)
  addMesh(choga, new THREE.SphereGeometry(0.155, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), thatchM, [0, 0.082, 0], undefined, [1.05, 0.72, 0.85]);
  addMesh(choga, makeRoundedBox(0.18, 0.026, 0.042, 0.012, 0.004, 5), thatchM, [0, 0.192, 0]);
  g.add(choga);

  // 3) 하회마을 삼신당 고목 느티나무
  addMesh(g, new THREE.CylinderGeometry(0.016, 0.024, 0.11, 7), woodDarkM, [0.24, 0.082, -0.16]);
  addMesh(g, makeFoliagePuff(0.095, 2301, 1.25, 0.82, 1.15, 0.22), PAL.leafMid(), [0.24, 0.175, -0.16], undefined, undefined, 0);

  return g;
}

// 24. 문경새재 관문 (제1관문 주흘관 — 협곡 화강암 성벽 + 홍예 아치 성문 + 웅장한 팔작 문루)
export function buildMungyeongSaejae(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.granite();
  const stoneLightM = PAL.limestone();
  const redM = PAL.hanokRed();
  const greenM = PAL.hanokGreen();
  const tileM = PAL.hanokTile();
  const roadM = PAL.sandstone();

  // 협곡 황톳길 바닥 + 양옆 울창한 조령산 산비탈 암반과 숲
  addMesh(g, makeBeveledBox(0.92, 0.024, 0.50, 0.005), roadM, [0, 0.012, 0]);
  for (const sx of [-1, 1]) {
    addMesh(g, makeFoliagePuff(0.165, 2400 + (sx > 0 ? 1 : 0), 0.95, 1.25, 1.15, 0.24), PAL.grass(), [sx * 0.42, 0.11, 0.02], undefined, undefined, 0);
    addMesh(g, makeFoliagePuff(0.095, 2405 + (sx > 0 ? 1 : 0), 1.0, 1.0, 0.95, 0.26), PAL.graniteDark(), [sx * 0.38, 0.08, -0.11], undefined, undefined, 0);
  }

  // 중앙 석축 육축(홍예 아치 성문) + 양측 성벽
  addMesh(g, makeArchSpanGeo(0.42, 0.22, 0.24, 0.088, 0.078, 14), stoneM, [0, 0.024, 0]);
  // 아치 테두리 홍예석 강조
  const archRim = new THREE.TorusGeometry(0.088, 0.012, 6, 16, Math.PI);
  addMesh(g, archRim, stoneLightM, [0, 0.102, -0.122]);
  addMesh(g, archRim.clone(), stoneLightM, [0, 0.102, 0.122]);
  // 붉은 나무 성문 짝(살짝 열린 연출)
  for (const sx of [-1, 1]) {
    addMesh(g, makeBeveledBox(0.068, 0.125, 0.014, 0.002), redM, [sx * 0.056, 0.088, -0.02], [0, sx * 0.45, 0]);
  }

  // 좌·우로 산비탈을 타고 오르는 성벽 + 여장(성가퀴)
  for (const sx of [-1, 1]) {
    addMesh(g, makeBeveledBox(0.24, 0.175, 0.16, 0.006), stoneM, [sx * 0.31, 0.112, 0.02], [0, 0, sx * 0.12]);
    for (let i = 0; i < 4; i++) {
      addMesh(g, makeBeveledBox(0.044, 0.042, 0.024, 0.003), stoneLightM, [sx * (0.23 + i * 0.058), 0.215 + i * 0.008, -0.048]);
    }
  }

  // 상단 2층 문루(정면 3칸 × 측면 2칸 주흘관 누각 + 팔작 기와지붕)
  addMesh(g, makeBeveledBox(0.36, 0.115, 0.19, 0.005), PAL.ivory(), [0, 0.30, 0]);
  for (let i = 0; i < 4; i++) {
    const x = -0.165 + i * 0.11;
    for (const sz of [-0.095, 0.095]) {
      addMesh(g, new THREE.CylinderGeometry(0.010, 0.011, 0.125, 8), redM, [x, 0.305, sz]);
    }
  }
  addMesh(g, makeBeveledBox(0.39, 0.024, 0.215, 0.004), greenM, [0, 0.370, 0]);
  // '주흘관' 현판 포인트
  addMesh(g, makeBeveledBox(0.085, 0.032, 0.012, 0.002), PAL.steelDark(), [0, 0.352, -0.112]);

  const roof = buildKoreanRoof({
    width: 0.56,
    depth: 0.34,
    height: 0.165,
    ridgeRatio: 0.54,
    eaveLift: 0.048,
    sag: 0.034,
    tileMat: tileM,
    ribCount: 10,
  });
  roof.position.y = 0.382;
  g.add(roof);

  // 산비탈 소나무·단풍나무
  for (const [tx, ty, tz, s] of [
    [-0.41, 0.25, -0.06, 241],
    [0.42, 0.25, 0.06, 242],
    [-0.36, 0.22, 0.10, 243],
  ]) {
    addMesh(g, makeFoliagePuff(0.055, s, 1.1, 0.9, 1.0, 0.22), s === 242 ? PAL.leafMid() : PAL.leafDark(), [tx, ty, tz], undefined, undefined, 0);
  }

  return g;
}

// 25. 여수·남도 벚꽃길 (만개한 연분홍 벚꽃 터널 산책로 + 돌산대교 붉은 사장교 실루엣 + 남해 바다)
export function buildYeosuCherry(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x287ea6);
  const pathM = PAL.cream();
  const grassM = PAL.grass();
  const trunkM = PAL.woodDark();
  const cherry1 = PAL.cherryPink();
  const cherry2 = PAL.cherryDeep();
  const whiteBlossom = stdMat(0xfbe4ec, { roughness: 0.84, metalness: 0.0 });
  const redBridgeM = PAL.redSteel();

  // 해안 산책로 + 남해 바다 기단
  addMesh(g, makeRoundedBox(0.92, 0.024, 0.58, 0.07, 0.004, 8), seaM, [0, 0.012, 0]);
  addMesh(g, makeRoundedBox(0.84, 0.032, 0.30, 0.06, 0.005, 8), grassM, [0, 0.026, 0.11]);
  // 구불구불한 돌 산책길
  const pathPts = [
    new THREE.Vector3(-0.38, 0.044, 0.14),
    new THREE.Vector3(-0.14, 0.044, 0.08),
    new THREE.Vector3(0.14, 0.044, 0.14),
    new THREE.Vector3(0.38, 0.044, 0.09),
  ];
  addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pathPts), 20, 0.048, 6, false), pathM, undefined, undefined, [1, 0.14, 1]);

  // 벚꽃나무 터널 8그루 (양쪽에서 가지가 아치처럼 뻗어 풍성한 연분홍 구름 형성!)
  const treeCoords: Array<[number, number, number]> = [
    [-0.32, 0.04, 251], [-0.30, 0.21, 252],
    [-0.10, 0.01, 253], [-0.08, 0.19, 254],
    [0.12, 0.04, 255], [0.14, 0.22, 256],
    [0.32, 0.01, 257], [0.33, 0.18, 258],
  ];
  for (let i = 0; i < treeCoords.length; i++) {
    const [tx, tz, s] = treeCoords[i];
    const lean = tz < 0.11 ? 0.035 : -0.035;
    addStrut(g, new THREE.Vector3(tx, 0.042, tz), new THREE.Vector3(tx, 0.145, tz + lean), 0.008, trunkM, 0.014, 6);
    const mat = i % 3 === 0 ? whiteBlossom : i % 2 === 0 ? cherry1 : cherry2;
    addMesh(g, makeFoliagePuff(0.088, s, 1.25, 0.78, 1.15, 0.24), mat, [tx, 0.185, tz + lean * 1.4], undefined, undefined, 0);
    addMesh(g, makeFoliagePuff(0.056, s + 50, 1.1, 0.75, 1.1, 0.22), cherry2, [tx + 0.035, 0.21, tz + lean], undefined, undefined, 0);
  }

  // 뒤편 바다 위 여수 돌산대교 붉은 사장교 실루엣!
  addMesh(g, makeBeveledBox(0.76, 0.014, 0.044, 0.002), PAL.white(), [0, 0.082, -0.17]);
  for (const px of [-0.18, 0.18]) {
    addStrut(g, new THREE.Vector3(px, 0.022, -0.195), new THREE.Vector3(px, 0.275, -0.172), 0.008, redBridgeM, 0.010, 6);
    addStrut(g, new THREE.Vector3(px, 0.022, -0.145), new THREE.Vector3(px, 0.275, -0.168), 0.008, redBridgeM, 0.010, 6);
    addMesh(g, new THREE.BoxGeometry(0.012, 0.010, 0.032), redBridgeM, [px, 0.21, -0.17]);
    // 사장교 부채꼴 케이블
    for (let k = 1; k <= 4; k++) {
      for (const dir of [-1, 1]) {
        addStrut(g, new THREE.Vector3(px, 0.26 - k * 0.014, -0.17), new THREE.Vector3(px + dir * k * 0.042, 0.086, -0.17), 0.0022, PAL.white(), 0.0022, 4);
      }
    }
  }

  return g;
}

// 26. 제주 한라산 돌하르방 (화산 백록담 눈 덮인 능선 + 조각감 뚜렷한 현무암 돌하르방 + 유채꽃·감귤)
export function buildJejuHallasan(): THREE.Group {
  const g = new THREE.Group();
  const basaltM = stdMat(0x5c6066, { roughness: 0.86, metalness: 0.0 });
  const basaltLightM = stdMat(0x838890, { roughness: 0.84, metalness: 0.0 });
  const grassM = PAL.grass();
  const lakeM = PAL.water(0x3a94b8);
  const canolaM = stdMat(0xf4d23c, { roughness: 0.82, metalness: 0.0 });
  const orangeM = PAL.peanutOrangeMatte();

  // 제주 화산섬 기단 + 유채꽃밭
  addMesh(g, new THREE.CylinderGeometry(0.45, 0.48, 0.028, 28), grassM, [0, 0.014, 0], undefined, [1.08, 1, 0.92]);
  for (let i = 0; i < 7; i++) {
    const a = -1.0 + i * 0.34;
    addMesh(g, makeFoliagePuff(0.054, 2600 + i, 1.35, 0.42, 1.15, 0.22), canolaM, [Math.sin(a) * 0.29, 0.040, -0.21 + Math.cos(a) * 0.06], undefined, undefined, 0);
  }

  // 뒤편 한라산 화산체 + 백록담 분화구 호수 + 정상 암벽 능선!
  const volPts: THREE.Vector2[] = [
    new THREE.Vector2(0.40, 0.028),
    new THREE.Vector2(0.32, 0.14),
    new THREE.Vector2(0.22, 0.26),
    new THREE.Vector2(0.138, 0.345),
    new THREE.Vector2(0.105, 0.360),
    new THREE.Vector2(0.082, 0.315),
    new THREE.Vector2(0.002, 0.312),
  ];
  addMesh(g, new THREE.LatheGeometry(volPts, 16), PAL.leafDark(), [0.06, 0, 0.08], undefined, [1.1, 1, 0.85], 0);
  addMesh(g, new THREE.TorusGeometry(0.112, 0.018, 6, 16), PAL.limestone(), [0.06, 0.345, 0.08], [Math.PI / 2, 0, 0], [1.1, 0.85, 1]);
  addMesh(g, new THREE.CylinderGeometry(0.075, 0.075, 0.012, 16), lakeM, [0.06, 0.320, 0.08]);

  // 앞쪽 주인공: 현무암 조각 돌하르방! (존재감 있게 1.16배 확대 — 90px에서도 벙거지 모자·왕눈·주먹코 선명!)
  const haru = new THREE.Group();
  haru.position.set(-0.14, 0.028, -0.10);
  haru.rotation.y = 0.22;
  haru.scale.setScalar(1.16);
  // 사각 현무암 좌대
  addMesh(haru, makeBeveledBox(0.20, 0.045, 0.18, 0.006), basaltM, [0, 0.022, 0]);
  // 통통한 원통 몸체(어깨·배)
  addMesh(haru, new THREE.CylinderGeometry(0.086, 0.098, 0.26, 16), basaltM, [0, 0.172, 0], undefined, [1.06, 1, 0.88], 0.9);
  // 배 위에 올린 양팔과 둥근 손(한 손은 위, 한 손은 아래!)
  addMesh(haru, makeRoundedBox(0.064, 0.046, 0.042, 0.016, 0.006, 5), basaltLightM, [-0.038, 0.215, -0.078], [0, 0.25, 0.14]);
  addMesh(haru, makeRoundedBox(0.064, 0.046, 0.042, 0.016, 0.006, 5), basaltLightM, [0.042, 0.165, -0.078], [0, -0.25, -0.14]);
  // 얼굴(살짝 각진 둥근 두상)
  addMesh(haru, new THREE.SphereGeometry(0.088, 16, 14), basaltM, [0, 0.355, 0], undefined, [1.0, 1.14, 0.94], 0.9);
  // 특징적인 왕눈 2개 + 뭉툭한 큰 주먹코 + 다문 입
  for (const sx of [-1, 1]) {
    addMesh(haru, new THREE.SphereGeometry(0.024, 12, 10), basaltLightM, [sx * 0.036, 0.372, -0.075], undefined, [1.1, 0.85, 0.65]);
    addMesh(haru, new THREE.SphereGeometry(0.012, 8, 6), basaltM, [sx * 0.036, 0.372, -0.090]);
    // 큰 귀
    addMesh(haru, new THREE.SphereGeometry(0.022, 8, 6), basaltLightM, [sx * 0.088, 0.352, -0.005], undefined, [0.45, 1.35, 0.75]);
  }
  addMesh(haru, new THREE.SphereGeometry(0.026, 12, 10), basaltLightM, [0, 0.338, -0.088], undefined, [1.05, 1.25, 0.92]);
  addMesh(haru, makeRoundedBox(0.048, 0.012, 0.016, 0.005, 0.002, 4), basaltLightM, [0, 0.296, -0.082]);
  // 시그니처 버섯 모양 벙거지 갓 모자!
  addMesh(haru, new THREE.CylinderGeometry(0.118, 0.112, 0.024, 18), basaltLightM, [0, 0.432, 0]);
  addMesh(haru, new THREE.SphereGeometry(0.094, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), basaltM, [0, 0.440, 0], undefined, [1, 0.92, 1]);
  g.add(haru);

  // 옆 감귤나무(초록 잎 + 주황 귤 알갱이!)
  addMesh(g, new THREE.CylinderGeometry(0.009, 0.013, 0.075, 6), PAL.woodDark(), [0.26, 0.065, -0.14]);
  addMesh(g, makeFoliagePuff(0.072, 2650, 1.1, 0.9, 1.1, 0.2), PAL.leafMid(), [0.26, 0.135, -0.14], undefined, undefined, 0);
  for (const [ox, oy, oz] of [
    [0.21, 0.14, -0.20], [0.28, 0.16, -0.21], [0.31, 0.12, -0.16], [0.24, 0.18, -0.14],
  ]) {
    addMesh(g, new THREE.SphereGeometry(0.014, 7, 6), orangeM, [ox, oy, oz]);
  }

  return g;
}
