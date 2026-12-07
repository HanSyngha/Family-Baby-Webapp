const CACHE_VERSION = 'v4';
const CACHE_NAME = `peanut-family-${CACHE_VERSION}`;

// 설치 시: 즉시 활성화
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// 활성화 시: 모든 캐시 삭제
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// fetch: API는 가로채지 않고, 나머지는 network-first
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // API는 서버가 정한 캐시 헤더를 브라우저가 그대로 따르게 둔다
  // (목록·댓글 같은 데이터는 no-store, 사진·영상은 파일명이 UUID라 1년 immutable).
  if (request.url.includes('/api/')) return;
  // OSM 지도 타일은 브라우저가 직접 받아 표시하도록 가로채지 않는다.
  if (request.url.startsWith('https://tile.openstreetmap.org/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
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
