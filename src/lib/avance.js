// Avance de las brigadas contra la meta, a partir de los reportes (nube +
// este aparato). Lo usan el Tablero y la lista de prioridad.
//
// La unidad es la VIVIENDA HABITADA: viviendas de la colonia (censo) × parte
// de la colonia que ya se caminó. Una colonia partida en 3 equipos de los que
// solo salió uno, que completó su ruta, va en 33 %, no en 100 %.

import { cargarReportes } from './storage.js';
import { cargarReportesResumen } from './nube.js';

const firma = (r) => `${r.fecha}|${r.equipo}|${r.colonia}`;

// { reportes, sinNube }. Si la nube falla, lo de este aparato sigue saliendo.
export async function cargarTodosLosReportes() {
  let nube = [];
  let sinNube = false;
  try {
    nube = await cargarReportesResumen();
  } catch {
    sinNube = true;
  }
  const yaEsta = new Set(nube.map(firma));
  // La fecha de la nube puede venir con otro formato ("+00:00" en vez de "Z"):
  // se compara también por el instante.
  const instante = new Set(nube.map((r) => `${Date.parse(r.fecha)}|${r.equipo}|${r.colonia}`));
  const locales = cargarReportes().filter(
    (r) => !yaEsta.has(firma(r)) && !instante.has(`${Date.parse(r.fecha)}|${r.equipo}|${r.colonia}`)
  );
  return { reportes: [...nube, ...locales], sinNube };
}

export const actividadDe = (r) => r.actividad || 'Reparto';
export const brigadaDe = (r) => (r.brigada || '').trim() || 'Sin brigada';
export const entregadosDe = (r) =>
  r.entregados != null ? r.entregados : Object.values(r.materiales || {}).reduce((s, v) => s + v, 0);
export const kmDe = (r) => ((r.km || 0) * (r.porcentaje || 0)) / 100;

export function filtrar(reportes, { campana = '', actividad = '', brigada = '', desde = null, hasta = null } = {}) {
  return reportes.filter((r) => {
    const t = Date.parse(r.fecha);
    return (
      (!campana || (r.campana || '') === campana) &&
      (!actividad || actividadDe(r) === actividad) &&
      (!brigada || brigadaDe(r) === brigada) &&
      (desde == null || t >= desde) &&
      (hasta == null || t < hasta)
    );
  });
}

// Fracción 0..1 caminada de cada zona reportada, por clave tal cual viene en
// el reporte. Cada salida (misma zona, campaña, actividad, brigada y número de
// equipos) suma lo mejor de cada equipo entre el total de equipos; entre
// salidas distintas se toma la mejor.
function avancePorZona(reportes) {
  const salidas = new Map();
  for (const r of reportes) {
    if (!r.col) continue; // dibujada a mano: no se sabe cuántas viviendas tiene
    const n = Math.max(1, r.nEquipos || 1);
    const id = [r.col, r.campana || '', actividadDe(r), brigadaDe(r), n].join('|');
    let s = salidas.get(id);
    if (!s) salidas.set(id, (s = { col: r.col, n, equipos: new Map() }));
    const v = Math.min(100, Math.max(0, r.porcentaje || 0)) / 100;
    s.equipos.set(r.equipo, Math.max(s.equipos.get(r.equipo) || 0, v));
  }
  const zonas = new Map();
  for (const s of salidas.values()) {
    const f = Math.min(1, [...s.equipos.values()].reduce((a, b) => a + b, 0) / s.n);
    zonas.set(s.col, Math.max(zonas.get(s.col) || 0, f));
  }
  return zonas;
}

// Map colonia → fracción 0..1 cubierta. Reparte las zonas de varias colonias
// juntas ("k1,k2") y las secciones electorales ("S2881") entre las colonias
// que abarcan; `d` es lo que devuelve cargarResultados() (por el cruce).
export function avancePorColonia(reportes, d) {
  const directo = new Map();
  const porSecciones = new Map();
  const deSeccion = new Map();
  for (const [clave, f] of avancePorZona(reportes)) {
    for (const k of clave.split(',').filter(Boolean)) {
      const destino = /^S\d+$/.test(k) ? deSeccion : directo;
      destino.set(k, Math.max(destino.get(k) || 0, f));
    }
  }
  if (deSeccion.size) {
    for (const [k, cruce] of Object.entries(d.cruce)) {
      const f = cruce.reduce((a, [s, parte]) => a + parte * (deSeccion.get('S' + s) || 0), 0);
      if (f > 0) porSecciones.set(k, Math.min(1, f));
    }
  }
  const final = new Map(directo);
  for (const [k, f] of porSecciones) final.set(k, Math.max(final.get(k) || 0, f));
  return final;
}

// Suma de viviendas cubiertas dentro de una lista de colonias.
export const viviendasCubiertas = (colonias, avance) =>
  colonias.reduce((s, c) => s + (c.v || 0) * (avance.get(c.k) || 0), 0);

// ---------- semanas (lunes a domingo, hora del aparato) ---------------------
export function inicioDeSemana(fecha = new Date()) {
  const d = new Date(fecha);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
export function masDias(fecha, dias) {
  const d = new Date(fecha);
  d.setDate(d.getDate() + dias);
  return d;
}
const corta = (d) => d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }).replace('.', '');
export const nombreSemana = (lunes) => `${corta(lunes)} – ${corta(masDias(lunes, 6))}`;
export const diaCorto = corta;

// ---------- meta (se guarda en este aparato) --------------------------------
const KEY_META = 'geobrigada_meta';
export function cargarMeta() {
  try {
    return JSON.parse(localStorage.getItem(KEY_META)) || {};
  } catch {
    return {};
  }
}
export const guardarMeta = (m) => localStorage.setItem(KEY_META, JSON.stringify(m));
