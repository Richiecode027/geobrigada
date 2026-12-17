// "¿Dónde estoy?" para las vistas compartidas (Planear, Bardas, En vivo...).
// Tiene las mismas funciones que src/lib/gps.js, pero usa el GPS de Android
// directo. Vite pone este archivo en lugar de aquel (ver vite.app.config.js).
//
// Esto NUNCA graba ni apaga un recorrido: eso lo lleva aparte el servicio
// nativo (lib/rastreo.js). Antes las dos cosas compartían el mismo GPS, y con
// solo abrir otra pestaña se podía cortar el recorrido en curso.
import { Rastreo } from './rastreo.js';

export const esApk = true;

const oyentes = new Set();
let escucha = null;

async function prender(oyente) {
  let p = await Rastreo.permisos();
  if (!p.ubicacion) p = await Rastreo.pedir({ cual: 'ubicacion' });
  if (!oyentes.has(oyente)) return; // salieron de la pantalla mientras tanto
  if (!p.gpsEncendido) oyente.error('La ubicación del teléfono está apagada. Préndela para verte en el mapa.');
  if (!escucha) {
    escucha = Rastreo.addListener('mirada', (pos) => {
      for (const o of [...oyentes]) o.punto(pos);
    });
  }
  await Rastreo.mirar();
}

export function iniciarGPS(_clave, alPunto, alError) {
  const oyente = { punto: alPunto, error: alError };
  oyentes.add(oyente);
  prender(oyente).catch((e) => {
    if (!oyentes.has(oyente)) return;
    alError(
      e.code === 'SIN_PERMISO'
        ? 'La app no tiene permiso de ubicación. Dáselo en Más › Preparar teléfono.'
        : 'No se pudo obtener tu ubicación. (' + e.message + ')'
    );
  });
  return () => {
    oyentes.delete(oyente);
    if (oyentes.size === 0) Rastreo.dejarDeMirar();
  };
}

// Una sola lectura: "dónde estoy parado ahorita" (al agregar una barda).
export function obtenerPosicionActual(timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let detener = () => {};
    const acabar = (fn, valor) => {
      clearTimeout(vencido);
      detener();
      fn(valor);
    };
    const vencido = setTimeout(
      () => acabar(reject, new Error('No se pudo obtener tu ubicación a tiempo.')),
      timeoutMs
    );
    detener = iniciarGPS(
      'una_vez',
      (p) => acabar(resolve, p),
      (msg) => acabar(reject, new Error(msg))
    );
  });
}
