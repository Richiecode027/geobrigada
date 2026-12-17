// Resultado de cada visita: qué contestó la gente casa por casa, contado POR
// CUADRA. A propósito no se guarda la casa ni su ubicación: solo cuántas
// dijeron cada cosa, para que no quede anotada la opinión de nadie en particular.
//
// Cada aparato lleva su propia cuenta por día, ruta y cuadra; las pantallas
// suman las de todos. Así dos equipos en la misma calle nunca se pisan.
import { guardar, leer, leerUno, preparar } from './registros.js';
import { idDispositivo } from './dispositivo.js';
import { coloniaEnPunto, seccionEnPunto } from './colonias.js';
import { distanciaALinea } from './geo.js';
import { dia, firma } from './campana.js';

// Verde azulado y naranja, como en Resultados: azul y rojo se leerían como partidos.
export const RESPUESTAS = [
  { id: 'favor', icono: '👍', n: 'A favor', color: '#007567' },
  { id: 'indeciso', icono: '🤔', n: 'Indeciso', color: '#b9bcc2' },
  { id: 'contra', icono: '👎', n: 'En contra', color: '#e58a3c' },
  { id: 'nadie', icono: '🚪', n: 'No abrieron', color: '#4a5563' }
];

// ---------- en qué cuadra estoy ------------------------------------------------
const LEJOS_M = 80; // más lejos que esto no está en ninguna calle de la ruta
const BRINCO_M = 12; // parado en una esquina el GPS tiembla: no se cambia de cuadra por menos

// Cuadras cerca de `p`, de la más próxima a la más lejana, una por nombre de calle.
export function cuadrasCerca(unidades, p) {
  const orden = unidades
    .map((u) => ({ u, m: distanciaALinea(p, u.coords) }))
    .filter((x) => x.m <= LEJOS_M)
    .sort((a, b) => a.m - b.m);
  const calles = new Set();
  return orden.filter(({ u }) => !calles.has(u.name) && calles.add(u.name));
}

// `previa` = la cuadra de la lectura anterior; `calle` = la que se escogió a mano.
export function cuadraActual(unidades, p, previa, calle) {
  const cerca = cuadrasCerca(unidades, p);
  const aMano = calle && cerca.find((x) => x.u.name === calle);
  const mejor = aMano || cerca[0];
  if (!mejor) return null;
  if (previa && (!aMano || previa.name === calle)) {
    const m = distanciaALinea(p, previa.coords);
    if (m <= mejor.m + BRINCO_M) return previa;
  }
  return mejor.u;
}

const r5 = (x) => +x.toFixed(5);
export const claveCuadra = (u) => u.mid.map(r5).join(',');
// La forma de la calle sin los puntos que sobran en lo recto (para pintarla).
function formaDe(coords) {
  const f = [coords[0]];
  for (let i = 1; i < coords.length - 1; i++) {
    if (distanciaALinea(coords[i], [f[f.length - 1], coords[i + 1]]) > 1.5) f.push(coords[i]);
  }
  return [...f, coords[coords.length - 1]].map((c) => c.map(r5));
}

// ---------- anotar -------------------------------------------------------------
// Los toques se apuntan uno tras otro: dos muy seguidos leerían la misma cuenta.
let turno = Promise.resolve();
const porTurno = (fn) => (turno = turno.then(fn, fn));

async function sumar(id, cambios, base = {}) {
  await preparar();
  const ya = leerUno(id) || {};
  const cuenta = Object.fromEntries(
    Object.entries(cambios).map(([k, v]) => [k, Math.max(0, (ya[k] || 0) + v)])
  );
  // Sin prisa: sube con la revisión de cada 2 minutos, no un envío por casa.
  await guardar('visita', { ...base, ...cuenta }, id, { luego: true });
}

