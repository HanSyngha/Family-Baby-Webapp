// 모형 약속(src/components/storymap/three/models/index.ts) 브리지.
// 동시 작업 중인 models/index.ts가 존재하면 자동으로 동적 로드해 사용하고,
// 아직 없을 때는 약속된 규격(크기 1, 바닥 y=0, 앞 -Z)의 깔끔한 임시 모형으로 대체한다.

import * as THREE from 'three';

export type VehicleKind = 'car' | 'plane' | 'train' | 'ship';

export interface VehicleModel {
  group: THREE.Group;
  update(tSec: number, speed01: number, bank: number): void;
  dispose(): void;
}

export interface LandmarkDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: string;
  heightKm: number; // 화면에서 보일 과장된 높이의 기준
}

export interface PropAsset {
  group: THREE.Group;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface ModelsModule {
  createVehicle: (kind: VehicleKind) => VehicleModel;
  setCarPlate?: (text: string | null) => void;
  createParasail?: () => { group: THREE.Group; update(tSec: number, rise: number): void; dispose(): void };
  LANDMARKS: LandmarkDef[];
  createLandmark: (kind: string) => { group: THREE.Group; dispose(): void };
  createCityBlock?: (seed?: number) => PropAsset;
  createBroadleafTree?: (seed?: number) => PropAsset;
  createConiferTree?: (seed?: number) => PropAsset;
  createPalmTree?: (seed?: number) => PropAsset;
  createCloud?: (seed?: number) => PropAsset;
}

// Vite glob(eager: true) — StoryMap3D 자체가 동적 import이므로 초기 번들에는 들어가지 않으며,
// models/index.ts가 없으면 빈 객체로 안전하게 통과하고 생기면 즉시 정식 모형을 사용한다.
const externalModules = import.meta.glob<ModelsModule>('./models/index.ts', { eager: true });

let loadedModule: ModelsModule | null = null;

function disposeGroup(root: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  root.traverse(obj => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) geos.add(obj.geometry);
      const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of ms) if (m) mats.add(m);
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

function addPart(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** models/index.ts가 아직 없을 때 쓰는 임시 탈것 모형(크기 1, 바닥 y=0, 앞 -Z). */
function createFallbackVehicle(kind: VehicleKind): VehicleModel {
  const group = new THREE.Group();
  const bodyRoot = new THREE.Group();
  group.add(bodyRoot);

  if (kind === 'plane') {
    const white = new THREE.MeshStandardMaterial({ color: 0xf7f9fc, roughness: 0.34, metalness: 0.15 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x1d7896, roughness: 0.42, metalness: 0.2 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1a2d42, roughness: 0.12, metalness: 0.25 });
    const engMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.36, metalness: 0.65 });

    // 동체 (앞 -Z)
    const fuse = new THREE.CylinderGeometry(0.068, 0.056, 0.78, 14);
    fuse.rotateX(Math.PI / 2);
    addPart(bodyRoot, fuse, white, 0, 0.14, 0.02);
    const nose = new THREE.SphereGeometry(0.068, 12, 10);
    nose.scale(1, 0.95, 1.9);
    addPart(bodyRoot, nose, white, 0, 0.14, -0.37);
    const tailCone = new THREE.ConeGeometry(0.056, 0.2, 12);
    tailCone.rotateX(Math.PI / 2);
    addPart(bodyRoot, tailCone, white, 0, 0.145, 0.47);
    // 조종석 유리
    const cockpit = new THREE.BoxGeometry(0.088, 0.036, 0.09);
    addPart(bodyRoot, cockpit, glass, 0, 0.18, -0.34);
    // 주날개(후퇴익)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -0.14);
    wingShape.lineTo(0.49, 0.12);
    wingShape.lineTo(0.46, 0.19);
    wingShape.lineTo(0, 0.05);
    wingShape.lineTo(-0.46, 0.19);
    wingShape.lineTo(-0.49, 0.12);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.018, bevelEnabled: false });
    wingGeo.rotateX(Math.PI / 2);
    addPart(bodyRoot, wingGeo, white, 0, 0.135, -0.02);
    // 수직·수평 꼬리날개
    const vTail = new THREE.BoxGeometry(0.018, 0.2, 0.16);
    addPart(bodyRoot, vTail, accent, 0, 0.25, 0.39);
    const hTail = new THREE.BoxGeometry(0.32, 0.014, 0.09);
    addPart(bodyRoot, hTail, white, 0, 0.16, 0.42);
    // 엔진 2기
    const engGeo = new THREE.CylinderGeometry(0.032, 0.028, 0.13, 10);
    engGeo.rotateX(Math.PI / 2);
    addPart(bodyRoot, engGeo, engMat, -0.2, 0.10, -0.02);
    addPart(bodyRoot, engGeo, engMat, 0.2, 0.10, -0.02);
  } else if (kind === 'train') {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe9eef4, roughness: 0.36, metalness: 0.2 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xd14334, roughness: 0.45, metalness: 0.1 });
    const win = new THREE.MeshStandardMaterial({ color: 0x1b2e44, roughness: 0.15, metalness: 0.2 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x383e46, roughness: 0.7, metalness: 0.3 });

    // 2량 편성 (길이 1.0, 앞 -Z)
    for (const cz of [-0.26, 0.26]) {
      addPart(bodyRoot, new THREE.BoxGeometry(0.22, 0.17, 0.45), bodyMat, 0, 0.145, cz);
      addPart(bodyRoot, new THREE.BoxGeometry(0.226, 0.04, 0.454), stripe, 0, 0.11, cz);
      addPart(bodyRoot, new THREE.BoxGeometry(0.228, 0.055, 0.39), win, 0, 0.175, cz);
      addPart(bodyRoot, new THREE.BoxGeometry(0.18, 0.06, 0.4), dark, 0, 0.035, cz);
    }
    const nose = new THREE.SphereGeometry(0.105, 10, 8);
    nose.scale(1, 0.8, 0.9);
    addPart(bodyRoot, nose, bodyMat, 0, 0.13, -0.46);
  } else if (kind === 'ship') {
    const hull = new THREE.MeshStandardMaterial({ color: 0x1c4f78, roughness: 0.48, metalness: 0.15 });
    const deck = new THREE.MeshStandardMaterial({ color: 0xf7f9fb, roughness: 0.4, metalness: 0.1 });
    const cabin = new THREE.MeshStandardMaterial({ color: 0x20384e, roughness: 0.16, metalness: 0.2 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xe6653c, roughness: 0.5, metalness: 0.05 });

    // 선체 (앞 -Z 뾰족)
    const hullShape = new THREE.Shape();
    hullShape.moveTo(0, -0.5);
    hullShape.lineTo(0.18, -0.18);
    hullShape.lineTo(0.16, 0.46);
    hullShape.lineTo(-0.16, 0.46);
    hullShape.lineTo(-0.18, -0.18);
    hullShape.closePath();
    const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.13, bevelEnabled: false });
    hullGeo.rotateX(Math.PI / 2);
    addPart(bodyRoot, hullGeo, hull, 0, 0.13, 0);
    addPart(bodyRoot, new THREE.BoxGeometry(0.26, 0.1, 0.54), deck, 0, 0.18, 0.08);
    addPart(bodyRoot, new THREE.BoxGeometry(0.21, 0.075, 0.3), deck, 0, 0.265, 0.05);
    addPart(bodyRoot, new THREE.BoxGeometry(0.22, 0.04, 0.24), cabin, 0, 0.27, 0.03);
    addPart(bodyRoot, new THREE.CylinderGeometry(0.035, 0.045, 0.12, 10), trim, 0, 0.34, 0.18);
  } else {
    // car: 따뜻한 테라코타-코랄 SUV/세단 실루엣(앞 -Z)
    const paint = new THREE.MeshStandardMaterial({ color: 0xe35d36, roughness: 0.34, metalness: 0.22 });
    const roof = new THREE.MeshStandardMaterial({ color: 0xf8f3eb, roughness: 0.4, metalness: 0.1 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1e3246, roughness: 0.12, metalness: 0.25 });
    const wheel = new THREE.MeshStandardMaterial({ color: 0x262a2f, roughness: 0.82, metalness: 0.05 });

    addPart(bodyRoot, new THREE.BoxGeometry(0.46, 0.18, 0.92), paint, 0, 0.19, 0);
    addPart(bodyRoot, new THREE.BoxGeometry(0.41, 0.16, 0.48), roof, 0, 0.34, 0.06);
    addPart(bodyRoot, new THREE.BoxGeometry(0.42, 0.12, 0.43), glass, 0, 0.33, 0.05);
    const wGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
    wGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[-0.22, -0.28], [0.22, -0.28], [-0.22, 0.28], [0.22, 0.28]]) {
      addPart(bodyRoot, wGeo, wheel, wx, 0.11, wz);
    }
  }

  return {
    group,
    update(tSec: number, speed01: number, bank: number) {
      bodyRoot.rotation.z = -bank * (kind === 'plane' ? 0.55 : 0.18);
      if (kind === 'ship') {
        bodyRoot.rotation.x = Math.sin(tSec * 2.6) * 0.05 * (0.4 + speed01);
        bodyRoot.position.y = Math.sin(tSec * 3.1) * 0.025;
      } else if (kind === 'plane') {
        bodyRoot.position.y = Math.sin(tSec * 2.0) * 0.02;
      } else {
        bodyRoot.position.y = Math.abs(Math.sin(tSec * 14.0)) * 0.008 * speed01;
      }
    },
    dispose() {
      disposeGroup(group);
    },
  };
}

