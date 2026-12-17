// Conexión con la nube (Supabase) — fase 2.
//
// Mientras estos dos valores estén vacíos, la app funciona igual que siempre:
// reportes locales + WhatsApp. Al llenarlos, los reportes de los brigadistas
// suben solos a la nube y el coordinador los ve en su Historial.
//
// Los valores salen del proyecto de Supabase: Project Settings → API.
// La "anon key" es pública por diseño (va en el navegador); lo que puede
// hacer está limitado por las políticas de la tabla (ver scripts/esquema-supabase.sql).

import { idDispositivo } from './dispositivo.js';

const SUPABASE_URL = 'https://pxhiafunsxkdmcplwhul.supabase.co';
const SUPABASE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  'eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aGlhZnVuc3hrZG1jcGx3aHVsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODExNDgxNTAsImV4cCI6MjA5NjcyNDE1MH0.' +
  'jl7qlsobopVgg7HBFvWjSnQ8FexBEkbK6wjvku2_zxw';

const KEY_PENDIENTES = 'geobrigada_nube_pendientes';

export function nubeConfigurada() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

function cabeceras() {
  return {
    apikey: SUPABASE_KEY,
    Authorization: 'Bearer ' + SUPABASE_KEY,
    'Content-Type': 'application/json'
  };
}

// El reporte local usa camelCase; la tabla usa snake_case.
function aFila(r) {
  return {
    fecha: r.fecha,
    colonia: r.colonia,
    col: r.col || null,
    poly: r.poly || null,
    equipo: r.equipo,
    n_equipos: r.nEquipos,
    actividad: r.actividad || 'Reparto',
    campana: r.campana || null,
    brigada: r.brigada || null,
    km: r.km,
    porcentaje: r.porcentaje,
    entregados: r.entregados,
    notas: r.notas || '',
    recorrido: r.recorridoReal || []
  };
}

function aReporte(f) {
  return {
    id: 'nube_' + f.id,
    fecha: f.fecha,
    colonia: f.colonia,
    col: f.col,
    poly: f.poly,
    equipo: f.equipo,
    nEquipos: f.n_equipos,
    actividad: f.actividad || 'Reparto',
    campana: f.campana || '',
    brigada: f.brigada || '',
    km: Number(f.km) || 0,
    porcentaje: f.porcentaje,
    entregados: f.entregados,
    notas: f.notas,
    recorridoReal: f.recorrido || [],
    delaNube: true
  };
}

export async function subirReporte(r) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/reportes`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'return=minimal' },
      body: JSON.stringify(aFila(r))
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Si no había señal al terminar, el reporte espera aquí y se reintenta
// la próxima vez que la app abra con internet.
export function encolarPendiente(r) {
  try {
    const cola = JSON.parse(localStorage.getItem(KEY_PENDIENTES)) || [];
    cola.push(r);
    localStorage.setItem(KEY_PENDIENTES, JSON.stringify(cola));
  } catch {
    /* sin espacio: el reporte sigue guardado en el historial local */
  }
}

export async function subirPendientes() {
  if (!nubeConfigurada()) return 0;
  let cola;
  try {
    cola = JSON.parse(localStorage.getItem(KEY_PENDIENTES)) || [];
  } catch {
    cola = [];
  }
  if (cola.length === 0) return 0;
  const quedan = [];
  let subidos = 0;
  for (const r of cola) {
    if (await subirReporte(r)) subidos++;
    else quedan.push(r);
  }
  localStorage.setItem(KEY_PENDIENTES, JSON.stringify(quedan));
  return subidos;
}

export async function cargarReportesNube() {
  if (!nubeConfigurada()) return [];
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/reportes?select=*&order=creado.desc&limit=500`,
    { headers: cabeceras() }
  );
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return (await res.json()).map(aReporte);
}

