// 패러세일링 장면: 흰 보트(파란 지붕)가 빨강·주황·노랑 낙하산에 매달린 두 사람을 끌고 돈다.
// 보트 길이 = 1, 수면 y=0, 앞 -Z. 실제 사진의 배·낙하산·옷차림을 따라 만들었다.

import * as THREE from 'three';
import { addMesh, addStrut, bakeRawToGeos, instantiateBaked, makeBeveledBox, makeLoftGeo, stdMat } from './kit';

export interface ParasailModel {
  group: THREE.Group;
  /** rise: 0 = 배 갑판 바로 위, 1 = 줄을 다 풀고 하늘 위 */
  update(tSec: number, rise: number): void;
  dispose(): void;
}

const GORES = 16;
const GORE_COLORS = [0xd9202e, 0xd9202e, 0xf0601f, 0xf6b51e];
const CANOPY_R = 0.62;
const RIDER_DROP = 0.86; // 낙하산 테두리에서 사람 어깨까지

function bake(raw: THREE.Group) {
  const baked = bakeRawToGeos(raw, { centerXZ: false, alignBottomY: false, aoStrength: 0.1 });
  const inst = instantiateBaked(baked);
  return {
    group: inst.group,
    dispose() {
      inst.dispose();
      baked.solid?.dispose();
      baked.glass?.dispose();
    },
  };
}

function buildBoat(): THREE.Group {
  const g = new THREE.Group();
  const white = stdMat(0xf6f7f5, { roughness: 0.34, metalness: 0.04 });
  const navy = stdMat(0x1f3fa0, { roughness: 0.62 });
  const deck = stdMat(0xd8dcdc, { roughness: 0.7 });
  const steel = stdMat(0xd3dae0, { roughness: 0.3, metalness: 0.7 });
  const dark = stdMat(0x24292f, { roughness: 0.5, metalness: 0.2 });

  const ring = (z: number, half: number, top: number, keel: number) => [
    new THREE.Vector3(-half, top, z),
    new THREE.Vector3(-half * 0.82, keel + 0.03, z),
    new THREE.Vector3(0, keel, z),
    new THREE.Vector3(half * 0.82, keel + 0.03, z),
    new THREE.Vector3(half, top, z),
  ];
  addMesh(g, makeLoftGeo([
    ring(-0.52, 0.012, 0.185, 0.13),
    ring(-0.4, 0.09, 0.168, 0.05),
    ring(-0.2, 0.15, 0.148, 0),
    ring(0.12, 0.166, 0.135, -0.02),
    ring(0.48, 0.16, 0.13, -0.02),
  ], true), white);
  addMesh(g, new THREE.BoxGeometry(0.285, 0.012, 0.6), deck, [0, 0.138, 0.16]);
  addMesh(g, makeBeveledBox(0.012, 0.035, 0.66, 0.004), navy, [0.163, 0.105, 0.14]);
  addMesh(g, makeBeveledBox(0.012, 0.035, 0.66, 0.004), navy, [-0.163, 0.105, 0.14]);
  // 조종석과 앞유리, 파란 지붕
  addMesh(g, makeBeveledBox(0.15, 0.085, 0.09, 0.015), white, [0, 0.185, -0.1]);
  addMesh(g, makeBeveledBox(0.15, 0.055, 0.008, 0.003), dark, [0, 0.245, -0.125], [-0.35, 0, 0]);
  addMesh(g, makeBeveledBox(0.3, 0.018, 0.34, 0.008), navy, [0, 0.4, -0.02]);
  for (const sx of [-1, 1]) {
    for (const z of [-0.17, 0.13]) {
      addStrut(g, new THREE.Vector3(sx * 0.135, 0.14, z), new THREE.Vector3(sx * 0.135, 0.395, z), 0.007, steel);
    }
    addMesh(g, makeBeveledBox(0.05, 0.05, 0.26, 0.012), white, [sx * 0.118, 0.165, 0.09]);
    // 뒤쪽 견인 기둥
    addStrut(g, new THREE.Vector3(sx * 0.1, 0.14, 0.26), new THREE.Vector3(0, 0.46, 0.2), 0.009, steel);
    addMesh(g, makeBeveledBox(0.06, 0.12, 0.07, 0.018), dark, [sx * 0.06, 0.12, 0.52]);
  }
  // 조종하는 사람
  addMesh(g, new THREE.CapsuleGeometry(0.026, 0.06, 4, 8), stdMat(0xe9d9a8), [0.03, 0.225, -0.03]);
  addMesh(g, new THREE.SphereGeometry(0.024, 10, 8), stdMat(0x9a6a47), [0.03, 0.3, -0.03]);
  return g;
}

