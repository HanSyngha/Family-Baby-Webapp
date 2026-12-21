"""나들이 이용권 지도(src/pages/Outings.tsx)의 실제 지도 자료를 만든다.

OpenStreetMap(© OpenStreetMap 기여자, ODbL) 자료를 받아 층별 SVG path(미터 좌표, 폰 세로 화면에 맞게 회전)로 바꿔
src/components/outings/gbtbMap.ts, mandaiMap.ts 로 쓴다. 손으로 고치지 말고 이 스크립트로 다시 만든다.

1) 자료 받기(오버패스 서버가 502면 다른 서버로):
   curl -s --data-urlencode "data@q_gbtb.overpassql" -o <osm>/gbtb.json https://maps.mail.ru/osm/tools/overpass/api/interpreter
   curl -s --data-urlencode "data@q_mandai.overpassql" -o <osm>/mandai.json https://maps.mail.ru/osm/tools/overpass/api/interpreter
2) 만들기(shapely 필요): python build.py <osm> src/components/outings
"""
import json, math, sys
from shapely.geometry import LineString, Polygon, MultiPolygon, box, Point, GeometryCollection, MultiLineString
from shapely.ops import unary_union, linemerge, polygonize

SRC, OUT = sys.argv[1], sys.argv[2]

AREA_TAGS = ('building', 'landuse', 'leisure', 'natural', 'water', 'amenity', 'tourism', 'man_made', 'area')


def load(v):
    d = json.load(open(f'{SRC}/{v}.json'))
    nodes = {e['id']: (e['lat'], e['lon']) for e in d['elements'] if e['type'] == 'node'}
    ways = {e['id']: e for e in d['elements'] if e['type'] == 'way'}
    rels = [e for e in d['elements'] if e['type'] == 'relation']
    return nodes, ways, rels


class Proj:
    # 미터 좌표(y는 아래로) + rot도 시계 방향 회전(폰 세로 화면에 맞추려고)
    def __init__(self, lat0, lon0, rot=0):
        self.lat0, self.lon0 = lat0, lon0
        self.kx = math.cos(math.radians(lat0)) * 111320
        self.ky = 110574
        self.c, self.s = math.cos(math.radians(rot)), math.sin(math.radians(rot))

    def __call__(self, ll):
        lat, lon = ll
        x, y = (lon - self.lon0) * self.kx, (self.lat0 - lat) * self.ky
        return (x * self.c - y * self.s, x * self.s + y * self.c)


def way_coords(w, nodes, P):
    return [P(nodes[n]) for n in w.get('nodes', []) if n in nodes]


def way_geom(w, nodes, P, as_area):
    c = way_coords(w, nodes, P)
    if len(c) < 2:
        return None
    if as_area and len(c) >= 4 and w['nodes'][0] == w['nodes'][-1]:
        p = Polygon(c)
        return p if p.is_valid else p.buffer(0)
    return LineString(c)


def rel_geom(r, ways, nodes, P):
    outers, inners = [], []
    for m in r.get('members', []):
        if m['type'] != 'way' or m['ref'] not in ways:
            continue
        c = way_coords(ways[m['ref']], nodes, P)
        if len(c) < 2:
            continue
        (inners if m.get('role') == 'inner' else outers).append(LineString(c))
    if not outers:
        return None
    o = list(polygonize(linemerge(outers) if len(outers) > 1 else outers))
    if not o:
        return None
    g = unary_union(o)
    if inners:
        i = list(polygonize(linemerge(inners) if len(inners) > 1 else inners))
        if i:
            g = g.difference(unary_union(i))
    return g


def fmt(x):
    return str(int(round(x)))


def poly_d(g):
    out = []
    polys = [g] if isinstance(g, Polygon) else [p for p in getattr(g, 'geoms', []) if isinstance(p, Polygon)]
    for p in polys:
        if p.is_empty:
            continue
        for ring in [p.exterior, *p.interiors]:
            c = list(ring.coords)[:-1]
            if len(c) < 3:
                continue
            s = 'M' + ' '.join(f'{fmt(x)},{fmt(y)}' for x, y in c) + 'Z'
            out.append(s)
    return ''.join(out)


def line_d(g):
    out = []
    lines = [g] if isinstance(g, LineString) else [l for l in getattr(g, 'geoms', []) if isinstance(l, LineString)]
    for l in lines:
        c = list(l.coords)
        if len(c) < 2:
            continue
        pts = [f'{fmt(x)},{fmt(y)}' for x, y in c]
        # 같은 점이 이어지면 줄인다
        ded = [pts[0]] + [p for i, p in enumerate(pts[1:], 1) if p != pts[i - 1]]
        if len(ded) < 2:
            continue
        out.append('M' + ' '.join(ded))
    return ''.join(out)


