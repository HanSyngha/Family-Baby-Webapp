import type { DocItem } from '../../api';

/** 서버 server/docs.ts의 DOC_CATEGORIES와 같은 순서·글자 */
export const DOC_CATEGORIES = [
  '신분·비자', '회사·계약', '급여·경력', '학력', '집·이사',
  '금융·세금', '건강·육아', '여행·항공', '보고서', '기타',
] as const;

export const DOC_MAX_BYTES = 50 * 1024 * 1024;

/** 올릴 수 있는 형식(서버와 같게). html은 보고서로 올린다. */
export const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.docx,.xlsx,.pptx,.txt,.md,.html,.htm,application/pdf,image/jpeg,image/png,image/webp,image/heic';
const ALLOWED_EXT = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'html', 'htm']);
const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
};

// 두 사람(server/admins.ts의 ADMIN_USER_IDS) — '하람님도 볼 수 있게 됩니다' 같은 안내에 쓴다.
const PEOPLE: Record<number, string> = { 1: '승하', 3: '하람' };
export function partnerName(myId: number): string {
  return myId === 1 ? PEOPLE[3] : myId === 3 ? PEOPLE[1] : '상대';
}

export type DocType = 'pdf' | 'image' | 'report' | 'other';

/** 보기 화면·아이콘 갈래. heic는 브라우저가 못 그려서 '그 밖'으로 보인다. */
export function docType(doc: Pick<DocItem, 'kind' | 'mime'>): DocType {
  if (doc.kind === 'html') return 'report';
  if (doc.mime === 'application/pdf') return 'pdf';
  if (doc.mime === 'image/jpeg' || doc.mime === 'image/png' || doc.mime === 'image/webp') return 'image';
  return 'other';
}

export function fileExt(name: string, mime?: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  const ext = m ? m[1].toLowerCase() : '';
  if (ext) return ext;
  return mime ? EXT_BY_MIME[mime] ?? '' : '';
}

export function isAllowedFile(file: File): boolean {
  return ALLOWED_EXT.has(fileExt(file.name, file.type));
}

export function isHtmlFile(file: File): boolean {
  const ext = fileExt(file.name, file.type);
  return ext === 'html' || ext === 'htm';
}

/** 형식 배지 글자: PDF · 사진 · 보고서 · DOCX 등 */
export function typeLabel(doc: Pick<DocItem, 'kind' | 'mime' | 'origName'>): string {
  const t = docType(doc);
  if (t === 'pdf') return 'PDF';
  if (t === 'image') return '사진';
  if (t === 'report') return '보고서';
  const ext = fileExt(doc.origName);
  return ext ? ext.toUpperCase().slice(0, 4) : '파일';
}

export function titleFromFileName(name: string): string {
  return name.replace(/\.[A-Za-z0-9]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}

export function fmtDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  return `${m[1]}.${m[2]}.${m[3]}`;
}

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)}MB`;
}

/** 목록에 보일 날짜: 문서 날짜, 없으면 올린 날 */
export function docDateLabel(doc: Pick<DocItem, 'docDate' | 'createdAt'>): string {
  return doc.docDate ? fmtDate(doc.docDate) : `${fmtDate(doc.createdAt)} 올림`;
}

export function searchWords(q: string): string[] {
  return q.trim().split(/\s+/).filter(Boolean).slice(0, 8);
}

/** 글을 낱말이 걸린 조각과 아닌 조각으로 나눈다(대소문자 무시). */
export function splitHighlight(text: string, words: string[]): { text: string; hit: boolean }[] {
  const ws = words.filter(Boolean);
  if (ws.length === 0 || !text) return [{ text, hit: false }];
  const escaped = ws.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  const out: { text: string; hit: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: text.slice(last, i), hit: false });
    out.push({ text: m[0], hit: true });
    last = i + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}