/** 줄에 매달려 앉은 사람(어깨 높이 y=0, 배를 바라보는 -Z 쪽으로 다리를 뻗음). */
function addRider(g: THREE.Group, x: number, opts: { sleeve: number; pants: number; longHair: boolean; size: number }) {
  const skin = stdMat(0xf0c4a0, { roughness: 0.65 });
  const vest = stdMat(0x2b2930, { roughness: 0.75 });
  const sleeve = stdMat(opts.sleeve, { roughness: 0.75 });
  const pants = stdMat(opts.pants, { roughness: 0.75 });
  const hair = stdMat(0x1d1714, { roughness: 0.6 });
  const s = opts.size;
  const v = (a: number, b: number, c: number) => new THREE.Vector3(x + a * s, b * s, c * s);

  addMesh(g, new THREE.CapsuleGeometry(0.052 * s, 0.09 * s, 5, 10), vest, [x, -0.07 * s, 0], [0.12, 0, 0]);
  addMesh(g, new THREE.SphereGeometry(0.05 * s, 14, 11), skin, [x, 0.075 * s, -0.006]);
  addMesh(g, new THREE.SphereGeometry(0.054 * s, 14, 11, 0, Math.PI * 2, 0, 1.75), hair, [x, 0.082 * s, 0.006], [0.5, 0, 0]);
  if (opts.longHair) addMesh(g, new THREE.CapsuleGeometry(0.026 * s, 0.05 * s, 4, 8), hair, [x, 0.03 * s, 0.05 * s], [-0.35, 0, 0]);
  for (const sx of [-1, 1]) {
    // 어깨끈을 잡은 팔
    addStrut(g, v(sx * 0.052, -0.02, 0), v(sx * 0.088, 0.03, -0.03), 0.017 * s, sleeve, 0.019 * s, 7);
    addStrut(g, v(sx * 0.088, 0.03, -0.03), v(sx * 0.076, 0.125, -0.01), 0.014 * s, sleeve, 0.016 * s, 7);
    addMesh(g, new THREE.SphereGeometry(0.018 * s, 8, 6), skin, [x + sx * 0.076 * s, 0.135 * s, -0.01 * s]);
    // 앉은 다리
    addStrut(g, v(sx * 0.03, -0.14, -0.01), v(sx * 0.036, -0.15, -0.115), 0.026 * s, pants, 0.03 * s, 8);
    addStrut(g, v(sx * 0.036, -0.15, -0.105), v(sx * 0.038, -0.265, -0.15), 0.016 * s, skin, 0.021 * s, 7);
    addMesh(g, new THREE.SphereGeometry(0.02 * s, 8, 6), skin, [x + sx * 0.038 * s, -0.272 * s, -0.162 * s], undefined, [0.9, 0.7, 1.5]);
  }
}

function canopyPoint(goreU: number, theta: number): THREE.Vector3 {
  // 폭마다 살짝 부풀고 테두리는 물결 모양
  const bulge = 1 + 0.045 * Math.sin((goreU % 1) * Math.PI) * Math.sin(theta);
  const a = (goreU / GORES) * Math.PI * 2;
  const r = CANOPY_R * Math.sin(theta) * bulge;
  return new THREE.Vector3(Math.cos(a) * r, CANOPY_R * 0.86 * (Math.cos(theta) - Math.cos(1.5)), Math.sin(a) * r);
}

