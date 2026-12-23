#!/usr/bin/env python3
"""
Natural Earth(공개 도메인) GeoJSON을 줄여 우리 이야기 지도용 JSON 파일을 만든다.
표준 라이브러리만 사용한다.

사용 예:
  python3 scripts/story-map/build.py --src /path/to/ne
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
from pathlib import Path
from typing import Any

# 대한민국 17개 시도(Natural Earth iso_3166_2 기준) 한국어 이름
KR_ADMIN1_KO: dict[str, str] = {
    "KR-11": "서울",
    "KR-26": "부산",
    "KR-27": "대구",
    "KR-28": "인천",
    "KR-29": "광주",
    "KR-30": "대전",
    "KR-31": "울산",
    "KR-50": "세종",
    "KR-41": "경기",
    "KR-42": "강원",
    "KR-43": "충북",
    "KR-44": "충남",
    "KR-45": "전북",
    "KR-46": "전남",
    "KR-47": "경북",
    "KR-48": "경남",
    "KR-49": "제주",
}

# 작은 섬나라·도시국가도 세계 지도에서 사라지지 않게 최소 면적 예외로 둔다.
KEEP_SMALL_ISO = {
    "SG", "HK", "MO", "MT", "MV", "BH", "LU", "MC", "SM", "LI", "AD",
    "BN", "CY", "MU", "SC", "PW", "GU", "MP", "TT", "BB", "JM",
}


def ring_area_deg2(ring: list[list[float]]) -> float:
    """도(degree) 단위 다각형 근사 면적(신발끈 공식)."""
    n = len(ring)
    if n < 3:
        return 0.0
    s = 0.0
    x0, y0 = ring[0]
    for i in range(1, n):
        x1, y1 = ring[i]
        s += x0 * y1 - x1 * y0
        x0, y0 = x1, y1
    x1, y1 = ring[0]
    s += x0 * y1 - x1 * y0
    return abs(s) * 0.5


def clip_polygon_axis(
    pts: list[tuple[float, float]],
    axis: int,
    bound: float,
    keep_ge: bool,
) -> list[tuple[float, float]]:
    """Sutherland-Hodgman 한 축 클리핑."""
    if not pts:
        return []

    def inside(p: tuple[float, float]) -> bool:
        return p[axis] >= bound if keep_ge else p[axis] <= bound

    def intersect(a: tuple[float, float], b: tuple[float, float]) -> tuple[float, float]:
        da = a[axis] - bound
        db = b[axis] - bound
        denom = da - db
        t = 0.0 if abs(denom) < 1e-12 else da / denom
        if axis == 0:
            return (bound, a[1] + t * (b[1] - a[1]))
        return (a[0] + t * (b[0] - a[0]), bound)

    out: list[tuple[float, float]] = []
    prev = pts[-1]
    prev_in = inside(prev)
    for cur in pts:
        cur_in = inside(cur)
        if cur_in:
            if not prev_in:
                out.append(intersect(prev, cur))
            out.append(cur)
        elif prev_in:
            out.append(intersect(prev, cur))
        prev = cur
        prev_in = cur_in
    return out


def clip_ring_bbox(
    ring: list[list[float]],
    bbox: tuple[float, float, float, float],
) -> list[list[float]]:
    """닫힌 고리를 [min_lng, min_lat, max_lng, max_lat] 상자로 자른다."""
    min_x, min_y, max_x, max_y = bbox
    # 먼저 빠른 범위 검사
    rmin_x = min(p[0] for p in ring)
    rmax_x = max(p[0] for p in ring)
    rmin_y = min(p[1] for p in ring)
    rmax_y = max(p[1] for p in ring)
    if rmax_x < min_x or rmin_x > max_x or rmax_y < min_y or rmin_y > max_y:
        return []
    if rmin_x >= min_x and rmax_x <= max_x and rmin_y >= min_y and rmax_y <= max_y:
        return ring

    pts: list[tuple[float, float]] = [(p[0], p[1]) for p in ring]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    pts = clip_polygon_axis(pts, 0, min_x, True)
    pts = clip_polygon_axis(pts, 0, max_x, False)
    pts = clip_polygon_axis(pts, 1, min_y, True)
    pts = clip_polygon_axis(pts, 1, max_y, False)
    if len(pts) < 3:
        return []
    return [[p[0], p[1]] for p in pts]


def dp_simplify(pts: list[list[float]], eps: float) -> list[list[float]]:
    """반복형 Douglas-Peucker 단순화(재귀 한도 회피)."""
    n = len(pts)
    if n <= 3 or eps <= 0:
        return pts
    eps2 = eps * eps
    keep = bytearray(n)
    keep[0] = 1
    keep[n - 1] = 1
    stack = [(0, n - 1)]
    while stack:
        start, end = stack.pop()
        if end - start <= 1:
            continue
        ax, ay = pts[start]
        bx, by = pts[end]
        dx = bx - ax
        dy = by - ay
        len2 = dx * dx + dy * dy
        max_d2 = -1.0
        idx = -1
        for i in range(start + 1, end):
            px, py = pts[i]
            if len2 < 1e-18:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / len2
                if t < 0.0:
                    t = 0.0
                elif t > 1.0:
                    t = 1.0
                cx = ax + t * dx
                cy = ay + t * dy
                d2 = (px - cx) ** 2 + (py - cy) ** 2
            if d2 > max_d2:
                max_d2 = d2
                idx = i
        if max_d2 > eps2 and idx != -1:
            keep[idx] = 1
            stack.append((start, idx))
            stack.append((idx, end))
    return [pts[i] for i in range(n) if keep[i]]


def simplify_ring(ring: list[list[float]], eps: float) -> list[list[float]]:
    """닫힌 고리를 양 끝점에서 어긋나지 않게 단순화한다."""
    if len(ring) < 4:
        return []
    pts = ring[:-1] if ring[0] == ring[-1] else ring
    if len(pts) < 3:
        return []
    # 가장 먼 두 점으로 나눠 두 구간을 각각 단순화하면 닫힌 도형 모양이 잘 유지된다.
    x0, y0 = pts[0]
    far_idx = 0
    far_d2 = -1.0
    for i in range(1, len(pts)):
        d2 = (pts[i][0] - x0) ** 2 + (pts[i][1] - y0) ** 2
        if d2 > far_d2:
            far_d2 = d2
            far_idx = i
    if far_idx == 0:
        return []
    a = dp_simplify(pts[: far_idx + 1], eps)
    b = dp_simplify(pts[far_idx:] + [pts[0]], eps)
    out = a[:-1] + b[:-1]
    return out if len(out) >= 3 else []


def encode_ring(ring: list[list[float]], q: int) -> list[int]:
    """정수 양자화 + 델타 인코딩: [x0, y0, dx1, dy1, ...]."""
    out: list[int] = []
    px = py = 0
    first_x = first_y = 0
    for idx, (lng, lat) in enumerate(ring):
        x = int(round(lng * q))
        y = int(round(max(-82.0, min(82.0, lat)) * q))
        if idx == 0:
            out.append(x)
            out.append(y)
            px, py = x, y
            first_x, first_y = x, y
        else:
            dx = x - px
            dy = y - py
            if dx == 0 and dy == 0:
                continue
            out.append(dx)
            out.append(dy)
            px, py = x, y
    # 마지막 점이 첫 점과 같으면 제거(Path2D.closePath가 닫는다)
    if len(out) >= 6 and px == first_x and py == first_y:
        out.pop()
        out.pop()
    return out if len(out) >= 6 else []


def extract_outer_rings(geom: dict[str, Any]) -> list[list[list[float]]]:
    """Polygon / MultiPolygon에서 외곽 고리(outer ring) 목록을 뽑는다."""
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if not coords:
        return []
    if gtype == "Polygon":
        return [coords[0]] if coords and coords[0] else []
    if gtype == "MultiPolygon":
        return [poly[0] for poly in coords if poly and poly[0]]
    return []


def country_iso(props: dict[str, Any]) -> str:
    """Natural Earth 나라 코드(프랑스·노르웨이 -99 예외 보정)."""
    for k in ("ISO_A2_EH", "ISO_A2", "WB_A2"):
        v = props.get(k)
        if v and v != "-99":
            return str(v)
    a3 = str(props.get("ADM0_A3") or "")
    return a3[:2] if a3 else ""


def ring_centroid(ring: list[list[float]]) -> tuple[float, float]:
    """고리의 경계 상자 중심과 꼭짓점 평균을 섞은 대표 위치."""
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return (round((min(xs) + max(xs)) * 0.5, 2), round((min(ys) + max(ys)) * 0.5, 2))


def process_features(
    features: list[dict[str, Any]],
    *,
    bbox: tuple[float, float, float, float] | None,
    q: int,
    eps: float,
    min_area: float,
    id_fn,
    name_fn=None,
    keep_small_ids: set[str] | None = None,
    include_center: bool = False,
) -> list[dict[str, Any]]:
    """GeoJSON feature 목록을 축약·인코딩된 경량 feature 목록으로 변환한다."""
    out: list[dict[str, Any]] = []
    for feat in features:
        props = feat.get("properties") or {}
        geom = feat.get("geometry")
        if not geom:
            continue
        fid = id_fn(props)
        if not fid:
            continue
        raw_rings = extract_outer_rings(geom)
        if not raw_rings:
            continue

        # 클리핑 및 면적 계산
        candidates: list[tuple[float, list[list[float]]]] = []
        for r in raw_rings:
            clipped = clip_ring_bbox(r, bbox) if bbox else r
            if not clipped:
                continue
            area = ring_area_deg2(clipped)
            candidates.append((area, clipped))
        if not candidates:
            continue

        candidates.sort(key=lambda x: x[0], reverse=True)
        allow_small = bool(keep_small_ids and fid in keep_small_ids)

        encoded_rings: list[list[int]] = []
        f_min_x = 1e9
        f_min_y = 1e9
        f_max_x = -1e9
        f_max_y = -1e9
        best_ring_for_center: list[list[float]] | None = None

        for idx, (area, ring) in enumerate(candidates):
            if area < min_area and not (allow_small and idx == 0):
                continue
            simp = simplify_ring(ring, eps if area >= min_area else eps * 0.4)
            if not simp:
                continue
            enc = encode_ring(simp, q)
            if not enc:
                continue
            encoded_rings.append(enc)
            if best_ring_for_center is None:
                best_ring_for_center = simp
            for lng, lat in simp:
                if lng < f_min_x:
                    f_min_x = lng
                if lng > f_max_x:
                    f_max_x = lng
                if lat < f_min_y:
                    f_min_y = lat
                if lat > f_max_y:
                    f_max_y = lat

        if not encoded_rings:
            continue

        item: dict[str, Any] = {
            "id": fid,
            "b": [round(f_min_x, 3), round(f_min_y, 3), round(f_max_x, 3), round(f_max_y, 3)],
            "r": encoded_rings,
        }
        if name_fn:
            nm = name_fn(props)
            if nm:
                item["n"] = nm
        if include_center and best_ring_for_center is not None:
            cx, cy = ring_centroid(best_ring_for_center)
            item["c"] = [cx, cy]
        out.append(item)
    return out


def write_layer(out_path: Path, data: dict[str, Any], limit_kb: int) -> tuple[int, int]:
    """JSON 저장 후 원본·gzip 크기를 확인한다."""
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out_path.write_bytes(raw)
    gz = gzip.compress(raw, compresslevel=9)
    gz_kb = len(gz) / 1024.0
    status = "OK" if gz_kb <= limit_kb else "OVER!"
    print(f"  {out_path.name:20s} raw={len(raw)/1024:6.1f}KB  gzip={gz_kb:5.1f}KB / {limit_kb}KB  [{status}]")
    if gz_kb > limit_kb:
        raise RuntimeError(f"{out_path.name} exceeded gzip budget ({gz_kb:.1f}KB > {limit_kb}KB)")
    return len(raw), len(gz)


def load_geojson(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)["features"]


def main() -> None:
    parser = argparse.ArgumentParser(description="Build StoryMap compact geo JSON files.")
    parser.add_argument("--src", default=os.environ.get("NE_DIR", "./ne"), help="Natural Earth GeoJSON 폴더")
    parser.add_argument("--out", default="src/components/storymap/geo", help="출력 JSON 폴더")
    args = parser.parse_args()

    src = Path(args.src)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Source: {src}")
    print(f"Output: {out_dir}")

    c50 = load_geojson(src / "ne_50m_admin_0_countries.geojson")
    lakes50 = load_geojson(src / "ne_50m_lakes.geojson")
    c10 = load_geojson(src / "ne_10m_admin_0_countries.geojson")
    a10 = load_geojson(src / "ne_10m_admin_1_states_provinces.geojson")

    # 1. 세계 지도 (50m 나라 경계 + 큰 호수, 남극 제외)
    world_countries = [f for f in c50 if country_iso(f.get("properties") or {}) != "AQ"]
    world_land = process_features(
        world_countries,
        bbox=(-180.0, -58.0, 180.0, 82.0),
        q=100,
        eps=0.03,
        min_area=0.01,
        id_fn=country_iso,
        keep_small_ids=KEEP_SMALL_ISO,
        include_center=True,
    )
    world_lakes = process_features(
        [f for f in lakes50 if (f.get("properties") or {}).get("scalerank", 9) <= 4],
        bbox=(-180.0, -58.0, 180.0, 82.0),
        q=100,
        eps=0.035,
        min_area=0.04,
        id_fn=lambda p: str(p.get("name") or "lake")[:16],
    )
    write_layer(
        out_dir / "world.json",
        {"q": 100, "bbox": [-180, -58, 180, 82], "land": world_land, "lakes": world_lakes},
        limit_kb=150,
    )

    # 2. 자세한 지역들 (각각 10m 해안선·국경 + 필요한 시도 경계, 패딩 0.6°로 클립해 경계선이 보이지 않게)
    # (id, inner_bbox, q, land_eps, land_min_area, admin1_isos, admin1_eps, admin1_min_area)
    regions: list[tuple[str, tuple[float, float, float, float], int, float, float, set[str], float, float]] = [
        # 대한민국 시도 경계 + 한반도
        ("korea", (124.0, 32.8, 132.2, 43.2), 1000, 0.0025, 0.00025, {"KR"}, 0.004, 0.0004),
        # 일본
        ("japan", (127.4, 24.0, 146.2, 45.8), 1000, 0.004, 0.0005, {"JP"}, 0.008, 0.002),
        # 유럽 알프스·아드리아
        ("europe_alps", (4.5, 40.5, 20.8, 49.5), 1000, 0.004, 0.0005, {"CH", "AT", "SI", "HR", "IT"}, 0.009, 0.003),
        # 유럽 이베리아
        ("europe_iberia", (-10.0, 35.5, 5.2, 44.5), 1000, 0.0035, 0.0005, {"ES", "PT"}, 0.008, 0.003),
        # 말레이반도·보르네오
        ("malay_borneo", (98.5, -4.2, 119.8, 8.2), 1000, 0.004, 0.0005, {"MY"}, 0.008, 0.002),
        # 중국 남부 해안·상하이
        ("china_south", (106.0, 18.0, 124.2, 33.4), 1000, 0.004, 0.0006, {"CN"}, 0.008, 0.003),
        # 튀르키예
        ("turkey", (25.0, 34.5, 45.2, 42.8), 1000, 0.0035, 0.0005, set(), 0.01, 0.004),
    ]

    for key, inner_bbox, q, land_eps, land_min_area, admin1_isos, a1_eps, a1_min_area in regions:
        pad = 0.6
        clip_bbox = (
            inner_bbox[0] - pad,
            inner_bbox[1] - pad,
            inner_bbox[2] + pad,
            inner_bbox[3] + pad,
        )
        land = process_features(
            c10,
            bbox=clip_bbox,
            q=q,
            eps=land_eps,
            min_area=land_min_area,
            id_fn=country_iso,
            keep_small_ids=KEEP_SMALL_ISO,
        )
        lakes = process_features(
            lakes50,
            bbox=clip_bbox,
            q=q,
            eps=land_eps * 1.4,
            min_area=0.005,
            id_fn=lambda p: str(p.get("name") or "lake")[:16],
        )
        layer: dict[str, Any] = {
            "q": q,
            "bbox": list(inner_bbox),
            "land": land,
        }
        if lakes:
            layer["lakes"] = lakes
        if admin1_isos:
            a1_feats = [f for f in a10 if (f.get("properties") or {}).get("iso_a2") in admin1_isos]
            borders = process_features(
                a1_feats,
                bbox=clip_bbox,
                q=q,
                eps=a1_eps,
                min_area=a1_min_area,
                id_fn=lambda p: str(p.get("iso_3166_2") or p.get("adm1_code") or ""),
                name_fn=(lambda p: KR_ADMIN1_KO.get(str(p.get("iso_3166_2") or ""), "")) if "KR" in admin1_isos else None,
                include_center=("KR" in admin1_isos),
            )
            if borders:
                layer["borders"] = borders
        write_layer(out_dir / f"{key}.json", layer, limit_kb=120)

    print("Done!")


if __name__ == "__main__":
    main()
