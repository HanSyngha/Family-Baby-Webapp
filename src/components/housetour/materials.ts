import * as THREE from 'three';
import {
  getCabinetPbrTextures,
  getContactShadowTexture,
  getExteriorBackdropTexture,
  getFabricWeavePbrTextures,
  getFloorPbrTextures,
  getWallArtTexture,
  getWallPbrTextures,
  getWovenRugPbrTextures,
  loadExteriorPanoramaTexture,
  loadPhotoSurfaceTexture,
} from './textures';
import type { ExteriorBackdropKey, FloorMaterialKey, WallMaterialKey } from './types';

/**
 * Shared cached Photorealistic ArchViz PBR Material Library.
 * Paired Albedo + BumpMap + RoughnessMap + tuned PMREM envMapIntensity for
 * crisp Unreal/V-Ray architectural photography fidelity at 60fps mobile WebGL2.
 */

export interface MaterialPalette {
  floor: (key: FloorMaterialKey, repeatX: number, repeatY: number) => THREE.MeshStandardMaterial;
  wall: (key: WallMaterialKey) => THREE.MeshStandardMaterial;
  exteriorPanorama: (url: string | null, fallbackKey: ExteriorBackdropKey) => THREE.MeshBasicMaterial;
  photoSurface: (url: string, roughness?: number, metalness?: number) => THREE.MeshStandardMaterial;
  whiteGloss: THREE.MeshStandardMaterial;
  whiteMatte: THREE.MeshStandardMaterial;
  creamQuartz: THREE.MeshStandardMaterial;
  walnutDark: THREE.MeshStandardMaterial;
  honeyWood: THREE.MeshStandardMaterial;
  woodOakLight: THREE.MeshStandardMaterial;
  taupeCabinet: THREE.MeshStandardMaterial;
  darkMarble: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  goldBrass: THREE.MeshStandardMaterial;
  cleanSteel: THREE.MeshStandardMaterial;
  wornSteel: THREE.MeshStandardMaterial;
  darkGlass: THREE.MeshPhysicalMaterial;
  clearGlass: THREE.MeshPhysicalMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  greenVesselGlass: THREE.MeshPhysicalMaterial;
  mirrorGlass: THREE.MeshStandardMaterial;
  ceramicNew: THREE.MeshPhysicalMaterial;
  ceramicAged: THREE.MeshStandardMaterial;
  bidetPanel: THREE.MeshStandardMaterial;
  bidetLed: THREE.MeshStandardMaterial;
  blackGranite: THREE.MeshStandardMaterial;
  blackMetal: THREE.MeshStandardMaterial;
  bronzeMetal: THREE.MeshStandardMaterial;
  warmLed: THREE.MeshStandardMaterial;
  ovenGlow: THREE.MeshStandardMaterial;
  waterFaucetGlow: THREE.MeshStandardMaterial;
  fabricGrey: THREE.MeshStandardMaterial;
  fabricCream: THREE.MeshStandardMaterial;
  fabricMagenta: THREE.MeshStandardMaterial;
  fabricCurtain: THREE.MeshStandardMaterial;
  fabricCurtainGold: THREE.MeshStandardMaterial;
  sheerCurtain: THREE.MeshPhysicalMaterial;
  leatherTan: THREE.MeshStandardMaterial;
  leatherBlack: THREE.MeshStandardMaterial;
  leatherRed: THREE.MeshStandardMaterial;
  mattressWhite: THREE.MeshStandardMaterial;
  rugWoven: THREE.MeshStandardMaterial;
  rugCream: THREE.MeshStandardMaterial;
  plantLeaf: THREE.MeshStandardMaterial;
  plantLeafDark: THREE.MeshStandardMaterial;
  ceramicPot: THREE.MeshStandardMaterial;
  artFrame: THREE.MeshStandardMaterial;
  artCanvas1: THREE.MeshStandardMaterial;
  artCanvas2: THREE.MeshStandardMaterial;
  artCanvas3: THREE.MeshStandardMaterial;
  towelWhite: THREE.MeshStandardMaterial;
  pillowAccent: THREE.MeshStandardMaterial;
  linenThrow: THREE.MeshStandardMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  highlightRing: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export function createMaterialPalette(): MaterialPalette {
  const floorCache = new Map<string, THREE.MeshStandardMaterial>();
  const wallCache = new Map<WallMaterialKey, THREE.MeshStandardMaterial>();
  const panoCache = new Map<string, THREE.MeshBasicMaterial>();
  const photoCache = new Map<string, THREE.MeshStandardMaterial>();
  const ownedMats: THREE.Material[] = [];
  const ownedClonedTex: THREE.Texture[] = [];

  const reg = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const cloneWithRepeat = (base: THREE.CanvasTexture, rx: number, ry: number): THREE.CanvasTexture => {
    const t = base.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    ownedClonedTex.push(t);
    return t;
  };

  const floor = (key: FloorMaterialKey, repeatX: number, repeatY: number) => {
    const rx = Math.max(1, Math.round(repeatX * 2) / 2);
    const ry = Math.max(1, Math.round(repeatY * 2) / 2);
    const ck = `${key}:${rx}x${ry}`;
    const hit = floorCache.get(ck);
    if (hit) return hit;

    const pbr = getFloorPbrTextures(key);
    const map = cloneWithRepeat(pbr.map, rx, ry);
    const bumpMap = cloneWithRepeat(pbr.bumpMap, rx, ry);
    const roughnessMap = cloneWithRepeat(pbr.roughnessMap, rx, ry);

    const isPolished = key === 'marble_beige' || key === 'marble_white' || key === 'granite_black';
    const isWood = key === 'parquet_honey' || key === 'oak_light';
    const isDeck = key === 'deck_dark';

    const mat = reg(
      new THREE.MeshStandardMaterial({
        map,
        bumpMap,
        bumpScale: isDeck ? 0.022 : isWood ? 0.011 : isPolished ? 0.008 : 0.013,
        roughnessMap,
        roughness: 1.0, // roughnessMap carries calibrated PBR values directly
        metalness: isPolished ? 0.08 : 0.02,
        envMapIntensity: isPolished ? 1.25 : isWood ? 0.85 : isDeck ? 0.52 : 0.92,
      }),
    );
    floorCache.set(ck, mat);
    return mat;
  };

  const wall = (key: WallMaterialKey) => {
    const hit = wallCache.get(key);
    if (hit) return hit;

    const pbr = getWallPbrTextures(key);
    const isFluted = key === 'travertine_fluted_brown';
    const isSubway = key === 'tile_subway_white';
    const isGlossBath = key === 'marble_white_bath' || isSubway;
    const isVenetian = key === 'venetian_taupe';

    const mat = reg(
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        bumpMap: pbr.bumpMap,
        bumpScale: isFluted ? 0.042 : isSubway ? 0.016 : isGlossBath ? 0.009 : isVenetian ? 0.007 : 0.005,
        roughnessMap: pbr.roughnessMap,
        roughness: 1.0,
        metalness: isGlossBath ? 0.05 : isFluted ? 0.04 : 0.01,
        envMapIntensity: isGlossBath ? 0.92 : isFluted ? 0.85 : isVenetian ? 0.62 : 0.4,
      }),
    );
    wallCache.set(key, mat);
    return mat;
  };

  const photoSurface = (url: string, roughness = 0.28, metalness = 0.22) => {
    const ck = `${url}|${roughness.toFixed(2)}|${metalness.toFixed(2)}`;
    const hit = photoCache.get(ck);
    if (hit) return hit;

    const map = loadPhotoSurfaceTexture(url);
    const mat = reg(
      new THREE.MeshStandardMaterial({
        map,
        color: 0xffffff,
        roughness,
        metalness,
        envMapIntensity: 0.72,
      }),
    );
    photoCache.set(ck, mat);
    return mat;
  };

  const exteriorPanorama = (url: string | null, fallbackKey: ExteriorBackdropKey) => {
    const ck = `${url ?? 'fallback'}|${fallbackKey}`;
    const hit = panoCache.get(ck);
    if (hit) return hit;

    // Start immediately with high-detail fallback so there is zero black frame while photo loads
    const initialTex = getExteriorBackdropTexture(fallbackKey);
    const mat = reg(
      new THREE.MeshBasicMaterial({
        map: initialTex,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      }),
    );

    if (url) {
      loadExteriorPanoramaTexture(url, fallbackKey, realTex => {
        mat.map = realTex;
        mat.needsUpdate = true;
      });
    }

    panoCache.set(ck, mat);
    return mat;
  };

  // Pre-cached shared tactile PBR sets
  const walnutPbr = getCabinetPbrTextures('walnut');
  const oakLightPbr = getCabinetPbrTextures('oak_light');
  const darkMarblePbr = getCabinetPbrTextures('dark_marble');
  const cleanSteelPbr = getCabinetPbrTextures('clean_steel');
  const wornSteelPbr = getCabinetPbrTextures('worn_oven');
  const honeyFloorPbr = getFloorPbrTextures('parquet_honey');
  const blackGranitePbr = getFloorPbrTextures('granite_black');
  const travertinePbr = getFloorPbrTextures('travertine_beige');
  const plasterPbr = getWallPbrTextures('plaster_white');
  const linenPbr = getFabricWeavePbrTextures('linen');
  const bouclePbr = getFabricWeavePbrTextures('boucle');
  const leatherPbr = getFabricWeavePbrTextures('leather');
  const rugWovenPbr = getWovenRugPbrTextures('warm_grey');
  const rugCreamPbr = getWovenRugPbrTextures('cream_boucle');

  const whiteGloss = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf3f2ee,
      roughness: 0.18,
      metalness: 0.04,
      envMapIntensity: 0.92,
    }),
  );
  const whiteMatte = reg(
    new THREE.MeshStandardMaterial({
      color: 0xefede7,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.003,
      roughness: 0.76,
      metalness: 0.01,
      envMapIntensity: 0.42,
    }),
  );
  const creamQuartz = reg(
    new THREE.MeshStandardMaterial({
      color: 0xeee7da,
      bumpMap: travertinePbr.bumpMap,
      bumpScale: 0.002,
      roughness: 0.2,
      metalness: 0.05,
      envMapIntensity: 1.1,
    }),
  );
  const walnutDark = reg(
    new THREE.MeshStandardMaterial({
      map: walnutPbr.map,
      bumpMap: walnutPbr.bumpMap,
      bumpScale: 0.008,
      roughnessMap: walnutPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.88,
    }),
  );
  const honeyWood = reg(
    new THREE.MeshStandardMaterial({
      color: 0xddbc96,
      map: honeyFloorPbr.map,
      bumpMap: honeyFloorPbr.bumpMap,
      bumpScale: 0.007,
      roughnessMap: honeyFloorPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.82,
    }),
  );
  const woodOakLight = reg(
    new THREE.MeshStandardMaterial({
      map: oakLightPbr.map,
      bumpMap: oakLightPbr.bumpMap,
      bumpScale: 0.008,
      roughnessMap: oakLightPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.8,
    }),
  );
  const taupeCabinet = reg(
    new THREE.MeshStandardMaterial({
      color: 0xb6afa5,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.002,
      roughness: 0.28,
      metalness: 0.06,
      envMapIntensity: 0.96,
    }),
  );
  const darkMarble = reg(
    new THREE.MeshStandardMaterial({
      map: darkMarblePbr.map,
      bumpMap: darkMarblePbr.bumpMap,
      bumpScale: 0.005,
      roughnessMap: darkMarblePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 1.35,
    }),
  );
  const chrome = reg(
    new THREE.MeshStandardMaterial({
      color: 0xeff3f7,
      roughness: 0.09,
      metalness: 0.96,
      envMapIntensity: 1.5,
    }),
  );
  const goldBrass = reg(
    new THREE.MeshStandardMaterial({
      color: 0xd0b06e,
      bumpMap: cleanSteelPbr.bumpMap,
      bumpScale: 0.003,
      roughness: 0.22,
      metalness: 0.9,
      envMapIntensity: 1.45,
    }),
  );
  const cleanSteel = reg(
    new THREE.MeshStandardMaterial({
      map: cleanSteelPbr.map,
      bumpMap: cleanSteelPbr.bumpMap,
      bumpScale: 0.004,
      roughnessMap: cleanSteelPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.86,
      envMapIntensity: 1.38,
    }),
  );
  const wornSteel = reg(
    new THREE.MeshStandardMaterial({
      map: wornSteelPbr.map,
      bumpMap: wornSteelPbr.bumpMap,
      bumpScale: 0.009,
      roughnessMap: wornSteelPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.56,
      envMapIntensity: 0.82,
    }),
  );
  const darkGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x141920,
      roughness: 0.05,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.88,
      envMapIntensity: 1.45,
    }),
  );
  const clearGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xe2f3fa,
      roughness: 0.04,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 0.9,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      envMapIntensity: 1.4,
    }),
  );
  const frostedGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xf0f5f7,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.004,
      roughness: 0.36,
      metalness: 0.02,
      transparent: true,
      opacity: 0.58,
      envMapIntensity: 1.05,
    }),
  );
  const greenVesselGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x76b4a4,
      roughness: 0.06,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.74,
      envMapIntensity: 1.4,
    }),
  );
  const mirrorGlass = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.04,
      metalness: 0.96,
      envMapIntensity: 1.5,
    }),
  );
  const ceramicNew = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.07,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.25,
    }),
  );
  const ceramicAged = reg(
    new THREE.MeshStandardMaterial({
      color: 0xe5dfd0,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.004,
      roughness: 0.44,
      metalness: 0.02,
      envMapIntensity: 0.72,
    }),
  );
  const bidetPanel = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf7f9fc,
      roughness: 0.14,
      metalness: 0.08,
      envMapIntensity: 1.1,
    }),
  );
  const bidetLed = reg(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.6,
      roughness: 0.18,
    }),
  );
  const blackGranite = reg(
    new THREE.MeshStandardMaterial({
      map: blackGranitePbr.map,
      bumpMap: blackGranitePbr.bumpMap,
      bumpScale: 0.005,
      roughnessMap: blackGranitePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.12,
      envMapIntensity: 1.32,
    }),
  );
  const blackMetal = reg(
    new THREE.MeshStandardMaterial({
      color: 0x212429,
      bumpMap: cleanSteelPbr.bumpMap,
      bumpScale: 0.003,
      roughness: 0.34,
      metalness: 0.8,
      envMapIntensity: 1.15,
    }),
  );
  const bronzeMetal = reg(
    new THREE.MeshStandardMaterial({
      color: 0x8f7755,
      bumpMap: cleanSteelPbr.bumpMap,
      bumpScale: 0.003,
      roughness: 0.26,
      metalness: 0.84,
      envMapIntensity: 1.35,
    }),
  );
  const warmLed = reg(
    new THREE.MeshStandardMaterial({
      color: 0xfff5de,
      emissive: 0xffd592,
      emissiveIntensity: 1.65,
      roughness: 0.18,
    }),
  );
  const ovenGlow = reg(
    new THREE.MeshStandardMaterial({
      color: 0xffe9bc,
      emissive: 0xffae42,
      emissiveIntensity: 1.9,
      roughness: 0.24,
    }),
  );
  const waterFaucetGlow = reg(
    new THREE.MeshStandardMaterial({
      color: 0xd8f3ff,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.95,
      roughness: 0.1,
      metalness: 0.1,
      transparent: true,
      opacity: 0.82,
      envMapIntensity: 1.25,
    }),
  );

  // Tactile woven textiles & upholstery
  const fabricGrey = reg(
    new THREE.MeshStandardMaterial({
      color: 0xa2a7ad,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.012,
      roughnessMap: linenPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.42,
    }),
  );
  const fabricCream = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf2ece1,
      map: bouclePbr.map,
      bumpMap: bouclePbr.bumpMap,
      bumpScale: 0.015,
      roughnessMap: bouclePbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.42,
    }),
  );
  const fabricMagenta = reg(
    new THREE.MeshStandardMaterial({
      color: 0xc21e5c,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.012,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.4,
    }),
  );
  const fabricCurtain = reg(
    new THREE.MeshStandardMaterial({
      color: 0xc3b8ab,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.011,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.42,
    }),
  );
  const fabricCurtainGold = reg(
    new THREE.MeshStandardMaterial({
      color: 0xcebc9e,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.011,
      roughness: 0.82,
      metalness: 0.04,
      side: THREE.DoubleSide,
      envMapIntensity: 0.5,
    }),
  );
  const sheerCurtain = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xfdfcf9,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.005,
      roughness: 0.78,
      metalness: 0.0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
      envMapIntensity: 0.55,
    }),
  );
  const leatherTan = reg(
    new THREE.MeshStandardMaterial({
      color: 0xb99676,
      map: leatherPbr.map,
      bumpMap: leatherPbr.bumpMap,
      bumpScale: 0.01,
      roughnessMap: leatherPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 0.9,
    }),
  );
  const leatherBlack = reg(
    new THREE.MeshStandardMaterial({
      color: 0x26272b,
      map: leatherPbr.map,
      bumpMap: leatherPbr.bumpMap,
      bumpScale: 0.01,
      roughnessMap: leatherPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 0.95,
    }),
  );
  const leatherRed = reg(
    new THREE.MeshStandardMaterial({
      color: 0xa23c34,
      map: leatherPbr.map,
      bumpMap: leatherPbr.bumpMap,
      bumpScale: 0.01,
      roughnessMap: leatherPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
      envMapIntensity: 0.9,
    }),
  );
  const mattressWhite = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf7f7f5,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.009,
      roughness: 0.88,
      metalness: 0.0,
      envMapIntensity: 0.38,
    }),
  );

  // New ArchViz interior dressing materials
  const rugWoven = reg(
    new THREE.MeshStandardMaterial({
      map: rugWovenPbr.map,
      bumpMap: rugWovenPbr.bumpMap,
      bumpScale: 0.022,
      roughnessMap: rugWovenPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const rugCream = reg(
    new THREE.MeshStandardMaterial({
      map: rugCreamPbr.map,
      bumpMap: rugCreamPbr.bumpMap,
      bumpScale: 0.024,
      roughnessMap: rugCreamPbr.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const plantLeaf = reg(
    new THREE.MeshStandardMaterial({
      color: 0x3b6e3f,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.005,
      roughness: 0.42,
      metalness: 0.02,
      side: THREE.DoubleSide,
      envMapIntensity: 0.72,
    }),
  );
  const plantLeafDark = reg(
    new THREE.MeshStandardMaterial({
      color: 0x244a2b,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.005,
      roughness: 0.36,
      metalness: 0.03,
      side: THREE.DoubleSide,
      envMapIntensity: 0.78,
    }),
  );
  const ceramicPot = reg(
    new THREE.MeshStandardMaterial({
      color: 0xe3ddd2,
      bumpMap: plasterPbr.bumpMap,
      bumpScale: 0.006,
      roughness: 0.58,
      metalness: 0.03,
      envMapIntensity: 0.78,
    }),
  );
  const artFrame = reg(
    new THREE.MeshStandardMaterial({
      color: 0x2a2520,
      roughness: 0.32,
      metalness: 0.32,
      envMapIntensity: 1.0,
    }),
  );
  const artCanvas1 = reg(
    new THREE.MeshStandardMaterial({
      map: getWallArtTexture(1),
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.004,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const artCanvas2 = reg(
    new THREE.MeshStandardMaterial({
      map: getWallArtTexture(2),
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.004,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const artCanvas3 = reg(
    new THREE.MeshStandardMaterial({
      map: getWallArtTexture(3),
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.004,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.35,
    }),
  );
  const towelWhite = reg(
    new THREE.MeshStandardMaterial({
      color: 0xf7f5f0,
      map: bouclePbr.map,
      bumpMap: bouclePbr.bumpMap,
      bumpScale: 0.018,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.32,
    }),
  );
  const pillowAccent = reg(
    new THREE.MeshStandardMaterial({
      color: 0xb96a4a,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.013,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.38,
    }),
  );
  const linenThrow = reg(
    new THREE.MeshStandardMaterial({
      color: 0xd8ccb9,
      map: linenPbr.map,
      bumpMap: linenPbr.bumpMap,
      bumpScale: 0.014,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.35,
    }),
  );
  const contactShadow = reg(
    new THREE.MeshBasicMaterial({
      color: 0x16120e,
      alphaMap: getContactShadowTexture(),
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  const highlightRing = reg(
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
  );

  return {
    floor,
    wall,
    exteriorPanorama,
    photoSurface,
    whiteGloss,
    whiteMatte,
    creamQuartz,
    walnutDark,
    honeyWood,
    woodOakLight,
    taupeCabinet,
    darkMarble,
    chrome,
    goldBrass,
    cleanSteel,
    wornSteel,
    darkGlass,
    clearGlass,
    frostedGlass,
    greenVesselGlass,
    mirrorGlass,
    ceramicNew,
    ceramicAged,
    bidetPanel,
    bidetLed,
    blackGranite,
    blackMetal,
    bronzeMetal,
    warmLed,
    ovenGlow,
    waterFaucetGlow,
    fabricGrey,
    fabricCream,
    fabricMagenta,
    fabricCurtain,
    fabricCurtainGold,
    sheerCurtain,
    leatherTan,
    leatherBlack,
    leatherRed,
    mattressWhite,
    rugWoven,
    rugCream,
    plantLeaf,
    plantLeafDark,
    ceramicPot,
    artFrame,
    artCanvas1,
    artCanvas2,
    artCanvas3,
    towelWhite,
    pillowAccent,
    linenThrow,
    contactShadow,
    highlightRing,
    dispose: () => {
      for (const m of ownedMats) m.dispose();
      for (const t of ownedClonedTex) t.dispose();
    },
  };
}
