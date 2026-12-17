// Guardado de todo lo de Campaña (simpatizantes, casillas, material, avisos…).
//
// Primero el TELÉFONO, después la nube: cada cosa que se anota queda guardada
// en el aparato (IndexedDB) al instante y se forma en una cola; la cola se sube
// cuando hay internet. Así se puede capturar una jornada entera sin señal.
//
// En la nube es una sola tabla, `registros` (scripts/esquema-supabase.sql). Se
// manda solo lo que cambió y la base lo junta con lo que ya había; de regreso
// se baja solo lo que cambió desde la última vez.

import { useEffect, useSyncExternalStore } from 'react';
import { nubeConfigurada, pedirNube, subirFotoBardaNueva, urlFotoNube } from './nube.js';
import { idDispositivo } from './dispositivo.js';

const KEY_CURSOR = 'geobrigada_registros_cursor';
const KEY_COMPLETA = 'geobrigada_registros_completa';
const CADA_COMPLETA = 7 * 86400000; // de vez en cuando se baja todo, por si algo se limpió en la nube
const ENCIMADO = 30000; // se repiten los últimos 30 s por si dos guardados se cruzaron
const PAGINA = 1000;
const LOTE = 200;

// ---------- base del aparato -------------------------------------------------
let abriendo = null;
function abrir() {
  abriendo ||= new Promise((ok, mal) => {
    const p = indexedDB.open('geobrigada_campana', 1);
    p.onupgradeneeded = () => {
      p.result.createObjectStore('filas', { keyPath: 'id' });
      p.result.createObjectStore('cola', { keyPath: 'id' });
      p.result.createObjectStore('fotos', { keyPath: 'nombre' });
    };
    p.onsuccess = () => ok(p.result);
    p.onerror = () => mal(p.error);
  });
  return abriendo;
}

// Corre `fn(almacenes)` en una sola operación: o se guarda todo o nada.
async function operacion(nombres, modo, fn) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(nombres, modo);
    let salida;
    t.oncomplete = () => ok(salida);
    t.onerror = t.onabort = () => mal(t.error || new Error('el teléfono no pudo guardar'));
    fn(Object.fromEntries(nombres.map((n) => [n, t.objectStore(n)])), (v) => (salida = v));
  });
}
const leerTodo = (nombre) =>
  operacion([nombre], 'readonly', (a, dar) => {
    const p = a[nombre].getAll();
    p.onsuccess = () => dar(p.result);
  });

// ---------- copia en memoria, que es lo que leen las pantallas ---------------
const memoria = new Map(); // id → { id, tipo, datos }
const locales = new Map(); // foto que todavía no sube → dirección temporal
const listas = new Map(); // tipo → arreglo ya armado (se rehace al cambiar)
const oyentes = new Set();
let estado = { pendientes: 0, error: null, ultima: null, cargado: false };

function avisar() {
  for (const o of oyentes) o();
}
function cambiarEstado(c) {
  estado = { ...estado, ...c };
  avisar();
}
function poner(fila) {
  memoria.set(fila.id, fila);
  listas.delete(fila.tipo);
}

let preparando = null;
export function preparar() {
  preparando ||= (async () => {
    const [filas, cola, fotos] = await Promise.all([leerTodo('filas'), leerTodo('cola'), leerTodo('fotos')]);
    filas.forEach(poner);
    for (const f of fotos) locales.set(f.nombre, URL.createObjectURL(f.blob));
    cambiarEstado({ cargado: true, pendientes: cola.length + fotos.length });
  })().catch((e) => {
    preparando = null;
    cambiarEstado({ cargado: true, error: 'aparato' });
    throw e;
  });
  return preparando;
}

// ---------- anotar -----------------------------------------------------------
export const nuevoId = (tipo) =>
  `${tipo}_${crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)}`;

