import fs from 'fs';
import jwt from 'jsonwebtoken';
import db from './db.js';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri: string;
}

export interface FcmTokenRow {
  id: number;
  userId: number;
  token: string;
}

export interface FcmSendResult {
  sent: number;
  failed: number;
  total: number;
}

interface FcmErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      '@type'?: string;
      errorCode?: string;
      fieldViolations?: Array<{ field?: string; description?: string }>;
    }>;
  };
}

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000; // 만료 5분 전까지 캐시

export function maskFcmToken(token: string): string {
  return token.slice(0, 8);
}

function loadServiceAccount(): ServiceAccount | null {
  const keyPath = (process.env.FCM_SERVICE_ACCOUNT_PATH || '').trim();
  if (!keyPath) {
    console.log('[FCM] disabled (FCM_SERVICE_ACCOUNT_PATH not set)');
    return null;
  }
  if (!fs.existsSync(keyPath)) {
    console.log('[FCM] disabled (service account file not found)');
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(keyPath, 'utf-8')) as Partial<ServiceAccount>;
    if (
      typeof raw.project_id !== 'string' || !raw.project_id.trim() ||
      typeof raw.client_email !== 'string' || !raw.client_email.trim() ||
      typeof raw.private_key !== 'string' || !raw.private_key.trim()
    ) {
      console.warn('[FCM] disabled (invalid service account schema)');
      return null;
    }
    const projectId = raw.project_id.trim();
    console.log(`[FCM] enabled (project=${projectId})`);
    return {
      project_id: projectId,
      client_email: raw.client_email.trim(),
      private_key: raw.private_key,
      token_uri: typeof raw.token_uri === 'string' && raw.token_uri.trim()
        ? raw.token_uri.trim()
        : OAUTH_TOKEN_URL,
    };
  } catch {
    console.warn('[FCM] disabled (failed to load service account file)');
    return null;
  }
}

const serviceAccount = loadServiceAccount();

export function isFcmEnabled(): boolean {
  return serviceAccount !== null;
}

let cachedToken: { accessToken: string; refreshAtMs: number } | null = null;
let tokenInFlight: Promise<string> | null = null;

async function getAccessToken(sa: ServiceAccount, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedToken && Date.now() < cachedToken.refreshAtMs) {
    return cachedToken.accessToken;
  }
  if (forceRefresh) {
    cachedToken = null;
  }
  if (tokenInFlight) return tokenInFlight;

  tokenInFlight = (async () => {
    const assertion = jwt.sign(
      { scope: FCM_SCOPE },
      sa.private_key,
      {
        algorithm: 'RS256',
        issuer: sa.client_email,
        audience: sa.token_uri,
        expiresIn: '1h',
      },
    );

    const res = await fetch(sa.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!res.ok) {
      throw new Error(`OAuth token exchange failed (HTTP ${res.status})`);
    }

    const data = await res.json() as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      throw new Error('OAuth token response missing access_token');
    }

    const expiresInSec = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
    const ttlMs = Math.max(0, expiresInSec * 1000 - TOKEN_REFRESH_MARGIN_MS);
    cachedToken = {
      accessToken: data.access_token,
      refreshAtMs: Date.now() + ttlMs,
    };
    return data.access_token;
  })().finally(() => {
    tokenInFlight = null;
  });

  return tokenInFlight;
}

export function buildFcmMessage(
  token: string,
  title: string,
  body: string,
  url = '/',
  tag = 'notification',
) {
  const safeUrl = url || '/';
  const safeTag = tag || 'notification';
  return {
    message: {
      token,
      notification: {
        title: title || '땅콩패밀리',
        body: body || '',
      },
      data: {
        url: safeUrl,
        tag: safeTag,
      },
      android: {
        priority: 'HIGH' as const,
        notification: {
          channel_id: 'default',
          tag: safeTag,
          icon: 'ic_stat_peanut',
          color: '#A54B22',
        },
      },
    },
  };
}

