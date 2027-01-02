import * as THREE from 'three';
import type { ExteriorBackdropKey, FloorMaterialKey, WallMaterialKey } from './types';

/**
 * Procedural PBR CanvasTexture generator with global caching.
 * Zero network fetches -> instant zero-latency property switching on mobile WebGL2.
 */

const textureCache = new Map<string, THREE.CanvasTexture>();

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic pseudo-random for crisp repeatable veining/grain
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMarbleTexture(
  baseHex: string,
  veinHex: string,
  groutHex: string,
  tiles: number,
  seed: number,
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  const rand = mulberry32(seed);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Soft cloudy stone patches
  for (let i = 0; i < 42; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 36 + rand() * 90;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
    grad.addColorStop(0, veinHex + '22');
    grad.addColorStop(1, veinHex + '00');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Subtle organic marble veins
  ctx.strokeStyle = veinHex + '40';
  for (let v = 0; v < 22; v++) {
    ctx.lineWidth = 0.8 + rand() * 2.1;
    ctx.beginPath();
    let x = rand() * 512;
    let y = rand() * 512;
    ctx.moveTo(x, y);
    for (let s = 0; s < 10; s++) {
      x += (rand() - 0.35) * 65;
      y += (rand() - 0.45) * 55;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Tile grout lines
  if (tiles > 0) {
    const step = 512 / tiles;
    ctx.strokeStyle = groutHex;
    ctx.lineWidth = 2;
    for (let i = 0; i <= tiles; i++) {
      const p = Math.round(i * step);
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }
  }
  return finalizeTex(c, 1, 1, true);
}

function buildWoodPlankTexture(
  baseRgb: [number, number, number],
  plankRows: number,
  seed: number,
  darkDeck = false,
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  const rand = mulberry32(seed);
  const rowH = 512 / plankRows;

  for (let r = 0; r < plankRows; r++) {
    const y = r * rowH;
    const cols = darkDeck ? 2 : 3;
    const offset = (r % 2) * (512 / (cols * 2));
    for (let col = -1; col <= cols; col++) {
      const x = col * (512 / cols) + offset;
      const w = 512 / cols;
      const tone = (rand() - 0.5) * 20;
      const cr = Math.max(0, Math.min(255, Math.round(baseRgb[0] + tone)));
      const cg = Math.max(0, Math.min(255, Math.round(baseRgb[1] + tone * 0.85)));
      const cb = Math.max(0, Math.min(255, Math.round(baseRgb[2] + tone * 0.65)));
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillRect(x, y, w, rowH);

      // Fine wood grain fibers
      ctx.strokeStyle = `rgba(42,24,10,${darkDeck ? 0.22 : 0.12})`;
      ctx.lineWidth = 1;
      for (let g = 0; g < 8; g++) {
        const gy = y + rand() * rowH;
        ctx.beginPath();
        ctx.moveTo(x, gy);
        ctx.bezierCurveTo(x + w * 0.33, gy + (rand() - 0.5) * 4, x + w * 0.66, gy + (rand() - 0.5) * 4, x + w, gy);
        ctx.stroke();
      }
      // End seam
      ctx.strokeStyle = darkDeck ? 'rgba(15,12,10,0.65)' : 'rgba(60,38,18,0.28)';
      ctx.lineWidth = darkDeck ? 3 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
    }
    // Horizontal groove
    ctx.strokeStyle = darkDeck ? 'rgba(12,10,8,0.78)' : 'rgba(65,42,20,0.32)';
    ctx.lineWidth = darkDeck ? 3.5 : 1.4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  return finalizeTex(c, 1, 1, true);
}

function buildFlutedTravertineTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  const rand = mulberry32(902);
  ctx.fillStyle = '#8b6d55';
  ctx.fillRect(0, 0, 512, 512);
  // Horizontal fluted ribs (signature Corals Master Bath marble!)
  for (let y = 0; y < 512; y += 8) {
    const shade = Math.round((rand() - 0.5) * 14);
    ctx.fillStyle = `rgb(${152 + shade},${122 + shade},${98 + shade})`;
    ctx.fillRect(0, y, 512, 4);
    ctx.fillStyle = `rgb(${112 + shade},${87 + shade},${68 + shade})`;
    ctx.fillRect(0, y + 4, 512, 4);
  }
  // Organic veining across flutes
  ctx.strokeStyle = 'rgba(235,218,198,0.24)';
  for (let i = 0; i < 24; i++) {
    ctx.lineWidth = 1 + rand() * 2;
    ctx.beginPath();
    const y0 = rand() * 512;
    ctx.moveTo(0, y0);
    ctx.bezierCurveTo(170, y0 + (rand() - 0.5) * 28, 340, y0 + (rand() - 0.5) * 28, 512, y0 + (rand() - 0.5) * 16);
    ctx.stroke();
  }
  return finalizeTex(c, 1, 1, true);
}

function buildSubwayTileTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#f6f7f5';
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = '#d5dad9';
  ctx.lineWidth = 2.5;
  const rows = 8;
  const cols = 4;
  const rh = 512 / rows;
  const cw = 512 / cols;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
    const off = (r % 2) * (cw / 2);
    for (let col = 0; col <= cols; col++) {
      const x = (col * cw + off) % 512;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rh);
      ctx.stroke();
    }
  }
  return finalizeTex(c, 1, 1, true);
}

