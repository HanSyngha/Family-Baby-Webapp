import type { PluginListenerHandle } from '@capacitor/core';
import type {
  ActionPerformed,
  PushNotificationSchema,
  PushNotificationsPlugin,
  RegistrationError,
  Token,
} from '@capacitor/push-notifications';
import { api, type User } from '../api';
import { showToast } from '../components/ui/Toast';
import { isNativeApp } from './backup';

export type NativePushState = 'loading' | 'granted' | 'off';

const FCM_ASKED_KEY = 'fcm_permission_asked_v1';
const FCM_TOKEN_KEY = 'fcm_token_cache_v1';

let currentUserId: number | null = null;
let currentToken: string | null = readStoredToken();
let lastRegisteredKey: string | null = null;
let syncInFlight: { key: string; promise: Promise<void> } | null = null;
let nativePushState: NativePushState = isNativeApp ? 'loading' : 'off';
let listenersAttached = false;
let listenersPromise: Promise<boolean> | null = null;
let navigateHandler: ((url: string) => void) | null = null;
let pendingUrl: string | null = null;

const stateSubscribers = new Set<(state: NativePushState) => void>();

function readStoredToken(): string | null {
  try {
    const val = localStorage.getItem(FCM_TOKEN_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string) {
  try {
    localStorage.setItem(FCM_TOKEN_KEY, token);
  } catch { /* 사생활 보호 모드 등 무시 */ }
}

function clearStoredToken() {
  try {
    localStorage.removeItem(FCM_TOKEN_KEY);
  } catch { /* 무시 */ }
}

function hasAskedPermission(): boolean {
  try {
    return localStorage.getItem(FCM_ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

function markAskedPermission() {
  try {
    localStorage.setItem(FCM_ASKED_KEY, '1');
  } catch { /* 무시 */ }
}

function setNativePushState(next: NativePushState) {
  if (nativePushState === next) return;
  nativePushState = next;
  stateSubscribers.forEach(fn => fn(next));
}

// Capacitor 플러그인은 JS Proxy이므로 async 함수 반환값이나 Promise resolve 값으로
// 그대로 넘기면 런타임이 `.then()`을 호출해 `"PushNotifications.then()" is not implemented`
// 오류가 발생한다. 반드시 일반 객체로 감싸 반환한다.
async function loadPushPlugin(): Promise<{ plugin: PushNotificationsPlugin }> {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  return { plugin: PushNotifications };
}

function isRegisteredForUser(userId: number): boolean {
  if (lastRegisteredKey === null) return false;
  if (currentToken !== null) {
    return lastRegisteredKey === `${userId}:${currentToken}`;
  }
  return lastRegisteredKey.startsWith(`${userId}:`);
}

function normalizeNotificationUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/home';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/') return '/home';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      return path === '/' ? '/home' : path;
    }
  } catch { /* 잘못된 URL은 홈으로 */ }
  return '/home';
}

function dispatchNavigation(rawUrl: unknown) {
  const target = normalizeNotificationUrl(rawUrl);
  if (navigateHandler) {
    navigateHandler(target);
  } else {
    pendingUrl = target;
  }
}

async function syncTokenToServer(userId: number, token: string): Promise<void> {
  const key = `${userId}:${token}`;
  if (lastRegisteredKey === key) return;
  if (syncInFlight?.key === key) return syncInFlight.promise;

  const raw = (async () => {
    try {
      const deviceName = (navigator.userAgent || 'Android').slice(0, 60);
      await api.registerFcmToken(token, deviceName);
      if (currentUserId === userId) {
        lastRegisteredKey = key;
      }
    } catch (err) {
      // 네트워크 실패 시 다음 앱 실행/복귀에서 재시도
      console.warn('[FCM] registerFcmToken failed:', err);
    }
  })();

  const entry: { key: string; promise: Promise<void> } = { key, promise: raw };
  entry.promise = raw.finally(() => {
    if (syncInFlight === entry) {
      syncInFlight = null;
    }
  });
  syncInFlight = entry;
  return entry.promise;
}

async function ensureListeners(plugin: PushNotificationsPlugin): Promise<boolean> {
  if (!isNativeApp) return false;
  if (listenersAttached) return true;
  if (listenersPromise) return listenersPromise;

  const task: Promise<boolean> = (async () => {
    const handles: PluginListenerHandle[] = [];
    try {
      handles.push(
        await plugin.addListener('registration', (token: Token) => {
          const value = typeof token?.value === 'string' ? token.value.trim() : '';
          if (!value || currentUserId === null) return;
          currentToken = value;
          writeStoredToken(value);
          void syncTokenToServer(currentUserId, value);
        }),
      );

      handles.push(
        await plugin.addListener('registrationError', (err: RegistrationError) => {
          // 등록 실패 시 앱 동작은 유지하고 다음 실행/복귀 때 재시도한다.
          console.error('[FCM] registrationError:', err);
        }),
      );

      handles.push(
        await plugin.addListener('pushNotificationReceived', (notification: PushNotificationSchema) => {
          const title = typeof notification.title === 'string' ? notification.title.trim() : '';
          const body = typeof notification.body === 'string' ? notification.body.trim() : '';
          const rawUrl = notification.data?.url;

          if (title && body) {
            showToast(body, 'info', {
              title,
              position: 'top',
              durationMs: 5000,
              onClick: () => dispatchNavigation(rawUrl),
            });
          } else {
            showToast(title || body || '새 알림이 도착했어요', 'info', {
              position: 'top',
              durationMs: 5000,
              onClick: () => dispatchNavigation(rawUrl),
            });
          }
        }),
      );

      handles.push(
        await plugin.addListener('pushNotificationActionPerformed', (action: ActionPerformed) => {
          const rawUrl = action?.notification?.data?.url;
          // 콜드 스타트 때 초기 '/' → '/home' 리다이렉트 직후 이동하도록 다음 틱에 실행
          window.setTimeout(() => {
            dispatchNavigation(rawUrl);
          }, 0);
        }),
      );

      listenersAttached = true;
      return true;
    } catch (err) {
      console.error('[FCM] failed to attach listeners:', err);
      await Promise.allSettled(handles.map(handle => handle.remove()));
      return false;
    }
  })();

  const tracked = task.then((ok) => {
    if (!ok) {
      listenersPromise = null;
    }
    return ok;
  });
  listenersPromise = tracked;
  return tracked;
}

async function registerWithListeners(
  plugin: PushNotificationsPlugin,
  userId: number,
  options: { force: boolean },
): Promise<void> {
  // 리스너 4개가 모두 붙은 뒤에만 register()를 호출한다.
  // 리스너 등록이 실패하면 registration 이벤트를 받을 수 없으므로 register()를 부르지 않는다.
  const ready = await ensureListeners(plugin);
  if (!ready) {
    console.error('[FCM] skip register(): listeners not attached');
    return;
  }

  if (currentUserId !== userId) return;
  if (!options.force && isRegisteredForUser(userId)) return;

  await plugin.register();
}

/** react-router의 navigate를 연결해 알림 탭·포그라운드 토스트 클릭 시 앱 내부 이동을 수행한다. */
export function attachFcmNavigator(navigate: (url: string) => void): () => void {
  if (!isNativeApp) return () => {};
  navigateHandler = navigate;
  if (pendingUrl) {
    const url = pendingUrl;
    pendingUrl = null;
    window.setTimeout(() => {
      if (navigateHandler) navigateHandler(url);
    }, 0);
  }
  return () => {
    if (navigateHandler === navigate) {
      navigateHandler = null;
    }
  };
}

/** 로그인한 관리자 화면 진입 시 알림 권한 확인/1회 요청 및 FCM 토큰 등록을 수행한다. */
export async function initNativeFcm(user: User): Promise<void> {
  if (!isNativeApp) return;
  if (user.role !== 'master') {
    currentUserId = null;
    setNativePushState('off');
    return;
  }
  currentUserId = user.id;

  try {
    const { plugin } = await loadPushPlugin();
    let perm = await plugin.checkPermissions();

    if (perm.receive === 'prompt' && !hasAskedPermission()) {
      markAskedPermission();
      perm = await plugin.requestPermissions();
    }

    if (currentUserId !== user.id) return;

    const granted = perm.receive === 'granted';
    setNativePushState(granted ? 'granted' : 'off');

    if (granted) {
      await registerWithListeners(plugin, user.id, { force: true });
    }
  } catch (err) {
    // 네이티브 플러그인 오류 시 앱 기본 기능 유지
    console.error('[FCM] initNativeFcm failed:', err);
  }
}

/** 현재 안드로이드 알림 권한을 다시 확인한다(권한 팝업은 띄우지 않음). */
export async function refreshNativeFcmStatus(): Promise<NativePushState> {
  if (!isNativeApp) return 'off';
  try {
    const { plugin } = await loadPushPlugin();
    const perm = await plugin.checkPermissions();
    const granted = perm.receive === 'granted';
    const next: NativePushState = granted ? 'granted' : 'off';
    setNativePushState(next);

    if (granted && currentUserId !== null) {
      await registerWithListeners(plugin, currentUserId, { force: false });
    }
    return next;
  } catch (err) {
    console.error('[FCM] refreshNativeFcmStatus failed:', err);
    return nativePushState;
  }
}

export function getNativePushState(): NativePushState {
  return nativePushState;
}

export function subscribeNativePushState(listener: (state: NativePushState) => void): () => void {
  stateSubscribers.add(listener);
  return () => {
    stateSubscribers.delete(listener);
  };
}

export function getCachedFcmToken(): string | null {
  if (!isNativeApp) return null;
  return currentToken;
}

export function clearFcmState(): void {
  currentUserId = null;
  currentToken = null;
  lastRegisteredKey = null;
  syncInFlight = null;
  clearStoredToken();
}
