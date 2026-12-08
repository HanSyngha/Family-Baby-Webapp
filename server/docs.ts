import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Transform, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { isAdminUserId } from './admins.js';
import { formatShortName } from './notes-db.js';

/**
 * 문서 — 중요 문서(여권·비자·계약서 등 원본 파일)와 HTML 보고서를 승하·하람이 보관하고 찾는다.
 *
 * - 문서마다 visibility: 'me'(기본, 올린 사람의 개인공간 — 올린 사람만 본다) 또는 'both'(공유공간).
 *   'me' 문서는 상대에게 목록·검색·분류 개수·파일 어디에도 나오지 않는다(404).
 * - 공유하기·공유 취소·정보 고치기·파일 교체·삭제는 올린 사람만. 상대는 공유 문서를 보기·내려받기만.
 * - 파일은 <dir>/<UUID>.<확장자>. 갤러리(media·originals)와 섞지 않아 땅콩땅콩 동기화·Peanut World에 안 걸린다.
 * - kind='html' 보고서는 CSP sandbox(불투명 출처)로만 내보낸다 → 보고서 스크립트가 앱 쿠키·API에 닿지 못한다.
 * - 매우 민감한 문서라 로그엔 id·kind·크기만 남긴다(제목·파일명·본문 금지).
 * - 라우트 등록은 db·폴더·인증을 주입받는다(테스트가 메모리 DB와 임시 폴더로 돌릴 수 있게).
 */

export const DOCS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'html')),
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    docDate TEXT,
    filename TEXT NOT NULL UNIQUE,
    origName TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    pages INTEGER,
    searchText TEXT,
    hash TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'me' CHECK (visibility IN ('me', 'both')),
    createdBy INTEGER NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
  );
  CREATE INDEX IF NOT EXISTS idx_docs_owner ON docs(createdBy, visibility);
  CREATE INDEX IF NOT EXISTS idx_docs_visibility ON docs(visibility);
  CREATE INDEX IF NOT EXISTS idx_docs_hash ON docs(hash);
