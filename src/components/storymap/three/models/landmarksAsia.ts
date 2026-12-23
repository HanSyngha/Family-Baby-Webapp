// 해외 명소 2부: 중국·홍콩·동남아·홋카이도 16종 (Pass 2 대폭 업그레이드)
// 상하이 동방명주, 상하이타워, 홍콩 IFC, 홍콩 대관람차, 홍콩 빅토리아피크, 선전 핑안금융센터,
// 쿠알라룸푸르 페트로나스 타워, 쿠알라트렝가누 크리스털 모스크, 르당 섬 야자수 해변 방갈로,
// 코타키나발루 모스크, 삿포로 TV타워, 삿포로 시계탑, 오타루 운하 창고, 노보리베츠 온천,
// 후라노 눈 덮인 나무, 비에이.

import * as THREE from 'three';
import {
  PAL,
  addMesh,
  addStrut,
  buildFerrisWheel,
  buildRibbedDome,
  makeArchSpanGeo,
  makeBeveledBox,
  makeFoliagePuff,
  makeGableRoof,
  makeLoftGeo,
  makeRoundedBox,
  stdMat,
} from './kit';

// 42. 상하이 동방명주 (삼각 경사 지지다리 + 3기둥 + 장미빛·마젠타 구체 3개 + 송신 첨탑)
export function buildOrientalPearl(): THREE.Group {
  const g = new THREE.Group();
  const concreteM = PAL.white();
  const steelM = PAL.steelLight();
  const pinkM = PAL.pinkMetal();
  const magentaM = stdMat(0xc43c72, { roughness: 0.32, metalness: 0.45 });
  const glassM = PAL.windowBlue();

  addMesh(g, new THREE.CylinderGeometry(0.24, 0.27, 0.035, 24), PAL.concrete(), [0, 0.018, 0]);

  const rCol = 0.056;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const cx = Math.cos(a) * rCol;
    const cz = Math.sin(a) * rCol;
    addMesh(g, new THREE.CylinderGeometry(0.017, 0.020, 0.68, 10), concreteM, [cx, 0.37, cz]);

    const footX = Math.cos(a) * 0.22;
    const footZ = Math.sin(a) * 0.22;
    addStrut(g, new THREE.Vector3(footX, 0.03, footZ), new THREE.Vector3(cx, 0.27, cz), 0.014, concreteM, 0.018, 8);
    addMesh(g, new THREE.SphereGeometry(0.034, 12, 9), pinkM, [footX * 0.82, 0.068, footZ * 0.82]);
  }
  for (const ry of [0.40, 0.49, 0.57]) {
    addMesh(g, new THREE.TorusGeometry(rCol, 0.008, 5, 16), steelM, [0, ry, 0], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 3;
      addMesh(g, new THREE.SphereGeometry(0.020, 8, 6), pinkM, [Math.cos(a) * rCol * 0.9, ry, Math.sin(a) * rCol * 0.9]);
    }
  }

  addMesh(g, new THREE.SphereGeometry(0.112, 20, 14), pinkM, [0, 0.275, 0]);
  addMesh(g, new THREE.TorusGeometry(0.112, 0.010, 6, 22), glassM, [0, 0.275, 0], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.TorusGeometry(0.106, 0.006, 5, 20), magentaM, [0, 0.310, 0], [Math.PI / 2, 0, 0]);

  addMesh(g, new THREE.SphereGeometry(0.088, 18, 14), pinkM, [0, 0.675, 0]);
  addMesh(g, new THREE.TorusGeometry(0.088, 0.009, 6, 20), glassM, [0, 0.675, 0], [Math.PI / 2, 0, 0]);

  addMesh(g, new THREE.CylinderGeometry(0.018, 0.024, 0.14, 10), steelM, [0, 0.80, 0]);
  addMesh(g, new THREE.SphereGeometry(0.036, 14, 10), magentaM, [0, 0.865, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.0025, 0.012, 0.24, 9), PAL.chrome(), [0, 1.00, 0]);
  addMesh(g, new THREE.SphereGeometry(0.010, 7, 5), PAL.warmGlow(), [0, 1.12, 0]);

  return g;
}

// 43. 상하이타워 (632m 120도 나선형 비틀림 이중 유리 커튼월 + 사선 크라운)
export function buildShanghaiTower(): THREE.Group {
  const g = new THREE.Group();
  const glassOuterM = PAL.windowSilver();
  const glassCoreM = PAL.windowBlue();
  const finM = PAL.chrome();
  const podiumM = PAL.ivory();

  addMesh(g, new THREE.CylinderGeometry(0.24, 0.26, 0.048, 24), podiumM, [0, 0.024, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.052, 0.082, 0.90, 20), glassCoreM, [0, 0.49, 0]);

  const levels = 26;
  const segs = 28;
  const rings: THREE.Vector3[][] = [];
  for (let l = 0; l <= levels; l++) {
    const t = l / levels;
    const y = 0.04 + t * 0.96;
    const twist = t * (Math.PI * 0.68);
    const scale = 1 - t * 0.48;
    const rBase = 0.142 * scale;
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const tri = 1 + 0.16 * Math.cos(3 * a);
      const notch = Math.exp(-Math.pow((a - Math.PI) * 5.2, 2)) * 0.22;
      const r = rBase * (tri - notch);
      const topSlope = t > 0.88 ? ((t - 0.88) / 0.12) * Math.cos(a) * 0.065 : 0;
      const rotA = a + twist;
      ring.push(new THREE.Vector3(Math.cos(rotA) * r, y + topSlope, Math.sin(rotA) * r));
    }
    rings.push(ring);
  }
  addMesh(g, makeLoftGeo(rings, true), glassOuterM, undefined, undefined, undefined, 0.95);

  for (let k = 1; k <= 8; k++) {
    const t = k / 9;
    const y = 0.04 + t * 0.90;
    const r = 0.145 * (1 - t * 0.48);
    addMesh(g, new THREE.TorusGeometry(r, 0.004, 5, 22), finM, [0, y, 0], [Math.PI / 2, 0, 0]);
  }
  for (let s = 0; s < 3; s++) {
    const a0 = (s / 3) * Math.PI * 2;
    const pts: THREE.Vector3[] = [];
    for (let l = 0; l <= 16; l++) {
      const t = l / 16;
      const y = 0.04 + t * 0.95;
      const r = 0.166 * (1 - t * 0.48);
      const rotA = a0 + t * Math.PI * 0.68;
      pts.push(new THREE.Vector3(Math.cos(rotA) * r, y, Math.sin(rotA) * r));
    }
    addMesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.0052, 5, false), finM);
  }

  return g;
}

// 44. 홍콩 IFC (Two IFC — 계단식 모서리 절개 은청색 초고층 + 정밀 수직 블레이드 핀 + 16개 방사형 왕관 + IFC몰 포디움)
export function buildHongkongIfc(): THREE.Group {
  const g = new THREE.Group();
  const glassM = PAL.windowSilver();
  const darkGlassM = PAL.windowBlue();
  const steelM = PAL.chrome();
  const steelMidM = PAL.steelLight();
  const podiumM = PAL.ivory();

  // 센트럴 IFC 몰 2단 포디움 + 유리 아트리움 + 옥상 정원 나무
  addMesh(g, makeRoundedBox(0.50, 0.045, 0.44, 0.04, 0.005, 8), podiumM, [0, 0.022, 0]);
  addMesh(g, makeBeveledBox(0.38, 0.052, 0.34, 0.006), podiumM, [0, 0.068, 0]);
  addMesh(g, makeBeveledBox(0.46, 0.024, 0.38, 0.003), darkGlassM, [0, 0.032, 0]);
  for (const [tx, tz, s] of [[-0.20, -0.16, 441], [0.20, -0.16, 442], [-0.20, 0.16, 443], [0.20, 0.16, 444]]) {
    addMesh(g, makeFoliagePuff(0.030, s, 1.1, 0.8, 1.1, 0.2), PAL.leafMid(), [tx, 0.065, tz], undefined, undefined, 0);
  }

  // 4단 계단식 모서리 세트백 타워 + 수평 기계층 띠 14단
  const tiers: Array<[number, number, number]> = [
    [0.09, 0.26, 0.225],
    [0.35, 0.25, 0.200],
    [0.60, 0.21, 0.174],
    [0.81, 0.14, 0.148],
  ];
  for (const [y0, h, w] of tiers) {
    addMesh(g, makeBeveledBox(w, h, w, 0.006), glassM, [0, y0 + h * 0.5, 0]);
    addMesh(g, makeBeveledBox(w * 0.84, h + 0.002, w * 1.05, 0.004), darkGlassM, [0, y0 + h * 0.5, 0]);
    addMesh(g, makeBeveledBox(w * 1.05, h + 0.002, w * 0.84, 0.004), darkGlassM, [0, y0 + h * 0.5, 0]);
    for (let k = 1; k <= 3; k++) {
      const ly = y0 + (h * k) / 3;
      addMesh(g, makeBeveledBox(w * 1.07, 0.009, w * 1.07, 0.002), k === 3 ? steelM : steelMidM, [0, ly, 0]);
    }
  }

  // 4면 정밀 수직 은색 블레이드 핀(면당 5줄 = 20줄)
  for (const off of [-0.068, -0.034, 0, 0.034, 0.068]) {
    for (const side of [-1, 1]) {
      addMesh(g, makeBeveledBox(0.007, 0.86, 0.011, 0.0015), steelM, [off, 0.52, side * 0.098]);
      addMesh(g, makeBeveledBox(0.011, 0.86, 0.007, 0.0015), steelM, [side * 0.098, 0.52, off]);
    }
  }

  // 시그니처 정상 방사형 왕관 핀 16개 + 내부 글라스 코어
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    const p0 = new THREE.Vector3(Math.cos(a) * 0.072, 0.94, Math.sin(a) * 0.072);
    const p1 = new THREE.Vector3(Math.cos(a) * 0.092, 1.06, Math.sin(a) * 0.092);
    addStrut(g, p0, p1, 0.0055, steelM, 0.0085, 6);
  }
  addMesh(g, new THREE.CylinderGeometry(0.056, 0.068, 0.052, 18), darkGlassM, [0, 0.975, 0]);
  addMesh(g, new THREE.TorusGeometry(0.076, 0.005, 6, 20), steelM, [0, 0.99, 0], [Math.PI / 2, 0, 0]);

  return g;
}

