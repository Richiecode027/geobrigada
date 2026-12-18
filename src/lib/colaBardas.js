// Bardas sin señal. Todo lo que el equipo registra se guarda PRIMERO en el
// teléfono y se forma en una cola que sube sola cuando hay internet; y de lo
// que se lee de la nube queda una copia, para poder abrir la vista sin señal.
//
// Tiene las mismas funciones que nube.js para las cuatro tablas de bardas. La
// diferencia: `true` quiere decir "ya quedó guardado en este teléfono".
import { useSyncExternalStore } from 'react';
import {
  cargarBardasNuevas as nuevasDeNube,
  cargarCalidadBardas as calidadDeNube,
  cargarPermisosBardas as permisosDeNube,
  cargarReservasBardas as reservasDeNube,
  nubeConfigurada,
  pedirNube,
  subirFotoBardaNueva as subirFoto,
  urlFotoNube
} from './nube.js';
import { idDispositivo } from './dispositivo.js';

const LLAVE = {
  bardas_permisos: 'barda_id',
  bardas_nuevas: 'id',
  bardas_calidad: 'barda_id',
  bardas_reservadas: 'barda_id'
};
const LEER = {
  bardas_permisos: permisosDeNube,
  bardas_nuevas: nuevasDeNube,
  bardas_calidad: calidadDeNube,
  bardas_reservadas: reservasDeNube
};
const SIN_VENCIMIENTO = '2099-12-31T00:00:00.000Z';
const YA_VIEJO_MS = 60000; // lo que esperó más que esto pudo cruzarse con otro equipo

// ---------- en el aparato ---------------------------------------------------------
let abriendo = null;
function abrir() {
  abriendo ||= new Promise((ok, mal) => {
    const p = indexedDB.open('geobrigada_bardas', 1);
    p.onupgradeneeded = () => {
      p.result.createObjectStore('cola', { keyPath: 'n', autoIncrement: true });
      p.result.createObjectStore('fotos', { keyPath: 'nombre' });
      p.result.createObjectStore('copias', { keyPath: 'tabla' });
    };
    p.onsuccess = () => ok(p.result);
    p.onerror = () => {
      abriendo = null;
      mal(p.error);
    };
  });
  return abriendo;
}
async function hacer(almacen, modo, fn) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(almacen, modo);
    const p = fn(t.objectStore(almacen));
    t.oncomplete = () => ok(p?.result);
    t.onerror = t.onabort = () => mal(t.error || new Error('el teléfono no pudo guardar'));
  });
}
const todo = (almacen) => hacer(almacen, 'readonly', (a) => a.getAll());

let cola = []; // copia en memoria, en orden
const fotosLocales = new Map(); // dirección en la nube → dirección en el teléfono
const oyentes = new Set();
let estado = { pendientes: 0, rechazados: 0, avisos: [] };
function cambiar(c) {
  estado = { ...estado, ...c };
  for (const o of oyentes) o();
}
let fotosPendientes = 0;
const contar = () =>
  cambiar({ pendientes: cola.length + fotosPendientes, rechazados: cola.filter((o) => o.rechazado).length });

let preparando = null;
function preparar() {
  preparando ||= (async () => {
    const [ops, fotos] = await Promise.all([todo('cola'), todo('fotos')]);
    cola = ops;
    for (const f of fotos) fotosLocales.set(f.url, URL.createObjectURL(f.blob));
    fotosPendientes = fotos.length;
    contar();
  })().catch((e) => {
    preparando = null;
    throw e;
  });
  return preparando;
}

// Lo que falta por subir, encima de lo que dice la nube.
function encima(tabla, filas, ops = cola) {
  const llave = LLAVE[tabla];
  const m = new Map(filas.map((f) => [String(f[llave]), f]));
  for (const op of ops) {
    if (op.tabla !== tabla) continue;
    for (const id of op.ids) {
      if (op.poner || m.has(id)) m.set(id, { ...m.get(id), ...op.datos, [llave]: id });
    }
  }
  const ahora = new Date().toISOString();
  return [...m.values()].filter((f) =>
    tabla === 'bardas_nuevas' ? !f.borrado : tabla === 'bardas_reservadas' ? f.vence > ahora : true
  );
}