`;

export const DOC_CATEGORIES = [
  '신분·비자', '회사·계약', '급여·경력', '학력', '집·이사',
  '금융·세금', '건강·육아', '여행·항공', '보고서', '기타',
] as const;

export const DOC_MAX_BYTES = 50 * 1024 * 1024;
export const DOC_PAGE_SIZE = 30;
export const SEARCH_TEXT_MAX = 200_000;
const TITLE_MAX = 200;
const SUMMARY_MAX = 2000;
const TAG_MAX = 30;
const TAGS_MAX = 20;
const PREVIEW_MAX = 1500;
const SNIPPET_SIDE = 40;
const SEARCH_WORDS_MAX = 8;
// searchText(PDF 본문)가 한글 20만 자면 UTF-8로 60만 바이트쯤 → 여유 있게 2MB
const FIELD_MAX_BYTES = 2 * 1024 * 1024;

/** 보고서(html) 응답에 반드시 붙는 CSP. sandbox에 allow-same-origin이 없어 문서가 불투명 출처가 된다. */
export const DOC_HTML_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; media-src data: blob:";

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** 허용 형식(확장자 → 저장 확장자·내보낼 MIME). 이 밖은 400. html은 kind='html'일 때만. */
const TYPES: Record<string, { ext: string; mime: string; html?: true; text?: true }> = {
  pdf: { ext: 'pdf', mime: 'application/pdf' },
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  heic: { ext: 'heic', mime: 'image/heic' },
  docx: { ext: 'docx', mime: DOCX },
  xlsx: { ext: 'xlsx', mime: XLSX },
  pptx: { ext: 'pptx', mime: PPTX },
  txt: { ext: 'txt', mime: 'text/plain; charset=utf-8', text: true },
  md: { ext: 'md', mime: 'text/markdown; charset=utf-8', text: true },
  html: { ext: 'html', mime: 'text/html; charset=utf-8', html: true, text: true },
  htm: { ext: 'html', mime: 'text/html; charset=utf-8', html: true, text: true },
};

// 확장자가 없는 파일(폰 카메라 등)은 보낸 MIME으로 형식을 정한다.
const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  [DOCX]: 'docx',
  [XLSX]: 'xlsx',
  [PPTX]: 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html',
};

/** 미리 볼 수 없어 보기 화면이 본문 앞부분(preview)을 보여 주는 형식 */
const PREVIEW_MIMES = new Set([DOCX, XLSX, PPTX, 'image/heic', 'text/plain; charset=utf-8', 'text/markdown; charset=utf-8']);

/**
 * 보고서 화면이 '아래로 스크롤하면 위 바를 숨기려고' 보고서 끝에 붙여 내보내는 작은 스크립트.
 * 보고서는 불투명 출처라 부모가 스크롤을 볼 수 없어서, 스크롤 방향만 부모에게 알린다.
 * 문서 끝(</html> 뒤)에 붙이므로 원문을 고치지 않는다. 내려받기(?download=1)는 원본 그대로.
 */
export const DOC_HTML_SCROLL_SCRIPT =
  '\n<script>(function(){var m=new WeakMap();function f(e){var t=e.target;var el=t&&t.nodeType===1?t:(document.scrollingElement||document.documentElement);' +
  'var y=el.scrollTop||0;var p=m.has(el)?m.get(el):0;if(Math.abs(y-p)<6)return;m.set(el,y);' +
  "try{parent.postMessage({pfDocsScroll:1,y:y,d:y>p?1:-1},'*')}catch(_){}}" +
  "document.addEventListener('scroll',f,{capture:true,passive:true})})();</script>\n";

type Db = Database.Database;
type PreHandler = (request: FastifyRequest, reply: FastifyReply, done: () => void) => void;
type Visibility = 'me' | 'both';
type Space = 'mine' | 'shared';

interface DocRow {
  id: number;
  kind: 'file' | 'html';
  title: string;
  category: string;
  tags: string;
  summary: string;
  docDate: string | null;
  filename: string;
  origName: string;
  mime: string;
  size: number;
  pages: number | null;
  hash: string;
  visibility: Visibility;
  createdBy: number;
  createdAt: string;
  updatedAt: string;
  userName?: string | null;
  searchText?: string | null;
  preview?: string | null;
  sortKey?: string;
}

export interface DocItem {
  id: number;
  kind: 'file' | 'html';
  title: string;
  category: string;
  tags: string[];
  summary: string;
  docDate: string | null;
  origName: string;
  mime: string;
  size: number;
  pages: number | null;
  visibility: Visibility;
  space: Space;
  mine: boolean;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  /** 파일 주소에 붙이는 판 표시(파일 sha256 앞 12자) — 파일을 바꾸면 주소가 바뀐다 */
  v: string;
  preview: string | null;
  snippet?: string | null;
}

class BadRequest extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------- 값 다듬기 ----------

function kstNow(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return Array.from(v.replace(/\r\n?/g, '\n').trim()).slice(0, max).join('');
}

function cleanOrigName(name: string | undefined): string {
  const base = path.basename(String(name ?? '').replace(/\\/g, '/'));
  // 제어 문자 제거
  return Array.from(base.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, TITLE_MAX).join('');
}

function stripExt(name: string): string {
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

/** 확장자(없으면 MIME)로 형식을 정한다. 허용 밖이면 null. */
function typeOf(origName: string, mimetype: string | undefined) {
  let ext = path.extname(origName).slice(1).toLowerCase();
  if (!ext) ext = EXT_BY_MIME[String(mimetype ?? '').split(';')[0].trim().toLowerCase()] ?? '';
  return TYPES[ext] ?? null;
}

/** '신분 · 비자', '신분・비자' 같은 표기 차이는 맞춰 준다. 목록 밖이면 null. */
export function normalizeCategory(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, '').replace(/[・･‧•∙⋅/.]/g, '·');
  return (DOC_CATEGORIES as readonly string[]).includes(s) ? s : null;
}

export function normalizeTags(v: unknown): string {
  const raw = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[,，、]/) : [];
  const out: string[] = [];
  for (const t of raw) {
    const tag = Array.from(t.replace(/\s+/g, ' ').trim().replace(/^#/, '')).slice(0, TAG_MAX).join('');
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= TAGS_MAX) break;
  }
  return out.join(',');
}

function splitTags(tags: string): string[] {
  return tags ? tags.split(',').filter(Boolean) : [];
}

function isValidDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** '' / null → null, 올바른 날짜 → 그대로, 그 밖 → 400 */
function parseDocDate(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !isValidDate(v.trim())) throw new BadRequest('날짜는 YYYY-MM-DD 형식이어야 해요');
  return v.trim();
}

function parseVisibility(v: unknown, fallback: Visibility): Visibility {
  if (v === undefined || v === null || v === '') return fallback;
  if (v === 'me' || v === 'both') return v;
  throw new BadRequest("visibility는 'me' 또는 'both'여야 해요");
}

function parsePages(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw new BadRequest('pages는 1 이상의 정수여야 해요');
  return n;
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ' '; } })
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** searchText를 안 보냈으면 글자 형식(txt·md·html)은 파일에서 직접 뽑는다. 그 밖은 null. */
function deriveSearchText(filePath: string, type: { html?: true; text?: true }): string | null {
  if (!type.text) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const text = type.html ? htmlToText(raw) : raw;
    return cleanText(text, SEARCH_TEXT_MAX) || null;
  } catch {
    return null;
  }
}

function escapeLike(word: string): string {
  return word.replace(/[\\%_]/g, m => `\\${m}`);
}

export function searchWords(q: unknown): string[] {
  if (typeof q !== 'string') return [];
  return q.trim().split(/\s+/).filter(Boolean).slice(0, SEARCH_WORDS_MAX).map(w => Array.from(w).slice(0, 50).join(''));
}

/** 본문에서 처음 걸린 낱말 앞뒤 40자. 본문에 안 걸렸으면 null. */
export function makeSnippet(text: string | null | undefined, words: string[]): string | null {
  if (!text || words.length === 0) return null;
  const lower = text.toLowerCase();
  let best = -1;
  let len = 0;
  for (const w of words) {
    const i = lower.indexOf(w.toLowerCase());
    if (i >= 0 && (best < 0 || i < best)) {
      best = i;
      len = w.length;
    }
  }
  if (best < 0) return null;
  const start = Math.max(0, best - SNIPPET_SIDE);
  const end = Math.min(text.length, best + len + SNIPPET_SIDE);
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`;
}

