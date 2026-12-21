// 3D scene builders for the Singapore aerial overview and all 5 detailed place front views.
// Round 2: Premium warm tilt-shift diorama craft — sunlit sky dome, turquoise-cerulean ocean,
// bold iconic landmarks, true hero front-views, unmistakable glowing included-zone auras,
// and an instantly recognizable Jewel Changi glass-diagrid doughnut dome + Rain Vortex.
// Every scene stays well under 100 draw calls (typically 35-72) via layer merging, instanced trees,
// and 1-2 draw-call merged landmarks.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SG_MAP } from '../sgMap';
import { PLACES } from '../places';
import { accessOf, type Access } from '../access';
import type { Ticket, Venue, Zone } from '../types';
import type { LandmarkKind } from '../landmarks3d';
import { createOptimizedLandmark, getGlowBeamTexture, type OptimizedLandmark } from './landmarkOpt';
import {
  buildExtrudedLayer,
  buildInstancedTrees,
  buildLineRibbon,
  buildZoneGeometry,
  makeTransform,
  sampleTreePositions,
  toWorldXZ,
  type MapTransform,
} from './svgTo3d';

export type QualityTier = 'high' | 'med' | 'low';

export interface LabelAnchor {
  id: string;
  text: string;
  shortText: string;
  emoji: string;
  /** 3D point where the label prefers to float (above/beside the landmark) */
  pos: THREE.Vector3;
  /** 3D point on the landmark itself where the leader line pin connects */
  pinBase: THREE.Vector3;
  /** Optional screen-space offset preference in px [dx, dy] so labels never cover landmarks */
  screenOffset?: [number, number];
  access?: Access;
  evening?: boolean;
  minor?: boolean;
}

export interface ZoneVisual {
  zone: Zone;
  slabMesh?: THREE.Mesh;
  slabMat?: THREE.MeshStandardMaterial;
  borderMesh?: THREE.Mesh;
  borderMat?: THREE.MeshStandardMaterial;
  beaconRing?: THREE.Mesh;
  beaconMat?: THREE.MeshBasicMaterial;
  glowBeam?: THREE.Mesh;
  glowBeamMat?: THREE.MeshBasicMaterial;
  landmarks: OptimizedLandmark[];
  customMeshes: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; origHex: number }[];
  baseY: number;
  targetY: number;
  currentY: number;
  baseScale: number;
  anchorPos: THREE.Vector3;
  access: Access;
}

export interface BuiltScene {
  root: THREE.Group;
  mode: 'overview' | 'place';
  placeId?: string;
  /** Bounding radius on XZ plane for responsive camera framing */
  boundsRadius: number;
  /** Default camera spherical angles (azimuth rad, polar rad from +Y, distance multiplier) */
  defaultCam: { azimuth: number; polar: number; distMult: number; target: THREE.Vector3 };
  /** Place positions in overview world space */
  placePositions?: Record<string, THREE.Vector3>;
  /** Label anchors projected to 2D */
  anchors: LabelAnchor[];
  /** Raycastable objects with userData.placeId or userData.zoneId */
  pickables: THREE.Object3D[];
  /** Per-frame cheap animation callback */
  tick: (elapsed: number, dt: number) => void;
  /** Update ticket highlight states (place mode only) */
  applyTicket?: (ticket: Ticket, selectedId: string | null) => void;
  /** Dispose all GPU resources owned by this scene */
  dispose: () => void;
}

// ============================================================================
// SHARED HELPERS — ATMOSPHERE, OCEAN, GLOW BEAMS, RIBBONS
// ============================================================================

function disposeGroupResources(group: THREE.Object3D) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  group.traverse(obj => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) geos.add(obj.geometry);
      const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of ms) {
        if (m) mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

/** Warm tropical sunlit sky dome (1 draw call, zero texture cost). */
function createSkyDome(radius = 220): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 20, 14);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x3a8fd6) },
      uMid: { value: new THREE.Color(0x8bcff4) },
      uHorizon: { value: new THREE.Color(0xf6efe0) },
      uSunGlow: { value: new THREE.Color(0xffe7b8) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunGlow;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenith, smoothstep(0.22, 0.85, h));
        vec3 sunDir = normalize(vec3(0.55, 0.42, -0.72));
        float sunAmt = pow(max(0.0, dot(vDir, sunDir)), 8.0);
        col = mix(col, uSunGlow, sunAmt * 0.42);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  return mesh;
}

