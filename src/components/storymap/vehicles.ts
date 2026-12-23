// 탈것 4종(자동차·비행기·기차·배) Canvas 2D 그림과 경로 곡선·효과.
// 모든 탈것은 34~44px 크기로 또렷하고 귀엽게 그리며, 자동차·기차·배는 왼쪽 진행 시 뒤집히지 않게 반전한다.

import type { StoryMode } from '../../api';

export interface Pt {
  x: number;
  y: number;
}

/** 이차 베지어 곡선의 제어점을 계산한다. 비행기는 위쪽으로 높게 뜨는 원호, 자동차·기차·배는 살짝 굽은 길. */
export function computeLegCurve(
  a: Pt,
  b: Pt,
  mode: StoryMode,
  legIndex: number,
): { cp: Pt; groundCp: Pt } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const mx = (a.x + b.x) * 0.5;
  const my = (a.y + b.y) * 0.5;

  if (len < 1) {
    return { cp: { x: mx, y: my }, groundCp: { x: mx, y: my } };
  }

  // 단위 법선
  let nx = -dy / len;
  let ny = dx / len;

  if (mode === 'plane') {
    // 비행기 원호는 항상 화면 위쪽(y 감소 방향)으로 솟아오르게 맞춰 입체감이 자연스럽다.
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const arcLift = Math.min(Math.max(len * 0.28, 34), 170);
    // 수직 이동에 가까우면 한쪽으로 완만히 휜다.
    const upBias = Math.abs(ny) < 0.35 ? -arcLift * 0.55 : 0;
    const cp = { x: mx + nx * arcLift, y: my + ny * arcLift + upBias };
    const groundCp = { x: mx + nx * (arcLift * 0.16), y: my + ny * (arcLift * 0.16) };
    return { cp, groundCp };
  }

  const sign = legIndex % 2 === 0 ? 1 : -1;
  const ratio = mode === 'ship' ? 0.17 : mode === 'train' ? 0.1 : 0.14;
  const bend = Math.min(len * ratio, mode === 'ship' ? 54 : 38) * sign;
  const cp = { x: mx + nx * bend, y: my + ny * bend };
  return { cp, groundCp: cp };
}

export function evalQuad(a: Pt, cp: Pt, b: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * cp.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * cp.y + t * t * b.y,
  };
}

export function evalQuadTangent(a: Pt, cp: Pt, b: Pt, t: number): number {
  const tx = 2 * (1 - t) * (cp.x - a.x) + 2 * t * (b.x - cp.x);
  const ty = 2 * (1 - t) * (cp.y - a.y) + 2 * t * (b.y - cp.y);
  return Math.atan2(ty, tx);
}

/** 0..progress 구간까지의 베지어 부분 곡선 경로를 캔버스에 그린다. */
export function strokePartialQuad(
  ctx: CanvasRenderingContext2D,
  a: Pt,
  cp: Pt,
  b: Pt,
  progress: number,
): void {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0.001) return;
  if (p >= 0.999) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cp.x, cp.y, b.x, b.y);
    ctx.stroke();
    return;
  }
  // 드 카스텔조 분할로 [0, p] 구간의 정확한 이차 베지어를 얻는다.
  const q0x = a.x + (cp.x - a.x) * p;
  const q0y = a.y + (cp.y - a.y) * p;
  const q1x = cp.x + (b.x - cp.x) * p;
  const q1y = cp.y + (b.y - cp.y) * p;
  const endX = q0x + (q1x - q0x) * p;
  const endY = q0y + (q1y - q0y) * p;

  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(q0x, q0y, endX, endY);
  ctx.stroke();
}

