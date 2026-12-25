// 우리 이야기 지도 3D 메인 캔버스 컴포넌트(동적 import 전용).
// - 단일 WebGLRenderer 유지, 컨텍스트 손실 시 2D 폴백 콜백 호출
// - DPR 상한 2.0, 프레임 시간 기반 자동 화질 조절(최저 1.25)
// - 탈것 4종(자동차·기차·배 9~13%, 비행기 14~18% 화면 높이), 접지 그림자 + 라이트 그림자맵
// - 한 손가락 궤도 회전 / 두 손가락 확대·이동(손대면 일시정지 + '이어 보기')
// - 다음 장 타일 미리 받기, 화면 밖/탭 숨김 시 루프 완전 정지.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { StoryMode, StoryRouteResponse } from '../../../api';
import { sampleTimeline, type StoryTimeline } from '../timeline';
import {
  WORLD_KM,
  curvatureDropKm,
  lngLatToMercKm,
  mercKmToLngLat,
  metersToWorldY,
  moodFromTimestamp,
  shortestAngleDelta,
  wrapMercKm,
  type TimeMood,
} from './coords';
import { CinemaCameraDirector, isInKorea } from './cameraDirector';
import {
  getLoadedModelsModule,
  loadModelsModule,
  type VehicleKind,
  type VehicleModel,
} from './modelBridge';
import { RegionOverlay, journeyStops, type RegionTag } from './regionOverlay';
import { PinsAndLandmarksSystem, type ProjectedLabel } from './pinsAndLabels';
import {
  RoutesAndEffectsSystem,
  evalLegPath,
  evalSmoothedLegElevationMeters,
} from './routesAndEffects';
import {
  SkyAndCloudsSystem,
  blendAtmosphereTowards,
  createAtmosphereState,
  createSkyEnvMap,
} from './skyAndClouds';
import { TerrainQuadtree } from './terrainQuadtree';
import { disposeSharedTextures, getSharedTextures } from './textures';
import { StoryTileManager } from './tileManager';
import { WorldGlobeSystem } from './worldGlobe';
import { WorldPropsSystem } from './worldProps';

export type StoryPersonInfo = NonNullable<StoryRouteResponse['people']>[number];

interface ProjectedAvatarOverlay {
  key: string;
  x: number;
  y: number;
  peopleIds: number[];
  kind: 'riding' | 'waiting' | 'hopping' | 'waving';
  showHeart?: boolean;
  opacity: number;
}

/** 성을 뺀 이름(뒤 두 글자)을 반환한다(코드에 실제 이름을 적지 않고 people 응답에서만 읽음). */
function givenNameOf(name: string): string {
  const s = (name || '').trim();
  if (!s) return '?';
  return s.length >= 3 ? s.slice(-2) : s;
}

/** 이사 날('movein:') SUV 지붕 위에 추가로 싣는 택배·이사 짐 상자 3개(경량 36삼각형, 바닥 y=0 기준). */
function createMovingBoxesGroup(): THREE.Group {
  const g = new THREE.Group();
  const boxA = new THREE.MeshStandardMaterial({ color: 0xd9a96c, roughness: 0.78, metalness: 0.0 });
  const boxB = new THREE.MeshStandardMaterial({ color: 0xc99658, roughness: 0.80, metalness: 0.0 });
  const tape = new THREE.MeshStandardMaterial({ color: 0xf4e8d2, roughness: 0.42, metalness: 0.0 });
  const ribbon = new THREE.MeshStandardMaterial({ color: 0xe66446, roughness: 0.45, metalness: 0.0 });

  const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.11, 0.17), boxA);
  b1.position.set(-0.055, 0.055, 0.18);
  b1.rotation.y = 0.08;
  b1.castShadow = true;
  g.add(b1);
  const t1 = new THREE.Mesh(new THREE.BoxGeometry(0.204, 0.014, 0.036), tape);
  t1.position.set(-0.055, 0.112, 0.18);
  t1.rotation.y = 0.08;
  g.add(t1);

  const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.095, 0.145), boxB);
  b2.position.set(0.085, 0.048, 0.20);
  b2.rotation.y = -0.14;
  b2.castShadow = true;
  g.add(b2);
  const t2 = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.013, 0.149), tape);
  t2.position.set(0.085, 0.098, 0.20);
  t2.rotation.y = -0.14;
  g.add(t2);

  const b3 = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.082, 0.12), boxA);
  b3.position.set(0.0, 0.151, 0.19);
  b3.rotation.y = 0.18;
  b3.castShadow = true;
  g.add(b3);
  const r3 = new THREE.Mesh(new THREE.BoxGeometry(0.139, 0.014, 0.024), ribbon);
  r3.position.set(0.0, 0.194, 0.19);
  r3.rotation.y = 0.18;
  g.add(r3);

  g.position.y = 0.44;
  g.visible = false;
  return g;
}

export interface StoryMap3DProps {
  timeline: StoryTimeline;
  people?: StoryPersonInfo[];
  carPlate?: string | null;
  mode: 'story' | 'trip';
  playing: boolean;
  speed: 1 | 2;
  overview: boolean;
  overviewScope?: 'korea' | 'world';
  reducedMotion: boolean;
  timeSec: number;
  manualPaused: boolean;
  onTimeAdvance: (nextSec: number, ended: boolean) => void;
  onManualInteract: () => void;
  onSelectStop: (chapterIdx: number, stopIdx: number) => void;
  onWebGLFailed: () => void;
}

export interface Story3DDebugApi {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activeTiles: number;
  satCached: number;
  demCached: number;
  pendingTiles: number;
  visiblePending: number;
  notFoundCount: number;
  centerTileZ: number;
  centerTargetZ: number;
  edgeMinTileZ: number;
  edgeMaxTileZ: number;
  maxTexelPx: number;
  dpr: number;
  fps: number;
  camAltKm: number;
  phase: string;
  chapterIdx: number;
  stopIdx: number;
  mood: TimeMood;
  vehicleScreenRatio: number;
  vehicleScreenWidthRatio: number;
  vehicleInFrame: boolean;
  props: { cityA: number; cityB: number; broadleaf: number; conifer: number; clouds: number };
  firstCoarseMs: number | null;
  totalSec: number;
  findTime: (opts: { chapterKey?: string; phase?: string; role?: string; labelIncludes?: string; frac?: number }) => number | null;
  jumpTo: (sec: number) => void;
  setMoodOverride: (mood: TimeMood | null) => void;
  snapCamera: () => void;
}

declare global {
  interface Window {
    __STORY3D_DEBUG__?: Story3DDebugApi;
    __story3d?: Story3DDebugApi;
  }
}

