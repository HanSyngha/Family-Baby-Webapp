// 옛 사진·영상의 파생본(그리드 640, 뷰어 1280, 영상 640 포스터)을 밤에 미리 만들어 둔다.
// 만드는 설정은 server/derivatives.ts의 ensureDerivative와 똑같아야 한다 — 그쪽을 바꾸면 여기도 바꿀 것.
// DB는 읽기만 하고, 파일은 이 앱의 data/derivatives 에만 더한다(원본·기존 파일은 건드리지 않음).
//
// 컨테이너의 /app 에서(실행 이미지에는 scripts/가 없어 폴더를 붙여 따로 띄운다):
//   docker compose run -d --rm --no-deps -v "$PWD/scripts:/app/scripts:ro" peanut-family \
//     node scripts/prewarm_derivatives.mjs --window 01:00-08:00
// 옵션: --window HH:MM-HH:MM(KST) --max-load 2.5 --pause-ms 300 --min-free-gb 50 --limit N(파일 수가 아니라 사진·영상 수) --dry-run
// 멈추기: data/prewarm-hold 파일을 만들면 쉬고, 지우면 이어 간다. 중간에 꺼도 다시 켜면 남은 것부터 한다.
// 못 만든 원본은 data/fix-logs/prewarm-failed.jsonl 에 적고 다시 시도하지 않는다(다시 하려면 그 줄을 지운다).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import sharp from 'sharp';
import { COMMON_OPTIONS, DATA, NightRun, PEANUT, SkipList, dataDirOf, log, main, readMedia, requireDirs } from './night-common.mjs';

const { values } = parseArgs({ options: COMMON_OPTIONS });
if (values.help) {
  console.log('쓰는 법은 이 파일 맨 위 설명을 보세요.');
  process.exit(0);
}

const execFileAsync = promisify(execFile);
const DERIV_DIR = path.join(DATA, 'derivatives');
const TMP_PREFIX = '.prewarm-';
const widthsOf = type => (type === 'video' ? [640] : [640, 1280]);

sharp.concurrency(1);
sharp.cache(false);

// 두 폭을 한 번 디코드로 만들지 않는 까닭: sharp는 폭마다 JPEG를 다른 배율로 줄여 읽으므로
// 하나로 합치면 서버가 만드는 것과 결과가 달라진다. 따로 만들면 바이트까지 같다.
async function render(original, type, width) {
  if (type !== 'video') {
    return sharp(original, { failOn: 'none' })
      .rotate()
      .resize(width, width, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
  }
  const frame = path.join(os.tmpdir(), `prewarm-${process.pid}.png`);
  try {
    await execFileAsync('ffmpeg', ['-nostdin', '-y', '-threads', '1', '-i', original, '-vframes', '1', '-vf', `scale=${width}:-2`, frame],
      { maxBuffer: 32 * 1024 * 1024, timeout: 180_000 });
    return await sharp(frame).webp({ quality: 82, effort: 4 }).toBuffer();
  } finally {
    fs.rmSync(frame, { force: true });
  }
}

const run = new NightRun('파생본', values);
await main(run, async () => {
  const failed = new SkipList('prewarm-failed.jsonl', run.dry);
  if (!run.dry) fs.mkdirSync(DERIV_DIR, { recursive: true });

  const have = new Set();
  for (const dir of [DERIV_DIR, PEANUT && path.join(PEANUT, 'derivatives')]) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (dir === DERIV_DIR && f.startsWith(TMP_PREFIX)) { if (!run.dry) fs.rmSync(path.join(dir, f), { force: true }); }   // 지난번에 끊긴 찌꺼기
      else have.add(dir === DERIV_DIR ? f : `peanut/${f}`);
    }
  }
  const exists = (row, w) => {
    const name = `${row.filename}.${w}.webp`;
    return have.has(name) || (row.source === 'peanut' && have.has(`peanut/${name}`));
  };

  const count = { shared: [0, 0], private: [0, 0] };
  let knownBad = 0;
  const seen = new Set();
  const todo = readMedia("type IN ('image', 'video')").filter(row => {
    if (seen.has(row.filename)) return false;
    seen.add(row.filename);
    if (widthsOf(row.type).every(w => exists(row, w))) return false;
    if (failed.get(row.id)) { knownBad++; return false; }
    count[row.visibility === 'shared' ? 'shared' : 'private'][row.type === 'video' ? 1 : 0]++;
    return true;
  });
  log(`[파생본] 만들 것: 공유 사진 ${count.shared[0]}·영상 ${count.shared[1]}, 개인 사진 ${count.private[0]}·영상 ${count.private[1]} (전에 실패해 건너뛰는 것 ${knownBad})`);
  if (run.dry || !todo.length) return;
  requireDirs(todo, 'originals');

  let files = 0, bytes = 0, failures = 0;
  await run.each(todo, async row => {
    run.checkFree(DERIV_DIR);
    const original = path.join(dataDirOf(row.source), 'originals', row.filename);
    let made = false;
    for (const width of widthsOf(row.type)) {
      const out = path.join(DERIV_DIR, `${row.filename}.${width}.webp`);
      if (exists(row, width) || fs.existsSync(out)) continue;   // 그사이 서버가 만들었을 수도 있다
      let webp;
      try {
        webp = await render(original, row.type, width);
      } catch (e) {
        if (run.stopping) return false;   // 멈추느라 ffmpeg가 끊긴 것은 원본 탓이 아니다
        if (['ENOSPC', 'ENOMEM', 'EMFILE', 'ENOENT'].includes(e.code)) throw e;   // ENOENT = ffmpeg가 없음
        const why = !fs.existsSync(original) ? '원본 파일 없음' : e.killed ? '시간 초과' : '열 수 없는 원본';
        failed.add({ id: row.id, type: row.type, width, reason: why });
        failures++;
        return made;
      }
      const tmp = path.join(DERIV_DIR, `${TMP_PREFIX}${Math.random().toString(36).slice(2)}.tmp`);
      try {
        fs.writeFileSync(tmp, webp);
        fs.renameSync(tmp, out);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      files++; bytes += webp.length; made = true;
    }
    return made;
  });
  log(`[파생본] 끝: 사진·영상 ${run.made}개에서 파일 ${files}개(${(bytes / 1e6).toFixed(1)}MB)를 만듦, 실패 ${failures}`);
});
