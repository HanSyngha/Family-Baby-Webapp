// 이동 장면과 '한국' 전체 경로에서 지형 위에 얹는 지역 경계(시군구·시도)와 지역 이름.
// 자료는 NAS의 story-tiles/regions.json(scripts/story-map/build_regions.mjs로 만듦)이고, 화면이 뜬 뒤에 따로 받는다.

import * as THREE from 'three';
import type { StoryChapter, StoryStop } from '../../../api';
import { curvatureDropKm, haversineKm, invCosLat, lngLatToMercKm, metersToWorldY, wrapMercKm } from './coords';
import type { StoryTileManager } from './tileManager';

interface RegionDef {
  n: string; // 가까이서 볼 이름(강남구·강릉시)
  g: string; // 멀리서 볼 이름(서울·강릉시)
  p: string; // 시도(KR31) 또는 나라(CH)
  a: number;
  l: [number, number];
  b: [number, number, number, number];
  r: number[][];
}

interface RegionFile {
  q: number;
  arcs: number[][];
  regions: RegionDef[];
}

export interface RegionTag {
  id: string;
  text: string;
  x: number;
  y: number;
  kind: 'from' | 'to' | 'visited' | 'plain';
}

interface TagSource {
  id: string;
  text: string;
  lat: number;
  mercX: number;
  mercZ: number;
  sizeKm: number;
  kind: RegionTag['kind'];
  /** 지역 한가운데가 화면 밖일 때 대신 쓸 자리(출발·도착 핀) */
  pin?: { lat: number; mercX: number; mercZ: number };
}

const PROVINCE_NAME: Record<string, string> = {
  KR11: '서울', KR21: '부산', KR22: '대구', KR23: '인천', KR24: '광주', KR25: '대전', KR26: '울산', KR29: '세종',
  KR31: '경기', KR32: '강원', KR33: '충북', KR34: '충남', KR35: '전북', KR36: '전남', KR37: '경북', KR38: '경남', KR39: '제주',
};

const isHomeRole = (r?: StoryStop['role']): boolean => r === 'home' || r === 'pickup' || r === 'dropoff';

/**
 * 한 화면에 담을 이동 구간. 보통은 출발지→도착지 두 곳이고,
 * 빠르게 지나가는 집→태우기→첫 장소(또는 마지막 장소→바래다주기→집)는 한 덩어리로 묶어 중간에 확대·축소를 반복하지 않는다.
 */
export function journeyStops(ch: StoryChapter, stopIdx: number, moving: boolean, fast: boolean): StoryStop[] {
  let from = stopIdx;
  let to = moving ? Math.min(ch.stops.length - 1, stopIdx + 1) : stopIdx;
  if (fast) {
    while (from > 0 && isHomeRole(ch.stops[from].role)) from--;
    while (to < ch.stops.length - 1 && isHomeRole(ch.stops[to].role)) to++;
  }
  return ch.stops.slice(from, to + 1);
}

const COMMON_VERTEX = /* glsl */ `
  uniform vec2 uShift;
  uniform float uExag;
  uniform float uCosLat;
  uniform float uCurveMul;
  vec3 place(vec3 p) {
    vec2 l = p.xz + uShift;
    float drop = min(4587.0, dot(l, l) * uCosLat * uCurveMul / 12742.0);
    return vec3(l.x, p.y * uExag - drop, l.y);
  }
`;

const LINE_VERTEX = /* glsl */ `
  attribute vec3 aA;
  attribute vec3 aB;
  attribute vec4 aStyle; // rgb, 굵기(px)
  uniform vec2 uViewport;
  uniform float uPx;
  varying vec3 vColor;
  varying float vAcross;
  varying float vHalf;
  ${COMMON_VERTEX}
  void main() {
    vec4 a = projectionMatrix * viewMatrix * vec4(place(aA), 1.0);
    vec4 b = projectionMatrix * viewMatrix * vec4(place(aB), 1.0);
    const float NEAR = 0.05;
    vColor = aStyle.rgb;
    if (a.w < NEAR && b.w < NEAR) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    if (a.w < NEAR) a = mix(a, b, (NEAR - a.w) / (b.w - a.w));
    if (b.w < NEAR) b = mix(b, a, (NEAR - b.w) / (a.w - b.w));
    vec2 dir = (b.xy / b.w - a.xy / a.w) * uViewport;
    float len = length(dir);
    dir = len > 1e-4 ? dir / len : vec2(1.0, 0.0);
    vHalf = (aStyle.a * 0.5 + 1.4) * uPx; // 어두운 테두리 1.4px 포함
    vAcross = position.y * vHalf;
    vec4 c = position.x < 0.5 ? a : b;
    vec2 off = vec2(-dir.y, dir.x) * vAcross + dir * (position.x < 0.5 ? -0.5 : 0.5) * uPx;
    c.xy += off * 2.0 / uViewport * c.w;
    gl_Position = c;
  }
`;

