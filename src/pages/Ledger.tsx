import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  api,
  ApiError,
  type LedgerEntry,
  type LedgerEntryInput,
  type LedgerSummary,
  type LedgerUpload,
} from '../api';
import { useBackClose } from '../hooks/useBackClose';
import { showToast } from '../components/ui/Toast';
import styles from './Ledger.module.css';

/**
 * 승하 전용 가계부 (SGD 지출 전용).
 * - 모든 금액 계산은 정수 센트(amountCents / totalCents)로만 수행한다.
 * - 불러오기 실패를 0원으로 표시하지 않고 명시적 실패 상태로 표시한다.
 * - 저장·수정·삭제는 즉시 반영(optimistic)하고, 실패 시 토스트를 띄우고 되돌린다.
 */

const LEDGER_CATEGORIES = [
  '장보기',
  '외식',
  '카페·간식',
  '교통',
  '편의점',
  '생활용품',
  '쇼핑',
  '육아',
  '의료',
  '주거·공과금',
  '통신',
  '기타',
] as const;

const OTHER_CATEGORY_COLOR = '#8C8275';

const DEFAULT_COUNTRY = '싱가포르';
const COUNTRY_FILTER_KEY = 'ledgerCountry:v1';
/** 입력 시트의 나라 칩 기본 목록(이 밖의 나라는 기록에 있으면 같이 보인다) */
const BASE_COUNTRIES = ['싱가포르', '한국'];

const CATEGORY_COLORS: Record<string, string> = {
  '장보기': '#2E8B57',
  '외식': '#D96B27',
  '카페·간식': '#9C6644',
  '교통': '#2F6FD0',
  '편의점': '#0F8B8D',
  '생활용품': '#5B7C99',
  '쇼핑': '#B8507B',
  '육아': '#E09F3E',
  '의료': '#D64545',
  '주거·공과금': '#6B5CA5',
  '통신': '#3A86A8',
  '기타': OTHER_CATEGORY_COLOR,
};

function categoryColor(category: string): string {
  return CATEGORY_COLORS[category] ?? OTHER_CATEGORY_COLOR;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

type PeriodPreset = 'this_month' | 'last_month' | 'all' | 'custom';
type ViewMode = 'category' | 'day' | 'entries';

const VIEW_TABS: { value: ViewMode; label: string }[] = [
  { value: 'category', label: '영역별' },
  { value: 'day', label: '날짜별' },
  { value: 'entries', label: '내역' },
];

// ============================================================
// KST 날짜 · 정수 센트 유틸
// ============================================================

function nowKST() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    date: `${year}-${pad(month)}-${pad(day)}`,
    time: `${pad(hour)}:${pad(minute)}`,
  };
}

function monthRange(year: number, month: number): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${year}-${pad(month)}-01`,
    to: `${year}-${pad(month)}-${pad(lastDay)}`,
  };
}

function diffCalendarDays(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const s = Date.UTC(sy, sm - 1, sd);
  const e = Date.UTC(ey, em - 1, ed);
  return Math.round((e - s) / 86_400_000);
}

function formatDayLabel(dateStr: string, currentYear: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return y !== currentYear ? `${y}.${mm}.${dd} (${wd})` : `${mm}.${dd} (${wd})`;
}

function fmtIsoUTC(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 월~일 기준 주간 범위 */
function getWeekRangeMonSun(dateStr: string): { weekStart: string; weekEnd: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=일, 1=월 ... 6=토
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const mon = new Date(Date.UTC(y, m - 1, d + diffToMon));
  const sun = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6));
  return { weekStart: fmtIsoUTC(mon), weekEnd: fmtIsoUTC(sun) };
}

function formatWeekHeaderRange(weekStart: string, weekEnd: string, currentYear: number): string {
  const [sy, sm, sd] = weekStart.split('-');
  const [ey, em, ed] = weekEnd.split('-');
  const startLabel = Number(sy) !== currentYear ? `${sy}.${sm}.${sd}` : `${sm}.${sd}`;
  const endLabel = sy !== ey ? `${ey}.${em}.${ed}` : `${em}.${ed}`;
  return `${startLabel} ~ ${endLabel}`;
}

function formatSgdCents(cents: number): string {
  const safe = Math.round(cents);
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${neg ? '-' : ''}S$ ${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

function centsToInputValue(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${dollars}.${String(rem).padStart(2, '0')}`;
}

function parseInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(cleaned)) return null;
  const [w = '0', f = ''] = cleaned.split('.');
  const cents = Number(w || '0') * 100 + Number(f.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 10_000_000_00) return null;
  return cents;
}

function formatPercent(partCents: number, totalCents: number): string {
  if (totalCents <= 0 || partCents <= 0) return '0%';
  const tenths = Math.round((partCents * 1000) / totalCents);
  if (tenths === 0) return '<0.1%';
  if (tenths % 10 === 0) return `${tenths / 10}%`;
  return `${(tenths / 10).toFixed(1)}%`;
}

function sortEntriesDesc(list: LedgerEntry[]): LedgerEntry[] {
  return [...list].sort((a, b) => {
    if (a.spentAt !== b.spentAt) return a.spentAt > b.spentAt ? -1 : 1;
    return b.id - a.id;
  });
}

function isDateInRange(dateStr: string, from?: string, to?: string): boolean {
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

function computeSummaryFromEntries(
  entries: LedgerEntry[],
  recentSources?: string[],
): LedgerSummary {
  let totalCents = 0;
  let firstDate: string | null = null;
  let lastDate: string | null = null;

  const catMap = new Map<string, { totalCents: number; count: number }>();
  const dayMap = new Map<string, { totalCents: number; count: number }>();

  for (const e of entries) {
    totalCents += e.amountCents;
    const date = e.spentAt.slice(0, 10);
    if (!firstDate || date < firstDate) firstDate = date;
    if (!lastDate || date > lastDate) lastDate = date;

    const cat = catMap.get(e.category);
    if (cat) {
      cat.totalCents += e.amountCents;
      cat.count += 1;
    } else {
      catMap.set(e.category, { totalCents: e.amountCents, count: 1 });
    }

    const day = dayMap.get(date);
    if (day) {
      day.totalCents += e.amountCents;
      day.count += 1;
    } else {
      dayMap.set(date, { totalCents: e.amountCents, count: 1 });
    }
  }

  const byCategory = Array.from(catMap.entries())
    .map(([category, v]) => ({
      category,
      total: v.totalCents / 100,
      totalCents: v.totalCents,
      count: v.count,
    }))
    .sort((a, b) => b.totalCents - a.totalCents || b.count - a.count || a.category.localeCompare(b.category));

  const byDay = Array.from(dayMap.entries())
    .map(([date, v]) => ({
      date,
      total: v.totalCents / 100,
      totalCents: v.totalCents,
      count: v.count,
    }))
    .sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0));

  return {
    total: totalCents / 100,
    totalCents,
    count: entries.length,
    byCategory,
    byDay,
    firstDate,
    lastDate,
    recentSources,
  };
}

