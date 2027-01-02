import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { reconcilePeanutReferences } from './peanut-sync.js';
import { ADMIN_USER_IDS } from './admins.js';
import { HOUSING_SCHEMA } from './housing.js';
import { HOUSE_TOUR_SCHEMA } from './house-tour.js';
import { DOCS_SCHEMA, migrateDocsSchema } from './docs.js';
import { COOK_SCHEMA } from './cooking.js';

const DATA_DIR = path.resolve('data');
const DB_PATH = path.join(DATA_DIR, 'peanut-family.db');

// 데이터 디렉토리 생성
fs.mkdirSync(path.join(DATA_DIR, 'originals'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'thumbnails'), { recursive: true });

const db = new Database(DB_PATH);

// WAL 모드 + 성능 설정
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
// 이관 스크립트 등 동시 쓰기와의 락 경합 완화
db.pragma('busy_timeout = 10000');

// ============================================================
// 기존 테이블 (갤러리 - 땅콩땅콩땅땅콩콩에서 복사)
// ============================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    providerId TEXT NOT NULL,
    name TEXT NOT NULL,
    profileImage TEXT,
    role TEXT DEFAULT 'member',
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    UNIQUE(provider, providerId)
  );

  CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uploaderId INTEGER NOT NULL REFERENCES users(id),
    filename TEXT NOT NULL,
    originalName TEXT NOT NULL,
    mimeType TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    duration REAL,
    hash TEXT,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  -- 삭제한 사진의 해시 묘비(tombstone). 폰 자동백업이 삭제분을 다시 올리는 걸 막는다.
  -- check-duplicate에서 이 해시면 duplicate로 응답(폰은 스킵). 웹 수동 업로드는 무시하고 진행.
  CREATE TABLE IF NOT EXISTS deleted_hashes (
    hash TEXT PRIMARY KEY,
    deletedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS downloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    UNIQUE(mediaId, userId)
  );

  CREATE TABLE IF NOT EXISTS likes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    UNIQUE(mediaId, userId)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    keys TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    UNIQUE(mediaId, userId)
  );

  CREATE TABLE IF NOT EXISTS shares (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_media_created ON media(createdAt DESC);
  CREATE INDEX IF NOT EXISTS idx_media_uploader ON media(uploaderId);
  CREATE INDEX IF NOT EXISTS idx_media_hash ON media(hash);
  CREATE INDEX IF NOT EXISTS idx_views_media ON views(mediaId);
  CREATE INDEX IF NOT EXISTS idx_downloads_media ON downloads(mediaId);
  CREATE INDEX IF NOT EXISTS idx_likes_media ON likes(mediaId);
  CREATE INDEX IF NOT EXISTS idx_comments_media ON comments(mediaId);
  CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(userId);
  CREATE INDEX IF NOT EXISTS idx_favorites_media ON favorites(mediaId);
  CREATE INDEX IF NOT EXISTS idx_shares_media ON shares(mediaId);

  -- ============================================================
  -- 캘린더
  -- ============================================================

  CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creatorId INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    startAt TEXT NOT NULL,
    endAt TEXT NOT NULL,
    allDay INTEGER DEFAULT 0,
    color TEXT DEFAULT '#007AFF',
    location TEXT DEFAULT '',
    isPrivate INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS calendar_recurrence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    eventId INTEGER NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    interval INTEGER DEFAULT 1,
    daysOfWeek TEXT,
    dayOfMonth INTEGER,
    monthOfYear INTEGER,
    endDate TEXT,
    count INTEGER,
    UNIQUE(eventId)
  );

  CREATE TABLE IF NOT EXISTS calendar_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    eventId INTEGER NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    status TEXT DEFAULT 'pending',
    UNIQUE(eventId, userId)
  );

  CREATE TABLE IF NOT EXISTS calendar_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    eventId INTEGER NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    minutesBefore INTEGER NOT NULL,
    sent INTEGER DEFAULT 0,
    UNIQUE(eventId, minutesBefore)
  );

  CREATE INDEX IF NOT EXISTS idx_cal_events_start ON calendar_events(startAt);
  CREATE INDEX IF NOT EXISTS idx_cal_events_creator ON calendar_events(creatorId);
  CREATE INDEX IF NOT EXISTS idx_cal_participants_user ON calendar_participants(userId);
  CREATE INDEX IF NOT EXISTS idx_cal_reminders_sent ON calendar_reminders(sent);

  -- ============================================================
  -- 할일
  -- ============================================================

  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parentId INTEGER REFERENCES todos(id) ON DELETE CASCADE,
    creatorId INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    status TEXT DEFAULT 'todo',
    priority TEXT DEFAULT 'medium',
    dueDate TEXT,
    completedAt TEXT,
    completionNote TEXT,
    completionNotePolished TEXT,
    topicName TEXT,
    isPrivate INTEGER DEFAULT 0,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS todo_assignees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    todoId INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    UNIQUE(todoId, userId)
  );

  CREATE TABLE IF NOT EXISTS todo_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    todoId INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
    userId INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_todos_parent ON todos(parentId);
  CREATE INDEX IF NOT EXISTS idx_todos_creator ON todos(creatorId);
  CREATE INDEX IF NOT EXISTS idx_todos_status ON todos(status);
  CREATE INDEX IF NOT EXISTS idx_todo_assignees_user ON todo_assignees(userId);
  CREATE INDEX IF NOT EXISTS idx_todo_comments_todo ON todo_comments(todoId);

  -- ============================================================
  -- 노트
  -- ============================================================

  CREATE TABLE IF NOT EXISTS note_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    creatorId INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    icon TEXT DEFAULT '📝',
    isPrivate INTEGER DEFAULT 0,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topicId INTEGER NOT NULL REFERENCES note_topics(id) ON DELETE CASCADE,
    creatorId INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    content TEXT DEFAULT '',
    todoId INTEGER REFERENCES todos(id) ON DELETE SET NULL,
    isPrivate INTEGER DEFAULT 0,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_note_topics_creator ON note_topics(creatorId);
  CREATE INDEX IF NOT EXISTS idx_notes_topic ON notes(topicId);
  CREATE INDEX IF NOT EXISTS idx_notes_creator ON notes(creatorId);
  CREATE INDEX IF NOT EXISTS idx_notes_todo ON notes(todoId);

  -- ============================================================
  -- LLM
  -- ============================================================

  CREATE TABLE IF NOT EXISTS llm_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    apiKey TEXT NOT NULL,
    model TEXT DEFAULT '',
    maxTokens INTEGER DEFAULT 1024,
    temperature REAL DEFAULT 0.7,
    extraHeaders TEXT DEFAULT '{}',
    extraBody TEXT DEFAULT '{}',
    isActive INTEGER DEFAULT 0,
    lastHealthCheck TEXT,
    lastHealthStatus TEXT DEFAULT 'unknown',
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE TABLE IF NOT EXISTS llm_health_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    configId INTEGER NOT NULL REFERENCES llm_configs(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    responseTimeMs INTEGER,
    error TEXT,
    checkedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_llm_health_config ON llm_health_logs(configId);

  -- ============================================================
  -- 육아 - 아이 관리
  -- ============================================================

  CREATE TABLE IF NOT EXISTS babies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    birthDate TEXT,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  -- ============================================================
  -- 육아 - 수유
  -- ============================================================

  CREATE TABLE IF NOT EXISTS feedings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id),
    recorderId INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    side TEXT,
    amountMl INTEGER,
    durationSec INTEGER,
    startedAt TEXT NOT NULL,
    endedAt TEXT,
    memo TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_feedings_started ON feedings(startedAt DESC);
  CREATE INDEX IF NOT EXISTS idx_feedings_recorder ON feedings(recorderId);

  -- ============================================================
  -- 육아 - 수면
  -- ============================================================

  CREATE TABLE IF NOT EXISTS sleeps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id),
    recorderId INTEGER NOT NULL REFERENCES users(id),
    startedAt TEXT NOT NULL,
    endedAt TEXT,
    durationSec INTEGER,
    memo TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_sleeps_started ON sleeps(startedAt DESC);
  CREATE INDEX IF NOT EXISTS idx_sleeps_recorder ON sleeps(recorderId);

  -- ============================================================
  -- 육아 - 기저귀
  -- ============================================================

  CREATE TABLE IF NOT EXISTS diapers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id),
    recorderId INTEGER NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    changedAt TEXT NOT NULL,
    color TEXT,
    consistency TEXT,
    memo TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_diapers_changed ON diapers(changedAt DESC);
  CREATE INDEX IF NOT EXISTS idx_diapers_recorder ON diapers(recorderId);
  CREATE INDEX IF NOT EXISTS idx_diapers_baby ON diapers(babyId);

  -- ============================================================
  -- 육아 - 예측 로그
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id),
    type TEXT NOT NULL,
    predictedAt TEXT NOT NULL,
    reasoning TEXT,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_predictions_type ON baby_predictions(type);

  -- ============================================================
  -- 육아 - 특이사항
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL REFERENCES babies(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    severity TEXT DEFAULT 'pending',
    llmReasoning TEXT,
    status TEXT DEFAULT 'active',
    recordedBy INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    resolvedAt TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_baby_observations_baby ON baby_observations(babyId);

  -- ============================================================
  -- 육아 - 걱정 채팅
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL REFERENCES babies(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    userId INTEGER REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_baby_chat_baby ON baby_chat_messages(babyId);

  -- ============================================================
  -- 육아 - 설정
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    value TEXT NOT NULL,
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  -- ============================================================
  -- 육아 - 예방접종
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_vaccinations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL REFERENCES babies(id) ON DELETE CASCADE,
    vaccineCode TEXT NOT NULL,
    completedDate TEXT,
    hospital TEXT DEFAULT '',
    memo TEXT DEFAULT '',
    completedBy INTEGER REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_baby_vacc_unique ON baby_vaccinations(babyId, vaccineCode);

  -- ============================================================
  -- 육아 - 성장 기록
  -- ============================================================

  CREATE TABLE IF NOT EXISTS baby_growth_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    babyId INTEGER NOT NULL REFERENCES babies(id) ON DELETE CASCADE,
    measuredDate TEXT NOT NULL,
    weightKg REAL,
    heightCm REAL,
    headCm REAL,
    memo TEXT DEFAULT '',
    recordedBy INTEGER NOT NULL REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_growth_baby ON baby_growth_records(babyId);
`);

// 마이그레이션: users에 banned 컬럼 추가
try { db.exec('ALTER TABLE users ADD COLUMN banned INTEGER DEFAULT 0'); } catch {}

// 마이그레이션: media에 uploadedAt 컬럼 추가
try { db.exec('ALTER TABLE media ADD COLUMN uploadedAt TEXT'); } catch {}

// 마이그레이션: media에 source 컬럼 추가 ('local' | 'peanut')
try { db.exec("ALTER TABLE media ADD COLUMN source TEXT DEFAULT 'local'"); } catch {}

// 싱크 상태 추적 테이블
db.exec(`CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);

// 마이그레이션: 기본 아이 생성 (한설)
{
  const existingBaby = db.prepare('SELECT id FROM babies LIMIT 1').get();
  if (!existingBaby) {
    db.prepare('INSERT INTO babies (name) VALUES (?)').run('한설');
    console.log('[DB] Default baby created: 한설');
  }
}

// 마이그레이션: 기존 테이블에 babyId 컬럼 추가
try { db.exec('ALTER TABLE feedings ADD COLUMN babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id)'); } catch {}
try { db.exec('ALTER TABLE sleeps ADD COLUMN babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id)'); } catch {}
try { db.exec('ALTER TABLE baby_predictions ADD COLUMN babyId INTEGER NOT NULL DEFAULT 1 REFERENCES babies(id)'); } catch {}

// babyId 인덱스 (마이그레이션 후)
try { db.exec('CREATE INDEX IF NOT EXISTS idx_feedings_baby ON feedings(babyId)'); } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_sleeps_baby ON sleeps(babyId)'); } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_predictions_baby ON baby_predictions(babyId)'); } catch {}

