import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  api,
  ApiError,
  type MediaPlaceInfo,
  type MediaPlacePresent,
  type MediaPlaceSource,
  type NearbyPlaceSuggestion,
  type PlaceSearchItem,
  type PlaceSuggestions,
  type RecentPlaceSuggestion,
} from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import { showToast } from '../ui/Toast';
import './PlaceSheet.css';

export interface PlaceSheetProps {
  open: boolean;
  mediaId: number;
  initialPlace?: MediaPlaceInfo | null;
  subtitle?: string;
  /** MediaViewer처럼 상위에서 useBackClose를 관리하면 false 전달 (기본 true) */
  manageBackClose?: boolean;
  onClose: () => void;
  onChanged: (next: MediaPlaceInfo, appliedSameDayCount: number) => void;
}

type SheetMode = 'add' | 'view' | 'rename' | 'editLocation';

// 기본 지도 중심: 추천 좌표 -> 최근 장소 -> 싱가포르
const SINGAPORE_CENTER: [number, number] = [1.3521, 103.8198];
const EMPTY_SUGGESTIONS: PlaceSuggestions = { nearby: [], recent: [] };

// 번들에 직접 포함되는 인라인 SVG 마커 아이콘 (외부 CDN·경로 깨짐 없음)
const PIN_ICON = L.divIcon({
  className: 'ps-mapPinWrap',
  html: `<svg width="32" height="42" viewBox="0 0 32 42" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <ellipse cx="16" cy="39" rx="7" ry="2.6" fill="rgba(0,0,0,0.28)"/>
    <path d="M16 2C8.82 2 3 7.82 3 15c0 9.15 11.45 22.1 12.23 22.97a1.02 1.02 0 0 0 1.54 0C17.55 37.1 29 24.15 29 15 29 7.82 23.18 2 16 2Z" fill="#A24B20" stroke="#FFFFFF" stroke-width="2.2"/>
    <circle cx="16" cy="14.5" r="4.8" fill="#FFFFFF"/>
  </svg>`,
  iconSize: [32, 42],
  iconAnchor: [16, 39],
});

function isPresentPlace(info: MediaPlaceInfo | null | undefined): info is MediaPlacePresent {
  return !!info && !info.none;
}

function sourceBadgeLabel(source: MediaPlaceSource): string {
  if (source === 'exif') return '사진 정보';
  if (source === 'borrowed') return '같은 촬영본';
  return '직접 입력';
}

function getInitialMapView(info: MediaPlaceInfo | null | undefined): {
  center: [number, number];
  zoom: number;
} {
  if (isPresentPlace(info) && info.lat != null && info.lng != null) {
    return { center: [info.lat, info.lng], zoom: 15 };
  }
  const suggestions = info?.suggestions ?? EMPTY_SUGGESTIONS;
  const firstNearby = suggestions.nearby.find(s => s.lat != null && s.lng != null);
  if (firstNearby && firstNearby.lat != null && firstNearby.lng != null) {
    return { center: [firstNearby.lat, firstNearby.lng], zoom: 14 };
  }
  const firstRecent = suggestions.recent.find(r => r.lat != null && r.lng != null);
  if (firstRecent && firstRecent.lat != null && firstRecent.lng != null) {
    return { center: [firstRecent.lat, firstRecent.lng], zoom: 14 };
  }
  return { center: SINGAPORE_CENTER, zoom: 12 };
}

function shortPlaceText(displayName: string): string {
  const commaIdx = displayName.indexOf(',');
  return commaIdx > 0 ? displayName.slice(0, commaIdx).trim() : displayName;
}

// ============================================================
// Leaflet OSM Map (지연 청크 내부에서만 로드)
// ============================================================