// Anota algo nuevo o corrige lo que ya está (si `id` existe, solo se cambian
// los campos de `cambios`). Regresa el id cuando YA quedó guardado en el
// aparato; si truena, es que no se guardó y hay que decirlo.
// Con `luego` no sube en ese instante: se va con la siguiente sincronización.
export async function guardar(tipo, cambios, id = nuevoId(tipo), { luego = false } = {}) {
  await preparar();
  const anterior = memoria.get(id);
  const nuevos = anterior ? cambios : { fecha: new Date().toISOString(), ...cambios };
  const fila = { id, tipo, datos: { ...anterior?.datos, ...nuevos } };
  await operacion(['filas', 'cola'], 'readwrite', ({ filas, cola }) => {
    filas.put(fila);
    const p = cola.get(id);
    p.onsuccess = () => {
      const ya = p.result;
      cola.put({ id, tipo, cambios: { ...ya?.cambios, ...nuevos }, v: (ya?.v || 0) + 1 });
    };
  });
  poner(fila);
  avisar();
  contar();
  if (!luego) sincronizar();
  return id;
}

// Quitar no borra: lo marca, igual que en el resto de GeoBrigada.
export const borrar = (tipo, id) => guardar(tipo, { borrado: true }, id);

// Guarda una foto ya comprimida y regresa su nombre, que va en el registro.
export async function guardarFoto(blob, tipo) {
  await preparar();
  const nombre = nuevoId(tipo) + '.jpg';
  await operacion(['fotos'], 'readwrite', ({ fotos }) => fotos.put({ nombre, blob }));
  locales.set(nombre, URL.createObjectURL(blob));
  contar();
  return nombre;
}
export const urlFoto = (nombre) => locales.get(nombre) || urlFotoNube(nombre);

async function contar() {
  const [cola, fotos] = await Promise.all([leerTodo('cola'), leerTodo('fotos')]);
  cambiarEstado({ pendientes: cola.length + fotos.length });
}

// ---------- nube -------------------------------------------------------------
class ErrorNube extends Error {
  constructor(clase, codigo) {
    super(clase);
    this.clase = clase;
    this.codigo = codigo;
  }
}
async function pedir(ruta, opciones) {
  let r;
  try {
    r = await pedirNube(ruta, opciones);
  } catch {
    throw new ErrorNube('sin-red');
  }
  if (r.ok) return r;
  // 404 = la tabla todavía no existe en Supabase (falta correr el script).
  throw new ErrorNube(r.status === 404 ? 'sin-tabla' : 'nube', r.status);
}

async function subirLote(lote) {
  await pedir('registros?on_conflict=id', {
    metodo: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    cuerpo: lote.map((x) => ({ id: x.id, tipo: x.tipo, datos: x.cambios, dispositivo: idDispositivo() }))
  });
  // Se quita de la cola solo si nadie lo volvió a cambiar mientras subía.
  await operacion(['cola'], 'readwrite', ({ cola }) => {
    for (const x of lote) {
      const p = cola.get(x.id);
      p.onsuccess = () => {
        if (p.result?.v === x.v) cola.delete(x.id);
      };
    }
  });
}

async function subir() {
  const cola = await leerTodo('cola');
  let falla = null;
  for (let i = 0; i < cola.length; i += LOTE) {
    const lote = cola.slice(i, i + LOTE);
    try {
      await subirLote(lote);
    } catch (e) {
      if (e.clase !== 'nube' || !(e.codigo >= 400 && e.codigo < 500)) throw e;
      // Uno del grupo viene mal: de uno en uno, para que no detenga a los demás.
      for (const x of lote) {
        await subirLote([x]).catch((e2) => {
          if (e2.clase === 'sin-red') throw e2;
          falla = e2;
        });
      }
    }
  }
  if (falla) throw falla;
}

async function subirFotos() {
  for (const { nombre, blob } of await leerTodo('fotos')) {
    const url = await subirFotoBardaNueva(nombre.replace(/\.jpg$/, ''), blob);
    if (url) await operacion(['fotos'], 'readwrite', ({ fotos }) => fotos.delete(nombre));
  }
}