// 마이그레이션: LLM 교정 컬럼 추가
try { db.exec('ALTER TABLE notes ADD COLUMN contentPolished TEXT'); } catch {}
try { db.exec('ALTER TABLE todos ADD COLUMN descriptionPolished TEXT'); } catch {}

// 마이그레이션: babies에 gender 컬럼 추가 ('M' | 'F' | null)
try { db.exec("ALTER TABLE babies ADD COLUMN gender TEXT"); } catch {}
// 마이그레이션: 한설이 성별 시드
try { db.exec("UPDATE babies SET gender = 'F' WHERE name = '한설' AND gender IS NULL"); } catch {}

// 마이그레이션: users에 birthDate 컬럼 추가
try { db.exec('ALTER TABLE users ADD COLUMN birthDate TEXT'); } catch {}

// 마이그레이션: 한승하(아빠) 생일 시드
try { db.exec("UPDATE users SET birthDate = '1996-03-12' WHERE name = '한승하' AND birthDate IS NULL"); } catch {}
// 황하람(엄마) 생일 시드 (가입 시)
try { db.exec("UPDATE users SET birthDate = '1992-12-10' WHERE name = '황하람' AND birthDate IS NULL"); } catch {}

// 마이그레이션: users에 lastActiveAt 컬럼 추가 (자동 수면용)
try { db.exec('ALTER TABLE users ADD COLUMN lastActiveAt TEXT'); } catch {}

