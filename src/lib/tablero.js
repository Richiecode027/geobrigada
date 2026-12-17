// Cuentas del Tablero del coordinador: avance contra la meta, por brigada, por
// distrito y por semana. Todo sale de aquí: la pantalla, el Excel y el PDF
// enseñan los mismos números porque usan este mismo resultado.

import {
  avancePorColonia,
  viviendasCubiertas,
  filtrar,
  brigadaDe,
  entregadosDe,
  kmDe,
  masDias
} from './avance.js';
import { distritoDeColonia } from './prioridad.js';

export const TERMINADA = 0.8; // igual que el verde de Cobertura
const SEMANAS_GRAFICA = 8;
const SEMANAS_RITMO = 4;

const suma = (a, f) => a.reduce((s, x) => s + f(x), 0);

// El plan de la pestaña Brigadas solo cuenta si es de lo que se está viendo.
export function planAplica(plan, { campana, actividad }) {
  return Boolean(
    plan?.pool?.length &&
      (!campana || !plan.campana || plan.campana === campana) &&
      (!actividad || !plan.actividad || plan.actividad === actividad)
  );
}

// Colonias que forman la meta: 'plan' | 'todo' | '10' | '11' | '16' | '17'.
export function coloniasDeMeta(alcance, { d, colonias, plan }) {
  if (alcance === 'plan') {
    const k = new Set((plan?.pool || []).map((c) => c.k));
    return colonias.filter((c) => k.has(c.k));
  }
  if (alcance === 'todo') return colonias;
  return colonias.filter((c) => distritoDeColonia(d, c.k) === Number(alcance));
}

export function nombreAlcance(alcance, plan) {
  if (alcance === 'plan') return `Las ${plan?.pool?.length || 0} colonias de la pestaña Brigadas`;
  if (alcance === 'todo') return 'Todo Morelia';
  return `Distrito ${alcance}`;
}