async function bajar(completa) {
  const cursor = completa ? null : localStorage.getItem(KEY_CURSOR);
  const filtro = cursor
    ? `&actualizado=gte.${encodeURIComponent(new Date(Date.parse(cursor) - ENCIMADO).toISOString())}`
    : '';
  // Cada página arranca en la hora donde acabó la anterior (no por número de
  // renglón): si alguien guarda algo a la mitad, no se salta nada.
  const bajadas = new Map();
  let desde = filtro;
  let ultimo = null;
  for (;;) {
    const r = await pedir(
      `registros?select=id,tipo,datos,actualizado&order=actualizado.asc,id.asc&limit=${PAGINA}${desde}`
    );
    const pagina = await r.json();
    for (const f of pagina) bajadas.set(f.id, f);
    const fin = pagina[pagina.length - 1]?.actualizado;
    if (pagina.length < PAGINA || fin === ultimo) {
      ultimo = fin || ultimo;
      break;
    }
    ultimo = fin;
    desde = `&actualizado=gte.${encodeURIComponent(fin)}`;
  }
  const filas = [...bajadas.values()];
  // Lo que está en la cola todavía no llega a la nube: manda sobre lo bajado.
  await operacion(['filas', 'cola'], 'readwrite', (a) => {
    const p = a.cola.getAll();
    p.onsuccess = () => {
      const pendientes = new Map(p.result.map((x) => [x.id, x.cambios]));
      const llegaron = new Set(filas.map((f) => f.id));
      // Si la nube contesta VACÍA no se borra nada: puede ser una falla suya, y
      // la copia de los teléfonos sería lo único que queda.
      if (completa && filas.length) {
        for (const [id, f] of memoria) {
          if (llegaron.has(id) || pendientes.has(id)) continue;
          a.filas.delete(id);
          memoria.delete(id);
          listas.delete(f.tipo);
        }
      }
      for (const { id, tipo, datos } of filas) {
        const fila = { id, tipo, datos: { ...datos, ...pendientes.get(id) } };
        if (JSON.stringify(memoria.get(id)?.datos) === JSON.stringify(fila.datos)) continue;
        a.filas.put(fila);
        poner(fila);
      }
    };
  });
  if (ultimo) localStorage.setItem(KEY_CURSOR, ultimo);
  if (completa) localStorage.setItem(KEY_COMPLETA, String(Date.now()));
}

let enCurso = null;
let otraVez = false;
export function sincronizar() {
  if (!nubeConfigurada()) return Promise.resolve();
  if (enCurso) {
    otraVez = true; // algo cambió mientras tanto: se repite al acabar
    return enCurso;
  }
  enCurso = (async () => {
    try {
      await preparar();
      do {
        otraVez = false;
        await subirFotos();
        await subir();
        const hace = Date.now() - Number(localStorage.getItem(KEY_COMPLETA) || 0);
        await bajar(hace > CADA_COMPLETA);
      } while (otraVez);
      cambiarEstado({ error: null, ultima: Date.now() });
    } catch (e) {
      cambiarEstado({ error: e.clase || 'aparato' });
    } finally {
      enCurso = null;
      await contar().catch(() => {});
    }
  })();
  return enCurso;
}

// ---------- para las pantallas -----------------------------------------------
const VACIA = [];
function lista(tipo) {
  if (!estado.cargado) return VACIA;
  if (!listas.has(tipo)) {
    const l = [];
    for (const f of memoria.values()) {
      if (f.tipo === tipo && !f.datos.borrado) l.push({ ...f.datos, id: f.id });
    }
    // Lo más reciente primero.
    l.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.id < b.id ? 1 : -1));
    listas.set(tipo, l);
  }
  return listas.get(tipo);
}
const suscribir = (fn) => {
  oyentes.add(fn);
  return () => oyentes.delete(fn);
};
export const leer = lista;
export const leerUno = (id) => memoria.get(id)?.datos;
export const useRegistros = (tipo) => useSyncExternalStore(suscribir, () => lista(tipo));
export const useEstadoNube = () => useSyncExternalStore(suscribir, () => estado);

// Mantiene al día el aparato mientras la pantalla está a la vista.
export function useSincronizar(cadaMs) {
  useEffect(() => {
    const ya = () => {
      if (!document.hidden) sincronizar();
    };
    ya();
    const t = setInterval(ya, cadaMs);
    window.addEventListener('online', ya);
    document.addEventListener('visibilitychange', ya);
    return () => {
      clearInterval(t);
      window.removeEventListener('online', ya);
      document.removeEventListener('visibilitychange', ya);
    };
  }, [cadaMs]);
}
