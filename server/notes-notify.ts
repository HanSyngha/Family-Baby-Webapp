/**
 * 매일 21:00 KST '오늘 한 줄' 밤 알림 스케줄러 (family 서버 전용).
 *
 * - 1분 주기로 체크하며 KST 21:00~21:59 사이에만 동작한다(22:00 이후에는 생략).
 * - 오늘 날짜(갤러리 묶음 기준 createdAt)의 공유 사진이 1장 이상이고
 *   그날 day_notes가 비어 있으면 관리자 1·3 각자에게 sendPushToUser(웹푸시+FCM)로 보낸다.
 * - note_nudges(date, userId) PRIMARY KEY로 1일 1회 발송을 보장한다.
 */
import db from './db.js';
import { ADMIN_USER_IDS } from './admins.js';
import { sendPushToUser } from './push.js';
import { getNotesDb, nowKstTimestamp } from './notes-db.js';

export const NUDGE_CHECK_INTERVAL_MS = 60 * 1000;
export const NUDGE_HOUR_KST = 21;

export type NotePushSender = (
  userId: number,
  title: string,
  body: string,
  url?: string,
  tag?: string,
) => Promise<{ sent: number; failed: number; subs: number }>;

export interface NoteNudgeResult {
  date: string;
  photoCount: number;
  sentUsers: number;
  sentPushes: number;
  skippedReason?: 'outside_window' | 'notes_disabled' | 'already_written' | 'no_photos';
}

function nextDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export async function checkNoteNudge(
  now: Date = new Date(),
  pushFn: NotePushSender = sendPushToUser,
): Promise<NoteNudgeResult> {
  // 서버 TZ 설정과 무관하게 정확한 KST 시각 계산
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const kstDate = kst.toISOString().slice(0, 10);
  const kstHour = kst.getUTCHours();

  // 21:00~21:59 KST만 대상 (21시 이전 또는 22시 이후 생략)
  if (kstHour !== NUDGE_HOUR_KST) {
    return { date: kstDate, photoCount: 0, sentUsers: 0, sentPushes: 0, skippedReason: 'outside_window' };
  }

  const notesDb = getNotesDb();
  if (!notesDb) {
    return { date: kstDate, photoCount: 0, sentUsers: 0, sentPushes: 0, skippedReason: 'notes_disabled' };
  }

  const existingDayNote = notesDb.prepare('SELECT 1 FROM day_notes WHERE date = ?').get(kstDate);
  if (existingDayNote) {
    return { date: kstDate, photoCount: 0, sentUsers: 0, sentPushes: 0, skippedReason: 'already_written' };
  }

  const tomorrow = nextDateStr(kstDate);
  const photoRow = db.prepare(
    "SELECT COUNT(*) as cnt FROM media WHERE visibility = 'shared' AND createdAt >= ? AND createdAt < ?",
  ).get(kstDate, tomorrow) as { cnt: number };
  const photoCount = photoRow?.cnt ?? 0;

  if (photoCount < 1) {
    return { date: kstDate, photoCount: 0, sentUsers: 0, sentPushes: 0, skippedReason: 'no_photos' };
  }

  const insertNudge = notesDb.prepare(
    'INSERT OR IGNORE INTO note_nudges (date, userId, sentAt) VALUES (?, ?, ?)',
  );
  const sentAt = nowKstTimestamp();
  const title = '오늘 한 줄';
  const body = `오늘 사진 ${photoCount}장 — 하루를 한 줄로 남겨 볼까요?`;
  const url = '/home';
  const tag = `notes-nudge-${kstDate}`;

  let sentUsers = 0;
  let sentPushes = 0;

  for (const uid of ADMIN_USER_IDS) {
    const activeUser = db.prepare('SELECT id FROM users WHERE id = ? AND banned = 0').get(uid) as { id: number } | undefined;
    if (!activeUser) continue;

    const claim = insertNudge.run(kstDate, uid, sentAt);
    if (claim.changes === 0) continue; // 오늘 이미 발송됨

    try {
      const res = await pushFn(uid, title, body, url, tag);
      sentUsers++;
      sentPushes += res.sent;
      console.log(
        `[Notes] 밤 알림(${kstDate}) user=${uid} 사진=${photoCount}장 구독=${res.subs} 성공=${res.sent} 실패=${res.failed}`,
      );
    } catch (err: any) {
      console.error(`[Notes] 밤 알림 발송 실패(${kstDate}) user=${uid}:`, err?.message || err);
    }
  }

  return { date: kstDate, photoCount, sentUsers, sentPushes };
}

let intervalId: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export function startNoteNudgeScheduler() {
  if (intervalId) return;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await checkNoteNudge();
    } catch (err: any) {
      console.error('[Notes] 밤 알림 스케줄러 오류:', err?.message || err);
    } finally {
      ticking = false;
    }
  };
  setTimeout(tick, 20 * 1000);
  intervalId = setInterval(tick, NUDGE_CHECK_INTERVAL_MS);
  console.log(`[Notes] 밤 알림 스케줄러 시작 (${NUDGE_CHECK_INTERVAL_MS / 60000}분 주기, ${NUDGE_HOUR_KST}:00 KST)`);
}
