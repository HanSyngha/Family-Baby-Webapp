// 해외 명소 1부: 중동·유럽 15종 (Pass 2 대폭 업그레이드)
// 두바이 부르즈 할리파, 두브로브니크 성벽, 플리트비체 폭포, 자그레브 대성당, 취리히 그로스뮌스터,
// 루체른 카펠교, 융프라우 산악열차 역, 이스탄불 블루모스크, 이스탄불 갈라타탑,
// 바르셀로나 사그라다 파밀리아, 세비야 스페인광장, 론다 누에보 다리, 그라나다 알람브라,
// 코르도바 메스키타, 마드리드 왕궁.

import * as THREE from 'three';
import {
  PAL,
  addMesh,
  addStrut,
  buildRibbedDome,
  makeArchSpanGeo,
  makeBeveledBox,
  makeFoliagePuff,
  makeGableRoof,
  makeHipRoof,
  makeRoundedBox,
  stdMat,
} from './kit';

// 27. 두바이 부르즈 할리파 (Y자 평면 + 나선형 26단 계단식 세트백 + 바늘 첨탑 + 두바이 분수 아크)
export function buildBurjKhalifa(): THREE.Group {
  const g = new THREE.Group();
  const glassM = PAL.windowSilver();
  const steelM = PAL.chrome();
  const silverM = PAL.steelLight();
  const lakeM = PAL.water(0x289cc4);
  const foamM = PAL.foam();
  const podiumM = PAL.ivory();

  // 두바이 분수 호수 + 원형 포디움 + 춤추는 분수 물줄기 아크 6개
  addMesh(g, new THREE.CylinderGeometry(0.32, 0.34, 0.018, 28), lakeM, [0, 0.009, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.18, 0.20, 0.032, 24), podiumM, [0, 0.025, 0]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const pts = [
      new THREE.Vector3(Math.cos(a) * 0.21, 0.022, Math.sin(a) * 0.21),
      new THREE.Vector3(Math.cos(a) * 0.25, 0.095, Math.sin(a) * 0.25),
      new THREE.Vector3(Math.cos(a) * 0.29, 0.022, Math.sin(a) * 0.29),
    ];
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.0055, 5, false), foamM);
  }

  // 중앙 육각 코어
  addMesh(g, new THREE.CylinderGeometry(0.022, 0.048, 0.86, 6), glassM, [0, 0.45, 0]);

  // 3개 Y자 날개 나선형 계단식 세트백 + 수평 스팬드럴 링
  for (let wing = 0; wing < 3; wing++) {
    const baseAng = (wing / 3) * Math.PI * 2;
    const dx = Math.cos(baseAng);
    const dz = Math.sin(baseAng);
    const tiers: Array<[number, number, number]> = [
      [0.125, 0.14 + wing * 0.028, 0.040],
      [0.095, 0.27 + wing * 0.038, 0.036],
      [0.068, 0.43 + wing * 0.045, 0.032],
      [0.044, 0.60 + wing * 0.052, 0.026],
      [0.024, 0.74 + wing * 0.048, 0.019],
    ];
    for (const [dist, h, rad] of tiers) {
      addMesh(g, new THREE.CylinderGeometry(rad * 0.92, rad, h, 14), glassM, [dx * dist, 0.03 + h * 0.5, dz * dist]);
      addMesh(g, new THREE.CylinderGeometry(rad * 0.98, rad * 0.98, 0.010, 14), steelM, [dx * dist, 0.03 + h, dz * dist]);
      addMesh(g, new THREE.TorusGeometry(rad * 0.96, 0.0028, 4, 14), silverM, [dx * dist, 0.03 + h * 0.55, dz * dist], [Math.PI / 2, 0, 0]);
      addStrut(
        g,
        new THREE.Vector3(dx * (dist + rad), 0.03, dz * (dist + rad)),
        new THREE.Vector3(dx * (dist + rad * 0.92), 0.03 + h, dz * (dist + rad * 0.92)),
        0.0030,
        silverM,
        0.0030,
        5,
      );
    }
  }

  // 상단 3단 망원경식 첨탑
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.022, 0.12, 12), silverM, [0, 0.93, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.008, 0.013, 0.10, 10), steelM, [0, 1.04, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.002, 0.007, 0.14, 8), steelM, [0, 1.15, 0]);

  return g;
}

// 28. 두브로브니크 성벽 (아드리아해 사파이어 절벽 위 석회암 성벽 + 민체타 망루 + 선명한 모임지붕 구시가지)
export function buildDubrovnikWalls(): THREE.Group {
  const g = new THREE.Group();
  const seaM = PAL.water(0x186a9e);
  const foamM = PAL.foam();
  const cliffM = PAL.limestone();
  const wallM = PAL.cream();
  const terra1 = PAL.terracotta();
  const terra2 = stdMat(0xd67448, { roughness: 0.74, metalness: 0.0 });
  const woodM = PAL.woodDark();

  addMesh(g, makeRoundedBox(0.94, 0.022, 0.74, 0.08, 0.004, 8), seaM, [0, 0.011, 0]);
  addMesh(g, makeRoundedBox(0.76, 0.10, 0.56, 0.09, 0.012, 8), cliffM, [0, 0.068, 0.03]);
  addMesh(g, makeRoundedBox(0.80, 0.007, 0.60, 0.09, 0.002, 8), foamM, [0, 0.025, 0.03]);

  // 석회암 성벽 + 성가퀴(머론)
  addMesh(g, makeBeveledBox(0.68, 0.135, 0.48, 0.010), wallM, [0, 0.175, 0.03]);
  for (let i = -5; i <= 5; i++) {
    addMesh(g, new THREE.BoxGeometry(0.036, 0.024, 0.022), wallM, [i * 0.062, 0.252, -0.205]);
    addMesh(g, new THREE.BoxGeometry(0.036, 0.024, 0.022), wallM, [i * 0.062, 0.252, 0.265]);
  }

  // 민체타 탑 + 보카르 요새
  const addRoundFort = (x: number, z: number, r: number, h: number) => {
    addMesh(g, new THREE.CylinderGeometry(r * 0.94, r * 1.06, h, 18), wallM, [x, 0.11 + h * 0.5, z]);
    addMesh(g, new THREE.CylinderGeometry(r * 1.06, r * 0.95, 0.026, 18), cliffM, [x, 0.11 + h + 0.012, z]);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      addMesh(g, new THREE.BoxGeometry(0.020, 0.024, 0.018), wallM, [x + Math.cos(a) * r, 0.11 + h + 0.035, z + Math.sin(a) * r], [0, -a, 0]);
    }
  };
  addRoundFort(-0.31, 0.23, 0.095, 0.29);
  addRoundFort(0.32, -0.18, 0.074, 0.19);

  // 테라코타 모임지붕 구시가지 주택 군락(makeHipRoof로 정밀한 아드리아해 지붕!)
  const houses: Array<[number, number, number, number, number, boolean]> = [
    [-0.14, -0.07, 0.16, 0.10, 0.11, true],
    [0.06, -0.09, 0.17, 0.11, 0.10, false],
    [0.21, 0.03, 0.13, 0.12, 0.13, true],
    [-0.08, 0.09, 0.19, 0.13, 0.12, false],
    [0.10, 0.14, 0.16, 0.12, 0.11, true],
    [-0.19, 0.13, 0.12, 0.11, 0.10, false],
  ];
  for (const [hx, hz, hw, hh, hd, alt] of houses) {
    addMesh(g, makeBeveledBox(hw, hh, hd, 0.004), PAL.ivory(), [hx, 0.23 + hh * 0.5, hz]);
    addMesh(g, makeHipRoof(hw + 0.014, 0.064, hd + 0.014), alt ? terra1 : terra2, [hx, 0.23 + hh, hz]);
  }
  // 스트라둔 종탑 + 청록 돔 + 구항구 돌부두·작은 요트
  addMesh(g, makeBeveledBox(0.054, 0.20, 0.054, 0.004), wallM, [0.02, 0.34, 0.03]);
  addMesh(g, new THREE.SphereGeometry(0.030, 10, 8), PAL.copperGreen(), [0.02, 0.452, 0.03]);
  addMesh(g, new THREE.BoxGeometry(0.044, 0.068, 0.020), woodM, [-0.04, 0.15, -0.212]);
  // 앞바다 작은 흰 돛단배
  addMesh(g, makeBeveledBox(0.048, 0.014, 0.022, 0.004), PAL.white(), [0.22, 0.028, -0.30], [0, 0.4, 0]);
  addMesh(g, makeGableRoof(0.004, 0.065, 0.042, true), PAL.white(), [0.22, 0.035, -0.30], [0, 0.4, 0]);

  return g;
}

