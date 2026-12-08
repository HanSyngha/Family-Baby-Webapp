import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/**
 * 두 손가락 확대 · 두 번 톡 확대 · (PC) 트랙패드 핀치/Ctrl+휠.
 *
 * 안드로이드 앱(Capacitor WebView)은 화면 확대가 꺼져 있어(zoomEnabled 기본 false) 브라우저 핀치가
 * 동작하지 않는다. 그래서 보기 화면 안에서 직접 확대한다: 손가락이 움직이는 동안은 transform으로
 * 부드럽게, 손을 떼면 실제 크기(zoom)를 바꿔 다시 그리고 손가락 사이 지점이 제자리에 오게 스크롤한다.
 * scroller는 position이 있는(relative/absolute) 스크롤 상자, content는 그 안에서 커지는 요소.
 */
export const ZOOM_MAX = 5;
const DOUBLE_TAP_ZOOM = 2.5;

export function usePinchZoom(
  scrollerRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  zoom: number,
  setZoom: (z: number) => void,
) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const setZoomRef = useRef(setZoom);
  setZoomRef.current = setZoom;
  const anchorRef = useRef<{ cx: number; cy: number; vx: number; vy: number; ratio: number } | null>(null);

  // 확대가 끝나 다시 그린 뒤: 손가락(또는 톡한 곳) 아래 있던 지점을 같은 화면 위치로
  useLayoutEffect(() => {
    const a = anchorRef.current;
    const sc = scrollerRef.current;
    const ct = contentRef.current;
    if (!a || !sc || !ct) return;
    anchorRef.current = null;
    sc.scrollLeft = ct.offsetLeft + a.cx * a.ratio - a.vx;
    sc.scrollTop = ct.offsetTop + a.cy * a.ratio - a.vy;
  }, [zoom, scrollerRef, contentRef]);

  useEffect(() => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const clamp = (z: number) => Math.min(ZOOM_MAX, Math.max(1, z));

    /** 화면 좌표(vx, vy: scroller 기준)를 content 좌표로 */
    const toContent = (vx: number, vy: number) => {
      const ct = contentRef.current!;
      return { cx: sc.scrollLeft + vx - ct.offsetLeft, cy: sc.scrollTop + vy - ct.offsetTop };
    };
    const zoomTo = (target: number, clientX: number, clientY: number) => {
      const ct = contentRef.current;
      if (!ct) return;
      const z0 = zoomRef.current;
      const z = clamp(target);
      if (Math.abs(z - z0) < 0.01) return;
      const r = sc.getBoundingClientRect();
      const vx = clientX - r.left;
      const vy = clientY - r.top;
      const { cx, cy } = toContent(vx, vy);
      anchorRef.current = { cx, cy, vx, vy, ratio: z / z0 };
      setZoomRef.current(z);
    };

    let pinch: { d0: number; z0: number; vx: number; vy: number; cx: number; cy: number; s: number } | null = null;
    let tapStart: { x: number; y: number } | null = null;
    let lastTap = { t: 0, x: 0, y: 0 };
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const resetTransform = () => {
      const ct = contentRef.current;
      if (!ct) return;
      ct.style.transform = '';
      ct.style.transformOrigin = '';
    };

    const onStart = (e: TouchEvent) => {
      const ct = contentRef.current;
      if (!ct) return;
      if (e.touches.length === 2) {
        tapStart = null;
        const r = sc.getBoundingClientRect();
        const vx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left;
        const vy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
        const { cx, cy } = toContent(vx, vy);
        pinch = { d0: Math.max(1, dist(e.touches)), z0: zoomRef.current, vx, vy, cx, cy, s: 1 };
        ct.style.transformOrigin = `${cx}px ${cy}px`;
      } else if (e.touches.length === 1) {
        tapStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else {
        tapStart = null;
      }
    };
    const onMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        // 최소 아래로는 살짝만(놓으면 1로 돌아간다)
        const z = Math.min(ZOOM_MAX, Math.max(0.8, (pinch.z0 * dist(e.touches)) / pinch.d0));
        pinch.s = z / pinch.z0;
        const ct = contentRef.current;
        if (ct) ct.style.transform = `scale(${pinch.s})`;
        return;
      }
      if (tapStart && e.touches.length === 1) {
        const t = e.touches[0];
        if (Math.hypot(t.clientX - tapStart.x, t.clientY - tapStart.y) > 12) tapStart = null;
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (pinch) {
        if (e.touches.length >= 2) return;
        const p = pinch;
        pinch = null;
        tapStart = null;
        lastTap.t = 0;
        resetTransform();
        const z = clamp(p.z0 * p.s);
        if (Math.abs(z - p.z0) >= 0.01) {
          anchorRef.current = { cx: p.cx, cy: p.cy, vx: p.vx, vy: p.vy, ratio: z / p.z0 };
          setZoomRef.current(z);
        }
        return;
      }
      if (!tapStart || e.touches.length !== 0 || e.changedTouches.length !== 1) {
        tapStart = null;
        return;
      }
      const t = e.changedTouches[0];
      const now = Date.now();
      if (now - lastTap.t < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 36) {
        e.preventDefault(); // 뒤따르는 click·dblclick 막기
        lastTap.t = 0;
        zoomTo(zoomRef.current > 1.05 ? 1 : DOUBLE_TAP_ZOOM, t.clientX, t.clientY);
      } else {
        lastTap = { t: now, x: t.clientX, y: t.clientY };
      }
      tapStart = null;
    };
    const onCancel = () => {
      pinch = null;
      tapStart = null;
      resetTransform();
    };
    const onDblClick = (e: MouseEvent) => {
      zoomTo(zoomRef.current > 1.05 ? 1 : DOUBLE_TAP_ZOOM, e.clientX, e.clientY);
    };
    // PC 트랙패드 핀치는 ctrlKey가 붙은 wheel로 온다
    let wheelTimer = 0;
    let wheelTarget = 0;
    let wheelPoint = { x: 0, y: 0 };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (!wheelTarget) wheelTarget = zoomRef.current;
      wheelTarget = Math.min(ZOOM_MAX, Math.max(1, wheelTarget * Math.exp(-e.deltaY * 0.01)));
      wheelPoint = { x: e.clientX, y: e.clientY };
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        const target = wheelTarget;
        wheelTarget = 0;
        zoomTo(target, wheelPoint.x, wheelPoint.y);
      }, 90);
    };

    sc.addEventListener('touchstart', onStart, { passive: true });
    sc.addEventListener('touchmove', onMove, { passive: false });
    sc.addEventListener('touchend', onEnd, { passive: false });
    sc.addEventListener('touchcancel', onCancel);
    sc.addEventListener('dblclick', onDblClick);
    sc.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.clearTimeout(wheelTimer);
      sc.removeEventListener('touchstart', onStart);
      sc.removeEventListener('touchmove', onMove);
      sc.removeEventListener('touchend', onEnd);
      sc.removeEventListener('touchcancel', onCancel);
      sc.removeEventListener('dblclick', onDblClick);
      sc.removeEventListener('wheel', onWheel);
    };
  }, [scrollerRef, contentRef]);
}

/** scroller 상자 크기(회전·창 크기 변경 반영) */
export function useBoxSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize(prev => (prev.w === el.clientWidth && prev.h === el.clientHeight ? prev : { w: el.clientWidth, h: el.clientHeight }));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** 사진 한 장: 화면에 맞춰 보이고, 두 손가락·두 번 톡으로 확대 */
export function ZoomImage({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const box = useBoxSize(scrollerRef);
  usePinchZoom(scrollerRef, imgRef, zoom, setZoom);

  const fit = natural && box.w && box.h ? Math.min(box.w / natural.w, box.h / natural.h) : 0;
  const style = natural && fit
    ? { width: `${natural.w * fit * zoom}px`, height: `${natural.h * fit * zoom}px` }
    : { maxWidth: '100%', maxHeight: '100%' };

  return (
    <div ref={scrollerRef} className="dc-zoomScroller dc-imageScroller" data-no-tab-swipe>
      <div className="dc-imageStage">
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          className="dc-zoomImg"
          style={style}
          draggable={false}
          onLoad={e => setNatural({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 })}
          onError={onError}
        />
      </div>
    </div>
  );
}