// 45. 홍콩 대관람차 (센트럴 하버프런트 60m 순백 대관람차 + 유리 곤돌라 + 빅토리아 하버 부두)
export function buildHongkongWheel(): THREE.Group {
  const g = new THREE.Group();
  const waterM = PAL.water(0x216e96);
  const deckM = PAL.concrete();
  const woodM = PAL.woodLight();
  const whiteM = PAL.white();
  const steelM = PAL.steelLight();

  addMesh(g, makeRoundedBox(0.86, 0.022, 0.54, 0.06, 0.004, 8), waterM, [0, 0.011, -0.08]);
  addMesh(g, makeRoundedBox(0.82, 0.036, 0.34, 0.04, 0.005, 8), deckM, [0, 0.024, 0.08]);
  addMesh(g, makeBeveledBox(0.76, 0.008, 0.095, 0.002), woodM, [0, 0.044, -0.04]);

  addMesh(g, makeBeveledBox(0.32, 0.052, 0.14, 0.005), whiteM, [0, 0.068, 0.09]);
  addMesh(g, new THREE.BoxGeometry(0.28, 0.026, 0.145), PAL.windowBlue(), [0, 0.068, 0.09]);

  const wheel = buildFerrisWheel({
    radius: 0.38,
    hubY: 0.48,
    gondolas: 24,
    rimMat: whiteM,
    legMat: steelM,
    podMats: [PAL.windowSilver(), whiteM],
  });
  wheel.position.set(0, 0.042, 0.08);
  g.add(wheel);

  return g;
}

// 46. 홍콩 빅토리아피크 (극적인 웍/반달 그릇 피크타워 + 철골 트러스 + 아열대 산림 + 경사 피크트램)
export function buildVictoriaPeak(): THREE.Group {
  const g = new THREE.Group();
  const hillDarkM = PAL.leafDark();
  const hillMidM = PAL.leafMid();
  const hillLightM = PAL.leafLight();
  const creamM = PAL.ivory();
  const steelM = PAL.steelLight();
  const steelDarkM = PAL.steelDark();
  const glassM = PAL.windowBlue();
  const redTramM = stdMat(0x9e242c, { roughness: 0.36, metalness: 0.14 });
  const goldM = PAL.gold();

  // 다단 아열대 산봉우리 + 풍성한 수관 클러스터 12개
  addMesh(g, new THREE.CylinderGeometry(0.32, 0.46, 0.24, 12), hillDarkM, [0, 0.12, 0.05], [0, 0.2, 0], [1.15, 1, 0.92], 0);
  addMesh(g, new THREE.CylinderGeometry(0.25, 0.33, 0.12, 12), hillMidM, [0, 0.28, 0.04], undefined, [1.18, 1, 0.88], 0);
  const foliagePts: Array<[number, number, number, number]> = [
    [-0.32, 0.21, -0.06, 0.078], [0.33, 0.21, -0.05, 0.076],
    [-0.30, 0.26, 0.16, 0.074], [0.31, 0.26, 0.15, 0.072],
    [-0.22, 0.31, -0.14, 0.064], [0.22, 0.31, -0.14, 0.062],
    [-0.36, 0.14, 0.08, 0.068], [0.36, 0.14, 0.08, 0.066],
    [0.0, 0.24, 0.25, 0.074], [-0.14, 0.22, 0.24, 0.065],
    [0.14, 0.22, 0.24, 0.065], [-0.20, 0.14, -0.22, 0.056],
  ];
  for (let i = 0; i < foliagePts.length; i++) {
    const [tx, ty, tz, tr] = foliagePts[i];
    addMesh(g, makeFoliagePuff(tr, 460 + i, 1.15, 0.82, 1.1, 0.24), i % 3 === 0 ? hillDarkM : i % 3 === 1 ? hillMidM : hillLightM, [tx, ty, tz], undefined, undefined, 0);
  }

  // 시그니처 '피크 타워 (Peak Tower)' — 더 당당하고 대담한 초승달/웍 곡선 캔틸레버 + 하부 대각 철골 트러스!
  const pt = new THREE.Group();
  pt.position.set(0, 0.33, 0.04);
  for (const sx of [-0.14, 0.14]) {
    addMesh(pt, makeBeveledBox(0.105, 0.14, 0.16, 0.005), creamM, [sx, 0.07, 0]);
    // 웍 하부 대각선 지지 트러스
    addStrut(pt, new THREE.Vector3(sx, 0.04, 0), new THREE.Vector3(sx * 2.15, 0.18, 0), 0.008, steelDarkM, 0.010, 6);
  }
  addMesh(pt, makeBeveledBox(0.28, 0.115, 0.14, 0.005), glassM, [0, 0.075, 0]);

  const wokRings: THREE.Vector3[][] = [];
  for (let i = 0; i <= 18; i++) {
    const u = (i / 18) * 2 - 1;
    const x = u * 0.36;
    const lift = u * u * 0.105; // 양끝이 극적으로 치솟는 피크타워 상징 곡선!
    const yBot = 0.132 + lift * 1.25;
    const yTop = 0.245 + lift * 0.72;
    const hd = 0.102 * (1 - 0.16 * u * u);
    wokRings.push([
      new THREE.Vector3(x, yBot, -hd * 0.85),
      new THREE.Vector3(x, yTop, -hd),
      new THREE.Vector3(x, yTop + 0.016, -hd * 0.6),
      new THREE.Vector3(x, yTop + 0.016, hd * 0.6),
      new THREE.Vector3(x, yTop, hd),
      new THREE.Vector3(x, yBot, hd * 0.85),
    ]);
  }
  addMesh(pt, makeLoftGeo(wokRings, true), creamM, undefined, undefined, undefined, 0.75);
  // 전면 파노라마 유리 띠 + 수직 기둥 9개 + 옥상 스카이테라스 428 난간
  addMesh(pt, makeBeveledBox(0.56, 0.056, 0.208, 0.005), glassM, [0, 0.220, 0]);
  for (let i = -4; i <= 4; i++) {
    addMesh(pt, new THREE.BoxGeometry(0.008, 0.062, 0.214), steelM, [i * 0.064, 0.220, 0]);
  }
  // 옥상 스카이테라스 428 난간 + 전망 망원경 + 하부 곡선 지지 리브 7개
  addMesh(pt, makeBeveledBox(0.62, 0.012, 0.16, 0.002), steelM, [0, 0.296, 0]);
  for (let i = -3; i <= 3; i++) {
    const rx = i * 0.095;
    addStrut(pt, new THREE.Vector3(rx * 0.55, 0.11, -0.065), new THREE.Vector3(rx, 0.165 + (rx * rx) * 0.65, -0.092), 0.0045, steelDarkM, 0.0055, 5);
    addStrut(pt, new THREE.Vector3(rx * 0.55, 0.11, 0.065), new THREE.Vector3(rx, 0.165 + (rx * rx) * 0.65, 0.092), 0.0045, steelDarkM, 0.0055, 5);
    addMesh(pt, new THREE.CylinderGeometry(0.003, 0.003, 0.026, 5), steelM, [rx, 0.312, -0.074]);
  }
  addMesh(pt, new THREE.BoxGeometry(0.58, 0.004, 0.004), steelM, [0, 0.324, -0.074]);
  g.add(pt);

  // 가파른 경사 트레슬 교각 + 클래식 붉은 피크 트램(바퀴·가선주 포함)!
  const tramTrack = new THREE.Group();
  tramTrack.position.set(0.02, 0.17, -0.24);
  tramTrack.rotation.x = 0.56;
  addMesh(tramTrack, makeBeveledBox(0.088, 0.016, 0.44, 0.003), PAL.graniteDark(), [0, 0, 0]);
  for (let i = -4; i <= 4; i++) {
    addMesh(tramTrack, new THREE.BoxGeometry(0.080, 0.006, 0.012), PAL.woodDark(), [0, 0.010, i * 0.048]);
  }
  for (const rz of [-0.14, 0.14]) {
    addMesh(tramTrack, new THREE.CylinderGeometry(0.0035, 0.004, 0.11, 6), steelDarkM, [-0.046, 0.055, rz]);
    addMesh(tramTrack, new THREE.BoxGeometry(0.056, 0.004, 0.004), steelDarkM, [-0.018, 0.106, rz]);
  }
  addMesh(tramTrack, makeBeveledBox(0.076, 0.062, 0.195, 0.006), redTramM, [0, 0.042, 0.02]);
  addMesh(tramTrack, new THREE.BoxGeometry(0.079, 0.026, 0.165), glassM, [0, 0.052, 0.02]);
  addMesh(tramTrack, new THREE.BoxGeometry(0.080, 0.009, 0.192), goldM, [0, 0.028, 0.02]);
  addMesh(tramTrack, makeBeveledBox(0.068, 0.010, 0.175, 0.002), creamM, [0, 0.076, 0.02]);
  for (const wz of [-0.045, 0.085]) {
    for (const wx of [-0.028, 0.028]) {
      const wh = new THREE.CylinderGeometry(0.010, 0.010, 0.008, 8);
      wh.rotateZ(Math.PI / 2);
      addMesh(tramTrack, wh, steelDarkM, [wx, 0.014, wz]);
    }
  }
  g.add(tramTrack);

  return g;
}