// Apunta una respuesta en la cuadra `u`. Regresa lo necesario para deshacerla.
export function anotar(u, cambios, ruta, params) {
  return porTurno(async () => {
    const cuadra = claveCuadra(u);
    const id = `visita_${dia()}_${ruta}_${cuadra}_${idDispositivo()}`;
    await preparar();
    let base;
    if (!leerUno(id)) {
      // Sin catálogo a la mano no se pierde la respuesta: se queda el nombre de la ruta.
      const [c, s] = await Promise.all([coloniaEnPunto(...u.mid), seccionEnPunto(...u.mid)]).catch(() => []);
      const { quien, brigadaQuien } = firma();
      base = {
        dia: dia(),
        cuadra,
        calle: u.name,
        linea: formaDe(u.coords),
        col: c?.k || params.col || '',
        colonia: c?.n || params.nombre || '',
        seccion: s ? String(s.s) : '',
        campana: params.campana || '',
        actividad: params.actividad || '',
        brigada: params.brigada || brigadaQuien || '',
        equipo: params.equipo,
        ruta,
        quien,
        aparato: idDispositivo()
      };
    }
    await sumar(id, cambios, base);
    return { id, cambios };
  });
}
export const deshacer = ({ id, cambios }) =>
  porTurno(() => sumar(id, Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, -v]))));

// ---------- cuentas --------------------------------------------------------------
export function contar(visitas) {
  const t = { favor: 0, indeciso: 0, contra: 0, nadie: 0, atendidas: 0 };
  for (const v of visitas) for (const k in t) t[k] += v[k] || 0;
  t.contestaron = t.favor + t.indeciso + t.contra;
  // Las que no abrieron, menos las que ya se alcanzaron en otra vuelta.
  t.pendientes = Math.max(0, t.nadie - t.atendidas);
  t.saldo = t.contestaron ? (100 * (t.favor - t.contra)) / t.contestaron : null;
  return t;
}
export const vacia = (t) => !t.contestaron && !t.nadie;

// Junta las visitas por `clave` ('cuadra', 'col'…): Map clave → visitas.
export function juntar(visitas, clave) {
  const m = new Map();
  for (const v of visitas) {
    if (!v[clave]) continue;
    if (!m.has(v[clave])) m.set(v[clave], []);
    m.get(v[clave]).push(v);
  }
  return m;
}

export const casas = (x) => `${x.toLocaleString('es-MX')} ${x === 1 ? 'casa' : 'casas'}`;
export function frase(t) {
  return [
    t.favor && `${t.favor} a favor`,
    t.indeciso && `${t.indeciso} ${t.indeciso === 1 ? 'indeciso' : 'indecisos'}`,
    t.contra && `${t.contra} en contra`,
    t.pendientes && `${t.pendientes} por regresar`
  ]
    .filter(Boolean)
    .join(' · ');
}

// Lo que se anotó hoy con ESTE aparato en esta ruta.
export const deHoy = (visitas, ruta) =>
  contar(visitas.filter((v) => v.ruta === ruta && v.dia === dia() && v.aparato === idDispositivo()));
// Para el resumen de WhatsApp: vacío si ese día no anotaron visitas.
export function resumenDeHoy(ruta) {
  const t = deHoy(leer('visita'), ruta);
  if (vacia(t)) return '';
  return `\nVisitas: ${t.favor} a favor, ${t.indeciso} indecisos, ${t.contra} en contra, ${t.nadie} no abrieron`;
}

// ---------- colores del mapa -------------------------------------------------------
export const ESCALA_SALDO = [
  { desde: 50, color: '#007567', texto: 'Casi todos a favor' },
  { desde: 15, color: '#3d9a92', texto: 'Más a favor que en contra' },
  { desde: -15, color: '#e3e3e0', texto: 'Parejo o indecisos' },
  { desde: -50, color: '#e58a3c', texto: 'Más en contra que a favor' },
  { desde: -Infinity, color: '#a84e0b', texto: 'Casi todos en contra' }
];
export const ESCALA_CASAS = [
  { desde: 10, color: '#0f4a96', texto: '10 casas o más' },
  { desde: 4, color: '#257de0', texto: 'De 4 a 9' },
  { desde: 1, color: '#9dc8f7', texto: 'De 1 a 3' }
];
export const colorDe = (escala, x) => escala.find((e) => x >= e.desde).color;
