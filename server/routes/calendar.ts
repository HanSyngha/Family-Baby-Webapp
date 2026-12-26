import type { FastifyInstance, FastifyRequest } from 'fastify';
import db from '../db.js';
import { authenticate } from '../auth.js';
import { isAdminUserId } from '../admins.js';
import {
  expandRecurrence,
  formatDateTime,
  notifyCalendarEventChange,
  parseDateTime,
  validateRecurrenceInput,
} from '../calendar-notify.js';

function parseAdminParticipantIds(raw: unknown): { ids: number[] } | { invalid: unknown[] } {
  if (raw === undefined || raw === null) return { ids: [] };
  if (!Array.isArray(raw)) return { invalid: [raw] };
  const ids: number[] = [];
  const invalid: unknown[] = [];
  for (const item of raw) {
    const num = typeof item === 'number' ? item : Number(item);
    if (!isAdminUserId(num)) {
      invalid.push(item);
    } else if (!ids.includes(num)) {
      ids.push(num);
    }
  }
  if (invalid.length > 0) return { invalid };
  return { ids };
}

type EventTag = 'google' | null;

function validateEventTag(raw: unknown): { ok: true; value: EventTag } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (raw === 'google') return { ok: true, value: 'google' };
  return { ok: false, error: "tag must be 'google' or null" };
}

interface EventRow {
  id: number;
  creatorId: number;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  allDay: number;
  color: string;
  tag: EventTag;
  location: string;
  isPrivate: number;
  createdAt: string;
  updatedAt: string;
  creatorName: string;
  creatorImage: string | null;
}

interface RecurrenceRow {
  type: string;
  interval: number;
  daysOfWeek: string | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  endDate: string | null;
  count: number | null;
}

function enrichEvent(event: EventRow) {
  const participants = (db.prepare(`
    SELECT cp.userId, cp.status, u.name, u.profileImage
    FROM calendar_participants cp JOIN users u ON cp.userId = u.id
    WHERE cp.eventId = ?
  `).all(event.id) as any[]);

  const recurrence = db.prepare('SELECT * FROM calendar_recurrence WHERE eventId = ?').get(event.id) as RecurrenceRow | undefined;

  const reminders = (db.prepare('SELECT minutesBefore FROM calendar_reminders WHERE eventId = ?').all(event.id) as { minutesBefore: number }[])
    .map(r => r.minutesBefore);

  return {
    ...event,
    tag: event.tag ?? null,
    allDay: !!event.allDay,
    isPrivate: !!event.isPrivate,
    participants,
    recurrence: recurrence ? {
      type: recurrence.type,
      interval: recurrence.interval,
      daysOfWeek: recurrence.daysOfWeek ? JSON.parse(recurrence.daysOfWeek) : undefined,
      dayOfMonth: recurrence.dayOfMonth,
      monthOfYear: recurrence.monthOfYear,
      endDate: recurrence.endDate,
      count: recurrence.count,
    } : null,
    reminders,
  };
}