// 47. 선전 핑안금융센터 (599m 8개 대형 스테인리스 메가기둥 + 다이아그리드 쉐브론 + 피라미드 첨정)
export function buildPingAn(): THREE.Group {
  const g = new THREE.Group();
  const glassM = PAL.windowBlue();
  const silverGlassM = PAL.windowSilver();
  const steelM = PAL.chrome();
  const steelMidM = PAL.steelLight();
  const stoneM = PAL.ivory();

  // 선전 CBD 2단 석조 포디움 + 광장 조경
  addMesh(g, makeRoundedBox(0.46, 0.028, 0.46, 0.04, 0.005, 8), PAL.concrete(), [0, 0.014, 0]);
  addMesh(g, makeBeveledBox(0.36, 0.062, 0.36, 0.008), stoneM, [0, 0.058, 0]);
  addMesh(g, makeBeveledBox(0.33, 0.030, 0.33, 0.004), glassM, [0, 0.062, 0]);
  for (const [tx, tz, s] of [[-0.19, -0.19, 471], [0.19, -0.19, 472], [-0.19, 0.19, 473], [0.19, 0.19, 474]]) {
    addMesh(g, makeFoliagePuff(0.028, s, 1.1, 0.85, 1.1, 0.2), PAL.leafMid(), [tx, 0.048, tz], undefined, undefined, 0);
  }

  // 8각 모따기 정사각 테이퍼 타워 본체
  const rings: THREE.Vector3[][] = [];
  const stations: Array<[number, number]> = [
    [0.08, 0.132], [0.28, 0.122], [0.50, 0.109],
    [0.72, 0.092], [0.92, 0.070], [1.02, 0.026], [1.06, 0.003],
  ];
  for (const [y, r] of stations) {
    const k = r * 0.42;
    rings.push([
      new THREE.Vector3(-r + k, y, -r), new THREE.Vector3(r - k, y, -r),
      new THREE.Vector3(r, y, -r + k), new THREE.Vector3(r, y, r - k),
      new THREE.Vector3(r - k, y, r), new THREE.Vector3(-r + k, y, r),
      new THREE.Vector3(-r, y, r - k), new THREE.Vector3(-r, y, -r + k),
    ]);
  }
  addMesh(g, makeLoftGeo(rings, true), glassM, undefined, undefined, undefined, 0.45);

  // 시그니처 8개 모서리 대형 스테인리스 스틸 메가기둥 + 면마다 X자 쉐브론 가새!
  const corners: [number, number][] = [
    [-0.58, -1], [0.58, -1], [1, -0.58], [1, 0.58],
    [0.58, 1], [-0.58, 1], [-1, 0.58], [-1, -0.58],
  ];
  for (const [cx, cz] of corners) {
    const p0 = new THREE.Vector3(cx * 0.136, 0.08, cz * 0.136);
    const pMid = new THREE.Vector3(cx * 0.072, 0.92, cz * 0.072);
    const pTop = new THREE.Vector3(cx * 0.006, 1.055, cz * 0.006);
    addStrut(g, p0, pMid, 0.009, steelM, 0.012, 8);
    addStrut(g, pMid, pTop, 0.004, steelM, 0.009, 6);
  }
  // 4면 5단 V-쉐브론 다이아그리드(핑안금융센터 외골격 구조미!)
  for (let band = 0; band < 5; band++) {
    const t0 = band / 5;
    const t1 = (band + 1) / 5;
    const y0 = 0.09 + t0 * 0.82;
    const y1 = 0.09 + t1 * 0.82;
    const r0 = 0.134 - t0 * 0.062;
    const r1 = 0.134 - t1 * 0.062;
    for (const side of [-1, 1]) {
      addStrut(g, new THREE.Vector3(-r0 * 0.56, y0, side * r0), new THREE.Vector3(0, y1, side * r1), 0.0042, steelMidM, 0.0042, 5);
      addStrut(g, new THREE.Vector3(r0 * 0.56, y0, side * r0), new THREE.Vector3(0, y1, side * r1), 0.0042, steelMidM, 0.0042, 5);
      addStrut(g, new THREE.Vector3(side * r0, y0, -r0 * 0.56), new THREE.Vector3(side * r1, y1, 0), 0.0042, steelMidM, 0.0042, 5);
      addStrut(g, new THREE.Vector3(side * r0, y0, r0 * 0.56), new THREE.Vector3(side * r1, y1, 0), 0.0042, steelMidM, 0.0042, 5);
    }
  }
  // 수평 기계층 은색 띠 12단 + 4면 수직 중앙 스테인리스 스핀 리브 + 입구 유리 캐노피
  for (let k = 1; k <= 12; k++) {
    const t = k / 13;
    const y = 0.08 + t * 0.84;
    const w = (0.132 - t * 0.062) * 2.02;
    addMesh(g, makeBeveledBox(w, 0.008, w, 0.002), k % 3 === 0 ? steelM : silverGlassM, [0, y, 0]);
  }
  for (const side of [-1, 1]) {
    addStrut(g, new THREE.Vector3(0, 0.08, side * 0.134), new THREE.Vector3(0, 0.92, side * 0.072), 0.0055, steelM, 0.007, 6);
    addStrut(g, new THREE.Vector3(side * 0.134, 0.08, 0), new THREE.Vector3(side * 0.072, 0.92, 0), 0.0055, steelM, 0.007, 6);
  }
  addMesh(g, makeBeveledBox(0.18, 0.016, 0.095, 0.003), silverGlassM, [0, 0.078, -0.20]);
  for (const cx of [-0.07, 0, 0.07]) {
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.006, 0.056, 6), steelM, [cx, 0.050, -0.23]);
  }
  return g;
}

