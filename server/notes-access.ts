import type { FastifyRequest, FastifyReply } from 'fastify';
import path from 'path';
import db from './db.js';
import { isAdminUserId } from './admins.js';
import {
  initNotesDb,
  isNotesEnabled,
  formatShortName,
  getNotedKeys,
} from './notes-db.js';

// family 데이터 폴더 아래 peanut-notes.db 열기
initNotesDb(path.resolve('data'));

const nameCache = new Map<number, { name: string; exp: number }>();
const NAME_TTL_MS = 5 * 60 * 1000;

export function notesAdminFamilyId(user: { userId?: unknown } | undefined | null): number | null {
  const uid = user?.userId;
  return isAdminUserId(uid) ? uid : null;
}

export function canUserUseNotes(user: { userId?: unknown } | undefined | null): boolean {
  return isNotesEnabled() && notesAdminFamilyId(user) !== null;
}

export function requireNotesAdmin(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const familyUserId = notesAdminFamilyId((request as any).user);
  if (familyUserId === null) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  if (!isNotesEnabled()) {
    reply.code(503).send({ error: '기록 기능을 사용할 수 없어요' });
    return;
  }
  (request as any).notesFamilyUserId = familyUserId;
  done();
}

export function getFamilyShortName(familyUserId: number): string {
  const now = Date.now();
  const cached = nameCache.get(familyUserId);
  if (cached && cached.exp > now) return cached.name;
  let fullName: string | null = null;
  try {
    const row = db.prepare('SELECT name FROM users WHERE id = ?').get(familyUserId) as { name: string } | undefined;
    fullName = row?.name ?? null;
  } catch {}
  const short = formatShortName(fullName, familyUserId);
  nameCache.set(familyUserId, { name: short, exp: now + NAME_TTL_MS });
  return short;
}

export function mediaNoteKeyFromRow(row: { id: number; hash?: string | null }): string {
  return row.hash ? row.hash : `fid:${row.id}`;
}

export function resolveMediaNoteKey(
  mediaId: number,
  user: { userId: number; role?: string },
): { found: boolean; key: string | null } {
  if (!Number.isInteger(mediaId) || mediaId <= 0) return { found: false, key: null };
  const row = db.prepare('SELECT id, hash, visibility, ownerId FROM media WHERE id = ?').get(mediaId) as
    | { id: number; hash: string | null; visibility: string | null; ownerId: number | null }
    | undefined;
  if (!row) return { found: false, key: null };
  if (row.visibility === 'private' && row.ownerId !== user.userId) {
    return { found: false, key: null };
  }
  return { found: true, key: mediaNoteKeyFromRow(row) };
}

/** 관리자일 때만 목록 항목에 hasNote: true 일괄 부착 (IN (...) 1회 조회, 비관리자는 필드 자체 없음) */
export function attachHasNote<T extends { id: number; hash?: string | null }>(
  items: T[],
  user: { userId?: unknown } | undefined | null,
): void {
  if (!canUserUseNotes(user) || items.length === 0) return;
  const keys = items.map(it => mediaNoteKeyFromRow(it));
  const noted = getNotedKeys(keys);
  if (noted.size === 0) return;
  for (let i = 0; i < items.length; i++) {
    if (noted.has(keys[i])) {
      (items[i] as any).hasNote = true;
    }
  }
}

export interface ResolvedNoteMedia {
  mediaId: number;
  type: 'image' | 'video';
  width: number | null;
  height: number | null;
}

export interface DayPhotoItem {
  mediaId: number;
  key: string;
  type: 'image' | 'video';
  takenAt: string;
  width: number | null;
  height: number | null;
}

const FID_KEY_RE = /^fid:([1-9]\d*)$/;
const MAX_DAY_PHOTOS = 300;

function nextDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * 사진 키(hash 또는 fid:<familyId>) 목록을 family의 자기 mediaId로 일괄 변환한다(IN 1회).
 * 개인공간(visibility='private') 사진은 소유자 본인일 때만 돌려주고, 아니면 null.
 */
export function resolveNoteMediaKeys(
  keys: string[],
  user: { userId: number; role?: string },
): Record<string, ResolvedNoteMedia | null> {
  const map: Record<string, ResolvedNoteMedia | null> = {};
  const hashKeys: string[] = [];
  const fidIds: number[] = [];
  const hashKeySet = new Set<string>();
  const fidKeySet = new Set<string>();

  for (const raw of keys) {
    if (!raw || raw in map) continue;
    map[raw] = null;
    const m = FID_KEY_RE.exec(raw);
    if (m) {
      const id = Number(m[1]);
      if (Number.isSafeInteger(id) && id > 0) {
        fidIds.push(id);
        fidKeySet.add(raw);
      }
    } else {
      hashKeys.push(raw);
      hashKeySet.add(raw);
    }
  }

  if (hashKeys.length === 0 && fidIds.length === 0) return map;

  const conditions: string[] = [];
  const params: unknown[] = [];
  if (hashKeys.length > 0) {
    conditions.push(`hash IN (${hashKeys.map(() => '?').join(',')})`);
    params.push(...hashKeys);
  }
  if (fidIds.length > 0) {
    conditions.push(`id IN (${fidIds.map(() => '?').join(',')})`);
    params.push(...fidIds);
  }
  params.push(user.userId);

  const rows = db.prepare(`
    SELECT id, hash, type, width, height
    FROM media
    WHERE (${conditions.join(' OR ')})
      AND (visibility IS NULL OR visibility != 'private' OR ownerId = ?)
    ORDER BY CASE WHEN visibility = 'shared' THEN 0 ELSE 1 END, id ASC
  `).all(...params) as {
    id: number;
    hash: string | null;
    type: string;
    width: number | null;
    height: number | null;
  }[];

  for (const row of rows) {
    const entry: ResolvedNoteMedia = {
      mediaId: row.id,
      type: row.type === 'video' ? 'video' : 'image',
      width: row.width ?? null,
      height: row.height ?? null,
    };
    if (row.hash && hashKeySet.has(row.hash) && map[row.hash] === null) {
      map[row.hash] = entry;
    }
    const fidKey = `fid:${row.id}`;
    if (fidKeySet.has(fidKey) && map[fidKey] === null) {
      map[fidKey] = entry;
    }
  }

  return map;
}

/**
 * 그날(갤러리 묶음 기준 createdAt) 하루 이야기에 넣을 수 있는 사진·영상 목록 (시간순, 최대 300).
 * family는 공동 작성이므로 상대가 못 보는 개인공간 사진은 제외하고 공유(shared) 사진만 돌려준다.
 */
export function listDayPhotos(
  date: string,
  _user: { userId: number; role?: string },
): DayPhotoItem[] {
  const nextDate = nextDateStr(date);
  const rows = db.prepare(`
    SELECT id, hash, type, COALESCE(takenAt, createdAt) AS takenAt, width, height
    FROM media
    WHERE visibility = 'shared'
      AND createdAt >= ? AND createdAt < ?
    ORDER BY createdAt ASC, id ASC
    LIMIT ?
  `).all(date, nextDate, MAX_DAY_PHOTOS) as {
    id: number;
    hash: string | null;
    type: string;
    takenAt: string;
    width: number | null;
    height: number | null;
  }[];

  return rows.map(row => ({
    mediaId: row.id,
    key: mediaNoteKeyFromRow(row),
    type: row.type === 'video' ? 'video' : 'image',
    takenAt: row.takenAt,
    width: row.width ?? null,
    height: row.height ?? null,
  }));
}
