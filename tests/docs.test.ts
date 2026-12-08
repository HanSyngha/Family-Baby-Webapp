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
import { DOC_HTML_CSP, DOC_MAX_BYTES, DOCS_SCHEMA, makeSnippet, registerDocsApi } from '../server/docs.js';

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

async function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-test-'));
  const db = new Database(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec("INSERT INTO users (id, name) VALUES (1, '홍길동'), (3, '김영희'), (5, '박친척')");
  db.exec(DOCS_SCHEMA);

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
  registerDocsApi(app, { db, dir, authenticate: fakeAuth });
  await app.ready();

  t.after(async () => {
    await app.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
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

  const storedFiles = () => fs.readdirSync(dir).filter(f => !f.startsWith('.'));
  const fileOf = (id: number) => (db.prepare('SELECT filename FROM docs WHERE id = ?').get(id) as { filename: string } | undefined)?.filename;

  return { dir, db, app, call, send, upload, storedFiles, fileOf };
}

test('non-admin accounts get 404 on every docs route, anonymous gets 401', async t => {
  const { call, send, upload } = await fixture(t);
  const doc = await upload(A, { title: 'x', visibility: 'both' }, { name: 'a.pdf', data: FAKE_PDF });
  const gets = ['/api/docs', '/api/docs?space=shared', '/api/docs/categories?space=shared', `/api/docs/${doc.id}/file`];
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
  const { upload, storedFiles } = await fixture(t);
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
  assert.deepEqual(storedFiles().map(f => path.extname(f)), ['.pdf']);
  assert.match(storedFiles()[0], /^[0-9a-f-]{36}\.pdf$/);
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

test('formats outside the allow list are 400; html only as kind=html', async t => {
  const { send, storedFiles, dir } = await fixture(t);
  for (const name of ['x.exe', 'x.zip', 'x.svg', 'x.js', 'x.doc', 'noext']) {
    const r = await send('POST', '/api/docs', A, {}, { name, data: Buffer.from(`fake ${name}`) });
    assert.equal(r.statusCode, 400, name);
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
  // 거절된 업로드는 파일을 남기지 않는다(임시 파일 포함)
  assert.equal(storedFiles().length, 11);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.startsWith('.')), []);
});

test('files over 50MB are rejected with 413 and leave nothing behind', async t => {
  const { send, dir } = await fixture(t);
  const big = Buffer.alloc(DOC_MAX_BYTES + 1, 0x41);
  const res = await send('POST', '/api/docs', A, {}, { name: 'big.pdf', data: big });
  assert.equal(res.statusCode, 413, res.body);
  assert.deepEqual(fs.readdirSync(dir), []);
  // 딱 50MB는 된다
  const ok = await send('POST', '/api/docs', A, {}, { name: 'max.pdf', data: big.subarray(0, DOC_MAX_BYTES) });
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
  const { call, send, upload, fileOf, dir } = await fixture(t);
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
  assert.equal(fs.existsSync(path.join(dir, oldFile)), false);
  assert.ok(fs.existsSync(path.join(dir, fileOf(rep.id)!)));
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
  const { call, upload, fileOf, dir } = await fixture(t);
  const doc = await upload(A, { visibility: 'both' }, { name: 'a.pdf', data: FAKE_PDF });
  const file = fileOf(doc.id)!;
  assert.ok(fs.existsSync(path.join(dir, file)));
  const res = await call('DELETE', `/api/docs/${doc.id}`, A);
  assert.equal(res.statusCode, 200);
  assert.equal(fs.existsSync(path.join(dir, file)), false);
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
