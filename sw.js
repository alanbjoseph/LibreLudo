const CACHE_NAME = 'ludo-classic-v1';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './pages/lobby.html',
  './pages/game.html',
  './manifest.json',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './css/main.css',
  './css/board.css',
  './css/responsive.css',
  './js/main.js',
  './js/game/rules.js',
  './js/game/dice.js',
  './js/game/movement.js',
  './js/game/engine.js',
  './js/ui/board.js',
  './js/ui/tokens.js',
  './js/ui/animations.js',
  './js/ui/home-view.js',
  './js/ui/lobby-view.js',
  './js/ui/game-view.js',
  './js/services/supabase.js',
  './js/services/rooms.js',
  './js/services/multiplayer.js',
  './supabase/functions/_shared/game/rules.js',
  './supabase/functions/_shared/game/dice.js',
  './supabase/functions/_shared/game/movement.js',
  './supabase/functions/_shared/game/engine.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  // Never intercept Supabase APIs, Realtime WebSockets, or external CDN requests.
  if (requestUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
