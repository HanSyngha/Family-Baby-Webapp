import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HousingListing } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';

// ============================================================
// 구역 거르기 — 거르는 단위는 동네(subarea), 시트에선 묶음(area)별로 모아 보인다
// ============================================================

/** 매물 자료의 동네 — api.ts 형식에는 아직 없어서 집 구하기 화면 안에서만 다룬다 */
export type AreaListing = HousingListing & { subarea?: string | null };

/** exclude: 고른 동네를 빼고 보기 · only: 고른 동네만 보기 (고른 게 없으면 둘 다 전체) */
export type AreaMode = 'exclude' | 'only';
/** 카드의 지역 메뉴에서 고른 것 */
export type AreaPick = 'exclude' | 'only' | 'excludeGroup';

export interface AreaSub {
  name: string;
  count: number;
}
export interface AreaGroup {
  name: string;
  count: number;
  subs: AreaSub[];
}

/** 이보다 적은 묶음은 접힌 채로 연다(고른 동네가 있으면 펼친다) */
const OPEN_MIN_COUNT = 10;

/** 동네가 없는 옛 자료는 묶음 이름을 동네로 쓴다 */
export function subareaOf(l: AreaListing): string {
  const sub = typeof l.subarea === 'string' ? l.subarea.trim() : '';
  return sub || (typeof l.area === 'string' ? l.area.trim() : '');
}

export function groupOf(l: AreaListing): string {
  return (typeof l.area === 'string' ? l.area.trim() : '') || subareaOf(l);
}

/** 묶음 → 동네 목록. 건수는 inRank인 매물 수, 묶음·동네 모두 건수 많은 순 */
export function buildAreaGroups(listings: AreaListing[], inRank: (l: AreaListing) => boolean): AreaGroup[] {
  const groupsOfSub = new Map<string, Map<string, number>>();
  const subCount = new Map<string, number>();
  for (const l of listings) {
    const sub = subareaOf(l);
    if (!sub) continue;
    const g = groupOf(l);
    const seen = groupsOfSub.get(sub) ?? new Map<string, number>();
    seen.set(g, (seen.get(g) ?? 0) + 1);
    groupsOfSub.set(sub, seen);
    subCount.set(sub, (subCount.get(sub) ?? 0) + (inRank(l) ? 1 : 0));
  }
  const groups = new Map<string, AreaGroup>();
  for (const [sub, seen] of groupsOfSub) {
    // 같은 동네가 여러 묶음에 나오면 가장 많이 나온 묶음에 둔다
    const g = [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))[0][0];
    const group = groups.get(g) ?? { name: g, count: 0, subs: [] };
    const count = subCount.get(sub) ?? 0;
    group.subs.push({ name: sub, count });
    group.count += count;
    groups.set(g, group);
  }
  const byCount = (a: { name: string; count: number }, b: { name: string; count: number }) =>
    b.count - a.count || a.name.localeCompare(b.name, 'ko');
  return [...groups.values()]
    .map(g => ({ ...g, subs: g.subs.sort(byCount) }))
    .sort(byCount);
}

/** 필터 줄 요약: 전체 / 3곳 빼고 / 2곳만 */
export function areaSummary(mode: AreaMode, n: number): string {
  if (n === 0) return '전체';
  return mode === 'only' ? `${n}곳만` : `${n}곳 빼고`;
}

