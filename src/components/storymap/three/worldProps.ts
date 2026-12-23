// 근접 지형 위 실제 3D 입체 환경 시스템 (인스턴싱 4드로콜 이하, 합계 18만 삼각형 이하 엄수):
// 1) 도시 건물 뭉치 2종(createCityBlock): 위성 색이 회색·베이지이고 경사가 완만한 평지에
//    큰길 간격 구역별 격자 방향, 다양한 높이, 흰·회·베이지 톤 변화로 배치.
// 2) 나무 2종(활엽수·침엽수): 초록 산림·공원 구역에 결정적 난수로 배치.
// 3) 한강·호수·바다 등 물 위와 산꼭대기 완벽 제외, 명소·핀·길 둘레 300m+ 비움.
// 4) 비행 중 비행기 주변을 스쳐 지나가는 3D 입체 구름 뭉치(createCloud 인스턴스 1드로콜).

import * as THREE from 'three';
import type { StoryChapter } from '../../../api';
import {
  curvatureDropKm,
  lngLatToMercKm,
  mercKmToLngLat,
  metersToWorldY,
  smoothstep,
  wrapMercKm,
} from './coords';
import { getLoadedModelsModule, type LandmarkDef, type PropAsset } from './modelBridge';
import type { CompiledLegPath } from './routesAndEffects';
import type { StoryTileManager } from './tileManager';

interface PlacedProp {
  cellKey: string;
  kind: 'cityA' | 'cityB' | 'broadleaf' | 'conifer';
  mercX: number;
  mercZ: number;
  lat: number;
  elevM: number;
  rotY: number;
  scaleXZ: number;
  scaleY: number;
  tint: THREE.Color;
  bornSec: number; // 새로 심긴 건물·나무가 0.45초 동안 부드럽게 솟아오르도록 탄생 시각 기록
}

interface ExclCircle {
  x: number;
  z: number;
  rSq: number;
}

interface ExclSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

const MAX_PROP_TRIS = 172_000; // 18만 삼각형 예산 아래 안전 여유 확보
const CITY_CELL_KM = 0.31;     // 개수는 유지하고 개별 블록을 1.3배 키워 또렷한 도시 스카이라인
const TREE_CELL_KM = 0.28;
const EXCLUSION_MIN_KM = 0.35; // 명소·핀·길 둘레 300m 이상(350m) 비움

const CITY_TINTS = [
  new THREE.Color(0xffffff),
  new THREE.Color(0xfcf6ec), // 따뜻한 흰색
  new THREE.Color(0xf6ecdc), // 따뜻한 아이보리
  new THREE.Color(0xf2e6d4), // 부드러운 베이지
  new THREE.Color(0xeeebe5), // 따뜻한 연회색
];

const TREE_TINTS = [
  new THREE.Color(0xffffff),
  new THREE.Color(0xeef5df),
  new THREE.Color(0xdce8cc),
  new THREE.Color(0xf4f6dc),
  new THREE.Color(0xd0e2c4),
];

const DISTRICT_ANGLES = [0.0, 0.21, -0.24, 0.46, -0.42, 0.78];