def land_from_coast(coast, clip):
    """해안선(땅이 진행 방향 왼쪽)으로 자른 칸 중 땅인 칸만. y가 아래로라 왼쪽 = 외적 < 0"""
    lines = [c.intersection(clip) for c in coast]
    lines = [l for l in lines if not l.is_empty]
    faces = list(polygonize(unary_union(lines + [clip.exterior])))
    lands = []
    for f in faces:
        p = f.representative_point()
        best = None
        for c in coast:
            d = c.distance(p)
            if best is None or d < best[0]:
                best = (d, c)
        c = best[1]
        at = c.project(p)
        a = c.interpolate(max(0, at - 1)); b = c.interpolate(min(c.length, at + 1))
        q = c.interpolate(at)
        cross = (b.x - a.x) * (p.y - q.y) - (b.y - a.y) * (p.x - q.x)
        if cross < 0:
            lands.append(f)
    return unary_union(lands) if lands else None


def classify(t):
    """면(area) 분류 — 아니면 None"""
    if t.get('natural') == 'water' or 'water' in t or t.get('landuse') in ('reservoir', 'basin') or t.get('waterway') == 'riverbank':
        return 'water'
    if t.get('natural') == 'coastline':
        return None
    if 'building' in t:
        return 'building'
    if t.get('man_made') in ('bridge',):
        return 'bridge'
    if t.get('man_made') == 'pier':
        return 'pier'
    if t.get('landuse') in ('forest',) or t.get('natural') in ('wood', 'scrub'):
        return 'wood'
    if t.get('landuse') in ('grass', 'meadow', 'village_green') or t.get('natural') == 'grassland' or t.get('leisure') in ('park', 'garden', 'playground', 'pitch', 'nature_reserve', 'water_park'):
        return 'grass'
    if t.get('amenity') == 'parking':
        return 'parking'
    return None


ROAD_MAJOR = {'motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'}
ROAD_MINOR = {'tertiary', 'unclassified', 'residential', 'tertiary_link'}
PATH = {'footway', 'pedestrian', 'path', 'steps', 'cycleway', 'track'}


