// 지도 이름표가 서로 겹치거나 지도 밖으로 나가면 화면에서 재서 살짝 비킨다(위아래 우선, 가장자리는 안쪽으로).
// 요소에 --dx·--dy(px, 확대 1배 기준)를 넣고, CSS가 translate에 더한다.
export function declutter(container: HTMLElement, selector: string, maxShift = 70, pad = 3) {
  const els = [...container.querySelectorAll<HTMLElement>(selector)];
  for (const el of els) { el.style.setProperty('--dx', '0px'); el.style.setProperty('--dy', '0px'); }
  const box = container.getBoundingClientRect();
  const items = els.map(el => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top);
  const placed: { l: number; t: number; r: number; b: number }[] = [];
  const hits = (l: number, t: number, r: number, b: number) =>
    placed.some(p => l < p.r + pad && r > p.l - pad && t < p.b + pad && b > p.t - pad);
  for (const { el, r } of items) {
    let dx = 0;
    if (r.left < box.left + 4) dx = box.left + 4 - r.left;
    else if (r.right > box.right - 4) dx = box.right - 4 - r.right;
    const l = r.left + dx, w = r.width, h = r.height;
    let dy = 0;
    const step = 3;
    for (let k = 0; k <= maxShift / step; k++) {
      const found = [k * step, -k * step].find(d => {
        const t = r.top + d;
        return t >= box.top + 2 && t + h <= box.bottom - 2 && !hits(l, t, l + w, t + h);
      });
      if (found !== undefined) { dy = found; break; }
    }
    placed.push({ l, t: r.top + dy, r: l + w, b: r.top + dy + h });
    el.style.setProperty('--dx', `${dx}px`);
    el.style.setProperty('--dy', `${dy}px`);
  }
}