// ============================================================
// Main Page
// ============================================================

export default function Ledger() {
  const initialNow = useMemo(() => nowKST(), []);
  const currentYear = initialNow.year;

  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [customFrom, setCustomFrom] = useState(() => monthRange(initialNow.year, initialNow.month).from);
  const [customTo, setCustomTo] = useState(() => initialNow.date);

  const [view, setView] = useState<ViewMode>('category');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  // 골라서 합계 보기(내역 탭): 켜면 줄을 눌러 고르고, 아래 막대에 고른 것·뺀 것 합계가 뜬다.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const toggleSelected = (id: number) => setSelectedIds(cur => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const endSelect = () => { setSelectMode(false); setSelectedIds(new Set()); };
  // 쓴 나라 필터(null = 전체). 기기에만 기억한다.
  const [countryFilter, setCountryFilterState] = useState<string | null>(() => {
    try { return localStorage.getItem(COUNTRY_FILTER_KEY) || null; } catch { return null; }
  });
  const setCountryFilter = (c: string | null) => {
    setCountryFilterState(c);
    try { if (c) localStorage.setItem(COUNTRY_FILTER_KEY, c); else localStorage.removeItem(COUNTRY_FILTER_KEY); } catch { /* 저장 못 해도 화면은 동작 */ }
  };
  const [expandedDates, setExpandedDates] = useState<Set<string>>(() => new Set());

  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadErrorMsg, setLoadErrorMsg] = useState<string>('');
  const [summary, setSummary] = useState<LedgerSummary | null>(null);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [recentSources, setRecentSources] = useState<string[]>([]);
  const [uploads, setUploads] = useState<LedgerUpload[]>([]);
  const [uploadingShot, setUploadingShot] = useState(false);
  const shotInputRef = useRef<HTMLInputElement>(null);
  const prevPendingIdsRef = useRef<Set<number>>(new Set());

  // 추가/수정 시트 + 삭제 확인
  const [sheetState, setSheetState] = useState<{ open: boolean; editing: LedgerEntry | null }>({
    open: false,
    editing: null,
  });
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<LedgerEntry | null>(null);

  const requestSeqRef = useRef(0);

  // 현재 선택된 기간 계산 (KST 기준)
  const activeRange = useMemo((): { from?: string; to?: string; label: string; invalidRange?: boolean } => {
    const now = nowKST();
    if (preset === 'this_month') {
      const r = monthRange(now.year, now.month);
      return { from: r.from, to: r.to, label: `${now.year}년 ${now.month}월` };
    }
    if (preset === 'last_month') {
      const prevYear = now.month === 1 ? now.year - 1 : now.year;
      const prevMonth = now.month === 1 ? 12 : now.month - 1;
      const r = monthRange(prevYear, prevMonth);
      return { from: r.from, to: r.to, label: `${prevYear}년 ${prevMonth}월` };
    }
    if (preset === 'all') {
      return { label: '전체 기간' };
    }
    const invalidRange = Boolean(customFrom && customTo && customFrom > customTo);
    const label = customFrom && customTo
      ? `${customFrom.replace(/-/g, '.')} ~ ${customTo.replace(/-/g, '.')}`
      : '직접 선택';
    return {
      from: customFrom || undefined,
      to: customTo || undefined,
      label,
      invalidRange,
    };
  }, [preset, customFrom, customTo]);

  const fetchData = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (activeRange.invalidRange) return;
      const seq = ++requestSeqRef.current;
      if (!opts?.silent) {
        setLoadStatus('loading');
        setLoadErrorMsg('');
      }
      try {
        const rangeParams = { from: activeRange.from, to: activeRange.to };
        const [sumRes, listRes] = await Promise.all([
          api.getLedgerSummary(rangeParams),
          api.getLedgerEntries(rangeParams),
        ]);
        if (seq !== requestSeqRef.current) return;
        setSummary(sumRes);
        setEntries(listRes.entries);
        if (Array.isArray(sumRes.recentSources)) {
          setRecentSources(sumRes.recentSources);
        }
        setLoadStatus('ready');
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (!opts?.silent) {
          setSummary(null);
          setEntries([]);
          setLoadErrorMsg(err instanceof ApiError ? err.message : '네트워크 상태를 확인해 주세요.');
          setLoadStatus('error');
        }
      }
    },
    [activeRange.from, activeRange.to, activeRange.invalidRange],
  );

  const fetchUploads = useCallback(async () => {
    try {
      const res = await api.getLedgerUploads();
      const list = res.uploads || [];
      const prevPending = prevPendingIdsRef.current;
      const finishedNow = list.filter(u => prevPending.has(u.id) && u.status === 'done');
      const erroredNow = list.filter(u => prevPending.has(u.id) && u.status === 'error');
      prevPendingIdsRef.current = new Set(list.filter(u => u.status === 'pending').map(u => u.id));
      setUploads(list);
      if (finishedNow.length > 0) {
        const ins = finishedNow.reduce((acc, u) => acc + u.insertedCount, 0);
        const skip = finishedNow.reduce((acc, u) => acc + u.skippedCount, 0);
        showToast(
          skip > 0
            ? `결제 스샷 분석 완료 · 신규 ${ins}건 등록 (중복 ${skip}건 제외)`
            : `결제 스샷 분석 완료 · 신규 ${ins}건 등록`,
          'info',
        );
        void fetchData({ silent: true });
      } else if (erroredNow.length > 0) {
        showToast('결제 스샷 자동 분석에 실패했어요. 다시 올려 주세요.', 'error');
      }
    } catch {
      /* ignore transient poll error */
    }
  }, [fetchData]);

  useEffect(() => {
    void fetchData();
    void fetchUploads();
  }, [fetchData, fetchUploads]);

  const hasPendingUpload = uploads.some(u => u.status === 'pending');
  useEffect(() => {
    if (!hasPendingUpload) return;
    const t = setInterval(() => {
      void fetchUploads();
    }, 10_000);
    return () => clearInterval(t);
  }, [hasPendingUpload, fetchUploads]);

  const handleUploadShots = async (files: FileList | null) => {
    if (!files || files.length === 0 || uploadingShot) return;
    setUploadingShot(true);
    let ok = 0;
    let fail = 0;
    try {
      for (const file of Array.from(files)) {
        try {
          const { upload } = await api.uploadLedgerScreenshot(file);
          prevPendingIdsRef.current.add(upload.id);
          ok++;
        } catch {
          fail++;
        }
      }
      if (ok > 0) {
        showToast(
          fail > 0
            ? `스샷 ${ok}장 올렸어요 (${fail}장 실패). 중복 제거 후 자동 등록됩니다.`
            : `스샷 ${ok}장 올렸어요. 잠시 뒤 중복 제거 후 자동 등록됩니다.`,
          'info',
        );
        await fetchUploads();
      } else {
        showToast('스크린샷을 올리지 못했어요.', 'error');
      }
    } finally {
      setUploadingShot(false);
      if (shotInputRef.current) shotInputRef.current.value = '';
    }
  };

  const handleDeleteUpload = async (id: number) => {
    try {
      await api.deleteLedgerUpload(id);
      prevPendingIdsRef.current.delete(id);
      setUploads(cur => cur.filter(u => u.id !== id));
    } catch {
      showToast('업로드 기록을 지우지 못했어요.', 'error');
    }
  };

  // 이 기간에 쓴 나라들(많이 쓴 순, 싱가포르 먼저)
  const countries = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) m.set(e.country || DEFAULT_COUNTRY, (m.get(e.country || DEFAULT_COUNTRY) ?? 0) + e.amountCents);
    return Array.from(m.entries())
      .sort((a, b) => (a[0] === DEFAULT_COUNTRY ? -1 : b[0] === DEFAULT_COUNTRY ? 1 : b[1] - a[1]))
      .map(([c]) => c);
  }, [entries]);

  // 나라 필터를 건 목록·합계(필터가 없으면 서버 합계 그대로)
  const viewEntries = useMemo(
    () => (countryFilter ? entries.filter(e => (e.country || DEFAULT_COUNTRY) === countryFilter) : entries),
    [entries, countryFilter],
  );
  const viewSummary = useMemo(
    () => (countryFilter && summary ? computeSummaryFromEntries(viewEntries, summary.recentSources) : summary),
    [countryFilter, summary, viewEntries],
  );

  // 일평균 계산 (기간 안 첫 지출일 ~ 오늘 또는 기간 끝 기준)
  const dailyAvg = useMemo(() => {
    if (!viewSummary || viewSummary.count === 0 || !viewSummary.firstDate) return null;
    const today = nowKST().date;
    let endDate = activeRange.to ? (activeRange.to < today ? activeRange.to : today) : today;
    if (viewSummary.lastDate && viewSummary.lastDate > endDate) {
      endDate = viewSummary.lastDate;
    }
    const days = Math.max(1, diffCalendarDays(viewSummary.firstDate, endDate) + 1);
    const avgCents = Math.round(viewSummary.totalCents / days);
    return { days, avgCents };
  }, [viewSummary, activeRange.to]);

  // 날짜별 내역 맵
  const entriesByDate = useMemo(() => {
    const map = new Map<string, LedgerEntry[]>();
    for (const e of viewEntries) {
      const date = e.spentAt.slice(0, 10);
      const list = map.get(date);
      if (list) list.push(e);
      else map.set(date, [e]);
    }
    return map;
  }, [viewEntries]);

  // 주별 묶음 (월~일)
  const weekGroups = useMemo(() => {
    if (!viewSummary) return [];
    const groups: {
      key: string;
      label: string;
      totalCents: number;
      count: number;
      days: LedgerSummary['byDay'];
    }[] = [];

    for (const day of viewSummary.byDay) {
      const { weekStart, weekEnd } = getWeekRangeMonSun(day.date);
      const key = `${weekStart}_${weekEnd}`;
      let group = groups.find(g => g.key === key);
      if (!group) {
        group = {
          key,
          label: formatWeekHeaderRange(weekStart, weekEnd, currentYear),
          totalCents: 0,
          count: 0,
          days: [],
        };
        groups.push(group);
      }
      group.totalCents += day.totalCents;
      group.count += day.count;
      group.days.push(day);
    }
    return groups;
  }, [viewSummary, currentYear]);

  const maxCategoryCents = useMemo(
    () => (viewSummary && viewSummary.byCategory.length > 0 ? viewSummary.byCategory[0].totalCents : 0),
    [viewSummary],
  );

  const maxDayCents = useMemo(() => {
    if (!viewSummary || viewSummary.byDay.length === 0) return 0;
    let max = 0;
    for (const d of viewSummary.byDay) {
      if (d.totalCents > max) max = d.totalCents;
    }
    return max;
  }, [viewSummary]);

  // 내역 탭 필터 & 날짜별 묶음
  const filteredEntries = useMemo(() => {
    if (!categoryFilter) return viewEntries;
    return viewEntries.filter(e => e.category === categoryFilter);
  }, [viewEntries, categoryFilter]);

  const filteredTotalCents = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + e.amountCents, 0),
    [filteredEntries],
  );

  // 지금 보이는 내역 안에서만 센다(기간·나라·영역을 바꾸면 안 보이는 건 빠짐)
  const selection = useMemo(() => {
    let cents = 0, count = 0;
    for (const e of filteredEntries) if (selectedIds.has(e.id)) { cents += e.amountCents; count += 1; }
    return { cents, count, restCents: filteredTotalCents - cents, restCount: filteredEntries.length - count };
  }, [filteredEntries, selectedIds, filteredTotalCents]);

  useEffect(() => { if (view !== 'entries') endSelect(); }, [view]);

  const entryDateGroups = useMemo(() => {
    const groups: { date: string; totalCents: number; items: LedgerEntry[] }[] = [];
    for (const e of filteredEntries) {
      const date = e.spentAt.slice(0, 10);
      let g = groups.find(x => x.date === date);
      if (!g) {
        g = { date, totalCents: 0, items: [] };
        groups.push(g);
      }
      g.totalCents += e.amountCents;
      g.items.push(e);
    }
    return groups;
  }, [filteredEntries]);

  // 최근 출처 칩 목록 (서버 최근값 + 현재 화면 목록 결합)
  const mergedRecentSources = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of [...recentSources, ...entries.map(e => e.source)]) {
      const trimmed = s.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      if (out.length >= 8) break;
    }
    return out;
  }, [recentSources, entries]);

  // ---------- Optimistic 저장 / 수정 / 삭제 ----------

  const openAddSheet = () => setSheetState({ open: true, editing: null });
  const openEditSheet = (entry: LedgerEntry) => {
    if (entry.id < 0) return; // 낙관적 저장 진행 중인 임시 항목
    setSheetState({ open: true, editing: entry });
  };
  const closeSheet = useCallback(() => {
    setSheetState({ open: false, editing: null });
    setConfirmDeleteEntry(null);
  }, []);

  const handleSave = (payload: LedgerEntryInput, cents: number, editing: LedgerEntry | null) => {
    const prevEntries = entries;
    const prevSummary = summary;
    const prevSources = recentSources;

    closeSheet();

    const nextSources = payload.source?.trim()
      ? [payload.source.trim(), ...recentSources.filter(s => s !== payload.source!.trim())].slice(0, 8)
      : recentSources;

    const inActiveRange = isDateInRange(payload.spentAt.slice(0, 10), activeRange.from, activeRange.to);

    if (!editing) {
      // Optimistic Create
      const tempId = -Date.now();
      const nowStamp = `${nowKST().date} ${nowKST().time}:00`;
      const tempEntry: LedgerEntry = {
        id: tempId,
        spentAt: payload.spentAt,
        merchant: payload.merchant,
        category: payload.category,
        amount: cents / 100,
        amountCents: cents,
        source: payload.source ?? '',
        original: payload.original ?? null,
        memo: payload.memo ?? '',
        country: payload.country || DEFAULT_COUNTRY,
        createdAt: nowStamp,
        updatedAt: nowStamp,
      };

      if (loadStatus === 'ready') {
        const nextEntries = inActiveRange ? sortEntriesDesc([tempEntry, ...entries]) : entries;
        setEntries(nextEntries);
        setSummary(computeSummaryFromEntries(nextEntries, nextSources));
        setRecentSources(nextSources);
      }

      api.createLedgerEntry(payload)
        .then(created => {
          setEntries(cur => {
            const withoutTemp = cur.filter(e => e.id !== tempId);
            const next = inActiveRange ? sortEntriesDesc([created, ...withoutTemp]) : withoutTemp;
            setSummary(computeSummaryFromEntries(next, nextSources));
            return next;
          });
          if (!inActiveRange) {
            showToast('지출을 저장했어요 (선택한 기간 밖 날짜)', 'info');
          }
          void fetchData({ silent: true });
        })
        .catch(err => {
          setEntries(prevEntries);
          setSummary(prevSummary);
          setRecentSources(prevSources);
          showToast(err instanceof Error ? err.message : '지출을 저장하지 못했어요', 'error');
        });
      return;
    }

    // Optimistic Update
    const updatedOptimistic: LedgerEntry = {
      ...editing,
      spentAt: payload.spentAt,
      merchant: payload.merchant,
      category: payload.category,
      amount: cents / 100,
      amountCents: cents,
      source: payload.source ?? '',
      original: payload.original ?? null,
      memo: payload.memo ?? '',
      country: payload.country || DEFAULT_COUNTRY,
    };

    const nextEntries = inActiveRange
      ? sortEntriesDesc(entries.map(e => (e.id === editing.id ? updatedOptimistic : e)))
      : entries.filter(e => e.id !== editing.id);

    setEntries(nextEntries);
    setSummary(computeSummaryFromEntries(nextEntries, nextSources));
    setRecentSources(nextSources);

    api.updateLedgerEntry(editing.id, payload)
      .then(saved => {
        setEntries(cur => {
          const next = inActiveRange
            ? sortEntriesDesc(cur.map(e => (e.id === editing.id ? saved : e)))
            : cur.filter(e => e.id !== editing.id);
          setSummary(computeSummaryFromEntries(next, nextSources));
          return next;
        });
        void fetchData({ silent: true });
      })
      .catch(err => {
        setEntries(prevEntries);
        setSummary(prevSummary);
        setRecentSources(prevSources);
        showToast(err instanceof Error ? err.message : '지출을 수정하지 못했어요', 'error');
      });
  };

  const handleConfirmDelete = (target: LedgerEntry) => {
    const prevEntries = entries;
    const prevSummary = summary;

    setConfirmDeleteEntry(null);
    closeSheet();

    const nextEntries = entries.filter(e => e.id !== target.id);
    setEntries(nextEntries);
    setSummary(computeSummaryFromEntries(nextEntries, recentSources));

    api.deleteLedgerEntry(target.id)
      .then(() => {
        showToast('지출을 삭제했어요', 'info');
        void fetchData({ silent: true });
      })
      .catch(err => {
        setEntries(prevEntries);
        setSummary(prevSummary);
        showToast(err instanceof Error ? err.message : '지출을 삭제하지 못했어요', 'error');
      });
  };

  const toggleDayExpand = (date: string) => {
    setExpandedDates(prev => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const activeViewIndex = VIEW_TABS.findIndex(t => t.value === view);

  return (
    <div className={styles.layout}>
      {/* Header */}
      <header className={styles.pageHeader}>
        <div className={styles.headerLeft}>
          <Link to="/all" className={styles.backBtn} aria-label="전체로 돌아가기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </Link>
          <h1 className={styles.pageTitle}>가계부</h1>
        </div>
        <div className={styles.headerRight}>
          <input
            ref={shotInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={e => void handleUploadShots(e.target.files)}
          />
          <button
            type="button"
            className={styles.uploadShotBtn}
            disabled={uploadingShot}
            onClick={() => shotInputRef.current?.click()}
          >
            {uploadingShot ? '올리는 중…' : '스샷 올리기'}
          </button>
          <span className={styles.currencyTag}>SGD 지출</span>
        </div>
      </header>

      {uploads.length > 0 && (
        <section className={styles.uploadBox} aria-label="결제 스샷 자동 분석 현황">
          <div className={styles.uploadBoxTitle}>결제 스샷 자동 등록</div>
          <div className={styles.uploadList}>
            {uploads.slice(0, 5).map(u => {
              const dt = u.createdAt.slice(5, 16).replace('-', '/');
              return (
                <div key={u.id} className={styles.uploadRow}>
                  <span className={styles.uploadDate}>{dt}</span>
                  {u.status === 'pending' && (
                    <span className={styles.uploadBadgePending}>분석 대기</span>
                  )}
                  {u.status === 'done' && (
                    <span className={styles.uploadBadgeDone}>
                      신규 {u.insertedCount}건{u.skippedCount > 0 ? ` · 중복 ${u.skippedCount}건 제외` : ''}
                    </span>
                  )}
                  {u.status === 'error' && (
                    <span className={styles.uploadBadgeErr}>확인 필요</span>
                  )}
                  <button
                    type="button"
                    className={styles.uploadDelBtn}
                    aria-label="업로드 기록 삭제"
                    onClick={() => void handleDeleteUpload(u.id)}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Period Chips + Summary Hero */}
      <section className={styles.section} aria-label="기간 및 합계">
        <div className={styles.periodRow} role="radiogroup" aria-label="조회 기간">
          {([
            ['this_month', '이번 달'],
            ['last_month', '지난달'],
            ['all', '전체'],
            ['custom', '직접'],
          ] as [PeriodPreset, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={preset === key}
              className={`${styles.periodChip} ${preset === key ? styles.periodChipActive : ''}`}
              onClick={() => setPreset(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className={styles.customDateRow}>
            <label className={styles.customDateField}>
              <span className={styles.customDateLabel}>시작</span>
              <input
                type="date"
                className={styles.customDateInput}
                value={customFrom}
                onChange={e => setCustomFrom(e.target.value)}
              />
            </label>
            <span className={styles.customDateSep} aria-hidden="true">~</span>
            <label className={styles.customDateField}>
              <span className={styles.customDateLabel}>끝</span>
              <input
                type="date"
                className={styles.customDateInput}
                value={customTo}
                onChange={e => setCustomTo(e.target.value)}
              />
            </label>
            {activeRange.invalidRange && (
              <p className={styles.customDateWarn}>시작일이 끝일보다 늦어요.</p>
            )}
          </div>
        )}

        {(countries.length > 1 || countryFilter) && (
          <div className={styles.countryRow} role="radiogroup" aria-label="쓴 나라">
            <span className={styles.countryLabel}>어디서</span>
            {[null, ...countries, ...(countryFilter && !countries.includes(countryFilter) ? [countryFilter] : [])].map(c => (
              <button
                key={c ?? '__all'}
                type="button"
                role="radio"
                aria-checked={countryFilter === c}
                className={`${styles.periodChip} ${countryFilter === c ? styles.periodChipActive : ''}`}
                onClick={() => setCountryFilter(c)}
              >
                {c ? `${c}만` : '모든 나라'}
              </button>
            ))}
          </div>
        )}

        {loadStatus === 'loading' && <div className={styles.skeletonHero} aria-busy="true" />}

        {loadStatus === 'ready' && viewSummary && (
          <div className={styles.heroCard}>
            <div className={styles.heroCaption}>
              <span>{activeRange.label}{countryFilter ? ` · ${countryFilter}` : ''}</span>
              {preset === 'all' && viewSummary.firstDate && viewSummary.lastDate && (
                <span>
                  {viewSummary.firstDate.replace(/-/g, '.')} ~ {viewSummary.lastDate.replace(/-/g, '.')}
                </span>
              )}
            </div>
            <div className={styles.heroTotal}>{formatSgdCents(viewSummary.totalCents)}</div>
            <div className={styles.heroMeta}>
              {viewSummary.count > 0 && dailyAvg ? (
                <>
                  <span className={styles.heroMetaStrong}>{viewSummary.count}건</span>
                  {' · 하루 평균 '}
                  <span className={styles.heroMetaStrong}>{formatSgdCents(dailyAvg.avgCents)}</span>
                </>
              ) : (
                '0건 · 기록된 지출이 없어요'
              )}
            </div>
          </div>
        )}
      </section>

      {/* View Switcher Pill */}
      <div className={styles.segmentWrap}>
        <div className={styles.segmentTrack} role="tablist" aria-label="보기 전환">
          {VIEW_TABS.map(tab => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={view === tab.value}
              className={`${styles.segmentBtn} ${view === tab.value ? styles.segmentBtnActive : ''}`}
              onClick={() => setView(tab.value)}
            >
              {tab.label}
            </button>
          ))}
          <div
            className={styles.segmentIndicator}
            style={{ transform: `translateX(${activeViewIndex * 100}%)` }}
          />
        </div>
      </div>

      {/* Main Content */}
      <div className={styles.content}>
        {loadStatus === 'loading' && <div className={styles.skeletonList} aria-busy="true" />}

        {loadStatus === 'error' && (
          <div className={styles.stateCard} role="alert">
            <div className={`${styles.stateIcon} ${styles.stateIconError}`} aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9.5" />
                <path d="M12 7.5v5.5M12 16.5h.01" />
              </svg>
            </div>
            <p className={styles.stateTitle}>가계부를 불러오지 못했어요</p>
            <p className={styles.stateDesc}>{loadErrorMsg || '잠시 후 다시 시도해 주세요.'}</p>
            <button type="button" className={styles.stateBtn} onClick={() => void fetchData()}>
              다시 시도
            </button>
          </div>
        )}

        {loadStatus === 'ready' && viewSummary && viewSummary.count === 0 && (
          <div className={styles.stateCard}>
            <div className={styles.stateIcon} aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="15" rx="3" />
                <path d="M3 10h18M7 14.5h4M16 14.5h2" />
              </svg>
            </div>
            <p className={styles.stateTitle}>
              {countryFilter
                ? `이 기간에 ${countryFilter}에서 쓴 지출이 없어요`
                : preset === 'all' ? '아직 기록된 지출이 없어요' : '이 기간에는 지출이 없어요'}
            </p>
            <p className={styles.stateDesc}>오른쪽 아래 + 버튼으로 SGD 지출을 바로 기록할 수 있어요.</p>
            <button type="button" className={styles.stateBtn} onClick={openAddSheet}>
              지출 추가
            </button>
          </div>
        )}

        {/* 1) 영역별 */}
        {loadStatus === 'ready' && viewSummary && viewSummary.count > 0 && view === 'category' && (
          <div className={styles.card}>
            {viewSummary.byCategory.map(cat => {
              const color = categoryColor(cat.category);
              const barPct = maxCategoryCents > 0 ? Math.max(2, Math.round((cat.totalCents / maxCategoryCents) * 100)) : 0;
              return (
                <button
                  key={cat.category}
                  type="button"
                  className={styles.catRow}
                  onClick={() => {
                    setCategoryFilter(cat.category);
                    setView('entries');
                  }}
                >
                  <div className={styles.catTop}>
                    <span className={styles.catLeft}>
                      <span className={styles.catDot} style={{ background: color }} aria-hidden="true" />
                      <span className={styles.catName}>{cat.category}</span>
                      <span className={styles.catCount}>{cat.count}건</span>
                    </span>
                    <span className={styles.catRight}>
                      <span className={styles.catAmount}>{formatSgdCents(cat.totalCents)}</span>
                      <span className={styles.catPct}>{formatPercent(cat.totalCents, viewSummary.totalCents)}</span>
                    </span>
                  </div>
                  <div className={styles.barTrack} aria-hidden="true">
                    <div className={styles.barFill} style={{ width: `${barPct}%`, background: color }} />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* 2) 날짜별 (주별 합계 머리글 + 펼침) */}
        {loadStatus === 'ready' && viewSummary && viewSummary.count > 0 && view === 'day' && (
          <div>
            {weekGroups.map(week => (
              <div key={week.key} className={styles.weekGroup}>
                <div className={styles.weekHeader}>
                  <span className={styles.weekRange}>{week.label}</span>
                  <span className={styles.weekSum}>
                    {week.count}건 · {formatSgdCents(week.totalCents)}
                  </span>
                </div>
                <div className={styles.card}>
                  {week.days.map(day => {
                    const isOpen = expandedDates.has(day.date);
                    const barPct = maxDayCents > 0 ? Math.max(2, Math.round((day.totalCents / maxDayCents) * 100)) : 0;
                    const dayItems = entriesByDate.get(day.date) ?? [];
                    return (
                      <div key={day.date} className={styles.dayBlock}>
                        <button
                          type="button"
                          className={styles.dayRow}
                          aria-expanded={isOpen}
                          onClick={() => toggleDayExpand(day.date)}
                        >
                          <div className={styles.dayTop}>
                            <span className={styles.dayLeft}>
                              <span className={styles.dayDate}>{formatDayLabel(day.date, currentYear)}</span>
                              <span className={styles.dayCount}>{day.count}건</span>
                            </span>
                            <span className={styles.dayRight}>
                              <span className={styles.dayAmount}>{formatSgdCents(day.totalCents)}</span>
                              <svg
                                className={`${styles.dayChevron} ${isOpen ? styles.dayChevronOpen : ''}`}
                                width="16"
                                height="16"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M6 9l6 6 6-6" />
                              </svg>
                            </span>
                          </div>
                          <div className={styles.barTrack} aria-hidden="true">
                            <div className={`${styles.barFill} ${styles.dayBarFill}`} style={{ width: `${barPct}%` }} />
                          </div>
                        </button>

                        {isOpen && dayItems.length > 0 && (
                          <div className={styles.dayEntriesWrap}>
                            {dayItems.map(item => (
                              <EntryItemRow
                                key={item.id}
                                entry={item}
                                compact
                                onClick={() => openEditSheet(item)}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 3) 내역 */}
        {loadStatus === 'ready' && viewSummary && viewSummary.count > 0 && view === 'entries' && (
          <div className={selectMode ? styles.entriesSelecting : undefined}>
            <div className={styles.selectToolbar}>
              <span className={styles.selectHint}>
                {selectMode ? '합계에 넣을 건을 눌러 고르세요' : `${filteredEntries.length}건`}
              </span>
              <button
                type="button"
                className={`${styles.periodChip} ${selectMode ? styles.periodChipActive : ''}`}
                aria-pressed={selectMode}
                onClick={() => (selectMode ? endSelect() : setSelectMode(true))}
              >
                {selectMode ? '고르기 끝' : '골라서 합계'}
              </button>
            </div>
            {categoryFilter && (
              <div className={styles.filterBar}>
                <span className={styles.filterInfo}>
                  <span className={styles.catDot} style={{ background: categoryColor(categoryFilter) }} aria-hidden="true" />
                  <span>{categoryFilter}</span>
                  <span className={styles.filterMeta}>
                    {filteredEntries.length}건 · {formatSgdCents(filteredTotalCents)}
                  </span>
                </span>
                <button
                  type="button"
                  className={styles.filterClearBtn}
                  onClick={() => setCategoryFilter(null)}
                >
                  전체 보기
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}

            {filteredEntries.length === 0 ? (
              <div className={styles.stateCard}>
                <p className={styles.stateTitle}>'{categoryFilter}' 내역이 없어요</p>
                <p className={styles.stateDesc}>이 기간에는 해당 영역의 지출이 없어요.</p>
                <button type="button" className={styles.stateBtn} onClick={() => setCategoryFilter(null)}>
                  필터 해제
                </button>
              </div>
            ) : (
              entryDateGroups.map(group => (
                <div key={group.date} className={styles.dateGroup}>
                  <div className={styles.dateHeader}>
                    <span className={styles.dateHeaderLabel}>{formatDayLabel(group.date, currentYear)}</span>
                    <span className={styles.dateHeaderSum}>{formatSgdCents(group.totalCents)}</span>
                  </div>
                  <div className={styles.card}>
                    {group.items.map(entry => (
                      <EntryItemRow
                        key={entry.id}
                        entry={entry}
                        selectable={selectMode}
                        selected={selectedIds.has(entry.id)}
                        onClick={() => (selectMode ? toggleSelected(entry.id) : openEditSheet(entry))}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {selectMode && view === 'entries' && (
        <div className={styles.selectBar} role="status" aria-live="polite">
          <div className={styles.selectBarRow}>
            <span className={styles.selectBarLabel}>고른 {selection.count}건</span>
            <span className={styles.selectBarValue}>{formatSgdCents(selection.cents)}</span>
          </div>
          <div className={styles.selectBarRow}>
            <span className={styles.selectBarLabelSub}>고른 것 빼면 {selection.restCount}건</span>
            <span className={styles.selectBarValueSub}>{formatSgdCents(selection.restCents)}</span>
          </div>
          <div className={styles.selectBarActions}>
            <button type="button" className={styles.selectBarBtn} onClick={() => setSelectedIds(new Set(filteredEntries.map(e => e.id)))}>
              모두 고르기
            </button>
            <button type="button" className={styles.selectBarBtn} onClick={() => setSelectedIds(new Set())} disabled={selection.count === 0}>
              모두 풀기
            </button>
          </div>
        </div>
      )}

      {/* FAB '+' */}
      {!selectMode && <button
        type="button"
        className={styles.fab}
        onClick={openAddSheet}
        aria-label="지출 추가"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>}

      {/* Add / Edit Bottom Sheet */}
      {sheetState.open && (
        <EntrySheet
          editing={sheetState.editing}
          recentSources={mergedRecentSources}
          countryOptions={Array.from(new Set([...BASE_COUNTRIES, ...countries]))}
          defaultCountry={countryFilter ?? DEFAULT_COUNTRY}
          onClose={closeSheet}
          onSave={handleSave}
          onRequestDelete={entry => setConfirmDeleteEntry(entry)}
        />
      )}

      {/* Delete Confirmation Dialog */}
      {confirmDeleteEntry && (
        <DeleteConfirmDialog
          entry={confirmDeleteEntry}
          onCancel={() => setConfirmDeleteEntry(null)}
          onConfirm={() => handleConfirmDelete(confirmDeleteEntry)}
        />
      )}
    </div>
  );
}

// ============================================================
// Entry Row Component
// ============================================================

function EntryItemRow({
  entry,
  compact,
  selectable,
  selected,
  onClick,
}: {
  entry: LedgerEntry;
  compact?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onClick: () => void;
}) {
  const timePart = entry.spentAt.slice(11, 16);
  const showTime = timePart && timePart !== '00:00';
  const metaParts: string[] = [];
  if (showTime) metaParts.push(timePart);
  if (entry.country && entry.country !== DEFAULT_COUNTRY) metaParts.push(entry.country);
  if (entry.source) metaParts.push(entry.source);
  if (entry.original) metaParts.push(entry.original);

  return (
    <button
      type="button"
      className={`${styles.entryRow} ${compact ? styles.entryRowCompact : ''} ${entry.id < 0 ? styles.entryRowPending : ''} ${selected ? styles.entryRowSelected : ''}`}
      onClick={onClick}
      disabled={entry.id < 0}
      aria-pressed={selectable ? !!selected : undefined}
    >
      {selectable && (
        <span className={`${styles.checkCircle} ${selected ? styles.checkCircleOn : ''}`} aria-hidden="true">
          {selected && (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          )}
        </span>
      )}
      <div className={styles.entryMain}>
        <span className={styles.entryMerchant}>{entry.merchant}</span>
        <div className={styles.entryMeta}>
          <span className={styles.entryCatChip}>
            <span
              className={styles.entryCatDot}
              style={{ background: categoryColor(entry.category) }}
              aria-hidden="true"
            />
            {entry.category}
          </span>
          {metaParts.length > 0 && (
            <span className={styles.entrySubText}>{metaParts.join(' · ')}</span>
          )}
        </div>
        {entry.memo && <span className={styles.entryMemo}>{entry.memo}</span>}
      </div>
      <span className={styles.entryAmount}>{formatSgdCents(entry.amountCents)}</span>
    </button>
  );
}

// ============================================================
// Add / Edit Bottom Sheet
// ============================================================

function EntrySheet({
  editing,
  recentSources,
  countryOptions,
  defaultCountry,
  onClose,
  onSave,
  onRequestDelete,
}: {
  editing: LedgerEntry | null;
  recentSources: string[];
  countryOptions: string[];
  defaultCountry: string;
  onClose: () => void;
  onSave: (payload: LedgerEntryInput, cents: number, editing: LedgerEntry | null) => void;
  onRequestDelete: (entry: LedgerEntry) => void;
}) {
  useBackClose(true, onClose, 'ledger-sheet');

  const initialKst = useMemo(() => nowKST(), []);
  const [date, setDate] = useState(() => (editing ? editing.spentAt.slice(0, 10) : initialKst.date));
  const [time, setTime] = useState(() => {
    if (!editing) return initialKst.time;
    const t = editing.spentAt.slice(11, 16);
    return t === '00:00' ? '' : t;
  });
  const [merchant, setMerchant] = useState(() => editing?.merchant ?? '');
  const [amountText, setAmountText] = useState(() =>
    editing ? centsToInputValue(editing.amountCents) : '',
  );
  const [category, setCategory] = useState(() => editing?.category ?? '장보기');
  const [source, setSource] = useState(() => editing?.source ?? '');
  const [original, setOriginal] = useState(() => editing?.original ?? '');
  const [memo, setMemo] = useState(() => editing?.memo ?? '');
  const [country, setCountry] = useState(() => editing?.country || defaultCountry);
  const countryChips = countryOptions.includes(country) ? countryOptions : [...countryOptions, country];
  const [formError, setFormError] = useState('');

  // 목록에 없는 사용자 정의 카테고리를 수정할 때도 칩으로 선택 상태 유지
  const categoryOptions = useMemo(() => {
    const base: string[] = [...LEDGER_CATEGORIES];
    if (category && !base.includes(category)) {
      base.push(category);
    }
    return base;
  }, [category]);

  const handleAmountChange = (value: string) => {
    setFormError('');
    // 숫자와 소수점 1개(최대 소수 둘째 자리)만 허용
    const sanitized = value.replace(/[^0-9.]/g, '');
    const parts = sanitized.split('.');
    if (parts.length > 2) return;
    if (parts[1] !== undefined && parts[1].length > 2) return;
    setAmountText(sanitized);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedMerchant = merchant.trim();
    if (!trimmedMerchant) {
      setFormError('가맹점을 입력해 주세요.');
      return;
    }
    const cents = parseInputToCents(amountText);
    if (cents === null) {
      setFormError('0보다 큰 SGD 금액을 입력해 주세요.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFormError('날짜를 선택해 주세요.');
      return;
    }
    const hhmm = /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
    const spentAt = `${date} ${hhmm}`;

    const payload: LedgerEntryInput = {
      spentAt,
      merchant: trimmedMerchant,
      category: category.trim() || '기타',
      amount: cents / 100,
      source: source.trim(),
      original: original.trim() || null,
      memo: memo.trim(),
      country,
    };
    onSave(payload, cents, editing);
  };

  return createPortal(
    <div className={styles.sheetOverlay} data-no-tab-swipe>
      <div className={styles.sheetBackdrop} onClick={onClose} />
      <form
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={editing ? '지출 수정' : '지출 추가'}
        onSubmit={handleSubmit}
      >
        <div className={styles.sheetHeader}>
          <button type="button" className={styles.sheetClose} onClick={onClose} aria-label="닫기">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
          <span className={styles.sheetTitle}>{editing ? '지출 수정' : '지출 추가'}</span>
          <button type="submit" className={styles.sheetSaveBtn}>
            저장
          </button>
        </div>

        <div className={styles.sheetBody}>
          {formError && <p className={styles.formError} role="alert">{formError}</p>}

          {/* 금액 */}
          <label className={styles.field}>
            <span className={styles.fieldLabel}>금액 (SGD)</span>
            <div className={styles.amountBox}>
              <span className={styles.amountPrefix}>S$</span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className={styles.amountInput}
                placeholder="0.00"
                value={amountText}
                onChange={e => handleAmountChange(e.target.value)}
                autoFocus={!editing}
              />
            </div>
          </label>

          {/* 가맹점 */}
          <label className={styles.field}>
            <span className={styles.fieldLabel}>가맹점</span>
            <input
              type="text"
              className={styles.textInput}
              placeholder="예: Sample Mart"
              maxLength={200}
              value={merchant}
              onChange={e => { setFormError(''); setMerchant(e.target.value); }}
            />
          </label>

          {/* 영역 칩 */}
          <div className={styles.field}>
            <span className={styles.fieldLabel}>영역</span>
            <div className={styles.chipGrid} role="radiogroup" aria-label="영역 선택">
              {categoryOptions.map(cat => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`${styles.catChip} ${active ? styles.catChipActive : ''}`}
                    onClick={() => setCategory(cat)}
                  >
                    <span
                      className={styles.entryCatDot}
                      style={{ background: categoryColor(cat) }}
                      aria-hidden="true"
                    />
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 쓴 나라 */}
          <div className={styles.field}>
            <span className={styles.fieldLabel}>쓴 나라</span>
            <div className={styles.chipGrid} role="radiogroup" aria-label="쓴 나라 선택">
              {countryChips.map(c => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={country === c}
                  className={`${styles.sourceChip} ${country === c ? styles.sourceChipActive : ''}`}
                  onClick={() => setCountry(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {/* 날짜·시간 (KST) */}
          <div className={styles.field}>
            <div className={styles.fieldLabel}>
              <span>날짜 · 시간 (KST)</span>
              {time && (
                <button type="button" className={styles.clearTimeBtn} onClick={() => setTime('')}>
                  시간 비우기
                </button>
              )}
            </div>
            <div className={styles.dateTimeGrid}>
              <input
                type="date"
                className={styles.dateTimeInput}
                aria-label="지출 날짜"
                value={date}
                onChange={e => setDate(e.target.value)}
              />
              <input
                type="time"
                className={styles.dateTimeInput}
                aria-label="지출 시간"
                value={time}
                onChange={e => setTime(e.target.value)}
              />
            </div>
          </div>

          {/* 출처 */}
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="ledger-source-input">
              <span>출처</span>
              <span className={styles.fieldOptional}>선택</span>
            </label>
            {recentSources.length > 0 && (
              <div className={styles.chipGrid}>
                {recentSources.map(s => (
                  <button
                    key={s}
                    type="button"
                    className={`${styles.sourceChip} ${source === s ? styles.sourceChipActive : ''}`}
                    onClick={() => setSource(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <input
              id="ledger-source-input"
              type="text"
              className={styles.textInput}
              placeholder="예: 카드, SGD 지갑"
              maxLength={100}
              value={source}
              onChange={e => setSource(e.target.value)}
            />
          </div>

          {/* 원래 표기 */}
          <label className={styles.field}>
            <span className={styles.fieldLabel}>
              <span>원래 표기</span>
              <span className={styles.fieldOptional}>선택</span>
            </span>
            <input
              type="text"
              className={styles.textInput}
              placeholder="예: 10.00 USD, 5,000원"
              maxLength={100}
              value={original}
              onChange={e => setOriginal(e.target.value)}
            />
          </label>

          {/* 메모 */}
          <label className={styles.field}>
            <span className={styles.fieldLabel}>
              <span>메모</span>
              <span className={styles.fieldOptional}>선택</span>
            </span>
            <textarea
              className={styles.textareaInput}
              rows={2}
              maxLength={500}
              placeholder="메모를 남길 수 있어요"
              value={memo}
              onChange={e => setMemo(e.target.value)}
            />
          </label>

          {/* 수정 시 삭제 버튼 */}
          {editing && (
            <div className={styles.deleteSection}>
              <button
                type="button"
                className={styles.deleteTrigger}
                onClick={() => onRequestDelete(editing)}
              >
                이 지출 삭제
              </button>
            </div>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}

// ============================================================
// Delete Confirm Dialog
// ============================================================

function DeleteConfirmDialog({
  entry,
  onCancel,
  onConfirm,
}: {
  entry: LedgerEntry;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useBackClose(true, onCancel, 'ledger-confirm');

  return createPortal(
    <div className={styles.confirmOverlay} data-no-tab-swipe>
      <div className={styles.sheetBackdrop} onClick={onCancel} />
      <div className={styles.confirmDialog} role="alertdialog" aria-modal="true" aria-label="지출 삭제 확인">
        <div className={styles.confirmTitle}>이 지출을 삭제할까요?</div>
        <div className={styles.confirmMessage}>
          {entry.merchant} · {formatSgdCents(entry.amountCents)}
        </div>
        <div className={styles.confirmActions}>
          <button type="button" className={styles.confirmCancel} onClick={onCancel}>
            취소
          </button>
          <button type="button" className={styles.confirmDanger} onClick={onConfirm}>
            삭제
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