export function buildFcmDataMessage(
  token: string,
  data: Record<string, string>,
) {
  return {
    message: {
      token,
      data,
      android: {
        priority: 'HIGH' as const,
      },
    },
  };
}

export function classifyFcmError(
  status: number,
  payload: FcmErrorPayload | null,
): { shouldDelete: boolean; reason: string } {
  const err = payload?.error;
  const errStatus = typeof err?.status === 'string' ? err.status : '';
  const errMessage = typeof err?.message === 'string' ? err.message : '';
  const details = Array.isArray(err?.details) ? err.details : [];

  let fcmErrorCode = '';
  let hasTokenFieldViolation = false;
  for (const d of details) {
    if (typeof d?.errorCode === 'string' && !fcmErrorCode) {
      fcmErrorCode = d.errorCode;
    }
    if (Array.isArray(d?.fieldViolations)) {
      for (const fv of d.fieldViolations) {
        if (fv?.field === 'message.token') {
          hasTokenFieldViolation = true;
        }
      }
    }
  }

  const reason = fcmErrorCode || errStatus || `HTTP_${status}`;

  // 404 UNREGISTERED → 만료/삭제된 토큰 정리
  if (status === 404 && fcmErrorCode === 'UNREGISTERED') {
    return { shouldDelete: true, reason };
  }

  // 토큰 문제로 인한 400 INVALID_ARGUMENT → 잘못된 토큰 정리
  if (status === 400 && (errStatus === 'INVALID_ARGUMENT' || fcmErrorCode === 'INVALID_ARGUMENT')) {
    const lowerMsg = errMessage.toLowerCase();
    const isTokenProblem =
      hasTokenFieldViolation ||
      lowerMsg.includes('registration token') ||
      lowerMsg.includes('not a valid fcm') ||
      lowerMsg.includes('invalid token');
    if (isTokenProblem) {
      return { shouldDelete: true, reason: `${reason}:token` };
    }
  }

  return { shouldDelete: false, reason };
}

async function sendRawPayload(
  sa: ServiceAccount,
  accessToken: string,
  row: FcmTokenRow,
  bodyJson: string,
): Promise<boolean> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;

  const post = (token: string) =>
    fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: bodyJson,
    });

  try {
    let res = await post(accessToken);
    if (res.status === 401) {
      // 캐시된 access token이 조기 만료/폐기된 경우 1회 재발급 후 재시도
      const refreshed = await getAccessToken(sa, true);
      res = await post(refreshed);
    }

    if (res.ok) return true;

    const errPayload = await res.json().catch(() => null) as FcmErrorPayload | null;
    const { shouldDelete, reason } = classifyFcmError(res.status, errPayload);
    if (shouldDelete) {
      db.prepare('DELETE FROM fcm_tokens WHERE id = ?').run(row.id);
      console.warn(`[FCM] removed dead token=${maskFcmToken(row.token)} user=${row.userId} status=${res.status} reason=${reason}`);
    } else {
      console.warn(`[FCM] send failed token=${maskFcmToken(row.token)} user=${row.userId} status=${res.status} reason=${reason}`);
    }
    return false;
  } catch (err: any) {
    console.warn(`[FCM] network error token=${maskFcmToken(row.token)} user=${row.userId} msg=${err?.message || 'unknown'}`);
    return false;
  }
}

async function sendOne(
  sa: ServiceAccount,
  accessToken: string,
  row: FcmTokenRow,
  title: string,
  body: string,
  url: string,
  tag: string,
): Promise<boolean> {
  const bodyJson = JSON.stringify(buildFcmMessage(row.token, title, body, url, tag));
  return sendRawPayload(sa, accessToken, row, bodyJson);
}

