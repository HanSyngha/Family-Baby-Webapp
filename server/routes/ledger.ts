import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { authenticate } from '../auth.js';
import db from '../db.js';

/**
 * 승하 전용 가계부 (SGD 지출 기록).
 *
 * - LEDGER_USER_IDS = [1] (1=한승하). 다른 계정(하람 포함)은 모든 /api/ledger/* 에 404를 돌려
 *   존재 자체를 숨긴다.
 * - 금액은 전부 정수 센트(amountCents > 0)로 저장·집계한다(부동소수 합산 금지).
 * - 수입(충전·환전·입금 등, amount <= 0)은 받지 않는다(400).
 * - 로그([Ledger])에는 id·건수만 남기고 금액·가맹점은 찍지 않는다.
 */

export const LEDGER_USER_IDS: readonly number[] = [1];

export const LEDGER_CATEGORIES = [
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

const MAX_AMOUNT_CENTS = 10_000_000_00; // S$ 10,000,000.00
const MAX_BULK_ENTRIES = 5000;
/** 나라를 안 보내면 싱가포르. 한국 원화 결제 등은 같은 날 카드 환율로 SGD 환산해 넣고 country로 구분한다. */
const DEFAULT_COUNTRY = '싱가포르';

export function canUseLedger(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && LEDGER_USER_IDS.includes(userId);
}

function requireLedger(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (!canUseLedger(userId)) {
    console.warn(`[Ledger] 404 user=${userId ?? 'unknown'} ${request.method} ${request.url}`);
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

const guard = { preHandler: [authenticate, requireLedger] };

// ---------- 검증 · 변환 헬퍼 ----------

function isValidCalendarDate(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, mo - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d;
}

export function isValidDateParam(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return false;
  return isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function normalizeSpentAt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().replace('T', ' ');
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::\d{2})?)?$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = m[4] !== undefined ? Number(m[4]) : 0;
  const mm = m[5] !== undefined ? Number(m[5]) : 0;
  if (!isValidCalendarDate(y, mo, d) || hh > 23 || mm > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function parseAmountToCents(raw: unknown): number | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const s = String(raw);
    if (/^\d+(?:\.\d{1,2})?$/.test(s)) {
      const [w, f = ''] = s.split('.');
      const cents = Number(w) * 100 + Number(f.padEnd(2, '0'));
      return Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : null;
    }
    const rounded = Math.round(raw * 100);
    return Number.isSafeInteger(rounded) && rounded > 0 && rounded <= MAX_AMOUNT_CENTS ? rounded : null;
  }

  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/,/g, '');
    if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(cleaned)) return null;
    const [w = '0', f = ''] = cleaned.split('.');
    const cents = Number(w || '0') * 100 + Number(f.padEnd(2, '0'));
    return Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : null;
  }

  return null;
}

function parseOptionalCents(body: Record<string, unknown>): number | null {
  if (body.amount !== undefined) {
    return parseAmountToCents(body.amount);
  }
  if (body.amountCents !== undefined) {
    const c = body.amountCents;
    if (typeof c === 'number' && Number.isSafeInteger(c) && c > 0 && c <= MAX_AMOUNT_CENTS) {
      return c;
    }
    return null;
  }
  return null;
}

function trimStr(v: unknown, max: number): string {
  return String(v ?? '').trim().slice(0, max);
}

function trimNullableStr(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().slice(0, max);
  return s.length > 0 ? s : null;
}

interface ParsedEntry {
  spentAt: string;
  merchant: string;
  category: string;
  amountCents: number;
  source: string;
  original: string | null;
  memo: string;
  country: string;
}

type ParseResult = { ok: true; value: ParsedEntry } | { ok: false; error: string };

function parseNewEntry(raw: unknown): ParseResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '잘못된 요청 형식이에요' };
  }
  const b = raw as Record<string, unknown>;

  const spentAt = normalizeSpentAt(b.spentAt);
  if (!spentAt) {
    return { ok: false, error: '날짜·시간 형식이 올바르지 않아요 (YYYY-MM-DD HH:MM)' };
  }

  const merchant = trimStr(b.merchant, 200);
  if (!merchant) {
    return { ok: false, error: '가맹점을 입력해 주세요' };
  }

  const amountCents = parseOptionalCents(b);
  if (amountCents === null) {
    return { ok: false, error: '금액은 0보다 큰 SGD 지출만 입력할 수 있어요' };
  }

  const category = trimStr(b.category, 50) || '기타';
  const source = trimStr(b.source, 100);
  const original = trimNullableStr(b.original, 100);
  const memo = trimStr(b.memo, 500);
  const country = trimStr(b.country, 30) || DEFAULT_COUNTRY;

  return {
    ok: true,
    value: { spentAt, merchant, category, amountCents, source, original, memo, country },
  };
}