// 마이그레이션: 카카오 프사 http URL → https 승격 (HTTPS 사이트 mixed-content 차단 방지)
try { db.exec("UPDATE users SET profileImage = 'https://' || substr(profileImage, 8) WHERE profileImage LIKE 'http://%'"); } catch {}

// 마이그레이션: sleeps에 isAutoSleep 컬럼 추가
try { db.exec('ALTER TABLE sleeps ADD COLUMN isAutoSleep INTEGER DEFAULT 0'); } catch {}

// 마이그레이션: comments에 parentId(대댓글), editedAt(수정 표시) 컬럼 추가
try { db.exec('ALTER TABLE comments ADD COLUMN parentId INTEGER REFERENCES comments(id) ON DELETE CASCADE'); } catch {}
try { db.exec('ALTER TABLE comments ADD COLUMN editedAt TEXT'); } catch {}

// 마이그레이션: calendar_events에 tag 컬럼 추가 ('google' | NULL — 구글 일정 구분용)
try { db.exec('ALTER TABLE calendar_events ADD COLUMN tag TEXT DEFAULT NULL'); } catch {}

// ============================================================
// 기기 세션 (영속 로그인 + 네이티브 백그라운드 백업용 refresh token)
// 비파괴. refresh token 평문은 저장하지 않고 SHA-256 해시(tokenHash)만 보관.
// 기기 분실 시 revokedAt를 채워 원격 로그아웃.
// ============================================================
db.exec(`CREATE TABLE IF NOT EXISTS device_sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  userId      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tokenHash   TEXT NOT NULL UNIQUE,
  deviceName  TEXT,
  createdAt   TEXT DEFAULT (datetime('now', '+9 hours')),
  lastUsedAt  TEXT,
  revokedAt   TEXT
)`);
try { db.exec('CREATE INDEX IF NOT EXISTS idx_device_sessions_user ON device_sessions(userId)'); } catch {}

