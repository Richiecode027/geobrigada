// Reglas de Campaña que no dependen de la pantalla: quién captura, avisos que
// me tocan, saldos de material, horas y km por persona, casillas y conteo.
import { guardar, leer } from './registros.js';
import { idDispositivo } from './dispositivo.js';
import { cargarRutaActiva, cargarPlan } from './storage.js';
import { actividadDe, brigadaDe, entregadosDe, kmDe } from './avance.js';

export const normal = (s) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const igual = (a, b) => normal(a) === normal(b);
export const numero = (x) => Math.round(x || 0).toLocaleString('es-MX');
export const sinRepetir = (lista) => {
  const vistos = new Map();
  for (const x of lista) if (normal(x) && !vistos.has(normal(x))) vistos.set(normal(x), String(x).trim());
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
};

// ---------- fechas ------------------------------------------------------------
const dos = (n) => String(n).padStart(2, '0');
export const dia = (f = new Date()) => {
  const d = new Date(f);
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};
export const enDias = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dia(d);
};
export const cuando = (iso) =>
  iso
    ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '';
export const hora = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }) : '';
// "2027-06-06" es un día, no una hora: se arma con la hora local para que no salga el día anterior.
export const fechaLarga = (d) =>
  new Date(d + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });

// ---------- teléfonos ---------------------------------------------------------
export const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
// Últimos 10 dígitos: "+52 1 443 123 4567" y "4431234567" son el mismo.
export const telefono10 = (t) => soloDigitos(t).slice(-10);
export const linkWhatsApp = (t, texto = '') =>
  `https://wa.me/52${telefono10(t)}${texto ? '?text=' + encodeURIComponent(texto) : ''}`;

// ---------- quién usa este aparato --------------------------------------------
const KEY_YO = 'geobrigada_yo';
export function cargarYo() {
  try {
    return JSON.parse(localStorage.getItem(KEY_YO)) || {};
  } catch {
    return {};
  }
}
export function guardarYo(yo) {
  localStorage.setItem(KEY_YO, JSON.stringify(yo));
  window.dispatchEvent(new Event('geobrigada:yo'));
}
export const firma = () => {
  const { nombre = '', brigada = '' } = cargarYo();
  return { quien: nombre, brigadaQuien: brigada };
};

export const brigadasConocidas = (personas = leer('persona')) =>
  sinRepetir([
    ...(cargarPlan()?.brigadas || []).map((b) => b.nombre),
    ...personas.map((p) => p.brigada),
    cargarYo().brigada
  ]);

// ---------- avisos -------------------------------------------------------------
const DIAS_AVISO = 3; // uno más viejo ya no interrumpe; sigue en la lista
export const idEnterado = (aviso) => `enterado_${aviso}_${idDispositivo()}`;

export function avisosParaMi(avisos, enterados) {
  const ruta = cargarRutaActiva() || {};
  const mias = [cargarYo().brigada, ruta.brigada].filter(Boolean);
  const yaVi = new Set(enterados.map((e) => e.id));
  const desde = new Date(Date.now() - DIAS_AVISO * 86400000).toISOString();
  return avisos.filter(
    (a) =>
      a.fecha > desde &&
      a.aparato !== idDispositivo() &&
      !yaVi.has(idEnterado(a.id)) &&
      (!a.brigada || mias.some((b) => igual(b, a.brigada))) &&
      // Sin ruta abierta no se sabe qué equipo es: se le enseña de todos modos.
      (!a.equipo || !ruta.equipo || String(a.equipo) === String(ruta.equipo))
  );
}

// Solo se aceptan links de ruta, y de ellos solo los datos: un aviso no puede
// mandar a nadie a otra página.
export function datosDeRuta(texto) {
  const m = String(texto || '').match(/https?:\/\/\S+/);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    return u.searchParams.get('t') && u.searchParams.get('n') ? u.search : null;
  } catch {
    return null;
  }
}

// ---------- material -----------------------------------------------------------
export const CLASES_MATERIAL = [
  { id: 'entrada', n: 'Llegó a bodega' },
  { id: 'entrega', n: 'Se le dio a una brigada' },
  { id: 'devolucion', n: 'Regresó a bodega' },
  { id: 'repartido', n: 'Se repartió sin recorrido' }
];