// 29. 플리트비체 폭포 (계단식 석회화 절벽 + 다줄기 하얀 폭포 + 청록 호수 + 통나무 데크)
export function buildPlitviceFalls(): THREE.Group {
  const g = new THREE.Group();
  const travertineM = PAL.limestone();
  const cliffDarkM = PAL.granite();
  const lakeTopM = PAL.water(0x28a4aa);
  const lakeMidM = PAL.waterTurquoise();
  const lakeBotM = PAL.water(0x2d8fb2);
  const foamM = PAL.foam();
  const woodM = PAL.wood();
  const leaves = [PAL.leafDark(), PAL.leafMid(), PAL.leafLight()];

  addMesh(g, makeRoundedBox(0.92, 0.036, 0.72, 0.08, 0.006, 8), lakeBotM, [0, 0.018, 0]);
  addMesh(g, makeRoundedBox(0.80, 0.16, 0.44, 0.09, 0.012, 8), travertineM, [0.02, 0.10, 0.11]);
  addMesh(g, makeRoundedBox(0.68, 0.022, 0.32, 0.07, 0.004, 8), lakeMidM, [0.02, 0.182, 0.11]);
  addMesh(g, makeRoundedBox(0.60, 0.24, 0.24, 0.07, 0.012, 8), cliffDarkM, [-0.04, 0.28, 0.22]);
  addMesh(g, makeRoundedBox(0.48, 0.020, 0.15, 0.05, 0.004, 6), lakeTopM, [-0.04, 0.402, 0.22]);

  const addWaterfall = (x: number, yTop: number, zTop: number, yBot: number, zBot: number, rad: number, seed: number) => {
    const pts = [
      new THREE.Vector3(x, yTop, zTop),
      new THREE.Vector3(x, yTop - 0.02, zTop - 0.028),
      new THREE.Vector3(x, (yTop + yBot) * 0.5, (zTop + zBot) * 0.5 - 0.015),
      new THREE.Vector3(x, yBot, zBot),
    ];
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, rad, 5, false), foamM);
    addMesh(g, makeFoliagePuff(rad * 1.9, seed, 1.4, 0.65, 1.2, 0.25), foamM, [x, yBot + 0.012, zBot - 0.01], undefined, undefined, 0);
  };
  for (let i = 0; i < 4; i++) addWaterfall(-0.20 + i * 0.11, 0.405, 0.12, 0.19, 0.06, 0.016, 2900 + i);
  for (let i = 0; i < 6; i++) addWaterfall(-0.28 + i * 0.115, 0.186, -0.09, 0.036, -0.15, 0.017, 2920 + i);

  for (let i = 0; i < 14; i++) {
    const u = i / 13;
    const x = -0.34 + u * 0.68;
    const z = -0.24 + Math.sin(u * Math.PI) * 0.055;
    addMesh(g, makeBeveledBox(0.044, 0.010, 0.056, 0.002), woodM, [x, 0.044, z], [0, Math.cos(u * Math.PI) * 0.15, 0]);
  }

  const trees: Array<[number, number, number, number]> = [
    [-0.36, 0.24, 0.16, 0.075], [-0.28, 0.44, 0.24, 0.078],
    [0.22, 0.44, 0.23, 0.076], [0.35, 0.24, 0.12, 0.072],
    [-0.38, 0.14, -0.04, 0.065], [0.39, 0.15, -0.05, 0.068],
    [-0.04, 0.44, 0.28, 0.072], [0.12, 0.45, 0.26, 0.064],
  ];
  for (let i = 0; i < trees.length; i++) {
    const [tx, ty, tz, tr] = trees[i];
    addMesh(g, makeFoliagePuff(tr, 2950 + i, 1.15, 0.92, 1.1, 0.24), leaves[i % 3], [tx, ty, tz], undefined, undefined, 0);
  }
  return g;
}

// 30. 자그레브 대성당 (정밀 박공 지붕 + 대칭 네오고딕 투각 쌍첨탑 + 장미창·부벽 + 광장 성모 분수대)
export function buildZagrebCathedral(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.cream();
  const stoneDarkM = PAL.sandstone();
  const roofSlateM = PAL.hanokTile();
  const roseM = PAL.windowBlue();
  const goldM = PAL.gold();

  addMesh(g, makeBeveledBox(0.68, 0.026, 0.86, 0.006), PAL.concrete(), [0, 0.013, 0]);

  // 주 신랑 + 좌우 측랑 + 정밀 대칭 슬레이트 박공 지붕(makeGableRoof!)
  addMesh(g, makeBeveledBox(0.32, 0.28, 0.54, 0.006), stoneM, [0, 0.165, 0.08]);
  addMesh(g, makeBeveledBox(0.42, 0.15, 0.48, 0.005), stoneDarkM, [0, 0.10, 0.08]);
  addMesh(g, makeGableRoof(0.34, 0.155, 0.56, true), roofSlateM, [0, 0.305, 0.08]);
  // 후면 반원 앱스(제단부)
  addMesh(g, new THREE.CylinderGeometry(0.145, 0.15, 0.27, 14), stoneM, [0, 0.16, 0.35]);
  addMesh(g, new THREE.ConeGeometry(0.152, 0.14, 14), roofSlateM, [0, 0.365, 0.35]);

  // 측면 플라잉 버트레스 6쌍 + 뾰족 창 + 지붕 소첨탑
  for (let i = -2; i <= 3; i++) {
    const z = -0.10 + i * 0.095;
    for (const sx of [-1, 1]) {
      addMesh(g, makeBeveledBox(0.036, 0.26, 0.026, 0.003), stoneDarkM, [sx * 0.185, 0.155, z]);
      addMesh(g, new THREE.ConeGeometry(0.018, 0.068, 4), stoneM, [sx * 0.185, 0.32, z]);
      addMesh(g, new THREE.BoxGeometry(0.010, 0.11, 0.032), roseM, [sx * 0.162, 0.19, z + 0.045]);
    }
  }

  // 정면 네오고딕 파사드 + 3단 아치 포털 + 정밀 장미창 바퀴살
  addMesh(g, makeBeveledBox(0.36, 0.32, 0.08, 0.005), stoneM, [0, 0.185, -0.20]);
  addMesh(g, makeGableRoof(0.16, 0.135, 0.065, true), stoneDarkM, [0, 0.34, -0.215]);
  addMesh(g, new THREE.CylinderGeometry(0.052, 0.052, 0.016, 18), roseM, [0, 0.255, -0.244], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.TorusGeometry(0.052, 0.008, 6, 18), stoneDarkM, [0, 0.255, -0.248]);
  for (let i = 0; i < 6; i++) {
    addMesh(g, new THREE.BoxGeometry(0.004, 0.096, 0.010), stoneM, [0, 0.255, -0.250], [0, 0, (i / 6) * Math.PI]);
  }
  addMesh(g, makeArchSpanGeo(0.12, 0.135, 0.044, 0.040, 0.058, 12), stoneDarkM, [0, 0.026, -0.252]);

  // 하늘을 찌르는 대칭 쌍둥이 고딕 첨탑 + 8각 리브 + 소첨탑 군락 + 황금 십자가
  for (const sx of [-1, 1]) {
    const tx = sx * 0.148;
    const tz = -0.20;
    addMesh(g, makeBeveledBox(0.118, 0.42, 0.118, 0.005), stoneM, [tx, 0.236, tz]);
    for (const ry of [0.16, 0.30, 0.44]) {
      addMesh(g, makeBeveledBox(0.132, 0.014, 0.132, 0.002), stoneDarkM, [tx, ry, tz]);
    }
    addMesh(g, new THREE.CylinderGeometry(0.056, 0.064, 0.16, 8), stoneDarkM, [tx, 0.525, tz]);
    for (const cx of [-0.050, 0.050]) {
      for (const cz of [-0.050, 0.050]) {
        addMesh(g, new THREE.ConeGeometry(0.015, 0.105, 4), stoneM, [tx + cx, 0.495, tz + cz]);
      }
    }
    addMesh(g, new THREE.ConeGeometry(0.054, 0.38, 8), stoneM, [tx, 0.795, tz]);
    // 첨탑 8각 리브 & 수평 왕관 띠 3단
    for (let k = 0; k < 3; k++) {
      const y = 0.62 + k * 0.11;
      const r = 0.052 * (1 - k * 0.28);
      addMesh(g, new THREE.TorusGeometry(r, 0.005, 5, 12), stoneDarkM, [tx, y, tz], [Math.PI / 2, 0, 0]);
    }
    addMesh(g, new THREE.CylinderGeometry(0.003, 0.004, 0.058, 6), goldM, [tx, 1.005, tz]);
    addMesh(g, new THREE.BoxGeometry(0.030, 0.005, 0.005), goldM, [tx, 1.015, tz]);
  }

  // 앞 광장 성모 마리아 황금 기둥 분수대(카프톨 광장 시그니처!)
  addMesh(g, new THREE.CylinderGeometry(0.072, 0.078, 0.024, 16), PAL.limestone(), [0, 0.038, -0.36]);
  addMesh(g, new THREE.CylinderGeometry(0.058, 0.058, 0.014, 14), PAL.water(0x3ba0c2), [0, 0.048, -0.36]);
  addMesh(g, new THREE.CylinderGeometry(0.010, 0.014, 0.14, 10), stoneDarkM, [0, 0.115, -0.36]);
  addMesh(g, new THREE.SphereGeometry(0.014, 8, 6), goldM, [0, 0.195, -0.36]);

  return g;
}

