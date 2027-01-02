import * as THREE from 'three';
import type { ExteriorBackdropKey, FloorMaterialKey, WallMaterialKey } from './types';

/**
 * Photorealistic ArchViz PBR CanvasTexture & Panorama Loader with global caching.
 * Generates paired 512x512 Albedo + BumpMap + RoughnessMap sets with crisp micro-detail
 * using fast native Canvas2D + tiled noise patterns (instant zero-latency mobile WebGL2).
 */

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const textureCache = new Map<string, THREE.CanvasTexture>();
const pbrCache = new Map<string, PbrTextureSet>();
const panoLoadedCache = new Map<string, THREE.Texture>();
const panoPendingCallbacks = new Map<string, Array<(tex: THREE.Texture) => void>>();
const photoSurfaceCache = new Map<string, THREE.Texture>();
const panoLoader = new THREE.TextureLoader();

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
  anisotropy = 8,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic PRNG for repeatable photorealistic veining, wood grain & stone pores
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

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

function gray(v: number): string {
  const b = clampByte(v);
  return `rgb(${b},${b},${b})`;
}

/** Fast tileable fine grain pattern (64x64 or 128x128) for micro-surface realism */
function makeNoisePattern(
  ctx: CanvasRenderingContext2D,
  size: number,
  seed: number,
  alphaScale: number,
  tint: 'mono' | 'warm' | 'cool' = 'mono',
  signed = true,
): CanvasPattern | null {
  const [nc, nctx] = makeCanvas(size, size);
  const img = nctx.createImageData(size, size);
  const data = img.data;
  const rand = mulberry32(seed);
  for (let i = 0; i < data.length; i += 4) {
    const v = rand();
    if (signed) {
      const bright = v > 0.5 ? 255 : 0;
      const strength = Math.abs(v - 0.5) * 2 * alphaScale;
      data[i] = tint === 'warm' ? Math.min(255, bright + 12) : bright;
      data[i + 1] = bright;
      data[i + 2] = tint === 'cool' ? Math.min(255, bright + 14) : bright;
      data[i + 3] = clampByte(strength * 255);
    } else {
      const g = clampByte(128 + (v - 0.5) * 255 * alphaScale);
      data[i] = g;
      data[i + 1] = g;
      data[i + 2] = g;
      data[i + 3] = 255;
    }
  }
  nctx.putImageData(img, 0, 0);
  return ctx.createPattern(nc, 'repeat');
}

function stampNoise(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  alphaScale: number,
  size = 96,
  tint: 'mono' | 'warm' | 'cool' = 'mono',
) {
  const pat = makeNoisePattern(ctx, size, seed, alphaScale, tint, true);
  if (!pat) return;
  ctx.save();
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Draws crisp recessed grout lines simultaneously on albedo, bump, and roughness canvases */
function drawTileGrout(
  aCtx: CanvasRenderingContext2D,
  bCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  tilesX: number,
  tilesY: number,
  groutHex: string,
  groutWidth: number,
  bevelStrength = 0.22,
  staggered = false,
) {
  if (tilesX <= 0 || tilesY <= 0) return;
  const W = 512;
  const H = 512;
  const stepX = W / tilesX;
  const stepY = H / tilesY;

  // Subtle tile-to-tile tonal variation & light bevel highlight
  for (let row = 0; row < tilesY; row++) {
    const y0 = row * stepY;
    const xOff = staggered && row % 2 === 1 ? stepX * 0.5 : 0;
    for (let col = -1; col <= tilesX; col++) {
      const x0 = col * stepX + xOff;
      // Top-left bevel highlight & bottom-right micro shadow on bump
      bCtx.strokeStyle = `rgba(255,255,255,${bevelStrength})`;
      bCtx.lineWidth = 2;
      bCtx.beginPath();
      bCtx.moveTo(x0 + groutWidth, y0 + stepY - groutWidth);
      bCtx.lineTo(x0 + groutWidth, y0 + groutWidth);
      bCtx.lineTo(x0 + stepX - groutWidth, y0 + groutWidth);
      bCtx.stroke();

      aCtx.strokeStyle = 'rgba(255,255,255,0.16)';
      aCtx.lineWidth = 1.2;
      aCtx.beginPath();
      aCtx.moveTo(x0 + groutWidth, y0 + stepY - groutWidth);
      aCtx.lineTo(x0 + groutWidth, y0 + groutWidth);
      aCtx.lineTo(x0 + stepX - groutWidth, y0 + groutWidth);
      aCtx.stroke();
    }
  }

  // Horizontal grout joints
  for (let row = 0; row <= tilesY; row++) {
    const y = Math.round(row * stepY);
    // Soft ambient shadow halo around joint
    aCtx.strokeStyle = 'rgba(28,24,20,0.22)';
    aCtx.lineWidth = groutWidth + 2.4;
    aCtx.beginPath();
    aCtx.moveTo(0, y);
    aCtx.lineTo(W, y);
    aCtx.stroke();

    aCtx.strokeStyle = groutHex;
    aCtx.lineWidth = groutWidth;
    aCtx.beginPath();
    aCtx.moveTo(0, y);
    aCtx.lineTo(W, y);
    aCtx.stroke();

    // Deep dark recess in bumpMap
    bCtx.strokeStyle = 'rgb(28,28,28)';
    bCtx.lineWidth = groutWidth + 1.5;
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(W, y);
    bCtx.stroke();

    // Rough matte mortar in roughnessMap (~0.88)
    rCtx.strokeStyle = 'rgb(226,226,226)';
    rCtx.lineWidth = groutWidth + 1.5;
    rCtx.beginPath();
    rCtx.moveTo(0, y);
    rCtx.lineTo(W, y);
    rCtx.stroke();
  }

  // Vertical grout joints
  for (let row = 0; row < tilesY; row++) {
    const y0 = Math.round(row * stepY);
    const y1 = Math.round((row + 1) * stepY);
    const xOff = staggered && row % 2 === 1 ? stepX * 0.5 : 0;
    for (let col = 0; col <= tilesX; col++) {
      const x = Math.round((col * stepX + xOff) % W);
      aCtx.strokeStyle = 'rgba(28,24,20,0.20)';
      aCtx.lineWidth = groutWidth + 2.2;
      aCtx.beginPath();
      aCtx.moveTo(x, y0);
      aCtx.lineTo(x, y1);
      aCtx.stroke();

      aCtx.strokeStyle = groutHex;
      aCtx.lineWidth = groutWidth;
      aCtx.beginPath();
      aCtx.moveTo(x, y0);
      aCtx.lineTo(x, y1);
      aCtx.stroke();

      bCtx.strokeStyle = 'rgb(28,28,28)';
      bCtx.lineWidth = groutWidth + 1.5;
      bCtx.beginPath();
      bCtx.moveTo(x, y0);
      bCtx.lineTo(x, y1);
      bCtx.stroke();

      rCtx.strokeStyle = 'rgb(226,226,226)';
      rCtx.lineWidth = groutWidth + 1.5;
      rCtx.beginPath();
      rCtx.moveTo(x, y0);
      rCtx.lineTo(x, y1);
      rCtx.stroke();
    }
  }
}

interface MarbleOptions {
  baseHex: string;
  cloudHex: string;
  veinHex: string;
  accentVeinHex?: string;
  groutHex: string;
  tiles: number;
  seed: number;
  baseRoughness: number; // 0..255
  roughnessSpread: number;
  speckleMode?: 'calcite' | 'granite' | 'travertine' | 'porcelain';
  groutWidth?: number;
}

/** Multi-layered organic marble, granite, travertine & porcelain PBR texture set (512x512) */
function buildStonePbrSet(opts: MarbleOptions): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(opts.seed);

  // Base fills
  aCtx.fillStyle = opts.baseHex;
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(168,168,168)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = gray(opts.baseRoughness);
  rCtx.fillRect(0, 0, 512, 512);

  // Slight per-tile tonal variation before veining (looks like real quarried slabs)
  if (opts.tiles > 0) {
    const step = 512 / opts.tiles;
    for (let ty = 0; ty < opts.tiles; ty++) {
      for (let tx = 0; tx < opts.tiles; tx++) {
        const delta = (rand() - 0.5) * 14;
        aCtx.fillStyle = delta > 0 ? `rgba(255,252,245,${delta / 255})` : `rgba(30,24,18,${-delta / 255})`;
        aCtx.fillRect(tx * step, ty * step, step, step);
        const rDelta = (rand() - 0.5) * opts.roughnessSpread;
        rCtx.fillStyle = gray(opts.baseRoughness + rDelta);
        rCtx.fillRect(tx * step, ty * step, step, step);
      }
    }
  }

  // Layer 1: Soft mineral clouds / tonal depth
  const isTravertine = opts.speckleMode === 'travertine';
  for (let i = 0; i < (isTravertine ? 56 : 48); i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    if (isTravertine) {
      // Sedimentary horizontal banding
      const rw = 90 + rand() * 180;
      const rh = 10 + rand() * 24;
      aCtx.save();
      aCtx.translate(x, y);
      aCtx.scale(1, rh / rw);
      const grad = aCtx.createRadialGradient(0, 0, 2, 0, 0, rw);
      grad.addColorStop(0, opts.cloudHex + '2c');
      grad.addColorStop(1, opts.cloudHex + '00');
      aCtx.fillStyle = grad;
      aCtx.fillRect(-rw, -rw, rw * 2, rw * 2);
      aCtx.restore();
    } else {
      const r = 38 + rand() * 115;
      const grad = aCtx.createRadialGradient(x, y, 2, x, y, r);
      grad.addColorStop(0, opts.cloudHex + '26');
      grad.addColorStop(0.6, opts.cloudHex + '0e');
      grad.addColorStop(1, opts.cloudHex + '00');
      aCtx.fillStyle = grad;
      aCtx.fillRect(x - r, y - r, r * 2, r * 2);

      // Subtle gloss modulation in roughnessMap
      const rGrad = rCtx.createRadialGradient(x, y, 2, x, y, r);
      const rv = clampByte(opts.baseRoughness + (rand() - 0.5) * opts.roughnessSpread * 1.4);
      rGrad.addColorStop(0, `rgba(${rv},${rv},${rv},0.45)`);
      rGrad.addColorStop(1, `rgba(${rv},${rv},${rv},0)`);
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  // Layer 2: Multi-layered organic branching marble/stone veins
  if (opts.speckleMode !== 'porcelain' && opts.speckleMode !== 'granite') {
    const veinCount = isTravertine ? 32 : 24;
    for (let v = 0; v < veinCount; v++) {
      const isPrimary = v < 7;
      let x = rand() * 512;
      let y = rand() * 512;
      const dirX = isTravertine ? 1 : (rand() > 0.3 ? 1 : -1) * (0.65 + rand() * 0.65);
      const dirY = isTravertine ? (rand() - 0.5) * 0.22 : 0.35 + rand() * 0.7;

      const pts: Array<[number, number]> = [[x, y]];
      const steps = isPrimary ? 16 : 10;
      for (let s = 0; s < steps; s++) {
        x += dirX * (18 + rand() * 32) + (rand() - 0.5) * 26;
        y += dirY * (14 + rand() * 24) + (rand() - 0.5) * 22;
        pts.push([x, y]);
      }

      const drawCurve = (
        ctx: CanvasRenderingContext2D,
        stroke: string,
        width: number,
        offsetX = 0,
        offsetY = 0,
      ) => {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(pts[0][0] + offsetX, pts[0][1] + offsetY);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i][0] + pts[i + 1][0]) * 0.5 + offsetX;
          const my = (pts[i][1] + pts[i + 1][1]) * 0.5 + offsetY;
          ctx.quadraticCurveTo(pts[i][0] + offsetX, pts[i][1] + offsetY, mx, my);
        }
        ctx.stroke();
      };

      // Wide soft mineral halo
      drawCurve(aCtx, opts.veinHex + (isPrimary ? '1f' : '12'), isPrimary ? 9 + rand() * 7 : 4 + rand() * 3);
      // Mid organic vein body
      drawCurve(aCtx, opts.veinHex + (isPrimary ? '48' : '2c'), isPrimary ? 2.4 + rand() * 2.2 : 1.0 + rand() * 1.2);
      // Razor-crisp mineral fracture core + optional warm calcite accent
      if (isPrimary) {
        drawCurve(aCtx, (opts.accentVeinHex ?? opts.veinHex) + '66', 0.8 + rand() * 0.8, 1.2, -0.8);
        // Subtle hairline vein micro-indentation in bumpMap & slightly higher roughness in mineral fissure
        drawCurve(bCtx, 'rgba(130,130,130,0.45)', 1.5);
        drawCurve(rCtx, 'rgba(145,145,145,0.35)', 2.4);
      }

      // Delicate capillary offshoots from primary veins
      if (isPrimary && pts.length > 6) {
        const bIdx = 3 + Math.floor(rand() * (pts.length - 5));
        let bx = pts[bIdx][0];
        let by = pts[bIdx][1];
        aCtx.strokeStyle = opts.veinHex + '38';
        aCtx.lineWidth = 0.8 + rand() * 0.7;
        aCtx.beginPath();
        aCtx.moveTo(bx, by);
        for (let k = 0; k < 5; k++) {
          bx += (rand() - 0.35) * 34;
          by += (rand() - 0.4) * 30;
          aCtx.lineTo(bx, by);
        }
        aCtx.stroke();
      }
    }
  }

  // Layer 3: Stone-specific micro-speckle, crystalline flecks, or travertine pores
  if (opts.speckleMode === 'granite') {
    for (let i = 0; i < 1600; i++) {
      const sx = rand() * 512;
      const sy = rand() * 512;
      const sz = 0.8 + rand() * 2.4;
      const pick = rand();
      if (pick < 0.42) {
        aCtx.fillStyle = `rgba(175,186,200,${0.18 + rand() * 0.28})`;
        rCtx.fillStyle = 'rgba(22,22,22,0.5)';
      } else if (pick < 0.75) {
        aCtx.fillStyle = `rgba(76,84,96,${0.28 + rand() * 0.25})`;
        rCtx.fillStyle = 'rgba(72,72,72,0.35)';
      } else {
        aCtx.fillStyle = `rgba(225,215,195,${0.12 + rand() * 0.22})`;
        rCtx.fillStyle = 'rgba(18,18,18,0.6)';
      }
      aCtx.fillRect(sx, sy, sz, sz);
      rCtx.fillRect(sx, sy, sz, sz);
      bCtx.fillStyle = pick > 0.5 ? 'rgba(205,205,205,0.22)' : 'rgba(120,120,120,0.22)';
      bCtx.fillRect(sx, sy, sz, sz);
    }
  } else if (opts.speckleMode === 'travertine') {
    // Characteristic elongated travertine mineral pores
    for (let i = 0; i < 320; i++) {
      const px = rand() * 512;
      const py = rand() * 512;
      const pw = 3 + rand() * 14;
      const ph = 1 + rand() * 2.2;
      aCtx.fillStyle = `rgba(92,74,54,${0.12 + rand() * 0.18})`;
      aCtx.fillRect(px, py, pw, ph);
      bCtx.fillStyle = `rgba(76,76,76,${0.32 + rand() * 0.28})`;
      bCtx.fillRect(px, py, pw, ph);
      rCtx.fillStyle = `rgba(210,210,210,${0.35 + rand() * 0.25})`;
      rCtx.fillRect(px, py, pw, ph);
    }
  } else if (opts.speckleMode === 'porcelain') {
    // Fine porcelain mineral fleck
    for (let i = 0; i < 750; i++) {
      const sx = rand() * 512;
      const sy = rand() * 512;
      const sz = 0.8 + rand() * 1.8;
      aCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(95,88,80,0.11)';
      aCtx.fillRect(sx, sy, sz, sz);
    }
  } else {
    // Subtle marble calcite crystal shimmer flecks
    for (let i = 0; i < 340; i++) {
      const sx = rand() * 512;
      const sy = rand() * 512;
      const sz = 0.8 + rand() * 1.8;
      aCtx.fillStyle = rand() > 0.45 ? 'rgba(255,253,248,0.14)' : 'rgba(105,94,82,0.09)';
      aCtx.fillRect(sx, sy, sz, sz);
    }
  }

  // Fast micro-grain overlay on all 3 channels
  stampNoise(aCtx, 512, 512, opts.seed + 11, 0.04, 96, 'warm');
  stampNoise(bCtx, 512, 512, opts.seed + 17, 0.075, 96, 'mono');
  stampNoise(rCtx, 512, 512, opts.seed + 23, 0.06, 96, 'mono');

  // Layer 4: Crisp recessed tile grout
  if (opts.tiles > 0) {
    drawTileGrout(aCtx, bCtx, rCtx, opts.tiles, opts.tiles, opts.groutHex, opts.groutWidth ?? 2.4, 0.25, false);
  }

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

