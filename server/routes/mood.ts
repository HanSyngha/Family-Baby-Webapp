import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { authenticate } from '../auth.js';
import { ADMIN_USER_IDS } from '../admins.js';
import db from '../db.js';
import { resolveAutoName } from '../geo-places.js';
import { sendPushToUser } from '../push.js';
import { sendFcmDataToUser } from '../fcm.js';

/**
 * 땅콩 기분 (승하·하람 공용 — 그 외 계정은 모든 /api/mood/* 거절).
 * 잠금화면·웹에서 고른 5단계 땅콩 기분 + 시각 + 위치(오프라인 지명 변환).
 * 로그([Mood])에는 id·user·mood·hasPlace만 남기고 좌표나 메모 내용은 찍지 않는다.
 */

export const MOOD_USER_IDS: readonly number[] = ADMIN_USER_IDS;

export const MOOD_META = [
  { key: 'kingkong', label: '킹콩', level: 1 },
  { key: 'pout', label: '뾰루퉁콩', level: 2 },
  { key: 'gloomy', label: '시무룩콩', level: 3 },
  { key: 'happy', label: '땅콩', level: 4 },
  { key: 'excited', label: '싱싱난콩', level: 5 },
] as const;

export type MoodKey = (typeof MOOD_META)[number]['key'];
const VALID_MOODS = new Set<string>(MOOD_META.map((m) => m.key));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RECORDED_AT_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/;

export const NAMKONG_SENDER_ID = 1; // 한승하 발송
export const NAMKONG_TARGET_ID = 3; // 황하람 수신
export const DDANGKONG_SENDER_ID = 3; // 황하람 발송
export const DDANGKONG_TARGET_ID = 1; // 한승하 수신
export const NAMKONG_SONG_PATH = process.env.NAMKONG_SONG_PATH
  ? path.resolve(process.env.NAMKONG_SONG_PATH)
  : path.resolve('data', 'namkong-song.m4a');
export const DDANGKONG_SONG_PATH = process.env.DDANGKONG_SONG_PATH
  ? path.resolve(process.env.DDANGKONG_SONG_PATH)
  : path.resolve('data', 'ddangkong-song.m4a');
const MAX_SONG_BYTES = 10 * 1024 * 1024;

type SongWho = 'namkong' | 'ddangkong';

function resolveSongWho(raw: unknown): SongWho {
  return String(raw || '').trim() === 'ddangkong' ? 'ddangkong' : 'namkong';
}

function songPathFor(who: SongWho): string {
  return who === 'ddangkong' ? DDANGKONG_SONG_PATH : NAMKONG_SONG_PATH;
}

function formatNamkongCard(row: any) {
  if (!row) return null;
  const songWho: SongWho = row.senderId === DDANGKONG_SENDER_ID ? 'ddangkong' : 'namkong';
  return { ...row, withSong: Boolean(row.withSong), songWho };
}

export const NAMKONG_CARDS = [
  { key: 'apology', label: '사과 보내기', buttonLabel: '남콩의 사과 받기', message: '남콩 님께서 사과를 보내셨습니다' },
  { key: 'heart', label: '하트 보내기', buttonLabel: '남콩의 하트 받기', message: '남콩 님께서 하트를 보내셨습니다' },
  { key: 'spine', label: '등꼴 나눠주기', buttonLabel: '남콩의 등골 빨아먹기', message: '남콩 님께서 등꼴을 내 놓았습니다' },
  { key: 'bow', label: '그랜절', buttonLabel: '남콩의 그랜절 받아주기', message: '남콩 님께서 엉덩이를 하늘 높이 들어 머리의 상대적 낮음을 표현하셨습니다' },
] as const;

export const DDANGKONG_CARDS = [
  { key: 'bored', label: '심심풀이 땅콩', buttonLabel: '심심한 땅콩 놀아주기', message: '땅콩이 심심풀이 땅콩을 자처했습니다.' },
  { key: 'lookup', label: '짜리몽땅콩', buttonLabel: '짜리몽땅콩 쓰담쓰담', message: '짜리몽땅콩이 남콩을 올려다봅니다.' },
  { key: 'massage', label: '다리 주물러줘', buttonLabel: '땅콩 다리 주물러주기', message: '땅콩이 다리를 주물러달라고 내밉니다.' },
  { key: 'lost', label: '길 잃은 땅콩', buttonLabel: '길 잃은 땅콩 데리러 가기', message: '땅콩이 남콩이 없어 길을 잃었습니다.' },
] as const;