// 31. 취리히 그로스뮌스터 (정밀 붉은 박공지붕 + 로마네스크 사암 쌍둥이 탑 + 팔각 종루·청록 돔)
export function buildGrossmunster(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.sandstone();
  const stoneLightM = PAL.cream();
  const roofRedM = PAL.terracotta();
  const copperM = PAL.copperGreen();
  const darkM = PAL.windowDark();

  addMesh(g, makeBeveledBox(0.68, 0.028, 0.76, 0.006), PAL.granite(), [0, 0.014, 0]);

  // 로마네스크 본당 + 정밀 대칭 붉은 기와 박공 지붕(makeGableRoof!) + 중앙 작은 청록 첨탑
  addMesh(g, makeBeveledBox(0.36, 0.28, 0.50, 0.006), stoneM, [0, 0.168, 0.08]);
  addMesh(g, makeGableRoof(0.39, 0.155, 0.52, true), roofRedM, [0, 0.308, 0.08]);
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.020, 0.09, 6), copperM, [0, 0.49, 0.16]);
  addMesh(g, new THREE.ConeGeometry(0.020, 0.11, 6), copperM, [0, 0.585, 0.16]);

  // 쌍둥이 사암 탑 + 팔각 개방 종루 + 청록 구리 돔
  for (const sx of [-1, 1]) {
    const tx = sx * 0.145;
    const tz = -0.18;
    addMesh(g, makeBeveledBox(0.155, 0.52, 0.155, 0.005), stoneLightM, [tx, 0.288, tz]);
    for (const cy of [0.19, 0.35, 0.53]) {
      addMesh(g, makeBeveledBox(0.172, 0.018, 0.172, 0.003), stoneM, [tx, cy, tz]);
    }
    for (const wy of [0.26, 0.44]) {
      for (const ox of [-0.028, 0.028]) {
        addMesh(g, new THREE.BoxGeometry(0.022, 0.068, 0.160), darkM, [tx + ox, wy, tz]);
      }
    }
    for (const cx of [-0.068, 0.068]) {
      for (const cz of [-0.068, 0.068]) {
        addMesh(g, new THREE.ConeGeometry(0.018, 0.068, 4), stoneM, [tx + cx, 0.578, tz + cz]);
      }
    }
    addMesh(g, new THREE.CylinderGeometry(0.066, 0.070, 0.145, 8), stoneLightM, [tx, 0.62, tz]);
    addMesh(g, new THREE.CylinderGeometry(0.072, 0.072, 0.018, 8), stoneM, [tx, 0.695, tz]);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      addMesh(g, new THREE.BoxGeometry(0.022, 0.088, 0.014), darkM, [tx + Math.cos(a) * 0.064, 0.62, tz + Math.sin(a) * 0.064], [0, -a, 0]);
    }
    const dome = buildRibbedDome({
      radius: 0.066,
      height: 0.085,
      drumHeight: 0.015,
      ribs: 8,
      latheSegs: 16,
      domeMat: copperM,
      ribMat: stoneLightM,
      finialMat: PAL.gold(),
    });
    dome.position.set(tx, 0.70, tz);
    g.add(dome);
  }
  addMesh(g, makeBeveledBox(0.15, 0.34, 0.12, 0.005), stoneM, [0, 0.195, -0.18]);
  addMesh(g, new THREE.CylinderGeometry(0.036, 0.036, 0.016, 14), PAL.windowBlue(), [0, 0.25, -0.244], [Math.PI / 2, 0, 0]);

  return g;
}

// 32. 루체른 카펠교 (정밀 대칭 목조 박공 지붕 다리 + 붉은 제라늄 꽃 상자 + 팔각 석조 바서투름)
export function buildKapellbrucke(): THREE.Group {
  const g = new THREE.Group();
  const riverM = PAL.water(0x2d8bb0);
  const woodM = PAL.wood();
  const woodDarkM = PAL.woodDark();
  const roofM = stdMat(0x9b523b, { roughness: 0.76, metalness: 0.0 });
  const stoneM = PAL.limestone();
  const flowerRedM = PAL.redSteel();
  const leafM = PAL.leafMid();

  addMesh(g, makeRoundedBox(0.96, 0.024, 0.56, 0.06, 0.004, 8), riverM, [0, 0.012, 0]);

  const addBridgeSegment = (pA: THREE.Vector3, pB: THREE.Vector3) => {
    const dir = new THREE.Vector3().subVectors(pB, pA);
    const len = dir.length();
    const ang = Math.atan2(dir.x, dir.z);
    const segG = new THREE.Group();
    segG.position.copy(pA).add(pB).multiplyScalar(0.5);
    segG.rotation.y = ang;

    const nPiles = Math.max(2, Math.round(len / 0.11));
    for (let i = 0; i <= nPiles; i++) {
      const z = -len * 0.5 + (i / nPiles) * len;
      for (const sx of [-0.036, 0.036]) {
        addMesh(segG, new THREE.CylinderGeometry(0.007, 0.008, 0.065, 6), woodDarkM, [sx, 0.045, z]);
      }
    }
    addMesh(segG, makeBeveledBox(0.095, 0.016, len, 0.003), woodM, [0, 0.082, 0]);
    for (const sx of [-0.044, 0.044]) {
      addMesh(segG, new THREE.BoxGeometry(0.008, 0.032, len), woodM, [sx, 0.105, 0]);
      addMesh(segG, new THREE.BoxGeometry(0.018, 0.018, len * 0.94), leafM, [sx * 1.18, 0.114, 0]);
      for (let k = 0; k < 7; k++) {
        const fz = -len * 0.42 + (k / 6) * len * 0.84;
        addMesh(segG, new THREE.SphereGeometry(0.011, 6, 5), flowerRedM, [sx * 1.24, 0.124, fz]);
      }
      for (let i = 0; i <= nPiles; i++) {
        const z = -len * 0.5 + (i / nPiles) * len;
        addMesh(segG, new THREE.BoxGeometry(0.008, 0.062, 0.008), woodDarkM, [sx, 0.145, z]);
      }
    }
    // 정밀 대칭 목조 박공 지붕(makeGableRoof!)
    addMesh(segG, makeGableRoof(0.132, 0.068, len + 0.018, true), roofM, [0, 0.172, 0]);
    g.add(segG);
  };

  addBridgeSegment(new THREE.Vector3(-0.44, 0, -0.10), new THREE.Vector3(0.02, 0, 0.04));
  addBridgeSegment(new THREE.Vector3(0.02, 0, 0.04), new THREE.Vector3(0.45, 0, 0.14));

  // 팔각 석조 바서투름 + 원뿔 기와지붕
  const wt = new THREE.Group();
  wt.position.set(0.04, 0.024, -0.09);
  addMesh(wt, new THREE.CylinderGeometry(0.118, 0.128, 0.045, 8), PAL.graniteDark(), [0, 0.022, 0]);
  addMesh(wt, new THREE.CylinderGeometry(0.102, 0.112, 0.24, 8), stoneM, [0, 0.165, 0]);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addMesh(wt, new THREE.BoxGeometry(0.016, 0.026, 0.010), PAL.basalt(), [Math.cos(a) * 0.104, 0.21, Math.sin(a) * 0.104], [0, -a, 0]);
  }
  addMesh(wt, new THREE.CylinderGeometry(0.112, 0.108, 0.034, 8), woodDarkM, [0, 0.295, 0]);
  addMesh(wt, new THREE.ConeGeometry(0.132, 0.235, 8), roofM, [0, 0.425, 0]);
  addMesh(wt, new THREE.CylinderGeometry(0.003, 0.006, 0.055, 6), PAL.steelDark(), [0, 0.56, 0]);
  g.add(wt);

  return g;
}