interface WoodPlankOptions {
  baseRgb: [number, number, number];
  plankRows: number;
  cols: number;
  seed: number;
  darkDeck?: boolean;
  vertical?: boolean;
  baseRoughness?: number;
}

/** Staggered wood planks with cathedral grain curves, knots, beveled seams & satin roughness variation */
function buildWoodPbrSet(opts: WoodPlankOptions): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(opts.seed);

  const isDeck = !!opts.darkDeck;
  const baseRough = opts.baseRoughness ?? (isDeck ? 184 : 104);

  aCtx.fillStyle = `rgb(${opts.baseRgb[0]},${opts.baseRgb[1]},${opts.baseRgb[2]})`;
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(162,162,162)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = gray(baseRough);
  rCtx.fillRect(0, 0, 512, 512);

  // If vertical wood (walnut cabinet veneer), rotate canvas coordinate system 90°
  if (opts.vertical) {
    for (const ctx of [aCtx, bCtx, rCtx]) {
      ctx.save();
      ctx.translate(512, 0);
      ctx.rotate(Math.PI * 0.5);
    }
  }

  const rowH = 512 / opts.plankRows;
  const plankW = 512 / opts.cols;

  for (let r = 0; r < opts.plankRows; r++) {
    const y = r * rowH;
    // Golden-ratio stagger so seams never align artificially
    const offset = ((r * 0.37) % 1) * plankW;

    for (let col = -1; col <= opts.cols; col++) {
      const x = col * plankW + offset;
      const tone = (rand() - 0.5) * (isDeck ? 18 : 26);
      const warmShift = (rand() - 0.5) * 8;
      const cr = clampByte(opts.baseRgb[0] + tone + warmShift * 0.6);
      const cg = clampByte(opts.baseRgb[1] + tone * 0.82);
      const cb = clampByte(opts.baseRgb[2] + tone * 0.58 - warmShift * 0.4);

      // Clip inside plank so cathedral grain & knots stop cleanly at plank seams
      for (const ctx of [aCtx, bCtx, rCtx]) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, plankW, rowH);
        ctx.clip();
      }

      // Subtle lengthwise plank gradient (natural sapwood/heartwood shift)
      const pGrad = aCtx.createLinearGradient(x, y, x + plankW, y + rowH);
      pGrad.addColorStop(0, `rgb(${clampByte(cr + 7)},${clampByte(cg + 5)},${clampByte(cb + 3)})`);
      pGrad.addColorStop(0.55, `rgb(${cr},${cg},${cb})`);
      pGrad.addColorStop(1, `rgb(${clampByte(cr - 8)},${clampByte(cg - 6)},${clampByte(cb - 4)})`);
      aCtx.fillStyle = pGrad;
      aCtx.fillRect(x, y, plankW, rowH);

      // Per-plank sheen variation in roughnessMap
      const plankRough = clampByte(baseRough + (rand() - 0.5) * 26);
      rCtx.fillStyle = gray(plankRough);
      rCtx.fillRect(x, y, plankW, rowH);

      // Cathedral wood grain arches (realistic concentric growth rings sliced lengthwise)
      const hasCathedral = !isDeck && rand() > 0.25;
      if (hasCathedral) {
        const archX = x + plankW * (0.2 + rand() * 0.6);
        const archY = y + rowH * (0.25 + rand() * 0.5);
        const rings = 5 + Math.floor(rand() * 5);
        for (let k = 1; k <= rings; k++) {
          const rx = k * (plankW * 0.16);
          const ry = k * (rowH * 0.15);
          aCtx.strokeStyle = `rgba(${clampByte(cr - 52)},${clampByte(cg - 42)},${clampByte(cb - 28)},${0.13 + (k % 2) * 0.06})`;
          aCtx.lineWidth = 1.1 + rand() * 1.1;
          aCtx.beginPath();
          aCtx.ellipse(archX, archY, rx, ry, (rand() - 0.5) * 0.08, 0, Math.PI * 2);
          aCtx.stroke();

          bCtx.strokeStyle = 'rgba(134,134,134,0.22)';
          bCtx.lineWidth = 1.0;
          bCtx.beginPath();
          bCtx.ellipse(archX, archY, rx, ry, 0, 0, Math.PI * 2);
          bCtx.stroke();
        }
      }

      // Fine longitudinal grain fibers + open wood pores
      const fiberCount = isDeck ? 16 : 22;
      for (let g = 0; g < fiberCount; g++) {
        const gy = y + (g / fiberCount) * rowH + (rand() - 0.5) * 2.5;
        const dark = rand() > 0.35;
        const bend = (rand() - 0.5) * (isDeck ? 2.5 : 6.5);
        aCtx.strokeStyle = dark
          ? `rgba(38,21,8,${isDeck ? 0.26 : 0.16})`
          : `rgba(246,222,188,${isDeck ? 0.06 : 0.11})`;
        aCtx.lineWidth = 0.7 + rand() * 1.2;
        aCtx.beginPath();
        aCtx.moveTo(x, gy);
        aCtx.bezierCurveTo(x + plankW * 0.33, gy + bend, x + plankW * 0.66, gy - bend * 0.7, x + plankW, gy + bend * 0.3);
        aCtx.stroke();

        // Fiber micro-relief in bump & roughness
        bCtx.strokeStyle = dark ? 'rgba(128,128,128,0.26)' : 'rgba(186,186,186,0.18)';
        bCtx.lineWidth = 0.9;
        bCtx.beginPath();
        bCtx.moveTo(x, gy);
        bCtx.bezierCurveTo(x + plankW * 0.33, gy + bend, x + plankW * 0.66, gy - bend * 0.7, x + plankW, gy + bend * 0.3);
        bCtx.stroke();

        rCtx.strokeStyle = dark ? 'rgba(165,165,165,0.22)' : 'rgba(84,84,84,0.18)';
        rCtx.lineWidth = 1.1;
        rCtx.beginPath();
        rCtx.moveTo(x, gy);
        rCtx.lineTo(x + plankW, gy);
        rCtx.stroke();
      }

      // Subtle natural wood knot accent (~22% of planks)
      if (!isDeck && rand() < 0.24) {
        const kx = x + plankW * (0.18 + rand() * 0.64);
        const ky = y + rowH * (0.25 + rand() * 0.5);
        const krx = 4 + rand() * 5;
        const kry = 2 + rand() * 2.5;
        const kGrad = aCtx.createRadialGradient(kx, ky, 0.5, kx, ky, krx);
        kGrad.addColorStop(0, 'rgba(34,18,7,0.72)');
        kGrad.addColorStop(0.55, 'rgba(66,38,18,0.34)');
        kGrad.addColorStop(1, 'rgba(66,38,18,0)');
        aCtx.save();
        aCtx.translate(kx, ky);
        aCtx.scale(1, kry / krx);
        aCtx.fillStyle = kGrad;
        aCtx.beginPath();
        aCtx.arc(0, 0, krx, 0, Math.PI * 2);
        aCtx.fill();
        aCtx.restore();

        bCtx.fillStyle = 'rgba(92,92,92,0.45)';
        bCtx.beginPath();
        bCtx.ellipse(kx, ky, krx * 0.7, kry * 0.7, 0, 0, Math.PI * 2);
        bCtx.fill();
      }

      // Subtle anti-slip deck micro-fluting on dark outdoor deck planks
      if (isDeck) {
        for (let dy = y + 6; dy < y + rowH - 5; dy += 6) {
          aCtx.fillStyle = 'rgba(18,14,10,0.18)';
          aCtx.fillRect(x, dy, plankW, 1.5);
          bCtx.fillStyle = 'rgba(95,95,95,0.45)';
          bCtx.fillRect(x, dy, plankW, 1.8);
        }
      }

      for (const ctx of [aCtx, bCtx, rCtx]) ctx.restore();

      // Vertical plank end-joint bevel & seam
      aCtx.strokeStyle = isDeck ? 'rgba(10,8,6,0.85)' : 'rgba(52,32,14,0.42)';
      aCtx.lineWidth = isDeck ? 3.5 : 1.5;
      aCtx.beginPath();
      aCtx.moveTo(x, y);
      aCtx.lineTo(x, y + rowH);
      aCtx.stroke();

      bCtx.strokeStyle = 'rgb(36,36,36)';
      bCtx.lineWidth = isDeck ? 4.5 : 2.2;
      bCtx.beginPath();
      bCtx.moveTo(x, y);
      bCtx.lineTo(x, y + rowH);
      bCtx.stroke();

      rCtx.strokeStyle = 'rgb(225,225,225)';
      rCtx.lineWidth = isDeck ? 4.0 : 2.0;
      rCtx.beginPath();
      rCtx.moveTo(x, y);
      rCtx.lineTo(x, y + rowH);
      rCtx.stroke();
    }

    // Horizontal plank groove + subtle chamfer highlight
    aCtx.strokeStyle = 'rgba(255,244,225,0.14)';
    aCtx.lineWidth = 1;
    aCtx.beginPath();
    aCtx.moveTo(0, y + (isDeck ? 3 : 1.8));
    aCtx.lineTo(512, y + (isDeck ? 3 : 1.8));
    aCtx.stroke();

    aCtx.strokeStyle = isDeck ? 'rgba(8,6,5,0.92)' : 'rgba(48,30,14,0.48)';
    aCtx.lineWidth = isDeck ? 4.8 : 1.8;
    aCtx.beginPath();
    aCtx.moveTo(0, y);
    aCtx.lineTo(512, y);
    aCtx.stroke();

    bCtx.strokeStyle = isDeck ? 'rgb(14,14,14)' : 'rgb(32,32,32)';
    bCtx.lineWidth = isDeck ? 6.0 : 2.5;
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(512, y);
    bCtx.stroke();

    rCtx.strokeStyle = 'rgb(232,232,232)';
    rCtx.lineWidth = isDeck ? 5.5 : 2.2;
    rCtx.beginPath();
    rCtx.moveTo(0, y);
    rCtx.lineTo(512, y);
    rCtx.stroke();
  }

  if (opts.vertical) {
    for (const ctx of [aCtx, bCtx, rCtx]) ctx.restore();
  }

  stampNoise(aCtx, 512, 512, opts.seed + 31, 0.032, 96, 'warm');
  stampNoise(bCtx, 512, 512, opts.seed + 37, 0.06, 96, 'mono');

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

