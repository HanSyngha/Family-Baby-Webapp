// 실제 지도 바탕(OpenStreetMap 자료를 scripts/outings-map/build.py로 가공한 층들)을 그린다.
// 좌표는 미터, 폰 세로 화면에 맞게 rot도 회전돼 있다.

export interface RealMap {
  viewBox: [number, number, number, number];
  /** 시계 방향 회전 각도(도) — 북쪽 표시를 이만큼 돌린다 */
  rot: number;
  /** 지도 원점 [위도, 경도] — 3D 지도가 섬 위 제자리에 놓을 때 씀 */
  origin?: [number, number];
  /** 바다가 바탕(섬 지도) — layers.land가 땅 */
  sea?: boolean;
  layers: Partial<Record<'land' | 'water' | 'grass' | 'wood' | 'building' | 'bridge' | 'pier' | 'parking', string>>;
  lines: Partial<Record<'major' | 'minor' | 'service' | 'path' | 'river', string>>;
  /** 구역 모양. 'LINE:'으로 시작하면 선 */
  zones: Record<string, string>;
  zoneCenters: Record<string, [number, number]>;
  labels: { t: string; x: number; y: number }[];
  /** 슈퍼트리 같은 탑 [x, y, 높이m] */
  towers: [number, number, number][];
  pois: { x: number; y: number; kind: 'mrt' | 'parking' | 'bus'; label: string }[];
}

/** 선 굵기 배율 — 넓은 지도(만다이)는 길을 조금 굵게 */
export default function RealBase({ map, k = 1 }: { map: RealMap; k?: number }) {
  const [x, y, w, h] = map.viewBox;
  const L = map.layers;
  const R = map.lines;
  return (
    <>
      <defs>
        <linearGradient id="oz-water" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#AEDCF0" />
          <stop offset="1" stopColor="#84C2E2" />
        </linearGradient>
        <pattern id="oz-trees" width={18 * k} height={18 * k} patternUnits="userSpaceOnUse">
          <rect width={18 * k} height={18 * k} fill="#9ACA7E" />
          <circle cx={5 * k} cy={5 * k} r={5.2 * k} fill="#8BC06E" />
          <circle cx={14 * k} cy={12 * k} r={6 * k} fill="#85BB68" />
          <circle cx={4 * k} cy={15 * k} r={3.2 * k} fill="#93C576" />
          <circle cx={12 * k} cy={3 * k} r={2.4 * k} fill="#A3D088" />
        </pattern>
        <filter id="oz-shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx={2.5 * k} dy={4 * k} stdDeviation={2 * k} floodColor="#4A3B22" floodOpacity="0.3" />
        </filter>
      </defs>
      <rect x={x - 50} y={y - 50} width={w + 100} height={h + 100} fill={map.sea ? 'url(#oz-water)' : '#ECE6DA'} />
      {map.sea && L.land && <path d={L.land} fill="#ECE6DA" stroke="#C9BFA8" strokeWidth={2 * k} fillRule="evenodd" />}
      {L.grass && <path d={L.grass} fill="#CBE5B0" stroke="#B7D898" strokeWidth={1.5 * k} fillRule="evenodd" />}
      {L.wood && <path d={L.wood} fill="url(#oz-trees)" fillRule="evenodd" />}
      {L.parking && <path d={L.parking} fill="#E0D9CC" stroke="#D2C9B9" strokeWidth={k} fillRule="evenodd" />}
      {L.water && <path d={L.water} fill="url(#oz-water)" stroke="#71B4D8" strokeWidth={2 * k} fillRule="evenodd" />}
      {R.river && <path d={R.river} fill="none" stroke="#8CC8E4" strokeWidth={5 * k} strokeLinecap="round" />}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {R.major && <path d={R.major} stroke="#D6CAB5" strokeWidth={22 * k} />}
        {R.minor && <path d={R.minor} stroke="#DDD3C3" strokeWidth={14 * k} />}
        {R.service && <path d={R.service} stroke="#E3DACB" strokeWidth={8 * k} />}
        {R.major && <path d={R.major} stroke="#FFFFFF" strokeWidth={17 * k} />}
        {R.minor && <path d={R.minor} stroke="#FFFFFF" strokeWidth={10 * k} />}
        {R.service && <path d={R.service} stroke="#FFFFFF" strokeWidth={5 * k} />}
        {R.path && <path d={R.path} stroke="#FFFCF4" strokeWidth={2.8 * k} opacity="0.95" />}
      </g>
      {L.bridge && <path d={L.bridge} fill="#F2EDE4" stroke="#D2C7B5" strokeWidth={k} fillRule="evenodd" />}
      {L.pier && <path d={L.pier} fill="#EAE2D4" stroke="#D2C7B5" strokeWidth={k} fillRule="evenodd" />}
      {L.building && <path d={L.building} fill="#EAE4DA" stroke="#C8BEAE" strokeWidth={k} fillRule="evenodd" filter="url(#oz-shadow)" />}
    </>
  );
}

/** 슈퍼트리(탑) — 구역 위에 얹는 장식 */
export function Towers({ towers }: { towers: [number, number, number][] }) {
  return (
    <>
      {towers.map(([x, y, h], i) => {
        const r = 4 + h * 0.2;
        return (
          <g key={i}>
            <ellipse cx={x + 3} cy={y + 5} rx={r} ry={r * 0.5} fill="#3B2E1C" opacity="0.18" />
            <circle cx={x} cy={y} r={r} fill="#7A57C9" stroke="#FFFFFF" strokeWidth="1.4" />
            <circle cx={x} cy={y} r={r * 0.62} fill="none" stroke="#C49BEF" strokeWidth="1.2" />
            <circle cx={x} cy={y} r={r * 0.3} fill="#F7B6E4" />
          </g>
        );
      })}
    </>
  );
}

/** 지도 자료의 구역 모양을 ZoneShape로 — 'LINE:'은 선(width는 m) */
export function zoneShape(map: RealMap, id: string, width = 5): { kind: 'path'; d: string } | { kind: 'stroke'; d: string; width: number } {
  const d = map.zones[id];
  if (!d) throw new Error(`지도 자료에 구역이 없음: ${id}`);
  return d.startsWith('LINE:') ? { kind: 'stroke', d: d.slice(5), width } : { kind: 'path', d };
}

export function zoneAt(map: RealMap, id: string, dx = 0, dy = 0): { x: number; y: number } {
  const [x, y] = map.zoneCenters[id];
  return { x: x + dx, y: y + dy };
}