export default function StoryMap3D({
  timeline,
  people = [],
  carPlate = null,
  mode,
  playing,
  speed,
  overview,
  overviewScope = 'korea',
  reducedMotion,
  timeSec,
  manualPaused,
  onTimeAdvance,
  onManualInteract,
  onSelectStop,
  onWebGLFailed,
}: StoryMap3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [regionTags, setRegionTags] = useState<RegionTag[]>([]);
  const [avatars, setAvatars] = useState<ProjectedAvatarOverlay[]>([]);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  // 최신 props를 ref에 동기화해 60fps 루프가 React 재렌더 없이 읽게 한다.
  const propsRef = useRef({
    timeline,
    people,
    carPlate,
    mode,
    playing,
    speed,
    overview,
    overviewScope,
    reducedMotion,
    timeSec,
    manualPaused,
    onTimeAdvance,
    onManualInteract,
    onSelectStop,
    onWebGLFailed,
  });
  propsRef.current = {
    timeline,
    people,
    carPlate,
    mode,
    playing,
    speed,
    overview,
    overviewScope,
    reducedMotion,
    timeSec,
    manualPaused,
    onTimeAdvance,
    onManualInteract,
    onSelectStop,
    onWebGLFailed,
  };

  // 서버 응답의 car?.plate가 바뀌거나 나중에 도착해도 자동차 번호판 캔버스 텍스처를 즉시 갱신한다.
  useEffect(() => {
    getLoadedModelsModule().setCarPlate?.(carPlate ?? null);
  }, [carPlate]);

  // 타임라인 시계와 카메라 리셋 동기화용 refs
  const simTimeRef = useRef(timeSec);
  const lastPropTimeRef = useRef(timeSec);
  const directorRef = useRef<CinemaCameraDirector | null>(null);
  const moodOverrideRef = useRef<TimeMood | null>(null);

  // 외부에서 스크럽/이전·다음 장 이동이 들어오면 즉시 내부 시계 동기화
  if (Math.abs(timeSec - lastPropTimeRef.current) > 0.14) {
    simTimeRef.current = timeSec;
  }
  lastPropTimeRef.current = timeSec;

  // 사용자가 '이어 보기'나 재생·전체 경로 전환을 누르면 수동 카메라 모드 해제
  useEffect(() => {
    if (!manualPaused && directorRef.current) {
      directorRef.current.manualMode = false;
    }
  }, [manualPaused, overview]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const mountStart = performance.now();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      propsRef.current.onWebGLFailed();
      return;
    }

    const canvas = renderer.domElement;
    canvas.className = 'sm-canvas';
    canvas.style.touchAction = 'none';
    host.insertBefore(canvas, host.firstChild);

    // WebGL 컨텍스트 손실 시 2D 지도로 안전 폴백
    const onContextLost = (e: Event) => {
      e.preventDefault();
      propsRef.current.onWebGLFailed();
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);

    const maxDpr = Math.min(window.devicePixelRatio || 1, 2);
    let currentDpr = maxDpr;
    renderer.setPixelRatio(currentDpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const envRT = createSkyEnvMap(renderer);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.52;

    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 4000);

    // 모형·탈것용 조명(지형 음영은 셰이더에서 계산, 탈것·명소는 그림자맵+접지 그림자)
    const hemiLight = new THREE.HemisphereLight(0xdceeff, 0x76745e, 0.95);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffe6be, 2.7);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.bias = -0.0008;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x9fd2ff, 0.55);
    scene.add(rimLight);

    // 하위 3D 시스템 구성 (이방성 필터 하드웨어 최대값 적용)
    let firstCoarseMs: number | null = null;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const tiles = new StoryTileManager(() => {
      if (firstCoarseMs === null) {
        firstCoarseMs = Math.round(performance.now() - mountStart);
      }
    }, maxAniso);
    tiles.loadManifest().catch(() => {});

    const skyAndClouds = new SkyAndCloudsSystem();
    scene.add(skyAndClouds.group);

    const terrain = new TerrainQuadtree(tiles);
    scene.add(terrain.group);

    const worldProps = new WorldPropsSystem();
    scene.add(worldProps.group);

    const routes = new RoutesAndEffectsSystem(propsRef.current.timeline.chapters);
    scene.add(routes.group);
    const regionOverlay = new RegionOverlay();
    scene.add(regionOverlay.group);
    void regionOverlay.load();
    const koreaStops = propsRef.current.timeline.chapters.flatMap(c => c.stops).filter(s => isInKorea(s.lat, s.lng));

    const pinsAndLandmarks = new PinsAndLandmarksSystem();
    scene.add(pinsAndLandmarks.group);

    const worldGlobe = new WorldGlobeSystem(propsRef.current.timeline.chapters);
    scene.add(worldGlobe.group);

    const director = new CinemaCameraDirector();
    directorRef.current = director;

    // 탈것 4종 컨테이너 + 이사 날 지붕 짐 상자 + 접지/지표 그림자 원판
    const vehicleWrapper = new THREE.Group();
    vehicleWrapper.visible = false;
    scene.add(vehicleWrapper);

    const movingBoxes = createMovingBoxesGroup();
    vehicleWrapper.add(movingBoxes);

    const sharedTex = getSharedTextures();
    const vehShadowGeo = new THREE.PlaneGeometry(1.3, 1.3);
    vehShadowGeo.rotateX(-Math.PI / 2);
    const vehShadowMat = new THREE.MeshBasicMaterial({
      map: sharedTex.contactShadowTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    const vehShadowMesh = new THREE.Mesh(vehShadowGeo, vehShadowMat);
    vehShadowMesh.visible = false;
    vehShadowMesh.renderOrder = 8;
    scene.add(vehShadowMesh);

    const vehicles = new Map<VehicleKind, VehicleModel>();
    let parasail: { group: THREE.Group; update(tSec: number, rise: number): void; dispose(): void } | null = null;
    const rebuildVehicles = () => {
      for (const v of vehicles.values()) {
        vehicleWrapper.remove(v.group);
        v.dispose();
      }
      vehicles.clear();
      const mod = getLoadedModelsModule();
      mod.setCarPlate?.(propsRef.current.carPlate ?? null);
      for (const k of ['car', 'plane', 'train', 'ship'] as VehicleKind[]) {
        const vm = mod.createVehicle(k);
        vm.group.visible = false;
        vm.group.traverse(o => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        vehicleWrapper.add(vm.group);
        vehicles.set(k, vm);
      }
      const carRoofY = (vehicles.get('car')?.group.userData.roofCargoY as number | undefined) ?? 0.44;
      movingBoxes.position.y = carRoofY;
    };
    rebuildVehicles();

    // 동시 작업 중인 models/index.ts 비동기 로드 완료 시 즉시 정식 모형으로 교체
    let alive = true;
    loadModelsModule().then(() => {
      if (!alive) return;
      rebuildVehicles();
      worldProps.rebuildFromModels();
      pinsAndLandmarks.resetLandmarksForModelSwap();
    });

    const atmo = createAtmosphereState('day');

    // 크기 관찰
    let viewW = Math.max(1, host.clientWidth);
    let viewH = Math.max(1, host.clientHeight);
    const applyResize = () => {
      viewW = Math.max(1, host.clientWidth);
      viewH = Math.max(1, host.clientHeight);
      renderer.setSize(viewW, viewH, false);
    };
    applyResize();
    const ro = new ResizeObserver(applyResize);
    ro.observe(host);

    // 화면 밖 / 탭 숨김 감지 → 루프 완전 정지
    let isVisible = !document.hidden;
    let inViewport = true;
    const onVisChange = () => {
      isVisible = inViewport && !document.hidden;
      if (isVisible && rafId === null) {
        lastNow = null;
        rafId = requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    const io = new IntersectionObserver(
      entries => {
        inViewport = entries.some(e => e.isIntersecting);
        onVisChange();
      },
      { threshold: 0.05 },
    );
    io.observe(host);

    // 포인터 제스처: 한 손가락 궤도 회전, 두 손가락 핀치 확대·팬, 휠 줌
    const pointers = new Map<number, { x: number; y: number }>();
    let lastPinch: { dist: number; cx: number; cy: number } | null = null;
    let movedDrag = false;

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      movedDrag = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        lastPinch = {
          dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
          cx: (a.x + b.x) * 0.5,
          cy: (a.y + b.y) * 0.5,
        };
        propsRef.current.onManualInteract();
      } else {
        lastPinch = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const nx = e.clientX;
      const ny = e.clientY;

      if (pointers.size === 1) {
        const dx = nx - prev.x;
        const dy = ny - prev.y;
        if (!movedDrag && Math.hypot(dx, dy) > 4) {
          movedDrag = true;
          propsRef.current.onManualInteract();
        }
        if (movedDrag) {
          if (propsRef.current.overview && propsRef.current.overviewScope === 'world') {
            worldGlobe.applyDrag(dx, dy, viewW, viewH);
          } else {
            director.applyOrbitDrag(dx, dy, viewW, viewH);
          }
        }
        pointers.set(e.pointerId, { x: nx, y: ny });
      } else if (pointers.size === 2) {
        pointers.set(e.pointerId, { x: nx, y: ny });
        const [a, b] = [...pointers.values()];
        const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
        const cx = (a.x + b.x) * 0.5;
        const cy = (a.y + b.y) * 0.5;
        if (lastPinch) {
          const zoomRatio = lastPinch.dist / dist;
          const panDx = cx - lastPinch.cx;
          const panDy = cy - lastPinch.cy;
          if (propsRef.current.overview && propsRef.current.overviewScope === 'world') {
            worldGlobe.applyZoom(zoomRatio);
          } else {
            director.applyPinchPan(zoomRatio, panDx, panDy, viewW, viewH, tiles);
          }
          propsRef.current.onManualInteract();
        }
        lastPinch = { dist, cx, cy };
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) lastPinch = null;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (propsRef.current.overview && propsRef.current.overviewScope === 'world') {
        worldGlobe.applyZoom(Math.exp(e.deltaY * 0.0012));
      } else {
        director.applyWheelZoom(e.deltaY, tiles);
      }
      propsRef.current.onManualInteract();
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    // 다음 장·목적지 타일 프리페치 추적
    let prefetchedKey = '';
    let lastUiSyncMs = 0;
    let lastLabelSyncMs = 0;
    let lastNow: number | null = null;
    let elapsedSec = 0;

    // 프레임 시간 기반 자동 화질 조절(DPR 2.0 → 최저 1.25)
    let fpsAccumFrames = 0;
    let fpsAccumMs = 0;
    let measuredFps = 60;
    let slowStreaks = 0;
    let fastStreaks = 0;

    // 탈것 화면 점유율 측정용 재사용 객체
    const vehBox = new THREE.Box3();
    const vehCorners = Array.from({ length: 8 }, () => new THREE.Vector3());
    let lastVehRatio = 0;
    let lastVehWidthRatio = 0;
    let lastVehInFrame = true;

    let rafId: number | null = null;

    const tick = (now: number) => {
      rafId = null;
      if (!alive || !isVisible) return;

      const rawDtMs = lastNow !== null ? Math.max(1, now - lastNow) : 16.67;
      const dtMs = Math.min(80, rawDtMs);
      const dt = dtMs / 1000;
      lastNow = now;
      elapsedSec += dt;

      // 실제 벽시계 시간 기준 FPS 측정 및 자동 DPR 조절(1.25 ~ 2.0)
      fpsAccumFrames++;
      fpsAccumMs += rawDtMs;
      if (fpsAccumMs >= 1000) {
        measuredFps = Math.round((fpsAccumFrames * 1000) / fpsAccumMs);
        fpsAccumFrames = 0;
        fpsAccumMs = 0;
        if (measuredFps < 40 && currentDpr > 1.25) {
          slowStreaks++;
          fastStreaks = 0;
          if (slowStreaks >= 2) {
            currentDpr = Math.max(1.25, Number((currentDpr - 0.25).toFixed(2)));
            renderer.setPixelRatio(currentDpr);
            slowStreaks = 0;
          }
        } else if (measuredFps >= 56 && currentDpr < maxDpr) {
          fastStreaks++;
          slowStreaks = 0;
          if (fastStreaks >= 3) {
            currentDpr = Math.min(maxDpr, Number((currentDpr + 0.25).toFixed(2)));
            renderer.setPixelRatio(currentDpr);
            fastStreaks = 0;
          }
        } else {
          slowStreaks = 0;
          fastStreaks = 0;
        }
      }

      const pr = propsRef.current;
      const tl = pr.timeline;

      // 1) 재생 시간 진행
      if (pr.playing && !pr.overview && !pr.reducedMotion && !director.manualMode) {
        simTimeRef.current += dt * pr.speed;
        const ended = simTimeRef.current >= tl.totalSec;
        if (ended) {
          simTimeRef.current = tl.totalSec;
          pr.onTimeAdvance(simTimeRef.current, true);
        } else if (now - lastUiSyncMs > 75) {
          lastUiSyncMs = now;
          pr.onTimeAdvance(simTimeRef.current, false);
        }
      }

      // 2) 프레임당 타일 GPU 업로드 2장 처리
      tiles.processUploads(elapsedSec);

      // 3) 현재 타임라인 스냅샷
      const sample = sampleTimeline(tl, simTimeRef.current, viewW, viewH);
      const chapterIdx = sample?.chapterIdx ?? 0;
      const stopIdx = sample?.stopIdx ?? 0;
      const legIdx = sample?.legIdx ?? null;
      const phase = sample?.phase ?? 'dwell';
      const rawProgress = sample?.rawProgress ?? 0;
      const easedProgress = sample?.easedProgress ?? 0;

      // 4) 이동 시작 시 다음 머문 곳(z11~z13) 및 다음 장을 오프스크린 프리페치(현재 화면 타일을 방해하지 않음)
      const pfKey = `${chapterIdx}:${stopIdx}:${phase}`;
      if (pfKey !== prefetchedKey) {
        prefetchedKey = pfKey;
        const curCh = tl.chapters[chapterIdx];
        const nextStop = curCh?.stops[stopIdx + 1];
        if (nextStop) {
          // 이동 시작 때 다음 머문 곳의 z11~z13을 미리 받아 도착 즉시 선명하게 표시
          tiles.prefetchArea(nextStop.lat, nextStop.lng, 13, 30, phase === 'move');
          // 멀어져서 두 곳을 함께 볼 때 쓸 거친 타일도 미리
          const pair = journeyStops(curCh, stopIdx, true, !!sample?.fastCommute);
          const tanV = Math.tan((camera.fov * Math.PI) / 360);
          const fit = director.fitStops(pair, 0, tanV, (tanV * viewW) / Math.max(1, viewH), viewH);
          const mid = mercKmToLngLat(fit.x, fit.z);
          const z = Math.round(Math.log2((WORLD_KM * viewH * currentDpr) / (2 * fit.distance * tanV * 256)));
          if (z < 11) tiles.prefetchArea(mid.lat, mid.lng, Math.max(5, z), 24, true);
        }
        const nextCh = tl.chapters[chapterIdx + 1];
        if (nextCh?.stops[0]) {
          tiles.prefetchArea(nextCh.stops[0].lat, nextCh.stops[0].lng, 12, 48, false);
        }
      }

      const findSegmentTime = (opts: {
        chapterKey?: string;
        phase?: string;
        role?: string;
        labelIncludes?: string;
        frac?: number;
      }): number | null => {
        for (const seg of tl.segments) {
          const ch = tl.chapters[seg.chapterIdx];
          if (!ch) continue;
          if (opts.chapterKey && !ch.key.startsWith(opts.chapterKey)) continue;
          if (opts.phase && seg.kind !== opts.phase) continue;
          const st = ch.stops[seg.stopIdx];
          const toSt = seg.toStopIdx !== undefined ? ch.stops[seg.toStopIdx] : undefined;
          if (opts.role && st?.role !== opts.role) continue;
          if (opts.labelIncludes) {
            const hay = `${st?.label ?? ''} ${toSt?.label ?? ''}`;
            if (!hay.includes(opts.labelIncludes)) continue;
          }
          const frac = opts.frac ?? 0.5;
          return Number((seg.startSec + seg.durSec * frac).toFixed(3));
        }
        return null;
      };

      // 4b) '세계' 전체 경로 모드: 진짜 3D 구형 지구본 + 우주 별빛 + 겹겹이 빛나는 대권 비행 호
      const isWorldGlobe = pr.overview && pr.overviewScope === 'world';
      worldGlobe.group.visible = isWorldGlobe;
      skyAndClouds.group.visible = !isWorldGlobe;
      terrain.group.visible = !isWorldGlobe;
      worldProps.group.visible = !isWorldGlobe;
      routes.group.visible = !isWorldGlobe;
      if (isWorldGlobe) regionOverlay.group.visible = false;
      pinsAndLandmarks.group.visible = !isWorldGlobe;

      if (isWorldGlobe) {
        vehicleWrapper.visible = false;
        vehShadowMesh.visible = false;
        movingBoxes.visible = false;
        scene.background = new THREE.Color(0x050c1c);
        renderer.toneMappingExposure = 1.05;
        const globeLabels = worldGlobe.update({
          camera,
          viewportW: viewW,
          viewportH: viewH,
          chapterIdx,
          manual: director.manualMode,
          dt,
        });
        if (now - lastLabelSyncMs > 32) {
          lastLabelSyncMs = now;
          setLabels(globeLabels);
          setRegionTags([]);
          setAvatars([]);
        }
        renderer.render(scene, camera);
        const tStatsG = tiles.getStats();
        const dbgG: Story3DDebugApi = {
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          activeTiles: 16,
          satCached: tStatsG.satCached,
          demCached: tStatsG.demCached,
          pendingTiles: worldGlobe.atlasPending,
          visiblePending: worldGlobe.atlasPending,
          notFoundCount: tStatsG.notFoundCount,
          centerTileZ: 2,
          centerTargetZ: 2,
          edgeMinTileZ: 2,
          edgeMaxTileZ: 2,
          maxTexelPx: 1.0,
          dpr: currentDpr,
          fps: measuredFps,
          camAltKm: Number((worldGlobe.camDist - 100).toFixed(1)),
          phase: 'world_globe',
          chapterIdx,
          stopIdx,
          mood: 'day',
          vehicleScreenRatio: 0,
          vehicleScreenWidthRatio: 0,
          vehicleInFrame: true,
          props: { cityA: 0, cityB: 0, broadleaf: 0, conifer: 0, clouds: 0 },
          firstCoarseMs,
          totalSec: Number(tl.totalSec.toFixed(2)),
          findTime: findSegmentTime,
          jumpTo: (sec: number) => {
            simTimeRef.current = Math.max(0, Math.min(tl.totalSec, sec));
            director.manualMode = false;
            pr.onTimeAdvance(simTimeRef.current, false);
          },
          setMoodOverride: (m: TimeMood | null) => {
            moodOverrideRef.current = m;
          },
          snapCamera: () => {
            worldGlobe.snapToDefault(viewW / Math.max(1, viewH));
            director.reset();
          },
        };
        window.__STORY3D_DEBUG__ = dbgG;
        window.__story3d = dbgG;
        if (alive && isVisible) rafId = requestAnimationFrame(tick);
        return;
      }
      scene.background = null;

      // 5) 사진 시각 기반 시각 분위기(아침·낮·노을·푸른 저녁) 부드럽게 전환
      const curCh = tl.chapters[chapterIdx];
      const curStop = curCh?.stops[stopIdx] ?? curCh?.stops[0];
      const targetMood: TimeMood =
        moodOverrideRef.current ??
        (pr.overview ? 'day' : moodFromTimestamp(curStop?.from));
      blendAtmosphereTowards(atmo, targetMood, pr.reducedMotion ? 1 : 1 - Math.exp(-dt * 2.2));
      renderer.toneMappingExposure = atmo.exposure;

      // 6) 시네마 카메라 업데이트
      const camOut = director.update({
        camera,
        chapters: tl.chapters,
        compiledByChapter: routes.compiledByChapter,
        mode: pr.mode,
        overview: pr.overview,
        overviewScope: pr.overviewScope,
        chapterIdx,
        stopIdx,
        legIdx,
        phase,
        rawProgress,
        moveZoom: sample?.routeZoom ?? 0,
        easedProgress,
        fastCommute: sample?.fastCommute,
        playing: pr.playing,
        reducedMotion: pr.reducedMotion,
        tiles,
        viewportW: viewW,
        viewportH: viewH,
        dt,
      });

      // 7) 조명 & 모형 그림자맵 위치(선명한 방향광 대비 + 따뜻한 해/차가운 하늘 채움)
      hemiLight.color.copy(atmo.hemiSky);
      hemiLight.groundColor.copy(atmo.hemiGround);
      hemiLight.intensity = atmo.hemiIntensity * 0.9;

      sunLight.color.copy(atmo.sunColor);
      sunLight.intensity = atmo.sunIntensity * 0.85;
      const shadowSpan = Math.max(1.5, Math.min(18, camOut.camAltKm * 0.68));
      sunLight.shadow.camera.left = -shadowSpan;
      sunLight.shadow.camera.right = shadowSpan;
      sunLight.shadow.camera.top = shadowSpan;
      sunLight.shadow.camera.bottom = -shadowSpan;
      sunLight.shadow.camera.near = 0.5;
      sunLight.shadow.camera.far = shadowSpan * 8;
      sunLight.shadow.camera.updateProjectionMatrix();
      sunLight.target.position.copy(camOut.localTarget);
      sunLight.position
        .copy(camOut.localTarget)
        .addScaledVector(atmo.sunDir, shadowSpan * 3.5);
      sunLight.target.updateMatrixWorld();

      rimLight.position.set(-atmo.sunDir.x * 20, 12, -atmo.sunDir.z * 20);
      rimLight.intensity = atmo.nightMix > 0.5 ? 0.55 : 0.34;

      // 8) 탈것 3D 배치 (자동차 높이 13~16%, 비행기 20~24%, 기차 길이 화면 폭 45~60%, 배 높이 14~17%)
      let shipPose: { localPos: THREE.Vector3; headingRad: number; scaleKm: number } | null = null;
      let planePose: { localPos: THREE.Vector3; headingRad: number; scaleKm: number; altKm: number } | null = null;
      lastVehRatio = 0;
      lastVehWidthRatio = 0;
      lastVehInFrame = true;

      const isMoveInChapter = !!curCh?.key.startsWith('movein:');
      const isHomeDwellWithCar =
        !pr.overview &&
        phase === 'dwell' &&
        curStop != null &&
        (curCh?.legs[stopIdx] ?? curCh?.legs[stopIdx - 1])?.mode === 'car' && // 기차로 다니는 싱가포르 집 앞에는 우리 차가 없다
        (curStop.role === 'home' || curStop.role === 'pickup' || curStop.role === 'dropoff');
      let vehBadgeAnchor: THREE.Vector3 | null = null;

      if (!pr.overview && phase === 'move' && camOut.vehicleWorldPos && camOut.vehicleMode) {
        const vp = camOut.vehicleWorldPos;
        const lx = wrapMercKm(vp.mercX - camOut.originX);
        const lz = vp.mercZ - camOut.originZ;
        const activeLegForY = legIdx !== null ? routes.compiledByChapter[chapterIdx]?.[legIdx] : undefined;
        const groundM =
          activeLegForY && (camOut.vehicleMode === 'train' || camOut.vehicleMode === 'car')
            ? evalSmoothedLegElevationMeters(activeLegForY, easedProgress, tiles).elevM
            : Math.max(0, tiles.sampleElevationMeters(vp.mercX, vp.mercZ));
        const groundY = metersToWorldY(groundM, vp.lat, camOut.exag);
        const drop = curvatureDropKm(lx, lz, camOut.cosLat, camOut.curveMul);
        const surfaceY = groundY - drop;
        const vehY = surfaceY + vp.altKm + (camOut.vehicleMode === 'ship' ? 0.02 : 0.065);

        vehicleWrapper.visible = true;
        vehicleWrapper.position.set(lx, vehY, lz);
        vehicleWrapper.rotation.set(0, camOut.vehicleHeadingRad, 0);

        // 카메라~탈것 거리와 FOV로 각 탈것 비례에 맞는 화면 점유 크기 정밀 계산
        const distToVeh = Math.max(0.5, camera.position.distanceTo(vehicleWrapper.position));
        const frustumH = 2 * distToVeh * Math.tan((camera.fov * Math.PI) / 360);
        const frustumW = frustumH * camera.aspect;
        let scaleKm: number;
        if (camOut.vehicleMode === 'plane') {
          scaleKm = frustumH * 0.212; // 화면 높이 20~24%
        } else if (camOut.vehicleMode === 'train') {
          // 5량 기차 전체 길이가 화면 폭의 45~60%(비스듬한 3/4 시점에서도 화면 밖으로 나가지 않게)
          scaleKm = Math.min(frustumW * 0.42, frustumH * 0.26) * (1 - 0.5 * camOut.routeZoom);
        } else if (camOut.vehicleMode === 'ship') {
          scaleKm = frustumH * 0.132 * (1 - 0.35 * camOut.routeZoom); // 화면 높이 14~17%
        } else {
          scaleKm = frustumH * 0.112 * (1 - 0.3 * camOut.routeZoom); // 자동차 화면 높이 13~16%
        }
        vehicleWrapper.scale.setScalar(scaleKm);
        // 이사 날('movein:') 장에서는 자동차 지붕에 짐 상자 추가 적재
        movingBoxes.visible = isMoveInChapter && camOut.vehicleMode === 'car';

        let activeVm: VehicleModel | undefined;
        for (const [k, vm] of vehicles) {
          const on = k === camOut.vehicleMode;
          vm.group.visible = on;
          if (on) activeVm = vm;
        }
        if (activeVm) {
          activeVm.group.rotation.x = camOut.vehiclePitchRad;
          activeVm.update(elapsedSec, camOut.vehicleSpeed01, camOut.vehicleBankRad);

          // 기차 5량 곡선 선로 추종 관절 배치(매끈한 교각 고도 프로파일 공유 → 산비탈 파묻힘 완전 제거)
          if (camOut.vehicleMode === 'train' && activeLegForY) {
            const cars = activeVm.group.userData.cars as THREE.Group[] | undefined;
            const spacing = (activeVm.group.userData.carSpacing as number | undefined) ?? 0.2;
            if (cars && cars.length === 5) {
              const totalArc = Math.max(1e-3, activeLegForY.samples[activeLegForY.samples.length - 1]?.arcKm ?? activeLegForY.distKm);
              const invScale = 1 / Math.max(1e-4, scaleKm);
              const cosH = Math.cos(camOut.vehicleHeadingRad);
              const sinH = Math.sin(camOut.vehicleHeadingRad);
              for (let ci = 0; ci < cars.length; ci++) {
                const du = ((2 - ci) * spacing * scaleKm) / totalArc;
                const uCar = Math.max(0.002, Math.min(0.998, easedProgress + du));
                const evC = evalLegPath(activeLegForY, uCar);
                const dxW = wrapMercKm(evC.mercX - vp.mercX);
                const dzW = evC.mercZ - vp.mercZ;
                const locX = (dxW * cosH - dzW * sinH) * invScale;
                const locZ = (dxW * sinH + dzW * cosH) * invScale;
                const carG = evalSmoothedLegElevationMeters(activeLegForY, uCar, tiles).elevM;
                const carY = metersToWorldY(carG, evC.lat, camOut.exag) - curvatureDropKm(wrapMercKm(evC.mercX - camOut.originX), evC.mercZ - camOut.originZ, camOut.cosLat, camOut.curveMul);
                const locY = (carY - surfaceY) * invScale;
                const carHeading = Math.atan2(-evC.dirX, -evC.dirZ);
                cars[ci].position.set(locX, Math.max(-0.22, Math.min(0.28, locY)), locZ);
                cars[ci].rotation.y = shortestAngleDelta(camOut.vehicleHeadingRad, carHeading);
              }
            }
          }
        }

        // 얼굴 배지가 따라다닐 탈것 상단 3D 앵커
        const carTopY = (vehicles.get('car')?.group.userData.roofTopY as number | undefined) ?? 0.44;
        const badgeLift =
          camOut.vehicleMode === 'car'
            ? (movingBoxes.visible ? carTopY + 0.29 : carTopY + 0.14)
            : camOut.vehicleMode === 'plane'
              ? 0.42
              : camOut.vehicleMode === 'train'
                ? 0.42
                : 0.62;
        vehBadgeAnchor = new THREE.Vector3(lx, vehY + scaleKm * badgeLift, lz);

        // 접지 그림자(탈것 비율·진행 방향에 맞춘 타원 그림자, 비행기는 지표에 투영)
        vehShadowMesh.visible = true;
        vehShadowMesh.position.set(lx, surfaceY + 0.025, lz);
        vehShadowMesh.rotation.set(0, camOut.vehicleHeadingRad, 0);
        const altFade =
          camOut.vehicleMode === 'plane'
            ? Math.max(0.16, 0.58 - Math.min(0.42, vp.altKm / 120))
            : 0.68;
        vehShadowMat.opacity = altFade;
        if (camOut.vehicleMode === 'train') {
          vehShadowMesh.scale.set(scaleKm * 0.24, 1, scaleKm * 1.12);
        } else if (camOut.vehicleMode === 'ship') {
          vehShadowMesh.scale.set(scaleKm * 0.44, 1, scaleKm * 1.12);
        } else if (camOut.vehicleMode === 'car') {
          vehShadowMesh.scale.set(scaleKm * 0.68, 1, scaleKm * 1.08);
        } else {
          vehShadowMesh.scale.set(scaleKm * 1.25, 1, scaleKm * 1.25);
        }

        if (camOut.vehicleMode === 'ship') {
          shipPose = {
            localPos: new THREE.Vector3(lx, surfaceY + 0.015, lz),
            headingRad: camOut.vehicleHeadingRad,
            scaleKm,
          };
        } else if (camOut.vehicleMode === 'plane') {
          planePose = {
            localPos: new THREE.Vector3(lx, vehY, lz),
            headingRad: camOut.vehicleHeadingRad,
            scaleKm,
            altKm: vp.altKm,
          };
        }

        // 검증용: 실제 투영 바운딩 박스 화면 높이·폭 비율 계산
        vehicleWrapper.updateMatrixWorld(true);
        vehBox.setFromObject(vehicleWrapper);
        if (!vehBox.isEmpty()) {
          const mn = vehBox.min;
          const mx = vehBox.max;
          vehCorners[0].set(mn.x, mn.y, mn.z);
          vehCorners[1].set(mn.x, mn.y, mx.z);
          vehCorners[2].set(mn.x, mx.y, mn.z);
          vehCorners[3].set(mn.x, mx.y, mx.z);
          vehCorners[4].set(mx.x, mn.y, mn.z);
          vehCorners[5].set(mx.x, mn.y, mx.z);
          vehCorners[6].set(mx.x, mx.y, mn.z);
          vehCorners[7].set(mx.x, mx.y, mx.z);
          let minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
          for (const c of vehCorners) {
            c.project(camera);
            minSx = Math.min(minSx, c.x);
            maxSx = Math.max(maxSx, c.x);
            minSy = Math.min(minSy, c.y);
            maxSy = Math.max(maxSy, c.y);
          }
          lastVehRatio = Math.max(0, Math.min(1, (maxSy - minSy) * 0.5));
          lastVehWidthRatio = Math.max(0, Math.min(1, (maxSx - minSx) * 0.5));
          lastVehInFrame = maxSx > -0.95 && minSx < 0.95 && maxSy > -0.95 && minSy < 0.95;
        }
      } else if (isHomeDwellWithCar && curStop) {
        // 집 출발·태우기(pickup)·바래다주기(dropoff) 머묾 시 집 앞에 정차한 SUV를 보여 주어 탑승·하차 연출을 생생하게
        const mp = lngLatToMercKm(curStop.lng, curStop.lat);
        const lx = wrapMercKm(mp.x - camOut.originX) + 0.52;
        const lz = mp.z - camOut.originZ + 0.36;
        const groundM = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
        const surfaceY = metersToWorldY(groundM, curStop.lat, camOut.exag) - curvatureDropKm(lx, lz, camOut.cosLat, camOut.curveMul);
        const distToVeh = Math.max(1.0, camera.position.distanceTo(new THREE.Vector3(lx, surfaceY, lz)));
        const frustumH = 2 * distToVeh * Math.tan((camera.fov * Math.PI) / 360);
        const scaleKm = frustumH * 0.095;

        vehicleWrapper.visible = true;
        vehicleWrapper.position.set(lx, surfaceY + 0.045, lz);
        vehicleWrapper.rotation.set(0, 0.52, 0);
        vehicleWrapper.scale.setScalar(scaleKm);
        movingBoxes.visible = isMoveInChapter;
        for (const [k, vm] of vehicles) {
          vm.group.visible = k === 'car';
          if (k === 'car') {
            vm.group.rotation.x = 0;
            vm.update(elapsedSec, 0, 0);
          }
        }
        vehShadowMesh.visible = true;
        vehShadowMesh.position.set(lx, surfaceY + 0.02, lz);
        vehShadowMesh.rotation.set(0, 0.52, 0);
        vehShadowMesh.scale.set(scaleKm * 0.68, 1, scaleKm * 1.08);
        vehShadowMat.opacity = 0.62;
        const carTopYHome = (vehicles.get('car')?.group.userData.roofTopY as number | undefined) ?? 0.44;
        vehBadgeAnchor = new THREE.Vector3(lx, surfaceY + 0.045 + scaleKm * (movingBoxes.visible ? carTopYHome + 0.29 : carTopYHome + 0.14), lz);
      } else {
        vehicleWrapper.visible = false;
        vehShadowMesh.visible = false;
        movingBoxes.visible = false;
      }

      // 패러세일링: 배가 바다 위를 돌며 낙하산에 매달린 두 사람을 끌고, 머무는 동안 떠올랐다가 내려온다
      const isParasail = !pr.overview && phase === 'dwell' && curStop?.activity === 'parasail';
      if (isParasail && !parasail) {
        parasail = getLoadedModelsModule().createParasail?.() ?? null;
        if (parasail) scene.add(parasail.group);
      }
      if (parasail) parasail.group.visible = isParasail;
      if (isParasail && parasail && curStop) {
        const mp = lngLatToMercKm(curStop.lng, curStop.lat);
        const cx = wrapMercKm(mp.x - camOut.originX);
        const cz = mp.z - camOut.originZ;
        const distTo = Math.max(1, camera.position.distanceTo(new THREE.Vector3(cx, 0, cz)));
        const frustumH = 2 * distTo * Math.tan((camera.fov * Math.PI) / 360);
        const scaleKm = Math.min(frustumH * 0.118, frustumH * camera.aspect * 0.19);
        // 화면에서 옆모습이 보이도록 카메라 쪽을 바라보는 완만한 호를 그린다
        const t = pr.reducedMotion ? 0 : elapsedSec;
        const angle = t * 0.32;
        const radius = scaleKm * 1.05;
        const lx = cx + Math.cos(angle) * radius;
        const lz = cz + Math.sin(angle) * radius;
        const heading = -angle - Math.PI; // 진행 방향(-Z가 앞)
        const y = -curvatureDropKm(lx, lz, camOut.cosLat, camOut.curveMul) + 0.02;
        const up = Math.min(1, rawProgress / 0.28);
        const down = Math.min(1, (1 - rawProgress) / 0.16);
        const rise = THREE.MathUtils.smoothstep(Math.min(up, down), 0, 1);
        parasail.group.position.set(lx, y, lz);
        parasail.group.rotation.y = heading;
        parasail.group.scale.setScalar(scaleKm);
        parasail.update(t, rise);
        shipPose = { localPos: new THREE.Vector3(lx, y, lz), headingRad: heading, scaleKm: scaleKm * 0.62 };
      }

      // 9) 하늘·구름, 쿼드트리 지형, 3D 도시·숲 인스턴스, 경로·효과, 핀·명소 업데이트
      skyAndClouds.update(
        camera,
        atmo,
        camOut.originX,
        camOut.originZ,
        camOut.cosLat,
        camOut.camAltKm,
        elapsedSec,
        camOut.curveMul,
        pr.overview ? 0 : camOut.routeZoom,
      );

      terrain.update(
        camera,
        viewH,
        camOut.originX,
        camOut.originZ,
        camOut.cosLat,
        camOut.camAltKm,
        camOut.exag,
        atmo,
        elapsedSec,
        camOut.curveMul,
        currentDpr,
        camOut.localTarget.x,
        camOut.localTarget.z,
      );

      worldProps.update({
        overview: pr.overview,
        camAltKm: camOut.camAltKm,
        targetMercX: camOut.targetMercX,
        targetMercZ: camOut.targetMercZ,
        originX: camOut.originX,
        originZ: camOut.originZ,
        cosLat: camOut.cosLat,
        curveMul: camOut.curveMul,
        exag: camOut.exag,
        nightMix: atmo.nightMix,
        sunsetMix: targetMood === 'sunset' ? 1 : 0,
        chapters: tl.chapters,
        chapterIdx,
        compiledByChapter: routes.compiledByChapter,
        tiles,
        tSec: elapsedSec,
        planePose,
      });

      routes.update({
        overview: pr.overview,
        chapterIdx,
        phase,
        stopIdx,
        legIdx,
        easedProgress,
        originX: camOut.originX,
        originZ: camOut.originZ,
        cosLat: camOut.cosLat,
        curveMul: camOut.curveMul,
        camAltKm: camOut.camAltKm,
        routeZoom: camOut.routeZoom,
        exag: camOut.exag,
        tiles,
        viewportW: viewW,
        viewportH: viewH,
        tSec: elapsedSec,
        shipPose,
      });

      const showRegions =
        pr.overview
          ? pr.overviewScope === 'korea' && pr.mode === 'story'
            ? { key: 'overview', stops: koreaStops, visited: true }
            : null
          : curCh && camOut.routeZoom > 0.02 && !director.manualMode
            ? (() => {
                const stops = journeyStops(curCh, stopIdx, phase === 'move', !!sample?.fastCommute);
                const a = stops[0];
                const b = stops[stops.length - 1];
                return { key: `${a.lat},${a.lng}>${b.lat},${b.lng}`, stops, visited: false };
              })()
            : null;
      regionOverlay.update({
        show: showRegions && showRegions.stops.length > 1 ? showRegions : null,
        originX: camOut.originX,
        originZ: camOut.originZ,
        cosLat: camOut.cosLat,
        curveMul: camOut.curveMul,
        exag: camOut.exag,
        tiles,
        viewportW: viewW,
        viewportH: viewH,
        dpr: currentDpr,
        dt,
      });

      const projLabels = pinsAndLandmarks.update({
        chapters: tl.chapters,
        overview: pr.overview,
        chapterIdx,
        stopIdx,
        phase,
        originX: camOut.originX,
        originZ: camOut.originZ,
        cosLat: camOut.cosLat,
        curveMul: camOut.curveMul,
        camAltKm: camOut.camAltKm,
        exag: camOut.exag,
        tiles,
        camera,
        viewportW: viewW,
        viewportH: viewH,
        tSec: elapsedSec,
        dt,
      });

      // 9d) 탈것 위 얼굴 배지 + pickup(집 앞 대기→통통 튀며 탑승+하트) + dropoff(내려서 손 흔듦+집 앞 남음) 투영
      const nextAvatars: ProjectedAvatarOverlay[] = [];
      const projPoint = (v: THREE.Vector3): { x: number; y: number; ok: boolean } => {
        const p = v.clone().project(camera);
        if (p.z < -1 || p.z > 1) return { x: 0, y: 0, ok: false };
        const sx = (p.x * 0.5 + 0.5) * viewW;
        const sy = (-p.y * 0.5 + 0.5) * viewH;
        return { x: sx, y: sy, ok: sx > 16 && sx < viewW - 16 && sy > 56 && sy < viewH - 76 };
      };
      const projStopPos = (st: { lat: number; lng: number }, liftKm = 0.65) => {
        const mp = lngLatToMercKm(st.lng, st.lat);
        const lx = wrapMercKm(mp.x - camOut.originX);
        const lz = mp.z - camOut.originZ;
        const gm = Math.max(0, tiles.sampleElevationMeters(mp.x, mp.z));
        const y = metersToWorldY(gm, st.lat, camOut.exag) - curvatureDropKm(lx, lz, camOut.cosLat, camOut.curveMul);
        return projPoint(new THREE.Vector3(lx, y + liftKm, lz));
      };

      if (!pr.overview && pr.people && pr.people.length > 0 && curCh) {
        if (phase === 'move' && legIdx !== null) {
          const fromS = curCh.stops[stopIdx];
          const toS = curCh.stops[stopIdx + 1];
          const ridingIds = fromS?.who ?? [];
          if (ridingIds.length > 0 && vehBadgeAnchor) {
            const p = projPoint(vehBadgeAnchor);
            if (p.ok) {
              nextAvatars.push({
                key: 'riding',
                x: p.x,
                y: p.y - 8,
                peopleIds: ridingIds,
                kind: 'riding',
                opacity: 1,
              });
            }
          }
          // pickup 집으로 데리러 가는 동안 집 핀 옆에서 기다리는 상대 얼굴 표시
          if (toS && toS.role === 'pickup') {
            const waitIds = (toS.who ?? []).filter(id => !ridingIds.includes(id));
            if (waitIds.length > 0) {
              const hp = projStopPos(toS, 0.72);
              if (hp.ok) {
                nextAvatars.push({
                  key: 'wait-pickup',
                  x: hp.x + 28,
                  y: hp.y - 4,
                  peopleIds: waitIds,
                  kind: 'waiting',
                  opacity: 1,
                });
              }
            }
          }
          // dropoff 집에서 내려주고 출발할 때 집 핀 옆에 남아 손 흔드는 상대 얼굴 표시
          if (fromS && fromS.role === 'dropoff') {
            const prevWho = curCh.stops[stopIdx - 1]?.who ?? [];
            const droppedIds = prevWho.filter(id => !ridingIds.includes(id));
            if (droppedIds.length > 0) {
              const hp = projStopPos(fromS, 0.72);
              if (hp.ok) {
                nextAvatars.push({
                  key: 'stay-dropoff',
                  x: hp.x + 26,
                  y: hp.y - 4,
                  peopleIds: droppedIds,
                  kind: 'waving',
                  opacity: Math.max(0.35, 1 - rawProgress * 0.55),
                });
              }
            }
          }
        } else if (phase === 'dwell' && curStop && vehBadgeAnchor) {
          const carPt = projPoint(vehBadgeAnchor);
          const homePt = projStopPos(curStop, 0.72);
          if (curStop.role === 'pickup') {
            const prevWho = curCh.stops[stopIdx - 1]?.who ?? [];
            const afterWho = curStop.who ?? [];
            const joiningIds = afterWho.filter(id => !prevWho.includes(id));
            const hopU = Math.min(1, rawProgress * 1.45);
            if (carPt.ok && prevWho.length > 0) {
              nextAvatars.push({
                key: 'pickup-driver',
                x: carPt.x - (hopU > 0.7 ? 9 : 0),
                y: carPt.y - 8,
                peopleIds: prevWho,
                kind: 'riding',
                showHeart: rawProgress >= 0.42,
                opacity: 1,
              });
            }
            if (joiningIds.length > 0 && carPt.ok) {
              const sx0 = homePt.ok ? homePt.x + 30 : carPt.x + 36;
              const sy0 = homePt.ok ? homePt.y - 4 : carPt.y - 4;
              const tx = carPt.x + 11;
              const ty = carPt.y - 8;
              const bounceArc = Math.sin(Math.PI * hopU) * 30;
              nextAvatars.push({
                key: 'pickup-rider',
                x: sx0 + (tx - sx0) * hopU,
                y: sy0 + (ty - sy0) * hopU - bounceArc,
                peopleIds: joiningIds,
                kind: hopU < 0.92 ? 'hopping' : 'riding',
                opacity: 1,
              });
            }
          } else if (curStop.role === 'dropoff') {
            const prevWho = curCh.stops[stopIdx - 1]?.who ?? [];
            const afterWho = curStop.who ?? [];
            const leavingIds = prevWho.filter(id => !afterWho.includes(id));
            const hopU = Math.min(1, rawProgress * 1.5);
            if (carPt.ok && afterWho.length > 0) {
              nextAvatars.push({
                key: 'dropoff-driver',
                x: carPt.x - 24,
                y: carPt.y - 8,
                peopleIds: afterWho,
                kind: 'riding',
                opacity: 1,
              });
            }
            if (leavingIds.length > 0 && carPt.ok) {
              const tx = (homePt.ok ? homePt.x : carPt.x) + 42;
              const ty = (homePt.ok ? homePt.y : carPt.y) - 6;
              const bounceArc = Math.sin(Math.PI * hopU) * 24;
              nextAvatars.push({
                key: 'dropoff-rider',
                x: carPt.x + (tx - carPt.x) * hopU,
                y: carPt.y - 8 + (ty - (carPt.y - 8)) * hopU - bounceArc,
                peopleIds: leavingIds,
                kind: hopU >= 0.65 ? 'waving' : 'hopping',
                opacity: 1,
              });
            }
          } else if (curStop.role === 'home') {
            const whoIds = curStop.who ?? [];
            if (carPt.ok && whoIds.length > 0) {
              nextAvatars.push({
                key: 'home-who',
                x: carPt.x,
                y: carPt.y - 8,
                peopleIds: whoIds,
                kind: 'riding',
                showHeart: isMoveInChapter && stopIdx === curCh.stops.length - 1,
                opacity: 1,
              });
            }
          }
        }
      }

      // 이름표·얼굴 배지 DOM은 30fps 수준으로 갱신해 React 부하 최소화
      if (now - lastLabelSyncMs > 32) {
        lastLabelSyncMs = now;
        // 이동 중 얼굴 배지가 지나가는 자리의 핀 이름표는 잠깐 숨긴다(아래 이동 안내에 이름이 있다)
        const riding = nextAvatars.find(a => a.kind === 'riding');
        const shownLabels = riding
          ? projLabels.filter(l => Math.abs(l.x - riding.x) > l.text.length * 6.6 + 48 || Math.abs(l.y - 16 - (riding.y - 18)) > 42)
          : projLabels;
        setLabels(shownLabels);
        // 핀 이름표·얼굴 배지·탈것 자리를 피해서 지역 이름을 놓는다
        const avoid = shownLabels.map(l => ({ x: l.x, y: l.y - 16, w: Math.min(190, l.text.length * 13 + 26), h: 34 }));
        for (const a of nextAvatars) avoid.push({ x: a.x, y: a.y - 18, w: 64, h: 48 });
        if (vehicleWrapper.visible) {
          const v = projPoint(vehicleWrapper.position);
          avoid.push({ x: v.x, y: v.y - viewH * 0.03, w: viewH * 0.09, h: viewH * 0.09 });
        }
        setRegionTags(
          regionOverlay.projectTags({
            camera,
            originX: camOut.originX,
            originZ: camOut.originZ,
            cosLat: camOut.cosLat,
            curveMul: camOut.curveMul,
            exag: camOut.exag,
            tiles,
            viewportW: viewW,
            viewportH: viewH,
            avoid,
          }),
        );
        setAvatars(nextAvatars);
      }

      // 10) 렌더
      renderer.render(scene, camera);

      // 11) 디버그·진단·성능 보고 정보 갱신 (window.__story3d + __STORY3D_DEBUG__ 동기화)
      const tStats = tiles.getStats();
      const tDiag = terrain.getDiagnostics();
      const dbg: Story3DDebugApi = {
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        activeTiles: terrain.leafCount,
        satCached: tStats.satCached,
        demCached: tStats.demCached,
        pendingTiles: tStats.queued + tStats.inflight + tStats.pendingUploads,
        visiblePending: tStats.visiblePending,
        notFoundCount: tStats.notFoundCount,
        centerTileZ: tDiag.centerTileZ,
        centerTargetZ: tDiag.centerTargetZ,
        edgeMinTileZ: tDiag.edgeMinTileZ,
        edgeMaxTileZ: tDiag.edgeMaxTileZ,
        maxTexelPx: tDiag.maxTexelPx,
        dpr: currentDpr,
        fps: measuredFps,
        camAltKm: Number(camOut.camAltKm.toFixed(2)),
        phase,
        chapterIdx,
        stopIdx,
        mood: targetMood,
        vehicleScreenRatio: Number(lastVehRatio.toFixed(3)),
        vehicleScreenWidthRatio: Number(lastVehWidthRatio.toFixed(3)),
        vehicleInFrame: lastVehInFrame,
        props: worldProps.getStats(),
        firstCoarseMs,
        totalSec: Number(tl.totalSec.toFixed(2)),
        findTime: findSegmentTime,
        jumpTo: (sec: number) => {
          simTimeRef.current = Math.max(0, Math.min(tl.totalSec, sec));
          director.manualMode = false;
          pr.onTimeAdvance(simTimeRef.current, false);
        },
        setMoodOverride: (m: TimeMood | null) => {
          moodOverrideRef.current = m;
        },
        snapCamera: () => {
          director.reset();
        },
      };
      window.__STORY3D_DEBUG__ = dbg;
      window.__story3d = dbg;

      if (alive && isVisible) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      alive = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);

      for (const vm of vehicles.values()) vm.dispose();
      parasail?.dispose();
      vehicles.clear();
      movingBoxes.traverse(o => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      vehShadowGeo.dispose();
      vehShadowMat.dispose();
      pinsAndLandmarks.dispose();
      worldGlobe.dispose();
      routes.dispose();
      regionOverlay.dispose();
      worldProps.dispose();
      terrain.dispose();
      skyAndClouds.dispose();
      tiles.dispose();
      envRT.dispose();
      disposeSharedTextures();
      renderer.dispose();
      if (canvas.parentElement === host) host.removeChild(canvas);
      directorRef.current = null;
      delete window.__STORY3D_DEBUG__;
      delete window.__story3d;
    };
  }, [timeline]);

  const peopleById = new Map<number, StoryPersonInfo>();
  for (const p of people) peopleById.set(p.id, p);

  return (
    <div ref={hostRef} className="sm-glHost">
      {/* 옅은 시네마 비네트(별도 렌더 패스 없이 CSS로 처리) */}
      <div className="sm-vignette" aria-hidden="true" />

      {/* 탈것 위·집 앞 얼굴 배지 오버레이(28~34px 동그란 프로필, 흰 테두리, pickup 탑승 하트, dropoff 손 흔듦) */}
      <div className="sm-avatarLayer" aria-hidden="true">
        {avatars.map(av => (
          <div
            key={av.key}
            className={`sm-avatarGroup sm-avatarGroup-${av.kind}`}
            style={{
              transform: `translate3d(${av.x}px, ${av.y}px, 0) translate(-50%, -100%)`,
              opacity: av.opacity,
            }}
          >
            {av.showHeart && (
              <span className="sm-avatarHeart" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="#f05a46">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </svg>
              </span>
            )}
            <div className="sm-avatarRow">
              {av.peopleIds.map((pid, idx) => {
                const person = peopleById.get(pid);
                const gName = givenNameOf(person?.name ?? '');
                const initial = gName.slice(0, 1);
                const imgOk = !!person?.image && !failedImages[pid];
                return (
                  <span
                    key={pid}
                    className={`sm-avatarBadge ${idx > 0 ? 'sm-avatarBadge-overlap' : ''} ${pid % 2 === 0 ? 'sm-avatarBadge-alt' : ''}`}
                    title={gName}
                  >
                    {imgOk ? (
                      <img
                        src={person!.image!}
                        alt={gName}
                        draggable={false}
                        onError={() => setFailedImages(prev => ({ ...prev, [pid]: true }))}
                      />
                    ) : (
                      <span className="sm-avatarInitial">{initial}</span>
                    )}
                  </span>
                );
              })}
              {av.kind === 'waving' && (
                <span className="sm-waveHand" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#f05a46" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M18 11V6a2 2 0 0 0-4 0v4" />
                    <path d="M14 10V4a2 2 0 0 0-4 0v6" />
                    <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
                    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.5L3.3 16a2 2 0 0 1 2.9-2.7L8 15" />
                  </svg>
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 3D 핀 위에 투영되는 한국어 이름표(집 자리는 집 아이콘 배지 포함) */}
      <div className="sm-labelLayer" aria-hidden={labels.length === 0}>
        {regionTags.map(t => (
          <span
            key={`rg-${t.id}`}
            className={`sm-regionTag sm-regionTag-${t.kind}`}
            style={{ transform: `translate3d(${t.x}px, ${t.y}px, 0) translate(-50%, -50%)` }}
          >
            {t.text}
          </span>
        ))}
        {labels.map(lb => (
          <button
            key={lb.id}
            type="button"
            className={`sm-pinTag ${lb.isPrimary ? 'sm-pinTag-primary' : ''} ${lb.isHome ? 'sm-pinTag-home' : ''}`}
            style={{
              transform: `translate3d(${lb.x}px, ${lb.y}px, 0) translate(-50%, -100%)`,
              opacity: lb.opacity,
            }}
            onClick={() => onSelectStop(lb.chapterIdx, lb.stopIdx)}
          >
            {lb.isHome && (
              <span className="sm-pinHomeIcon" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3 3 10.5V21h6.5v-6h5v6H21V10.5L12 3z" />
                </svg>
              </span>
            )}
            <span className="sm-pinTagText">{lb.text}</span>
            {lb.subText && <span className="sm-pinTagSub">{lb.subText}</span>}
          </button>
        ))}
      </div>

      {/* 위성 사진 출처 표시(화면 구석 아주 작게) */}
      <div className="sm-attribution" aria-label="위성 지도 출처">
        Sentinel-2 cloudless 2022 by EOX
      </div>
    </div>
  );
}