export function registerCalendarRoutes(app: FastifyInstance) {
  // 월별 이벤트 목록 (반복 일정 확장 포함)
  app.get('/api/calendar/events', { preHandler: authenticate }, async (request: FastifyRequest, reply) => {
    const { month } = request.query as { month?: string };
    const userId = (request as any).user.userId;

    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
      return reply.code(400).send({ error: 'month required (YYYY-MM)' });
    }

    const [y, m] = month.split('-').map(Number);
    const monthStart = new Date(y, m - 1, 1, 0, 0, 0);
    const monthEnd = new Date(y, m, 0, 23, 59, 59);
    const startStr = formatDateTime(monthStart);
    const endStr = formatDateTime(monthEnd);

    // 비반복 이벤트: 해당 월에 걸치는 것
    const nonRecurring = db.prepare(`
      SELECT e.*, u.name as creatorName, u.profileImage as creatorImage
      FROM calendar_events e
      JOIN users u ON e.creatorId = u.id
      WHERE e.id NOT IN (SELECT eventId FROM calendar_recurrence)
      AND e.startAt <= ? AND e.endAt >= ?
      AND (e.isPrivate = 0 OR e.creatorId = ? OR EXISTS(SELECT 1 FROM calendar_participants cp WHERE cp.eventId = e.id AND cp.userId = ?))
    `).all(endStr, startStr, userId, userId) as EventRow[];

    // 반복 이벤트: base 이벤트
    const recurring = db.prepare(`
      SELECT e.*, u.name as creatorName, u.profileImage as creatorImage
      FROM calendar_events e
      JOIN users u ON e.creatorId = u.id
      JOIN calendar_recurrence cr ON cr.eventId = e.id
      WHERE e.startAt <= ?
      AND (e.isPrivate = 0 OR e.creatorId = ? OR EXISTS(SELECT 1 FROM calendar_participants cp WHERE cp.eventId = e.id AND cp.userId = ?))
    `).all(endStr, userId, userId) as EventRow[];

    const results: any[] = [];

    for (const event of nonRecurring) {
      results.push(enrichEvent(event));
    }

    for (const event of recurring) {
      const recurrence = db.prepare('SELECT * FROM calendar_recurrence WHERE eventId = ?').get(event.id) as RecurrenceRow;
      const instances = expandRecurrence(event, recurrence, monthStart, monthEnd);
      const participants = (db.prepare(`
        SELECT cp.userId, cp.status, u.name, u.profileImage
        FROM calendar_participants cp JOIN users u ON cp.userId = u.id
        WHERE cp.eventId = ?
      `).all(event.id) as any[]);
      const reminders = (db.prepare('SELECT minutesBefore FROM calendar_reminders WHERE eventId = ?').all(event.id) as { minutesBefore: number }[])
        .map(r => r.minutesBefore);
      for (const inst of instances) {
        results.push({
          ...inst,
          tag: inst.tag ?? null,
          participants,
          reminders,
          recurrence: {
            type: recurrence.type,
            interval: recurrence.interval,
            daysOfWeek: recurrence.daysOfWeek ? JSON.parse(recurrence.daysOfWeek) : undefined,
            dayOfMonth: recurrence.dayOfMonth,
            monthOfYear: recurrence.monthOfYear,
            endDate: recurrence.endDate,
            count: recurrence.count,
          },
        });
      }
    }

    results.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return results;
  });

  // 단일 이벤트 조회
  app.get('/api/calendar/events/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = (request as any).user.userId;
    const event = db.prepare(`
      SELECT e.*, u.name as creatorName, u.profileImage as creatorImage
      FROM calendar_events e JOIN users u ON e.creatorId = u.id WHERE e.id = ?
    `).get(Number(id)) as EventRow | undefined;
    if (!event) return reply.code(404).send({ error: 'Event not found' });
    // 비공개 이벤트: 생성자 또는 참여자만 접근
    if (event.isPrivate && event.creatorId !== userId) {
      const isParticipant = db.prepare('SELECT 1 FROM calendar_participants WHERE eventId = ? AND userId = ?').get(event.id, userId);
      if (!isParticipant) return reply.code(403).send({ error: 'Private event' });
    }
    return enrichEvent(event);
  });

  // 이벤트 생성
  app.post('/api/calendar/events', { preHandler: authenticate }, async (request, reply) => {
    const userId = (request as any).user.userId;
    const body = request.body as any;
    const { title, description, startAt, endAt, allDay, color, tag, location, isPrivate, participantIds, recurrence, reminders } = body;

    if (!title || !startAt || !endAt) {
      return reply.code(400).send({ error: 'title, startAt, endAt required' });
    }

    const parsedTag = validateEventTag(tag);
    if (!parsedTag.ok) {
      return reply.code(400).send({ error: parsedTag.error });
    }

    if (recurrence) {
      const recError = validateRecurrenceInput(recurrence);
      if (recError) return reply.code(400).send({ error: recError });
    }

    const parsedParticipants = parseAdminParticipantIds(participantIds);
    if ('invalid' in parsedParticipants) {
      console.warn(`[Calendar] Rejected non-admin participantIds=${JSON.stringify(parsedParticipants.invalid)} by userId=${userId}`);
      return reply.code(400).send({ error: '관리자만 참여자로 지정할 수 있어요' });
    }

    const resolvedColor = color || (parsedTag.value === 'google' ? '#1A73E8' : '#007AFF');
    const result = db.prepare(`
      INSERT INTO calendar_events (creatorId, title, description, startAt, endAt, allDay, color, tag, location, isPrivate)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, title, description || '', startAt, endAt, allDay ? 1 : 0, resolvedColor, parsedTag.value, location || '', isPrivate ? 1 : 0);

    const eventId = result.lastInsertRowid as number;

    // 참여자
    const savedParticipantIds: number[] = [];
    if (parsedParticipants.ids.length) {
      const insertParticipant = db.prepare('INSERT OR IGNORE INTO calendar_participants (eventId, userId) VALUES (?, ?)');
      for (const pid of parsedParticipants.ids) {
        insertParticipant.run(eventId, pid);
        savedParticipantIds.push(pid);
      }
    }

    // 반복 규칙
    if (recurrence?.type) {
      db.prepare(`
        INSERT INTO calendar_recurrence (eventId, type, interval, daysOfWeek, dayOfMonth, monthOfYear, endDate, count)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        eventId,
        recurrence.type,
        recurrence.interval ?? 1,
        recurrence.daysOfWeek ? JSON.stringify(recurrence.daysOfWeek) : null,
        recurrence.dayOfMonth || null,
        recurrence.monthOfYear || null,
        recurrence.endDate || null,
        recurrence.count || null,
      );
    }

    // 리마인더
    if (reminders?.length) {
      const insertReminder = db.prepare('INSERT OR IGNORE INTO calendar_reminders (eventId, minutesBefore) VALUES (?, ?)');
      for (const mins of reminders) {
        insertReminder.run(eventId, mins);
      }
    }

    console.log(`[Calendar] Event created: ${title} by userId=${userId}`);
    const event = db.prepare(`
      SELECT e.*, u.name as creatorName, u.profileImage as creatorImage
      FROM calendar_events e JOIN users u ON e.creatorId = u.id WHERE e.id = ?
    `).get(eventId) as EventRow;
    notifyCalendarEventChange({
      action: 'create',
      actorId: userId,
      event,
      participantIds: savedParticipantIds,
    }).catch(err => console.error('[CalendarRemind] 생성 알림 오류:', err));
    return enrichEvent(event);
  });

  // 이벤트 수정
  app.put('/api/calendar/events/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const eventId = Number(id);
    const body = request.body as any;

    const userId = (request as any).user.userId;
    const existing = db.prepare(
      'SELECT id, title, startAt, endAt, allDay, location, isPrivate, creatorId FROM calendar_events WHERE id = ?'
    ).get(eventId) as {
      id: number;
      title: string;
      startAt: string;
      endAt: string;
      allDay: number;
      location: string;
      isPrivate: number;
      creatorId: number;
    } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Event not found' });
    // 비공개 이벤트: 생성자만 수정
    if (existing.isPrivate && existing.creatorId !== userId) {
      return reply.code(403).send({ error: 'Private event' });
    }

    let validatedTag: EventTag | undefined;
    if (body.tag !== undefined) {
      const parsedTag = validateEventTag(body.tag);
      if (!parsedTag.ok) return reply.code(400).send({ error: parsedTag.error });
      validatedTag = parsedTag.value;
    }

    if (body.recurrence !== undefined && body.recurrence !== null) {
      const recError = validateRecurrenceInput(body.recurrence);
      if (recError) return reply.code(400).send({ error: recError });
    }

    let validatedParticipantIds: number[] | undefined;
    if (body.participantIds !== undefined) {
      const parsedParticipants = parseAdminParticipantIds(body.participantIds);
      if ('invalid' in parsedParticipants) {
        console.warn(`[Calendar] Rejected non-admin participantIds=${JSON.stringify(parsedParticipants.invalid)} on event=${eventId} by userId=${userId}`);
        return reply.code(400).send({ error: '관리자만 참여자로 지정할 수 있어요' });
      }
      validatedParticipantIds = parsedParticipants.ids;
    }

    // 반복 일정은 회차를 열어 고쳐도 저장되는 것은 시리즈 하나다. 화면이 보내는 날짜는 그 회차의 것이라 그대로 적으면
    // 앞 회차가 사라진다 → 회차가 원래 있던 자리(occurrenceStartAt)에서 옮긴 만큼만 시리즈의 처음 날짜를 옮긴다.
    // 반복을 아예 끄면(recurrence: null) 고른 회차 하나만 남기는 뜻이라 보낸 날짜를 그대로 쓴다.
    if (body.occurrenceStartAt && body.startAt && body.endAt && body.recurrence !== null
      && db.prepare('SELECT 1 FROM calendar_recurrence WHERE eventId = ?').get(eventId)) {
      const [from, to, end] = [body.occurrenceStartAt, body.startAt, body.endAt].map((s: string) => parseDateTime(String(s)).getTime());
      const start = parseDateTime(existing.startAt).getTime() + (to - from);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return reply.code(400).send({ error: 'Invalid date' });
      body.startAt = formatDateTime(new Date(start));
      body.endAt = formatDateTime(new Date(start + (end - to)));
    }

    const fields: string[] = [];
    const values: any[] = [];

    for (const [key, col] of [['title', 'title'], ['description', 'description'], ['startAt', 'startAt'], ['endAt', 'endAt'], ['color', 'color'], ['location', 'location']] as const) {
      if (body[key] !== undefined) { fields.push(`${col} = ?`); values.push(body[key]); }
    }
    if (validatedTag !== undefined) { fields.push('tag = ?'); values.push(validatedTag); }
    if (body.allDay !== undefined) { fields.push('allDay = ?'); values.push(body.allDay ? 1 : 0); }
    if (body.isPrivate !== undefined) { fields.push('isPrivate = ?'); values.push(body.isPrivate ? 1 : 0); }

    if (fields.length > 0) {
      fields.push("updatedAt = datetime('now', '+9 hours')");
      db.prepare(`UPDATE calendar_events SET ${fields.join(', ')} WHERE id = ?`).run(...values, eventId);
    }

    // 참여자 갱신
    if (validatedParticipantIds !== undefined) {
      db.prepare('DELETE FROM calendar_participants WHERE eventId = ?').run(eventId);
      const ins = db.prepare('INSERT OR IGNORE INTO calendar_participants (eventId, userId) VALUES (?, ?)');
      for (const pid of validatedParticipantIds) ins.run(eventId, pid);
    }

    // 반복 규칙 갱신
    if (body.recurrence !== undefined) {
      db.prepare('DELETE FROM calendar_recurrence WHERE eventId = ?').run(eventId);
      if (body.recurrence?.type) {
        db.prepare(`
          INSERT INTO calendar_recurrence (eventId, type, interval, daysOfWeek, dayOfMonth, monthOfYear, endDate, count)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          eventId, body.recurrence.type, body.recurrence.interval ?? 1,
          body.recurrence.daysOfWeek ? JSON.stringify(body.recurrence.daysOfWeek) : null,
          body.recurrence.dayOfMonth || null, body.recurrence.monthOfYear || null,
          body.recurrence.endDate || null, body.recurrence.count || null,
        );
      }
    }

    // 리마인더 갱신
    if (body.reminders !== undefined) {
      db.prepare('DELETE FROM calendar_reminders WHERE eventId = ?').run(eventId);
      const ins = db.prepare('INSERT OR IGNORE INTO calendar_reminders (eventId, minutesBefore) VALUES (?, ?)');
      for (const mins of body.reminders) ins.run(eventId, mins);
    }

    console.log(`[Calendar] Event updated: id=${eventId}`);
    const event = db.prepare(`
      SELECT e.*, u.name as creatorName, u.profileImage as creatorImage
      FROM calendar_events e JOIN users u ON e.creatorId = u.id WHERE e.id = ?
    `).get(eventId) as EventRow;

    // 시각·종일·반복이 바뀐 경우에만 해당 일정의 미리 알림 발송 기록을 비워 새 시각에 다시 발송되게 한다.
    const timeChanged = existing.startAt !== event.startAt || !!existing.allDay !== !!event.allDay;
    if (timeChanged || body.recurrence !== undefined) {
      db.prepare('DELETE FROM calendar_reminder_logs WHERE eventId = ?').run(eventId);
    }

    const changes: string[] = [];
    if (existing.title !== event.title) changes.push('제목');
    if (existing.startAt !== event.startAt || existing.endAt !== event.endAt || !!existing.allDay !== !!event.allDay) changes.push('시간');
    if ((existing.location || '') !== (event.location || '')) changes.push('장소');

    const currentParticipants = (db.prepare('SELECT userId FROM calendar_participants WHERE eventId = ?').all(eventId) as { userId: number }[])
      .map(p => p.userId);

    notifyCalendarEventChange({
      action: 'update',
      actorId: userId,
      event,
      participantIds: currentParticipants,
      changes,
    }).catch(err => console.error('[CalendarRemind] 수정 알림 오류:', err));
    return enrichEvent(event);
  });

  // 이벤트 삭제
  app.delete('/api/calendar/events/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = (request as any).user.userId;
    const eventId = Number(id);
    const eventBefore = db.prepare(
      'SELECT id, title, startAt, endAt, allDay, location, isPrivate, creatorId, tag FROM calendar_events WHERE id = ?'
    ).get(eventId) as {
      id: number;
      title: string;
      startAt: string;
      endAt: string;
      allDay: number;
      location: string;
      isPrivate: number;
      creatorId: number;
      tag: EventTag;
    } | undefined;
    if (!eventBefore) return reply.code(404).send({ error: 'Event not found' });
    // 비공개 이벤트: 생성자만 삭제
    if (eventBefore.isPrivate && eventBefore.creatorId !== userId) {
      return reply.code(403).send({ error: 'Private event' });
    }
    // ON DELETE CASCADE로 지워지기 전에 참여자 목록을 읽어 둔다.
    const participantsBefore = (db.prepare('SELECT userId FROM calendar_participants WHERE eventId = ?').all(eventId) as { userId: number }[])
      .map(p => p.userId);
    const result = db.prepare('DELETE FROM calendar_events WHERE id = ?').run(eventId);
    if (result.changes === 0) return reply.code(404).send({ error: 'Event not found' });
    console.log(`[Calendar] Event deleted: id=${id}`);
    notifyCalendarEventChange({
      action: 'delete',
      actorId: userId,
      event: eventBefore,
      participantIds: participantsBefore,
    }).catch(err => console.error('[CalendarRemind] 삭제 알림 오류:', err));
    return { ok: true };
  });

  // 참석 응답
  app.post('/api/calendar/events/:id/respond', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = (request as any).user.userId;
    const { status } = request.body as { status: string };
    if (!['accepted', 'declined', 'pending'].includes(status)) {
      return reply.code(400).send({ error: 'Invalid status' });
    }
    db.prepare('UPDATE calendar_participants SET status = ? WHERE eventId = ? AND userId = ?').run(status, Number(id), userId);
    console.log(`[Calendar] Event ${id} response: userId=${userId} status=${status}`);
    return { ok: true };
  });
}
