// Catálogo local de colonias de Morelia (generado por scripts/build-colonias.mjs).
// Fuente: INEGI DCAH 2023 — límites oficiales delimitados por el IMPLAN de Morelia.
//
// También resuelve las SECCIONES ELECTORALES del INE (public/secciones_morelia.json,
// scripts/build-secciones.mjs): mismo formato, clave "S" + número (S2881). Así
// una sección se busca, se planea, se manda en un link de brigadista y sale en
// Cobertura/Historial igual que una colonia, sin que cada vista tenga que
// saber la diferencia. Ese archivo solo se baja cuando hace falta (al buscar
// un número o abrir una sección), no al abrir la app.

import { pointInAnyRing } from './geo.js';
import { NOMBRES_ALTERNOS } from './nombresAlternos.js';

let datos = null;
let datosSecciones = null;

export async function cargarCatalogo() {
  if (datos) return datos;
  const res = await fetch(import.meta.env.BASE_URL + 'colonias_morelia.json');
  if (!res.ok) throw new Error('No se pudo cargar el catálogo de colonias.');
  datos = await res.json();
  return datos;
}

export async function cargarSecciones() {
  if (datosSecciones) return datosSecciones;
  const res = await fetch(import.meta.env.BASE_URL + 'secciones_morelia.json');
  if (!res.ok) throw new Error('No se pudo cargar el catálogo de secciones.');
  datosSecciones = await res.json();
  return datosSecciones;
}

const esSeccion = (k) => typeof k === 'string' && /^S\d+$/.test(k);
const catalogoDe = (k) => (esSeccion(k) ? cargarSecciones() : cargarCatalogo());

// Quita acentos y pasa a minúsculas para comparar.
const normalizar = (s) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Búsqueda por nombre, sin distinguir acentos ni mayúsculas. Si lo escrito es
// un número ("2881" o "sección 2881"), busca secciones electorales que empiecen
// con ese número.
export async function buscarColonias(texto) {
  const q = normalizar(texto.trim());
  if (!q) return [];
  const numero = q.match(/^(?:secc?(?:ion)?\.?\s*)?(\d+)$/);
  if (numero) {
    const { colonias: secciones } = await cargarSecciones();
    return secciones.filter((s) => String(s.s).startsWith(numero[1])).slice(0, 20);
  }
  const { colonias } = await cargarCatalogo();
  const empiezan = [];
  const contienen = [];
  for (const c of colonias) {
    const n = normalizar(c.n);
    if (n.startsWith(q)) empiezan.push(c);
    else if (n.includes(q)) contienen.push(c);
  }
  // Nombres alternos (src/lib/nombresAlternos.js): la colonia oficial sale
  // con `tambien` = la línea que explica por qué apareció. Una colonia solo
  // sale una vez aunque varios de sus nombres alternos coincidan.
  const qa = sinTitulos(q);
  if (qa.length >= 3) {
    const yaConAlias = new Set();
    for (const { k, alias, tipo } of NOMBRES_ALTERNOS) {
      if (yaConAlias.has(k)) continue;
      const a = sinTitulos(normalizar(alias));
      if (!a.includes(qa)) continue;
      const c = colonias.find((x) => x.k === k);
      if (!c) continue;
      yaConAlias.add(k);
      const tambien = (ETIQUETA_ALTERNO[tipo] || ETIQUETA_ALTERNO.alias) + alias;
      const conAlias = { ...c, tambien };
      const i = empiezan.indexOf(c);
      const j = contienen.indexOf(c);
      if (i >= 0) empiezan[i] = conAlias;
      else if (j >= 0) contienen[j] = conAlias;
      // al final de su grupo: el nombre oficial gana a un alterno parecido
      else (a.startsWith(qa) ? empiezan : contienen).push(conAlias);
    }
  }
  return [...empiezan, ...contienen].slice(0, 20);
}

const ETIQUETA_ALTERNO = {
  alias: 'también le dicen: ',
  incluye: 'aquí queda: ',
  parte: 'es parte de: '
};

// Para comparar nombres alternos sin que estorben puntos ni títulos:
// "Dr. Ignacio Chávez", "doctor ignacio chavez" e "ignacio chavez" son lo mismo.
const sinTitulos = (s) =>
  s
    .replace(/[.,]/g, ' ')
    .replace(/\b(dr|doctor|u hab|unidad habitacional|fracc|fraccionamiento|col|colonia)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Todas las colonias del catálogo ({ k, n, t, cp, v }), ordenadas por nombre.
export async function todasLasColonias() {
  const { colonias } = await cargarCatalogo();
  return colonias;
}

// VARIAS COLONIAS JUNTAS (nov 2026): cuando a una brigada le asignan varias
// colonias a la vez, Planear las junta en una sola zona y su clave es la lista
// separada por comas ("k1,k2,S2881"). El ORDEN importa y se respeta tal cual:
// el teléfono del brigadista recalcula la división con las colonias en el
// mismo orden que las vio el coordinador (la división es determinista).
const partesDe = (k) => String(k).split(',').filter(Boolean);

// Anillos de cada colonia de una clave (una o varias), en orden; null si
// alguna no existe.
export async function ringsPorPartes(k) {
  const partes = [];
  for (const p of partesDe(k)) {
    const { polys } = await catalogoDe(p);
    if (!polys[p]) return null;
    partes.push(polys[p]);
  }
  return partes;
}

// Anillos [lat,lng] de la colonia (o sección, o varias juntas), por su clave.
export async function ringsPorClave(k) {
  const partes = await ringsPorPartes(k);
  return partes ? partes.flat(1) : null;
}

// Datos de una colonia (o sección) por su clave (incluye viviendas "v"), o
// null. Para varias juntas, suma viviendas y personas y une los nombres.
export async function coloniaPorClave(k) {
  const claves = partesDe(k);
  const datos = [];
  for (const p of claves) {
    const { colonias } = await catalogoDe(p);
    const c = colonias.find((x) => x.k === p);
    if (!c) return null;
    datos.push(c);
  }
  if (datos.length === 1) return datos[0];
  const suma = (campo) => datos.reduce((a, c) => a + (c[campo] || 0), 0);
  return {
    k: claves.join(','),
    n: datos.map((c) => c.n).join(' + '),
    t: datos.length + ' colonias',
    v: suma('v'),
    vt: suma('vt'),
    p: suma('p')
  };
}

// ¿Qué colonia contiene este punto? Devuelve { n, k, t, cp, rings } o null.
// Permite seleccionar una colonia tocando el mapa, sin saber su nombre.
// Solo colonias: lo usa también el autollenado de bardas nuevas.
export async function coloniaEnPunto(lat, lng) {
  const { colonias, polys } = await cargarCatalogo();
  const p = [lat, lng];
  for (const c of colonias) {
    const rings = polys[c.k];
    if (rings && pointInAnyRing(p, rings)) {
      return { ...c, rings };
    }
  }
  return null;
}

// ¿Qué sección electoral contiene este punto? { s, dl, df, ... rings } o null.
export async function seccionEnPunto(lat, lng) {
  const { colonias: secciones, polys } = await cargarSecciones();
  const p = [lat, lng];
  for (const s of secciones) {
    const rings = polys[s.k];
    if (rings && pointInAnyRing(p, rings)) return { ...s, rings };
  }
  return null;
}
