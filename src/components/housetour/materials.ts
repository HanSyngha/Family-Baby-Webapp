import * as THREE from 'three';
import { getCabinetTexture, getFloorTexture, getWallTexture } from './textures';
import type { FloorMaterialKey, WallMaterialKey } from './types';

/**
 * Shared cached PBR Material Library for zero-latency switching across all 5 properties.
 * Materials are compiled once and reused across scenes so GPU shader churn is zero.
 */

export interface MaterialPalette {
  floor: (key: FloorMaterialKey, repeatX: number, repeatY: number) => THREE.MeshStandardMaterial;
  wall: (key: WallMaterialKey) => THREE.MeshStandardMaterial;
  whiteGloss: THREE.MeshStandardMaterial;
  whiteMatte: THREE.MeshStandardMaterial;
  creamQuartz: THREE.MeshStandardMaterial;
  walnutDark: THREE.MeshStandardMaterial;
  honeyWood: THREE.MeshStandardMaterial;
  taupeCabinet: THREE.MeshStandardMaterial;
  darkMarble: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  cleanSteel: THREE.MeshStandardMaterial;
  wornSteel: THREE.MeshStandardMaterial;
  darkGlass: THREE.MeshPhysicalMaterial;
  clearGlass: THREE.MeshPhysicalMaterial;
  frostedGlass: THREE.MeshPhysicalMaterial;
  greenVesselGlass: THREE.MeshPhysicalMaterial;
  ceramicNew: THREE.MeshPhysicalMaterial;
  ceramicAged: THREE.MeshStandardMaterial;
  bidetPanel: THREE.MeshStandardMaterial;
  bidetLed: THREE.MeshStandardMaterial;
  blackGranite: THREE.MeshStandardMaterial;
  blackMetal: THREE.MeshStandardMaterial;
  bronzeMetal: THREE.MeshStandardMaterial;
  warmLed: THREE.MeshStandardMaterial;
  fabricGrey: THREE.MeshStandardMaterial;
  fabricCream: THREE.MeshStandardMaterial;
  fabricMagenta: THREE.MeshStandardMaterial;
  fabricCurtain: THREE.MeshStandardMaterial;
  fabricCurtainGold: THREE.MeshStandardMaterial;
  leatherTan: THREE.MeshStandardMaterial;
  leatherBlack: THREE.MeshStandardMaterial;
  leatherRed: THREE.MeshStandardMaterial;
  mattressWhite: THREE.MeshStandardMaterial;
  highlightRing: THREE.MeshBasicMaterial;
  dispose: () => void;
}

