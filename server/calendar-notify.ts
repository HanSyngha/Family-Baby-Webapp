/**
 * 캘린더 반복 일정 확장 + 알림(변경 즉시 알림 / 미리 알림 / 오늘·내일 요약).
 *
 * - 시간 기준은 프로젝트 규칙대로 KST(서버 시계)를 그대로 사용한다.
 * - 반복 일정 계산(expandRecurrence)을 calendar.ts · home.ts · 여기 세 곳이 공용으로 써서
 *   매월 31일 건너뛰기 등 판정 결과가 모든 화면·알림에서 일치하게 한다.
 * - 발송 함수(checkDueReminders / checkDailyDigests / runCalendarNotifyTick)는
 *   시각(now: Date)을 인자로 받아 테스트용 일정으로 직접 시험할 수 있다.
 */
import db from './db.js';
import { sendPushToOthers, sendPushToUser, getUserName } from './push.js';

export const CHECK_INTERVAL_MS = 60 * 1000;   // 1분 주기
export const LATE_GRACE_MINUTES = 10;         // 예정 시각에서 10분 초과 지난 알림은 건너뜀
export const ALL_DAY_BASE_HOUR = 9;           // 종일 일정 기준 시각 (09:00)
export const ALL_DAY_BASE_MINUTE = 0;
export const TODAY_DIGEST_HOUR = 8;           // 오늘 일정 요약 시각 (08:00 KST)
export const TODAY_DIGEST_MINUTE = 0;
export const TOMORROW_DIGEST_HOUR = 21;       // 내일 일정 요약 시각 (21:00 KST)
export const TOMORROW_DIGEST_MINUTE = 0;

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const VALID_RECURRENCE_TYPES = new Set(['daily', 'weekly', 'monthly', 'yearly']);

export interface CalendarEventBase {
  id: number;
  creatorId: number;
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  allDay: number | boolean;
  color?: string;
  tag?: string | null;
  location?: string;
  isPrivate: number | boolean;
  createdAt?: string;
  updatedAt?: string;
  creatorName?: string;
  creatorImage?: string | null;
}

export interface RecurrenceRule {
  type: string;
  interval: number;
  daysOfWeek?: string | number[] | null;
  dayOfMonth?: number | null;
  monthOfYear?: number | null;
  endDate?: string | null;
  count?: number | null;
}

export type ExpandedCalendarInstance<T extends CalendarEventBase> = Omit<T, 'allDay' | 'isPrivate'> & {
  allDay: boolean;
  isPrivate: boolean;
  startAt: string;
  endAt: string;
  instanceDate: string;
  originalEventId: number;
};

export type PushSender = (
  userId: number,
  title: string,
  body: string,
  url?: string,
  tag?: string,
) => Promise<{ sent: number; failed: number; subs: number }>;

// ============================================================
// 날짜/시간 유틸 (KST 서버 시계 기준)
// ============================================================

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseDateTime(str: string): Date {
  const trimmed = str.trim();
  const [datePart, timePart = '00:00:00'] = trimmed.split(/[ T]/);
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh = 0, mm = 0, ss = 0] = timePart.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, ss, 0);
}

