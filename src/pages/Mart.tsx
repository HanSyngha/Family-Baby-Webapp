import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  type MartCompareItem,
  type MartItem,
  type MartReceipt,
  type MartSummary,
} from '../api';
import styles from './Mart.module.css';

const CATEGORIES = [
  '전체',
  '채소·과일',
  '정육·수산',
  '유제품·계란',
  '면·곡물',
  '간식·음료',
  '소스·양념',
  '냉동·즉석',
  '생활용품',
  '육아용품',
  '기타',
] as const;

function fmtSgd(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return '-';
  return `S$${(cents / 100).toFixed(2)}`;
}

function statusBadge(status: MartReceipt['status']) {
  if (status === 'done') return <span className={styles.doneBadge}>분석 완료</span>;
  if (status === 'error') return <span className={styles.errBadge}>확인 필요</span>;
  return <span className={styles.pendingBadge}>분석 대기</span>;
}

export default function Mart() {
  const [tab, setTab] = useState<'compare' | 'receipts'>('compare');
  const [summary, setSummary] = useState<MartSummary | null>(null);
  const [compareItems, setCompareItems] = useState<MartCompareItem[]>([]);
  const [receipts, setReceipts] = useState<MartReceipt[]>([]);
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('전체');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ receipt: MartReceipt; items: MartItem[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomOffset, setZoomOffset] = useState({ x: 0, y: 0 });
  const fileRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{
    pinching: boolean;
    startDist: number;
    startScale: number;
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastTapAt: number;
  }>({
    pinching: false,
    startDist: 0,
    startScale: 1,
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    lastTapAt: 0,
  });

  const clampOffset = useCallback((x: number, y: number, scale: number) => {
    if (scale <= 1) return { x: 0, y: 0 };
    const rect = viewportRef.current?.getBoundingClientRect();
    const vw = rect?.width || window.innerWidth;
    const vh = rect?.height || window.innerHeight;
    const maxX = (vw * (scale - 1)) / 2 + 120;
    const maxY = (vh * (scale - 1)) / 2 + 240;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const resetZoom = useCallback(() => {
    setZoomScale(1);
    setZoomOffset({ x: 0, y: 0 });
  }, []);

  const openZoom = useCallback(() => {
    resetZoom();
    setZoomOpen(true);
  }, [resetZoom]);

  const closeZoom = useCallback(() => {
    setZoomOpen(false);
    resetZoom();
  }, [resetZoom]);

  const closeDetail = useCallback(() => {
    setZoomOpen(false);
    resetZoom();
    setDetail(null);
  }, [resetZoom]);

  const applyScale = useCallback((nextRaw: number) => {
    const next = Math.max(1, Math.min(5, Number(nextRaw.toFixed(2))));
    setZoomScale(next);
    setZoomOffset(prev => (next <= 1 ? { x: 0, y: 0 } : clampOffset(prev.x, prev.y, next)));
  }, [clampOffset]);

  const stepZoom = useCallback((delta: number) => {
    setZoomScale(prev => {
      const next = Math.max(1, Math.min(5, Number((prev + delta).toFixed(2))));
      setZoomOffset(off => (next <= 1 ? { x: 0, y: 0 } : clampOffset(off.x, off.y, next)));
      return next;
    });
  }, [clampOffset]);

  useEffect(() => {
    if (!detail && !zoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (zoomOpen) closeZoom();
      else if (detail) closeDetail();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detail, zoomOpen, closeZoom, closeDetail]);

  const touchDist = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (e.touches.length === 2) {
      g.pinching = true;
      g.dragging = false;
      g.startDist = touchDist(e.touches[0], e.touches[1]);
      g.startScale = zoomScale;
      return;
    }
    if (e.touches.length === 1) {
      g.pinching = false;
      g.dragging = true;
      g.moved = false;
      g.startX = e.touches[0].clientX;
      g.startY = e.touches[0].clientY;
      g.origX = zoomOffset.x;
      g.origY = zoomOffset.y;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.pinching && e.touches.length === 2 && g.startDist > 0) {
      const ratio = touchDist(e.touches[0], e.touches[1]) / g.startDist;
      applyScale(g.startScale * ratio);
      return;
    }
    if (g.dragging && e.touches.length === 1) {
      const dx = e.touches[0].clientX - g.startX;
      const dy = e.touches[0].clientY - g.startY;
      if (Math.hypot(dx, dy) > 8) g.moved = true;
      if (zoomScale > 1) {
        setZoomOffset(clampOffset(g.origX + dx, g.origY + dy, zoomScale));
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.pinching && e.touches.length < 2) {
      g.pinching = false;
      if (e.touches.length === 1) {
        g.dragging = true;
        g.moved = true;
        g.startX = e.touches[0].clientX;
        g.startY = e.touches[0].clientY;
        g.origX = zoomOffset.x;
        g.origY = zoomOffset.y;
      }
      return;
    }
    if (g.dragging && e.touches.length === 0) {
      const wasTap = !g.moved;
      g.dragging = false;
      if (wasTap) {
        const now = Date.now();
        if (now - g.lastTapAt < 300) {
          g.lastTapAt = 0;
          if (zoomScale > 1) resetZoom();
          else {
            setZoomScale(2.5);
            setZoomOffset({ x: 0, y: 0 });
          }
        } else {
          g.lastTapAt = now;
        }
      }
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const g = gestureRef.current;
    g.dragging = true;
    g.moved = false;
    g.startX = e.clientX;
    g.startY = e.clientY;
    g.origX = zoomOffset.x;
    g.origY = zoomOffset.y;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.dragging || zoomScale <= 1) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 4) g.moved = true;
    setZoomOffset(clampOffset(g.origX + dx, g.origY + dy, zoomScale));
  };

  const handleMouseUp = () => {
    gestureRef.current.dragging = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    stepZoom(e.deltaY < 0 ? 0.25 : -0.25);
  };

  const loadAll = useCallback(async (opts?: { q?: string; cat?: string; rf?: 'all' | 'pending' | 'done' }) => {
    const q = opts?.q ?? query;
    const cat = opts?.cat ?? category;
    const rf = opts?.rf ?? receiptFilter;
    setError(null);
    try {
      const [sum, cmp, rec] = await Promise.all([
        api.getMartSummary(),
        api.getMartCompare({ q: q.trim() || undefined, category: cat !== '전체' ? cat : undefined }),
        api.getMartReceipts(rf === 'all' ? undefined : rf),
      ]);
      setSummary(sum);
      setCompareItems(cmp.items);
      setReceipts(rec.receipts);
    } catch {
      setError('마트 분석 자료를 불러오지 못했어요.');
    } finally {
      setLoading(false);
    }
  }, [query, category, receiptFilter]);

  useEffect(() => {
    const t = setTimeout(() => { void loadAll(); }, 180);
    return () => clearTimeout(t);
  }, [loadAll]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setNotice(null);
    let ok = 0;
    let fail = 0;
    try {
      for (const file of Array.from(files)) {
        try {
          await api.uploadMartReceipt(file);
          ok++;
        } catch {
          fail++;
        }
      }
      setNotice(
        fail > 0
          ? `영수증 ${ok}장 올렸어요 (${fail}장 실패). 분석이 끝나면 자동으로 반영됩니다.`
          : `영수증 ${ok}장 올렸어요. 잠시 뒤 자동 분석되거나 요청하시면 바로 정리해 드립니다.`,
      );
      setTab('receipts');
      await loadAll({ rf: 'all' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      const data = await api.getMartReceipt(id);
      setDetail(data);
    } catch {
      setNotice('영수증 상세를 불러오지 못했어요.');
    } finally {
      setDetailLoading(false);
    }
  };

  const deleteReceipt = async (id: number) => {
    if (!window.confirm('이 영수증과 추출된 품목 기록을 모두 지울까요?')) return;
    try {
      await api.deleteMartReceipt(id);
      setDetail(null);
      setZoomOpen(false);
      resetZoom();
      await loadAll();
    } catch {
      setNotice('삭제하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>마트 분석</h1>
          <p className={styles.subtitle}>영수증별 마트 물가 비교 · 승하·하람 공용</p>
        </div>
        <button
          type="button"
          className={styles.uploadBtn}
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? '올리는 중…' : '영수증 올리기'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className={styles.hiddenInput}
          onChange={e => void handleUpload(e.target.files)}
        />
      </header>

      {notice && <div className={styles.notice}>{notice}</div>}

      <section className={styles.statsRow} aria-label="요약">
        <div className={styles.statCard}>
          <span className={styles.statLabel}>분석 대기</span>
          <span className={`${styles.statValue} ${(summary?.pendingCount ?? 0) > 0 ? styles.statValuePending : ''}`}>
            {summary?.pendingCount ?? 0}장
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>기록 품목</span>
          <span className={styles.statValue}>{summary?.itemCount ?? 0}개</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>비교 마트</span>
          <span className={styles.statValue}>{summary?.storeCount ?? 0}곳</span>
        </div>
      </section>

      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'compare'}
          className={`${styles.tabBtn} ${tab === 'compare' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('compare')}
        >
          품목 비교
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'receipts'}
          className={`${styles.tabBtn} ${tab === 'receipts' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('receipts')}
        >
          영수증 ({summary?.receiptCount ?? 0})
        </button>
      </div>

      {error ? (
        <div className={styles.errorBox}>
          <div>{error}</div>
          <button type="button" className={styles.retryBtn} onClick={() => { setLoading(true); void loadAll(); }}>
            다시 시도
          </button>
        </div>
      ) : loading ? (
        <div className={styles.empty}>불러오는 중…</div>
      ) : tab === 'compare' ? (
        <>
          <div className={styles.searchBar}>
            <input
              type="search"
              className={styles.searchInput}
              placeholder="양배추, 라면 등 품목 검색"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
          <div className={styles.chips}>
            {CATEGORIES.map(c => (
              <button
                key={c}
                type="button"
                className={`${styles.chip} ${category === c ? styles.chipActive : ''}`}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>

          {compareItems.length === 0 ? (
            <div className={styles.empty}>
              {query.trim() || category !== '전체'
                ? '조건에 맞는 품목이 아직 없어요.'
                : '아직 분석된 영수증 품목이 없어요.\n위쪽 [영수증 올리기]로 마트 영수증을 올려 주세요.'}
            </div>
          ) : (
            <div className={styles.list}>
              {compareItems.map(item => {
                const key = item.itemName.toLowerCase();
                const open = expandedKey === key;
                return (
                  <article key={key} className={styles.card}>
                    <button
                      type="button"
                      className={styles.cardHeader}
                      onClick={() => setExpandedKey(open ? null : key)}
                      aria-expanded={open}
                    >
                      <div className={styles.cardMain}>
                        <div className={styles.itemName}>{item.itemName}</div>
                        <div className={styles.metaRow}>
                          <span className={styles.bestBadge}>
                            최저 {item.minUnitStore && item.unitLabel ? item.minUnitStore : item.minStore}
                          </span>
                          <span>{item.category}</span>
                          <span>{item.count}회 기록</span>
                        </div>
                      </div>
                      <div className={styles.priceCol}>
                        <div className={styles.priceMain}>{fmtSgd(item.minPriceCents)}</div>
                        <div className={styles.priceSub}>
                          {item.minUnitPriceCents != null && item.unitLabel
                            ? `${item.unitLabel}당 ${fmtSgd(item.minUnitPriceCents)}`
                            : `최근 ${fmtSgd(item.latestPriceCents)}`}
                        </div>
                      </div>
                    </button>
                    {open && (
                      <div className={styles.storeTable}>
                        {item.stores.map(st => (
                          <div key={`${st.storeName}|${st.branch || ''}`} className={styles.storeRow}>
                            <div>
                              <div className={styles.storeName}>
                                {st.displayName || (st.branch ? `${st.storeName} (${st.branch})` : st.storeName)}
                              </div>
                              <div className={styles.storeDate}>최근 {st.latestDate} · {st.count}회</div>
                            </div>
                            <div className={styles.storePrices}>
                              <div><strong>{fmtSgd(st.latestPriceCents)}</strong> <span className={styles.storeDate}>(최저 {fmtSgd(st.minPriceCents)})</span></div>
                              {st.minUnitPriceCents != null && st.unitLabel && (
                                <div className={styles.storeDate}>{st.unitLabel}당 최저 {fmtSgd(st.minUnitPriceCents)}</div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          <div className={styles.chips}>
            {([['all', '전체'], ['pending', '분석 대기'], ['done', '분석 완료']] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                className={`${styles.chip} ${receiptFilter === v ? styles.chipActive : ''}`}
                onClick={() => setReceiptFilter(v)}
              >
                {label}
              </button>
            ))}
          </div>

          {receipts.length === 0 ? (
            <div className={styles.empty}>
              아직 올라온 영수증이 없어요.<br />
              영수증 사진을 찍어 올리면 여기에 쌓입니다.
            </div>
          ) : (
            <div className={styles.list}>
              {receipts.map(r => (
                <article key={r.id} className={styles.card}>
                  <button
                    type="button"
                    className={styles.cardHeader}
                    onClick={() => void openDetail(r.id)}
                  >
                    <div className={styles.cardMain}>
                      <div className={styles.itemName}>
                        {r.storeName
                          ? (r.branch ? `${r.storeName} · ${r.branch}` : r.storeName)
                          : `영수증 #${r.id}`}
                      </div>
                      <div className={styles.metaRow}>
                        {statusBadge(r.status)}
                        <span>{r.purchasedAt || r.createdAt.slice(0, 10)}</span>
                        {r.paymentMethod && <span>{r.paymentMethod}</span>}
                        {r.status === 'done' && <span>{r.itemCount}개 품목</span>}
                      </div>
                    </div>
                    <div className={styles.priceCol}>
                      <div className={styles.priceMain}>{r.totalCents != null ? fmtSgd(r.totalCents) : '-'}</div>
                      <div className={styles.priceSub}>보기</div>
                    </div>
                  </button>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {(detail || detailLoading) && (
        <div className={styles.backdrop} onClick={closeDetail}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-label="영수증 상세" onClick={e => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 className={styles.modalTitle}>
                {detail
                  ? (detail.receipt.storeName
                    ? (detail.receipt.branch ? `${detail.receipt.storeName} · ${detail.receipt.branch}` : detail.receipt.storeName)
                    : `영수증 #${detail.receipt.id}`)
                  : '불러오는 중…'}
              </h2>
              <button type="button" className={styles.closeBtn} aria-label="닫기" onClick={closeDetail}>×</button>
            </div>
            {detail && (
              <div className={styles.modalBody}>
                <div className={styles.metaRow}>
                  {statusBadge(detail.receipt.status)}
                  <span>{detail.receipt.purchasedAt || detail.receipt.createdAt.slice(0, 10)}</span>
                  {detail.receipt.totalCents != null && <strong>합계 {fmtSgd(detail.receipt.totalCents)}</strong>}
                </div>
                {(detail.receipt.branch || detail.receipt.address) && (
                  <div className={styles.storeDate}>
                    📍 {[detail.receipt.branch, detail.receipt.address].filter(Boolean).join(' · ')}
                  </div>
                )}
                {detail.receipt.paymentMethod && (
                  <div className={styles.storeDate}>💳 {detail.receipt.paymentMethod}</div>
                )}
                {detail.receipt.memo && (
                  <div className={styles.storeDate}>{detail.receipt.memo}</div>
                )}
                <button
                  type="button"
                  className={styles.receiptImgWrap}
                  onClick={openZoom}
                  aria-label="영수증 사진 크게 보기"
                >
                  <img
                    src={api.martReceiptImageUrl(detail.receipt.id)}
                    alt="영수증 사진"
                    className={styles.receiptImg}
                  />
                  <span className={styles.receiptZoomHint}>🔍 눌러서 확대</span>
                </button>
                {detail.receipt.errorMessage && (
                  <div className={styles.notice}>{detail.receipt.errorMessage}</div>
                )}
                {detail.items.length > 0 && (
                  <div>
                    {detail.items.map(it => (
                      <div key={it.id} className={styles.detailItem}>
                        <div>
                          <div><strong>{it.itemName}</strong></div>
                          <div className={styles.storeDate}>
                            {it.rawName && it.rawName !== it.itemName ? `${it.rawName} · ` : ''}
                            {it.category}
                            {it.unitPriceCents != null && it.unitLabel ? ` · ${it.unitLabel}당 ${fmtSgd(it.unitPriceCents)}` : ''}
                          </div>
                        </div>
                        <div className={styles.priceCol}>
                          <strong>{fmtSgd(it.priceCents)}</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button type="button" className={styles.deleteBtn} onClick={() => void deleteReceipt(detail.receipt.id)}>
                  영수증 삭제
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {detail && zoomOpen && (
        <div
          className={styles.zoomOverlay}
          role="dialog"
          aria-modal="true"
          aria-label="영수증 확대 보기"
        >
          <div className={styles.zoomToolbar}>
            <div className={styles.zoomControls}>
              <button
                type="button"
                className={styles.zoomBtn}
                aria-label="축소"
                disabled={zoomScale <= 1}
                onClick={() => stepZoom(-0.5)}
              >
                −
              </button>
              <button
                type="button"
                className={styles.zoomBtn}
                aria-label="배율 초기화"
                onClick={resetZoom}
              >
                {Math.round(zoomScale * 100)}%
              </button>
              <button
                type="button"
                className={styles.zoomBtn}
                aria-label="확대"
                disabled={zoomScale >= 5}
                onClick={() => stepZoom(0.5)}
              >
                +
              </button>
            </div>
            <button
              type="button"
              className={styles.zoomBtn}
              aria-label="확대 닫기"
              onClick={closeZoom}
            >
              ×
            </button>
          </div>
          <div
            ref={viewportRef}
            className={styles.zoomViewport}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchEnd}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onWheel={handleWheel}
          >
            <img
              src={api.martReceiptImageUrl(detail.receipt.id)}
              alt="영수증 확대 사진"
              draggable={false}
              className={styles.zoomImg}
              style={{ transform: `translate3d(${zoomOffset.x}px, ${zoomOffset.y}px, 0) scale(${zoomScale})` }}
            />
          </div>
          {zoomScale === 1 && (
            <div className={styles.zoomGuide}>두 손가락 확대 · 더블탭 2.5배 · 드래그 이동</div>
          )}
        </div>
      )}
    </div>
  );
}