export type NamkongCardKey =
  | (typeof NAMKONG_CARDS)[number]['key']
  | (typeof DDANGKONG_CARDS)[number]['key'];
type CardMeta = { readonly key: string; readonly label: string; readonly buttonLabel: string; readonly message: string };
const NAMKONG_CARD_BY_KEY = new Map<string, CardMeta>(NAMKONG_CARDS.map((c) => [c.key, c]));
const DDANGKONG_CARD_BY_KEY = new Map<string, CardMeta>(DDANGKONG_CARDS.map((c) => [c.key, c]));
const ALL_CARD_BY_KEY = new Map<string, CardMeta>([...NAMKONG_CARDS, ...DDANGKONG_CARDS].map((c) => [c.key, c]));

export function canUseMood(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && MOOD_USER_IDS.includes(userId);
}

function requireMood(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (!canUseMood(userId)) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

const guard = { preHandler: [authenticate, requireMood] };

function nowSgtSql(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

function todaySgt(): string {
  return nowSgtSql().slice(0, 10);
}

function sevenDaysAgoSgt(): string {
  return new Date(Date.now() + 8 * 3600_000 - 6 * 86400_000).toISOString().slice(0, 10);
}

export function registerMoodRoutes(app: FastifyInstance) {
  app.get('/api/mood/summary', guard, async () => {
    const today = todaySgt();
    const since = sevenDaysAgoSgt();
    const todayCount = (
      db.prepare("SELECT COUNT(*) AS c FROM mood_logs WHERE substr(recordedAt, 1, 10) = ?").get(today) as { c: number }
    ).c;
    const latest = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      ORDER BY m.recordedAt DESC, m.id DESC
      LIMIT 1
    `).get() as any;
    const rows = db.prepare(`
      SELECT mood, COUNT(*) AS count
      FROM mood_logs
      WHERE substr(recordedAt, 1, 10) >= ?
      GROUP BY mood
    `).all(since) as { mood: MoodKey; count: number }[];

    const counts: Record<MoodKey, number> = {
      kingkong: 0,
      pout: 0,
      gloomy: 0,
      happy: 0,
      excited: 0,
    };
    for (const r of rows) {
      if (VALID_MOODS.has(r.mood)) counts[r.mood] = r.count;
    }
    return {
      todayCount,
      latest: latest || null,
      recentCounts: counts,
    };
  });

  app.get('/api/mood/logs', guard, async (request, reply) => {
    const { date = '', limit = '100' } = (request.query || {}) as { date?: string; limit?: string };
    const maxRows = Math.max(1, Math.min(300, parseInt(String(limit), 10) || 100));

    if (date) {
      if (!DATE_RE.test(date)) {
        return reply.code(400).send({ error: 'Invalid date' });
      }
      const logs = db.prepare(`
        SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
        FROM mood_logs m
        LEFT JOIN users u ON u.id = m.userId
        WHERE substr(m.recordedAt, 1, 10) = ?
        ORDER BY m.recordedAt ASC, m.id ASC
        LIMIT ?
      `).all(date, maxRows);
      return { logs };
    }

    const logs = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      ORDER BY m.recordedAt DESC, m.id DESC
      LIMIT ?
    `).all(maxRows);
    return { logs };
  });

  app.post('/api/mood/logs', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    const body = (request.body || {}) as {
      mood?: string;
      recordedAt?: string;
      lat?: number | string | null;
      lng?: number | string | null;
      placeName?: string | null;
      memo?: string;
    };

    const mood = String(body.mood || '').trim();
    if (!VALID_MOODS.has(mood)) {
      return reply.code(400).send({ error: '올바른 기분 값이 아니에요.' });
    }

    let recordedAt = nowSgtSql();
    const rawRec = String(body.recordedAt || '').trim();
    if (rawRec && RECORDED_AT_RE.test(rawRec)) {
      recordedAt = rawRec.replace('T', ' ').slice(0, 19);
      if (recordedAt.length === 16) recordedAt += ':00';
    }

    let lat: number | null = null;
    let lng: number | null = null;
    if (body.lat !== undefined && body.lat !== null && body.lat !== '') {
      const n = Number(body.lat);
      if (Number.isFinite(n) && n >= -90 && n <= 90) lat = n;
    }
    if (body.lng !== undefined && body.lng !== null && body.lng !== '') {
      const n = Number(body.lng);
      if (Number.isFinite(n) && n >= -180 && n <= 180) lng = n;
    }

    let placeName: string | null = typeof body.placeName === 'string' && body.placeName.trim()
      ? body.placeName.trim().slice(0, 120)
      : null;
    if (!placeName && lat !== null && lng !== null) {
      try {
        placeName = resolveAutoName(lat, lng);
      } catch {}
    }

    const memo = typeof body.memo === 'string' ? body.memo.slice(0, 500) : '';

    const r = db.prepare(`
      INSERT INTO mood_logs (userId, mood, recordedAt, lat, lng, placeName, memo)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(userId, mood, recordedAt, lat, lng, placeName, memo);

    const id = Number(r.lastInsertRowid);
    const log = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      WHERE m.id = ?
    `).get(id);
    console.log(`[Mood] created id=${id} user=${userId} mood=${mood} hasPlace=${placeName ? 1 : 0}`);
    return reply.code(201).send({ log });
  });

  app.patch('/api/mood/logs/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const cur = db.prepare('SELECT id FROM mood_logs WHERE id = ?').get(id);
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as {
      mood?: string;
      memo?: string;
      placeName?: string | null;
    };

    const sets: string[] = [];
    const params: any[] = [];
    if (body.mood !== undefined) {
      const m = String(body.mood).trim();
      if (!VALID_MOODS.has(m)) return reply.code(400).send({ error: '올바른 기분 값이 아니에요.' });
      sets.push('mood = ?');
      params.push(m);
    }
    if (body.memo !== undefined) {
      sets.push('memo = ?');
      params.push(String(body.memo).slice(0, 500));
    }
    if (body.placeName !== undefined) {
      sets.push('placeName = ?');
      params.push(body.placeName === null ? null : String(body.placeName).trim().slice(0, 120) || null);
    }
    if (sets.length === 0) return reply.code(400).send({ error: '변경할 내용이 없어요.' });

    params.push(id);
    db.prepare(`UPDATE mood_logs SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    const log = db.prepare(`
      SELECT m.id, m.userId, u.name AS userName, m.mood, m.recordedAt, m.lat, m.lng, m.placeName, m.memo, m.createdAt
      FROM mood_logs m
      LEFT JOIN users u ON u.id = m.userId
      WHERE m.id = ?
    `).get(id);
    console.log(`[Mood] updated id=${id}`);
    return { log };
  });

  app.delete('/api/mood/logs/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const res = db.prepare('DELETE FROM mood_logs WHERE id = ?').run(id);
    if (res.changes === 0) return reply.code(404).send({ error: 'Not found' });
    console.log(`[Mood] deleted id=${id}`);
    return { ok: true };
  });

  // ============================================================
  // 남콩·땅콩 카드 보내기 (승하 id=1 ↔ 하람 id=3 양방향 다음 잠금화면 1회 표시)
  // ============================================================
  app.post('/api/mood/cards', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    const isNamkong = userId === NAMKONG_SENDER_ID;
    const isDdangkong = userId === DDANGKONG_SENDER_ID;
    if (!isNamkong && !isDdangkong) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const body = (request.body || {}) as { cardKey?: string; withSong?: boolean };
    const cardKey = String(body.cardKey || '').trim();
    const meta = isNamkong ? NAMKONG_CARD_BY_KEY.get(cardKey) : DDANGKONG_CARD_BY_KEY.get(cardKey);
    if (!meta) {
      return reply.code(400).send({ error: '올바른 카드가 아니에요.' });
    }
    const targetId = isNamkong ? NAMKONG_TARGET_ID : DDANGKONG_TARGET_ID;
    const songWho: SongWho = isNamkong ? 'namkong' : 'ddangkong';
    const withSong = body.withSong ? 1 : 0;
    const createdAt = nowSgtSql();
    const r = db.prepare(`
      INSERT INTO namkong_cards (senderId, targetId, cardKey, message, withSong, status, createdAt)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(userId, targetId, meta.key, meta.message, withSong, createdAt);
    const id = Number(r.lastInsertRowid);
    const row = db.prepare(`
      SELECT id, senderId, targetId, cardKey, message, withSong, status, createdAt, seenAt
      FROM namkong_cards WHERE id = ?
    `).get(id);
    const fcm = await sendFcmDataToUser(targetId, {
      type: 'namkong_card',
      cardId: String(id),
      cardKey: meta.key,
      message: meta.message,
      withSong: withSong ? '1' : '0',
      songWho,
    }).catch(() => ({ sent: 0, failed: 0, total: 0 }));
    console.log(`[Namkong] sent id=${id} who=${songWho} key=${meta.key} withSong=${withSong} to=${targetId} fcm=${fcm.sent}/${fcm.total}`);
    return reply.code(201).send({ card: formatNamkongCard(row) });
  });

  app.get('/api/mood/cards', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    if (userId !== NAMKONG_SENDER_ID && userId !== DDANGKONG_SENDER_ID) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const rows = db.prepare(`
      SELECT id, senderId, targetId, cardKey, message, withSong, status, createdAt, seenAt
      FROM namkong_cards
      WHERE senderId = ?
      ORDER BY id DESC
      LIMIT 20
    `).all(userId);
    return { cards: rows.map(formatNamkongCard) };
  });

  app.get('/api/mood/cards/pending', guard, async (request) => {
    const userId = (request as any).user.userId as number;
    const row = db.prepare(`
      SELECT id, senderId, targetId, cardKey, message, withSong, status, createdAt, seenAt
      FROM namkong_cards
      WHERE targetId = ? AND status = 'pending'
      ORDER BY id DESC
      LIMIT 1
    `).get(userId);
    return { card: formatNamkongCard(row) };
  });

  app.post('/api/mood/cards/:id/seen', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const row = db.prepare('SELECT id, senderId, targetId, cardKey, status FROM namkong_cards WHERE id = ?').get(id) as
      | { id: number; senderId: number; targetId: number; cardKey: string; status: string }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    if (row.targetId !== userId && row.senderId !== userId) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const wasPending = row.status === 'pending';
    const seenAt = nowSgtSql();
    db.prepare(`
      UPDATE namkong_cards
      SET status = 'seen', seenAt = COALESCE(seenAt, ?)
      WHERE id = ?
    `).run(seenAt, id);
    // 최신 카드를 확인했을 때 같은 방향의 이전 미확인 잔여 카드도 함께 정리해 밀림 방지
    db.prepare(`
      UPDATE namkong_cards
      SET status = 'seen', seenAt = COALESCE(seenAt, ?)
      WHERE senderId = ? AND targetId = ? AND status = 'pending' AND id < ?
    `).run(seenAt, row.senderId, row.targetId, id);
    let notified = 0;
    if (wasPending && userId === row.targetId) {
      const btnLabel = ALL_CARD_BY_KEY.get(row.cardKey)?.buttonLabel || row.cardKey;
      const fromDdangkong = row.senderId === DDANGKONG_SENDER_ID;
      await sendPushToUser(
        row.senderId,
        fromDdangkong ? '💌 땅콩 카드 확인됨' : '💌 남콩 카드 확인됨',
        fromDdangkong ? `남콩님이 「${btnLabel}」를 눌렀어요` : `땅콩님이 「${btnLabel}」를 눌렀어요`,
        '/mood',
        `namkong-seen-${id}`,
      ).catch(() => {});
      notified = 1;
    }
    const updated = db.prepare(`
      SELECT id, senderId, targetId, cardKey, message, withSong, status, createdAt, seenAt
      FROM namkong_cards WHERE id = ?
    `).get(id);
    console.log(`[Namkong] seen id=${id} by=${userId} notified=${notified}`);
    return { card: formatNamkongCard(updated) };
  });

  // ============================================================
  // 남콩 화해쏭 / 땅콩 오 슉슉남콩 음원 (NAS data/*.m4a — 공개 저장소에 두지 않는다)
  // ============================================================
  app.get('/api/mood/song/status', guard, async (request) => {
    const who = resolveSongWho((request.query as { who?: string } | undefined)?.who);
    const filePath = songPathFor(who);
    if (!fs.existsSync(filePath)) return { hasSong: false, size: 0, who };
    const stat = fs.statSync(filePath);
    return { hasSong: stat.size > 0, size: stat.size, who };
  });

  app.get('/api/mood/song', guard, async (request, reply) => {
    const who = resolveSongWho((request.query as { who?: string } | undefined)?.who);
    const filePath = songPathFor(who);
    if (!fs.existsSync(filePath)) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = request.headers.range;
    reply.header('Content-Type', 'audio/mp4');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, no-cache');
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
        if (start >= 0 && start <= end && end < total) {
          reply.code(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${total}`);
          reply.header('Content-Length', end - start + 1);
          return reply.send(fs.createReadStream(filePath, { start, end }));
        }
      }
    }
    reply.header('Content-Length', total);
    return reply.send(fs.createReadStream(filePath));
  });

  app.put('/api/mood/song', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    const who = resolveSongWho((request.query as { who?: string } | undefined)?.who);
    const allowed = who === 'ddangkong'
      ? (userId === DDANGKONG_SENDER_ID || userId === NAMKONG_SENDER_ID)
      : (userId === NAMKONG_SENDER_ID);
    if (!allowed) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const filePath = songPathFor(who);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp`;
    let saved = false;
    let size = 0;
    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          if (saved) {
            part.file.resume();
            continue;
          }
          const mt = String(part.mimetype || '').toLowerCase();
          if (!mt.startsWith('audio/') && mt !== 'video/mp4') {
            part.file.resume();
            return reply.code(400).send({ error: '오디오 파일만 올릴 수 있어요.' });
          }
          await pipeline(part.file, fs.createWriteStream(tmpPath));
          size = fs.statSync(tmpPath).size;
          if (size <= 0 || size > MAX_SONG_BYTES) {
            try { fs.unlinkSync(tmpPath); } catch {}
            return reply.code(400).send({ error: '음원 파일 크기가 맞지 않아요 (최대 10MB).' });
          }
          fs.renameSync(tmpPath, filePath);
          saved = true;
        }
      }
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try { fs.unlinkSync(tmpPath); } catch {}
      }
      throw err;
    }
    if (!saved) return reply.code(400).send({ error: '음원 파일이 필요해요.' });
    console.log(`[Namkong] song updated who=${who} size=${size}`);
    return { ok: true, size, who };
  });

  // ============================================================
  // 삐용삐용 짱짱님 기상 비상 알림 (승하 id=1 전용 발송 → 하람 id=3 즉시 전체화면 사이렌)
  // ============================================================
  app.post('/api/mood/baby-wake', guard, async (request, reply) => {
    const userId = (request as any).user.userId as number;
    if (userId !== NAMKONG_SENDER_ID) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const wakeId = String(Date.now());
    const fcm = await sendFcmDataToUser(NAMKONG_TARGET_ID, {
      type: 'baby_wake',
      wakeId,
      title: '삐용삐용 짱짱님 기상!',
      message: '비상발생! 아기가 깼어요!',
      sentAt: nowSgtSql(),
    }).catch(() => ({ sent: 0, failed: 0, total: 0 }));
    console.log(`[BabyWake] sent wakeId=${wakeId} to=${NAMKONG_TARGET_ID} fcm=${fcm.sent}/${fcm.total}`);
    return reply.code(201).send({ ok: true, wakeId, fcmSent: fcm.sent, fcmTotal: fcm.total });
  });

  app.post('/api/mood/baby-wake/ack', guard, async (request) => {
    const body = (request.body || {}) as { wakeId?: string; choice?: string };
    const wakeId = String(body.wakeId || Date.now()).trim().slice(0, 40);
    const choice = String(body.choice || '').trim();
    const { title, message } =
      choice === 'coming'
        ? { title: '🏃 지금 당장 갈게요!', message: '하람님이 지금 당장 가겠다고 답했어요!' }
        : choice === 'please'
          ? { title: '🙏 짱짱이를 부탁해요!', message: '하람님이 짱짱이를 부탁한다고 답했어요!' }
          : { title: '👶 짱짱님 기상 확인됨', message: '하람님이 비상 알림을 끄고 일어났어요!' };
    await sendPushToUser(
      NAMKONG_SENDER_ID,
      title,
      message,
      '/mood',
      `baby-wake-ack-${wakeId}`,
    ).catch(() => {});
    console.log(`[BabyWake] ack wakeId=${wakeId} choice=${choice || 'default'}`);
    return { ok: true, choice: choice || 'default' };
  });
}
