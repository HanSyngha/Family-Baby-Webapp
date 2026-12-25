import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import {
  buildGeoIndexFromTsv,
  resolveAutoName,
  resolveAutoNameWithIndex,
  searchPlaces,
  searchPlacesWithIndex,
} from '../server/geo-places.js';
import {
  extractCoordsFromFfprobeJson,
  extractImageGps,
  extractVideoGps,
  isValidExifCoords,
  parseIso6709Location,
} from '../server/place-extract.js';
import {
  deleteManualMediaPlace,
  getOrResolveMediaPlace,
  saveMediaPlace,
  type MediaRowForPlace,
} from '../server/places-service.js';

const execFileAsync = promisify(execFile);

function createFixture(t: TestContext) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE media (
      id INTEGER PRIMARY KEY,
      uploaderId INTEGER NOT NULL REFERENCES users(id),
      filename TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'image',
      source TEXT DEFAULT 'local',
      visibility TEXT DEFAULT 'shared',
      ownerId INTEGER,
      takenAt TEXT,
      createdAt TEXT NOT NULL,
      width INTEGER,
      height INTEGER
    );
    CREATE TABLE media_places (
      mediaId INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      lat REAL,
      lng REAL,
      label TEXT,
      source TEXT NOT NULL CHECK (source IN ('exif', 'borrowed', 'manual')),
      updatedBy INTEGER REFERENCES users(id),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE TABLE media_place_scan (
      mediaId INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      scannedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      found INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO users (id, name) VALUES (1, 'UserA'), (3, 'UserB');
  `);
  t.after(() => db.close());

  const insertMedia = (row: Partial<MediaRowForPlace> & { id: number; createdAt: string }) => {
    db.prepare(
      `INSERT INTO media (id, uploaderId, filename, type, source, visibility, ownerId, takenAt, createdAt, width, height)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      row.uploaderId ?? 1,
      row.filename ?? `f${row.id}.jpg`,
      row.type ?? 'image',
      row.source ?? 'local',
      row.visibility ?? 'shared',
      row.ownerId ?? null,
      row.takenAt ?? null,
      row.createdAt,
      row.width ?? 4000,
      row.height ?? 3000,
    );
  };

  const getMedia = (id: number) =>
    db
      .prepare(
        'SELECT id, uploaderId, filename, type, source, visibility, ownerId, takenAt, createdAt, width, height FROM media WHERE id = ?',
      )
      .get(id) as MediaRowForPlace;

  return { db, insertMedia, getMedia };
}

test('offline geo naming formats SG/KR/JP and >30km country-only fallback', () => {
  assert.equal(resolveAutoName(1.3119, 103.7933), 'Holland Village, 싱가포르');
  assert.equal(resolveAutoName(37.4386, 127.1378), '성남, 경기도');
  assert.equal(resolveAutoName(37.566, 126.9784), '서울, 한국');
  // 동일 좌표 타이브레이크(인구 큰 지명 우선)
  assert.equal(resolveAutoName(1.3333, 103.8667), 'Kallang, 싱가포르');
  // 30km 초과 해상 좌표 → 국가명만 반환
  assert.equal(resolveAutoName(32.5, 126.5), '한국');
});

test('offline geo prefix search matches name and name_ko sorted by population', () => {
  const holland = searchPlaces('Holland', 10);
  assert.ok(holland.length > 0 && holland.length <= 10);
  assert.ok(holland.some(p => p.autoName === 'Holland Village, 싱가포르'));
  for (let i = 1; i < holland.length; i++) {
    assert.ok(holland[i - 1].population >= holland[i].population);
  }

  const seongnam = searchPlaces('성남', 10);
  assert.equal(seongnam[0]?.autoName, '성남, 경기도');

  const seoul = searchPlaces('서울', 10);
  assert.equal(seoul[0]?.autoName, '서울, 한국');

  // 커스텀 TSV 단위 확인 (알 수 없는 국가코드는 코드 그대로 사용)
  const mini = buildGeoIndexFromTsv(
    '# header\n42.5078\t1.5211\tAndorra la Vella\t\tAD\tAndorra\t20430\n',
  );
  assert.equal(resolveAutoNameWithIndex(mini, 42.5078, 1.5211), 'Andorra la Vella, AD');
  assert.equal(resolveAutoNameWithIndex(mini, 43.0, 1.5211), 'AD');
  assert.equal(searchPlacesWithIndex(mini, 'andorra', 5)[0]?.autoName, 'Andorra la Vella, AD');
});

