// 3D 도착 핀, 3km 이내 주변 명소(LANDMARKS, 최대 6개 LOD) 배치, 접지 그림자 및 화면 이름표 투영.

import * as THREE from 'three';
import type { StoryChapter, StoryStop } from '../../../api';
import {
  curvatureDropKm,
  haversineKm,
  lngLatToMercKm,
  metersToWorldY,
  wrapMercKm,
} from './coords';
import { getLoadedModelsModule, type LandmarkDef } from './modelBridge';
import { getSharedTextures } from './textures';
import type { StoryTileManager } from './tileManager';

export interface ProjectedLabel {
  id: string;
  text: string;
  subText?: string;
  x: number;
  y: number;
  isPrimary: boolean;
  /** 전체 경로 화면에서 집 위치를 표시하는 집 아이콘 배지 여부 */
  isHome?: boolean;
  chapterIdx: number;
  stopIdx: number;
  opacity: number;
}

const MAX_ACTIVE_LANDMARKS = 6;
const LANDMARK_RADIUS_KM = 3.0;
const isHomeRole = (r?: StoryStop['role']): boolean =>
  r === 'home' || r === 'pickup' || r === 'dropoff';

interface ActiveLandmarkInstance {
  def: LandmarkDef;
  mercX: number;
  mercZ: number;
  wrapper: THREE.Group;
  model: { group: THREE.Group; dispose(): void };
  shadowDisc: THREE.Mesh;
  reveal01: number;
}

/** 3D 티어드롭 도착 핀 메쉬 생성. */
function createPinMesh(colorHex: number, isPrimary: boolean): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.28,
    metalness: 0.15,
    emissive: colorHex,
    emissiveIntensity: isPrimary ? 0.26 : 0.12,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.22,
    metalness: 0.05,
    emissive: 0xfff5e4,
    emissiveIntensity: 0.2,
  });

  // 뾰족한 기둥(바닥 y=0)
  const stem = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.56, 16), mat);
  stem.rotation.x = Math.PI;
  stem.position.y = 0.28;
  stem.castShadow = true;
  g.add(stem);

  // 상단 둥근 머리
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 14), mat);
  head.position.y = 0.62;
  head.castShadow = true;
  g.add(head);

  // 중앙 흰 보석 점
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), capMat);
  dot.position.set(0, 0.62, 0.17);
  g.add(dot);
  const dotBack = dot.clone();
  dotBack.position.z = -0.17;
  g.add(dotBack);

  return g;
}

function disposePin(g: THREE.Group): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  g.traverse(o => {
    if (o instanceof THREE.Mesh) {
      geos.add(o.geometry);
      const m = o.material;
      if (Array.isArray(m)) m.forEach(x => mats.add(x));
      else mats.add(m);
    }
  });
  geos.forEach(x => x.dispose());
  mats.forEach(x => x.dispose());
}

export class PinsAndLandmarksSystem {
  public readonly group = new THREE.Group();
  private pinGroup = new THREE.Group();
  private landmarkGroup = new THREE.Group();

  private primaryPin: THREE.Group;
  private pulseRing: THREE.Mesh;
  private pulseMat: THREE.MeshBasicMaterial;
  private pinShadow: THREE.Mesh;
  private secondaryPins: THREE.Group[] = [];
  // 전체 경로 모드에서 60장 모든 머문 곳을 1드로콜로 밝히는 점 마커 인스턴스
  private overviewDots: THREE.InstancedMesh;
  private dotDummy = new THREE.Object3D();
  private dotColorActive = new THREE.Color(0xff5e36);
  private dotColorTrip = new THREE.Color(0x28b8cc);
  private dotColorDay = new THREE.Color(0xffb85c);

  private activeLandmarks = new Map<string, ActiveLandmarkInstance>();
  private lastAnchorKey = '';
  private pinSpring = 0;

  // 투영용 재사용 벡터
  private projVec = new THREE.Vector3();