/**
 * Signature Corals Master Bath horizontal fluted brown travertine/marble!
 * Crisp 3D horizontal ribbed profile with concave highlight/shadow depth + continuous organic marble veins.
 */
function buildFlutedTravertinePbrSet(): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(9021);

  const flutePitch = 16; // 32 crisp horizontal flutes across 512px -> zero aliasing on mobile, bold tactile 3D relief
  const count = Math.ceil(512 / flutePitch);

  for (let i = 0; i < count; i++) {
    const y0 = i * flutePitch;
    const bandShift = (rand() - 0.5) * 14;

    // Albedo gradient across each convex/fluted stone rib (top sunlit ridge -> warm mid-tone -> deep shadow valley)
    const aGrad = aCtx.createLinearGradient(0, y0, 0, y0 + flutePitch);
    aGrad.addColorStop(0.0, `rgb(${clampByte(92 + bandShift)},${clampByte(71 + bandShift)},${clampByte(55 + bandShift)})`);
    aGrad.addColorStop(0.18, `rgb(${clampByte(174 + bandShift)},${clampByte(143 + bandShift)},${clampByte(116 + bandShift)})`);
    aGrad.addColorStop(0.45, `rgb(${clampByte(154 + bandShift)},${clampByte(124 + bandShift)},${clampByte(98 + bandShift)})`);
    aGrad.addColorStop(0.78, `rgb(${clampByte(118 + bandShift)},${clampByte(92 + bandShift)},${clampByte(71 + bandShift)})`);
    aGrad.addColorStop(1.0, `rgb(${clampByte(72 + bandShift)},${clampByte(55 + bandShift)},${clampByte(42 + bandShift)})`);
    aCtx.fillStyle = aGrad;
    aCtx.fillRect(0, y0, 512, flutePitch);

    // High-contrast 3D sinusoidal bump ridge (250 at crown, 24 in shadow valley)
    const bGrad = bCtx.createLinearGradient(0, y0, 0, y0 + flutePitch);
    bGrad.addColorStop(0.0, 'rgb(24,24,24)');
    bGrad.addColorStop(0.28, 'rgb(220,220,220)');
    bGrad.addColorStop(0.5, 'rgb(252,252,252)');
    bGrad.addColorStop(0.78, 'rgb(155,155,155)');
    bGrad.addColorStop(1.0, 'rgb(20,20,20)');
    bCtx.fillStyle = bGrad;
    bCtx.fillRect(0, y0, 512, flutePitch);

    // Honed/satin crowns (roughness ~0.28), matte recessed valleys (~0.68)
    const rGrad = rCtx.createLinearGradient(0, y0, 0, y0 + flutePitch);
    rGrad.addColorStop(0.0, 'rgb(176,176,176)');
    rGrad.addColorStop(0.35, 'rgb(72,72,72)');
    rGrad.addColorStop(0.65, 'rgb(96,96,96)');
    rGrad.addColorStop(1.0, 'rgb(184,184,184)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(0, y0, 512, flutePitch);
  }

  // Organic cream & dark-bronze travertine veining sweeping continuously across the fluted ribs
  for (let v = 0; v < 28; v++) {
    const isLight = rand() > 0.35;
    aCtx.strokeStyle = isLight ? 'rgba(242,226,204,0.28)' : 'rgba(58,40,26,0.26)';
    aCtx.lineWidth = 1.2 + rand() * 3.4;
    const y0 = rand() * 512;
    aCtx.beginPath();
    aCtx.moveTo(0, y0);
    aCtx.bezierCurveTo(
      170,
      y0 + (rand() - 0.5) * 34,
      340,
      y0 + (rand() - 0.5) * 34,
      512,
      y0 + (rand() - 0.5) * 20,
    );
    aCtx.stroke();
  }

  // Subtle vertical slab joint at x=256 (large-format stone panels)
  aCtx.strokeStyle = 'rgba(42,30,20,0.45)';
  aCtx.lineWidth = 2;
  aCtx.beginPath();
  aCtx.moveTo(256, 0);
  aCtx.lineTo(256, 512);
  aCtx.stroke();

  bCtx.strokeStyle = 'rgb(20,20,20)';
  bCtx.lineWidth = 2.5;
  bCtx.beginPath();
  bCtx.moveTo(256, 0);
  bCtx.lineTo(256, 512);
  bCtx.stroke();

  stampNoise(aCtx, 512, 512, 9029, 0.045, 96, 'warm');
  stampNoise(bCtx, 512, 512, 9031, 0.06, 96, 'mono');

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

/** Glossy ceramic white subway tiles with pillowed bevels & crisp matte grey grout */
function buildSubwayTilePbrSet(): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(4102);

  aCtx.fillStyle = '#f7f8f6';
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(198,198,198)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = 'rgb(44,44,44)'; // Glossy glazed ceramic (~0.17)
  rCtx.fillRect(0, 0, 512, 512);

  const rows = 10;
  const cols = 5;
  const rh = 512 / rows;
  const cw = 512 / cols;

  for (let r = 0; r < rows; r++) {
    const y0 = r * rh;
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x0 = col * cw + off;
      const shade = Math.round((rand() - 0.5) * 7);
      // Slight glaze pillow shading across tile face
      const g = aCtx.createLinearGradient(x0, y0, x0, y0 + rh);
      g.addColorStop(0, `rgb(${251 + shade},${251 + shade},${249 + shade})`);
      g.addColorStop(0.5, `rgb(${246 + shade},${247 + shade},${245 + shade})`);
      g.addColorStop(1, `rgb(${238 + shade},${240 + shade},${238 + shade})`);
      aCtx.fillStyle = g;
      aCtx.fillRect(x0 + 2, y0 + 2, cw - 4, rh - 4);

      // Pillowed ceramic bump edge
      const bg = bCtx.createLinearGradient(x0, y0, x0, y0 + rh);
      bg.addColorStop(0, 'rgb(145,145,145)');
      bg.addColorStop(0.14, 'rgb(228,228,228)');
      bg.addColorStop(0.86, 'rgb(228,228,228)');
      bg.addColorStop(1, 'rgb(138,138,138)');
      bCtx.fillStyle = bg;
      bCtx.fillRect(x0 + 2, y0 + 2, cw - 4, rh - 4);

      rCtx.fillStyle = gray(38 + (rand() - 0.5) * 14);
      rCtx.fillRect(x0 + 2, y0 + 2, cw - 4, rh - 4);
    }
  }

  drawTileGrout(aCtx, bCtx, rCtx, cols, rows, '#cfd4d3', 2.6, 0.34, true);

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