// 48. 쿠알라룸푸르 페트로나스 타워 (8각 이슬람 별 평면 쌍둥이 은빛 타워 + 2층 스카이브리지·V-스트럿)
export function buildPetronasTowers(): THREE.Group {
  const g = new THREE.Group();
  const steelM = PAL.chrome();
  const steelMidM = PAL.steelLight();
  const glassM = PAL.windowSilver();
  const darkWinM = PAL.windowBlue();
  const podiumM = PAL.ivory();

  addMesh(g, makeRoundedBox(0.68, 0.042, 0.36, 0.05, 0.006, 8), podiumM, [0, 0.021, 0]);

  const addStarTower = (tx: number) => {
    const tiers: Array<[number, number, number]> = [
      [0.04, 0.34, 0.105], [0.38, 0.22, 0.088],
      [0.60, 0.14, 0.068], [0.74, 0.08, 0.050], [0.82, 0.05, 0.034],
    ];
    for (const [y0, h, r] of tiers) {
      addMesh(g, new THREE.BoxGeometry(r * 1.48, h, r * 1.48), glassM, [tx, y0 + h * 0.5, 0]);
      addMesh(g, new THREE.BoxGeometry(r * 1.48, h, r * 1.48), darkWinM, [tx, y0 + h * 0.5, 0], [0, Math.PI / 4, 0]);
      const nRings = Math.max(2, Math.round(h / 0.052));
      for (let k = 1; k <= nRings; k++) {
        const ry = y0 + (h * k) / nRings;
        addMesh(g, new THREE.TorusGeometry(r * 1.03, 0.0046, 4, 12), steelM, [tx, ry, 0], [Math.PI / 2, 0, 0]);
      }
    }
    addMesh(g, new THREE.ConeGeometry(0.028, 0.10, 10), steelMidM, [tx, 0.92, 0]);
    addMesh(g, new THREE.CylinderGeometry(0.0025, 0.009, 0.11, 7), steelM, [tx, 1.01, 0]);
    addMesh(g, new THREE.SphereGeometry(0.011, 7, 5), steelM, [tx, 0.96, 0]);
  };

  addStarTower(-0.175);
  addStarTower(0.175);

  addMesh(g, makeBeveledBox(0.19, 0.032, 0.036, 0.004), steelM, [0, 0.425, 0]);
  addMesh(g, new THREE.BoxGeometry(0.18, 0.014, 0.040), darkWinM, [0, 0.425, 0]);
  addStrut(g, new THREE.Vector3(-0.105, 0.30, 0), new THREE.Vector3(0, 0.415, 0), 0.0065, steelM, 0.008, 6);
  addStrut(g, new THREE.Vector3(0.105, 0.30, 0), new THREE.Vector3(0, 0.415, 0), 0.0065, steelM, 0.008, 6);

  return g;
}

// 49. 쿠알라트렝가누 크리스털 모스크 (은빛 스모키 크리스털 유리·크롬 리브 돔 + 4개 유리 첨탑)
export function buildCrystalMosque(): THREE.Group {
  const g = new THREE.Group();
  const waterM = PAL.water(0x2884a8);
  const deckM = PAL.ivory();
  // 밝고 투명하게 반짝이는 실버-블루 크리스털 미러 유리! (어두운 덩어리 해결)
  const crystalMidM = stdMat(0x527d9c, { roughness: 0.10, metalness: 0.62 });
  const crystalBrightM = stdMat(0x9bcce3, { roughness: 0.08, metalness: 0.56 });
  const steelM = PAL.chrome();
  const goldM = PAL.gold();

  addMesh(g, makeRoundedBox(0.92, 0.022, 0.74, 0.06, 0.004, 8), waterM, [0, 0.011, 0]);
  addMesh(g, makeBeveledBox(0.76, 0.032, 0.56, 0.006), deckM, [0, 0.034, 0.02]);

  addMesh(g, makeBeveledBox(0.46, 0.145, 0.36, 0.006), crystalMidM, [0, 0.122, 0.02]);
  for (const ax of [-0.14, 0, 0.14]) {
    addMesh(g, new THREE.TorusGeometry(0.052, 0.008, 5, 12, Math.PI), steelM, [ax, 0.115, -0.165]);
  }
  addMesh(g, makeBeveledBox(0.48, 0.016, 0.38, 0.003), steelM, [0, 0.198, 0.02]);

  const mainDome = buildRibbedDome({
    radius: 0.138,
    height: 0.178,
    drumHeight: 0.032,
    onion: true,
    ribs: 8,
    latheSegs: 14,
    domeMat: crystalBrightM,
    ribMat: steelM,
    finialMat: goldM,
  });
  mainDome.position.set(0, 0.202, 0.02);
  g.add(mainDome);

  for (const [dx, dz] of [[-0.145, -0.09], [0.145, -0.09], [-0.145, 0.13], [0.145, 0.13]]) {
    const sub = buildRibbedDome({
      radius: 0.068,
      height: 0.092,
      drumHeight: 0.018,
      onion: true,
      ribs: 6,
      latheSegs: 12,
      domeMat: crystalMidM,
      ribMat: steelM,
      finialMat: goldM,
    });
    sub.position.set(dx, 0.202, dz);
    g.add(sub);
  }

  for (const [mx, mz] of [[-0.27, -0.16], [0.27, -0.16], [-0.27, 0.20], [0.27, 0.20]]) {
    addMesh(g, new THREE.CylinderGeometry(0.014, 0.036, 0.42, 4), crystalMidM, [mx, 0.255, mz], [0, Math.PI / 4, 0]);
    for (const ry of [0.18, 0.30, 0.42]) {
      const s = 0.056 - ry * 0.05;
      addMesh(g, new THREE.BoxGeometry(s, 0.012, s), steelM, [mx, ry, mz]);
    }
    addMesh(g, new THREE.ConeGeometry(0.024, 0.098, 4), crystalBrightM, [mx, 0.51, mz], [0, Math.PI / 4, 0]);
    addMesh(g, new THREE.CylinderGeometry(0.002, 0.003, 0.045, 5), goldM, [mx, 0.58, mz]);
  }
  return g;
}

// 50. 르당 섬 야자수 해변 방갈로 (에메랄드 산호 바다 + 순백 모래 + 수상 목조 방갈로 + 야자수)
export function buildRedangBeach(): THREE.Group {
  const g = new THREE.Group();
  const shallowM = PAL.waterTurquoise();
  const deepM = PAL.water(0x1f8fb8);
  const sandM = stdMat(0xf4e8c8, { roughness: 0.88, metalness: 0.0 });
  const woodM = PAL.wood();
  const woodDarkM = PAL.woodDark();
  const wallM = PAL.ivory();
  const thatchM = PAL.thatch();
  const palmGreenM = PAL.leafLight();

  addMesh(g, makeRoundedBox(0.94, 0.022, 0.70, 0.09, 0.004, 8), deepM, [0, 0.011, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.38, 0.42, 0.014, 24), shallowM, [0, 0.020, 0.02], undefined, [1.15, 1, 0.85]);
  addMesh(g, new THREE.CylinderGeometry(0.24, 0.30, 0.028, 20), sandM, [-0.14, 0.028, 0.08], undefined, [1.15, 1, 0.82]);

  addMesh(g, makeBeveledBox(0.28, 0.010, 0.075, 0.002), woodM, [0.02, 0.068, -0.02]);
  for (const jx of [-0.08, 0.0, 0.08]) {
    for (const jz of [-0.052, 0.012]) {
      addMesh(g, new THREE.CylinderGeometry(0.006, 0.007, 0.062, 6), woodDarkM, [jx, 0.038, jz]);
    }
  }
  const bung = new THREE.Group();
  bung.position.set(0.22, 0.068, -0.02);
  for (const bx of [-0.11, 0, 0.11]) {
    for (const bz of [-0.10, 0.10]) {
      addMesh(bung, new THREE.CylinderGeometry(0.008, 0.009, 0.065, 6), woodDarkM, [bx, -0.028, bz]);
    }
  }
  addMesh(bung, makeBeveledBox(0.28, 0.016, 0.26, 0.003), woodM, [0, 0.008, 0]);
  addMesh(bung, makeBeveledBox(0.19, 0.105, 0.18, 0.005), wallM, [0.02, 0.068, 0]);
  addMesh(bung, new THREE.BoxGeometry(0.055, 0.068, 0.186), PAL.windowDark(), [0.02, 0.062, 0]);
  addMesh(bung, new THREE.ConeGeometry(0.205, 0.11, 4), thatchM, [0.01, 0.175, 0], [0, Math.PI / 4, 0], [1.15, 1, 1.05]);
  addMesh(bung, new THREE.ConeGeometry(0.095, 0.052, 4), PAL.terracotta(), [0.01, 0.245, 0], [0, Math.PI / 4, 0], [1.1, 1, 1.0]);
  g.add(bung);

  const addPalm = (px: number, pz: number, h: number, rotY: number) => {
    const p = new THREE.Group();
    p.position.set(px, 0.038, pz);
    p.rotation.y = rotY;
    let cx = 0, cy = 0;
    for (let i = 0; i < 6; i++) {
      const tilt = 0.08 + i * 0.065;
      const sh = h / 6;
      const nx = cx + Math.sin(tilt) * sh;
      const ny = cy + Math.cos(tilt) * sh;
      addMesh(p, new THREE.CylinderGeometry(0.011 * (1 - i * 0.08), 0.013 * (1 - i * 0.08), sh * 1.1, 6), woodM, [(cx + nx) * 0.5, (cy + ny) * 0.5, 0], [0, 0, -tilt]);
      cx = nx; cy = ny;
    }
    for (let f = 0; f < 6; f++) {
      const fa = (f / 6) * Math.PI * 2;
      const pts = [
        new THREE.Vector3(cx, cy, 0),
        new THREE.Vector3(cx + Math.cos(fa) * 0.075, cy + 0.038, Math.sin(fa) * 0.075),
        new THREE.Vector3(cx + Math.cos(fa) * 0.155, cy - 0.028, Math.sin(fa) * 0.155),
      ];
      addMesh(p, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 6, 0.015, 4, false), f % 2 ? palmGreenM : PAL.leafMid(), undefined, undefined, [1, 0.36, 1]);
    }
    g.add(p);
  };
  addPalm(-0.24, 0.10, 0.29, -0.4);
  addPalm(-0.14, 0.17, 0.24, 0.9);
  addPalm(-0.30, -0.02, 0.22, -1.2);
  return g;
}

