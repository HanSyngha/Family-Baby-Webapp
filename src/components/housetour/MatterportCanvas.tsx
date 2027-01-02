import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { computeSolarState, type SolarFrameState } from './solarPhysics';
import type { ConditionGrade, PanoHotspot, PanoNode, TourProperty } from './types';
import type { HouseTourDebugApi } from './HouseTourCanvas';

export interface MatterportCanvasProps {
  property: TourProperty;
  activeNodeId: string;
  sunHour: number;
  heatOverlay: boolean;
  curtainsClosed: boolean;
  sunPanelOpen: boolean;
  showMinimap: boolean;
  resolveSnapUrl: (file: string) => string;
  onSelectNode: (nodeId: string) => void;
  onSolarUpdate: (state: SolarFrameState) => void;
  onRoomChange: (roomName: string) => void;
  onInspectHotspot: (hotspot: PanoHotspot) => void;
  onActionToast: (message: string) => void;
  onSetMode: (mode: 'walk' | 'pano' | 'floorplan' | 'dollhouse') => void;
  onSetSunHour: (hour: number) => void;
  onSetHeatOverlay: (on: boolean) => void;
  onSetCurtainsClosed: (closed: boolean) => void;
  onSetSunPanelOpen: (open: boolean) => void;
  onCloseModals: () => void;
  onWebGLFailed: () => void;
}

const DEG = Math.PI / 180;
const LOOK_SENS_DEG = 0.24; // deg/px
const TRANSITION_MS = 400;
const EYE_HEIGHT = 1.56;

function computeBaseFov(aspect: number): number {
  if (aspect >= 1) {
    // Wide Matterport Showcase architectural lens on landscape/desktop
    return 82;
  }
  // On portrait mobile/tablet, derive vertical FOV from a wide 86° horizontal FOV
  const targetHFovRad = 86 * DEG;
  const vFovDeg = (2 * Math.atan(Math.tan(targetHFovRad * 0.5) / Math.max(0.42, aspect))) / DEG;
  return Math.max(82, Math.min(106, vFovDeg));
}

/** Clockwise-positive yaw (0° = panorama center u=0.5, +90° = right +X, -90° = left -X) */
function dirFromYawPitch(yawDeg: number, pitchDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const y = yawDeg * DEG;
  const p = pitchDeg * DEG;
  const cp = Math.cos(p);
  return out.set(Math.sin(y) * cp, Math.sin(p), -Math.cos(y) * cp);
}

function floorPosFromYawPitch(yawDeg: number, pitchDeg = -24, out = new THREE.Vector3()): THREE.Vector3 {
  const clampedPitch = Math.max(-55, Math.min(-10, pitchDeg));
  const y = yawDeg * DEG;
  const dist = Math.min(8.2, Math.max(2.2, EYE_HEIGHT / Math.tan(Math.abs(clampedPitch) * DEG)));
  return out.set(Math.sin(y) * dist, -EYE_HEIGHT + 0.03, -Math.cos(y) * dist);
}

