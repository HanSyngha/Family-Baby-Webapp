import type { FastifyInstance } from 'fastify';
import { authenticate } from '../auth.js';
import db from '../db.js';
import { assertMediaAccess, resolveDataDir } from './media.js';
import { resolveAutoName, searchPlaces } from '../geo-places.js';
import {
  deleteManualMediaPlace,
  getOrResolveMediaPlace,
  getOrResolveMediaPlaceLite,
  isValidManualCoords,
  saveMediaPlace,
  type MediaRowForPlace,
  type SaveMediaPlaceInput,
} from '../places-service.js';

function loadMediaRow(idParam: string): MediaRowForPlace | null {
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = db
    .prepare(
      `SELECT id, uploaderId, filename, type, source, visibility, ownerId, takenAt, createdAt, width, height
       FROM media WHERE id = ?`,
    )
    .get(id) as MediaRowForPlace | undefined;
  return row ?? null;
}

export function registerMediaPlaceRoutes(app: FastifyInstance) {
  const auth = { preHandler: [authenticate] };

  // 단일 미디어 위치 조회 (미스캔이면 이번 1장만 EXIF/영상 태그 읽기 + 공유본이면 동일 촬영본 빌려오기)
  app.get('/api/media/:id/place', auth, async (request, reply) => {
    const { id } = request.params as { id: string };
    const media = loadMediaRow(id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    const user = (request as any).user as { userId: number; role: string };
    if (!assertMediaAccess({ visibility: media.visibility ?? undefined, ownerId: media.ownerId }, user, reply)) {
      return;
    }

    // ?lite=1: 위치만(뷰어가 사진을 넘길 때). 추천·같은 날 개수는 장소 시트가 열릴 때 lite 없이 받는다.
    if ((request.query as { lite?: string } | undefined)?.lite === '1') {
      return getOrResolveMediaPlaceLite(db, media, { resolveDataDir });
    }
    return getOrResolveMediaPlace(db, media, user.userId, { resolveDataDir });
  });

  // 단일 미디어 위치 저장/수정 (+ 같은 날 위치 없는 내 사진 일괄 적용 선택)
  app.put('/api/media/:id/place', auth, async (request, reply) => {
    const { id } = request.params as { id: string };
    const media = loadMediaRow(id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    const user = (request as any).user as { userId: number; role: string };
    if (!assertMediaAccess({ visibility: media.visibility ?? undefined, ownerId: media.ownerId }, user, reply)) {
      return;
    }

    const body = ((request.body as SaveMediaPlaceInput | undefined) || {}) as SaveMediaPlaceInput;
    const result = saveMediaPlace(db, media, user.userId, body);
    if (!result.ok) {
      return reply.code(result.status).send({ error: result.error });
    }
    return result.data;
  });

  // 수동 위치 삭제 (manual만 지운다)
  app.delete('/api/media/:id/place', auth, async (request, reply) => {
    const { id } = request.params as { id: string };
    const media = loadMediaRow(id);
    if (!media) return reply.code(404).send({ error: 'Not found' });
    const user = (request as any).user as { userId: number; role: string };
    if (!assertMediaAccess({ visibility: media.visibility ?? undefined, ownerId: media.ownerId }, user, reply)) {
      return;
    }

    const result = deleteManualMediaPlace(db, media.id);
    if (!result.ok) {
      return reply.code(result.status).send({ error: result.error });
    }
    return { ok: true, deleted: result.deleted };
  });

  // 오프라인 지명 검색 (places.tsv 앞부분 일치, 인구순 상위 10)
  app.get('/api/places/search', auth, async (request) => {
    const q = String((request.query as { q?: string }).q || '').trim();
    if (!q) return { items: [] };
    return { items: searchPlaces(q, 10) };
  });

  // 지도에서 핀을 찍거나 끌었을 때 오프라인 자동 지명 미리보기 (외부 지오코딩 금지)
  app.get('/api/places/reverse', auth, async (request, reply) => {
    const query = request.query as { lat?: string; lng?: string };
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (!isValidManualCoords(lat, lng)) {
      return reply.code(400).send({ error: '올바른 좌표가 아니에요' });
    }
    return { autoName: resolveAutoName(lat, lng) };
  });
}