// 33. 융프라우 산악열차 역 (웅장한 알프스 만년설 봉우리 + 스핑크스 전망대·난간 + 디테일 붉은 융프라우 산악열차)
export function buildJungfrauStation(): THREE.Group {
  const g = new THREE.Group();
  const rockM = PAL.graniteDark();
  const rockMidM = PAL.granite();
  const snowM = PAL.snow();
  const iceBlueM = stdMat(0xc8e4f4, { roughness: 0.48, metalness: 0.05 });
  const steelM = PAL.steelLight();
  const glassM = PAL.windowBlue();
  const redM = PAL.redSteel();
  const whiteM = PAL.white();
  const yellowM = PAL.gold();

  // 알프스 3봉 능선(아이거 북벽 암반 대비가 살아있는 만년설 알프스 암봉!)
  addMesh(g, new THREE.ConeGeometry(0.45, 0.44, 8), rockM, [0, 0.22, 0.04], [0, 0.3, 0], [1.12, 1, 0.84], 0);
  addMesh(g, new THREE.ConeGeometry(0.32, 0.36, 7), rockMidM, [-0.22, 0.19, 0.02], [0, 0.5, 0.08], [1.05, 1, 0.85], 0);
  addMesh(g, new THREE.ConeGeometry(0.24, 0.22, 7), snowM, [-0.22, 0.28, 0.02], [0, 0.5, 0.08], [1.02, 1, 0.85], 0);
  addMesh(g, new THREE.ConeGeometry(0.30, 0.34, 7), rockMidM, [0.24, 0.18, 0.06], [0, 0.2, -0.06], [1.0, 1, 0.85], 0);
  addMesh(g, new THREE.ConeGeometry(0.24, 0.24, 8), snowM, [0, 0.34, 0.04], [0, 0.3, 0], [1.1, 1, 0.85], 0);
  addMesh(g, new THREE.ConeGeometry(0.18, 0.18, 7), snowM, [0.24, 0.28, 0.06], [0, 0.2, -0.06], [0.95, 1, 0.85], 0);
  // 빙하 설원 띠
  addMesh(g, makeRoundedBox(0.84, 0.036, 0.48, 0.08, 0.008, 8), iceBlueM, [0, 0.018, -0.06]);

  // 정상 암봉 위 시그니처 '스핑크스 전망대' (캔틸레버 테라스 + 난간 + 관측 돔 + 기상 마스트 + 스위스 국기)
  const sphinx = new THREE.Group();
  sphinx.position.set(0.0, 0.42, 0.02);
  addMesh(sphinx, makeBeveledBox(0.30, 0.028, 0.18, 0.004), steelM, [0, 0.014, 0]);
  // 테라스 난간 기둥
  for (let i = -3; i <= 3; i++) {
    addMesh(sphinx, new THREE.CylinderGeometry(0.0025, 0.0025, 0.028, 5), steelM, [i * 0.045, 0.040, -0.086]);
  }
  addMesh(sphinx, new THREE.BoxGeometry(0.28, 0.004, 0.004), steelM, [0, 0.052, -0.086]);
  addMesh(sphinx, makeBeveledBox(0.20, 0.098, 0.125, 0.005), PAL.concrete(), [0, 0.074, 0]);
  addMesh(sphinx, new THREE.BoxGeometry(0.206, 0.038, 0.105), glassM, [0, 0.082, 0]);
  addMesh(sphinx, new THREE.CylinderGeometry(0.058, 0.060, 0.026, 18), steelM, [0, 0.135, 0]);
  addMesh(sphinx, new THREE.SphereGeometry(0.058, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), PAL.chrome(), [0, 0.145, 0]);
  addMesh(sphinx, new THREE.BoxGeometry(0.015, 0.058, 0.064), PAL.steelDark(), [0, 0.172, -0.022]);
  // 기상 관측 안테나 + 스위스 국기
  addMesh(sphinx, new THREE.CylinderGeometry(0.003, 0.005, 0.11, 6), steelM, [-0.11, 0.09, 0.04]);
  addMesh(sphinx, new THREE.CylinderGeometry(0.003, 0.004, 0.13, 6), steelM, [0.12, 0.085, -0.05]);
  addMesh(sphinx, new THREE.BoxGeometry(0.058, 0.040, 0.005), redM, [0.150, 0.128, -0.05]);
  addMesh(sphinx, new THREE.BoxGeometry(0.026, 0.009, 0.007), whiteM, [0.150, 0.128, -0.05]);
  addMesh(sphinx, new THREE.BoxGeometry(0.009, 0.026, 0.007), whiteM, [0.150, 0.128, -0.05]);
  g.add(sphinx);

  // 아치형 암반 터널 포털 + 레일 침목 + 붉은·노란 띠 융프라우 산악열차 2량(바퀴·팬터그래프 포함!)
  addMesh(g, makeArchSpanGeo(0.14, 0.125, 0.075, 0.044, 0.048, 12), rockMidM, [-0.17, 0.036, -0.19], [0, -0.32, 0]);
  const trainG = new THREE.Group();
  trainG.position.set(0.07, 0.086, -0.24);
  trainG.rotation.y = 0.24;
  trainG.rotation.z = -0.13;
  // 레일 베드 + 침목 10개 + 강철 레일 2줄
  addMesh(trainG, makeBeveledBox(0.50, 0.014, 0.074, 0.003), rockM, [0, -0.012, 0]);
  for (let i = -4; i <= 4; i++) {
    addMesh(trainG, new THREE.BoxGeometry(0.012, 0.006, 0.068), PAL.woodDark(), [i * 0.052, -0.002, 0]);
  }
  for (const rz of [-0.022, 0.022]) {
    addMesh(trainG, new THREE.BoxGeometry(0.49, 0.006, 0.005), steelM, [0, 0.003, rz]);
  }
  // 빨강 산악열차 2량 (바퀴·노란띠·파노라마창·전조등·팬터그래프)
  for (const cx of [-0.105, 0.105]) {
    addMesh(trainG, makeBeveledBox(0.185, 0.074, 0.066, 0.007), redM, [cx, 0.044, 0]);
    addMesh(trainG, new THREE.BoxGeometry(0.188, 0.011, 0.068), yellowM, [cx, 0.030, 0]);
    addMesh(trainG, new THREE.BoxGeometry(0.162, 0.028, 0.069), glassM, [cx, 0.056, 0]);
    addMesh(trainG, makeBeveledBox(0.175, 0.010, 0.056, 0.002), whiteM, [cx, 0.084, 0]);
    for (const wx of [-0.058, 0.058]) {
      for (const wz of [-0.024, 0.024]) {
        const w = new THREE.CylinderGeometry(0.010, 0.010, 0.008, 8);
        w.rotateX(Math.PI / 2);
        addMesh(trainG, w, PAL.steelDark(), [cx + wx, 0.010, wz]);
      }
    }
  }
  // 팬터그래프
  addStrut(trainG, new THREE.Vector3(-0.105, 0.088, 0), new THREE.Vector3(-0.085, 0.115, 0), 0.003, steelM, 0.003, 5);
  addMesh(trainG, new THREE.BoxGeometry(0.010, 0.004, 0.042), steelM, [-0.085, 0.116, 0]);
  // 눈 덮인 침엽수 3그루
  for (const [tx, tz] of [[-0.35, -0.18], [-0.30, -0.25], [0.34, -0.16]]) {
    addMesh(g, new THREE.ConeGeometry(0.034, 0.09, 7), PAL.leafDark(), [tx, 0.072, tz]);
    addMesh(g, new THREE.ConeGeometry(0.028, 0.06, 7), snowM, [tx, 0.095, tz]);
  }
  g.add(trainG);

  return g;
}