export function createMaterialPalette(): MaterialPalette {
  const floorCache = new Map<string, THREE.MeshStandardMaterial>();
  const wallCache = new Map<WallMaterialKey, THREE.MeshStandardMaterial>();
  const owned: THREE.Material[] = [];

  const reg = <T extends THREE.Material>(m: T): T => {
    owned.push(m);
    return m;
  };

  const floor = (key: FloorMaterialKey, repeatX: number, repeatY: number) => {
    const rx = Math.max(1, Math.round(repeatX * 2) / 2);
    const ry = Math.max(1, Math.round(repeatY * 2) / 2);
    const ck = `${key}:${rx}x${ry}`;
    const hit = floorCache.get(ck);
    if (hit) return hit;

    const baseTex = getFloorTexture(key);
    const tex = baseTex.clone();
    tex.repeat.set(rx, ry);
    tex.needsUpdate = true;

    const isPolished = key === 'marble_beige' || key === 'marble_white' || key === 'granite_black';
    const isWood = key === 'parquet_honey' || key === 'oak_light';
    const mat = reg(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: isPolished ? 0.18 : isWood ? 0.42 : key === 'deck_dark' ? 0.72 : 0.35,
        metalness: isPolished ? 0.06 : 0.02,
      }),
    );
    floorCache.set(ck, mat);
    return mat;
  };

  const wall = (key: WallMaterialKey) => {
    const hit = wallCache.get(key);
    if (hit) return hit;
    const tex = getWallTexture(key);
    const isTile =
      key === 'tile_subway_white' ||
      key === 'marble_white_bath' ||
      key === 'travertine_beige' ||
      key === 'travertine_fluted_brown';
    const mat = reg(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: key === 'tile_subway_white' ? 0.22 : isTile ? 0.34 : 0.85,
        metalness: 0.02,
      }),
    );
    wallCache.set(key, mat);
    return mat;
  };

  const whiteGloss = reg(new THREE.MeshStandardMaterial({ color: 0xf7f7f5, roughness: 0.22, metalness: 0.04 }));
  const whiteMatte = reg(new THREE.MeshStandardMaterial({ color: 0xf2f0eb, roughness: 0.72, metalness: 0.02 }));
  const creamQuartz = reg(new THREE.MeshStandardMaterial({ color: 0xe9e1d2, roughness: 0.25, metalness: 0.05 }));
  const walnutDark = reg(
    new THREE.MeshStandardMaterial({ map: getCabinetTexture('walnut'), roughness: 0.42, metalness: 0.05 }),
  );
  const honeyWood = reg(new THREE.MeshStandardMaterial({ color: 0xb67a44, roughness: 0.46, metalness: 0.04 }));
  const taupeCabinet = reg(new THREE.MeshStandardMaterial({ color: 0xafa79e, roughness: 0.38, metalness: 0.06 }));
  const darkMarble = reg(
    new THREE.MeshStandardMaterial({ map: getCabinetTexture('dark_marble'), roughness: 0.16, metalness: 0.08 }),
  );
  const chrome = reg(new THREE.MeshStandardMaterial({ color: 0xe2e6ea, roughness: 0.14, metalness: 0.92 }));
  const cleanSteel = reg(
    new THREE.MeshStandardMaterial({ map: getCabinetTexture('clean_steel'), roughness: 0.22, metalness: 0.82 }),
  );
  const wornSteel = reg(
    new THREE.MeshStandardMaterial({ map: getCabinetTexture('worn_oven'), roughness: 0.58, metalness: 0.52 }),
  );
  const darkGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x161b22,
      roughness: 0.08,
      metalness: 0.15,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.86,
    }),
  );
  const clearGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xdff2f8,
      roughness: 0.05,
      metalness: 0.05,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    }),
  );
  const frostedGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xeef4f5,
      roughness: 0.42,
      metalness: 0.02,
      transparent: true,
      opacity: 0.58,
    }),
  );
  const greenVesselGlass = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0x7fb5a8,
      roughness: 0.08,
      metalness: 0.08,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.72,
    }),
  );
  const ceramicNew = reg(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.09,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    }),
  );
  const ceramicAged = reg(
    new THREE.MeshStandardMaterial({
      color: 0xe8e3d6,
      roughness: 0.42,
      metalness: 0.02,
    }),
  );
  const bidetPanel = reg(new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.18, metalness: 0.1 }));
  const bidetLed = reg(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    }),
  );
  const blackGranite = reg(new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.2, metalness: 0.12 }));
  const blackMetal = reg(new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.42, metalness: 0.75 }));
  const bronzeMetal = reg(new THREE.MeshStandardMaterial({ color: 0x8d7654, roughness: 0.3, metalness: 0.78 }));
  const warmLed = reg(
    new THREE.MeshStandardMaterial({
      color: 0xfff2d6,
      emissive: 0xffd594,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    }),
  );
  const fabricGrey = reg(new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.9, metalness: 0.0 }));
  const fabricCream = reg(new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.92, metalness: 0.0 }));
  const fabricMagenta = reg(new THREE.MeshStandardMaterial({ color: 0xc2185b, roughness: 0.85, metalness: 0.0 }));
  const fabricCurtain = reg(
    new THREE.MeshStandardMaterial({ color: 0xb9aea1, roughness: 0.88, side: THREE.DoubleSide }),
  );
  const fabricCurtainGold = reg(
    new THREE.MeshStandardMaterial({ color: 0xc5b293, roughness: 0.84, side: THREE.DoubleSide }),
  );
  const leatherTan = reg(new THREE.MeshStandardMaterial({ color: 0xb69578, roughness: 0.48, metalness: 0.04 }));
  const leatherBlack = reg(new THREE.MeshStandardMaterial({ color: 0x262629, roughness: 0.42, metalness: 0.08 }));
  const leatherRed = reg(new THREE.MeshStandardMaterial({ color: 0x9e3b33, roughness: 0.46, metalness: 0.05 }));
  const mattressWhite = reg(new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.86, metalness: 0.0 }));
  const highlightRing = reg(
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
  );

  return {
    floor,
    wall,
    whiteGloss,
    whiteMatte,
    creamQuartz,
    walnutDark,
    honeyWood,
    taupeCabinet,
    darkMarble,
    chrome,
    cleanSteel,
    wornSteel,
    darkGlass,
    clearGlass,
    frostedGlass,
    greenVesselGlass,
    ceramicNew,
    ceramicAged,
    bidetPanel,
    bidetLed,
    blackGranite,
    blackMetal,
    bronzeMetal,
    warmLed,
    fabricGrey,
    fabricCream,
    fabricMagenta,
    fabricCurtain,
    fabricCurtainGold,
    leatherTan,
    leatherBlack,
    leatherRed,
    mattressWhite,
    highlightRing,
    dispose: () => {
      for (const m of owned) m.dispose();
    },
  };
}