def build(v, bbox_names, margin, tol, zone_names, label_names, extra=None, rot=0, pois=(), crop=None, ts_name=None, min_bld=0, use_coast=False):
    nodes, ways, rels = load(v)
    # 기준점: 이름으로 고른 범위의 중심
    lat = [nodes[n][0] for w in ways.values() if w.get('tags', {}).get('name') in bbox_names for n in w['nodes'] if n in nodes]
    lon = [nodes[n][1] for w in ways.values() if w.get('tags', {}).get('name') in bbox_names for n in w['nodes'] if n in nodes]
    for r in rels:
        if r.get('tags', {}).get('name') in bbox_names:
            for m in r['members']:
                if m['type'] == 'way' and m['ref'] in ways:
                    for n in ways[m['ref']]['nodes']:
                        if n in nodes:
                            lat.append(nodes[n][0]); lon.append(nodes[n][1])
    P = Proj((min(lat) + max(lat)) / 2, (min(lon) + max(lon)) / 2, rot)
    xs = [P((a, b))[0] for a, b in zip(lat, lon)]
    ys = [P((a, b))[1] for a, b in zip(lat, lon)]
    x0, x1, y0, y1 = min(xs) - margin, max(xs) + margin, min(ys) - margin, max(ys) + margin
    if crop:
        x0, y0, x1, y1 = crop
    clip = box(x0 - 40, y0 - 40, x1 + 40, y1 + 40)

    layers = {k: [] for k in ['water', 'grass', 'wood', 'building', 'bridge', 'pier', 'parking']}
    lines = {k: [] for k in ['major', 'minor', 'service', 'path', 'river']}
    zones, labels, towers = {}, [], []
    feats = []
    for w in ways.values():
        t = w.get('tags', {})
        if not t:
            continue
        cls = classify(t)
        g = way_geom(w, nodes, P, (cls is not None or t.get('name') in zone_names.values() or t.get('tourism') in ('zoo', 'attraction')) and t.get('highway') is None)
        if g is None:
            continue
        feats.append((t, g, cls))
    for r in rels:
        t = r.get('tags', {})
        if t.get('type') not in ('multipolygon', None) and 'water' not in t.get('natural', ''):
            continue
        cls = classify(t)
        if cls is None and t.get('name') not in zone_names.values():
            continue
        g = rel_geom(r, ways, nodes, P)
        if g is None:
            continue
        feats.append((t, g, cls))

    coast = [g for t, g, cls in feats if t.get('natural') == 'coastline' and isinstance(g, LineString)]
    for t, g, cls in feats:
        name = t.get('name')
        hw = t.get('highway')
        gi = g.intersection(clip) if not g.is_empty else g
        if gi.is_empty:
            continue
        if cls and isinstance(g, (Polygon, MultiPolygon)):
            if not (cls == 'building' and g.area < min_bld):
                layers[cls].append(gi)
        elif hw and isinstance(g, LineString):
            if t.get('area') == 'yes' or t.get('tunnel') in ('yes', 'building_passage') or 'indoor' in t or t.get('level') not in (None, '0') or hw in ('corridor', 'construction', 'proposed', 'raceway'):
                pass
            elif hw in ROAD_MAJOR:
                lines['major'].append(gi)
            elif hw in ROAD_MINOR:
                lines['minor'].append(gi)
            elif hw == 'service':
                lines['service'].append(gi)
            elif hw in PATH:
                lines['path'].append(gi)
        elif t.get('waterway') in ('river', 'stream', 'canal') and isinstance(g, LineString):
            lines['river'].append(gi)
        if t.get('man_made') == 'tower' and len(g.coords if isinstance(g, LineString) else g.exterior.coords) >= 4:
            c = (Polygon(g.coords) if isinstance(g, LineString) else g).centroid
            h = float(t.get('height', '20') or 20)
            if h >= 5:
                towers.append([round(c.x), round(c.y), round(h)])
        if name:
            for zid, zname in zone_names.items():
                if name == zname:
                    zones.setdefault(zid, []).append(g)
            if name in label_names:
                c = g.representative_point() if isinstance(g, (Polygon, MultiPolygon)) else g.interpolate(0.5, normalized=True)
                if not any(l['t'] == label_names[name] for l in labels):
                    labels.append({'t': label_names[name], 'x': round(c.x), 'y': round(c.y)})

    poi_out = []
    for (la, lo, kind, label) in pois:
        x, y = P((la, lo))
        if x0 <= x <= x1 and y0 <= y <= y1:  # 지도 밖은 뺀다
            poi_out.append({'x': round(x), 'y': round(y), 'kind': kind, 'label': label})
        if kind == 'parking':  # 주차장 이름은 확대했을 때 작은 글씨로
            labels.append({'t': label, 'x': round(x), 'y': round(y) + 60})
            poi_out[-1]['label'] = ''
    land = land_from_coast(coast, clip) if (coast and use_coast) else None
    out = {'pois': poi_out, 'rot': rot, 'origin': [round(P.lat0, 6), round(P.lon0, 6)], 'viewBox': [round(x0), round(y0), round(x1 - x0), round(y1 - y0)], 'layers': {}, 'lines': {}, 'zones': {}, 'zoneCenters': {}, 'labels': labels, 'towers': towers}
    if land is not None and not land.is_empty:
        out['sea'] = True
        out['layers']['land'] = poly_d(land.simplify(tol, preserve_topology=True))
    for k, gs in layers.items():
        if gs:
            u = unary_union(gs).simplify(tol, preserve_topology=True)
            out['layers'][k] = poly_d(u)
    for k, gs in lines.items():
        if gs:
            u = linemerge(unary_union(gs)) if len(gs) > 1 else gs[0]
            out['lines'][k] = line_d(u.simplify(tol))
    for zid, gs in zones.items():
        u = unary_union(gs)
        if isinstance(u, (Polygon, MultiPolygon)):
            out['zones'][zid] = poly_d(u.simplify(tol, preserve_topology=True))
        else:
            out['zones'][zid] = 'LINE:' + line_d(linemerge(u) if not isinstance(u, LineString) else u)
        if isinstance(u, (Polygon, MultiPolygon)):
            c = u.centroid if u.contains(u.centroid) else u.representative_point()
        else:
            c = u.interpolate(0.5, normalized=True)
        out['zoneCenters'][zid] = [round(c.x), round(c.y)]
    if extra:
        extra(out, zones, P)
    sz = sum(len(s) for s in out['layers'].values()) + sum(len(s) for s in out['lines'].values()) + sum(len(s) for s in out['zones'].values())
    print(v, 'viewBox', out['viewBox'], 'chars', sz, {k: len(s) for k, s in {**out['layers'], **out['lines']}.items()}, 'zones', list(out['zones']), 'towers', len(towers), 'labels', len(labels))
    out.pop('playgrounds', None)
    with open(f'{OUT}/{ts_name}.ts', 'w') as f:
        f.write('// 자동 생성 — scripts/outings-map/build.py. 지도 자료 © OpenStreetMap 기여자(ODbL).\n')
        f.write("import type { RealMap } from './RealBase';\n\n")
        const = ts_name[:-3].upper() + '_MAP'
        f.write(f'export const {const}: RealMap = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n')
    return out


