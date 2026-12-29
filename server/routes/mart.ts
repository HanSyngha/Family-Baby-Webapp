import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { ADMIN_USER_IDS } from '../admins.js';

/**
 * 마트 분석 (승하·하람 공용 — 그 외 계정은 모든 /api/mart/* 404).
 * 영수증 원본은 갤러리 originals/와 분리된 mart-receipts/에 저장한다.
 * 로그([Mart])에는 id·건수·상태만 남기고 금액·가게·품목명은 찍지 않는다.
 */

export const MART_USER_IDS: readonly number[] = ADMIN_USER_IDS;

export const MART_CATEGORIES = [
  '채소·과일',
  '정육·수산',
  '유제품·계란',
  '면·곡물',
  '간식·음료',
  '소스·양념',
  '냉동·즉석',
  '생활용품',
  '육아용품',
  '기타',
] as const;

export const MART_DIR = process.env.MART_DIR
  ? path.resolve(process.env.MART_DIR)
  : path.resolve('data', 'mart-receipts');

const MAX_RECEIPT_BYTES = 20 * 1024 * 1024; // 20MB
const ALLOWED_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

export function canUseMart(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && MART_USER_IDS.includes(userId);
}

function requireMart(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (!canUseMart(userId)) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

const guard = { preHandler: [authenticate, requireMart] };

function ensureDir() {
  if (!fs.existsSync(MART_DIR)) fs.mkdirSync(MART_DIR, { recursive: true });
}

function safeFilePath(filename: string): string | null {
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..')) return null;
  const full = path.resolve(MART_DIR, base);
  if (!full.startsWith(MART_DIR + path.sep)) return null;
  return full;
}

function normalizeName(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

function computeUnitPrice(
  priceCents: number,
  unitQty: number | null,
  unitType: string | null,
): { unitLabel: string | null; unitPriceCents: number | null } {
  if (unitQty == null || !Number.isFinite(unitQty) || unitQty <= 0 || !unitType) {
    return { unitLabel: null, unitPriceCents: null };
  }
  const u = unitType.trim().toLowerCase();
  if (u === 'g' || u === '그램') {
    return { unitLabel: '100g', unitPriceCents: Math.round((priceCents / unitQty) * 100) };
  }
  if (u === 'kg') {
    return { unitLabel: '100g', unitPriceCents: Math.round((priceCents / (unitQty * 1000)) * 100) };
  }
  if (u === 'ml') {
    return { unitLabel: '100ml', unitPriceCents: Math.round((priceCents / unitQty) * 100) };
  }
  if (u === 'l' || u === '리터') {
    return { unitLabel: '100ml', unitPriceCents: Math.round((priceCents / (unitQty * 1000)) * 100) };
  }
  if (u === '개' || u === '봉' || u === '팩' || u === 'ea' || u === '입' || u === '병' || u === '캔' || u === '장') {
    const label = u === 'ea' ? '1개' : `1${u}`;
    return { unitLabel: label, unitPriceCents: Math.round(priceCents / unitQty) };
  }
  return { unitLabel: `1${unitType.trim()}`, unitPriceCents: Math.round(priceCents / unitQty) };
}

function parsePositiveIntOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function parsePositiveFloatOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function registerMartRoutes(app: FastifyInstance) {
  app.get('/api/mart/summary', guard, async () => {
    const pendingCount = (db.prepare("SELECT COUNT(*) AS c FROM mart_receipts WHERE status = 'pending'").get() as { c: number }).c;
    const receiptCount = (db.prepare('SELECT COUNT(*) AS c FROM mart_receipts').get() as { c: number }).c;
    const itemCount = (db.prepare('SELECT COUNT(*) AS c FROM mart_items').get() as { c: number }).c;
    const storeCount = (db.prepare("SELECT COUNT(DISTINCT storeName || '|' || COALESCE(branch, '')) AS c FROM mart_items WHERE storeName != ''").get() as { c: number }).c;
    return { pendingCount, receiptCount, itemCount, storeCount };
  });

  app.get('/api/mart/receipts', guard, async (request) => {
    const { status } = (request.query || {}) as { status?: string };
    const where = status && ['pending', 'done', 'error'].includes(status) ? 'WHERE r.status = ?' : '';
    const params = where ? [status] : [];
    const receipts = db.prepare(`
      SELECT r.id, r.uploaderId, r.mimeType, r.size, r.status, r.storeName, r.branch, r.address, r.paymentMethod, r.purchasedAt,
             r.totalCents, r.memo, r.errorMessage, r.analyzedAt, r.createdAt,
             (SELECT COUNT(*) FROM mart_items mi WHERE mi.receiptId = r.id) AS itemCount
      FROM mart_receipts r
      ${where}
      ORDER BY COALESCE(NULLIF(r.purchasedAt, ''), substr(r.createdAt, 1, 10)) DESC, r.id DESC
    `).all(...params) as any[];
    return { receipts };
  });

  app.get('/api/mart/receipts/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const receipt = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, storeName, branch, address, paymentMethod, purchasedAt,
             totalCents, memo, errorMessage, analyzedAt, createdAt
      FROM mart_receipts WHERE id = ?
    `).get(id) as any;
    if (!receipt) return reply.code(404).send({ error: 'Not found' });
    const items = db.prepare(`
      SELECT id, receiptId, itemName, rawName, category, storeName, branch, purchasedAt,
             priceCents, quantity, unitQty, unitType, unitLabel, unitPriceCents, memo, createdAt
      FROM mart_items WHERE receiptId = ? ORDER BY id ASC
    `).all(id);
    return { receipt, items };
  });

  app.post('/api/mart/receipts', guard, async (request, reply) => {
    ensureDir();
    const userId = (request as any).user.userId as number;
    const parts = request.parts();
    let filename: string | null = null;
    let mimeType = 'image/jpeg';
    let size = 0;
    let memo = '';
    let storeName: string | null = null;
    let purchasedAt: string | null = null;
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
          const ext = ALLOWED_EXT[mt] || path.extname(part.filename || '').toLowerCase() || '.jpg';
          const safeExt = /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : '.jpg';
          filename = `${crypto.randomUUID()}${safeExt}`;
          savedPath = path.join(MART_DIR, filename);
          await pipeline(part.file, fs.createWriteStream(savedPath));
          size = fs.statSync(savedPath).size;
          if (size <= 0 || size > MAX_RECEIPT_BYTES) {
            try { fs.unlinkSync(savedPath); } catch {}
            savedPath = null;
            return reply.code(400).send({ error: '영수증 파일 크기가 맞지 않아요 (최대 20MB).' });
          }
        } else {
          const val = String(part.value ?? '').trim();
          if (part.fieldname === 'memo') memo = val.slice(0, 500);
          else if (part.fieldname === 'storeName' && val) storeName = val.slice(0, 100);
          else if (part.fieldname === 'purchasedAt' && VALID_DATE_RE.test(val)) purchasedAt = val;
        }
      }
    } catch (err) {
      if (savedPath && fs.existsSync(savedPath)) {
        try { fs.unlinkSync(savedPath); } catch {}
      }
      throw err;
    }

    if (!filename) return reply.code(400).send({ error: '영수증 사진이 필요해요.' });

    const r = db.prepare(`
      INSERT INTO mart_receipts (uploaderId, filename, mimeType, size, status, storeName, purchasedAt, memo)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
    `).run(userId, filename, mimeType, size, storeName, purchasedAt, memo);
    const id = Number(r.lastInsertRowid);
    const receipt = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, storeName, purchasedAt,
             totalCents, memo, errorMessage, analyzedAt, createdAt, 0 AS itemCount
      FROM mart_receipts WHERE id = ?
    `).get(id);
    console.log(`[Mart] receipt uploaded id=${id} user=${userId} size=${size}`);
    return reply.code(201).send({ receipt });
  });

  app.get('/api/mart/receipts/:id/image', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const row = db.prepare('SELECT filename, mimeType FROM mart_receipts WHERE id = ?').get(id) as { filename: string; mimeType: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    const full = safeFilePath(row.filename);
    if (!full || !fs.existsSync(full)) return reply.code(404).send({ error: 'File missing' });
    reply.header('Content-Type', row.mimeType || 'image/jpeg');
    reply.header('Cache-Control', 'private, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(full));
  });

  app.put('/api/mart/receipts/:id/analysis', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const cur = db.prepare('SELECT id, storeName, branch, address, paymentMethod, purchasedAt, memo FROM mart_receipts WHERE id = ?').get(id) as any;
    if (!cur) return reply.code(404).send({ error: 'Not found' });

    const body = (request.body || {}) as {
      status?: string;
      storeName?: string | null;
      branch?: string | null;
      address?: string | null;
      paymentMethod?: string | null;
      purchasedAt?: string | null;
      totalCents?: number | null;
      memo?: string | null;
      errorMessage?: string | null;
      items?: any[];
    };

    const status = body.status === 'error' ? 'error' : body.status === 'pending' ? 'pending' : 'done';
    if (status === 'error') {
      db.prepare("UPDATE mart_receipts SET status = 'error', errorMessage = ?, analyzedAt = datetime('now', '+9 hours') WHERE id = ?")
        .run(String(body.errorMessage || '분석 실패').slice(0, 300), id);
      console.log(`[Mart] receipt error id=${id}`);
      return { ok: true, status: 'error', itemCount: 0 };
    }

    const storeName = normalizeName(String(body.storeName ?? cur.storeName ?? '')).slice(0, 100);
    const branch = body.branch !== undefined
      ? (normalizeName(String(body.branch ?? '')).slice(0, 100) || null)
      : (cur.branch || null);
    const address = body.address !== undefined
      ? (normalizeName(String(body.address ?? '')).slice(0, 240) || null)
      : (cur.address || null);
    const paymentMethod = body.paymentMethod !== undefined
      ? (normalizeName(String(body.paymentMethod ?? '')).slice(0, 60) || null)
      : (cur.paymentMethod || null);
    const rawDate = String(body.purchasedAt ?? cur.purchasedAt ?? '').trim();
    const purchasedAt = VALID_DATE_RE.test(rawDate) ? rawDate : (cur.purchasedAt || '');
    const totalCents = body.totalCents !== undefined ? parsePositiveIntOrNull(body.totalCents) : null;
    const memo = body.memo !== undefined && body.memo !== null ? String(body.memo).slice(0, 500) : cur.memo;
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length > 300) return reply.code(400).send({ error: '항목이 너무 많아요 (최대 300).' });

    const del = db.prepare('DELETE FROM mart_items WHERE receiptId = ?');
    const ins = db.prepare(`
      INSERT INTO mart_items (
        receiptId, itemName, rawName, category, storeName, branch, purchasedAt,
        priceCents, quantity, unitQty, unitType, unitLabel, unitPriceCents, memo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    db.transaction(() => {
      db.prepare(`
        UPDATE mart_receipts
        SET status = ?, storeName = ?, branch = ?, address = ?, paymentMethod = ?, purchasedAt = ?, totalCents = ?, memo = ?,
            errorMessage = NULL, analyzedAt = datetime('now', '+9 hours')
        WHERE id = ?
      `).run(status, storeName || null, branch, address, paymentMethod, purchasedAt || null, totalCents, memo, id);

      if (Array.isArray(body.items)) {
        del.run(id);
        for (const it of items) {
          const itemName = normalizeName(String(it?.itemName || it?.rawName || '')).slice(0, 80);
          const priceCents = parsePositiveIntOrNull(it?.priceCents);
          if (!itemName || priceCents === null) continue;
          const rawName = String(it?.rawName || '').trim().slice(0, 120);
          const category = normalizeName(String(it?.category || '기타')).slice(0, 30) || '기타';
          const itemStore = normalizeName(String(it?.storeName || storeName || '')).slice(0, 100);
          const itemBranch = it?.branch !== undefined
            ? (normalizeName(String(it.branch ?? '')).slice(0, 100) || null)
            : branch;
          const itemDate = VALID_DATE_RE.test(String(it?.purchasedAt || '').trim())
            ? String(it.purchasedAt).trim()
            : purchasedAt;
          const quantity = parsePositiveFloatOrNull(it?.quantity) ?? 1;
          const unitQty = parsePositiveFloatOrNull(it?.unitQty);
          const unitType = it?.unitType ? String(it.unitType).trim().slice(0, 16) : null;
          const computed = computeUnitPrice(priceCents, unitQty, unitType);
          const unitLabel = it?.unitLabel ? String(it.unitLabel).trim().slice(0, 20) : computed.unitLabel;
          const unitPriceCents = it?.unitPriceCents !== undefined && it?.unitPriceCents !== null
            ? parsePositiveIntOrNull(it.unitPriceCents)
            : computed.unitPriceCents;
          const itemMemo = String(it?.memo || '').trim().slice(0, 200);

          ins.run(
            id, itemName, rawName, category, itemStore, itemBranch, itemDate,
            priceCents, quantity, unitQty, unitType, unitLabel, unitPriceCents, itemMemo,
          );
          inserted++;
        }
      }
    })();

    console.log(`[Mart] receipt analyzed id=${id} status=${status} items=${inserted}`);
    const receipt = db.prepare(`
      SELECT id, uploaderId, mimeType, size, status, storeName, branch, address, paymentMethod, purchasedAt,
             totalCents, memo, errorMessage, analyzedAt, createdAt,
             (SELECT COUNT(*) FROM mart_items mi WHERE mi.receiptId = mart_receipts.id) AS itemCount
      FROM mart_receipts WHERE id = ?
    `).get(id);
    const savedItems = db.prepare('SELECT * FROM mart_items WHERE receiptId = ? ORDER BY id ASC').all(id);
    return { receipt, items: savedItems };
  });

  app.delete('/api/mart/receipts/:id', guard, async (request, reply) => {
    const id = parseInt((request.params as { id: string }).id, 10);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'Invalid id' });
    const row = db.prepare('SELECT filename FROM mart_receipts WHERE id = ?').get(id) as { filename: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'Not found' });
    db.prepare('DELETE FROM mart_receipts WHERE id = ?').run(id);
    const full = safeFilePath(row.filename);
    if (full && fs.existsSync(full)) {
      try { fs.unlinkSync(full); } catch {}
    }
    console.log(`[Mart] receipt deleted id=${id}`);
    return { ok: true };
  });

  app.get('/api/mart/stores', guard, async () => {
    const stores = db.prepare(`
      SELECT mi.storeName, mi.branch, MAX(r.address) AS address,
             COUNT(*) AS itemCount, COUNT(DISTINCT mi.receiptId) AS receiptCount,
             MAX(mi.purchasedAt) AS latestDate
      FROM mart_items mi
      LEFT JOIN mart_receipts r ON r.id = mi.receiptId
      WHERE mi.storeName != ''
      GROUP BY mi.storeName, COALESCE(mi.branch, '')
      ORDER BY MAX(mi.purchasedAt) DESC, itemCount DESC
    `).all();
    return { stores };
  });

  app.get('/api/mart/compare', guard, async (request) => {
    const { q = '', category = '', store = '' } = (request.query || {}) as {
      q?: string; category?: string; store?: string;
    };
    const conds: string[] = [];
    const params: any[] = [];
    const term = q.trim();
    if (term) {
      conds.push('(itemName LIKE ? OR rawName LIKE ? OR memo LIKE ?)');
      params.push(`%${term}%`, `%${term}%`, `%${term}%`);
    }
    if (category.trim()) {
      conds.push('category = ?');
      params.push(category.trim());
    }
    if (store.trim()) {
      conds.push('storeName = ?');
      params.push(store.trim());
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT id, receiptId, itemName, rawName, category, storeName, branch, purchasedAt,
             priceCents, quantity, unitQty, unitType, unitLabel, unitPriceCents, memo, createdAt
      FROM mart_items
      ${where}
      ORDER BY COALESCE(NULLIF(purchasedAt, ''), substr(createdAt, 1, 10)) DESC, id DESC
    `).all(...params) as any[];

    const storeLabel = (st: string, br: string | null) => (br ? `${st} (${br})` : st);

    type StoreEntry = {
      storeName: string;
      branch: string | null;
      displayName: string;
      latestPriceCents: number;
      minPriceCents: number;
      latestDate: string;
      unitLabel: string | null;
      latestUnitPriceCents: number | null;
      minUnitPriceCents: number | null;
      count: number;
    };
    type Group = {
      itemName: string;
      category: string;
      count: number;
      minPriceCents: number;
      minStore: string;
      latestPriceCents: number;
      latestStore: string;
      latestDate: string;
      unitLabel: string | null;
      minUnitPriceCents: number | null;
      minUnitStore: string | null;
      stores: Map<string, StoreEntry>;
      history: any[];
    };

    const groups = new Map<string, Group>();
    for (const r of rows) {
      const key = normalizeName(r.itemName).toLowerCase();
      const dateStr = r.purchasedAt || String(r.createdAt || '').slice(0, 10);
      const st = r.storeName || '미상';
      const br: string | null = r.branch ? String(r.branch).trim() || null : null;
      const label = storeLabel(st, br);
      let g = groups.get(key);
      if (!g) {
        g = {
          itemName: r.itemName,
          category: r.category,
          count: 0,
          minPriceCents: r.priceCents,
          minStore: label,
          latestPriceCents: r.priceCents,
          latestStore: label,
          latestDate: dateStr,
          unitLabel: r.unitLabel || null,
          minUnitPriceCents: r.unitPriceCents ?? null,
          minUnitStore: r.unitPriceCents != null ? label : null,
          stores: new Map(),
          history: [],
        };
        groups.set(key, g);
      }
      g.count++;
      if (r.priceCents < g.minPriceCents) {
        g.minPriceCents = r.priceCents;
        g.minStore = label;
      }
      if (r.unitPriceCents != null && (g.minUnitPriceCents === null || r.unitPriceCents < g.minUnitPriceCents)) {
        g.minUnitPriceCents = r.unitPriceCents;
        g.minUnitStore = label;
        g.unitLabel = r.unitLabel || g.unitLabel;
      }
      let se = g.stores.get(label);
      if (!se) {
        se = {
          storeName: st,
          branch: br,
          displayName: label,
          latestPriceCents: r.priceCents,
          minPriceCents: r.priceCents,
          latestDate: dateStr,
          unitLabel: r.unitLabel || null,
          latestUnitPriceCents: r.unitPriceCents ?? null,
          minUnitPriceCents: r.unitPriceCents ?? null,
          count: 0,
        };
        g.stores.set(label, se);
      }
      se.count++;
      if (r.priceCents < se.minPriceCents) se.minPriceCents = r.priceCents;
      if (r.unitPriceCents != null && (se.minUnitPriceCents === null || r.unitPriceCents < se.minUnitPriceCents)) {
        se.minUnitPriceCents = r.unitPriceCents;
        se.unitLabel = r.unitLabel || se.unitLabel;
      }
      if (g.history.length < 15) {
        g.history.push({
          id: r.id,
          receiptId: r.receiptId,
          rawName: r.rawName,
          storeName: st,
          branch: br,
          purchasedAt: dateStr,
          priceCents: r.priceCents,
          quantity: r.quantity,
          unitQty: r.unitQty,
          unitType: r.unitType,
          unitLabel: r.unitLabel,
          unitPriceCents: r.unitPriceCents,
        });
      }
    }

    const items = [...groups.values()]
      .map(g => ({
        itemName: g.itemName,
        category: g.category,
        count: g.count,
        minPriceCents: g.minPriceCents,
        minStore: g.minStore,
        latestPriceCents: g.latestPriceCents,
        latestStore: g.latestStore,
        latestDate: g.latestDate,
        unitLabel: g.unitLabel,
        minUnitPriceCents: g.minUnitPriceCents,
        minUnitStore: g.minUnitStore,
        stores: [...g.stores.values()].sort((a, b) => {
          if (a.minUnitPriceCents != null && b.minUnitPriceCents != null) {
            return a.minUnitPriceCents - b.minUnitPriceCents;
          }
          return a.minPriceCents - b.minPriceCents;
        }),
        history: g.history,
      }))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || b.count - a.count);

    return { items };
  });
}
