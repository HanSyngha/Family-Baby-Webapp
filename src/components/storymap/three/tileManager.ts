// 위성(sat) · 고도(dem) 타일 매니저:
// - /api/story-tiles/manifest.json 으로 영역별 최대 줌을 파악해 불필요한 404 방지
// - 없는 타일(404)은 부모 타일 UV를 잘라 대체(fallback)
// - LRU 상한(sat 160 + dem 140, 화면에 쓰는 타일은 상한을 넘어도 버리지 않음), 동시 요청 최대 8개, 프레임당 GPU 업로드 2장
// - createImageBitmap 비동기 디코드, DEM은 RGBA16F(고도km·기울기X·기울기Z·해안거리) + CPU 33×33 샘플러로 변환

import * as THREE from 'three';
import {
  DEG2RAD,
  HALF_WORLD_KM,
  WORLD_KM,
  lngLatToTile,
  tileBoundsLngLat,
  tileSizeKm,
} from './coords';

export interface TileRegion {
  z0: number;
  z1: number;
  w: number;
  s: number;
  e: number;
  n: number;
}

export interface TileManifest {
  regions: TileRegion[];
  satMax: number;
  demMax: number;
}

export interface SatTileEntry {
  key: string;
  z: number;
  x: number;
  y: number;
  texture: THREE.Texture;
  /** z>=9 타일의 64×64 다운샘플 sRGB 픽셀(도시·숲·수면 자동 판별용, 타일당 12KB) */
  rgb64: Uint8Array | null;
  uploadedAt: number;
  /** 마지막으로 화면에 쓴 프레임(frameSeq). 쓰는 중인 타일은 버리지 않는다 */
  lastUsed: number;
}

export interface DemTileEntry {
  key: string;
  z: number;
  x: number;
  y: number;
  texture: THREE.DataTexture; // 128×128 RGBA16F: R=고도km, G=기울기X, B=기울기Z, A=해안거리(0바다~1내륙)
  grid: Float32Array;         // 128×128 CPU 샘플링용 실제 고도(m)
  slopeGrid: Float32Array;    // 128×128 CPU 샘플링용 경사도(|∇h|)
  coastGrid: Float32Array;    // 128×128 CPU 샘플링용 해안근접도(0바다~1내륙)
  minM: number;
  maxM: number;
  uploadedAt: number;
  /** 마지막으로 화면에 쓴 프레임(frameSeq). 쓰는 중인 타일은 버리지 않는다 */
  lastUsed: number;
}

export interface ResolvedTexture<T> {
  entry: T;
  /** 요청한 타일이 ancestor 안에서 차지하는 UV 영역 [offsetX, offsetY, scale, scale] */
  rect: [number, number, number, number];
  isExact: boolean;
}

const MAX_SAT_CACHE = 160;
const MAX_DEM_CACHE = 140;
const MAX_COARSE_KEEP = 40; // 줌아웃 때 바로 쓰려고 남겨 두는 z3~6 타일 수
const IN_USE_FRAMES = 60;   // 이 프레임 안에 쓴 타일은 보호(부모→자식 크로스페이드 0.24초 포함)
const MAX_CONCURRENT_FETCH = 8;
const MAX_UPLOADS_PER_FRAME = 2;
const DEM_TEX_SIZE = 128;
const SAT_CPU_SIZE = 64;

interface FetchJob {
  kind: 'sat' | 'dem';
  z: number;
  x: number;
  y: number;
  key: string;
  priority: number;    // 작을수록 먼저 받음 (화면 중앙 0..8, 가장자리 12..35)
  frameSeq: number;    // 가장 최근 프레임 요청이 이전 지역 잔여 요청보다 항상 우선
  isPrefetch: boolean; // 오프스크린 프리페치는 현재 화면 타일 완료 뒤에만 처리
}

interface PendingUpload {
  kind: 'sat' | 'dem';
  z: number;
  x: number;
  y: number;
  key: string;
  priority: number;
  frameSeq: number;
  isPrefetch: boolean;
  bitmap?: ImageBitmap;
  rgb64?: Uint8Array | null;
  demData?: {
    halfFloats: Uint16Array;
    grid: Float32Array;
    slopeGrid: Float32Array;
    coastGrid: Float32Array;
    minM: number;
    maxM: number;
  };
}

function tileKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

export class StoryTileManager {
  private manifest: TileManifest | null = null;
  private readonly maxZoomCache = new Map<string, number>(); // 매 프레임 수천 번 묻는 값이라 기억해 둔다
  private manifestPromise: Promise<TileManifest> | null = null;

  // Map 삽입 순서를 LRU로 활용(접근 시 delete 후 set)
  private satCache = new Map<string, SatTileEntry>();
  private demCache = new Map<string, DemTileEntry>();
  private missingSat = new Set<string>();
  private missingDem = new Set<string>();

  private inflight = new Map<string, boolean>(); // key -> isPrefetch
  private queuedMap = new Map<string, FetchJob>();
  private activeFetches = 0;
  private pendingUploads: PendingUpload[] = [];
  private pendingByKey = new Map<string, PendingUpload>(); // 받았지만 아직 GPU에 안 올린 타일(중복 요청 방지)
  private disposed = false;
  private frameSeq = 1;
  private notFoundCount = 0;

  // DEM 디코드용 재사용 2D 캔버스(256×256) 및 위성 64×64 분류 샘플러 캔버스
  private demCanvas: HTMLCanvasElement;
  private demCtx: CanvasRenderingContext2D;
  private satSampleCanvas: HTMLCanvasElement;
  private satSampleCtx: CanvasRenderingContext2D;
  private maxAnisotropy: number;
  /** CPU 프로프 배치를 재계산할 시그널(z>=9 위성/DEM이 새로 올라오면 증가) */
  public detailRevision = 0;

