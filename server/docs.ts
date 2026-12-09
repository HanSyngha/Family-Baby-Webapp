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
 * 파일(옛 이름 '문서') — 중요 문서·HTML 보고서·백업 파일을 승하·하람이 보관하고 폴더처럼 찾아본다.
 *
 * - 문서마다 visibility: 'me'(기본, 올린 사람의 개인공간 — 올린 사람만 본다) 또는 'both'(공유공간).
 *   'me' 문서는 상대에게 목록·검색·분류 개수·폴더(tree)·파일 어디에도 나오지 않는다(404).
 * - 공유하기·공유 취소·정보 고치기·파일 교체·삭제는 올린 사람만. 상대는 공유 문서를 보기·내려받기만.
 * - 파일 위치는 relPath 하나로 정한다:
 *   relPath 있음 → <filesDir>/<relPath> (실제 폴더 tree, 원래 파일 이름. 새 업로드·색인 스크립트가 넣은 백업)
 *   relPath NULL → <dir>/<filename> (옛 방식, UUID 이름)
 *   folder 칸은 화면의 폴더 자리일 뿐이다(relPath가 NULL인 옛 문서도 폴더에 놓일 수 있다).
 *   갤러리(media·originals)와 섞지 않아 땅콩땅콩 동기화·Peanut World에 안 걸린다.
 * - 브라우저가 앱 출처에서 실행할 수 있는 형식은 inline으로 주지 않는다(servedAs).
 *   kind='html' 보고서는 CSP sandbox(불투명 출처)로만 내보낸다 → 보고서 스크립트가 앱 쿠키·API에 닿지 못한다.
 * - 매우 민감한 문서라 로그엔 id·kind·크기만 남긴다(제목·파일명·폴더 이름·경로·본문 금지).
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
    updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
    relPath TEXT,
    folder TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_docs_owner ON docs(createdBy, visibility);
  CREATE INDEX IF NOT EXISTS idx_docs_visibility ON docs(visibility);
  CREATE INDEX IF NOT EXISTS idx_docs_hash ON docs(hash);
`;

/**
 * 폴더 tree 칸(relPath·folder). DOCS_SCHEMA 다음에 부른다.
 * 옛 DB엔 칸을 더하고(이미 있으면 ALTER가 실패해 건너뜀 — server/db.ts와 같은 방식), 기존 행은 그대로(folder='', relPath=NULL).
 * 인덱스는 칸이 생긴 뒤에야 만들 수 있어 DOCS_SCHEMA와 따로 둔다.
 */
export function migrateDocsSchema(db: Database.Database) {
  try { db.exec('ALTER TABLE docs ADD COLUMN relPath TEXT'); } catch { /* 이미 있음 */ }
  try { db.exec("ALTER TABLE docs ADD COLUMN folder TEXT NOT NULL DEFAULT ''"); } catch { /* 이미 있음 */ }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_docs_relpath ON docs(relPath) WHERE relPath IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_docs_folder ON docs(folder);
  `);
}

export const DOC_CATEGORIES = [
  '신분·비자', '회사·계약', '급여·경력', '학력', '집·이사',
  '금융·세금', '건강·육아', '여행·항공', '보고서', '기타',
] as const;

export const DOC_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const DOC_PAGE_SIZE = 30;
/** 폴더 안 목록(이름순) 한 쪽 */
export const DOC_FOLDER_PAGE_SIZE = 60;
/** 폴더 기본 자리(앱 업로드에서 folder를 비웠을 때) */
export const DEFAULT_UPLOAD_FOLDER = '올린 파일';
export const DEFAULT_REPORT_FOLDER = '보고서';
const FOLDER_SEG_MAX = 100;
const FOLDER_DEPTH_MAX = 12;
const FOLDER_PATH_MAX = 400;
// 디스크 한 칸 이름은 255바이트까지. ' (9999)' 붙일 자리를 남긴다.
const NAME_BYTES_MAX = 240;
const NAME_TRIES = 9999;
// 본문 글자를 서버가 뽑을 때(txt·md·html) 앞에서부터 읽는 최대 바이트 — 옛 업로드 한도와 같다
const DERIVE_READ_MAX = 50 * 1024 * 1024;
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

const OCTET = 'application/octet-stream';

type FileType = { ext: string; mime: string; html?: true; text?: true };