// Todos los reportes pero SIN el recorrido del GPS (que es casi todo el peso):
// para sumar avances basta con los números. Por páginas, sin tope de 500.
export async function cargarReportesResumen() {
  if (!nubeConfigurada()) return [];
  const columnas =
    'id,fecha,colonia,col,equipo,n_equipos,actividad,campana,brigada,km,porcentaje,entregados,notas';
  const todos = [];
  for (let desde = 0; ; desde += 1000) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/reportes?select=${columnas}&order=id.asc&limit=1000&offset=${desde}`,
      { headers: cabeceras() }
    );
    if (!res.ok) throw new Error('la nube respondió ' + res.status);
    const filas = await res.json();
    todos.push(...filas.map(aReporte));
    if (filas.length < 1000) return todos;
  }
}

// ---------- posiciones en vivo (una fila por equipo, se va actualizando) ----

export async function subirPosicion(p) {
  if (!nubeConfigurada()) return;
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/posiciones`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ ...p, actualizado: new Date().toISOString() })
    });
  } catch {
    /* sin señal: la posición simplemente no se reporta esta vez */
  }
}

export async function cargarPosiciones(minutos = 30) {
  if (!nubeConfigurada()) return [];
  const desde = new Date(Date.now() - minutos * 60000).toISOString();
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/posiciones?actualizado=gte.${desde}&select=*&order=equipo.asc`,
    { headers: cabeceras() }
  );
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return res.json();
}

// ---------- rastro nativo (jul 2026) -----------------------------------------
// Puntos que el GPS mandó directo desde Android nativo (sin pasar por esta
// app) mientras el brigadista la tenía cerrada. Ver netlify/functions/
// gps-relay.js y el "relleno" al reabrir en Brigadista.jsx.

export async function leerRastroNativo(ruta, desde) {
  if (!nubeConfigurada()) return [];
  try {
    const filtroFecha = desde ? `&creado=gt.${encodeURIComponent(desde)}` : '';
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/rastro_nativo?ruta=eq.${encodeURIComponent(ruta)}` +
        `${filtroFecha}&select=lat,lng,creado&order=creado.asc&limit=2000`,
      { headers: cabeceras() }
    );
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

// ---------- bardas (jul 2026) ------------------------------------------------
// El catálogo de bardas vive en public/bardas.json (no cambia en la jornada);
// aquí solo se guarda el RESULTADO de cada visita, para que todos los equipos
// sepan cuáles ya se preguntaron y no se repita el trabajo.

export async function cargarPermisosBardas() {
  if (!nubeConfigurada()) return [];
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/bardas_permisos?select=*&order=actualizado.desc&limit=2000`,
    { headers: cabeceras() }
  );
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return res.json();
}

// Una fila por barda: si se vuelve a visitar, se actualiza la misma
// (merge-duplicates sobre la llave primaria barda_id).
//
// El resultado de la visita viaja en `estado` (con_permiso, sin_permiso,
// visitado, no_habitado). La columna vieja `permiso` se sigue llenando —
// true/false para los dos primeros, null para los otros — porque el Excel de
// corte y los scripts la leen.
export async function guardarPermisoBarda(p) {
  if (!nubeConfigurada()) return false;
  const permiso =
    p.estado === 'con_permiso' ? true : p.estado === 'sin_permiso' ? false : null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bardas_permisos`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        ...p,
        permiso,
        anulado: false,
        dispositivo: idDispositivo(),
        actualizado: new Date().toISOString()
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Deshacer un registro equivocado: la barda vuelve a contar como pendiente.
// No se borra la fila (la tabla no permite DELETE desde el teléfono, a
// propósito): se marca como anulada, dejando el rastro de que existió.
export async function anularPermisoBarda(bardaId) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/bardas_permisos?barda_id=eq.${encodeURIComponent(bardaId)}`,
      {
        method: 'PATCH',
        headers: { ...cabeceras(), Prefer: 'return=minimal' },
        body: JSON.stringify({
          anulado: true,
          dispositivo: idDispositivo(),
          actualizado: new Date().toISOString()
        })
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

// ---------- bardas agregadas desde el celular (jul 2026) --------------------
// A diferencia del catálogo (viene del Excel, no cambia en la jornada), estas
// las da de alta cualquier equipo desde la propia app: encontró una barda que
// nadie había capturado, le toma foto (opcional) y la sube con su GPS.

// `nombreArchivo` (sin extensión) identifica al archivo dentro del bucket —
// para poder guardar VARIAS fotos por barda, cada una necesita su propio
// nombre (antes era siempre "<id>.jpg", bueno solo para una). x-upsert deja
// reemplazar un archivo si ese nombre ya existía, en vez de fallar. Se le
// agrega ?v=<hora> a la URL para que el celular no siga enseñando una copia
// vieja que traía en su caché.
export async function subirFotoBardaNueva(nombreArchivo, blob) {
  if (!nubeConfigurada()) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/bardas-fotos-nuevas/${nombreArchivo}.jpg`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + SUPABASE_KEY,
        'Content-Type': 'image/jpeg',
        'x-upsert': 'true'
      },
      body: blob
    });
    if (!res.ok) return null;
    return (
      `${SUPABASE_URL}/storage/v1/object/public/bardas-fotos-nuevas/${nombreArchivo}.jpg` +
      `?v=${Date.now()}`
    );
  } catch {
    return null;
  }
}

