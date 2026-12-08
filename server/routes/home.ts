import type { FastifyInstance } from 'fastify';
import db from '../db.js';
import { authenticate } from '../auth.js';
import { checkVaccinationTodos } from './baby.js';
import { expandRecurrence } from '../calendar-notify.js';
import { getNotesDb, getNotedKeys, todayKstDate } from '../notes-db.js';
import { canUserUseNotes, getFamilyShortName, mediaNoteKeyFromRow } from '../notes-access.js';

function pad(n: number) { return String(n).padStart(2, '0'); }

function nextDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function todayKST(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function registerHomeRoutes(app: FastifyInstance) {
  app.get('/api/home/summary', { preHandler: authenticate }, async (request) => {
    const userId = (request as any).user.userId;
    const today = todayKST();
    const now = new Date();

    // 1. Family: users + babies
    const users = db.prepare('SELECT id, name, profileImage, role, birthDate FROM users WHERE banned = 0').all() as any[];
    const babies = db.prepare('SELECT id, name, birthDate FROM babies').all() as any[];

    const family: any[] = [
      ...users.map(u => ({ name: u.name, birthDate: u.birthDate, type: 'parent', role: u.role, profileImage: u.profileImage })),
      ...babies.map(b => ({ name: b.name, birthDate: b.birthDate, type: 'baby', profileImage: null })),
    ];

    // 2. Upcoming birthdays
    const upcomingBirthdays: any[] = [];
    for (const member of family) {
      if (!member.birthDate) continue;
      const bd = new Date(member.birthDate);
      const thisYearBd = new Date(now.getFullYear(), bd.getMonth(), bd.getDate());
      let nextBd = thisYearBd;
      const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (thisYearBd.getTime() < todayDate.getTime()) {
        nextBd = new Date(now.getFullYear() + 1, bd.getMonth(), bd.getDate());
      }
      const daysUntil = Math.round((nextBd.getTime() - todayDate.getTime()) / 86400000);
      const turningAge = nextBd.getFullYear() - bd.getFullYear();
      upcomingBirthdays.push({
        name: member.name,
        monthDay: `${pad(bd.getMonth() + 1)}-${pad(bd.getDate())}`,
        daysUntil,
        turningAge,
        type: member.type,
      });
    }
    upcomingBirthdays.sort((a: any, b: any) => a.daysUntil - b.daysUntil);

    // 3. Today's events + upcoming 5 events
    const todayStart = today + ' 00:00:00';
    const todayEnd = today + ' 23:59:59';
    const todayStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const todayEndDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    const todayEvents = (db.prepare(`
      SELECT e.id, e.title, e.startAt, e.endAt, e.allDay, e.color, e.tag
      FROM calendar_events e
      WHERE e.id NOT IN (SELECT eventId FROM calendar_recurrence)
      AND e.startAt <= ? AND e.endAt >= ?
      AND (e.isPrivate = 0 OR e.creatorId = ? OR EXISTS(SELECT 1 FROM calendar_participants cp WHERE cp.eventId = e.id AND cp.userId = ?))
    `).all(todayEnd, todayStart, userId, userId) as any[]).map(e => ({ ...e, allDay: !!e.allDay, tag: e.tag ?? null }));

    // All recurring events (calendar.ts와 동일한 expandRecurrence로 판정)
    const recurringAll = db.prepare(`
      SELECT e.id, e.creatorId, e.title, e.startAt, e.endAt, e.allDay, e.color, e.tag, e.isPrivate,
        cr.type as recType, cr.interval as recInterval, cr.daysOfWeek, cr.dayOfMonth, cr.monthOfYear, cr.endDate, cr.count
      FROM calendar_events e
      JOIN calendar_recurrence cr ON cr.eventId = e.id
      WHERE (e.isPrivate = 0 OR e.creatorId = ? OR EXISTS(SELECT 1 FROM calendar_participants cp WHERE cp.eventId = e.id AND cp.userId = ?))
    `).all(userId, userId) as any[];

    for (const evt of recurringAll) {
      const instances = expandRecurrence(evt, {
        type: evt.recType,
        interval: evt.recInterval,
        daysOfWeek: evt.daysOfWeek,
        dayOfMonth: evt.dayOfMonth,
        monthOfYear: evt.monthOfYear,
        endDate: evt.endDate,
        count: evt.count,
      }, todayStartDate, todayEndDate);
      for (const inst of instances) {
        todayEvents.push({ id: evt.id, title: evt.title, startAt: inst.startAt, endAt: inst.endAt, allDay: inst.allDay, color: evt.color, tag: evt.tag ?? null });
      }
    }
    todayEvents.sort((a: any, b: any) => {
      if (a.allDay && !b.allDay) return -1;
      if (!a.allDay && b.allDay) return 1;
      return a.startAt.localeCompare(b.startAt);
    });

    // Upcoming events (next 5 after today, including recurring)
    const upcomingNonRec = (db.prepare(`
      SELECT e.id, e.title, e.startAt, e.endAt, e.allDay, e.color, e.tag
      FROM calendar_events e
      WHERE e.id NOT IN (SELECT eventId FROM calendar_recurrence)
      AND e.startAt > ?
      AND (e.isPrivate = 0 OR e.creatorId = ? OR EXISTS(SELECT 1 FROM calendar_participants cp WHERE cp.eventId = e.id AND cp.userId = ?))
      ORDER BY e.startAt ASC
      LIMIT 10
    `).all(todayEnd, userId, userId) as any[]).map(e => ({ ...e, allDay: !!e.allDay, tag: e.tag ?? null }));

    // Expand recurring events for next 90 days (calendar.ts와 동일 규칙)
    const upcomingEvents: any[] = [...upcomingNonRec];
    const tomorrowStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const futureEndDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 90, 23, 59, 59);
    for (const evt of recurringAll) {
      const instances = expandRecurrence(evt, {
        type: evt.recType,
        interval: evt.recInterval,
        daysOfWeek: evt.daysOfWeek,
        dayOfMonth: evt.dayOfMonth,
        monthOfYear: evt.monthOfYear,
        endDate: evt.endDate,
        count: evt.count,
      }, tomorrowStartDate, futureEndDate);
      for (const inst of instances) {
        if (inst.startAt > todayEnd) {
          upcomingEvents.push({
            id: evt.id,
            title: evt.title,
            startAt: inst.startAt,
            endAt: inst.endAt,
            allDay: inst.allDay,
            color: evt.color,
            tag: evt.tag ?? null,
          });
        }
      }
    }
    upcomingEvents.sort((a: any, b: any) => a.startAt.localeCompare(b.startAt));
    upcomingEvents.splice(5); // keep top 5

    // 4. Baby summaries (all babies, younger first)
    const sortedBabies = [...babies].sort((a: any, b: any) => {
      if (!a.birthDate) return 1;
      if (!b.birthDate) return -1;
      return b.birthDate.localeCompare(a.birthDate); // newer birthDate = younger = first
    });

    const babySummaries: any[] = [];
    const todaySql = `date('now', '+9 hours')`;

    for (const baby of sortedBabies) {
      const bid = baby.id;

      const fStats = db.prepare(`
        SELECT COUNT(*) as cnt, COALESCE(SUM(CASE WHEN type='formula' THEN amountMl ELSE 0 END), 0) as totalMl
        FROM feedings WHERE babyId = ? AND startedAt >= ${todaySql}
      `).get(bid) as any;

      const sStats = db.prepare(`
        SELECT COALESCE(SUM(durationSec), 0) as totalSec
        FROM sleeps WHERE babyId = ? AND startedAt >= ${todaySql} AND endedAt IS NOT NULL
      `).get(bid) as any;

      const dStats = db.prepare(`
        SELECT COUNT(*) as cnt,
          COALESCE(SUM(CASE WHEN type IN ('pee','both') THEN 1 ELSE 0 END), 0) as pee,
          COALESCE(SUM(CASE WHEN type IN ('poop','both') THEN 1 ELSE 0 END), 0) as poop
        FROM diapers WHERE babyId = ? AND changedAt >= ${todaySql}
      `).get(bid) as any;

      const lastF = db.prepare('SELECT startedAt, type, amountMl, side, durationSec FROM feedings WHERE babyId = ? ORDER BY startedAt DESC LIMIT 1').get(bid) as any;
      const lastS = db.prepare('SELECT startedAt, endedAt, durationSec FROM sleeps WHERE babyId = ? ORDER BY startedAt DESC LIMIT 1').get(bid) as any;
      const lastD = db.prepare('SELECT changedAt, type, color, consistency FROM diapers WHERE babyId = ? ORDER BY changedAt DESC LIMIT 1').get(bid) as any;
      const fPred = db.prepare("SELECT predictedAt, reasoning FROM baby_predictions WHERE babyId = ? AND type='feeding' ORDER BY createdAt DESC LIMIT 1").get(bid) as any;
      const sPred = db.prepare("SELECT predictedAt, reasoning FROM baby_predictions WHERE babyId = ? AND type='sleep' ORDER BY createdAt DESC LIMIT 1").get(bid) as any;
      const dPred = db.prepare("SELECT predictedAt, reasoning FROM baby_predictions WHERE babyId = ? AND type='diaper' ORDER BY createdAt DESC LIMIT 1").get(bid) as any;

      babySummaries.push({
        babyId: baby.id,
        babyName: baby.name,
        babyBirthDate: baby.birthDate,
        todayFeedingCount: fStats.cnt,
        totalFormulaMl: fStats.totalMl,
        totalSleepMin: Math.floor(sStats.totalSec / 60),
        todayDiaperCount: dStats.cnt,
        todayPeeCount: dStats.pee,
        todayPoopCount: dStats.poop,
        lastFeeding: lastF || null,
        lastSleep: lastS || null,
        lastDiaper: lastD || null,
        feedingPrediction: fPred ? { predictedAt: fPred.predictedAt, reasoning: fPred.reasoning } : null,
        sleepPrediction: sPred ? { predictedAt: sPred.predictedAt, reasoning: sPred.reasoning } : null,
        diaperPrediction: dPred ? { predictedAt: dPred.predictedAt, reasoning: dPred.reasoning } : null,
      });
    }

    // 4.5. Auto-create vaccination todos (runs on each home load)
    try { checkVaccinationTodos(); } catch (err: any) { console.error('[Home] Vaccination todo check error:', err.message); }

    // 5. Todo summary
    const todoActive = db.prepare("SELECT COUNT(*) as cnt FROM todos WHERE status != 'done'").get() as any;
    const todoOverdue = db.prepare(`
      SELECT COUNT(*) as cnt FROM todos WHERE status != 'done' AND dueDate IS NOT NULL AND dueDate < date('now', '+9 hours')
    `).get() as any;

    const result: Record<string, any> = {
      family,
      upcomingBirthdays,
      todayEvents,
      upcomingEvents,
      babySummaries,
      todoSummary: {
        activeCount: todoActive.cnt,
        overdueCount: todoOverdue.cnt,
      },
    };

    // 6. 관리자 전용: 오늘 한 줄 + 오늘 공유 사진 기록 현황 (비관리자 응답에는 필드 자체 없음)
    if (canUserUseNotes((request as any).user)) {
      const kstToday = todayKstDate();
      const kstTomorrow = nextDateStr(kstToday);
      const notesDb = getNotesDb();
      let dayRow: { text: string; updatedBy: number; updatedAt: string } | undefined;
      if (notesDb) {
        try {
          dayRow = notesDb.prepare('SELECT text, updatedBy, updatedAt FROM day_notes WHERE date = ?').get(kstToday) as
            | { text: string; updatedBy: number; updatedAt: string }
            | undefined;
        } catch {}
      }
      const todayPhotos = db.prepare(
        "SELECT id, hash FROM media WHERE visibility = 'shared' AND createdAt >= ? AND createdAt < ?",
      ).all(kstToday, kstTomorrow) as { id: number; hash: string | null }[];
      const photoKeys = todayPhotos.map(r => mediaNoteKeyFromRow(r));
      const notedSet = getNotedKeys(photoKeys);
      let photoNoted = 0;
      for (const k of photoKeys) {
        if (notedSet.has(k)) photoNoted++;
      }

      result.todayNote = {
        date: kstToday,
        text: dayRow ? dayRow.text : null,
        updatedBy: dayRow ? { id: dayRow.updatedBy, name: getFamilyShortName(dayRow.updatedBy) } : null,
        updatedAt: dayRow ? dayRow.updatedAt : null,
        photoTotal: todayPhotos.length,
        photoNoted,
      };
    }

    return result;
  });
}