test('ISO 6709 and ffprobe location tag parsing', () => {
  assert.deepEqual(parseIso6709Location('+01.3119+103.7933+015.230/'), { lat: 1.3119, lng: 103.7933 });
  assert.deepEqual(parseIso6709Location('+37.4386+127.1378/'), { lat: 37.4386, lng: 127.1378 });
  assert.deepEqual(parseIso6709Location('-33.8688+151.2093CRSWGS_84/'), { lat: -33.8688, lng: 151.2093 });
  assert.equal(parseIso6709Location('+00.0000+000.0000/'), null); // Null Island 제외
  assert.equal(isValidExifCoords(0, 0), false);
  assert.equal(isValidExifCoords(95, 10), false);

  assert.deepEqual(
    extractCoordsFromFfprobeJson({
      format: { tags: { 'com.apple.quicktime.location.ISO6709': '+35.6762+139.6503+040.0/' } },
    }),
    { lat: 35.6762, lng: 139.6503 },
  );
  assert.deepEqual(
    extractCoordsFromFfprobeJson({
      format: { tags: { 'com.apple.quicktime.location.accuracy.horizontal': '12.5' } },
      streams: [{ tags: { 'location-eng': '+01.2811+103.8597/' } }],
    }),
    { lat: 1.2811, lng: 103.8597 },
  );
});

test('on-demand EXIF scan records media_place_scan and avoids re-scanning', async t => {
  const { db, insertMedia, getMedia } = createFixture(t);
  insertMedia({ id: 1, createdAt: '2026-12-06 14:50:00', takenAt: '2026-12-06 14:50:00' });
  insertMedia({ id: 2, createdAt: '2026-12-06 15:00:00', takenAt: '2026-12-06 15:00:00' });

  let calls: string[] = [];
  const deps = {
    resolveDataDir: () => '/fake',
    extractGps: async (filePath: string) => {
      calls.push(filePath);
      if (filePath.endsWith('f1.jpg')) return { lat: 1.3119, lng: 103.7933 };
      return null;
    },
    nowKst: () => '2026-12-06 16:00:00',
  };

  const first = await getOrResolveMediaPlace(db, getMedia(1), 1, deps);
  assert.equal('none' in first, false);
  if (!('none' in first)) {
    assert.equal(first.source, 'exif');
    assert.equal(first.autoName, 'Holland Village, 싱가포르');
  }
  assert.equal(calls.length, 1);

  // 두 번째 조회는 디스크 재스캔 없이 DB에서 즉시 반환
  await getOrResolveMediaPlace(db, getMedia(1), 1, deps);
  assert.equal(calls.length, 1);

  // EXIF 없는 사진도 1회만 스캔 후 scan 테이블에 found=0 기록
  const none1 = await getOrResolveMediaPlace(db, getMedia(2), 1, deps);
  assert.equal('none' in none1 && none1.none, true);
  assert.equal(calls.length, 2);
  await getOrResolveMediaPlace(db, getMedia(2), 1, deps);
  assert.equal(calls.length, 2);
});

test('borrowed location copies GPS from same-uploader sibling with matching takenAt and swapped dimensions', async t => {
  const { db, insertMedia, getMedia } = createFixture(t);
  // 공유본(웹 업로드로 EXIF 없음, 3000x4000)
  insertMedia({
    id: 10,
    uploaderId: 1,
    visibility: 'shared',
    takenAt: '2026-12-06 14:50:12',
    createdAt: '2026-12-06 14:50:12',
    width: 3000,
    height: 4000,
  });
  // 개인공간 백업본(EXIF 있음, 4000x3000 — 회전 전 가로·세로 뒤바뀜)
  insertMedia({
    id: 11,
    uploaderId: 1,
    visibility: 'private',
    ownerId: 1,
    takenAt: '2026-12-06 14:50:12',
    createdAt: '2026-12-06 14:50:12',
    width: 4000,
    height: 3000,
  });
  // 다른 업로더의 동일 시각 사진(빌려오면 안 됨)
  insertMedia({
    id: 12,
    uploaderId: 3,
    visibility: 'private',
    ownerId: 3,
    takenAt: '2026-12-06 14:50:12',
    createdAt: '2026-12-06 14:50:12',
    width: 3000,
    height: 4000,
  });

  const deps = {
    resolveDataDir: () => '/fake',
    extractGps: async (filePath: string) => {
      if (filePath.endsWith('f11.jpg')) return { lat: 37.4386, lng: 127.1378 };
      if (filePath.endsWith('f12.jpg')) return { lat: 35.6762, lng: 139.6503 };
      return null;
    },
    nowKst: () => '2026-12-06 16:00:00',
  };

  const res = await getOrResolveMediaPlace(db, getMedia(10), 3, deps);
  assert.equal('none' in res, false);
  if (!('none' in res)) {
    assert.equal(res.source, 'borrowed');
    assert.equal(res.autoName, '성남, 경기도');
  }
});