// Cuánto hay de cada material. Lo repartido sale de los reportes de recorrido
// cuya ACTIVIDAD se llama igual que el material ("Folletos"), desde el día en
// que ese material se empezó a controlar, más lo anotado a mano.
export function saldos(movimientos, reportes) {
  const materiales = new Map();
  const de = (nombre) => {
    const k = normal(nombre);
    if (!materiales.has(k)) {
      materiales.set(k, { nombre: nombre.trim(), desde: null, entrada: 0, entrega: 0, devolucion: 0, repartido: 0, brigadas: new Map() });
    }
    return materiales.get(k);
  };
  const brigada = (m, nombre) => {
    const k = normal(nombre);
    if (!m.brigadas.has(k)) m.brigadas.set(k, { nombre, entrega: 0, devolucion: 0, repartido: 0 });
    return m.brigadas.get(k);
  };
  for (const x of movimientos) {
    const m = de(x.material);
    const cant = Number(x.cantidad) || 0;
    m.nombre = x.material.trim(); // vienen del más nuevo al más viejo: se queda el primero que se escribió
    m[x.clase] += cant;
    if (!m.desde || x.dia < m.desde) m.desde = x.dia;
    if (x.clase !== 'entrada') brigada(m, x.brigada || 'Sin brigada')[x.clase] += cant;
  }
  const sinMaterial = new Map();
  for (const r of reportes) {
    const cant = entregadosDe(r) || 0;
    if (!cant) continue;
    const m = materiales.get(normal(actividadDe(r)));
    if (!m) sinMaterial.set(actividadDe(r), (sinMaterial.get(actividadDe(r)) || 0) + cant);
    else if (dia(r.fecha) >= m.desde) {
      m.repartido += cant;
      brigada(m, brigadaDe(r)).repartido += cant;
    }
  }
  return {
    materiales: [...materiales.values()].map((m) => ({
      ...m,
      bodega: m.entrada - m.entrega + m.devolucion,
      brigadas: [...m.brigadas.values()]
        .map((b) => ({ ...b, queda: b.entrega - b.devolucion - b.repartido }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true }))
    })),
    sinMaterial: [...sinMaterial].map(([actividad, cantidad]) => ({ actividad, cantidad }))
  };
}

// ---------- personal -----------------------------------------------------------
// Jornadas abiertas en ESTE aparato: el que lo trae pasa lista a su equipo.
export const jornadasAqui = (asistencias) =>
  asistencias.filter((a) => !a.salida && a.aparato === idDispositivo());

const TOPE_HORAS = 16; // se les olvidó marcar la salida: no cuenta como horas
export const horasDe = (a) => {
  if (!a.salida) return 0;
  const h = (Date.parse(a.salida) - Date.parse(a.entrada)) / 3600000;
  return h > 0 && h <= TOPE_HORAS ? h : 0;
};
export const olvidoSalida = (a) =>
  a.salida
    ? Date.parse(a.salida) - Date.parse(a.entrada) > TOPE_HORAS * 3600000
    : Date.now() - Date.parse(a.entrada) > TOPE_HORAS * 3600000;

export function resumenPersonal(personas, asistencias, recorridos, desde = null, hasta = null) {
  const dentro = (f) => (!desde || Date.parse(f) >= +desde) && (!hasta || Date.parse(f) < +hasta);
  const filas = new Map(
    personas.map((p) => [p.id, { ...p, dias: new Set(), horas: 0, km: 0, entregados: 0, salidas: 0, olvidos: 0 }])
  );
  for (const a of asistencias) {
    const f = filas.get(a.persona);
    if (!f || !dentro(a.entrada)) continue;
    f.dias.add(dia(a.entrada));
    f.horas += horasDe(a);
    if (olvidoSalida(a)) f.olvidos++;
  }
  for (const r of recorridos) {
    if (!dentro(r.fecha)) continue;
    for (const id of r.personas || []) {
      const f = filas.get(id);
      if (!f) continue;
      f.km += r.km || 0;
      f.entregados += r.entregados || 0;
      f.salidas++;
    }
  }
  return [...filas.values()].map((f) => ({ ...f, dias: f.dias.size }));
}

// Al terminar un recorrido se le apuntan los km a quienes tienen la jornada
// abierta en este aparato. El reporte de siempre se guarda igual, pase lo que pase.
window.addEventListener('geobrigada:reporte', ({ detail: r }) => {
  const personas = jornadasAqui(leer('asistencia')).map((a) => a.persona);
  if (!personas.length) return;
  guardar(
    'recorrido',
    {
      personas,
      fecha: r.fecha,
      colonia: r.colonia,
      actividad: r.actividad || 'Reparto',
      brigada: r.brigada || '',
      equipo: r.equipo,
      km: Math.round(kmDe(r) * 100) / 100,
      entregados: r.entregados || 0
    },
    `recorrido_${r.fecha}_${idDispositivo()}`
  ).catch(() => {});
});