function wrapDeg(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function angleDiffDeg(a: number, b: number): number {
  return wrapDeg(a - b);
}

function createFallbackPanoTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#e8e4dc');
  grad.addColorStop(0.45, '#d6cfc2');
  grad.addColorStop(0.55, '#c2b9a8');
  grad.addColorStop(1, '#8c8172');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

function conditionToneClass(cond?: ConditionGrade): string {
  switch (cond) {
    case 'new':
      return 'toneNew';
    case 'good':
      return 'toneGood';
    case 'fair':
      return 'toneFair';
    case 'worn':
    case 'missing':
      return 'toneWarn';
    default:
      return 'toneGood';
  }
}

/** Compact 2D SVG Minimap overlay with live camera cone & clickable Matterport room dots */
function PanoMinimap({
  property,
  activeNode,
  yawDeg,
  onJumpNode,
}: {
  property: TourProperty;
  activeNode: PanoNode;
  yawDeg: number;
  onJumpNode: (nodeId: string) => void;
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
  const yRad = yawDeg * DEG;
  const fx = Math.sin(yRad);
  const fz = -Math.cos(yRad);
  const coneLen = 1.5;
  const spread = 0.52;
  const lx = (activeNode.x + (fx * Math.cos(spread) - fz * Math.sin(spread)) * coneLen) * S;
  const lz = (activeNode.z + (fx * Math.sin(spread) + fz * Math.cos(spread)) * coneLen) * S;
  const rx = (activeNode.x + (fx * Math.cos(-spread) - fz * Math.sin(-spread)) * coneLen) * S;
  const rz = (activeNode.z + (fx * Math.sin(-spread) + fz * Math.cos(-spread)) * coneLen) * S;

  return (
    <svg
      className="htMinimapSvg"
      viewBox={`${minX * S} ${minZ * S} ${vw} ${vh}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={e => e.stopPropagation()}
      aria-label="실시간 360° 위치 평면도"
    >
      {property.rooms.map(r => {
        const x = Math.min(r.x1, r.x2) * S;
        const y = Math.min(r.z1, r.z2) * S;
        const w = Math.abs(r.x2 - r.x1) * S;
        const h = Math.abs(r.z2 - r.z1) * S;
        const cx = x + w * 0.5;
        const cy = y + h * 0.5;
        return (
          <g key={r.id}>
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
              fill="rgba(255,255,255,0.78)"
              fontSize="40"
              fontWeight="700"
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {r.name.slice(0, 4)}
            </text>
          </g>
        );
      })}
      {/* FOV Cone */}
      <polygon
        points={`${activeNode.x * S},${activeNode.z * S} ${lx},${lz} ${rx},${rz}`}
        fill="rgba(56, 189, 248, 0.38)"
      />
      {/* Clickable Matterport Pano Nodes */}
      {(property.panoNodes ?? []).map(n => {
        const isCur = n.id === activeNode.id;
        return (
          <circle
            key={n.id}
            cx={n.x * S}
            cy={n.z * S}
            r={isCur ? 32 : 22}
            fill={isCur ? '#38bdf8' : 'rgba(255,255,255,0.82)'}
            stroke={isCur ? '#ffffff' : '#0f172a'}
            strokeWidth={isCur ? 12 : 8}
            style={{ cursor: 'pointer' }}
            onClick={() => onJumpNode(n.id)}
          />
        );
      })}
    </svg>
  );
}

const PANO_VERT = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PANO_FRAG = `
  uniform sampler2D uTexA;
  uniform sampler2D uTexB;
  uniform float uMix;
  uniform float uYawDeltaB;
  uniform vec3 uWindowDir;
  uniform vec3 uSunColor;
  uniform float uDayFactor;
  uniform float uExposure;
  uniform float uGlare;
  uniform float uCurtainShade;
  uniform float uHeatOverlay;
  uniform float uHeatNorm;

  varying vec3 vWorldDir;

  const float PI = 3.14159265359;

  vec2 dirToEquirectUv(vec3 d) {
    // 0 deg = (0,0,-1) -> u = 0.5; +90 deg = (+1,0,0) -> u = 0.75; -90 deg = (-1,0,0) -> u = 0.25
    float phi = atan(d.x, -d.z); // -PI..PI
    float u = fract(phi / (2.0 * PI) + 0.5);
    float v = clamp(asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5, 0.002, 0.998);
    return vec2(u, v);
  }

  vec3 rotateY(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec2 uvA = dirToEquirectUv(dir);
    vec3 colA = texture2D(uTexA, uvA).rgb;

    vec3 col = colA;
    if (uMix > 0.001) {
      vec3 dirB = rotateY(dir, uYawDeltaB);
      vec2 uvB = dirToEquirectUv(dirB);
      vec3 colB = texture2D(uTexB, uvB).rgb;
      col = mix(colA, colB, smoothstep(0.0, 1.0, uMix));
    }

    // Real-time Solar Path Light, Glare & Curtain Shading anchored to room's windowYawDeg
    vec3 winDir = normalize(uWindowDir);
    float winDot = dot(dir, winDir);
    float winLobe = smoothstep(0.18, 0.92, winDot);
    float floorBounce = smoothstep(-0.04, -0.58, dir.y) * smoothstep(-0.15, 0.78, winDot);

    // Subtle time-of-day atmospheric color grading (cool dusk -> warm crisp daylight)
    vec3 duskTint = vec3(0.76, 0.80, 0.92);
    vec3 dayTint = mix(vec3(1.03, 0.98, 0.92), vec3(1.02, 1.01, 0.99), uDayFactor);
    col *= mix(duskTint, dayTint, uDayFactor) * uExposure;

    // Curtain / Blind shading darkens bright window lobe cleanly
    if (uCurtainShade > 0.01) {
      float shadeMask = mix(0.86, 0.52, winLobe);
      col *= mix(1.0, shadeMask, uCurtainShade);
    }

    // Direct sun glare & golden floor bounce shaft (soft highlight rolloff preserves rich sky/view detail)
    float effGlare = uGlare * (1.0 - uCurtainShade * 0.74);
    col += uSunColor * winLobe * effGlare * 0.15;
    col += uSunColor * floorBounce * effGlare * 0.10;
    vec3 over = max(vec3(0.0), col - vec3(0.84));
    col = min(col, vec3(0.84)) + over / (vec3(1.0) + over * 1.4);

    // Toggleable FLIR Solar Heat-Gain Thermal Overlay radiating from window wall
    if (uHeatOverlay > 0.01) {
      float thermal = clamp(uHeatNorm * (0.22 + 0.78 * smoothstep(-0.35, 0.9, winDot)), 0.0, 1.0);
      vec3 cCool = vec3(0.08, 0.32, 0.88);
      vec3 cMid = vec3(0.98, 0.70, 0.10);
      vec3 cHot = vec3(0.96, 0.16, 0.10);
      vec3 flir = thermal < 0.5
        ? mix(cCool, cMid, thermal * 2.0)
        : mix(cMid, cHot, (thermal - 0.5) * 2.0);
      col = mix(col, flir, 0.50 * uHeatOverlay);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

export default function MatterportCanvas({
  property,
  activeNodeId,
  sunHour,
  heatOverlay,
  curtainsClosed,
  sunPanelOpen,
  showMinimap,
  resolveSnapUrl,
  onSelectNode,
  onSolarUpdate,
  onRoomChange,
  onInspectHotspot,
  onActionToast,
  onSetMode,
  onSetSunHour,
  onSetHeatOverlay,
  onSetCurtainsClosed,
  onSetSunPanelOpen,
  onCloseModals,
  onWebGLFailed,
}: MatterportCanvasProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const dpadRef = useRef<HTMLDivElement>(null);
  const waypointDomRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const hotspotDomRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const nodes = property.panoNodes ?? [];
  const activeNode = useMemo<PanoNode | null>(
    () => nodes.find(n => n.id === activeNodeId) ?? nodes[0] ?? null,
    [nodes, activeNodeId],
  );

  const [glareAlpha, setGlareAlpha] = useState(0);
  const [loadingNode, setLoadingNode] = useState(true);
  const [minimapYaw, setMinimapYaw] = useState(activeNode?.defaultYawDeg ?? 0);
  const [dpadThumb, setDpadThumb] = useState({ x: 0, y: 0, active: false });
  const [aimedWaypointId, setAimedWaypointId] = useState<string | null>(null);

  const propsRef = useRef({
    property,
    activeNode,
    sunHour,
    heatOverlay,
    curtainsClosed,
    resolveSnapUrl,
    onSelectNode,
    onSolarUpdate,
    onRoomChange,
    onInspectHotspot,
    onActionToast,
    onSetMode,
    onSetSunHour,
    onSetHeatOverlay,
    onSetCurtainsClosed,
    onSetSunPanelOpen,
    onCloseModals,
    onWebGLFailed,
  });
  propsRef.current = {
    property,
    activeNode,
    sunHour,
    heatOverlay,
    curtainsClosed,
    resolveSnapUrl,
    onSelectNode,
    onSolarUpdate,
    onRoomChange,
    onInspectHotspot,
    onActionToast,
    onSetMode,
    onSetSunHour,
    onSetHeatOverlay,
    onSetCurtainsClosed,
    onSetSunPanelOpen,
    onCloseModals,
    onWebGLFailed,
  };

  // Independent multi-touch pointers
  const dpadPointerId = useRef<number | null>(null);
  const lookPointerId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const moveInput = useRef({ x: 0, y: 0 });
  const keysPressed = useRef(new Set<string>());

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    sphereMat: THREE.ShaderMaterial;
    ringGroup: THREE.Group;
    ringMeshes: Map<string, { group: THREE.Group; outer: THREE.Mesh; pos: THREE.Vector3; yawDeg: number }>;
    texLoader: THREE.TextureLoader;
    texCache: Map<string, THREE.Texture>;
    fallbackTex: THREE.CanvasTexture;
    camYawDeg: number;
    camPitchDeg: number;
    targetYawDeg: number;
    targetPitchDeg: number;
    baseFov: number;
    zoomOffset: number;
    targetZoomOffset: number;
    displayedNodeId: string | null;
    transition: {
      active: boolean;
      startMs: number;
      targetNode: PanoNode;
      targetTex: THREE.Texture;
      stepDir: THREE.Vector3;
      yawDeltaRad: number;
    } | null;
    lastStepMs: number;
    lastSolarHash: string;
    lastSolarState: SolarFrameState | null;
    fpsFrames: number;
    fpsLastMs: number;
    currentFps: number;
  } | null>(null);

  const loadPanoTexture = useCallback((file: string): Promise<THREE.Texture> => {
    const eng = engineRef.current;
    if (!eng) return Promise.reject(new Error('No engine'));
    const url = propsRef.current.resolveSnapUrl(file);
    const cached = eng.texCache.get(url);
    if (cached) return Promise.resolve(cached);

    return new Promise(resolve => {
      eng.texLoader.load(
        url,
        tex => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = Math.min(8, eng.renderer.capabilities.getMaxAnisotropy());
          tex.needsUpdate = true;
          eng.texCache.set(url, tex);
          resolve(tex);
        },
        undefined,
        () => {
          resolve(eng.fallbackTex);
        },
      );
    });
  }, []);

  const triggerStepToNode = useCallback(
    (targetNodeId: string, stepYawDeg?: number) => {
      const eng = engineRef.current;
      const prop = propsRef.current.property;
      const target = prop.panoNodes?.find(n => n.id === targetNodeId);
      if (!eng || !target) return;
      if (eng.displayedNodeId === target.id && !eng.transition?.active) return;

      const isFirstLoad = !eng.displayedNodeId;
      propsRef.current.onSelectNode(target.id);
      propsRef.current.onRoomChange(target.label);

      loadPanoTexture(target.panoFile).then(tex => {
        if (!engineRef.current) return;
        setLoadingNode(false);

        if (isFirstLoad) {
          eng.sphereMat.uniforms.uTexA.value = tex;
          eng.sphereMat.uniforms.uTexB.value = tex;
          eng.sphereMat.uniforms.uMix.value = 0;
          eng.sphereMat.uniforms.uYawDeltaB.value = 0;
          eng.displayedNodeId = target.id;
          eng.camYawDeg = target.defaultYawDeg;
          eng.targetYawDeg = target.defaultYawDeg;
          eng.camPitchDeg = -7;
          eng.targetPitchDeg = -7;
          eng.lastSolarHash = '';
          return;
        }

        // Seamless Matterport 400ms zoom-push + crossfade aligned to targetNode.defaultYawDeg
        const yawDeltaRad = angleDiffDeg(eng.camYawDeg, target.defaultYawDeg) * DEG;
        const stepDir = dirFromYawPitch(stepYawDeg ?? eng.camYawDeg, 0);
        eng.sphereMat.uniforms.uTexB.value = tex;
        eng.sphereMat.uniforms.uYawDeltaB.value = yawDeltaRad;
        eng.sphereMat.uniforms.uMix.value = 0;
        eng.transition = {
          active: true,
          startMs: performance.now(),
          targetNode: target,
          targetTex: tex,
          stepDir,
          yawDeltaRad,
        };
      });
    },
    [loadPanoTexture],
  );

  const handleHotspotTap = useCallback((hs: PanoHotspot) => {
    const eng = engineRef.current;
    if (eng) {
      eng.targetYawDeg = eng.camYawDeg + angleDiffDeg(hs.yawDeg, eng.camYawDeg);
      eng.targetPitchDeg = Math.max(-68, Math.min(68, hs.pitchDeg));
      eng.targetZoomOffset = -7;
    }
    propsRef.current.onInspectHotspot(hs);
  }, []);

  // Build 3D Matterport glowing floor waypoint rings whenever activeNode changes
  const rebuildFloorRings = useCallback((node: PanoNode | null) => {
    const eng = engineRef.current;
    if (!eng) return;
    while (eng.ringGroup.children.length > 0) {
      const ch = eng.ringGroup.children.pop()!;
      ch.traverse(obj => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach(mt => mt.dispose());
          else m.material.dispose();
        }
      });
    }
    eng.ringMeshes.clear();

    if (!node) return;
    for (const wp of node.waypoints) {
      const pos = floorPosFromYawPitch(wp.yawDeg, wp.pitchDeg ?? -24);
      const g = new THREE.Group();
      g.position.copy(pos);

      // Subtle floor shadow disc so white ring pops cleanly even on bright white marble
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(0.42, 32),
        new THREE.MeshBasicMaterial({
          color: 0x0f172a,
          transparent: true,
          opacity: 0.24,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = -0.005;
      g.add(shadow);

      // Outer luminous Matterport halo ring
      const outer = new THREE.Mesh(
        new THREE.RingGeometry(0.26, 0.37, 40),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.44,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      outer.rotation.x = -Math.PI / 2;
      g.add(outer);

      // Crisp inner Matterport white ring
      const inner = new THREE.Mesh(
        new THREE.RingGeometry(0.16, 0.25, 40),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.94,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.004;
      g.add(inner);

      eng.ringGroup.add(g);
      eng.ringMeshes.set(wp.targetNodeId, { group: g, outer, pos, yawDeg: wp.yawDeg });
    }
  }, []);

  // Initialize Matterport WebGL2 Photosphere Engine once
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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 360, container.clientHeight || 640);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping; // Photosphere preserves native photographic tone curve
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const aspect = (container.clientWidth || 360) / Math.max(1, container.clientHeight || 640);
    const baseFov = computeBaseFov(aspect);
    const camera = new THREE.PerspectiveCamera(baseFov, aspect, 0.1, 60);
    camera.rotation.order = 'YXZ';

    const fallbackTex = createFallbackPanoTexture();

    // Inverted photosphere with custom real-time Solar / Glare / Curtain / FLIR GLSL shader
    const sphereGeo = new THREE.SphereGeometry(24, 64, 48);
    const sphereMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTexA: { value: fallbackTex },
        uTexB: { value: fallbackTex },
        uMix: { value: 0.0 },
        uYawDeltaB: { value: 0.0 },
        uWindowDir: { value: new THREE.Vector3(0, 0.12, -1) },
        uSunColor: { value: new THREE.Color(0xffe8ba) },
        uDayFactor: { value: 1.0 },
        uExposure: { value: 1.02 },
        uGlare: { value: 0.2 },
        uCurtainShade: { value: 0.0 },
        uHeatOverlay: { value: 0.0 },
        uHeatNorm: { value: 0.0 },
      },
      vertexShader: PANO_VERT,
      fragmentShader: PANO_FRAG,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    sphereMesh.frustumCulled = false;
    scene.add(sphereMesh);

    const ringGroup = new THREE.Group();
    scene.add(ringGroup);

    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin('same-origin');

    const eng = {
      renderer,
      scene,
      camera,
      sphereMat,
      ringGroup,
      ringMeshes: new Map<string, { group: THREE.Group; outer: THREE.Mesh; pos: THREE.Vector3; yawDeg: number }>(),
      texLoader,
      texCache: new Map<string, THREE.Texture>(),
      fallbackTex,
      camYawDeg: 0,
      camPitchDeg: -7,
      targetYawDeg: 0,
      targetPitchDeg: -7,
      baseFov,
      zoomOffset: 0,
      targetZoomOffset: 0,
      displayedNodeId: null as string | null,
      transition: null as {
        active: boolean;
        startMs: number;
        targetNode: PanoNode;
        targetTex: THREE.Texture;
        stepDir: THREE.Vector3;
        yawDeltaRad: number;
      } | null,
      lastStepMs: 0,
      lastSolarHash: '',
      lastSolarState: null as SolarFrameState | null,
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
      eng.baseFov = computeBaseFov(camera.aspect);
      camera.fov = Math.max(48, Math.min(112, eng.baseFov + eng.zoomOffset));
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    ro.observe(container);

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

    // Wheel subtle FOV zoom on desktop
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      eng.targetZoomOffset = Math.max(-28, Math.min(16, eng.targetZoomOffset + Math.sign(e.deltaY) * 2.5));
    };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    let rafId = 0;
    let lastMs = performance.now();
    let uiTick = 0;
    const projScratch = new THREE.Vector3();
    const camForward = new THREE.Vector3();
    const winDirScratch = new THREE.Vector3();

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;

      const node = propsRef.current.activeNode;
      const prop = propsRef.current.property;

      // 1. Keyboard rotation + forward stepping
      const ks = keysPressed.current;
      if (ks.has('ArrowLeft') || ks.has('KeyA')) eng.targetYawDeg -= 75 * dt;
      if (ks.has('ArrowRight') || ks.has('KeyD')) eng.targetYawDeg += 75 * dt;
      if (ks.has('ArrowUp')) eng.targetPitchDeg = Math.min(68, eng.targetPitchDeg + 50 * dt);
      if (ks.has('ArrowDown')) eng.targetPitchDeg = Math.max(-68, eng.targetPitchDeg - 50 * dt);

      // Smooth damped look & zoom
      const damp = 1 - Math.exp(-14 * dt);
      eng.camYawDeg += (eng.targetYawDeg - eng.camYawDeg) * damp;
      eng.camPitchDeg += (eng.targetPitchDeg - eng.camPitchDeg) * damp;
      eng.zoomOffset += (eng.targetZoomOffset - eng.zoomOffset) * damp;

      // Gently return inspection zoom back to 0 when dragging
      if (lookPointerId.current !== null && Math.abs(eng.targetZoomOffset) > 0.2) {
        eng.targetZoomOffset *= Math.exp(-6 * dt);
      }

      // 2. Virtual D-Pad directional parallax lean + waypoint stepping
      let inX = moveInput.current.x;
      let inY = moveInput.current.y;
      if (ks.has('KeyW')) inY = 1;
      if (ks.has('KeyS')) inY = -1;
      const mag = Math.hypot(inX, inY);

      let bestWpId: string | null = null;
      if (mag > 0.15 && node && !eng.transition?.active) {
        // Compute world yaw of D-Pad push direction relative to current camera yaw
        const pushLocalYawDeg = Math.atan2(inX, inY) * (180 / Math.PI);
        const pushWorldYawDeg = wrapDeg(eng.camYawDeg + pushLocalYawDeg);

        let bestDiff = 68;
        let bestWp: { targetNodeId: string; yawDeg: number } | null = null;
        for (const wp of node.waypoints) {
          const d = Math.abs(angleDiffDeg(wp.yawDeg, pushWorldYawDeg));
          if (d < bestDiff) {
            bestDiff = d;
            bestWp = wp;
          }
        }
        if (bestWp) {
          bestWpId = bestWp.targetNodeId;
          if (mag > 0.68 && now - eng.lastStepMs > 650) {
            eng.lastStepMs = now;
            triggerStepToNode(bestWp.targetNodeId, bestWp.yawDeg);
          }
        }
      }

      // 3. Matterport 400ms Zoom-Push + Crossfade Transition
      let transFovDelta = 0;
      if (eng.transition?.active) {
        const rawT = Math.min(1, (now - eng.transition.startMs) / TRANSITION_MS);
        const eased = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
        sphereMat.uniforms.uMix.value = eased;
        transFovDelta = -Math.sin(rawT * Math.PI) * 15;
        camera.position.copy(eng.transition.stepDir).multiplyScalar(Math.sin(rawT * Math.PI * 0.5) * 1.35 * (1 - eased));

        if (rawT >= 1) {
          const doneNode = eng.transition.targetNode;
          sphereMat.uniforms.uTexA.value = eng.transition.targetTex;
          sphereMat.uniforms.uMix.value = 0;
          sphereMat.uniforms.uYawDeltaB.value = 0;
          eng.displayedNodeId = doneNode.id;
          eng.camYawDeg = doneNode.defaultYawDeg;
          eng.targetYawDeg = doneNode.defaultYawDeg;
          eng.camPitchDeg = -7;
          eng.targetPitchDeg = -7;
          eng.targetZoomOffset = 0;
          camera.position.set(0, 0, 0);
          eng.transition = null;
          eng.lastSolarHash = '';
        }
      } else {
        // Subtle live parallax lean when pushing D-Pad
        const lean = dirFromYawPitch(eng.camYawDeg + Math.atan2(inX, inY) * (180 / Math.PI), 0);
        const targetPosX = mag > 0.05 ? lean.x * mag * 0.35 : 0;
        const targetPosZ = mag > 0.05 ? lean.z * mag * 0.35 : 0;
        camera.position.x += (targetPosX - camera.position.x) * damp;
        camera.position.z += (targetPosZ - camera.position.z) * damp;
        camera.position.y = 0;
      }

      const desiredFov = Math.max(48, Math.min(112, eng.baseFov + eng.zoomOffset + transFovDelta));
      if (Math.abs(camera.fov - desiredFov) > 0.05) {
        camera.fov = desiredFov;
        camera.updateProjectionMatrix();
      }

      camera.rotation.y = -eng.camYawDeg * DEG;
      camera.rotation.x = eng.camPitchDeg * DEG;
      camera.updateMatrixWorld();

      // 4. Real-Time Solar Path Physics & Shader Uniforms
      const shadingFactor = propsRef.current.curtainsClosed ? 1 : 0;
      const solarHash = `${prop.id}:${node?.id ?? ''}:${propsRef.current.sunHour.toFixed(2)}:${shadingFactor}:${propsRef.current.heatOverlay}`;
      if (solarHash !== eng.lastSolarHash) {
        eng.lastSolarHash = solarHash;
        const s = computeSolarState(propsRef.current.sunHour, prop.solar, shadingFactor);
        eng.lastSolarState = s;
        propsRef.current.onSolarUpdate(s);

        const dayFactor = THREE.MathUtils.smoothstep(s.altitudeDeg, -2, 22);
        const winYaw = node?.windowYawDeg ?? 0;
        const winExp = node?.windowExposure ?? 0.85;
        dirFromYawPitch(winYaw, 10, winDirScratch);

        sphereMat.uniforms.uWindowDir.value.copy(winDirScratch);
        sphereMat.uniforms.uSunColor.value.copy(s.sunColor);
        sphereMat.uniforms.uDayFactor.value = dayFactor;
        sphereMat.uniforms.uExposure.value = 0.80 + dayFactor * 0.18;
        sphereMat.uniforms.uGlare.value = (s.glareIndex / 100) * winExp;
        sphereMat.uniforms.uCurtainShade.value = shadingFactor * winExp;
        sphereMat.uniforms.uHeatOverlay.value = propsRef.current.heatOverlay ? 1.0 : 0.0;
        sphereMat.uniforms.uHeatNorm.value = Math.min(1, (s.heatGainWm2 / 580) * (0.45 + 0.55 * winExp));
      }

      // Compute directional glare bloom when looking directly into sunlit window
      if (eng.lastSolarState && eng.lastSolarState.glareIndex > 28 && node && !propsRef.current.curtainsClosed) {
        camForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
        dirFromYawPitch(node.windowYawDeg, 8, winDirScratch);
        const align = Math.max(0, camForward.dot(winDirScratch));
        const gAlpha = Math.min(0.62, Math.pow(align, 2.0) * (eng.lastSolarState.glareIndex / 100) * (node.windowExposure ?? 0.8) * 0.72);
        setGlareAlpha(prev => (Math.abs(prev - gAlpha) > 0.02 ? gAlpha : prev));
      } else {
        setGlareAlpha(prev => (prev > 0.01 ? 0 : prev));
      }

      // Pulse 3D floor waypoint rings
      const pulse = 1 + Math.sin(now * 0.0042) * 0.08;
      for (const [id, r] of eng.ringMeshes.entries()) {
        const isAimed = id === bestWpId;
        r.outer.scale.setScalar(isAimed ? 1.28 : pulse);
        (r.outer.material as THREE.MeshBasicMaterial).color.setHex(isAimed ? 0x38bdf8 : 0xffffff);
        (r.outer.material as THREE.MeshBasicMaterial).opacity = isAimed ? 0.85 : 0.44;
      }

      renderer.render(scene, camera);

      // 5. Project 3D Waypoints & Mattertags to DOM (direct transform, ZERO React re-renders!)
      const cw = container.clientWidth || 360;
      const ch = container.clientHeight || 640;
      const hideMarkers = Boolean(eng.transition?.active);

      if (node) {
        for (const wp of node.waypoints) {
          const el = waypointDomRefs.current.get(wp.targetNodeId);
          if (!el) continue;
          if (hideMarkers) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }
          floorPosFromYawPitch(wp.yawDeg, wp.pitchDeg ?? -24, projScratch);
          projScratch.project(camera);
          const inFront = projScratch.z < 1 && projScratch.z > -1;
          const sx = (projScratch.x * 0.5 + 0.5) * cw;
          const sy = (-projScratch.y * 0.5 + 0.5) * ch;
          const visible = inFront && sx > -40 && sx < cw + 40 && sy > 40 && sy < ch - 30;
          if (visible) {
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';
          } else {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
          }
        }

        for (const hs of node.hotspots) {
          const el = hotspotDomRefs.current.get(hs.id);
          if (!el) continue;
          if (hideMarkers) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }
          dirFromYawPitch(hs.yawDeg, hs.pitchDeg, projScratch).multiplyScalar(8);
          projScratch.project(camera);
          const inFront = projScratch.z < 1 && projScratch.z > -1;
          const sx = (projScratch.x * 0.5 + 0.5) * cw;
          const sy = (-projScratch.y * 0.5 + 0.5) * ch;
          const visible = inFront && sx > -30 && sx < cw + 30 && sy > 36 && sy < ch - 36;
          if (visible) {
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';
          } else {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
          }
        }
      }

      // 6. Calm 10Hz React UI telemetry sync (FPS kept strictly in window.__HOUSE_TOUR__ for QA)
      eng.fpsFrames++;
      uiTick += dt;
      if (now - eng.fpsLastMs >= 650) {
        const fps = Math.round((eng.fpsFrames * 1000) / (now - eng.fpsLastMs));
        eng.currentFps = fps;
        eng.fpsFrames = 0;
        eng.fpsLastMs = now;
      }
      if (uiTick >= 0.1) {
        uiTick = 0;
        setMinimapYaw(wrapDeg(eng.camYawDeg));
        setAimedWaypointId(prev => (prev === bestWpId ? prev : bestWpId));
      }

      // Unified debug/verification API
      const debugApi: HouseTourDebugApi = {
        mode: 'pano',
        nodeId: node?.id ?? '',
        fps: eng.currentFps,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        propertyId: prop.id,
        roomName: node?.label ?? '',
        pos: { x: node?.x ?? 0, z: node?.z ?? 0 },
        yawDeg: Math.round(wrapDeg(eng.camYawDeg)),
        pitchDeg: Math.round(eng.camPitchDeg),
        sunHour: propsRef.current.sunHour,
        glareIndex: eng.lastSolarState?.glareIndex ?? 0,
        heatGainWm2: eng.lastSolarState?.heatGainWm2 ?? 0,
        heatOverlay: propsRef.current.heatOverlay,
        interactives: (node?.hotspots ?? []).map(h => ({
          id: h.id,
          label: h.label,
          kind: h.kind,
          open: 0,
        })),
        interactById: (id: string) => {
          const hs = (node?.hotspots ?? []).find(h => h.id === id);
          if (hs) {
            handleHotspotTap(hs);
            return true;
          }
          // Search across all nodes of property as fallback
          for (const n of prop.panoNodes ?? []) {
            const found = n.hotspots.find(h => h.id === id);
            if (found) {
              triggerStepToNode(n.id);
              propsRef.current.onInspectHotspot(found);
              return true;
            }
          }
          return false;
        },
        teleport: (x: number, z: number, yawDeg?: number) => {
          // Pick closest Matterport node to (x, z)
          let closest = node;
          let bestDist = Infinity;
          for (const n of prop.panoNodes ?? []) {
            const d = Math.hypot(n.x - x, n.z - z);
            if (d < bestDist) {
              bestDist = d;
              closest = n;
            }
          }
          if (closest && closest.id !== node?.id) {
            triggerStepToNode(closest.id);
          }
          if (typeof yawDeg === 'number') {
            eng.camYawDeg = yawDeg;
            eng.targetYawDeg = yawDeg;
          }
        },
        goToNode: (nodeId: string) => {
          const target = prop.panoNodes?.find(n => n.id === nodeId);
          if (!target) return false;
          triggerStepToNode(nodeId);
          return true;
        },
        setMode: (mode: 'walk' | 'pano' | 'floorplan' | 'dollhouse') => {
          propsRef.current.onSetMode(mode);
        },
        nudgeMove: (forward: number, strafe: number) => {
          if (!node) return;
          const localYaw = Math.atan2(strafe, forward) * (180 / Math.PI);
          const worldYaw = wrapDeg(eng.camYawDeg + localYaw);
          let bestDiff = 95;
          let bestWp: { targetNodeId: string; yawDeg: number } | null = null;
          for (const wp of node.waypoints) {
            const d = Math.abs(angleDiffDeg(wp.yawDeg, worldYaw));
            if (d < bestDiff) {
              bestDiff = d;
              bestWp = wp;
            }
          }
          if (bestWp) triggerStepToNode(bestWp.targetNodeId, bestWp.yawDeg);
        },
        nudgeLook: (dYawDeg: number, dPitchDeg: number) => {
          eng.camYawDeg += dYawDeg;
          eng.targetYawDeg += dYawDeg;
          eng.camPitchDeg = Math.max(-70, Math.min(70, eng.camPitchDeg + dPitchDeg));
          eng.targetPitchDeg = eng.camPitchDeg;
        },
        setSunHour: (hour: number) => {
          propsRef.current.onSetSunHour(Math.max(7, Math.min(19.5, hour)));
        },
        closeModals: () => {
          propsRef.current.onCloseModals();
        },
        setHeatOverlay: (on: boolean) => {
          propsRef.current.onSetHeatOverlay(Boolean(on));
        },
        setCurtainsClosed: (closed: boolean) => {
          propsRef.current.onSetCurtainsClosed(Boolean(closed));
        },
        setSunPanelOpen: (open: boolean) => {
          propsRef.current.onSetSunPanelOpen(Boolean(open));
        },
      };
      window.__HOUSE_TOUR__ = debugApi;
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      for (const tex of eng.texCache.values()) tex.dispose();
      fallbackTex.dispose();
      sphereGeo.dispose();
      sphereMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
      delete window.__HOUSE_TOUR__;
    };
  }, [handleHotspotTap, triggerStepToNode]);

  // Load/transition active node & background-prefetch connected waypoint panoramas!
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !activeNode) return;

    rebuildFloorRings(activeNode);

    const needsInstant =
      !eng.displayedNodeId || !property.panoNodes?.some(n => n.id === eng.displayedNodeId);
    if (needsInstant) {
      setLoadingNode(true);
      eng.displayedNodeId = null;
    }

    if (eng.displayedNodeId !== activeNode.id) {
      triggerStepToNode(activeNode.id);
    }

    // Prefetch all directly connected neighbor panoramas for 0ms stepping!
    const allNodes = property.panoNodes ?? [];
    for (const wp of activeNode.waypoints) {
      const neighbor = allNodes.find(n => n.id === wp.targetNodeId);
      if (neighbor) {
        void loadPanoTexture(neighbor.panoFile);
      }
    }
  }, [property.id, activeNode?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Pointer Handlers (360° Free-Look isolated from D-Pad) ────────────────────
  const onViewportPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dpadRef.current?.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest('button')) return;
    if (lookPointerId.current !== null) return;
    lookPointerId.current = e.pointerId;
    lookLast.current = { x: e.clientX, y: e.clientY };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { /* ignore */ }
  }, []);

  const onViewportPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    const eng = engineRef.current;
    if (!eng) return;
    const dx = e.clientX - lookLast.current.x;
    const dy = e.clientY - lookLast.current.y;
    lookLast.current = { x: e.clientX, y: e.clientY };
    // Natural Matterport drag-to-look (pull left -> look right, pull up -> look down)
    eng.targetYawDeg -= dx * LOOK_SENS_DEG;
    eng.targetPitchDeg = Math.max(-70, Math.min(70, eng.targetPitchDeg + dy * LOOK_SENS_DEG));
  }, []);

  const onViewportPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    lookPointerId.current = null;
  }, []);

  // ── Independent Left Virtual D-Pad ───────────────────────────────────────────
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
    const ny = dist > 4 ? -(dy / dist) * (clamped / maxR) : 0;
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

  return (
    <div
      className="htViewportWrap mpViewport"
      data-no-tab-swipe
      onPointerDown={onViewportPointerDown}
      onPointerMove={onViewportPointerMove}
      onPointerUp={onViewportPointerUp}
      onPointerCancel={onViewportPointerUp}
    >
      <div ref={mountRef} className="htCanvasMount" />

      {loadingNode && (
        <div className="mpLoadingOverlay" aria-live="polite">
          <div className="htSpinner" />
        </div>
      )}

      {/* Physical Specular Glare / Bloom Vignette when facing sunlit window */}
      {glareAlpha > 0.02 && (
        <div className="htGlareBloom" style={{ opacity: glareAlpha }} aria-hidden="true" />
      )}

      {/* Projected 3D Matterport Floor Waypoint Rings & Subtle Pulsing Mattertag Dots */}
      <div className="mpMarkersLayer" aria-label="공간 이동 및 설비 포인트">
        {(activeNode?.waypoints ?? []).map(wp => (
          <button
            key={wp.targetNodeId}
            ref={el => {
              if (el) waypointDomRefs.current.set(wp.targetNodeId, el);
              else waypointDomRefs.current.delete(wp.targetNodeId);
            }}
            type="button"
            className={`mpWaypointBtn${aimedWaypointId === wp.targetNodeId ? ' aimed' : ''}`}
            style={{ opacity: 0 }}
            aria-label={wp.label}
            title={wp.label}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => triggerStepToNode(wp.targetNodeId, wp.yawDeg)}
          >
            <span className="mpWaypointRing" aria-hidden="true" />
            <span className="mpWaypointLabel">{wp.label}</span>
          </button>
        ))}

        {(activeNode?.hotspots ?? []).map(hs => (
          <button
            key={hs.id}
            ref={el => {
              if (el) hotspotDomRefs.current.set(hs.id, el);
              else hotspotDomRefs.current.delete(hs.id);
            }}
            type="button"
            className={`mpHotspotPin ${conditionToneClass(hs.condition ?? hs.inspect.condition)}`}
            style={{ opacity: 0 }}
            aria-label={hs.label}
            title={hs.label}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => handleHotspotTap(hs)}
          >
            <span className="mpHotspotDot" aria-hidden="true" />
            <span className="mpHotspotLabel">{hs.label}</span>
          </button>
        ))}
      </div>

      {/* Interactive 2D Minimap (top-right inside canvas, toggleable via HUD icon) */}
      {activeNode && showMinimap && (
        <div className="htMinimapCard">
          <PanoMinimap
            property={property}
            activeNode={activeNode}
            yawDeg={minimapYaw}
            onJumpNode={id => triggerStepToNode(id)}
          />
          <span className="htMinimapCompass">{property.solar.facingLabel}</span>
        </div>
      )}

      {/* Minimal Translucent Left-Bottom Virtual D-Pad */}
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
