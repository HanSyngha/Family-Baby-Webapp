import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openPdf, type PDFDocumentProxy } from './pdf';
import { useBoxSize, usePinchZoom } from './zoom';

/**
 * PDF 쪽을 차례로 그린다(별도 청크). 보이는 쪽(앞뒤 한 화면 포함)만 캔버스로 그리고, 멀어진 쪽은
 * 캔버스를 버려 메모리를 아낀다. 폭은 화면에 맞추고(넓은 화면은 최대 960px), 확대는 zoom.tsx.
 */

const PAGE_GAP = 12;
const SIDE_PAD = 8;
const MAX_BASE_WIDTH = 960;
// 폰 WebView가 버틸 만한 캔버스 한 장 크기(픽셀 수). 더 확대하면 그 쪽은 살짝 흐려진다.
const MAX_CANVAS_PIXELS = 8_000_000;

interface Props {
  url: string;
  onFail: (message: string) => void;
}

export default function PdfView({ url, onFail }: Props) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [progress, setProgress] = useState(0);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [visible, setVisible] = useState<Set<number>>(() => new Set());
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [showIndicator, setShowIndicator] = useState(false);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const pendingScrollDelta = useRef(0);
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const box = useBoxSize(scrollerRef);
  usePinchZoom(scrollerRef, contentRef, zoom, setZoom);

  // 열기
  useEffect(() => {
    let cancelled = false;
    let opened: PDFDocumentProxy | null = null;
    openPdf(url, r => { if (!cancelled) setProgress(r); })
      .then(async d => {
        opened = d;
        if (cancelled) { void d.destroy(); return; }
        const first = (await d.getPage(1)).getViewport({ scale: 1 });
        if (cancelled) return;
        setSizes(Array.from({ length: d.numPages }, () => ({ w: first.width, h: first.height })));
        setDoc(d);
      })
      .catch(err => {
        if (cancelled) return;
        const name = (err as { name?: string }).name;
        onFailRef.current(name === 'PasswordException'
          ? '암호가 걸린 PDF예요. 내려받아서 열어 주세요.'
          : 'PDF를 열지 못했어요');
      });
    return () => {
      cancelled = true;
      if (opened) void opened.destroy();
    };
  }, [url]);

  const baseWidth = Math.max(120, Math.min(MAX_BASE_WIDTH, box.w - SIDE_PAD * 2));
  const pageWidth = Math.round(baseWidth * zoom);

  // 보이는 쪽 추적
  useEffect(() => {
    const root = scrollerRef.current;
    if (!doc || !root) return;
    const io = new IntersectionObserver(entries => {
      setVisible(prev => {
        const next = new Set(prev);
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.index);
          if (e.isIntersecting) next.add(i);
          else next.delete(i);
        }
        return next;
      });
    }, { root, rootMargin: '100% 0px' });
    for (const el of pageRefs.current) if (el) io.observe(el);
    return () => io.disconnect();
  }, [doc]);

  // 실제 쪽 크기가 첫 쪽과 다르면 바꾸고, 지금 보는 곳보다 위 쪽이면 그만큼 스크롤을 맞춘다
  const onSize = useCallback((index: number, w: number, h: number) => {
    setSizes(prev => {
      const old = prev[index];
      if (!old || (Math.abs(old.w - w) < 0.5 && Math.abs(old.h - h) < 0.5)) return prev;
      const el = pageRefs.current[index];
      const sc = scrollerRef.current;
      if (el && sc && el.offsetTop + el.offsetHeight <= sc.scrollTop) {
        pendingScrollDelta.current += el.offsetWidth * (h / w - old.h / old.w);
      }
      const next = prev.slice();
      next[index] = { w, h };
      return next;
    });
  }, []);
  useLayoutEffect(() => {
    const sc = scrollerRef.current;
    if (sc && pendingScrollDelta.current) {
      sc.scrollTop += pendingScrollDelta.current;
      pendingScrollDelta.current = 0;
    }
  }, [sizes]);

  // 지금 몇 쪽인지(화면 가운데 기준), 스크롤하는 동안만 잠깐 보인다
  useEffect(() => {
    const sc = scrollerRef.current;
    if (!sc || !doc) return;
    let raf = 0;
    let hideTimer = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const mid = sc.scrollTop + sc.clientHeight / 2;
        let page = 1;
        for (let i = 0; i < pageRefs.current.length; i++) {
          const el = pageRefs.current[i];
          if (el && el.offsetTop <= mid) page = i + 1;
          else break;
        }
        setCurrent(page);
        setShowIndicator(true);
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => setShowIndicator(false), 1200);
      });
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      sc.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
      window.clearTimeout(hideTimer);
    };
  }, [doc]);

  return (
    <div className="dc-pdf">
      <div ref={scrollerRef} className="dc-zoomScroller dc-pdfScroller" data-no-tab-swipe>
        {!doc ? (
          <div className="dc-viewerLoading dc-viewerLoadingDark">
            <span className="dc-spinner" aria-hidden="true" />
            <span>PDF 여는 중{progress > 0 && progress < 1 ? ` ${Math.round(progress * 100)}%` : '…'}</span>
          </div>
        ) : (
          <div ref={contentRef} className="dc-pdfPages" style={{ width: pageWidth, padding: `${PAGE_GAP}px 0 ${PAGE_GAP * 4}px` }}>
            {sizes.map((s, i) => (
              <div
                key={i}
                ref={el => { pageRefs.current[i] = el; }}
                data-index={i}
                className="dc-pdfPage"
                style={{ width: pageWidth, height: Math.round(pageWidth * (s.h / s.w)), marginBottom: PAGE_GAP }}
              >
                <PdfPage doc={doc} index={i} cssWidth={pageWidth} visible={visible.has(i)} onSize={onSize} />
              </div>
            ))}
          </div>
        )}
      </div>
      {doc && (
        <div className={`dc-pageIndicator ${showIndicator ? 'dc-pageIndicatorOn' : ''}`} aria-live="polite">
          {current} / {doc.numPages}
        </div>
      )}
    </div>
  );
}