// 51. 코타키나발루 모스크 (시립 수상 모스크 — 라군 수면 + 순백 외벽 + 블루·골드 리브 돔 + 4첨탑)
export function buildKkMosque(): THREE.Group {
  const g = new THREE.Group();
  const lagoonM = PAL.water(0x2e8cb8);
  const whiteM = PAL.white();
  const domeBlueM = stdMat(0x2878c4, { roughness: 0.32, metalness: 0.22 });
  const goldM = PAL.gold();
  const darkM = PAL.windowDark();

  addMesh(g, makeRoundedBox(0.94, 0.020, 0.84, 0.06, 0.004, 8), lagoonM, [0, 0.010, 0]);
  addMesh(g, makeBeveledBox(0.72, 0.032, 0.62, 0.006), whiteM, [0, 0.032, 0.04]);
  addMesh(g, makeBeveledBox(0.16, 0.018, 0.24, 0.003), whiteM, [0, 0.028, -0.32]);

  addMesh(g, makeBeveledBox(0.54, 0.16, 0.44, 0.006), whiteM, [0, 0.125, 0.04]);
  addMesh(g, new THREE.BoxGeometry(0.56, 0.016, 0.46), domeBlueM, [0, 0.210, 0.04]);
  for (let i = -3; i <= 3; i++) {
    addMesh(g, new THREE.BoxGeometry(0.034, 0.075, 0.446), darkM, [i * 0.070, 0.115, 0.04]);
    addMesh(g, new THREE.TorusGeometry(0.018, 0.005, 4, 8, Math.PI), goldM, [i * 0.070, 0.152, -0.184]);
  }

  const mainDome = buildRibbedDome({
    radius: 0.165,
    height: 0.165,
    drumHeight: 0.048,
    ribs: 8,
    latheSegs: 14,
    domeMat: domeBlueM,
    ribMat: goldM,
    finialMat: goldM,
  });
  mainDome.position.set(0, 0.215, 0.04);
  g.add(mainDome);

  for (const sx of [-0.18, 0.18]) {
    for (const sz of [-0.13, 0.21]) {
      const sub = buildRibbedDome({
        radius: 0.056,
        height: 0.058,
        drumHeight: 0.015,
        ribs: 5,
        latheSegs: 10,
        domeMat: domeBlueM,
        ribMat: goldM,
        finialMat: goldM,
      });
      sub.position.set(sx, 0.215, sz);
      g.add(sub);
    }
  }

  for (const [mx, mz] of [[-0.29, -0.19], [0.29, -0.19], [-0.29, 0.27], [0.29, 0.27]]) {
    addMesh(g, new THREE.BoxGeometry(0.056, 0.12, 0.056), whiteM, [mx, 0.10, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.022, 0.026, 0.30, 10), whiteM, [mx, 0.30, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.034, 0.028, 0.016, 10), domeBlueM, [mx, 0.34, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.032, 0.026, 0.016, 10), domeBlueM, [mx, 0.44, mz]);
    addMesh(g, new THREE.SphereGeometry(0.024, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.58), domeBlueM, [mx, 0.455, mz]);
    addMesh(g, new THREE.CylinderGeometry(0.002, 0.003, 0.055, 5), goldM, [mx, 0.505, mz]);
  }
  return g;
}

// 52. 삿포로 TV타워 (오도리 공원 분수 화단 + 정교한 붉은 철골 트러스 + 녹색 전망대·디지털 시계 + 송신탑)
export function buildSapporoTvTower(): THREE.Group {
  const g = new THREE.Group();
  const redM = PAL.redSteel();
  const greenPodM = stdMat(0x2d6858, { roughness: 0.48, metalness: 0.22 });
  const whiteM = PAL.white();
  const glassM = PAL.windowDark();
  const clockGlowM = PAL.warmGlow();
  const grassM = PAL.grass();

  // 오도리 공원 잔디 광장 + 분수대 + 꽃밭 나무
  addMesh(g, makeRoundedBox(0.62, 0.024, 0.54, 0.05, 0.004, 8), grassM, [0, 0.012, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.072, 0.076, 0.016, 16), PAL.concrete(), [0, 0.028, -0.22]);
  addMesh(g, new THREE.CylinderGeometry(0.062, 0.062, 0.010, 14), PAL.water(0x3ba0c2), [0, 0.036, -0.22]);
  for (const [tx, tz, s] of [[-0.24, -0.18, 521], [0.24, -0.18, 522], [-0.24, 0.18, 523], [0.24, 0.18, 524]]) {
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.007, 0.036, 5), PAL.woodDark(), [tx, 0.042, tz]);
    addMesh(g, makeFoliagePuff(0.038, s, 1.1, 0.85, 1.1, 0.22), PAL.leafMid(), [tx, 0.076, tz], undefined, undefined, 0);
  }

  // 하부 3층 전망 출입구 기단 + 4면 아치 개구부
  addMesh(g, makeBeveledBox(0.32, 0.082, 0.32, 0.006), PAL.ivory(), [0, 0.064, 0]);
  addMesh(g, new THREE.BoxGeometry(0.326, 0.028, 0.26), glassM, [0, 0.068, 0]);
  addMesh(g, new THREE.BoxGeometry(0.26, 0.028, 0.326), glassM, [0, 0.068, 0]);

  // 시그니처 6단 정교한 붉은 철골 에펠형 격자 트러스 + 대각 내부 브레이스!
  const levels = [
    [0.10, 0.148], [0.21, 0.118], [0.32, 0.092],
    [0.43, 0.072], [0.54, 0.056], [0.64, 0.044], [0.74, 0.034],
  ];
  for (let l = 0; l < levels.length - 1; l++) {
    const [y0, r0] = levels[l];
    const [y1, r1] = levels[l + 1];
    const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = signs[c];
      const [nx, nz] = signs[(c + 1) % 4];
      const a0 = new THREE.Vector3(sx * r0, y0, sz * r0);
      const a1 = new THREE.Vector3(sx * r1, y1, sz * r1);
      const b0 = new THREE.Vector3(nx * r0, y0, nz * r0);
      const b1 = new THREE.Vector3(nx * r1, y1, nz * r1);
      addStrut(g, a0, a1, 0.0088, redM, 0.010, 6);
      addStrut(g, a1, b1, 0.0056, redM, 0.0056, 5);
      addStrut(g, a0, b1, 0.0040, redM, 0.0040, 5);
      addStrut(g, b0, a1, 0.0040, redM, 0.0040, 5);
    }
  }
  addMesh(g, makeBeveledBox(0.046, 0.50, 0.046, 0.003), PAL.steelMid(), [0, 0.35, 0]);

  // 2단 녹색 전망대 포드 + 4면 발광 디지털 시계 전광판!
  addMesh(g, makeBeveledBox(0.195, 0.092, 0.195, 0.006), greenPodM, [0, 0.615, 0]);
  addMesh(g, makeBeveledBox(0.212, 0.014, 0.212, 0.003), whiteM, [0, 0.662, 0]);
  addMesh(g, new THREE.BoxGeometry(0.202, 0.038, 0.172), glassM, [0, 0.625, 0]);
  addMesh(g, new THREE.BoxGeometry(0.172, 0.038, 0.202), glassM, [0, 0.625, 0]);
  for (const [cx, cz, ry] of [[0, -0.068, 0], [0, 0.068, 0], [-0.068, 0, Math.PI / 2], [0.068, 0, Math.PI / 2]]) {
    addMesh(g, makeBeveledBox(0.106, 0.050, 0.016, 0.003), PAL.steelDark(), [cx, 0.535, cz], [0, ry, 0]);
    addMesh(g, new THREE.BoxGeometry(0.086, 0.028, 0.018), clockGlowM, [cx, 0.535, cz], [0, ry, 0]);
  }

  // 상단 적·백 송신탑 + 원형 안테나 링 2단
  addMesh(g, new THREE.CylinderGeometry(0.012, 0.028, 0.12, 10), redM, [0, 0.79, 0]);
  addMesh(g, new THREE.TorusGeometry(0.032, 0.004, 5, 16), whiteM, [0, 0.80, 0], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.006, 0.011, 0.10, 8), whiteM, [0, 0.90, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.0025, 0.006, 0.11, 8), redM, [0, 1.00, 0]);
  addMesh(g, new THREE.SphereGeometry(0.009, 7, 5), PAL.warmGlow(), [0, 1.058, 0]);

  return g;
}