// 34. 이스탄불 블루모스크 (계단식 납빛 대형 돔·4반돔 + 상징적인 6개 오스만 연필 첨탑)
export function buildBlueMosque(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.ivory();
  const stoneWarmM = PAL.cream();
  const leadDomeM = stdMat(0x7c8c9c, { roughness: 0.42, metalness: 0.35 });
  const blueTrimM = PAL.skyBlue();
  const goldM = PAL.gold();
  const darkM = PAL.windowDark();

  addMesh(g, makeBeveledBox(0.88, 0.028, 0.84, 0.006), PAL.limestone(), [0, 0.014, 0]);
  addMesh(g, makeBeveledBox(0.48, 0.20, 0.48, 0.008), stoneM, [0, 0.128, 0.12]);
  for (let i = -3; i <= 3; i++) {
    addMesh(g, new THREE.BoxGeometry(0.024, 0.055, 0.486), darkM, [i * 0.058, 0.145, 0.12]);
    addMesh(g, new THREE.BoxGeometry(0.486, 0.055, 0.024), darkM, [0, 0.145, 0.12 + i * 0.058]);
  }
  addMesh(g, makeBeveledBox(0.46, 0.085, 0.24, 0.005), stoneWarmM, [0, 0.070, -0.24]);
  addMesh(g, makeBeveledBox(0.32, 0.092, 0.16, 0.003), PAL.limestone(), [0, 0.072, -0.24]);
  for (const cx of [-0.18, -0.06, 0.06, 0.18]) {
    addMesh(g, new THREE.SphereGeometry(0.032, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), leadDomeM, [cx, 0.112, -0.34]);
  }

  const mainDome = buildRibbedDome({
    radius: 0.155,
    height: 0.145,
    drumHeight: 0.052,
    ribs: 12,
    latheSegs: 18,
    domeMat: leadDomeM,
    ribMat: blueTrimM,
    finialMat: goldM,
  });
  mainDome.position.set(0, 0.23, 0.12);
  g.add(mainDome);

  for (const [dx, dz] of [[0.14, 0], [-0.14, 0], [0, 0.14], [0, -0.14]]) {
    addMesh(g, new THREE.SphereGeometry(0.105, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.54), leadDomeM, [dx, 0.215, 0.12 + dz]);
  }
  for (const sx of [-0.175, 0.175]) {
    for (const sz of [-0.175, 0.175]) {
      addMesh(g, new THREE.SphereGeometry(0.062, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.55), leadDomeM, [sx, 0.228, 0.12 + sz]);
    }
  }

  const minarets: Array<[number, number, number]> = [
    [-0.27, -0.11, 0.62], [0.27, -0.11, 0.62],
    [-0.27, 0.35, 0.62], [0.27, 0.35, 0.62],
    [-0.27, -0.35, 0.52], [0.27, -0.35, 0.52],
  ];
  for (const [mx, mz, mh] of minarets) {
    addMesh(g, makeBeveledBox(0.048, 0.08, 0.048, 0.004), stoneWarmM, [mx, 0.068, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.016, 0.022, mh - 0.16, 9), stoneM, [mx, 0.09 + (mh - 0.16) * 0.5, mz]);
    for (const by of [0.26, 0.40, mh - 0.12]) {
      if (by > mh - 0.10) continue;
      addMesh(g, new THREE.CylinderGeometry(0.028, 0.020, 0.018, 9), stoneWarmM, [mx, by, mz]);
    }
    addMesh(g, new THREE.ConeGeometry(0.018, 0.12, 9), leadDomeM, [mx, mh - 0.02, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.002, 0.003, 0.045, 5), goldM, [mx, mh + 0.055, mz]);
  }
  return g;
}

// 35. 이스탄불 갈라타탑 (제노바 원통 석탑 + 전망 발코니 + 회청 원뿔 지붕 + 오스만 황금 첨탑)
export function buildGalataTower(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.sandstone();
  const stoneLightM = PAL.cream();
  const roofM = stdMat(0x4d5d6b, { roughness: 0.55, metalness: 0.25 });
  const darkM = PAL.windowDark();
  const goldM = PAL.gold();
  const terraM = PAL.terracotta();

  addMesh(g, new THREE.CylinderGeometry(0.32, 0.36, 0.042, 24), PAL.limestone(), [0, 0.021, 0]);
  for (const [hx, hz, hw, hh] of [[-0.22, 0.12, 0.11, 0.13], [0.22, 0.10, 0.12, 0.11], [-0.21, -0.14, 0.10, 0.10]]) {
    addMesh(g, makeBeveledBox(hw, hh, 0.10, 0.004), stoneLightM, [hx, 0.042 + hh * 0.5, hz]);
    addMesh(g, makeHipRoof(hw + 0.01, 0.044, 0.11), terraM, [hx, 0.042 + hh, hz]);
  }

  const towerPts: THREE.Vector2[] = [
    new THREE.Vector2(0.145, 0.042),
    new THREE.Vector2(0.136, 0.12),
    new THREE.Vector2(0.128, 0.56),
    new THREE.Vector2(0.148, 0.585),
    new THREE.Vector2(0.148, 0.608),
    new THREE.Vector2(0.118, 0.610),
    new THREE.Vector2(0.118, 0.690),
  ];
  addMesh(g, new THREE.LatheGeometry(towerPts, 28), stoneM);

  for (const ry of [0.22, 0.39, 0.56]) {
    addMesh(g, new THREE.TorusGeometry(0.132, 0.006, 6, 26), stoneLightM, [0, ry, 0], [Math.PI / 2, 0, 0]);
  }
  for (const wy of [0.30, 0.46]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      addMesh(g, new THREE.BoxGeometry(0.024, 0.046, 0.012), darkM, [Math.cos(a) * 0.127, wy, Math.sin(a) * 0.127], [0, -a, 0]);
    }
  }
  addMesh(g, new THREE.TorusGeometry(0.146, 0.004, 5, 26), PAL.steelDark(), [0, 0.635, 0], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    addMesh(g, new THREE.BoxGeometry(0.026, 0.056, 0.014), darkM, [Math.cos(a) * 0.116, 0.648, Math.sin(a) * 0.116], [0, -a, 0]);
    addMesh(g, new THREE.CylinderGeometry(0.003, 0.003, 0.028, 4), PAL.steelDark(), [Math.cos(a) * 0.145, 0.622, Math.sin(a) * 0.145]);
  }

  addMesh(g, new THREE.ConeGeometry(0.132, 0.255, 24), roofM, [0, 0.818, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    addMesh(g, makeBeveledBox(0.024, 0.036, 0.032, 0.003), stoneLightM, [Math.cos(a) * 0.105, 0.725, Math.sin(a) * 0.105], [0, -a, 0]);
  }
  addMesh(g, new THREE.CylinderGeometry(0.004, 0.009, 0.11, 8), goldM, [0, 0.99, 0]);
  addMesh(g, new THREE.SphereGeometry(0.016, 8, 6), goldM, [0, 0.96, 0]);
  addMesh(g, new THREE.SphereGeometry(0.011, 8, 6), goldM, [0, 1.00, 0]);

  return g;
}

// 36. 바르셀로나 사그라다 파밀리아 (가우디 조각 파사드 + 8개 옥수수형 종탑 + 중앙 예수탑·십자가)
export function buildSagradaFamilia(): THREE.Group {
  const g = new THREE.Group();
  const stoneWarmM = PAL.sandstone();
  const stoneOchreM = PAL.ochreStone();
  const stoneLightM = PAL.ivory();
  const mosaicGoldM = PAL.gold();
  const mosaicOrangeM = PAL.peanutOrange();
  const darkM = PAL.windowDark();

  addMesh(g, makeBeveledBox(0.64, 0.028, 0.74, 0.006), PAL.limestone(), [0, 0.014, 0]);
  addMesh(g, makeBeveledBox(0.36, 0.26, 0.56, 0.008), stoneWarmM, [0, 0.155, 0]);
  addMesh(g, makeBeveledBox(0.56, 0.24, 0.26, 0.008), stoneWarmM, [0, 0.145, 0]);
  for (const px of [-0.10, 0, 0.10]) {
    addMesh(g, new THREE.ConeGeometry(0.055, 0.18, 4), stoneOchreM, [px, 0.20, -0.275], [0, Math.PI / 4, 0], [0.95, 1, 0.45]);
    addMesh(g, new THREE.BoxGeometry(0.036, 0.085, 0.020), darkM, [px, 0.08, -0.285]);
  }

  const addGaudiSpire = (x: number, z: number, rBase: number, h: number, mat: THREE.Material, tipMat: THREE.Material, isMain = false) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 9; i++) {
      const t = i / 9;
      const r = rBase * Math.pow(1 - t * 0.78, 0.68);
      pts.push(new THREE.Vector2(Math.max(0.006, r), t * h));
    }
    addMesh(g, new THREE.LatheGeometry(pts, 9), mat, [x, 0.18, z]);
    for (let k = 1; k <= 4; k++) {
      const ty = 0.18 + (h * k) / 5.2;
      const tr = rBase * Math.pow(1 - (k / 5.2) * 0.78, 0.68) * 1.04;
      addMesh(g, new THREE.TorusGeometry(tr, 0.004, 4, 9), stoneLightM, [x, ty, z], [Math.PI / 2, 0, 0]);
    }
    const topY = 0.18 + h;
    if (isMain) {
      addMesh(g, new THREE.OctahedronGeometry(rBase * 0.72, 0), mosaicGoldM, [x, topY + 0.032, z]);
      addMesh(g, makeBeveledBox(0.016, 0.11, 0.016, 0.002), stoneLightM, [x, topY + 0.095, z]);
      addMesh(g, makeBeveledBox(0.072, 0.016, 0.016, 0.002), stoneLightM, [x, topY + 0.11, z]);
      addMesh(g, makeBeveledBox(0.016, 0.016, 0.072, 0.002), stoneLightM, [x, topY + 0.11, z]);
    } else {
      addMesh(g, new THREE.OctahedronGeometry(rBase * 0.62, 0), tipMat, [x, topY + 0.025, z]);
      addMesh(g, new THREE.SphereGeometry(rBase * 0.34, 6, 5), mosaicGoldM, [x, topY + 0.056, z]);
    }
  };

  const frontX = [-0.165, -0.058, 0.058, 0.165];
  const frontH = [0.46, 0.56, 0.56, 0.46];
  for (let i = 0; i < 4; i++) {
    addGaudiSpire(frontX[i], -0.22, 0.038, frontH[i], stoneOchreM, i % 2 ? mosaicOrangeM : mosaicGoldM);
    addGaudiSpire(frontX[i], 0.22, 0.038, frontH[i] * 0.96, stoneLightM, mosaicOrangeM);
  }
  addGaudiSpire(0, 0.11, 0.056, 0.62, stoneWarmM, mosaicGoldM);
  addGaudiSpire(0, -0.01, 0.076, 0.72, stoneWarmM, mosaicGoldM, true);

  return g;
}

