import type { DocItem } from '../../api';

/** 서버 server/docs.ts의 DOC_CATEGORIES와 같은 순서·글자 */
export const DOC_CATEGORIES = [
  '신분·비자', '회사·계약', '급여·경력', '학력', '집·이사',
  '금융·세금', '건강·육아', '여행·항공', '보고서', '기타',
] as const;

/** 서버 DOC_MAX_BYTES와 같다 */
export const DOC_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** 이보다 큰 PDF는 올릴 때 본문 글자를 뽑지 않는다(통째로 메모리에 올려야 해서 폰이 버티지 못한다) */
export const PDF_TEXT_MAX_BYTES = 50 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
  'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'application/zip': 'zip',
};

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif', 'svg', 'psd', 'tif', 'tiff']);
const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi', 'wmv', 'flv', '3gp', 'ts']);
const AUDIO_EXT = new Set(['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac', 'wma', 'opus']);
const ARCHIVE_EXT = new Set(['zip', '7z', 'rar', 'egg', 'alz', 'gz', 'tgz', 'tar', 'bz2', 'xz']);
const PHOTO_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']);

/** 앱 안 확대 보기로 그릴 수 있는 그림(서버가 inline으로 주는 것 중 브라우저가 그리는 것) */
const VIEWABLE_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/x-ms-bmp']);

// 두 사람(server/admins.ts의 ADMIN_USER_IDS) — '하람님도 볼 수 있게 됩니다' 같은 안내에 쓴다.
const PEOPLE: Record<number, string> = { 1: '승하', 3: '하람' };
export function partnerName(myId: number): string {
  return myId === 1 ? PEOPLE[3] : myId === 3 ? PEOPLE[1] : '상대';
}

export type DocType = 'pdf' | 'image' | 'video' | 'audio' | 'archive' | 'report' | 'other';

function baseMime(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase();
}

export function fileExt(name: string, mime?: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  const ext = m ? m[1].toLowerCase() : '';
  if (ext) return ext;
  return mime ? EXT_BY_MIME[baseMime(mime)] ?? '' : '';
}

export function isHtmlFile(file: File): boolean {
  const ext = fileExt(file.name, file.type);
  return ext === 'html' || ext === 'htm';
}

/** 확장자만 보고 고르는 갈래(올리기 전 파일·mime이 octet-stream인 행) */
export function typeFromExt(ext: string): DocType {
  if (ext === 'pdf') return 'pdf';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (ARCHIVE_EXT.has(ext)) return 'archive';
  if (ext === 'html' || ext === 'htm') return 'report';
  return 'other';
}

/** 아이콘·배지·보기 화면 갈래. mime으로 먼저, 모르면(octet-stream) 확장자로. */
export function docType(doc: Pick<DocItem, 'kind' | 'mime' | 'origName'>): DocType {
  if (doc.kind === 'html') return 'report';
  const m = baseMime(doc.mime);
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  const byExt = typeFromExt(fileExt(doc.origName));
  // 확장자가 html이어도 kind='file'이면 보고서가 아니다(서버가 내려받기로만 준다)
  return byExt === 'report' ? 'other' : byExt;
}

/** 앱 안에서 확대 보기로 그릴 수 있는 그림인지(heic·svg·psd는 안 됨) */
export function isViewableImage(doc: Pick<DocItem, 'mime'>): boolean {
  return VIEWABLE_IMAGE_MIMES.has(baseMime(doc.mime));
}

/** 형식 배지 글자: PDF · 사진 · GIF · 영상 · 소리 · ZIP · 보고서 · DOCX 등 */
export function typeLabel(doc: Pick<DocItem, 'kind' | 'mime' | 'origName'>): string {
  const t = docType(doc);
  const ext = fileExt(doc.origName, doc.mime);
  if (t === 'pdf') return 'PDF';
  if (t === 'image') return !ext || PHOTO_EXT.has(ext) ? '사진' : ext.toUpperCase().slice(0, 4);
  if (t === 'video') return '영상';
  if (t === 'audio') return '소리';
  if (t === 'report') return '보고서';
  if (t === 'archive') return ext ? ext.toUpperCase().slice(0, 4) : '압축';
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
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)}MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)}GB`;
}

/** 목록에 보일 날짜: 문서 날짜, 없으면 올린 날 */
export function docDateLabel(doc: Pick<DocItem, 'docDate' | 'createdAt'>): string {
  return doc.docDate ? fmtDate(doc.docDate) : `${fmtDate(doc.createdAt)} 올림`;
}

/** 'a/b' → ['a', 'b'], '' → [] */
export function folderSegs(path: string): string[] {
  return path ? path.split('/').filter(Boolean) : [];
}

/** 폴더를 사람이 읽는 한 줄로: '이주·비자 › 여권', 맨 위는 '맨 위' */
export function folderLabel(path: string): string {
  const segs = folderSegs(path);
  return segs.length ? segs.join(' › ') : '맨 위';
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
