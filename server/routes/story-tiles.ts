import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { authenticate } from '../auth.js';

// 우리 이야기 3D 지도의 위성 사진·고도 타일. NAS 데이터 폴더에 미리 받아 둔 공개 자료를 내준다(바깥 서버를 부르지 않는다).
const TILE_DIR = path.resolve('data', 'story-tiles');
const EXT = { sat: 'webp', dem: 'png' } as const;

export async function registerStoryTileRoutes(app: FastifyInstance) {
  app.get('/api/story-tiles/manifest.json', { preHandler: [authenticate], logLevel: 'warn' }, async (_request, reply) => {
    const text = await fs.promises.readFile(path.join(TILE_DIR, 'manifest.json'), 'utf8').catch(() => null);
    if (!text) return reply.code(404).send({ error: 'Not found' });
    return reply.type('application/json').header('Cache-Control', 'private, max-age=3600').send(text);
  });

  // 지역 경계(시군구·해외 주/도). scripts/story-map/build_regions.mjs가 만든 파일을 그대로 내준다.
  app.get('/api/story-tiles/regions.json', { preHandler: [authenticate], logLevel: 'warn' }, async (_request, reply) => {
    const text = await fs.promises.readFile(path.join(TILE_DIR, 'regions.json'), 'utf8').catch(() => null);
    if (!text) return reply.code(404).send({ error: 'Not found' });
    return reply.type('application/json').header('Cache-Control', 'private, max-age=86400').send(text);
  });

  app.get('/api/story-tiles/:kind/:z/:x/:file', { preHandler: [authenticate], logLevel: 'warn' }, async (request, reply) => {
    const { kind, z, x, file } = request.params as { kind: string; z: string; x: string; file: string };
    const ext = Object.hasOwn(EXT, kind) ? EXT[kind as keyof typeof EXT] : null;
    const [y, fileExt, ...rest] = file.split('.');
    if (!ext || fileExt !== ext || rest.length || ![z, x, y].every(v => /^\d{1,5}$/.test(v))) {
      return reply.code(404).send({ error: 'Not found' });
    }
    const buf = await fs.promises.readFile(path.join(TILE_DIR, kind, z, x, `${y}.${ext}`)).catch(() => null);
    if (!buf) return reply.code(404).send({ error: 'Not found' });
    return reply.type(`image/${ext}`).header('Cache-Control', 'private, max-age=31536000, immutable').send(buf);
  });
}
