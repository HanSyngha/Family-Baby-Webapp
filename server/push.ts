import type { FastifyInstance } from 'fastify';
import webPush from 'web-push';
import { authenticate } from './auth.js';
import db from './db.js';
import { maskFcmToken, sendFcmToAll, sendFcmToOthers, sendFcmToUser } from './fcm.js';

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const BASE_URL = process.env.BASE_URL || 'http://localhost:2230';

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webPush.setVapidDetails(BASE_URL, VAPID_PUBLIC, VAPID_PRIVATE);
}

export function registerPushRoutes(app: FastifyInstance) {
  // VAPID 공개키 반환 (클라이언트 구독용)
  app.get('/api/push/vapid-key', async () => {
    return { key: VAPID_PUBLIC };
  });

  // 구독 등록
  app.post('/api/push/subscribe', { preHandler: authenticate }, async (request) => {
    const userId = (request as any).user.userId;
    const { endpoint, keys } = request.body as { endpoint: string; keys: { p256dh: string; auth: string } };

    db.prepare('INSERT OR REPLACE INTO push_subscriptions (userId, endpoint, keys) VALUES (?, ?, ?)').run(userId, endpoint, JSON.stringify(keys));
    return { ok: true };
  });

  // 구독 해제
  app.post('/api/push/unsubscribe', { preHandler: authenticate }, async (request) => {
    const { endpoint } = request.body as { endpoint: string };
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    return { ok: true };
  });

  // FCM 토큰 등록/갱신 (안드로이드 네이티브 앱)
  app.post('/api/push/fcm', { preHandler: authenticate }, async (request, reply) => {
    const userId = (request as any).user.userId;
    const body = (request.body as { token?: unknown; deviceName?: unknown } | undefined) || {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!token || token.length > 4096) {
      return reply.code(400).send({ error: 'Invalid token' });
    }
    const deviceName = typeof body.deviceName === 'string' && body.deviceName.trim()
      ? body.deviceName.trim().slice(0, 80)
      : null;

    db.prepare(`
      INSERT INTO fcm_tokens (userId, token, deviceName, createdAt, lastSeenAt)
      VALUES (?, ?, ?, datetime('now', '+9 hours'), datetime('now', '+9 hours'))
      ON CONFLICT(token) DO UPDATE SET
        userId = excluded.userId,
        deviceName = COALESCE(excluded.deviceName, fcm_tokens.deviceName),
        lastSeenAt = datetime('now', '+9 hours')
    `).run(userId, token, deviceName);
    console.log(`[FCM] register user=${userId} token=${maskFcmToken(token)}`);
    return { ok: true };
  });

  // FCM 토큰 삭제
  app.delete('/api/push/fcm', { preHandler: authenticate }, async (request, reply) => {
    const userId = (request as any).user.userId;
    const body = (request.body as { token?: unknown } | undefined) || {};
    const query = (request.query as { token?: unknown } | undefined) || {};
    const headerToken = request.headers['x-fcm-token'];
    const rawToken = typeof body.token === 'string'
      ? body.token
      : typeof query.token === 'string'
        ? query.token
        : typeof headerToken === 'string'
          ? headerToken
          : '';
    const token = rawToken.trim();
    if (!token) {
      return reply.code(400).send({ error: 'Token required' });
    }

    const res = db.prepare('DELETE FROM fcm_tokens WHERE token = ?').run(token);
    console.log(`[FCM] unregister user=${userId} token=${maskFcmToken(token)} deleted=${res.changes}`);
    return { ok: true };
  });

  // 나에게만 테스트 알림 발송 (웹 푸시 + FCM)
  app.post('/api/push/test', { preHandler: authenticate }, async (request) => {
    const userId = (request as any).user.userId;
    const title = '알림 테스트';
    const body = '땅콩패밀리 알림이 정상적으로 도착했어요!';
    const url = '/home';
    const tag = 'test';
    const [webRes, fcmRes] = await Promise.all([
      sendWebPushToUser(userId, title, body, url, tag),
      sendFcmToUser(userId, title, body, url, tag),
    ]);
    return { web: webRes.sent, fcm: fcmRes.sent };
  });
}

// 특정 사용자를 제외한 전체에게 알림 전송
export function sendPushToOthers(excludeUserId: number, title: string, body: string, url = '/', tag = 'notification') {
  if (VAPID_PUBLIC && VAPID_PRIVATE) {
    const subs = db.prepare('SELECT id, endpoint, keys FROM push_subscriptions WHERE userId != ?').all(excludeUserId) as any[];

    for (const sub of subs) {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: JSON.parse(sub.keys),
      };

      webPush.sendNotification(pushSubscription, JSON.stringify({ title, body, url, tag })).catch(() => {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
      });
    }
  }

  void sendFcmToOthers(excludeUserId, title, body, url, tag).catch((err) => {
    console.error('[FCM] sendPushToOthers error:', err?.message || err);
  });
}

// 전체 사용자에게 알림 전송 (예측 알림 등)
export function sendPushToAll(title: string, body: string, url = '/') {
  if (VAPID_PUBLIC && VAPID_PRIVATE) {
    const subs = db.prepare('SELECT id, endpoint, keys FROM push_subscriptions').all() as any[];

    for (const sub of subs) {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: JSON.parse(sub.keys),
      };

      webPush.sendNotification(pushSubscription, JSON.stringify({ title, body, url })).catch(() => {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
      });
    }
  }

  void sendFcmToAll(title, body, url, 'notification').catch((err) => {
    console.error('[FCM] sendPushToAll error:', err?.message || err);
  });
}

async function sendWebPushToUser(userId: number, title: string, body: string, url = '/', tag = 'notification') {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return { sent: 0, failed: 0, subs: 0 };

  const subs = db.prepare('SELECT id, endpoint, keys FROM push_subscriptions WHERE userId = ?').all(userId) as any[];
  let sent = 0;
  let failed = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      await webPush.sendNotification({ endpoint: sub.endpoint, keys: JSON.parse(sub.keys) }, JSON.stringify({ title, body, url, tag }));
      sent++;
    } catch (err: any) {
      failed++;
      console.warn(`[Push] user=${userId} sub=${sub.id} 실패 status=${err?.statusCode ?? '?'}`);
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
      }
    }
  }));
  return { sent, failed, subs: subs.length };
}

// 한 사람에게만 알림 전송 (이민 탭처럼 다른 사람에게 새면 안 되는 알림용).
// 구독이 만료(404/410)된 것만 지운다 — 일시적 네트워크 오류로 구독을 잃지 않게.
export async function sendPushToUser(userId: number, title: string, body: string, url = '/', tag = 'notification') {
  const [webRes, fcmRes] = await Promise.all([
    sendWebPushToUser(userId, title, body, url, tag),
    sendFcmToUser(userId, title, body, url, tag),
  ]);
  return {
    sent: webRes.sent + fcmRes.sent,
    failed: webRes.failed + fcmRes.failed,
    subs: webRes.subs + fcmRes.total,
  };
}

// 유저 이름 조회 헬퍼
export function getUserName(userId: number): string {
  const user = db.prepare('SELECT name FROM users WHERE id = ?').get(userId) as { name: string } | undefined;
  return user?.name || '누군가';
}
