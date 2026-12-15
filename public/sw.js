const CACHE_VERSION = 'v5';
const CACHE_NAME = `peanut-family-assets-${CACHE_VERSION}`;

// 설치 시: 즉시 활성화
self.addEventListener('install', () => {
  self.skipWaiting();
});

// 활성화 시: 이전 버전 캐시 정리 (현재 해시 에셋 캐시만 유지)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// fetch: 빌드 해시가 붙은 /assets/* 앱 코드만 cache-first.
// index.html·API(사진 목록·미디어 등)는 가로채지 않고 브라우저가 네트워크/서버 헤더를 그대로 따른다.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/assets/')) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            cache.put(request, response.clone());
          }
          return response;
        });
      })
    )
  );
});

// Push Notification
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || '땅콩패밀리';
  const options = {
    body: data.body || '새로운 알림이 있어요!',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'notification',
    data: { url: data.url || '/' },
    actions: [
      { action: 'open', title: '보러가기' },
    ],
    vibrate: [100, 50, 100],
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          // 이미 열린 창이면 앞으로 가져오고 알림의 화면(예: 이민 탭)으로 이동
          return client.focus().then((c) => (url !== '/' && c && 'navigate' in c ? c.navigate(url).catch(() => c) : c));
        }
      }
      return clients.openWindow(url);
    })
  );
});
