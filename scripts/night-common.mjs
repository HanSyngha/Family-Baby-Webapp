// 밤에 도는 스크립트(prewarm_derivatives.mjs, hls_faststart.mjs)의 공용 도우미.
// 운영 서버(NAS) 옆에서 도는 것이라: 한 번에 하나, 낮은 우선순위, 시간 창·멈춤 파일·부하를 지킨다.
// 로그에는 파일 이름·제목을 쓰지 않는다.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA = path.resolve(process.env.DATA_DIR || 'data');
export const PEANUT = process.env.PEANUT_DATA_DIR ? path.resolve(process.env.PEANUT_DATA_DIR) : null;
export const dataDirOf = source => (source === 'peanut' ? PEANUT : DATA);

const HOLD = path.join(DATA, 'prewarm-hold');
const LOCK = path.join(DATA, 'fix-logs', 'night-job.lock');
const LOCK_STALE_MS = 3 * 60_000;
const RECHECK_MS = 20_000;

const kst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(5, 19).replace('T', ' ');
export const log = msg => console.log(`[${kst()} KST] ${msg}`);
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const median = a => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
export const fmtTime = ms => (ms < 90 * 60_000 ? `${Math.ceil(ms / 60_000)}분` : `${(ms / 3600_000).toFixed(1)}시간`);

export class Stop extends Error {}

/** 공통 옵션. 스크립트별 옵션은 parseArgs의 options에 합쳐 쓴다. */
export const COMMON_OPTIONS = {
  window: { type: 'string' },                       // 예: 01:00-08:00 (KST)
  'max-load': { type: 'string', default: '2.5' },   // 1분 부하 평균이 이보다 높으면 쉼. 0이면 보지 않음
  'pause-ms': { type: 'string', default: '300' },   // 하나 끝낼 때마다 쉬는 시간
  'min-free-gb': { type: 'string', default: '50' }, // 남은 용량이 이보다 적으면 그만둠
  limit: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
};