export function formatDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function formatDateStr(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 알림 본문용 짧은 날짜/시간: "12/9(화) 10:30" (종일이면 "12/9(화)") */
export function formatEventDateTimeShort(startAt: string, allDay: boolean | number): string {
  const [datePart, timePart = ''] = startAt.trim().split(/[ T]/);
  const [y, m, d] = datePart.split('-').map(Number);
  if (!y || !m || !d) return startAt;
  const dow = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  const dateLabel = `${m}/${d}(${dow})`;
  if (allDay) return dateLabel;
  const hhmm = timePart.slice(0, 5);
  return hhmm ? `${dateLabel} ${hhmm}` : dateLabel;
}

function formatMinutesBeforeLabel(minutesBefore: number): string {
  if (minutesBefore > 0 && minutesBefore % 1440 === 0) return `${minutesBefore / 1440}일 전`;
  if (minutesBefore > 0 && minutesBefore % 60 === 0) return `${minutesBefore / 60}시간 전`;
  return `${minutesBefore}분 전`;
}

// ============================================================
// 반복 규칙 검증 & 확장 (calendar.ts · home.ts · 스케줄러 공용)
// ============================================================

/** 잘못된 반복 규칙이면 오류 메시지 반환, 정상이면 null */
export function validateRecurrenceInput(recurrence: any): string | null {
  if (!recurrence || typeof recurrence !== 'object') return 'Invalid recurrence';
  if (!VALID_RECURRENCE_TYPES.has(recurrence.type)) {
    return 'recurrence.type must be one of daily, weekly, monthly, yearly';
  }
  if (recurrence.interval !== undefined && recurrence.interval !== null) {
    if (typeof recurrence.interval !== 'number' || !Number.isInteger(recurrence.interval) || recurrence.interval < 1) {
      return 'recurrence.interval must be an integer >= 1';
    }
  }
  if (recurrence.count !== undefined && recurrence.count !== null) {
    if (typeof recurrence.count !== 'number' || !Number.isInteger(recurrence.count) || recurrence.count < 1) {
      return 'recurrence.count must be an integer >= 1';
    }
  }
  if (recurrence.dayOfMonth !== undefined && recurrence.dayOfMonth !== null) {
    if (typeof recurrence.dayOfMonth !== 'number' || !Number.isInteger(recurrence.dayOfMonth) || recurrence.dayOfMonth < 1 || recurrence.dayOfMonth > 31) {
      return 'recurrence.dayOfMonth must be an integer between 1 and 31';
    }
  }
  if (recurrence.monthOfYear !== undefined && recurrence.monthOfYear !== null) {
    if (typeof recurrence.monthOfYear !== 'number' || !Number.isInteger(recurrence.monthOfYear) || recurrence.monthOfYear < 1 || recurrence.monthOfYear > 12) {
      return 'recurrence.monthOfYear must be an integer between 1 and 12';
    }
  }
  if (recurrence.daysOfWeek !== undefined && recurrence.daysOfWeek !== null) {
    if (!Array.isArray(recurrence.daysOfWeek) || recurrence.daysOfWeek.length === 0) {
      return 'recurrence.daysOfWeek must be a non-empty array';
    }
    for (const d of recurrence.daysOfWeek) {
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 6) {
        return 'recurrence.daysOfWeek entries must be integers 0..6';
      }
    }
  }
  return null;
}

function parseDaysOfWeek(raw: string | number[] | null | undefined, fallbackDay: number): number[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = null; }
  }
  if (Array.isArray(list) && list.length > 0) {
    const valid = Array.from(new Set(list.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 6)));
    if (valid.length > 0) return valid.sort((a, b) => a - b);
  }
  return [fallbackDay];
}

/**
 * 반복 일정을 [rangeStart, rangeEnd] 구간에 겹치는 회차들로 확장한다.
 * - interval이 1 이상의 정수가 아니면 빈 배열을 반환해 무한 루프를 원천 차단한다.
 * - 매월 31일 / 매년 2월 29일 등 해당 날짜가 없는 달/해는 다음 달 1일로 넘치지 않고 건너뛴다.
 */