function PlaceMap({
  center,
  zoom,
  pin,
  interactive,
  panToken,
  onPick,
}: {
  center: [number, number];
  zoom: number;
  pin: { lat: number; lng: number } | null;
  interactive: boolean;
  panToken: number;
  onPick?: (lat: number, lng: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  // 지도 1회 초기화
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const map = L.map(el, {
      center,
      zoom,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!interactiveRef.current) return;
      onPickRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;

    const raf = requestAnimationFrame(() => map.invalidateSize());
    const t = window.setTimeout(() => map.invalidateSize(), 340);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(el);
    }

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
      ro?.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 중심 이동 요청 시 반영
  useEffect(() => {
    const map = mapRef.current;
    if (!map || panToken === 0) return;
    map.setView(center, zoom, { animate: true });
    const t = window.setTimeout(() => map.invalidateSize(), 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panToken]);

  // 핀 위치 및 드래그 가능 상태 동기화
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!pin) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }

    if (!markerRef.current) {
      const m = L.marker([pin.lat, pin.lng], {
        icon: PIN_ICON,
        draggable: interactive,
      }).addTo(map);
      m.on('dragend', () => {
        const pos = m.getLatLng();
        onPickRef.current?.(pos.lat, pos.lng);
      });
      markerRef.current = m;
    } else {
      markerRef.current.setLatLng([pin.lat, pin.lng]);
      if (interactive) {
        markerRef.current.dragging?.enable();
      } else {
        markerRef.current.dragging?.disable();
      }
    }
  }, [pin?.lat, pin?.lng, interactive]);

  return (
    <div
      className="ps-mapFrame"
      onTouchStart={e => e.stopPropagation()}
      onTouchMove={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
    >
      <div ref={containerRef} className="ps-mapCanvas" />
    </div>
  );
}

// ============================================================
// PlaceSheet — 사진·영상 위치 보기 / 입력 / 수정 / 삭제 시트
// ============================================================