export function num(values, key) {
  const n = Number(values[key]);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${key} 값이 숫자가 아닙니다`);
  return n;
}

function parseWindow(text) {
  if (!text) return null;
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(text);
  const [a, b] = m ? [m[1] * 60 + +m[2], m[3] * 60 + +m[4]] : [];
  if (!m || a > 1440 || b > 1440 || +m[2] > 59 || +m[4] > 59 || a === b) throw new Error('--window 은 01:00-08:00 꼴이어야 합니다(KST)');
  return () => {
    const now = ((Date.now() + 9 * 3600_000) / 60_000) % 1440;
    return a < b ? now >= a && now < b : now >= a || now < b;   // 자정을 넘는 창도 됨
  };
}

/** 시간 창·멈춤 파일·부하를 지키며 할 일을 하나씩 돌리고, 1분마다 진행을 한 줄 찍는다. */
export class NightRun {
  constructor(name, values) {
    this.name = name;
    this.inWindow = parseWindow(values.window);
    this.maxLoad = num(values, 'max-load');
    this.pauseMs = num(values, 'pause-ms');
    this.minFree = num(values, 'min-free-gb') * 1e9;
    this.limit = values.limit === undefined ? Infinity : num(values, 'limit');
    this.dry = values['dry-run'];
    this.made = 0;
    this.stopping = false;
    this.token = `${os.hostname()}:${process.pid}:${Math.random().toString(36).slice(2)}`;
    try { os.setPriority(19); } catch { /* 못 낮춰도 동작은 같다. ffmpeg도 이 값을 물려받는다 */ }
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { this.stopping = true; });
  }

  /** 두 스크립트를 통틀어 하나만 돈다(다른 컨테이너에서 켠 것도 포함). 1분마다 갱신하고 3분 넘게 안 바뀌면 죽은 것으로 본다. */
  async lock() {
    if (this.dry) return;
    fs.mkdirSync(path.dirname(LOCK), { recursive: true });
    for (let told = false; ;) {
      try {
        fs.writeFileSync(LOCK, this.token, { flag: 'wx' });
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      const age = Date.now() - (fs.statSync(LOCK, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age > LOCK_STALE_MS) { fs.rmSync(LOCK, { force: true }); continue; }
      if (!told) { log(`[${this.name}] 다른 밤 작업이 돌고 있어(또는 방금 끊겨) 기다림`); told = true; }
      await this.nap(RECHECK_MS);
    }
    this.beat = setInterval(() => {
      try { fs.utimesSync(LOCK, new Date(), new Date()); } catch { /* 다음 번에 */ }
    }, 60_000);
    this.beat.unref();
  }

  unlock() {
    clearInterval(this.beat);
    try { if (fs.readFileSync(LOCK, 'utf8') === this.token) fs.rmSync(LOCK); } catch { /* 없으면 그만 */ }
  }

  async nap(ms) {
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (this.stopping) throw new Stop();
      await sleep(Math.min(500, Math.max(1, end - Date.now())));
    }
    if (this.stopping) throw new Stop();
  }

  blockedBy() {
    if (fs.existsSync(HOLD)) return '멈춤 파일(prewarm-hold)이 있음';
    if (this.inWindow && !this.inWindow()) return '시간 창 밖';
    if (this.maxLoad && os.loadavg()[0] > this.maxLoad) return '서버 부하가 높음';
    return null;
  }

  async waitTurn() {
    if (this.stopping) throw new Stop();
    let last = null, lastAt = 0;
    for (let why; (why = this.blockedBy());) {
      if (why !== last || Date.now() - lastAt > 3600_000) {   // 쉬는 동안은 까닭이 바뀔 때와 한 시간마다만
        log(`[${this.name}] 쉼: ${why}`);
        last = why; lastAt = Date.now();
      }
      await this.nap(RECHECK_MS);
    }
    if (last) log(`[${this.name}] 다시 시작`);
  }

  checkFree(dir) {
    if (this.dry) return;
    const s = fs.statfsSync(dir);
    if (s.bavail * s.bsize < this.minFree) throw new Error(`남은 용량이 ${(this.minFree / 1e9).toFixed(0)}GB보다 적어 멈춥니다`);
  }

  /**
   * work(item) → true(만듦) | false(만들 필요 없었음·건너뜀). 만든 수가 limit에 닿으면 끝난다.
   * 던진 오류는 '이 파일 탓'이 아닌 것(용량·권한 등)이므로 전체를 멈춘다.
   */
  async each(items, work) {
    let done = 0, busyMs = 0, lastLine = Date.now();
    for (const item of items) {
      if (this.made >= this.limit) break;
      await this.waitTurn();
      const t = Date.now();
      const made = await work(item);
      done++;
      if (made) {
        this.made++;
        await this.nap(this.pauseMs);
      }
      busyMs += Date.now() - t;
      if (Date.now() - lastLine >= 60_000) {
        lastLine = Date.now();
        const left = Math.min(items.length - done, this.limit - this.made);
        const per = busyMs / done;
        log(`[${this.name}] 만든 수 ${this.made} · 남은 수 ${left} · 하나에 ${Math.round(per)}ms(쉼 포함) · 남은 작업 시간 약 ${fmtTime(left * per)}`);
      }
    }
  }
}

/** 한 줄에 하나씩 적는 JSONL 기록(다시 시도하지 않을 것들). */
export class SkipList {
  constructor(file, dry) {
    this.file = path.join(DATA, 'fix-logs', file);
    this.dry = dry;
    this.rows = new Map();
    let text = '';
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (const line of text.split('\n')) {
      try { const r = JSON.parse(line); this.rows.set(r.id, r); } catch { /* 빈 줄·끊긴 줄 */ }
    }
  }
  get(id) { return this.rows.get(id); }
  add(row) {
    this.rows.set(row.id, row);
    if (this.dry) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, JSON.stringify({ ...row, at: kst() }) + '\n');
  }
}

/** 공유 → 개인, 각각 최근 것부터. 목록만 읽고 DB는 바로 닫는다. */
export function readMedia(where = '1=1') {
  const db = new Database(path.join(DATA, 'peanut-family.db'), { readonly: true, fileMustExist: true });
  try {
    db.pragma('busy_timeout = 10000');
    return db.prepare(`SELECT id, filename, source, type, visibility, uploaderId, substr(createdAt, 1, 4) AS year
      FROM media WHERE ${where} ORDER BY (visibility = 'shared') DESC, createdAt DESC, id DESC`).all();
  } finally {
    db.close();
  }
}

/** 원본이 있어야 할 앱의 폴더가 통째로 안 보이면(마운트 빠짐 등) '파일 없음'으로 잘못 적지 않도록 먼저 멈춘다. */
export function requireDirs(rows, sub) {
  for (const source of new Set(rows.map(r => (r.source === 'peanut' ? 'peanut' : 'local')))) {
    const dir = dataDirOf(source);
    if (!dir || !fs.existsSync(path.join(dir, sub))) throw new Error(`${source} 쪽 ${sub} 폴더가 보이지 않습니다(PEANUT_DATA_DIR·마운트 확인)`);
  }
}

export async function main(run, body) {
  try {
    await run.lock();
    await body();
  } catch (e) {
    if (e instanceof Stop) {
      log(`[${run.name}] 멈춤 신호를 받아 끝냄 — 만든 수 ${run.made}. 다시 켜면 남은 것부터 합니다`);
      process.exitCode = 130;
    } else {
      // 오류 문구에 파일 경로가 들어갈 수 있어 코드만 남긴다
      log(`[${run.name}] 멈춤: ${e.code ? `${e.code} (${e.syscall ?? '-'})` : e.message}`);
      process.exitCode = 1;
    }
  } finally {
    run.unlock();
  }
}