  constructor() {
    this.group.add(this.landmarkGroup);
    this.group.add(this.pinGroup);

    const tex = getSharedTextures();

    this.primaryPin = createPinMesh(0xe8532e, true);
    this.primaryPin.visible = false;
    this.pinGroup.add(this.primaryPin);

    // 바닥 퍼짐 파동 링(멀리서 큰 갈색 원판처럼 보이지 않도록 아주 얇고 은은한 반투명 고리로)
    const ringGeo = new THREE.RingGeometry(0.32, 0.346, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.pulseMat = new THREE.MeshBasicMaterial({
      color: 0xffa682,
      transparent: true,
      opacity: 0.30,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pulseRing = new THREE.Mesh(ringGeo, this.pulseMat);
    this.pulseRing.visible = false;
    this.pulseRing.renderOrder = 13;
    this.pinGroup.add(this.pulseRing);

    // 핀 접지 그림자
    const shGeo = new THREE.PlaneGeometry(0.9, 0.9);
    shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: tex.contactShadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.pinShadow = new THREE.Mesh(shGeo, shMat);
    this.pinShadow.visible = false;
    this.pinShadow.renderOrder = 7;
    this.pinGroup.add(this.pinShadow);

    // 보조 핀 풀(현재 장 다른 곳 / 전체 보기 대표 마커용 최대 16개)
    for (let i = 0; i < 16; i++) {
      const p = createPinMesh(0x22849c, false);
      p.visible = false;
      this.pinGroup.add(p);
      this.secondaryPins.push(p);
    }

    // 전체 경로용 모든 장·정류장 점 마커(최대 600개, 1드로콜)
    const dotGeo = new THREE.SphereGeometry(1, 10, 8);
    const dotMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff8048,
      emissiveIntensity: 0.42,
      roughness: 0.25,
      metalness: 0.1,
    });
    this.overviewDots = new THREE.InstancedMesh(dotGeo, dotMat, 600);
    this.overviewDots.count = 0;
    this.overviewDots.visible = false;
    this.overviewDots.frustumCulled = false;
    this.overviewDots.renderOrder = 12;
    this.pinGroup.add(this.overviewDots);
  }

  /** 모형 모듈이 뒤늦게 로드됐을 때 기존 임시 명소를 교체하기 위해 초기화한다. */
  public resetLandmarksForModelSwap(): void {
    for (const inst of this.activeLandmarks.values()) {
      this.landmarkGroup.remove(inst.wrapper);
      inst.model.dispose();
      inst.shadowDisc.geometry.dispose();
      (inst.shadowDisc.material as THREE.Material).dispose();
    }
    this.activeLandmarks.clear();
    this.lastAnchorKey = '';
  }

  /**
   * 핀·명소 위치 갱신 및 화면 투영 이름표 목록 반환.
   */
  public update(params: {
    chapters: StoryChapter[];
    overview: boolean;
    chapterIdx: number;
    stopIdx: number;
    phase: 'dwell' | 'move' | 'transition';
    originX: number;
    originZ: number;
    cosLat: number;
    curveMul?: number;
    camAltKm: number;
    exag: number;
    tiles: StoryTileManager;
    camera: THREE.PerspectiveCamera;
    viewportW: number;
    viewportH: number;
    tSec: number;
    dt: number;
  }): ProjectedLabel[] {
    const {
      chapters,
      overview,
      chapterIdx,
      stopIdx,
      phase,
      originX,
      originZ,
      cosLat,
      curveMul = 1.0,
      camAltKm,
      exag,
      tiles,
      camera,
      viewportW,
      viewportH,
      tSec,
      dt,
    } = params;

    const labels: ProjectedLabel[] = [];
    const activeChapter = chapters[chapterIdx];
    const activeStop: StoryStop | undefined = activeChapter?.stops[stopIdx];

    // 1) 3km 이내 주변 명소(LANDMARKS, 최대 6개) + 현재 장의 집(role home/pickup/dropoff) 3D 모형 배치
    const showLandmarks = !overview && camAltKm < 48 && activeStop != null;
    if (showLandmarks && activeStop) {
      const anchorKey = `${chapterIdx}:${stopIdx}`;
      if (anchorKey !== this.lastAnchorKey) {
        this.lastAnchorKey = anchorKey;
        this.pinSpring = 0;
        this.syncNearbyLandmarks(activeStop.lat, activeStop.lng, activeChapter);
      }
    } else if (overview || camAltKm > 68) {
      // 고고도/전체보기에서는 명소 숨김(드로콜 절약)
      for (const inst of this.activeLandmarks.values()) {
        inst.wrapper.visible = false;
      }
    }

    // 활성 명소 위치·곡률·탄성 등장 갱신 (도착 정류장 바로 위 명소 최고 높이도 추적해 핀·이름표 겹침 방지)
    let heroLandmarkTopKm = 0;
    if (showLandmarks) {
      const lodFade = 1 - Math.max(0, Math.min(1, (camAltKm - 28) / 18));
      for (const inst of this.activeLandmarks.values()) {
        inst.reveal01 = Math.min(1, inst.reveal01 + dt * 2.8);
        const spring = 1 - Math.pow(1 - inst.reveal01, 3);
        const lx = wrapMercKm(inst.mercX - originX);
        const lz = inst.mercZ - originZ;
        const groundM = Math.max(0, tiles.sampleElevationMeters(inst.mercX, inst.mercZ));
        const y = metersToWorldY(groundM, inst.def.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul);

        // 내려다보는 높은 머묾 카메라(거리 ~18~24km)에서도 대표 건축 모형이 또렷한 주인공으로 보이게 스케일
        const distToLm = Math.max(2.0, camera.position.distanceTo(this.projVec.set(lx, y, lz)));
        const heightWeight = Math.max(0.75, Math.min(1.65, inst.def.heightKm / 0.56));
        const baseH = Math.max(0.32, inst.def.heightKm * (exag / 1.65));
        const screenReadableH = distToLm * 0.088 * heightWeight;
        const finalScale = Math.min(3.4, Math.max(baseH, screenReadableH)) * spring * lodFade;

        inst.wrapper.visible = finalScale > 0.02;
        inst.wrapper.position.set(lx, y, lz);
        inst.model.group.scale.setScalar(Math.max(0.001, finalScale));
        inst.shadowDisc.scale.setScalar(Math.max(0.001, finalScale * 1.15));
        inst.shadowDisc.position.y = 0.02;

        if (activeStop && haversineKm(activeStop.lat, activeStop.lng, inst.def.lat, inst.def.lng) < 0.75) {
          heroLandmarkTopKm = Math.max(heroLandmarkTopKm, finalScale);
        }
      }
    }

    // 2) 핀 및 화면 이름표 배치
    for (const sp of this.secondaryPins) sp.visible = false;
    this.overviewDots.visible = false;

    const projectToScreen = (wx: number, wy: number, wz: number): { x: number; y: number; visible: boolean } => {
      this.projVec.set(wx, wy, wz);
      this.projVec.project(camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) return { x: 0, y: 0, visible: false };
      const sx = (this.projVec.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.projVec.y * 0.5 + 0.5) * viewportH;
      const inView = sx > 20 && sx < viewportW - 20 && sy > 52 && sy < viewportH - 84;
      return { x: sx, y: sy, visible: inView };
    };

    if (overview) {
      this.primaryPin.visible = false;
      this.pulseRing.visible = false;
      this.pinShadow.visible = false;

      // 전체 경로 모드: 60장 모든 머문 곳을 단정한 빛나는 점으로 표시하고 대표 이름표는 겹치지 않게 최대 6개만
      let dotIdx = 0;
      const homeDots = new Set<string>(); // 날마다 되풀이되는 집은 점 하나만
      const dotR = Math.max(1.4, Math.min(28, camAltKm * 0.0055));
      for (let ci = 0; ci < chapters.length; ci++) {
        const ch = chapters[ci];
        const col = ci === chapterIdx ? this.dotColorActive : ch.kind === 'trip' ? this.dotColorTrip : this.dotColorDay;
        for (let si = 0; si < ch.stops.length && dotIdx < 600; si++) {
          const st = ch.stops[si];
          if (isHomeRole(st.role)) {
            const at = `${st.lat},${st.lng}`;
            if (homeDots.has(at)) continue;
            homeDots.add(at);
          }
          const mp = lngLatToMercKm(st.lng, st.lat);
          const lx = wrapMercKm(mp.x - originX);
          const lz = mp.z - originZ;
          const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
          const y = metersToWorldY(groundM, st.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul);
          const rScale = (si === 0 ? 1.15 : 0.78) * dotR;
          this.dotDummy.position.set(lx, y + rScale * 0.65, lz);
          this.dotDummy.rotation.set(0, 0, 0);
          this.dotDummy.scale.setScalar(rScale);
          this.dotDummy.updateMatrix();
          this.overviewDots.setMatrixAt(dotIdx, this.dotDummy.matrix);
          this.overviewDots.setColorAt(dotIdx, col);
          dotIdx++;
        }
      }
      this.overviewDots.count = dotIdx;
      this.overviewDots.visible = dotIdx > 0;
      if (dotIdx > 0) {
        this.overviewDots.instanceMatrix.needsUpdate = true;
        if (this.overviewDots.instanceColor) this.overviewDots.instanceColor.needsUpdate = true;
      }

      let pinIdx = 0;
      const pinScale = Math.max(0.8, Math.min(48, camAltKm * 0.011));
      // 전체 경로 화면에서는 고유 집 위치(role home/pickup/dropoff)에 단정한 집 아이콘 배지를 먼저 표시
      const uniqueHomes: Array<{ lat: number; lng: number; label: string; chapterIdx: number; stopIdx: number }> = [];
      for (let ci = 0; ci < chapters.length; ci++) {
        const ch = chapters[ci];
        for (let si = 0; si < ch.stops.length; si++) {
          const st = ch.stops[si];
          if (!isHomeRole(st.role)) continue;
          const exists = uniqueHomes.some(h => haversineKm(h.lat, h.lng, st.lat, st.lng) < 0.75);
          if (!exists) {
            uniqueHomes.push({ lat: st.lat, lng: st.lng, label: st.label, chapterIdx: ci, stopIdx: si });
          }
        }
      }
      for (let hi = 0; hi < uniqueHomes.length && hi < 4; hi++) {
        const hm = uniqueHomes[hi];
        const mp = lngLatToMercKm(hm.lng, hm.lat);
        const lx = wrapMercKm(mp.x - originX);
        const lz = mp.z - originZ;
        const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
        const y = metersToWorldY(groundM, hm.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul);
        const proj = projectToScreen(lx, y + pinScale * 0.9, lz);
        if (proj.visible) {
          labels.push({
            id: `ov-home-${hi}`,
            text: hm.label,
            x: proj.x,
            y: proj.y,
            isPrimary: false,
            isHome: true,
            chapterIdx: hm.chapterIdx,
            stopIdx: hm.stopIdx,
            opacity: 1,
          });
        }
      }

      const placedCoords: Array<{ lat: number; lng: number }> = [];
      for (let ci = 0; ci < chapters.length; ci++) {
        const ch = chapters[ci];
        if (!ch.stops.length) continue;
        // 집/경유지가 아닌 실제 대표 사진 장소(없으면 마지막 자리) 중 서로 가장 멀리 떨어진 곳을 선정
        const photoStops = ch.stops.map((s, idx) => ({ s, idx })).filter(it => !isHomeRole(it.s.role));
        const pool = photoStops.length > 0 ? photoStops : ch.stops.map((s, idx) => ({ s, idx }));
        let pickIdx = pool[pool.length - 1].idx;
        let bestDist = -1;
        if (placedCoords.length > 0 && pool.length > 1) {
          for (const it of pool) {
            let minD = Infinity;
            for (const pc of placedCoords) {
              const d = haversineKm(it.s.lat, it.s.lng, pc.lat, pc.lng);
              if (d < minD) minD = d;
            }
            if (minD > bestDist) {
              bestDist = minD;
              pickIdx = it.idx;
            }
          }
        }
        const st = ch.stops[pickIdx];
        placedCoords.push({ lat: st.lat, lng: st.lng });
        const mp = lngLatToMercKm(st.lng, st.lat);
        const lx = wrapMercKm(mp.x - originX);
        const lz = mp.z - originZ;
        const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
        const y = metersToWorldY(groundM, st.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul);

        if (pinIdx < this.secondaryPins.length) {
          const pin = this.secondaryPins[pinIdx++];
          pin.visible = true;
          pin.position.set(lx, y, lz);
          pin.scale.setScalar(pinScale);
        }

        const proj = projectToScreen(lx, y + pinScale * 1.15, lz);
        if (proj.visible) {
          labels.push({
            id: `ov-${ci}`,
            text: ch.title,
            subText: ch.date.replace(/-/g, '.'),
            x: proj.x,
            y: proj.y,
            isPrimary: ci === chapterIdx,
            chapterIdx: ci,
            stopIdx: pickIdx,
            opacity: 1,
          });
        }
      }
      return this.avoidLabelOverlap(labels, viewportW, viewportH, true);
    }

    // 일반 재생 모드: 머문 곳 도착 시 탄성으로 솟아오르는 주 핀 + 파동 링
    if (activeStop && (phase === 'dwell' || phase === 'move')) {
      const mp = lngLatToMercKm(activeStop.lng, activeStop.lat);
      const lx = wrapMercKm(mp.x - originX);
      const lz = mp.z - originZ;
      const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
      const y = metersToWorldY(groundM, activeStop.lat, exag) - curvatureDropKm(lx, lz, cosLat, curveMul);

      if (phase === 'dwell') {
        this.pinSpring = Math.min(1, this.pinSpring + dt * 3.2);
      } else {
        this.pinSpring = Math.max(0.45, this.pinSpring - dt * 1.5);
      }
      // 오버슛이 살짝 있는 탄성 곡선
      const s = this.pinSpring;
      const elastic = s < 1 ? 1 - Math.pow(1 - s, 3) * Math.cos(s * Math.PI * 1.4) : 1;

      const distToPin = Math.max(1.2, camera.position.distanceTo(this.projVec.set(lx, y, lz)));
      const pinScale = Math.max(0.14, Math.min(28, distToPin * 0.044)) * elastic;

      // 바로 그 자리에 대표 3D 명소가 서 있으면 핀이 명소를 관통하지 않게 옆에 두고 이름표는 명소 꼭대기 위로 올린다
      const hasCoLocatedLandmark = heroLandmarkTopKm > 0.1;
      const pinOffX = hasCoLocatedLandmark ? heroLandmarkTopKm * 0.62 : 0;
      const pinOffZ = hasCoLocatedLandmark ? heroLandmarkTopKm * 0.35 : 0;

      this.primaryPin.visible = true;
      this.primaryPin.position.set(lx + pinOffX, y + 0.02, lz + pinOffZ);
      this.primaryPin.scale.setScalar(pinScale * (hasCoLocatedLandmark ? 0.72 : 1.0));
      this.primaryPin.rotation.y = tSec * 0.85;

      this.pinShadow.visible = true;
      this.pinShadow.position.set(lx + pinOffX, y + 0.015, lz + pinOffZ);
      this.pinShadow.scale.setScalar(pinScale * 1.1);

      // 도착 시 바닥 퍼짐 파동(얇고 은은한 반투명 고리 — 큰 갈색 원판 현상 완전 제거)
      if (phase === 'dwell') {
        const cyc = (tSec * 0.68) % 1;
        this.pulseRing.visible = true;
        this.pulseRing.position.set(lx + pinOffX, y + 0.025, lz + pinOffZ);
        this.pulseRing.scale.setScalar(pinScale * (0.75 + cyc * 1.45));
        this.pulseMat.opacity = (1 - cyc) * (1 - cyc) * 0.34;

        const labelAnchorY = y + Math.max(pinScale * 1.08, heroLandmarkTopKm * 1.18 + 0.12);
        const proj = projectToScreen(lx, labelAnchorY, lz);
        if (proj.visible) {
          labels.push({
            id: `stop-${chapterIdx}-${stopIdx}`,
            text: activeStop.label,
            x: proj.x,
            y: proj.y,
            isPrimary: true,
            isHome: isHomeRole(activeStop.role),
            chapterIdx,
            stopIdx,
            opacity: Math.min(1, this.pinSpring * 1.5),
          });
        }
      } else {
        this.pulseRing.visible = false;
        // 이동 중에도 출발지 이름을 남겨 어디서 어디로 가는지 함께 보이게
        const proj = projectToScreen(lx, y + pinScale * 1.08, lz);
        if (proj.visible) {
          labels.push({
            id: `from-${chapterIdx}-${stopIdx}`,
            text: activeStop.label,
            x: proj.x,
            y: proj.y,
            isPrimary: false,
            isHome: isHomeRole(activeStop.role),
            chapterIdx,
            stopIdx,
            opacity: 0.9,
          });
        }
      }

      // 같은 장의 인접 정류장 보조 핀(최대 6개)
      let spIdx = 0;
      for (let si = 0; si < activeChapter.stops.length && spIdx < 6; si++) {
        if (si === stopIdx) continue;
        const st = activeChapter.stops[si];
        const sm = lngLatToMercKm(st.lng, st.lat);
        const slx = wrapMercKm(sm.x - originX);
        const slz = sm.z - originZ;
        const sDist = Math.hypot(slx, slz);
        if (sDist > Math.max(60, camAltKm * 3.8)) continue;
        const sg = Math.max(0, tiles.sampleElevationMeters(sm.x, sm.z));
        const sy = metersToWorldY(sg, st.lat, exag) - curvatureDropKm(slx, slz, cosLat, curveMul);
        const spScale = Math.max(0.08, Math.min(14, camera.position.distanceTo(this.projVec.set(slx, sy, slz)) * 0.022));

        const sp = this.secondaryPins[spIdx++];
        sp.visible = true;
        sp.position.set(slx, sy + 0.01, slz);
        sp.scale.setScalar(spScale);

        // 이동 중이거나 머묾 중 목적지 이름표 1개 정도는 보조 표시
        if (phase === 'move' && si === stopIdx + 1) {
          const proj = projectToScreen(slx, sy + spScale * 1.1, slz);
          if (proj.visible) {
            labels.push({
              id: `dest-${chapterIdx}-${si}`,
              text: st.label,
              x: proj.x,
              y: proj.y,
              isPrimary: true,
              isHome: isHomeRole(st.role),
              chapterIdx,
              stopIdx: si,
              opacity: 0.9,
            });
          }
        }
      }
    } else {
      this.primaryPin.visible = false;
      this.pulseRing.visible = false;
      this.pinShadow.visible = false;
    }

    return this.avoidLabelOverlap(labels, viewportW, viewportH, false, phase === 'move');
  }

  /** 도착 지점 반경 3km 안의 명소(LANDMARKS) + 현재 장의 집(role home/pickup/dropoff)을 최대 6개 세운다. */
  private syncNearbyLandmarks(lat: number, lng: number, activeChapter?: StoryChapter): void {
    const mod = getLoadedModelsModule();
    const chosen: LandmarkDef[] = [];

    // 1) 현재 장의 집(role home·pickup·dropoff) 자리에 'home' 모형(따뜻한 아파트 동 + 하트 간판) 배치
    if (activeChapter) {
      const seenHomes: Array<{ lat: number; lng: number }> = [];
      for (let si = 0; si < activeChapter.stops.length; si++) {
        const st = activeChapter.stops[si];
        if (!isHomeRole(st.role)) continue;
        if (seenHomes.some(h => haversineKm(h.lat, h.lng, st.lat, st.lng) < 0.35)) continue;
        seenHomes.push({ lat: st.lat, lng: st.lng });
        chosen.push({
          id: `story-home-${st.lat.toFixed(4)}-${st.lng.toFixed(4)}`,
          name: st.label,
          lat: st.lat,
          lng: st.lng,
          kind: 'home',
          heightKm: 0.44,
        });
        if (chosen.length >= 3) break;
      }
    }

    // 2) 도착 지점 반경 3km 이내 대표 명소(LANDMARKS) 거리순 추가(합계 최대 6개)
    const nearby = mod.LANDMARKS
      .map(def => ({ def, dist: haversineKm(lat, lng, def.lat, def.lng) }))
      .filter(it => it.dist <= LANDMARK_RADIUS_KM)
      .sort((a, b) => a.dist - b.dist);
    for (const it of nearby) {
      if (chosen.length >= MAX_ACTIVE_LANDMARKS) break;
      chosen.push(it.def);
    }

    const wanted = new Set(chosen.map(d => d.id));

    // 멀어진 명소 정리
    for (const [id, inst] of this.activeLandmarks) {
      if (!wanted.has(id)) {
        this.landmarkGroup.remove(inst.wrapper);
        inst.model.dispose();
        inst.shadowDisc.geometry.dispose();
        (inst.shadowDisc.material as THREE.Material).dispose();
        this.activeLandmarks.delete(id);
      }
    }

    const tex = getSharedTextures();
    for (const def of chosen) {
      if (this.activeLandmarks.has(def.id)) continue;
      const model = mod.createLandmark(def.kind);
      model.group.traverse(o => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });

      const wrapper = new THREE.Group();
      wrapper.add(model.group);

      const discGeo = new THREE.PlaneGeometry(1.1, 1.1);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({
        map: tex.contactShadowTex,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const shadowDisc = new THREE.Mesh(discGeo, discMat);
      shadowDisc.renderOrder = 6;
      wrapper.add(shadowDisc);

      this.landmarkGroup.add(wrapper);
      const mp = lngLatToMercKm(def.lng, def.lat);
      this.activeLandmarks.set(def.id, {
        def,
        mercX: mp.x,
        mercZ: mp.z,
        wrapper,
        model,
        shadowDisc,
        reveal01: 0,
      });
    }
  }

  /** 이름표끼리 겹치거나 상단바(뒤로·목록으로·전체 경로)/하단 폴라로이드와 충돌하지 않게 정돈한다(최대 6개). */
  private avoidLabelOverlap(
    raw: ProjectedLabel[],
    w: number,
    h: number,
    overview: boolean,
    moving = false,
  ): ProjectedLabel[] {
    const out: ProjectedLabel[] = [];
    const maxY = overview || moving ? h - 116 : h * 0.54; // 폴라로이드 영역 침범 방지
    const minY = 104; // 상단 반투명 한 줄 바 + 챕터 리본 아래 안전 여백
    const padX = Math.min(82, w * 0.24);
    const colW = overview ? 116 : 96;
    const colH = overview ? 44 : 36;

    const sorted = [...raw].sort((a, b) => {
      const pa = a.isPrimary ? 2 : a.isHome ? 1 : 0;
      const pb = b.isPrimary ? 2 : b.isHome ? 1 : 0;
      return pb - pa;
    });
    for (const lb of sorted) {
      const halfW = Math.max(padX, Math.min(97, lb.text.length * 6.6 + 16) + 8);
      const x = Math.max(halfW, Math.min(w - halfW, lb.x));
      const y = Math.max(minY, Math.min(maxY, lb.y - 16));
      const minW = lb.isHome ? 72 : colW;
      const minH = lb.isHome ? 30 : colH;
      const collides = out.some(o => Math.abs(o.x - x) < minW && Math.abs(o.y - y) < minH);
      if (collides && !lb.isPrimary) continue;
      out.push({ ...lb, x, y });
      if (out.length >= 6) break;
    }
    return out;
  }

  public dispose(): void {
    disposePin(this.primaryPin);
    this.pulseRing.geometry.dispose();
    this.pulseMat.dispose();
    this.pinShadow.geometry.dispose();
    (this.pinShadow.material as THREE.Material).dispose();
    for (const p of this.secondaryPins) disposePin(p);
    this.overviewDots.geometry.dispose();
    (this.overviewDots.material as THREE.Material).dispose();
    this.resetLandmarksForModelSwap();
  }
}
