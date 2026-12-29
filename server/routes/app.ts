import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import path from 'path';
import fs from 'fs';
import { authenticate } from '../auth.js';
import { ADMIN_USER_IDS } from '../admins.js';

const DATA_DIR = path.resolve('data');
export const DEFAULT_PLAY_URL = 'https://play.google.com/store/apps/details?id=me.synology.syngha.peanutfamily';

function requireAdmin(request: FastifyRequest, reply: FastifyReply, done: () => void) {
  const userId = (request as any).user?.userId;
  if (typeof userId !== 'number' || !ADMIN_USER_IDS.includes(userId)) {
    reply.code(404).send({ error: 'Not found' });
    return;
  }
  done();
}

function isAllowedUrl(raw: string): boolean {
  return raw.startsWith('https://') || raw.startsWith('market://') || raw.startsWith('/');
}

/**
 * 안드로이드 앱 버전 및 업데이트 안내/강제 차단.
 * - GET /api/app/version : data/app-release.json 의 버전 정보 반환(없으면 versionCode 0 = 업데이트 없음)
 * - PUT /api/app/version : 관리자 전용 버전 정보 갱신(Play 게시 후 최소 버전 올리기용)
 * - GET /api/app/download : (구형) data/app-release.apk 스트리밍
 */
export function registerAppRoutes(app: FastifyInstance) {
  app.get('/api/app/version', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const file = path.join(DATA_DIR, 'app-release.json');
    if (fs.existsSync(file)) {
      try {
        const j = JSON.parse(fs.readFileSync(file, 'utf-8'));
        return {
          versionCode: Number(j.versionCode) || 0,
          versionName: String(j.versionName ?? ''),
          notes: String(j.notes ?? ''),
          url: String(j.url || DEFAULT_PLAY_URL),
          force: j.force !== false,
        };
      } catch { /* 형식 오류 시 아래 기본값 */ }
    }
    return { versionCode: 0, versionName: '', notes: '', url: DEFAULT_PLAY_URL, force: false };
  });

  app.put('/api/app/version', { preHandler: [authenticate, requireAdmin] }, async (request, reply) => {
    const body = (request.body || {}) as {
      versionCode?: unknown;
      versionName?: unknown;
      notes?: unknown;
      url?: unknown;
      force?: unknown;
    };

    const versionCode = Number(body.versionCode);
    if (!Number.isInteger(versionCode) || versionCode < 0) {
      return reply.code(400).send({ error: 'versionCode는 0 이상의 정수여야 합니다.' });
    }
    const versionName = String(body.versionName ?? '').trim().slice(0, 40);
    const notes = String(body.notes ?? '').trim().slice(0, 300);
    const url = body.url !== undefined && body.url !== null && String(body.url).trim() !== ''
      ? String(body.url).trim().slice(0, 500)
      : DEFAULT_PLAY_URL;
    if (!isAllowedUrl(url)) {
      return reply.code(400).send({ error: 'url은 https://, market:// 또는 / 로 시작해야 합니다.' });
    }
    const force = body.force === undefined ? true : Boolean(body.force);

    const payload = { versionCode, versionName, notes, url, force };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const file = path.join(DATA_DIR, 'app-release.json');
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
    console.log(`[App] version updated code=${versionCode} force=${force ? 1 : 0}`);
    return payload;
  });

  // APK 다운로드 (구형 — APK엔 비밀 없음, 인증은 앱 내부에서 처리)
  app.get('/api/app/download', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (_request, reply) => {
    const apk = path.join(DATA_DIR, 'app-release.apk');
    if (!fs.existsSync(apk)) return reply.code(404).send({ error: 'No APK' });
    const stat = fs.statSync(apk);
    reply.headers({
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': stat.size,
      'Content-Disposition': 'attachment; filename="peanut-family.apk"',
    });
    return reply.send(fs.createReadStream(apk));
  });
}