function contentDisposition(type: 'inline' | 'attachment', name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'document';
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** 'bytes=a-b' / 'bytes=a-' / 'bytes=-n' 하나만. 잘못됐으면 null(→ 416). */
function parseRange(header: string, size: number): { start: number; end: number } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n <= 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return null;
  return { start, end };
}

async function drain(stream: NodeJS.ReadableStream) {
  await pipeline(stream, new Writable({ write(_chunk, _enc, cb) { cb(); } }));
}

function unlinkQuiet(p: string) {
  try { fs.unlinkSync(p); } catch { /* 이미 없음 */ }
}

// ---------- 업로드 읽기 ----------

interface ReceivedFile {
  tmpPath: string;
  origName: string;
  type: (typeof TYPES)[string];
  size: number;
  hash: string;
}

/**
 * multipart를 끝까지 읽는다(필드가 파일 앞이든 뒤든). 파일은 임시 이름으로 저장하면서 sha256을 잰다.
 * 문제가 있으면 남은 본문까지 비우고 BadRequest를 던진다(중간에 끊으면 클라가 응답 대신 연결 끊김을 본다).
 */
async function receiveUpload(request: FastifyRequest, dir: string): Promise<{ file: ReceivedFile; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw new BadRequest('multipart/form-data로 file을 보내 주세요');
  const fields: Record<string, string> = {};
  const tmpPath = path.join(dir, `.upload-${crypto.randomUUID()}`);
  let file: ReceivedFile | null = null;
  let problem: BadRequest | null = null;
  try {
    const parts = request.parts({
      limits: { fileSize: DOC_MAX_BYTES, files: 1, fields: 20, parts: 24, fieldSize: FIELD_MAX_BYTES },
    });
    for await (const part of parts) {
      if (part.type !== 'file') {
        if (typeof part.value === 'string' && !(part.fieldname in fields)) fields[part.fieldname] = part.value;
        continue;
      }
      if (part.fieldname !== 'file' || file || problem) {
        await drain(part.file);
        continue;
      }
      const origName = cleanOrigName(part.filename);
      const type = typeOf(origName, part.mimetype);
      if (!type) {
        problem = new BadRequest('올릴 수 없는 형식이에요 (pdf·jpg·png·webp·heic·docx·xlsx·pptx·txt·md·html만)');
        await drain(part.file);
        continue;
      }
      const hash = crypto.createHash('sha256');
      let size = 0;
      const tap = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          hash.update(chunk);
          size += chunk.length;
          cb(null, chunk);
        },
      });
      await pipeline(part.file, tap, fs.createWriteStream(tmpPath));
      if (part.file.truncated) {
        unlinkQuiet(tmpPath);
        problem = new BadRequest('파일은 50MB까지 올릴 수 있어요', 413);
        continue;
      }
      file = { tmpPath, origName: origName || `document.${type.ext}`, type, size, hash: hash.digest('hex') };
    }
  } catch (e) {
    unlinkQuiet(tmpPath);
    const code = (e as { code?: string }).code;
    if (code === 'FST_REQ_FILE_TOO_LARGE') throw new BadRequest('파일은 50MB까지 올릴 수 있어요', 413);
    if (code === 'FST_FILES_LIMIT') throw new BadRequest('파일은 한 번에 하나씩 올려 주세요');
    if (code === 'FST_FIELDS_LIMIT' || code === 'FST_PARTS_LIMIT') throw new BadRequest('보낸 항목이 너무 많아요');
    throw new BadRequest('올린 파일을 읽지 못했어요');
  }
  if (problem) {
    unlinkQuiet(tmpPath);
    throw problem;
  }
  if (!file) throw new BadRequest('file이 없어요');
  if (file.size === 0) {
    unlinkQuiet(tmpPath);
    throw new BadRequest('빈 파일이에요');
  }
  return { file, fields };
}