// models/index.ts 부재 시에만 사용하는 공개 명소 임시 목록(유명 랜드마크 공개 좌표)
const FALLBACK_LANDMARKS: LandmarkDef[] = [
  { id: 'n-seoul-tower', name: '남산서울타워', lat: 37.5512, lng: 126.9882, kind: 'tower', heightKm: 0.72 },
  { id: 'lotte-world-tower', name: '롯데월드타워', lat: 37.5125, lng: 127.1025, kind: 'skyscraper', heightKm: 0.95 },
  { id: 'gyeongbokgung', name: '경복궁', lat: 37.5796, lng: 126.9770, kind: 'palace', heightKm: 0.36 },
  { id: 'gyeongpodae', name: '경포대', lat: 37.7955, lng: 128.8965, kind: 'pavilion', heightKm: 0.32 },
  { id: 'kapellbruecke', name: '카펠교', lat: 47.0516, lng: 8.3075, kind: 'bridge_tower', heightKm: 0.34 },
  { id: 'jungfraujoch', name: '융프라우요흐', lat: 46.5475, lng: 7.9851, kind: 'observatory', heightKm: 0.38 },
];

/** models/index.ts가 아직 없을 때 쓰는 임시 명소 모형(크기 1, 바닥 y=0). */
function createFallbackLandmark(kind: string): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: 0xe8e1d5, roughness: 0.65, metalness: 0.05 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x3b4d5e, roughness: 0.58, metalness: 0.12 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x7cb9dc, roughness: 0.18, metalness: 0.45 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xd45a3c, roughness: 0.48, metalness: 0.1 });

  if (kind === 'skyscraper') {
    addPart(group, new THREE.CylinderGeometry(0.05, 0.22, 0.96, 8), glass, 0, 0.48, 0);
    addPart(group, new THREE.CylinderGeometry(0.24, 0.26, 0.06, 8), stone, 0, 0.03, 0);
  } else if (kind === 'palace' || kind === 'pavilion') {
    addPart(group, new THREE.BoxGeometry(0.74, 0.08, 0.52), stone, 0, 0.04, 0);
    addPart(group, new THREE.BoxGeometry(0.56, 0.22, 0.38), accent, 0, 0.19, 0);
    addPart(group, new THREE.ConeGeometry(0.5, 0.26, 4), roof, 0, 0.42, 0).rotation.y = Math.PI / 4;
  } else if (kind === 'bridge_tower') {
    addPart(group, new THREE.CylinderGeometry(0.18, 0.2, 0.56, 8), stone, 0, 0.28, 0);
    addPart(group, new THREE.ConeGeometry(0.24, 0.34, 8), accent, 0, 0.72, 0);
    addPart(group, new THREE.BoxGeometry(0.85, 0.12, 0.16), roof, 0.3, 0.14, 0);
  } else {
    // tower / observatory 기본 실루엣
    addPart(group, new THREE.CylinderGeometry(0.24, 0.28, 0.12, 16), stone, 0, 0.06, 0);
    addPart(group, new THREE.CylinderGeometry(0.055, 0.07, 0.54, 12), stone, 0, 0.38, 0);
    addPart(group, new THREE.CylinderGeometry(0.19, 0.16, 0.14, 16), glass, 0, 0.68, 0);
    addPart(group, new THREE.CylinderGeometry(0.015, 0.025, 0.26, 8), accent, 0, 0.87, 0);
  }

  return {
    group,
    dispose() {
      disposeGroup(group);
    },
  };
}

const FALLBACK_MODULE: ModelsModule = {
  createVehicle: createFallbackVehicle,
  LANDMARKS: FALLBACK_LANDMARKS,
  createLandmark: createFallbackLandmark,
};

/** models/index.ts 모듈을 반환한다(없으면 안전한 임시 모형 모듈 반환). */
export function loadModelsModule(): Promise<ModelsModule> {
  return Promise.resolve(getLoadedModelsModule());
}

export function getLoadedModelsModule(): ModelsModule {
  if (!loadedModule) {
    const mod = externalModules['./models/index.ts'];
    if (mod && typeof mod.createVehicle === 'function' && Array.isArray(mod.LANDMARKS)) {
      loadedModule = mod;
    } else {
      loadedModule = FALLBACK_MODULE;
    }
  }
  return loadedModule;
}
