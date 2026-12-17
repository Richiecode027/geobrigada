// Resultados electorales oficiales 2024 por sección y, estimados, por colonia
// (public/resultados_morelia.json, scripts/build-resultados.mjs).
//
// Un "resultado" aquí es siempre { votos: [por fuerza], otros, lista, total }.
// En una sección son los votos oficiales; en una colonia son una ESTIMACIÓN:
// se reparte cada sección según la parte de su gente que vive en la colonia.

import { cargarSecciones, coloniaPorClave } from './colonias.js';

let datos = null;

export async function cargarResultados() {
  if (datos) return datos;
  const [res, secciones] = await Promise.all([
    fetch(import.meta.env.BASE_URL + 'resultados_morelia.json'),
    cargarSecciones()
  ]);
  if (!res.ok) throw new Error('No se pudieron cargar los resultados electorales.');
  const crudo = await res.json();
  datos = { ...crudo, porSeccion: new Map(secciones.colonias.map((s) => [s.s, s])) };
  return datos;
}

const armar = (votos, otros, lista) => ({
  votos,
  otros,
  lista,
  total: votos.reduce((a, b) => a + b, 0) + otros
});

// Resultado de una sección del mapa actual. Si no existía en 2024 (salió de
// dividir otra), trae el de la vieja completa y `vieja` dice cuál era.
export function resultadoSeccion(d, eleccion, s) {
  const hija = d.hijas[s];
  const fila = eleccion.secciones[hija ? hija[0] : s];
  if (!fila) return null;
  const n = eleccion.fuerzas.length;
  return {
    ...armar(fila.slice(0, n), fila[n], fila[n + 1]),
    vieja: hija ? hija[0] : null,
    parte: hija ? hija[1] : 1
  };
}

// Resultado estimado de una colonia del catálogo ({ k, p, ... }), o null si
// no vive nadie ahí o no se pudo cruzar.
export function resultadoColonia(d, eleccion, colonia) {
  const cruce = d.cruce[colonia.k];
  if (!cruce || !colonia.p) return null;
  const votos = new Array(eleccion.fuerzas.length).fill(0);
  let otros = 0;
  let lista = 0;
  for (const [s, parte] of cruce) {
    const r = resultadoSeccion(d, eleccion, s);
    const gente = d.porSeccion.get(s)?.p;
    if (!r || !gente) continue;
    // Qué fracción de la sección (la vieja completa, si se dividió) es esta colonia.
    const f = Math.min(1, (colonia.p * parte) / gente) * r.parte;
    r.votos.forEach((v, i) => (votos[i] += v * f));
    otros += r.otros * f;
    lista += r.lista * f;
  }
  return lista > 0 ? armar(votos, otros, lista) : null;
}

// Lo mismo por clave: colonia, sección ("S2881") o varias juntas ("k1,k2").
export async function resultadoPorClave(d, eleccion, clave) {
  const partes = [];
  for (const k of String(clave).split(',').filter(Boolean)) {
    if (/^S\d+$/.test(k)) partes.push(resultadoSeccion(d, eleccion, Number(k.slice(1))));
    else {
      const c = await coloniaPorClave(k);
      partes.push(c && resultadoColonia(d, eleccion, c));
    }
  }
  const buenas = partes.filter(Boolean);
  if (!buenas.length) return null;
  return armar(
    buenas[0].votos.map((_, i) => buenas.reduce((a, r) => a + r.votos[i], 0)),
    buenas.reduce((a, r) => a + r.otros, 0),
    buenas.reduce((a, r) => a + r.lista, 0)
  );
}

// Porcentajes sobre el total de votos emitidos (como los da el IEM).
export const pct = (parte, todo) => (todo > 0 ? (100 * parte) / todo : 0);
export const participacion = (r) => Math.min(100, pct(r.total, r.lista));

// Lugares de mayor a menor: [{ i, votos, pct }]. Empate: orden de la boleta.
export function lugares(r) {
  return r.votos
    .map((votos, i) => ({ i, votos, pct: pct(votos, r.total) }))
    .sort((a, b) => b.votos - a.votos || a.i - b.i);
}

// ¿Cómo le fue a la fuerza `mia` (su lugar en la lista)? `margen` son puntos
// porcentuales contra el rival más fuerte: positivo = ganó, negativo = perdió.
export function balance(r, mia) {
  const rival = lugares(r).find((x) => x.i !== mia);
  const mio = pct(r.votos[mia], r.total);
  return {
    mio,
    rival: rival.i,
    pctRival: rival.pct,
    margen: mio - rival.pct,
    diferencia: Math.round(r.votos[mia] - rival.votos)
  };
}

// Colores que ya se usan en la calle para cada fuerza (identifican, no califican).
export const COLOR_FUERZA = {
  pan: '#257de0',
  morena: '#9b2247',
  pri: '#00893d',
  mc: '#f58025',
  tmx: '#a51a80',
  pes: '#72318a',
  mm: '#e30f70',
  mich1: '#57606a'
};

// Escala "¿ganamos o perdimos?": verde azulado = a favor, naranja = en contra,
// gris = empate. A propósito NO es azul contra rojo: aquí se leería como
// PAN contra MORENA.
export const ESCALA_MARGEN = [
  { desde: 20, color: '#007567', texto: 'Ganó por 20 puntos o más' },
  { desde: 10, color: '#3d9a92', texto: 'Ganó por 10 a 20' },
  { desde: 3, color: '#a3d3cd', texto: 'Ganó por 3 a 10' },
  { desde: -3, color: '#e3e3e0', texto: 'Casi empate (menos de 3)' },
  { desde: -10, color: '#f7c59b', texto: 'Perdió por 3 a 10' },
  { desde: -20, color: '#e58a3c', texto: 'Perdió por 10 a 20' },
  { desde: -Infinity, color: '#a84e0b', texto: 'Perdió por 20 o más' }
];
export const colorMargen = (m) => ESCALA_MARGEN.find((e) => m >= e.desde).color;

export const ESCALA_PARTICIPACION = [
  { desde: 65, color: '#0f4a96', texto: '65 % o más' },
  { desde: 60, color: '#2370cd', texto: '60 a 65 %' },
  { desde: 55, color: '#519ced', texto: '55 a 60 %' },
  { desde: 50, color: '#9dc8f7', texto: '50 a 55 %' },
  { desde: -Infinity, color: '#dcebfb', texto: 'Menos de 50 %' }
];
export const colorParticipacion = (p) => ESCALA_PARTICIPACION.find((e) => p >= e.desde).color;

// Con qué fuerza va la campaña: se elige una vez y se recuerda en el aparato.
const KEY_FUERZA = 'geobrigada_mi_fuerza';
export const cargarMiFuerza = () => localStorage.getItem(KEY_FUERZA) || '';
export const guardarMiFuerza = (id) => localStorage.setItem(KEY_FUERZA, id);
