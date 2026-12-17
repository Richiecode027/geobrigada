// Compilación de la APP de Android (carpeta app/). La web usa vite.config.js y
// no se entera de que esto existe: Netlify corre `npm run build`, aquí es
// `npm run build:app`, y cada una deja su resultado en su propia carpeta
// (dist/ la web, dist-app/ la app).
//
// Las vistas de src/ se comparten tal cual. Lo único que cambia es de dónde
// sale la ubicación: todo import de src/lib/gps.js se desvía a app/lib/gps.js,
// que usa el motor nativo en lugar del GPS del navegador.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const raiz = path.dirname(fileURLToPath(import.meta.url));
const GPS_WEB = path.join(raiz, 'src', 'lib', 'gps.js');
const GPS_APP = path.join(raiz, 'app', 'lib', 'gps.js');

const gpsNativo = {
  name: 'gps-nativo',
  enforce: 'pre',
  async resolveId(fuente, desde, opciones) {
    if (!desde || !fuente.endsWith('/gps.js')) return null;
    const r = await this.resolve(fuente, desde, { ...opciones, skipSelf: true });
    return r && path.normalize(r.id) === GPS_WEB ? GPS_APP : r;
  }
};

export default defineConfig({
  root: path.join(raiz, 'app'),
  publicDir: path.join(raiz, 'public'),
  build: { outDir: path.join(raiz, 'dist-app'), emptyOutDir: true },
  plugins: [gpsNativo, react()]
});
