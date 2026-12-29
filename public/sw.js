// The production build injects the revision and the complete static file list.
const CACHE_PREFIX = `qd-calc:${encodeURIComponent(self.registration.scope)}:`;
const CACHE_NAME = CACHE_PREFIX + __QD_REVISION__;
const files = new Set(__QD_FILES__.map(file => new URL(file, self.registration.scope).href));
const shell = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Atomic: the new worker cannot activate if even one required file is unavailable.
    await cache.addAll(Array.from(files, url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key === 'qd-calc-v1' || (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || /^\/api(?:\/|$)/.test(url.pathname)) return;

  // Serve the installed document with its matching chunks, never another deployment's HTML.
  const appRoute = /^\/(?:index\.html|plans\/?|market\/?|top100\/?|qqq-frequency\/?|goal\/?)?$/.test(url.pathname);
  const key = request.mode === 'navigate' && appRoute ? shell : request.url;
  if (!files.has(key)) return;
  event.respondWith(caches.open(CACHE_NAME).then(async cache => (await cache.match(key)) || fetch(request)));
});