// 갤러리 이벤트 자막 (날짜 범위 → 'N일차' 자동). 앱별 독립 보관.
try {
  db.exec(`CREATE TABLE IF NOT EXISTS gallery_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    title TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#E8943A',
    createdBy INTEGER,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_gallery_events_date ON gallery_events(startDate, endDate)');
} catch {}

// ============================================================
// 갤러리 업그레이드: 개인/공유 구분 + 촬영시각 + 앨범(한설/여행) + 장소
// 전부 비파괴. visibility DEFAULT 'shared' → 기존 미디어 전량 공유 유지(회귀 0).
// ============================================================
try { db.exec('ALTER TABLE media ADD COLUMN takenAt TEXT'); } catch {}
try { db.exec("ALTER TABLE media ADD COLUMN visibility TEXT DEFAULT 'shared'"); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN ownerId INTEGER'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN lat REAL'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN lng REAL'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN livePhotoGroup TEXT'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN place TEXT'); } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_media_vis_owner ON media(visibility, ownerId, createdAt DESC)'); } catch {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_media_uploader_created ON media(uploaderId, createdAt DESC)'); } catch {}

// ============================================================
// 외부 공개(Peanut World, port 2270) — 공개 범위 사다리의 마지막 칸
// 개인공간 → 땅땅&콩콩 → 여행 앨범 → 땅콩땅콩 → 외부 공개
//
// DEFAULT 0 이라 기존 미디어는 전량 비공개 유지(회귀 0).
// ⚠️ 불변식: externalShared = 1 이면 반드시 visibility = 'shared'.
//    Peanut World는 두 조건을 AND로 걸어 읽으므로, 공유가 취소되면 플래그가 남아 있어도
//    노출되지 않는다. 그래도 unshare에서 플래그까지 함께 내린다(상태를 진실되게 유지).
// externalSharedAt: 외부 방문자 기준 'NEW!' 판단용. 사진을 언제 찍었는지가 아니라
//    언제 공개됐는지가 그들에겐 새 사진이다.
// ============================================================
try { db.exec('ALTER TABLE media ADD COLUMN externalShared INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN externalSharedAt TEXT'); } catch {}
try { db.exec('ALTER TABLE media ADD COLUMN camera TEXT'); } catch {} // 찍은 기기('insta360') — 카드·뷰어 동그라미 표시
try { db.exec('CREATE INDEX IF NOT EXISTS idx_media_external ON media(externalShared, createdAt DESC)'); } catch {}

// ============================================================
// 폰 백업 진행률
//
// '폰에 사진이 몇 장 있는가'는 서버가 알 수 없다 — 안드로이드 앱만 아는 숫자다.
// 앱이 백업을 돌 때마다 이 표에 보고해두면, 웹에서도(앱을 안 켜도) 진행률을 볼 수 있다.
// done = 해시 대조로 '서버에 원본이 있다'가 확인된 개수.
// 기기별로 한 줄(같은 사람이 폰을 두 대 쓸 수 있으므로).
// ============================================================
try {
  db.exec(`CREATE TABLE IF NOT EXISTS backup_progress (
    userId     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deviceName TEXT NOT NULL,
    photoTotal INTEGER NOT NULL DEFAULT 0,
    photoDone  INTEGER NOT NULL DEFAULT 0,
    videoTotal INTEGER NOT NULL DEFAULT 0,
    videoDone  INTEGER NOT NULL DEFAULT 0,
    updatedAt  TEXT DEFAULT (datetime('now', '+9 hours')),
    PRIMARY KEY (userId, deviceName)
  )`);
} catch (e) { console.error('[DB] backup_progress schema error:', e); }
try { db.exec('CREATE INDEX IF NOT EXISTS idx_media_takenat ON media(takenAt)'); } catch {}
// 백업 대조(/api/backup/match): 폰의 (파일명, 바이트 크기)로 서버에 있는지 일괄 조회
try { db.exec('CREATE INDEX IF NOT EXISTS idx_media_name_size ON media(originalName, size)'); } catch {}

// 앨범: 한설(공유 전체, 앨범 미사용) / 여행(kind='trip')
try {
  db.exec(`CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    coverMediaId INTEGER,
    startDate TEXT,
    endDate TEXT,
    color TEXT NOT NULL DEFAULT '#E8943A',
    createdBy INTEGER REFERENCES users(id),
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
} catch {}

// 여행 하위 장소 (여행 → 장소 → 세부시간). album_items가 참조하므로 먼저 생성.
try {
  db.exec(`CREATE TABLE IF NOT EXISTS trip_places (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    albumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    lat REAL,
    lng REAL,
    startAt TEXT,
    endAt TEXT,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_places_album ON trip_places(albumId)');
} catch {}

// 앨범 멤버십 (M:N — 한 사진이 여러 여행에 동시 존재 가능, 파일 1개)
try {
  db.exec(`CREATE TABLE IF NOT EXISTS album_items (
    albumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    placeId INTEGER REFERENCES trip_places(id) ON DELETE SET NULL,
    sortOrder INTEGER DEFAULT 0,
    addedAt TEXT DEFAULT (datetime('now', '+9 hours')),
    PRIMARY KEY (albumId, mediaId)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_album_items_media ON album_items(mediaId)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_album_items_place ON album_items(placeId)');
} catch {}

// 설이(한설) 생일 시드 — 프론트 하드코딩 제거 후 DB 단일 소스로
try { db.exec("UPDATE babies SET birthDate = '2026-02-19' WHERE name = '한설' AND birthDate IS NULL"); } catch {}

// ============================================================
// 여행 계획(견적) — 가기 전 리서치/견적 공간. 갤러리 '여행 앨범'(다녀온 사진)과 별개.
// 작성은 플래너(한승하) + 에이전트 토큰만. status='draft'면 본인만, 'published'라야 다른 master도 본다.
// displayDiscountPct: 다른 사람에게 보일 때만 서버가 금액에 적용(실가격은 DB에만, 응답에서 제외).
// ============================================================
try {
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ownerId INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    destination TEXT DEFAULT '',
    startDate TEXT,
    endDate TEXT,
    adults INTEGER DEFAULT 2,
    children INTEGER DEFAULT 1,
    budgetKrw INTEGER,
    memo TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    displayDiscountPct REAL NOT NULL DEFAULT 0,
    albumId INTEGER REFERENCES albums(id) ON DELETE SET NULL,
    sortOrder INTEGER DEFAULT 0,
    publishedAt TEXT,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_plans_status ON trip_plans(status, sortOrder)');

  // 후보: 항공/숙소/교통/액티비티/식사/기타
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    planId INTEGER NOT NULL REFERENCES trip_plans(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'etc',
    title TEXT NOT NULL,
    provider TEXT DEFAULT '',
    priceKrw INTEGER,
    priceNote TEXT DEFAULT '',
    startAt TEXT,
    endAt TEXT,
    durationMin INTEGER,
    location TEXT DEFAULT '',
    url TEXT DEFAULT '',
    rating REAL,
    pros TEXT DEFAULT '',
    cons TEXT DEFAULT '',
    memo TEXT DEFAULT '',
    createdBy TEXT NOT NULL DEFAULT 'manual',
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_plan_options_plan ON trip_plan_options(planId, category, sortOrder)');

  // 조합(시나리오): 후보를 골라 묶은 견적안. 총액은 서버가 합산.
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_scenarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    planId INTEGER NOT NULL REFERENCES trip_plans(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    memo TEXT DEFAULT '',
    extraKrw INTEGER NOT NULL DEFAULT 0,
    isPreferred INTEGER NOT NULL DEFAULT 0,
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_plan_scenarios_plan ON trip_plan_scenarios(planId, sortOrder)');

  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_scenario_options (
    scenarioId INTEGER NOT NULL REFERENCES trip_plan_scenarios(id) ON DELETE CASCADE,
    optionId INTEGER NOT NULL REFERENCES trip_plan_options(id) ON DELETE CASCADE,
    qty INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (scenarioId, optionId)
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_scenario_options_opt ON trip_plan_scenario_options(optionId)');

  // 일자별 일정표. scenarioId가 null이면 조합과 무관한 공통 일정.
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    planId INTEGER NOT NULL REFERENCES trip_plans(id) ON DELETE CASCADE,
    scenarioId INTEGER REFERENCES trip_plan_scenarios(id) ON DELETE CASCADE,
    optionId INTEGER REFERENCES trip_plan_options(id) ON DELETE SET NULL,
    dayIndex INTEGER NOT NULL DEFAULT 1,
    date TEXT,
    startTime TEXT,
    endTime TEXT,
    title TEXT NOT NULL,
    place TEXT DEFAULT '',
    costKrw INTEGER,
    memo TEXT DEFAULT '',
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_plan_items_plan ON trip_plan_items(planId, dayIndex, sortOrder)');

  // 지도(약도)에 점을 찍기 위한 좌표. 외부 지도 타일 없이 SVG로 그리므로 lat/lng만 있으면 된다.
  try { db.exec('ALTER TABLE trip_plan_options ADD COLUMN lat REAL'); } catch {}
  try { db.exec('ALTER TABLE trip_plan_options ADD COLUMN lng REAL'); } catch {}
  try { db.exec('ALTER TABLE trip_plan_items ADD COLUMN lat REAL'); } catch {}
  try { db.exec('ALTER TABLE trip_plan_items ADD COLUMN lng REAL'); } catch {}

  // 후보 사진 (숙소 수영장/객실 등). 원본 URL이 아니라 NAS에 받아 저장한다
  // — 외부 CDN은 만료·핫링크 차단이 잦고, 앱에서 mixed-content로 막힐 수 있다.
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_option_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    optionId INTEGER NOT NULL REFERENCES trip_plan_options(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    caption TEXT DEFAULT '',
    sortOrder INTEGER DEFAULT 0,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_photos_option ON trip_plan_option_photos(optionId, sortOrder)');

  // 리서치 요청 채널: 사용자가 남기면 에이전트(Claude)가 읽고 채운 뒤 done 처리.
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plan_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    planId INTEGER NOT NULL REFERENCES trip_plans(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    resultNote TEXT DEFAULT '',
    createdBy INTEGER REFERENCES users(id),
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    resolvedAt TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_trip_plan_requests_plan ON trip_plan_requests(planId, status)');
} catch (e) { console.error('[DB] trip_plans schema error:', e); }

// ============================================================
// 이민 탭 (승하·하람 둘만) — 안건/투표/댓글/사진/할 일·완료/알림.
// 갤러리(media)와 완전히 분리: 사진은 imm_photos + data/immigration/ 에만 있다.
// → 땅콩땅콩 동기화·Peanut World·고아 파일 정리 어느 경로에도 걸리지 않는다.
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS imm_agendas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      authorId INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      body TEXT DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      revisedAt TEXT DEFAULT (datetime('now', '+9 hours')),  -- 올린/마지막 수정 시각 (4시간 알림 기준)
      confirmedAt TEXT,
      createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );

    -- 현재 revision의 표만 남는다. 수정하면 그 안건 표를 지운다(찬성·반대 모두 초기화).
    CREATE TABLE IF NOT EXISTS imm_votes (
      agendaId INTEGER NOT NULL REFERENCES imm_agendas(id) ON DELETE CASCADE,
      userId INTEGER NOT NULL REFERENCES users(id),
      value TEXT NOT NULL CHECK (value IN ('yes', 'no')),
      votedAt TEXT DEFAULT (datetime('now', '+9 hours')),
      PRIMARY KEY (agendaId, userId)
    );

    CREATE TABLE IF NOT EXISTS imm_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agendaId INTEGER NOT NULL REFERENCES imm_agendas(id) ON DELETE CASCADE,
      authorId INTEGER NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('opinion', 'question')),
      body TEXT DEFAULT '',
      createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_imm_comments_agenda ON imm_comments(agendaId);

    -- 사진은 먼저 올리고(agendaId·commentId 둘 다 NULL), 글을 저장할 때 붙인다.
    CREATE TABLE IF NOT EXISTS imm_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uploaderId INTEGER NOT NULL REFERENCES users(id),
      agendaId INTEGER REFERENCES imm_agendas(id) ON DELETE CASCADE,
      commentId INTEGER REFERENCES imm_comments(id) ON DELETE CASCADE,
      filename TEXT NOT NULL UNIQUE,
      width INTEGER,
      height INTEGER,
      createdAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_imm_photos_agenda ON imm_photos(agendaId);
    CREATE INDEX IF NOT EXISTS idx_imm_photos_comment ON imm_photos(commentId);

    -- 할 일과 완료 기록을 한 테이블에: status todo → done. 'waiting'은 "DP 대기중" 같은 상태 메모.
    CREATE TABLE IF NOT EXISTS imm_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      memo TEXT DEFAULT '',
      dueDate TEXT,
      assigneeId INTEGER REFERENCES users(id),  -- NULL = 둘 다
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done', 'waiting')),
      doneDate TEXT,
      creatorId INTEGER NOT NULL REFERENCES users(id),
      createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
      updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_imm_items_status ON imm_items(status);

    -- 미투표 알림을 언제 보냈나. revision이 바뀌면(수정) 처음부터 다시 4시간.
    CREATE TABLE IF NOT EXISTS imm_reminders (
      agendaId INTEGER NOT NULL REFERENCES imm_agendas(id) ON DELETE CASCADE,
      userId INTEGER NOT NULL REFERENCES users(id),
      revision INTEGER NOT NULL,
      lastSentAt TEXT NOT NULL,
      PRIMARY KEY (agendaId, userId)
    );

    -- 보낼 알림함. 밤(23~8시)엔 쌓아 두고 아침에 사람별로 한 통으로 묶어 보낸다.
    -- agendaId: 안건이 지워지면 아직 안 나간 그 안건 알림도 같이 사라진다.
    CREATE TABLE IF NOT EXISTS imm_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES users(id),
      agendaId INTEGER REFERENCES imm_agendas(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
      sentAt TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_imm_outbox_unsent ON imm_outbox(sentAt, userId);
  `);
} catch (e) { console.error('[DB] immigration schema error:', e); }

// ============================================================
// 캘린더 미리 알림 / 오늘·내일 요약 발송 기록 (중복 발송 방지)
// 기존 캘린더 테이블은 변경하지 않고 발송 로그 테이블만 추가한다.
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_reminder_logs (
      eventId INTEGER NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
      instanceDate TEXT NOT NULL,
      minutesBefore INTEGER NOT NULL,
      sentAt TEXT DEFAULT (datetime('now', '+9 hours')),
      PRIMARY KEY (eventId, instanceDate, minutesBefore)
    );

    CREATE TABLE IF NOT EXISTS calendar_digest_logs (
      digestDate TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('today', 'tomorrow')),
      userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sentAt TEXT DEFAULT (datetime('now', '+9 hours')),
      PRIMARY KEY (digestDate, kind, userId)
    );
  `);
} catch (e) { console.error('[DB] calendar notify schema error:', e); }

// ============================================================
// 안드로이드 앱 FCM 푸시 토큰
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fcm_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      deviceName TEXT,
      createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
      lastSeenAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user ON fcm_tokens(userId);
  `);
} catch (e) { console.error('[DB] fcm_tokens schema error:', e); }

// ============================================================
// 가계부 (한승하 전용, SGD 지출 기록)
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      spentAt TEXT NOT NULL,
      merchant TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '기타',
      amountCents INTEGER NOT NULL CHECK (amountCents > 0),
      source TEXT NOT NULL DEFAULT '',
      original TEXT,
      memo TEXT NOT NULL DEFAULT '',
      createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
      updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_spent_at ON ledger_entries(spentAt DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_ledger_category ON ledger_entries(category);
  `);
} catch (e) { console.error('[DB] ledger_entries schema error:', e); }
// 쓴 나라(2026-12-14) — 그때까지의 기록은 전부 싱가포르에서 쓴 것이라 기본값으로 채운다.
try { db.exec("ALTER TABLE ledger_entries ADD COLUMN country TEXT NOT NULL DEFAULT '싱가포르'"); } catch {}

// 결제내역 스크린샷 자동 분석 큐 (한승하 전용 — 갤러리 originals/와 분리된 data/ledger-uploads/)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uploaderId INTEGER NOT NULL,
      filename TEXT NOT NULL,
      mimeType TEXT NOT NULL DEFAULT 'image/jpeg',
      size INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'error')),
      extractedCount INTEGER NOT NULL DEFAULT 0,
      insertedCount INTEGER NOT NULL DEFAULT 0,
      skippedCount INTEGER NOT NULL DEFAULT 0,
      memo TEXT NOT NULL DEFAULT '',
      errorMessage TEXT,
      analyzedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_uploads_status ON ledger_uploads(status, id DESC);
  `);
} catch (e) { console.error('[DB] ledger_uploads schema error:', e); }

// ============================================================
// 마트 분석 (승하·하람 공용, 영수증 기반 물가 비교)
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mart_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uploaderId INTEGER NOT NULL,
      filename TEXT NOT NULL,
      mimeType TEXT NOT NULL DEFAULT 'image/jpeg',
      size INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'error')),
      storeName TEXT,
      purchasedAt TEXT,
      totalCents INTEGER,
      memo TEXT NOT NULL DEFAULT '',
      errorMessage TEXT,
      analyzedAt TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_mart_receipts_status ON mart_receipts(status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_mart_receipts_date ON mart_receipts(purchasedAt DESC, id DESC);

    CREATE TABLE IF NOT EXISTS mart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receiptId INTEGER NOT NULL REFERENCES mart_receipts(id) ON DELETE CASCADE,
      itemName TEXT NOT NULL,
      rawName TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '기타',
      storeName TEXT NOT NULL DEFAULT '',
      purchasedAt TEXT NOT NULL DEFAULT '',
      priceCents INTEGER NOT NULL CHECK (priceCents >= 0),
      quantity REAL NOT NULL DEFAULT 1,
      unitQty REAL,
      unitType TEXT,
      unitLabel TEXT,
      unitPriceCents INTEGER,
      memo TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_mart_items_receipt ON mart_items(receiptId);
    CREATE INDEX IF NOT EXISTS idx_mart_items_name ON mart_items(itemName);
    CREATE INDEX IF NOT EXISTS idx_mart_items_store ON mart_items(storeName);
  `);
} catch (e) { console.error('[DB] mart schema error:', e); }
try { db.exec('ALTER TABLE mart_receipts ADD COLUMN branch TEXT'); } catch {}
try { db.exec('ALTER TABLE mart_receipts ADD COLUMN address TEXT'); } catch {}
try { db.exec('ALTER TABLE mart_receipts ADD COLUMN paymentMethod TEXT'); } catch {}
try { db.exec('ALTER TABLE mart_items ADD COLUMN branch TEXT'); } catch {}

