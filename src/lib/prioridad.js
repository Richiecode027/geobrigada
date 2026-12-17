// ¿A qué colonias conviene ir primero? Cruza el resultado elegido, la gente
// que vive ahí y lo que ya se caminó. Determinista y explicable: no predice
// la elección, ordena el trabajo.
//
// Para cada colonia se estiman dos grupos de personas:
//   CONVENCER = los que votaron por otros × qué tan cerrada quedó la votación
//               (empate = cuentan todos; 25 puntos de diferencia o más = ninguno,
//               a favor o en contra).
//   MOVER     = los que NO votaron × el porcentaje que sacó nuestra fuerza ahí
//               (donde gente afín se quedó en su casa).
// Con `pasadas` (elecciones anteriores del mismo cargo), "qué tan cerrada" es el
// promedio de todas, y cuentan más las recientes: así pesan más las colonias que
// quedan cerradas una y otra vez que las que lo fueron por casualidad.
// A lo que salga se le descuenta lo ya cubierto por las brigadas.

import { resultadoColonia, balance, participacion } from './resultados.js';

const MARGEN_PERDIDO = 25; // puntos a partir de los que ya no cuenta como cerrada
const VIVIENDAS_MINIMAS = 100; // para "rendimiento": en una zona de 5 casas el promedio engaña

const queTanCerrada = (margen) => Math.max(0, 1 - Math.abs(margen) / MARGEN_PERDIDO);

export const OBJETIVOS = [
  { id: 'ambos', nombre: 'Convencer y sacar a votar' },
  { id: 'convencer', nombre: 'Convencer donde quedó cerrado' },
  { id: 'mover', nombre: 'Sacar a votar a los afines' }
];
export const ORDENES = [
  { id: 'total', nombre: 'Donde hay más gente' },
  { id: 'rendimiento', nombre: 'Donde rinde más cada casa' }
];

// Distrito local donde vive la mayor parte de la gente de la colonia.
export function distritoDeColonia(d, k) {
  const suma = {};
  for (const [s, parte] of d.cruce[k] || []) {
    const dl = d.porSeccion.get(s)?.dl;
    if (dl) suma[dl] = (suma[dl] || 0) + parte;
  }
  const orden = Object.entries(suma).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return orden.length ? Number(orden[0][0]) : null;
}

// avance: Map clave → fracción 0..1 ya cubierta (src/lib/avance.js).
export function priorizar(d, eleccion, colonias, { mia, objetivo = 'ambos', orden = 'total', distrito = '', avance = new Map(), pasadas = [] }) {
  const lista = [];
  for (const c of colonias) {
    const r = resultadoColonia(d, eleccion, c);
    if (!r || !c.v) continue;
    const dl = distritoDeColonia(d, c.k);
    if (distrito && dl !== Number(distrito)) continue;
    const b = balance(r, mia);
    let cerrada = queTanCerrada(b.margen);
    if (pasadas.length) {
      let peso = pasadas.length + 1;
      let suma = cerrada * peso;
      let pesos = peso;
      for (const { eleccion: e, mia: i } of pasadas) {
        peso--;
        const antes = resultadoColonia(d, e, c);
        if (!antes) continue;
        suma += queTanCerrada(balance(antes, i).margen) * peso;
        pesos += peso;
      }
      cerrada = suma / pesos;
    }
    const validos = r.votos.reduce((x, y) => x + y, 0);
    const convencer = (validos - r.votos[mia]) * cerrada;
    const mover = Math.max(0, r.lista - r.total) * (b.mio / 100);
    const cubierto = Math.min(1, avance.get(c.k) || 0);
    const bruto = (objetivo !== 'mover' ? convencer : 0) + (objetivo !== 'convencer' ? mover : 0);
    const personas = bruto * (1 - cubierto);
    if (orden === 'rendimiento' && c.v < VIVIENDAS_MINIMAS) continue;
    if (personas < 1) continue;
    lista.push({
      c,
      dl,
      r,
      b,
      participacion: participacion(r),
      convencer: Math.round(convencer * (1 - cubierto)),
      mover: Math.round(mover * (1 - cubierto)),
      cubierto,
      personas: Math.round(personas),
      puntos: orden === 'rendimiento' ? personas / c.v : personas
    });
  }
  return lista.sort((a, b) => b.puntos - a.puntos || (a.c.k < b.c.k ? -1 : 1));
}

// Una línea en español de por qué está en la lista.
export function porQue(x, nombreRival) {
  const m = Math.abs(x.b.margen);
  const puntos = m < 10 ? m.toFixed(1) : Math.round(m);
  const marcador =
    m < 0.05
      ? `empate con ${nombreRival}`
      : x.b.margen > 0
        ? `ganaron por ${puntos} puntos a ${nombreRival}`
        : `perdieron por ${puntos} puntos contra ${nombreRival}`;
  return `${marcador} · votó el ${Math.round(x.participacion)} %`;
}
