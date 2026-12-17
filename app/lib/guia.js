// Cálculos de la vista del recorrido: avance, siguiente calle, vueltas y
// cámara. Son los mismos de la web (src/views/Brigadista.jsx), sin nada de
// pantalla.
import { haversine } from '../../src/lib/geo.js';

// Un punto de la ruta cuenta como recorrido si el GPS pasó a menos de esto.
export const RADIO_CUBIERTO_M = 30;

export function hashSimple(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Agrupa tramos consecutivos de la ruta por nombre de calle para la lista.
// Guarda los índices de los tramos para calcular el avance por calle.
export function agruparCalles(ruta) {
  const grupos = [];
  ruta.forEach((u, i) => {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.nombre === u.name) {
      ultimo.metros += u.length;
      ultimo.idx.push(i);
    } else {
      grupos.push({ nombre: u.name, metros: u.length, idx: [i] });
    }
  });
  return grupos;
}

// % de la ruta cubierto: metros con GPS encima / metros totales.
export function calcularPct(ruta, cubierto) {
  let total = 0;
  let hecho = 0;
  ruta.forEach((u, i) => {
    total += u.length;
    const c = cubierto[i];
    hecho += (u.length * c.reduce((s, v) => s + v, 0)) / c.length;
  });
  return total ? Math.round((100 * hecho) / total) : 0;
}

// Rumbo (0 = norte, sentido horario) de a hacia b, para orientar la flecha guía.
export function rumbo(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return (Math.atan2(y, x) * 180) / Math.PI;
}

// Convierte (sentido de marcha, rumbo al objetivo) en una indicación de texto.
export function clasificarVuelta(head, brg) {
  const d = ((brg - head + 540) % 360) - 180; // -180..180
  if (Math.abs(d) <= 25) return { icono: '↑', texto: 'Sigue derecho' };
  if (d > 150 || d < -150) return { icono: '↩', texto: 'Date la vuelta' };
  return d > 0
    ? { icono: '↱', texto: 'Vuelta a la derecha' }
    : { icono: '↰', texto: 'Vuelta a la izquierda' };
}

// ¿Esta cuadra ya se considera repartida? (la mayoría de sus puntos cubiertos).
export function unidadHecha(cub) {
  if (!cub.length) return true;
  return cub.reduce((a, b) => a + b, 0) / cub.length >= 0.7;
}

// La SIGUIENTE calle a repartir: la primera cuadra sin terminar, buscando hacia
// adelante desde la cuadra más cercana a tu posición. Si una calle está cerrada
// y la rodeas, al alejarte deja de ser la más cercana y la guía salta sola a la
// siguiente alcanzable (no se atora). Devuelve el índice de la cuadra o -1.
export function siguienteCalle(ruta, cubierto, p) {
  const n = ruta.length;
  let i0 = 0, d0 = Infinity;
  for (let ui = 0; ui < n; ui++) {
    for (const c of ruta[ui].coords) {
      const d = haversine(p, c);
      if (d < d0) { d0 = d; i0 = ui; }
    }
  }
  for (let k = 0; k < n; k++) {
    const ui = (i0 + k) % n;
    if (!unidadHecha(cubierto[ui])) return ui;
  }
  return -1;
}

// Punto de la cuadra `u` más cercano a `p` (a dónde apunta la flecha).
export function puntoMasCercano(u, p) {
  let pt = u.coords[0], dd = Infinity;
  for (const c of u.coords) {
    const d = haversine(p, c);
    if (d < dd) { dd = d; pt = c; }
  }
  return { punto: pt, dist: dd };
}

// Punto a `dist` metros de `p` con rumbo `brg` (para encuadrar "adelante de ti").
export function destino(p, brg, dist) {
  const R = 6371000;
  const br = (brg * Math.PI) / 180;
  const la1 = (p[0] * Math.PI) / 180;
  const lo1 = (p[1] * Math.PI) / 180;
  const la2 = Math.asin(
    Math.sin(la1) * Math.cos(dist / R) + Math.cos(la1) * Math.sin(dist / R) * Math.cos(br)
  );
  const lo2 =
    lo1 +
    Math.atan2(
      Math.sin(br) * Math.sin(dist / R) * Math.cos(la1),
      Math.cos(dist / R) - Math.sin(la1) * Math.sin(la2)
    );
  return [(la2 * 180) / Math.PI, (lo2 * 180) / Math.PI];
}

// Trozos consecutivos de `coords` donde la máscara coincide con `valor`. Sirve
// para iluminar lo ya hecho poquito a poquito (punto por punto, no de golpe).
export function trozosPorMascara(coords, mask, valor) {
  const out = [];
  let run = [];
  for (let j = 0; j < coords.length; j++) {
    if ((mask[j] === 1) === valor) {
      run.push(coords[j]);
    } else {
      if (run.length > 1) out.push(run);
      run = [];
    }
  }
  if (run.length > 1) out.push(run);
  return out;
}

// Avanza `metros` desde a hacia b (para poner la flecha justo delante de ti).
export function avanzar(a, b, metros) {
  const d = haversine(a, b);
  if (d < 1e-6) return b;
  const t = Math.min(1, metros / d);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Identifica una ruta: colonia + cuántos equipos + cuál equipo + actividad.
// Tiene que salir IGUAL que en la web: con ella se reporta en "En vivo".
export function claveDeRuta(params) {
  const actNorm = (params.actividad || 'Reparto')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return `${params.col || 'poly' + hashSimple(params.poly || '')}_${params.nEquipos}_${params.equipo}_${actNorm}`;
}
