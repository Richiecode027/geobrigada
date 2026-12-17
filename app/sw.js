// Service worker de la APP (la web usa public/sw.js). Guarda SOLO los mapas ya
// vistos, para que se sigan viendo sin señal. Las pantallas y los catálogos ya
// viven dentro del teléfono: guardarlos otra vez aquí haría que, después de
// actualizar, se siguieran viendo los viejos.

const CACHE_TILES = 'gb-tiles-v1';
const MAX_TILES = 1500;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const n of await caches.keys()) if (n !== CACHE_TILES) await caches.delete(n);
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).hostname !== 'tile.openstreetmap.org') return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_TILES);
      const guardado = await cache.match(e.request);
      if (guardado) return guardado;
      const resp = await fetch(e.request);
      // "opaque": los azulejos llegan sin permiso de lectura, pero sí se guardan.
      if (resp.ok || resp.type === 'opaque') {
        e.waitUntil(cache.put(e.request, resp.clone()).then(() => limpiar(cache)));
      }
      return resp;
    })()
  );
});

async function limpiar(cache) {
  const llaves = await cache.keys();
  if (llaves.length <= MAX_TILES) return;
  for (const k of llaves.slice(0, llaves.length - MAX_TILES + 50)) await cache.delete(k);
}