GB_ZONES = {
    'flowerDome': 'Flower Dome', 'cloudForest': 'Cloud Forest', 'floralFantasy': 'Floral Fantasy',
    'grove': 'Supertree Grove', 'skyway': 'OCBC Skyway', 'children': "Far East Organization Children's Garden (water playground)",
}
GB_LABELS = {
    'Dragonfly Lake': '드래곤플라이 호수', 'Kingfisher Lake': '킹피셔 호수', 'Indian Garden': '인도 정원', 'Chinese Garden': '중국 정원',
    'Malay Garden': '말레이 정원', 'Colonial Garden': '콜로니얼 정원', 'Serene Garden': '세렌 가든', 'Golden Garden': '골든 가든',
    'Silver Garden': '실버 가든', 'World of Palms': '야자수 정원', 'Web of Life': '생명의 그물', 'Discovery': '디스커버리',
    'Fruits and Flowers': '과일과 꽃', 'Understorey': '언더스토리', 'Secret Life of Trees': '나무의 비밀', 'Satay by the Bay': '사테 바이 더 베이',
    'Visitors Centre': '방문자 센터', 'The Canopy': '캐노피', 'Bayfront Plaza': '베이프런트 플라자', 'Dragonfly Island': '드래곤플라이 섬',
    'Water Lily Pond': '수련 연못', 'Adventure Trail and Treehouses': '모험 길·나무집', 'SG50 Lattice': 'SG50 격자',
}


def gb_extra(out, zones, P):
    # 메도우: 이름 없는 landuse=meadow(공식 지도의 The Meadow 자리)
    nodes, ways, rels = load('gbtb')
    for w in ways.values():
        t = w.get('tags', {})
        if t.get('landuse') == 'meadow':
            g = way_geom(w, nodes, P, True)
            out['zones']['meadow'] = poly_d(g.simplify(1.5))
            c = g.representative_point(); out['zoneCenters']['meadow'] = [round(c.x), round(c.y)]
            zones['meadow'] = [g]
        if w['id'] == 572839881:  # 46m 슈퍼트리 = 전망대
            g = way_geom(w, nodes, P, True)
            c = g.centroid
            out['zones']['observatory'] = poly_d(g.buffer(9).simplify(1))
            out['zoneCenters']['observatory'] = [round(c.x), round(c.y)]
        if w.get('tags', {}).get('leisure') == 'playground' and w['id'] in (1505835828, 1505835829):
            g = way_geom(w, nodes, P, True)
            c = g.centroid
            out.setdefault('playgrounds', []).append([round(c.x), round(c.y)])
    # 크리스마스 원더랜드: 메도우 + 슈퍼트리 그로브를 감싸는 범위
    hull = unary_union(zones['meadow'] + zones['grove']).convex_hull.buffer(12)
    out['zones']['xmas'] = poly_d(hull.simplify(3))
    c = hull.centroid; out['zoneCenters']['xmas'] = [round(c.x), round(c.y)]