// ---------- 저장소 ----------

const SELECT_COLS = `
  d.id, d.kind, d.title, d.category, d.tags, d.summary, d.docDate, d.filename, d.origName, d.mime, d.size,
  d.pages, d.hash, d.visibility, d.createdBy, d.createdAt, d.updatedAt, u.name AS userName,
  CASE WHEN d.kind = 'file' AND d.mime IN (${[...PREVIEW_MIMES].map(m => `'${m}'`).join(', ')})
    THEN substr(d.searchText, 1, ${PREVIEW_MAX}) ELSE NULL END AS preview`;
const SORT_KEY = 'COALESCE(d.docDate, substr(d.createdAt, 1, 10))';

export function createDocsStore(db: Db, dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  // 지난번에 중간에 끊긴 업로드 임시 파일 정리
  for (const f of fs.readdirSync(dir)) {
    if (f.startsWith('.upload-')) unlinkQuiet(path.join(dir, f));
  }

  function toItem(row: DocRow, me: number, words?: string[]): DocItem {
    const item: DocItem = {
      id: row.id,
      kind: row.kind,
      title: row.title,
      category: row.category,
      tags: splitTags(row.tags),
      summary: row.summary,
      docDate: row.docDate,
      origName: row.origName,
      mime: row.mime,
      size: row.size,
      pages: row.pages,
      visibility: row.visibility,
      space: row.visibility === 'both' ? 'shared' : 'mine',
      mine: row.createdBy === me,
      createdBy: row.createdBy,
      createdByName: formatShortName(row.userName, row.createdBy),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      v: row.hash.slice(0, 12),
      preview: row.preview ?? null,
    };
    if (words) item.snippet = makeSnippet(row.searchText, words);
    return item;
  }

  /** 내가 볼 수 있는 문서(내 것 전부 + 공유공간). 없거나 상대의 개인 문서면 null. */
  function visibleRow(id: number, me: number): DocRow | null {
    const row = db.prepare(`SELECT ${SELECT_COLS} FROM docs d LEFT JOIN users u ON u.id = d.createdBy WHERE d.id = ?`).get(id) as DocRow | undefined;
    if (!row) return null;
    if (row.createdBy !== me && row.visibility !== 'both') return null;
    return row;
  }

  function spaceWhere(space: Space | 'all', me: number): { sql: string; params: unknown[] } {
    if (space === 'mine') return { sql: "d.createdBy = ? AND d.visibility = 'me'", params: [me] };
    if (space === 'shared') return { sql: "d.visibility = 'both'", params: [] };
    return { sql: "(d.visibility = 'both' OR (d.createdBy = ? AND d.visibility = 'me'))", params: [me] };
  }

  function list(opts: { me: number; space: Space | 'all'; words: string[]; category: string | null; cursor: { key: string; id: number } | null }) {
    const where: string[] = [];
    const params: unknown[] = [];
    const sp = spaceWhere(opts.space, opts.me);
    where.push(sp.sql);
    params.push(...sp.params);
    if (opts.category) {
      where.push('d.category = ?');
      params.push(opts.category);
    }
    for (const w of opts.words) {
      const like = `%${escapeLike(w)}%`;
      where.push(`(d.title LIKE ? ESCAPE '\\' OR d.tags LIKE ? ESCAPE '\\' OR d.summary LIKE ? ESCAPE '\\' OR d.searchText LIKE ? ESCAPE '\\')`);
      params.push(like, like, like, like);
    }
    if (opts.cursor) {
      where.push(`(${SORT_KEY} < ? OR (${SORT_KEY} = ? AND d.id < ?))`);
      params.push(opts.cursor.key, opts.cursor.key, opts.cursor.id);
    }
    const rows = db.prepare(`
      SELECT ${SELECT_COLS}${opts.words.length ? ', d.searchText' : ''}, ${SORT_KEY} AS sortKey
      FROM docs d LEFT JOIN users u ON u.id = d.createdBy
      WHERE ${where.join(' AND ')}
      ORDER BY sortKey DESC, d.id DESC
      LIMIT ?
    `).all(...params, DOC_PAGE_SIZE + 1) as DocRow[];
    const more = rows.length > DOC_PAGE_SIZE;
    const page = more ? rows.slice(0, DOC_PAGE_SIZE) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map(r => toItem(r, opts.me, opts.words.length ? opts.words : undefined)),
      nextCursor: more && last ? `${last.sortKey}|${last.id}` : null,
    };
  }

  function categories(space: Space, me: number) {
    const sp = spaceWhere(space, me);
    const rows = db.prepare(`SELECT d.category, COUNT(*) AS n FROM docs d WHERE ${sp.sql} GROUP BY d.category`).all(...sp.params) as { category: string; n: number }[];
    const counts = new Map(rows.map(r => [r.category, r.n]));
    return {
      total: rows.reduce((s, r) => s + r.n, 0),
      categories: DOC_CATEGORIES.filter(c => counts.has(c)).map(c => ({ name: c, count: counts.get(c)! })),
    };
  }

  /** 같은 파일(sha256)을 이미 올렸거나 상대가 공유공간에 올렸으면 그 문서. 상대의 개인 문서는 보지 않는다. */
  function findDuplicate(hash: string, me: number, exceptId?: number): { reason: 'mine' | 'shared'; row: DocRow } | null {
    const mine = db.prepare(`SELECT ${SELECT_COLS} FROM docs d LEFT JOIN users u ON u.id = d.createdBy WHERE d.hash = ? AND d.createdBy = ? AND d.id != ? ORDER BY d.id LIMIT 1`)
      .get(hash, me, exceptId ?? -1) as DocRow | undefined;
    if (mine) return { reason: 'mine', row: mine };
    const shared = db.prepare(`SELECT ${SELECT_COLS} FROM docs d LEFT JOIN users u ON u.id = d.createdBy WHERE d.hash = ? AND d.visibility = 'both' AND d.createdBy != ? AND d.id != ? ORDER BY d.id LIMIT 1`)
      .get(hash, me, exceptId ?? -1) as DocRow | undefined;
    if (shared) return { reason: 'shared', row: shared };
    return null;
  }

  function filePath(filename: string): string {
    return path.join(dir, filename);
  }

  return { toItem, visibleRow, list, categories, findDuplicate, filePath };
}

