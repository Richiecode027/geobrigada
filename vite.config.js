import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Para que la web abra SIN internet desde la primera vez: le escribe a sw.js
// la lista de TODOS los archivos de la app (para guardarlos al instalarse) y
// una versión que cambia sola cuando cambia cualquiera de ellos.
// Fuera de la lista: el paquete de la app de Android (app/) y las fotos del
// Excel (se guardan conforme se ven).
function listaParaSinInternet() {
  let salida;
  return {
    name: 'lista-sin-internet',
    apply: 'build',
    configResolved(c) {
      salida = path.resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const archivos = [];
      const recorrer = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const ruta = path.join(dir, e.name);
          const rel = path.relative(salida, ruta).split(path.sep).join('/');
          if (e.isDirectory()) {
            if (rel !== 'app' && rel !== 'bardas-fotos') recorrer(ruta);
          } else if (rel !== 'sw.js' && !rel.endsWith('.map')) archivos.push(rel);
        }
      };
      recorrer(salida);
      archivos.sort();
      const huella = crypto.createHash('sha256');
      for (const a of archivos) huella.update(a).update(fs.readFileSync(path.join(salida, a)));
      const sw = path.join(salida, 'sw.js');
      const texto = fs.readFileSync(sw, 'utf8');
      if (!texto.includes('__ARCHIVOS__')) throw new Error('sw.js ya no tiene __ARCHIVOS__');
      fs.writeFileSync(
        sw,
        texto
          .replace("'__VERSION__'", JSON.stringify(huella.digest('hex').slice(0, 12)))
          .replace("'__ARCHIVOS__'", JSON.stringify(archivos.map((a) => '/' + a.replace(/^index\.html$/, ''))))
      );
    }
  };
}

// El modo "movil" activa HTTPS con certificado autofirmado, necesario para
// que el GPS del teléfono funcione al probar en red local (npm run dev:movil).
export default defineConfig(({ mode }) => ({
  plugins: [react(), listaParaSinInternet(), ...(mode === 'movil' ? [basicSsl()] : [])],
  server: { host: true }
}));