// 37. 세비야 스페인광장 (반원형 붉은 벽돌 궁전 아케이드 + 터키석 운하·타일 다리 + 쌍둥이 바로크 탑)
export function buildPlazaEspana(): THREE.Group {
  const g = new THREE.Group();
  const brickM = PAL.brickRed();
  const stoneM = PAL.cream();
  const terraM = PAL.terracotta();
  const canalM = PAL.waterTurquoise();
  const plazaM = PAL.sandstone();
  const tileBlueM = PAL.skyBlue();
  const goldM = PAL.gold();

  addMesh(g, new THREE.CylinderGeometry(0.47, 0.49, 0.024, 32), plazaM, [0, 0.012, 0.02]);
  addMesh(g, new THREE.CylinderGeometry(0.072, 0.080, 0.030, 18), stoneM, [0, 0.032, -0.04]);
  addMesh(g, new THREE.CylinderGeometry(0.060, 0.060, 0.014, 16), canalM, [0, 0.044, -0.04]);
  addMesh(g, new THREE.CylinderGeometry(0.014, 0.024, 0.042, 10), stoneM, [0, 0.065, -0.04]);

  const canalArc = new THREE.TorusGeometry(0.28, 0.036, 6, 28, Math.PI * 1.02);
  canalArc.rotateX(Math.PI / 2);
  addMesh(g, canalArc, canalM, [0, 0.026, -0.06], [0, Math.PI, 0], [1, 0.25, 1]);

  for (const ang of [Math.PI * 0.2, Math.PI * 0.4, Math.PI * 0.6, Math.PI * 0.8]) {
    const bx = Math.cos(ang) * 0.28;
    const bz = -0.06 + Math.sin(ang) * 0.28;
    const br = new THREE.Group();
    br.position.set(bx, 0.036, bz);
    br.rotation.y = -ang + Math.PI / 2;
    addMesh(br, makeBeveledBox(0.048, 0.024, 0.095, 0.004), brickM, [0, 0.010, 0]);
    for (const sx of [-0.023, 0.023]) {
      addMesh(br, new THREE.BoxGeometry(0.009, 0.019, 0.094), tileBlueM, [sx, 0.024, 0]);
      for (const pz of [-0.042, 0, 0.042]) {
        addMesh(br, new THREE.SphereGeometry(0.007, 6, 5), goldM, [sx, 0.036, pz]);
      }
    }
    g.add(br);
  }

  const nSegs = 12;
  const R = 0.39;
  for (let i = 0; i <= nSegs; i++) {
    const ang = (i / nSegs) * Math.PI;
    const x = Math.cos(ang) * R;
    const z = -0.06 + Math.sin(ang) * R;
    const isCenter = Math.abs(i - nSegs / 2) <= 1;
    const h = isCenter ? 0.175 : 0.118;
    const seg = new THREE.Group();
    seg.position.set(x, 0.024, z);
    seg.rotation.y = -ang + Math.PI / 2;
    addMesh(seg, makeBeveledBox(0.112, h, 0.088, 0.004), brickM, [0, h * 0.5, 0]);
    addMesh(seg, new THREE.BoxGeometry(0.114, 0.014, 0.094), stoneM, [0, 0.062, 0]);
    addMesh(seg, new THREE.BoxGeometry(0.114, 0.012, 0.094), stoneM, [0, h + 0.004, 0]);
    addMesh(seg, new THREE.BoxGeometry(0.028, 0.042, 0.092), PAL.windowDark(), [-0.028, 0.032, 0]);
    addMesh(seg, new THREE.BoxGeometry(0.028, 0.042, 0.092), PAL.windowDark(), [0.028, 0.032, 0]);
    if (isCenter) {
      addMesh(seg, makeHipRoof(0.118, 0.042, 0.096), terraM, [0, h + 0.008, 0]);
    }
    g.add(seg);
  }

  for (const sx of [-1, 1]) {
    const tx = sx * R;
    const tz = -0.07;
    addMesh(g, makeBeveledBox(0.096, 0.31, 0.096, 0.005), brickM, [tx, 0.178, tz]);
    addMesh(g, makeBeveledBox(0.108, 0.018, 0.108, 0.003), stoneM, [tx, 0.20, tz]);
    addMesh(g, makeBeveledBox(0.108, 0.018, 0.108, 0.003), stoneM, [tx, 0.33, tz]);
    addMesh(g, makeBeveledBox(0.074, 0.092, 0.074, 0.004), stoneM, [tx, 0.382, tz]);
    addMesh(g, new THREE.BoxGeometry(0.028, 0.056, 0.078), PAL.windowDark(), [tx, 0.382, tz]);
    addMesh(g, new THREE.ConeGeometry(0.048, 0.118, 4), terraM, [tx, 0.485, tz], [0, Math.PI / 4, 0]);
    addMesh(g, new THREE.SphereGeometry(0.011, 6, 5), goldM, [tx, 0.55, tz]);
  }
  return g;
}

// 38. 론다 누에보 다리 (깎아지른 거친 석회암 타호 협곡 절벽 + 폭포 + 2단 웅장한 아치 석교 + 절벽 흰 안달루시아 마을)
export function buildPuenteNuevo(): THREE.Group {
  const g = new THREE.Group();
  const cliff1M = PAL.ochreStone();
  const cliff2M = PAL.rockWarm();
  const cliff3M = PAL.granite();
  const bridgeStoneM = PAL.sandstone();
  const bridgeLightM = PAL.cream();
  const whiteM = PAL.white();
  const terraM = PAL.terracotta();
  const streamM = PAL.water(0x3294ad);
  const foamM = PAL.foam();

  // 협곡 바닥 계곡물 + 하부 폭포 물보라
  addMesh(g, makeRoundedBox(0.46, 0.024, 0.62, 0.06, 0.004, 8), streamM, [0, 0.012, -0.02]);

  // 거칠고 극적인 다층 석회암 엘 타호(El Tajo) 협곡 절벽! (단순 상자 탈피 -> 다각 암봉 클러스터)
  const addCliffSide = (sx: number) => {
    // 주 절벽 암괴 (다단 암석 기둥 조합)
    const crags: Array<[number, number, number, number, number, THREE.Material]> = [
      [0.33, 0.00, 0.22, 0.56, 0.25, cliff1M],
      [0.24, -0.10, 0.14, 0.52, 0.16, cliff2M],
      [0.26, 0.12, 0.16, 0.54, 0.18, cliff2M],
      [0.42, -0.11, 0.14, 0.42, 0.16, cliff3M],
      [0.42, 0.12, 0.14, 0.44, 0.16, cliff1M],
      [0.19, -0.17, 0.11, 0.30, 0.11, cliff3M],
      [0.20, 0.19, 0.11, 0.34, 0.12, cliff2M],
    ];
    for (let i = 0; i < crags.length; i++) {
      const [cx, cz, cr, ch, cd, mat] = crags[i];
      addMesh(g, new THREE.CylinderGeometry(cr * 0.88, cr * 1.15, ch, 7), mat, [sx * cx, ch * 0.5, cz], [0, i * 0.6, 0], [1.0, 1.0, cd / cr], 0);
    }
    // 절벽 상단 평탄 대지(하얀 마을이 올라서는 절벽 림)
    addMesh(g, makeRoundedBox(0.30, 0.032, 0.40, 0.05, 0.006, 6), cliff1M, [sx * 0.33, 0.555, 0.0]);
    // 절벽 중턱 지중해 관목·선인장 녹지
    for (const [bx, by, bz, s] of [[0.23, 0.36, -0.17, 381], [0.36, 0.44, -0.20, 382], [0.22, 0.26, 0.17, 383]]) {
      addMesh(g, makeFoliagePuff(0.042, s + (sx > 0 ? 20 : 0), 1.2, 0.72, 1.1, 0.25), PAL.leafDark(), [sx * bx, by, bz], undefined, undefined, 0);
    }
  };
  addCliffSide(-1);
  addCliffSide(1);

  // 시그니처 120m 론다 누에보 석교(깊은 2단 아치 + 굵은 석조 부벽 + 유명한 중앙 감옥 창문 + 발코니)
  addMesh(g, makeArchSpanGeo(0.38, 0.28, 0.24, 0.105, 0.095, 16), bridgeStoneM, [0, 0.020, 0]);
  addMesh(g, makeArchSpanGeo(0.28, 0.28, 0.22, 0.092, 0.135, 16), bridgeLightM, [0, 0.295, 0]);
  for (const sx of [-1, 1]) {
    addMesh(g, makeArchSpanGeo(0.14, 0.15, 0.22, 0.038, 0.045, 10), bridgeStoneM, [sx * 0.20, 0.425, 0]);
    // 협곡 바닥까지 내리뻗은 굵은 쌍둥이 석조 교각 부벽
    addMesh(g, makeBeveledBox(0.052, 0.56, 0.265, 0.006), bridgeStoneM, [sx * 0.125, 0.29, 0]);
  }
  // 다리 중앙 아치 위 유명한 감옥방 정사각 창 + 석조 아치 테두리 + 철제 전망 발코니
  addMesh(g, new THREE.BoxGeometry(0.034, 0.040, 0.232), PAL.basalt(), [0, 0.525, 0]);
  const aRim = new THREE.TorusGeometry(0.094, 0.010, 6, 16, Math.PI);
  addMesh(g, aRim, bridgeStoneM, [0, 0.430, -0.114]);
  addMesh(g, aRim.clone(), bridgeStoneM, [0, 0.430, 0.114]);
  addMesh(g, makeBeveledBox(0.76, 0.024, 0.252, 0.004), bridgeLightM, [0, 0.580, 0]);
  for (const sz of [-0.118, 0.118]) {
    addMesh(g, new THREE.BoxGeometry(0.76, 0.022, 0.012), bridgeStoneM, [0, 0.598, sz]);
  }

  // 협곡 아래 아치 사이로 떨어지는 엘 타호 하얀 폭포수!
  const wfPts = [
    new THREE.Vector3(0, 0.14, 0.08),
    new THREE.Vector3(0, 0.11, -0.06),
    new THREE.Vector3(0, 0.035, -0.16),
  ];
  addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wfPts), 8, 0.028, 6, false), foamM);
  addMesh(g, makeFoliagePuff(0.048, 389, 1.4, 0.55, 1.2, 0.25), foamM, [0, 0.032, -0.18], undefined, undefined, 0);

  // 절벽 끝 순백 안달루시아 하얀 집들(makeHipRoof + 창문!)
  const houses: Array<[number, number, number, number, number]> = [
    [-0.36, -0.07, 0.15, 0.125, 0.14],
    [-0.25, 0.09, 0.13, 0.145, 0.14],
    [0.35, -0.05, 0.16, 0.135, 0.15],
    [0.25, 0.10, 0.13, 0.115, 0.13],
  ];
  for (const [hx, hz, hw, hh, hd] of houses) {
    addMesh(g, makeBeveledBox(hw, hh, hd, 0.004), whiteM, [hx, 0.57 + hh * 0.5, hz]);
    addMesh(g, makeHipRoof(hw + 0.012, 0.052, hd + 0.012), terraM, [hx, 0.57 + hh, hz]);
    addMesh(g, new THREE.BoxGeometry(0.024, 0.034, hd + 0.008), PAL.windowDark(), [hx - 0.03, 0.57 + hh * 0.58, hz]);
    addMesh(g, new THREE.BoxGeometry(0.024, 0.034, hd + 0.008), PAL.windowDark(), [hx + 0.03, 0.57 + hh * 0.58, hz]);
  }

  return g;
}