export function expandRecurrence<T extends CalendarEventBase>(
  event: T,
  recurrence: RecurrenceRule,
  rangeStart: Date,
  rangeEnd: Date,
): ExpandedCalendarInstance<T>[] {
  const interval = recurrence.interval;
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1) {
    return [];
  }

  const baseStart = parseDateTime(event.startAt);
  const baseEnd = parseDateTime(event.endAt);
  if (Number.isNaN(baseStart.getTime()) || Number.isNaN(baseEnd.getTime())) {
    return [];
  }
  if (baseStart > rangeEnd) return [];

  const baseDuration = Math.max(0, baseEnd.getTime() - baseStart.getTime());
  const recEnd = recurrence.endDate ? parseDateTime(`${recurrence.endDate.slice(0, 10)} 23:59:59`) : null;
  const maxCount = recurrence.count && recurrence.count > 0 ? recurrence.count : Infinity;

  const baseY = baseStart.getFullYear();
  const baseM = baseStart.getMonth();
  const baseD = baseStart.getDate();
  const baseH = baseStart.getHours();
  const baseMin = baseStart.getMinutes();
  const baseSec = baseStart.getSeconds();

  const instances: ExpandedCalendarInstance<T>[] = [];
  let totalCount = 0;

  // 반환값이 false면 더 이상 반복할 필요가 없다.
  const visitOccurrence = (d: Date): boolean => {
    if (d < baseStart) return true;
    if (recEnd && d > recEnd) return false;
    if (d > rangeEnd) return false;
    totalCount++;
    if (totalCount > maxCount) return false;

    const end = new Date(d.getTime() + baseDuration);
    if (end >= rangeStart && d <= rangeEnd) {
      instances.push({
        ...event,
        allDay: !!event.allDay,
        isPrivate: !!event.isPrivate,
        startAt: formatDateTime(d),
        endAt: formatDateTime(end),
        instanceDate: formatDateStr(d),
        originalEventId: event.id,
      });
    }
    return totalCount < maxCount;
  };

  if (recurrence.type === 'daily') {
    let step = 0;
    // count 제한이 없으면 rangeStart - baseDuration 근처로 한 번에 건너뛰어 오래된 매일 일정도 빠르게 계산
    if (maxCount === Infinity) {
      const earliestMs = rangeStart.getTime() - baseDuration;
      const diffDays = Math.floor((earliestMs - baseStart.getTime()) / 86_400_000);
      if (diffDays > 0) {
        step = Math.max(0, Math.floor(diffDays / interval) - 1);
      }
    }
    while (true) {
      const d = new Date(baseY, baseM, baseD + step * interval, baseH, baseMin, baseSec);
      if (!visitOccurrence(d)) break;
      step++;
    }
  } else if (recurrence.type === 'weekly') {
    const days = parseDaysOfWeek(recurrence.daysOfWeek, baseStart.getDay());
    const baseSundayD = baseD - baseStart.getDay();
    let weekIdx = 0;
    if (maxCount === Infinity) {
      const earliestMs = rangeStart.getTime() - baseDuration;
      const baseSunday = new Date(baseY, baseM, baseSundayD, 0, 0, 0);
      const diffWeeks = Math.floor((earliestMs - baseSunday.getTime()) / (7 * 86_400_000));
      if (diffWeeks > 0) {
        weekIdx = Math.max(0, Math.floor(diffWeeks / interval) - 1);
      }
    }
    let stopped = false;
    while (!stopped) {
      const weekStartD = baseSundayD + weekIdx * 7 * interval;
      const weekFirst = new Date(baseY, baseM, weekStartD, baseH, baseMin, baseSec);
      if (weekFirst > rangeEnd) break;
      if (recEnd && weekFirst > recEnd) break;

      for (const day of days) {
        const d = new Date(baseY, baseM, weekStartD + day, baseH, baseMin, baseSec);
        if (!visitOccurrence(d)) {
          stopped = true;
          break;
        }
      }
      weekIdx++;
    }
  } else if (recurrence.type === 'monthly') {
    const dayOfMonth = recurrence.dayOfMonth || baseD;
    let ym = baseY * 12 + baseM;
    const endYm = rangeEnd.getFullYear() * 12 + rangeEnd.getMonth();
    while (ym <= endYm) {
      const y = Math.floor(ym / 12);
      const m = ym % 12;
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      // 해당 달에 없는 날짜(예: 2/31, 4/31)는 넘치지 않고 건너뛴다.
      if (dayOfMonth <= daysInMonth) {
        const d = new Date(y, m, dayOfMonth, baseH, baseMin, baseSec);
        if (!visitOccurrence(d)) break;
      }
      ym += interval;
    }
  } else if (recurrence.type === 'yearly') {
    const targetMonth = recurrence.monthOfYear ? recurrence.monthOfYear - 1 : baseM;
    const targetDay = recurrence.dayOfMonth || baseD;
    let y = baseY;
    const endY = rangeEnd.getFullYear();
    while (y <= endY) {
      const daysInMonth = new Date(y, targetMonth + 1, 0).getDate();
      // 윤년이 아닌 해의 2/29 등 없는 날짜는 건너뛴다.
      if (targetDay <= daysInMonth) {
        const d = new Date(y, targetMonth, targetDay, baseH, baseMin, baseSec);
        if (!visitOccurrence(d)) break;
      }
      y += interval;
    }
  }

  return instances;
}