test('suggestions group nearby ±3h photos, list top 8 manual labels, and isolate private photos', async t => {
  const { db, insertMedia, getMedia } = createFixture(t);
  insertMedia({ id: 20, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 14:50:00', createdAt: '2026-12-06 14:50:00' });
  // ±3시간 안의 공유 사진 2장(같은 장소 -> 묶음)
  insertMedia({ id: 21, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 14:10:00', createdAt: '2026-12-06 14:10:00' });
  insertMedia({ id: 22, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 13:40:00', createdAt: '2026-12-06 13:40:00' });
  // ±3시간 바깥(4시간 전 -> 제외)
  insertMedia({ id: 23, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 10:00:00', createdAt: '2026-12-06 10:00:00' });
  // 다른 사용자(3)의 개인 사진(사용자 1에게 노출 금지)
  insertMedia({ id: 24, uploaderId: 3, visibility: 'private', ownerId: 3, takenAt: '2026-12-06 14:45:00', createdAt: '2026-12-06 14:45:00' });

  db.prepare("INSERT INTO media_places VALUES (21, 1.3119, 103.7933, NULL, 'exif', NULL, '2026-12-06 14:10:00')").run();
  db.prepare("INSERT INTO media_places VALUES (22, 1.3119, 103.7933, NULL, 'exif', NULL, '2026-12-06 13:40:00')").run();
  db.prepare("INSERT INTO media_places VALUES (23, 37.4386, 127.1378, NULL, 'exif', NULL, '2026-12-06 10:00:00')").run();
  db.prepare("INSERT INTO media_places VALUES (24, 35.6762, 139.6503, '비공개장소', 'manual', 3, '2026-12-06 14:45:00')").run();
  db.prepare("INSERT INTO media_place_scan VALUES (20, '2026-12-06 15:00:00', 0)").run();

  // 최근 수동 라벨 10개 생성 -> 상위 8개만 반환 확인
  for (let i = 1; i <= 10; i++) {
    const mid = 100 + i;
    insertMedia({ id: mid, uploaderId: 1, visibility: 'shared', createdAt: '2026-11-01 12:00:00' });
    db.prepare(
      "INSERT INTO media_places VALUES (?, NULL, NULL, ?, 'manual', 1, ?)",
    ).run(mid, `장소${i}`, `2026-11-01 12:${String(i).padStart(2, '0')}:00`);
  }

  const res = await getOrResolveMediaPlace(db, getMedia(20), 1, { resolveDataDir: () => '/fake' });
  assert.equal('none' in res && res.none, true);
  if ('none' in res && res.none) {
    assert.equal(res.suggestions.nearby.length, 1);
    assert.equal(res.suggestions.nearby[0].displayName, 'Holland Village, 싱가포르');
    assert.equal(res.suggestions.nearby[0].time, '14:10');
    assert.equal(res.suggestions.nearby[0].count, 2);

    assert.equal(res.suggestions.recent.length, 8);
    assert.equal(res.suggestions.recent[0].label, '장소10');
    assert.ok(!res.suggestions.recent.some(r => r.label === '비공개장소'));
  }
});

test('PUT supports label-only, EXIF label overlay, applyToSameDay without overwrite, and DELETE removes manual only', t => {
  const { db, insertMedia, getMedia } = createFixture(t);
  insertMedia({ id: 30, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 12:00:00', createdAt: '2026-12-06 12:00:00' });
  insertMedia({ id: 31, uploaderId: 1, visibility: 'private', ownerId: 1, takenAt: '2026-12-06 12:10:00', createdAt: '2026-12-06 12:10:00' });
  insertMedia({ id: 32, uploaderId: 1, visibility: 'shared', takenAt: '2026-12-06 12:20:00', createdAt: '2026-12-06 12:20:00' });
  // 다른 업로더 공유 사진 (내 사진 아니므로 applyToSameDay 제외)
  insertMedia({ id: 33, uploaderId: 3, visibility: 'shared', takenAt: '2026-12-06 12:30:00', createdAt: '2026-12-06 12:30:00' });
  // 이미 EXIF 위치 있는 내 사진 (덮어쓰기 금지)
  db.prepare("INSERT INTO media_places VALUES (32, 37.4386, 127.1378, NULL, 'exif', NULL, '2026-12-06 12:20:00')").run();

  // 좌표 없이 label만 저장 + 같은 날 적용
  const save1 = saveMediaPlace(db, getMedia(30), 1, { label: '식물원', applyToSameDay: true });
  assert.equal(save1.ok, true);
  if (save1.ok) {
    assert.equal(save1.data.lat, null);
    assert.equal(save1.data.lng, null);
    assert.equal(save1.data.label, '식물원');
    assert.equal(save1.data.source, 'manual');
    assert.equal(save1.data.appliedCount, 1); // 31번만 적용 (32는 기존 위치 보존, 33은 다른 업로더)
  }

  const p31 = db.prepare('SELECT label, source FROM media_places WHERE mediaId = 31').get() as any;
  assert.deepEqual(p31, { label: '식물원', source: 'manual' });
  const p32 = db.prepare('SELECT lat, label, source FROM media_places WHERE mediaId = 32').get() as any;
  assert.equal(p32.source, 'exif');
  assert.equal(p32.label, null);
  const p33 = db.prepare('SELECT * FROM media_places WHERE mediaId = 33').get();
  assert.equal(p33, undefined);

  // EXIF 위치에는 지우지 않고 label만 덧붙일 수 있으며 source='exif'와 좌표를 유지한다.
  const overlay = saveMediaPlace(db, getMedia(32), 1, { label: '공원' });
  assert.equal(overlay.ok, true);
  if (overlay.ok) {
    assert.equal(overlay.data.source, 'exif');
    assert.equal(overlay.data.lat, 37.4386);
    assert.equal(overlay.data.label, '공원');
    assert.equal(overlay.data.autoName, '성남, 경기도');
  }

  // EXIF는 삭제 거부, manual은 삭제 성공
  const delExif = deleteManualMediaPlace(db, 32);
  assert.equal(delExif.ok, false);
  const delManual = deleteManualMediaPlace(db, 30);
  assert.equal(delManual.ok, true);
  if (delManual.ok) assert.equal(delManual.deleted, true);
  assert.equal(db.prepare('SELECT * FROM media_places WHERE mediaId = 30').get(), undefined);
});

test('extractImageGps reads real EXIF GPS via exifr', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-places-extract-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // EXIF GPS 태그가 들어있는 JPEG 생성 (Seongnam 공개 좌표 37°26'18.96"N, 127°8'16.08"E)
  const jpgPath = path.join(tmpDir, 'gps-sample.jpg');
  await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 200, g: 180, b: 150 } },
  })
    .jpeg()
    .withExif({
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '37/1 26/1 1896/100',
        GPSLongitudeRef: 'E',
        GPSLongitude: '127/1 8/1 1608/100',
      },
    })
    .toFile(jpgPath);

  const imgCoords = await extractImageGps(jpgPath);
  assert.ok(imgCoords, 'EXIF GPS should be extracted from JPEG');
  assert.ok(Math.abs(imgCoords.lat - 37.4386) < 0.001);
  assert.ok(Math.abs(imgCoords.lng - 127.1378) < 0.001);
  assert.equal(resolveAutoName(imgCoords.lat, imgCoords.lng), '성남, 경기도');

  // EXIF 없는 JPEG → null
  const plainJpg = path.join(tmpDir, 'plain.jpg');
  await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 100, g: 100, b: 100 } },
  })
    .jpeg()
    .toFile(plainJpg);
  assert.equal(await extractImageGps(plainJpg), null);
});