/** 기차 구간 선로 무늬(침목 + 레일). */
export function drawRailTrack(
  ctx: CanvasRenderingContext2D,
  a: Pt,
  cp: Pt,
  b: Pt,
  progress: number,
  dark: boolean,
): void {
  const approxLen = Math.hypot(b.x - a.x, b.y - a.y) * 1.06;
  const stepPx = 9;
  const totalSteps = Math.max(2, Math.floor((approxLen * progress) / stepPx));
  const halfTie = 4.5;

  ctx.save();
  // 침목
  ctx.strokeStyle = dark ? 'rgba(180, 196, 224, 0.6)' : 'rgba(72, 92, 130, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 1; i <= totalSteps; i++) {
    const t = (i / totalSteps) * progress;
    const pt = evalQuad(a, cp, b, t);
    const ang = evalQuadTangent(a, cp, b, t);
    const nx = -Math.sin(ang) * halfTie;
    const ny = Math.cos(ang) * halfTie;
    ctx.moveTo(pt.x - nx, pt.y - ny);
    ctx.lineTo(pt.x + nx, pt.y + ny);
  }
  ctx.stroke();

  // 레일 바탕선
  ctx.strokeStyle = dark ? 'rgba(16, 28, 36, 0.7)' : 'rgba(255, 252, 245, 0.85)';
  ctx.lineWidth = 5.4;
  ctx.lineCap = 'round';
  strokePartialQuad(ctx, a, cp, b, progress);

  ctx.strokeStyle = dark ? '#8BA8E8' : '#3E5E96';
  ctx.lineWidth = 2.5;
  strokePartialQuad(ctx, a, cp, b, progress);
  ctx.restore();
}

