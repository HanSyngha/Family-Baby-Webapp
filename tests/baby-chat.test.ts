import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import jwt from 'jsonwebtoken';

// db.ts는 실행한 폴더의 data/를 연다 → 빈 임시 폴더로 옮긴 뒤에 불러온다.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baby-chat-test-'));
const repo = process.cwd();
process.chdir(dir);
process.env.JWT_SECRET = 'test-secret';
const { default: db } = await import('../server/db.js');
const { registerBabyRoutes } = await import('../server/routes/baby.js');

const app = Fastify();
await app.register(cookie);
registerBabyRoutes(app);
db.prepare("INSERT INTO users (id, provider, providerId, name, role) VALUES (1, 'test', '1', '테스트', 'master')").run();

// 가짜 LLM: 받은 메시지를 적어 두고 reply가 있으면 답하고, 없으면 500
let reply: string | null = null;
let received: { role: string; content: string }[] = [];
const llm = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  received = JSON.parse(body).messages;
  if (reply === null) { res.writeHead(500).end('down'); return; }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: reply } }] }));
});
await new Promise<void>(resolve => llm.listen(0, '127.0.0.1', resolve));

test.after(async () => {
  await app.close();
  llm.closeAllConnections();
  llm.close();
  db.close();
  process.chdir(repo);
  // 윈도우는 열려 있는 DB 파일을 못 지운다(EBUSY). 임시 폴더라 남아도 된다.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

function babyWithHistory(count: number): number {
  const babyId = Number(db.prepare("INSERT INTO babies (name, birthDate) VALUES ('아기', '2020-01-01')").run().lastInsertRowid);
  const add = db.prepare('INSERT INTO baby_chat_messages (babyId, role, content) VALUES (?, ?, ?)');
  for (let i = 0; i < count; i++) add.run(babyId, i % 2 === 0 ? 'user' : 'assistant', `옛 기록 ${i}`);
  return babyId;
}
const contents = (babyId: number) =>
  (db.prepare('SELECT content FROM baby_chat_messages WHERE babyId = ? ORDER BY id').all(babyId) as { content: string }[]).map(r => r.content);
const oldOnes = (count: number) => Array.from({ length: count }, (_, i) => `옛 기록 ${i}`);
async function ask(babyId: number, content: string) {
  const token = jwt.sign({ userId: 1, role: 'master' }, 'test-secret', { audience: 'peanut-family' });
  const res = await app.inject({
    method: 'POST', url: `/api/baby/${babyId}/chat`, headers: { authorization: `Bearer ${token}` }, payload: { content },
  });
  assert.equal(res.statusCode, 200);
  return res.json().assistantMessage.content as string;
}

test('LLM 설정이 없어 답이 없어도 옛 상담 기록을 지우지 않는다', async () => {
  const babyId = babyWithHistory(10);
  const answer = await ask(babyId, '새 질문');
  assert.match(answer, /^죄송해요, 지금은 답변을 드리기 어려워요/);
  assert.deepEqual(contents(babyId), [...oldOnes(10), '새 질문', answer]);
});

test('LLM이 오류를 내도 지우지 않고, 살아나면 최근 기록만 보낸다', async () => {
  const { port } = llm.address() as AddressInfo;
  db.prepare("INSERT INTO llm_configs (name, endpoint, apiKey, model, isActive) VALUES ('가짜', ?, 'k', 'm', 1)").run(`http://127.0.0.1:${port}/v1`);
  const babyId = babyWithHistory(60);

  const sorry = await ask(babyId, '첫 질문');
  assert.match(sorry, /^죄송해요/);
  assert.deepEqual(contents(babyId), [...oldOnes(60), '첫 질문', sorry]);

  reply = '괜찮아요';
  assert.equal(await ask(babyId, '둘째 질문'), '괜찮아요');
  const all = [...oldOnes(60), '첫 질문', sorry, '둘째 질문'];
  assert.deepEqual(contents(babyId), [...all, '괜찮아요']);
  assert.equal(received[0].role, 'system');
  assert.deepEqual(received.slice(1).map(m => m.content), all.slice(-41));
  assert.equal(received[1].role, 'user');
});
