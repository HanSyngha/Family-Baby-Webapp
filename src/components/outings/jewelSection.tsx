import type { ZoneShape } from './types';

// 주얼 창이는 층으로 쌓인 실내라 위에서 본 지도 대신 돔을 세로로 자른 단면도로 그린다(배치는 공식 안내 기준, 크기는 대략).

export const JEWEL_VIEWBOX: [number, number, number, number] = [0, 0, 600, 600];

const DOME = 'M30,560 C30,330 120,130 300,96 C480,130 570,330 570,560 Z';

export const JEWEL_BASE = (
  <>
    <defs>
      <linearGradient id="jw-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#DCEFF8" />
        <stop offset="1" stopColor="#F4EFE6" />
      </linearGradient>
      <linearGradient id="jw-glass" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#E9F6FB" />
        <stop offset="1" stopColor="#D8EDD0" />
      </linearGradient>
      <linearGradient id="jw-fall" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#7FC2E4" />
        <stop offset="0.5" stopColor="#D9F1FB" />
        <stop offset="1" stopColor="#7FC2E4" />
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="600" height="600" fill="url(#jw-sky)" />
    <rect x="0" y="560" width="600" height="40" fill="#D9CFBF" />
    <path d={DOME} fill="url(#jw-glass)" stroke="#9FB7C4" strokeWidth="3" />
    {/* 유리 격자 */}
    <g fill="none" stroke="#B9CCD6" strokeWidth="1" opacity="0.8">
      <path d="M80,560 C80,350 160,170 300,120" /><path d="M520,560 C520,350 440,170 300,120" />
      <path d="M150,560 C150,380 210,200 300,150" /><path d="M450,560 C450,380 390,200 300,150" />
      <path d="M48,430 C200,400 400,400 552,430" /><path d="M75,320 C200,290 400,290 525,320" />
      <path d="M140,210 C230,185 370,185 460,210" />
    </g>
    {/* 층 바닥 */}
    <g stroke="#C9BFAE" strokeWidth="3">
      <line x1="60" y1="215" x2="540" y2="215" />
      <line x1="40" y1="290" x2="255" y2="290" /><line x1="345" y1="290" x2="560" y2="290" />
      <line x1="34" y1="360" x2="245" y2="360" /><line x1="355" y1="360" x2="566" y2="360" />
      <line x1="31" y1="430" x2="235" y2="430" /><line x1="365" y1="430" x2="569" y2="430" />
      <line x1="30" y1="500" x2="225" y2="500" /><line x1="375" y1="500" x2="570" y2="500" />
    </g>
    {/* 폭포(레인 보텍스) 물줄기 */}
    <path d="M276,104 L324,104 L318,540 L282,540 Z" fill="url(#jw-fall)" opacity="0.9" />
    <ellipse cx="300" cy="548" rx="70" ry="12" fill="#8CC8E4" />
  </>
);

export const JEWEL_DECOR = (
  <g fontSize="15" fontWeight="800" fill="#8A7F70" fontFamily="sans-serif">
    <text x="44" y="208">L5</text>
    <text x="44" y="283">L4</text>
    <text x="40" y="353">L3</text>
    <text x="38" y="423">L2</text>
    <text x="38" y="493">L1</text>
  </g>
);

const p = (d: string): ZoneShape => ({ kind: 'path', d });

export const JEWEL_SHAPES: Record<string, { shape: ZoneShape; label: { x: number; y: number } }> = {
  rainVortex: { shape: p('M272,104 L328,104 L322,546 L278,546 Z'), label: { x: 300, y: 470 } },
  forestValley: {
    shape: p('M36,500 L210,500 L230,430 L240,360 L250,290 L180,290 L170,360 L120,430 L36,430 Z M564,500 L390,500 L370,430 L360,360 L350,290 L420,290 L430,360 L480,430 L564,430 Z'),
    label: { x: 150, y: 455 },
  },
  canopyPark: { shape: p('M70,215 L262,215 L262,180 L95,180 Z M338,215 L530,215 L505,180 L338,180 Z'), label: { x: 180, y: 232 } },
  canopyBridge: { shape: { kind: 'stroke', d: 'M232,196 L368,196', width: 8 }, label: { x: 300, y: 170 } },
  hedgeMaze: { shape: p('M100,176 L170,176 L170,138 L120,138 Z'), label: { x: 128, y: 120 } },
  mirrorMaze: { shape: p('M176,176 L250,176 L250,140 L176,140 Z'), label: { x: 214, y: 154 } },
  walkingNet: { shape: p('M350,178 L420,178 L420,146 L350,146 Z'), label: { x: 386, y: 132 } },
  bouncingNet: { shape: p('M426,178 L500,178 L484,140 L426,140 Z'), label: { x: 462, y: 158 } },
  ces: { shape: p('M410,286 L540,286 L540,232 L410,232 Z'), label: { x: 475, y: 259 } },
};