interface PlasterOptions {
  baseHex: string;
  cloudHex: string;
  seed: number;
  baseRoughness: number;
  venetian?: boolean;
  concrete?: boolean;
}

/** Architectural skim-coat plaster, Venetian taupe stucco, or painted bomb-shelter concrete */
function buildPlasterPbrSet(opts: PlasterOptions): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(opts.seed);

  aCtx.fillStyle = opts.baseHex;
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(150,150,150)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = gray(opts.baseRoughness);
  rCtx.fillRect(0, 0, 512, 512);

  // Soft trowel / limewash clouding
  const patches = opts.venetian ? 130 : 85;
  for (let i = 0; i < patches; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = opts.venetian ? 26 + rand() * 72 : 22 + rand() * 58;
    const g = aCtx.createRadialGradient(x, y, 1, x, y, r);
    const alpha = opts.venetian ? '24' : '11';
    g.addColorStop(0, opts.cloudHex + alpha);
    g.addColorStop(1, opts.cloudHex + '00');
    aCtx.fillStyle = g;
    aCtx.fillRect(x - r, y - r, r * 2, r * 2);

    // Venetian plaster has burnished satin spatula strokes catching PMREM reflections
    if (opts.venetian) {
      const rg = rCtx.createRadialGradient(x, y, 1, x, y, r);
      const rv = rand() > 0.5 ? clampByte(opts.baseRoughness - 55) : clampByte(opts.baseRoughness + 26);
      rg.addColorStop(0, `rgba(${rv},${rv},${rv},0.55)`);
      rg.addColorStop(1, `rgba(${rv},${rv},${rv},0)`);
      rCtx.fillStyle = rg;
      rCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  if (opts.concrete) {
    // Subtle architectural off-form horizontal formwork lines & tie-hole dots
    aCtx.strokeStyle = 'rgba(110,110,104,0.16)';
    aCtx.lineWidth = 1.5;
    for (let y = 128; y < 512; y += 128) {
      aCtx.beginPath();
      aCtx.moveTo(0, y);
      aCtx.lineTo(512, y);
      aCtx.stroke();
      bCtx.strokeStyle = 'rgba(105,105,105,0.4)';
      bCtx.beginPath();
      bCtx.moveTo(0, y);
      bCtx.lineTo(512, y);
      bCtx.stroke();
    }
  }

  // Fine paint-roller stipple micro-texture so walls catch grazing daylight naturally
  stampNoise(aCtx, 512, 512, opts.seed + 3, opts.concrete ? 0.055 : 0.028, 64, 'warm');
  stampNoise(bCtx, 512, 512, opts.seed + 7, opts.concrete ? 0.16 : 0.11, 64, 'mono');
  stampNoise(rCtx, 512, 512, opts.seed + 13, opts.venetian ? 0.12 : 0.06, 96, 'mono');

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

/** Brushed stainless steel (pristine Bosch/Miele/De Dietrich vs aged/patinated Caribbean #2 oven) */
function buildBrushedSteelPbrSet(aged: boolean, withYellowedDial = false): PbrTextureSet {
  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(aged ? 3303 : 3304);

  // Subtle vertical metallic sheen gradient
  const grad = aCtx.createLinearGradient(0, 0, 0, 512);
  if (aged) {
    grad.addColorStop(0, '#9e998c');
    grad.addColorStop(0.5, '#8e8a7f');
    grad.addColorStop(1, '#7d786d');
  } else {
    grad.addColorStop(0, '#e3e8ed');
    grad.addColorStop(0.5, '#d2d8de');
    grad.addColorStop(1, '#c3cad2');
  }
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, 512, 512);

  bCtx.fillStyle = 'rgb(148,148,148)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = gray(aged ? 148 : 58);
  rCtx.fillRect(0, 0, 512, 512);

  // Crisp anisotropic horizontal brushed metal hairlines
  for (let y = 0; y < 512; y += 1) {
    const v = rand();
    if (v > 0.5) {
      aCtx.fillStyle = `rgba(255,255,255,${(v - 0.5) * (aged ? 0.14 : 0.22)})`;
    } else {
      aCtx.fillStyle = `rgba(38,42,48,${(0.5 - v) * (aged ? 0.22 : 0.14)})`;
    }
    aCtx.fillRect(0, y, 512, 1);

    const bv = clampByte(148 + (v - 0.5) * 44);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(0, y, 512, 1);

    const rv = clampByte((aged ? 142 : 56) + (v - 0.5) * (aged ? 42 : 24));
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, y, 512, 1);
  }

  if (aged) {
    // Heat-yellowed patina & baked-on grease tarnish patches (Caribbean #2 aged oven realism!)
    for (let i = 0; i < 48; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 18 + rand() * 64;
      const g = aCtx.createRadialGradient(x, y, 2, x, y, r);
      const isYellow = rand() > 0.35;
      g.addColorStop(0, isYellow ? 'rgba(138,112,58,0.34)' : 'rgba(68,54,36,0.28)');
      g.addColorStop(1, 'rgba(92,78,52,0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(x - r, y - r, r * 2, r * 2);

      // Patinated areas are noticeably duller/rougher
      const rg = rCtx.createRadialGradient(x, y, 2, x, y, r);
      rg.addColorStop(0, 'rgba(215,215,215,0.58)');
      rg.addColorStop(1, 'rgba(215,215,215,0)');
      rCtx.fillStyle = rg;
      rCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Fine abrasive scour scratches
    aCtx.strokeStyle = 'rgba(235,228,210,0.22)';
    bCtx.strokeStyle = 'rgba(85,85,85,0.45)';
    for (let s = 0; s < 35; s++) {
      const x0 = rand() * 512;
      const y0 = rand() * 512;
      const len = 18 + rand() * 70;
      const ang = (rand() - 0.5) * 0.45;
      for (const ctx of [aCtx, bCtx]) {
        ctx.lineWidth = 0.8 + rand() * 0.8;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
        ctx.stroke();
      }
    }

    // Yellowed upper control faceplate band + faded dial rings
    if (withYellowedDial) {
      const fGrad = aCtx.createLinearGradient(0, 0, 0, 124);
      fGrad.addColorStop(0, 'rgba(214,198,148,0.88)');
      fGrad.addColorStop(1, 'rgba(186,170,122,0.78)');
      aCtx.fillStyle = fGrad;
      aCtx.fillRect(0, 0, 512, 124);

      // Aged heat scorch line below vent
      aCtx.fillStyle = 'rgba(64,46,24,0.34)';
      aCtx.fillRect(0, 118, 512, 10);

      // Two faded rotary dial index rings + center dim LCD window
      for (const dx of [118, 394]) {
        aCtx.strokeStyle = 'rgba(54,44,32,0.55)';
        aCtx.lineWidth = 2;
        aCtx.beginPath();
        aCtx.arc(dx, 62, 34, Math.PI * 0.75, Math.PI * 2.25);
        aCtx.stroke();
        for (let tick = 0; tick < 9; tick++) {
          const ang = Math.PI * 0.75 + (tick / 8) * Math.PI * 1.5;
          aCtx.beginPath();
          aCtx.moveTo(dx + Math.cos(ang) * 34, 62 + Math.sin(ang) * 34);
          aCtx.lineTo(dx + Math.cos(ang) * 41, 62 + Math.sin(ang) * 41);
          aCtx.stroke();
        }
      }
      aCtx.fillStyle = '#2d302b';
      aCtx.fillRect(212, 36, 88, 48);
      aCtx.fillStyle = 'rgba(224,142,68,0.65)';
      aCtx.font = 'bold 24px monospace';
      aCtx.textAlign = 'center';
      aCtx.fillText('18:45', 256, 68);
    }
  }

  return {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
}

/** Woven herringbone / bouclé area rug PBR texture set (512x512) */
export function getWovenRugPbrTextures(variant: 'warm_grey' | 'cream_boucle'): PbrTextureSet {
  const ck = `pbr:rug:${variant}`;
  const hit = pbrCache.get(ck);
  if (hit) return hit;

  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(variant === 'warm_grey' ? 6101 : 6102);

  const isCream = variant === 'cream_boucle';
  aCtx.fillStyle = isCream ? '#eae3d6' : '#c7beb2';
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = 'rgb(232,232,232)';
  rCtx.fillRect(0, 0, 512, 512);

  // Basketweave / herringbone braided yarn ribs
  const cell = isCream ? 10 : 8;
  for (let y = 0; y < 512; y += cell) {
    for (let x = 0; x < 512; x += cell) {
      const horiz = ((x / cell + y / cell) & 1) === 0;
      const melange = Math.round((rand() - 0.5) * 18);
      const br = isCream ? 232 + melange : 194 + melange;
      const bg = isCream ? 225 + melange : 185 + melange;
      const bb = isCream ? 212 + melange : 173 + melange;

      aCtx.fillStyle = `rgb(${clampByte(br)},${clampByte(bg)},${clampByte(bb)})`;
      aCtx.fillRect(x, y, cell, cell);

      // Yarn highlight & crevice shadow
      aCtx.fillStyle = horiz ? 'rgba(255,252,245,0.22)' : 'rgba(62,54,44,0.16)';
      if (horiz) {
        aCtx.fillRect(x, y + 1, cell, cell * 0.42);
      } else {
        aCtx.fillRect(x + 1, y, cell * 0.42, cell);
      }

      bCtx.fillStyle = horiz ? 'rgb(212,212,212)' : 'rgb(112,112,112)';
      bCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      bCtx.strokeStyle = 'rgb(52,52,52)';
      bCtx.lineWidth = 1;
      bCtx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
  }

  // Subtle architectural woven border band near edges
  aCtx.strokeStyle = isCream ? 'rgba(176,164,146,0.48)' : 'rgba(118,108,96,0.48)';
  aCtx.lineWidth = 10;
  aCtx.strokeRect(18, 18, 476, 476);
  bCtx.strokeStyle = 'rgb(190,190,190)';
  bCtx.lineWidth = 8;
  bCtx.strokeRect(18, 18, 476, 476);

  stampNoise(aCtx, 512, 512, 6111, 0.06, 64, 'warm');
  stampNoise(bCtx, 512, 512, 6117, 0.14, 64, 'mono');

  const set: PbrTextureSet = {
    map: finalizeTex(ac, 1, 1, true),
    bumpMap: finalizeTex(bc, 1, 1, false),
    roughnessMap: finalizeTex(rc, 1, 1, false),
  };
  pbrCache.set(ck, set);
  return set;
}

/** Tileable fabric weave (bouclé / linen / pebbled leather) PBR texture set (512x512) */
export function getFabricWeavePbrTextures(variant: 'boucle' | 'linen' | 'leather'): PbrTextureSet {
  const ck = `pbr:fabric:${variant}`;
  const hit = pbrCache.get(ck);
  if (hit) return hit;

  const [ac, aCtx] = makeCanvas(512, 512);
  const [bc, bCtx] = makeCanvas(512, 512);
  const [rc, rCtx] = makeCanvas(512, 512);
  const rand = mulberry32(variant === 'boucle' ? 7101 : variant === 'linen' ? 7102 : 7103);

  // Neutral white-light albedo so material.color tints cleanly with zero color muddiness!
  aCtx.fillStyle = '#f2f1ee';
  aCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = 'rgb(138,138,138)';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = gray(variant === 'leather' ? 116 : 226);
  rCtx.fillRect(0, 0, 512, 512);

  if (variant === 'linen') {
    // Crisp orthogonal warp & weft linen threads with organic slubs
    for (let i = 0; i < 512; i += 4) {
      const a = 0.04 + rand() * 0.08;
      aCtx.fillStyle = `rgba(90,82,72,${a})`;
      aCtx.fillRect(0, i, 512, 1.5);
      aCtx.fillRect(i, 0, 1.5, 512);

      const bv = clampByte(115 + rand() * 75);
      bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.65)`;
      bCtx.fillRect(0, i, 512, 2);
      bCtx.fillRect(i, 0, 2, 512);
    }
    // Natural thicker linen slub threads
    for (let s = 0; s < 70; s++) {
      const horiz = rand() > 0.5;
      const pos = rand() * 512;
      const start = rand() * 512;
      const len = 35 + rand() * 120;
      aCtx.fillStyle = 'rgba(255,254,250,0.22)';
      bCtx.fillStyle = 'rgba(225,225,225,0.55)';
      if (horiz) {
        aCtx.fillRect(start, pos, len, 2.2);
        bCtx.fillRect(start, pos, len, 2.2);
      } else {
        aCtx.fillRect(pos, start, 2.2, len);
        bCtx.fillRect(pos, start, 2.2, len);
      }
    }
  } else if (variant === 'boucle') {
    // Plush looped organic bouclé yarn nubs (luxury curved sofa & spa towels)
    for (let i = 0; i < 2400; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 1.6 + rand() * 3.4;
      const light = rand() > 0.42;
      aCtx.fillStyle = light ? 'rgba(255,254,250,0.34)' : 'rgba(130,122,110,0.20)';
      aCtx.beginPath();
      aCtx.arc(x, y, r, 0, Math.PI * 2);
      aCtx.fill();

      bCtx.fillStyle = light ? 'rgba(232,232,232,0.55)' : 'rgba(72,72,72,0.48)';
      bCtx.beginPath();
      bCtx.arc(x, y, r, 0, Math.PI * 2);
      bCtx.fill();
    }
  } else {
    // Fine aniline pebble-grain upholstery leather
    for (let i = 0; i < 1800; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const rx = 2.5 + rand() * 4.0;
      const ry = 2.0 + rand() * 3.4;
      bCtx.fillStyle = 'rgba(198,198,198,0.45)';
      bCtx.beginPath();
      bCtx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
      bCtx.fill();
      bCtx.strokeStyle = 'rgba(78,78,78,0.42)';
      bCtx.lineWidth = 0.8;
      bCtx.stroke();

      rCtx.fillStyle = rand() > 0.5 ? 'rgba(92,92,92,0.35)' : 'rgba(148,148,148,0.35)';
      rCtx.beginPath();
      rCtx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      rCtx.fill();
    }
    // Soft natural leather crease shading
    for (let c = 0; c < 18; c++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const rad = 40 + rand() * 75;
      const g = aCtx.createRadialGradient(x, y, 2, x, y, rad);
      g.addColorStop(0, 'rgba(60,48,38,0.08)');
      g.addColorStop(1, 'rgba(60,48,38,0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }

  stampNoise(aCtx, 512, 512, 7121, 0.035, 64, 'mono');
  stampNoise(bCtx, 512, 512, 7129, 0.1, 64, 'mono');

  const set: PbrTextureSet = {
    map: finalizeTex(ac, 2, 2, true),
    bumpMap: finalizeTex(bc, 2, 2, false),
    roughnessMap: finalizeTex(rc, 2, 2, false),
  };
  pbrCache.set(ck, set);
  return set;
}

/** Tasteful museum-grade abstract architectural wall art (3 curated gallery variants, 512x512) */
export function getWallArtTexture(variant: 1 | 2 | 3): THREE.CanvasTexture {
  const ck = `art:${variant}`;
  const hit = textureCache.get(ck);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(512, 512);
  const rand = mulberry32(8200 + variant * 137);

  // Archival warm museum rag paper / linen canvas background
  ctx.fillStyle = variant === 3 ? '#f5f1e8' : '#f4efe6';
  ctx.fillRect(0, 0, 512, 512);

  if (variant === 1) {
    // Coastal Minimalist: serene Keppel Bay abstract horizon, misty sea, warm sand, gold-leaf accent
    const sky = ctx.createLinearGradient(0, 0, 0, 275);
    sky.addColorStop(0, '#ebe6dc');
    sky.addColorStop(0.6, '#dce6ec');
    sky.addColorStop(1, '#f4efe4');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 512, 275);

    // Misty distant turquoise-slate ocean wash
    const sea = ctx.createLinearGradient(0, 250, 0, 388);
    sea.addColorStop(0, '#5a828f');
    sea.addColorStop(0.45, '#7ba2aa');
    sea.addColorStop(1, '#b9cbc9');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 258, 512, 130);

    // Layered impasto sea brushstrokes
    for (let i = 0; i < 65; i++) {
      const y = 258 + rand() * 124;
      const x = rand() * 440;
      const w = 40 + rand() * 130;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(245,244,238,0.28)' : 'rgba(46,76,88,0.24)';
      ctx.fillRect(x, y, w, 2 + rand() * 6);
    }

    // Warm coastal sand / ochre shore band
    const sand = ctx.createLinearGradient(0, 378, 0, 512);
    sand.addColorStop(0, '#dfd2bd');
    sand.addColorStop(0.5, '#ceb897');
    sand.addColorStop(1, '#b89f7d');
    ctx.fillStyle = sand;
    ctx.fillRect(0, 378, 512, 134);

    // Delicate brushed gold-leaf horizon line + sun reflection
    ctx.fillStyle = 'rgba(206,172,96,0.72)';
    ctx.fillRect(36, 256, 440, 4);
    const sunGlow = ctx.createRadialGradient(340, 210, 4, 340, 210, 82);
    sunGlow.addColorStop(0, 'rgba(255,246,222,0.92)');
    sunGlow.addColorStop(1, 'rgba(255,246,222,0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(340, 210, 82, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant === 2) {
    // Warm Architectural Geometric: Bauhaus terracotta arch, charcoal curve, sand & cream planes
    ctx.fillStyle = '#efe7db';
    ctx.fillRect(0, 0, 512, 512);

    // Soft warm stone block left
    ctx.fillStyle = '#dfd2c0';
    ctx.fillRect(42, 48, 224, 360);

    // Signature terracotta arch
    ctx.fillStyle = '#b9694b';
    ctx.beginPath();
    ctx.arc(305, 228, 128, Math.PI, 0);
    ctx.lineTo(433, 456);
    ctx.lineTo(177, 456);
    ctx.closePath();
    ctx.fill();

    // Warm ochre quarter-circle overlapping
    ctx.fillStyle = '#d3a76a';
    ctx.beginPath();
    ctx.moveTo(42, 456);
    ctx.arc(42, 456, 178, -Math.PI * 0.5, 0);
    ctx.closePath();
    ctx.fill();

    // Architectural charcoal minimalist ring & crisp line accents
    ctx.strokeStyle = '#2a2b2e';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(224, 214, 96, 0.25, Math.PI * 1.45);
    ctx.stroke();

    ctx.fillStyle = '#2a2b2e';
    ctx.beginPath();
    ctx.arc(352, 124, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#f4efe6';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(260, 86);
    ctx.lineTo(260, 444);
    ctx.stroke();
  } else {
    // Minimalist Luxury Botanical: sweeping sage & deep olive tropical palm / eucalyptus fronds
    // Soft pale sage watercolor wash behind fronds
    const wash = ctx.createRadialGradient(264, 256, 18, 264, 256, 210);
    wash.addColorStop(0, 'rgba(182,198,176,0.34)');
    wash.addColorStop(1, 'rgba(182,198,176,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, 512, 512);

    const drawStem = (
      sx: number,
      sy: number,
      cx: number,
      cy: number,
      ex: number,
      ey: number,
      leafColor: string,
      leafPairs: number,
    ) => {
      ctx.strokeStyle = '#384c3a';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(cx, cy, ex, ey);
      ctx.stroke();

      for (let i = 1; i <= leafPairs; i++) {
        const t = i / (leafPairs + 0.5);
        const mt = 1 - t;
        const px = mt * mt * sx + 2 * mt * t * cx + t * t * ex;
        const py = mt * mt * sy + 2 * mt * t * cy + t * t * ey;
        const tx = 2 * mt * (cx - sx) + 2 * t * (ex - cx);
        const ty = 2 * mt * (cy - sy) + 2 * t * (ey - cy);
        const baseAng = Math.atan2(ty, tx);
        const scale = 0.65 + Math.sin(t * Math.PI) * 0.55;

        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(baseAng + side * (0.68 + (rand() - 0.5) * 0.14));
          ctx.fillStyle = leafColor;
          ctx.beginPath();
          ctx.ellipse(26 * scale, 0, 28 * scale, 10 * scale, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    };

    drawStem(170, 470, 195, 290, 130, 82, 'rgba(92,118,92,0.78)', 7);
    drawStem(280, 475, 260, 275, 368, 92, 'rgba(54,84,60,0.88)', 8);
    drawStem(235, 480, 315, 345, 424, 232, 'rgba(132,152,122,0.68)', 5);
  }

  // Fine woven canvas texture overlay so paintings look tangible under grazing light
  stampNoise(ctx, 512, 512, 8291 + variant, 0.045, 64, 'warm');

  const tex = finalizeTex(c, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  textureCache.set(ck, tex);
  return tex;
}

/** Soft radial rounded-rectangle contact shadow / AO alpha texture (256x256) */
export function getContactShadowTexture(): THREE.CanvasTexture {
  const ck = 'util:contact_shadow';
  const hit = textureCache.get(ck);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  // Soft outer penumbra + slightly denser inner AO core, fading smoothly to zero at all edges
  const outer = ctx.createRadialGradient(128, 128, 22, 128, 128, 124);
  outer.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  outer.addColorStop(0.45, 'rgba(255,255,255,0.68)');
  outer.addColorStop(0.74, 'rgba(255,255,255,0.24)');
  outer.addColorStop(0.92, 'rgba(255,255,255,0.04)');
  outer.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, 256, 256);

  const tex = finalizeTex(c, 1, 1, false, 4);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  textureCache.set(ck, tex);
  return tex;
}

export function getFloorPbrTextures(key: FloorMaterialKey): PbrTextureSet {
  const ck = `pbr:floor:${key}`;
  const hit = pbrCache.get(ck);
  if (hit) return hit;

  let set: PbrTextureSet;
  switch (key) {
    case 'marble_beige':
      set = buildStonePbrSet({
        baseHex: '#e2d6c2',
        cloudHex: '#c6b191',
        veinHex: '#a58c68',
        accentVeinHex: '#c5a06d',
        groutHex: '#a99a84',
        tiles: 2,
        seed: 1011,
        baseRoughness: 44, // ~0.17 polished marble
        roughnessSpread: 18,
        speckleMode: 'calcite',
        groutWidth: 2.2,
      });
      break;
    case 'marble_white':
      set = buildStonePbrSet({
        baseHex: '#f2f0ec',
        cloudHex: '#d5d2ca',
        veinHex: '#9a9894',
        accentVeinHex: '#b8afa2',
        groutHex: '#bcb9b2',
        tiles: 2,
        seed: 1022,
        baseRoughness: 40, // ~0.16 mirror-honed Carrara
        roughnessSpread: 16,
        speckleMode: 'calcite',
        groutWidth: 2.0,
      });
      break;
    case 'parquet_honey':
      set = buildWoodPbrSet({
        baseRgb: [192, 138, 82],
        plankRows: 10,
        cols: 3,
        seed: 1033,
        baseRoughness: 98, // ~0.38 satin varnished teak/oak parquet
      });
      break;
    case 'oak_light':
      set = buildWoodPbrSet({
        baseRgb: [204, 176, 138],
        plankRows: 6,
        cols: 2,
        seed: 1044,
        baseRoughness: 112, // ~0.44 matte-satin European oak
      });
      break;
    case 'granite_black':
      set = buildStonePbrSet({
        baseHex: '#202429',
        cloudHex: '#353c45',
        veinHex: '#505966',
        groutHex: '#101215',
        tiles: 2,
        seed: 1055,
        baseRoughness: 38, // ~0.15 polished black granite
        roughnessSpread: 18,
        speckleMode: 'granite',
        groutWidth: 2.0,
      });
      break;
    case 'travertine_beige':
      set = buildStonePbrSet({
        baseHex: '#dac7aa',
        cloudHex: '#b59a74',
        veinHex: '#997c56',
        accentVeinHex: '#c8b08e',
        groutHex: '#9f8b70',
        tiles: 2,
        seed: 1066,
        baseRoughness: 96, // ~0.38 honed travertine
        roughnessSpread: 28,
        speckleMode: 'travertine',
        groutWidth: 2.4,
      });
      break;
    case 'deck_dark':
      set = buildWoodPbrSet({
        baseRgb: [76, 62, 50],
        plankRows: 8,
        cols: 2,
        seed: 1077,
        darkDeck: true,
        baseRoughness: 186, // ~0.73 outdoor timber deck
      });
      break;
    case 'tile_kitchen_cream':
      set = buildStonePbrSet({
        baseHex: '#e6dfd4',
        cloudHex: '#cdc4b5',
        veinHex: '#bfb5a4',
        groutHex: '#989085',
        tiles: 3,
        seed: 1088,
        baseRoughness: 88, // ~0.35 satin kitchen porcelain
        roughnessSpread: 20,
        speckleMode: 'porcelain',
        groutWidth: 2.6,
      });
      break;
    case 'tile_grey_matte':
    default:
      set = buildStonePbrSet({
        baseHex: '#cbc9c4',
        cloudHex: '#adaaa2',
        veinHex: '#97948d',
        groutHex: '#8d8a84',
        tiles: 2,
        seed: 1099,
        baseRoughness: 138, // ~0.54 architectural matte porcelain
        roughnessSpread: 24,
        speckleMode: 'porcelain',
        groutWidth: 2.6,
      });
      break;
  }

  pbrCache.set(ck, set);
  return set;
}

/**
 * Bakes smooth architectural vertical Ambient Occlusion (ceiling cornice & floor skirting contact shading)
 * into a 512x512 wall albedo canvas so every wall has V-Ray/Matterport photographic depth.
 */
function bakeWallVerticalAO(set: PbrTextureSet, topStrength = 0.19, bottomStrength = 0.18): PbrTextureSet {
  const canvas = set.map.image as HTMLCanvasElement;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Top ceiling cornice AO shadow (y = 0..88)
    const topGrad = ctx.createLinearGradient(0, 0, 0, 88);
    topGrad.addColorStop(0.0, `rgba(26,22,18,${topStrength})`);
    topGrad.addColorStop(0.32, `rgba(28,24,20,${(topStrength * 0.52).toFixed(3)})`);
    topGrad.addColorStop(0.68, `rgba(30,26,22,${(topStrength * 0.16).toFixed(3)})`);
    topGrad.addColorStop(1.0, 'rgba(30,26,22,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 512, 88);

    // Bottom floor skirting AO contact shadow (y = 430..512)
    const botGrad = ctx.createLinearGradient(0, 430, 0, 512);
    botGrad.addColorStop(0.0, 'rgba(24,20,16,0)');
    botGrad.addColorStop(0.36, `rgba(24,20,16,${(bottomStrength * 0.18).toFixed(3)})`);
    botGrad.addColorStop(0.72, `rgba(22,18,14,${(bottomStrength * 0.55).toFixed(3)})`);
    botGrad.addColorStop(1.0, `rgba(20,16,12,${bottomStrength})`);
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 430, 512, 82);

    // Subtle vertical natural bounce light falloff (slightly brighter upper-mid wall)
    const bounce = ctx.createLinearGradient(0, 90, 0, 430);
    bounce.addColorStop(0.0, 'rgba(255,252,245,0.03)');
    bounce.addColorStop(0.55, 'rgba(255,252,245,0)');
    bounce.addColorStop(1.0, 'rgba(28,24,20,0.045)');
    ctx.fillStyle = bounce;
    ctx.fillRect(0, 90, 512, 340);

    set.map.needsUpdate = true;
  }

  // Clamp vertically so bottom AO never bleeds into ceiling edge via linear mip filtering
  set.map.wrapT = THREE.ClampToEdgeWrapping;
  set.bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  set.roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  return set;
}

export function getWallPbrTextures(key: WallMaterialKey): PbrTextureSet {
  const ck = `pbr:wall:${key}`;
  const hit = pbrCache.get(ck);
  if (hit) return hit;

  let set: PbrTextureSet;
  switch (key) {
    case 'plaster_white':
      set = buildPlasterPbrSet({
        baseHex: '#f1efe9',
        cloudHex: '#d4cec2',
        seed: 2011,
        baseRoughness: 218, // ~0.85 crisp matte architectural paint
      });
      break;
    case 'plaster_warm':
      set = buildPlasterPbrSet({
        baseHex: '#ede6da',
        cloudHex: '#cbbda7',
        seed: 2022,
        baseRoughness: 214, // ~0.84 warm gallery plaster
      });
      break;
    case 'venetian_taupe':
      set = buildPlasterPbrSet({
        baseHex: '#cbc2b5',
        cloudHex: '#9d9181',
        seed: 2033,
        baseRoughness: 162, // ~0.64 burnished satin-matte Venetian stucco
        venetian: true,
      });
      break;
    case 'tile_subway_white':
      set = buildSubwayTilePbrSet();
      break;
    case 'travertine_beige':
      set = buildStonePbrSet({
        baseHex: '#d8c3a5',
        cloudHex: '#ae926b',
        veinHex: '#967954',
        accentVeinHex: '#c4ac8a',
        groutHex: '#9d886e',
        tiles: 2,
        seed: 2055,
        baseRoughness: 96, // ~0.38 honed bath stone
        roughnessSpread: 26,
        speckleMode: 'travertine',
        groutWidth: 2.2,
      });
      break;
    case 'travertine_fluted_brown':
      set = buildFlutedTravertinePbrSet();
      break;
    case 'marble_white_bath':
      set = buildStonePbrSet({
        baseHex: '#ece9e2',
        cloudHex: '#c9c5bc',
        veinHex: '#8d8982',
        accentVeinHex: '#b2a492',
        groutHex: '#b2afa8',
        tiles: 2,
        seed: 2077,
        baseRoughness: 56, // ~0.22 polished bathroom wall marble
        roughnessSpread: 18,
        speckleMode: 'calcite',
        groutWidth: 2.0,
      });
      break;
    case 'concrete_shelter':
    default:
      set = buildPlasterPbrSet({
        baseHex: '#deddd8',
        cloudHex: '#b2b0a9',
        seed: 2088,
        baseRoughness: 228,
        concrete: true,
      });
      break;
  }

  // Bake subtle 16-20% top cornice + bottom skirting AO into every wall texture
  const isFluted = key === 'travertine_fluted_brown';
  bakeWallVerticalAO(set, isFluted ? 0.16 : 0.2, isFluted ? 0.16 : 0.18);

  pbrCache.set(ck, set);
  return set;
}

export function getCabinetPbrTextures(
  style: 'walnut' | 'worn_oven' | 'clean_steel' | 'dark_marble' | 'oak_light' | 'oven_dial_worn',
): PbrTextureSet {
  const ck = `pbr:cab:${style}`;
  const hit = pbrCache.get(ck);
  if (hit) return hit;

  let set: PbrTextureSet;
  if (style === 'walnut') {
    set = buildWoodPbrSet({
      baseRgb: [76, 53, 38],
      plankRows: 4,
      cols: 1,
      seed: 3011,
      vertical: true,
      baseRoughness: 102, // ~0.40 luxury satin walnut veneer
    });
  } else if (style === 'oak_light') {
    set = buildWoodPbrSet({
      baseRgb: [198, 168, 128],
      plankRows: 5,
      cols: 1,
      seed: 3019,
      vertical: true,
      baseRoughness: 112,
    });
  } else if (style === 'dark_marble') {
    set = buildStonePbrSet({
      baseHex: '#3f3d3b',
      cloudHex: '#595550',
      veinHex: '#d6c6b2',
      accentVeinHex: '#c49d68',
      groutHex: '#2f2d2b',
      tiles: 0,
      seed: 3022,
      baseRoughness: 38, // ~0.15 mirror-polished dark Pietra marble
      roughnessSpread: 18,
      speckleMode: 'calcite',
    });
  } else if (style === 'worn_oven') {
    set = buildBrushedSteelPbrSet(true, false);
  } else if (style === 'oven_dial_worn') {
    set = buildBrushedSteelPbrSet(true, true);
  } else {
    set = buildBrushedSteelPbrSet(false, false);
  }

  pbrCache.set(ck, set);
  return set;
}

// Backward-compatible single-texture getters
export function getFloorTexture(key: FloorMaterialKey): THREE.CanvasTexture {
  return getFloorPbrTextures(key).map;
}

export function getWallTexture(key: WallMaterialKey): THREE.CanvasTexture {
  return getWallPbrTextures(key).map;
}

export function getCabinetTexture(
  style: 'walnut' | 'worn_oven' | 'clean_steel' | 'dark_marble',
): THREE.CanvasTexture {
  return getCabinetPbrTextures(style).map;
}

/**
 * High-detail atmospheric fallback 360° exterior panoramas (1024x512).
 * Used instantaneously while real photographic panoramas load, or if a URL is unavailable.
 */
export function getExteriorBackdropTexture(key: ExteriorBackdropKey): THREE.CanvasTexture {
  const cacheKey = `backdrop:${key}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  const [c, ctx] = makeCanvas(1024, 512);
  const rand = mulberry32(key.length * 997 + 42);

  // Realistic Singapore equatorial sky with aerial horizon haze
  const sky = ctx.createLinearGradient(0, 0, 0, 290);
  if (key === 'construction_west') {
    sky.addColorStop(0, '#3a7cc8');
    sky.addColorStop(0.45, '#7db7eb');
    sky.addColorStop(0.82, '#cde4f6');
    sky.addColorStop(1, '#f0efe9');
  } else {
    sky.addColorStop(0, '#2d76c8');
    sky.addColorStop(0.42, '#6eb0e9');
    sky.addColorStop(0.78, '#bde0f7');
    sky.addColorStop(1, '#e8f4fb');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 295);

  // Layered realistic sunlit cumulus clouds (bright sunlit tops + soft blue-grey underside)
  for (let i = 0; i < 18; i++) {
    const cx = rand() * 1024;
    const cy = 48 + rand() * 145;
    const puffs = 4 + Math.floor(rand() * 4);
    for (let p = 0; p < puffs; p++) {
      const px = cx + (p - puffs * 0.5) * (20 + rand() * 18);
      const py = cy + (rand() - 0.5) * 18;
      const rx = 24 + rand() * 44;
      const ry = 12 + rand() * 20;
      // Soft shadow base
      const sg = ctx.createRadialGradient(px, py + ry * 0.25, 2, px, py + ry * 0.25, rx);
      sg.addColorStop(0, 'rgba(176,198,220,0.42)');
      sg.addColorStop(1, 'rgba(176,198,220,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(px, py + ry * 0.25, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      // Sunlit cloud crown
      const cg = ctx.createRadialGradient(px, py - ry * 0.15, 2, px, py, rx);
      cg.addColorStop(0, 'rgba(255,255,255,0.88)');
      cg.addColorStop(0.65, 'rgba(250,252,255,0.48)');
      cg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Helper: Draw realistic tropical water with subtle horizon haze & sunlight shimmer ripples
  const drawWater = (topY: number, cTop: string, cMid: string, cBot: string) => {
    const wg = ctx.createLinearGradient(0, topY, 0, 512);
    wg.addColorStop(0, cTop);
    wg.addColorStop(0.45, cMid);
    wg.addColorStop(1, cBot);
    ctx.fillStyle = wg;
    ctx.fillRect(0, topY, 1024, 512 - topY);

    for (let i = 0; i < 320; i++) {
      const y = topY + Math.pow(rand(), 1.4) * (512 - topY);
      const x = rand() * 1024;
      const w = 8 + rand() * 34 * ((y - topY) / 200 + 0.3);
      ctx.fillStyle = rand() > 0.35 ? 'rgba(255,255,255,0.22)' : 'rgba(12,52,58,0.16)';
      ctx.fillRect(x, y, w, 1.2 + rand() * 1.4);
    }
  };

  // Helper: Draw lush multi-tone tropical tree canopy
  const drawFoliage = (x: number, y: number, r: number) => {
    const tones = ['#1e5631', '#2b6f3e', '#3a8448', '#4d9852'];
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
      ctx.beginPath();
      ctx.arc(x + (rand() - 0.5) * r, y + (rand() - 0.5) * r * 0.6, r * (0.45 + rand() * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // Helper: Architectural condo block with recessed glass balconies & window grids
  const drawCondoBlock = (bx: number, by: number, bw: number, bh: number, facade: string, glass: string) => {
    const fg = ctx.createLinearGradient(bx, by, bx + bw, by);
    fg.addColorStop(0, facade);
    fg.addColorStop(0.75, facade);
    fg.addColorStop(1, 'rgba(130,145,155,0.85)');
    ctx.fillStyle = fg;
    ctx.fillRect(bx, by, bw, bh);

    // Recessed floor slabs & glass window grids
    for (let fy = by + 10; fy < by + bh - 8; fy += 14) {
      ctx.fillStyle = glass;
      ctx.fillRect(bx + 5, fy, bw - 10, 7);
      // Sky glint on glass
      ctx.fillStyle = 'rgba(220,242,255,0.34)';
      ctx.fillRect(bx + 5, fy, bw - 10, 2);
      // Vertical mullion dividers
      ctx.fillStyle = facade;
      for (let mx = bx + 16; mx < bx + bw - 10; mx += 14) {
        ctx.fillRect(mx, fy, 1.5, 7);
      }
    }
  };

  if (key === 'lagoon_blocks') {
    // Mount Faber misty green ridge
    const hill = ctx.createLinearGradient(0, 200, 0, 310);
    hill.addColorStop(0, '#4f8669');
    hill.addColorStop(1, '#2b6345');
    ctx.fillStyle = hill;
    ctx.beginPath();
    ctx.moveTo(0, 275);
    for (let x = 0; x <= 1024; x += 32) {
      ctx.lineTo(x, 224 + Math.sin(x * 0.011) * 24 + Math.cos(x * 0.029) * 8);
    }
    ctx.lineTo(1024, 325);
    ctx.lineTo(0, 325);
    ctx.fill();

    for (let i = 0; i < 9; i++) {
      const bx = 28 + i * 114 + (rand() - 0.5) * 18;
      const bw = 62 + rand() * 28;
      const bh = 110 + rand() * 48;
      drawCondoBlock(bx, 315 - bh, bw, bh, '#edf2f0', '#488886');
    }
    drawWater(316, '#56c2c4', '#2e9ea5', '#196f7b');
    for (let i = 0; i < 34; i++) {
      drawFoliage(rand() * 1024, 322 + rand() * 26, 16 + rand() * 18);
    }
  } else if (key === 'pool_palms') {
    for (let i = 0; i < 8; i++) {
      drawCondoBlock(18 + i * 130, 158 + (i % 2) * 14, 84, 158, '#eff2f0', '#608f96');
    }
    // Sunlit travertine pool deck
    const deck = ctx.createLinearGradient(0, 314, 0, 512);
    deck.addColorStop(0, '#e3d8c5');
    deck.addColorStop(1, '#c8ba9f');
    ctx.fillStyle = deck;
    ctx.fillRect(0, 314, 1024, 198);

    // Resort swimming pool with shimmer
    const pool = ctx.createLinearGradient(0, 336, 0, 480);
    pool.addColorStop(0, '#38c7ee');
    pool.addColorStop(0.6, '#1ba3d4');
    pool.addColorStop(1, '#0e78ab');
    ctx.fillStyle = pool;
    ctx.fillRect(50, 342, 924, 134);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(60 + rand() * 900, 348 + rand() * 122, 12 + rand() * 28, 1.5);
    }
    // Resort blue umbrellas
    for (let i = 0; i < 9; i++) {
      const ux = 92 + i * 102;
      const uy = 354 + (i % 2) * 34;
      ctx.fillStyle = 'rgba(15,40,60,0.22)';
      ctx.beginPath();
      ctx.ellipse(ux + 5, uy + 10, 18, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b6dc8';
      ctx.beginPath();
      ctx.arc(ux, uy, 17, Math.PI, 0);
      ctx.fill();
    }
    // Realistic feathered palm silhouettes
    for (let i = 0; i < 14; i++) {
      const px = 34 + i * 74 + (rand() - 0.5) * 18;
      const topY = 236 + rand() * 44;
      const bend = (rand() - 0.5) * 20;
      ctx.strokeStyle = '#6c5a46';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(px, 446);
      ctx.quadraticCurveTo(px + bend * 0.5, 340, px + bend, topY);
      ctx.stroke();
      for (let f = 0; f < 7; f++) {
        const ang = -Math.PI + (f / 6) * Math.PI * 2;
        ctx.strokeStyle = f % 2 === 0 ? '#2b7a3d' : '#3e924c';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(px + bend, topY);
        ctx.quadraticCurveTo(
          px + bend + Math.cos(ang) * 18,
          topY + Math.sin(ang) * 10 - 6,
          px + bend + Math.cos(ang) * 32,
          topY + Math.sin(ang) * 16 + 10,
        );
        ctx.stroke();
      }
    }
  } else if (key === 'reflections_courtyard') {
    // Iconic Daniel Libeskind curved glass towers
    for (let i = 0; i < 5; i++) {
      const tx = 70 + i * 204;
      const tg = ctx.createLinearGradient(tx, 50, tx + 105, 315);
      tg.addColorStop(0, '#9db7ca');
      tg.addColorStop(0.5, '#6d8da5');
      tg.addColorStop(1, '#4c697f');
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.moveTo(tx, 315);
      ctx.quadraticCurveTo(tx + 14, 172, tx + 38, 48);
      ctx.lineTo(tx + 104, 62);
      ctx.quadraticCurveTo(tx + 86, 182, tx + 98, 315);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(235,247,255,0.44)';
      ctx.lineWidth = 1.4;
      for (let y = 70; y < 308; y += 12) {
        ctx.beginPath();
        ctx.moveTo(tx + 8, y);
        ctx.lineTo(tx + 96, y);
        ctx.stroke();
      }
    }
    // White low-rise courtyard villas + lush garden + reflecting pool
    drawCondoBlock(0, 262, 1024, 62, '#eef2f5', '#688ea4');
    ctx.fillStyle = '#286c43';
    ctx.fillRect(0, 322, 1024, 66);
    for (let i = 0; i < 42; i++) drawFoliage(rand() * 1024, 336 + rand() * 34, 18 + rand() * 18);
    drawWater(384, '#5a9cb2', '#3f7d94', '#275c70');
  } else if (key === 'construction_west') {
    // Distant MBC / Labrador skyline in atmospheric haze
    for (let i = 0; i < 16; i++) {
      const bx = 18 + i * 64;
      const bh = 48 + rand() * 78;
      drawCondoBlock(bx, 278 - bh, 42 + rand() * 18, bh, '#8ba0b4', '#5c758d');
    }
    // Expansive brown earthworks & active BTO construction site
    const dirt = ctx.createLinearGradient(0, 280, 0, 512);
    dirt.addColorStop(0, '#cbb08a');
    dirt.addColorStop(0.45, '#b68d62');
    dirt.addColorStop(1, '#846b4d');
    ctx.fillStyle = dirt;
    ctx.fillRect(0, 280, 1024, 232);
    // Earthwork ridges & concrete site barriers
    for (let i = 0; i < 45; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(92,68,44,0.28)' : 'rgba(220,196,158,0.22)';
      ctx.fillRect(rand() * 1024, 290 + rand() * 185, 36 + rand() * 90, 4 + rand() * 10);
    }
    ctx.fillStyle = '#2c68b8';
    ctx.fillRect(350, 332, 168, 44);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(130, 382, 440, 14);
    // Red-orange tower cranes with lattice jibs
    for (const cx of [235, 560, 795]) {
      ctx.strokeStyle = '#d44c2a';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cx, 366);
      ctx.lineTo(cx, 224);
      ctx.lineTo(cx + 96, 208);
      ctx.moveTo(cx, 224);
      ctx.lineTo(cx - 28, 228);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(80,80,80,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + 68, 213);
      ctx.lineTo(cx + 68, 308);
      ctx.stroke();
    }
    for (let i = 0; i < 24; i++) drawFoliage(rand() * 1024, 480 + rand() * 24, 18 + rand() * 16);
  } else {
    // Corals: Sentosa lush forested ridge + Cable Car pylon & gondolas + emerald Keppel Bay canal
    const ridge = ctx.createLinearGradient(0, 198, 0, 315);
    ridge.addColorStop(0, '#3e8455');
    ridge.addColorStop(1, '#205b34');
    ctx.fillStyle = ridge;
    ctx.beginPath();
    ctx.moveTo(0, 275);
    for (let x = 0; x <= 1024; x += 32) {
      ctx.lineTo(x, 218 + Math.sin(x * 0.011 + 1.2) * 24 + Math.cos(x * 0.025) * 7);
    }
    ctx.lineTo(1024, 322);
    ctx.lineTo(0, 322);
    ctx.fill();

    // Sentosa Cable Car tower & cables
    ctx.strokeStyle = '#384650';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(490, 256);
    ctx.lineTo(490, 118);
    ctx.moveTo(476, 134);
    ctx.lineTo(504, 134);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(42,58,72,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 152);
    ctx.quadraticCurveTo(490, 118, 1024, 156);
    ctx.stroke();
    for (const gx of [208, 370, 622, 792]) {
      ctx.fillStyle = '#253544';
      ctx.fillRect(gx - 6, 138, 12, 10);
    }

    for (const bx of [16, 112, 818, 912]) {
      drawCondoBlock(bx, 182, 86, 132, '#e2e8ea', '#566d7a');
    }

    // Waterfront promenade railing + emerald Keppel Bay canal water
    drawWater(314, '#3fb8aa', '#238e86', '#146260');
    ctx.fillStyle = '#c5cccf';
    ctx.fillRect(0, 305, 1024, 12);
    for (let i = 0; i < 22; i++) drawFoliage(rand() * 1024, 300 + rand() * 14, 14 + rand() * 12);
  }

  // Subtle atmospheric horizon haze blend for photographic depth
  const haze = ctx.createLinearGradient(0, 215, 0, 330);
  haze.addColorStop(0, 'rgba(232,244,252,0)');
  haze.addColorStop(0.55, 'rgba(232,244,252,0.22)');
  haze.addColorStop(1, 'rgba(232,244,252,0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 215, 1024, 115);

  const tex = finalizeTex(c, 1, 1, true, 8);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  textureCache.set(cacheKey, tex);
  return tex;
}

/**
 * Loads a real photographic 360° exterior panorama via TextureLoader with SRGBColorSpace,
 * ClampToEdgeWrapping vertical, high anisotropy, caching, and graceful fallback if URL fails.
 * If `onLoaded` is supplied, it fires when the photographic texture is ready (immediately if cached).
 */
export function loadExteriorPanoramaTexture(
  url: string | null | undefined,
  fallbackKey: ExteriorBackdropKey,
  onLoaded?: (tex: THREE.Texture) => void,
): THREE.Texture {
  const fallback = getExteriorBackdropTexture(fallbackKey);
  if (!url) return fallback;

  const cached = panoLoadedCache.get(url);
  if (cached) {
    onLoaded?.(cached);
    return cached;
  }

  const pending = panoPendingCallbacks.get(url);
  if (pending) {
    if (onLoaded) pending.push(onLoaded);
    return fallback;
  }

  const callbacks: Array<(tex: THREE.Texture) => void> = onLoaded ? [onLoaded] : [];
  panoPendingCallbacks.set(url, callbacks);

  const tex = panoLoader.load(
    url,
    loaded => {
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.wrapS = THREE.RepeatWrapping;
      loaded.wrapT = THREE.ClampToEdgeWrapping;
      loaded.anisotropy = 8;
      loaded.minFilter = THREE.LinearMipmapLinearFilter;
      loaded.magFilter = THREE.LinearFilter;
      loaded.generateMipmaps = true;
      loaded.needsUpdate = true;

      panoLoadedCache.set(url, loaded);
      const waiting = panoPendingCallbacks.get(url);
      panoPendingCallbacks.delete(url);
      if (waiting) {
        for (const cb of waiting) cb(loaded);
      }
    },
    undefined,
    () => {
      // Graceful silent fallback on 404 / offline / CORS failure
      panoPendingCallbacks.delete(url);
      (tex as THREE.Texture<TexImageSource>).image = fallback.image;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
    },
  );

  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;

  return tex;
}

/**
 * Loads a real viewing photo (e.g. actual oven / dishwasher / washer front) for 3D appliance surfaces.
 * Cached by URL with SRGBColorSpace, ClampToEdgeWrapping, high anisotropy, and clean brushed-steel fallback.
 */
export function loadPhotoSurfaceTexture(url: string): THREE.Texture {
  const hit = photoSurfaceCache.get(url);
  if (hit) return hit;

  const fallback = getCabinetPbrTextures('clean_steel').map;
  const tex = panoLoader.load(
    url,
    loaded => {
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.wrapS = THREE.ClampToEdgeWrapping;
      loaded.wrapT = THREE.ClampToEdgeWrapping;
      loaded.anisotropy = 8;
      loaded.minFilter = THREE.LinearMipmapLinearFilter;
      loaded.magFilter = THREE.LinearFilter;
      loaded.generateMipmaps = true;
      loaded.needsUpdate = true;
    },
    undefined,
    () => {
      (tex as THREE.Texture<TexImageSource>).image = fallback.image;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
    },
  );
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;

  photoSurfaceCache.set(url, tex);
  return tex;
}