// ============================================================
// 수신자 계산 & 일정 추가·수정·삭제 즉시 알림
// ============================================================

/**
 * 미리 알림·오늘/내일 요약 수신자:
 * - 참여자 + 작성자
 * - 참여자가 없는 공개 일정은 master 전원 + 작성자
 * - 비공개 일정은 참여자 + 작성자만
 */
export function getEventReminderRecipients(
  event: { creatorId: number; isPrivate: number | boolean },
  participantIds: number[],
  masterIds: number[],
  activeUserIds?: Set<number>,
): number[] {
  const set = new Set<number>();
  set.add(event.creatorId);
  for (const pid of participantIds) set.add(pid);
  if (!event.isPrivate && participantIds.length === 0) {
    for (const mid of masterIds) set.add(mid);
  }
  const list = Array.from(set);
  return activeUserIds ? list.filter(uid => activeUserIds.has(uid)) : list;
}

export interface CalendarChangeNotifyParams {
  action: 'create' | 'update' | 'delete';
  actorId: number;
  event: {
    id: number;
    creatorId: number;
    title: string;
    startAt: string;
    endAt: string;
    allDay: number | boolean;
    location?: string | null;
    isPrivate: number | boolean;
    tag?: string | null;
  };
  participantIds: number[];
  changes?: string[];
  pushFn?: PushSender;
}

/**
 * 일정 추가·수정·삭제 공통 알림 함수.
 * - 비공개 일정: 참여자 + 작성자(행위자 제외)에게만 발송
 * - 공개 일정: 기존처럼 행위자 제외한 구독자 전원에게 발송
 */
export async function notifyCalendarEventChange(params: CalendarChangeNotifyParams): Promise<number[]> {
  const { action, actorId, event, participantIds, changes, pushFn = sendPushToUser } = params;
  const actorName = getUserName(actorId);
  const dateStr = event.startAt.trim().slice(0, 10);
  const when = formatEventDateTimeShort(event.startAt, event.allDay);

  const googlePrefix = event.tag === 'google' ? '[구글] ' : '';

  let title: string;
  let body: string;
  let url: string;

  if (action === 'create') {
    title = `${googlePrefix}${actorName}님이 일정 추가`;
    body = `"${event.title}" ${when}`;
    url = `/schedule?date=${dateStr}&event=${event.id}`;
  } else if (action === 'update') {
    title = `${googlePrefix}${actorName}님이 일정 수정`;
    const changeSuffix = changes && changes.length > 0 ? ` (${changes.join('·')} 변경)` : '';
    body = `"${event.title}" ${when}${changeSuffix}`;
    url = `/schedule?date=${dateStr}&event=${event.id}`;
  } else {
    title = `${googlePrefix}${actorName}님이 일정 삭제`;
    body = `"${event.title}" ${when}`;
    url = `/schedule?date=${dateStr}`;
  }

  if (event.isPrivate) {
    const activeIds = getActiveUserIdSet();
    const recipients = Array.from(new Set([event.creatorId, ...participantIds]))
      .filter(uid => uid !== actorId && activeIds.has(uid));
    if (recipients.length === 0) {
      console.log(`[CalendarRemind] 비공개 일정 ${action} event=${event.id} 수신자 없음(생략)`);
      return [];
    }
    const tag = `calendar-${action}-${event.id}`;
    await Promise.all(recipients.map(uid => pushFn(uid, title, body, url, tag)));
    console.log(`[CalendarRemind] 비공개 일정 ${action} 알림 event=${event.id} targets=[${recipients.join(',')}]`);
    return recipients;
  }

  sendPushToOthers(actorId, title, body, url);
  console.log(`[CalendarRemind] 공개 일정 ${action} 알림 event=${event.id} exclude=${actorId}`);
  return [];
}

