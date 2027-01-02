import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createMaterialPalette, type MaterialPalette } from './materials';
import { buildTourScene, type BuiltTourScene, type InteractiveHandle } from './sceneBuilder';
import { computeSolarState, type SolarFrameState } from './solarPhysics';
import type { FixtureDef, TourProperty } from './types';

export interface HouseTourCanvasProps {
  properties: TourProperty[];
  activePropertyId: string;
  sunHour: number;
  heatOverlay: boolean;
  curtainsClosed: boolean;
  sunPanelOpen: boolean;
  showMinimap: boolean;
  resolveSnapUrl?: (file: string) => string;
  onSolarUpdate: (state: SolarFrameState) => void;
  onRoomChange: (roomName: string) => void;
  onInspectFixture: (fixture: FixtureDef) => void;
  onActionToast: (message: string) => void;
  onCurtainsSync?: (closed: boolean) => void;
  onSetSunHour?: (hour: number) => void;
  onSetHeatOverlay?: (on: boolean) => void;
  onSetSunPanelOpen?: (open: boolean) => void;
  onSetMode?: (mode: 'walk' | 'pano' | 'floorplan' | 'dollhouse') => void;
  onPoseSync?: (x: number, z: number) => void;
  onCloseModals?: () => void;
  onWebGLFailed: () => void;
  teleportReq: { seq: number; x: number; z: number; yawDeg: number } | null;
}

export interface HouseTourDebugApi {
  mode?: 'walk' | 'pano' | 'dollhouse' | 'floorplan';
  nodeId?: string;
  bakedGlbLoaded?: boolean;
  fps: number;
  drawCalls: number;
  triangles: number;
  propertyId: string;
  roomName: string;
  pos: { x: number; z: number };
  yawDeg: number;
  pitchDeg: number;
  sunHour: number;
  glareIndex: number;
  heatGainWm2: number;
  heatOverlay: boolean;
  interactives: Array<{ id: string; label: string; kind: string; open: number }>;
  interactById: (id: string) => boolean;
  teleport: (x: number, z: number, yawDeg?: number) => void;
  goToNode?: (nodeId: string) => boolean;
  setMode?: (mode: 'walk' | 'pano' | 'floorplan' | 'dollhouse') => void;
  nudgeMove: (forward: number, strafe: number) => void;
  nudgeLook: (dYawDeg: number, dPitchDeg: number) => void;
  setSunHour: (hour: number) => void;
  closeModals: () => void;
  setHeatOverlay?: (on: boolean) => void;
  setCurtainsClosed?: (closed: boolean) => void;
  setSunPanelOpen?: (open: boolean) => void;
}

declare global {
  interface Window {
    __HOUSE_TOUR__?: HouseTourDebugApi;
  }
}