  // 아직 텍스처가 도착하지 않았을 때 쓸 빈 기본 텍스처
  public readonly fallbackSat: THREE.DataTexture;
  public readonly fallbackDem: THREE.DataTexture;

  private onTileReady?: () => void;

  constructor(onTileReady?: () => void, maxAnisotropy = 16) {
    this.onTileReady = onTileReady;
    this.maxAnisotropy = Math.max(1, Math.min(16, maxAnisotropy));

    this.demCanvas = document.createElement('canvas');
    this.demCanvas.width = 256;
    this.demCanvas.height = 256;
    this.demCtx = this.demCanvas.getContext('2d', { willReadFrequently: true })!;
    this.demCtx.imageSmoothingEnabled = false; // 128칸으로 줄여 둔 고도 타일도 값이 섞이지 않게 그대로 늘려 읽는다

    this.satSampleCanvas = document.createElement('canvas');
    this.satSampleCanvas.width = SAT_CPU_SIZE;
    this.satSampleCanvas.height = SAT_CPU_SIZE;
    this.satSampleCtx = this.satSampleCanvas.getContext('2d', { willReadFrequently: true })!;

    // 기본 바다빛 위성 폴백(로딩 전 잠깐 표시)
    const satPx = new Uint8Array([28, 72, 108, 255]);
    this.fallbackSat = new THREE.DataTexture(satPx, 1, 1);
    this.fallbackSat.colorSpace = THREE.SRGBColorSpace;
    this.fallbackSat.needsUpdate = true;

    // 기본 고도 0m 평탄 DEM 폴백
    const demPx = new Uint16Array([
      THREE.DataUtils.toHalfFloat(0),
      THREE.DataUtils.toHalfFloat(0),
      THREE.DataUtils.toHalfFloat(0),
      THREE.DataUtils.toHalfFloat(0),
    ]);
    this.fallbackDem = new THREE.DataTexture(demPx, 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.fallbackDem.magFilter = THREE.LinearFilter;
    this.fallbackDem.minFilter = THREE.LinearFilter;
    this.fallbackDem.needsUpdate = true;
  }

  /** manifest.json 을 비동기로 불러오고 기본 세계 타일(z0~2)을 즉시 선요청한다. */
  async loadManifest(): Promise<TileManifest> {
    if (this.manifest) return this.manifest;
    if (!this.manifestPromise) {
      this.manifestPromise = fetch('/api/story-tiles/manifest.json')
        .then(r => (r.ok ? r.json() : Promise.reject(new Error('manifest'))))
        .then((m: TileManifest) => {
          this.manifest = m;
          this.bootstrapCoarseTiles();
          return m;
        })
        .catch(() => {
          const fallback: TileManifest = {
            regions: [{ z0: 0, z1: 6, w: -180, s: -85, e: 180, n: 85 }],
            satMax: 13,
            demMax: 11,
          };
          this.manifest = fallback;
          this.bootstrapCoarseTiles();
          return fallback;
        });
    }
    return this.manifestPromise;
  }

  /** 첫 장이 2초 안에 거친 타일로라도 바로 뜨도록 z0~1 세계 베이스를 먼저 받는다. */
  private bootstrapCoarseTiles(): void {
    this.requestTile('sat', 0, 0, 0, 0, false);
    this.requestTile('dem', 0, 0, 0, 0, false);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        this.requestTile('sat', 1, x, y, 1, false);
        this.requestTile('dem', 1, x, y, 1, false);
      }
    }
  }

  public get satMax(): number {
    return this.manifest?.satMax ?? 13;
  }

  public get demMax(): number {
    return this.manifest?.demMax ?? 11;
  }

  /** manifest 기준으로 해당 타일이 서버에 존재할 수 있는지 빠르게 검사한다. */
  public isTileAvailable(kind: 'sat' | 'dem', z: number, x: number, y: number): boolean {
    if (z < 0) return false;
    const maxZ = kind === 'sat' ? this.satMax : this.demMax;
    if (z > maxZ) return false;
    const key = tileKey(z, x, y);
    if (kind === 'sat' ? this.missingSat.has(key) : this.missingDem.has(key)) return false;
    if (z <= 6) return true; // 세계 전체는 z0~6 항상 존재
    if (!this.manifest) return false;

    const b = tileBoundsLngLat(z, x, y);
    for (const r of this.manifest.regions) {
      if (z < r.z0 || z > r.z1) continue;
      if (b.e >= r.w && b.w <= r.e && b.n >= r.s && b.s <= r.n) {
        return true;
      }
    }
    return false;
  }

  /** 특정 타일 위치에서 manifest가 지원하는 최대 위성 줌 레벨을 구한다. */
  public maxZoomAtTile(z: number, x: number, y: number): number {
    if (!this.manifest) return 6;
    const key = tileKey(z, x, y);
    const hit = this.maxZoomCache.get(key);
    if (hit !== undefined) return hit;
    const b = tileBoundsLngLat(z, x, y);
    let best = 6;
    for (const r of this.manifest.regions) {
      if (r.z1 <= best) continue;
      if (b.e >= r.w && b.w <= r.e && b.n >= r.s && b.s <= r.n) {
        best = Math.max(best, r.z1);
      }
    }
    const out = Math.min(best, this.satMax);
    if (this.maxZoomCache.size > 20000) this.maxZoomCache.clear();
    this.maxZoomCache.set(key, out);
    return out;
  }

  /** 위경도에서 지원되는 최대 위성 줌(카메라 z13 한계 계산에 활용). */
  public maxZoomAtLngLat(lng: number, lat: number): number {
    if (!this.manifest) return 12;
    let best = 6;
    for (const r of this.manifest.regions) {
      if (r.z1 <= best) continue;
      if (lng >= r.w && lng <= r.e && lat >= r.s && lat <= r.n) {
        best = Math.max(best, r.z1);
      }
    }
    return Math.min(best, this.satMax);
  }

  /** 특정 타일이 서버에서 404(없음)로 확정되었는지 확인한다. */
  public isKnownMissing(kind: 'sat' | 'dem', z: number, x: number, y: number): boolean {
    const k = tileKey(z, x, y);
    return kind === 'sat' ? this.missingSat.has(k) : this.missingDem.has(k);
  }

  /**
   * 주어진 (z, x, y)에 가장 가까운 로드된 위성 텍스처와 서브 UV 사각형을 반환한다.
   * ImageBitmap은 flipY=false(V=0 북쪽, V=1 남쪽)로 통일해 DEM과 방향을 완벽히 일치시킨다.
   */
  public resolveSat(z: number, x: number, y: number, priority = 10): ResolvedTexture<SatTileEntry> | null {
    const exactKey = tileKey(z, x, y);
    const exact = this.satCache.get(exactKey);
    if (exact) {
      this.touchSat(exactKey, exact);
      return { entry: exact, rect: [0, 0, 1, 1], isExact: true };
    }

    // 1) 목표 상세 타일(z12/z13)을 현재 화면(non-prefetch)으로 즉시 요청
    if (this.isTileAvailable('sat', z, x, y)) {
      this.requestTile('sat', z, x, y, priority, false);
    }

    // 2) 이미 캐시된 가장 가까운 부모를 즉시 반환(부모가 보이는 동안 자식을 받는다)
    let cz = z;
    let cx = x;
    let cy = y;
    let ox = 0;
    let oy = 0;
    let scale = 1;
    let bestHit: ResolvedTexture<SatTileEntry> | null = null;
    let fallbackTarget: { z: number; x: number; y: number } | null = null;

    while (cz > 0) {
      const subX = cx & 1;
      const subY = cy & 1;
      ox = ox * 0.5 + subX * 0.5;
      oy = oy * 0.5 + subY * 0.5;
      scale *= 0.5;
      cz -= 1;
      cx >>= 1;
      cy >>= 1;

      const k = tileKey(cz, cx, cy);
      const hit = this.satCache.get(k);
      if (hit) {
        this.touchSat(k, hit);
        bestHit = { entry: hit, rect: [ox, oy, scale, scale], isExact: false };
        break;
      }
      // 아직 캐시된 부모가 없고 z6 이하 지역 베이스가 비어 있으면 딱 1장만 보조 요청(지역 전체를 1번에 덮음)
      if (!fallbackTarget && cz === Math.min(6, Math.max(3, z - 3)) && this.isTileAvailable('sat', cz, cx, cy)) {
        fallbackTarget = { z: cz, x: cx, y: cy };
      }
    }

    // z6 이상 부모조차 없을 때만 거친 부모 1장을 최우선 요청(중간 줌 5단계 중복 업로드 병목 완전 제거!)
    if (fallbackTarget && (!bestHit || bestHit.entry.z < Math.min(6, z - 4))) {
      this.requestTile('sat', fallbackTarget.z, fallbackTarget.x, fallbackTarget.y, Math.max(0, priority - 6), false);
    } else if (!this.isTileAvailable('sat', z, x, y) && z > 0) {
      // 목표 z 자체가 404라면 바로 아래 가용한 부모 1단계만 요청
      let az = z - 1, ax = x >> 1, ay = y >> 1;
      while (az >= 0) {
        if (this.satCache.has(tileKey(az, ax, ay))) break;
        if (this.isTileAvailable('sat', az, ax, ay)) {
          this.requestTile('sat', az, ax, ay, priority, false);
          break;
        }
        az--; ax >>= 1; ay >>= 1;
      }
    }
    return bestHit;
  }

  /**
   * 주어진 (z, x, y)에 가장 가까운 로드된 DEM 텍스처와 서브 UV 사각형을 반환한다.
   * DataTexture는 flipY=false이므로 V=0이 북쪽(y=0), V=1이 남쪽(y=1).
   */
  public resolveDem(z: number, x: number, y: number, priority = 8): ResolvedTexture<DemTileEntry> | null {
    let cz = z;
    let cx = x;
    let cy = y;
    let ox = 0;
    let oy = 0;
    let scale = 1;

    while (cz > this.demMax) {
      const subX = cx & 1;
      const subY = cy & 1;
      ox = ox * 0.5 + subX * 0.5;
      oy = oy * 0.5 + subY * 0.5;
      scale *= 0.5;
      cz -= 1;
      cx >>= 1;
      cy >>= 1;
    }

    const reqZ = cz;
    const reqX = cx;
    const reqY = cy;
    const reqKey = tileKey(reqZ, reqX, reqY);
    const exact = this.demCache.get(reqKey);
    if (exact) {
      this.touchDem(reqKey, exact);
      return { entry: exact, rect: [ox, oy, scale, scale], isExact: true };
    }

    if (this.isTileAvailable('dem', reqZ, reqX, reqY)) {
      this.requestTile('dem', reqZ, reqX, reqY, priority, false);
    }

    let bestHit: ResolvedTexture<DemTileEntry> | null = null;
    let fallbackTarget: { z: number; x: number; y: number } | null = null;
    while (cz > 0) {
      const subX = cx & 1;
      const subY = cy & 1;
      ox = ox * 0.5 + subX * 0.5;
      oy = oy * 0.5 + subY * 0.5;
      scale *= 0.5;
      cz -= 1;
      cx >>= 1;
      cy >>= 1;

      const k = tileKey(cz, cx, cy);
      const hit = this.demCache.get(k);
      if (hit) {
        this.touchDem(k, hit);
        bestHit = { entry: hit, rect: [ox, oy, scale, scale], isExact: false };
        break;
      }
      if (!fallbackTarget && cz === Math.min(6, Math.max(3, reqZ - 3)) && this.isTileAvailable('dem', cz, cx, cy)) {
        fallbackTarget = { z: cz, x: cx, y: cy };
      }
    }

    if (fallbackTarget && (!bestHit || bestHit.entry.z < Math.min(6, reqZ - 4))) {
      this.requestTile('dem', fallbackTarget.z, fallbackTarget.x, fallbackTarget.y, Math.max(0, priority - 6), false);
    } else if (!this.isTileAvailable('dem', reqZ, reqX, reqY) && reqZ > 0) {
      let az = reqZ - 1, ax = reqX >> 1, ay = reqY >> 1;
      while (az >= 0) {
        if (this.demCache.has(tileKey(az, ax, ay))) break;
        if (this.isTileAvailable('dem', az, ax, ay)) {
          this.requestTile('dem', az, ax, ay, priority, false);
          break;
        }
        az--; ax >>= 1; ay >>= 1;
      }
    }
    return bestHit;
  }

  /**
   * CPU 지형 고도(m) 샘플러: 카메라 지형 뚫림 방지, 탈것·경로·핀 접지에 사용.
   * 캐시된 가장 높은 줌의 DEM 타일을 찾아 쌍선형 보간한다.
   */
  public sampleElevationMeters(mercX: number, mercZ: number): number {
    // [0, 1) 정규화 메르카토르 좌표
    let u = (mercX + HALF_WORLD_KM) / WORLD_KM;
    u = ((u % 1) + 1) % 1;
    const v = Math.max(0, Math.min(0.999999, (mercZ + HALF_WORLD_KM) / WORLD_KM));

    for (let z = this.demMax; z >= 0; z--) {
      const n = Math.pow(2, z);
      const fx = u * n;
      const fy = v * n;
      const tx = Math.floor(fx) % n;
      const ty = Math.max(0, Math.min(n - 1, Math.floor(fy)));
      const hit = this.demCache.get(tileKey(z, tx, ty));
      if (!hit) continue;

      const lu = Math.max(0, Math.min(1, fx - Math.floor(fx)));
      const lv = Math.max(0, Math.min(1, fy - Math.floor(fy)));
      const gx = lu * (DEM_TEX_SIZE - 1);
      const gy = lv * (DEM_TEX_SIZE - 1);
      const x0 = Math.min(DEM_TEX_SIZE - 2, Math.floor(gx));
      const y0 = Math.min(DEM_TEX_SIZE - 2, Math.floor(gy));
      const sx = gx - x0;
      const sy = gy - y0;
      const g = hit.grid;
      const h00 = g[y0 * DEM_TEX_SIZE + x0];
      const h10 = g[y0 * DEM_TEX_SIZE + x0 + 1];
      const h01 = g[(y0 + 1) * DEM_TEX_SIZE + x0];
      const h11 = g[(y0 + 1) * DEM_TEX_SIZE + x0 + 1];
      return (h00 * (1 - sx) + h10 * sx) * (1 - sy) + (h01 * (1 - sx) + h11 * sx) * sy;
    }
    return 0;
  }

  /**
   * CPU 고도(m)·경사도·해안근접도 통합 샘플러(3D 도시 건물·나무 배치 및 수면/산악 제외용).
   */
  public sampleDemInfo(mercX: number, mercZ: number): {
    elevM: number;
    slope: number;
    coast: number;
    z: number;
  } | null {
    let u = (mercX + HALF_WORLD_KM) / WORLD_KM;
    u = ((u % 1) + 1) % 1;
    const v = Math.max(0, Math.min(0.999999, (mercZ + HALF_WORLD_KM) / WORLD_KM));

    for (let z = this.demMax; z >= 0; z--) {
      const n = Math.pow(2, z);
      const fx = u * n;
      const fy = v * n;
      const tx = Math.floor(fx) % n;
      const ty = Math.max(0, Math.min(n - 1, Math.floor(fy)));
      const hit = this.demCache.get(tileKey(z, tx, ty));
      if (!hit) continue;

      const lu = Math.max(0, Math.min(1, fx - Math.floor(fx)));
      const lv = Math.max(0, Math.min(1, fy - Math.floor(fy)));
      const gx = lu * (DEM_TEX_SIZE - 1);
      const gy = lv * (DEM_TEX_SIZE - 1);
      const x0 = Math.min(DEM_TEX_SIZE - 2, Math.floor(gx));
      const y0 = Math.min(DEM_TEX_SIZE - 2, Math.floor(gy));
      const sx = gx - x0;
      const sy = gy - y0;
      const i00 = y0 * DEM_TEX_SIZE + x0;
      const i10 = i00 + 1;
      const i01 = i00 + DEM_TEX_SIZE;
      const i11 = i01 + 1;

      const bilerp = (arr: Float32Array) =>
        (arr[i00] * (1 - sx) + arr[i10] * sx) * (1 - sy) +
        (arr[i01] * (1 - sx) + arr[i11] * sx) * sy;

      return {
        elevM: bilerp(hit.grid),
        slope: bilerp(hit.slopeGrid),
        coast: bilerp(hit.coastGrid),
        z,
      };
    }
    return null;
  }

  /**
   * CPU 위성 색(0..1 sRGB) 샘플러: z>=9 캐시 타일에서 도시(회·베이지)/숲(초록)/수면(파랑·어둠)을 정확히 분류.
   */
  public sampleSatRgb(mercX: number, mercZ: number): {
    r: number;
    g: number;
    b: number;
    z: number;
  } | null {
    let u = (mercX + HALF_WORLD_KM) / WORLD_KM;
    u = ((u % 1) + 1) % 1;
    const v = Math.max(0, Math.min(0.999999, (mercZ + HALF_WORLD_KM) / WORLD_KM));

    for (let z = this.satMax; z >= 9; z--) {
      const n = Math.pow(2, z);
      const fx = u * n;
      const fy = v * n;
      const tx = Math.floor(fx) % n;
      const ty = Math.max(0, Math.min(n - 1, Math.floor(fy)));
      const hit = this.satCache.get(tileKey(z, tx, ty));
      if (!hit || !hit.rgb64) continue;

      const lu = Math.max(0, Math.min(1, fx - Math.floor(fx)));
      const lv = Math.max(0, Math.min(1, fy - Math.floor(fy)));
      const ix = Math.min(SAT_CPU_SIZE - 1, Math.floor(lu * SAT_CPU_SIZE));
      const iy = Math.min(SAT_CPU_SIZE - 1, Math.floor(lv * SAT_CPU_SIZE));
      const o = (iy * SAT_CPU_SIZE + ix) * 3;
      return {
        r: hit.rgb64[o] / 255,
        g: hit.rgb64[o + 1] / 255,
        b: hit.rgb64[o + 2] / 255,
        z,
      };
    }
    return null;
  }

  /**
   * 다음 머문 곳(이동 시작 시)·비행 목적지의 z11~z13 타일을 오프스크린 프리페치(isPrefetch=true)로 미리 받아 둔다.
   * 현재 화면의 visible 타일보다 항상 낮은 우선순위로 처리되어 현재 화면 선명도를 전혀 방해하지 않는다.
   */
  public prefetchArea(lat: number, lng: number, targetZoom = 13, basePriority = 40, wide = false): void {
    const clampedZ = Math.min(targetZoom, this.maxZoomAtLngLat(lng, lat));
    // 이동 도착 즉시 선명하도록 거친 부모(z8) + 상세(z11~clampedZ) 핵심 타일만 간결하게 프리페치
    const zooms = [...new Set([Math.min(8, clampedZ), Math.min(11, clampedZ), clampedZ])];
    for (const z of zooms) {
      const c = lngLatToTile(lng, lat, z);
      const n = Math.pow(2, z);
      const r = wide && (z >= 11 || z === clampedZ) ? 1 : 0;
      for (let dy = -r; dy <= r; dy++) {
        const ty = Math.max(0, Math.min(n - 1, c.y + dy));
        for (let dx = -r; dx <= r; dx++) {
          const tx = ((c.x + dx) % n + n) % n;
          const prio = basePriority + z + Math.abs(dx) + Math.abs(dy);
          if (this.isTileAvailable('sat', z, tx, ty)) {
            this.requestTile('sat', z, tx, ty, prio, true);
          }
          if (z <= this.demMax && this.isTileAvailable('dem', z, tx, ty)) {
            this.requestTile('dem', z, tx, ty, prio - 1, true);
          }
        }
      }
    }
  }

  /** 매 프레임 호출: 현재 화면(non-prefetch) 타일을 최우선으로 최대 2장 GPU 업로드. */
  public processUploads(nowSec: number): number {
    this.frameSeq++;

    // 오래된 오프스크린/프리페치 미업로드 비트맵만 정리(현재 화면의 최신 visible 타일은 절대 버리지 않음!)
    if (this.pendingUploads.length > 96) {
      for (let i = this.pendingUploads.length - 1; i >= 0 && this.pendingUploads.length > 72; i--) {
        const it = this.pendingUploads[i];
        const isStale = it.isPrefetch || this.frameSeq - it.frameSeq > 90;
        if (isStale) {
          this.pendingUploads.splice(i, 1);
          this.pendingByKey.delete(`${it.kind}:${it.key}`);
          it.bitmap?.close();
        }
      }
    }

    let uploaded = 0;
    while (uploaded < MAX_UPLOADS_PER_FRAME && this.pendingUploads.length > 0) {
      // 1순위: 현재 화면(non-prefetch) 최신 프레임 타일 (화면 중앙·탈것·머문 곳 priority 최우선!)
      // 2순위: 오프스크린 프리페치 타일
      let bestIdx = 0;
      const rankOf = (it: PendingUpload): number => {
        const pfPenalty = it.isPrefetch ? 10000 : 0;
        const stalePenalty = this.frameSeq - it.frameSeq > 50 ? 4000 : 0;
        // z<=6 기초 베이스는 최우선, 그 다음은 z12/z13 포함 priority 순(화면 중앙 먼저!)
        const baseBias = it.z <= 6 ? -20 : 0;
        return pfPenalty + stalePenalty + it.priority + baseBias;
      };
      let bestRank = rankOf(this.pendingUploads[0]);
      for (let i = 1; i < this.pendingUploads.length; i++) {
        const r = rankOf(this.pendingUploads[i]);
        if (r < bestRank) {
          bestRank = r;
          bestIdx = i;
        }
      }
      const [item] = this.pendingUploads.splice(bestIdx, 1);
      this.pendingByKey.delete(`${item.kind}:${item.key}`);
      if (this.disposed) {
        item.bitmap?.close();
        continue;
      }

      if (item.kind === 'sat' && item.bitmap) {
        const tex = new THREE.Texture(item.bitmap);
        tex.colorSpace = THREE.SRGBColorSpace;
        // ImageBitmap은 항상 상단(북쪽)이 V=0이므로 flipY=false로 명시해 전 브라우저 일치 보장
        tex.flipY = false;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        // 비스듬히 내려다볼 때도 위성 질감이 흐려지지 않게 하드웨어 최대 이방성 필터 적용
        tex.anisotropy = this.maxAnisotropy;
        tex.needsUpdate = true;

        const entry: SatTileEntry = {
          key: item.key,
          z: item.z,
          x: item.x,
          y: item.y,
          texture: tex,
          rgb64: item.rgb64 ?? null,
          uploadedAt: nowSec,
          lastUsed: this.frameSeq,
        };
        this.putSat(item.key, entry);
        if (item.z >= 9) this.detailRevision++;
        uploaded++;
      } else if (item.kind === 'dem' && item.demData) {
        const tex = new THREE.DataTexture(
          item.demData.halfFloats,
          DEM_TEX_SIZE,
          DEM_TEX_SIZE,
          THREE.RGBAFormat,
          THREE.HalfFloatType,
        );
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearFilter;
        tex.flipY = false;
        tex.needsUpdate = true;

        const entry: DemTileEntry = {
          key: item.key,
          z: item.z,
          x: item.x,
          y: item.y,
          texture: tex,
          grid: item.demData.grid,
          slopeGrid: item.demData.slopeGrid,
          coastGrid: item.demData.coastGrid,
          minM: item.demData.minM,
          maxM: item.demData.maxM,
          uploadedAt: nowSec,
          lastUsed: this.frameSeq,
        };
        this.putDem(item.key, entry);
        if (item.z >= 8) this.detailRevision++;
        uploaded++;
      }
    }

    if (uploaded > 0) {
      this.onTileReady?.();
    }
    // 업로드로 대기열에 여유가 생기면 다음 페치 배치를 즉시 이어감(백프레셔 해소)
    if (this.queuedMap.size > 0 && this.pendingUploads.length < 22) {
      this.pumpQueue();
    }
    return uploaded;
  }

  public getStats() {
    let visibleQueued = 0;
    for (const j of this.queuedMap.values()) {
      if (!j.isPrefetch && this.frameSeq - j.frameSeq <= 30) visibleQueued++;
    }
    let visibleInflight = 0;
    for (const isPf of this.inflight.values()) {
      if (!isPf) visibleInflight++;
    }
    let visiblePendingUp = 0;
    for (const u of this.pendingUploads) {
      if (!u.isPrefetch && this.frameSeq - u.frameSeq <= 50) visiblePendingUp++;
    }
    return {
      satCached: this.satCache.size,
      demCached: this.demCache.size,
      queued: this.queuedMap.size,
      inflight: this.activeFetches,
      pendingUploads: this.pendingUploads.length,
      visiblePending: visibleQueued + visibleInflight + visiblePendingUp,
      notFoundCount: this.notFoundCount,
    };
  }

  public dispose(): void {
    this.disposed = true;
    for (const e of this.satCache.values()) {
      const img = e.texture.image as ImageBitmap | undefined;
      e.texture.dispose();
      img?.close?.();
    }
    this.satCache.clear();
    for (const e of this.demCache.values()) {
      e.texture.dispose();
    }
    this.demCache.clear();
    for (const u of this.pendingUploads) {
      u.bitmap?.close();
    }
    this.pendingUploads.length = 0;
    this.pendingByKey.clear();
    this.queuedMap.clear();
    this.fallbackSat.dispose();
    this.fallbackDem.dispose();
  }

  private requestTile(
    kind: 'sat' | 'dem',
    z: number,
    x: number,
    y: number,
    priority: number,
    isPrefetch = false,
  ): void {
    if (this.disposed) return;
    const key = tileKey(z, x, y);
    const fullKey = `${kind}:${key}`;
    if (kind === 'sat' ? this.satCache.has(key) || this.missingSat.has(key) : this.demCache.has(key) || this.missingDem.has(key)) {
      return;
    }
    if (this.inflight.has(fullKey)) {
      if (!isPrefetch) this.inflight.set(fullKey, false);
      return;
    }

    const waiting = this.pendingByKey.get(fullKey);
    if (waiting) {
      if (!isPrefetch) {
        waiting.isPrefetch = false;
        waiting.frameSeq = this.frameSeq;
        if (priority < waiting.priority) waiting.priority = priority;
      }
      return;
    }

    const existing = this.queuedMap.get(fullKey);
    if (existing) {
      // 프리페치로 대기 중이던 타일이 실제 화면에 들어오면 즉시 visible 승격!
      if (!isPrefetch) {
        existing.isPrefetch = false;
        existing.frameSeq = this.frameSeq;
      }
      if (priority < existing.priority) existing.priority = priority;
      return;
    }

    this.queuedMap.set(fullKey, { kind, z, x, y, key, priority, frameSeq: this.frameSeq, isPrefetch });
    if (this.queuedMap.size > 140) {
      let worstKey: string | null = null;
      let worstScore = -Infinity;
      for (const [k, job] of this.queuedMap) {
        const pfPen = job.isPrefetch ? 5000 : 0;
        const stalePen = (this.frameSeq - job.frameSeq) * 12;
        const score = pfPen + job.priority + stalePen;
        if (score > worstScore) {
          worstScore = score;
          worstKey = k;
        }
      }
      if (worstKey) this.queuedMap.delete(worstKey);
    }
    this.pumpQueue();
  }

  private addPending(item: PendingUpload): void {
    this.pendingUploads.push(item);
    this.pendingByKey.set(`${item.kind}:${item.key}`, item);
  }

  private pumpQueue(): void {
    // GPU 업로드 대기열이 충분히 차 있으면 과도한 디코드·메모리 낭비를 막기 위해 일시 배압
    if (this.pendingUploads.length >= 24) return;
    while (!this.disposed && this.activeFetches < MAX_CONCURRENT_FETCH && this.queuedMap.size > 0) {
      if (this.pendingUploads.length + this.activeFetches >= 28) break;
      // 1순위: 현재 화면(non-prefetch) 최신 프레임 타일(화면 중앙·탈것·머문 곳 먼저!), 2순위: 프리페치
      let bestKey: string | null = null;
      let bestJob: FetchJob | null = null;
      let bestRank = Infinity;
      for (const [k, job] of this.queuedMap) {
        const age = this.frameSeq - job.frameSeq;
        // 화면에서 벗어난 오래된 non-prefetch 요청은 자동 폐기해 새 지역 전환 즉시 반응
        if (!job.isPrefetch && age > 45) {
          this.queuedMap.delete(k);
          continue;
        }
        const pfBucket = job.isPrefetch ? 10000 : 0;
        const staleBucket = age <= 15 ? 0 : 1200;
        const baseBias = job.z <= 6 ? -20 : 0;
        const rank = pfBucket + staleBucket + job.priority + baseBias;
        if (rank < bestRank) {
          bestRank = rank;
          bestJob = job;
          bestKey = k;
        }
      }
      if (!bestKey || !bestJob) break;
      this.queuedMap.delete(bestKey);
      this.inflight.set(bestKey, bestJob.isPrefetch);
      this.activeFetches++;
      this.runFetch(bestJob, bestKey);
    }
  }

  private async runFetch(job: FetchJob, fullKey: string): Promise<void> {
    const url =
      job.kind === 'sat'
        ? `/api/story-tiles/sat/${job.z}/${job.x}/${job.y}.webp`
        : `/api/story-tiles/dem/${job.z}/${job.x}/${job.y}.png?v=2`;
    try {
      const res = await fetch(url);
      if (this.disposed) return;
      if (!res.ok) {
        if (res.status === 404) {
          this.notFoundCount++;
          if (job.kind === 'sat') this.missingSat.add(job.key);
          else this.missingDem.add(job.key);
        }
        return;
      }
      const blob = await res.blob();
      if (this.disposed) return;
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
      if (this.disposed) {
        bitmap.close();
        return;
      }

      const stillVisible = this.inflight.get(fullKey) === false;
      const effectivePrefetch = job.isPrefetch && !stillVisible;

      if (job.kind === 'sat') {
        let rgb64: Uint8Array | null = null;
        if (job.z >= 9) {
          this.satSampleCtx.drawImage(bitmap, 0, 0, SAT_CPU_SIZE, SAT_CPU_SIZE);
          const rgba = this.satSampleCtx.getImageData(0, 0, SAT_CPU_SIZE, SAT_CPU_SIZE).data;
          rgb64 = new Uint8Array(SAT_CPU_SIZE * SAT_CPU_SIZE * 3);
          for (let p = 0, q = 0; p < rgba.length; p += 4, q += 3) {
            rgb64[q] = rgba[p];
            rgb64[q + 1] = rgba[p + 1];
            rgb64[q + 2] = rgba[p + 2];
          }
        }
        this.addPending({
          kind: 'sat',
          z: job.z,
          x: job.x,
          y: job.y,
          key: job.key,
          priority: job.priority,
          frameSeq: effectivePrefetch ? job.frameSeq : this.frameSeq,
          isPrefetch: effectivePrefetch,
          bitmap,
          rgb64,
        });
      } else {
        const demData = this.decodeTerrariumDem(bitmap, job.z, job.x, job.y);
        bitmap.close();
        this.addPending({
          kind: 'dem',
          z: job.z,
          x: job.x,
          y: job.y,
          key: job.key,
          priority: job.priority,
          frameSeq: effectivePrefetch ? job.frameSeq : this.frameSeq,
          isPrefetch: effectivePrefetch,
          demData,
        });
      }
    } catch {
      // 네트워크 일시 오류는 무시하고 다음 프레임에 재시도 가능하게 둔다.
    } finally {
      this.inflight.delete(fullKey);
      this.activeFetches = Math.max(0, this.activeFetches - 1);
      this.pumpQueue();
    }
  }

  /**
   * 128×128 또는 256×256 Terrarium PNG(m = R*256 + G + B/256 - 32768)를 디코드해
   * 128×128 RGBA16F(고도km, 실제 기울기X, 실제 기울기Z, 해안 거리 0..1)와 128×128 CPU 배열로 만든다.
   */
  private decodeTerrariumDem(bitmap: ImageBitmap, z: number, _x: number, y: number) {
    const N = DEM_TEX_SIZE; // 128
    const elev = new Float32Array(N * N);
    let minM = Infinity;
    let maxM = -Infinity;

    if (bitmap.width === N && bitmap.height === N) {
      // 128×128 고도 타일(dem128)은 보간 없이 1:1 픽셀 그대로 읽어 4배 빠르게 정확히 복원
      this.demCtx.imageSmoothingEnabled = false;
      this.demCtx.drawImage(bitmap, 0, 0, N, N);
      const px = this.demCtx.getImageData(0, 0, N, N).data;
      for (let k = 0; k < N * N; k++) {
        const idx = k * 4;
        const m = px[idx] * 256 + px[idx + 1] + px[idx + 2] / 256 - 32768;
        elev[k] = m;
        if (m < minM) minM = m;
        if (m > maxM) maxM = m;
      }
    } else {
      this.demCtx.imageSmoothingEnabled = false;
      this.demCtx.drawImage(bitmap, 0, 0, 256, 256);
      const px = this.demCtx.getImageData(0, 0, 256, 256).data;
      // 2×2 평균 다운샘플(256px 원본 타일용)
      for (let j = 0; j < N; j++) {
        const sy = j * 2;
        for (let i = 0; i < N; i++) {
          const sx = i * 2;
          let sum = 0;
          for (let dy = 0; dy < 2; dy++) {
            const row = (sy + dy) * 256;
            for (let dx = 0; dx < 2; dx++) {
              const idx = (row + sx + dx) * 4;
              sum += px[idx] * 256 + px[idx + 1] + px[idx + 2] / 256 - 32768;
            }
          }
          const m = sum * 0.25;
          elev[j * N + i] = m;
          if (m < minM) minM = m;
          if (m > maxM) maxM = m;
        }
      }
    }

    // CPU 샘플링에도 GPU와 동일한 128×128 배열을 그대로 사용해 지형·탈것·선로 오차 제로화
    const grid = elev;

    // 해안선 근접도(A 채널): 육지(elev > 0.5m) 마스크를 2회 분리형 블러해 얕은 바다 띠 표현
    const coast = new Float32Array(N * N);
    const tmp = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) {
      coast[k] = elev[k] > 0.5 ? 1.0 : 0.0;
    }
    const rad = 5;
    for (let pass = 0; pass < 2; pass++) {
      // 가로 블러
      for (let j = 0; j < N; j++) {
        const row = j * N;
        let acc = 0;
        for (let t = -rad; t <= rad; t++) acc += coast[row + Math.max(0, Math.min(N - 1, t))];
        for (let i = 0; i < N; i++) {
          tmp[row + i] = acc / (rad * 2 + 1);
          acc += coast[row + Math.min(N - 1, i + rad + 1)] - coast[row + Math.max(0, i - rad)];
        }
      }
      // 세로 블러
      for (let i = 0; i < N; i++) {
        let acc = 0;
        for (let t = -rad; t <= rad; t++) acc += tmp[Math.max(0, Math.min(N - 1, t)) * N + i];
        for (let j = 0; j < N; j++) {
          coast[j * N + i] = acc / (rad * 2 + 1);
          acc += tmp[Math.min(N - 1, j + rad + 1) * N + i] - tmp[Math.max(0, j - rad) * N + i];
        }
      }
    }

    // 타일 중심 위도 기준 실제 수평 간격(km) — 법선 기울기가 위도에 상관없이 일관되게 계산됨
    const b = tileBoundsLngLat(z, 0, y);
    const midLat = (b.n + b.s) * 0.5;
    const cosLat = Math.max(0.12, Math.cos(midLat * DEG2RAD));
    const dxTrueKm = (tileSizeKm(z) / (N - 1)) * cosLat;
    const invTwoDx = 1 / Math.max(1e-4, 2 * dxTrueKm);

    const halfFloats = new Uint16Array(N * N * 4);
    const slopeGrid = new Float32Array(N * N);
    const toHalf = THREE.DataUtils.toHalfFloat;

    for (let j = 0; j < N; j++) {
      const jm = Math.max(0, j - 1);
      const jp = Math.min(N - 1, j + 1);
      for (let i = 0; i < N; i++) {
        const im = Math.max(0, i - 1);
        const ip = Math.min(N - 1, i + 1);
        const hKm = Math.max(-0.5, elev[j * N + i] / 1000);
        const hL = Math.max(0, elev[j * N + im] / 1000);
        const hR = Math.max(0, elev[j * N + ip] / 1000);
        const hU = Math.max(0, elev[jm * N + i] / 1000);
        const hD = Math.max(0, elev[jp * N + i] / 1000);
        // 절벽 잡음 방지를 위해 기울기를 합리적 범위로 제한
        const sx = Math.max(-6, Math.min(6, (hR - hL) * invTwoDx));
        const sz = Math.max(-6, Math.min(6, (hD - hU) * invTwoDx));
        slopeGrid[j * N + i] = Math.hypot(sx, sz);

        const o = (j * N + i) * 4;
        halfFloats[o] = toHalf(hKm);
        halfFloats[o + 1] = toHalf(sx);
        halfFloats[o + 2] = toHalf(sz);
        halfFloats[o + 3] = toHalf(coast[j * N + i]);
      }
    }

    return { halfFloats, grid, slopeGrid, coastGrid: coast, minM, maxM };
  }

  private touchSat(key: string, entry: SatTileEntry): void {
    entry.lastUsed = this.frameSeq;
    this.satCache.delete(key);
    this.satCache.set(key, entry);
  }

  private touchDem(key: string, entry: DemTileEntry): void {
    entry.lastUsed = this.frameSeq;
    this.demCache.delete(key);
    this.demCache.set(key, entry);
  }

  private putSat(key: string, entry: SatTileEntry): void {
    this.satCache.set(key, entry);
    this.evict(this.satCache, MAX_SAT_CACHE, v => {
      v.texture.dispose();
      (v.texture.image as ImageBitmap | undefined)?.close?.();
    });
  }

  private putDem(key: string, entry: DemTileEntry): void {
    this.demCache.set(key, entry);
    this.evict(this.demCache, MAX_DEM_CACHE, v => v.texture.dispose());
  }

  /**
   * 오래 안 쓴 타일부터 버린다. 화면에 쓰는 중인 타일을 버리면 닫힌 이미지가 그려져 검은 조각이 되므로,
   * 버릴 것이 없으면 잠시 상한을 넘긴다. z0~2는 늘, z3~6은 MAX_COARSE_KEEP장까지 남긴다.
   */
  private evict<T extends { z: number; lastUsed: number }>(cache: Map<string, T>, max: number, free: (v: T) => void): void {
    if (cache.size <= max) return;
    let coarse = 0;
    for (const v of cache.values()) if (v.z > 2 && v.z <= 6) coarse++;
    for (const [k, v] of cache) {
      if (v.z <= 2 || this.frameSeq - v.lastUsed <= IN_USE_FRAMES) continue;
      if (v.z <= 6) {
        if (coarse <= MAX_COARSE_KEEP) continue;
        coarse--;
      }
      cache.delete(k);
      free(v);
      if (cache.size <= max) break;
    }
  }
}
