import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { authenticate } from '../auth.js';
import { ADMIN_USER_IDS } from '../admins.js';
import db from '../db.js';
import { resolveAutoName } from '../geo-places.js';
import { sendPushToUser } from '../push.js';

/**
 * 킹 (승하·하람 공용 — 그 외 계정은 모든 /api/king/* 거절).
 * 짧은 음성 녹음 + 날짜 + 위치(오프라인 지명 변환).
 * 로그([King])에는 id·상태·길이만 남기고 좌표나 받아쓰기 내용은 절대 찍지 않는다.
 */

export const KING_USER_IDS: readonly number[] = ADMIN_USER_IDS;

export const KING_DIR = process.env.KING_DIR
  ? path.resolve(process.env.KING_DIR)
  : path.resolve('data', 'king-audio');

const MAX_AUDIO_BYTES = 50 * 1024 * 1024; // 50MB
const ALLOWED_AUDIO_EXT: Record<string, string> = {
  'audio/mp4': '.m4a',
  'audio/m4a': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
};

export function canUseKing(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && KING_USER_IDS.includes(userId);
}

function requireKing(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (!canUseKing(userId)) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

const guard = { preHandler: [authenticate, requireKing] };

function ensureDir() {
  if (!fs.existsSync(KING_DIR)) fs.mkdirSync(KING_DIR, { recursive: true });
}

function safeFilePath(filename: string): string | null {
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..')) return null;
  const full = path.resolve(KING_DIR, base);
  if (!full.startsWith(KING_DIR + path.sep)) return null;
  return full;
}

const RECORDED_AT_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/;

function nowKstSql(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
}

export function registerKingRoutes(app: FastifyInstance) {
  app.get('/api/king/summary', guard, async () => {
    const total = (db.prepare('SELECT COUNT(*) AS c FROM king_recordings').get() as { c: number }).c;
    const pendingTranscript = (db.prepare("SELECT COUNT(*) AS c FROM king_recordings WHERE transcriptStatus = 'pending'").get() as { c: number }).c;
    return { total, pendingTranscript };
  });

  app.post('/api/king/alert', guard, async (request) => {
    const userId = (request as any).user.userId as number;
    const targets = [...KING_USER_IDS];
    const tag = `king-alert-${Date.now()}`;
    let totalSent = 0;
    for (const targetId of targets) {
      const res = await sendPushToUser(
        targetId,
        '🚨 킹 비상 알림',
        '땅콩이 킹받은 상태입니다 주의하세요',
        '/king',
        tag,
      );
      totalSent += res.sent;
    }
    const ins = db.prepare(`
      INSERT INTO king_alerts (userId, targets, sent)
      VALUES (?, ?, ?)
    `).run(userId, targets.length, totalSent);
    const id = Number(ins.lastInsertRowid);
    console.log(`[King] alert id=${id} by user=${userId} targets=${targets.length} sent=${totalSent}`);
    return { ok: true, id, targets: targets.length, sent: totalSent };
  });

  app.get('/api/king/alerts', guard, async (request) => {
    const rawLimit = Number((request.query as { limit?: string } | undefined)?.limit ?? 30);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 30;
    const alerts = db.prepare(`
      SELECT a.id, a.userId, u.name AS userName, a.targets, a.sent, a.createdAt
      FROM king_alerts a
      LEFT JOIN users u ON u.id = a.userId
      ORDER BY a.id DESC
      LIMIT ?
    `).all(limit);
    return { alerts };
  });

  app.get('/api/king/recordings', guard, async (request) => {
    const { q = '', status = '' } = (request.query || {}) as { q?: string; status?: string };
    const conds: string[] = [];
    const params: any[] = [];
    if (status && ['pending', 'done', 'error'].includes(status)) {
      conds.push('transcriptStatus = ?');
      params.push(status);
    }
    const term = q.trim();
    if (term) {
      conds.push("(COALESCE(transcript, '') LIKE ? OR COALESCE(placeName, '') LIKE ? OR memo LIKE ?)");
      params.push(`%${term}%`, `%${term}%`, `%${term}%`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const recordings = db.prepare(`
      SELECT id, userId, mimeType, size, durationSec, recordedAt, lat, lng, placeName,
             transcript, transcriptStatus, memo, createdAt
      FROM king_recordings
      ${where}
      ORDER BY recordedAt DESC, id DESC
      LIMIT 300
    `).all(...params);
    return { recordings };
  });

  app.post('/api/king/recordings', guard, async (request, reply) => {
    ensureDir();
    const userId = (request as any).user.userId as number;
    const parts = request.parts();
    let filename: string | null = null;
    let mimeType = 'audio/mp4';
    let size = 0;
    let recordedAt = nowKstSql();
    let durationSec: number | null = null;
    let lat: number | null = null;
    let lng: number | null = null;
    let placeName: string | null = null;
    let memo = '';
    let savedPath: string | null = null;

    try {
      for await (const part of parts) {
        if (part.type === 'file') {
          if (filename) {
            part.file.resume();
            continue;
          }
          const rawMt = String(part.mimetype || '').toLowerCase().split(';')[0].trim();
          const isAudio = rawMt.startsWith('audio/') || rawMt === 'video/webm' || rawMt === 'application/octet-stream';
          if (!isAudio) {
            part.file.resume();
            return reply.code(400).send({ error: '음성 파일만 올릴 수 있어요.' });
          }
          mimeType = rawMt.startsWith('audio/') ? rawMt : 'audio/mp4';
          const ext = ALLOWED_AUDIO_EXT[mimeType] || path.extname(part.filename || '').toLowerCase() || '.m4a';
          const safeExt = /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : '.m4a';
          filename = `${crypto.randomUUID()}${safeExt}`;
          savedPath = path.join(KING_DIR, filename);
          await pipeline(part.file, fs.createWriteStream(savedPath));
          size = fs.statSync(savedPath).size;
          if (size <= 0 || size > MAX_AUDIO_BYTES) {
            try { fs.unlinkSync(savedPath); } catch {}
            savedPath = null;
            return reply.code(400).send({ error: '녹음 파일 크기가 맞지 않아요 (최대 50MB).' });
          }
        } else {
          const val = String(part.value ?? '').trim();
          if (part.fieldname === 'recordedAt' && RECORDED_AT_RE.test(val)) {
            recordedAt = val.replace('T', ' ').slice(0, 19);
            if (recordedAt.length === 16) recordedAt += ':00';
          } else if (part.fieldname === 'durationSec' && val) {
            const n = Number(val);
            if (Number.isFinite(n) && n >= 0 && n <= 36000) durationSec = Math.round(n * 10) / 10;
          } else if (part.fieldname === 'lat' && val) {
            const n = Number(val);
            if (Number.isFinite(n) && n >= -90 && n <= 90) lat = n;
          } else if (part.fieldname === 'lng' && val) {
            const n = Number(val);
            if (Number.isFinite(n) && n >= -180 && n <= 180) lng = n;
          } else if (part.fieldname === 'placeName' && val) {
            placeName = val.slice(0, 120);
          } else if (part.fieldname === 'memo') {
            memo = val.slice(0, 500);
          }
        }
      }
    } catch (err) {
      if (savedPath && fs.existsSync(savedPath)) {
        try { fs.unlinkSync(savedPath); } catch {}
      }
      throw err;
    }

    if (!filename) return reply.code(400).send({ error: '녹음 파일이 필요해요.' });

    if (!placeName && lat !== null && lng !== null) {
      try {
        placeName = resolveAutoName(lat, lng);
      } catch {}
    }

    const r = db.prepare(`
      INSERT INTO king_recordings (
        userId, filename, mimeType, size, durationSec, recordedAt, lat, lng, placeName, transcriptStatus, memo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(userId, filename, mimeType, size, durationSec, recordedAt, lat, lng, placeName, memo);

    const id = Number(r.lastInsertRowid);
    const recording = db.prepare(`
      SELECT id, userId, mimeType, size, durationSec, recordedAt, lat, lng, placeName,
             transcript, transcriptStatus, memo, createdAt
      FROM king_recordings WHERE id = ?
    `).get(id);
    console.log(`[King] uploaded id=${id} duration=${durationSec ?? 'na'} size=${size} hasPlace=${placeName ? 1 : 0}`);
    return reply.code(201).send({ recording });
  });

  app.get('/api/king/recordings/:id/audio', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const row = db.prepare('SELECT filename, mimeType, size FROM king_recordings WHERE id = ?').get(id) as
      | { filename: string; mimeType: string; size: number }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    const full = safeFilePath(row.filename);
    if (!full || !fs.existsSync(full)) return reply.code(404).send({ error: 'File missing' });

    const total = fs.statSync(full).size;
    const range = request.headers.range;
    reply.header('Content-Type', row.mimeType || 'audio/mp4');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');

    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
        if (start >= 0 && start <= end && end < total) {
          reply.code(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${total}`);
          reply.header('Content-Length', String(end - start + 1));
          return reply.send(fs.createReadStream(full, { start, end }));
        }
      }
      reply.code(416);
      reply.header('Content-Range', `bytes */${total}`);
      return reply.send();
    }

    reply.header('Content-Length', String(total));
    return reply.send(fs.createReadStream(full));
  });

  app.patch('/api/king/recordings/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const cur = db.prepare('SELECT id FROM king_recordings WHERE id = ?').get(id);
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as {
      transcript?: string | null;
      transcriptStatus?: string;
      memo?: string;
      placeName?: string | null;
    };

    const sets: string[] = [];
    const params: any[] = [];
    if (body.transcript !== undefined) {
      sets.push('transcript = ?');
      params.push(body.transcript === null ? null : String(body.transcript).slice(0, 20000));
    }
    if (body.transcriptStatus !== undefined && ['pending', 'done', 'error'].includes(body.transcriptStatus)) {
      sets.push('transcriptStatus = ?');
      params.push(body.transcriptStatus);
    }
    if (body.memo !== undefined) {
      sets.push('memo = ?');
      params.push(String(body.memo).slice(0, 500));
    }
    if (body.placeName !== undefined) {
      sets.push('placeName = ?');
      params.push(body.placeName === null ? null : String(body.placeName).trim().slice(0, 120) || null);
    }
    if (sets.length === 0) return reply.code(400).send({ error: 'No fields to update' });

    params.push(id);
    db.prepare(`UPDATE king_recordings SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    const recording = db.prepare(`
      SELECT id, userId, mimeType, size, durationSec, recordedAt, lat, lng, placeName,
             transcript, transcriptStatus, memo, createdAt
      FROM king_recordings WHERE id = ?
    `).get(id) as any;
    console.log(`[King] updated id=${id} status=${recording.transcriptStatus}`);
    return { recording };
  });

  app.delete('/api/king/recordings/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const row = db.prepare('SELECT filename FROM king_recordings WHERE id = ?').get(id) as { filename: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    db.prepare('DELETE FROM king_recordings WHERE id = ?').run(id);
    const full = safeFilePath(row.filename);
    if (full && fs.existsSync(full)) {
      try { fs.unlinkSync(full); } catch {}
    }
    console.log(`[King] deleted id=${id}`);
    return { ok: true };
  });
}
