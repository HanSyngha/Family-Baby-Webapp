#!/usr/bin/env node
// regions.json의 싱가포르 부분을 동네 55곳(우리말 이름)으로 바꾼다. build_regions.mjs로 새로 만든 뒤에도 한 번 더 돌린다.
// 원본: data.gov.sg 'Master Plan 2019 Planning Area Boundary (No Sea)'(Singapore Open Data Licence). 이름은 '오늘의 이동' 지도(mapData.ts)와 같다.
// 필요: npm i topojson-server topojson-simplify (임시 폴더에서 설치해 실행)
// 사용: node sg_regions.mjs <regions.json> <planning area geojson> <mapData.ts> <결과 파일>
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const { topology } = require('topojson-server');
const { presimplify, simplify } = require('topojson-simplify');

const [regionsFile, areaFile, mapDataFile, outFile] = process.argv.slice(2);
const file = JSON.parse(fs.readFileSync(regionsFile, 'utf8'));
const Q = file.q;
const names = [...fs.readFileSync(mapDataFile, 'utf8').matchAll(/\{"n":"([^"]+)","d":"[^"]*","c":\[([-\d.]+),([-\d.]+)\]/g)].map(m => ({ n: m[1], x: Number(m[2]), y: Math.abs(Number(m[3])) }));

const features = JSON.parse(fs.readFileSync(areaFile, 'utf8')).features.map(f => ({ type: 'Feature', properties: {}, geometry: { type: f.geometry.type, coordinates: JSON.parse(JSON.stringify(f.geometry.coordinates), (_k, v) => (Array.isArray(v) && typeof v[0] === 'number' ? v.slice(0, 2) : v)) } }));
const topo = simplify(presimplify(topology({ r: { type: 'FeatureCollection', features } })), 6e-7); // 약 80m 굴곡까지

const ringPts = ring => ring.flatMap(a => (a >= 0 ? topo.arcs[a] : [...topo.arcs[~a]].reverse()));
const area = p => Math.abs(p.reduce((s, [x, y], i) => { const [u, v] = p.at(i - 1); return s + u * y - x * v; }, 0)) / 2;
const inside = (x, y, p) => p.reduce((c, [xi, yi], i) => { const [xj, yj] = p.at(i - 1); return yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi ? !c : c; }, false);

// 싱가포르를 뺀 나머지는 선 번호만 다시 매긴다
const regions = file.regions.filter(r => r.p !== 'SG');
const arcs = [];
const renumber = (list, load) => {
  const seen = new Map();
  const at = i => seen.get(i) ?? (seen.set(i, arcs.push(load(i)) - 1), seen.get(i));
  for (const r of list) r.r = r.r.map(ring => ring.map(a => (a >= 0 ? at(a) : ~at(~a))));
};
renumber(regions, i => file.arcs[i]);

const sg = topo.objects.r.geometries.map(g => {
  const polys = (g.type === 'Polygon' ? [g.arcs] : g.arcs).map(rings => ({ rings, pts: ringPts(rings[0]) })).map(o => ({ ...o, a: area(o.pts) })).sort((a, b) => b.a - a.a);
  const keep = polys.filter((o, i) => i === 0 || o.a > 4e-5); // 작은 섬 조각은 버린다
  const all = keep.flatMap(o => o.pts), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const name = names.find(n => polys.some(o => inside(n.x, n.y, o.pts))) ?? names.toSorted((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))[0];
  return { n: name.n, g: '싱가포르', p: 'SG', a: Number(keep.reduce((s, o) => s + o.a, 0).toFixed(5)) || 1e-5, l: [Number(name.x.toFixed(4)), Number(name.y.toFixed(4))],
    b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => Number(v.toFixed(3))), r: keep.flatMap(o => o.rings) };
});
renumber(sg, i => {
  const d = [];
  let px = 0, py = 0;
  for (const [x, y] of topo.arcs[i]) {
    const ix = Math.round(x * Q), iy = Math.round(y * Q);
    if (d.length && ix === px && iy === py) continue;
    d.push(ix - px, iy - py); px = ix; py = iy;
  }
  return d;
});
fs.writeFileSync(outFile, JSON.stringify({ q: Q, arcs, regions: [...regions, ...sg] }));
console.log('싱가포르 동네', sg.length, '이름 종류', new Set(sg.map(r => r.n)).size, '전체 지역', regions.length + sg.length, 'KB', Math.round(fs.statSync(outFile).size / 1024));
