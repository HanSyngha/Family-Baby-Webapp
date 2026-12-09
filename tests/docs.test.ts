import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import fastifyMultipart from '@fastify/multipart';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  cleanFolderPath, DOC_HTML_CSP, DOC_MAX_BYTES, DOCS_SCHEMA, makeSnippet, migrateDocsSchema, registerDocsApi,
} from '../server/docs.js';

// 전부 가짜 파일이다(실제 문서 아님). 1·3 = 관리자 두 사람, 5 = 관리자가 아닌 계정.
const A = 1;
const B = 3;
const OUTSIDER = 5;

const FAKE_PDF = Buffer.from('%PDF-1.4\n% fake pdf for tests\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');
const FAKE_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body')]);
const FAKE_HTML = Buffer.from('<!doctype html><html><head><title>t</title><style>b{color:red}</style></head><body><h1>Sample Report</h1><p>alpha beta gamma</p><script>var x = "<b>not text</b>";</script></body></html>');

function fakeAuth(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const raw = request.headers['x-test-user'];
  if (!raw) {
    reply.code(401).send({ error: 'Unauthorized' });
    return;
  }
  (request as any).user = { userId: Number(raw) };
  done();
}

interface FilePart { name: string; data: Buffer; type?: string; field?: string }

/** multipart 본문을 직접 만든다(필드 순서도 그대로). */
function multipart(fields: Record<string, string>, file?: FilePart, fileFirst = false) {
  const boundary = `----test${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [];
  const addFields = () => {
    for (const [k, v] of Object.entries(fields)) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    }
  };
  const addFile = () => {
    if (!file) return;
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? 'file'}"; filename="${file.name}"\r\n` +
      `Content-Type: ${file.type ?? 'application/octet-stream'}\r\n\r\n`,
    ));
    chunks.push(file.data, Buffer.from('\r\n'));
  };
  if (fileFirst) { addFile(); addFields(); } else { addFields(); addFile(); }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function fixture(t: TestContext, opts: { maxBytes?: number } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-test-'));
  const dir = path.join(base, 'docs');
  const filesDir = path.join(base, 'files');
  const db = new Database(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec("INSERT INTO users (id, name) VALUES (1, '홍길동'), (3, '김영희'), (5, '박친척')");
  db.exec(DOCS_SCHEMA);
  migrateDocsSchema(db);

  const app = Fastify();
  // server/index.ts와 같은 설정: multipart 전역 한도 10GB, /api/ 캐시 기본 no-store 훅
  await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024 * 1024 } });
  app.addHook('onSend', (request, reply, _payload, done) => {
    if (request.url.startsWith('/api/') && !reply.hasHeader('Cache-Control')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('Vary', 'Cookie');
    }
    done();
  });
  registerDocsApi(app, { db, dir, filesDir, authenticate: fakeAuth, maxBytes: opts.maxBytes });
  await app.ready();

  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  const headers = (user?: number, extra: Record<string, string> = {}) =>
    ({ ...(user === undefined ? {} : { 'x-test-user': String(user) }), ...extra });

  const call = (method: 'GET' | 'PATCH' | 'DELETE', url: string, user?: number, body?: unknown, extra?: Record<string, string>) =>
    app.inject({ method, url, headers: headers(user, extra), ...(body === undefined ? {} : { payload: body as any }) });

  const send = (method: 'POST' | 'PUT', url: string, user: number | undefined, fields: Record<string, string>, file?: FilePart, fileFirst = false) => {
    const mp = multipart(fields, file, fileFirst);
    return app.inject({ method, url, headers: headers(user, { 'content-type': mp.contentType }), payload: mp.payload });
  };

  const upload = async (user: number, fields: Record<string, string>, file: FilePart) => {
    const res = await send('POST', '/api/docs', user, fields, file);
    assert.equal(res.statusCode, 201, res.body);
    return res.json().doc;
  };

  /** 두 저장소에 실제로 있는 파일(임시 파일 제외) — 옛 저장소는 이름, tree는 'files/<relPath>' */
  const storedFiles = () => {
    const out: string[] = fs.readdirSync(dir).filter(f => !f.startsWith('.'));
    const walk = (rel: string) => {
      for (const e of fs.readdirSync(path.join(filesDir, rel), { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(r);
        else out.push(`files/${r}`);
      }
    };
    walk('');
    return out;
  };
  const tmpLeft = () => [...fs.readdirSync(dir), ...fs.readdirSync(filesDir)].filter(f => f.startsWith('.'));
  /** 행의 파일 전체 경로(relPath가 있으면 tree, 없으면 옛 저장소) */
  const fileOf = (id: number) => {
    const r = db.prepare('SELECT filename, relPath FROM docs WHERE id = ?').get(id) as { filename: string; relPath: string | null } | undefined;
    if (!r) return undefined;
    return r.relPath ? path.join(filesDir, r.relPath) : path.join(dir, r.filename);
  };
  /** 색인 스크립트처럼 행을 직접 넣는다(파일은 따로 만든다) */
  let seq = 0;
  const insertRow = (row: { title: string; folder?: string; relPath?: string | null; filename?: string; kind?: 'file' | 'html'; mime?: string; size?: number; visibility?: 'me' | 'both'; createdBy?: number; origName?: string; searchText?: string | null }) => {
    seq++;
    const r = db.prepare(`
      INSERT INTO docs (kind, title, category, filename, origName, mime, size, hash, visibility, createdBy, relPath, folder, searchText)
      VALUES (?, ?, '기타', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      row.kind ?? 'file', row.title, row.filename ?? `${crypto.randomUUID()}.bin`, row.origName ?? `${row.title}.bin`,
      row.mime ?? 'application/octet-stream', row.size ?? 10, crypto.createHash('sha256').update(`row-${seq}`).digest('hex'),
      row.visibility ?? 'me', row.createdBy ?? A, row.relPath ?? null, row.folder ?? '', row.searchText ?? null,
    );
    return Number(r.lastInsertRowid);
  };
  /** tree에 파일을 직접 둔다(rsync처럼) */
  const putTreeFile = (rel: string, data: Buffer | string) => {
    fs.mkdirSync(path.dirname(path.join(filesDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(filesDir, rel), data);
  };

  return { base, dir, filesDir, db, app, call, send, upload, storedFiles, tmpLeft, fileOf, insertRow, putTreeFile };
}

test('non-admin accounts get 404 on every docs route, anonymous gets 401', async t => {
  const { call, send, upload } = await fixture(t);
  const doc = await upload(A, { title: 'x', visibility: 'both' }, { name: 'a.pdf', data: FAKE_PDF });
  const gets = ['/api/docs', '/api/docs?space=shared', '/api/docs/categories?space=shared', `/api/docs/${doc.id}/file`, '/api/docs/tree', '/api/docs?folder='];
  for (const url of gets) {
    assert.equal((await call('GET', url, OUTSIDER)).statusCode, 404, url);
    assert.equal((await call('GET', url)).statusCode, 401, url);
  }
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, OUTSIDER, { title: 'y' })).statusCode, 404);
  assert.equal((await call('DELETE', `/api/docs/${doc.id}`, OUTSIDER)).statusCode, 404);
  assert.equal((await send('POST', '/api/docs', OUTSIDER, {}, { name: 'b.pdf', data: Buffer.from('%PDF-other') })).statusCode, 404);
  assert.equal((await send('PUT', `/api/docs/${doc.id}/file`, OUTSIDER, {}, { name: 'b.pdf', data: Buffer.from('%PDF-other') })).statusCode, 404);
  assert.equal((await call('GET', '/api/docs', A)).statusCode, 200);
  assert.equal((await call('GET', '/api/docs', B)).statusCode, 200);
});

test('upload defaults to the private space (visibility me) and fills title, category from the file', async t => {
  const { upload, storedFiles, db } = await fixture(t);
  const doc = await upload(A, {}, { name: 'Sample_File 01.pdf', data: FAKE_PDF, type: 'application/pdf' });
  assert.equal(doc.visibility, 'me');
  assert.equal(doc.space, 'mine');
  assert.equal(doc.mine, true);
  assert.equal(doc.kind, 'file');
  assert.equal(doc.title, 'Sample_File 01');
  assert.equal(doc.category, '기타');
  assert.equal(doc.mime, 'application/pdf');
  assert.equal(doc.size, FAKE_PDF.length);
  assert.equal(doc.v, crypto.createHash('sha256').update(FAKE_PDF).digest('hex').slice(0, 12));
  assert.equal(doc.createdByName, '길동');
  assert.equal('searchText' in doc, false);
  // 새 업로드는 폴더 tree의 기본 폴더에 원래 이름으로(filename 칸은 여전히 UUID)
  assert.deepEqual(storedFiles(), ['files/올린 파일/Sample_File 01.pdf']);
  assert.equal(doc.folder, '올린 파일');
  assert.equal(doc.inTree, true);
  assert.equal('relPath' in doc, false);
  const row = db.prepare('SELECT filename, relPath, folder FROM docs WHERE id = ?').get(doc.id) as any;
  assert.match(row.filename, /^[0-9a-f-]{36}\.pdf$/);
  assert.equal(row.relPath, '올린 파일/Sample_File 01.pdf');
  assert.equal(row.folder, '올린 파일');
});

test('fields are read whether they come before or after the file, and are validated', async t => {
  const { send } = await fixture(t);
  const res = await send('POST', '/api/docs', A, {
    title: '  Fake Title  ', category: '신분 · 비자', tags: 'a, b,,a, #c', summary: 'sum', docDate: '2026-01-31', pages: '3',
  }, { name: 'x.pdf', data: FAKE_PDF }, true);
  assert.equal(res.statusCode, 201, res.body);
  const doc = res.json().doc;
  assert.equal(doc.title, 'Fake Title');
  assert.equal(doc.category, '신분·비자');
  assert.deepEqual(doc.tags, ['a', 'b', 'c']);
  assert.equal(doc.summary, 'sum');
  assert.equal(doc.docDate, '2026-01-31');
  assert.equal(doc.pages, 3);

  const bad: Record<string, string>[] = [
    { category: '없는분류' },
    { docDate: '2026-02-30' },
    { docDate: '31/01/2026' },
    { visibility: 'everyone' },
    { pages: '0' },
    { kind: 'zip' },
  ];
  for (const fields of bad) {
    const r = await send('POST', '/api/docs', A, fields, { name: 'y.pdf', data: Buffer.from(`%PDF-${JSON.stringify(fields)}`) });
    assert.equal(r.statusCode, 400, JSON.stringify(fields));
  }
  assert.equal((await send('POST', '/api/docs', A, { title: 'no file' })).statusCode, 400);
  assert.equal((await send('POST', '/api/docs', A, {}, { name: 'empty.pdf', data: Buffer.alloc(0) })).statusCode, 400);
});

test('any format is accepted (unknown → octet-stream); html only as kind=html', async t => {
  const { send, storedFiles, tmpLeft } = await fixture(t);
  const expectMime: Record<string, string> = {
    'x.exe': 'application/vnd.microsoft.portable-executable', 'x.zip': 'application/zip', 'x.svg': 'image/svg+xml',
    'x.js': 'text/javascript', 'x.doc': 'application/msword', noext: 'application/octet-stream', 'x.qqq': 'application/octet-stream',
    'x.mp4': 'video/mp4', 'x.mkv': 'video/x-matroska', 'x.m4a': 'audio/mp4', 'x.7z': 'application/x-7z-compressed',
    'x.egg': 'application/octet-stream', 'x.hwp': 'application/x-hwp', 'x.csv': 'text/csv; charset=utf-8',
  };
  for (const [name, mime] of Object.entries(expectMime)) {
    const r = await send('POST', '/api/docs', A, {}, { name, data: Buffer.from(`fake ${name}`) });
    assert.equal(r.statusCode, 201, `${name}: ${r.body}`);
    assert.equal(r.json().doc.mime, mime, name);
  }
  assert.equal((await send('POST', '/api/docs', A, {}, { name: 'r.html', data: FAKE_HTML })).statusCode, 400);
  assert.equal((await send('POST', '/api/docs', A, { kind: 'file' }, { name: 'r.htm', data: FAKE_HTML })).statusCode, 400);
  assert.equal((await send('POST', '/api/docs', A, { kind: 'html' }, { name: 'r.pdf', data: FAKE_PDF })).statusCode, 400);
  // 확장자가 없어도 알려진 MIME이면 받는다
  const cam = await send('POST', '/api/docs', A, {}, { name: 'camera', data: FAKE_PNG, type: 'image/png' });
  assert.equal(cam.statusCode, 201, cam.body);
  assert.equal(cam.json().doc.mime, 'image/png');
  for (const name of ['a.jpg', 'a.jpeg', 'a.webp', 'a.heic', 'a.docx', 'a.xlsx', 'a.pptx', 'a.txt', 'a.md']) {
    const r = await send('POST', '/api/docs', A, {}, { name, data: Buffer.from(`fake content ${name}`) });
    assert.equal(r.statusCode, 201, `${name}: ${r.body}`);
  }
  const html = await send('POST', '/api/docs', A, { kind: 'html' }, { name: 'r.html', data: FAKE_HTML });
  assert.equal(html.statusCode, 201, html.body);
  assert.equal(html.json().doc.category, '보고서');
  assert.equal(html.json().doc.folder, '보고서');
  // 거절된 업로드는 파일을 남기지 않는다(임시 파일 포함)
  assert.equal(storedFiles().length, Object.keys(expectMime).length + 11);
  assert.deepEqual(tmpLeft(), []);
});

test('files over the limit (2GB in production) are rejected with 413 and leave nothing behind', async t => {
  assert.equal(DOC_MAX_BYTES, 2 * 1024 * 1024 * 1024);
  const limit = 1024 * 1024;
  const { send, storedFiles, tmpLeft } = await fixture(t, { maxBytes: limit });
  const big = Buffer.alloc(limit + 1, 0x41);
  const res = await send('POST', '/api/docs', A, {}, { name: 'big.pdf', data: big });
  assert.equal(res.statusCode, 413, res.body);
  assert.equal(res.json().error, '파일은 1MB까지 올릴 수 있어요');
  assert.deepEqual(storedFiles(), []);
  assert.deepEqual(tmpLeft(), []);
  // 딱 한도는 된다
  const ok = await send('POST', '/api/docs', A, {}, { name: 'max.pdf', data: big.subarray(0, limit) });
  assert.equal(ok.statusCode, 201, ok.body);
});

test('a private (me) document never reaches the other admin: list, search, counts, file, edits', async t => {
  const { call, send, upload } = await fixture(t);
  const secret = await upload(A, { title: 'Hidden Alpha', category: '신분·비자', tags: 'zeta', searchText: 'private body omega text' }, { name: 's.pdf', data: FAKE_PDF });

  // 올린 사람에게는 보인다
  let body = (await call('GET', '/api/docs?space=mine', A)).json();
  assert.deepEqual(body.items.map((d: any) => d.id), [secret.id]);
  assert.equal((await call('GET', `/api/docs/${secret.id}/file`, A)).statusCode, 200);

  // 상대에게는 어디에도 없다
  body = (await call('GET', '/api/docs?space=mine', B)).json();
  assert.deepEqual(body.items, []);
  body = (await call('GET', '/api/docs?space=shared', B)).json();
  assert.deepEqual(body.items, []);
  for (const q of ['Hidden', 'zeta', 'omega', 'Alpha omega']) {
    body = (await call('GET', `/api/docs?q=${encodeURIComponent(q)}`, B)).json();
    assert.deepEqual(body.items, [], q);
  }
  for (const space of ['mine', 'shared']) {
    assert.deepEqual((await call('GET', `/api/docs/categories?space=${space}`, B)).json(), { total: 0, categories: [] });
  }
  assert.equal((await call('GET', `/api/docs/${secret.id}/file`, B)).statusCode, 404);
  assert.equal((await call('GET', `/api/docs/${secret.id}/file?download=1`, B)).statusCode, 404);
  assert.equal((await call('PATCH', `/api/docs/${secret.id}`, B, { visibility: 'both' })).statusCode, 404);
  assert.equal((await call('DELETE', `/api/docs/${secret.id}`, B)).statusCode, 404);
  assert.equal((await send('PUT', `/api/docs/${secret.id}/file`, B, {}, { name: 'n.pdf', data: Buffer.from('%PDF-new') })).statusCode, 404);
  // 같은 파일을 상대가 올려도 '이미 있음'으로 새지 않는다(상대 개인 문서는 중복 검사에서 안 본다)
  const same = await send('POST', '/api/docs', B, {}, { name: 'mine-too.pdf', data: FAKE_PDF });
  assert.equal(same.statusCode, 201, same.body);
  assert.equal(same.json().doc.visibility, 'me');

  // 올린 사람의 분류 개수엔 잡힌다
  assert.deepEqual((await call('GET', '/api/docs/categories?space=mine', A)).json(), { total: 1, categories: [{ name: '신분·비자', count: 1 }] });
});

test('shared (both) documents: both see and download, only the uploader shares, edits, replaces or deletes', async t => {
  const { call, send, upload } = await fixture(t);
  const doc = await upload(A, { title: 'Fake Shared', category: '회사·계약' }, { name: 'c.pdf', data: FAKE_PDF });

  // 상대는 공유 전환 못 함(개인 문서라 404) → 올린 사람이 공유
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, B, { visibility: 'both' })).statusCode, 404);
  let res = await call('PATCH', `/api/docs/${doc.id}`, A, { visibility: 'both' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().doc.space, 'shared');

  // 이제 상대 공유공간·분류 개수·파일에 보인다
  let body = (await call('GET', '/api/docs?space=shared', B)).json();
  assert.deepEqual(body.items.map((d: any) => [d.id, d.mine, d.createdByName]), [[doc.id, false, '길동']]);
  assert.deepEqual((await call('GET', '/api/docs/categories?space=shared', B)).json(), { total: 1, categories: [{ name: '회사·계약', count: 1 }] });
  assert.equal((await call('GET', '/api/docs?space=mine', A)).json().items.length, 0);
  res = await call('GET', `/api/docs/${doc.id}/file?download=1`, B);
  assert.equal(res.statusCode, 200);
  assert.equal(res.rawPayload.equals(FAKE_PDF), true);

  // 상대는 공유 취소·수정·파일 교체·삭제 모두 거절(403)
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, B, { visibility: 'me' })).statusCode, 403);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, B, { title: 'changed' })).statusCode, 403);
  assert.equal((await call('DELETE', `/api/docs/${doc.id}`, B)).statusCode, 403);
  assert.equal((await send('PUT', `/api/docs/${doc.id}/file`, B, {}, { name: 'n.pdf', data: Buffer.from('%PDF-new') })).statusCode, 403);
  body = (await call('GET', '/api/docs?space=shared', A)).json();
  assert.equal(body.items[0].title, 'Fake Shared');

  // 상대가 같은 파일을 올리려 하면 '공유공간에 이미 있음' 409
  res = await send('POST', '/api/docs', B, {}, { name: 'again.pdf', data: FAKE_PDF });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().reason, 'shared');
  assert.equal(res.json().doc.id, doc.id);

  // 올린 사람이 공유 취소하면 상대에게서 다시 사라진다
  res = await call('PATCH', `/api/docs/${doc.id}`, A, { visibility: 'me' });
  assert.equal(res.json().doc.space, 'mine');
  assert.deepEqual((await call('GET', '/api/docs?space=shared', B)).json().items, []);
  assert.equal((await call('GET', `/api/docs/${doc.id}/file`, B)).statusCode, 404);
});

test('uploading the same file again is a 409 with the existing document', async t => {
  const { send, upload, storedFiles } = await fixture(t);
  const doc = await upload(A, { title: 'First' }, { name: 'a.pdf', data: FAKE_PDF });
  const res = await send('POST', '/api/docs', A, { title: 'Second', visibility: 'both' }, { name: 'renamed.pdf', data: FAKE_PDF });
  assert.equal(res.statusCode, 409);
  const body = res.json();
  assert.equal(body.reason, 'mine');
  assert.equal(body.doc.id, doc.id);
  assert.equal(body.doc.title, 'First');
  assert.match(body.error, /이미 올린 문서/);
  assert.equal(storedFiles().length, 1);
});

test('PATCH edits info and validates input', async t => {
  const { call, upload } = await fixture(t);
  const doc = await upload(A, {}, { name: 'a.pdf', data: FAKE_PDF });
  const res = await call('PATCH', `/api/docs/${doc.id}`, A, {
    title: 'New Title', category: '여행·항공', tags: ['x', 'y', 'x'], summary: 'one line', docDate: '2026-11-28',
  });
  assert.equal(res.statusCode, 200, res.body);
  const d = res.json().doc;
  assert.deepEqual([d.title, d.category, d.tags, d.summary, d.docDate], ['New Title', '여행·항공', ['x', 'y'], 'one line', '2026-11-28']);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, { docDate: null })).json().doc.docDate, null);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, { title: '   ' })).statusCode, 400);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, { category: 'nope' })).statusCode, 400);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, { docDate: '2026-13-01' })).statusCode, 400);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, { visibility: 'all' })).statusCode, 400);
  assert.equal((await call('PATCH', `/api/docs/${doc.id}`, A, {})).statusCode, 400);
  assert.equal((await call('PATCH', '/api/docs/99999', A, { title: 'x' })).statusCode, 404);
  assert.equal((await call('PATCH', '/api/docs/abc', A, { title: 'x' })).statusCode, 404);
});

test('html reports are served with the sandbox CSP, nosniff and the scroll helper; download is the original', async t => {
  const { call, upload } = await fixture(t);
  const doc = await upload(A, { kind: 'html', title: 'Report' }, { name: 'report.html', data: FAKE_HTML });
  assert.equal(doc.kind, 'html');

  const res = await call('GET', `/api/docs/${doc.id}/file?v=${doc.v}`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-security-policy'], DOC_HTML_CSP);
  assert.match(String(res.headers['content-security-policy']), /^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;/);
  assert.doesNotMatch(String(res.headers['content-security-policy']), /allow-same-origin/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'private, max-age=86400');
  assert.ok(res.body.startsWith(FAKE_HTML.toString()));
  assert.match(res.body, /pfDocsScroll/);
  assert.equal(Number(res.headers['content-length']), Buffer.byteLength(res.body));

  const dl = await call('GET', `/api/docs/${doc.id}/file?download=1`, A);
  assert.equal(dl.headers['content-security-policy'], DOC_HTML_CSP);
  assert.equal(dl.rawPayload.equals(FAKE_HTML), true);
  assert.match(String(dl.headers['content-disposition']), /^attachment; filename="report\.html"; filename\*=UTF-8''report\.html$/);

  // 보고서 본문은 searchText를 안 보내도 서버가 뽑는다(스크립트·스타일 제외)
  const found = (await call('GET', '/api/docs?q=beta', A)).json().items;
  assert.deepEqual(found.map((d: any) => d.id), [doc.id]);
  assert.equal((await call('GET', '/api/docs?q=color', A)).json().items.length, 0);
  assert.equal((await call('GET', '/api/docs?q=not%20text', A)).json().items.length, 0);
});

test('file responses keep their own cache header, support Range and name downloads', async t => {
  const { call, upload } = await fixture(t);
  const doc = await upload(A, {}, { name: '가짜 서류 (1).pdf', data: FAKE_PDF });
  let res = await call('GET', `/api/docs/${doc.id}/file`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'private, max-age=86400');
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['accept-ranges'], 'bytes');
  assert.equal(res.headers['content-security-policy'], undefined);
  assert.equal(res.rawPayload.equals(FAKE_PDF), true);

  res = await call('GET', `/api/docs/${doc.id}/file`, A, undefined, { range: 'bytes=0-7' });
  assert.equal(res.statusCode, 206);
  assert.equal(res.headers['content-range'], `bytes 0-7/${FAKE_PDF.length}`);
  assert.equal(res.headers['cache-control'], 'private, max-age=86400');
  assert.equal(res.body, '%PDF-1.4');
  res = await call('GET', `/api/docs/${doc.id}/file`, A, undefined, { range: 'bytes=-6' });
  assert.equal(res.statusCode, 206);
  assert.equal(res.body, '%%EOF\n');
  res = await call('GET', `/api/docs/${doc.id}/file`, A, undefined, { range: `bytes=${FAKE_PDF.length + 5}-` });
  assert.equal(res.statusCode, 416);

  res = await call('GET', `/api/docs/${doc.id}/file?download=1`, A);
  const cd = String(res.headers['content-disposition']);
  assert.match(cd, /^attachment; /);
  assert.ok(cd.includes(`filename*=UTF-8''${encodeURIComponent('가짜 서류 ')}%281%29.pdf`), cd);

  // 목록 같은 데이터 응답은 no-store
  res = await call('GET', '/api/docs', A);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('search: every word must match title, tags, summary or body; body hits get a 40-char snippet; both spaces with labels', async t => {
  const { call, upload } = await fixture(t);
  const before = 'a'.repeat(100);
  const after = 'b'.repeat(100);
  const body = `${before} needle ${after}`;
  const d1 = await upload(A, { title: 'Doc One', searchText: body, docDate: '2026-01-01' }, { name: '1.pdf', data: Buffer.from('%PDF-1') });
  const d2 = await upload(A, { title: 'Needle In Title', tags: 'kw', visibility: 'both', docDate: '2026-02-01' }, { name: '2.pdf', data: Buffer.from('%PDF-2') });
  const d3 = await upload(B, { title: 'Other', summary: 'has needle too', visibility: 'both', docDate: '2026-03-01' }, { name: '3.pdf', data: Buffer.from('%PDF-3') });
  await upload(B, { title: 'needle private of B' }, { name: '4.pdf', data: Buffer.from('%PDF-4') });

  let res = (await call('GET', '/api/docs?q=needle', A)).json();
  assert.deepEqual(res.items.map((d: any) => [d.id, d.space]), [[d3.id, 'shared'], [d2.id, 'shared'], [d1.id, 'mine']]);
  const hit = res.items.find((d: any) => d.id === d1.id);
  assert.equal(hit.snippet, `…${'a'.repeat(39)} needle ${'b'.repeat(39)}…`);
  assert.equal(res.items.find((d: any) => d.id === d2.id).snippet, null);
  assert.equal('searchText' in hit, false);

  // 모든 낱말 포함(AND), 대소문자 무시
  res = (await call('GET', '/api/docs?q=NEEDLE%20kw', A)).json();
  assert.deepEqual(res.items.map((d: any) => d.id), [d2.id]);
  // 공간을 주면 그 공간만
  res = (await call('GET', '/api/docs?q=needle&space=mine', A)).json();
  assert.deepEqual(res.items.map((d: any) => d.id), [d1.id]);
  // LIKE 특수문자는 글자 그대로
  assert.equal((await call('GET', '/api/docs?q=%25', A)).json().items.length, 0);
  assert.equal((await call('GET', '/api/docs?q=_', A)).json().items.length, 0);

  assert.equal(makeSnippet('short needle here', ['needle']), 'short needle here');
  assert.equal(makeSnippet('x', []), null);
});

test('category filter, counts and cursor pagination (docDate, else createdAt, newest first)', async t => {
  const { call, upload, db } = await fixture(t);
  const ids: number[] = [];
  for (let i = 0; i < 35; i++) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const doc = await upload(A, { title: `D${i}`, category: i % 2 ? '학력' : '기타', docDate: `2026-01-${day}` }, { name: `${i}.pdf`, data: Buffer.from(`%PDF-${i}`) });
    ids.push(doc.id);
  }
  // 날짜 없는 문서는 올린 날로 정렬된다
  const undated = await upload(A, { title: 'Undated' }, { name: 'u.pdf', data: Buffer.from('%PDF-u') });
  db.prepare("UPDATE docs SET createdAt = '2025-12-31 10:00:00' WHERE id = ?").run(undated.id);

  const first = (await call('GET', '/api/docs?space=mine', A)).json();
  assert.equal(first.items.length, 30);
  assert.ok(first.nextCursor);
  const second = (await call('GET', `/api/docs?space=mine&cursor=${encodeURIComponent(first.nextCursor)}`, A)).json();
  assert.equal(second.nextCursor, null);
  const all = [...first.items, ...second.items];
  assert.equal(all.length, 36);
  assert.equal(new Set(all.map((d: any) => d.id)).size, 36);
  const keys = all.map((d: any) => d.docDate ?? d.createdAt.slice(0, 10));
  assert.deepEqual(keys, [...keys].sort().reverse());
  assert.equal(all[all.length - 1].id, undated.id);

  const counts = (await call('GET', '/api/docs/categories?space=mine', A)).json();
  assert.deepEqual(counts, { total: 36, categories: [{ name: '학력', count: 17 }, { name: '기타', count: 19 }] });
  const edu = (await call('GET', `/api/docs?space=mine&category=${encodeURIComponent('학력')}`, A)).json();
  assert.equal(edu.items.length, 17);
  assert.ok(edu.items.every((d: any) => d.category === '학력'));

  assert.equal((await call('GET', '/api/docs?cursor=bad', A)).statusCode, 400);
  assert.equal((await call('GET', '/api/docs?space=all', A)).statusCode, 400);
  assert.equal((await call('GET', `/api/docs?category=${encodeURIComponent('없음')}`, A)).statusCode, 400);
});

test('PUT file replaces the file (new version, old file removed); kind must match', async t => {
  const { call, send, upload, fileOf } = await fixture(t);
  const rep = await upload(A, { kind: 'html', title: 'R' }, { name: 'r.html', data: FAKE_HTML });
  const oldFile = fileOf(rep.id)!;
  const v2 = Buffer.from('<!doctype html><html><body><p>second edition delta</p></body></html>');

  assert.equal((await send('PUT', `/api/docs/${rep.id}/file`, A, {}, { name: 'r.pdf', data: FAKE_PDF })).statusCode, 400);
  let res = await send('PUT', `/api/docs/${rep.id}/file`, A, {}, { name: 'r2.html', data: v2 });
  assert.equal(res.statusCode, 200, res.body);
  const doc = res.json().doc;
  assert.notEqual(doc.v, rep.v);
  assert.equal(doc.size, v2.length);
  assert.equal(doc.title, 'R');
  assert.equal(fs.existsSync(oldFile), false);
  assert.ok(fs.existsSync(fileOf(rep.id)!));
  res = await call('GET', `/api/docs/${rep.id}/file?download=1`, A);
  assert.equal(res.rawPayload.equals(v2), true);
  assert.deepEqual((await call('GET', '/api/docs?q=delta', A)).json().items.map((d: any) => d.id), [rep.id]);
  assert.equal((await call('GET', '/api/docs?q=gamma', A)).json().items.length, 0);

  // 같은 파일로 다시 바꾸면 그대로
  res = await send('PUT', `/api/docs/${rep.id}/file`, A, {}, { name: 'r2.html', data: v2 });
  assert.equal(res.json().unchanged, true);

  // 일반 문서는 html로 못 바꾼다
  const pdf = await upload(A, {}, { name: 'p.pdf', data: FAKE_PDF });
  assert.equal((await send('PUT', `/api/docs/${pdf.id}/file`, A, {}, { name: 'x.html', data: Buffer.from('<p>x</p>') })).statusCode, 400);
  // 내 다른 문서와 같은 파일로 바꾸면 409, 아니면 형식(사진→PDF)도 바뀐다
  const png = await upload(A, {}, { name: 'p.png', data: FAKE_PNG });
  res = await send('PUT', `/api/docs/${png.id}/file`, A, { searchText: 'scan text', pages: '2' }, { name: 'p.pdf', data: FAKE_PDF });
  assert.equal(res.statusCode, 409);
  res = await send('PUT', `/api/docs/${png.id}/file`, A, { searchText: 'scan text', pages: '2' }, { name: 'p2.pdf', data: Buffer.from('%PDF-png-replaced') });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().doc.mime, 'application/pdf');
  assert.equal(res.json().doc.pages, 2);
});

test('DELETE removes the row and the file', async t => {
  const { call, upload, fileOf } = await fixture(t);
  const doc = await upload(A, { visibility: 'both' }, { name: 'a.pdf', data: FAKE_PDF });
  const file = fileOf(doc.id)!;
  assert.ok(fs.existsSync(file));
  const res = await call('DELETE', `/api/docs/${doc.id}`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(fs.existsSync(file), false);
  // 빈 폴더는 그대로 둔다
  assert.ok(fs.statSync(path.dirname(file)).isDirectory());
  assert.equal(fileOf(doc.id), undefined);
  assert.equal((await call('GET', `/api/docs/${doc.id}/file`, A)).statusCode, 404);
  assert.equal((await call('DELETE', `/api/docs/${doc.id}`, A)).statusCode, 404);
  assert.deepEqual((await call('GET', '/api/docs?space=shared', B)).json().items, []);
});

test('other types get a text preview in the list; pdf and images do not', async t => {
  const { call, upload } = await fixture(t);
  await upload(A, {}, { name: 'notes.txt', data: Buffer.from('plain text body for preview') });
  await upload(A, { searchText: 'docx body text' }, { name: 'w.docx', data: Buffer.from('PKfake') });
  await upload(A, { searchText: 'pdf body' }, { name: 'p.pdf', data: FAKE_PDF });
  const items = (await call('GET', '/api/docs?space=mine', A)).json().items;
  const by = (ext: string) => items.find((d: any) => d.origName.endsWith(ext));
  assert.equal(by('.txt').preview, 'plain text body for preview');
  assert.equal(by('.docx').preview, 'docx body text');
  assert.equal(by('.pdf').preview, null);
});

// ============================================================
// 폴더 tree (파일 탭)
// ============================================================

test('migrateDocsSchema adds relPath/folder to an old table once, keeps rows, and indexes them', () => {
  const db = new Database(':memory:');
  // 칸이 더해지기 전 모양
  db.exec(DOCS_SCHEMA.replace(/,\s*relPath TEXT,\s*folder TEXT NOT NULL DEFAULT ''/, ''));
  assert.equal((db.prepare('PRAGMA table_info(docs)').all() as { name: string }[]).some(c => c.name === 'folder'), false);
  db.prepare(`INSERT INTO docs (kind, title, category, filename, origName, mime, size, hash, createdBy)
    VALUES ('file', 'old', '기타', 'u1.pdf', 'old.pdf', 'application/pdf', 3, 'h1', 1)`).run();
  migrateDocsSchema(db);
  migrateDocsSchema(db); // 두 번 불러도 된다
  const cols = (db.prepare('PRAGMA table_info(docs)').all() as { name: string }[]).map(c => c.name);
  assert.ok(cols.includes('relPath') && cols.includes('folder'));
  assert.deepEqual(db.prepare('SELECT title, relPath, folder FROM docs').get(), { title: 'old', relPath: null, folder: '' });
  const idx = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'docs'").all() as { name: string }[]).map(i => i.name);
  assert.ok(idx.includes('idx_docs_relpath') && idx.includes('idx_docs_folder'));
  // relPath는 NULL이 아닐 때만 유일
  const ins = db.prepare(`INSERT INTO docs (kind, title, category, filename, origName, mime, size, hash, createdBy, relPath)
    VALUES ('file', 't', '기타', ?, 'n', 'x', 1, 'h', 1, ?)`);
  ins.run('u2', null);
  ins.run('u3', null);
  ins.run('u4', 'a/b.txt');
  assert.throws(() => ins.run('u5', 'a/b.txt'), /UNIQUE/);
  db.close();
});

test('cleanFolderPath: one canonical form, dangerous pieces are rejected', () => {
  assert.equal(cleanFolderPath(undefined), '');
  assert.equal(cleanFolderPath(''), '');
  assert.equal(cleanFolderPath('/'), '');
  assert.equal(cleanFolderPath(' 가 / 나 /'), '가/나');
  assert.equal(cleanFolderPath('/abs/path'), 'abs/path'); // 절대 경로는 루트 아래 상대 경로로
  assert.equal(cleanFolderPath('a\\b\\\\c'), 'a/b/c'); // 백슬래시
  assert.equal(cleanFolderPath('사진 [2024] (1)'), '사진 [2024] (1)');
  const nfd = '한글 폴더'.normalize('NFD');
  assert.notEqual(nfd, '한글 폴더');
  assert.equal(cleanFolderPath(nfd), '한글 폴더'); // NFD → NFC
  for (const bad of ['..', 'a/../b', '../x', 'a/./b', 'C:\\Users\\x', 'a/:x', 'a\u0000b', 'tab\there', 'x\u007f', 'a/b:c']) {
    assert.throws(() => cleanFolderPath(bad), /폴더 이름/, JSON.stringify(bad));
  }
  assert.throws(() => cleanFolderPath(42), /폴더 경로/);
  assert.throws(() => cleanFolderPath('가'.repeat(101)), /100자/);
  assert.doesNotThrow(() => cleanFolderPath('a'.repeat(100)));
  assert.throws(() => cleanFolderPath(Array.from({ length: 13 }, (_, i) => `d${i}`).join('/')), /12단계/);
  assert.doesNotThrow(() => cleanFolderPath(Array.from({ length: 12 }, (_, i) => `d${i}`).join('/')));
  assert.throws(() => cleanFolderPath(Array.from({ length: 5 }, () => 'b'.repeat(90)).join('/')), /400자/);
});

test('upload goes to the given folder (cleaned) or the default; bad folder is 400 and leaves nothing', async t => {
  const { send, upload, storedFiles, tmpLeft } = await fixture(t);
  const d1 = await upload(A, { folder: ' 가짜 폴더 \\ 하위 ' }, { name: '보고서 [초안] (1).txt', data: Buffer.from('one') });
  assert.equal(d1.folder, '가짜 폴더/하위');
  assert.ok(storedFiles().includes('files/가짜 폴더/하위/보고서 [초안] (1).txt'));
  const d2 = await upload(A, { folder: '' }, { name: 'n.txt', data: Buffer.from('two') });
  assert.equal(d2.folder, '올린 파일');
  const d3 = await upload(A, { kind: 'html' }, { name: 'r.html', data: FAKE_HTML });
  assert.equal(d3.folder, '보고서');
  for (const folder of ['../escape', 'a/../../b', 'C:\\x']) {
    const r = await send('POST', '/api/docs', A, { folder }, { name: 'z.txt', data: Buffer.from(`z ${folder}`) });
    assert.equal(r.statusCode, 400, folder);
  }
  assert.equal(storedFiles().length, 3);
  assert.deepEqual(tmpLeft(), []);
});

test('same name in the same folder gets " (2)", " (3)" — never overwrites (even an indexed-later rsync file)', async t => {
  const { upload, putTreeFile, filesDir } = await fixture(t);
  const a = await upload(A, { folder: 'f' }, { name: 'same.txt', data: Buffer.from('first') });
  const b = await upload(A, { folder: 'f' }, { name: 'same.txt', data: Buffer.from('second') });
  const c = await upload(B, { folder: 'f' }, { name: 'same.txt', data: Buffer.from('third') });
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/same.txt'), 'utf8'), 'first');
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/same (2).txt'), 'utf8'), 'second');
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/same (3).txt'), 'utf8'), 'third');
  assert.deepEqual([a.folder, b.folder, c.folder], ['f', 'f', 'f']);
  // DB에 없는(아직 색인 안 된) 디스크 파일도 피한다
  putTreeFile('f/disk.bin', 'rsync original');
  await upload(A, { folder: 'f' }, { name: 'disk.bin', data: Buffer.from('app upload') });
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/disk.bin'), 'utf8'), 'rsync original');
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/disk (2).bin'), 'utf8'), 'app upload');
  // 확장자 없는 이름
  await upload(A, { folder: 'f' }, { name: 'README', data: Buffer.from('r1') });
  await upload(A, { folder: 'f' }, { name: 'README', data: Buffer.from('r2') });
  assert.equal(fs.readFileSync(path.join(filesDir, 'f/README (2)'), 'utf8'), 'r2');
});

test('tree: counts and sizes roll up, folders are natural-sorted, only rows I can see in that space', async t => {
  const { call, insertRow } = await fixture(t);
  insertRow({ title: 'a1', folder: 'Alpha', size: 100 });
  insertRow({ title: 'a2', folder: 'Alpha/10권', size: 10 });
  insertRow({ title: 'a3', folder: 'Alpha/2권', size: 20 });
  insertRow({ title: 'a4', folder: 'Alpha/2권/깊은', size: 5 });
  insertRow({ title: 'root', folder: '', size: 1 });
  insertRow({ title: 'shared-a', folder: 'Alpha/공유', size: 7, visibility: 'both' });
  insertRow({ title: 'shared-b', folder: 'Beta', size: 3, visibility: 'both', createdBy: B });
  insertRow({ title: 'secret', folder: 'B비밀/안쪽', size: 999, createdBy: B });
  insertRow({ title: 'alphaX', folder: 'AlphaX', size: 2 }); // 'Alpha' 접두어가 겹쳐도 다른 폴더

  let tree = (await call('GET', '/api/docs/tree?space=mine', A)).json();
  assert.deepEqual(tree, {
    path: '',
    folders: [
      { name: 'Alpha', path: 'Alpha', files: 4, size: 135 },
      { name: 'AlphaX', path: 'AlphaX', files: 1, size: 2 },
    ],
    files: 6,
    size: 138,
  });
  tree = (await call('GET', `/api/docs/tree?space=mine&path=${encodeURIComponent('Alpha')}`, A)).json();
  assert.deepEqual(tree.folders.map((f: any) => [f.name, f.path, f.files, f.size]), [['2권', 'Alpha/2권', 2, 25], ['10권', 'Alpha/10권', 1, 10]]);
  assert.deepEqual([tree.path, tree.files, tree.size], ['Alpha', 4, 135]);
  // 경로는 같은 규칙으로 정리해서 찾는다
  tree = (await call('GET', `/api/docs/tree?space=mine&path=${encodeURIComponent('/Alpha/2권/')}`, A)).json();
  assert.deepEqual([tree.path, tree.files, tree.folders.map((f: any) => f.name)], ['Alpha/2권', 2, ['깊은']]);
  // 없는 폴더는 비어 있을 뿐
  assert.deepEqual((await call('GET', '/api/docs/tree?space=mine&path=nope', A)).json(), { path: 'nope', folders: [], files: 0, size: 0 });

  // 공유공간: 공유 행만, 누가 올렸든
  tree = (await call('GET', '/api/docs/tree?space=shared', A)).json();
  assert.deepEqual(tree.folders.map((f: any) => [f.name, f.files]), [['Alpha', 1], ['Beta', 1]]);
  assert.deepEqual((await call('GET', '/api/docs/tree?space=shared', B)).json(), tree);

  // 남의 개인 폴더는 어느 공간에서도 이름조차 안 나온다
  for (const space of ['mine', 'shared']) {
    const body = JSON.stringify((await call('GET', `/api/docs/tree?space=${space}`, A)).json());
    assert.doesNotMatch(body, /B비밀|안쪽/);
    const inside = (await call('GET', `/api/docs/tree?space=${space}&path=${encodeURIComponent('B비밀')}`, A)).json();
    assert.deepEqual([inside.files, inside.folders], [0, []]);
  }
  // 본인에게는 보인다
  tree = (await call('GET', '/api/docs/tree?space=mine', B)).json();
  assert.deepEqual(tree.folders.map((f: any) => [f.name, f.files, f.size]), [['B비밀', 1, 999]]);

  assert.equal((await call('GET', '/api/docs/tree?space=all', A)).statusCode, 400);
  assert.equal((await call('GET', `/api/docs/tree?path=${encodeURIComponent('../x')}`, A)).statusCode, 400);
});

test('folder list: exactly that folder, natural name order, opaque name cursor, 60 a page', async t => {
  const { call, insertRow, db } = await fixture(t);
  for (let i = 130; i >= 1; i--) insertRow({ title: `item ${i}`, folder: '큰 폴더' });
  insertRow({ title: 'item 0 deeper', folder: '큰 폴더/아래' });
  insertRow({ title: 'top file', folder: '' });
  insertRow({ title: 'other private', folder: '큰 폴더', createdBy: B });
  insertRow({ title: 'item shared', folder: '큰 폴더', visibility: 'both' });

  const url = (cursor?: string) => `/api/docs?space=mine&folder=${encodeURIComponent('큰 폴더')}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  const p1 = (await call('GET', url(), A)).json();
  assert.equal(p1.items.length, 60);
  assert.ok(p1.nextCursor);
  assert.doesNotMatch(p1.nextCursor, /item/); // 불투명
  const p2 = (await call('GET', url(p1.nextCursor), A)).json();
  assert.equal(p2.items.length, 60);
  const p3 = (await call('GET', url(p2.nextCursor), A)).json();
  assert.equal(p3.items.length, 10);
  assert.equal(p3.nextCursor, null);
  const titles = [...p1.items, ...p2.items, ...p3.items].map((d: any) => d.title);
  assert.deepEqual(titles, Array.from({ length: 130 }, (_, i) => `item ${i + 1}`));
  assert.ok([...p1.items, ...p2.items, ...p3.items].every((d: any) => d.folder === '큰 폴더' && d.inTree === false));

  // 맨 위(folder=)는 맨 위 파일만
  assert.deepEqual((await call('GET', '/api/docs?space=mine&folder=', A)).json().items.map((d: any) => d.title), ['top file']);
  // 공유공간 + 폴더
  assert.deepEqual((await call('GET', `/api/docs?space=shared&folder=${encodeURIComponent('큰 폴더')}`, B)).json().items.map((d: any) => d.title), ['item shared']);
  // 다른 사람의 개인 파일은 같은 폴더 이름이어도 안 섞인다
  assert.deepEqual((await call('GET', `/api/docs?space=mine&folder=${encodeURIComponent('큰 폴더')}`, B)).json().items.map((d: any) => d.title), ['other private']);

  // 커서 자리의 행이 지워져도 이름 자리로 이어 간다
  db.prepare('DELETE FROM docs WHERE id = ?').run(p1.items[59].id);
  assert.deepEqual((await call('GET', url(p1.nextCursor), A)).json().items.map((d: any) => d.title), p2.items.map((d: any) => d.title));
  assert.equal((await call('GET', url('bad cursor!'), A)).statusCode, 400);
  assert.equal((await call('GET', url('2026-01-01|5'), A)).statusCode, 400);
  assert.equal((await call('GET', `/api/docs?folder=${encodeURIComponent('a/../b')}`, A)).statusCode, 400);
  // folder를 안 주면 지금처럼 날짜 커서
  const dated = (await call('GET', '/api/docs?space=mine', A)).json();
  assert.match(dated.nextCursor, /^\d{4}-\d{2}-\d{2}\|\d+$/);
});

test('search results carry the folder', async t => {
  const { call, upload } = await fixture(t);
  await upload(A, { folder: '가짜/폴더', title: 'needle doc' }, { name: 'n.txt', data: Buffer.from('needle body') });
  const items = (await call('GET', '/api/docs?q=needle', A)).json().items;
  assert.deepEqual(items.map((d: any) => [d.folder, d.inTree]), [['가짜/폴더', true]]);
});

test('serving: only safe types inline; svg, xml, kind=file html, exe, zip, unknown are always attachment octet-stream', async t => {
  const { call, upload, insertRow, putTreeFile } = await fixture(t);
  const cases: { name: string; inline: boolean; type: string }[] = [
    { name: 'a.svg', inline: false, type: 'application/octet-stream' },
    { name: 'a.xml', inline: false, type: 'application/octet-stream' },
    { name: 'a.js', inline: false, type: 'application/octet-stream' },
    { name: 'a.exe', inline: false, type: 'application/octet-stream' },
    { name: 'a.zip', inline: false, type: 'application/octet-stream' },
    { name: 'a.qqq', inline: false, type: 'application/octet-stream' },
    { name: 'noext', inline: false, type: 'application/octet-stream' },
    { name: 'a.mkv', inline: false, type: 'application/octet-stream' },
    { name: 'a.txt', inline: true, type: 'text/plain; charset=utf-8' },
    { name: 'a.md', inline: true, type: 'text/plain; charset=utf-8' },
    { name: 'a.csv', inline: true, type: 'text/plain; charset=utf-8' },
    { name: 'a.json', inline: true, type: 'text/plain; charset=utf-8' },
    { name: 'a.gif', inline: true, type: 'image/gif' },
    { name: 'a.mp4', inline: true, type: 'video/mp4' },
    { name: 'a.mov', inline: true, type: 'video/quicktime' },
    { name: 'a.mp3', inline: true, type: 'audio/mpeg' },
    { name: 'a.pdf', inline: true, type: 'application/pdf' },
  ];
  for (const c of cases) {
    const doc = await upload(A, {}, { name: c.name, data: Buffer.from(`<svg onload="alert(1)"></svg> ${c.name}`) });
    const res = await call('GET', `/api/docs/${doc.id}/file`, A);
    assert.equal(res.statusCode, 200, c.name);
    assert.equal(res.headers['content-type'], c.type, c.name);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', c.name);
    assert.match(String(res.headers['content-disposition']), c.inline ? /^inline; / : /^attachment; /, c.name);
    // download=1은 늘 attachment
    assert.match(String((await call('GET', `/api/docs/${doc.id}/file?download=1`, A)).headers['content-disposition']), /^attachment; /, c.name);
  }

  // 색인 스크립트가 넣은 kind='file' html(앱 업로드는 막지만 DB엔 있을 수 있다) — mime이 text/html이어도 내려받기
  putTreeFile('백업/page.html', '<script>alert(document.cookie)</script>');
  const id = insertRow({ title: 'page', relPath: '백업/page.html', folder: '백업', mime: 'text/html; charset=utf-8', origName: 'page.html' });
  let res = await call('GET', `/api/docs/${id}/file`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/octet-stream');
  assert.match(String(res.headers['content-disposition']), /^attachment; filename="page\.html"/);
  assert.equal(res.headers['content-security-policy'], undefined);
  assert.doesNotMatch(res.body, /pfDocsScroll/);
  // mime이 image/svg+xml로 들어가 있어도
  putTreeFile('백업/pic.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const svg = insertRow({ title: 'pic', relPath: '백업/pic.svg', folder: '백업', mime: 'image/svg+xml', origName: 'pic.svg' });
  res = await call('GET', `/api/docs/${svg}/file`, A);
  assert.equal(res.headers['content-type'], 'application/octet-stream');
  assert.match(String(res.headers['content-disposition']), /^attachment; /);
});

test('relPath cannot escape the tree (text or symlink): 404, and delete never touches the outside file', async t => {
  const { call, insertRow, base, filesDir } = await fixture(t);
  const outside = path.join(base, 'outside.txt');
  fs.writeFileSync(outside, 'secret outside');
  const escaping = insertRow({ title: 'esc', relPath: '../outside.txt', folder: '' });
  assert.equal((await call('GET', `/api/docs/${escaping}/file`, A)).statusCode, 404);
  const abs = insertRow({ title: 'abs', relPath: outside, folder: '' });
  assert.equal((await call('GET', `/api/docs/${abs}/file`, A)).statusCode, 404);
  fs.mkdirSync(path.join(filesDir, 'links'), { recursive: true });
  fs.symlinkSync(outside, path.join(filesDir, 'links', 'link.txt'));
  const linked = insertRow({ title: 'link', relPath: 'links/link.txt', folder: 'links' });
  assert.equal((await call('GET', `/api/docs/${linked}/file`, A)).statusCode, 404);
  fs.symlinkSync(base, path.join(filesDir, 'dirlink'));
  const viaDir = insertRow({ title: 'viadir', relPath: 'dirlink/outside.txt', folder: 'dirlink' });
  assert.equal((await call('GET', `/api/docs/${viaDir}/file`, A)).statusCode, 404);
  for (const id of [escaping, abs, linked, viaDir]) {
    assert.equal((await call('DELETE', `/api/docs/${id}`, A)).statusCode, 200);
  }
  assert.equal(fs.readFileSync(outside, 'utf8'), 'secret outside');
});

test('old rows (relPath NULL) are still served from the old store, even when placed in a folder', async t => {
  const { call, insertRow, dir } = await fixture(t);
  fs.writeFileSync(path.join(dir, 'old-uuid.pdf'), FAKE_PDF);
  const id = insertRow({ title: 'Old Doc', filename: 'old-uuid.pdf', mime: 'application/pdf', origName: 'old.pdf', folder: '옛 폴더' });
  const res = await call('GET', `/api/docs/${id}/file`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/pdf');
  assert.equal(res.rawPayload.equals(FAKE_PDF), true);
  const item = (await call('GET', `/api/docs?space=mine&folder=${encodeURIComponent('옛 폴더')}`, A)).json().items[0];
  assert.deepEqual([item.id, item.folder, item.inTree], [id, '옛 폴더', false]);
  assert.deepEqual((await call('GET', '/api/docs/tree', A)).json().folders.map((f: any) => f.name), ['옛 폴더']);
  // 옛 저장소의 filename도 루트를 못 벗어난다
  const bad = insertRow({ title: 'bad', filename: '../files/x' });
  assert.equal((await call('GET', `/api/docs/${bad}/file`, A)).statusCode, 404);
});

test('PUT on a tree row writes into the same folder (overwrite when the name is the same) and removes the old file', async t => {
  const { send, upload, fileOf, filesDir, storedFiles } = await fixture(t);
  const doc = await upload(A, { folder: '교체' }, { name: 'v1.txt', data: Buffer.from('version one') });
  let res = await send('PUT', `/api/docs/${doc.id}/file`, A, {}, { name: 'v2.txt', data: Buffer.from('version two') });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().doc.folder, '교체');
  assert.equal(fileOf(doc.id), path.join(filesDir, '교체/v2.txt'));
  assert.deepEqual(storedFiles(), ['files/교체/v2.txt']);
  // 같은 이름이면 그 자리에 덮어쓴다(' (2)'로 번갈아 바뀌지 않게)
  res = await send('PUT', `/api/docs/${doc.id}/file`, A, {}, { name: 'v2.txt', data: Buffer.from('version three') });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(storedFiles(), ['files/교체/v2.txt']);
  assert.equal(fs.readFileSync(path.join(filesDir, '교체/v2.txt'), 'utf8'), 'version three');
  // 다른 행이 쓰는 이름이면 ' (2)'
  await upload(A, { folder: '교체' }, { name: 'taken.txt', data: Buffer.from('other row') });
  res = await send('PUT', `/api/docs/${doc.id}/file`, A, {}, { name: 'taken.txt', data: Buffer.from('version four') });
  assert.equal(fileOf(doc.id), path.join(filesDir, '교체/taken (2).txt'));
  assert.deepEqual(storedFiles().sort(), ['files/교체/taken (2).txt', 'files/교체/taken.txt']);
  assert.equal(fs.readFileSync(path.join(filesDir, '교체/taken.txt'), 'utf8'), 'other row');
});

test('zip previews show the listing kept in searchText', async t => {
  const { call, upload } = await fixture(t);
  await upload(A, { searchText: 'inner/a.txt\ninner/b.png' }, { name: 'bundle.zip', data: Buffer.from('PKfake zip') });
  const item = (await call('GET', '/api/docs?space=mine', A)).json().items[0];
  assert.equal(item.preview, 'inner/a.txt\ninner/b.png');
});

test('folders that only indexing can create (deeper than 12, long names, ":") are still navigable', async t => {
  const { call, insertRow } = await fixture(t);
  const deep = Array.from({ length: 15 }, (_, i) => `깊이${i}`).join('/');
  const long = `${'긴'.repeat(120)}/안쪽: 콜론`;
  insertRow({ title: 'deep file', folder: deep });
  insertRow({ title: 'long file', folder: long });
  const tree = (await call('GET', `/api/docs/tree?path=${encodeURIComponent(deep.split('/').slice(0, 14).join('/'))}`, A));
  assert.equal(tree.statusCode, 200, tree.body);
  assert.deepEqual(tree.json().folders.map((f: any) => f.path), [deep]);
  assert.deepEqual((await call('GET', `/api/docs?folder=${encodeURIComponent(deep)}`, A)).json().items.map((d: any) => d.title), ['deep file']);
  const longTree = (await call('GET', `/api/docs/tree?path=${encodeURIComponent('긴'.repeat(120))}`, A)).json();
  assert.deepEqual(longTree.folders.map((f: any) => f.name), ['안쪽: 콜론']);
  assert.deepEqual((await call('GET', `/api/docs?folder=${encodeURIComponent(long)}`, A)).json().items.map((d: any) => d.title), ['long file']);
  // 업로드로는 이런 폴더를 새로 만들 수 없다
  assert.throws(() => cleanFolderPath(deep));
  assert.throws(() => cleanFolderPath(long));
});