/** Stylized tropical turquoise-to-cerulean ocean with gentle animated shimmer (1 draw call). */
function createSeaPlane(size: number, y: number): { mesh: THREE.Mesh; tick: (t: number) => void; dispose: () => void } {
  const geo = new THREE.PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
    uShallow: { value: new THREE.Color(0x52cde0) },
    uMid: { value: new THREE.Color(0x2899cc) },
    uDeep: { value: new THREE.Color(0x1f76b2) },
    uHorizon: { value: new THREE.Color(0xd9eff8) },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uShallow;
      uniform vec3 uMid;
      uniform vec3 uDeep;
      uniform vec3 uHorizon;
      varying vec3 vWorld;
      void main() {
        float dist = length(vWorld.xz);
        float w1 = sin(vWorld.x * 0.55 + uTime * 0.85) * cos(vWorld.z * 0.42 - uTime * 0.65);
        float w2 = sin((vWorld.x * 0.7 - vWorld.z * 0.5) * 0.45 + uTime * 0.55);
        float glint = smoothstep(0.65, 1.25, w1 + w2);
        vec3 base = mix(uShallow, uMid, smoothstep(6.0, 32.0, dist));
        base = mix(base, uDeep, smoothstep(28.0, 75.0, dist));
        base += vec3(0.18, 0.24, 0.26) * glint * 0.55;
        vec3 col = mix(base, uHorizon, smoothstep(58.0, 145.0, dist));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;

  return {
    mesh,
    tick: (t: number) => {
      uniforms.uTime.value = t;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Merge multiple colored line ribbons into 1 single vertex-colored Mesh (1 draw call). */
function buildMergedColoredRibbons(
  items: { d: string; color: string; halfWidth: number }[],
  tf: MapTransform,
  y: number,
): THREE.Mesh | null {
  const geos: THREE.BufferGeometry[] = [];
  const tmpCol = new THREE.Color();
  for (const it of items) {
    const g = buildLineRibbon(it.d, tf, it.halfWidth, y, 0);
    if (!g) continue;
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();
    const count = nonIdx.getAttribute('position').count;
    const cols = new Float32Array(count * 3);
    tmpCol.set(it.color);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = tmpCol.r;
      cols[i * 3 + 1] = tmpCol.g;
      cols[i * 3 + 2] = tmpCol.b;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geos.push(nonIdx);
  }
  if (geos.length === 0) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
  return new THREE.Mesh(merged, mat);
}

function tagPickable(obj: THREE.Object3D, key: 'placeId' | 'zoneId', val: string) {
  obj.traverse(o => {
    o.userData[key] = val;
  });
}

function createPulseRing(radius: number, color: number, y: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const geo = new THREE.RingGeometry(radius * 0.7, radius, 22);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;
  mesh.renderOrder = 3;
  return { mesh, mat };
}

/** Soft upward spotlight aura around an included landmark (1 draw call, shared texture, FrontSide for low overdraw). */
function createGlowBeam(radius: number, height: number, color: number): {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
} {
  const geo = new THREE.CylinderGeometry(radius * 1.18, radius * 0.88, height, 12, 1, true);
  geo.translate(0, height * 0.5, 0);
  const mat = new THREE.MeshBasicMaterial({
    color,
    map: getGlowBeamTexture(),
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return { mesh, mat };
}

function normalizeForMerge(p: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = p.index ? p.toNonIndexed() : p;
  if (g !== p) p.dispose();
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

// ============================================================================
// 1. SINGAPORE AERIAL OVERVIEW SCENE — LANDMARKS ARE THE STAR!
// ============================================================================

const OVERVIEW_LANDMARKS: Record<
  string,
  { kind: LandmarkKind; dx: number; dz: number; scale: number; rotY?: number }[]
> = {
  // 장소끼리 5 km 남짓이라 크게 세우면 서로 겹친다 — 장소마다 대표 1~2개만, 겹치지 않는 크기로
  gardens: [
    { kind: 'supertrees', dx: 0.2, dz: 0.2, scale: 3.4 },
    { kind: 'cloudForest', dx: 1.3, dz: -0.6, scale: 2.4, rotY: -0.3 },
  ],
  mandai: [
    { kind: 'zooGate', dx: 0.3, dz: 0.4, scale: 3.6 },
    { kind: 'birdAviary', dx: -1.8, dz: -0.7, scale: 3.0 },
  ],
  sentosa: [
    { kind: 'ussGlobe', dx: 0.4, dz: 0.3, scale: 3.4 },
    { kind: 'sentosaBeach', dx: -1.6, dz: 0.9, scale: 2.6, rotY: 0.3 },
  ],
  botanic: [
    { kind: 'bandstand', dx: 0.0, dz: 0.0, scale: 3.0 },
    { kind: 'orchid', dx: -1.4, dz: -0.6, scale: 2.4 },
  ],
  jewel: [
    { kind: 'jewel', dx: -0.4, dz: 0.3, scale: 4.4 },
    { kind: 'controlTower', dx: 2.0, dz: -1.4, scale: 3.4 },
  ],
};

// 마리나베이 쪽 배경(누르지 않음)
const OVERVIEW_DECOR_LANDMARKS: { kind: LandmarkKind; x: number; y: number; scale: number; rotY?: number }[] = [
  { kind: 'mbs', x: 252, y: 695, scale: 3.6, rotY: 0.25 },
  { kind: 'flyer', x: 405, y: 500, scale: 2.8, rotY: -0.4 },
];

// Explicit non-occluding screen-space offsets [dx, dy] in px for each overview place tag
// so labels sit cleanly OUTSIDE the landmark silhouettes with thin leader lines!
const OVERVIEW_LABEL_OFFSETS: Record<string, [number, number]> = {
  mandai: [-12, -52],
  botanic: [-64, -22],
  gardens: [64, 8],
  sentosa: [-48, 38],
  jewel: [14, -56],
};

export function buildSgOverviewScene(quality: QualityTier): BuiltScene {
  const root = new THREE.Group();
  const tf = makeTransform(SG_MAP.viewBox, 48);
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const pulseRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number }[] = [];
  const anchors: LabelAnchor[] = [];
  const placePositions: Record<string, THREE.Vector3> = {};

  // 1. Sky Dome + Vibrant Tropical Ocean
  root.add(createSkyDome(220));
  const sea = createSeaPlane(320, -0.42);
  root.add(sea.mesh);

  // 2. Sculpted Two-Tone Singapore Island Diorama Plinth (coastal turquoise shallows + warm sandstone base + cream top)
  const shallowGeo = buildExtrudedLayer(SG_MAP.land, tf, 0.14, -0.42, 0.006);
  if (shallowGeo) {
    shallowGeo.scale(1.018, 1, 1.018);
    const shallowMat = new THREE.MeshBasicMaterial({
      color: 0x7be2ee,
      transparent: true,
      opacity: 0.62,
    });
    root.add(new THREE.Mesh(shallowGeo, shallowMat));
  }

  const baseSkirtGeo = buildExtrudedLayer(SG_MAP.land, tf, 0.42, -0.36, 0.004);
  if (baseSkirtGeo) {
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0xdccaa8,
      roughness: 0.88,
      metalness: 0.02,
    });
    root.add(new THREE.Mesh(baseSkirtGeo, skirtMat));
  }

  const landGeo = buildExtrudedLayer(SG_MAP.land, tf, 0.14, 0.04, 0.004);
  if (landGeo) {
    const landMat = new THREE.MeshStandardMaterial({
      // 싱가포르는 초록이 많은 섬 — 회색 판처럼 보이지 않게 연한 풀색
      color: 0xdfeec5,
      roughness: 0.82,
      metalness: 0.02,
    });
    const landMesh = new THREE.Mesh(landGeo, landMat);
    landMesh.receiveShadow = true;
    root.add(landMesh);
  }

  // 3. Lush Emerald Nature Reserves & Parks
  const greenGeo = buildExtrudedLayer(SG_MAP.green, tf, 0.12, 0.16, 0.004);
  if (greenGeo) {
    const greenMat = new THREE.MeshStandardMaterial({
      color: 0x73c462,
      roughness: 0.84,
      metalness: 0.0,
    });
    const greenMesh = new THREE.Mesh(greenGeo, greenMat);
    greenMesh.receiveShadow = true;
    root.add(greenMesh);
  }

  // 4. Changi Airport Apron
  const apGeo = buildExtrudedLayer(SG_MAP.airport, tf, 0.07, 0.17, 0.004);
  if (apGeo) {
    const apMat = new THREE.MeshStandardMaterial({ color: 0xe3dccb, roughness: 0.88 });
    root.add(new THREE.Mesh(apGeo, apMat));
  }

  // 5. Sparkling Reservoirs & Inland Water
  const waterGeo = buildExtrudedLayer(SG_MAP.water, tf, 0.05, 0.19, 0.002);
  if (waterGeo) {
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x3eb9e6,
      roughness: 0.2,
      metalness: 0.14,
    });
    root.add(new THREE.Mesh(waterGeo, waterMat));
  }

  // 6. Expressways
  const roadGeo = buildLineRibbon(SG_MAP.roads, tf, 0.085, 0.245);
  if (roadGeo) {
    const roadMat = new THREE.MeshBasicMaterial({ color: 0xf5cc6a });
    root.add(new THREE.Mesh(roadGeo, roadMat));
  }

  // 7. MRT Lines (1 draw call)
  const mrtMesh = buildMergedColoredRibbons(
    SG_MAP.mrt.map(m => ({ d: m.d, color: m.c, halfWidth: 0.06 })),
    tf,
    0.265,
  );
  if (mrtMesh) root.add(mrtMesh);

  // 8. Place Landmarks & Interactive Pedestals
  const avoidTrees: [number, number, number][] = [];
  const PLACE_COLORS: Record<string, number> = {
    gardens: 0xe05895,
    mandai: 0x34a85a,
    sentosa: 0xf08538,
    botanic: 0x4eb848,
    jewel: 0x2697de,
  };

  PLACES.forEach((place, idx) => {
    const rawPt = SG_MAP.places[place.id as keyof typeof SG_MAP.places];
    if (!rawPt) return;
    const [wx, wz] = toWorldXZ(rawPt[0], rawPt[1], tf);
    const basePos = new THREE.Vector3(wx, 0.22, wz);
    placePositions[place.id] = basePos.clone();
    avoidTrees.push([wx, wz, 3.8]);

    const colHex = PLACE_COLORS[place.id] ?? 0xe0457b;
    const padGeo = new THREE.CircleGeometry(2.85, 24);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({
      color: colHex,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(wx, 0.27, wz);
    pad.renderOrder = 2;
    root.add(pad);

    const ring = createPulseRing(3.15, colHex, 0.29);
    ring.mesh.position.set(wx, 0.29, wz);
    root.add(ring.mesh);
    pulseRings.push({ mesh: ring.mesh, mat: ring.mat, phase: idx * 1.1 });

    // Generous invisible tap cylinder
    const hitGeo = new THREE.CylinderGeometry(3.4, 3.4, 6.2, 12);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(wx, 3.1, wz);
    hitMesh.userData.placeId = place.id;
    root.add(hitMesh);
    pickables.push(hitMesh);

    const specs = OVERVIEW_LANDMARKS[place.id] ?? [];
    for (const sp of specs) {
      const lm = createOptimizedLandmark(sp.kind, true);
      lm.group.position.set(wx + sp.dx, 0.24, wz + sp.dz);
      lm.group.scale.setScalar(sp.scale);
      if (sp.rotY) lm.group.rotation.y = sp.rotY;
      tagPickable(lm.group, 'placeId', place.id);
      root.add(lm.group);
      ownedLandmarks.push(lm);
      pickables.push(lm.group);
    }

    anchors.push({
      id: place.id,
      text: place.name,
      shortText: place.short,
      emoji: place.emoji,
      pos: new THREE.Vector3(wx, 4.6, wz),
      pinBase: new THREE.Vector3(wx, 2.2, wz),
      screenOffset: OVERVIEW_LABEL_OFFSETS[place.id] ?? [0, -36],
    });
  });

  // 9. Iconic Marina Bay Skyline Neighbours (MBS, Flyer, Merlion)
  for (const dec of OVERVIEW_DECOR_LANDMARKS) {
    const [wx, wz] = toWorldXZ(dec.x, dec.y, tf);
    avoidTrees.push([wx, wz, 2.8]);
    const lm = createOptimizedLandmark(dec.kind, true);
    lm.group.position.set(wx, 0.24, wz);
    lm.group.scale.setScalar(dec.scale);
    if (dec.rotY) lm.group.rotation.y = dec.rotY;
    tagPickable(lm.group, 'placeId', 'gardens');
    root.add(lm.group);
    ownedLandmarks.push(lm);
    pickables.push(lm.group);
  }

  // 10. Instanced Tropical Trees on Nature Reserves (2 draw calls)
  const treeCount = quality === 'high' ? 210 : quality === 'med' ? 140 : 65;
  const treePts = sampleTreePositions(SG_MAP.green, tf, treeCount, 2026, avoidTrees);
  if (treePts.length > 0) {
    root.add(buildInstancedTrees(treePts, 0.26, 0.95));
  }

  return {
    root,
    mode: 'overview',
    boundsRadius: 21.5,
    defaultCam: {
      azimuth: 0.1,
      polar: 0.84, // ~42° heroic diorama aerial angle so landmarks tower in relief!
      distMult: 0.8,
      target: new THREE.Vector3(0.4, 0.9, 0.2),
    },
    placePositions,
    anchors,
    pickables,
    tick: (elapsed: number) => {
      sea.tick(elapsed);
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      for (const r of pulseRings) {
        const s = 0.88 + 0.24 * ((Math.sin(elapsed * 2.1 + r.phase) + 1) * 0.5);
        r.mesh.scale.setScalar(s);
        r.mat.opacity = 0.78 - (s - 0.88) * 1.4;
      }
    },
    dispose: () => {
      sea.dispose();
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

// ============================================================================
// 2. PLACE FRONT-VIEW SCENES (OSM-BACKED + HERO FRONT FRAMING + GLOW AURAS)
// ============================================================================

interface ZoneLandmarkSpec {
  kind: LandmarkKind;
  scale: number;
  dx?: number;
  dz?: number;
  rotY?: number;
}

const PLACE_ZONE_LANDMARKS: Record<string, Record<string, ZoneLandmarkSpec[]>> = {
  gardens: {
    flowerDome: [{ kind: 'flowerDome', scale: 4.8, rotY: 0.35 }],
    cloudForest: [{ kind: 'cloudForest', scale: 5.0, rotY: -0.25 }],
    grove: [{ kind: 'supertrees', scale: 5.4 }],
    observatory: [{ kind: 'observatory', scale: 4.6 }],
    skyway: [{ kind: 'skyway', scale: 4.2, rotY: 0.55 }],
    floralFantasy: [{ kind: 'orchid', scale: 3.6 }],
    children: [{ kind: 'childrenGarden', scale: 3.6 }],
    meadow: [{ kind: 'treeCluster', scale: 3.0 }],
  },
  mandai: {
    zoo: [{ kind: 'zooGate', scale: 5.2, rotY: 0.2 }],
    birdParadise: [{ kind: 'birdAviary', scale: 5.2, rotY: -0.2 }],
    nightSafari: [{ kind: 'nightSafari', scale: 4.8 }],
    riverWonders: [{ kind: 'riverBoat', scale: 4.6, rotY: 0.4 }],
    rwaWest: [{ kind: 'rainforest', scale: 4.8 }],
    rwaEast: [{ kind: 'treeCluster', scale: 4.3, rotY: 0.8 }],
    boardwalk: [{ kind: 'treeCluster', scale: 2.5 }],
  },
  sentosa: {
    uss: [{ kind: 'ussGlobe', scale: 5.6 }],
    oceanarium: [{ kind: 'oceanarium', scale: 4.9, rotY: 0.25 }],
    adventureCove: [{ kind: 'childrenGarden', scale: 4.5, rotY: -0.4 }],
    skylineLuge: [{ kind: 'luge', scale: 4.6, rotY: 0.3 }],
    cableCar: [{ kind: 'cableCar', scale: 4.7, rotY: -0.35 }],
    sensoryscape: [{ kind: 'orchid', scale: 3.6 }],
    palawanBeach: [{ kind: 'sentosaBeach', scale: 4.6, rotY: 0.15 }],
    silosoTanjong: [{ kind: 'sentosaBeach', scale: 4.5, rotY: -0.45 }],
  },
  botanic: {
    nationalOrchidGarden: [{ kind: 'orchid', scale: 5.4 }],
    swanLake: [{ kind: 'bandstand', scale: 4.5, rotY: 0.2 }],
    symphonyLake: [{ kind: 'bandstand', scale: 4.2, rotY: -0.5 }],
    jacobBallas: [{ kind: 'childrenGarden', scale: 4.5 }],
    evolutionGarden: [{ kind: 'treeCluster', scale: 4.2 }],
    rainForest: [{ kind: 'rainforest', scale: 5.2 }],
  },
};

// Per-place hero front-view camera tuning (low 22-27° elevation looking across landmarks!)
const PLACE_CAM_TUNING: Record<
  string,
  { azimuth: number; polar: number; distMult: number; targetY: number }
> = {
  gardens: { azimuth: 0.28, polar: 1.14, distMult: 0.78, targetY: 1.5 },
  mandai: { azimuth: 0.14, polar: 1.12, distMult: 0.8, targetY: 1.2 },
  sentosa: { azimuth: 0.1, polar: 1.11, distMult: 0.75, targetY: 1.2 },
  botanic: { azimuth: 0.2, polar: 1.12, distMult: 0.74, targetY: 1.2 },
};

// Optional per-zone screen-space offsets [dx, dy] so hero buildings (domes, USS globe, Supertrees) stay 100% uncovered!
const ZONE_SCREEN_OFFSETS: Record<string, Record<string, [number, number]>> = {
  gardens: {
    flowerDome: [-14, -28],
    cloudForest: [18, -26],
    grove: [40, 10],
    skyway: [-24, 2],
    observatory: [-26, -18],
  },
  sentosa: {
    uss: [14, -26],
    sensoryscape: [26, 8],
    silosoTanjong: [-22, 22],
    palawanBeach: [26, -6],
  },
};

function zoneCenterWorld(zone: Zone, tf: MapTransform): [number, number] {
  if (zone.label) return toWorldXZ(zone.label.x, zone.label.y, tf);
  const s = zone.shape;
  if (!s) return [0, 0];
  if (s.kind === 'ellipse' || s.kind === 'circle') return toWorldXZ(s.cx, s.cy, tf);
  const nums = (s.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  let x = 0, y = 0, n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    x += nums[i];
    y += nums[i + 1];
    n++;
  }
  return n ? toWorldXZ(x / n, y / n, tf) : [0, 0];
}

/** Custom lightweight 1-draw-call pavilion for special zones (Mandai Indoor / Wings of Time / Xmas). */
function createCustomPavilion(kind: 'indoor' | 'fireworks' | 'xmas', scale: number): {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  origHex: number;
} {
  const parts: THREE.BufferGeometry[] = [];
  let origHex = 0x67b8d8;
  if (kind === 'indoor') {
    origHex = 0x5ab2d8;
    const base = new THREE.CylinderGeometry(0.45, 0.52, 0.25, 8);
    base.translate(0, 0.125, 0);
    const dome = new THREE.SphereGeometry(0.42, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
    dome.translate(0, 0.24, 0);
    parts.push(base, dome);
  } else if (kind === 'fireworks') {
    origHex = 0xf2a649;
    const stage = new THREE.CylinderGeometry(0.48, 0.56, 0.16, 12);
    stage.translate(0, 0.08, 0);
    const arch = new THREE.TorusGeometry(0.36, 0.06, 6, 16, Math.PI);
    arch.translate(0, 0.18, 0);
    const star = new THREE.OctahedronGeometry(0.16, 0);
    star.translate(0, 0.68, 0);
    parts.push(stage, arch, star);
  } else {
    origHex = 0xd64545;
    const c1 = new THREE.ConeGeometry(0.4, 0.45, 7);
    c1.translate(0, 0.26, 0);
    const c2 = new THREE.ConeGeometry(0.3, 0.4, 7);
    c2.translate(0, 0.52, 0);
    const c3 = new THREE.ConeGeometry(0.18, 0.32, 7);
    c3.translate(0, 0.76, 0);
    const star = new THREE.OctahedronGeometry(0.1, 0);
    star.translate(0, 0.96, 0);
    parts.push(c1, c2, c3, star);
  }

  const normalized = parts.map(normalizeForMerge);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  merged.scale(scale, scale, scale);

  const mat = new THREE.MeshStandardMaterial({
    color: origHex,
    roughness: 0.5,
    metalness: 0.08,
    flatShading: true,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true;
  return { mesh, mat, origHex };
}

function applyZoneAccessVisuals(zv: ZoneVisual, access: Access, ticketColor: string, isSelected: boolean) {
  zv.access = access;
  const col = new THREE.Color(ticketColor);
  const freeCol = new THREE.Color(0x47bd5e);
  const outCol = new THREE.Color(0xb6b2aa);

  if (access === 'in') {
    // UNMISTAKABLE GLOW: lifted luminous pedestal + vivid glowing building + upward light-pillar aura!
    zv.targetY = zv.baseY + (isSelected ? 0.4 : 0.3);
    if (zv.slabMat) {
      zv.slabMat.color.copy(col);
      zv.slabMat.emissive.copy(col);
      zv.slabMat.emissiveIntensity = isSelected ? 0.95 : 0.72;
      zv.slabMat.opacity = 0.92;
    }
    if (zv.borderMat) {
      zv.borderMat.color.copy(col).lerp(new THREE.Color(0xffffff), 0.55);
      zv.borderMat.emissive.copy(col);
      zv.borderMat.emissiveIntensity = isSelected ? 1.15 : 0.88;
      zv.borderMat.opacity = 1.0;
    }
    for (const lm of zv.landmarks) {
      lm.setState('on', ticketColor, isSelected ? 1.0 : 0.92);
      lm.group.scale.setScalar(zv.baseScale * (isSelected ? 1.15 : 1.1));
    }
    for (const cm of zv.customMeshes) {
      cm.mat.color.copy(col).lerp(new THREE.Color(cm.origHex), 0.22);
      cm.mat.emissive.copy(col);
      cm.mat.emissiveIntensity = isSelected ? 1.05 : 0.86;
      cm.mat.transparent = false;
      cm.mat.opacity = 1;
      cm.mesh.scale.setScalar(isSelected ? 1.16 : 1.12);
    }
  } else if (access === 'free') {
    // FRESH, CALM, SUNLIT GREEN: clearly accessible without competing with ticket-included glow
    zv.targetY = zv.baseY + (isSelected ? 0.2 : 0.08);
    if (zv.slabMat) {
      zv.slabMat.color.copy(freeCol);
      zv.slabMat.emissive.setHex(0x28873d);
      zv.slabMat.emissiveIntensity = isSelected ? 0.42 : 0.16;
      zv.slabMat.opacity = 0.52;
    }
    if (zv.borderMat) {
      zv.borderMat.color.setHex(0x3cb352);
      zv.borderMat.emissive.setHex(0x257a36);
      zv.borderMat.emissiveIntensity = isSelected ? 0.5 : 0.2;
      zv.borderMat.opacity = 0.9;
    }
    for (const lm of zv.landmarks) {
      lm.setState('free');
      lm.group.scale.setScalar(zv.baseScale * (isSelected ? 1.08 : 1.0));
    }
    for (const cm of zv.customMeshes) {
      cm.mat.color.setHex(cm.origHex);
      cm.mat.emissive.setHex(0x164a22);
      cm.mat.emissiveIntensity = isSelected ? 0.28 : 0.06;
      cm.mat.transparent = false;
      cm.mat.opacity = 1;
      cm.mesh.scale.setScalar(isSelected ? 1.08 : 1.0);
    }
  } else {
    // CLEARLY RECEDED / LOCKED: frosted cool-grey ghost silhouette, zero glow!
    zv.targetY = zv.baseY + (isSelected ? 0.06 : 0.0);
    if (zv.slabMat) {
      zv.slabMat.color.copy(outCol);
      zv.slabMat.emissive.setHex(0x000000);
      zv.slabMat.emissiveIntensity = 0;
      zv.slabMat.opacity = zv.zone.evening ? 0.06 : 0.14;
    }
    if (zv.borderMat) {
      zv.borderMat.color.setHex(zv.zone.evening ? 0xb46278 : 0x9b968e);
      zv.borderMat.emissive.setHex(0x000000);
      zv.borderMat.emissiveIntensity = 0;
      zv.borderMat.opacity = 0.36;
    }
    for (const lm of zv.landmarks) {
      lm.setState('off');
      lm.group.scale.setScalar(zv.baseScale * 0.96);
    }
    for (const cm of zv.customMeshes) {
      cm.mat.color.setHex(0x9ca3ac);
      cm.mat.emissive.setHex(0x000000);
      cm.mat.emissiveIntensity = 0;
      cm.mat.transparent = true;
      cm.mat.opacity = 0.6;
      cm.mesh.scale.setScalar(0.96);
    }
  }

  if (zv.beaconRing && zv.beaconMat) {
    const showBeacon = access === 'in' || isSelected;
    zv.beaconRing.visible = showBeacon;
    if (showBeacon) {
      zv.beaconMat.color.set(isSelected ? 0xffd15c : ticketColor);
      zv.beaconMat.opacity = isSelected ? 0.96 : 0.78;
    }
  }

  if (zv.glowBeam && zv.glowBeamMat) {
    const showBeam = access === 'in' || isSelected;
    zv.glowBeam.visible = showBeam;
    if (showBeam) {
      zv.glowBeamMat.color.set(isSelected ? 0xffd56b : ticketColor);
      zv.glowBeamMat.opacity = isSelected ? 0.76 : 0.58;
    }
  }
}

function buildOsmPlaceScene(venue: Venue, quality: QualityTier): BuiltScene {
  const real = venue.real!;
  const root = new THREE.Group();
  const tf = makeTransform(venue.viewBox, 38);
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const zoneVisuals: ZoneVisual[] = [];
  const anchors: LabelAnchor[] = [];

  // 1. Sky Dome + Vibrant Tropical Ocean
  root.add(createSkyDome(220));
  const sea = createSeaPlane(280, -0.45);
  root.add(sea.mesh);

  const [, , vw, vh] = venue.viewBox;
  const worldW = vw * tf.scale;
  const worldH = vh * tf.scale;

  if (!real.sea) {
    // Sculpted two-tone diorama plinth for inland parks (Mandai, Botanic)
    const skirtGeo = new THREE.BoxGeometry(worldW + 3.4, 0.56, worldH + 3.4);
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0xdcc9a8, roughness: 0.88 });
    const skirt = new THREE.Mesh(skirtGeo, skirtMat);
    skirt.position.set(0, -0.34, 0);
    root.add(skirt);

    const plinthGeo = new THREE.BoxGeometry(worldW + 3.0, 0.14, worldH + 3.0);
    const plinthMat = new THREE.MeshStandardMaterial({ color: 0xf4ecdc, roughness: 0.84 });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -0.02, 0);
    plinth.receiveShadow = true;
    root.add(plinth);
  } else if (real.layers.land) {
    // Coastal turquoise shallows + warm sandstone skirt + sunlit cream landmass (Gardens, Sentosa)
    const shallowGeo = buildExtrudedLayer(real.layers.land, tf, 0.14, -0.45, 0.004);
    if (shallowGeo) {
      shallowGeo.scale(1.018, 1, 1.018);
      const shallowMat = new THREE.MeshBasicMaterial({
        color: 0x7ce4f0,
        transparent: true,
        opacity: 0.58,
      });
      root.add(new THREE.Mesh(shallowGeo, shallowMat));
    }

    const skirtGeo = buildExtrudedLayer(real.layers.land, tf, 0.36, -0.38, 0.002);
    if (skirtGeo) {
      const skirtMat = new THREE.MeshStandardMaterial({ color: 0xdccaa8, roughness: 0.88 });
      root.add(new THREE.Mesh(skirtGeo, skirtMat));
    }

    const landGeo = buildExtrudedLayer(real.layers.land, tf, 0.14, -0.04, 0.002);
    if (landGeo) {
      const landMat = new THREE.MeshStandardMaterial({ color: 0xf7f0e0, roughness: 0.84 });
      const landMesh = new THREE.Mesh(landGeo, landMat);
      landMesh.receiveShadow = true;
      root.add(landMesh);
    }
  }

  // 2. Real OSM Layers (lush warm tropical palette)
  const addLayer = (d: string | undefined, color: number, h: number, y: number, roughness = 0.84) => {
    const geo = buildExtrudedLayer(d, tf, h, y, 0.001);
    if (!geo) return;
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 });
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    if (h > 0.25) m.castShadow = true;
    root.add(m);
  };

  addLayer(real.layers.grass, 0xa8dc82, 0.04, 0.08, 0.86);
  addLayer(real.layers.wood, 0x6ec062, 0.06, 0.09, 0.86);
  addLayer(real.layers.parking, 0xe2dacb, 0.02, 0.09, 0.9);
  addLayer(real.layers.water, 0x42bde6, 0.03, 0.1, 0.2);
  addLayer(real.layers.bridge, 0xf6f0e4, 0.08, 0.11, 0.82);
  addLayer(real.layers.pier, 0xebdfc8, 0.07, 0.1, 0.82);
  addLayer(real.layers.building, 0xf2eadc, 0.45, 0.11, 0.76);

  const roadParts: { d: string; color: string; halfWidth: number }[] = [];
  if (real.lines.river) roadParts.push({ d: real.lines.river, color: '#45bfe8', halfWidth: 0.14 });
  if (real.lines.major) roadParts.push({ d: real.lines.major, color: '#fffdf8', halfWidth: 0.2 });
  if (real.lines.minor) roadParts.push({ d: real.lines.minor, color: '#faf6ec', halfWidth: 0.13 });
  if (real.lines.service) roadParts.push({ d: real.lines.service, color: '#f4ede0', halfWidth: 0.08 });
  if (real.lines.path) roadParts.push({ d: real.lines.path, color: '#fffcf4', halfWidth: 0.055 });
  const roadsMesh = buildMergedColoredRibbons(roadParts, tf, 0.155);
  if (roadsMesh) root.add(roadsMesh);

  // 3. Zones: 3D highlight slabs + borders + spotlight aura beams + bold landmarks
  const avoidTrees: [number, number, number][] = [];
  const lmSpecsForVenue = PLACE_ZONE_LANDMARKS[venue.id] ?? {};
  const mapZones = venue.zones.filter(z => z.shape && !z.offMap);

  // Track tight bounding box around actual zones so camera frames the attractions tightly (fixes Sentosa!)
  let minZX = Infinity, maxZX = -Infinity, minZZ = Infinity, maxZZ = -Infinity;

  for (const zone of mapZones) {
    const [wx, wz] = zoneCenterWorld(zone, tf);
    avoidTrees.push([wx, wz, 3.0]);
    if (wx < minZX) minZX = wx;
    if (wx > maxZX) maxZX = wx;
    if (wz < minZZ) minZZ = wz;
    if (wz > maxZZ) maxZZ = wz;

    const { slab, border } = buildZoneGeometry(zone.shape!, tf, zone.under ? 0.1 : 0.22, 0.15);
    let slabMesh: THREE.Mesh | undefined;
    let slabMat: THREE.MeshStandardMaterial | undefined;
    if (slab) {
      slabMat = new THREE.MeshStandardMaterial({
        color: 0xb6b2aa,
        roughness: 0.52,
        metalness: 0.05,
        transparent: true,
        opacity: 0.45,
      });
      slabMesh = new THREE.Mesh(slab, slabMat);
      slabMesh.position.y = zone.under ? 0.12 : 0.16;
      slabMesh.receiveShadow = true;
      slabMesh.userData.zoneId = zone.id;
      root.add(slabMesh);
      pickables.push(slabMesh);
    }

    let borderMesh: THREE.Mesh | undefined;
    let borderMat: THREE.MeshStandardMaterial | undefined;
    if (border) {
      borderMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.35,
        transparent: true,
        opacity: 0.85,
      });
      borderMesh = new THREE.Mesh(border, borderMat);
      borderMesh.position.y = zone.under ? 0.13 : 0.17;
      root.add(borderMesh);
    }

    // Pulsing ground energy ring + luminous vertical spotlight aura beam
    const beacon = createPulseRing(2.55, 0x2f6fd0, 0.35);
    beacon.mesh.position.set(wx, 0.35, wz);
    beacon.mesh.visible = false;
    root.add(beacon.mesh);

    const beam = createGlowBeam(2.35, 5.4, 0x2f6fd0);
    beam.mesh.position.set(wx, 0.22, wz);
    beam.mesh.visible = false;
    root.add(beam.mesh);

    const zLandmarks: OptimizedLandmark[] = [];
    const customMeshes: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; origHex: number }[] = [];
    const specs = lmSpecsForVenue[zone.id] ?? [];
    let baseScale = 3.6;

    for (const sp of specs) {
      baseScale = sp.scale;
      const lm = createOptimizedLandmark(sp.kind, true);
      lm.group.position.set(wx + (sp.dx ?? 0), 0.26, wz + (sp.dz ?? 0));
      lm.group.scale.setScalar(sp.scale);
      if (sp.rotY) lm.group.rotation.y = sp.rotY;
      tagPickable(lm.group, 'zoneId', zone.id);
      root.add(lm.group);
      ownedLandmarks.push(lm);
      zLandmarks.push(lm);
      pickables.push(lm.group);
    }

    if (venue.id === 'mandai' && zone.id === 'indoor') {
      const p = createCustomPavilion('indoor', 3.4);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    } else if (venue.id === 'sentosa' && zone.id === 'wingsOfTime') {
      const p = createCustomPavilion('fireworks', 3.5);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    } else if (venue.id === 'gardens' && zone.id === 'xmas') {
      const p = createCustomPavilion('xmas', 3.4);
      p.mesh.position.set(wx, 0.26, wz);
      p.mesh.userData.zoneId = zone.id;
      root.add(p.mesh);
      customMeshes.push(p);
      pickables.push(p.mesh);
    }

    // Float label cleanly ABOVE the landmark top, with pinBase pointing to the landmark!
    const topY = specs.length > 0 ? baseScale * 1.15 + 1.35 : 2.6;
    const pinY = specs.length > 0 ? baseScale * 0.65 + 0.4 : 1.1;
    const anchorPos = new THREE.Vector3(wx, topY, wz);
    const pinBase = new THREE.Vector3(wx, pinY, wz);

    zoneVisuals.push({
      zone,
      slabMesh,
      slabMat,
      borderMesh,
      borderMat,
      beaconRing: beacon.mesh,
      beaconMat: beacon.mat,
      glowBeam: beam.mesh,
      glowBeamMat: beam.mat,
      landmarks: zLandmarks,
      customMeshes,
      baseY: zone.under ? 0.12 : 0.16,
      targetY: zone.under ? 0.12 : 0.16,
      currentY: zone.under ? 0.12 : 0.16,
      baseScale,
      anchorPos,
      access: 'out',
    });

    anchors.push({
      id: zone.id,
      text: zone.name,
      shortText: zone.short.replace('\n', ' '),
      emoji: zone.emoji,
      pos: anchorPos,
      pinBase,
      screenOffset: ZONE_SCREEN_OFFSETS[venue.id]?.[zone.id],
      access: 'out',
      evening: zone.evening,
      minor: zone.minorLabel,
    });
  }

  // 4. Context backdrop landmarks for Gardens by the Bay (Marina Bay Sands + Flyer!)
  if (venue.id === 'gardens') {
    const mbs = createOptimizedLandmark('mbs', true);
    mbs.group.position.set(-14.2, 0.18, -6.2);
    mbs.group.scale.setScalar(6.4);
    mbs.group.rotation.y = 0.55;
    root.add(mbs.group);
    ownedLandmarks.push(mbs);

    const flyer = createOptimizedLandmark('flyer', true);
    flyer.group.position.set(-9.5, 0.18, -16.2);
    flyer.group.scale.setScalar(5.4);
    flyer.group.rotation.y = -0.3;
    root.add(flyer.group);
    ownedLandmarks.push(flyer);
  }

  // 5. Instanced Tropical Trees
  const treeCount = quality === 'high' ? 160 : quality === 'med' ? 95 : 48;
  const treeSource = real.layers.wood || real.layers.grass;
  const treePts = sampleTreePositions(treeSource, tf, treeCount, venue.id.length * 97 + 17, avoidTrees);
  if (treePts.length > 0) {
    root.add(buildInstancedTrees(treePts, 0.14, 1.05));
  }

  // Compute tight zone-centered framing so no place looks tiny in a sea of empty margin!
  const hasZoneBounds = Number.isFinite(minZX) && Number.isFinite(maxZX);
  const centerX = hasZoneBounds ? (minZX + maxZX) * 0.5 : 0;
  const centerZ = hasZoneBounds ? (minZZ + maxZZ) * 0.5 : 0;
  const zoneRadius = hasZoneBounds
    ? Math.hypot((maxZX - minZX) * 0.5, (maxZZ - minZZ) * 0.5) + 4.8
    : Math.max(worldW, worldH) * 0.48;
  const boundsRadius = Math.min(Math.max(worldW, worldH) * 0.5, Math.max(12.5, zoneRadius));

  const cam = PLACE_CAM_TUNING[venue.id] ?? { azimuth: 0.15, polar: 1.12, distMult: 0.82, targetY: 1.2 };

  return {
    root,
    mode: 'place',
    placeId: venue.id,
    boundsRadius,
    defaultCam: {
      azimuth: cam.azimuth,
      polar: cam.polar,
      distMult: cam.distMult,
      target: new THREE.Vector3(centerX, cam.targetY, centerZ),
    },
    anchors,
    pickables,
    applyTicket: (ticket: Ticket, selectedId: string | null) => {
      for (let i = 0; i < zoneVisuals.length; i++) {
        const zv = zoneVisuals[i];
        const a = accessOf(zv.zone, ticket);
        applyZoneAccessVisuals(zv, a, ticket.color, selectedId === zv.zone.id);
        anchors[i].access = a;
      }
    },
    tick: (elapsed: number, dt: number) => {
      sea.tick(elapsed);
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      const lerpK = Math.min(1, dt * 8.5);
      for (const zv of zoneVisuals) {
        if (Math.abs(zv.currentY - zv.targetY) > 0.002) {
          zv.currentY += (zv.targetY - zv.currentY) * lerpK;
          if (zv.slabMesh) zv.slabMesh.position.y = zv.currentY;
          if (zv.borderMesh) zv.borderMesh.position.y = zv.currentY + 0.015;
        }
        if (zv.beaconRing && zv.beaconRing.visible) {
          const pulse = 0.92 + 0.18 * Math.sin(elapsed * 2.8);
          zv.beaconRing.scale.setScalar(pulse);
        }
        if (zv.glowBeam && zv.glowBeam.visible) {
          const bp = 0.94 + 0.08 * Math.sin(elapsed * 2.4 + zv.anchorPos.x);
          zv.glowBeam.scale.set(bp, 1.0, bp);
        }
      }
    },
    dispose: () => {
      sea.dispose();
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

// ============================================================================
// 3. JEWEL CHANGI AIRPORT — ICONIC TOROIDAL GLASS-DIAGRID DOME + RAIN VORTEX!
// ============================================================================

/** Build a 1-draw-call merged 3D steel diagrid wireframe lattice for Jewel's toroidal glass dome. */
function buildJewelDiagridMesh(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const R = 10.2; // major radius
  const rx = 1.12;
  const rz = 0.92;
  const tubeR = 4.0;
  const domeCenterY = 3.85;

  // Concentric horizontal steel rings (oculus rim, mid-arch, lower eaves)
  const ringPolars = [-0.25, 0.25, 0.78, 1.28, 1.85, 2.45];
  for (const phi of ringPolars) {
    const ringRadius = R + Math.cos(phi) * tubeR;
    const ringY = domeCenterY + Math.sin(phi) * tubeR * 1.18;
    if (ringRadius < 2.2) continue;
    const g = new THREE.TorusGeometry(ringRadius, phi > 1.7 ? 0.11 : 0.075, 5, 36);
    g.rotateX(Math.PI / 2);
    g.scale(rx, 1, rz);
    g.translate(0, ringY, 0);
    parts.push(normalizeForMerge(g));
  }

  // Curved meridian steel ribs arching from the outer eaves up and diving into the central oculus!
  const ribCount = 18;
  for (let i = 0; i < ribCount; i++) {
    const theta = (i / ribCount) * Math.PI * 2;
    // Leave a subtle front cutaway window wider so interior Forest Valley & Rain Vortex read crisply
    const pts: THREE.Vector3[] = [];
    const steps = 12;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const phi = -0.25 + t * 2.75; // outer eaves -> top arch -> inner oculus funnel
      const rad = R + Math.cos(phi) * tubeR;
      const y = domeCenterY + Math.sin(phi) * tubeR * 1.18;
      pts.push(new THREE.Vector3(Math.cos(theta) * rad * rx, y, Math.sin(theta) * rad * rz));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 12, 0.068, 4, false);
    parts.push(normalizeForMerge(tube));
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf4f8fc,
    roughness: 0.28,
    metalness: 0.55,
  });
  return new THREE.Mesh(merged, mat);
}

function buildJewelDioramaScene(venue: Venue, quality: QualityTier): BuiltScene {
  const root = new THREE.Group();
  const ownedLandmarks: OptimizedLandmark[] = [];
  const pickables: THREE.Object3D[] = [];
  const zoneVisuals: ZoneVisual[] = [];
  const anchors: LabelAnchor[] = [];

  // 1. Sky Dome + Ocean + Architectural Airport Apron Plinth (warm sandstone/slate, NOT neon green!)
  root.add(createSkyDome(220));
  const sea = createSeaPlane(280, -0.65);
  root.add(sea.mesh);

  // Sleek Changi Terminal Plaza Plinth
  const outerPlinthGeo = new THREE.CylinderGeometry(19.5, 20.4, 0.46, 48);
  const outerPlinthMat = new THREE.MeshStandardMaterial({ color: 0xe3dccb, roughness: 0.85 });
  const outerPlinth = new THREE.Mesh(outerPlinthGeo, outerPlinthMat);
  outerPlinth.position.y = -0.35;
  outerPlinth.receiveShadow = true;
  root.add(outerPlinth);

  // Subtle green landscaped border ring around Jewel
  const gardenRingGeo = new THREE.RingGeometry(14.5, 17.8, 44);
  gardenRingGeo.rotateX(-Math.PI / 2);
  const gardenRingMat = new THREE.MeshStandardMaterial({ color: 0x76c268, roughness: 0.85 });
  const gardenRing = new THREE.Mesh(gardenRingGeo, gardenRingMat);
  gardenRing.position.y = -0.1;
  root.add(gardenRing);

  // Jewel Floor Deck (warm travertine stone)
  const deckGeo = new THREE.CylinderGeometry(14.6, 15.1, 0.42, 44);
  deckGeo.scale(1.1, 1, 0.92);
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xf5efe3, roughness: 0.74 });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.y = 0.1;
  deck.receiveShadow = true;
  root.add(deck);

  // Stepped Shiseido Forest Valley Terraces (rich layered emerald indoor amphitheater!)
  const terraceParts: THREE.BufferGeometry[] = [];
  const terraceLevels = [
    { rOut: 12.2, rIn: 8.6, y: 0.55, h: 0.65 },
    { rOut: 11.8, rIn: 9.2, y: 1.35, h: 0.72 },
    { rOut: 11.4, rIn: 9.6, y: 2.25, h: 0.75 },
  ];
  for (const tl of terraceLevels) {
    const shape = new THREE.Shape();
    shape.absellipse(0, 0, tl.rOut * 1.06, tl.rOut * 0.88, 0, Math.PI * 2, false, 0);
    const hole = new THREE.Path();
    hole.absellipse(0, 0, tl.rIn * 1.06, tl.rIn * 0.88, 0, Math.PI * 2, true, 0);
    shape.holes.push(hole);
    const eg = new THREE.ExtrudeGeometry(shape, { depth: tl.h, bevelEnabled: false, curveSegments: 24 });
    eg.rotateX(Math.PI / 2);
    eg.translate(0, tl.y + tl.h, 0);
    terraceParts.push(normalizeForMerge(eg));
  }
  const terraceMerged = mergeGeometries(terraceParts, false);
  for (const g of terraceParts) g.dispose();
  const terraceMat = new THREE.MeshStandardMaterial({ color: 0x4ca954, roughness: 0.82, flatShading: true });
  const terraceMesh = new THREE.Mesh(terraceMerged, terraceMat);
  terraceMesh.receiveShadow = true;
  root.add(terraceMesh);

  // Changi Control Tower standing tall in the back-right for instant Changi context
  const tower = createOptimizedLandmark('controlTower', true);
  tower.group.position.set(16.2, -0.1, -11.2);
  tower.group.scale.setScalar(8.4);
  root.add(tower.group);
  ownedLandmarks.push(tower);

  // ICONIC TOROIDAL GLASS DOUGHNUT DOME SHELL + 3D STEEL DIAGRID LATTICE!
  const domeShellGeo = new THREE.TorusGeometry(10.2, 4.0, 12, 30);
  domeShellGeo.rotateX(Math.PI / 2);
  domeShellGeo.scale(1.12, 1.18, 0.92);
  const domeShellMat = new THREE.MeshPhongMaterial({
    color: 0x9ce2fc,
    emissive: 0x2d8bb8,
    emissiveIntensity: 0.16,
    shininess: 90,
    specular: 0xe6f8ff,
    transparent: true,
    opacity: 0.27,
    depthWrite: false,
  });
  const domeShell = new THREE.Mesh(domeShellGeo, domeShellMat);
  domeShell.position.y = 3.85;
  domeShell.renderOrder = 5;
  root.add(domeShell);

  const diagrid = buildJewelDiagridMesh();
  diagrid.renderOrder = 6;
  root.add(diagrid);

  // Central Oculus Funnel Ring (iconic waterfall opening at the top center!)
  const oculusGeo = new THREE.TorusGeometry(2.65, 0.24, 8, 28);
  oculusGeo.rotateX(Math.PI / 2);
  const oculusMat = new THREE.MeshStandardMaterial({
    color: 0xeaf6ff,
    emissive: 0x8de6ff,
    emissiveIntensity: 0.35,
    roughness: 0.2,
    metalness: 0.4,
  });
  const oculus = new THREE.Mesh(oculusGeo, oculusMat);
  oculus.position.y = 7.95;
  root.add(oculus);

  // Instanced lush indoor palms ringing the Forest Valley
  const palmCount = quality === 'high' ? 46 : quality === 'med' ? 30 : 18;
  const palmPts: [number, number, number][] = [];
  for (let i = 0; i < palmCount; i++) {
    const ang = (i / palmCount) * Math.PI * 2;
    const r = 4.6 + (i % 3) * 1.85;
    palmPts.push([Math.cos(ang) * r * 1.06, Math.sin(ang) * r * 0.88, 0.9 + (i % 4) * 0.14]);
  }
  root.add(buildInstancedTrees(palmPts, 0.38, 1.65));

  // Helper to create a clickable, DRAMATICALLY glowable 3D zone module inside Jewel
  const addJewelZone = (
    zoneId: string,
    pos: [number, number, number],
    buildMesh: () => { geo: THREE.BufferGeometry; origHex: number; padR: number; labelYOff: number; screenOff?: [number, number] },
  ) => {
    const zone = venue.zones.find(z => z.id === zoneId);
    if (!zone) return;
    const { geo, origHex, padR, labelYOff, screenOff } = buildMesh();

    const mat = new THREE.MeshStandardMaterial({
      color: origHex,
      roughness: 0.38,
      metalness: 0.1,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = true;
    mesh.userData.zoneId = zone.id;
    root.add(mesh);
    pickables.push(mesh);

    const slabGeo = new THREE.CylinderGeometry(padR, padR * 1.06, 0.22, 24);
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0xb6b2aa,
      roughness: 0.5,
      transparent: true,
      opacity: 0.55,
    });
    const slabMesh = new THREE.Mesh(slabGeo, slabMat);
    slabMesh.position.set(pos[0], pos[1] - 0.12, pos[2]);
    slabMesh.userData.zoneId = zone.id;
    root.add(slabMesh);
    pickables.push(slabMesh);

    const borderGeo = new THREE.RingGeometry(padR * 0.9, padR * 1.14, 24);
    borderGeo.rotateX(-Math.PI / 2);
    const borderMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      transparent: true,
      opacity: 0.9,
    });
    const borderMesh = new THREE.Mesh(borderGeo, borderMat);
    borderMesh.position.set(pos[0], pos[1] + 0.02, pos[2]);
    root.add(borderMesh);

    const beacon = createPulseRing(padR * 1.32, 0x2f6fd0, pos[1] + 0.04);
    beacon.mesh.position.set(pos[0], pos[1] + 0.04, pos[2]);
    beacon.mesh.visible = false;
    root.add(beacon.mesh);

    const beam = createGlowBeam(padR * 0.95, 4.4, 0x2f6fd0);
    beam.mesh.position.set(pos[0], pos[1] - 0.05, pos[2]);
    beam.mesh.visible = false;
    root.add(beam.mesh);

    const anchorPos = new THREE.Vector3(pos[0], pos[1] + labelYOff, pos[2]);
    const pinBase = new THREE.Vector3(pos[0], pos[1] + 0.7, pos[2]);

    zoneVisuals.push({
      zone,
      slabMesh,
      slabMat,
      borderMesh,
      borderMat,
      beaconRing: beacon.mesh,
      beaconMat: beacon.mat,
      glowBeam: beam.mesh,
      glowBeamMat: beam.mat,
      landmarks: [],
      customMeshes: [{ mesh, mat, origHex }],
      baseY: pos[1] - 0.12,
      targetY: pos[1] - 0.12,
      currentY: pos[1] - 0.12,
      baseScale: 1,
      anchorPos,
      access: 'out',
    });

    anchors.push({
      id: zone.id,
      text: zone.name,
      shortText: zone.short,
      emoji: zone.emoji,
      pos: anchorPos,
      pinBase,
      screenOffset: screenOff,
      access: 'out',
    });
  };

  // 1. HSBC RAIN VORTEX — dramatic glowing 40m turquoise-white cascading waterfall in exact center!
  addJewelZone('rainVortex', [0, 0.32, 0], () => {
    const core = new THREE.CylinderGeometry(1.22, 1.95, 7.6, 20);
    core.translate(0, 3.8, 0);
    const flare = new THREE.CylinderGeometry(2.65, 1.24, 1.2, 20, 1, true);
    flare.translate(0, 7.2, 0);
    const pool = new THREE.CylinderGeometry(3.3, 3.4, 0.25, 24);
    pool.translate(0, 0.12, 0);
    const g = mergeGeometries([normalizeForMerge(core), normalizeForMerge(flare), normalizeForMerge(pool)], false);
    return { geo: g, origHex: 0x3ad8ff, padR: 3.3, labelYOff: 4.0, screenOff: [-82, 8] };
  });

  // 2. Shiseido Forest Valley (L1-L4 terraced indoor rainforest)
  addJewelZone('forestValley', [-5.8, 1.1, 5.6], () => {
    const t1 = new THREE.CylinderGeometry(2.2, 2.6, 0.75, 12);
    t1.translate(0, 0.38, 0);
    const t2 = new THREE.CylinderGeometry(1.5, 1.9, 0.7, 12);
    t2.translate(0, 1.05, 0);
    const g = mergeGeometries([normalizeForMerge(t1), normalizeForMerge(t2)], false);
    return { geo: g, origHex: 0x45b858, padR: 2.6, labelYOff: 2.0, screenOff: [-34, 30] };
  });

  // 3. Canopy Park (L5 front garden deck + sculptural Discovery Slides)
  addJewelZone('canopyPark', [0, 5.6, 6.8], () => {
    const deckP = new THREE.CylinderGeometry(2.3, 2.4, 0.45, 16);
    deckP.translate(0, 0.22, 0);
    const slide = new THREE.TorusGeometry(1.1, 0.28, 8, 16, Math.PI * 1.15);
    slide.translate(0, 0.85, 0);
    const g = mergeGeometries([normalizeForMerge(deckP), normalizeForMerge(slide)], false);
    return { geo: g, origHex: 0xf078b0, padR: 2.5, labelYOff: 1.6, screenOff: [16, 42] };
  });

  // 4. Mastercard Canopy Bridge (L5 sweeping suspended glass bridge across front of Rain Vortex)
  addJewelZone('canopyBridge', [0, 6.6, 2.2], () => {
    const span = new THREE.BoxGeometry(7.8, 0.32, 1.2);
    span.translate(0, 0.16, 0);
    const rail1 = new THREE.BoxGeometry(7.8, 0.48, 0.08);
    rail1.translate(0, 0.52, 0.56);
    const rail2 = new THREE.BoxGeometry(7.8, 0.48, 0.08);
    rail2.translate(0, 0.52, -0.56);
    const g = mergeGeometries([normalizeForMerge(span), normalizeForMerge(rail1), normalizeForMerge(rail2)], false);
    return { geo: g, origHex: 0x56d2f8, padR: 2.1, labelYOff: 1.9, screenOff: [10, -40] };
  });

  // 5. Hedge Maze (L5 west green labyrinth)
  addJewelZone('hedgeMaze', [-8.0, 5.6, -0.3], () => {
    const b1 = new THREE.BoxGeometry(3.2, 0.95, 2.5);
    b1.translate(0, 0.48, 0);
    const towerM = new THREE.CylinderGeometry(0.62, 0.72, 1.65, 8);
    towerM.translate(0, 0.82, 0);
    const g = mergeGeometries([normalizeForMerge(b1), normalizeForMerge(towerM)], false);
    return { geo: g, origHex: 0x3ea852, padR: 2.3, labelYOff: 2.2, screenOff: [-34, -10] };
  });

  // 6. Mirror Maze (L5 east prismatic crystal pavilion)
  addJewelZone('mirrorMaze', [8.0, 5.6, -0.3], () => {
    const prism = new THREE.CylinderGeometry(1.75, 1.9, 1.55, 6);
    prism.translate(0, 0.78, 0);
    return { geo: normalizeForMerge(prism), origHex: 0x9b7ee8, padR: 2.3, labelYOff: 2.2, screenOff: [34, -10] };
  });

  // 7. Walking Net (L5 north-west sky net)
  addJewelZone('walkingNet', [-5.4, 6.2, -5.8], () => {
    const net = new THREE.BoxGeometry(3.8, 0.36, 1.7);
    net.rotateY(0.42);
    net.translate(0, 0.22, 0);
    return { geo: normalizeForMerge(net), origHex: 0xf4a83d, padR: 2.2, labelYOff: 1.9, screenOff: [-28, -28] };
  });

  // 8. Bouncing Net (L5 north-east trampoline dome net)
  addJewelZone('bouncingNet', [5.4, 6.2, -5.8], () => {
    const dome = new THREE.SphereGeometry(1.9, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
    dome.scale(1.1, 0.78, 1.0);
    return { geo: normalizeForMerge(dome), origHex: 0xf26e58, padR: 2.3, labelYOff: 2.1, screenOff: [28, -28] };
  });

  // 9. Changi Experience Studio (L4 front-right aviation pavilion)
  addJewelZone('ces', [7.8, 2.2, 6.0], () => {
    const hall = new THREE.BoxGeometry(3.6, 1.25, 2.4);
    hall.rotateY(-0.35);
    hall.translate(0, 0.62, 0);
    const wing = new THREE.BoxGeometry(2.9, 0.16, 0.7);
    wing.rotateY(-0.35);
    wing.translate(0, 1.55, 0);
    const g = mergeGeometries([normalizeForMerge(hall), normalizeForMerge(wing)], false);
    return { geo: g, origHex: 0x3b84e0, padR: 2.4, labelYOff: 2.2, screenOff: [28, 18] };
  });

  // Animated shimmering waterfall foam rings cascading down the Rain Vortex!
  const dropGeo = new THREE.TorusGeometry(1.38, 0.11, 5, 18);
  dropGeo.rotateX(Math.PI / 2);
  const dropMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
  });
  const drops: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const d = new THREE.Mesh(dropGeo, dropMat);
    d.position.y = 1.0 + i * 2.3;
    root.add(d);
    drops.push(d);
  }

  return {
    root,
    mode: 'place',
    placeId: venue.id,
    boundsRadius: 16.4,
    defaultCam: {
      azimuth: 0.1,
      polar: 1.08, // ~28° dramatic architectural hero angle showing glass doughnut + Rain Vortex + L5!
      distMult: 0.94,
      target: new THREE.Vector3(0, 3.2, 0.2),
    },
    anchors,
    pickables,
    applyTicket: (ticket: Ticket, selectedId: string | null) => {
      for (let i = 0; i < zoneVisuals.length; i++) {
        const zv = zoneVisuals[i];
        const a = accessOf(zv.zone, ticket);
        applyZoneAccessVisuals(zv, a, ticket.color, selectedId === zv.zone.id);
        anchors[i].access = a;
      }
    },
    tick: (elapsed: number, dt: number) => {
      sea.tick(elapsed);
      for (const lm of ownedLandmarks) lm.tick?.(elapsed);
      for (let i = 0; i < drops.length; i++) {
        const phase = (elapsed * 1.2 + i * 0.25) % 1;
        drops[i].position.y = 7.5 - phase * 6.9;
        drops[i].scale.setScalar(0.82 + phase * 0.52);
      }
      const lerpK = Math.min(1, dt * 8.5);
      for (const zv of zoneVisuals) {
        if (Math.abs(zv.currentY - zv.targetY) > 0.002) {
          zv.currentY += (zv.targetY - zv.currentY) * lerpK;
          if (zv.slabMesh) zv.slabMesh.position.y = zv.currentY;
          if (zv.borderMesh) zv.borderMesh.position.y = zv.currentY + 0.12;
        }
        if (zv.beaconRing && zv.beaconRing.visible) {
          zv.beaconRing.scale.setScalar(0.92 + 0.16 * Math.sin(elapsed * 2.8));
        }
        if (zv.glowBeam && zv.glowBeam.visible) {
          const bp = 0.94 + 0.08 * Math.sin(elapsed * 2.4 + zv.anchorPos.x);
          zv.glowBeam.scale.set(bp, 1.0, bp);
        }
      }
    },
    dispose: () => {
      sea.dispose();
      for (const lm of ownedLandmarks) lm.dispose();
      disposeGroupResources(root);
    },
  };
}

export function buildPlaceScene(venue: Venue, quality: QualityTier): BuiltScene {
  if (!venue.real || venue.id === 'jewel') {
    return buildJewelDioramaScene(venue, quality);
  }
  return buildOsmPlaceScene(venue, quality);
}
