// 외부 리소스 없이 한 번만 생성해 공유하는 절차적 텍스처 모음.
// - 바다 물결 노멀 + 높이(이음매 없음)
// - 지형 근접 디테일 노이즈 + 숲 캐노피 질감 + 암반 입자
// - 접지 그림자 원판 / 비행운·글로우 스프라이트

import * as THREE from 'three';

interface SharedTextures {
  waveTex: THREE.DataTexture;
  detailTex: THREE.DataTexture;
  contactShadowTex: THREE.CanvasTexture;
}

let cached: SharedTextures | null = null;

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 256×256 이음매 없는 바다 물결 노멀·높이 텍스처(R:dH/dx, G:dH/dz, B:높이, A:거품결). */
function buildWaveTexture(): THREE.DataTexture {
  const N = 128;
  const hgt = new Float32Array(N * N);
  const rng = makeRng(1337);
  const waves: [number, number, number, number][] = [];
  for (let k = 0; k < 28; k++) {
    const fx = Math.round((rng() - 0.5) * 18);
    const fy = Math.round((rng() - 0.5) * 18);
    if (!fx && !fy) continue;
    waves.push([fx, fy, rng() * Math.PI * 2, 1 / Math.pow(Math.hypot(fx, fy), 0.92)]);
  }
  const tables = waves.map(([, , ph, amp]) =>
    Float32Array.from({ length: N }, (_, i) => amp * Math.sin((i / N) * Math.PI * 2 + ph)),
  );
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let h = 0;
      for (let w = 0; w < waves.length; w++) {
        h += tables[w][(waves[w][0] * x + waves[w][1] * y) & (N - 1)];
      }
      hgt[y * N + x] = h;
    }
  }
  const data = new Uint8Array(N * N * 4);
  const at = (x: number, y: number) => hgt[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const dx = (at(x + 1, y) - at(x - 1, y)) * 145;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 145;
      data[i] = 128 + Math.max(-127, Math.min(127, dx));
      data[i + 1] = 128 + Math.max(-127, Math.min(127, dy));
      data[i + 2] = 128 + Math.max(-127, Math.min(127, at(x, y) * 38));
      data[i + 3] = 128 + Math.max(-127, Math.min(127, (at(x + 2, y - 2) - at(x - 2, y + 2)) * 90));
    }
  }
  const tex = new THREE.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 256×256 이음매 없는 근접 지형 디테일 텍스처:
 * R: 거친 지형/바위 FBM, G: 촘촘한 숲 수관(나무 뭉치) 패턴, B: 구름용 부드러운 FBM, A: 도시 불빛용 미세 격자 난수.
 */
function buildDetailTexture(): THREE.DataTexture {
  const N = 256;
  const rng = makeRng(4209);

  // 타일링 가능한 값 노이즈 함수 생성기
  const makeValueNoise = (gridSize: number) => {
    const g = new Float32Array(gridSize * gridSize);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    return (u: number, v: number) => {
      const x = ((u % 1) + 1) % 1 * gridSize;
      const y = ((v % 1) + 1) % 1 * gridSize;
      const x0 = Math.floor(x) % gridSize;
      const y0 = Math.floor(y) % gridSize;
      const x1 = (x0 + 1) % gridSize;
      const y1 = (y0 + 1) % gridSize;
      const fx = x - Math.floor(x);
      const fy = y - Math.floor(y);
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const a = g[y0 * gridSize + x0];
      const b = g[y0 * gridSize + x1];
      const c = g[y1 * gridSize + x0];
      const d = g[y1 * gridSize + x1];
      return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
    };
  };

  const n4 = makeValueNoise(4);
  const n8 = makeValueNoise(8);
  const n16 = makeValueNoise(16);
  const n32 = makeValueNoise(32);
  const n64 = makeValueNoise(64);
  const n128 = makeValueNoise(128);

  // 숲 수관 점(cellular crown bumps)
  const canopyPts: [number, number][] = [];
  const cCells = 24;
  for (let cy = 0; cy < cCells; cy++) {
    for (let cx = 0; cx < cCells; cx++) {
      canopyPts.push([(cx + 0.15 + rng() * 0.7) / cCells, (cy + 0.15 + rng() * 0.7) / cCells]);
    }
  }

  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    const v = y / N;
    const cy0 = Math.floor(v * cCells);
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const cx0 = Math.floor(u * cCells);

      // R: 암반/지표 미세 기복 FBM
      const rock = n16(u, v) * 0.45 + n32(u, v) * 0.30 + n64(u, v) * 0.16 + n128(u, v) * 0.09;

      // G: 숲 수관 덩어리(가장 가까운 나무 중심까지의 거리 기반 볼록한 둥근 수관)
      let minD2 = 9;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = (cy0 + dy + cCells) % cCells;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = (cx0 + dx + cCells) % cCells;
          const pt = canopyPts[ny * cCells + nx];
          let ddx = u - pt[0];
          let ddy = v - pt[1];
          if (ddx > 0.5) ddx -= 1;
          if (ddx < -0.5) ddx += 1;
          if (ddy > 0.5) ddy -= 1;
          if (ddy < -0.5) ddy += 1;
          const d2 = ddx * ddx + ddy * ddy;
          if (d2 < minD2) minD2 = d2;
        }
      }
      const crown = Math.max(0, 1 - Math.sqrt(minD2) * cCells * 1.18);
      const forest = crown * 0.65 + n64(u, v) * 0.22 + n128(u, v) * 0.13;

      // B: 구름용 부드러운 저주파 FBM
      const cloud = n4(u, v) * 0.52 + n8(u, v) * 0.28 + n16(u, v) * 0.13 + n32(u, v) * 0.07;

      // A: 야간 도시 가로등·창문 반짝임
      const city = Math.pow(n64(u, v) * 0.55 + n128(u, v) * 0.45, 1.5);

      const i = (y * N + x) * 4;
      data[i] = Math.round(Math.max(0, Math.min(1, rock)) * 255);
      data[i + 1] = Math.round(Math.max(0, Math.min(1, forest)) * 255);
      data[i + 2] = Math.round(Math.max(0, Math.min(1, cloud)) * 255);
      data[i + 3] = Math.round(Math.max(0, Math.min(1, city)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, N, N);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** 부드러운 방사형 접지 그림자 원판 텍스처. */
function buildContactShadowTexture(): THREE.CanvasTexture {
  const N = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createRadialGradient(N * 0.5, N * 0.5, 2, N * 0.5, N * 0.5, N * 0.48);
  g.addColorStop(0, 'rgba(18, 22, 28, 0.72)');
  g.addColorStop(0.45, 'rgba(18, 22, 28, 0.36)');
  g.addColorStop(0.8, 'rgba(18, 22, 28, 0.08)');
  g.addColorStop(1, 'rgba(18, 22, 28, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  const tex = new THREE.CanvasTexture(cv);
  tex.needsUpdate = true;
  return tex;
}

export function getSharedTextures(): SharedTextures {
  if (!cached) {
    cached = {
      waveTex: buildWaveTexture(),
      detailTex: buildDetailTexture(),
      contactShadowTex: buildContactShadowTexture(),
    };
  }
  return cached;
}

export function disposeSharedTextures(): void {
  if (!cached) return;
  cached.waveTex.dispose();
  cached.detailTex.dispose();
  cached.contactShadowTex.dispose();
  cached = null;
}