interface LedgerRow {
  id: number;
  spentAt: string;
  merchant: string;
  category: string;
  amountCents: number;
  source: string;
  original: string | null;
  memo: string;
  country: string;
  createdAt: string;
  updatedAt: string;
}

function centsToSgd(cents: number): number {
  return cents / 100;
}

function formatRow(row: LedgerRow) {
  return {
    id: row.id,
    spentAt: row.spentAt,
    merchant: row.merchant,
    category: row.category,
    amount: centsToSgd(row.amountCents),
    amountCents: row.amountCents,
    source: row.source,
    original: row.original,
    memo: row.memo,
    country: row.country,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildDateWhere(fromRaw: unknown, toRaw: unknown): { ok: true; clauses: string[]; params: unknown[] } | { ok: false; error: string } {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (fromRaw !== undefined && fromRaw !== '') {
    if (!isValidDateParam(fromRaw)) {
      return { ok: false, error: 'from 날짜 형식이 올바르지 않아요 (YYYY-MM-DD)' };
    }
    clauses.push('spentAt >= ?');
    params.push(`${fromRaw.trim()} 00:00`);
  }

  if (toRaw !== undefined && toRaw !== '') {
    if (!isValidDateParam(toRaw)) {
      return { ok: false, error: 'to 날짜 형식이 올바르지 않아요 (YYYY-MM-DD)' };
    }
    clauses.push('spentAt <= ?');
    params.push(`${toRaw.trim()} 23:59`);
  }

  return { ok: true, clauses, params };
}

export const LEDGER_UPLOAD_DIR = process.env.LEDGER_UPLOAD_DIR
  ? path.resolve(process.env.LEDGER_UPLOAD_DIR)
  : path.resolve('data', 'ledger-uploads');

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ALLOWED_UPLOAD_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

function ensureUploadDir() {
  if (!fs.existsSync(LEDGER_UPLOAD_DIR)) fs.mkdirSync(LEDGER_UPLOAD_DIR, { recursive: true });
}

function safeUploadPath(filename: string): string | null {
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..')) return null;
  const full = path.resolve(LEDGER_UPLOAD_DIR, base);
  if (!full.startsWith(LEDGER_UPLOAD_DIR + path.sep)) return null;
  return full;
}

function normalizeMerchantForDedup(s: string): string {
  return s.toLowerCase().trim().replace(/[^0-9a-z가-힣]/g, '');
}

function merchantsMatch(a: string, b: string): boolean {
  const na = normalizeMerchantForDedup(a);
  const nb = normalizeMerchantForDedup(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 3 && nb.length >= 3) {
    return na.includes(nb) || nb.includes(na);
  }
  return false;
}

function toMinutesOfDay(spentAt: string): number {
  const hh = Number(spentAt.slice(11, 13)) || 0;
  const mm = Number(spentAt.slice(14, 16)) || 0;
  return hh * 60 + mm;
}

function timesMatchForDedup(a: string, b: string): boolean {
  if (a.slice(0, 10) !== b.slice(0, 10)) return false;
  const ta = a.slice(11, 16);
  const tb = b.slice(11, 16);
  if (ta === '00:00' || tb === '00:00') return true;
  return Math.abs(toMinutesOfDay(a) - toMinutesOfDay(b)) <= 5;
}

function parsePositiveId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ---------- 라우트 등록 ----------

export function registerLedgerRoutes(app: FastifyInstance) {
  // 목록 조회 (최신순)
  app.get('/api/ledger/entries', guard, async (request, reply) => {
    const q = (request.query ?? {}) as { from?: string; to?: string; category?: string };
    const range = buildDateWhere(q.from, q.to);
    if (!range.ok) return reply.code(400).send({ error: range.error });

    const clauses = [...range.clauses];
    const params = [...range.params];

    if (typeof q.category === 'string' && q.category.trim() !== '') {
      clauses.push('category = ?');
      params.push(q.category.trim().slice(0, 50));
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT id, spentAt, merchant, category, amountCents, source, original, memo, country, createdAt, updatedAt
      FROM ledger_entries
      ${where}
      ORDER BY spentAt DESC, id DESC
    `).all(...params) as LedgerRow[];

    return { entries: rows.map(formatRow) };
  });

  // 단건 추가
  app.post('/api/ledger/entries', guard, async (request, reply) => {
    const parsed = parseNewEntry(request.body);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error });

    const { spentAt, merchant, category, amountCents, source, original, memo, country } = parsed.value;
    const r = db.prepare(`
      INSERT INTO ledger_entries (spentAt, merchant, category, amountCents, source, original, memo, country)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(spentAt, merchant, category, amountCents, source, original, memo, country);

    const id = r.lastInsertRowid as number;
    console.log(`[Ledger] create id=${id}`);

    const row = db.prepare(`
      SELECT id, spentAt, merchant, category, amountCents, source, original, memo, country, createdAt, updatedAt
      FROM ledger_entries
      WHERE id = ?
    `).get(id) as LedgerRow;

    return reply.code(201).send(formatRow(row));
  });

  // 일괄 추가 (한 트랜잭션)
  app.post('/api/ledger/entries/bulk', guard, async (request, reply) => {
    const b = request.body as { entries?: unknown } | undefined;
    if (!b || !Array.isArray(b.entries) || b.entries.length === 0) {
      return reply.code(400).send({ error: 'entries 배열에 1건 이상 입력해 주세요' });
    }
    if (b.entries.length > MAX_BULK_ENTRIES) {
      return reply.code(400).send({ error: `한 번에 최대 ${MAX_BULK_ENTRIES}건까지 등록할 수 있어요` });
    }

    const validated: ParsedEntry[] = [];
    for (let i = 0; i < b.entries.length; i++) {
      const parsed = parseNewEntry(b.entries[i]);
      if (!parsed.ok) {
        return reply.code(400).send({ error: parsed.error, index: i });
      }
      validated.push(parsed.value);
    }

    const insertStmt = db.prepare(`
      INSERT INTO ledger_entries (spentAt, merchant, category, amountCents, source, original, memo, country)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const ids = db.transaction((items: ParsedEntry[]) => {
      const insertedIds: number[] = [];
      for (const item of items) {
        const res = insertStmt.run(
          item.spentAt,
          item.merchant,
          item.category,
          item.amountCents,
          item.source,
          item.original,
          item.memo,
          item.country,
        );
        insertedIds.push(res.lastInsertRowid as number);
      }
      return insertedIds;
    })(validated);

    console.log(`[Ledger] bulk inserted=${ids.length}`);
    return reply.code(201).send({ inserted: ids.length, ids });
  });

  // 수정
  app.put('/api/ledger/entries/:id', guard, async (request, reply) => {
    const id = parsePositiveId((request.params as any)?.id);
    if (!id) return reply.code(404).send({ error: 'Not found' });

    const cur = db.prepare(`
      SELECT id, spentAt, merchant, category, amountCents, source, original, memo, country, createdAt, updatedAt
      FROM ledger_entries
      WHERE id = ?
    `).get(id) as LedgerRow | undefined;
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const rawBody = request.body;
    if (rawBody !== undefined && (rawBody === null || typeof rawBody !== 'object' || Array.isArray(rawBody))) {
      return reply.code(400).send({ error: '잘못된 요청 형식이에요' });
    }
    const b = (rawBody ?? {}) as Record<string, unknown>;

    const spentAt = b.spentAt !== undefined ? normalizeSpentAt(b.spentAt) : cur.spentAt;
    if (!spentAt) {
      return reply.code(400).send({ error: '날짜·시간 형식이 올바르지 않아요 (YYYY-MM-DD HH:MM)' });
    }

    const merchant = b.merchant !== undefined ? trimStr(b.merchant, 200) : cur.merchant;
    if (!merchant) {
      return reply.code(400).send({ error: '가맹점을 입력해 주세요' });
    }

    let amountCents = cur.amountCents;
    if (b.amount !== undefined || b.amountCents !== undefined) {
      const parsedCents = parseOptionalCents(b);
      if (parsedCents === null) {
        return reply.code(400).send({ error: '금액은 0보다 큰 SGD 지출만 입력할 수 있어요' });
      }
      amountCents = parsedCents;
    }

    const category = b.category !== undefined ? (trimStr(b.category, 50) || '기타') : cur.category;
    const source = b.source !== undefined ? trimStr(b.source, 100) : cur.source;
    const original = b.original !== undefined ? trimNullableStr(b.original, 100) : cur.original;
    const memo = b.memo !== undefined ? trimStr(b.memo, 500) : cur.memo;
    const country = b.country !== undefined ? (trimStr(b.country, 30) || DEFAULT_COUNTRY) : cur.country;

    db.prepare(`
      UPDATE ledger_entries
      SET spentAt = ?, merchant = ?, category = ?, amountCents = ?, source = ?, original = ?, memo = ?, country = ?,
          updatedAt = datetime('now', '+9 hours')
      WHERE id = ?
    `).run(spentAt, merchant, category, amountCents, source, original, memo, country, id);

    console.log(`[Ledger] update id=${id}`);

    const updated = db.prepare(`
      SELECT id, spentAt, merchant, category, amountCents, source, original, memo, country, createdAt, updatedAt
      FROM ledger_entries
      WHERE id = ?
    `).get(id) as LedgerRow;

    return formatRow(updated);
  });

  // 삭제
  app.delete('/api/ledger/entries/:id', guard, async (request, reply) => {
    const id = parsePositiveId((request.params as any)?.id);
    if (!id) return reply.code(404).send({ error: 'Not found' });

    const r = db.prepare('DELETE FROM ledger_entries WHERE id = ?').run(id);
    if (!r.changes) return reply.code(404).send({ error: 'Not found' });

    console.log(`[Ledger] delete id=${id}`);
    return { ok: true };
  });

  // 요약 (정수 센트 합산)
  app.get('/api/ledger/summary', guard, async (request, reply) => {
    const q = (request.query ?? {}) as { from?: string; to?: string };
    const range = buildDateWhere(q.from, q.to);
    if (!range.ok) return reply.code(400).send({ error: range.error });

    const where = range.clauses.length > 0 ? `WHERE ${range.clauses.join(' AND ')}` : '';

    const agg = db.prepare(`
      SELECT
        COALESCE(SUM(amountCents), 0) AS totalCents,
        COUNT(*) AS count,
        MIN(substr(spentAt, 1, 10)) AS firstDate,
        MAX(substr(spentAt, 1, 10)) AS lastDate
      FROM ledger_entries
      ${where}
    `).get(...range.params) as {
      totalCents: number;
      count: number;
      firstDate: string | null;
      lastDate: string | null;
    };

    const byCategoryRows = db.prepare(`
      SELECT category, SUM(amountCents) AS totalCents, COUNT(*) AS count
      FROM ledger_entries
      ${where}
      GROUP BY category
      ORDER BY totalCents DESC, count DESC, category ASC
    `).all(...range.params) as { category: string; totalCents: number; count: number }[];

    const byDayRows = db.prepare(`
      SELECT substr(spentAt, 1, 10) AS date, SUM(amountCents) AS totalCents, COUNT(*) AS count
      FROM ledger_entries
      ${where}
      GROUP BY date
      ORDER BY date DESC
    `).all(...range.params) as { date: string; totalCents: number; count: number }[];

    const recentSourceRows = db.prepare(`
      SELECT source
      FROM ledger_entries
      WHERE source != ''
      GROUP BY source
      ORDER BY MAX(spentAt) DESC, MAX(id) DESC
      LIMIT 8
    `).all() as { source: string }[];

    return {
      total: centsToSgd(agg.totalCents),
      totalCents: agg.totalCents,
      count: agg.count,
      byCategory: byCategoryRows.map(r => ({
        category: r.category,
        total: centsToSgd(r.totalCents),
        totalCents: r.totalCents,
        count: r.count,
      })),
      byDay: byDayRows.map(r => ({
        date: r.date,
        total: centsToSgd(r.totalCents),
        totalCents: r.totalCents,
        count: r.count,
      })),
      firstDate: agg.firstDate ?? null,
      lastDate: agg.lastDate ?? null,
      recentSources: recentSourceRows.map(r => r.source),
    };
  });

  // ============================================================
  // 결제내역 스크린샷 업로드 · 자동 중복 제거 등록 (한승하 전용)
  // ============================================================
  app.get('/api/ledger/uploads', guard, async (request) => {
    const { status } = (request.query || {}) as { status?: string };
    const where = status && ['pending', 'done', 'error'].includes(status) ? 'WHERE status = ?' : '';
    const params = where ? [status] : [];
    const uploads = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, extractedCount, insertedCount, skippedCount,
             memo, errorMessage, analyzedAt, createdAt
      FROM ledger_uploads
      ${where}
      ORDER BY id DESC
      LIMIT 30
    `).all(...params);
    return { uploads };
  });

  app.post('/api/ledger/uploads', guard, async (request, reply) => {
    ensureUploadDir();
    const userId = (request as any).user.userId as number;
    const parts = request.parts();
    let filename: string | null = null;
    let mimeType = 'image/jpeg';
    let size = 0;
    let memo = '';
    let savedPath: string | null = null;

    try {
      for await (const part of parts) {
        if (part.type === 'file') {
          if (filename) {
            part.file.resume();
            continue;
          }
          const mt = String(part.mimetype || '').toLowerCase();
          if (!mt.startsWith('image/')) {
            part.file.resume();
            return reply.code(400).send({ error: '이미지 파일만 올릴 수 있어요.' });
          }
          mimeType = mt;
          const ext = ALLOWED_UPLOAD_EXT[mt] || path.extname(part.filename || '').toLowerCase() || '.jpg';
          const safeExt = /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : '.jpg';
          filename = `${crypto.randomUUID()}${safeExt}`;
          savedPath = path.join(LEDGER_UPLOAD_DIR, filename);
          await pipeline(part.file, fs.createWriteStream(savedPath));
          size = fs.statSync(savedPath).size;
          if (size <= 0 || size > MAX_UPLOAD_BYTES) {
            try { fs.unlinkSync(savedPath); } catch {}
            savedPath = null;
            return reply.code(400).send({ error: '스크린샷 크기가 맞지 않아요 (최대 20MB).' });
          }
        } else if (part.fieldname === 'memo') {
          memo = String(part.value ?? '').trim().slice(0, 500);
        }
      }
    } catch (err) {
      if (savedPath && fs.existsSync(savedPath)) {
        try { fs.unlinkSync(savedPath); } catch {}
      }
      throw err;
    }

    if (!filename) return reply.code(400).send({ error: '결제내역 스크린샷 이미지가 필요해요.' });

    const r = db.prepare(`
      INSERT INTO ledger_uploads (uploaderId, filename, mimeType, size, status, memo)
      VALUES (?, ?, ?, ?, 'pending', ?)
    `).run(userId, filename, mimeType, size, memo);
    const id = Number(r.lastInsertRowid);
    const upload = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, extractedCount, insertedCount, skippedCount,
             memo, errorMessage, analyzedAt, createdAt
      FROM ledger_uploads WHERE id = ?
    `).get(id);
    console.log(`[Ledger] upload created id=${id} size=${size}`);
    return reply.code(201).send({ upload });
  });

  app.get('/api/ledger/uploads/:id/image', guard, async (request, reply) => {
    const id = parsePositiveId((request.params as any)?.id);
    if (!id) return reply.code(404).send({ error: 'Not found' });
    const row = db.prepare('SELECT filename, mimeType FROM ledger_uploads WHERE id = ?').get(id) as
      | { filename: string; mimeType: string }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    const full = safeUploadPath(row.filename);
    if (!full || !fs.existsSync(full)) return reply.code(404).send({ error: 'File missing' });
    reply.header('Content-Type', row.mimeType || 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(full));
  });

  app.put('/api/ledger/uploads/:id/analysis', guard, async (request, reply) => {
    const id = parsePositiveId((request.params as any)?.id);
    if (!id) return reply.code(404).send({ error: 'Not found' });
    const cur = db.prepare('SELECT id, memo FROM ledger_uploads WHERE id = ?').get(id) as
      | { id: number; memo: string }
      | undefined;
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as {
      status?: string;
      memo?: string | null;
      errorMessage?: string | null;
      entries?: unknown[];
    };
    const status = body.status === 'error' ? 'error' : 'done';
    const nextMemo = body.memo !== undefined && body.memo !== null ? trimStr(body.memo, 500) : cur.memo;

    if (status === 'error') {
      const errMsg = trimStr(body.errorMessage || '자동 분석에 실패했어요.', 300);
      db.prepare(`
        UPDATE ledger_uploads
        SET status = 'error', memo = ?, errorMessage = ?, analyzedAt = datetime('now', '+9 hours')
        WHERE id = ?
      `).run(nextMemo, errMsg, id);
      const upload = db.prepare(`
        SELECT id, uploaderId, mimeType, size, status, extractedCount, insertedCount, skippedCount,
               memo, errorMessage, analyzedAt, createdAt
        FROM ledger_uploads WHERE id = ?
      `).get(id);
      console.log(`[Ledger] upload analyzed id=${id} status=error extracted=0 inserted=0 skipped=0`);
      return { upload };
    }

    const rawEntries = Array.isArray(body.entries) ? body.entries : [];
    const validEntries: ParsedEntry[] = [];
    for (const raw of rawEntries) {
      const parsed = parseNewEntry(raw);
      if (parsed.ok) validEntries.push(parsed.value);
    }

    const result = db.transaction(() => {
      const dates = Array.from(new Set(validEntries.map(e => e.spentAt.slice(0, 10))));
      let existing: { id: number; spentAt: string; merchant: string; amountCents: number }[] = [];
      if (dates.length > 0) {
        const placeholders = dates.map(() => '?').join(', ');
        existing = db.prepare(`
          SELECT id, spentAt, merchant, amountCents
          FROM ledger_entries
          WHERE substr(spentAt, 1, 10) IN (${placeholders})
        `).all(...dates) as { id: number; spentAt: string; merchant: string; amountCents: number }[];
      }

      const consumedIds = new Set<number>();
      const batchExact = new Set<string>();
      const insertStmt = db.prepare(`
        INSERT INTO ledger_entries (spentAt, merchant, category, amountCents, source, original, memo, country)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let insertedCount = 0;
      let skippedCount = 0;

      for (const entry of validEntries) {
        const isTimed = entry.spentAt.slice(11, 16) !== '00:00';
        const exactKey = `${entry.spentAt}|${normalizeMerchantForDedup(entry.merchant)}|${entry.amountCents}`;

        const matchDb = existing.find(
          row =>
            !consumedIds.has(row.id) &&
            row.amountCents === entry.amountCents &&
            timesMatchForDedup(row.spentAt, entry.spentAt) &&
            merchantsMatch(row.merchant, entry.merchant),
        );

        if (matchDb) {
          consumedIds.add(matchDb.id);
          skippedCount++;
          continue;
        }
        if (isTimed && batchExact.has(exactKey)) {
          skippedCount++;
          continue;
        }

        insertStmt.run(
          entry.spentAt,
          entry.merchant,
          entry.category,
          entry.amountCents,
          entry.source,
          entry.original,
          entry.memo,
          entry.country,
        );
        if (isTimed) batchExact.add(exactKey);
        insertedCount++;
      }

      db.prepare(`
        UPDATE ledger_uploads
        SET status = 'done',
            extractedCount = ?,
            insertedCount = ?,
            skippedCount = ?,
            memo = ?,
            errorMessage = NULL,
            analyzedAt = datetime('now', '+9 hours')
        WHERE id = ?
      `).run(validEntries.length, insertedCount, skippedCount, nextMemo, id);

      return { extractedCount: validEntries.length, insertedCount, skippedCount };
    })();

    const upload = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, extractedCount, insertedCount, skippedCount,
             memo, errorMessage, analyzedAt, createdAt
      FROM ledger_uploads WHERE id = ?
    `).get(id);
    console.log(
      `[Ledger] upload analyzed id=${id} status=done extracted=${result.extractedCount} inserted=${result.insertedCount} skipped=${result.skippedCount}`,
    );
    return { upload };
  });

  app.delete('/api/ledger/uploads/:id', guard, async (request, reply) => {
    const id = parsePositiveId((request.params as any)?.id);
    if (!id) return reply.code(404).send({ error: 'Not found' });
    const row = db.prepare('SELECT filename FROM ledger_uploads WHERE id = ?').get(id) as
      | { filename: string }
      | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    db.prepare('DELETE FROM ledger_uploads WHERE id = ?').run(id);
    const full = safeUploadPath(row.filename);
    if (full && fs.existsSync(full)) {
      try { fs.unlinkSync(full); } catch {}
    }
    console.log(`[Ledger] upload deleted id=${id}`);
    return { ok: true };
  });
}