// 39. 그라나다 알람브라 (붉은 알카사바 벨라탑 + 나스르 궁전 사자의 중정 대리석 열주·분수 + 사이프러스 정원)
export function buildAlhambra(): THREE.Group {
  const g = new THREE.Group();
  const redFortM = stdMat(0xc46848, { roughness: 0.80, metalness: 0.0 });
  const stoneWarmM = PAL.ochreStone();
  const creamM = PAL.cream();
  const whiteM = PAL.ivory();
  const terraM = PAL.terracotta();
  const waterM = PAL.water(0x3696b4);
  const cypressM = PAL.leafDark();
  const darkM = PAL.windowDark();

  // 사비카 언덕 + 석조 테라스 성채 기단
  addMesh(g, makeRoundedBox(0.94, 0.048, 0.68, 0.07, 0.010, 8), PAL.grass(), [0, 0.024, 0]);
  addMesh(g, makeBeveledBox(0.86, 0.072, 0.56, 0.008), stoneWarmM, [0, 0.078, 0]);

  // 1) 알카사바(Alcazaba) 붉은 요새 벨라 탑 + 전초 탑 + 성가퀴 성벽
  addMesh(g, makeBeveledBox(0.22, 0.35, 0.22, 0.006), redFortM, [-0.28, 0.285, -0.02]);
  addMesh(g, makeBeveledBox(0.145, 0.25, 0.145, 0.005), redFortM, [-0.35, 0.235, 0.16]);
  // 탑 아치 창 + 성가퀴(머론)
  for (const wy of [0.28, 0.38]) {
    addMesh(g, new THREE.BoxGeometry(0.028, 0.042, 0.228), darkM, [-0.28, wy, -0.02]);
    addMesh(g, new THREE.BoxGeometry(0.228, 0.042, 0.028), darkM, [-0.28, wy, -0.02]);
  }
  for (let i = -2; i <= 2; i++) {
    for (const sz of [-0.10, 0.10]) {
      addMesh(g, new THREE.BoxGeometry(0.026, 0.026, 0.018), stoneWarmM, [-0.28 + i * 0.046, 0.472, -0.02 + sz]);
    }
  }
  addMesh(g, makeArchSpanGeo(0.078, 0.072, 0.028, 0.022, 0.024, 10), creamM, [-0.28, 0.46, -0.02]);

  // 2) 나스르 궁전 '사자의 중정 / 아라야네스 중정' — 대리석 열주 회랑 + 거울 연못 + 중앙 사자 분수!
  addMesh(g, makeBeveledBox(0.48, 0.018, 0.38, 0.003), whiteM, [0.14, 0.122, 0.0]);
  addMesh(g, new THREE.BoxGeometry(0.26, 0.014, 0.11), waterM, [0.14, 0.132, 0.0]);
  // 중앙 대리석 분수반
  addMesh(g, new THREE.CylinderGeometry(0.042, 0.024, 0.032, 12), whiteM, [0.14, 0.152, 0.0]);
  addMesh(g, new THREE.CylinderGeometry(0.036, 0.036, 0.008, 12), waterM, [0.14, 0.168, 0.0]);
  for (const sz of [-0.072, 0.072]) {
    addMesh(g, makeBeveledBox(0.26, 0.024, 0.024, 0.004), PAL.leafMid(), [0.14, 0.140, sz]);
  }

  // 앞·뒤 궁전 아케이드 날개 + 정밀 모임 기와지붕(makeHipRoof!) + 섬세한 대리석 열주 16기둥
  for (const sz of [-0.165, 0.165]) {
    addMesh(g, makeBeveledBox(0.48, 0.115, 0.078, 0.004), creamM, [0.14, 0.185, sz]);
    addMesh(g, makeHipRoof(0.50, 0.056, 0.098), terraM, [0.14, 0.244, sz]);
    for (let i = -3; i <= 3; i++) {
      const colX = 0.14 + i * 0.062;
      const colZ = sz > 0 ? sz - 0.044 : sz + 0.044;
      addMesh(g, new THREE.CylinderGeometry(0.0065, 0.007, 0.095, 7), whiteM, [colX, 0.175, colZ]);
      if (i < 3) {
        addMesh(g, new THREE.TorusGeometry(0.031, 0.0055, 5, 10, Math.PI), creamM, [colX + 0.031, 0.215, colZ]);
      }
    }
  }

  // 우측 웅장한 코마레스 주탑(Torre de Comares) + 모임 기와지붕 + 무어 아치창
  addMesh(g, makeBeveledBox(0.18, 0.32, 0.20, 0.006), redFortM, [0.35, 0.275, 0.0]);
  addMesh(g, makeHipRoof(0.20, 0.065, 0.22), terraM, [0.35, 0.435, 0.0]);
  for (const wy of [0.27, 0.36]) {
    for (const oz of [-0.04, 0, 0.04]) {
      addMesh(g, new THREE.BoxGeometry(0.188, 0.036, 0.020), darkM, [0.35, wy, oz]);
    }
  }

  // 헤네랄리페 정원 사이프러스 8그루 + 둥근 오렌지 나무 4그루
  for (const [cx, cz] of [
    [-0.14, -0.24], [-0.04, -0.25], [0.06, -0.25], [0.24, -0.25], [0.34, -0.24],
    [-0.14, 0.24], [0.14, 0.25], [0.30, 0.24],
  ]) {
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.007, 0.035, 5), PAL.woodDark(), [cx, 0.13, cz]);
    addMesh(g, new THREE.ConeGeometry(0.025, 0.145, 7), cypressM, [cx, 0.21, cz]);
  }
  for (const [ox, oz, s] of [[-0.22, -0.24, 391], [0.40, -0.16, 392], [-0.41, -0.12, 393], [0.40, 0.18, 394]]) {
    addMesh(g, makeFoliagePuff(0.042, s, 1.1, 0.85, 1.1, 0.22), PAL.leafMid(), [ox, 0.14, oz], undefined, undefined, 0);
  }

  return g;
}