// ---------- día de la elección ---------------------------------------------------
export const ID_ELECCION = 'ajuste_eleccion';
const PARTIDOS_2024 = [
  { id: 'pan', n: 'PAN-PRD' },
  { id: 'morena', n: 'MORENA-PT-PVEM' },
  { id: 'pri', n: 'PRI' },
  { id: 'mc', n: 'MC' },
  { id: 'tmx', n: 'Tiempo X México' },
  { id: 'pes', n: 'Encuentro Solidario' }
];
const ELECCION_INICIAL = {
  dia: '2027-06-06',
  elecciones: [
    { id: 'ayun', n: 'Presidencia municipal', opciones: PARTIDOS_2024 },
    { id: 'diploc', n: 'Diputación local', opciones: PARTIDOS_2024 }
  ]
};
export const ajustesEleccion = (ajustes) => ({
  ...ELECCION_INICIAL,
  ...ajustes.find((a) => a.id === ID_ELECCION)
});

const ETIQUETA_CASILLA = [
  [/^B$/, () => 'Básica'],
  [/^C(\d+)$/, (n) => `Contigua ${+n}`],
  [/^E(\d+)$/, (n) => `Extraordinaria ${+n}`],
  [/^E(\d+)C(\d+)$/, (n, c) => `Extraordinaria ${+n}, contigua ${+c}`],
  [/^S(\d+)$/, (n) => `Especial ${+n}`]
];
export function nombreCasilla(c) {
  for (const [patron, fn] of ETIQUETA_CASILLA) {
    const m = patron.exec(c);
    if (m) return fn(...m.slice(1));
  }
  return c;
}
// La que sigue en una sección: Básica, Contigua 1, Contigua 2…
export function siguienteCasilla(existentes) {
  if (!existentes.includes('B')) return 'B';
  for (let i = 1; ; i++) {
    const c = 'C' + dos(i);
    if (!existentes.includes(c)) return c;
  }
}

let catalogo = null;
export async function cargarCasillas() {
  if (!catalogo) {
    const r = await fetch(import.meta.env.BASE_URL + 'casillas_morelia.json');
    if (!r.ok) throw new Error('No se pudo cargar la lista de casillas.');
    catalogo = (await r.json()).secciones;
  }
  return catalogo;
}
export const idCasilla = (s, c) => `casilla_${s}_${c}`;
export const idActa = (eleccion, s, c) => `acta_${eleccion}_${s}_${c}`;

// Catálogo de 2024 + lo capturado (representante, dirección, avance del día).
// Las quitadas no salen; las agregadas a mano sí. Map sección → [casillas].
export function juntarCasillas(catalogoCasillas, capturadas) {
  const porId = new Map(capturadas.map((c) => [c.id, c]));
  const salida = new Map();
  for (const [s, lista] of Object.entries(catalogoCasillas)) {
    const seccion = Number(s);
    const casillas = lista.map(([casilla, nominal]) => {
      const id = idCasilla(s, casilla);
      const c = porId.get(id);
      porId.delete(id);
      return { nominal, ...c, id, seccion, casilla };
    });
    salida.set(seccion, casillas);
  }
  for (const c of porId.values()) {
    if (salida.has(c.seccion)) salida.get(c.seccion).push({ nominal: 0, ...c });
  }
  for (const [s, l] of salida) {
    salida.set(s, l.filter((c) => !c.quitada).sort((a, b) => (a.casilla < b.casilla ? -1 : 1)));
  }
  return salida;
}

// Suma de las actas capturadas. `casillas` = cuántas se esperan en total.
export function contar(actas, eleccion, filtro = () => true) {
  const suyas = actas.filter((a) => a.eleccion === eleccion.id && filtro(a));
  const votos = eleccion.opciones.map((o) => suyas.reduce((s, a) => s + (a.votos?.[o.id] || 0), 0));
  const otros = suyas.reduce((s, a) => s + (a.nulos || 0) + (a.noReg || 0), 0);
  const total = votos.reduce((a, b) => a + b, 0) + otros;
  return {
    actas: suyas.length,
    total,
    otros,
    lugares: eleccion.opciones
      .map((o, i) => ({ ...o, votos: votos[i], pct: total ? (100 * votos[i]) / total : 0 }))
      .sort((a, b) => b.votos - a.votos)
  };
}