export default function PlaceSheet({
  open,
  mediaId,
  initialPlace,
  subtitle,
  manageBackClose = true,
  onClose,
  onChanged,
}: PlaceSheetProps) {
  const [placeInfo, setPlaceInfo] = useState<MediaPlaceInfo | null>(initialPlace ?? null);
  const [loading, setLoading] = useState(initialPlace === undefined);
  const [mode, setMode] = useState<SheetMode>(() => (isPresentPlace(initialPlace) ? 'view' : 'add'));

  const [pickedCoords, setPickedCoords] = useState<{ lat: number; lng: number } | null>(() =>
    isPresentPlace(initialPlace) && initialPlace.lat != null && initialPlace.lng != null
      ? { lat: initialPlace.lat, lng: initialPlace.lng }
      : null,
  );
  const [previewAutoName, setPreviewAutoName] = useState<string | null>(() =>
    isPresentPlace(initialPlace) ? initialPlace.autoName : null,
  );
  const [reversing, setReversing] = useState(false);

  const [labelInput, setLabelInput] = useState(() =>
    isPresentPlace(initialPlace) ? initialPlace.label ?? '' : '',
  );
  const [applyToSameDay, setApplyToSameDay] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchItem[]>([]);
  const [searching, setSearching] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const initialView = useMemo(() => getInitialMapView(initialPlace), [initialPlace]);
  const [mapCenter, setMapCenter] = useState<[number, number]>(initialView.center);
  const [mapZoom, setMapZoom] = useState(initialView.zoom);
  const [panToken, setPanToken] = useState(0);

  const renameInputRef = useRef<HTMLInputElement>(null);
  const reverseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reverseSeqRef = useRef(0);
  const hasCenteredRef = useRef(false);

  useBackClose(open && manageBackClose, onClose, 'place-sheet');

  // 시트 열릴 때 최신 위치·제안 조회
  useEffect(() => {
    if (!open) return;

    hasCenteredRef.current = false;
    setApplyToSameDay(false);
    setSearchQuery('');
    setSearchResults([]);
    setSaving(false);
    setDeleting(false);

    // 뷰어가 넘겨준 값은 위치만 있을 수 있다(추천 없음). 위치가 없는 사진인데 추천도 없으면
    // 지도 첫 자리를 잡을 근거가 없으므로, 아래에서 새로 받은 값으로 시작한다.
    const usableInitial = initialPlace && (isPresentPlace(initialPlace) || initialPlace.suggestions) ? initialPlace : null;
    if (usableInitial) {
      const initialPlace = usableInitial;
      setPlaceInfo(initialPlace);
      setLoading(false);
      if (isPresentPlace(initialPlace)) {
        setMode('view');
        setLabelInput(initialPlace.label ?? '');
        setPickedCoords(
          initialPlace.lat != null && initialPlace.lng != null
            ? { lat: initialPlace.lat, lng: initialPlace.lng }
            : null,
        );
        setPreviewAutoName(initialPlace.autoName);
      } else {
        setMode('add');
        setLabelInput('');
        setPickedCoords(null);
        setPreviewAutoName(null);
      }
      const def = getInitialMapView(initialPlace);
      setMapCenter(def.center);
      setMapZoom(def.zoom);
      setPanToken(t => t + 1);
      hasCenteredRef.current = true;
    } else {
      setPlaceInfo(null);
      setLoading(true);
      setMode('add');
      setLabelInput('');
      setPickedCoords(null);
      setPreviewAutoName(null);
    }

    let cancelled = false;
    api
      .getMediaPlace(mediaId)
      .then(fresh => {
        if (cancelled) return;
        setPlaceInfo(fresh);
        setLoading(false);
        if (!hasCenteredRef.current) {
          if (isPresentPlace(fresh)) {
            setMode('view');
            setLabelInput(fresh.label ?? '');
            setPickedCoords(
              fresh.lat != null && fresh.lng != null ? { lat: fresh.lat, lng: fresh.lng } : null,
            );
            setPreviewAutoName(fresh.autoName);
          } else {
            setMode('add');
          }
          const def = getInitialMapView(fresh);
          setMapCenter(def.center);
          setMapZoom(def.zoom);
          setPanToken(t => t + 1);
          hasCenteredRef.current = true;
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (reverseTimerRef.current) {
        clearTimeout(reverseTimerRef.current);
        reverseTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mediaId]);

  // Esc 키로 닫기
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !deleting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, saving, deleting, onClose]);

  // 이름 바꾸기 모드 진입 시 입력창 자동 포커스
  useEffect(() => {
    if (mode !== 'rename') return;
    const timer = window.setTimeout(() => {
      const el = renameInputRef.current;
      if (el && !el.disabled) {
        el.focus();
        const len = el.value.length;
        try {
          el.setSelectionRange(len, len);
        } catch {}
      }
    }, 50);
    return () => window.clearTimeout(timer);
  }, [mode]);

  // 오프라인 지명 검색 (디바운스)
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchPlaces(q)
        .then(res => {
          if (cancelled) return;
          setSearchResults(res.items || []);
        })
        .catch(() => {
          if (cancelled) return;
          setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  // 지도 탭/핀 드래그 -> 서버 오프라인 역지오코딩 미리보기
  const handleMapPick = useCallback((lat: number, lng: number) => {
    setPickedCoords({ lat, lng });
    setReversing(true);
    if (reverseTimerRef.current) clearTimeout(reverseTimerRef.current);
    const seq = ++reverseSeqRef.current;
    reverseTimerRef.current = setTimeout(() => {
      api
        .reversePlace(lat, lng)
        .then(res => {
          if (reverseSeqRef.current !== seq) return;
          setPreviewAutoName(res.autoName);
        })
        .catch(() => {
          if (reverseSeqRef.current !== seq) return;
          setPreviewAutoName(null);
        })
        .finally(() => {
          if (reverseSeqRef.current === seq) setReversing(false);
        });
    }, 140);
  }, []);

  const handleSelectSearchResult = (item: PlaceSearchItem) => {
    setPickedCoords({ lat: item.lat, lng: item.lng });
    setPreviewAutoName(item.autoName);
    setReversing(false);
    setMapCenter([item.lat, item.lng]);
    setMapZoom(14);
    setPanToken(t => t + 1);
    setSearchQuery('');
    setSearchResults([]);
  };

  const commitSave = async (payload: {
    lat?: number | null;
    lng?: number | null;
    label?: string | null;
    applyToSameDay?: boolean;
  }) => {
    if (saving || deleting) return;
    setSaving(true);
    try {
      const saved = await api.saveMediaPlace(mediaId, payload);
      const nextInfo: MediaPlacePresent = {
        lat: saved.lat,
        lng: saved.lng,
        label: saved.label,
        autoName: saved.autoName,
        source: saved.source,
        suggestions: placeInfo?.suggestions,
        sameDayWithoutPlaceCount: Math.max(
          0,
          (placeInfo?.sameDayWithoutPlaceCount ?? 0) - saved.appliedCount,
        ),
      };
      onChanged(nextInfo, saved.appliedCount);
      if (saved.appliedCount > 0) {
        showToast(`이날 위치 없는 사진 ${saved.appliedCount}장에도 적용했어요`, 'info');
      }
      onClose();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '위치를 저장하지 못했어요', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTapNearbyChip = (s: NearbyPlaceSuggestion) => {
    void commitSave({
      lat: s.lat,
      lng: s.lng,
      label: s.label,
      applyToSameDay,
    });
  };

  const handleTapRecentChip = (r: RecentPlaceSuggestion) => {
    if (mode === 'rename') {
      setLabelInput(r.label);
      return;
    }
    void commitSave({
      lat: r.lat,
      lng: r.lng,
      label: r.label,
      applyToSameDay,
    });
  };

  const handleSavePicker = () => {
    const cleanLabel = labelInput.trim() || null;
    if (!pickedCoords && !cleanLabel) {
      showToast('지도에서 위치를 찍거나 장소 이름을 입력해 주세요', 'error');
      return;
    }
    void commitSave({
      lat: pickedCoords ? pickedCoords.lat : null,
      lng: pickedCoords ? pickedCoords.lng : null,
      label: cleanLabel,
      applyToSameDay,
    });
  };

  const handleSaveRename = () => {
    const present = isPresentPlace(placeInfo) ? placeInfo : null;
    const cleanLabel = labelInput.trim() || null;
    const hasExistingCoords = present != null && present.lat != null && present.lng != null;
    if (!hasExistingCoords && !cleanLabel) {
      showToast('장소 이름을 입력하거나 위치를 지워 주세요', 'error');
      return;
    }
    // lat/lng를 생략해 기존 EXIF/borrowed 좌표를 보존하고 label만 갱신한다.
    void commitSave({
      label: cleanLabel,
      applyToSameDay,
    });
  };

  const handleDeleteManual = async () => {
    if (saving || deleting) return;
    setDeleting(true);
    try {
      await api.deleteMediaPlace(mediaId);
      const nextNone: MediaPlaceInfo = {
        none: true,
        suggestions: placeInfo?.suggestions ?? EMPTY_SUGGESTIONS,
        sameDayWithoutPlaceCount: placeInfo?.sameDayWithoutPlaceCount ?? 0,
      };
      onChanged(nextNone, 0);
      showToast('위치를 지웠어요', 'info');
      onClose();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : '위치를 지우지 못했어요', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const enterEditLocation = () => {
    if (isPresentPlace(placeInfo)) {
      setPickedCoords(
        placeInfo.lat != null && placeInfo.lng != null
          ? { lat: placeInfo.lat, lng: placeInfo.lng }
          : null,
      );
      setPreviewAutoName(placeInfo.autoName);
      setLabelInput(placeInfo.label ?? '');
      const def = getInitialMapView(placeInfo);
      setMapCenter(def.center);
      setMapZoom(def.zoom);
      setPanToken(t => t + 1);
    }
    setSearchQuery('');
    setSearchResults([]);
    setMode('editLocation');
  };

  const enterRename = () => {
    if (isPresentPlace(placeInfo)) {
      setLabelInput(placeInfo.label ?? '');
    }
    setMode('rename');
  };

  const presentPlace = isPresentPlace(placeInfo) ? placeInfo : null;
  const suggestions = placeInfo?.suggestions ?? EMPTY_SUGGESTIONS;
  const sameDayCount = placeInfo?.sameDayWithoutPlaceCount ?? 0;

  const isPickerMode = mode === 'add' || mode === 'editLocation';
  const mapVisible =
    isPickerMode || (mode === 'view' && presentPlace != null && presentPlace.lat != null && presentPlace.lng != null);

  const activePin = useMemo(() => {
    if (isPickerMode) return pickedCoords;
    if (presentPlace && presentPlace.lat != null && presentPlace.lng != null) {
      return { lat: presentPlace.lat, lng: presentPlace.lng };
    }
    return null;
  }, [isPickerMode, pickedCoords, presentPlace]);

  if (!open || typeof document === 'undefined') return null;

  const sheetTitle =
    mode === 'add'
      ? '장소 추가'
      : mode === 'rename'
        ? '이름 바꾸기'
        : mode === 'editLocation'
          ? '위치 고치기'
          : '장소';

  const canSubmitPicker = !!pickedCoords || labelInput.trim().length > 0;

  return createPortal(
    <div
      className="ps-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={sheetTitle}
      onClick={e => {
        if (e.target === e.currentTarget && !saving && !deleting) onClose();
      }}
      onTouchMove={e => {
        if (e.target === e.currentTarget) e.stopPropagation();
      }}
      onWheel={e => e.stopPropagation()}
    >
      <div className="ps-sheet" onClick={e => e.stopPropagation()}>
        <div className="ps-handle" aria-hidden="true" />

        <div className="ps-header">
          <div className="ps-titleWrap">
            <h2 className="ps-title">
              <span aria-hidden="true">📍</span>
              <span>{sheetTitle}</span>
              {presentPlace && mode === 'view' && (
                <span className={`ps-sourceBadge ps-source-${presentPlace.source}`}>
                  {sourceBadgeLabel(presentPlace.source)}
                </span>
              )}
            </h2>
            {subtitle && <span className="ps-subtitle">{subtitle}</span>}
          </div>
          <button
            type="button"
            className="ps-closeBtn"
            onClick={onClose}
            disabled={saving || deleting}
            aria-label="닫기"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="ps-body">
          {loading && !placeInfo ? (
            <div className="ps-loading">위치 정보를 확인하는 중이에요...</div>
          ) : (
            <>
              {/* 기존 위치 요약 카드 (보기 모드) */}
              {mode === 'view' && presentPlace && (
                <div className="ps-currentCard">
                  <div className="ps-currentName">
                    {presentPlace.label || presentPlace.autoName || '위치 정보'}
                  </div>
                  {presentPlace.label && presentPlace.autoName && (
                    <div className="ps-currentSub">{presentPlace.autoName}</div>
                  )}
                  {presentPlace.lat == null && presentPlace.lng == null && (
                    <div className="ps-currentSub">지정된 지도 좌표 없음</div>
                  )}
                </div>
              )}

              {/* 1. 추천 (같은 날 ±3시간 사진 위치) — 한 번 탭으로 저장 */}
              {isPickerMode && suggestions.nearby.length > 0 && (
                <div className="ps-section">
                  <div className="ps-sectionLabel">추천 · 탭하면 바로 저장돼요</div>
                  <div className="ps-chipList">
                    {suggestions.nearby.map((s, idx) => (
                      <button
                        key={`${s.displayName}-${idx}`}
                        type="button"
                        className="ps-chip ps-chipNearby"
                        disabled={saving}
                        onClick={() => handleTapNearbyChip(s)}
                      >
                        <span className="ps-chipIcon" aria-hidden="true">📍</span>
                        <span className="ps-chipText">
                          {s.time
                            ? `이날 ${s.time} 사진 위치: ${shortPlaceText(s.displayName)}`
                            : shortPlaceText(s.displayName)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 2. 최근 장소 칩 (손으로 정한 label) */}
              {(isPickerMode || mode === 'rename') && suggestions.recent.length > 0 && (
                <div className="ps-section">
                  <div className="ps-sectionLabel">
                    {mode === 'rename' ? '최근에 붙인 이름' : '최근 장소'}
                  </div>
                  <div className="ps-chipList">
                    {suggestions.recent.map(r => (
                      <button
                        key={r.label}
                        type="button"
                        className="ps-chip ps-chipRecent"
                        disabled={saving}
                        onClick={() => handleTapRecentChip(r)}
                      >
                        <span className="ps-chipText">{r.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. 검색창 */}
              {isPickerMode && (
                <div className="ps-section ps-searchWrap">
                  <div className="ps-searchBox">
                    <svg className="ps-searchIcon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                    <input
                      type="search"
                      className="ps-input ps-searchInput"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="지명 검색 (예: Holland Village, 성남)"
                      disabled={saving}
                      autoComplete="off"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="ps-clearInputBtn"
                        onClick={() => {
                          setSearchQuery('');
                          setSearchResults([]);
                        }}
                        aria-label="검색어 지우기"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  {searchQuery.trim().length > 0 && (
                    <div className="ps-searchResults" role="listbox" aria-label="지명 검색 결과">
                      {searching ? (
                        <div className="ps-searchEmpty">찾는 중...</div>
                      ) : searchResults.length === 0 ? (
                        <div className="ps-searchEmpty">일치하는 지명이 없어요</div>
                      ) : (
                        searchResults.map((item, i) => (
                          <button
                            key={`${item.nameEn}-${item.country}-${item.lat}-${i}`}
                            type="button"
                            className="ps-searchItem"
                            onClick={() => handleSelectSearchResult(item)}
                          >
                            <span className="ps-searchItemMain">{item.autoName}</span>
                            {item.nameEn && item.nameEn !== item.name && (
                              <span className="ps-searchItemSub">{item.nameEn}</span>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 4. 지도 (보기 모드 핀 표시 / 입력·수정 모드 탭·드래그 선택) */}
              {mapVisible && (
                <div className="ps-section">
                  {isPickerMode && (
                    <div className="ps-mapTopRow">
                      <span className="ps-sectionLabel">지도에서 고르기</span>
                      {pickedCoords && (
                        <button
                          type="button"
                          className="ps-textAction"
                          onClick={() => {
                            setPickedCoords(null);
                            setPreviewAutoName(null);
                            setReversing(false);
                          }}
                          disabled={saving}
                        >
                          핀 지우기
                        </button>
                      )}
                    </div>
                  )}
                  <PlaceMap
                    center={mapCenter}
                    zoom={mapZoom}
                    pin={activePin}
                    interactive={isPickerMode}
                    panToken={panToken}
                    onPick={isPickerMode ? handleMapPick : undefined}
                  />
                  {isPickerMode && (
                    <div className="ps-mapStatus">
                      {pickedCoords ? (
                        reversing ? (
                          <span>지명 확인 중...</span>
                        ) : (
                          <span>📍 {previewAutoName || '선택한 위치'}</span>
                        )
                      ) : (
                        <span className="ps-mapHint">지도를 탭하거나 핀을 끌어 위치를 고를 수 있어요</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 5. 이름 직접 입력 (선택 · 입력/수정/이름 바꾸기) */}
              {(isPickerMode || mode === 'rename') && (
                <div className="ps-section">
                  <label className="ps-sectionLabel" htmlFor="ps-label-input">
                    {mode === 'rename' ? '장소 이름' : '이름 직접 입력 (선택)'}
                  </label>
                  <input
                    id="ps-label-input"
                    ref={mode === 'rename' ? renameInputRef : undefined}
                    type="text"
                    className="ps-input"
                    value={labelInput}
                    onChange={e => setLabelInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (mode === 'rename') handleSaveRename();
                        else handleSavePicker();
                      }
                    }}
                    placeholder={
                      mode === 'rename' && presentPlace?.autoName
                        ? `예: 할머니댁 (비우면 '${presentPlace.autoName}')`
                        : '예: 할머니댁, Korean Church'
                    }
                    maxLength={60}
                    disabled={saving}
                  />
                  {mode === 'rename' && presentPlace && presentPlace.source !== 'manual' && (
                    <div className="ps-fieldHint">
                      사진에 기록된 좌표는 그대로 두고 이름만 덧붙여요.
                    </div>
                  )}
                </div>
              )}

              {/* 6. 같은 날 위치 없는 사진 N장에도 적용 체크박스 (기본 꺼짐) */}
              {(isPickerMode || mode === 'rename') && sameDayCount > 0 && (
                <label className="ps-checkboxRow">
                  <input
                    type="checkbox"
                    checked={applyToSameDay}
                    onChange={e => setApplyToSameDay(e.target.checked)}
                    disabled={saving}
                  />
                  <span>이날 위치 없는 사진 {sameDayCount}장에도 적용</span>
                </label>
              )}

              {/* 하단 액션 버튼 */}
              {mode === 'view' && presentPlace && (
                <div className="ps-viewActions">
                  <button
                    type="button"
                    className="ps-actionBtn"
                    onClick={enterRename}
                    disabled={deleting}
                  >
                    이름 바꾸기
                  </button>
                  <button
                    type="button"
                    className="ps-actionBtn"
                    onClick={enterEditLocation}
                    disabled={deleting}
                  >
                    위치 고치기
                  </button>
                  {presentPlace.source === 'manual' && (
                    <button
                      type="button"
                      className="ps-actionBtn ps-actionDanger"
                      onClick={() => void handleDeleteManual()}
                      disabled={deleting}
                    >
                      {deleting ? '지우는 중...' : '지우기'}
                    </button>
                  )}
                </div>
              )}

              {mode === 'rename' && (
                <div className="ps-footerActions">
                  <button
                    type="button"
                    className="ps-cancelBtn"
                    onClick={() => setMode('view')}
                    disabled={saving}
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    className="ps-saveBtn"
                    onClick={handleSaveRename}
                    disabled={
                      saving ||
                      (!labelInput.trim() &&
                        !(presentPlace && presentPlace.lat != null && presentPlace.lng != null))
                    }
                  >
                    {saving ? '저장하는 중...' : '저장'}
                  </button>
                </div>
              )}

              {isPickerMode && (
                <div className="ps-footerActions">
                  {mode === 'editLocation' && (
                    <button
                      type="button"
                      className="ps-cancelBtn"
                      onClick={() => setMode('view')}
                      disabled={saving}
                    >
                      취소
                    </button>
                  )}
                  <button
                    type="button"
                    className="ps-saveBtn"
                    onClick={handleSavePicker}
                    disabled={saving || !canSubmitPicker}
                  >
                    {saving ? '저장하는 중...' : '저장'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