/**
 * 아는 형식(확장자 → 저장 확장자·저장할 MIME). 모르는 확장자도 받는다(MIME은 octet-stream).
 * 저장 MIME은 '무엇인지'일 뿐이고, 어떻게 내보낼지는 servedAs가 따로 정한다(svg·xml·html 등은 늘 내려받기).
 * html은 앱 업로드에선 kind='html'(보고서)일 때만 받는다.
 */
const TYPES: Record<string, FileType> = {
  pdf: { ext: 'pdf', mime: 'application/pdf' },
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  gif: { ext: 'gif', mime: 'image/gif' },
  bmp: { ext: 'bmp', mime: 'image/bmp' },
  heic: { ext: 'heic', mime: 'image/heic' },
  heif: { ext: 'heif', mime: 'image/heif' },
  svg: { ext: 'svg', mime: 'image/svg+xml' },
  psd: { ext: 'psd', mime: 'image/vnd.adobe.photoshop' },
  mp4: { ext: 'mp4', mime: 'video/mp4' },
  m4v: { ext: 'm4v', mime: 'video/mp4' },
  webm: { ext: 'webm', mime: 'video/webm' },
  mov: { ext: 'mov', mime: 'video/quicktime' },
  mkv: { ext: 'mkv', mime: 'video/x-matroska' },
  avi: { ext: 'avi', mime: 'video/x-msvideo' },
  mp3: { ext: 'mp3', mime: 'audio/mpeg' },
  m4a: { ext: 'm4a', mime: 'audio/mp4' },
  wav: { ext: 'wav', mime: 'audio/wav' },
  ogg: { ext: 'ogg', mime: 'audio/ogg' },
  flac: { ext: 'flac', mime: 'audio/flac' },
  aac: { ext: 'aac', mime: 'audio/aac' },
  zip: { ext: 'zip', mime: 'application/zip' },
  '7z': { ext: '7z', mime: 'application/x-7z-compressed' },
  rar: { ext: 'rar', mime: 'application/vnd.rar' },
  egg: { ext: 'egg', mime: OCTET },
  gz: { ext: 'gz', mime: 'application/gzip' },
  tar: { ext: 'tar', mime: 'application/x-tar' },
  docx: { ext: 'docx', mime: DOCX },
  xlsx: { ext: 'xlsx', mime: XLSX },
  pptx: { ext: 'pptx', mime: PPTX },
  doc: { ext: 'doc', mime: 'application/msword' },
  xls: { ext: 'xls', mime: 'application/vnd.ms-excel' },
  ppt: { ext: 'ppt', mime: 'application/vnd.ms-powerpoint' },
  hwp: { ext: 'hwp', mime: 'application/x-hwp' },
  hwpx: { ext: 'hwpx', mime: 'application/vnd.hancom.hwpx' },
  txt: { ext: 'txt', mime: 'text/plain; charset=utf-8', text: true },
  md: { ext: 'md', mime: 'text/markdown; charset=utf-8', text: true },
  csv: { ext: 'csv', mime: 'text/csv; charset=utf-8' },
  json: { ext: 'json', mime: 'application/json' },
  xml: { ext: 'xml', mime: 'application/xml' },
  html: { ext: 'html', mime: 'text/html; charset=utf-8', html: true, text: true },
  htm: { ext: 'html', mime: 'text/html; charset=utf-8', html: true, text: true },
  js: { ext: 'js', mime: 'text/javascript' },
  apk: { ext: 'apk', mime: 'application/vnd.android.package-archive' },
  exe: { ext: 'exe', mime: 'application/vnd.microsoft.portable-executable' },
};

// 확장자가 없는 파일(폰 카메라 등)은 보낸 MIME으로 형식을 정한다.
const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'application/zip': 'zip',
  [DOCX]: 'docx',
  [XLSX]: 'xlsx',
  [PPTX]: 'pptx',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/html': 'html',
};

/** 미리 볼 수 없어 보기 화면이 본문 앞부분(preview)을 보여 주는 형식. zip은 '들어 있는 파일' 목록(searchText). */
const PREVIEW_MIMES = new Set([DOCX, XLSX, PPTX, 'image/heic', 'text/plain; charset=utf-8', 'text/markdown; charset=utf-8', 'application/zip']);

/**
 * 브라우저가 앱 출처에서 그대로 열어도 아무것도 실행하지 않는 형식만 inline으로 준다(그림·PDF·영상·소리).
 * 글 형식은 text/plain으로만. 그 밖(svg·xml·html(kind=file)·js·exe·zip·모르는 형식 전부)은 늘 내려받기 + octet-stream.
 * 저장된 mime 값으로 판단하므로, 색인 스크립트가 mime을 잘못 넣어도 이 목록 밖이면 내려받기가 된다.
 */