// 53. 삿포로 시계탑 (정밀 붉은 박공지붕 + 흰 목조 클래프보드·녹색 셔터 + 4면 원형 시계 종탑)
export function buildSapporoClockTower(): THREE.Group {
  const g = new THREE.Group();
  const whiteM = PAL.white();
  const creamM = PAL.ivory();
  const redRoofM = PAL.redSteel();
  const greenTrimM = PAL.hanokGreen();
  const glassM = PAL.windowDark();
  const stoneM = PAL.granite();
  const goldM = PAL.gold();

  // 잔디 정원 + 화강암 기초 + 양옆 정원수
  addMesh(g, makeBeveledBox(0.78, 0.026, 0.88, 0.006), PAL.grass(), [0, 0.013, 0]);
  addMesh(g, makeBeveledBox(0.52, 0.040, 0.64, 0.005), stoneM, [0, 0.044, 0.02]);
  for (const [tx, tz, s] of [[-0.32, -0.32, 531], [0.32, -0.32, 532], [-0.32, 0.32, 533], [0.32, 0.32, 534]]) {
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.008, 0.042, 5), PAL.woodDark(), [tx, 0.046, tz]);
    addMesh(g, makeFoliagePuff(0.045, s, 1.1, 0.9, 1.1, 0.22), PAL.leafMid(), [tx, 0.088, tz], undefined, undefined, 0);
  }

  // 2층 흰색 목조 클래프보드 본관 + 수평 목재 사이딩 몰딩 띠
  addMesh(g, makeBeveledBox(0.48, 0.255, 0.60, 0.006), whiteM, [0, 0.190, 0.02]);
  for (let k = 1; k <= 5; k++) {
    addMesh(g, new THREE.BoxGeometry(0.488, 0.006, 0.608), creamM, [0, 0.068 + k * 0.044, 0.02]);
  }

  // 정면(-Z) 돌출 현관 포치(기둥 4개 + 정밀 대칭 붉은 박공 지붕!)
  addMesh(g, makeBeveledBox(0.24, 0.020, 0.12, 0.003), stoneM, [0, 0.048, -0.33]);
  for (const px of [-0.095, -0.042, 0.042, 0.095]) {
    addMesh(g, new THREE.CylinderGeometry(0.007, 0.008, 0.115, 8), whiteM, [px, 0.115, -0.37]);
  }
  addMesh(g, makeBeveledBox(0.24, 0.018, 0.12, 0.003), greenTrimM, [0, 0.175, -0.33]);
  addMesh(g, makeGableRoof(0.26, 0.085, 0.14, true), redRoofM, [0, 0.184, -0.33]);
  // 현관 목재 문
  addMesh(g, new THREE.BoxGeometry(0.072, 0.095, 0.014), PAL.wood(), [0, 0.105, -0.284]);

  // 측면·정면 녹색 창틀 + 2층 창문 배열
  for (const wy of [0.128, 0.242]) {
    for (let i = -2; i <= 2; i++) {
      const z = 0.02 + i * 0.108;
      for (const sx of [-0.243, 0.243]) {
        addMesh(g, makeBeveledBox(0.010, 0.072, 0.052, 0.002), greenTrimM, [sx, wy, z]);
        addMesh(g, new THREE.BoxGeometry(0.013, 0.058, 0.036), glassM, [sx, wy, z]);
      }
    }
    for (const fx of [-0.145, 0.145]) {
      addMesh(g, makeBeveledBox(0.054, 0.072, 0.010, 0.002), greenTrimM, [fx, wy, -0.283]);
      addMesh(g, new THREE.BoxGeometry(0.038, 0.058, 0.013), glassM, [fx, wy, -0.283]);
    }
  }
  addMesh(g, makeBeveledBox(0.52, 0.020, 0.64, 0.003), greenTrimM, [0, 0.322, 0.02]);

  // 정밀 대칭 붉은 메인 박공 지붕(makeGableRoof!) + 정면 흰 삼각 박공 벽 + 개척사 붉은 별!
  addMesh(g, makeGableRoof(0.54, 0.195, 0.65, true), redRoofM, [0, 0.330, 0.02]);
  addMesh(g, makeGableRoof(0.46, 0.162, 0.016, true), whiteM, [0, 0.332, -0.296]);
  addMesh(g, new THREE.SphereGeometry(0.024, 10, 8), redRoofM, [0, 0.405, -0.308], undefined, [1, 1, 0.4]);

  // 시그니처 사각 시계탑 + 4면 둥근 시계판 + 붉은 사각 첨탑!
  const clk = new THREE.Group();
  clk.position.set(0, 0.455, -0.13);
  addMesh(clk, makeBeveledBox(0.185, 0.22, 0.185, 0.006), whiteM, [0, 0.11, 0]);
  addMesh(clk, makeBeveledBox(0.205, 0.020, 0.205, 0.003), greenTrimM, [0, 0.222, 0]);
  for (const [fx, fz, ry] of [[0, -0.096, 0], [0, 0.096, Math.PI], [-0.096, 0, -Math.PI / 2], [0.096, 0, Math.PI / 2]]) {
    const faceG = new THREE.Group();
    faceG.position.set(fx, 0.132, fz);
    faceG.rotation.y = ry;
    addMesh(faceG, new THREE.CylinderGeometry(0.060, 0.060, 0.010, 18), PAL.steelDark(), [0, 0, 0], [Math.PI / 2, 0, 0]);
    addMesh(faceG, new THREE.CylinderGeometry(0.052, 0.052, 0.012, 18), whiteM, [0, 0, 0], [Math.PI / 2, 0, 0]);
    addMesh(faceG, new THREE.BoxGeometry(0.006, 0.034, 0.016), PAL.steelDark(), [-0.010, 0.010, -0.002], [0, 0, 0.65]);
    addMesh(faceG, new THREE.BoxGeometry(0.005, 0.042, 0.016), PAL.steelDark(), [0.012, 0.012, -0.002], [0, 0, -0.68]);
    clk.add(faceG);
  }
  addMesh(clk, new THREE.ConeGeometry(0.152, 0.185, 4), redRoofM, [0, 0.318, 0], [0, Math.PI / 4, 0]);
  addMesh(clk, new THREE.CylinderGeometry(0.003, 0.006, 0.072, 6), goldM, [0, 0.44, 0]);
  g.add(clk);

  return g;
}

