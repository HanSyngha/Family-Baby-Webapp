import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

/**
 * 집 구하기 지도 — 사진 위치 기능(PlaceSheet)과 같은 Leaflet + OSM 타일.
 * 이 파일은 지도로 바꿀 때만 받는 별도 청크다.
 */

export interface HousingMapItem {
  id: string;
  lat: number;
  lng: number;
  /** 핀 안 글자(지금 순위 등수) */
  label: string;
  starred: boolean;
}

interface Props {
  items: HousingMapItem[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const SINGAPORE_CENTER: [number, number] = [1.3521, 103.8198];

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function pinIcon(item: HousingMapItem, selected: boolean): L.DivIcon {
  const cls = ['hs-pin', item.starred ? 'hs-pinStar' : '', selected ? 'hs-pinSel' : ''].filter(Boolean).join(' ');
  return L.divIcon({
    className: 'hs-pinWrap',
    html: `<span class="${cls}">${escapeHtml(item.label)}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

export default function HousingMap({ items, selectedId, onSelect }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef(new Map<string, { marker: L.Marker; item: HousingMapItem }>());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const fittedKeyRef = useRef('');

  // 지도 1회 초기화
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const map = L.map(el, { center: SINGAPORE_CENTER, zoom: 12, zoomControl: true, attributionControl: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on('click', () => onSelectRef.current(null));
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const raf = requestAnimationFrame(() => map.invalidateSize());
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize()) : null;
    ro?.observe(el);
    const markers = markersRef.current;
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      markers.clear();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // 핀 다시 찍기 — 매물 묶음이 바뀌었을 때만 화면을 핀들에 맞춘다
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    markersRef.current.clear();
    for (const item of items) {
      const marker = L.marker([item.lat, item.lng], {
        icon: pinIcon(item, item.id === selectedRef.current),
        keyboard: true,
        title: item.label,
        zIndexOffset: item.id === selectedRef.current ? 1000 : item.starred ? 500 : 0,
      });
      marker.on('click', e => {
        L.DomEvent.stopPropagation(e);
        onSelectRef.current(item.id);
      });
      marker.addTo(layer);
      markersRef.current.set(item.id, { marker, item });
    }
    const key = items.map(i => i.id).sort().join(',');
    if (key !== fittedKeyRef.current && items.length > 0) {
      fittedKeyRef.current = key;
      const bounds = L.latLngBounds(items.map(i => [i.lat, i.lng] as [number, number]));
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }, [items]);

  // 고른 핀만 강조
  useEffect(() => {
    for (const [id, { marker, item }] of markersRef.current) {
      const sel = id === selectedId;
      marker.setIcon(pinIcon(item, sel));
      marker.setZIndexOffset(sel ? 1000 : item.starred ? 500 : 0);
    }
  }, [selectedId]);

  return <div ref={containerRef} className="hs-map" data-no-tab-swipe role="application" aria-label="매물 지도" />;
}