// ============================================================
// 킹 (한승하 전용, 음성 녹음 + 날짜 + 위치)
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS king_recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      filename TEXT NOT NULL,
      mimeType TEXT NOT NULL DEFAULT 'audio/mp4',
      size INTEGER NOT NULL DEFAULT 0,
      durationSec REAL,
      recordedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      lat REAL,
      lng REAL,
      placeName TEXT,
      transcript TEXT,
      transcriptStatus TEXT NOT NULL DEFAULT 'pending' CHECK (transcriptStatus IN ('pending', 'done', 'error')),
      memo TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_king_recorded ON king_recordings(recordedAt DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_king_status ON king_recordings(transcriptStatus, id DESC);
    CREATE TABLE IF NOT EXISTS king_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      targets INTEGER NOT NULL DEFAULT 0,
      sent INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_king_alerts_created ON king_alerts(createdAt DESC, id DESC);
  `);
} catch (e) { console.error('[DB] king schema error:', e); }

// ============================================================
// 땅콩 기분 (승하·하람 공용) — 잠금화면·웹에서 고른 5단계 기분 + 시각 + 위치
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mood_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      mood TEXT NOT NULL CHECK (mood IN ('kingkong', 'pout', 'gloomy', 'happy', 'excited')),
      recordedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      lat REAL,
      lng REAL,
      placeName TEXT,
      memo TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_mood_recorded ON mood_logs(recordedAt DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_mood_user_recorded ON mood_logs(userId, recordedAt DESC);

    -- 남콩·땅콩 카드 (승하 id=1 ↔ 하람 id=3 양방향 다음 잠금화면 1회 GIF 표시)
    CREATE TABLE IF NOT EXISTS namkong_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      senderId INTEGER NOT NULL,
      targetId INTEGER NOT NULL,
      cardKey TEXT NOT NULL CHECK (cardKey IN ('apology', 'heart', 'spine', 'bow', 'bored', 'lookup', 'massage', 'lost')),
      message TEXT NOT NULL,
      withSong INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'seen')),
      createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      seenAt TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_namkong_target_status ON namkong_cards(targetId, status, id ASC);
  `);
} catch (e) { console.error('[DB] mood schema error:', e); }
try { db.exec('ALTER TABLE namkong_cards ADD COLUMN withSong INTEGER NOT NULL DEFAULT 0'); } catch {}
// 기존 운영 DB의 CHECK 제약조건에 땅콩 카드 4종(bored/lookup/massage/lost) 추가 마이그레이션(데이터 보존)
try {
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'namkong_cards'").get() as { sql?: string } | undefined;
  if (schema?.sql && !schema.sql.includes("'lost'")) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE namkong_cards_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        senderId INTEGER NOT NULL,
        targetId INTEGER NOT NULL,
        cardKey TEXT NOT NULL CHECK (cardKey IN ('apology', 'heart', 'spine', 'bow', 'bored', 'lookup', 'massage', 'lost')),
        message TEXT NOT NULL,
        withSong INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'seen')),
        createdAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
        seenAt TEXT
      );
      INSERT INTO namkong_cards_new (id, senderId, targetId, cardKey, message, withSong, status, createdAt, seenAt)
        SELECT id, senderId, targetId, cardKey, message, COALESCE(withSong, 0), status, createdAt, seenAt FROM namkong_cards;
      DROP TABLE namkong_cards;
      ALTER TABLE namkong_cards_new RENAME TO namkong_cards;
      CREATE INDEX IF NOT EXISTS idx_namkong_target_status ON namkong_cards(targetId, status, id ASC);
      COMMIT;
    `);
    console.log('[DB] Migrated namkong_cards CHECK constraint for ddangkong cards');
  }
} catch (e) {
  try { db.exec('ROLLBACK'); } catch {}
  console.error('[DB] namkong_cards migration error:', e);
}

// ============================================================
// 사진·영상 위치(장소) — 가족앱(관리자 2명) 전용.
// 기존 media 테이블 스키마는 변경하지 않는다(relatives·PW가 family DB를 읽으므로).
// ============================================================
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS media_places (
      mediaId INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      lat REAL,
      lng REAL,
      label TEXT,
      source TEXT NOT NULL CHECK (source IN ('exif', 'borrowed', 'manual')),
      updatedBy INTEGER REFERENCES users(id),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours'))
    );
    CREATE INDEX IF NOT EXISTS idx_media_places_updated ON media_places(updatedAt DESC);
    CREATE INDEX IF NOT EXISTS idx_media_places_source_label ON media_places(source, label, updatedAt DESC);

    CREATE TABLE IF NOT EXISTS media_place_scan (
      mediaId INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      scannedAt TEXT NOT NULL DEFAULT (datetime('now', '+9 hours')),
      found INTEGER NOT NULL DEFAULT 0
    );
  `);
} catch (e) { console.error('[DB] media_places schema error:', e); }

