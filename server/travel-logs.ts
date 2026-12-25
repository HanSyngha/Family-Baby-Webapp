import db from './db.js';

// 여행 기록(Travel log): 여행 하나 = 이름·기간·사진 묶음. 타임라인에 한 장의 카드로 놓인다.
// shared = 둘이 만난 뒤 함께 간 여행(공유 타임라인), private = 각자 간 여행(그 사람의 '내 기록'에만).
db.exec(`
  CREATE TABLE IF NOT EXISTS travel_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL CHECK (scope IN ('shared', 'private')),
    ownerId INTEGER,
    title TEXT NOT NULL,
    place TEXT NOT NULL DEFAULT '',
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    coverMediaId INTEGER,
    createdBy INTEGER,
    createdAt TEXT DEFAULT (datetime('now', '+9 hours')),
    updatedAt TEXT DEFAULT (datetime('now', '+9 hours'))
  );
  CREATE TABLE IF NOT EXISTS travel_log_items (
    logId INTEGER NOT NULL REFERENCES travel_logs(id) ON DELETE CASCADE,
    mediaId INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    PRIMARY KEY (logId, mediaId)
  );
  CREATE INDEX IF NOT EXISTS idx_travel_items_media ON travel_log_items(mediaId);
  CREATE TABLE IF NOT EXISTS travel_log_modes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    logId INTEGER NOT NULL REFERENCES travel_logs(id) ON DELETE CASCADE,
    fromAt TEXT NOT NULL,
    toAt TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('car', 'plane', 'train', 'ship')),
    lat REAL,
    lng REAL,
    label TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_travel_log_modes_log ON travel_log_modes(logId, fromAt);
  CREATE TABLE IF NOT EXISTS travel_log_activities (
    logId INTEGER NOT NULL REFERENCES travel_logs(id) ON DELETE CASCADE,
    fromAt TEXT NOT NULL,
    toAt TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY (logId, fromAt)
  );
`);

export type TravelLog = {
  id: number; scope: 'shared' | 'private'; ownerId: number | null; title: string; place: string;
  startDate: string; endDate: string; coverMediaId: number | null;
};

/** 볼 수 있는 여행 기록만. 남의 개인 여행은 없는 것과 같다(404). */
export function getTravelLog(id: number, userId: number): TravelLog | null {
  const row = db.prepare('SELECT id, scope, ownerId, title, place, startDate, endDate, coverMediaId FROM travel_logs WHERE id = ?').get(id) as TravelLog | undefined;
  return row && (row.scope === 'shared' || row.ownerId === userId) ? row : null;
}

/**
 * 이 여행에서 볼 수 있는 사진 조건. 공유 여행은 공유된 사진만(공유를 내리면 여행에서도 빠진다), 개인 여행은 내 것만.
 * 뒤쪽 항의 단항 +는 그 항으로 색인을 고르지 못하게만 한다(결과는 같다) — 없으면 SQLite가 여행 사진을 id로 찾지 않고
 * 공유 사진 전체(개인 여행은 그 사람이 올린 전부)를 훑는다. +가 붙으면 열의 형 맞춤(affinity)이 빠지므로
 * uploaderId에는 지금처럼 숫자 리터럴을 넣어야 한다('3' 같은 글자 리터럴이면 0행).
 */
export function travelItemsWhere(log: TravelLog): string {
  return `m.id IN (SELECT mediaId FROM travel_log_items WHERE logId = ${log.id}) AND ${log.scope === 'shared' ? "+m.visibility = 'shared'" : `+m.uploaderId = ${Number(log.ownerId)}`}`;
}
