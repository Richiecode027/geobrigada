// Compila las pantallas de la APP de Android en dist-app/.
//
//   node scripts/build-app.mjs             para meterlas en el APK (npm run apk)
//   node scripts/build-app.mjs --publicar  además deja el paquete que los
//                                          teléfonos bajan solos en dist/app/
//
// Con --publicar corre en Netlify al final de `npm run build`. Si algo falla
// ahí NO tumba la publicación de la web: solo no hay actualización de la app.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { build } from 'vite';

// Qué versión de la parte nativa necesitan estas pantallas. Súbelo junto con
// NATIVO en Actualizador.java cuando usen algo nuevo de Android: los APK viejos
// dejan de actualizarse solos y hay que repartir uno nuevo.
const NATIVO = 1;

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SALIDA = path.join(raiz, 'dist-app');
const publicar = process.argv.includes('--publicar');

const git = (...a) => execFileSync('git', a, { cwd: raiz, encoding: 'utf8' }).trim();

// Fecha de la versión, en segundos: la del último commit. Con cambios sin
// guardar es la de ahorita, para que un APK de prueba no se "actualice" solo a
// la versión publicada, que es más vieja.
function fechaVersion() {
  try {
    if (publicar || !git('status', '--porcelain')) return Number(git('log', '-1', '--format=%ct'));
  } catch {
    /* sin git: se usa la hora actual */
  }
  return Math.floor(Date.now() / 1000);
}

function archivos(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? archivos(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

const sha256 = (datos) => crypto.createHash('sha256').update(datos).digest('hex');

async function principal() {
  await build({ configFile: path.join(raiz, 'vite.app.config.js'), logLevel: 'warn' });
  // La app guarda sin internet solo los mapas (ver app/sw.js).
  fs.copyFileSync(path.join(raiz, 'app', 'sw.js'), path.join(SALIDA, 'sw.js'));

  const lista = archivos(SALIDA)
    .map((f) => [path.relative(SALIDA, f).replaceAll('\\', '/'), fs.readFileSync(f)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const id = sha256(lista.map(([n, d]) => n + ':' + sha256(d)).join('\n')).slice(0, 16);
  const version = { id, fecha: fechaVersion(), nativo: NATIVO };
  fs.writeFileSync(path.join(SALIDA, 'version-app.json'), JSON.stringify(version));
  console.log(`App: versión ${id}, ${lista.length} archivos`);
  if (!publicar) return;

  const contenido = Object.fromEntries(lista.map(([n, d]) => [n, new Uint8Array(d)]));
  contenido['version-app.json'] = new TextEncoder().encode(JSON.stringify(version));
  const zip = zipSync(contenido, { level: 9 });
  const destino = path.join(raiz, 'dist', 'app');
  fs.mkdirSync(destino, { recursive: true });
  // El nombre lleva la huella: nunca se sirve a medias una versión con otra.
  const archivo = `app/${id}.zip`;
  fs.writeFileSync(path.join(raiz, 'dist', archivo), zip);
  fs.writeFileSync(
    path.join(destino, 'version.json'),
    JSON.stringify({ ...version, archivo, sha256: sha256(zip), bytes: zip.length })
  );
  console.log(`Paquete para los teléfonos: ${(zip.length / 1048576).toFixed(1)} MB`);
}

try {
  await principal();
} catch (e) {
  console.error('No se pudo preparar la app:', e);
  if (!publicar) process.exit(1);
}