// 54. 오타루 운하 창고 (석조 운하 + 눈 덮인 정밀 박공 석조 창고 열 + 아치 돌다리 + 유람선 + 가스등)
export function buildOtaruCanal(): THREE.Group {
  const g = new THREE.Group();
  const waterM = PAL.water(0x245e82);
  const stoneM = PAL.granite();
  const stoneWarmM = PAL.sandstone();
  const brickM = PAL.brickRed();
  const roofM = PAL.hanokTile();
  const snowM = PAL.snow();
  const lampMetalM = PAL.steelDark();
  const lampGlowM = PAL.warmGlow();

  addMesh(g, makeRoundedBox(0.94, 0.022, 0.68, 0.05, 0.004, 8), waterM, [0, 0.011, 0]);
  addMesh(g, makeBeveledBox(0.92, 0.048, 0.24, 0.005), stoneM, [0, 0.028, 0.20]);
  addMesh(g, makeBeveledBox(0.92, 0.048, 0.16, 0.005), stoneM, [0, 0.028, -0.24]);
  addMesh(g, makeBeveledBox(0.88, 0.010, 0.13, 0.003), snowM, [0, 0.054, -0.24]);

  // 아사쿠사바시 석조 아치 다리(아치 스팬 + 돌 난간 기둥 + 눈 쌓인 난간)
  addMesh(g, makeArchSpanGeo(0.32, 0.068, 0.135, 0.095, 0.012, 12), stoneM, [-0.30, 0.016, -0.02], [0, Math.PI / 2, 0]);
  for (const bx of [-0.365, -0.235]) {
    addMesh(g, makeBeveledBox(0.014, 0.026, 0.34, 0.003), PAL.graniteDark(), [bx, 0.095, -0.02]);
    addMesh(g, new THREE.BoxGeometry(0.016, 0.008, 0.34), snowM, [bx, 0.110, -0.02]);
  }

  // 운하 위 작은 관광 유람선(오타루 운하 크루즈)
  addMesh(g, makeBeveledBox(0.145, 0.020, 0.056, 0.005), PAL.white(), [0.16, 0.030, -0.03]);
  addMesh(g, makeBeveledBox(0.088, 0.018, 0.046, 0.003), PAL.windowBlue(), [0.16, 0.046, -0.03]);

  // 석조·붉은벽돌 오타루 창고 4동(정밀 박공 지붕 + 하얀 눈 담요 + 아치 창문!)
  const warehouses: Array<[number, number, number, number, THREE.Material]> = [
    [-0.25, 0.18, 0.15, 0.20, stoneWarmM],
    [-0.04, 0.19, 0.17, 0.22, brickM],
    [0.17, 0.18, 0.155, 0.20, stoneM],
    [0.36, 0.17, 0.14, 0.19, stoneWarmM],
  ];
  for (const [wx, ww, wh, wd, mat] of warehouses) {
    addMesh(g, makeBeveledBox(ww, wh, wd, 0.005), mat, [wx, 0.052 + wh * 0.5, 0.20]);
    for (const wy of [0.105, 0.170]) {
      addMesh(g, makeBeveledBox(0.034, 0.030, wd + 0.008, 0.002), PAL.windowDark(), [wx - 0.042, wy, 0.20]);
      addMesh(g, makeBeveledBox(0.034, 0.030, wd + 0.008, 0.002), PAL.windowDark(), [wx + 0.042, wy, 0.20]);
    }
    // 박공 지붕(처마가 운하 쪽으로) + 위층 눈 덮임
    addMesh(g, makeGableRoof(wd + 0.016, 0.074, ww + 0.006, false), roofM, [wx, 0.052 + wh, 0.20]);
    addMesh(g, makeGableRoof(wd + 0.012, 0.068, ww - 0.006, false), snowM, [wx, 0.052 + wh + 0.012, 0.20]);
  }

  // 오타루 운하 시그니처 주철 가스등 6개 (따뜻한 호박빛 구형 램프 + 장식 브래킷)
  for (let i = 0; i < 6; i++) {
    const lx = -0.37 + i * 0.15;
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.009, 0.13, 8), lampMetalM, [lx, 0.118, -0.175]);
    addMesh(g, new THREE.CylinderGeometry(0.014, 0.016, 0.022, 8), lampMetalM, [lx, 0.064, -0.175]);
    addMesh(g, new THREE.SphereGeometry(0.017, 10, 8), lampGlowM, [lx, 0.192, -0.175]);
    addMesh(g, new THREE.ConeGeometry(0.023, 0.014, 8), lampMetalM, [lx, 0.210, -0.175]);
  }
  return g;
}

// 55. 노보리베츠 온천 (지옥계곡 다층 유황 암봉 + 우윳빛 온천탕 + 피어오르는 수증기 + 나무 탐방로·도리이·석등)
export function buildNoboribetsu(): THREE.Group {
  const g = new THREE.Group();
  const sulfurM = PAL.sulfurRock();
  const rockRedM = stdMat(0xa45d3c, { roughness: 0.9, metalness: 0.0 });
  const rockGreyM = PAL.granite();
  const onsenWaterM = stdMat(0x7fd2de, { roughness: 0.14, metalness: 0.05 });
  const steamM = stdMat(0xf7fafd, { roughness: 0.92, metalness: 0.0 });
  const redM = PAL.redSteel();
  const woodM = PAL.wood();

  addMesh(g, new THREE.CylinderGeometry(0.46, 0.49, 0.036, 24), rockGreyM, [0, 0.018, 0], undefined, [1.08, 1, 0.92]);

  // 거친 다층 지옥계곡 화산 암봉 군락 (부드러운 원뿔 대신 불규칙한 바위 덩어리 조합!)
  const crags: Array<[number, number, number, number, number, THREE.Material]> = [
    [-0.31, 0.14, 0.30, 0.15, 5510, sulfurM], [-0.14, 0.22, 0.36, 0.17, 5511, rockRedM],
    [0.08, 0.24, 0.33, 0.16, 5512, sulfurM], [0.26, 0.16, 0.30, 0.15, 5513, rockRedM],
    [0.36, 0.02, 0.20, 0.12, 5514, rockGreyM], [-0.38, -0.04, 0.19, 0.12, 5515, rockRedM],
    [-0.22, 0.06, 0.16, 0.11, 5516, sulfurM], [0.22, 0.04, 0.15, 0.11, 5517, sulfurM],
  ];
  for (const [cx, cz, ch, cr, seed, mat] of crags) {
    addMesh(g, makeFoliagePuff(cr, seed, 1.05, ch / (cr * 1.4), 0.92, 0.26), mat, [cx, 0.036 + ch * 0.34, cz], undefined, undefined, 0);
  }
  // 온천 연못 주변 바위 테두리 + 우윳빛 온천수 2곳
  addMesh(g, new THREE.TorusGeometry(0.185, 0.024, 6, 18), rockGreyM, [-0.04, 0.044, -0.04], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.18, 0.20, 0.018, 18), onsenWaterM, [-0.04, 0.042, -0.04]);
  addMesh(g, new THREE.TorusGeometry(0.115, 0.018, 6, 14), sulfurM, [0.18, 0.044, -0.10], [Math.PI / 2, 0, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.11, 0.12, 0.018, 14), onsenWaterM, [0.18, 0.044, -0.10]);

  // 몽글몽글 피어오르는 하얀 수증기 기둥 4줄기!
  for (const [sx, sz, hMul, seed] of [
    [-0.08, -0.02, 1.05, 551], [0.06, 0.04, 0.88, 552],
    [0.19, -0.09, 0.78, 553], [-0.15, 0.06, 0.72, 554],
  ]) {
    for (let k = 0; k < 4; k++) {
      const py = 0.078 + k * 0.070 * hMul;
      const pr = (0.032 + k * 0.015) * hMul;
      addMesh(g, makeFoliagePuff(pr, seed + k * 7, 1.1, 0.95, 1.1, 0.24), steamM, [sx + k * 0.012, py, sz - k * 0.008], undefined, undefined, 1.2);
    }
  }

  // 계곡 탐방 나무 데크 + 난간 기둥 + 붉은 도리이 문 + 전통 석등 2개
  addMesh(g, makeBeveledBox(0.36, 0.012, 0.088, 0.002), woodM, [-0.12, 0.052, -0.24], [0, 0.20, 0]);
  for (let i = -3; i <= 3; i++) {
    addMesh(g, new THREE.CylinderGeometry(0.0035, 0.004, 0.032, 5), PAL.woodDark(), [-0.12 + i * 0.05, 0.072, -0.20 + i * 0.01]);
  }
  const torii = new THREE.Group();
  torii.position.set(-0.22, 0.036, -0.27);
  torii.rotation.y = 0.24;
  for (const tx of [-0.070, 0.070]) {
    addMesh(torii, new THREE.CylinderGeometry(0.010, 0.013, 0.19, 8), redM, [tx, 0.095, 0]);
    addMesh(torii, new THREE.CylinderGeometry(0.016, 0.018, 0.032, 8), PAL.basalt(), [tx, 0.016, 0]);
  }
  addMesh(torii, makeBeveledBox(0.215, 0.016, 0.024, 0.003), redM, [0, 0.185, 0]);
  addMesh(torii, makeBeveledBox(0.225, 0.010, 0.028, 0.002), PAL.steelDark(), [0, 0.196, 0]);
  addMesh(torii, makeBeveledBox(0.172, 0.012, 0.016, 0.002), redM, [0, 0.148, 0]);
  g.add(torii);
  // 전통 석등 2개
  for (const [lx, lz] of [[-0.04, -0.32], [0.08, -0.29]]) {
    addMesh(g, new THREE.CylinderGeometry(0.010, 0.016, 0.045, 6), rockGreyM, [lx, 0.058, lz]);
    addMesh(g, new THREE.BoxGeometry(0.020, 0.022, 0.020), PAL.warmGlow(), [lx, 0.090, lz]);
    addMesh(g, new THREE.ConeGeometry(0.026, 0.018, 6), rockGreyM, [lx, 0.110, lz]);
  }
  return g;
}