/** 결정적 2D 정수 해시 → [0, 1). */
function hash2(ix: number, iz: number, salt: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function geoTriCount(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.round(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.round(pos.count / 3) : 12;
}

/** models/index.ts 미로드 시 비상용 경량 상자/나무 자산. */
function makeFallbackProp(isTree: boolean): PropAsset {
  const geo = isTree
    ? new THREE.ConeGeometry(0.35, 0.95, 7)
    : new THREE.BoxGeometry(0.85, 0.65, 0.85);
  geo.translate(0, isTree ? 0.475 : 0.325, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: isTree ? 0x457842 : 0xe4ddd2,
    roughness: 0.82,
    metalness: 0.0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const group = new THREE.Group();
  group.add(mesh);
  return {
    group,
    geometry: geo,
    material: mat,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** 점 (px, pz)에서 선분 (ax, az)-(bx, bz)까지의 제곱 거리. */
function pointToSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) {
    const ex = px - ax;
    const ez = pz - az;
    return ex * ex + ez * ez;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + dx * t;
  const cz = az + dz * t;
  const ex = px - cx;
  const ez = pz - cz;
  return ex * ex + ez * ez;
}

/** 위성 sRGB가 강·호수·바다 등 수면처럼 보이는지 판별(2022/2016 한강·취리히 호수 실측값 반영). */
function looksLikeWater(
  rgb: { r: number; g: number; b: number },
  elevM: number,
  coast: number,
  slope = 0,
): boolean {
  if (elevM <= 2.5 || coast < 0.70) return true;
  const luma = 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b;
  // 2016 한강(b-r>=0.067) 및 호수(b-r>=0.044) 차단
  if (rgb.b - rgb.r > 0.044 && luma < 0.38) return true;
  if (elevM < 16 && rgb.r < 0.27 && rgb.b >= rgb.r + 0.032 && luma < 0.35) return true;
  // 2022 한강 실측값(r 0.08~0.16, g 0.16~0.22, b 0.11~0.17, 저지대 평탄 수면) 차단
  if (elevM < 22 && slope < 0.028 && rgb.r < 0.185 && rgb.b > rgb.r + 0.008 && luma < 0.22) return true;
  if (luma < 0.15 && rgb.b >= rgb.r * 0.96) return true;
  return false;
}

export class WorldPropsSystem {
  public readonly group = new THREE.Group();

  private assets: {
    cityA: PropAsset;
    cityB: PropAsset;
    broadleaf: PropAsset;
    conifer: PropAsset;
    cloud: PropAsset | null;
  } | null = null;

  private cityMeshA: THREE.InstancedMesh | null = null;
  private cityMeshB: THREE.InstancedMesh | null = null;
  private broadleafMesh: THREE.InstancedMesh | null = null;
  private coniferMesh: THREE.InstancedMesh | null = null;
  private flightCloudMesh: THREE.InstancedMesh | null = null;

  private maxCityA = 0;
  private maxCityB = 0;
  private maxBroadleaf = 0;
  private maxConifer = 0;
  private trisPerCity = 1400;
  private trisPerTree = 450;

  private placed: PlacedProp[] = [];
  private bornSecByCell = new Map<string, number>();
  private lastBuildX = Number.NaN;
  private lastBuildZ = Number.NaN;
  private lastBuildRev = -1;
  private lastBuildChapter = -1;
  private lastBuildTime = -10;

  // 재사용 행렬·벡터(매 프레임 GC 제로)
  private dummy = new THREE.Object3D();
  private tmpMat = new THREE.Matrix4();
  private tmpColor = new THREE.Color();
  private nightCityTint = new THREE.Color(0x23314a);
  private nightTreeTint = new THREE.Color(0x22364d);
  private sunsetCityTint = new THREE.Color(0xffc998);
  private sunsetTreeTint = new THREE.Color(0xe5b27c);

  // 비행기 주변 3D 뭉게구름(24개, 1드로콜)
  private readonly cloudOffsets: Array<{
    fwdKm: number;
    sideKm: number;
    altOffKm: number;
    scale: number;
    rotY: number;
    seed: number;
  }> = [];

  constructor() {
    this.buildMeshes();
    // 비행기 주변을 스쳐 지나가는 3D 입체 구름 배치 오프셋 생성
    for (let i = 0; i < 24; i++) {
      const h1 = hash2(i, 11, 701);
      const h2 = hash2(i, 29, 709);
      const h3 = hash2(i, 47, 719);
      const sideSign = i % 2 === 0 ? 1 : -1;
      const sideMag = 0.42 + h1 * 1.65;
      this.cloudOffsets.push({
        fwdKm: (h2 - 0.32) * 3.8,
        sideKm: sideSign * sideMag,
        altOffKm: -0.45 + (h3 - 0.42) * 0.72,
        scale: 0.42 + hash2(i, 61, 727) * 0.68,
        rotY: h1 * Math.PI * 2,
        seed: i,
      });
    }
  }

  public rebuildFromModels(): void {
    this.disposeMeshes();
    this.buildMeshes();
    this.lastBuildRev = -1;
  }

  private buildMeshes(): void {
    const mod = getLoadedModelsModule();
    const cityA = mod.createCityBlock ? mod.createCityBlock(101) : makeFallbackProp(false);
    const cityB = mod.createCityBlock ? mod.createCityBlock(209) : makeFallbackProp(false);
    const broadleaf = mod.createBroadleafTree ? mod.createBroadleafTree(31) : makeFallbackProp(true);
    const conifer = mod.createConiferTree ? mod.createConiferTree(47) : makeFallbackProp(true);
    const cloud = mod.createCloud ? mod.createCloud(19) : null;

    this.assets = { cityA, cityB, broadleaf, conifer, cloud };

    // 실측 삼각형 수 기반으로 인스턴스 상한을 계산(도시 밀도 2배 강화, 합계 18만 삼각형 이하 절대 보장)
    const trisCity = Math.max(12, Math.round((geoTriCount(cityA.geometry) + geoTriCount(cityB.geometry)) * 0.5));
    const trisBL = Math.max(12, geoTriCount(broadleaf.geometry));
    const trisCF = Math.max(12, geoTriCount(conifer.geometry));
    const trisTreeAvg = Math.round((trisBL + trisCF) * 0.5);
    this.trisPerCity = trisCity;
    this.trisPerTree = trisTreeAvg;

    // 도심 지역에서는 건물에 최대 78%, 산림 지역에서는 나무에 최대 100%까지 동적 배분할 수 있게 버퍼 여유 확보
    const totalCityCap = Math.max(24, Math.min(220, Math.floor((MAX_PROP_TRIS * 0.80) / trisCity)));
    this.maxCityA = Math.ceil(totalCityCap * 0.5);
    this.maxCityB = Math.floor(totalCityCap * 0.5);

    const totalTreeCap = Math.max(40, Math.min(300, Math.floor((MAX_PROP_TRIS * 0.85) / trisTreeAvg)));
    this.maxBroadleaf = Math.ceil(totalTreeCap * 0.55);
    this.maxConifer = Math.floor(totalTreeCap * 0.45);

    const makeInst = (asset: PropAsset, cap: number, castSh: boolean): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(asset.geometry, asset.material, cap);
      m.count = 0;
      m.castShadow = castSh;
      m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };

    // 그림자맵은 규격대로 탈것·명소에만 적용(원경 소형 건물 블록은 자체 방향광 음영으로 삼각형 35만 이하 준수)
    this.cityMeshA = makeInst(cityA, this.maxCityA, false);
    this.cityMeshB = makeInst(cityB, this.maxCityB, false);
    this.broadleafMesh = makeInst(broadleaf, this.maxBroadleaf, false);
    this.coniferMesh = makeInst(conifer, this.maxConifer, false);

    if (cloud) {
      cloud.material.transparent = true;
      cloud.material.opacity = 0.86;
      cloud.material.depthWrite = false;
      const cm = new THREE.InstancedMesh(cloud.geometry, cloud.material, 24);
      cm.count = 0;
      cm.castShadow = false;
      cm.receiveShadow = false;
      cm.frustumCulled = false;
      cm.renderOrder = 6;
      this.group.add(cm);
      this.flightCloudMesh = cm;
    }
  }

  private disposeMeshes(): void {
    for (const m of [this.cityMeshA, this.cityMeshB, this.broadleafMesh, this.coniferMesh, this.flightCloudMesh]) {
      if (m) {
        this.group.remove(m);
        m.dispose();
      }
    }
    this.cityMeshA = null;
    this.cityMeshB = null;
    this.broadleafMesh = null;
    this.coniferMesh = null;
    this.flightCloudMesh = null;

    if (this.assets) {
      this.assets.cityA.dispose();
      this.assets.cityB.dispose();
      this.assets.broadleaf.dispose();
      this.assets.conifer.dispose();
      this.assets.cloud?.dispose();
      this.assets = null;
    }
  }

  /**
   * 매 프레임 3D 도시·숲 인스턴스(4드로콜 이하)와 비행기 주변 3D 구름(1드로콜)을 갱신한다.
   */
  public update(params: {
    overview: boolean;
    camAltKm: number;
    targetMercX: number;
    targetMercZ: number;
    originX: number;
    originZ: number;
    cosLat: number;
    curveMul: number;
    exag: number;
    nightMix?: number;
    sunsetMix?: number;
    chapters: StoryChapter[];
    chapterIdx: number;
    compiledByChapter: CompiledLegPath[][];
    tiles: StoryTileManager;
    tSec: number;
    planePose?: {
      localPos: THREE.Vector3;
      headingRad: number;
      scaleKm: number;
      altKm: number;
    } | null;
  }): void {
    const {
      overview,
      camAltKm,
      targetMercX,
      targetMercZ,
      originX,
      originZ,
      cosLat,
      curveMul,
      exag,
      nightMix = 0,
      sunsetMix = 0,
      chapters,
      chapterIdx,
      compiledByChapter,
      tiles,
      tSec,
      planePose,
    } = params;

    // 1) 비행기 주변 3D 뭉게구름(이륙·상승·하강 구간 3~30km에서만 비행기 좌우 아래에 은은히 배치, 고고도 순항 카메라 가림 차단)
    if (this.flightCloudMesh) {
      if (!overview && planePose && planePose.altKm > 2.5 && planePose.altKm < 30.0) {
        const s = planePose.scaleKm;
        const sinH = Math.sin(planePose.headingRad);
        const cosH = Math.cos(planePose.headingRad);
        const fwdX = -sinH;
        const fwdZ = -cosH;
        const rightX = cosH;
        const rightZ = -sinH;
        const spreadKm = Math.max(s * 5.0, Math.min(18, planePose.altKm * 0.45));
        const altEnvelope = smoothstep(2.5, 6.5, planePose.altKm) * (1 - smoothstep(20.0, 30.0, planePose.altKm));

        let cIdx = 0;
        for (const c of this.cloudOffsets) {
          const flow = (((c.fwdKm + tSec * 0.55) % 3.8) + 3.8) % 3.8 - 1.1;
          const distAhead = flow * spreadKm;
          // 좌우 바깥쪽과 비행기 아래쪽으로 배치해 카메라 렌즈 바로 앞을 절대 가리지 않음
          const distSide = (c.sideKm > 0 ? 0.65 + c.sideKm : -0.65 + c.sideKm) * spreadKm;
          const wx = planePose.localPos.x + fwdX * distAhead + rightX * distSide;
          const wz = planePose.localPos.z + fwdZ * distAhead + rightZ * distSide;
          const wy = planePose.localPos.y - Math.abs(c.altOffKm) * spreadKm * 0.42 - s * 0.4;
          const edgeFade = smoothstep(-1.1, -0.3, flow) * (1 - smoothstep(1.8, 2.7, flow));
          const cScale = s * c.scale * 1.15 * edgeFade * altEnvelope;
          if (cScale < 0.06) continue;

          this.dummy.position.set(wx, wy, wz);
          this.dummy.rotation.set(0, c.rotY + tSec * 0.03, 0);
          this.dummy.scale.set(cScale * 1.45, cScale * 0.48, cScale * 1.15);
          this.dummy.updateMatrix();
          this.flightCloudMesh.setMatrixAt(cIdx++, this.dummy.matrix);
        }
        this.flightCloudMesh.count = cIdx;
        this.flightCloudMesh.visible = cIdx > 0;
        this.flightCloudMesh.instanceMatrix.needsUpdate = true;
      } else {
        this.flightCloudMesh.count = 0;
        this.flightCloudMesh.visible = false;
      }
    }

    // 야간 시 도시 건물 창문에 따뜻한 실내 불빛 점등(uNightMix 유니폼 연동)
    if (this.assets) {
      const uA = this.assets.cityA.material.userData?.uNightMix as { value: number } | undefined;
      const uB = this.assets.cityB.material.userData?.uNightMix as { value: number } | undefined;
      if (uA) uA.value = nightMix;
      if (uB) uB.value = nightMix;
    }

    // 2) 도시·숲 3D 인스턴스(근접/중근접 카메라에서만 표시, 거리에 따라 부드럽게 페이드)
    const altFade = overview ? 0 : 1 - smoothstep(23, 39, camAltKm);
    if (altFade <= 0.015 || !this.cityMeshA || !this.cityMeshB || !this.broadleafMesh || !this.coniferMesh) {
      for (const m of [this.cityMeshA, this.cityMeshB, this.broadleafMesh, this.coniferMesh]) {
        if (m) {
          m.count = 0;
          m.visible = false;
        }
      }
      return;
    }

    // 위성/DEM 상세 타일이 새로 들어오거나 타깃이 이동하면 즉시 후보 재계산(비어 있을 때는 지연 없이 바로 심음)
    const movedKm = Number.isNaN(this.lastBuildX)
      ? Infinity
      : Math.hypot(wrapMercKm(targetMercX - this.lastBuildX), targetMercZ - this.lastBuildZ);
    const revChanged = tiles.detailRevision !== this.lastBuildRev;
    const chChanged = chapterIdx !== this.lastBuildChapter;
    const shouldRebuild =
      movedKm > 0.55 ||
      chChanged ||
      (revChanged && (this.placed.length === 0 || tSec - this.lastBuildTime > 0.16));
    if (shouldRebuild) {
      this.rebuildPlacement(
        targetMercX,
        targetMercZ,
        chapters[chapterIdx],
        compiledByChapter[chapterIdx] ?? [],
        tiles,
        tSec,
      );
      this.lastBuildX = targetMercX;
      this.lastBuildZ = targetMercZ;
      this.lastBuildRev = tiles.detailRevision;
      this.lastBuildChapter = chapterIdx;
      this.lastBuildTime = tSec;
    }

    // 매 프레임 부동 원점·곡률·과장 배율·거리 페이드·부드러운 솟아오름(0.45초) 갱신
    const radiusKm = 5.4;
    let cntA = 0;
    let cntB = 0;
    let cntBL = 0;
    let cntCF = 0;

    for (const p of this.placed) {
      const lx = wrapMercKm(p.mercX - originX);
      const lz = p.mercZ - originZ;
      const distFromTarget = Math.hypot(wrapMercKm(p.mercX - targetMercX), p.mercZ - targetMercZ);
      const radFade = 1 - smoothstep(radiusKm * 0.68, radiusKm, distFromTarget);
      const rise01 = Math.min(1, Math.max(0.02, (tSec - p.bornSec) / 0.45));
      const riseEase = 1 - Math.pow(1 - rise01, 3);
      const fade = altFade * radFade;
      if (fade < 0.04) continue;

      const y = metersToWorldY(p.elevM, p.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul) - 0.015;
      this.dummy.position.set(lx, y, lz);
      this.dummy.rotation.set(0, p.rotY, 0);
      this.dummy.scale.set(p.scaleXZ * fade * (0.4 + 0.6 * riseEase), p.scaleY * fade * riseEase, p.scaleXZ * fade * (0.4 + 0.6 * riseEase));
      this.dummy.updateMatrix();
      this.tmpMat.copy(this.dummy.matrix);

      if (p.kind === 'cityA' && cntA < this.maxCityA) {
        this.tmpColor.copy(p.tint);
        if (sunsetMix > 0.01) this.tmpColor.lerp(this.sunsetCityTint, sunsetMix * 0.42);
        if (nightMix > 0.01) this.tmpColor.lerp(this.nightCityTint, nightMix * 0.72);
        this.cityMeshA.setMatrixAt(cntA, this.tmpMat);
        this.cityMeshA.setColorAt(cntA, this.tmpColor);
        cntA++;
      } else if (p.kind === 'cityB' && cntB < this.maxCityB) {
        this.tmpColor.copy(p.tint);
        if (sunsetMix > 0.01) this.tmpColor.lerp(this.sunsetCityTint, sunsetMix * 0.42);
        if (nightMix > 0.01) this.tmpColor.lerp(this.nightCityTint, nightMix * 0.72);
        this.cityMeshB.setMatrixAt(cntB, this.tmpMat);
        this.cityMeshB.setColorAt(cntB, this.tmpColor);
        cntB++;
      } else if (p.kind === 'broadleaf' && cntBL < this.maxBroadleaf) {
        this.tmpColor.copy(p.tint);
        if (sunsetMix > 0.01) this.tmpColor.lerp(this.sunsetTreeTint, sunsetMix * 0.30);
        if (nightMix > 0.01) this.tmpColor.lerp(this.nightTreeTint, nightMix * 0.65);
        this.broadleafMesh.setMatrixAt(cntBL, this.tmpMat);
        this.broadleafMesh.setColorAt(cntBL, this.tmpColor);
        cntBL++;
      } else if (p.kind === 'conifer' && cntCF < this.maxConifer) {
        this.tmpColor.copy(p.tint);
        if (sunsetMix > 0.01) this.tmpColor.lerp(this.sunsetTreeTint, sunsetMix * 0.30);
        if (nightMix > 0.01) this.tmpColor.lerp(this.nightTreeTint, nightMix * 0.65);
        this.coniferMesh.setMatrixAt(cntCF, this.tmpMat);
        this.coniferMesh.setColorAt(cntCF, this.tmpColor);
        cntCF++;
      }
    }

    const commitInst = (mesh: THREE.InstancedMesh, count: number) => {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    };
    commitInst(this.cityMeshA, cntA);
    commitInst(this.cityMeshB, cntB);
    commitInst(this.broadleafMesh, cntBL);
    commitInst(this.coniferMesh, cntCF);
  }

  /**
   * 위성 색(회·베이지 도시 / 초록 숲 / 파랑·어둠 수면)과 DEM(고도·경사·능선)을 분석해
   * 카메라 주변 7.4km 안에 결정적 3D 도시 블록과 나무 후보를 생성한다.
   */
  private rebuildPlacement(
    centerX: number,
    centerZ: number,
    chapter: StoryChapter | undefined,
    legs: CompiledLegPath[],
    tiles: StoryTileManager,
    nowSec: number,
  ): void {
    this.placed.length = 0;
    const nextBorn = new Map<string, number>();
    const bornOf = (cellKey: string): number => {
      const prev = this.bornSecByCell.get(cellKey);
      const t = prev !== undefined ? prev : nowSec;
      nextBorn.set(cellKey, t);
      return t;
    };

    // 1) 명소·핀·길 둘레 350m+ 제외 구역 목록 구축
    const circles: ExclCircle[] = [];
    const mod = getLoadedModelsModule();
    for (const lm of mod.LANDMARKS as LandmarkDef[]) {
      const mp = lngLatToMercKm(lm.lng, lm.lat);
      const dx = wrapMercKm(mp.x - centerX);
      const dz = mp.z - centerZ;
      if (dx * dx + dz * dz > 144) continue;
      // 대형 대표 명소 주변은 여유 있게 540m 비워 주인공 건축물이 돋보이게
      const r = Math.max(0.54, EXCLUSION_MIN_KM);
      circles.push({ x: mp.x, z: mp.z, rSq: r * r });
    }
    if (chapter) {
      for (const st of chapter.stops) {
        const mp = lngLatToMercKm(st.lng, st.lat);
        const dx = wrapMercKm(mp.x - centerX);
        const dz = mp.z - centerZ;
        if (dx * dx + dz * dz > 144) continue;
        const r = 0.40;
        circles.push({ x: mp.x, z: mp.z, rSq: r * r });
      }
    }

    const segs: ExclSeg[] = [];
    for (const leg of legs) {
      if (leg.mode === 'plane') continue;
      const pts = leg.samples;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dx = wrapMercKm(a.mercX - centerX);
        const dz = a.mercZ - centerZ;
        if (dx * dx + dz * dz > 225) continue;
        segs.push({ ax: a.mercX, az: a.mercZ, bx: b.mercX, bz: b.mercZ });
      }
    }
    const routeExclSq = EXCLUSION_MIN_KM * EXCLUSION_MIN_KM;

    const isExcluded = (mx: number, mz: number): boolean => {
      for (const c of circles) {
        const dx = wrapMercKm(mx - c.x);
        const dz = mz - c.z;
        if (dx * dx + dz * dz < c.rSq) return true;
      }
      for (const s of segs) {
        if (pointToSegDistSq(mx, mz, s.ax, s.az, s.bx, s.bz) < routeExclSq) return true;
      }
      return false;
    };

    // 지역 기준 저지대 고도(계곡/분지 바닥 추정 — 취리히 같은 고원 도시는 허용하고 남산·북한산 봉우리만 차단)
    let localFloorM = Infinity;
    for (let ring = 0; ring < 8; ring++) {
      const ang = (ring / 8) * Math.PI * 2;
      const d = tiles.sampleDemInfo(wrapMercKm(centerX + Math.cos(ang) * 2.2), centerZ + Math.sin(ang) * 2.2);
      if (d && d.elevM > 1 && d.elevM < localFloorM) localFloorM = d.elevM;
    }
    const cDem = tiles.sampleDemInfo(centerX, centerZ);
    if (cDem && cDem.elevM > 1 && cDem.elevM < localFloorM) localFloorM = cDem.elevM;
    if (!Number.isFinite(localFloorM)) localFloorM = 0;

    // 2) 도시 블록 후보 수집(2배 밀도·작은 블록·큰길 간격 구역별 격자 방향, 물·산봉우리 철저 제외)
    const cityCandidates: Array<{ distSq: number; prop: PlacedProp }> = [];
    const radiusKm = 5.2;
    const minIx = Math.floor((centerX - radiusKm) / CITY_CELL_KM);
    const maxIx = Math.ceil((centerX + radiusKm) / CITY_CELL_KM);
    const minIz = Math.floor((centerZ - radiusKm) / CITY_CELL_KM);
    const maxIz = Math.ceil((centerZ + radiusKm) / CITY_CELL_KM);

    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        // 큰길(매 7번째 셀 ≈ 2.1km)은 비워 도시 대로를 자연스럽게 표현
        const gx = ((ix % 7) + 7) % 7;
        const gz = ((iz % 7) + 7) % 7;
        if (gx === 0 || gz === 0) continue;

        // 구역(7×7)마다 일관된 도로 격자 각도 부여
        const distX = Math.floor(ix / 7);
        const distZ = Math.floor(iz / 7);
        const distAngle = DISTRICT_ANGLES[Math.floor(hash2(distX, distZ, 19) * DISTRICT_ANGLES.length)];

        const jx = (hash2(ix, iz, 3) - 0.5) * CITY_CELL_KM * 0.22;
        const jz = (hash2(ix, iz, 7) - 0.5) * CITY_CELL_KM * 0.22;
        const mx = (ix + 0.5) * CITY_CELL_KM + jx;
        const mz = (iz + 0.5) * CITY_CELL_KM + jz;
        const dxC = wrapMercKm(mx - centerX);
        const dzC = mz - centerZ;
        const distSq = dxC * dxC + dzC * dzC;
        if (distSq > radiusKm * radiusKm) continue;
        if (isExcluded(mx, mz)) continue;

        const dem = tiles.sampleDemInfo(mx, mz);
        const sat = tiles.sampleSatRgb(mx, mz);
        if (!dem || !sat || dem.z < 7) continue;

        // 경사가 가파르거나 산(남산·북한산·인왕산 등) 위이면 절대 건물 금지(산에는 나무만)
        if (dem.slope > 0.115) continue;
        if (dem.elevM - localFloorM > 46) continue;

        // 중심 + 4방위 140m 둘레 수면·경사 교차 검증(한강·호수·해안에 건물 침범 원천 차단)
        let invalid = looksLikeWater(sat, dem.elevM, dem.coast, dem.slope);
        if (!invalid) {
          for (const [ox, oz] of [[0.14, 0], [-0.14, 0], [0, 0.14], [0, -0.14]]) {
            const nd = tiles.sampleDemInfo(wrapMercKm(mx + ox), mz + oz);
            const ns = tiles.sampleSatRgb(wrapMercKm(mx + ox), mz + oz);
            if (!nd || !ns || nd.slope > 0.16 || looksLikeWater(ns, nd.elevM, nd.coast, nd.slope)) {
              invalid = true;
              break;
            }
          }
        }
        if (invalid) continue;

        // 2022/2016 위성 색 공통 도시 판별(회색·베이지·밝은 도심, 초록 숲·설원·수면 제외)
        const luma = 0.299 * sat.r + 0.587 * sat.g + 0.114 * sat.b;
        const greenExcess = sat.g - sat.r;
        const isSnow = luma > 0.78 && Math.abs(sat.r - sat.b) < 0.05;
        const isUrban = !isSnow && sat.r >= 0.205 && luma >= 0.215 && luma <= 0.76 && greenExcess < 0.055 && sat.b - sat.r < 0.044;
        if (!isUrban) continue;

        // 진짜 도시처럼 빽빽하게(90% 채움)
        if (hash2(ix, iz, 23) > 0.90) continue;

        const ll = mercKmToLngLat(mx, mz);
        const variant = hash2(ix, iz, 31) < 0.5 ? 'cityA' : 'cityB';
        const qTurn = Math.floor(hash2(ix, iz, 37) * 4) * (Math.PI * 0.5);
        const hRand = hash2(ix, iz, 43);
        const downtownBoost = smoothstep(0.28, 0.54, luma) * 0.11;
        // 개수는 그대로 유지하고 크기를 1.3배 키워 원경에서도 깔끔한 건축 블록으로 읽히게
        const scaleXZ = (0.22 + hash2(ix, iz, 41) * 0.07) * 1.3;
        const scaleY = (0.10 + hRand * hRand * 0.17) * 1.3 + downtownBoost;
        const tint = CITY_TINTS[Math.floor(hash2(ix, iz, 53) * CITY_TINTS.length)];
        const cellKey = `c:${ix}:${iz}`;

        cityCandidates.push({
          distSq,
          prop: {
            cellKey,
            kind: variant,
            mercX: mx,
            mercZ: mz,
            lat: ll.lat,
            elevM: dem.elevM,
            rotY: distAngle + qTurn,
            scaleXZ,
            scaleY,
            tint,
            bornSec: bornOf(cellKey),
          },
        });
      }
    }

    // 3) 초록 산림·공원 구역 나무 후보 수집
    const treeCandidates: Array<{ distSq: number; prop: PlacedProp }> = [];
    const tMinIx = Math.floor((centerX - radiusKm) / TREE_CELL_KM);
    const tMaxIx = Math.ceil((centerX + radiusKm) / TREE_CELL_KM);
    const tMinIz = Math.floor((centerZ - radiusKm) / TREE_CELL_KM);
    const tMaxIz = Math.ceil((centerZ + radiusKm) / TREE_CELL_KM);

    for (let iz = tMinIz; iz <= tMaxIz; iz++) {
      for (let ix = tMinIx; ix <= tMaxIx; ix++) {
        if (hash2(ix, iz, 83) > 0.56) continue;
        const mx = (ix + 0.15 + hash2(ix, iz, 89) * 0.7) * TREE_CELL_KM;
        const mz = (iz + 0.15 + hash2(ix, iz, 97) * 0.7) * TREE_CELL_KM;
        const dxC = wrapMercKm(mx - centerX);
        const dzC = mz - centerZ;
        const distSq = dxC * dxC + dzC * dzC;
        if (distSq > radiusKm * radiusKm) continue;
        if (isExcluded(mx, mz)) continue;

        const dem = tiles.sampleDemInfo(mx, mz);
        const sat = tiles.sampleSatRgb(mx, mz);
        if (!dem || !sat || dem.z < 7) continue;
        if (dem.elevM < 9 || dem.elevM > 2200 || dem.slope > 0.78) continue;
        if (looksLikeWater(sat, dem.elevM, dem.coast, dem.slope)) continue;

        const luma = 0.299 * sat.r + 0.587 * sat.g + 0.114 * sat.b;
        const isGreen = sat.g > sat.r + 0.032 && sat.g >= sat.b + 0.004 && luma < 0.48 && sat.r < 0.40;
        if (!isGreen) continue;

        const ll = mercKmToLngLat(mx, mz);
        const coniferProb = ll.lat > 43 || dem.elevM > 520 ? 0.78 : 0.30;
        const kind = hash2(ix, iz, 103) < coniferProb ? 'conifer' : 'broadleaf';
        const baseScale = 0.13 + hash2(ix, iz, 107) * 0.10;
        const tint = TREE_TINTS[Math.floor(hash2(ix, iz, 113) * TREE_TINTS.length)];
        const cellKey = `t:${ix}:${iz}`;

        treeCandidates.push({
          distSq,
          prop: {
            cellKey,
            kind,
            mercX: mx,
            mercZ: mz,
            lat: ll.lat,
            elevM: dem.elevM,
            rotY: hash2(ix, iz, 109) * Math.PI * 2,
            scaleXZ: baseScale * (0.9 + hash2(ix, iz, 127) * 0.24),
            scaleY: baseScale * (0.95 + hash2(ix, iz, 131) * 0.32),
            tint,
            bornSec: bornOf(cellKey),
          },
        });
      }
    }

    // 4) 동적 삼각형 예산 배분(합계 <= MAX_PROP_TRIS = 172,000 엄수!)
    //    도시에서는 건물 2배 밀도 우선, 산림·알프스에서는 남은 예산을 나무로 가득 채움
    cityCandidates.sort((a, b) => a.distSq - b.distSq);
    treeCandidates.sort((a, b) => a.distSq - b.distSq);

    const cityGoalBudget = Math.floor(MAX_PROP_TRIS * 0.74);
    const maxCitiesNow = Math.min(this.maxCityA + this.maxCityB, Math.floor(cityGoalBudget / this.trisPerCity));
    let keptA = 0;
    let keptB = 0;
    for (const c of cityCandidates) {
      if (keptA + keptB >= maxCitiesNow) break;
      if (c.prop.kind === 'cityA') {
        if (keptA >= this.maxCityA) continue;
        keptA++;
      } else {
        if (keptB >= this.maxCityB) continue;
        keptB++;
      }
      this.placed.push(c.prop);
    }

    const usedCityTris = (keptA + keptB) * this.trisPerCity;
    const remTreeTris = Math.max(0, MAX_PROP_TRIS - usedCityTris);
    const maxTreesNow = Math.min(this.maxBroadleaf + this.maxConifer, Math.floor(remTreeTris / this.trisPerTree));
    let keptBL = 0;
    let keptCF = 0;
    for (const c of treeCandidates) {
      if (keptBL + keptCF >= maxTreesNow) break;
      if (c.prop.kind === 'broadleaf') {
        if (keptBL >= this.maxBroadleaf) continue;
        keptBL++;
      } else {
        if (keptCF >= this.maxConifer) continue;
        keptCF++;
      }
      this.placed.push(c.prop);
    }

    this.bornSecByCell = nextBorn;
  }

  public getStats() {
    return {
      cityA: this.cityMeshA?.count ?? 0,
      cityB: this.cityMeshB?.count ?? 0,
      broadleaf: this.broadleafMesh?.count ?? 0,
      conifer: this.coniferMesh?.count ?? 0,
      clouds: this.flightCloudMesh?.count ?? 0,
    };
  }

  public dispose(): void {
    this.disposeMeshes();
    this.placed.length = 0;
  }
}