// ---------- 라우트 ----------

export function registerDocsApi(app: FastifyInstance, deps: { db: Db; dir: string; authenticate: PreHandler }) {
  const { db, dir } = deps;
  const store = createDocsStore(db, dir);

  // 두 사람(server/admins.ts)이 아니면 존재 자체를 숨긴다.
  const requireDocs: PreHandler = (request, reply, done) => {
    const userId = (request as any).user?.userId;
    if (!isAdminUserId(userId)) {
      console.warn(`[Docs] 404 user=${userId ?? 'unknown'} ${request.method} ${request.url.split('?')[0]}`);
      reply.code(404).send({ error: 'Not found' });
      return;
    }
    done();
  };
  const guard = { preHandler: [deps.authenticate, requireDocs] };
  const me = (request: FastifyRequest): number => (request as any).user.userId;
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Not found' });
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof BadRequest) return reply.code(e.status).send({ error: e.message });
    throw e;
  };
  const parseId = (raw: string): number | null => (/^\d{1,12}$/.test(raw) ? Number(raw) : null);

  /** 올린 사람만 바꿀 수 있다. 상대 개인 문서는 404, 상대 공유 문서는 403. */
  function ownRow(request: FastifyRequest, reply: FastifyReply): DocRow | null {
    const id = parseId((request.params as { id: string }).id);
    const row = id === null ? null : store.visibleRow(id, me(request));
    if (!row) {
      notFound(reply);
      return null;
    }
    if (row.createdBy !== me(request)) {
      console.warn(`[Docs] 403 not owner doc=${row.id} user=${me(request)} ${request.method}`);
      reply.code(403).send({ error: '올린 사람만 바꿀 수 있어요' });
      return null;
    }
    return row;
  }

  function duplicateReply(reply: FastifyReply, dup: { reason: 'mine' | 'shared'; row: DocRow }, userId: number) {
    const doc = store.toItem(dup.row, userId);
    return reply.code(409).send({
      error: dup.reason === 'mine' ? '이미 올린 문서예요' : `${doc.createdByName}님이 공유공간에 이미 올린 문서예요`,
      reason: dup.reason,
      doc,
    });
  }

  // 목록·검색
  app.get('/api/docs', guard, async (request, reply) => {
    const query = request.query as { space?: string; q?: string; category?: string; cursor?: string };
    const words = searchWords(query.q);
    let space: Space | 'all';
    if (query.space === 'mine' || query.space === 'shared') space = query.space;
    else if (query.space === undefined || query.space === '') space = words.length ? 'all' : 'mine';
    else return reply.code(400).send({ error: "space는 'mine' 또는 'shared'예요" });

    let category: string | null = null;
    if (query.category) {
      category = normalizeCategory(query.category);
      if (!category) return reply.code(400).send({ error: '없는 분류예요' });
    }
    let cursor: { key: string; id: number } | null = null;
    if (query.cursor) {
      const m = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/.exec(query.cursor);
      if (!m) return reply.code(400).send({ error: '잘못된 cursor예요' });
      cursor = { key: m[1], id: Number(m[2]) };
    }
    return store.list({ me: me(request), space, words, category, cursor });
  });

  // 분류별 개수
  app.get('/api/docs/categories', guard, async (request, reply) => {
    const { space = 'mine' } = request.query as { space?: string };
    if (space !== 'mine' && space !== 'shared') return reply.code(400).send({ error: "space는 'mine' 또는 'shared'예요" });
    return store.categories(space, me(request));
  });

  // 올리기
  app.post('/api/docs', guard, async (request, reply) => {
    const userId = me(request);
    let received: Awaited<ReturnType<typeof receiveUpload>>;
    try {
      received = await receiveUpload(request, dir);
    } catch (e) {
      return fail(reply, e);
    }
    const { file, fields } = received;
    let finalPath: string | null = null;
    try {
      const kind = fields.kind === undefined || fields.kind === '' ? 'file' : fields.kind;
      if (kind !== 'file' && kind !== 'html') throw new BadRequest("kind는 'file' 또는 'html'이에요");
      if (file.type.html && kind !== 'html') throw new BadRequest("html 파일은 kind='html'(보고서)로만 올릴 수 있어요");
      if (!file.type.html && kind === 'html') throw new BadRequest('보고서(kind=html)는 html 파일만 올릴 수 있어요');

      const visibility = parseVisibility(fields.visibility, 'me');
      let category = kind === 'html' ? '보고서' : '기타';
      if (fields.category) {
        const c = normalizeCategory(fields.category);
        if (!c) throw new BadRequest(`분류는 ${DOC_CATEGORIES.join(', ')} 중 하나예요`);
        category = c;
      }
      const title = cleanText(fields.title, TITLE_MAX) || stripExt(file.origName) || file.origName;
      const tags = normalizeTags(fields.tags);
      const summary = cleanText(fields.summary, SUMMARY_MAX);
      const docDate = parseDocDate(fields.docDate);
      const pages = parsePages(fields.pages);

      const dup = store.findDuplicate(file.hash, userId);
      if (dup) {
        unlinkQuiet(file.tmpPath);
        console.log(`[Docs] 중복 거절 user=${userId} existing=${dup.row.id} reason=${dup.reason}`);
        return duplicateReply(reply, dup, userId);
      }

      const searchText = cleanText(fields.searchText, SEARCH_TEXT_MAX) || deriveSearchText(file.tmpPath, file.type);
      const filename = `${crypto.randomUUID()}.${file.type.ext}`;
      finalPath = store.filePath(filename);
      fs.renameSync(file.tmpPath, finalPath);
      const now = kstNow();
      const r = db.prepare(`
        INSERT INTO docs (kind, title, category, tags, summary, docDate, filename, origName, mime, size, pages, searchText, hash, visibility, createdBy, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(kind, title, category, tags, summary, docDate, filename, file.origName, file.type.mime, file.size, pages, searchText, file.hash, visibility, userId, now, now);
      const id = Number(r.lastInsertRowid);
      console.log(`[Docs] 올림 doc=${id} kind=${kind} vis=${visibility} size=${file.size} user=${userId}`);
      return reply.code(201).send({ doc: store.toItem(store.visibleRow(id, userId)!, userId) });
    } catch (e) {
      unlinkQuiet(file.tmpPath);
      if (finalPath && !(e instanceof BadRequest)) unlinkQuiet(finalPath);
      return fail(reply, e);
    }
  });

  // 정보 고치기 · 공유하기/공유 취소 (올린 사람만)
  app.patch('/api/docs/:id', guard, async (request, reply) => {
    const row = ownRow(request, reply);
    if (!row) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body !== 'object' || Array.isArray(body)) return reply.code(400).send({ error: '고칠 내용이 없어요' });
    try {
      const sets: string[] = [];
      const params: unknown[] = [];
      if ('title' in body) {
        const title = cleanText(body.title, TITLE_MAX);
        if (!title) throw new BadRequest('제목을 적어 주세요');
        sets.push('title = ?');
        params.push(title);
      }
      if ('category' in body) {
        const c = normalizeCategory(body.category);
        if (!c) throw new BadRequest(`분류는 ${DOC_CATEGORIES.join(', ')} 중 하나예요`);
        sets.push('category = ?');
        params.push(c);
      }
      if ('tags' in body) {
        sets.push('tags = ?');
        params.push(normalizeTags(body.tags));
      }
      if ('summary' in body) {
        sets.push('summary = ?');
        params.push(cleanText(body.summary, SUMMARY_MAX));
      }
      if ('docDate' in body) {
        sets.push('docDate = ?');
        params.push(parseDocDate(body.docDate));
      }
      let visChange = '';
      if ('visibility' in body) {
        const vis = parseVisibility(body.visibility, row.visibility);
        if (vis !== row.visibility) visChange = ` vis ${row.visibility}→${vis}`;
        sets.push('visibility = ?');
        params.push(vis);
      }
      if (sets.length === 0) throw new BadRequest('고칠 내용이 없어요');
      db.prepare(`UPDATE docs SET ${sets.join(', ')}, updatedAt = ? WHERE id = ?`).run(...params, kstNow(), row.id);
      console.log(`[Docs] 고침 doc=${row.id} kind=${row.kind} fields=${sets.length}${visChange} user=${me(request)}`);
      return { doc: store.toItem(store.visibleRow(row.id, me(request))!, me(request)) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // 파일 교체 (보고서 새 판 등, 올린 사람만)
  app.put('/api/docs/:id/file', guard, async (request, reply) => {
    const row = ownRow(request, reply);
    if (!row) return;
    const userId = me(request);
    let received: Awaited<ReturnType<typeof receiveUpload>>;
    try {
      received = await receiveUpload(request, dir);
    } catch (e) {
      return fail(reply, e);
    }
    const { file, fields } = received;
    let finalPath: string | null = null;
    try {
      if (row.kind === 'html' && !file.type.html) throw new BadRequest('보고서는 html 파일로만 바꿀 수 있어요');
      if (row.kind === 'file' && file.type.html) throw new BadRequest('html 파일은 보고서로만 올릴 수 있어요');
      const pages = parsePages(fields.pages);
      if (file.hash === row.hash) {
        unlinkQuiet(file.tmpPath);
        return { doc: store.toItem(store.visibleRow(row.id, userId)!, userId), unchanged: true };
      }
      const dup = store.findDuplicate(file.hash, userId, row.id);
      if (dup) {
        unlinkQuiet(file.tmpPath);
        return duplicateReply(reply, dup, userId);
      }
      const searchText = cleanText(fields.searchText, SEARCH_TEXT_MAX) || deriveSearchText(file.tmpPath, file.type);
      const filename = `${crypto.randomUUID()}.${file.type.ext}`;
      finalPath = store.filePath(filename);
      fs.renameSync(file.tmpPath, finalPath);
      db.prepare(`
        UPDATE docs SET filename = ?, origName = ?, mime = ?, size = ?, pages = ?, searchText = ?, hash = ?, updatedAt = ?
        WHERE id = ?
      `).run(filename, file.origName, file.type.mime, file.size, pages, searchText, file.hash, kstNow(), row.id);
      unlinkQuiet(store.filePath(row.filename));
      console.log(`[Docs] 파일 교체 doc=${row.id} kind=${row.kind} size=${file.size} user=${userId}`);
      return { doc: store.toItem(store.visibleRow(row.id, userId)!, userId) };
    } catch (e) {
      unlinkQuiet(file.tmpPath);
      if (finalPath && !(e instanceof BadRequest)) unlinkQuiet(finalPath);
      return fail(reply, e);
    }
  });

  // 삭제 (올린 사람만) — 행과 파일
  app.delete('/api/docs/:id', guard, async (request, reply) => {
    const row = ownRow(request, reply);
    if (!row) return;
    db.prepare('DELETE FROM docs WHERE id = ?').run(row.id);
    unlinkQuiet(store.filePath(row.filename));
    console.log(`[Docs] 삭제 doc=${row.id} kind=${row.kind} user=${me(request)}`);
    return { ok: true };
  });

  // 파일 (Range 지원, 본인 기기에 하루 캐시 — 주소에 ?v=<판>이 붙어 파일을 바꾸면 주소도 바뀐다)
  app.get('/api/docs/:id/file', guard, async (request, reply) => {
    const id = parseId((request.params as { id: string }).id);
    const row = id === null ? null : store.visibleRow(id, me(request));
    if (!row) return notFound(reply);
    const full = store.filePath(row.filename);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      console.warn(`[Docs] 파일 없음 doc=${row.id}`);
      return notFound(reply);
    }
    const download = (request.query as { download?: string }).download === '1';
    reply.header('Content-Type', row.mime);
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Disposition', contentDisposition(download ? 'attachment' : 'inline', row.origName));
    if (row.kind === 'html') reply.header('Content-Security-Policy', DOC_HTML_CSP);

    // 보고서를 앱 안에서 볼 때는 스크롤 알림 스크립트를 끝에 붙여 통째로 준다(Range 없음).
    if (row.kind === 'html' && !download) {
      const body = Buffer.concat([fs.readFileSync(full), Buffer.from(DOC_HTML_SCROLL_SCRIPT, 'utf8')]);
      reply.header('Content-Length', body.length);
      return reply.send(body);
    }

    reply.header('Accept-Ranges', 'bytes');
    const rangeHeader = request.headers.range;
    if (rangeHeader) {
      const range = parseRange(rangeHeader, stat.size);
      if (!range) {
        reply.header('Content-Range', `bytes */${stat.size}`);
        return reply.code(416).send();
      }
      reply.code(206);
      reply.header('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`);
      reply.header('Content-Length', range.end - range.start + 1);
      return reply.send(fs.createReadStream(full, { start: range.start, end: range.end }));
    }
    reply.header('Content-Length', stat.size);
    return reply.send(fs.createReadStream(full));
  });
}