// ---------- leer -----------------------------------------------------------------------
// Lo último que bajó este teléfono: { filas, fecha } o null si nunca ha bajado.
export async function copiaDe(tabla) {
  try {
    await preparar();
    const c = await hacer('copias', 'readonly', (a) => a.get(tabla));
    return c ? { filas: encima(tabla, c.filas), fecha: c.fecha } : null;
  } catch {
    return null;
  }
}
async function leer(tabla) {
  await preparar().catch(() => {});
  const filas = encima(tabla, await LEER[tabla]());
  hacer('copias', 'readwrite', (a) => a.put({ tabla, filas, fecha: Date.now() })).catch(() => {});
  return filas;
}
export const cargarPermisosBardas = () => leer('bardas_permisos');
export const cargarBardasNuevas = () => leer('bardas_nuevas');
export const cargarCalidadBardas = () => leer('bardas_calidad');
// Las apartadas se releen a media captura: sin señal vale lo que ya se sabía.
export async function cargarReservasBardas() {
  try {
    return await leer('bardas_reservadas');
  } catch (e) {
    const c = await copiaDe('bardas_reservadas');
    if (!c) throw e;
    return c.filas;
  }
}

// ---------- anotar -----------------------------------------------------------------------
async function anotar(tabla, ids, datos, poner = false) {
  if (!nubeConfigurada()) return false;
  try {
    await preparar();
    const op = { tabla, ids: ids.map(String), datos: { ...datos, dispositivo: idDispositivo() }, poner, hecho: new Date().toISOString() };
    op.n = await hacer('cola', 'readwrite', (a) => a.add(op));
    cola.push(op);
    contar();
    // La copia también se pone al día: si se cierra la app sin señal, sigue ahí.
    const c = await hacer('copias', 'readonly', (a) => a.get(tabla));
    await hacer('copias', 'readwrite', (a) =>
      a.put({ tabla, fecha: c?.fecha || 0, filas: encima(tabla, c?.filas || [], [op]) })
    );
    subirBardas();
    return true;
  } catch {
    return false;
  }
}

export function guardarPermisoBarda(p) {
  const permiso = p.estado === 'con_permiso' ? true : p.estado === 'sin_permiso' ? false : null;
  return anotar('bardas_permisos', [p.barda_id], { ...p, permiso, anulado: false, actualizado: new Date().toISOString() }, true);
}
export const anularPermisoBarda = (id) =>
  anotar('bardas_permisos', [id], { anulado: true, actualizado: new Date().toISOString() });
export const guardarBardaNueva = (fila) =>
  anotar('bardas_nuevas', [fila.id], { borrado: false, ...fila }, true);
export const actualizarBardaNueva = (id, cambios) => anotar('bardas_nuevas', [id], cambios);
export const borrarBardaNueva = (id) => anotar('bardas_nuevas', [id], { borrado: true });
export const marcarCalidadBarda = (id, buena, equipo) =>
  anotar('bardas_calidad', [id], { buena, equipo: equipo || null, actualizado: new Date().toISOString() }, true);
export const apartarBarda = (id, equipo) =>
  anotar('bardas_reservadas', [id], { equipo: equipo || null, vence: SIN_VENCIMIENTO }, true);
export const liberarReservasBardas = (ids) =>
  ids.length ? anotar('bardas_reservadas', ids, { vence: new Date().toISOString() }) : Promise.resolve(true);

// La foto queda en el teléfono y su dirección definitiva se sabe desde ya.
export async function subirFotoBardaNueva(nombre, blob) {
  await preparar();
  const url = `${urlFotoNube(nombre + '.jpg')}?v=${Date.now()}`;
  await hacer('fotos', 'readwrite', (a) => a.put({ nombre, url, blob }));
  fotosLocales.set(url, URL.createObjectURL(blob));
  fotosPendientes++;
  contar();
  return url;
}
export const fotoLocal = (url) => fotosLocales.get(url);

