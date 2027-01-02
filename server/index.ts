import Fastify from 'fastify';
import fastifyCompress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyRateLimit from '@fastify/rate-limit';
import path from 'path';
import fs from 'fs';
import zlib from 'node:zlib';
import { registerAuthRoutes } from './auth.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerAlbumRoutes } from './routes/album.js';
import { registerTripPlanRoutes } from './routes/trip-plan.js';
import { registerInteractionRoutes } from './routes/interaction.js';
import { registerUserRoutes } from './routes/user.js';
import { registerPushRoutes } from './push.js';
import { registerCalendarRoutes } from './routes/calendar.js';
import { registerTodoRoutes } from './routes/todo.js';
import { registerNoteRoutes } from './routes/note.js';
import { registerLlmRoutes } from './routes/llm.js';
import { registerBabyRoutes } from './routes/baby.js';
import { registerHomeRoutes } from './routes/home.js';
import { registerAppRoutes } from './routes/app.js';
import { registerBackupRoutes } from './routes/backup.js';
import { registerImmigrationRoutes } from './routes/immigration.js';
import { registerLedgerRoutes } from './routes/ledger.js';
import { registerMartRoutes } from './routes/mart.js';
import { registerKingRoutes } from './routes/king.js';
import { registerMoodRoutes } from './routes/mood.js';
import { registerHousingRoutes } from './routes/housing.js';
import { registerHouseTourRoutes } from './routes/house-tour.js';
import { registerDocsRoutes } from './routes/docs.js';
import { registerCookingRoutes } from './routes/cooking.js';
import { registerMediaNoteRoutes } from './routes/media-notes.js';
import { registerMediaPlaceRoutes } from './routes/media-places.js';
import { registerMovesRoutes } from './routes/moves.js';
import { registerTimelineRoutes } from './routes/timeline.js';
import { registerTravelLogRoutes } from './routes/travel-logs.js';
import { registerStoryRouteRoutes } from './routes/story-route.js';
import { registerStoryTileRoutes } from './routes/story-tiles.js';
import { startHealthCheck } from './llm-health.js';
import { startCalendarNotifyScheduler } from './calendar-notify.js';
import { startNoteNudgeScheduler } from './notes-notify.js';
import { discardPendingUploadPushes, getQueueStatus } from './upload-queue.js';
import db from './db.js';

// Node 20 기본 requestTimeout(5분)은 국제망 대용량 영상 업로드를 강제 종료시키므로 해제한다.
const app = Fastify({
  logger: {
    serializers: {
      // Fastify 기본 요청 기록과 같되, 파일 탭(/api/docs) 주소의 쿼리(폴더 이름·검색어·커서)는 남기지 않는다.
      req(req) {
        const r = req as typeof req & { host?: string; ip?: string };
        const url = String(req.url ?? '');
        return {
          method: req.method,
          url: url.startsWith('/api/docs') ? url.split('?')[0] : url,
          version: req.headers?.['accept-version'] as string | undefined,
          host: r.host,
          remoteAddress: r.ip,
          remotePort: req.socket ? req.socket.remotePort : undefined,
        };
      },
    },
  },
  requestTimeout: 0,
});

// 플러그인 등록
await app.register(fastifyCors, { origin: true, credentials: true });
await app.register(fastifyCookie);
await app.register(fastifyCompress, {
  global: true,
  globalDecompression: false,
  threshold: 1024,
  encodings: ['br', 'gzip', 'deflate'],
  zlibOptions: { level: 5 },
  brotliOptions: { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } },
  // JSON·JS·CSS·HTML·SVG 등 텍스트 계열만 압축한다. 이미지·영상·HLS·octet-stream·Range(206)은 제외.
  customTypes: /^(?:text\/(?:html|css|plain|javascript|xml)|application\/(?:javascript|manifest\+json|json)|image\/svg\+xml)(?:;|$)/i,
});
await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024 * 1024 } }); // 10GB
// 청크 업로드용 raw 바이너리 스트림 파서 (메모리 버퍼링 없이 디스크로 직행)
app.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
  done(null, payload);
});
// 공개/민감 엔드포인트 남용 방지(라우트별 opt-in). 일반 미디어 라우트엔 영향 없음.
// 주의: 리버스 프록시가 모든 외부 클라를 동일 내부 IP로 합쳐 보내 IP 기반 키는 사실상 전역이다.
// 그래서 핫한 /api/auth/token은 IP 플러그인 대신 auth.ts에서 토큰별로 직접 제한한다.
await app.register(fastifyRateLimit, { global: false });

// 캐시 제어
app.addHook('onSend', (request, reply, _payload, done) => {
  // 사진·영상 라우트가 직접 정한 캐시(파일명이 UUID라 1년 immutable)는 덮지 않는다.
  // 그 밖의 API(목록·댓글 등 데이터)는 매번 새로 받는다.
  if (request.url.startsWith('/api/') && !reply.hasHeader('Cache-Control')) {
    reply.header('Cache-Control', 'no-store');
    const prevVary = reply.getHeader('Vary');
    if (!prevVary) {
      reply.header('Vary', 'Cookie');
    } else if (!String(prevVary).toLowerCase().includes('cookie')) {
      reply.header('Vary', `${prevVary}, Cookie`);
    }
  }
  if (request.url === '/sw.js') {
    reply.header('Cache-Control', 'no-cache, no-store');
  }
  done();
});

