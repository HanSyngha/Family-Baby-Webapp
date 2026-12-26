import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, type User, type CalendarEvent, type CalendarEventTag } from '../api';
import { useBackClose } from '../hooks/useBackClose';
import GoogleMark from '../components/ui/GoogleMark';
import styles from './Calendar.module.css';

interface Props {
  user: User;
  embedded?: boolean;
  title?: string;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const GOOGLE_EVENT_COLOR = '#1A73E8';

const EVENT_COLORS = [
  'var(--color-primary)', // Peanut Primary
  '#FF3B30', // Red
  '#FF9F0A', // Orange
  '#FFCC00', // Yellow
  '#34C759', // Green
  '#5856D6', // Purple
  '#AF52DE', // Magenta
  '#00C7BE', // Teal
];

const RECURRENCE_OPTIONS: { value: string; label: string }[] = [
  { value: 'none', label: '반복 안함' },
  { value: 'daily', label: '매일' },
  { value: 'weekly', label: '매주' },
  { value: 'monthly', label: '매월' },
  { value: 'yearly', label: '매년' },
];

const REMINDER_OPTIONS: { value: number; label: string }[] = [
  { value: 10, label: '10분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 1440, label: '1일 전' },
];

function pad(n: number) { return n.toString().padStart(2, '0'); }

/** "YYYY-MM-DD HH:MM:SS" / "YYYY-MM-DD"를 iOS Safari에서도 안전하게 로컬 Date로 파싱 */
function parseDateTime(str: string): Date {
  const [datePart, timePart = '00:00:00'] = str.trim().split(/[ T]/);
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh = 0, mm = 0, ss = 0] = timePart.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, ss);
}