// 영상 쪽은 ffmpeg(시험 영상 만들기)·ffprobe(읽기)가 있어야 한다. 없는 PC(윈도우 등)에서는 실패 대신 건너뜀으로 보인다.
const ffmpegMissing = ['ffmpeg', 'ffprobe'].some(bin => spawnSync(bin, ['-version']).error)
  ? 'ffmpeg·ffprobe가 PATH에 없음'
  : false;

test('extractVideoGps reads real MP4 location tag via ffprobe', { skip: ffmpegMissing }, async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'media-places-extract-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // ISO 6709 location 태그가 들어있는 MP4 생성 (Holland Village 공개 좌표)
  const mp4Path = path.join(tmpDir, 'gps-sample.mp4');
  await execFileAsync('ffmpeg', [
    '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=black:s=32x32:d=0.2',
    '-metadata', 'location=+01.3119+103.7933/',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-y', mp4Path,
  ]);
  const vidCoords = await extractVideoGps(mp4Path);
  assert.ok(vidCoords, 'ISO 6709 location should be extracted from MP4');
  assert.ok(Math.abs(vidCoords.lat - 1.3119) < 0.0005);
  assert.ok(Math.abs(vidCoords.lng - 103.7933) < 0.0005);
  assert.equal(resolveAutoName(vidCoords.lat, vidCoords.lng), 'Holland Village, 싱가포르');
});
