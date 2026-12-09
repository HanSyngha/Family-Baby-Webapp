// '파일' 탭 색인 — 이미 data/files/ 아래에 놓인 파일(rsync 등)을 docs 테이블에 등록한다.
// 컨테이너 안에서 실행:
//   docker exec -i -w /app peanut-family-peanut-family-1 node --input-type=module - < scripts/index_files.mjs   (목록은 FILES_INDEX_LIST 파일)
//   또는: docker exec -i -w /app -e FILES_INDEX_LIST=/app/data/files/.index-list.jsonl <컨테이너> node scripts/index_files.mjs
// 목록(JSONL) 한 줄:
//   { "op": "add", "relPath": "폴더/…/이름.ext", "sha256": "…", "size": 123, "mime": "…", "title"?, "category"?, "docDate"?,
//     "summary"?, "tags"?, "searchText"?, "pages"?, "visibility"? ("me"|"both", 기본 me), "createdBy"? (기본 1), "kind"? ("file"|"html") }
//   { "op": "place", "id": 12, "relPath": "폴더/…/이름.ext" }   — 옛 방식(data/docs/UUID)으로 있던 문서를 tree로 옮겨 연결
// 하는 일: 파일이 있는지·크기·sha256이 목록과 같은지 확인한 뒤에만 행을 넣는다(다르면 넣지 않고 결과에 적는다).
// 다시 돌려도 안전하다(같은 relPath가 이미 있으면 건너뜀). 결과는 stdout JSONL. 파일 이름·경로는 로그로 남기지 않는다.
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA = process.env.DATA_DIR || 'data';
const FILES = path.resolve(process.env.FILES_DIR || path.join(DATA, 'files'));
const DOCS = path.resolve(process.env.DOCS_DIR || path.join(DATA, 'docs'));
const LIST = process.env.FILES_INDEX_LIST || path.join(FILES, '.index-list.jsonl');
const CATEGORIES = ['신분·비자', '회사·계약', '급여·경력', '학력', '집·이사', '금융·세금', '건강·육아', '여행·항공', '보고서', '기타'];

const db = new Database(path.join(DATA, 'peanut-family.db'), { fileMustExist: true });
db.pragma('busy_timeout = 10000');

function kstNow() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function sha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 << 20);
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      h.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

/** tree 안 상대 경로만 받는다(루트 밖·'..'·빈 조각 금지). */
function safeRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.includes('\0')) return null;
  const norm = rel.normalize('NFC');
  const parts = norm.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p !== p.trim())) return null;
  const full = path.resolve(FILES, norm);
  if (!full.startsWith(FILES + path.sep)) return null;
  return { rel: norm, full, folder: parts.slice(0, -1).join('/'), name: parts[parts.length - 1] };
}

function stripExt(name) {
  const ext = path.extname(name);
  return ext && ext !== name ? name.slice(0, -ext.length) : name;
}

const byRel = db.prepare('SELECT id FROM docs WHERE relPath = ?');
const insert = db.prepare(`
  INSERT INTO docs (kind, title, category, tags, summary, docDate, filename, origName, mime, size, pages, searchText, hash,
    visibility, createdBy, createdAt, updatedAt, relPath, folder)
  VALUES (@kind, @title, @category, @tags, @summary, @docDate, @filename, @origName, @mime, @size, @pages, @searchText, @hash,
    @visibility, @createdBy, @now, @now, @relPath, @folder)`);
const getDoc = db.prepare('SELECT id, filename, hash, size, relPath FROM docs WHERE id = ?');
const setPlace = db.prepare('UPDATE docs SET relPath = ?, folder = ? WHERE id = ? AND relPath IS NULL');

function out(o) {
  process.stdout.write(JSON.stringify(o) + '\n');
}

function add(it) {
  const p = safeRel(it.relPath);
  if (!p) return out({ relPath: it.relPath, status: 'bad-path' });
  const had = byRel.get(p.rel);
  if (had) return out({ relPath: p.rel, status: 'exists', id: had.id });
  let st;
  try {
    st = fs.statSync(p.full);
  } catch {
    return out({ relPath: p.rel, status: 'missing' });
  }
  if (!st.isFile()) return out({ relPath: p.rel, status: 'not-file' });
  if (st.size !== it.size) return out({ relPath: p.rel, status: 'size-mismatch', size: st.size });
  const hash = sha256(p.full);
  if (hash !== it.sha256) return out({ relPath: p.rel, status: 'sha-mismatch' });
  const kind = it.kind === 'html' ? 'html' : 'file';
  const ext = path.extname(p.name).toLowerCase();
  const now = kstNow();
  const info = insert.run({
    kind,
    title: String(it.title || stripExt(p.name)).slice(0, 200),
    category: CATEGORIES.includes(it.category) ? it.category : '기타',
    tags: it.tags || '',
    summary: it.summary || '',
    docDate: /^\d{4}-\d{2}-\d{2}$/.test(it.docDate || '') ? it.docDate : null,
    filename: `${crypto.randomUUID()}${ext}`,
    origName: p.name,
    mime: it.mime || 'application/octet-stream',
    size: st.size,
    pages: Number.isInteger(it.pages) && it.pages > 0 ? it.pages : null,
    searchText: it.searchText ? String(it.searchText).slice(0, 200000) : null,
    hash,
    visibility: it.visibility === 'both' ? 'both' : 'me',
    createdBy: Number.isInteger(it.createdBy) ? it.createdBy : 1,
    now,
    relPath: p.rel,
    folder: p.folder,
  });
  out({ relPath: p.rel, status: 'added', id: Number(info.lastInsertRowid) });
}

/** 옛 문서(data/docs/UUID)를 tree 경로로: 새 이름으로 하드링크 → sha256 확인 → 행 갱신 → 옛 이름 지움(내용은 새 경로에 그대로). */
function place(it) {
  const p = safeRel(it.relPath);
  const row = getDoc.get(it.id);
  if (!p || !row) return out({ id: it.id, status: 'bad-request' });
  if (row.relPath) return out({ id: row.id, status: row.relPath === p.rel ? 'exists' : 'already-placed', relPath: row.relPath });
  if (byRel.get(p.rel)) return out({ id: row.id, status: 'path-taken' });
  const old = path.join(DOCS, row.filename);
  if (!fs.existsSync(old)) return out({ id: row.id, status: 'missing' });
  if (fs.existsSync(p.full)) return out({ id: row.id, status: 'path-taken-on-disk' });
  fs.mkdirSync(path.dirname(p.full), { recursive: true });
  fs.linkSync(old, p.full);
  if (sha256(p.full) !== row.hash) {
    fs.unlinkSync(p.full);
    return out({ id: row.id, status: 'sha-mismatch' });
  }
  const changed = setPlace.run(p.rel, p.folder, row.id).changes;
  if (!changed) {
    fs.unlinkSync(p.full);
    return out({ id: row.id, status: 'not-updated' });
  }
  fs.unlinkSync(old);
  out({ id: row.id, status: 'placed', relPath: p.rel });
}

let n = 0;
for (const line of fs.readFileSync(LIST, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const it = JSON.parse(line);
  try {
    if (it.op === 'place') place(it);
    else add(it);
  } catch (e) {
    out({ relPath: it.relPath, id: it.id, status: 'error', error: String((e && e.code) || (e && e.name) || e) });
  }
  n++;
}
console.error(`[Docs] index_files: ${n}줄 처리`);