/** '예시동을' · '가짜로를' — 한글로 끝나지 않으면 '○○ 동네를' */
export function withEul(name: string): string {
  const c = name.charCodeAt(name.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return name + ((c - 0xac00) % 28 ? '을' : '를');
  return `${name} 동네를`;
}

function MarkIcon({ mode }: { mode: AreaMode }) {
  return mode === 'only' ? (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  ) : (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
  );
}

// ============================================================
// 구역 시트
// ============================================================

export function AreaSheet({
  groups,
  mode,
  picked,
  resultCount,
  onMode,
  onSet,
  onClear,
  onClose,
}: {
  groups: AreaGroup[];
  mode: AreaMode;
  picked: ReadonlySet<string>;
  resultCount: number;
  onMode: (mode: AreaMode) => void;
  onSet: (names: string[], on: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(() => new Set(
    groups.filter(g => g.count >= OPEN_MIN_COUNT || g.subs.some(s => picked.has(s.name))).map(g => g.name),
  ));
  useBackClose(true, onClose, 'housing-area');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (!q) return groups.map(g => ({ group: g, subs: g.subs }));
    return groups.flatMap(g => {
      if (g.name.toLowerCase().includes(q)) return [{ group: g, subs: g.subs }];
      const subs = g.subs.filter(s => s.name.toLowerCase().includes(q));
      return subs.length > 0 ? [{ group: g, subs }] : [];
    });
  }, [groups, q]);

  const toggleOpen = (name: string) => setOpen(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    return next;
  });

  return createPortal(
    <div className="hs-sheetBackdrop" role="dialog" aria-modal="true" aria-label="구역 고르기" data-no-tab-swipe onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="hs-sheet hs-areaSheet">
        <div className="hs-sheetHandle" aria-hidden="true" />
        <div className="hs-sheetHead">
          <div className="hs-sheetTitleWrap">
            <h2 className="hs-sheetTitle">구역</h2>
            <span className="hs-sheetSub">숫자는 지금 순위에 든 집 수예요</span>
          </div>
          <button type="button" className="hs-iconBtn" onClick={onClose} aria-label="닫기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="hs-segment" role="radiogroup" aria-label="거르는 방식">
          {([['only', '고른 구역만 보기'], ['exclude', '고른 구역 빼고 보기']] as [AreaMode, string][]).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              className={`hs-segBtn ${mode === m ? 'hs-segBtnOn' : ''}`}
              onClick={() => onMode(m)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="hs-areaHint">
          {mode === 'only' ? '고른 동네의 집만 보여요' : '고른 동네의 집은 빼고 보여요'}
          {picked.size === 0 ? ' · 지금은 전체' : ` · ${picked.size}곳 고름`}
        </p>

        <div className="hs-areaSearch">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="동네·묶음 이름 찾기"
            aria-label="동네·묶음 이름 찾기"
            enterKeyHint="search"
          />
          {query && (
            <button type="button" className="hs-areaSearchClear" onClick={() => setQuery('')} aria-label="찾기 지우기">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          )}
        </div>

        {groups.length === 0 ? (
          <p className="hs-areaNone">구역 정보가 없어요</p>
        ) : shown.length === 0 ? (
          <p className="hs-areaNone">‘{query.trim()}’와 맞는 동네가 없어요</p>
        ) : (
          <ul className={`hs-areaList ${mode === 'only' ? 'hs-areaListOnly' : 'hs-areaListExclude'}`}>
            {shown.map(({ group, subs }) => (
              <GroupRow
                key={group.name}
                group={group}
                subs={subs}
                mode={mode}
                picked={picked}
                expanded={!!q || open.has(group.name)}
                searching={!!q}
                onSet={onSet}
                onToggleOpen={() => toggleOpen(group.name)}
              />
            ))}
          </ul>
        )}

        <div className="hs-sheetActions">
          <button type="button" className="hs-areaClear" disabled={picked.size === 0} onClick={onClear}>모두 풀기</button>
          <button type="button" className="hs-sheetSave" onClick={onClose}>{resultCount}곳 보기</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function GroupRow({
  group,
  subs,
  mode,
  picked,
  expanded,
  searching,
  onSet,
  onToggleOpen,
}: {
  group: AreaGroup;
  subs: AreaSub[];
  mode: AreaMode;
  picked: ReadonlySet<string>;
  expanded: boolean;
  searching: boolean;
  onSet: (names: string[], on: boolean) => void;
  onToggleOpen: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const n = group.subs.filter(s => picked.has(s.name)).length;
  const all = n > 0 && n === group.subs.length;
  const some = n > 0 && !all;
  // 동네가 묶음 이름 하나뿐이면(옛 자료) 한 줄로
  const flat = group.subs.length === 1 && group.subs[0].name === group.name;

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = some;
  }, [some]);

  return (
    <li className="hs-areaGroup">
      <div className="hs-areaGroupHead">
        <label className={`hs-areaItem ${all ? 'hs-areaItemOn' : ''} ${some ? 'hs-areaItemSome' : ''} ${group.count === 0 ? 'hs-areaZero' : ''}`}>
          <input ref={inputRef} type="checkbox" checked={all} onChange={() => onSet(group.subs.map(s => s.name), !all)} />
          <span className="hs-areaBox" aria-hidden="true">
            {some
              ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round"><path d="M6 12h12" /></svg>
              : <MarkIcon mode={mode} />}
          </span>
          <span className="hs-areaText">
            <span className="hs-areaName hs-areaGroupName">{group.name}</span>
            {!flat && <span className="hs-areaMeta">동네 {group.subs.length}곳{n > 0 ? ` · ${n}곳 고름` : ''}</span>}
          </span>
          <span className="hs-areaCount">{group.count}곳</span>
        </label>
        {!flat && !searching && (
          <button
            type="button"
            className="hs-areaExpand"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-label={`${group.name} 동네 ${expanded ? '접기' : '펼치기'}`}
            onClick={onToggleOpen}
          >
            <svg className={expanded ? 'hs-chevUp' : ''} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
        )}
      </div>
      {!flat && expanded && (
        <ul className="hs-areaSubs" id={listId}>
          {subs.map(s => {
            const on = picked.has(s.name);
            return (
              <li key={s.name}>
                <label className={`hs-areaItem hs-areaSubItem ${on ? 'hs-areaItemOn' : ''} ${s.count === 0 ? 'hs-areaZero' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => onSet([s.name], !on)} />
                  <span className="hs-areaBox" aria-hidden="true"><MarkIcon mode={mode} /></span>
                  <span className="hs-areaText"><span className="hs-areaName">{s.name}</span></span>
                  <span className="hs-areaCount">{s.count}곳</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

// ============================================================
// 카드 메뉴로 거른 뒤의 알림 (되돌리기)
// ============================================================

export interface AreaToastData {
  id: number;
  text: string;
  undo: () => void;
}

export function AreaUndoToast({ toast, lifted, onDone }: { toast: AreaToastData; lifted: boolean; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 5000);
    return () => window.clearTimeout(t);
  }, [toast.id, onDone]);

  return createPortal(
    <div className={`app-toast-wrap ${lifted ? 'hs-toastLift' : ''}`} role="status" aria-live="polite">
      <div key={toast.id} className="app-toast hs-undoToast">
        <span className="hs-undoText">{toast.text}</span>
        <button type="button" className="hs-undoBtn" onClick={() => { toast.undo(); onDone(); }}>되돌리기</button>
      </div>
    </div>,
    document.body,
  );
}