function buildPlasterTexture(baseHex: string, speckHex: string, seed: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const rand = mulberry32(seed);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 180; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 8 + rand() * 28;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, speckHex + '16');
    g.addColorStop(1, speckHex + '00');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return finalizeTex(c, 1, 1, true);
}

export function getFloorTexture(key: FloorMaterialKey): THREE.CanvasTexture {
  const cacheKey = `floor:${key}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  let tex: THREE.CanvasTexture;
  switch (key) {
    case 'marble_beige':
      tex = buildMarbleTexture('#ddd0ba', '#b39d7b', '#c4b59c', 2, 101);
      break;
    case 'marble_white':
      tex = buildMarbleTexture('#eeece7', '#c5c1b8', '#d7d4ce', 2, 102);
      break;
    case 'parquet_honey':
      tex = buildWoodPlankTexture([188, 134, 78], 10, 103, false);
      break;
    case 'oak_light':
      tex = buildWoodPlankTexture([196, 166, 128], 6, 104, false);
      break;
    case 'granite_black':
      tex = buildMarbleTexture('#22262b', '#4d5560', '#13161a', 2, 105);
      break;
    case 'travertine_beige':
      tex = buildMarbleTexture('#d6c2a5', '#a98d6a', '#bda788', 2, 106);
      break;
    case 'deck_dark':
      tex = buildWoodPlankTexture([78, 66, 56], 8, 107, true);
      break;
    case 'tile_kitchen_cream':
      tex = buildMarbleTexture('#dfd8cd', '#bfb6a8', '#b8afa2', 3, 108);
      break;
    case 'tile_grey_matte':
    default:
      tex = buildMarbleTexture('#c9c7c2', '#a8a59e', '#b0ada6', 2, 109);
      break;
  }
  textureCache.set(cacheKey, tex);
  return tex;
}

export function getWallTexture(key: WallMaterialKey): THREE.CanvasTexture {
  const cacheKey = `wall:${key}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  let tex: THREE.CanvasTexture;
  switch (key) {
    case 'plaster_white':
      tex = buildPlasterTexture('#f5f4f0', '#dad6cc', 201);
      break;
    case 'plaster_warm':
      tex = buildPlasterTexture('#f1ece2', '#cfc4b0', 202);
      break;
    case 'venetian_taupe':
      tex = buildPlasterTexture('#cdc5b9', '#9d9385', 203);
      break;
    case 'tile_subway_white':
      tex = buildSubwayTileTexture();
      break;
    case 'travertine_beige':
      tex = buildMarbleTexture('#d8c4a7', '#a88c68', '#bfa98a', 2, 205);
      break;
    case 'travertine_fluted_brown':
      tex = buildFlutedTravertineTexture();
      break;
    case 'marble_white_bath':
      tex = buildMarbleTexture('#edeae4', '#bcb7ae', '#d5d2cc', 2, 207);
      break;
    case 'concrete_shelter':
    default:
      tex = buildPlasterTexture('#e2e1dd', '#b8b7b2', 208);
      break;
  }
  textureCache.set(cacheKey, tex);
  return tex;
}