// 56. 후라노 눈 덮인 나무 (순백 설원 언덕 + 눈 소복한 가문비나무 군락 + 눈 덮인 닝구르테라스 통나무 오두막)
export function buildFuranoSnowTree(): THREE.Group {
  const g = new THREE.Group();
  const snowM = PAL.snow();
  const snowShadeM = stdMat(0xd6e5f5, { roughness: 0.68, metalness: 0.0 });
  const pineM = PAL.leafDark();
  const trunkM = PAL.woodDark();
  const woodM = PAL.wood();
  const warmGlowM = PAL.warmGlow();

  const hillPts: THREE.Vector2[] = [
    new THREE.Vector2(0.46, 0.0), new THREE.Vector2(0.45, 0.042),
    new THREE.Vector2(0.32, 0.12), new THREE.Vector2(0.15, 0.172), new THREE.Vector2(0.002, 0.188),
  ];
  addMesh(g, new THREE.LatheGeometry(hillPts, 28), snowM, [0, 0, 0], undefined, [1.1, 1, 0.88]);
  addMesh(g, new THREE.SphereGeometry(0.22, 16, 10), snowShadeM, [-0.22, 0.048, 0.10], undefined, [1.2, 0.42, 0.9]);
  addMesh(g, new THREE.SphereGeometry(0.18, 14, 10), snowShadeM, [0.24, 0.042, 0.12], undefined, [1.1, 0.42, 0.9]);

  // 5단 물결 가지 눈 덮인 홋카이도 가문비나무 빌더
  const addSnowPine = (x: number, y: number, z: number, scale: number) => {
    const t = new THREE.Group();
    t.position.set(x, y, z);
    t.scale.setScalar(scale);
    addMesh(t, new THREE.CylinderGeometry(0.018, 0.034, 0.16, 8), trunkM, [0, 0.08, 0]);
    for (let k = 0; k < 5; k++) {
      const cy = 0.13 + k * 0.095;
      const r = 0.18 - k * 0.030;
      const h = 0.155 - k * 0.015;
      addMesh(t, new THREE.ConeGeometry(r, h, 10), pineM, [0, cy, 0], [0, k * 0.35, 0], undefined, 0);
      addMesh(t, new THREE.ConeGeometry(r * 0.88, h * 0.72, 10), snowM, [0, cy + h * 0.24, 0], [0, k * 0.35 + 0.18, 0], undefined, 0.5);
    }
    g.add(t);
  };

  addSnowPine(-0.02, 0.172, 0.0, 1.05);
  addSnowPine(-0.20, 0.132, -0.06, 0.74);
  addSnowPine(0.19, 0.136, 0.08, 0.80);
  addSnowPine(-0.14, 0.142, 0.16, 0.64);
  addSnowPine(0.25, 0.112, -0.10, 0.60);
  addSnowPine(-0.28, 0.098, 0.06, 0.52);

  // 아늑한 닝구르테라스 통나무 오두막(정밀 박공 눈 지붕 + 굴뚝 + 따뜻한 창문 불빛 + 나무 울타리!)
  const cabin = new THREE.Group();
  cabin.position.set(0.05, 0.118, -0.22);
  cabin.rotation.y = -0.28;
  addMesh(cabin, makeBeveledBox(0.145, 0.088, 0.115, 0.004), woodM, [0, 0.044, 0]);
  addMesh(cabin, new THREE.BoxGeometry(0.036, 0.032, 0.120), warmGlowM, [-0.032, 0.048, 0]);
  addMesh(cabin, new THREE.BoxGeometry(0.036, 0.032, 0.120), warmGlowM, [0.032, 0.048, 0]);
  addMesh(cabin, makeGableRoof(0.138, 0.072, 0.165, false), snowM, [0, 0.088, 0]);
  addMesh(cabin, makeBeveledBox(0.022, 0.048, 0.022, 0.002), PAL.brickRed(), [0.042, 0.135, 0.028]);
  g.add(cabin);

  // 설원 나무 울타리
  for (let i = -3; i <= 3; i++) {
    addMesh(g, new THREE.CylinderGeometry(0.004, 0.005, 0.042, 5), trunkM, [i * 0.055 - 0.10, 0.115, -0.30]);
  }
  addMesh(g, new THREE.BoxGeometry(0.35, 0.006, 0.006), woodM, [-0.10, 0.126, -0.30]);

  return g;
}

// 57. 비에이 (코발트 청의 호수 + 하얀 자작나무 고사목 + 패치워크 언덕·마일드세븐 나무 행렬)
export function buildBieiHills(): THREE.Group {
  const g = new THREE.Group();
  const bluePondM = stdMat(0x24a2d8, { roughness: 0.09, metalness: 0.14 });
  const hill1M = PAL.grass();
  const hill2M = stdMat(0xa8b858, { roughness: 0.88, metalness: 0.0 });
  const hill3M = stdMat(0xb69464, { roughness: 0.88, metalness: 0.0 });
  const birchWhiteM = PAL.white();
  const larchM = PAL.leafDark();
  const pineM = PAL.leafMid();

  addMesh(g, makeRoundedBox(0.92, 0.024, 0.68, 0.08, 0.005, 8), PAL.granite(), [0, 0.012, 0]);
  addMesh(g, new THREE.CylinderGeometry(0.33, 0.35, 0.015, 24), bluePondM, [-0.10, 0.026, -0.10], undefined, [1.22, 1, 0.68]);

  const birches: Array<[number, number, number]> = [
    [-0.28, -0.14, 0.23], [-0.16, -0.06, 0.28], [-0.04, -0.16, 0.21],
    [0.06, -0.08, 0.26], [-0.22, -0.02, 0.20], [0.14, -0.13, 0.22], [-0.10, -0.19, 0.19],
  ];
  for (let i = 0; i < birches.length; i++) {
    const [bx, bz, bh] = birches[i];
    addMesh(g, new THREE.CylinderGeometry(0.005, 0.0095, bh, 6), birchWhiteM, [bx, 0.026 + bh * 0.5, bz], [0, 0, (i % 2 ? 1 : -1) * 0.05]);
    addStrut(g, new THREE.Vector3(bx, 0.026 + bh * 0.62, bz), new THREE.Vector3(bx + 0.034, 0.026 + bh * 0.86, bz + 0.01), 0.0026, birchWhiteM, 0.0038, 4);
    addStrut(g, new THREE.Vector3(bx, 0.026 + bh * 0.70, bz), new THREE.Vector3(bx - 0.030, 0.026 + bh * 0.93, bz - 0.015), 0.0024, birchWhiteM, 0.0034, 4);
  }

  addMesh(g, new THREE.SphereGeometry(0.32, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hill1M, [-0.16, 0.024, 0.15], undefined, [1.2, 0.58, 0.72]);
  addMesh(g, new THREE.SphereGeometry(0.30, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hill2M, [0.16, 0.024, 0.14], undefined, [1.15, 0.54, 0.68]);
  addMesh(g, new THREE.SphereGeometry(0.24, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), hill3M, [0.02, 0.024, 0.22], undefined, [1.3, 0.45, 0.55]);

  for (let i = 0; i < 7; i++) {
    const x = -0.26 + i * 0.088;
    const hillY = 0.175 + Math.cos((x / 0.34) * Math.PI * 0.5) * 0.032;
    const h = 0.155 + (i === 3 ? 0.048 : (i % 2) * 0.022);
    addMesh(g, new THREE.CylinderGeometry(0.006, 0.009, 0.045, 5), PAL.woodDark(), [x, hillY, 0.15]);
    addMesh(g, new THREE.ConeGeometry(0.038, h, 7), i % 2 === 0 ? larchM : pineM, [x, hillY + h * 0.5 + 0.02, 0.15], undefined, undefined, 0);
  }

  return g;
}