const INLINE_MIMES = new Set([
  'application/pdf',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/x-ms-bmp', 'image/heic',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/wave',
]);
const TEXT_INLINE_MIMES = new Set(['text/plain', 'text/markdown', 'text/csv', 'application/json']);

/** 파일 응답의 Content-Type과 inline 가능 여부 */
export function servedAs(row: { kind: string; mime: string }): { type: string; inline: boolean } {
  if (row.kind === 'html') return { type: 'text/html; charset=utf-8', inline: true };
  const base = row.mime.split(';')[0].trim().toLowerCase();
  if (INLINE_MIMES.has(base)) return { type: base, inline: true };
  if (TEXT_INLINE_MIMES.has(base)) return { type: 'text/plain; charset=utf-8', inline: true };
  return { type: OCTET, inline: false };
}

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
  relPath: string | null;
  folder: string;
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
  /** 폴더 자리('a/b', 맨 위는 '') */
  folder: string;
  /** 파일이 폴더 tree(filesDir)에 있는지(아니면 옛 UUID 저장소) */
  inTree: boolean;
  snippet?: string | null;
}

export interface DocFolder {
  name: string;
  path: string;
  /** 이 폴더 아래(하위 폴더 포함) 내가 볼 수 있는 파일 수·바이트 */
  files: number;
  size: number;
}

export interface DocTree {
  path: string;
  folders: DocFolder[];
  files: number;
  size: number;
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

/**
 * 확장자(없으면 보낸 MIME)로 형식을 정한다. 모르는 형식도 받는다(octet-stream, 확장자는 안전한 글자일 때만 그대로).
 * 색인 스크립트가 mime을 고를 때도 이 표를 따르면 된다(export).
 */
export function docFileType(origName: string, mimetype?: string): FileType {
  let ext = path.extname(origName).slice(1).toLowerCase();
  if (!ext) ext = EXT_BY_MIME[String(mimetype ?? '').split(';')[0].trim().toLowerCase()] ?? '';
  return TYPES[ext] ?? { ext: /^[a-z0-9]{1,10}$/.test(ext) ? ext : '', mime: OCTET };
}

const segmentError = () => new BadRequest('폴더 이름에 쓸 수 없는 글자나 조각이 있어요 (., .., :, 제어 문자)');

/**
 * 새로 만들 폴더 경로(앱 업로드)를 한 가지 모양으로: NFC, '\'→'/', 조각마다 앞뒤 빈칸 제거, 빈 조각 제거, 앞뒤 '/' 없음. 맨 위는 ''.
 * '.'·'..'·':'가 든 조각(C: 같은 드라이브 표시 포함)·제어 문자는 400. 조각 100자(255바이트)·깊이 12·전체 400자까지.
 * 절대 경로('/a/b')는 루트 아래 상대 경로('a/b')가 된다.
 */
function folderSegments(v: string): string[] {
  return v.normalize('NFC').replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean);
}

/**
 * 찾기용(tree의 path·목록의 folder): 같은 모양(NFC, '/', 앞뒤 빈칸·빈 조각 없음)으로만 맞춘다.
 * 디스크를 건드리지 않고 DB 값과 비교만 하므로 길이·깊이 제한을 두지 않는다
 * — 색인 스크립트가 넣은 깊거나 긴 폴더도 열 수 있게. '.'·'..'만 400.
 */
export function folderQuery(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequest('폴더 경로가 올바르지 않아요');
  const segs = folderSegments(v);
  if (segs.some(s => s === '.' || s === '..')) throw segmentError();
  return segs.join('/');
}

export function cleanFolderPath(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new BadRequest('폴더 경로가 올바르지 않아요');
  const segs: string[] = [];
  for (const seg of folderSegments(v)) {
    if (seg === '.' || seg === '..' || seg.includes(':') || /[\u0000-\u001f\u007f-\u009f]/.test(seg)) throw segmentError();
    if (Array.from(seg).length > FOLDER_SEG_MAX || Buffer.byteLength(seg) > 255) {
      throw new BadRequest(`폴더 이름은 ${FOLDER_SEG_MAX}자까지예요`);
    }
    segs.push(seg);
  }
  if (segs.length > FOLDER_DEPTH_MAX) throw new BadRequest(`폴더는 ${FOLDER_DEPTH_MAX}단계까지예요`);
  const out = segs.join('/');
  if (Array.from(out).length > FOLDER_PATH_MAX) throw new BadRequest(`폴더 경로는 ${FOLDER_PATH_MAX}자까지예요`);
  return out;
}

