import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import Database from 'better-sqlite3';
import { HOUSE_TOUR_SCHEMA, registerHouseTourApi } from '../server/house-tour.js';

function makeEnv() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO users (id, name) VALUES (1, '한승하'), (3, '황하람'), (9, '손님');
    ${HOUSE_TOUR_SCHEMA}
  `);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'house-tour-test-'));
  fs.mkdirSync(path.join(dir, 'snaps'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'properties.json'),
    JSON.stringify({
      updatedAt: '2027-01-02T18:00:00+08:00',
      tourDate: '2027-01-02',
      properties: [{ id: 'prop-1', shortName: '테스트 1호' }],
    }),
  );
  fs.writeFileSync(path.join(dir, 'snaps', 'sample.webp'), Buffer.from('RIFF....WEBP'));

  const app = Fastify();
  registerHouseTourApi(app, {
    db,
    dir,
    authenticate: (req, _reply, done) => {
      const uid = Number(req.headers['x-test-uid'] ?? 1);
      (req as any).user = { userId: uid };
      done();
    },
  });
  return { app, db, dir };
}

test('house-tour: admin-only gate blocks non-admin with 404', async () => {
  const { app, db, dir } = makeEnv();
  try {
    const r = await app.inject({ method: 'GET', url: '/api/house-tour/data', headers: { 'x-test-uid': '9' } });
    assert.equal(r.statusCode, 404);
    const r2 = await app.inject({ method: 'GET', url: '/api/house-tour/snaps/sample.webp', headers: { 'x-test-uid': '9' } });
    assert.equal(r2.statusCode, 404);
  } finally {
    await app.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('house-tour: loads properties, serves snaps, persists shared comments and scores', async () => {
  const { app, db, dir } = makeEnv();
  try {
    const rData = await app.inject({ method: 'GET', url: '/api/house-tour/data', headers: { 'x-test-uid': '1' } });
    assert.equal(rData.statusCode, 200);
    const body = rData.json();
    assert.equal(body.available, true);
    assert.equal(body.properties.length, 1);

    const rSnap = await app.inject({ method: 'GET', url: '/api/house-tour/snaps/sample.webp', headers: { 'x-test-uid': '3' } });
    assert.equal(rSnap.statusCode, 200);
    assert.equal(rSnap.headers['content-type'], 'image/webp');

    const rBadSnap = await app.inject({ method: 'GET', url: '/api/house-tour/snaps/..%2Fproperties.json', headers: { 'x-test-uid': '1' } });
    assert.equal(rBadSnap.statusCode, 404);

    const rAdd = await app.inject({
      method: 'POST',
      url: '/api/house-tour/properties/prop-1/comments',
      headers: { 'x-test-uid': '3' },
      payload: { text: '채광 좋네요', roomLabel: '거실' },
    });
    assert.equal(rAdd.statusCode, 200);
    const createdId = rAdd.json().comment.id;

    const rScore = await app.inject({
      method: 'PUT',
      url: '/api/house-tour/properties/prop-1/score',
      headers: { 'x-test-uid': '1' },
      payload: { score: 5, verdict: '1순위' },
    });
    assert.equal(rScore.statusCode, 200);
    assert.equal(rScore.json().scores[0].score, 5);

    const rDel = await app.inject({
      method: 'DELETE',
      url: `/api/house-tour/comments/${createdId}`,
      headers: { 'x-test-uid': '1' },
    });
    assert.equal(rDel.statusCode, 200);
  } finally {
    await app.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