// ============================================================
// 집 구하기 (관리자 2명 전용) — 별·공용 메모·나간 매물 기억. 매물 자료 자체는 파일(data/housing/).
// ============================================================
try {
  db.exec(HOUSING_SCHEMA);
} catch (e) { console.error('[DB] housing schema error:', e); }

// ============================================================
// 3D 집 투어 (관리자 2명 전용) — 매물별 가족 공유 코멘트·평점. 3D 씬 자료는 data/house-tour/.
// ============================================================
try {
  db.exec(HOUSE_TOUR_SCHEMA);
} catch (e) { console.error('[DB] house-tour schema error:', e); }

// ============================================================
// 문서 (관리자 2명 전용) — 중요 문서·보고서. 파일 자체는 data/docs/ (갤러리 originals와 분리).
// 폴더 tree 칸(relPath·folder)은 migrateDocsSchema가 옛 DB에 더한다(파일은 data/files/).
// ============================================================
try {
  db.exec(DOCS_SCHEMA);
  migrateDocsSchema(db);
} catch (e) { console.error('[DB] docs schema error:', e); }

// ============================================================
// 집밥 월드컵 (관리자 2명 전용) — 요리 사진 후보와 사람별 순위. 사진은 media를 가리키기만 한다.
// ============================================================
try {
  db.exec(COOK_SCHEMA);
} catch (e) { console.error('[DB] cooking schema error:', e); }

