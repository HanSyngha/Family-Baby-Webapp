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