// ---------- subir --------------------------------------------------------------------------
const filtro = (op) =>
  `${op.tabla}?${LLAVE[op.tabla]}=in.(${encodeURIComponent(op.ids.map((i) => `"${i.replace(/"/g, '')}"`).join(','))})`;

// Algo que se anotó sin señal puede llegar DESPUÉS de lo que otro equipo hizo
// con la misma barda. Si lo de la nube es más nuevo, se respeta.
async function llegoTarde(op) {
  if (!op.poner || Date.now() - Date.parse(op.hecho) < YA_VIEJO_MS) return null;
  if (op.tabla !== 'bardas_permisos' && op.tabla !== 'bardas_reservadas') return null;
  const r = await pedirNube(`${filtro(op)}&select=*`);
  if (!r.ok) return null;
  const [f] = await r.json();
  if (!f || f.dispositivo === op.datos.dispositivo) return null;
  if (op.tabla === 'bardas_permisos') {
    return !f.anulado && f.actualizado > op.hecho
      ? `${f.equipo || 'Otro equipo'} registró después la barda ${op.ids[0]}, que anotaste sin señal. Se quedó lo suyo.`
      : null;
  }
  return f.vence > new Date().toISOString() && f.equipo !== op.datos.equipo
    ? `${f.equipo || 'Otro equipo'} ya había apartado la barda ${op.ids[0]}, que apartaste sin señal. Es suya.`
    : null;
}

async function subirUna(op) {
  const tarde = await llegoTarde(op);
  if (tarde) {
    cambiar({ avisos: [...estado.avisos, tarde] });
    return 'lista';
  }
  const r = op.poner
    ? await pedirNube(`${op.tabla}?on_conflict=${LLAVE[op.tabla]}`, {
        metodo: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        cuerpo: op.ids.map((id) => ({ ...op.datos, [LLAVE[op.tabla]]: id }))
      })
    : await pedirNube(filtro(op), { metodo: 'PATCH', prefer: 'return=minimal', cuerpo: op.datos });
  if (r.ok) return 'lista';
  // 4xx = la nube no acepta ESTE dato: se deja marcado y no detiene a los demás.
  if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) return 'rechazado';
  throw new Error('la nube respondió ' + r.status);
}

let enCurso = null;
let otraVez = false;
export function subirBardas() {
  if (enCurso) {
    otraVez = true;
    return enCurso;
  }
  enCurso = (async () => {
    try {
      await preparar();
      do {
        otraVez = false;
        for (const op of [...cola]) {
          if ((await subirUna(op)) === 'lista') {
            await hacer('cola', 'readwrite', (a) => a.delete(op.n));
            cola = cola.filter((x) => x !== op);
          } else op.rechazado = true;
          contar();
        }
        // Las fotos al final: pesan, y lo importante es el registro.
        for (const f of await todo('fotos')) {
          if (!(await subirFoto(f.nombre, f.blob))) break;
          await hacer('fotos', 'readwrite', (a) => a.delete(f.nombre));
          fotosPendientes--;
          contar();
        }
      } while (otraVez);
    } catch {
      /* sin señal: se intenta en el siguiente aviso de conexión o en un minuto */
    } finally {
      enCurso = null;
    }
  })();
  return enCurso;
}

// Corre aunque se esté en otra sección: lo anotado sube solo.
const revisar = () => {
  if (!document.hidden) preparar().then(() => estado.pendientes && subirBardas()).catch(() => {});
};
window.addEventListener('online', revisar);
document.addEventListener('visibilitychange', revisar);
setInterval(revisar, 60000);
revisar();

const suscribir = (fn) => {
  oyentes.add(fn);
  return () => oyentes.delete(fn);
};
export const useColaBardas = () => useSyncExternalStore(suscribir, () => estado);
export const olvidarAvisos = () => cambiar({ avisos: [] });