function buildCanopyGeo(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const U = 4;
  const T = 7;
  for (let gi = 0; gi < GORES; gi++) {
    c.setHex(GORE_COLORS[gi % GORE_COLORS.length]);
    for (let u = 0; u < U; u++) {
      for (let t = 0; t < T; t++) {
        const th = (k: number) => 0.09 + ((1.5 - 0.09) * k) / T;
        const [a, b, d, e] = [
          canopyPoint(gi + u / U, th(t)),
          canopyPoint(gi + (u + 1) / U - (u + 1 === U ? 1e-6 : 0), th(t)),
          canopyPoint(gi + u / U, th(t + 1)),
          canopyPoint(gi + (u + 1) / U - (u + 1 === U ? 1e-6 : 0), th(t + 1)),
        ];
        for (const p of [a, b, d, b, e, d]) {
          pos.push(p.x, p.y, p.z);
          col.push(c.r, c.g, c.b);
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export function createParasail(): ParasailModel {
  const group = new THREE.Group();
  const boat = bake(buildBoat());
  group.add(boat.group);

  const flyer = new THREE.Group(); // 원점 = 두 사람 어깨 높이
  group.add(flyer);

  const rawRiders = new THREE.Group();
  addRider(rawRiders, -0.1, { sleeve: 0x26262c, pants: 0x3b4048, longHair: false, size: 1.12 });
  addRider(rawRiders, 0.1, { sleeve: 0xf3f4f2, pants: 0xe5316f, longHair: true, size: 1 });
  const bar = stdMat(0x2450a8, { roughness: 0.55 });
  addStrut(rawRiders, new THREE.Vector3(-0.24, 0.2, 0), new THREE.Vector3(0.24, 0.2, 0), 0.013, bar);
  const riders = bake(rawRiders);
  flyer.add(riders.group);

  const canopyGeo = buildCanopyGeo();
  const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, side: THREE.DoubleSide });
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.castShadow = true;
  canopy.position.y = RIDER_DROP;
  flyer.add(canopy);

  // 낙하산 줄
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < GORES; i++) {
    const a = (i / GORES) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * CANOPY_R, RIDER_DROP, Math.sin(a) * CANOPY_R));
    pts.push(new THREE.Vector3(Math.cos(a) >= 0 ? 0.24 : -0.24, 0.2, 0));
  }
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineBasicMaterial({ color: 0xf4f4f0, transparent: true, opacity: 0.75 });
  flyer.add(new THREE.LineSegments(lineGeo, lineMat));

  // 배와 사람을 잇는 견인 줄(길이는 매 프레임 맞춘다)
  const ropeGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 1, 5, 1, true);
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xf2efe4, roughness: 0.7 });
  const rope = new THREE.Mesh(ropeGeo, ropeMat);
  group.add(rope);

  const winch = new THREE.Vector3(0, 0.46, 0.2);
  const hook = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  return {
    group,
    update(tSec, rise) {
      boat.group.rotation.x = 0.06 + Math.sin(tSec * 4.2) * 0.018;
      boat.group.rotation.z = -0.07 + Math.sin(tSec * 2.7) * 0.02;
      boat.group.position.y = 0.02 + Math.sin(tSec * 4.6) * 0.012;

      const sway = Math.sin(tSec * 1.15);
      flyer.position.set(
        sway * 0.16 * rise + 0.22 * rise,
        0.42 + 0.92 * rise + Math.sin(tSec * 1.7) * 0.05 * rise,
        0.42 + 1.45 * rise,
      );
      // 줄이 당기는 쪽으로 기울고, 좌우로 살랑거린다
      flyer.rotation.set(0.24, 0, -sway * 0.1);
      const breathe = 1 + Math.sin(tSec * 3.3) * 0.015;
      canopy.scale.set(breathe, 1 / breathe, breathe);

      hook.set(0, 0.2, 0).applyEuler(flyer.rotation).add(flyer.position);
      dir.subVectors(hook, winch);
      const len = Math.max(0.01, dir.length());
      rope.position.addVectors(hook, winch).multiplyScalar(0.5);
      rope.scale.set(1, len, 1);
      rope.quaternion.setFromUnitVectors(up, dir.divideScalar(len));
    },
    dispose() {
      boat.dispose();
      riders.dispose();
      for (const d of [canopyGeo, canopyMat, lineGeo, lineMat, ropeGeo, ropeMat]) d.dispose();
    },
  };
}