// Corrige una barda ya guardada (dirección, colonia, ubicación o foto).
export async function actualizarBardaNueva(id, cambios) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/bardas_nuevas?id=eq.${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { ...cabeceras(), Prefer: 'return=minimal' },
        body: JSON.stringify({ ...cambios, dispositivo: idDispositivo() })
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

// Quitar una barda: no se borra la fila, se marca. Queda el rastro de que
// existió, igual que con los permisos anulados.
export async function borrarBardaNueva(id) {
  return actualizarBardaNueva(id, { borrado: true });
}

export async function guardarBardaNueva(fila) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bardas_nuevas`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'return=minimal' },
      body: JSON.stringify({ ...fila, dispositivo: idDispositivo() })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function cargarBardasNuevas() {
  if (!nubeConfigurada()) return [];
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/bardas_nuevas?borrado=is.false&select=*&order=creado.desc&limit=1000`,
    { headers: cabeceras() }
  );
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return res.json();
}

// ---------- ¿es buena barda? (ago 2026) --------------------------------------
// Independiente de si ya se le preguntó al dueño: sirve para decidir por
// dónde empezar. Aplica a cualquier barda, del Excel o agregada desde la app.

export async function cargarCalidadBardas() {
  if (!nubeConfigurada()) return [];
  const res = await fetch(`${SUPABASE_URL}/rest/v1/bardas_calidad?select=*`, {
    headers: cabeceras()
  });
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return res.json();
}

export async function marcarCalidadBarda(bardaId, buena, equipo) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bardas_calidad`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        barda_id: String(bardaId),
        buena,
        equipo: equipo || null,
        dispositivo: idDispositivo(),
        actualizado: new Date().toISOString()
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ---------- reservas de bardas (jul 2026) ------------------------------------
// Evita que dos equipos calculen la MISMA ruta si arrancan al mismo tiempo:
// al armar su recorrido, cada equipo aparta esas bardas por unas horas.

// Apartar es un acto A PROPÓSITO del equipo: escribe su nombre en la barda y
// guarda. No vence ni necesita que el teléfono ande avisando que sigue vivo —
// justamente por eso aguanta que se cierre la app, se acabe la pila o se
// pierda el teléfono. Se suelta borrando el nombre, o sola al registrar la
// visita.
//
// La columna `vence` se queda por compatibilidad con lo que ya había: se
// escribe muy lejos en el tiempo, que en la práctica es "no vence".
const SIN_VENCIMIENTO = '2099-12-31T00:00:00.000Z';

export async function cargarReservasBardas() {
  if (!nubeConfigurada()) return [];
  const ahora = new Date().toISOString();
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/bardas_reservadas?vence=gt.${ahora}&select=barda_id,equipo,vence`,
    { headers: cabeceras() }
  );
  if (!res.ok) throw new Error('la nube respondió ' + res.status);
  return res.json();
}