// 40. 코르도바 메스키타 (계단식 성가퀴 외벽 + 정밀 평행 박공 지붕 줄 + 오렌지 정원 + 중앙 대성당 + 종탑)
export function buildMezquita(): THREE.Group {
  const g = new THREE.Group();
  const sandM = PAL.sandstone();
  const ochreM = PAL.ochreStone();
  const creamM = PAL.cream();
  const terraM = PAL.terracotta();
  const redArchM = PAL.brickRed();
  const leafM = PAL.leafMid();

  addMesh(g, makeBeveledBox(0.86, 0.024, 0.86, 0.006), PAL.limestone(), [0, 0.012, 0]);
  addMesh(g, makeBeveledBox(0.76, 0.135, 0.56, 0.006), sandM, [0, 0.090, 0.12]);
  addMesh(g, makeBeveledBox(0.76, 0.075, 0.24, 0.004), ochreM, [0, 0.060, -0.28]);
  addMesh(g, makeBeveledBox(0.70, 0.065, 0.20, 0.003), creamM, [0, 0.058, -0.28]);
  for (let ix = -2; ix <= 2; ix++) {
    for (const iz of [-0.33, -0.23]) {
      addMesh(g, new THREE.SphereGeometry(0.026, 7, 6), leafM, [ix * 0.12, 0.108, iz]);
    }
  }

  // 모스크 평지붕 위 정밀 평행 박공 지붕 줄(makeGableRoof!)
  for (let i = -5; i <= 5; i++) {
    if (Math.abs(i) <= 1) continue;
    addMesh(g, makeGableRoof(0.056, 0.036, 0.54, true), terraM, [i * 0.065, 0.158, 0.12]);
  }
  for (let i = -7; i <= 7; i++) {
    addMesh(g, new THREE.BoxGeometry(0.028, 0.026, 0.016), ochreM, [i * 0.050, 0.170, -0.155]);
    addMesh(g, new THREE.BoxGeometry(0.028, 0.026, 0.016), ochreM, [i * 0.050, 0.170, 0.395]);
  }
  for (const ax of [-0.22, 0, 0.22]) {
    const aRim = new THREE.TorusGeometry(0.036, 0.008, 6, 14, Math.PI);
    addMesh(g, aRim, redArchM, [ax, 0.088, 0.402]);
    addMesh(g, new THREE.BoxGeometry(0.052, 0.068, 0.012), PAL.basalt(), [ax, 0.058, 0.401]);
  }

  // 중앙 대성당 신랑 + 박공 지붕 + 돔
  addMesh(g, makeBeveledBox(0.24, 0.24, 0.32, 0.006), creamM, [0, 0.24, 0.12]);
  addMesh(g, makeBeveledBox(0.34, 0.18, 0.16, 0.006), creamM, [0, 0.21, 0.12]);
  addMesh(g, new THREE.CylinderGeometry(0.068, 0.072, 0.055, 16), sandM, [0, 0.385, 0.12]);
  addMesh(g, new THREE.SphereGeometry(0.066, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), terraM, [0, 0.410, 0.12]);

  // 르네상스 종탑
  addMesh(g, makeBeveledBox(0.115, 0.46, 0.115, 0.005), sandM, [0.02, 0.255, -0.37]);
  addMesh(g, makeBeveledBox(0.092, 0.10, 0.092, 0.004), creamM, [0.02, 0.53, -0.37]);
  addMesh(g, new THREE.SphereGeometry(0.045, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), PAL.steelMid(), [0.02, 0.58, -0.37]);

  return g;
}

// 41. 마드리드 왕궁 (고전 바로크 백색 화강암 열주 궁전 + 삼각 페디먼트 + 난간 조각상 + 아르메리아 대광장)
export function buildMadridPalace(): THREE.Group {
  const g = new THREE.Group();
  const stoneM = PAL.white();
  const graniteM = PAL.limestone();
  const trimM = PAL.ivory();
  const roofSlateM = PAL.steelMid();
  const winM = PAL.windowDark();
  const grassM = PAL.grass();

  // 아르메리아 대광장 기단 + 사바티니 정원 화단
  addMesh(g, makeBeveledBox(0.94, 0.026, 0.84, 0.006), PAL.cream(), [0, 0.013, 0]);
  for (const sx of [-0.14, 0.14]) {
    addMesh(g, makeRoundedBox(0.18, 0.008, 0.18, 0.03, 0.002, 6), grassM, [sx, 0.028, -0.21]);
  }

  // 본관 정사각 바로크 궁전 + 좌·우 코너 파빌리온
  addMesh(g, makeBeveledBox(0.70, 0.25, 0.44, 0.008), stoneM, [0, 0.150, 0.14]);
  for (const sx of [-1, 1]) {
    addMesh(g, makeBeveledBox(0.17, 0.275, 0.48, 0.006), graniteM, [sx * 0.285, 0.162, 0.14]);
  }
  // 중앙 돌출 포르티코 + 삼각 페디먼트 + 왕실 문장 띠
  addMesh(g, makeBeveledBox(0.24, 0.28, 0.47, 0.006), trimM, [0, 0.166, 0.14]);
  addMesh(g, makeGableRoof(0.22, 0.068, 0.045, true), graniteM, [0, 0.305, -0.075]);
  // 정면·후면 전체를 감싸는 고전 이오니아 원주·필라스터 18기둥!
  for (let i = -6; i <= 6; i++) {
    addMesh(g, new THREE.CylinderGeometry(0.0075, 0.0085, 0.175, 8), stoneM, [i * 0.052, 0.185, -0.096]);
    addMesh(g, new THREE.CylinderGeometry(0.0075, 0.0085, 0.175, 8), stoneM, [i * 0.052, 0.185, 0.376]);
  }
  // 옥상 슬레이트 지붕 + 하얀 난간대 + 바로크 옥상 난간 장식(발루스트레이드 기둥 15개)
  addMesh(g, makeBeveledBox(0.68, 0.026, 0.41, 0.005), roofSlateM, [0, 0.288, 0.14]);
  addMesh(g, makeBeveledBox(0.72, 0.018, 0.46, 0.003), stoneM, [0, 0.278, 0.14]);
  for (let i = -6; i <= 6; i++) {
    addMesh(g, new THREE.CylinderGeometry(0.007, 0.009, 0.024, 6), trimM, [i * 0.054, 0.302, -0.088]);
  }
  // 중앙 왕실 예배당 돔 + 금빛 피니얼
  const chapelDome = buildRibbedDome({
    radius: 0.068,
    height: 0.068,
    drumHeight: 0.042,
    ribs: 8,
    latheSegs: 16,
    domeMat: roofSlateM,
    ribMat: stoneM,
    finialMat: PAL.gold(),
  });
  chapelDome.position.set(0, 0.295, 0.14);
  g.add(chapelDome);

  // 정면 3층 규칙적 창문 + 1층 아치 아케이드
  for (let row = 0; row < 3; row++) {
    const wy = 0.082 + row * 0.070;
    for (let i = -6; i <= 6; i++) {
      addMesh(g, new THREE.BoxGeometry(0.024, 0.038, 0.010), winM, [i * 0.052, wy, -0.084]);
    }
  }

  // 앞쪽 아르메리아 광장 좌·우 회랑 날개 + 아케이드 기둥
  for (const sx of [-1, 1]) {
    addMesh(g, makeBeveledBox(0.115, 0.12, 0.36, 0.005), stoneM, [sx * 0.34, 0.086, -0.18]);
    addMesh(g, makeBeveledBox(0.122, 0.016, 0.366, 0.003), roofSlateM, [sx * 0.34, 0.150, -0.18]);
    for (let k = -2; k <= 2; k++) {
      addMesh(g, new THREE.CylinderGeometry(0.006, 0.007, 0.105, 6), trimM, [sx * 0.28, 0.080, -0.18 + k * 0.072]);
    }
  }
  // 앞 정문 아치 열주 + 광장 가로등 4개
  addMesh(g, makeBeveledBox(0.58, 0.042, 0.028, 0.004), graniteM, [0, 0.046, -0.37]);
  for (const [lx, lz] of [[-0.22, -0.34], [0.22, -0.34], [-0.22, -0.14], [0.22, -0.14]]) {
    addMesh(g, new THREE.CylinderGeometry(0.004, 0.006, 0.068, 6), PAL.steelDark(), [lx, 0.060, lz]);
    addMesh(g, new THREE.SphereGeometry(0.010, 6, 5), PAL.warmGlow(), [lx, 0.098, lz]);
  }

  return g;
}