/** 배 뒤로 번지는 V자 물결 꼬리. */
export function drawShipWake(
  ctx: CanvasRenderingContext2D,
  a: Pt,
  cp: Pt,
  b: Pt,
  progress: number,
  phase: number,
  dark: boolean,
): void {
  if (progress < 0.02) return;
  const samples = 12;
  const tailSpan = Math.min(progress, 0.24);
  ctx.save();
  ctx.lineCap = 'round';

  for (const side of [-1, 1]) {
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const f = i / samples; // 0 = 배 꼬리, 1 = 물결 끝
      const t = Math.max(0, progress - f * tailSpan);
      const pt = evalQuad(a, cp, b, t);
      const ang = evalQuadTangent(a, cp, b, t);
      const spread = 3 + f * 11 + Math.sin(phase * 6 + f * 8) * 1.2;
      const wx = pt.x - Math.sin(ang) * spread * side;
      const wy = pt.y + Math.cos(ang) * spread * side;
      if (i === 0) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.strokeStyle = dark ? 'rgba(130, 224, 218, 0.42)' : 'rgba(255, 255, 255, 0.82)';
    ctx.lineWidth = 2.1;
    ctx.stroke();
  }

  // 물결 거품 점
  for (let i = 1; i <= 4; i++) {
    const f = i / 4.5;
    const t = Math.max(0, progress - f * tailSpan);
    const pt = evalQuad(a, cp, b, t);
    ctx.fillStyle = dark ? `rgba(145, 232, 225, ${(1 - f) * 0.45})` : `rgba(255, 255, 255, ${(1 - f) * 0.78})`;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.5 + (1 - f) * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 비행기 뒤 비행운(contrail). */
export function drawPlaneContrail(
  ctx: CanvasRenderingContext2D,
  a: Pt,
  cp: Pt,
  b: Pt,
  progress: number,
  dark: boolean,
): void {
  if (progress < 0.03) return;
  const tailSpan = Math.min(progress, 0.28);
  const steps = 10;
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < steps; i++) {
    const f0 = i / steps;
    const f1 = (i + 1) / steps;
    const t0 = progress - f0 * tailSpan;
    const t1 = progress - f1 * tailSpan;
    const p0 = evalQuad(a, cp, b, t0);
    const p1 = evalQuad(a, cp, b, t1);
    const alpha = (1 - f1) * (dark ? 0.5 : 0.75);
    ctx.strokeStyle = dark ? `rgba(186, 232, 245, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = 4.2 * (1 - f0 * 0.55);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  ctx.restore();
}

/** 왼쪽으로 진행할 때도 지붕·선실이 뒤집히지 않도록 좌우·상하 변환을 적용한다. */
function orientUpright(ctx: CanvasRenderingContext2D, angle: number): void {
  // 수직에 아주 가까울 때는 기울기를 부드럽게 줄여 찌그러짐 없이 귀엽게 보인다.
  const goingLeft = Math.cos(angle) < 0;
  if (goingLeft) {
    ctx.rotate(angle);
    ctx.scale(1, -1);
  } else {
    ctx.rotate(angle);
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** ① 자동차 (비스듬한 3/4 측면, 따뜻한 땅콩·크림 투톤 해치백). */
export function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  dark: boolean,
): void {
  const s = size / 40;
  ctx.save();
  ctx.translate(x, y);
  orientUpright(ctx, angle);
  ctx.scale(s, s);

  // 바닥 그림자
  ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(55, 38, 22, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 10.5, 17, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 차체 하단 (따뜻한 테라코타)
  roundRectPath(ctx, -16.5, -2.5, 33, 11.5, 5);
  ctx.fillStyle = dark ? '#E08350' : '#C65B2B';
  ctx.fill();
  ctx.strokeStyle = dark ? '#2A1B12' : '#5E270F';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 지붕 캐빈 (크림빛 투톤)
  ctx.beginPath();
  ctx.moveTo(-10.5, -2.5);
  ctx.quadraticCurveTo(-8.5, -11.5, -2.5, -11.5);
  ctx.lineTo(5.5, -11.5);
  ctx.quadraticCurveTo(10.5, -11.5, 12.5, -2.5);
  ctx.closePath();
  ctx.fillStyle = dark ? '#F4E6CE' : '#FFF9EC';
  ctx.fill();
  ctx.stroke();

  // 앞·옆 창문 (맑은 하늘빛)
  ctx.fillStyle = dark ? '#7CC5D8' : '#78B9CF';
  ctx.beginPath();
  ctx.moveTo(1.5, -9.5);
  ctx.lineTo(5.3, -9.5);
  ctx.quadraticCurveTo(8.5, -9.5, 9.8, -3.5);
  ctx.lineTo(1.5, -3.5);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-7.8, -3.5);
  ctx.quadraticCurveTo(-6.7, -9.5, -2.4, -9.5);
  ctx.lineTo(-0.4, -9.5);
  ctx.lineTo(-0.4, -3.5);
  ctx.closePath();
  ctx.fill();

  // 지붕 위 작은 여행 가방(귀여운 포인트)
  roundRectPath(ctx, -5.5, -14.2, 8.5, 3.1, 1.2);
  ctx.fillStyle = '#D99B38';
  ctx.fill();
  ctx.strokeStyle = dark ? '#2A1B12' : '#6A4410';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 전조등 · 후미등
  ctx.fillStyle = '#FFE79A';
  ctx.beginPath();
  ctx.ellipse(15.4, 2.2, 1.8, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#E84D43';
  ctx.beginPath();
  ctx.ellipse(-15.5, 2.5, 1.3, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // 바퀴 2개
  for (const wx of [-9.5, 9.5]) {
    ctx.fillStyle = '#2B2420';
    ctx.beginPath();
    ctx.arc(wx, 8.8, 4.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#EDE4D6';
    ctx.beginPath();
    ctx.arc(wx, 8.8, 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** ② 비행기 (위에서 본 대칭 실루엣, 고도에 따라 커지고 그림자가 아래로 떨어짐). */
export function drawPlane(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  shadowX: number,
  shadowY: number,
  angle: number,
  size: number,
  altitude: number, // 0..1 (sin(pi * t))
  dark: boolean,
): void {
  const baseScale = size / 42;
  const planeScale = baseScale * (1 + altitude * 0.36);
  const shadowScale = baseScale * (0.86 - altitude * 0.22);

  const traceSilhouette = () => {
    ctx.beginPath();
    // 기수(+X)에서 시계방향으로 동체·주익·미익을 하나의 또렷한 실루엣으로 그린다.
    ctx.moveTo(19, 0);
    ctx.quadraticCurveTo(18, 3.2, 11, 3.6);
    ctx.lineTo(4.5, 3.6);
    ctx.lineTo(-3.8, 17.8);
    ctx.lineTo(-7.6, 17.8);
    ctx.lineTo(-3.2, 3.5);
    ctx.lineTo(-11.5, 3.0);
    ctx.lineTo(-15.8, 9.0);
    ctx.lineTo(-18.4, 9.0);
    ctx.lineTo(-15.6, 1.8);
    ctx.lineTo(-18.5, 0);
    ctx.lineTo(-15.6, -1.8);
    ctx.lineTo(-18.4, -9.0);
    ctx.lineTo(-15.8, -9.0);
    ctx.lineTo(-11.5, -3.0);
    ctx.lineTo(-3.2, -3.5);
    ctx.lineTo(-7.6, -17.8);
    ctx.lineTo(-3.8, -17.8);
    ctx.lineTo(4.5, -3.6);
    ctx.lineTo(11, -3.6);
    ctx.quadraticCurveTo(18, -3.2, 19, 0);
    ctx.closePath();
  };

  // 1) 땅/바다에 떨어지는 그림자
  ctx.save();
  ctx.translate(shadowX, shadowY + 8 + altitude * 14);
  ctx.rotate(angle);
  ctx.scale(shadowScale, shadowScale);
  traceSilhouette();
  ctx.fillStyle = dark
    ? `rgba(0, 0, 0, ${0.34 - altitude * 0.14})`
    : `rgba(34, 62, 74, ${0.24 - altitude * 0.1})`;
  ctx.fill();
  ctx.restore();

  // 2) 본체
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(planeScale, planeScale);

  // 외곽선 + 흰 동체
  traceSilhouette();
  ctx.fillStyle = dark ? '#F5F7FA' : '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = dark ? '#1D3542' : '#2C5163';
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 날개 끝 & 꼬리 포인트(따뜻한 테라코타)
  ctx.fillStyle = dark ? '#E38A58' : '#C45B2A';
  ctx.beginPath();
  ctx.moveTo(-12.5, 0);
  ctx.lineTo(-17.8, 0);
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = dark ? '#E38A58' : '#C45B2A';
  ctx.lineCap = 'round';
  ctx.stroke();

  // 날개 위 작은 엔진 2개
  ctx.fillStyle = dark ? '#9EB6C4' : '#7B98A8';
  roundRectPath(ctx, -1.2, 6.2, 5.2, 2.6, 1.2);
  ctx.fill();
  roundRectPath(ctx, -1.2, -8.8, 5.2, 2.6, 1.2);
  ctx.fill();

  // 조종석 창문
  ctx.fillStyle = '#336C85';
  ctx.beginPath();
  ctx.moveTo(15.2, 0);
  ctx.quadraticCurveTo(13.8, 2.1, 11.2, 2.1);
  ctx.lineTo(12.2, 0);
  ctx.lineTo(11.2, -2.1);
  ctx.quadraticCurveTo(13.8, -2.1, 15.2, 0);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/** ③ 기차 (곡선을 따라 휘어지는 3량 편성). */
export function drawTrain(
  ctx: CanvasRenderingContext2D,
  a: Pt,
  cp: Pt,
  b: Pt,
  progress: number,
  size: number,
  dark: boolean,
): void {
  const approxLen = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * 1.05);
  const s = size / 40;
  const carSpacingPx = 19 * s;
  const dtPerCar = Math.min(0.14, carSpacingPx / approxLen);
  // 경로가 짧으면 2량, 충분하면 3량
  const numCars = approxLen > 52 ? 3 : 2;

  // 뒤 칸부터 그려 앞 기관차가 자연스럽게 위에 오게 한다.
  for (let i = numCars - 1; i >= 0; i--) {
    const t = Math.max(0, progress - i * dtPerCar);
    const pt = evalQuad(a, cp, b, t);
    const ang = evalQuadTangent(a, cp, b, t);
    const isLead = i === 0;

    ctx.save();
    ctx.translate(pt.x, pt.y);
    orientUpright(ctx, ang);
    ctx.scale(s, s);

    // 그림자
    ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.4)' : 'rgba(38, 45, 65, 0.22)';
    ctx.beginPath();
    ctx.ellipse(0, 8.2, 10.5, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 차체
    if (isLead) {
      ctx.beginPath();
      ctx.moveTo(-9.5, -7);
      ctx.lineTo(5.5, -7);
      ctx.quadraticCurveTo(12, -7, 13, 1.5);
      ctx.lineTo(13, 5.5);
      ctx.quadraticCurveTo(13, 7, 11, 7);
      ctx.lineTo(-9.5, 7);
      ctx.closePath();
    } else {
      roundRectPath(ctx, -9.5, -6.8, 19, 13.8, 3);
    }
    ctx.fillStyle = dark ? '#EDF2FA' : '#FFFDF8';
    ctx.fill();
    ctx.strokeStyle = dark ? '#20304A' : '#2D4670';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 허리 띠 (남색·골드)
    ctx.fillStyle = dark ? '#799EE8' : '#3B5F9E';
    ctx.fillRect(-8.8, 1.2, isLead ? 19.5 : 17.6, 3.2);

    // 창문들
    ctx.fillStyle = dark ? '#FFE296' : '#6FAED0';
    if (isLead) {
      // 기관실 앞창
      ctx.beginPath();
      ctx.moveTo(4.2, -4.8);
      ctx.quadraticCurveTo(9.2, -4.8, 10.4, -0.3);
      ctx.lineTo(4.2, -0.3);
      ctx.closePath();
      ctx.fill();
      roundRectPath(ctx, -6.5, -4.6, 4.2, 4.1, 1);
      ctx.fill();
      roundRectPath(ctx, -1.1, -4.6, 4.2, 4.1, 1);
      ctx.fill();
    } else {
      for (const wx of [-6.8, -1.6, 3.6]) {
        roundRectPath(ctx, wx, -4.6, 3.8, 4.1, 1);
        ctx.fill();
      }
    }

    // 기관차 전조등
    if (isLead) {
      ctx.fillStyle = '#FFE999';
      ctx.beginPath();
      ctx.arc(11.4, 4.2, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

/** ④ 배 (네이비·화이트 선체 + 굴뚝 연기 + 물결). */
export function drawShip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  phase: number,
  dark: boolean,
): void {
  const s = size / 40;
  const bob = Math.sin(phase * 5) * 1.1;

  ctx.save();
  ctx.translate(x, y + bob);
  orientUpright(ctx, angle);
  ctx.scale(s, s);

  // 물 위 그림자
  ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(20, 82, 98, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 9.5, 17, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // 굴뚝 + 작은 흰 연기
  roundRectPath(ctx, -4.5, -14.8, 5.2, 6.2, 1.2);
  ctx.fillStyle = dark ? '#E38452' : '#C65B2B';
  ctx.fill();
  ctx.strokeStyle = dark ? '#182A33' : '#4E2A14';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const puff = (phase * 1.4) % 1;
  ctx.fillStyle = dark
    ? `rgba(220, 238, 245, ${(1 - puff) * 0.55})`
    : `rgba(255, 255, 255, ${(1 - puff) * 0.8})`;
  ctx.beginPath();
  ctx.arc(-5 - puff * 6, -17.5 - puff * 4, 2.2 + puff * 2, 0, Math.PI * 2);
  ctx.fill();

  // 상부 선실 (하얀 2단 갑판)
  roundRectPath(ctx, -10.5, -9.2, 19.5, 9.5, 3);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = dark ? '#1A3442' : '#1E4E62';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 둥근 선창(포트홀)
  ctx.fillStyle = dark ? '#63C2D6' : '#3C8BA6';
  for (const px of [-6.5, -1.5, 3.5]) {
    ctx.beginPath();
    ctx.arc(px, -4.6, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // 선체 (청록·네이비)
  ctx.beginPath();
  ctx.moveTo(-16.5, -0.5);
  ctx.lineTo(17.8, -0.5);
  ctx.quadraticCurveTo(15.2, 7.8, 10, 8.2);
  ctx.lineTo(-12.2, 8.2);
  ctx.quadraticCurveTo(-15.8, 7.6, -16.5, -0.5);
  ctx.closePath();
  ctx.fillStyle = dark ? '#267E91' : '#1C5B73';
  ctx.fill();
  ctx.stroke();

  // 흘수선 빨간·주황 띠
  ctx.strokeStyle = dark ? '#F09A6A' : '#DC6E3C';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-13.8, 5.4);
  ctx.lineTo(13.2, 5.4);
  ctx.stroke();

  ctx.restore();
}