function PdfPage({ doc, index, cssWidth, visible, onSize }: {
  doc: PDFDocumentProxy;
  index: number;
  cssWidth: number;
  visible: boolean;
  onSize: (index: number, w: number, h: number) => void;
}) {
  const holderRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    if (!visible) {
      // 멀어진 쪽은 캔버스를 버린다
      holder.replaceChildren();
      setState('idle');
      return;
    }
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    (async () => {
      const page = await doc.getPage(index + 1);
      if (cancelled) return;
      const vp1 = page.getViewport({ scale: 1 });
      onSize(index, vp1.width, vp1.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      let scale = (cssWidth * dpr) / vp1.width;
      const pixels = vp1.width * vp1.height * scale * scale;
      if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.className = 'dc-pdfCanvas';
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      task = page.render({ canvasContext: ctx, viewport: vp });
      await task.promise;
      if (cancelled) return;
      // 다 그린 캔버스로 바꿔 끼운다(확대 후 다시 그릴 때 빈 화면이 번쩍이지 않게)
      holder.replaceChildren(canvas);
      setState('done');
    })().catch(err => {
      if (cancelled || (err as { name?: string }).name === 'RenderingCancelledException') return;
      setState('error');
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, index, cssWidth, visible, onSize]);

  return (
    <>
      <div ref={holderRef} className="dc-pdfCanvasHolder" />
      {state !== 'done' && (
        <div className="dc-pdfPagePlaceholder" aria-hidden={state !== 'error'}>
          {state === 'error' ? `${index + 1}쪽을 그리지 못했어요` : <span className="dc-pdfPageNum">{index + 1}</span>}
        </div>
      )}
    </>
  );
}
