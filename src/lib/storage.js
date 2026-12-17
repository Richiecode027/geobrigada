// Persistencia local (localStorage). En la fase 2 esto se reemplaza/complementa
// con una base de datos en la nube (Supabase) para centralizar reportes.

const KEY_REPORTES = 'geobrigada_reportes';
const KEY_PROGRESO = 'geobrigada_progreso_'; // + identificador de ruta
const KEY_ACTIVIDADES = 'geobrigada_actividades';
const KEY_PLAN = 'geobrigada_plan'; // reparto de colonias entre brigadas
const KEY_CAMPANAS = 'geobrigada_campanas';
const KEY_RUTA_ACTIVA = 'geobrigada_ruta_activa';

// Recuerda en qué ruta va el brigadista (dentro del APK, Android a veces
// reconstruye la pantalla desde cero para liberar memoria, aunque el GPS de
// fondo siga vivo; sin esto, al reabrir se vería la pantalla de Planear en
// vez de la ruta). Se borra al terminar el recorrido (ver Brigadista.jsx).
export function guardarRutaActiva(params) {
  try {
    localStorage.setItem(KEY_RUTA_ACTIVA, JSON.stringify(params));
  } catch {
    /* si falla, el brigadista puede volver a tocar su link de WhatsApp */
  }
}

export function cargarRutaActiva() {
  try {
    return JSON.parse(localStorage.getItem(KEY_RUTA_ACTIVA));
  } catch {
    return null;
  }
}

export function borrarRutaActiva() {
  localStorage.removeItem(KEY_RUTA_ACTIVA);
}

export function cargarReportes() {
  try {
    return JSON.parse(localStorage.getItem(KEY_REPORTES)) || [];
  } catch {
    return [];
  }
}

export function guardarReporte(reporte) {
  const todos = cargarReportes();
  todos.unshift({ ...reporte, id: Date.now().toString(36) });
  localStorage.setItem(KEY_REPORTES, JSON.stringify(todos));
  // Lo escucha src/lib/campana.js para apuntarle los km a quien caminó.
  window.dispatchEvent(new CustomEvent('geobrigada:reporte', { detail: reporte }));
}

export function borrarReporte(id) {
  const todos = cargarReportes().filter((r) => r.id !== id);
  localStorage.setItem(KEY_REPORTES, JSON.stringify(todos));
}

// Importa reportes recibidos de los brigadistas (archivos JSON compartidos
// por WhatsApp). Ignora los que ya existen (misma fecha+equipo+colonia).
export function importarReportes(nuevos) {
  const todos = cargarReportes();
  const firma = (r) => `${r.fecha}|${r.equipo}|${r.colonia}`;
  const vistas = new Set(todos.map(firma));
  let agregados = 0;
  for (const r of nuevos) {
    if (!r || !r.fecha || !r.equipo) continue;
    if (vistas.has(firma(r))) continue;
    vistas.add(firma(r));
    todos.unshift({
      ...r,
      id: (Date.parse(r.fecha) || Date.now()).toString(36) + '_eq' + r.equipo
    });
    agregados++;
  }
  localStorage.setItem(KEY_REPORTES, JSON.stringify(todos));
  return agregados;
}

// Progreso de la lista de calles del brigadista (sobrevive si recarga la página).
export function cargarProgreso(claveRuta) {
  try {
    return JSON.parse(localStorage.getItem(KEY_PROGRESO + claveRuta)) || {};
  } catch {
    return {};
  }
}

export function guardarProgreso(claveRuta, progreso) {
  localStorage.setItem(KEY_PROGRESO + claveRuta, JSON.stringify(progreso));
}

export function limpiarProgreso(claveRuta) {
  localStorage.removeItem(KEY_PROGRESO + claveRuta);
}

// Actividades que el coordinador ha usado (Folletos, Cubetas, Apoyos…): se
// recuerdan para sugerirlas la próxima vez, en vez de una lista fija.
export function cargarActividades() {
  try {
    return JSON.parse(localStorage.getItem(KEY_ACTIVIDADES)) || [];
  } catch {
    return [];
  }
}

export function recordarActividad(act) {
  const a = (act || '').trim();
  if (!a) return cargarActividades();
  const lista = cargarActividades().filter(
    (x) => x.toLowerCase() !== a.toLowerCase()
  );
  lista.unshift(a); // la más reciente primero
  const recortada = lista.slice(0, 30);
  localStorage.setItem(KEY_ACTIVIDADES, JSON.stringify(recortada));
  return recortada;
}

// Campañas usadas (Presidencia, Diputación, Evangélica…): igual que actividades.
export function cargarCampanas() {
  try {
    return JSON.parse(localStorage.getItem(KEY_CAMPANAS)) || [];
  } catch {
    return [];
  }
}

export function recordarCampana(camp) {
  const a = (camp || '').trim();
  if (!a) return cargarCampanas();
  const lista = cargarCampanas().filter((x) => x.toLowerCase() !== a.toLowerCase());
  lista.unshift(a);
  const recortada = lista.slice(0, 30);
  localStorage.setItem(KEY_CAMPANAS, JSON.stringify(recortada));
  return recortada;
}

// Plan de reparto de colonias entre brigadas (vive en el dispositivo del
// coordinador). Estructura: { campana, actividad, brigadas, pool, asignacion }.
export function cargarPlan() {
  try {
    return JSON.parse(localStorage.getItem(KEY_PLAN)) || null;
  } catch {
    return null;
  }
}

export function guardarPlan(plan) {
  localStorage.setItem(KEY_PLAN, JSON.stringify(plan));
}