MD_ZONES = {
    'zoo': 'Singapore Zoo', 'birdParadise': 'Bird Paradise', 'nightSafari': 'Night Safari', 'riverWonders': 'River Wonders',
    'rwaWest': 'Rainforest Wild Adventure West', 'rwaEast': 'Rainforest Wild Adventure East', 'indoor': 'Exploria', 'boardwalk': 'Mandai Boardwalk',
}
MD_LABELS = {
    'Elephants Of Asia': '코끼리', 'Primate Kingdom': '영장류', 'Heart of Africa': '아프리카', 'Australia Outback': '호주',
    'Giant Panda Forest': '판다', 'Ocean Network Express Penguin Cove': '펭귄', 'Kuok Group Wings of Asia': '아시아의 새',
    'Lory Loft': '로리 로프트', 'Hong Leong Foundation Crimson Wetlands': '붉은 습지', 'Mysterious Papua': '파푸아',
    'Winged Sanctuary': '보호 조류', 'Egg Splash': '물놀이(에그 스플래시)', 'Wet Play': '물놀이', 'Amazon River Quest': '보트(아마존)',
    'Tiger': '호랑이', 'Lions': '사자', 'Giraffe': '기린', 'Hippo': '하마', 'Polar Bear': '북극곰', 'Otter': '수달',
    'Mandai Rainforest Resort by Banyan Tree': '레인포레스트 리조트', 'Upper Seletar Reservoir': '어퍼 셀레타 저수지',
    'Songs of the Forest': '숲의 노래', 'Amazon Flooded Forest': '아마존 숲', 'Once Upon A River': '강 이야기',
    'Leopard': '표범', 'Spotted Hyena': '하이에나', 'Treetop Play': '나무 위 놀이터', 'Mandai Wildlife West': '만다이 웨스트',
}

SEN_ZONES = {'uss': 'Universal Studios Singapore', 'oceanarium': 'Singapore Oceanarium', 'adventureCove': 'Adventure Cove Waterpark',
             'skylineLuge': 'Skyline Luge Sentosa', 'cableCar': 'Singapore-Sentosa Cable Car', 'wingsOfTime': 'Wings of Time',
             'sensoryscape': 'Sentosa Sensoryscape', 'palawanBeach': 'Palawan Beach', 'silosoTanjong': 'Siloso Beach'}
SEN_LABELS = {'Fort Siloso': '실로소 요새', 'Tanjong Beach': '탄종 비치', 'Resorts World Sentosa': '리조트 월드', 'Sentosa Golf Club': '골프장',
              'MegaZip': '메가집', 'SkyHelix Sentosa': '스카이헬릭스', 'Beach Arrival Plaza': '비치 역', 'Sentosa Nature Discovery': '자연 탐험관'}
BOT_ZONES = {'nationalOrchidGarden': 'National Orchid Garden', 'swanLake': 'Swan Lake', 'jacobBallas': "Jacob Ballas Children's Garden",
             'evolutionGarden': 'Evolution Garden', 'rainForest': 'Rain Forest', 'symphonyLake': 'Symphony Lake'}
BOT_LABELS = {'Botany Centre': '보태니 센터', 'Eco-Lake': '에코 레이크', 'Healing Garden': '힐링 가든', 'Palm Valley': '팜 밸리',
              'Burkill Hall': '버킬 홀', 'Ethnobotany Garden': '민족식물 정원', 'COMO Adventure Grove': '코모 놀이숲'}

if __name__ == '__main__':
    build('gbtb', {'Flower Dome', 'Cloud Forest', 'Floral Fantasy', 'Satay by the Bay', 'Bayfront Plaza', 'Serene Garden', 'Dragonfly Lake', 'Kingfisher Lake', 'SG50 Lattice'}, 45, 1.2, GB_ZONES, GB_LABELS, gb_extra, rot=-30,
          pois=[(1.28246, 103.85957, 'mrt', '베이프런트역'), (1.27939, 103.86811, 'mrt', '가든스 바이 더 베이역')], crop=(-430, -480, 530, 500), ts_name='gbtbMap')
    build('mandai', {'Singapore Zoo', 'Bird Paradise', 'Night Safari', 'River Wonders', 'Rainforest Wild Adventure West', 'Rainforest Wild Adventure East'}, 90, 2.5, MD_ZONES, MD_LABELS, rot=45,
          pois=[(1.4068, 103.78973, 'parking', '만다이 이스트')], ts_name='mandaiMap')
    # 센토사는 자료가 커서 두 번에 나눠 받아 합친 sentosa.json(q_sentosa_a/b)
    build('sentosa', {'Universal Studios Singapore', 'Singapore Oceanarium', 'Adventure Cove Waterpark', 'Palawan Beach', 'Siloso Beach', 'Tanjong Beach', 'Skyline Luge Sentosa', 'Fort Siloso'},
          120, 2.5, SEN_ZONES, SEN_LABELS, rot=-90, ts_name='sentosaMap', min_bld=120, use_coast=True)
    build('botanic', {'National Orchid Garden', "Jacob Ballas Children's Garden", 'Swan Lake', 'Evolution Garden', 'Gallop Extension', 'Botanic Gardens'},
          50, 2.0, BOT_ZONES, BOT_LABELS, rot=30, ts_name='botanicMap', min_bld=120)