/** 끝에서부터 글자(코드 포인트)를 덜어 바이트 수를 맞춘다 */
function cutBytes(s: string, max: number): string {
  const chars = Array.from(s);
  while (chars.length && Buffer.byteLength(chars.join('')) > max) chars.pop();
  return chars.join('');
}

/** tree에 저장할 이름: 원래 이름(NFC), 디스크 한도(바이트)에 맞게 확장자는 지키고 앞부분을 줄인다 */
function treeFileName(origName: string, ext: string): string {
  let name = origName.normalize('NFC');
  if (!name || name === '.' || name === '..') name = ext ? `file.${ext}` : 'file';
  if (Buffer.byteLength(name) <= NAME_BYTES_MAX) return name;
  let dot = path.extname(name);
  if (dot.length > 17) dot = '';
  const base = cutBytes(dot ? name.slice(0, -dot.length) : name, NAME_BYTES_MAX - Buffer.byteLength(dot)).trim();
  return (base || 'file') + dot;
}

/** child가 root 안(같은 경로 허용 여부는 allowSame)인지 — 둘 다 resolve된 절대 경로 */
function within(root: string, child: string, allowSame = false): boolean {
  if (child === root) return allowSame;
  return child.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

function limitLabel(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)}GB` : `${Math.round(bytes / 1024 ** 2)}MB`;
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

/** 이름순(한글·숫자 자연 정렬: '2권' < '10권'), 같으면 id */
function byName(a: { title: string; id: number }, b: { title: string; id: number }): number {
  return collator.compare(a.title, b.title) || a.id - b.id;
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

/**
 * searchText를 안 보냈으면 글자 형식(txt·md·html)은 파일에서 직접 뽑는다. 그 밖은 null.
 * 큰 글 파일(최대 2GB)을 통째로 메모리에 올리지 않게 앞 50MB만 읽는다.
 */
function deriveSearchText(filePath: string, type: { html?: true; text?: true }): string | null {
  if (!type.text) return null;
  try {
    const fd = fs.openSync(filePath, 'r');
    let raw: string;
    try {
      const buf = Buffer.alloc(Math.min(fs.fstatSync(fd).size, DERIVE_READ_MAX));
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      raw = buf.subarray(0, n).toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const text = type.html ? htmlToText(raw) : raw;
    // 코드 포인트는 UTF-16 두 칸까지라 2배를 남기고 자른다(cleanText가 글자 단위로 다시 자른다)
    return cleanText(text.slice(0, SEARCH_TEXT_MAX * 2 + 2), SEARCH_TEXT_MAX) || null;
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
  type: FileType;
  size: number;
  hash: string;
}

/**
 * multipart를 끝까지 읽는다(필드가 파일 앞이든 뒤든). 파일은 임시 이름으로 저장하면서 sha256을 잰다.
 * 임시 파일은 최종 저장소(dir) 맨 위에 둔다 → 같은 볼륨이라 rename으로 옮긴다(2GB를 다시 복사하지 않음).
 * 문제가 있으면 남은 본문까지 비우고 BadRequest를 던진다(중간에 끊으면 클라가 응답 대신 연결 끊김을 본다).
 */
async function receiveUpload(request: FastifyRequest, dir: string, maxBytes: number): Promise<{ file: ReceivedFile; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw new BadRequest('multipart/form-data로 file을 보내 주세요');
  const fields: Record<string, string> = {};
  const tmpPath = path.join(dir, `.upload-${crypto.randomUUID()}`);
  const tooBig = () => new BadRequest(`파일은 ${limitLabel(maxBytes)}까지 올릴 수 있어요`, 413);
  let file: ReceivedFile | null = null;
  let problem: BadRequest | null = null;
  try {
    const parts = request.parts({
      limits: { fileSize: maxBytes, files: 1, fields: 20, parts: 24, fieldSize: FIELD_MAX_BYTES },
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
      const type = docFileType(origName, part.mimetype);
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
        problem = tooBig();
        continue;
      }
      file = { tmpPath, origName: origName || (type.ext ? `document.${type.ext}` : 'document'), type, size, hash: hash.digest('hex') };
    }
  } catch (e) {
    unlinkQuiet(tmpPath);
    const code = (e as { code?: string }).code;
    if (code === 'FST_REQ_FILE_TOO_LARGE') throw tooBig();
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
  d.pages, d.hash, d.visibility, d.createdBy, d.createdAt, d.updatedAt, d.relPath, d.folder, u.name AS userName,
  CASE WHEN d.kind = 'file' AND d.mime IN (${[...PREVIEW_MIMES].map(m => `'${m}'`).join(', ')})
    THEN substr(d.searchText, 1, ${PREVIEW_MAX}) ELSE NULL END AS preview`;