// API 라우트 등록
registerAuthRoutes(app);
registerMediaRoutes(app);
registerAlbumRoutes(app);
registerTripPlanRoutes(app);
registerInteractionRoutes(app);
registerUserRoutes(app);
registerPushRoutes(app);
registerCalendarRoutes(app);
registerTodoRoutes(app);
registerNoteRoutes(app);
registerLlmRoutes(app);
registerBabyRoutes(app);
registerMartRoutes(app);
registerKingRoutes(app);
registerMoodRoutes(app);
registerHomeRoutes(app);
registerAppRoutes(app);
registerBackupRoutes(app);
registerImmigrationRoutes(app);
registerLedgerRoutes(app);
registerHousingRoutes(app);
registerHouseTourRoutes(app);
registerDocsRoutes(app);
registerCookingRoutes(app);
registerMediaNoteRoutes(app);
registerMediaPlaceRoutes(app);
registerMovesRoutes(app);
registerTimelineRoutes(app);
registerTravelLogRoutes(app);
registerStoryRouteRoutes(app);
registerStoryTileRoutes(app);

// SPA 정적 파일 서빙 (production)
const publicDir = path.resolve('dist/public');
if (fs.existsSync(publicDir)) {
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    cacheControl: false,
    // assets/는 빌드 때 파일명에 해시가 붙어 배포마다 주소가 바뀐다 → 1년 캐시해도 새 코드가 바로 적용된다.
    // index.html·sw.js·manifest 등 이름이 고정된 파일은 매번 서버에 확인(안 바뀌었으면 304)한다.
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  // SPA fallback: API가 아닌 모든 요청을 index.html로
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      reply.code(404).send({ error: 'Not found' });
    } else {
      reply.sendFile('index.html');
    }
  });
}

// 임시 파일 정리 (30분마다) - DB에 없는 고아 파일 삭제

function cleanupOrphanFiles() {
  const originalsDir = path.resolve('data/originals');
  const thumbsDir = path.resolve('data/thumbnails');
  const hlsDir = path.resolve('data/hls');
  if (!fs.existsSync(originalsDir)) return;

  const dbFiles = new Set(
    (db.prepare('SELECT filename FROM media').all() as { filename: string }[]).map(r => r.filename)
  );

  // DB 등록은 처리 큐가 변환을 끝낸 뒤에 한다 → 대기·처리 중인 원본은 30분이 넘어도 고아가 아니다
  const { current, queue } = getQueueStatus();
  const pendingFiles = new Set(queue.map(q => q.filename));
  if (current) pendingFiles.add(current.filename);

  const now = Date.now();
  const THIRTY_MIN = 30 * 60 * 1000;

  for (const file of fs.readdirSync(originalsDir)) {
    if (dbFiles.has(file) || pendingFiles.has(file)) continue;

    const filePath = path.join(originalsDir, file);
    const stat = fs.statSync(filePath);

    if (now - stat.mtimeMs > THIRTY_MIN) {
      fs.unlinkSync(filePath);
      const thumbPath = path.join(thumbsDir, file + '.webp');
      if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
      const hlsPath = path.join(hlsDir, file);
      if (fs.existsSync(hlsPath)) fs.rmSync(hlsPath, { recursive: true });
      console.log('Cleaned orphan file:', file);
    }
  }

  if (fs.existsSync(hlsDir)) {
    for (const dir of fs.readdirSync(hlsDir)) {
      if (!dbFiles.has(dir) && !fs.existsSync(path.join(originalsDir, dir))) {
        fs.rmSync(path.join(hlsDir, dir), { recursive: true });
        console.log('Cleaned orphan HLS dir:', dir);
      }
    }
  }
}

// 고아 파일 정리(미디어 테이블에 없는 originals 삭제). 이관 중에는 '복사됐지만 아직 INSERT 안 된'
// 파일을 고아로 오인해 지우므로 기본 비활성. 이관 완료 후 env로 재활성 가능.
if (process.env.ENABLE_ORPHAN_CLEANUP === 'true') {
  setInterval(cleanupOrphanFiles, 30 * 60 * 1000);
} else {
  console.log('[Cleanup] Orphan file cleanup disabled (set ENABLE_ORPHAN_CLEANUP=true to enable)');
}

// LLM Health Check 시작 (active config 있으면 5초 주기)
startHealthCheck();

// 캘린더 미리 알림 / 오늘·내일 요약 스케줄러 시작 (1분 주기)
startCalendarNotifyScheduler();

// 한 줄 기록 21:00 KST 밤 알림 스케줄러 시작 (1분 주기)
startNoteNudgeScheduler();

const port = parseInt(process.env.PORT || '2290');
await app.listen({ port, host: '0.0.0.0' });
console.log(`Server running on port ${port}`);

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, () => {
    discardPendingUploadPushes(sig);
    const forceExit = setTimeout(() => process.exit(0), 5000);
    forceExit.unref?.();
    app.close().finally(() => process.exit(0));
  });
}