// lunes = primer día de la semana del reporte. Lo acumulado llega hasta el
// final de ESA semana: el reporte de una semana pasada siempre da lo mismo.
export function calcularTablero({ d, colonias, reportes, plan, filtros, alcance, limite, lunes, hoy = new Date() }) {
  const fin = masDias(lunes, 7);
  const propios = filtrar(reportes, filtros);
  const hasta = (t) => propios.filter((r) => Date.parse(r.fecha) < t.getTime());
  const acumulados = hasta(fin);
  const semana = acumulados.filter((r) => Date.parse(r.fecha) >= lunes.getTime());

  const meta = coloniasDeMeta(alcance, { d, colonias, plan });
  const avance = avancePorColonia(acumulados, d);
  const avanceAntes = avancePorColonia(hasta(lunes), d);
  const totalMeta = suma(meta, (c) => c.v || 0);
  const cubiertas = viviendasCubiertas(meta, avance);
  const nuevas = cubiertas - viviendasCubiertas(meta, avanceAntes);
  const conCasas = meta.filter((c) => c.v > 0);
  const totales = (rs) => ({
    recorridos: rs.length,
    km: suma(rs, kmDe),
    entregados: suma(rs, entregadosDe)
  });

  // --- por distrito ---
  const distritos = new Map();
  for (const c of conCasas) {
    const dl = distritoDeColonia(d, c.k);
    let x = distritos.get(dl);
    if (!x) distritos.set(dl, (x = { distrito: dl, colonias: [] }));
    x.colonias.push(c);
  }
  const porDistrito = [...distritos.values()]
    .map(({ distrito, colonias: cs }) => ({
      distrito,
      meta: suma(cs, (c) => c.v),
      cubiertas: viviendasCubiertas(cs, avance),
      nuevas: viviendasCubiertas(cs, avance) - viviendasCubiertas(cs, avanceAntes),
      colonias: cs.length,
      terminadas: cs.filter((c) => (avance.get(c.k) || 0) >= TERMINADA).length
    }))
    .sort((a, b) => (a.distrito ?? 99) - (b.distrito ?? 99));

  // --- por brigada: las del plan (aunque no hayan salido) y las que reportaron ---
  const conPlan = planAplica(plan, filtros);
  const nombres = new Set();
  const asignadas = new Map();
  if (conPlan) {
    const porId = new Map((plan.brigadas || []).map((b) => [b.id, b.nombre.trim()]));
    for (const [k, id] of Object.entries(plan.asignacion || {})) {
      const b = porId.get(id);
      const c = b && colonias.find((x) => x.k === k);
      if (!c) continue;
      nombres.add(b);
      asignadas.set(b, [...(asignadas.get(b) || []), c]);
    }
  }
  acumulados.forEach((r) => nombres.add(brigadaDe(r)));
  const porBrigada = [...nombres]
    .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
    .map((nombre) => {
      const rs = acumulados.filter((r) => brigadaDe(r) === nombre);
      const av = avancePorColonia(rs, d);
      const avAntes = avancePorColonia(rs.filter((r) => Date.parse(r.fecha) < lunes.getTime()), d);
      const suyas = asignadas.get(nombre);
      return {
        nombre,
        asignadas: suyas ? suma(suyas, (c) => c.v || 0) : null,
        cubiertasAsignadas: suyas ? viviendasCubiertas(suyas, av) : null,
        cubiertas: viviendasCubiertas(colonias, av),
        nuevas: viviendasCubiertas(colonias, av) - viviendasCubiertas(colonias, avAntes),
        acumulado: totales(rs),
        semana: totales(semana.filter((r) => brigadaDe(r) === nombre))
      };
    });

  // --- por semana ---
  const semanas = [];
  let antes = null;
  for (let i = SEMANAS_GRAFICA; i >= 0; i--) {
    const inicio = masDias(lunes, -7 * i);
    const c = viviendasCubiertas(meta, avancePorColonia(hasta(masDias(inicio, 7)), d));
    if (antes != null) semanas.push({ lunes: inicio, nuevas: Math.max(0, c - antes) });
    antes = c;
  }

  // --- ritmo: promedio de las últimas semanas desde que empezaron a salir ---
  // La semana que va corriendo no se cuenta completa si todavía no termina.
  const desde = semanas.findIndex((s) => s.nuevas > 0);
  const activas = desde < 0 ? [] : semanas.slice(Math.max(desde, semanas.length - SEMANAS_RITMO));
  const corre = hoy < fin ? Math.max(1 / 7, (hoy - lunes) / (7 * 864e5)) : 1;
  const ritmo = suma(activas, (s) => s.nuevas) / Math.max(1 / 7, activas.length - 1 + corre);
  const faltan = Math.max(0, totalMeta - cubiertas);
  const base = hoy < fin ? hoy : fin;
  let necesario = null;
  if (limite) {
    const ultimo = new Date(limite + 'T23:59:59');
    const quedan = (ultimo - base) / (7 * 864e5);
    necesario = { fecha: ultimo, porSemana: quedan > 0 ? faltan / Math.max(quedan, 1 / 7) : null };
  }

  return {
    lunes,
    filtros,
    alcance,
    conPlan,
    totalMeta,
    cubiertas,
    nuevas,
    faltan,
    porcentaje: totalMeta > 0 ? (100 * cubiertas) / totalMeta : 0,
    colonias: {
      total: conCasas.length,
      terminadas: conCasas.filter((c) => (avance.get(c.k) || 0) >= TERMINADA).length,
      empezadas: conCasas.filter((c) => (avance.get(c.k) || 0) > 0 && avance.get(c.k) < TERMINADA).length
    },
    semana: totales(semana),
    acumulado: totales(acumulados),
    porDistrito,
    porBrigada,
    semanas,
    ritmo: ritmo > 0 ? { porSemana: ritmo, termina: masDias(base, Math.ceil((faltan / ritmo) * 7)) } : null,
    necesario,
    detalle: conCasas
      .map((c) => ({
        c,
        distrito: distritoDeColonia(d, c.k),
        avance: avance.get(c.k) || 0,
        antes: avanceAntes.get(c.k) || 0
      }))
      .sort((a, b) => b.avance - a.avance || a.c.n.localeCompare(b.c.n, 'es')),
    recorridos: semana.slice().sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha)),
    aMano: acumulados.filter((r) => !r.col).length
  };
}