const SORT_KEY = 'COALESCE(d.docDate, substr(d.createdAt, 1, 10))';

/** 폴더 목록 커서: 마지막 항목의 (이름, id)를 불투명 문자열로 */
function encodeNameCursor(row: { title: string; id: number }): string {
  return Buffer.from(JSON.stringify([row.title, row.id]), 'utf8').toString('base64url');
}

export function decodeNameCursor(raw: string): { title: string; id: number } | null {
  if (!/^[A-Za-z0-9_-]{1,2000}$/.test(raw)) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1])) return { title: v[0], id: v[1] };
  } catch { /* 아래 null */ }
  return null;
}

export function createDocsStore(db: Db, dir: string, filesDir: string) {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(filesDir, { recursive: true });
  // 지난번에 중간에 끊긴 업로드 임시 파일 정리(두 저장소 모두 맨 위만)
  for (const root of [dir, filesDir]) {
    for (const f of fs.readdirSync(root)) {
      if (f.startsWith('.upload-')) unlinkQuiet(path.join(root, f));
    }
  }
  const roots = { dir: path.resolve(dir), files: path.resolve(filesDir) };
  const realRoots = { dir: fs.realpathSync(roots.dir), files: fs.realpathSync(roots.files) };

  /** 행의 파일 자리(글자로만 계산). relPath가 있으면 tree, 없으면 옛 저장소. 루트 밖이면 null. */
  function lexicalPath(row: Pick<DocRow, 'relPath' | 'filename'>): string | null {
    const tree = row.relPath !== null && row.relPath !== undefined;
    const root = tree ? roots.files : roots.dir;
    const full = path.resolve(root, tree ? row.relPath! : row.filename);
    return within(root, full) ? full : null;
  }

  /**
   * 실제로 있는 파일 자리. 루트 밖(글자 또는 심볼릭 링크로)이거나 없으면 null.
   * 서빙·교체·삭제는 전부 이걸 거친다 — rsync로 들어온 링크가 루트 밖을 가리켜도 읽거나 지우지 않는다.
   */
  function existingPath(row: Pick<DocRow, 'relPath' | 'filename'>): string | null {
    const full = lexicalPath(row);
    if (!full) return null;
    try {
      const real = fs.realpathSync(full);
      const realRoot = row.relPath !== null && row.relPath !== undefined ? realRoots.files : realRoots.dir;
      return within(realRoot, real) && fs.statSync(real).isFile() ? full : null;
    } catch {
      return null;
    }
  }

  /**
   * 임시 파일을 tree의 folder 안에 name으로 놓고 relPath를 돌려준다.
   * 같은 이름이 디스크나 DB에 있으면 'name (2).ext', 'name (3).ext'… — 'wx'로 이름을 먼저 잡아 덮어쓰지 않는다
   * (rsync로 먼저 들어온 백업 파일이 색인 전이어도 안전). own(교체할 행의 지금 relPath)과 같은 이름이면 그 자리에 덮어쓴다.
   */
  function placeInTree(tmpPath: string, folder: string, name: string, own?: string | null): string {
    const dirFull = path.resolve(roots.files, folder);
    if (!within(roots.files, dirFull, true)) throw new BadRequest('폴더 경로가 올바르지 않아요');
    try {
      fs.mkdirSync(dirFull, { recursive: true });
      if (!within(realRoots.files, fs.realpathSync(dirFull), true)) throw new Error('outside');
    } catch {
      throw new BadRequest('그 폴더에는 저장할 수 없어요');
    }
    const dot = path.extname(name);
    const base = dot ? name.slice(0, -dot.length) : name;
    const taken = db.prepare('SELECT 1 FROM docs WHERE relPath = ?');
    for (let n = 1; n <= NAME_TRIES; n++) {
      const candidate = n === 1 ? name : `${base} (${n})${dot}`;
      const rel = folder ? `${folder}/${candidate}` : candidate;
      const full = path.join(dirFull, candidate);
      if (own && rel === own) {
        fs.renameSync(tmpPath, full);
        return rel;
      }
      if (taken.get(rel)) continue;
      try {
        fs.closeSync(fs.openSync(full, 'wx'));
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'EEXIST' || code === 'EISDIR') continue;
        throw e;
      }
      try {
        fs.renameSync(tmpPath, full);
      } catch (e) {
        unlinkQuiet(full);
        throw e;
      }
      return rel;
    }
    throw new BadRequest('같은 이름의 파일이 너무 많아요', 409);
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
      folder: row.folder ?? '',
      inTree: row.relPath !== null && row.relPath !== undefined,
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

  function filterWhere(opts: { me: number; space: Space | 'all'; words: string[]; category: string | null; folder?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    const sp = spaceWhere(opts.space, opts.me);
    where.push(sp.sql);
    params.push(...sp.params);
    if (opts.folder !== undefined) {
      where.push('d.folder = ?');
      params.push(opts.folder);
    }
    if (opts.category) {
      where.push('d.category = ?');
      params.push(opts.category);
    }
    for (const w of opts.words) {
      const like = `%${escapeLike(w)}%`;
      where.push(`(d.title LIKE ? ESCAPE '\\' OR d.tags LIKE ? ESCAPE '\\' OR d.summary LIKE ? ESCAPE '\\' OR d.searchText LIKE ? ESCAPE '\\')`);
      params.push(like, like, like, like);
    }
    return { where, params };
  }

  /**
   * 폴더 하나 안의 파일을 이름순(자연 정렬)으로. SQLite엔 자연 정렬이 없어 id·이름만 먼저 읽어 JS로 줄 세우고,
   * 커서(마지막 이름·id) 다음부터 한 쪽만 다시 읽는다. 한 폴더 수백 개 규모라 가볍다.
   */
  function listFolder(opts: { me: number; space: Space | 'all'; folder: string; words: string[]; category: string | null; cursor: { title: string; id: number } | null }) {
    const { where, params } = filterWhere(opts);
    const keys = db.prepare(`SELECT d.id, d.title FROM docs d WHERE ${where.join(' AND ')}`).all(...params) as { id: number; title: string }[];
    keys.sort(byName);
    let start = 0;
    if (opts.cursor) {
      const c = opts.cursor;
      start = keys.findIndex(k => byName(k, c) > 0);
      if (start < 0) start = keys.length;
    }
    const pageKeys = keys.slice(start, start + DOC_FOLDER_PAGE_SIZE);
    const more = start + DOC_FOLDER_PAGE_SIZE < keys.length;
    if (pageKeys.length === 0) return { items: [] as DocItem[], nextCursor: null };
    const rows = db.prepare(`
      SELECT ${SELECT_COLS}${opts.words.length ? ', d.searchText' : ''}
      FROM docs d LEFT JOIN users u ON u.id = d.createdBy
      WHERE d.id IN (${pageKeys.map(() => '?').join(', ')})
    `).all(...pageKeys.map(k => k.id)) as DocRow[];
    const byId = new Map(rows.map(r => [r.id, r]));
    const items = pageKeys.map(k => byId.get(k.id)).filter((r): r is DocRow => !!r)
      .map(r => toItem(r, opts.me, opts.words.length ? opts.words : undefined));
    return { items, nextCursor: more ? encodeNameCursor(pageKeys[pageKeys.length - 1]) : null };
  }

  /**
   * 폴더 tree: path 바로 아래 하위 폴더들(각각 그 아래 전체 파일 수·크기)과 path 아래 전체 합계.
   * 내가 그 공간에서 볼 수 있는 행의 folder 값에서만 만든다(디스크를 훑지 않음) → 남의 개인 폴더는 이름도 안 나온다.
   */
  function tree(space: Space, me: number, at: string): DocTree {
    const sp = spaceWhere(space, me);
    const groups = db.prepare(`SELECT d.folder AS folder, COUNT(*) AS n, COALESCE(SUM(d.size), 0) AS s FROM docs d WHERE ${sp.sql} GROUP BY d.folder`)
      .all(...sp.params) as { folder: string; n: number; s: number }[];
    const prefix = at ? `${at}/` : '';
    const children = new Map<string, { files: number; size: number }>();
    let files = 0;
    let size = 0;
    for (const g of groups) {
      const folder = g.folder ?? '';
      if (at && folder !== at && !folder.startsWith(prefix)) continue;
      files += g.n;
      size += g.s;
      const rest = folder.slice(prefix.length);
      if (!rest || folder === at) continue;
      const name = rest.split('/')[0];
      if (!name) continue;
      const c = children.get(name) ?? { files: 0, size: 0 };
      c.files += g.n;
      c.size += g.s;
      children.set(name, c);
    }
    const folders = [...children.entries()]
      .map(([name, c]) => ({ name, path: prefix + name, files: c.files, size: c.size }))
      .sort((a, b) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { path: at, folders, files, size };
  }

  function list(opts: { me: number; space: Space | 'all'; words: string[]; category: string | null; cursor: { key: string; id: number } | null }) {
    const { where, params } = filterWhere(opts);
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

  return { toItem, visibleRow, list, listFolder, tree, categories, findDuplicate, lexicalPath, existingPath, placeInTree, roots };
}

// ---------- 라우트 ----------

/**
 * dir: 옛 저장소(UUID 이름), filesDir: 폴더 tree 저장소(새 업로드·색인된 백업).
 * maxBytes: 업로드 한도(기본 2GB — 시험에서만 작게 준다).
 */
export function registerDocsApi(app: FastifyInstance, deps: { db: Db; dir: string; filesDir: string; authenticate: PreHandler; maxBytes?: number }) {
  const { db, dir } = deps;
  const maxBytes = deps.maxBytes ?? DOC_MAX_BYTES;
  const store = createDocsStore(db, dir, deps.filesDir);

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
    // 파일 시스템 오류 메시지엔 경로(폴더·파일 이름)가 들어 있다 → 어떤 호출이 왜 실패했는지만 남긴다
    const err = e as { code?: string; syscall?: string };
    if (err?.syscall) console.error(`[Docs] 파일 처리 실패 ${err.syscall} ${err.code ?? ''}`);
    else console.error('[Docs] 처리 실패', e);
    return reply.code(500).send({ error: '저장하지 못했어요. 잠시 후 다시 시도해 주세요' });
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

  // 목록·검색. folder를 주면 그 폴더(정확히 그 자리)만 이름순, 안 주면 날짜순.
  app.get('/api/docs', guard, async (request, reply) => {
    const query = request.query as { space?: string; q?: string; category?: string; cursor?: string; folder?: string };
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
    if (query.folder !== undefined) {
      let folder: string;
      try {
        folder = folderQuery(query.folder);
      } catch (e) {
        return fail(reply, e);
      }
      let nameCursor: { title: string; id: number } | null = null;
      if (query.cursor) {
        nameCursor = decodeNameCursor(query.cursor);
        if (!nameCursor) return reply.code(400).send({ error: '잘못된 cursor예요' });
      }
      return store.listFolder({ me: me(request), space, folder, words, category, cursor: nameCursor });
    }
    let cursor: { key: string; id: number } | null = null;
    if (query.cursor) {
      const m = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/.exec(query.cursor);
      if (!m) return reply.code(400).send({ error: '잘못된 cursor예요' });
      cursor = { key: m[1], id: Number(m[2]) };
    }
    return store.list({ me: me(request), space, words, category, cursor });
  });

  // 폴더 tree 한 단계: path 바로 아래 폴더들(아래 전체 합계)과 path 아래 전체 합계
  app.get('/api/docs/tree', guard, async (request, reply) => {
    const { space = 'mine', path: at } = request.query as { space?: string; path?: string };
    if (space !== 'mine' && space !== 'shared') return reply.code(400).send({ error: "space는 'mine' 또는 'shared'예요" });
    try {
      return store.tree(space, me(request), folderQuery(at));
    } catch (e) {
      return fail(reply, e);
    }
  });

  // 분류별 개수
  app.get('/api/docs/categories', guard, async (request, reply) => {
    const { space = 'mine' } = request.query as { space?: string };
    if (space !== 'mine' && space !== 'shared') return reply.code(400).send({ error: "space는 'mine' 또는 'shared'예요" });
    return store.categories(space, me(request));
  });

  // 올리기 — 폴더 tree(filesDir/<folder>/<원래 이름>)에 저장
  app.post('/api/docs', guard, async (request, reply) => {
    const userId = me(request);
    let received: Awaited<ReturnType<typeof receiveUpload>>;
    try {
      received = await receiveUpload(request, store.roots.files, maxBytes);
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

      const folder = cleanFolderPath(fields.folder) || (kind === 'html' ? DEFAULT_REPORT_FOLDER : DEFAULT_UPLOAD_FOLDER);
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
      // filename은 경로로 쓰지 않지만(tree 행) 칸이 NOT NULL UNIQUE라 옛 방식처럼 UUID로 채운다
      const filename = `${crypto.randomUUID()}${file.type.ext ? `.${file.type.ext}` : ''}`;
      const relPath = store.placeInTree(file.tmpPath, folder, treeFileName(file.origName, file.type.ext));
      finalPath = store.lexicalPath({ relPath, filename });
      const now = kstNow();
      const r = db.prepare(`
        INSERT INTO docs (kind, title, category, tags, summary, docDate, filename, origName, mime, size, pages, searchText, hash, visibility, createdBy, createdAt, updatedAt, relPath, folder)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(kind, title, category, tags, summary, docDate, filename, file.origName, file.type.mime, file.size, pages, searchText, file.hash, visibility, userId, now, now, relPath, folder);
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
    const inTree = row.relPath !== null;
    let received: Awaited<ReturnType<typeof receiveUpload>>;
    try {
      received = await receiveUpload(request, inTree ? store.roots.files : store.roots.dir, maxBytes);
    } catch (e) {
      return fail(reply, e);
    }
    const { file, fields } = received;
    let finalPath: string | null = null;
    const oldPath = store.existingPath(row);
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
      const filename = `${crypto.randomUUID()}${file.type.ext ? `.${file.type.ext}` : ''}`;
      // tree 행은 같은 폴더에 새 파일 이름으로(이름이 같으면 그 자리에 덮어씀), 옛 행은 지금처럼 UUID 저장소에
      let relPath: string | null = null;
      if (inTree) {
        const at = path.posix.dirname(row.relPath!);
        relPath = store.placeInTree(file.tmpPath, at === '.' ? '' : at, treeFileName(file.origName, file.type.ext), row.relPath);
      } else {
        const target = store.lexicalPath({ relPath: null, filename });
        if (!target) throw new BadRequest('저장할 수 없는 이름이에요');
        fs.renameSync(file.tmpPath, target);
      }
      finalPath = store.lexicalPath({ relPath, filename });
      db.prepare(`
        UPDATE docs SET filename = ?, relPath = ?, origName = ?, mime = ?, size = ?, pages = ?, searchText = ?, hash = ?, updatedAt = ?
        WHERE id = ?
      `).run(filename, relPath, file.origName, file.type.mime, file.size, pages, searchText, file.hash, kstNow(), row.id);
      if (oldPath && oldPath !== finalPath) unlinkQuiet(oldPath);
      console.log(`[Docs] 파일 교체 doc=${row.id} kind=${row.kind} size=${file.size} user=${userId}`);
      return { doc: store.toItem(store.visibleRow(row.id, userId)!, userId) };
    } catch (e) {
      unlinkQuiet(file.tmpPath);
      // 같은 자리에 덮어쓴 경우는 지우지 않는다(옛 파일 자리이기도 하다)
      if (finalPath && finalPath !== oldPath && !(e instanceof BadRequest)) unlinkQuiet(finalPath);
      return fail(reply, e);
    }
  });

  // 삭제 (올린 사람만) — 행과 파일. tree에서 파일을 지워도 빈 폴더는 그대로 둔다.
  app.delete('/api/docs/:id', guard, async (request, reply) => {
    const row = ownRow(request, reply);
    if (!row) return;
    const full = store.existingPath(row);
    db.prepare('DELETE FROM docs WHERE id = ?').run(row.id);
    if (full) unlinkQuiet(full);
    console.log(`[Docs] 삭제 doc=${row.id} kind=${row.kind} tree=${row.relPath !== null ? 1 : 0} user=${me(request)}`);
    return { ok: true };
  });

  // 파일 (Range 지원, 본인 기기에 하루 캐시 — 주소에 ?v=<판>이 붙어 파일을 바꾸면 주소도 바뀐다)
  // 수 GB 파일도 스트림으로만 보낸다(통째로 읽는 건 앱 안에서 여는 html 보고서뿐).
  app.get('/api/docs/:id/file', guard, async (request, reply) => {
    const id = parseId((request.params as { id: string }).id);
    const row = id === null ? null : store.visibleRow(id, me(request));
    if (!row) return notFound(reply);
    const full = store.existingPath(row);
    let stat: fs.Stats | null = null;
    try {
      if (full) stat = fs.statSync(full);
    } catch { /* 아래 404 */ }
    if (!full || !stat) {
      console.warn(`[Docs] 파일 없음 doc=${row.id}`);
      return notFound(reply);
    }
    const download = (request.query as { download?: string }).download === '1';
    const served = servedAs(row);
    reply.header('Content-Type', served.type);
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Disposition', contentDisposition(served.inline && !download ? 'inline' : 'attachment', row.origName));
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