// 기존 파일들의 해시를 채워넣기 (quick hash: head+tail+size)
import crypto from 'crypto';
const CHUNK = 4 * 1024 * 1024;
const unhashed = db.prepare('SELECT id, filename FROM media WHERE hash IS NULL').all() as { id: number; filename: string }[];
if (unhashed.length > 0) {
  const update = db.prepare('UPDATE media SET hash = ? WHERE id = ?');
  for (const row of unhashed) {
    try {
      const filePath = path.join(DATA_DIR, 'originals', row.filename);
      if (!fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      const hash = crypto.createHash('sha256');
      if (stat.size <= CHUNK) {
        hash.update(fs.readFileSync(filePath));
      } else {
        const fd = fs.openSync(filePath, 'r');
        const head = Buffer.alloc(CHUNK);
        const tail = Buffer.alloc(CHUNK);
        fs.readSync(fd, head, 0, CHUNK, 0);
        fs.readSync(fd, tail, 0, CHUNK, stat.size - CHUNK);
        fs.closeSync(fd);
        hash.update(head);
        hash.update(tail);
        const sizeBuf = Buffer.alloc(8);
        sizeBuf.writeDoubleBE(stat.size);
        hash.update(sizeBuf);
      }
      update.run(hash.digest('hex'), row.id);
    } catch {}
  }
  console.log(`Backfilled hash for ${unhashed.length} existing files`);
}

// 안전장치: 관리자 목록(ADMIN_USER_IDS) 외 계정에 master role이 남아 있지 않도록 시작 시 1회 정리한다.
// Peanut World 등 다른 앱이 family users.role='master'를 참조하므로 행은 삭제하지 않고 role만 member로 내린다.
{
  const placeholders = ADMIN_USER_IDS.map(() => '?').join(',');
  const result = db.prepare(`UPDATE users SET role = 'member' WHERE role = 'master' AND id NOT IN (${placeholders})`)
    .run(...ADMIN_USER_IDS);
  console.log(`[DB] Admin role check: updated=${result.changes} (admins=[${ADMIN_USER_IDS.join(',')}])`);
}

// ============================================================
// 땅콩땅콩땅콩콩땅 DB (old app) — 볼륨 마운트 시 연결
// ============================================================
const PEANUT_DATA_DIR = process.env.PEANUT_DATA_DIR || '';
let peanutDb: InstanceType<typeof Database> | null = null;

if (PEANUT_DATA_DIR) {
  const peanutDbPath = path.join(PEANUT_DATA_DIR, 'peanut.db');
  if (fs.existsSync(peanutDbPath)) {
    peanutDb = new Database(peanutDbPath);
    peanutDb.pragma('journal_mode = WAL');
    peanutDb.pragma('busy_timeout = 10000');
    console.log('[DB] Connected to peanut.db (땅콩땅콩땅콩콩땅)');
  }
}

// ============================================================
// 기존 중복 파일 정리: P2에 로컬로 있지만 P1에도 같은 hash로 있는 파일
// → source='peanut'으로 변경하고 로컬 복사본 삭제
// ⚠️ 이 로직은 family 로컬 원본을 삭제하므로, Immich 이관 원본 보호를 위해
//    기본 비활성(env ENABLE_PEANUT_DEDUP='true'일 때만). 되돌릴 수 있게 코드 보존.
// ============================================================
if (peanutDb && process.env.ENABLE_PEANUT_DEDUP === 'true') {
  const dupes = db.prepare(`
    SELECT m.id, m.filename, m.hash FROM media m
    WHERE m.source = 'local' AND m.hash IS NOT NULL
  `).all() as { id: number; filename: string; hash: string }[];

  let cleaned = 0;
  for (const dupe of dupes) {
    const peanutMedia = peanutDb.prepare('SELECT filename FROM media WHERE hash = ?').get(dupe.hash) as { filename: string } | undefined;
    if (!peanutMedia) continue;

    // P1에 같은 hash 파일이 있으면 → P1 filename으로 교체, source='peanut'
    const peanutOriginal = path.join(PEANUT_DATA_DIR, 'originals', peanutMedia.filename);
    if (!fs.existsSync(peanutOriginal)) continue;

    db.prepare('UPDATE media SET filename = ?, source = ? WHERE id = ?')
      .run(peanutMedia.filename, 'peanut', dupe.id);

    // 로컬 복사본 삭제
    const localOriginal = path.join(DATA_DIR, 'originals', dupe.filename);
    const localThumb = path.join(DATA_DIR, 'thumbnails', dupe.filename + '.webp');
    const localHls = path.join(DATA_DIR, 'hls', dupe.filename);
    if (fs.existsSync(localOriginal)) fs.unlinkSync(localOriginal);
    if (fs.existsSync(localThumb)) fs.unlinkSync(localThumb);
    if (fs.existsSync(localHls)) fs.rmSync(localHls, { recursive: true });
    cleaned++;
  }
  if (cleaned > 0) console.log(`[Sync] Cleaned ${cleaned} duplicate files (now served from peanut)`);
}

// ============================================================
// P1→P2 자동 싱크 (30초마다)
// ============================================================
function syncFromPeanut() {
  if (!peanutDb) return;

  try {
    const lastIdRow = db.prepare("SELECT value FROM sync_state WHERE key = 'peanut_last_id'").get() as { value: string } | undefined;
    const lastId = lastIdRow ? parseInt(lastIdRow.value) : 0;

    const newMedia = peanutDb.prepare('SELECT * FROM media WHERE id > ? ORDER BY id ASC').all(lastId) as any[];
    if (newMedia.length === 0) return;

    // P2의 기존 hash 세트 (중복 체크용)
    const ourHashes = new Set(
      (db.prepare('SELECT hash FROM media WHERE hash IS NOT NULL').all() as { hash: string }[]).map(r => r.hash)
    );

    // P1 user → P2 user 매핑 캐시 (없으면 자동 생성)
    const userCache = new Map<number, number | null>();
    function mapUser(peanutUserId: number): number | null {
      if (userCache.has(peanutUserId)) return userCache.get(peanutUserId)!;
      const pUser = peanutDb!.prepare('SELECT provider, providerId, name, profileImage FROM users WHERE id = ?').get(peanutUserId) as { provider: string; providerId: string; name: string; profileImage: string | null } | undefined;
      if (!pUser) { userCache.set(peanutUserId, null); return null; }
      let ourUser = db.prepare('SELECT id FROM users WHERE provider = ? AND providerId = ?').get(pUser.provider, pUser.providerId) as { id: number } | undefined;
      if (!ourUser) {
        // 업로더 표시(이름·프사)용 계정만 생성하며 relatives의 role은 복사하지 않고 항상 member로 둔다.
        // 접근 권한은 ADMIN_USER_IDS로 별도 차단되어 이 계정은 땅콩패밀리에 로그인할 수 없다.
        const result = db.prepare("INSERT INTO users (provider, providerId, name, profileImage, role) VALUES (?, ?, ?, ?, 'member')").run(pUser.provider, pUser.providerId, pUser.name, pUser.profileImage);
        ourUser = { id: result.lastInsertRowid as number };
        console.log(`[Sync] Auto-created uploader-only user (member): ${pUser.name} (${pUser.provider})`);
      }
      userCache.set(peanutUserId, ourUser.id);
      return ourUser.id;
    }

    const existingByHash = db.prepare(`
      SELECT id, visibility, uploaderId
      FROM media
      WHERE hash = ?
      ORDER BY CASE visibility WHEN 'shared' THEN 0 ELSE 1 END, id
    `);
    const promote = db.prepare("UPDATE media SET visibility = 'shared', ownerId = NULL WHERE id = ?");
    const insert = db.prepare(`
      INSERT INTO media (uploaderId, filename, originalName, mimeType, type, size, width, height, duration, hash, createdAt, uploadedAt, takenAt, source, visibility, ownerId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'peanut', 'shared', NULL)
    `);

    let synced = 0;
    let promoted = 0;
    let skippedShared = 0;
    let missingFiles = 0;
    let maxId = lastId;

    for (const m of newMedia) {
      maxId = m.id;

      let ourUserId: number | null | undefined;
      const getOurUserId = () => {
        if (ourUserId === undefined) ourUserId = mapUser(m.uploaderId);
        return ourUserId;
      };

      // 같은 파일이 이미 개인공간에만 있으면, 구앱 업로드 의도대로 공유로 승격한다.
      if (m.hash && ourHashes.has(m.hash)) {
        const existing = existingByHash.all(m.hash) as { id: number; visibility: string; uploaderId: number }[];
        if (existing.some(row => row.visibility === 'shared')) {
          skippedShared++;
          continue;
        }

        if (existing.length > 0) {
          const mappedUserId = getOurUserId();
          const target = (mappedUserId ? existing.find(row => row.uploaderId === mappedUserId) : undefined) || existing[0];
          promote.run(target.id);
          promoted++;
          continue;
        }
      }

      const peanutOriginal = path.join(PEANUT_DATA_DIR, 'originals', m.filename);
      if (!fs.existsSync(peanutOriginal)) {
        missingFiles++;
        continue;
      }

      // user 매핑
      ourUserId = getOurUserId();
      if (!ourUserId) continue;

      insert.run(ourUserId, m.filename, m.originalName, m.mimeType, m.type, m.size, m.width, m.height, m.duration, m.hash, m.createdAt, m.uploadedAt);
      if (m.hash) ourHashes.add(m.hash);
      synced++;
    }

    // 커서 갱신
    db.prepare("INSERT OR REPLACE INTO sync_state (key, value) VALUES ('peanut_last_id', ?)").run(String(maxId));

    if (synced > 0 || promoted > 0 || missingFiles > 0) {
      console.log(`[Sync] Peanut→family up to id ${maxId}: inserted=${synced}, promoted=${promoted}, alreadyShared=${skippedShared}, missingFiles=${missingFiles}`);
    }
  } catch (err) {
    console.error('[Sync] Error:', err);
  }
}

// 구앱에서 지운 사진을 가족 앱에서도 내린다.
// 위 동기화는 추가만 따라가서, 친척이 올렸다 지운 사진이 가족 앱에 파일 없는 깨진 타일로 남았다
// (2026-09-28 이수윤이 22:03에 올리고 22:07에 지운 2장). source='peanut' 행은 구앱 파일을 그대로 가리키므로
// 구앱 DB에도 없고 파일도 없으면 같은 해시의 남은 원본으로 먼저 연결을 바꾼다.
// 대체 원본까지 없는 것만 지운다.
// 한꺼번에 많이 사라졌다면 삭제가 아니라 마운트 문제일 수 있으니 지우지 않고 로그만 남긴다.
//
// 구앱 DB가 지난 대조 뒤로 그대로면 건너뛴다(전에는 30초마다 두 DB의 media를 통째로 읽었다).
// PRAGMA data_version은 다른 연결이 커밋하면 바뀌므로 구앱이 사진을 지우면 다음 tick에 바로 돈다.
// family가 이 핸들로 구앱 DB에서 지우는 것은 source='family' 행뿐이라(이 연결의 커밋은 값을 안 바꾼다)
// 여기서 보는 것(source='peanut' 행이 가리키는 구앱 원본)과 무관하다.
// DB는 그대로인데 파일만 사라지는 드문 경우를 위해 10분에 한 번은 그냥 돈다.
let lastPruneDataVersion: number | null = null; // 지난번 대조가 끝까지 됐을 때의 구앱 DB data_version
let lastPruneAt = 0; // 그때의 performance.now()

function pruneDeletedFromPeanut() {
  if (!peanutDb) return;
  try {
    // 값은 대조의 SELECT보다 먼저 읽고, 대조가 예외 없이 끝난 뒤에만 기억한다(그 사이의 커밋을 놓치지 않게).
    // 연결마다 다른 값이라 크기는 비교하지 않고 같은지만 본다.
    const dataVersion = peanutDb.pragma('data_version', { simple: true }) as number;
    const now = performance.now();
    if (dataVersion === lastPruneDataVersion && now - lastPruneAt < 10 * 60 * 1000) return;
    reconcilePeanutReferences(db, peanutDb, PEANUT_DATA_DIR);
    lastPruneDataVersion = dataVersion;
    lastPruneAt = now;
  } catch (err) {
    console.error('[Sync] Prune error:', err);
  }
}

// 역방향 자동 싱크(땅콩땅콩→땅콩패밀리). 요구사항상 기본 비활성 — env로만 활성화.
if (process.env.ENABLE_PEANUT_SYNC === 'true') {
  const tick = () => { syncFromPeanut(); pruneDeletedFromPeanut(); };
  tick();
  setInterval(tick, 30 * 1000);
} else {
  console.log('[Sync] Reverse peanut→family sync disabled (set ENABLE_PEANUT_SYNC=true to enable)');
}

export { peanutDb };
export default db;