const EYE_HEIGHT = 1.62; // True adult human eye level (~176cm height)
const WALK_SPEED = 1.65; // Realistic indoor apartment walking pace (m/s)
const LOOK_SENSITIVITY = 0.0042; // rad/px
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** Compact 2D SVG Minimap overlay */
function MiniFloorplan({
  property,
  playerPos,
  yawRad,
  onJump,
}: {
  property: TourProperty;
  playerPos: { x: number; z: number };
  yawRad: number;
  onJump: (x: number, z: number) => void;
}) {
  const { minX, maxX, minZ, maxZ } = useMemo(() => {
    let x1 = Infinity;
    let x2 = -Infinity;
    let z1 = Infinity;
    let z2 = -Infinity;
    for (const r of property.rooms) {
      x1 = Math.min(x1, r.x1, r.x2);
      x2 = Math.max(x2, r.x1, r.x2);
      z1 = Math.min(z1, r.z1, r.z2);
      z2 = Math.max(z2, r.z1, r.z2);
    }
    return { minX: x1 - 0.6, maxX: x2 + 0.6, minZ: z1 - 0.6, maxZ: z2 + 0.6 };
  }, [property]);

  const S = 100;
  const vw = Math.max(4, maxX - minX) * S;
  const vh = Math.max(4, maxZ - minZ) * S;
  // Facing direction vector in Three.js (-sin(yaw), -cos(yaw))
  const fx = -Math.sin(yawRad);
  const fz = -Math.cos(yawRad);
  const coneLen = 1.4;
  const spread = 0.55;
  const lx = (playerPos.x + (fx * Math.cos(spread) - fz * Math.sin(spread)) * coneLen) * S;
  const lz = (playerPos.z + (fx * Math.sin(spread) + fz * Math.cos(spread)) * coneLen) * S;
  const rx = (playerPos.x + (fx * Math.cos(-spread) - fz * Math.sin(-spread)) * coneLen) * S;
  const rz = (playerPos.z + (fx * Math.sin(-spread) + fz * Math.cos(-spread)) * coneLen) * S;

  return (
    <svg
      className="htMinimapSvg"
      viewBox={`${minX * S} ${minZ * S} ${vw} ${vh}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={e => e.stopPropagation()}
      aria-label="실시간 미니 평면도"
    >
      {property.rooms.map(r => {
        const x = Math.min(r.x1, r.x2) * S;
        const y = Math.min(r.z1, r.z2) * S;
        const w = Math.abs(r.x2 - r.x1) * S;
        const h = Math.abs(r.z2 - r.z1) * S;
        const cx = x + w * 0.5;
        const cy = y + h * 0.5;
        return (
          <g key={r.id} onClick={() => onJump(cx / S, cy / S)} style={{ cursor: 'pointer' }}>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              fill={r.isBalcony ? 'rgba(56,189,248,0.22)' : 'rgba(255,255,255,0.14)'}
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="9"
              rx="8"
            />
            <text
              x={cx}
              y={cy + 14}
              textAnchor="middle"
              fill="rgba(255,255,255,0.88)"
              fontSize="42"
              fontWeight="700"
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {r.name.slice(0, 4)}
            </text>
          </g>
        );
      })}
      {/* Player FOV cone */}
      <polygon
        points={`${playerPos.x * S},${playerPos.z * S} ${lx},${lz} ${rx},${rz}`}
        fill="rgba(56, 189, 248, 0.36)"
      />
      {/* Player dot */}
      <circle cx={playerPos.x * S} cy={playerPos.z * S} r="28" fill="#38bdf8" stroke="#ffffff" strokeWidth="10" />
    </svg>
  );
}

export default function HouseTourCanvas({
  properties,
  activePropertyId,
  sunHour,
  heatOverlay,
  curtainsClosed,
  sunPanelOpen,
  showMinimap,
  resolveSnapUrl,
  onSolarUpdate,
  onRoomChange,
  onInspectFixture,
  onActionToast,
  onCurtainsSync,
  onSetSunHour,
  onSetHeatOverlay,
  onSetSunPanelOpen,
  onSetMode,
  onPoseSync,
  onCloseModals,
  onWebGLFailed,
  teleportReq,
}: HouseTourCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const dpadRef = useRef<HTMLDivElement>(null);

  const [glareAlpha, setGlareAlpha] = useState(0);
  const [minimapPose, setMinimapPose] = useState({ x: 0, z: 0, yaw: 0 });
  const [dpadThumb, setDpadThumb] = useState({ x: 0, y: 0, active: false });
  const [hoveredTarget, setHoveredTarget] = useState<{ id: string; label: string } | null>(null);

  // Latest props in refs for zero-GC 60-120fps render loop
  const propsRef = useRef({
    sunHour,
    heatOverlay,
    curtainsClosed,
    resolveSnapUrl,
    onSolarUpdate,
    onRoomChange,
    onInspectFixture,
    onActionToast,
    onCurtainsSync,
    onSetSunHour,
    onSetHeatOverlay,
    onSetSunPanelOpen,
    onSetMode,
    onPoseSync,
    onCloseModals,
    onWebGLFailed,
  });
  propsRef.current = {
    sunHour,
    heatOverlay,
    curtainsClosed,
    resolveSnapUrl,
    onSolarUpdate,
    onRoomChange,
    onInspectFixture,
    onActionToast,
    onCurtainsSync,
    onSetSunHour,
    onSetHeatOverlay,
    onSetSunPanelOpen,
    onSetMode,
    onPoseSync,
    onCloseModals,
    onWebGLFailed,
  };

  // Independent multi-touch input state
  const dpadPointerId = useRef<number | null>(null);
  const lookPointerId = useRef<number | null>(null);
  const lookStart = useRef({ x: 0, y: 0, lastX: 0, lastY: 0, time: 0, moved: 0 });
  const moveInput = useRef({ x: 0, y: 0 }); // x=strafe (-1..1), y=forward (-1..1)
  const keysPressed = useRef(new Set<string>());

  // Three.js engine state kept completely outside React state
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    threeScene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    sunLight: THREE.DirectionalLight;
    hemiLight: THREE.HemisphereLight;
    ambientLight: THREE.AmbientLight;
    envRT: THREE.WebGLRenderTarget;
    shadowHalfSpan: number;
    mats: MaterialPalette;
    sceneCache: Map<string, BuiltTourScene>;
    glbLoader: GLTFLoader;
    lmTexLoader: THREE.TextureLoader;
    glbCache: Map<
      string,
      {
        status: 'loading' | 'ready' | 'missing';
        group?: THREE.Group;
        lmTex?: THREE.Texture;
        lightMappedMats?: THREE.MeshStandardMaterial[];
      }
    >;
    activeBuilt: BuiltTourScene | null;
    playerPos: THREE.Vector3;
    vel: THREE.Vector2;
    walkPhase: number;
    bobAmp: number;
    yaw: number;
    pitch: number;
    focusGoal: { yaw: number; pitch: number; ttl: number } | null;
    lastRoom: string;
    lastHoverId: string | null;
    lastSolarHash: string;
    lastSolarState: SolarFrameState | null;
    raycaster: THREE.Raycaster;
    fpsFrames: number;
    fpsLastMs: number;
    currentFps: number;
  } | null>(null);

  const activeProperty = useMemo(
    () => properties.find(p => p.id === activePropertyId) ?? properties[0] ?? null,
    [properties, activePropertyId],
  );

  // Trigger an interactive fixture (open/close animation + optional inspection popup)
  const triggerInteractive = useCallback((handle: InteractiveHandle) => {
    const f = handle.def;
    let toggledMsg = '';

    if (f.interaction !== 'none' && f.interaction !== 'inspect') {
      handle.targetOpen = handle.targetOpen > 0.5 ? 0 : 1;
      const opening = handle.targetOpen > 0.5;
      if (f.sunBlocker) {
        toggledMsg = opening ? `${f.label} 열림 · 채광 유입 증가` : `${f.label} 닫힘 · 직사광·열기 차광`;
      } else {
        toggledMsg = `${f.label} ${opening ? '열림' : '닫힘'}`;
      }
      propsRef.current.onActionToast(toggledMsg);
    }

    // If this fixture is a key inspection item (oven, bathtub, toilet/bidet, sink, fridge, washer, etc.),
    // smoothly orient camera slightly toward it AND open the rich inspection photo overlay!
    if (f.inspect) {
      const eng = engineRef.current;
      if (eng) {
        const dx = handle.focusWorld.x - eng.playerPos.x;
        const dz = handle.focusWorld.z - eng.playerPos.z;
        const dy = handle.focusWorld.y - EYE_HEIGHT;
        const horiz = Math.max(0.2, Math.hypot(dx, dz));
        const goalYaw = Math.atan2(-dx, -dz);
        const goalPitch = Math.max(-0.9, Math.min(0.85, Math.atan2(dy, horiz)));
        eng.focusGoal = { yaw: goalYaw, pitch: goalPitch, ttl: 0.45 };
      }
      propsRef.current.onInspectFixture(f);
    }
  }, []);

  // Initialize persistent WebGL2 Renderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.85));
    renderer.setSize(container.clientWidth || 360, container.clientHeight || 640);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.96;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const threeScene = new THREE.Scene();
    threeScene.background = new THREE.Color(0xc8dff4);

    // Balanced ArchViz PMREM IBL (glossy marble/chrome reflections without washing out white walls & sofas)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    threeScene.environment = envRT.texture;
    threeScene.environmentIntensity = 0.54;
    roomEnv.dispose();
    pmrem.dispose();

    const aspect = (container.clientWidth || 360) / Math.max(1, container.clientHeight || 640);
    const camera = new THREE.PerspectiveCamera(aspect < 0.72 ? 68 : 60, aspect, 0.08, 95);
    camera.rotation.order = 'YXZ';

    // Soft sky + warm wood/marble floor bounce hemisphere light
    const hemiLight = new THREE.HemisphereLight(0xe4f1ff, 0xa98e70, 0.62);
    threeScene.add(hemiLight);

    const ambientLight = new THREE.AmbientLight(0xfff6ea, 0.16);
    threeScene.add(ambientLight);

    // Crisp 2048x2048 Directional Sun Shadow Light (frustum tightened dynamically per property bounds)
    const sunLight = new THREE.DirectionalLight(0xfff3de, 2.35);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 1.5;
    sunLight.shadow.camera.far = 36;
    sunLight.shadow.camera.left = -10;
    sunLight.shadow.camera.right = 10;
    sunLight.shadow.camera.top = 10;
    sunLight.shadow.camera.bottom = -10;
    sunLight.shadow.normalBias = 0.025;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.radius = 2.0;
    threeScene.add(sunLight);
    threeScene.add(sunLight.target);

    const mats = createMaterialPalette();
    const glbLoader = new GLTFLoader();
    glbLoader.setCrossOrigin('same-origin');
    const lmTexLoader = new THREE.TextureLoader();
    lmTexLoader.setCrossOrigin('same-origin');

    const eng = {
      renderer,
      threeScene,
      camera,
      sunLight,
      hemiLight,
      ambientLight,
      envRT,
      shadowHalfSpan: 10,
      mats,
      sceneCache: new Map<string, BuiltTourScene>(),
      glbLoader,
      lmTexLoader,
      glbCache: new Map<
        string,
        {
          status: 'loading' | 'ready' | 'missing';
          group?: THREE.Group;
          lmTex?: THREE.Texture;
          lightMappedMats?: THREE.MeshStandardMaterial[];
        }
      >(),
      activeBuilt: null as BuiltTourScene | null,
      playerPos: new THREE.Vector3(0, EYE_HEIGHT, 0),
      vel: new THREE.Vector2(0, 0),
      walkPhase: 0,
      bobAmp: 0,
      yaw: 0,
      pitch: 0,
      focusGoal: null as { yaw: number; pitch: number; ttl: number } | null,
      lastRoom: '',
      lastHoverId: null as string | null,
      lastSolarHash: '',
      lastSolarState: null as SolarFrameState | null,
      raycaster: new THREE.Raycaster(),
      fpsFrames: 0,
      fpsLastMs: performance.now(),
      currentFps: 60,
    };
    engineRef.current = eng;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      propsRef.current.onWebGLFailed();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 10 || h < 10) return;
      camera.aspect = w / h;
      camera.fov = camera.aspect < 0.72 ? 68 : 60;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    ro.observe(container);

    // Keyboard WASD/Arrows support for desktop/tablet keyboard
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      keysPressed.current.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysPressed.current.delete(e.code);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    let rafId = 0;
    let lastTime = performance.now();
    let hudTick = 0;
    const camForward = new THREE.Vector3();
    const centerNdc = new THREE.Vector2(0, 0);
    const sunPosScratch = new THREE.Vector3();

    const applyInteractiveTransform = (ih: InteractiveHandle) => {
      const t = ih.currentOpen;
      const f = ih.def;
      const amt = f.openAmount ?? 1.45;
      switch (f.interaction) {
        case 'hinge_y':
          ih.animPart.rotation.y = -t * amt;
          break;
        case 'hinge_y_double':
          ih.animPart.rotation.y = -t * amt;
          if (ih.animPart2) ih.animPart2.rotation.y = t * amt;
          break;
        case 'hinge_x_down':
          ih.animPart.rotation.x = t * (amt || 1.35);
          break;
        case 'slide_x':
          ih.animPart.position.x = -f.w * 0.24 + t * (amt || f.w * 0.44);
          break;
        case 'slide_z':
          ih.animPart.position.z = t * (amt || 0.36);
          break;
        case 'curtain_slide':
          // Compress pleated drapery outward toward window sides as it opens (t=1 -> open, t=0 -> closed)
          ih.animPart.scale.x = 1 - t * 0.72;
          if (ih.animPart2) ih.animPart2.scale.x = 1 - t * 0.72;
          break;
        case 'blinds_lift':
          ih.animPart.scale.y = Math.max(0.12, 1 - t * 0.86);
          break;
        case 'fold_bench':
          ih.animPart.rotation.x = t * 1.52;
          break;
        case 'lid_lift':
          ih.animPart.rotation.x = -t * 1.45;
          break;
      }
    };

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const built = eng.activeBuilt;
      if (!built) return;

      // 1. Combine Virtual D-Pad + Keyboard input
      let inX = moveInput.current.x;
      let inY = moveInput.current.y;
      const ks = keysPressed.current;
      if (ks.has('KeyW') || ks.has('ArrowUp')) inY += 1;
      if (ks.has('KeyS') || ks.has('ArrowDown')) inY -= 1;
      if (ks.has('KeyD') || ks.has('ArrowRight')) inX += 1;
      if (ks.has('KeyA') || ks.has('ArrowLeft')) inX -= 1;
      if (ks.has('KeyQ')) eng.yaw += 1.7 * dt;
      if (ks.has('KeyE')) eng.yaw -= 1.7 * dt;

      const mag = Math.hypot(inX, inY);
      if (mag > 1) {
        inX /= mag;
        inY /= mag;
      }

      // Smooth acceleration & crisp deceleration
      const accel = 1 - Math.exp(-14 * dt);
      eng.vel.x += (inX * WALK_SPEED - eng.vel.x) * accel;
      eng.vel.y += (inY * WALK_SPEED - eng.vel.y) * accel;

      const speed = eng.vel.length();
      if (speed > 0.02) {
        const sinY = Math.sin(eng.yaw);
        const cosY = Math.cos(eng.yaw);
        // Forward is (-sinY, -cosY), Right is (cosY, -sinY)
        const stepX = (-sinY * eng.vel.y + cosY * eng.vel.x) * dt;
        const stepZ = (-cosY * eng.vel.y - sinY * eng.vel.x) * dt;
        const resolved = built.collision.resolve(eng.playerPos.x + stepX, eng.playerPos.z + stepZ, 0.25);
        eng.playerPos.x = resolved.x;
        eng.playerPos.z = resolved.z;

        // Subtle natural walking stride head-bob (conveys true 1:1 human scale & walking pace)
        eng.walkPhase += speed * 5.2 * dt;
        const targetBob = Math.min(1, speed / WALK_SPEED);
        eng.bobAmp += (targetBob - eng.bobAmp) * (1 - Math.exp(-10 * dt));

        const room = built.collision.roomAt(resolved.x, resolved.z);
        if (room !== eng.lastRoom) {
          eng.lastRoom = room;
          propsRef.current.onRoomChange(room);
        }
      } else {
        eng.bobAmp *= Math.exp(-10 * dt);
      }

      // Optional gentle camera focus glide on fixture inspect
      if (eng.focusGoal) {
        eng.focusGoal.ttl -= dt;
        const k = 1 - Math.exp(-10 * dt);
        let dYaw = eng.focusGoal.yaw - eng.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        eng.yaw += dYaw * k;
        eng.pitch += (eng.focusGoal.pitch - eng.pitch) * k;
        if (eng.focusGoal.ttl <= 0) eng.focusGoal = null;
      }

      const headBobY = Math.sin(eng.walkPhase) * 0.016 * eng.bobAmp;
      camera.position.set(eng.playerPos.x, eng.playerPos.y + headBobY, eng.playerPos.z);
      camera.rotation.y = eng.yaw;
      camera.rotation.x = eng.pitch;

      // 2. Smoothly animate all hinged/sliding doors, ovens, drawers, curtains & blinds
      let shadingSum = 0;
      let shadingCount = 0;
      const pulse = 0.88 + Math.sin(now * 0.0045) * 0.16;
      for (let i = 0; i < built.interactives.length; i++) {
        const ih = built.interactives[i];
        const diff = ih.targetOpen - ih.currentOpen;
        if (Math.abs(diff) > 0.001) {
          ih.currentOpen += diff * (1 - Math.exp(-10 * dt));
          applyInteractiveTransform(ih);
        }
        if (ih.def.sunBlocker) {
          shadingCount++;
          // targetOpen=1 means curtain/blinds OPEN (0 shading), 0 means CLOSED (1 shading)
          shadingSum += 1 - ih.currentOpen;
        }
        if (ih.beacon) {
          ih.beacon.scale.setScalar(pulse);
          ih.beacon.lookAt(camera.position);
        }
      }

      // 3. Dynamic Solar Path Physics & Thermal/Glare Visuals
      const shadingFactor = shadingCount > 0 ? shadingSum / shadingCount : (propsRef.current.curtainsClosed ? 1 : 0);
      const solarHash = `${built.property.id}:${propsRef.current.sunHour.toFixed(2)}:${shadingFactor.toFixed(2)}:${propsRef.current.heatOverlay}`;
      if (solarHash !== eng.lastSolarHash) {
        eng.lastSolarHash = solarHash;
        const s = computeSolarState(propsRef.current.sunHour, built.property.solar, shadingFactor);
        eng.lastSolarState = s;
        propsRef.current.onSolarUpdate(s);

        // Position directional sun light tightly around apartment bounds for crisp shadows
        const sunDist = eng.shadowHalfSpan + 9;
        sunPosScratch.copy(built.center).addScaledVector(s.sunDir, sunDist);
        sunLight.position.copy(sunPosScratch);
        sunLight.target.position.copy(built.center);
        sunLight.target.updateMatrixWorld();
        sunLight.color.copy(s.sunColor);
        sunLight.intensity = s.sunIntensity * (1 - shadingFactor * 0.4);

        const dayFactor = THREE.MathUtils.smoothstep(s.altitudeDeg, 0, 22);
        threeScene.background = s.skyColor;
        hemiLight.color.copy(s.skyColor);
        hemiLight.groundColor.setHex(dayFactor > 0.35 ? 0xb4997a : 0x614d3a);
        hemiLight.intensity = s.ambientIntensity * (1 - shadingFactor * 0.18);
        ambientLight.intensity = 0.13 + s.ambientIntensity * 0.13;

        // Balanced ArchViz IBL (0.48-0.58 day) & ACES Filmic exposure (0.94-1.00 day, 0.86 dusk)
        threeScene.environmentIntensity = (0.42 + dayFactor * 0.16) * (1 - shadingFactor * 0.22);
        renderer.toneMappingExposure = 0.86 + dayFactor * 0.14;

        // Smoothly modulate Cycles-baked UV1 GI lightMapIntensity with Sun-Path daylight & curtains (0.75..1.55)
        const glbEntry = eng.glbCache.get(built.property.id);
        if (glbEntry?.status === 'ready' && glbEntry.lightMappedMats) {
          const lmIntensity = (0.75 + dayFactor * 0.8) * (1 - shadingFactor * 0.22);
          for (let i = 0; i < glbEntry.lightMappedMats.length; i++) {
            glbEntry.lightMappedMats[i].lightMapIntensity = lmIntensity;
          }
        }

        // Interior warm ceiling lamps provide deep sculptural warmth
        const duskBoost = s.altitudeDeg < 15 ? 1.4 : 0.56 + shadingFactor * 0.36;
        for (const pl of built.interiorLights) pl.intensity = duskBoost;

        // Volumetric floor sunbeams scaled by penetration depth & glare
        const beamOpacity = Math.min(0.46, s.facadeIncidence * (0.14 + (s.glareIndex / 100) * 0.34) * (1 - shadingFactor * 0.72));
        for (let i = 0; i < built.sunbeamMats.length; i++) {
          const bm = built.sunbeamMats[i];
          bm.color.copy(s.sunColor);
          bm.opacity = s.altitudeDeg > 2 ? beamOpacity : 0;
        }
        for (const child of built.sunbeamGroup.children) {
          const anchor = child.userData.anchorPos as THREE.Vector3 | undefined;
          const normal = child.userData.inwardNormal as THREE.Vector3 | undefined;
          if (anchor && normal) {
            const pen = Math.max(0.4, s.penetrationMeters);
            child.scale.y = pen / 3.6;
            child.position.set(anchor.x + normal.x * (pen * 0.5), 0.015, anchor.z + normal.z * (pen * 0.5));
          }
        }

        // Glazing specular glare sheen boost
        const glareBoost = (s.glareIndex / 100) * 0.35;
        for (const gm of built.glazingMats) {
          gm.opacity = 0.22 + glareBoost;
        }

        // Toggleable Solar Heat Gain Thermal Overlay
        built.heatOverlayMesh.visible = propsRef.current.heatOverlay;
        built.heatOverlayMat.uniforms.uHeatNorm.value = Math.min(1, s.heatGainWm2 / 620);
        built.heatOverlayMat.uniforms.uPenetration.value = Math.max(1.0, s.penetrationMeters);
      }

      // Compute directional glare bloom intensity when camera looks toward sun-blasted glazing
      if (eng.lastSolarState && eng.lastSolarState.glareIndex > 28) {
        camForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const sunAlign = Math.max(0, camForward.dot(eng.lastSolarState.sunDir));
        const gAlpha = Math.min(0.68, Math.pow(sunAlign, 1.6) * (eng.lastSolarState.glareIndex / 100) * 0.78);
        setGlareAlpha(prev => (Math.abs(prev - gAlpha) > 0.02 ? gAlpha : prev));
      } else {
        setGlareAlpha(prev => (prev > 0.01 ? 0 : prev));
      }

      renderer.render(threeScene, camera);

      // Update FPS (QA hook only), minimap & center reticle hover raycast at calm 10Hz cadence
      eng.fpsFrames++;
      hudTick += dt;
      if (now - eng.fpsLastMs >= 650) {
        const fps = Math.round((eng.fpsFrames * 1000) / (now - eng.fpsLastMs));
        eng.currentFps = fps;
        eng.fpsFrames = 0;
        eng.fpsLastMs = now;
      }
      if (hudTick >= 0.1) {
        hudTick = 0;
        setMinimapPose({ x: eng.playerPos.x, z: eng.playerPos.z, yaw: eng.yaw });
        propsRef.current.onPoseSync?.(eng.playerPos.x, eng.playerPos.z);

        // Center reticle interactive probe (up to 4.5m)
        eng.raycaster.setFromCamera(centerNdc, eng.camera);
        eng.raycaster.far = 4.5;
        const centerHits = eng.raycaster.intersectObjects(built.raycastTargets, true);
        let nextHover: { id: string; label: string } | null = null;
        if (centerHits.length > 0 && centerHits[0].distance <= 4.5) {
          let obj: THREE.Object3D | null = centerHits[0].object;
          while (obj) {
            if (typeof obj.userData?.fixtureId === 'string') {
              const fid = obj.userData.fixtureId;
              const handle = built.interactives.find(ih => ih.def.id === fid);
              if (handle) {
                nextHover = { id: handle.def.id, label: handle.def.label };
              }
              break;
            }
            obj = obj.parent;
          }
        }
        eng.raycaster.far = Infinity;
        if ((nextHover?.id ?? null) !== eng.lastHoverId) {
          eng.lastHoverId = nextHover?.id ?? null;
          setHoveredTarget(nextHover);
        }
      }

      // Update debug/verification hook
      window.__HOUSE_TOUR__ = {
        mode: 'walk',
        nodeId: '',
        bakedGlbLoaded: eng.glbCache.get(built.property.id)?.status === 'ready',
        fps: eng.currentFps,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        propertyId: built.property.id,
        roomName: eng.lastRoom,
        pos: { x: Math.round(eng.playerPos.x * 100) / 100, z: Math.round(eng.playerPos.z * 100) / 100 },
        yawDeg: Math.round(eng.yaw * RAD),
        pitchDeg: Math.round(eng.pitch * RAD),
        sunHour: propsRef.current.sunHour,
        glareIndex: eng.lastSolarState?.glareIndex ?? 0,
        heatGainWm2: eng.lastSolarState?.heatGainWm2 ?? 0,
        heatOverlay: propsRef.current.heatOverlay,
        interactives: built.interactives.map(ih => ({
          id: ih.def.id,
          label: ih.def.label,
          kind: ih.def.kind,
          open: Math.round(ih.targetOpen * 100) / 100,
        })),
        interactById: (id: string) => {
          const hit = built.interactives.find(ih => ih.def.id === id);
          if (!hit) return false;
          triggerInteractive(hit);
          return true;
        },
        teleport: (x: number, z: number, yawDeg?: number) => {
          const res = built.collision.resolve(x, z, 0.25);
          eng.playerPos.set(res.x, EYE_HEIGHT, res.z);
          if (typeof yawDeg === 'number') eng.yaw = yawDeg * DEG;
          eng.pitch = -0.06;
          eng.lastRoom = built.collision.roomAt(res.x, res.z);
          propsRef.current.onRoomChange(eng.lastRoom);
        },
        setMode: (mode: 'walk' | 'pano' | 'floorplan' | 'dollhouse') => {
          propsRef.current.onSetMode?.(mode);
        },
        nudgeMove: (forward: number, strafe: number) => {
          const sinY = Math.sin(eng.yaw);
          const cosY = Math.cos(eng.yaw);
          const nx = eng.playerPos.x - sinY * forward + cosY * strafe;
          const nz = eng.playerPos.z - cosY * forward - sinY * strafe;
          const res = built.collision.resolve(nx, nz, 0.25);
          eng.playerPos.set(res.x, EYE_HEIGHT, res.z);
          eng.lastRoom = built.collision.roomAt(res.x, res.z);
          propsRef.current.onRoomChange(eng.lastRoom);
        },
        nudgeLook: (dYawDeg: number, dPitchDeg: number) => {
          eng.yaw += dYawDeg * DEG;
          eng.pitch = Math.max(-1.25, Math.min(1.25, eng.pitch + dPitchDeg * DEG));
        },
        setSunHour: (hour: number) => {
          propsRef.current.onSetSunHour?.(Math.max(7, Math.min(19.5, hour)));
        },
        closeModals: () => {
          propsRef.current.onCloseModals?.();
        },
        setHeatOverlay: (on: boolean) => {
          propsRef.current.onSetHeatOverlay?.(Boolean(on));
        },
        setCurtainsClosed: (closed: boolean) => {
          propsRef.current.onCurtainsSync?.(Boolean(closed));
        },
        setSunPanelOpen: (open: boolean) => {
          propsRef.current.onSetSunPanelOpen?.(Boolean(open));
        },
      };
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      for (const s of eng.sceneCache.values()) s.dispose();
      for (const entry of eng.glbCache.values()) {
        entry.lmTex?.dispose();
        entry.group?.traverse(obj => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) {
            const arr = Array.isArray(m.material) ? m.material : [m.material];
            for (const mat of arr) {
              const std = mat as THREE.MeshStandardMaterial;
              std.map?.dispose();
              std.roughnessMap?.dispose();
              std.metalnessMap?.dispose();
              std.normalMap?.dispose();
              std.bumpMap?.dispose();
              mat.dispose();
            }
          }
        });
      }
      eng.glbCache.clear();
      threeScene.environment = null;
      envRT.dispose();
      mats.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
      delete window.__HOUSE_TOUR__;
    };
  }, [triggerInteractive]);

  // Instant Zero-Latency Property Switcher (caches all 5 built scenes in GPU memory!)
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !activeProperty) return;

    if (eng.activeBuilt) {
      eng.threeScene.remove(eng.activeBuilt.root);
    }

    let built = eng.sceneCache.get(activeProperty.id);
    if (!built) {
      built = buildTourScene(activeProperty, eng.mats, propsRef.current.resolveSnapUrl);
      // Set initial curtains open (1) by default so natural light is visible right away
      for (const ih of built.interactives) {
        if (ih.def.sunBlocker) {
          ih.targetOpen = propsRef.current.curtainsClosed ? 0 : 1;
          ih.currentOpen = ih.targetOpen;
          if (ih.def.interaction === 'curtain_slide') {
            ih.animPart.scale.x = 1 - ih.currentOpen * 0.72;
            if (ih.animPart2) ih.animPart2.scale.x = 1 - ih.currentOpen * 0.72;
          } else if (ih.def.interaction === 'blinds_lift') {
            ih.animPart.scale.y = Math.max(0.12, 1 - ih.currentOpen * 0.86);
          }
        }
      }
      eng.sceneCache.set(activeProperty.id, built);
    }

    eng.threeScene.add(built.root);
    eng.activeBuilt = built;

    // Load Cycles-baked GLB + UV1 GI Lightmap (cached per property, graceful fallback to staticVisualGroup)
    const propId = activeProperty.id;
    const existingGlb = eng.glbCache.get(propId);
    if (existingGlb?.status === 'ready' && existingGlb.group) {
      if (existingGlb.group.parent !== built.root) {
        built.root.add(existingGlb.group);
      }
      built.staticVisualGroup.visible = false;
    } else {
      built.staticVisualGroup.visible = true;
      const snapResolver = propsRef.current.resolveSnapUrl;
      if (!existingGlb && snapResolver) {
        eng.glbCache.set(propId, { status: 'loading' });
        const glbUrl = snapResolver(`${propId}_baked.glb`);
        const lmUrl = snapResolver(`${propId}_lm.webp`);

        Promise.allSettled([eng.glbLoader.loadAsync(glbUrl), eng.lmTexLoader.loadAsync(lmUrl)]).then(
          ([gltfRes, lmRes]) => {
            const curEng = engineRef.current;
            if (!curEng) {
              if (lmRes.status === 'fulfilled') lmRes.value.dispose();
              return;
            }
            if (gltfRes.status !== 'fulfilled') {
              if (lmRes.status === 'fulfilled') lmRes.value.dispose();
              curEng.glbCache.set(propId, { status: 'missing' });
              return;
            }

            const glbGroup = gltfRes.value.scene;
            glbGroup.name = `${propId}_cycles_glb`;
            let lmTex: THREE.Texture | undefined;
            if (lmRes.status === 'fulfilled') {
              lmTex = lmRes.value;
              lmTex.flipY = false;
              lmTex.colorSpace = THREE.SRGBColorSpace;
              lmTex.channel = 1;
              lmTex.minFilter = THREE.LinearFilter;
              lmTex.magFilter = THREE.LinearFilter;
              lmTex.generateMipmaps = false;
              lmTex.needsUpdate = true;
            }

            const lightMappedMats: THREE.MeshStandardMaterial[] = [];
            const styledMats = new Set<THREE.Material>();
            const lightMappedSet = new Set<THREE.Material>();

            glbGroup.traverse(obj => {
              const mesh = obj as THREE.Mesh;
              if (!mesh.isMesh) return;
              mesh.castShadow = false;
              mesh.receiveShadow = true;
              const hasUv1 = Boolean(mesh.geometry?.attributes?.uv1);
              const matsList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const mat of matsList) {
                if (!mat || !(mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
                const std = mat as THREE.MeshStandardMaterial;
                if (!styledMats.has(std)) {
                  styledMats.add(std);
                  std.envMapIntensity = Math.min(std.envMapIntensity ?? 0.6, 0.55);
                  std.needsUpdate = true;
                }
                if (lmTex && hasUv1 && !lightMappedSet.has(std)) {
                  lightMappedSet.add(std);
                  std.lightMap = lmTex;
                  std.lightMapIntensity = 1.45;
                  std.needsUpdate = true;
                  lightMappedMats.push(std);
                }
              }
            });

            curEng.glbCache.set(propId, {
              status: 'ready',
              group: glbGroup,
              lmTex,
              lightMappedMats,
            });

            const cachedBuilt = curEng.sceneCache.get(propId);
            if (cachedBuilt) {
              cachedBuilt.root.add(glbGroup);
              cachedBuilt.staticVisualGroup.visible = false;
              if (curEng.activeBuilt === cachedBuilt) {
                curEng.lastSolarHash = '';
                curEng.renderer.compile(curEng.threeScene, curEng.camera);
              }
            }
          },
        );
      }
    }

    // Tighten DirectionalLight shadow frustum closely around apartment bounds for razor-sharp shadows
    const spanX = Math.max(4, built.bounds.maxX - built.bounds.minX);
    const spanZ = Math.max(4, built.bounds.maxZ - built.bounds.minZ);
    const halfSpan = Math.max(spanX, spanZ) * 0.54 + 1.2;
    eng.shadowHalfSpan = halfSpan;
    eng.sunLight.shadow.camera.left = -halfSpan;
    eng.sunLight.shadow.camera.right = halfSpan;
    eng.sunLight.shadow.camera.top = halfSpan;
    eng.sunLight.shadow.camera.bottom = -halfSpan;
    eng.sunLight.shadow.camera.near = 1.5;
    eng.sunLight.shadow.camera.far = halfSpan * 3.2 + 16;
    eng.sunLight.shadow.camera.updateProjectionMatrix();

    // Pre-warm shaders once on first visit to prevent first-frame hitch
    eng.renderer.compile(eng.threeScene, eng.camera);

    const sp = activeProperty.spawn;
    const resolved = built.collision.resolve(sp.x, sp.z, 0.25);
    eng.playerPos.set(resolved.x, EYE_HEIGHT, resolved.z);
    eng.vel.set(0, 0);
    eng.yaw = sp.yawDeg * DEG;
    eng.pitch = -0.05;
    eng.focusGoal = null;
    eng.lastHoverId = null;
    setHoveredTarget(null);
    eng.lastSolarHash = '';

    const room = built.collision.roomAt(resolved.x, resolved.z);
    eng.lastRoom = room;
    propsRef.current.onRoomChange(room);
    setMinimapPose({ x: resolved.x, z: resolved.z, yaw: eng.yaw });
  }, [activeProperty]);

  // Sync master curtain/blinds open/close toggle across active scene
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng?.activeBuilt) return;
    for (const ih of eng.activeBuilt.interactives) {
      if (ih.def.sunBlocker) {
        ih.targetOpen = curtainsClosed ? 0 : 1;
      }
    }
    eng.lastSolarHash = '';
  }, [curtainsClosed]);

  // Handle room teleport requests from HUD pills
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng?.activeBuilt || !teleportReq) return;
    const res = eng.activeBuilt.collision.resolve(teleportReq.x, teleportReq.z, 0.25);
    eng.playerPos.set(res.x, EYE_HEIGHT, res.z);
    eng.vel.set(0, 0);
    eng.yaw = teleportReq.yawDeg * DEG;
    eng.pitch = -0.06;
    eng.focusGoal = null;
    const room = eng.activeBuilt.collision.roomAt(res.x, res.z);
    eng.lastRoom = room;
    propsRef.current.onRoomChange(room);
    setMinimapPose({ x: res.x, z: res.z, yaw: eng.yaw });
  }, [teleportReq]);

  // ── Multi-Touch Free-Look + Short-Tap Raycast Handlers ───────────────────────
  const onViewportPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadRef.current?.contains(e.target as Node)) return;
    if (lookPointerId.current !== null) return;
    lookPointerId.current = e.pointerId;
    lookStart.current = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      time: performance.now(),
      moved: 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { /* ignore */ }
  }, []);

  const onViewportPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    const eng = engineRef.current;
    if (!eng) return;
    const dx = e.clientX - lookStart.current.lastX;
    const dy = e.clientY - lookStart.current.lastY;
    lookStart.current.lastX = e.clientX;
    lookStart.current.lastY = e.clientY;
    lookStart.current.moved += Math.hypot(dx, dy);

    eng.focusGoal = null;
    eng.yaw -= dx * LOOK_SENSITIVITY;
    eng.pitch = Math.max(-1.28, Math.min(1.28, eng.pitch - dy * LOOK_SENSITIVITY));
  }, []);

  const onViewportPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerId !== lookPointerId.current) return;
      lookPointerId.current = null;
      const elapsed = performance.now() - lookStart.current.time;
      const moved = lookStart.current.moved;

      // Crisp Short-Tap Raycasting (Touch-to-Open & Inspect!)
      if (elapsed < 300 && moved < 14) {
        const eng = engineRef.current;
        const container = mountRef.current;
        if (!eng?.activeBuilt || !container) return;
        const rect = container.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        eng.raycaster.far = Infinity;
        eng.raycaster.setFromCamera(ndc, eng.camera);
        const hits = eng.raycaster.intersectObjects(eng.activeBuilt.raycastTargets, true);
        if (hits.length > 0 && hits[0].distance <= 9.5) {
          let obj: THREE.Object3D | null = hits[0].object;
          let fid: string | undefined;
          while (obj) {
            if (typeof obj.userData?.fixtureId === 'string') {
              fid = obj.userData.fixtureId;
              break;
            }
            obj = obj.parent;
          }
          if (fid) {
            const handle = eng.activeBuilt.interactives.find(ih => ih.def.id === fid);
            if (handle) triggerInteractive(handle);
          }
        }
      }
    },
    [triggerInteractive],
  );

  // ── Independent Virtual 8-Way D-Pad / Analog Pad Handlers ────────────────────
  const updateDpadFromPointer = useCallback((clientX: number, clientY: number) => {
    const pad = dpadRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxR = rect.width * 0.38;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxR, dist);
    const nx = dist > 4 ? (dx / dist) * (clamped / maxR) : 0;
    const ny = dist > 4 ? -(dy / dist) * (clamped / maxR) : 0; // screen up = forward (+Y)
    moveInput.current = { x: nx, y: ny };
    setDpadThumb({ x: nx * maxR * 0.72, y: -ny * maxR * 0.72, active: true });
  }, []);

  const onDpadDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (dpadPointerId.current !== null) return;
      dpadPointerId.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch { /* ignore */ }
      updateDpadFromPointer(e.clientX, e.clientY);
    },
    [updateDpadFromPointer],
  );

  const onDpadMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerId !== dpadPointerId.current) return;
      e.stopPropagation();
      updateDpadFromPointer(e.clientX, e.clientY);
    },
    [updateDpadFromPointer],
  );

  const onDpadUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== dpadPointerId.current) return;
    e.stopPropagation();
    dpadPointerId.current = null;
    moveInput.current = { x: 0, y: 0 };
    setDpadThumb({ x: 0, y: 0, active: false });
  }, []);

  const handleMinimapJump = useCallback((x: number, z: number) => {
    const eng = engineRef.current;
    if (!eng?.activeBuilt) return;
    const res = eng.activeBuilt.collision.resolve(x, z, 0.25);
    eng.playerPos.set(res.x, EYE_HEIGHT, res.z);
    const room = eng.activeBuilt.collision.roomAt(res.x, res.z);
    eng.lastRoom = room;
    propsRef.current.onRoomChange(room);
    setMinimapPose({ x: res.x, z: res.z, yaw: eng.yaw });
  }, []);

  const handleTriggerHovered = useCallback(() => {
    const eng = engineRef.current;
    if (!eng?.activeBuilt || !hoveredTarget) return;
    const handle = eng.activeBuilt.interactives.find(ih => ih.def.id === hoveredTarget.id);
    if (handle) triggerInteractive(handle);
  }, [hoveredTarget, triggerInteractive]);

  return (
    <div
      className="htViewportWrap"
      data-no-tab-swipe
      onPointerDown={onViewportPointerDown}
      onPointerMove={onViewportPointerMove}
      onPointerUp={onViewportPointerUp}
      onPointerCancel={onViewportPointerUp}
    >
      <div ref={mountRef} className="htCanvasMount" />

      {/* Physical Specular Glare / Bloom Vignette when facing sun-blasted glazing */}
      {glareAlpha > 0.02 && (
        <div
          className="htGlareBloom"
          style={{ opacity: glareAlpha }}
          aria-hidden="true"
        />
      )}

      {/* Minimal Center Reticle (clean 1-word label only on direct fixture aim) */}
      <div
        className={`htReticle${hoveredTarget ? ' targeting' : ''}`}
        aria-hidden="true"
      />
      {hoveredTarget && (
        <button
          type="button"
          className="htReticlePrompt"
          onPointerDown={e => e.stopPropagation()}
          onClick={handleTriggerHovered}
        >
          {hoveredTarget.label}
        </button>
      )}

      {/* Interactive 2D Minimap (top-right inside canvas, toggleable via HUD icon) */}
      {activeProperty && showMinimap && (
        <div className="htMinimapCard">
          <MiniFloorplan
            property={activeProperty}
            playerPos={{ x: minimapPose.x, z: minimapPose.z }}
            yawRad={minimapPose.yaw}
            onJump={handleMinimapJump}
          />
          <span className="htMinimapCompass">{activeProperty.solar.facingLabel}</span>
        </div>
      )}

      {/* Minimal Translucent Left-Bottom Virtual D-Pad with crisp directional chevrons */}
      <div
        ref={dpadRef}
        className={`htDpad${dpadThumb.active ? ' active' : ''}${sunPanelOpen ? ' sunOpen' : ''}`}
        onPointerDown={onDpadDown}
        onPointerMove={onDpadMove}
        onPointerUp={onDpadUp}
        onPointerCancel={onDpadUp}
        role="application"
        aria-label="이동 방향키"
      >
        <span className="htDpadArrow up" aria-hidden="true">▲</span>
        <span className="htDpadArrow down" aria-hidden="true">▼</span>
        <span className="htDpadArrow left" aria-hidden="true">◀</span>
        <span className="htDpadArrow right" aria-hidden="true">▶</span>
        <div
          className="htDpadKnob"
          style={{ transform: `translate3d(${dpadThumb.x}px, ${dpadThumb.y}px, 0)` }}
        />
      </div>
    </div>
  );
}