export function getCabinetTexture(style: 'walnut' | 'worn_oven' | 'clean_steel' | 'dark_marble'): THREE.CanvasTexture {
  const cacheKey = `cab:${style}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  let tex: THREE.CanvasTexture;
  if (style === 'walnut') {
    tex = buildWoodPlankTexture([74, 52, 38], 4, 301, false);
  } else if (style === 'dark_marble') {
    tex = buildMarbleTexture('#4c4946', '#9a846e', '#3a3836', 0, 302);
  } else if (style === 'worn_oven') {
    const [c, ctx] = makeCanvas(256, 256);
    const rand = mulberry32(303);
    ctx.fillStyle = '#9b9a94';
    ctx.fillRect(0, 0, 256, 256);
    // Horizontal brushed lines + aged patina/scuffs
    for (let y = 0; y < 256; y += 2) {
      ctx.fillStyle = `rgba(60,55,46,${0.04 + rand() * 0.08})`;
      ctx.fillRect(0, y, 256, 1);
    }
    for (let i = 0; i < 30; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 10 + rand() * 30;
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, 'rgba(92,78,52,0.28)');
      g.addColorStop(1, 'rgba(92,78,52,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    tex = finalizeTex(c, 1, 1, true);
  } else {
    const [c, ctx] = makeCanvas(256, 256);
    const rand = mulberry32(304);
    ctx.fillStyle = '#d8dde2';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y++) {
      ctx.fillStyle = `rgba(255,255,255,${rand() * 0.14})`;
      ctx.fillRect(0, y, 256, 1);
    }
    tex = finalizeTex(c, 1, 1, true);
  }
  textureCache.set(cacheKey, tex);
  return tex;
}

/**
 * Painted 360° exterior panorama strip tailored to each Keppel Bay unit's actual photographed view!
 */
export function getExteriorBackdropTexture(key: ExteriorBackdropKey): THREE.CanvasTexture {
  const cacheKey = `backdrop:${key}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(1024, 512);
  const rand = mulberry32(key.length * 997 + 42);

  // Tropical Singapore sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, 270);
  sky.addColorStop(0, key === 'construction_west' ? '#6aa5e8' : '#4a93df');
  sky.addColorStop(0.65, '#9ed0f5');
  sky.addColorStop(1, '#dceefb');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 280);

  // Soft cumulus clouds
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  for (let i = 0; i < 24; i++) {
    const cx = rand() * 1024;
    const cy = 45 + rand() * 140;
    const rx = 28 + rand() * 68;
    const ry = 12 + rand() * 24;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (key === 'lagoon_blocks') {
    // Caribbean #1: Turquoise water inlet + white/teal neighboring blocks + lush Mount Faber hill
    ctx.fillStyle = '#3b7b57';
    ctx.beginPath();
    ctx.moveTo(0, 270);
    for (let x = 0; x <= 1024; x += 64) {
      ctx.lineTo(x, 225 + Math.sin(x * 0.012) * 26);
    }
    ctx.lineTo(1024, 320);
    ctx.lineTo(0, 320);
    ctx.fill();

    // Neighboring Caribbean white/teal mid-rise blocks
    for (let i = 0; i < 9; i++) {
      const bx = 40 + i * 112 + (rand() - 0.5) * 20;
      const bw = 64 + rand() * 26;
      const bh = 115 + rand() * 45;
      ctx.fillStyle = '#eaf0ee';
      ctx.fillRect(bx, 310 - bh, bw, bh);
      ctx.fillStyle = '#5da49a';
      for (let fy = 310 - bh + 12; fy < 305; fy += 16) {
        ctx.fillRect(bx + 6, fy, bw - 12, 8);
      }
    }
    // Turquoise waterway lagoon below
    const water = ctx.createLinearGradient(0, 315, 0, 512);
    water.addColorStop(0, '#44b3b8');
    water.addColorStop(1, '#1d7e89');
    ctx.fillStyle = water;
    ctx.fillRect(0, 315, 1024, 197);
    // Green tropical foliage border
    ctx.fillStyle = '#2d7a47';
    for (let i = 0; i < 45; i++) {
      ctx.beginPath();
      ctx.arc(rand() * 1024, 325 + rand() * 35, 14 + rand() * 22, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === 'pool_palms') {
    // Caribbean #2: Resort swimming pool, blue umbrellas, tall palm trees, neighboring condo blocks
    for (let i = 0; i < 8; i++) {
      const bx = 20 + i * 130;
      ctx.fillStyle = '#eef1ef';
      ctx.fillRect(bx, 165, 80, 155);
      ctx.fillStyle = '#8bb5b0';
      for (let fy = 178; fy < 310; fy += 18) {
        ctx.fillRect(bx + 8, fy, 64, 9);
      }
    }
    // Resort pool deck & bright blue pool
    ctx.fillStyle = '#dfd3be';
    ctx.fillRect(0, 315, 1024, 197);
    const pool = ctx.createLinearGradient(0, 335, 0, 480);
    pool.addColorStop(0, '#2bb8e6');
    pool.addColorStop(1, '#1184b8');
    ctx.fillStyle = pool;
    ctx.fillRect(60, 340, 900, 130);
    // Blue poolside umbrellas
    for (let i = 0; i < 9; i++) {
      const ux = 95 + i * 100;
      ctx.fillStyle = '#1b6dc8';
      ctx.beginPath();
      ctx.arc(ux, 355 + (i % 2) * 35, 16, Math.PI, 0);
      ctx.fill();
    }
    // Tall palm crowns
    for (let i = 0; i < 16; i++) {
      const px = 30 + i * 64 + (rand() - 0.5) * 16;
      ctx.strokeStyle = '#6c5a44';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(px, 440);
      ctx.lineTo(px + (rand() - 0.5) * 16, 250 + rand() * 45);
      ctx.stroke();
      ctx.fillStyle = '#2d8242';
      ctx.beginPath();
      ctx.ellipse(px, 265 + rand() * 25, 28, 16, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === 'reflections_courtyard') {
    // Reflections #1: Iconic curved glass towers, white villas, internal reflecting pool & lush gardens
    for (let i = 0; i < 5; i++) {
      const tx = 80 + i * 200;
      ctx.fillStyle = '#8fa4b4';
      ctx.beginPath();
      ctx.moveTo(tx, 310);
      ctx.quadraticCurveTo(tx + 15, 170, tx + 35, 55);
      ctx.lineTo(tx + 100, 65);
      ctx.quadraticCurveTo(tx + 85, 180, tx + 95, 310);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.5;
      for (let y = 75; y < 305; y += 14) {
        ctx.beginPath();
        ctx.moveTo(tx + 5, y);
        ctx.lineTo(tx + 95, y);
        ctx.stroke();
      }
    }
    // Low curved white villas + reflecting water
    ctx.fillStyle = '#eef2f4';
    ctx.fillRect(0, 265, 1024, 65);
    ctx.fillStyle = '#2a6f47';
    ctx.fillRect(0, 325, 1024, 65);
    ctx.fillStyle = '#4f8aa0';
    ctx.fillRect(0, 390, 1024, 122);
  } else if (key === 'construction_west') {
    // Reflections #2: High-floor West view — massive brown earthworks/BTO construction site + cranes + MBC skyline
    // Distant skyline (Mapletree Business City / Labrador)
    for (let i = 0; i < 14; i++) {
      const bx = 30 + i * 72;
      const bh = 55 + rand() * 70;
      ctx.fillStyle = i % 3 === 0 ? '#5c7288' : '#7a8e9f';
      ctx.fillRect(bx, 278 - bh, 42 + rand() * 18, bh);
    }
    // Earthwork & construction zone panorama
    const dirt = ctx.createLinearGradient(0, 280, 0, 512);
    dirt.addColorStop(0, '#c8a77e');
    dirt.addColorStop(0.5, '#b68f64');
    dirt.addColorStop(1, '#8c7456');
    ctx.fillStyle = dirt;
    ctx.fillRect(0, 280, 1024, 232);
    // Blue site warehouse & concrete walls
    ctx.fillStyle = '#2f6fc0';
    ctx.fillRect(360, 330, 160, 44);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(140, 380, 420, 16);
    // Tower cranes
    ctx.strokeStyle = '#d9532f';
    ctx.lineWidth = 3;
    for (const cx of [240, 560, 790]) {
      ctx.beginPath();
      ctx.moveTo(cx, 360);
      ctx.lineTo(cx, 230);
      ctx.lineTo(cx + 85, 215);
      ctx.stroke();
    }
    // Green fringe at bottom
    ctx.fillStyle = '#48883b';
    ctx.fillRect(0, 465, 1024, 47);
  } else {
    // Corals: Emerald Keppel Bay canal, Sentosa greenery, iconic Cable Car pylon & gondolas, curved waterfront blocks
    // Sentosa lush forested ridge
    ctx.fillStyle = '#2c7542';
    ctx.beginPath();
    ctx.moveTo(0, 275);
    for (let x = 0; x <= 1024; x += 48) {
      ctx.lineTo(x, 220 + Math.sin(x * 0.011 + 1.2) * 24);
    }
    ctx.lineTo(1024, 320);
    ctx.lineTo(0, 320);
    ctx.fill();

    // Cable car pylon & gondolas along ridge
    ctx.strokeStyle = '#3d4c55';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(490, 250);
    ctx.lineTo(490, 120);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40,55,68,0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 150);
    ctx.quadraticCurveTo(490, 120, 1024, 155);
    ctx.stroke();
    for (const gx of [210, 370, 620, 790]) {
      ctx.fillStyle = '#263442';
      ctx.fillRect(gx - 6, 140, 12, 10);
    }

    // Sleek Corals curved waterfront low-rise blocks on flanks
    for (const bx of [20, 110, 820, 910]) {
      ctx.fillStyle = '#dfe5e7';
      ctx.fillRect(bx, 185, 84, 130);
      ctx.fillStyle = '#5f7480';
      for (let fy = 198; fy < 308; fy += 20) {
        ctx.fillRect(bx + 6, fy, 72, 10);
      }
    }

    // Signature emerald-teal Keppel canal water
    const canal = ctx.createLinearGradient(0, 315, 0, 512);
    canal.addColorStop(0, '#36a89b');
    canal.addColorStop(0.6, '#238c84');
    canal.addColorStop(1, '#186c68');
    ctx.fillStyle = canal;
    ctx.fillRect(0, 315, 1024, 197);
    // Crisp waterfront boardwalk & railing
    ctx.fillStyle = '#b9c0c4';
    ctx.fillRect(0, 306, 1024, 14);
  }

  const tex = finalizeTex(c, 1, 1, true);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  textureCache.set(cacheKey, tex);
  return tex;
}
