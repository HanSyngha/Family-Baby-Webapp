#!/usr/bin/env node
// 우리 이야기 3D 지도의 '지역 경계' 자료(regions.json)를 만든다. 결과는 NAS data/story-tiles/regions.json에 둔다.
// 원본: 통계청 2018 시군구(southkorea-maps, 자유 이용·재배포 가능) + Natural Earth 10m admin-1(공개 도메인).
// 필요: npm i topojson-server topojson-simplify topojson-client (임시 폴더에서 설치해 실행)
// 사용: node build_regions.mjs <시군구 topojson> <ne admin-1 geojson> <나라 코드 쉼표> <결과 파일>
//   나라 코드는 저장소에 적지 않는다(여행한 나라가 드러나므로 실행할 때만 넘긴다).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const { topology } = require('topojson-server');
const { presimplify, simplify } = require('topojson-simplify');
const { feature, mergeArcs } = require('topojson-client');

const [muniFile, neFile, isoList, outFile] = process.argv.slice(2);
const METRO = { 11: '서울', 21: '부산', 22: '대구', 23: '인천', 24: '광주', 25: '대전', 26: '울산' };

const muni = JSON.parse(fs.readFileSync(muniFile, 'utf8'));
const feats = feature(muni, Object.values(muni.objects)[0]).features.map(f => {
  const { name, code } = f.properties;
  const prov = code.slice(0, 2);
  const city = name.match(/^(.+시).+구$/)?.[1]; // '수원시장안구' → '수원시'
  // n: 가까이서 볼 이름, g: 멀리서 볼 이름(광역시는 한 덩어리), p: 시도
  return { ...f, properties: { n: city ?? name, g: METRO[prov] ?? city ?? name, p: `KR${prov}` } };
});
const over = [];
const want = new Set(isoList.split(',').filter(Boolean));
for (const f of JSON.parse(fs.readFileSync(neFile, 'utf8')).features) {
  const q = f.properties;
  if (!want.has(q.iso_a2) || q.iso_a2 === 'KR' || !f.geometry) continue;
  const n = (q.name_ko || q.name || '').replace(/ (도시 )?지방 자치제$/, '');
  if (n) over.push({ type: 'Feature', geometry: f.geometry, properties: { n, g: n, p: q.iso_a2 } });
}

// 시군구는 약 250m, 해외 주·도는 약 2km 굴곡까지 남긴다(평면 면적 도²)
const slim = (features, eps) => simplify(presimplify(topology({ r: { type: 'FeatureCollection', features } })), eps);
const topo = slim(feats, 6e-6);
const world = slim(over, 4e-4);
// '수원시장안구·권선구…'는 수원시 하나로 합친다(광역시의 구는 그대로)
const byCity = new Map();
for (const g of topo.objects.r.geometries) {
  const k = `${g.properties.p}/${g.properties.n}`;
  byCity.set(k, [...(byCity.get(k) ?? []), g]);
}
topo.objects.r.geometries = [...byCity.values()].map(gs => (gs.length > 1 ? { ...mergeArcs(topo, gs), properties: gs[0].properties } : gs[0]));
const shift = topo.arcs.length;
const move = a => (Array.isArray(a) ? a.map(move) : a >= 0 ? a + shift : ~(~a + shift));
for (const g of world.objects.r.geometries) topo.objects.r.geometries.push({ ...g, arcs: move(g.arcs) });
topo.arcs.push(...world.arcs);

const Q = 1e4;
const owners = topo.arcs.map(() => new Set());
const geoms = topo.objects.r.geometries;
const ringArea = pts => {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(s) / 2;
};
const ringPts = ring => ring.flatMap(a => (a >= 0 ? topo.arcs[a] : [...topo.arcs[~a]].reverse()));
const inside = (x, y, pts) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
/** 이름표 자리: 가장 큰 조각 안에서 경계와 가장 먼 점(격자 탐색). */
const labelPoint = pts => {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = [(x0 + x1) / 2, (y0 + y1) / 2], bd = -1;
  for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) {
    const x = x0 + ((x1 - x0) * i) / 24, y = y0 + ((y1 - y0) * j) / 24;
    if (!inside(x, y, pts)) continue;
    let d = Infinity;
    for (const p of pts) d = Math.min(d, (p[0] - x) ** 2 + (p[1] - y) ** 2);
    if (d > bd) { bd = d; best = [x, y]; }
  }
  return best;
};

const regions = [];
geoms.forEach(g => {
  const polys = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
  const withArea = polys.map(rings => ({ rings, pts: ringPts(rings[0]) })).map(o => ({ ...o, a: ringArea(o.pts) }));
  withArea.sort((a, b) => b.a - a.a);
  // 아주 작은 섬 조각은 버린다(가장 큰 조각은 항상 남김)
  const keep = withArea.filter((o, i) => i === 0 || o.a > (g.properties.p.startsWith('KR') ? 4e-5 : 6e-4));
  if (!keep.length) return;
  const ri = regions.length;
  for (const o of keep) for (const r of o.rings) for (const a of r) owners[a >= 0 ? a : ~a].add(ri);
  const [lx, ly] = labelPoint(keep[0].pts);
  const all = keep.flatMap(o => o.pts);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of all) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  regions.push({
    ...g.properties,
    a: Number(keep.reduce((s, o) => s + o.a, 0).toFixed(5)),
    l: [Number(lx.toFixed(4)), Number(ly.toFixed(4))],
    b: box.map(v => Number(v.toFixed(3))),
    r: keep.flatMap(o => o.rings),
  });
});

// 쓰는 선만 다시 번호를 매기고 정수 차분으로 저장
const map = new Map();
const arcs = [];
topo.arcs.forEach((arc, i) => {
  if (!owners[i].size) return;
  map.set(i, arcs.length);
  let px = 0, py = 0;
  const d = [];
  for (const [x, y] of arc) {
    const ix = Math.round(x * Q), iy = Math.round(y * Q);
    if (d.length && ix === px && iy === py) continue;
    d.push(ix - px, iy - py); px = ix; py = iy;
  }
  arcs.push(d);
});
for (const r of regions) r.r = r.r.map(ring => ring.map(a => (a >= 0 ? map.get(a) : ~map.get(~a))));
fs.writeFileSync(outFile, JSON.stringify({ q: Q, arcs, regions }));
console.log('지역', regions.length, '선', arcs.length, '점', arcs.reduce((s, a) => s + a.length / 2, 0), 'KB', Math.round(fs.statSync(outFile).size / 1024));