const LINE_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform float uPx;
  varying vec3 vColor;
  varying float vAcross;
  varying float vHalf;
  void main() {
    float d = abs(vAcross);
    float core = 1.0 - smoothstep(vHalf - 1.9 * uPx, vHalf - 1.1 * uPx, d);
    float edge = 1.0 - smoothstep(vHalf - 0.9 * uPx, vHalf, d);
    gl_FragColor = vec4(mix(vec3(0.02, 0.04, 0.06), vColor, core), mix(edge * 0.34, 0.9, core) * uOpacity);
    #include <colorspace_fragment>
  }
`;

const FILL_VERTEX = /* glsl */ `
  attribute vec4 aFill;
  varying vec4 vFill;
  ${COMMON_VERTEX}
  void main() {
    vFill = aFill;
    gl_Position = projectionMatrix * viewMatrix * vec4(place(position), 1.0);
  }
`;

const FILL_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec4 vFill;
  void main() {
    gl_FragColor = vec4(vFill.rgb, vFill.a * uOpacity);
    #include <colorspace_fragment>
  }
`;

const C_TO = new THREE.Color(0xff6a3d);
const C_FROM = new THREE.Color(0x4db4ff);
const C_VISITED = new THREE.Color(0xffc65c);
const C_LINE = new THREE.Color(0xffffff);

