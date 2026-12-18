// Las calles de todo Morelia, que viajan dentro de la app
// (public/calles_morelia.json, armado con scripts/build-calles.mjs). Con esto
// las rutas, el orden de las bardas, el nombre de la calle y el mapa de
// respaldo funcionan sin pedir nada por internet.
import { decodificarLinea } from './linea.js';
import { distanciaALinea } from './geo.js';

const CELDA = 0.005; // ~500 m: para encontrar rápido lo que cae en un recuadro
const MAX_REPARTO = 5; // clases 1 a 5: las que camina un brigadista

let cargando = null;
export function cargarCalles() {
  cargando ||= (async () => {
    const r = await fetch(import.meta.env.BASE_URL + 'calles_morelia.json');
    if (!r.ok) throw new Error('No se pudo abrir el mapa de calles.');
    const { caja, nombres, lineas } = await r.json();
    const celdas = new Map();
    const todas = lineas.map(([clase, nombre, linea], i) => {
      const puntos = decodificarLinea(linea);
      let [s, w, n, e] = [90, 180, -90, -180];
      for (const [la, lo] of puntos) {
        if (la < s) s = la;
        if (la > n) n = la;
        if (lo < w) w = lo;
        if (lo > e) e = lo;
      }
      for (let a = Math.floor(s / CELDA); a <= Math.floor(n / CELDA); a++) {
        for (let b = Math.floor(w / CELDA); b <= Math.floor(e / CELDA); b++) {
          const k = a + ',' + b;
          if (!celdas.has(k)) celdas.set(k, []);
          celdas.get(k).push(i);
        }
      }
      return { i, clase, nombre: nombres[nombre], puntos, caja: [s, w, n, e] };
    });
    return { caja, todas, celdas };
  })().catch((err) => {
    cargando = null; // que el siguiente intento vuelva a probar
    throw err;
  });
  return cargando;
}

// ¿El tramo p–q toca el recuadro? (recorte de Liang-Barsky)
function tramoToca(p, q, [s, w, n, e]) {
  let t0 = 0;
  let t1 = 1;
  const dLa = q[0] - p[0];
  const dLo = q[1] - p[1];
  for (const [d, a] of [[-dLa, p[0] - s], [dLa, n - p[0]], [-dLo, p[1] - w], [dLo, e - p[1]]]) {
    if (d === 0) {
      if (a < 0) return false;
      continue;
    }
    const t = a / d;
    if (d < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

// Líneas que tocan el recuadro [s, w, n, e], en el orden del archivo.
export function lineasEn(datos, caja) {
  const [s, w, n, e] = caja;
  const vistos = new Set();
  for (let a = Math.floor(s / CELDA); a <= Math.floor(n / CELDA); a++) {
    for (let b = Math.floor(w / CELDA); b <= Math.floor(e / CELDA); b++) {
      for (const i of datos.celdas.get(a + ',' + b) || []) vistos.add(i);
    }
  }
  return [...vistos]
    .sort((x, y) => x - y)
    .map((i) => datos.todas[i])
    .filter(
      (l) =>
        l.caja[0] <= n && l.caja[2] >= s && l.caja[1] <= e && l.caja[3] >= w &&
        l.puntos.some((p, i) => i > 0 && tramoToca(l.puntos[i - 1], p, caja))
    );
}

// Calles de reparto del recuadro, con la misma forma que las daba Overpass.
// null = el recuadro se sale de lo que cubre el archivo.
export async function callesEnCaja(caja) {
  const datos = await cargarCalles();
  const [s, w, n, e] = datos.caja;
  if (caja[0] < s || caja[1] < w || caja[2] > n || caja[3] > e) return null;
  return lineasEn(datos, caja)
    .filter((l) => l.clase <= MAX_REPARTO)
    .map((l) => ({
      type: 'way',
      tags: l.nombre ? { name: l.nombre } : {},
      geometry: l.puntos.map(([lat, lon]) => ({ lat, lon }))
    }));
}

// Nombre de la calle más cercana a un punto ('' si no hay una con nombre cerca).
export async function calleEnPunto(lat, lng, metros = 60) {
  const datos = await cargarCalles();
  const m = metros / 90000;
  let mejor = null;
  for (const l of lineasEn(datos, [lat - m, lng - m, lat + m, lng + m])) {
    if (!l.nombre || l.clase > 7) continue;
    const d = distanciaALinea([lat, lng], l.puntos);
    if (d <= metros && (!mejor || d < mejor.d)) mejor = { d, nombre: l.nombre };
  }
  return mejor?.nombre || '';
}