// Aparta una barda a nombre de un equipo. Devuelve si se pudo guardar: aquí
// sí importa saberlo, porque el equipo está esperando ver que quedó apartada.
export async function apartarBarda(bardaId, equipo) {
  if (!nubeConfigurada()) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/bardas_reservadas`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        barda_id: String(bardaId),
        equipo: equipo || null,
        dispositivo: idDispositivo(),
        vence: SIN_VENCIMIENTO
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Suelta bardas apartadas (al terminar el recorrido o al registrarlas): se
// vencen en el acto en vez de esperar. No se borra la fila — la tabla no
// permite DELETE desde el teléfono, igual que bardas_permisos.
export async function liberarReservasBardas(ids) {
  if (!nubeConfigurada() || ids.length === 0) return;
  const lista = ids.map((i) => `"${String(i).replace(/"/g, '')}"`).join(',');
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/bardas_reservadas?barda_id=in.(${encodeURIComponent(lista)})`, {
      method: 'PATCH',
      headers: { ...cabeceras(), Prefer: 'return=minimal' },
      body: JSON.stringify({ vence: new Date().toISOString(), dispositivo: idDispositivo() })
    });
  } catch {
    /* si falla, la reserva vence sola en RESERVA_MINUTOS */
  }
}

// ---------- campaña (dic 2026) -----------------------------------------------
// Petición directa a la nube, para src/lib/registros.js (tabla `registros`).
export function pedirNube(ruta, { metodo = 'GET', cuerpo, prefer } = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: { ...cabeceras(), ...(prefer ? { Prefer: prefer } : {}) },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
  });
}

// ---------- respaldo (oct 2026) ----------------------------------------------
// Lecturas COMPLETAS para src/lib/respaldo.js: la nube responde de a 1000
// filas como máximo, así que se piden por páginas, ordenadas por la llave
// para que ninguna fila se repita ni se salte entre una página y otra.

const POR_PAGINA = 1000;

export async function leerTablaCompleta(tabla, columnaOrden) {
  if (!nubeConfigurada()) return [];
  const filas = [];
  for (let desde = 0; ; desde += POR_PAGINA) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/${tabla}?select=*&order=${columnaOrden}.asc` +
        `&limit=${POR_PAGINA}&offset=${desde}`,
      { headers: cabeceras() }
    );
    if (!res.ok) throw new Error('la nube respondió ' + res.status);
    const pagina = await res.json();
    filas.push(...pagina);
    if (pagina.length < POR_PAGINA) return filas;
  }
}

// Nombres de TODOS los archivos del bucket de fotos de bardas nuevas, incluso
// los que ya no aparecen en ninguna barda (fotos quitadas al corregir).
export async function listarFotosNube() {
  if (!nubeConfigurada()) return [];
  const nombres = [];
  for (let desde = 0; ; desde += POR_PAGINA) {
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/bardas-fotos-nuevas`, {
      method: 'POST',
      headers: cabeceras(),
      body: JSON.stringify({
        prefix: '',
        limit: POR_PAGINA,
        offset: desde,
        sortBy: { column: 'name', order: 'asc' }
      })
    });
    if (!res.ok) throw new Error('el almacenamiento respondió ' + res.status);
    const pagina = await res.json();
    // Las "carpetas" vienen sin id; solo se quieren archivos.
    nombres.push(...pagina.filter((o) => o.id).map((o) => o.name));
    if (pagina.length < POR_PAGINA) return nombres;
  }
}

export const urlFotoNube = (nombre) =>
  `${SUPABASE_URL}/storage/v1/object/public/bardas-fotos-nuevas/${encodeURIComponent(nombre)}`;

// ---------- caché de calles compartido --------------------------------------
// El primer teléfono que descarga una colonia de OpenStreetMap la guarda aquí;
// los demás la leen de Supabase (rápido y confiable aunque OSM esté saturado).

const CACHE_CALLES_DIAS = 30;

// maxDias = null lee la copia aunque esté vieja (salvavidas cuando OSM falla).
export async function leerCallesNube(clave, maxDias = CACHE_CALLES_DIAS) {
  if (!nubeConfigurada()) return null;
  try {
    const filtroFecha = maxDias
      ? `&actualizado=gte.${new Date(Date.now() - maxDias * 86400000).toISOString()}`
      : '';
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/calles_cache?clave=eq.${encodeURIComponent(clave)}` +
        `${filtroFecha}&select=ways`,
      { headers: cabeceras() }
    );
    if (!res.ok) return null;
    const filas = await res.json();
    return filas.length > 0 ? filas[0].ways : null;
  } catch {
    return null;
  }
}

export async function guardarCallesNube(clave, ways) {
  if (!nubeConfigurada()) return;
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/calles_cache`, {
      method: 'POST',
      headers: { ...cabeceras(), Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ clave, ways, actualizado: new Date().toISOString() })
    });
  } catch {
    /* el caché compartido es opcional */
  }
}
