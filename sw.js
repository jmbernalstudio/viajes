// Sube VERSION al publicar cambios para que los móviles descarguen la versión nueva.
const VERSION = 'v32';
const SHELL = 'viajes-app-' + VERSION, PHOTOS = 'viajes-fotos', TILES = 'viajes-mapa';
const FILES = ['./', 'css/app.css', 'js/app.js', 'js/api.js', 'js/geo.js', 'js/icons.js', 'js/store.js', 'js/time.js', 'js/ways.js', 'js/fares.js', 'js/parking.js', 'js/route.js', 'js/guide.js', 'js/shops.js', 'js/cloud.js', 'js/upright.js', 'js/util.js', 'fonts/archivo.woff2',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('viajes-app-') && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const cacheFirst = async (req, name, max) => {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    await c.put(req, res.clone()).catch(() => {});
    const keys = await c.keys();
    if (keys.length > max) await c.delete(keys[0]);
  }
  return res;
};

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.hostname.endsWith('.wikimedia.org')) return e.respondWith(cacheFirst(e.request, PHOTOS, 400));
  if (u.hostname === 'tile.openstreetmap.org') return e.respondWith(cacheFirst(e.request, TILES, 600));
  if (u.origin === location.origin) {
    e.respondWith(caches.open(SHELL).then(async (c) => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
  }
});
