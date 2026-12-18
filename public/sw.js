// Service worker de GeoBrigada: hace que la web abra y funcione sin internet.
//
//  - La app completa (HTML, JS, CSS, catálogos, calles) se guarda TODA al
//    instalarse, no solo lo que se haya abierto: la lista y la versión las
//    escribe vite.config.js al construir (ya no hay que subir la versión a mano).
//  - Abrir la app: si la red no contesta en 3 s, se abre lo guardado. Una
//    versión nueva se baja por detrás y se estrena al volver a abrir.
//  - Azulejos del mapa: caché primero, hasta ~700 (sin internet, las calles
//    las dibuja la app con su propio archivo).
//  - Supabase y Overpass: siempre red (son datos vivos; sus colas viven en la app).

const VERSION = '__VERSION__';
const ARCHIVOS = '__ARCHIVOS__';
const CACHE_APP = 'gb-app-' + VERSION;
const CACHE_TILES = 'gb-tiles-v1';
const MAX_TILES = 700;
const ESPERA_RED_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      if (!Array.isArray(ARCHIVOS)) return; // `npm run dev`: no hay lista
      const cache = await caches.open(CACHE_APP);
      // De la versión anterior se reusa lo que no cambió (mismo nombre con huella).
      const viejos = (await caches.keys()).filter((n) => n.startsWith('gb-app-') && n !== CACHE_APP);
      for (const a of ARCHIVOS) {
        let r = null;
        if (/\/assets\//.test(a)) for (const v of viejos) r ||= await (await caches.open(v)).match(a);
        await cache.put(a, r || (await fetch(a, { cache: 'reload' })));
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const nombres = await caches.keys();
      await Promise.all(
        nombres
          .filter((n) => n !== CACHE_APP && n !== CACHE_TILES)
          .map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Datos vivos: nunca interceptar.
  if (url.hostname.includes('supabase.co') || url.hostname.includes('overpass')) {
    return;
  }

  // Azulejos del mapa: caché primero.
  if (url.hostname.includes('tile.openstreetmap.org')) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_TILES);
        const guardado = await cache.match(req);
        if (guardado) return guardado;
        try {
          const resp = await fetch(req);
          if (resp.ok) {
            cache.put(req, resp.clone());
            limpiarTiles(cache);
          }
          return resp;
        } catch {
          return new Response('', { status: 408 });
        }
      })()
    );
    return;
  }

  // Abrir la app: red, pero sin esperar más de 3 s; si no, lo guardado.
  if (req.mode === 'navigate') {
    e.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_APP);
        const red = fetch(req)
          .then((resp) => {
            if (resp.ok && !Array.isArray(ARCHIVOS)) cache.put('/', resp.clone());
            return resp;
          })
          .catch(() => null);
        const guardado = await cache.match('/');
        if (!guardado) return (await red) || new Response('Sin conexión', { status: 503 });
        const plazo = new Promise((ok) => setTimeout(() => ok(null), ESPERA_RED_MS));
        return (await Promise.race([red, plazo])) || guardado;
      })()
    );
    return;
  }

  // Lo demás de la propia app: caché primero (todo viene en la lista, y los
  // archivos con huella nunca cambian de contenido).
  if (url.origin === self.location.origin) {
    e.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_APP);
        const guardado = await cache.match(url.pathname);
        if (guardado) return guardado;
        try {
          const resp = await fetch(req);
          if (resp.ok) cache.put(url.pathname, resp.clone());
          return resp;
        } catch {
          return new Response('', { status: 408 });
        }
      })()
    );
  }
});

// Mantiene el caché de azulejos bajo control (borra los más viejos).
async function limpiarTiles(cache) {
  const llaves = await cache.keys();
  if (llaves.length <= MAX_TILES) return;
  const sobran = llaves.length - MAX_TILES + 50;
  for (let i = 0; i < sobran; i++) {
    await cache.delete(llaves[i]);
  }
}