function toLocalDateStr(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toLocalTimeStr(d: Date) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateKR(dateStr: string) {
  const d = parseDateTime(dateStr);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
}

function formatTimeKR(dateStr: string) {
  const d = parseDateTime(dateStr);
  const h = d.getHours();
  const m = d.getMinutes();
  const ampm = h < 12 ? '오전' : '오후';
  const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${ampm} ${hour}:${pad(m)}`;
}

const CSS_VAR_FALLBACK_HEX: Record<string, string> = {
  'var(--color-primary)': '#A24B20',
  'var(--color-primary-soft)': '#C2653A',
  'var(--color-accent)': '#C98A2B',
  'var(--color-danger)': '#FF3B30',
  'var(--color-warning)': '#FF9F0A',
  'var(--color-success)': '#34C759',
  'var(--color-info)': '#2F6FD0',
};

function parseColorRgb(color: string): [number, number, number] | null {
  const trimmed = color.trim();
  const resolved = CSS_VAR_FALLBACK_HEX[trimmed] || trimmed;
  const hex = resolved.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = resolved.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

/** 배경색 상대 휘도를 계산해 대비가 높은 막대 텍스트 색(흰/검정)을 자동 선택한다. */
function getContrastTextColor(bgColor?: string): string {
  const rgb = parseColorRgb(bgColor || '#A24B20');
  if (!rgb) return '#FFFFFF';
  const [r, g, b] = rgb.map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.34 ? '#1C150E' : '#FFFFFF';
}

interface CalendarDensity {
  maxLanes: number;
  showTime: boolean;
}

function computeCalendarDensity(viewportWidth: number, gridWidth?: number): CalendarDensity {
  const maxLanes = viewportWidth >= 1200 ? 4 : viewportWidth >= 768 ? 3 : 2;
  // 칸 폭이 약 80px 이상(그리드 폭 ≥ 560px)일 때만 시작 시각(예: 10:30)을 붙이고,
  // 좁은 화면(모바일·사이드바 포함 768px 등)에선 생략해 일정 제목이 잘리지 않고 읽히게 한다.
  const effectiveWidth = gridWidth && gridWidth > 0 ? gridWidth : viewportWidth;
  return { maxLanes, showTime: effectiveWidth >= 560 };
}

interface DayCellInfo {
  date: Date;
  dateStr: string;
  isCurrentMonth: boolean;
}

interface WeekEventBar {
  key: string;
  event: CalendarEvent;
  startCol: number;
  endCol: number;
  span: number;
  lane: number;
  continuesLeft: boolean;
  continuesRight: boolean;
  isOtherMonthOnly: boolean;
  startTimeLabel: string;
}

interface WeekRowLayout {
  weekKey: string;
  days: DayCellInfo[];
  visibleBars: WeekEventBar[];
  hiddenCounts: number[];
  hasOverflow: boolean;
}

function buildWeekLayouts(
  days: { date: Date; isCurrentMonth: boolean }[],
  events: CalendarEvent[],
  maxLanes: number,
): WeekRowLayout[] {
  const normalizedEvents = events.map((ev, idx) => {
    const startDt = parseDateTime(ev.startAt);
    const startStr = ev.instanceDate || toLocalDateStr(startDt);
    const rawEndStr = toLocalDateStr(parseDateTime(ev.endAt));
    const endStr = rawEndStr && rawEndStr >= startStr ? rawEndStr : startStr;
    return {
      ev,
      idx,
      startStr,
      endStr,
      startTimeLabel: ev.allDay ? '' : toLocalTimeStr(startDt),
    };
  });

  const weeks: WeekRowLayout[] = [];
  for (let w = 0; w < days.length; w += 7) {
    const weekDays: DayCellInfo[] = days.slice(w, w + 7).map(d => ({
      date: d.date,
      dateStr: toLocalDateStr(d.date),
      isCurrentMonth: d.isCurrentMonth,
    }));
    if (weekDays.length === 0) continue;

    const weekStartStr = weekDays[0].dateStr;
    const weekEndStr = weekDays[weekDays.length - 1].dateStr;
    const colIndexByDate = new Map<string, number>();
    weekDays.forEach((d, c) => colIndexByDate.set(d.dateStr, c));

    const segments: Omit<WeekEventBar, 'lane'>[] = [];
    for (const item of normalizedEvents) {
      if (item.startStr > weekEndStr || item.endStr < weekStartStr) continue;
      const segStartStr = item.startStr < weekStartStr ? weekStartStr : item.startStr;
      const segEndStr = item.endStr > weekEndStr ? weekEndStr : item.endStr;
      const startCol = colIndexByDate.get(segStartStr);
      const endCol = colIndexByDate.get(segEndStr);
      if (startCol === undefined || endCol === undefined) continue;

      let isOtherMonthOnly = true;
      for (let c = startCol; c <= endCol; c++) {
        if (weekDays[c].isCurrentMonth) { isOtherMonthOnly = false; break; }
      }

      segments.push({
        key: `${item.ev.id}-${item.ev.instanceDate || item.ev.startAt}-${item.idx}-${weekStartStr}`,
        event: item.ev,
        startCol,
        endCol,
        span: endCol - startCol + 1,
        continuesLeft: item.startStr < weekStartStr,
        continuesRight: item.endStr > weekEndStr,
        isOtherMonthOnly,
        startTimeLabel: item.startTimeLabel,
      });
    }

    // 여러 날 이어지는 막대를 상단 줄에 먼저 배치해 같은 주에서 줄 높이가 흔들리지 않고
    // 중간 날짜가 비는 현상을 최소화한다. 같은 길이면 이어짐·시작 열·종일·시작 시각 순.
    segments.sort((a, b) => {
      if (a.span !== b.span) return b.span - a.span;
      if (a.continuesLeft !== b.continuesLeft) return a.continuesLeft ? -1 : 1;
      if (a.startCol !== b.startCol) return a.startCol - b.startCol;
      if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
      const timeDiff = a.event.startAt.localeCompare(b.event.startAt);
      if (timeDiff !== 0) return timeDiff;
      return a.event.id - b.event.id;
    });

    const laneOccupied: boolean[][] = [];
    const placed: WeekEventBar[] = [];
    for (const seg of segments) {
      let lane = 0;
      while (true) {
        if (!laneOccupied[lane]) laneOccupied[lane] = Array(7).fill(false);
        let conflict = false;
        for (let c = seg.startCol; c <= seg.endCol; c++) {
          if (laneOccupied[lane][c]) { conflict = true; break; }
        }
        if (!conflict) break;
        lane++;
      }
      for (let c = seg.startCol; c <= seg.endCol; c++) {
        laneOccupied[lane][c] = true;
      }
      placed.push({ ...seg, lane });
    }

    const visibleBars = placed.filter(bar => bar.lane < maxLanes);
    const hiddenCounts = Array(7).fill(0);
    for (const bar of placed) {
      if (bar.lane < maxLanes) continue;
      for (let c = bar.startCol; c <= bar.endCol; c++) {
        hiddenCounts[c]++;
      }
    }

    weeks.push({
      weekKey: weekStartStr,
      days: weekDays,
      visibleBars,
      hiddenCounts,
      hasOverflow: hiddenCounts.some(n => n > 0),
    });
  }

  return weeks;
}

function getMonthDays(year: number, month: number): { date: Date; isCurrentMonth: boolean }[] {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startDay = firstDay.getDay();
  const days: { date: Date; isCurrentMonth: boolean }[] = [];

  for (let i = startDay - 1; i >= 0; i--) {
    days.push({ date: new Date(year, month, -i), isCurrentMonth: false });
  }
  for (let i = 1; i <= lastDay.getDate(); i++) {
    days.push({ date: new Date(year, month, i), isCurrentMonth: true });
  }
  const trailing = days.length % 7 === 0 ? 0 : 7 - (days.length % 7);
  for (let i = 1; i <= trailing; i++) {
    days.push({ date: new Date(year, month + 1, i), isCurrentMonth: false });
  }

  return days;
}

interface EventFormData {
  title: string;
  description: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  allDay: boolean;
  point: boolean;
  color: string;
  tag: CalendarEventTag;
  location: string;
  isPrivate: boolean;
  participantIds: number[];
  recurrence: string;
  reminders: number[];
}

function makeDefaultForm(selectedDate?: string): EventFormData {
  const now = new Date();
  const dateStr = selectedDate || toLocalDateStr(now);
  const nextHour = new Date(now);
  nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
  const endHour = new Date(nextHour);
  endHour.setHours(endHour.getHours() + 1);
  // 23시→다음날 00시로 넘어갈 때 같은 날 23:59로 자연스럽게 보정
  const wrapsDay = nextHour.getDate() !== endHour.getDate();

  return {
    title: '',
    description: '',
    startDate: dateStr,
    startTime: toLocalTimeStr(nextHour),
    endDate: dateStr,
    endTime: wrapsDay ? '23:59' : toLocalTimeStr(endHour),
    allDay: false,
    point: false,
    color: EVENT_COLORS[0],
    tag: null,
    location: '',
    isPrivate: false,
    participantIds: [],
    recurrence: 'none',
    reminders: [],
  };
}

function eventToForm(ev: CalendarEvent): EventFormData {
  const start = parseDateTime(ev.startAt);
  const end = parseDateTime(ev.endAt);
  const isGoogle = ev.tag === 'google';
  return {
    title: ev.title,
    description: ev.description || '',
    startDate: toLocalDateStr(start),
    startTime: toLocalTimeStr(start),
    endDate: toLocalDateStr(end),
    endTime: toLocalTimeStr(end),
    allDay: ev.allDay,
    point: !ev.allDay && start.getTime() === end.getTime(),
    color: isGoogle ? GOOGLE_EVENT_COLOR : (ev.color || EVENT_COLORS[0]),
    tag: isGoogle ? 'google' : null,
    location: ev.location || '',
    isPrivate: ev.isPrivate,
    participantIds: ev.participants.map(p => p.userId),
    recurrence: ev.recurrence?.type || 'none',
    reminders: ev.reminders || [],
  };
}

function isValidDateParam(s: string | null): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export default function Calendar({ user, embedded, title = '일정' }: Props) {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => toLocalDateStr(today), [today]);

  const initialDateParam = searchParams.get('date');
  const initialDate = isValidDateParam(initialDateParam) ? initialDateParam : todayStr;
  const initialParsed = parseDateTime(initialDate);

  const [yearMonth, setYearMonth] = useState(() => ({
    year: initialParsed.getFullYear(),
    month: initialParsed.getMonth(),
  }));
  const { year, month } = yearMonth;

  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [slideDir, setSlideDir] = useState<'left' | 'right' | 'slideInLeft' | 'slideInRight' | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [viewingEvent, setViewingEvent] = useState<CalendarEvent | null>(null);
  const [form, setForm] = useState<EventFormData>(() => makeDefaultForm(initialDate));
  const initialFormSnapshotRef = useRef<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [users, setUsers] = useState<User[]>([]);

  const [confirmDelete, setConfirmDelete] = useState<CalendarEvent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<{ eventId: number; date?: string } | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const loadedMonthRef = useRef<string>('');

  const [density, setDensity] = useState<CalendarDensity>(() =>
    typeof window !== 'undefined' ? computeCalendarDensity(window.innerWidth) : { maxLanes: 2, showTime: false },
  );

  useEffect(() => {
    const update = () => {
      const gridWidth = gridRef.current?.clientWidth;
      const next = computeCalendarDensity(window.innerWidth, gridWidth);
      setDensity(prev => (prev.maxLanes === next.maxLanes && prev.showTime === next.showTime ? prev : next));
    };
    update();
    window.addEventListener('resize', update);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && gridRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(gridRef.current);
    }
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, []);

  const monthStr = `${year}-${pad(month + 1)}`;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // 알림 주소 쿼리 처리: /schedule?date=YYYY-MM-DD&event=ID
  const paramDate = searchParams.get('date');
  const paramEvent = searchParams.get('event');
  useEffect(() => {
    if (!paramDate && !paramEvent) return;
    let validDate: string | undefined;
    if (isValidDateParam(paramDate)) {
      const d = parseDateTime(paramDate);
      if (!Number.isNaN(d.getTime())) {
        validDate = paramDate;
        setYearMonth({ year: d.getFullYear(), month: d.getMonth() });
        setSelectedDate(paramDate);
      }
    }
    const parsedId = paramEvent ? Number(paramEvent) : NaN;
    if (Number.isInteger(parsedId) && parsedId > 0) {
      setPendingLink({ eventId: parsedId, date: validDate });
    }
    // 소비한 쿼리는 깔끔하게 정리해 새로고침/닫기 때 다시 열리지 않게 한다.
    setSearchParams({}, { replace: true });
  }, [paramDate, paramEvent, setSearchParams]);

  // Load events for current month
  const loadEvents = useCallback(async (m?: string) => {
    const targetMonth = m || monthStr;
    setLoadError(null);
    try {
      const data = await api.getCalendarEvents(targetMonth);
      setEvents(data);
      loadedMonthRef.current = targetMonth;
    } catch (e) {
      console.error('Failed to load events:', e);
      setLoadError(e instanceof Error && e.message ? `일정을 불러오지 못했어요 (${e.message})` : '일정을 불러오지 못했어요.');
    }
  }, [monthStr]);

  useEffect(() => {
    setLoading(true);
    loadEvents(monthStr).finally(() => setLoading(false));
  }, [monthStr, loadEvents]);

  // Load users for participant picker
  useEffect(() => {
    api.getUsers().then(setUsers).catch(() => {});
  }, []);

  // 알림 딥링크(?date=...&event=ID)로 들어온 일정 상세 자동 열기
  useEffect(() => {
    if (!pendingLink || loading) return;
    const { eventId, date } = pendingLink;
    if (date && loadedMonthRef.current !== date.slice(0, 7)) return;

    const match = events.find(ev =>
      (ev.id === eventId || ev.originalEventId === eventId) &&
      (!date || (ev.instanceDate || ev.startAt.slice(0, 10)) === date),
    ) || events.find(ev => ev.id === eventId || ev.originalEventId === eventId);

    if (match) {
      setViewingEvent(match);
      setPendingLink(null);
      return;
    }

    let cancelled = false;
    api.getCalendarEvent(eventId)
      .then(ev => {
        if (cancelled) return;
        const evDate = ev.startAt.slice(0, 10);
        if (isValidDateParam(evDate)) {
          const d = parseDateTime(evDate);
          setYearMonth({ year: d.getFullYear(), month: d.getMonth() });
          setSelectedDate(evDate);
        }
        setViewingEvent(ev);
      })
      .catch(() => {
        if (!cancelled) showToast('해당 일정을 찾을 수 없어요.');
      })
      .finally(() => {
        if (!cancelled) setPendingLink(null);
      });
    return () => { cancelled = true; };
  }, [pendingLink, loading, events, showToast]);

  // Month navigation
  const navigateMonth = useCallback((dir: -1 | 1) => {
    setSlideDir(dir === 1 ? 'left' : 'right');
    setTimeout(() => {
      setYearMonth(prev => {
        let newMonth = prev.month + dir;
        let newYear = prev.year;
        if (newMonth < 0) { newMonth = 11; newYear--; }
        if (newMonth > 11) { newMonth = 0; newYear++; }
        return { year: newYear, month: newMonth };
      });
      setSlideDir(dir === 1 ? 'slideInLeft' : 'slideInRight');
      setTimeout(() => setSlideDir(null), 300);
    }, 220);
  }, []);

  const goToToday = useCallback(() => {
    const t = new Date();
    setYearMonth({ year: t.getFullYear(), month: t.getMonth() });
    setSelectedDate(toLocalDateStr(t));
  }, []);

  const isCurrentMonth = year === today.getFullYear() && month === today.getMonth();

  // Calendar grid data
  const days = useMemo(() => getMonthDays(year, month), [year, month]);

  // 주 단위 레이아웃 (여러 날 일정 막대 + 줄 수 제한 + +N 계산)
  const weekLayouts = useMemo(
    () => buildWeekLayouts(days, events, density.maxLanes),
    [days, events, density.maxLanes],
  );

  // Events grouped by date (여러 날에 걸친 일정도 각 날짜에 표시)
  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    const gridStart = days.length > 0 ? toLocalDateStr(days[0].date) : '';
    const gridEnd = days.length > 0 ? toLocalDateStr(days[days.length - 1].date) : '';

    const pushTo = (dateKey: string, ev: CalendarEvent) => {
      const arr = map.get(dateKey);
      if (arr) arr.push(ev);
      else map.set(dateKey, [ev]);
    };

    for (const ev of events) {
      const startKey = ev.instanceDate || toLocalDateStr(parseDateTime(ev.startAt));
      const endKey = toLocalDateStr(parseDateTime(ev.endAt));
      if (!endKey || endKey <= startKey) {
        pushTo(startKey, ev);
        continue;
      }
      const clampedStart = gridStart && startKey < gridStart ? gridStart : startKey;
      const clampedEnd = gridEnd && endKey > gridEnd ? gridEnd : endKey;
      const cur = parseDateTime(clampedStart);
      const last = parseDateTime(clampedEnd);
      let guard = 0;
      while (cur <= last && guard < 45) {
        pushTo(toLocalDateStr(cur), ev);
        cur.setDate(cur.getDate() + 1);
        guard++;
      }
    }
    return map;
  }, [events, days]);

  // Events for selected date (memoized sorted copy — 원본 배열 불변 유지)
  const selectedEvents = useMemo(() => {
    const list = eventsByDate.get(selectedDate) || [];
    return [...list].sort((a, b) => {
      if (a.allDay && !b.allDay) return -1;
      if (!a.allDay && b.allDay) return 1;
      return parseDateTime(a.startAt).getTime() - parseDateTime(b.startAt).getTime();
    });
  }, [eventsByDate, selectedDate]);

  // Touch swipe for month navigation (세로 스크롤 오작동 방지)
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      navigateMonth(dx > 0 ? -1 : 1);
    }
  }, [navigateMonth]);

  // Modal management
  const isDirty = showModal && JSON.stringify(form) !== initialFormSnapshotRef.current;

  const openCreateModal = useCallback((date?: string) => {
    const nextForm = makeDefaultForm(date || selectedDate);
    initialFormSnapshotRef.current = JSON.stringify(nextForm);
    setForm(nextForm);
    setEditingEvent(null);
    setSaveError(null);
    setConfirmDiscard(false);
    setShowModal(true);
  }, [selectedDate]);

  const openEditModal = useCallback((ev: CalendarEvent) => {
    const nextForm = eventToForm(ev);
    if (users.length > 0) {
      const selectableIds = new Set(users.map(u => u.id));
      nextForm.participantIds = nextForm.participantIds.filter(id => selectableIds.has(id));
    }
    initialFormSnapshotRef.current = JSON.stringify(nextForm);
    setForm(nextForm);
    setEditingEvent(ev);
    setViewingEvent(null);
    setSaveError(null);
    setConfirmDiscard(false);
    setShowModal(true);
  }, [users]);

  const openViewModal = useCallback((ev: CalendarEvent) => {
    setViewingEvent(ev);
  }, []);

  const forceCloseModal = useCallback(() => {
    setConfirmDiscard(false);
    setShowModal(false);
    setEditingEvent(null);
    setViewingEvent(null);
    setSaveError(null);
  }, []);

  const requestCloseModal = useCallback(() => {
    if (showModal && isDirty) {
      setConfirmDiscard(true);
      return;
    }
    forceCloseModal();
  }, [showModal, isDirty, forceCloseModal]);

  // 상세→편집 전환은 같은 history 칸을 이어 써야 한 번의 뒤로가기로 닫힌다.
  // 작성 중 변경사항이 있는 채로 뒤로가기 시 discard 확인창이 최상단 칸을 이어받아 보호한다.
  useBackClose((showModal && !confirmDiscard) || viewingEvent !== null, requestCloseModal, 'calendar');
  useBackClose(confirmDiscard, () => setConfirmDiscard(false), 'calendar-discard');
  useBackClose(confirmDelete !== null, () => { setConfirmDelete(null); setDeleteError(null); }, 'calendar-confirm');

  // Form handlers
  const updateForm = useCallback(<K extends keyof EventFormData>(key: K, value: EventFormData[K]) => {
    setSaveError(null);
    setForm(prev => {
      const next = { ...prev, [key]: value };
      if (key === 'startDate' && next.endDate < next.startDate) {
        next.endDate = next.startDate;
      }
      if ((key === 'startDate' || key === 'startTime') && next.startDate === next.endDate && next.startTime >= next.endTime) {
        const [h, m] = next.startTime.split(':').map(Number);
        if (h < 23) {
          next.endTime = `${pad(h + 1)}:${pad(m)}`;
        } else {
          next.endTime = '23:59';
        }
      }
      return next;
    });
  }, []);

  const selectGoogleColor = useCallback(() => {
    setSaveError(null);
    setForm(prev => ({ ...prev, tag: 'google', color: GOOGLE_EVENT_COLOR }));
  }, []);

  const selectRegularColor = useCallback((color: string) => {
    setSaveError(null);
    setForm(prev => ({ ...prev, tag: null, color }));
  }, []);

  const toggleReminder = useCallback((val: number) => {
    setSaveError(null);
    setForm(prev => ({
      ...prev,
      reminders: prev.reminders.includes(val)
        ? prev.reminders.filter(r => r !== val)
        : [...prev.reminders, val],
    }));
  }, []);

  const toggleParticipant = useCallback((userId: number) => {
    setSaveError(null);
    setForm(prev => ({
      ...prev,
      participantIds: prev.participantIds.includes(userId)
        ? prev.participantIds.filter(id => id !== userId)
        : [...prev.participantIds, userId],
    }));
  }, []);

  // Save event
  const handleSave = useCallback(async () => {
    if (!form.title.trim() || saving) return;
    const startAt = form.allDay
      ? `${form.startDate} 00:00:00`
      : `${form.startDate} ${form.startTime}:00`;
    const endAt = form.point
      ? startAt
      : form.allDay
        ? `${form.endDate} 23:59:59`
        : `${form.endDate} ${form.endTime}:00`;

    if (!form.point && parseDateTime(endAt).getTime() < parseDateTime(startAt).getTime()) {
      setSaveError('종료 시각은 시작 시각 이후로 설정해 주세요.');
      modalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        startAt,
        endAt,
        allDay: form.allDay,
        color: form.color,
        tag: form.tag,
        location: form.location.trim(),
        isPrivate: form.isPrivate,
        participantIds: form.participantIds,
        recurrence: form.recurrence !== 'none'
          ? { type: form.recurrence, interval: 1 }
          : null,
        reminders: form.reminders,
      };

      if (editingEvent) {
        // 반복 종류를 안 바꿨으면 규칙은 보내지 않는다(끝나는 날·간격이 지워지지 않게).
        const sameRule = editingEvent.recurrence?.type === form.recurrence;
        await api.updateCalendarEvent(editingEvent.id, {
          ...payload,
          recurrence: sameRule ? undefined : payload.recurrence,
          occurrenceStartAt: editingEvent.startAt,
        });
      } else {
        await api.createCalendarEvent(payload);
      }

      forceCloseModal();
      await loadEvents();
    } catch (e) {
      console.error('Failed to save event:', e);
      const msg = e instanceof Error && e.message ? `저장하지 못했어요 (${e.message})` : '저장하지 못했어요. 다시 시도해 주세요.';
      setSaveError(msg);
      modalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }, [form, saving, editingEvent, forceCloseModal, loadEvents]);

  // Delete event
  const handleDelete = useCallback(async (ev: CalendarEvent) => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteCalendarEvent(ev.id);
      setConfirmDelete(null);
      forceCloseModal();
      await loadEvents();
    } catch (e) {
      console.error('Failed to delete event:', e);
      setDeleteError(e instanceof Error && e.message ? `삭제하지 못했어요 (${e.message})` : '삭제하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setDeleting(false);
    }
  }, [deleting, forceCloseModal, loadEvents]);

  // Day cell click (다른 달 날짜를 누르면 해당 달로 함께 이동)
  const handleDayClick = useCallback((date: Date, isCurrent: boolean) => {
    const dateStr = toLocalDateStr(date);
    setSelectedDate(dateStr);
    if (!isCurrent) {
      setYearMonth({ year: date.getFullYear(), month: date.getMonth() });
    }
  }, []);

  // Grid slide animation class
  const slideClass = slideDir === 'left' ? styles.slideLeft
    : slideDir === 'right' ? styles.slideRight
    : slideDir === 'slideInLeft' ? styles.slideInLeft
    : slideDir === 'slideInRight' ? styles.slideInRight
    : '';

  return (
    <div className={styles.layout}>
      {/* Page Header */}
      {!embedded && (
        <div className={styles.pageHeader}>
          <div className={styles.brand}>
            <div className={styles.brandBlock}>
              <img src="/icons/logo-web.png" alt="" className={styles.pageLogo} />
              <span className={styles.brandName}>땅콩패밀리</span>
            </div>
            <h1 className={styles.pageTitle}>{title}</h1>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.addBtn} onClick={() => openCreateModal()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              일정 추가
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className={styles.toast} role="status">{toast}</div>
      )}

      <div className={styles.main}>
        {/* Month Navigator */}
        <div className={styles.monthNav}>
          <div className={styles.monthControls}>
            <button type="button" className={styles.monthNavBtn} onClick={() => navigateMonth(-1)} aria-label="이전 달">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <button type="button" className={styles.monthLabel} onClick={goToToday}>
              {year}년 {month + 1}월
            </button>
            <button type="button" className={styles.monthNavBtn} onClick={() => navigateMonth(1)} aria-label="다음 달">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 18l6-6-6-6" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className={`${styles.todayBtn} ${isCurrentMonth ? styles.todayBtnHidden : ''}`}
            onClick={goToToday}
            tabIndex={isCurrentMonth ? -1 : 0}
            aria-hidden={isCurrentMonth}
          >
            <span className={styles.todayBtnPill}>오늘</span>
          </button>
        </div>

        {/* Load Error Banner */}
        {loadError && (
          <div className={styles.errorBanner} role="alert">
            <span className={styles.errorBannerText}>{loadError}</span>
            <button
              type="button"
              className={styles.retryBtn}
              onClick={() => {
                setLoading(true);
                loadEvents().finally(() => setLoading(false));
              }}
            >
              다시 시도
            </button>
          </div>
        )}

        {/* Calendar Grid */}
        <div
          className={styles.calendarContainer}
          ref={gridRef}
          data-no-tab-swipe
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Week Header */}
          <div className={styles.weekHeader}>
            {WEEKDAYS.map(d => (
              <div key={d} className={styles.weekDay}>{d}</div>
            ))}
          </div>

          {/* Days Grid */}
          {loading ? (
            <div className={styles.skeleton}>
              {Array.from({ length: 5 }).map((_, w) => (
                <div key={w} className={styles.skeletonWeek}>
                  {Array.from({ length: 7 }).map((__, c) => (
                    <div key={c} className={styles.skeletonCell}>
                      <div className={styles.skeletonCircle} />
                      {(w * 7 + c) % 3 === 0 && <div className={styles.skeletonBar} />}
                      {(w * 7 + c) % 5 === 0 && <div className={styles.skeletonBarShort} />}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div className={`${styles.calendarGrid} ${slideClass}`} data-weeks={weekLayouts.length}>
              {weekLayouts.map((week) => (
                <div key={week.weekKey} className={styles.weekRow}>
                  {/* 배경 7칸 (클릭 영역·구분선·선택 표시) */}
                  <div className={styles.weekBg}>
                    {week.days.map((d) => {
                      const isToday = d.dateStr === todayStr;
                      const isSelected = d.dateStr === selectedDate;
                      return (
                        <button
                          key={d.dateStr}
                          type="button"
                          className={[
                            styles.dayCell,
                            !d.isCurrentMonth && styles.dayCellOther,
                            isToday && styles.dayToday,
                            isSelected && styles.daySelected,
                          ].filter(Boolean).join(' ')}
                          onClick={() => handleDayClick(d.date, d.isCurrentMonth)}
                          aria-label={`${d.date.getMonth() + 1}월 ${d.date.getDate()}일`}
                          aria-pressed={isSelected}
                        />
                      );
                    })}
                  </div>

                  {/* 전경: 날짜 숫자 + 주 단위 일정 막대 + 넘침(+N) */}
                  <div className={styles.weekContent}>
                    <div className={styles.weekNumbers}>
                      {week.days.map((d, col) => {
                        const isToday = d.dateStr === todayStr;
                        const isSelected = d.dateStr === selectedDate;
                        return (
                          <div
                            key={d.dateStr}
                            className={[
                              styles.dayNumberSlot,
                              col === 0 && styles.dayNumberSun,
                              col === 6 && styles.dayNumberSat,
                              !d.isCurrentMonth && styles.dayNumberOther,
                              isToday && styles.dayNumberToday,
                              isSelected && styles.dayNumberSelected,
                            ].filter(Boolean).join(' ')}
                          >
                            <span className={styles.dayNumber}>{d.date.getDate()}</span>
                          </div>
                        );
                      })}
                    </div>

                    {week.visibleBars.length > 0 && (
                      <div className={styles.weekBars}>
                        {week.visibleBars.map((bar) => {
                          const isGoogle = bar.event.tag === 'google';
                          const bgColor = isGoogle ? GOOGLE_EVENT_COLOR : (bar.event.color || EVENT_COLORS[0]);
                          const textColor = getContrastTextColor(bgColor);
                          const showGoogleMark = isGoogle && !bar.continuesLeft;
                          const showStartTime = density.showTime && !bar.event.allDay && !bar.continuesLeft && !!bar.startTimeLabel;
                          return (
                            <div
                              key={bar.key}
                              className={[
                                styles.eventBar,
                                showGoogleMark && styles.eventBarWithMark,
                                bar.continuesLeft && styles.eventBarContLeft,
                                bar.continuesRight && styles.eventBarContRight,
                                bar.isOtherMonthOnly && styles.eventBarOther,
                              ].filter(Boolean).join(' ')}
                              style={{
                                gridColumn: `${bar.startCol + 1} / span ${bar.span}`,
                                gridRow: bar.lane + 1,
                                background: bgColor,
                                color: textColor,
                              }}
                            >
                              {showGoogleMark && (
                                <GoogleMark size={12} withBg className={styles.eventBarGoogleMark} />
                              )}
                              {showStartTime && (
                                <span className={styles.eventBarTime}>{bar.startTimeLabel}</span>
                              )}
                              <span className={styles.eventBarTitle}>{bar.event.title}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {week.hasOverflow && (
                      <div className={styles.weekOverflowRow}>
                        {week.hiddenCounts.map((count, col) => (
                          <span key={col} className={styles.moreBadge}>
                            {count > 0 ? `+${count}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Selected Day Events */}
        {selectedDate && (
          <div className={styles.selectedDaySection}>
            <div className={styles.selectedDayHeader}>
              <span className={styles.selectedDayTitle}>
                {(() => {
                  const d = parseDateTime(selectedDate);
                  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS[d.getDay()]}요일`;
                })()}
              </span>
              <button type="button" className={styles.addDayBtn} onClick={() => openCreateModal(selectedDate)}>
                <span className={styles.addDayBtnPill}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  추가
                </span>
              </button>
            </div>

            {selectedEvents.length === 0 ? (
              loadError ? null : (
                <div className={styles.emptyDay}>
                  <div className={styles.emptyDayIcon}>
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                      <line x1="16" y1="2" x2="16" y2="6" />
                      <line x1="8" y1="2" x2="8" y2="6" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                  </div>
                  <div>일정이 없습니다</div>
                </div>
              )
            ) : (
              <div className={styles.eventList}>
                {selectedEvents.map((ev, i) => {
                  const isGoogle = ev.tag === 'google';
                  const evColor = isGoogle ? GOOGLE_EVENT_COLOR : (ev.color || EVENT_COLORS[0]);
                  return (
                  <div
                    key={`${ev.id}-${ev.instanceDate || ev.startAt}-${i}`}
                    className={styles.eventCard}
                    style={{ animationDelay: `${i * 0.04}s` }}
                    onClick={() => openViewModal(ev)}
                  >
                    <div className={styles.eventColorBar} style={{ background: evColor }} />
                    <div className={styles.eventCardContent}>
                      <div className={styles.eventTitle}>
                        {isGoogle && (
                          <span className={styles.googleBadge}>
                            <GoogleMark size={12} className={styles.googleBadgeMark} />
                            <span>구글</span>
                          </span>
                        )}
                        <span className={styles.eventTitleText}>{ev.title}</span>
                        {ev.isPrivate && (
                          <span className={styles.eventPrivate} aria-label="비공개">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                            </svg>
                          </span>
                        )}
                        {ev.recurrence && (
                          <span className={styles.recurrenceBadge} aria-label="반복 일정">
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                              <path d="M17 1l4 4-4 4" />
                              <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                              <path d="M7 23l-4-4 4-4" />
                              <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                            </svg>
                          </span>
                        )}
                      </div>
                      <div className={styles.eventTime}>
                        {ev.allDay
                          ? '종일'
                          : ev.startAt === ev.endAt
                            ? formatTimeKR(ev.startAt)
                            : `${formatTimeKR(ev.startAt)} — ${formatTimeKR(ev.endAt)}`}
                      </div>
                      {ev.location && (
                        <div className={styles.eventLocation}>
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                            <circle cx="12" cy="10" r="3" />
                          </svg>
                          {ev.location}
                        </div>
                      )}
                      {ev.participants.length > 0 && (
                        <div className={styles.eventParticipants}>
                          {ev.participants.slice(0, 5).map(p => (
                            p.profileImage ? (
                              <img key={p.userId} src={p.profileImage} alt={p.name} className={styles.eventAvatar} />
                            ) : (
                              <span key={p.userId} className={styles.eventAvatarFallback}>{p.name[0]}</span>
                            )
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile FAB */}
      <button type="button" className={styles.fab} onClick={() => openCreateModal()} aria-label="일정 추가">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {/* Event Detail View */}
      {viewingEvent && (
        <div className={styles.modalOverlay} data-no-tab-swipe>
          <div className={styles.modalBackdrop} onClick={forceCloseModal} />
          <div className={styles.modal} role="dialog" aria-modal="true" aria-label="일정 상세">
            <div className={styles.modalHeader}>
              <button type="button" className={styles.modalCancel} onClick={forceCloseModal}>닫기</button>
              <span className={styles.modalTitle}>일정 상세</span>
              <button type="button" className={styles.modalSave} onClick={() => openEditModal(viewingEvent)}>편집</button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.detailSection}>
                <div className={styles.detailTitle}>
                  {viewingEvent.tag === 'google' && (
                    <span className={`${styles.googleBadge} ${styles.detailGoogleBadge}`}>
                      <GoogleMark size={14} className={styles.googleBadgeMark} />
                      <span>구글</span>
                    </span>
                  )}
                  <span>{viewingEvent.title}</span>
                </div>
                <div className={styles.detailMeta}>
                  <span
                    className={styles.detailColorDot}
                    style={{ background: viewingEvent.tag === 'google' ? GOOGLE_EVENT_COLOR : (viewingEvent.color || EVENT_COLORS[0]) }}
                  />
                  {viewingEvent.creatorName && <span>{viewingEvent.creatorName}</span>}
                </div>
              </div>

              {/* Date/Time */}
              <div className={styles.detailSection}>
                <div className={styles.detailRow}>
                  <span className={styles.detailRowIcon}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <circle cx="12" cy="12" r="10" />
                      <polyline points="12 6 12 12 16 14" />
                    </svg>
                  </span>
                  <div className={styles.detailRowContent}>
                    <div className={styles.detailRowTitle}>
                      {viewingEvent.allDay
                        ? formatDateKR(viewingEvent.startAt)
                        : `${formatDateKR(viewingEvent.startAt)} ${formatTimeKR(viewingEvent.startAt)}`}
                    </div>
                    {!viewingEvent.allDay && viewingEvent.startAt !== viewingEvent.endAt && (
                      <div className={styles.detailRowSub}>
                        ~ {toLocalDateStr(parseDateTime(viewingEvent.startAt)) !== toLocalDateStr(parseDateTime(viewingEvent.endAt))
                          ? formatDateKR(viewingEvent.endAt) + ' '
                          : ''}{formatTimeKR(viewingEvent.endAt)}
                      </div>
                    )}
                    {viewingEvent.allDay && toLocalDateStr(parseDateTime(viewingEvent.startAt)) !== toLocalDateStr(parseDateTime(viewingEvent.endAt)) && (
                      <div className={styles.detailRowSub}>
                        ~ {formatDateKR(viewingEvent.endAt)}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Location */}
              {viewingEvent.location && (
                <div className={styles.detailSection}>
                  <div className={styles.detailRow}>
                    <span className={styles.detailRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                        <circle cx="12" cy="10" r="3" />
                      </svg>
                    </span>
                    <div className={styles.detailRowContent}>
                      <div className={styles.detailRowTitle}>{viewingEvent.location}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Description */}
              {viewingEvent.description && (
                <div className={styles.detailSection}>
                  <div className={styles.detailRow}>
                    <span className={styles.detailRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="17" y1="10" x2="3" y2="10" />
                        <line x1="21" y1="6" x2="3" y2="6" />
                        <line x1="21" y1="14" x2="3" y2="14" />
                        <line x1="17" y1="18" x2="3" y2="18" />
                      </svg>
                    </span>
                    <div className={styles.detailRowContent}>
                      <div className={`${styles.detailRowTitle} ${styles.detailDesc}`}>{viewingEvent.description}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Participants */}
              {viewingEvent.participants.length > 0 && (
                <div className={styles.detailSection}>
                  <div className={styles.detailRow}>
                    <span className={styles.detailRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                      </svg>
                    </span>
                    <div className={styles.detailRowContent}>
                      <div className={styles.detailRowTitle}>
                        {viewingEvent.participants.map(p => p.name).join(', ')}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Recurrence */}
              {viewingEvent.recurrence && (
                <div className={styles.detailSection}>
                  <div className={styles.detailRow}>
                    <span className={styles.detailRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M17 1l4 4-4 4" />
                        <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                        <path d="M7 23l-4-4 4-4" />
                        <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                      </svg>
                    </span>
                    <div className={styles.detailRowContent}>
                      <div className={styles.detailRowTitle}>
                        {RECURRENCE_OPTIONS.find(r => r.value === viewingEvent.recurrence?.type)?.label || viewingEvent.recurrence.type}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Reminders */}
              {viewingEvent.reminders.length > 0 && (
                <div className={styles.detailSection}>
                  <div className={styles.detailRow}>
                    <span className={styles.detailRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                      </svg>
                    </span>
                    <div className={styles.detailRowContent}>
                      <div className={styles.detailRowTitle}>
                        {viewingEvent.reminders.map(r => REMINDER_OPTIONS.find(o => o.value === r)?.label || `${r}분 전`).join(', ')}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Actions */}
              {(viewingEvent.creatorId === user.id || user.role === 'master') && (
                <div className={styles.detailSection}>
                  <div className={styles.detailActions}>
                    <button type="button" className={styles.detailEditBtn} onClick={() => openEditModal(viewingEvent)}>편집</button>
                    <button type="button" className={styles.detailDeleteBtn} onClick={() => { setDeleteError(null); setConfirmDelete(viewingEvent); }}>삭제</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Modal */}
      {showModal && (
        <div className={styles.modalOverlay} data-no-tab-swipe>
          <div className={styles.modalBackdrop} onClick={requestCloseModal} />
          <div className={styles.modal} ref={modalRef} role="dialog" aria-modal="true" aria-label="일정 편집">
            <div className={styles.modalHeader}>
              <button type="button" className={styles.modalCancel} onClick={requestCloseModal}>취소</button>
              <span className={styles.modalTitle}>{editingEvent ? '일정 편집' : '새 일정'}</span>
              <button
                type="button"
                className={styles.modalSave}
                onClick={handleSave}
                disabled={!form.title.trim() || saving}
              >
                {saving ? '저장 중...' : '저장'}
              </button>
            </div>

            <div className={styles.modalBody}>
              {saveError && (
                <div className={styles.formError} role="alert">{saveError}</div>
              )}

              {/* Title */}
              <div className={styles.formSection}>
                <input
                  className={styles.titleInput}
                  type="text"
                  placeholder="제목"
                  value={form.title}
                  onChange={e => updateForm('title', e.target.value)}
                  autoFocus={!editingEvent}
                />
                <textarea
                  className={styles.descInput}
                  placeholder="메모"
                  value={form.description}
                  onChange={e => updateForm('description', e.target.value)}
                  rows={2}
                />
              </div>

              {/* Location */}
              <div className={styles.formSection}>
                <div className={styles.formRow}>
                  <span className={styles.formRowLabel}>
                    <span className={styles.formRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                        <circle cx="12" cy="10" r="3" />
                      </svg>
                    </span>
                  </span>
                  <input
                    className={styles.locationInput}
                    type="text"
                    placeholder="위치 추가"
                    value={form.location}
                    onChange={e => updateForm('location', e.target.value)}
                    style={{ flex: 1 }}
                  />
                </div>
              </div>

              {/* All Day / Point Toggles */}
              <div className={styles.formSection}>
                <div className={styles.formRow}>
                  <span className={styles.formRowLabel}>
                    <span className={styles.formRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                    </span>
                    종일
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.allDay}
                    aria-label="종일"
                    className={styles.toggleBtn}
                    onClick={() => { const next = !form.allDay; updateForm('allDay', next); if (next) updateForm('point', false); }}
                  >
                    <span className={`${styles.toggle} ${form.allDay ? styles.toggleActive : ''}`}>
                      <span className={styles.toggleKnob} />
                    </span>
                  </button>
                </div>
                <div className={styles.formRow}>
                  <span className={styles.formRowLabel}>
                    <span className={styles.formRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                      </svg>
                    </span>
                    단발성 (시작 시각만)
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.point}
                    aria-label="단발성 (시작 시각만)"
                    className={styles.toggleBtn}
                    onClick={() => { const next = !form.point; updateForm('point', next); if (next) updateForm('allDay', false); }}
                  >
                    <span className={`${styles.toggle} ${form.point ? styles.toggleActive : ''}`}>
                      <span className={styles.toggleKnob} />
                    </span>
                  </button>
                </div>

                {/* Date/Time Pickers */}
                <div className={styles.dateTimeRow}>
                  <div className={styles.dateTimeField}>
                    <span className={styles.dateTimeLabel}>시작</span>
                    <input
                      className={styles.dateInput}
                      type="date"
                      value={form.startDate}
                      onChange={e => updateForm('startDate', e.target.value)}
                    />
                    {!form.allDay && (
                      <input
                        className={styles.timeInput}
                        type="time"
                        value={form.startTime}
                        onChange={e => updateForm('startTime', e.target.value)}
                      />
                    )}
                  </div>
                  {!form.point && (
                    <div className={styles.dateTimeField}>
                      <span className={styles.dateTimeLabel}>종료</span>
                      <input
                        className={styles.dateInput}
                        type="date"
                        value={form.endDate}
                        min={form.startDate}
                        onChange={e => updateForm('endDate', e.target.value)}
                      />
                      {!form.allDay && (
                        <input
                          className={styles.timeInput}
                          type="time"
                          value={form.endTime}
                          onChange={e => updateForm('endTime', e.target.value)}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Color Picker */}
              <div className={styles.formSection}>
                <div className={styles.sectionLabel}>
                  <span className={styles.sectionLabelIcon}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <circle cx="12" cy="12" r="10" />
                    </svg>
                  </span>
                  색상
                </div>
                <div className={styles.colorPicker}>
                  <button
                    type="button"
                    className={`${styles.googleColorOption} ${form.tag === 'google' ? styles.colorOptionSelected : ''}`}
                    onClick={selectGoogleColor}
                    aria-label="구글 일정"
                    aria-pressed={form.tag === 'google'}
                  >
                    <span className={`${styles.colorSwatch} ${styles.googleColorSwatch}`}>
                      <GoogleMark size={16} />
                    </span>
                    <span className={styles.googleColorLabel}>구글</span>
                  </button>
                  {EVENT_COLORS.map(c => {
                    const selected = form.tag !== 'google' && form.color === c;
                    return (
                      <button
                        type="button"
                        key={c}
                        className={`${styles.colorOption} ${selected ? styles.colorOptionSelected : ''}`}
                        onClick={() => selectRegularColor(c)}
                        aria-label={`색상 ${c}`}
                        aria-pressed={selected}
                      >
                        <span className={styles.colorSwatch} style={{ background: c }} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Participants */}
              {users.length > 0 && (
                <div className={styles.formSection}>
                  <div className={styles.sectionLabel}>
                    <span className={styles.sectionLabelIcon}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                      </svg>
                    </span>
                    참여자
                  </div>
                  <div className={styles.chipList}>
                    {users.map(u => (
                      <button
                        type="button"
                        key={u.id}
                        className={`${styles.chip} ${form.participantIds.includes(u.id) ? styles.chipSelected : ''}`}
                        onClick={() => toggleParticipant(u.id)}
                      >
                        {u.profileImage ? (
                          <img src={u.profileImage} alt="" className={styles.chipAvatar} />
                        ) : (
                          <span className={styles.chipAvatarFallback}>{u.name[0]}</span>
                        )}
                        {u.name}
                        {form.participantIds.includes(u.id) && (
                          <span className={styles.chipRemove}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                              <path d="M18 6L6 18M6 6l12 12" />
                            </svg>
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Recurrence */}
              <div className={styles.formSection}>
                <div className={styles.sectionLabel}>
                  <span className={styles.sectionLabelIcon}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M17 1l4 4-4 4" />
                      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                      <path d="M7 23l-4-4 4-4" />
                      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                    </svg>
                  </span>
                  반복
                </div>
                <div className={styles.selectWrap}>
                  <select
                    className={styles.selectInput}
                    value={form.recurrence}
                    onChange={e => updateForm('recurrence', e.target.value)}
                  >
                    {RECURRENCE_OPTIONS.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                  <span className={styles.selectArrow}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                </div>
                {editingEvent?.recurrence && form.recurrence !== 'none' && (
                  <p className={styles.repeatHint}>반복되는 모든 날짜에 똑같이 적용돼요. 날짜를 옮기면 모두 같은 만큼 옮겨져요.</p>
                )}
                {editingEvent?.recurrence && form.recurrence === 'none' && (
                  <p className={styles.repeatHint}>지금 연 {parseInt(form.startDate.slice(5, 7))}월 {parseInt(form.startDate.slice(8, 10))}일 하나만 남고 나머지 날짜는 사라져요.</p>
                )}
              </div>

              {/* Reminders */}
              <div className={styles.formSection}>
                <div className={styles.sectionLabel}>
                  <span className={styles.sectionLabelIcon}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                    </svg>
                  </span>
                  알림
                </div>
                <div className={styles.reminderList}>
                  {REMINDER_OPTIONS.map(opt => (
                    <button
                      type="button"
                      key={opt.value}
                      className={`${styles.reminderChip} ${form.reminders.includes(opt.value) ? styles.reminderChipActive : ''}`}
                      onClick={() => toggleReminder(opt.value)}
                    >
                      <span className={styles.reminderCheck}>
                        {form.reminders.includes(opt.value) && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </span>
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Private Toggle */}
              <div className={styles.formSection}>
                <div className={styles.formRow}>
                  <span className={styles.formRowLabel}>
                    <span className={styles.formRowIcon}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                      </svg>
                    </span>
                    비공개
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.isPrivate}
                    aria-label="비공개"
                    className={styles.toggleBtn}
                    onClick={() => updateForm('isPrivate', !form.isPrivate)}
                  >
                    <span className={`${styles.toggle} ${form.isPrivate ? styles.toggleActive : ''}`}>
                      <span className={styles.toggleKnob} />
                    </span>
                  </button>
                </div>
              </div>

              {/* Delete button for editing */}
              {editingEvent && (editingEvent.creatorId === user.id || user.role === 'master') && (
                <div className={styles.deleteSection}>
                  <button type="button" className={styles.deleteBtn} onClick={() => { setDeleteError(null); setConfirmDelete(editingEvent); }}>
                    일정 삭제
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm Discard Dialog */}
      {confirmDiscard && (
        <div className={styles.confirmOverlay} data-no-tab-swipe>
          <div className={styles.confirmBackdrop} onClick={() => setConfirmDiscard(false)} />
          <div className={styles.confirmDialog} role="alertdialog" aria-modal="true" aria-label="작성 중인 내용 버리기">
            <div className={styles.confirmTitle}>작성 중인 내용을 버릴까요?</div>
            <div className={styles.confirmMessage}>
              저장하지 않은 변경 내용이 사라집니다.
            </div>
            <div className={styles.confirmActions}>
              <button type="button" className={styles.confirmCancel} onClick={() => setConfirmDiscard(false)}>계속 작성</button>
              <button type="button" className={styles.confirmDelete} onClick={forceCloseModal}>버리기</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Dialog */}
      {confirmDelete && (
        <div className={styles.confirmOverlay} data-no-tab-swipe>
          <div className={styles.confirmBackdrop} onClick={() => { if (!deleting) { setConfirmDelete(null); setDeleteError(null); } }} />
          <div className={styles.confirmDialog} role="alertdialog" aria-modal="true" aria-label="일정 삭제">
            <div className={styles.confirmTitle}>일정을 삭제할까요?</div>
            <div className={styles.confirmMessage}>
              '{confirmDelete.title}' {confirmDelete.recurrence ? '반복 일정이 모든 날짜에서' : '일정이'} 삭제됩니다.{'\n'}이 작업은 되돌릴 수 없습니다.
            </div>
            {deleteError && (
              <div className={styles.confirmError} role="alert">{deleteError}</div>
            )}
            <div className={styles.confirmActions}>
              <button type="button" className={styles.confirmCancel} onClick={() => { setConfirmDelete(null); setDeleteError(null); }} disabled={deleting}>취소</button>
              <button type="button" className={styles.confirmDelete} onClick={() => handleDelete(confirmDelete)} disabled={deleting}>
                {deleting ? '삭제 중...' : '삭제'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