// ============================================================
// DB 헬퍼
// ============================================================

function getActiveUsers(): { id: number; role: string }[] {
  return db.prepare('SELECT id, role FROM users WHERE banned = 0').all() as { id: number; role: string }[];
}

function getActiveUserIdSet(): Set<number> {
  return new Set(getActiveUsers().map(u => u.id));
}

function loadParticipantsMap(eventIds: number[]): Map<number, number[]> {
  const map = new Map<number, number[]>();
  if (eventIds.length === 0) return map;
  const placeholders = eventIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT eventId, userId FROM calendar_participants WHERE eventId IN (${placeholders})`).all(...eventIds) as { eventId: number; userId: number }[];
  for (const r of rows) {
    const arr = map.get(r.eventId);
    if (arr) arr.push(r.userId);
    else map.set(r.eventId, [r.userId]);
  }
  return map;
}

// ============================================================
// 1) 미리 알림 (calendar_reminders) 발송
// ============================================================

export async function checkDueReminders(
  now: Date = new Date(),
  pushFn: PushSender = sendPushToUser,
): Promise<{ sentReminders: number; sentPushes: number }> {
  const eventRows = db.prepare(`
    SELECT DISTINCT e.id, e.creatorId, e.title, e.startAt, e.endAt, e.allDay, e.location, e.isPrivate, e.tag,
      cr.type AS recType, cr.interval AS recInterval, cr.daysOfWeek, cr.dayOfMonth, cr.monthOfYear, cr.endDate, cr.count
    FROM calendar_events e
    JOIN calendar_reminders rem ON rem.eventId = e.id
    LEFT JOIN calendar_recurrence cr ON cr.eventId = e.id
  `).all() as (CalendarEventBase & {
    recType: string | null;
    recInterval: number | null;
    daysOfWeek: string | null;
    dayOfMonth: number | null;
    monthOfYear: number | null;
    endDate: string | null;
    count: number | null;
  })[];

  if (eventRows.length === 0) return { sentReminders: 0, sentPushes: 0 };

  const activeUsers = getActiveUsers();
  const activeIds = new Set(activeUsers.map(u => u.id));
  const masterIds = activeUsers.filter(u => u.role === 'master').map(u => u.id);

  const eventIds = eventRows.map(e => e.id);
  const participantsMap = loadParticipantsMap(eventIds);

  const remRows = db.prepare(`
    SELECT eventId, minutesBefore FROM calendar_reminders
    WHERE eventId IN (${eventIds.map(() => '?').join(',')})
    ORDER BY minutesBefore ASC
  `).all(...eventIds) as { eventId: number; minutesBefore: number }[];

  const remindersMap = new Map<number, number[]>();
  for (const r of remRows) {
    const arr = remindersMap.get(r.eventId);
    if (arr) arr.push(r.minutesBefore);
    else remindersMap.set(r.eventId, [r.minutesBefore]);
  }

  const insertLog = db.prepare(`
    INSERT OR IGNORE INTO calendar_reminder_logs (eventId, instanceDate, minutesBefore, sentAt)
    VALUES (?, ?, ?, ?)
  `);

  const nowMs = now.getTime();
  const graceMs = LATE_GRACE_MINUTES * 60 * 1000;
  const nowStr = formatDateTime(now);

  let sentReminders = 0;
  let sentPushes = 0;

  for (const ev of eventRows) {
    const minutesList = remindersMap.get(ev.id) || [];
    if (minutesList.length === 0) continue;

    const maxMinutes = Math.max(...minutesList);
    // 종일 일정(09:00 기준)과 최대 미리 알림 시간을 여유 있게 감싸는 구간
    const windowStart = new Date(nowMs - 24 * 60 * 60 * 1000);
    const windowEnd = new Date(nowMs + maxMinutes * 60 * 1000 + 2 * 24 * 60 * 60 * 1000);

    const occurrences: { startAt: string; instanceDate: string }[] = ev.recType
      ? expandRecurrence(ev, {
          type: ev.recType,
          interval: ev.recInterval ?? 1,
          daysOfWeek: ev.daysOfWeek,
          dayOfMonth: ev.dayOfMonth,
          monthOfYear: ev.monthOfYear,
          endDate: ev.endDate,
          count: ev.count,
        }, windowStart, windowEnd).map(inst => ({ startAt: inst.startAt, instanceDate: inst.instanceDate }))
      : [{ startAt: ev.startAt, instanceDate: ev.startAt.trim().slice(0, 10) }];

    const participantIds = participantsMap.get(ev.id) || [];
    const recipients = getEventReminderRecipients(ev, participantIds, masterIds, activeIds);
    if (recipients.length === 0) continue;

    for (const occ of occurrences) {
      let refDate: Date;
      if (ev.allDay) {
        const [y, m, d] = occ.instanceDate.split('-').map(Number);
        refDate = new Date(y, m - 1, d, ALL_DAY_BASE_HOUR, ALL_DAY_BASE_MINUTE, 0, 0);
      } else {
        refDate = parseDateTime(occ.startAt);
      }
      if (Number.isNaN(refDate.getTime())) continue;

      for (const minutesBefore of minutesList) {
        const fireAtMs = refDate.getTime() - minutesBefore * 60 * 1000;
        const diffMs = nowMs - fireAtMs;
        // 아직 예정 시각 전이거나 10분 초과 지났으면 건너뜀
        if (diffMs < 0 || diffMs > graceMs) continue;

        const logged = insertLog.run(ev.id, occ.instanceDate, minutesBefore, nowStr);
        if (logged.changes === 0) continue; // 이미 발송된 회차·시각

        const label = formatMinutesBeforeLabel(minutesBefore);
        const googlePrefix = ev.tag === 'google' ? '[구글] ' : '';
        const title = `${googlePrefix}일정 알림 (${label})`;
        const when = formatEventDateTimeShort(occ.startAt, ev.allDay);
        const loc = ev.location ? ` · ${ev.location}` : '';
        const body = `"${ev.title}" ${when}${loc}`;
        const url = `/schedule?date=${occ.instanceDate}&event=${ev.id}`;
        const tag = `calendar-remind-${ev.id}-${occ.instanceDate}-${minutesBefore}`;

        let totalSubs = 0;
        let totalSent = 0;
        let totalFailed = 0;
        for (const uid of recipients) {
          const res = await pushFn(uid, title, body, url, tag);
          totalSubs += res.subs;
          totalSent += res.sent;
          totalFailed += res.failed;
        }
        sentReminders++;
        sentPushes += totalSent;
        console.log(
          `[CalendarRemind] 미리 알림 event=${ev.id} date=${occ.instanceDate} ${label} targets=[${recipients.join(',')}] 구독=${totalSubs} 성공=${totalSent} 실패=${totalFailed}`,
        );
      }
    }
  }

  return { sentReminders, sentPushes };
}

// ============================================================
// 2) 오늘(08:00) · 내일(21:00) 일정 요약 알림
// ============================================================

interface DigestEventItem {
  id: number;
  title: string;
  startAt: string;
  allDay: boolean;
  location: string;
  tag?: string | null;
}

function collectEventsForDate(targetDate: Date): {
  event: CalendarEventBase;
  item: DigestEventItem;
}[] {
  const dateStr = formatDateStr(targetDate);
  const rangeStart = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 0, 0, 0);
  const rangeEnd = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 23, 59, 59);
  const startStr = formatDateTime(rangeStart);
  const endStr = formatDateTime(rangeEnd);

  const nonRecurring = db.prepare(`
    SELECT e.id, e.creatorId, e.title, e.startAt, e.endAt, e.allDay, e.location, e.isPrivate, e.tag
    FROM calendar_events e
    WHERE e.id NOT IN (SELECT eventId FROM calendar_recurrence)
      AND e.startAt <= ? AND e.endAt >= ?
  `).all(endStr, startStr) as CalendarEventBase[];

  const recurring = db.prepare(`
    SELECT e.id, e.creatorId, e.title, e.startAt, e.endAt, e.allDay, e.location, e.isPrivate, e.tag,
      cr.type AS recType, cr.interval AS recInterval, cr.daysOfWeek, cr.dayOfMonth, cr.monthOfYear, cr.endDate, cr.count
    FROM calendar_events e
    JOIN calendar_recurrence cr ON cr.eventId = e.id
    WHERE e.startAt <= ?
  `).all(endStr) as (CalendarEventBase & {
    recType: string;
    recInterval: number;
    daysOfWeek: string | null;
    dayOfMonth: number | null;
    monthOfYear: number | null;
    endDate: string | null;
    count: number | null;
  })[];

  const collected: { event: CalendarEventBase; item: DigestEventItem }[] = [];

  for (const ev of nonRecurring) {
    collected.push({
      event: ev,
      item: {
        id: ev.id,
        title: ev.title,
        startAt: ev.startAt,
        allDay: !!ev.allDay,
        location: ev.location || '',
        tag: ev.tag ?? null,
      },
    });
  }

  for (const ev of recurring) {
    const instances = expandRecurrence(ev, {
      type: ev.recType,
      interval: ev.recInterval,
      daysOfWeek: ev.daysOfWeek,
      dayOfMonth: ev.dayOfMonth,
      monthOfYear: ev.monthOfYear,
      endDate: ev.endDate,
      count: ev.count,
    }, rangeStart, rangeEnd);
    for (const inst of instances) {
      collected.push({
        event: ev,
        item: {
          id: ev.id,
          title: ev.title,
          startAt: inst.startAt,
          allDay: inst.allDay,
          location: ev.location || '',
          tag: ev.tag ?? null,
        },
      });
    }
  }

  // 같은 날짜에 같은 이벤트가 중복 포함되지 않게 정리
  const seen = new Set<string>();
  return collected.filter(({ item }) => {
    const key = `${item.id}:${dateStr}:${item.startAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function formatDigestLine(item: DigestEventItem): string {
  const timeLabel = item.allDay ? '종일' : (item.startAt.trim().split(/[ T]/)[1] || '').slice(0, 5);
  const itemTitle = item.tag === 'google' ? `[구글] ${item.title}` : item.title;
  return timeLabel ? `· ${timeLabel} ${itemTitle}` : `· ${itemTitle}`;
}

export async function checkDailyDigests(
  now: Date = new Date(),
  pushFn: PushSender = sendPushToUser,
): Promise<{ sentKinds: ('today' | 'tomorrow')[]; sentUsers: number; sentPushes: number }> {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const nowMs = now.getTime();
  const graceMs = LATE_GRACE_MINUTES * 60 * 1000;
  const digestDate = formatDateStr(now);
  const nowStr = formatDateTime(now);

  const windows: { kind: 'today' | 'tomorrow'; targetFire: Date; targetDate: Date }[] = [
    {
      kind: 'today',
      targetFire: new Date(y, m, d, TODAY_DIGEST_HOUR, TODAY_DIGEST_MINUTE, 0, 0),
      targetDate: new Date(y, m, d),
    },
    {
      kind: 'tomorrow',
      targetFire: new Date(y, m, d, TOMORROW_DIGEST_HOUR, TOMORROW_DIGEST_MINUTE, 0, 0),
      targetDate: new Date(y, m, d + 1),
    },
  ];

  const activeUsers = getActiveUsers();
  const activeIds = new Set(activeUsers.map(u => u.id));
  const masterIds = activeUsers.filter(u => u.role === 'master').map(u => u.id);

  const insertDigest = db.prepare(`
    INSERT OR IGNORE INTO calendar_digest_logs (digestDate, kind, userId, sentAt)
    VALUES (?, ?, ?, ?)
  `);

  const sentKinds: ('today' | 'tomorrow')[] = [];
  let sentUsers = 0;
  let sentPushes = 0;

  for (const w of windows) {
    const diffMs = nowMs - w.targetFire.getTime();
    if (diffMs < 0 || diffMs > graceMs) continue;

    const entries = collectEventsForDate(w.targetDate);
    if (entries.length === 0) continue;

    const eventIds = Array.from(new Set(entries.map(e => e.event.id)));
    const participantsMap = loadParticipantsMap(eventIds);

    // 사람마다 자기에게 보이는 일정만 모은다.
    const byUser = new Map<number, DigestEventItem[]>();
    for (const { event, item } of entries) {
      const participantIds = participantsMap.get(event.id) || [];
      const recipients = getEventReminderRecipients(event, participantIds, masterIds, activeIds);
      for (const uid of recipients) {
        const list = byUser.get(uid);
        if (list) list.push(item);
        else byUser.set(uid, [item]);
      }
    }

    const targetDateStr = formatDateStr(w.targetDate);
    const label = w.kind === 'today' ? '오늘' : '내일';
    let kindSent = false;

    for (const [uid, list] of byUser) {
      if (list.length === 0) continue;
      const logged = insertDigest.run(digestDate, w.kind, uid, nowStr);
      if (logged.changes === 0) continue; // 같은 날 이미 발송됨

      list.sort((a, b) => {
        if (a.allDay && !b.allDay) return -1;
        if (!a.allDay && b.allDay) return 1;
        return a.startAt.localeCompare(b.startAt);
      });

      const title = `${label} 일정 ${list.length}개`;
      const preview = list.slice(0, 4).map(formatDigestLine);
      if (list.length > 4) preview.push(`외 ${list.length - 4}개`);
      const body = preview.join('\n');
      const url = list.length === 1
        ? `/schedule?date=${targetDateStr}&event=${list[0].id}`
        : `/schedule?date=${targetDateStr}`;
      const tag = `calendar-digest-${w.kind}-${targetDateStr}`;

      const res = await pushFn(uid, title, body, url, tag);
      sentUsers++;
      sentPushes += res.sent;
      kindSent = true;
      console.log(
        `[CalendarRemind] ${label} 요약(${targetDateStr}) user=${uid} 일정=${list.length}개 구독=${res.subs} 성공=${res.sent} 실패=${res.failed}`,
      );
    }

    if (kindSent) sentKinds.push(w.kind);
  }

  return { sentKinds, sentUsers, sentPushes };
}

// ============================================================
// 스케줄러 진입점
// ============================================================

export async function runCalendarNotifyTick(
  now: Date = new Date(),
  pushFn: PushSender = sendPushToUser,
) {
  const reminders = await checkDueReminders(now, pushFn);
  const digests = await checkDailyDigests(now, pushFn);
  return { reminders, digests };
}

let intervalId: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export function startCalendarNotifyScheduler() {
  if (intervalId) return;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await runCalendarNotifyTick();
    } catch (err) {
      console.error('[CalendarRemind] 스케줄러 오류:', err);
    } finally {
      ticking = false;
    }
  };
  setTimeout(tick, 15 * 1000);
  intervalId = setInterval(tick, CHECK_INTERVAL_MS);
  console.log(
    `[CalendarRemind] 스케줄러 시작 (${CHECK_INTERVAL_MS / 60000}분 주기, 오늘 요약 ${pad2(TODAY_DIGEST_HOUR)}:${pad2(TODAY_DIGEST_MINUTE)}, 내일 요약 ${pad2(TOMORROW_DIGEST_HOUR)}:${pad2(TOMORROW_DIGEST_MINUTE)})`,
  );
}