/** 지형 다음, 탈것·핀보다 먼저 그려지도록 불투명 순서에 두되 섞기는 켠다(transparent=false면 NormalBlending이 꺼져서 직접 지정). */
function overlayMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export class RegionOverlay {
  public readonly group = new THREE.Group();
  private file: RegionFile | null = null;
  private arcs: Float64Array[] = []; // [lng, lat, ...]
  private arcOwners: number[][] = [];
  private opacity = 0;
  private builtKey = '';
  private base = { x: 0, z: 0 };
  private tags: TagSource[] = [];
  private shownIds = new Set<string>();
  private shared: Record<string, THREE.IUniform> = {
    uShift: { value: new THREE.Vector2() },
    uExag: { value: 1.8 },
    uCosLat: { value: 0.8 },
    uCurveMul: { value: 1 },
    uOpacity: { value: 0 },
    uViewport: { value: new THREE.Vector2(1, 1) },
    uPx: { value: 1 },
  };
  private lineMat = overlayMaterial(LINE_VERTEX, LINE_FRAGMENT, this.shared);
  private fillMat = overlayMaterial(FILL_VERTEX, FILL_FRAGMENT, this.shared);
  private lines: THREE.Mesh | null = null;
  private fills: THREE.Mesh | null = null;
  /** 점마다 [mercX, mercZ, 1/cosLat] — 고도 타일이 뒤늦게 도착하므로 돌아가며 다시 읽는다. */
  private pts: Float64Array = new Float64Array(0);
  private ptElev: Float32Array = new Float32Array(0);
  private segEnds: Uint32Array = new Uint32Array(0);
  private fillPts: Uint32Array = new Uint32Array(0);
  private elevCursor = 0;
  private abort = new AbortController();
  private proj = new THREE.Vector3();

  public async load(): Promise<void> {
    try {
      const res = await fetch('/api/story-tiles/regions.json', { credentials: 'include', signal: this.abort.signal });
      if (!res.ok) return;
      const file = (await res.json()) as RegionFile;
      this.arcs = file.arcs.map(d => {
        const out = new Float64Array(d.length);
        let x = 0;
        let y = 0;
        for (let i = 0; i < d.length; i += 2) {
          x += d[i];
          y += d[i + 1];
          out[i] = x / file.q;
          out[i + 1] = y / file.q;
        }
        return out;
      });
      this.arcOwners = file.arcs.map(() => []);
      file.regions.forEach((rg, ri) => {
        for (const ring of rg.r) for (const a of ring) this.arcOwners[a >= 0 ? a : ~a].push(ri);
      });
      this.file = file;
    } catch {
      // 경계 없이도 지도는 그대로 돈다
    }
  }

  /** show가 있으면 그 구간의 경계를 보이고, 없으면 서서히 지운다. */
  public update(p: {
    show: { key: string; stops: StoryStop[]; visited: boolean } | null;
    originX: number;
    originZ: number;
    cosLat: number;
    curveMul: number;
    exag: number;
    tiles: StoryTileManager;
    viewportW: number;
    viewportH: number;
    dpr: number;
    dt: number;
  }): void {
    const want = this.file && p.show ? p.show : null;
    const stale = !want || want.key !== this.builtKey;
    this.opacity += ((stale ? 0 : 1) - this.opacity) * (1 - Math.exp(-p.dt * (stale ? 11 : 6)));
    if (want && stale && (this.opacity < 0.04 || !this.builtKey)) {
      this.build(want.stops, want.visited, p.tiles);
      this.builtKey = want.key;
      this.opacity = 0;
    }
    this.group.visible = this.opacity > 0.02;
    if (!this.group.visible) return;

    this.refreshElevation(p.tiles, 1500);
    const u = this.shared;
    (u.uShift.value as THREE.Vector2).set(wrapMercKm(this.base.x - p.originX), this.base.z - p.originZ);
    u.uExag.value = p.exag;
    u.uCosLat.value = p.cosLat;
    u.uCurveMul.value = p.curveMul;
    u.uOpacity.value = this.opacity;
    (u.uViewport.value as THREE.Vector2).set(p.viewportW * p.dpr, p.viewportH * p.dpr);
    u.uPx.value = p.dpr;
  }

  private ringPoints(ring: number[]): [number, number][] {
    const out: [number, number][] = [];
    for (const a of ring) {
      const arc = this.arcs[a >= 0 ? a : ~a];
      const n = arc.length / 2;
      for (let k = 0; k < n - 1; k++) {
        const i = a >= 0 ? k : n - 1 - k;
        out.push([arc[i * 2], arc[i * 2 + 1]]);
      }
    }
    return out;
  }

  /** 점이 들어 있는 지역. 해안·다리처럼 경계 밖이면 3km 안에서 가장 가까운 지역. */
  private regionAt(lng: number, lat: number): number {
    const regions = this.file!.regions;
    let near = -1;
    let nearKm = 3;
    for (let ri = 0; ri < regions.length; ri++) {
      const b = regions[ri].b;
      if (lng < b[0] - 0.04 || lng > b[2] + 0.04 || lat < b[1] - 0.04 || lat > b[3] + 0.04) continue;
      let inside = false;
      for (const ring of regions[ri].r) {
        const pts = this.ringPoints(ring);
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i];
          const [xj, yj] = pts[j];
          if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
          const d = haversineKm(lat, lng, yi, xi);
          if (d < nearKm) {
            nearKm = d;
            near = ri;
          }
        }
      }
      if (inside) return ri;
    }
    return near;
  }

  private build(stops: StoryStop[], visited: boolean, tiles: StoryTileManager): void {
    const { regions } = this.file!;
    const ms = stops.map(s => lngLatToMercKm(s.lng, s.lat));
    this.base = { x: ms[0].x, z: ms[0].z };
    const xs = ms.map(m => wrapMercKm(m.x - this.base.x));
    const zs = ms.map(m => m.z - this.base.z);
    const span = Math.max(8, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    const margin = visited ? 60 : span * 1.5 + 10;
    const box = [Math.min(...xs) - margin, Math.min(...zs) - margin, Math.max(...xs) + margin, Math.max(...zs) + margin];

    // 가까운 이동은 구 단위, 먼 이동은 광역시를 한 덩어리로, 아주 먼 이동은 나머지 이름을 시도로만 적는다
    const wide = span > 45;
    const veryWide = span > 220;
    const unit = (r: RegionDef) => (wide ? `${r.p}/${r.g}` : `${r.p}/${r.n}`);

    const kindOf = new Map<string, RegionTag['kind']>();
    if (visited) {
      for (const s of stops) {
        const ri = this.regionAt(s.lng, s.lat);
        if (ri >= 0) kindOf.set(unit(regions[ri]), 'visited');
      }
    } else {
      const from = this.regionAt(stops[0].lng, stops[0].lat);
      const last = stops[stops.length - 1];
      const to = this.regionAt(last.lng, last.lat);
      if (from >= 0) kindOf.set(unit(regions[from]), 'from');
      if (to >= 0) kindOf.set(unit(regions[to]), 'to');
    }

    const inView = new Set<number>();
    regions.forEach((r, ri) => {
      const a = lngLatToMercKm(r.b[0], r.b[3]);
      const c = lngLatToMercKm(r.b[2], r.b[1]);
      const x0 = wrapMercKm(a.x - this.base.x);
      if (x0 < box[2] && x0 + (c.x - a.x) > box[0] && a.z - this.base.z < box[3] && c.z - this.base.z > box[1]) inView.add(ri);
    });

    // 선: 이웃한 두 지역의 단위가 다를 때만. 화면이 넓을수록 점을 솎는다.
    const minStep = span * (visited ? 0.004 : 0.0055);
    const pts: number[] = [];
    const seg: number[] = [];
    const style: number[] = [];
    const addPoint = (lng: number, lat: number) => {
      const m = lngLatToMercKm(lng, lat);
      pts.push(m.x, m.z, invCosLat(lat));
      return pts.length / 3 - 1;
    };
    this.arcs.forEach((arc, ai) => {
      const owners = this.arcOwners[ai];
      if (!owners.some(o => inView.has(o))) return;
      const a = regions[owners[0]];
      const b = owners.length > 1 ? regions[owners[1]] : null;
      if (b && unit(a) === unit(b)) return;
      const kinds = [kindOf.get(unit(a)), b ? kindOf.get(unit(b)) : undefined];
      const kind = kinds.includes('to') ? 'to' : kinds.includes('from') ? 'from' : kinds.includes('visited') ? 'visited' : null;
      if (!b && !kind) return; // 해안선은 위성 사진에 이미 보인다
      const border = b !== null && a.p !== b.p;
      const col = kind === 'to' ? C_TO : kind === 'from' ? C_FROM : kind === 'visited' ? C_VISITED : C_LINE;
      const width = kind === 'to' || kind === 'from' ? 2.4 : kind === 'visited' ? 1.2 : border ? 2.1 : visited || veryWide ? 0.7 : 1.1;
      let prev = addPoint(arc[0], arc[1]);
      let acc = lngLatToMercKm(arc[0], arc[1]);
      for (let i = 2; i < arc.length; i += 2) {
        const m = lngLatToMercKm(arc[i], arc[i + 1]);
        if (i < arc.length - 2 && Math.hypot(m.x - acc.x, m.z - acc.z) < minStep) continue;
        const cur = addPoint(arc[i], arc[i + 1]);
        seg.push(prev, cur);
        style.push(col.r, col.g, col.b, width);
        prev = cur;
        acc = m;
      }
    });

    // 칠: 출발·도착(또는 다녀온) 지역
    const fillIdx: number[] = [];
    const fillPts: number[] = [];
    const fillCol: number[] = [];
    regions.forEach(r => {
      const kind = kindOf.get(unit(r));
      if (!kind) return;
      const col = kind === 'to' ? C_TO : kind === 'from' ? C_FROM : C_VISITED;
      const alpha = kind === 'to' ? 0.17 : kind === 'from' ? 0.12 : 0.2;
      const outers: { pts: [number, number][]; holes: [number, number][][] }[] = [];
      for (const ring of r.r) {
        const rp = this.ringPoints(ring).filter((q, i, all) => i === 0 || Math.hypot(q[0] - all[i - 1][0], q[1] - all[i - 1][1]) * 111 > minStep * 0.5);
        if (rp.length < 3) continue;
        const host = outers.find(o => pointIn(rp[0], o.pts));
        if (host) host.holes.push(rp);
        else outers.push({ pts: rp, holes: [] });
      }
      for (const o of outers) {
        const toV = (l: [number, number][]) => l.map(q => new THREE.Vector2(q[0], q[1]));
        const tris = THREE.ShapeUtils.triangulateShape(toV(o.pts), o.holes.map(toV));
        const start = fillPts.length;
        for (const q of [o.pts, ...o.holes].flat()) {
          fillPts.push(addPoint(q[0], q[1]));
          fillCol.push(col.r, col.g, col.b, alpha);
        }
        for (const t of tris) fillIdx.push(start + t[0], start + t[1], start + t[2]);
      }
    });

    this.pts = Float64Array.from(pts);
    this.ptElev = new Float32Array(pts.length / 3);
    this.segEnds = Uint32Array.from(seg);
    this.fillPts = Uint32Array.from(fillPts);
    this.disposeMeshes();

    const lineGeo = new THREE.InstancedBufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    lineGeo.setIndex([0, 1, 2, 0, 2, 3]);
    lineGeo.setAttribute('aA', new THREE.InstancedBufferAttribute(new Float32Array(seg.length * 1.5), 3));
    lineGeo.setAttribute('aB', new THREE.InstancedBufferAttribute(new Float32Array(seg.length * 1.5), 3));
    lineGeo.setAttribute('aStyle', new THREE.InstancedBufferAttribute(Float32Array.from(style), 4));
    lineGeo.instanceCount = seg.length / 2;
    this.lines = new THREE.Mesh(lineGeo, this.lineMat);
    this.lines.renderOrder = -1;

    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fillPts.length * 3), 3));
    fillGeo.setAttribute('aFill', new THREE.Float32BufferAttribute(fillCol, 4));
    fillGeo.setIndex(fillIdx);
    this.fills = new THREE.Mesh(fillGeo, this.fillMat);
    this.fills.renderOrder = -2;

    for (const m of [this.fills, this.lines]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.elevCursor = 0;
    this.refreshElevation(tiles, Infinity);

    // 이름표 후보: 단위마다 하나. 아주 먼 이동에서는 출발·도착만 시군 이름, 나머지는 시도 이름.
    const groups = new Map<string, { text: string; kind: RegionTag['kind']; a: number; x: number; y: number }>();
    const add = (key: string, text: string, kind: RegionTag['kind'], r: RegionDef) => {
      const g = groups.get(key) ?? { text, kind, a: 0, x: 0, y: 0 };
      g.a += r.a;
      g.x += r.l[0] * r.a;
      g.y += r.l[1] * r.a;
      groups.set(key, g);
    };
    for (const ri of inView) {
      const r = regions[ri];
      const kind = kindOf.get(unit(r));
      if (kind === 'from' || kind === 'to' || !veryWide) add(unit(r), wide ? r.g : r.n, kind ?? 'plain', r);
      if (veryWide && r.p.startsWith('KR')) add(r.p, PROVINCE_NAME[r.p] ?? r.g, 'plain', r);
    }
    // 광역시처럼 시도 이름이 출발·도착 이름과 같으면 한 번만
    const named = new Set([...groups.values()].filter(g => g.kind !== 'plain').map(g => g.text));
    this.tags = [...groups]
      .filter(([, g]) => g.kind !== 'plain' || !named.has(g.text))
      .map(([id, g]) => {
        const lng = g.x / g.a;
        const lat = g.y / g.a;
        const m = lngLatToMercKm(lng, lat);
        const end = g.kind === 'from' ? 0 : g.kind === 'to' ? stops.length - 1 : -1;
        const pin = end >= 0 ? { lat: stops[end].lat, mercX: ms[end].x, mercZ: ms[end].z } : undefined;
        return { id, text: g.text, kind: g.kind, lat, mercX: m.x, mercZ: m.z, sizeKm: Math.sqrt(g.a) * 111, pin };
      });
    this.shownIds.clear();
  }

  /** 점 고도를 한 프레임에 budget개까지만 다시 읽고, 한 바퀴 돌면 화면에 반영한다. */
  private refreshElevation(tiles: StoryTileManager, budget: number): void {
    const n = this.ptElev.length;
    if (!n || !this.lines || !this.fills) return;
    const end = Math.min(n, this.elevCursor + budget);
    for (let i = this.elevCursor; i < end; i++) {
      const m = Math.max(0, tiles.sampleElevationMeters(this.pts[i * 3], this.pts[i * 3 + 1]));
      this.ptElev[i] = (m / 1000) * this.pts[i * 3 + 2];
    }
    this.elevCursor = end;
    if (end < n) return;
    this.elevCursor = 0;
    const put = (attr: THREE.BufferAttribute, k: number, pi: number) => {
      attr.setXYZ(k, wrapMercKm(this.pts[pi * 3] - this.base.x), this.ptElev[pi], this.pts[pi * 3 + 1] - this.base.z);
    };
    const aA = this.lines.geometry.getAttribute('aA') as THREE.BufferAttribute;
    const aB = this.lines.geometry.getAttribute('aB') as THREE.BufferAttribute;
    for (let k = 0; k < this.segEnds.length / 2; k++) {
      put(aA, k, this.segEnds[k * 2]);
      put(aB, k, this.segEnds[k * 2 + 1]);
    }
    const pos = this.fills.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < this.fillPts.length; k++) put(pos, k, this.fillPts[k]);
    aA.needsUpdate = aB.needsUpdate = pos.needsUpdate = true;
  }

  /** 지역 이름을 화면 좌표로. 핀 이름표·탈것(avoid)과 겹치지 않게, 출발·도착 지역부터 자리를 잡는다. */
  public projectTags(p: {
    camera: THREE.PerspectiveCamera;
    originX: number;
    originZ: number;
    cosLat: number;
    curveMul: number;
    exag: number;
    tiles: StoryTileManager;
    viewportW: number;
    viewportH: number;
    avoid: { x: number; y: number; w: number; h: number }[];
  }): RegionTag[] {
    if (!this.group.visible || this.opacity < 0.35) return [];
    const boxes = [...p.avoid];
    const out: RegionTag[] = [];
    const rank = (t: TagSource) =>
      (t.kind === 'to' ? 4e6 : t.kind === 'from' ? 3e6 : t.kind === 'visited' ? 1e6 : 0) + (this.shownIds.has(t.id) ? 2e5 : 0) + t.sizeKm;
    const tanV = Math.tan((p.camera.fov * Math.PI) / 360);
    const max = p.viewportW < 600 ? 12 : 22;
    for (const t of [...this.tags].sort((a, b) => rank(b) - rank(a))) {
      if (out.length >= max) break;
      const main = t.kind === 'from' || t.kind === 'to';
      const w = t.text.length * (main ? 14 : 12) + (main ? 22 : 8);
      const h = main ? 26 : 18;
      const at = (q: { lat: number; mercX: number; mercZ: number }) => {
        const lx = wrapMercKm(q.mercX - p.originX);
        const lz = q.mercZ - p.originZ;
        const m = Math.max(0, p.tiles.sampleElevationMeters(q.mercX, q.mercZ));
        this.proj.set(lx, metersToWorldY(m, q.lat, p.exag) - curvatureDropKm(lx, lz, p.cosLat, p.curveMul), lz);
        const pxPerKm = p.viewportH / (2 * tanV * Math.max(1, this.proj.distanceTo(p.camera.position)));
        this.proj.project(p.camera);
        const x = (this.proj.x * 0.5 + 0.5) * p.viewportW;
        const y = (-this.proj.y * 0.5 + 0.5) * p.viewportH;
        const ok = this.proj.z > -1 && this.proj.z < 1 && x > w / 2 + 6 && x < p.viewportW - w / 2 - 6 && y > 112 && y < p.viewportH - 168;
        return { x, y, pxPerKm, ok };
      };
      const c = at(t);
      if (!main && (!c.ok || t.sizeKm * invCosLat(t.lat) * c.pxPerKm < w * 0.85)) continue;
      const spots: [number, number][] = c.ok ? (main ? [0, 26, -28, 50, -54] : [0, 16]).map(dy => [c.x, c.y + dy]) : [];
      if (t.pin) {
        const q = at(t.pin);
        const px = Math.max(w / 2 + 6, Math.min(p.viewportW - w / 2 - 6, q.x));
        if (q.y > 90 && q.y < p.viewportH - 110) for (const dy of [30, -72, 58, -98, -124]) if (q.y + dy < p.viewportH - 160) spots.push([px, q.y + dy]);
      }
      for (const [x, y] of spots) {
        if (boxes.some(b => Math.abs(b.x - x) < (b.w + w) / 2 && Math.abs(b.y - y) < (b.h + h) / 2)) continue;
        boxes.push({ x, y, w: w + 6, h: h + 4 });
        out.push({ id: t.id, text: t.text, x, y, kind: t.kind });
        break;
      }
    }
    this.shownIds = new Set(out.map(o => o.id));
    return out;
  }

  private disposeMeshes(): void {
    for (const m of [this.lines, this.fills]) {
      if (!m) continue;
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.lines = this.fills = null;
  }

  public dispose(): void {
    this.abort.abort();
    this.disposeMeshes();
    this.lineMat.dispose();
    this.fillMat.dispose();
  }
}

function pointIn(q: [number, number], pts: [number, number][]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    if (pts[i][1] > q[1] !== pts[j][1] > q[1] && q[0] < ((pts[j][0] - pts[i][0]) * (q[1] - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) c = !c;
  }
  return c;
}
