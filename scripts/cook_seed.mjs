// 집밥 월드컵 후보를 한꺼번에 넣는다. 다시 돌려도 안전하다(이미 있는 것은 건너뜀).
// 목록은 파일이나 환경변수로 준다 — {"addedBy": 사용자 id, "mediaIds": [ … ]}. 이 스크립트에 실제 id를 적지 않는다(공개 저장소).
//   docker exec -i -w /app -e COOK_SEED='{"addedBy":0,"mediaIds":[]}' <컨테이너> node --input-type=module - < scripts/cook_seed.mjs
//   docker exec -i -w /app -e COOK_SEED_FILE=/app/data/cook-seed.json <컨테이너> node --input-type=module - < scripts/cook_seed.mjs
// 서버가 새 버전으로 한 번 떠서 cook_items 테이블이 있어야 한다. 규칙은 POST /api/cooking/items와 같다:
// addedBy가 볼 수 있는 사진만, 같은 원본(해시)이 이미 후보면 건너뜀. 뺐던 후보(removedAt)는 일부러 뺀 것이라 되살리지 않는다.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const raw = process.env.COOK_SEED ?? (process.env.COOK_SEED_FILE && fs.readFileSync(process.env.COOK_SEED_FILE, 'utf8'));
if (!raw) {
  console.error('COOK_SEED(JSON) 또는 COOK_SEED_FILE(경로)이 필요합니다.');
  process.exit(1);
}
const { addedBy, mediaIds } = JSON.parse(raw);
if (!Number.isInteger(addedBy) || !Array.isArray(mediaIds) || !mediaIds.every(Number.isInteger)) {
  console.error('모양이 다릅니다: {"addedBy": 숫자, "mediaIds": [숫자, …]}');
  process.exit(1);
}

const db = new Database(path.join(process.env.DATA_DIR || 'data', 'peanut-family.db'), { fileMustExist: true });
db.pragma('busy_timeout = 10000');
db.pragma('foreign_keys = ON');

const media = db.prepare('SELECT type, hash, visibility, ownerId FROM media WHERE id = ?');
const known = db.prepare(`
  SELECT 1 FROM cook_items c JOIN media m ON m.id = c.mediaId
  WHERE c.mediaId = @id OR (c.removedAt IS NULL AND m.hash = @hash)`);
const insert = db.prepare('INSERT INTO cook_items (mediaId, addedBy) VALUES (?, ?)');

const count = { added: 0, already: 0, notFound: 0, notImage: 0 };
db.transaction(() => {
  for (const id of new Set(mediaIds)) {
    const m = media.get(id);
    if (!m || (m.visibility === 'private' && m.ownerId !== addedBy)) count.notFound++;
    else if (m.type !== 'image') count.notImage++;
    else if (known.get({ id, hash: m.hash })) count.already++;
    else { insert.run(id, addedBy); count.added++; }
  }
})();
const live = db.prepare('SELECT COUNT(*) AS n FROM cook_items c JOIN media m ON m.id = c.mediaId WHERE c.removedAt IS NULL').get().n;
console.log(JSON.stringify({ ...count, live }));