export async function sendFcmToRows(
  rows: FcmTokenRow[],
  title: string,
  body: string,
  url = '/',
  tag = 'notification',
): Promise<FcmSendResult> {
  if (!serviceAccount || rows.length === 0) {
    return { sent: 0, failed: 0, total: 0 };
  }

  let accessToken: string;
  try {
    accessToken = await getAccessToken(serviceAccount);
  } catch (err: any) {
    const userCount = new Set(rows.map(r => r.userId)).size;
    console.error(`[FCM] access token error users=${userCount} ok=0 fail=${rows.length}: ${err?.message || 'unknown'}`);
    return { sent: 0, failed: rows.length, total: rows.length };
  }

  const results = await Promise.all(
    rows.map(row => sendOne(serviceAccount, accessToken, row, title, body, url, tag)),
  );

  let sent = 0;
  let failed = 0;
  for (const ok of results) {
    if (ok) sent++;
    else failed++;
  }

  const userCount = new Set(rows.map(r => r.userId)).size;
  console.log(`[FCM] users=${userCount} ok=${sent} fail=${failed}`);
  return { sent, failed, total: rows.length };
}

export function sendFcmToUser(
  userId: number,
  title: string,
  body: string,
  url = '/',
  tag = 'notification',
): Promise<FcmSendResult> {
  if (!serviceAccount) return Promise.resolve({ sent: 0, failed: 0, total: 0 });
  const rows = db.prepare('SELECT id, userId, token FROM fcm_tokens WHERE userId = ?').all(userId) as FcmTokenRow[];
  return sendFcmToRows(rows, title, body, url, tag);
}

export function sendFcmToOthers(
  excludeUserId: number,
  title: string,
  body: string,
  url = '/',
  tag = 'notification',
): Promise<FcmSendResult> {
  if (!serviceAccount) return Promise.resolve({ sent: 0, failed: 0, total: 0 });
  const rows = db.prepare('SELECT id, userId, token FROM fcm_tokens WHERE userId != ?').all(excludeUserId) as FcmTokenRow[];
  return sendFcmToRows(rows, title, body, url, tag);
}

export async function sendFcmDataToRows(
  rows: FcmTokenRow[],
  data: Record<string, string>,
): Promise<FcmSendResult> {
  if (!serviceAccount || rows.length === 0) {
    return { sent: 0, failed: 0, total: 0 };
  }

  let accessToken: string;
  try {
    accessToken = await getAccessToken(serviceAccount);
  } catch (err: any) {
    const userCount = new Set(rows.map(r => r.userId)).size;
    console.error(`[FCM] access token error (data) users=${userCount} ok=0 fail=${rows.length}: ${err?.message || 'unknown'}`);
    return { sent: 0, failed: rows.length, total: rows.length };
  }

  const results = await Promise.all(
    rows.map(row => sendRawPayload(serviceAccount, accessToken, row, JSON.stringify(buildFcmDataMessage(row.token, data)))),
  );

  let sent = 0;
  let failed = 0;
  for (const ok of results) {
    if (ok) sent++;
    else failed++;
  }

  const userCount = new Set(rows.map(r => r.userId)).size;
  console.log(`[FCM] data users=${userCount} ok=${sent} fail=${failed}`);
  return { sent, failed, total: rows.length };
}

export function sendFcmDataToUser(
  userId: number,
  data: Record<string, string>,
): Promise<FcmSendResult> {
  if (!serviceAccount) return Promise.resolve({ sent: 0, failed: 0, total: 0 });
  const rows = db.prepare('SELECT id, userId, token FROM fcm_tokens WHERE userId = ?').all(userId) as FcmTokenRow[];
  return sendFcmDataToRows(rows, data);
}

export function sendFcmToAll(
  title: string,
  body: string,
  url = '/',
  tag = 'notification',
): Promise<FcmSendResult> {
  if (!serviceAccount) return Promise.resolve({ sent: 0, failed: 0, total: 0 });
  const rows = db.prepare('SELECT id, userId, token FROM fcm_tokens').all() as FcmTokenRow[];
  return sendFcmToRows(rows, title, body, url, tag);
}
