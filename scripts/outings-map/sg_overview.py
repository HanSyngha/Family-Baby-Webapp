"""싱가포르 전체 지도(나들이 첫 화면) — OpenStreetMap 자료로 src/components/outings/sgMap.ts 를 만든다.

자료(오버패스, 무거우면 나눠 받기): sg_coast.json(natural=coastline), sg_road.json(highway=motorway),
sg_rail.json(railway=subway), sg_water.json(이름 있는 저수지·자연보호구역·공항) — 범위 1.15,103.59,1.48,104.10
사용: python sg_overview.py <osm폴더> src/components/outings
"""
import json, math, sys
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union, linemerge, polygonize

SRC, OUT = sys.argv[1], sys.argv[2]
LAT0, LON0 = 1.345, 103.825
KX, KY = math.cos(math.radians(LAT0)) * 111320, 110574


def P(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KY)


def load(name):
    d = json.load(open(f'{SRC}/{name}.json'))
    nodes = {e['id']: (e['lat'], e['lon']) for e in d['elements'] if e['type'] == 'node'}
    ways = {e['id']: e for e in d['elements'] if e['type'] == 'way'}
    rels = [e for e in d['elements'] if e['type'] == 'relation']
    return nodes, ways, rels


def coords(w, nodes):
    return [P(*nodes[n]) for n in w.get('nodes', []) if n in nodes]


x0, y0 = P(1.478, 103.600)
x1, y1 = P(1.205, 104.055)
CLIP = box(x0, y0, x1, y1)


def f(v):
    return str(int(round(v / 10)))  # 10 m 단위로 저장(숫자 짧게) — 그릴 때 scale(10)


def poly_d(g):
    out = []
    for p in ([g] if isinstance(g, Polygon) else list(getattr(g, 'geoms', []))):
        if not isinstance(p, Polygon) or p.is_empty:
            continue
        for r in [p.exterior, *p.interiors]:
            c = list(r.coords)[:-1]
            if len(c) >= 3:
                out.append('M' + ' '.join(f'{f(x)},{f(y)}' for x, y in c) + 'Z')
    return ''.join(out)


def line_d(g):
    out = []
    for l in ([g] if isinstance(g, LineString) else list(getattr(g, 'geoms', []))):
        if not isinstance(l, LineString):
            continue
        pts = [f'{f(x)},{f(y)}' for x, y in l.coords]
        pts = [pts[0]] + [p for i, p in enumerate(pts[1:], 1) if p != pts[i - 1]]
        if len(pts) >= 2:
            out.append('M' + ' '.join(pts))
    return ''.join(out)


# 땅: 해안선(땅이 왼쪽)으로 자른 칸 중 왼쪽인 것
nodes, ways, _ = load('sg_coast')
coast = [LineString(c) for c in (coords(w, nodes) for w in ways.values()) if len(c) >= 2]
merged = linemerge(unary_union(coast))
cl = list(merged.geoms) if hasattr(merged, 'geoms') else [merged]
faces = list(polygonize(unary_union([l.intersection(CLIP) for l in cl] + [CLIP.exterior])))
lands = []
for fc in faces:
    p = fc.representative_point()
    c = min(cl, key=lambda l: l.distance(p))
    at = c.project(p)
    a, b, q = c.interpolate(max(0, at - 5)), c.interpolate(min(c.length, at + 5)), c.interpolate(at)
    if (b.x - a.x) * (p.y - q.y) - (b.y - a.y) * (p.x - q.x) < 0:
        lands.append(fc)
land = unary_union(lands).simplify(40)

# 물·초록·공항
nodes, ways, rels = load('sg_water')
water, green, air = [], [], []


def rel_poly(r):
    outer = [LineString(coords(ways[m['ref']], nodes)) for m in r['members'] if m['type'] == 'way' and m['ref'] in ways and m.get('role') != 'inner' and len(coords(ways[m['ref']], nodes)) >= 2]
    ps = list(polygonize(linemerge(outer))) if outer else []
    return unary_union(ps) if ps else None


for w in ways.values():
    t = w.get('tags', {})
    c = coords(w, nodes)
    if len(c) < 4 or w['nodes'][0] != w['nodes'][-1]:
        continue
    g = Polygon(c).buffer(0)
    if t.get('natural') == 'water':
        water.append(g)
    elif t.get('aeroway') == 'aerodrome':
        air.append(g)
for r in rels:
    t = r.get('tags', {})
    g = rel_poly(r)
    if g is None:
        continue
    if t.get('natural') == 'water' and g.area > 150000:
        water.append(g)
    elif t.get('leisure') == 'nature_reserve':
        green.append(g)
    elif t.get('aeroway') == 'aerodrome':
        air.append(g)

nodes, ways, _ = load('sg_road')
roads = [LineString(c) for c in (coords(w, nodes) for w in ways.values() if w.get('tags', {}).get('highway') == 'motorway' and w.get('tags', {}).get('tunnel') != 'yes') if len(c) >= 2]

LINES = [('North South', '#D42E12'), ('East West', '#009645'), ('North East', '#9900AA'), ('Circle', '#FA9E0D'),
         ('Downtown', '#005EC4'), ('Thomson', '#9D5B25')]
nodes, ways, _ = load('sg_rail')
mrt = {c: [] for _, c in LINES}
for w in ways.values():
    name = w.get('tags', {}).get('name', '') + ' ' + w.get('tags', {}).get('ref', '')
    for key, col in LINES:
        if key in name:
            c = coords(w, nodes)
            if len(c) >= 2:
                mrt[col].append(LineString(c))
            break

PLACES = {'gardens': (1.2816, 103.8636), 'mandai': (1.4043, 103.7930), 'sentosa': (1.2494, 103.8303),
          'botanic': (1.3138, 103.8159), 'jewel': (1.3602, 103.9898)}

out = {
    'viewBox': [int(round(x0 / 10)), int(round(y0 / 10)), int(round((x1 - x0) / 10)), int(round((y1 - y0) / 10))],
    'land': poly_d(land.intersection(CLIP)),
    'water': poly_d(unary_union(water).intersection(CLIP).simplify(40)),
    'green': poly_d(unary_union(green).intersection(CLIP).simplify(40)) if green else '',
    'airport': poly_d(unary_union(air).intersection(CLIP).simplify(40)) if air else '',
    'roads': line_d(linemerge(unary_union(roads)).intersection(CLIP).simplify(40)),
    'mrt': [{'c': col, 'd': line_d(linemerge(unary_union(ls)).intersection(CLIP).simplify(30))} for col, ls in mrt.items() if ls],
    'places': {k: [int(round(P(*v)[0] / 10)), int(round(P(*v)[1] / 10))] for k, v in PLACES.items()},
}
print({k: (len(v) if isinstance(v, str) else v if k in ('viewBox',) else len(json.dumps(v))) for k, v in out.items()})
with open(f'{OUT}/sgMap.ts', 'w') as fh:
    fh.write('// 자동 생성 — scripts/outings-map/sg_overview.py. 지도 자료 © OpenStreetMap 기여자(ODbL). 좌표 단위 10 m.\n')
    fh.write('export const SG_MAP = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ' as const;\n')
