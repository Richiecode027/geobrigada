// Reporte semanal del coordinador en Excel y en PDF. Los dos salen del mismo
// resultado que se ve en pantalla (src/lib/tablero.js).

import { nombreSemana, actividadDe, brigadaDe, entregadosDe, kmDe } from './avance.js';
import { nombreAlcance } from './tablero.js';

export const numero = (x) => Math.round(x).toLocaleString('es-MX');
export const parte = (a, b) => (b > 0 ? (100 * a) / b : 0);
// Un avance chico no debe leerse como cero, ni uno casi completo como 100.
export function porciento(x) {
  if (x > 0 && x < 0.1) return 'menos de 0.1 %';
  if (x > 0 && x < 10) return `${x.toFixed(1)} %`;
  return `${x > 99 && x < 100 ? 99 : Math.round(x)} %`;
}

const n = numero;
// Hay colonias que se llaman igual que una tenencia (Morelos): se distinguen.
const nombreDe = (c) => c.n + (c.k.startsWith('T') ? ' (tenencia)' : '');
const dos = (x) => String(x).padStart(2, '0');
const archivo = (t, ext) =>
  `Reporte semanal GeoBrigada ${t.lunes.getFullYear()}-${dos(t.lunes.getMonth() + 1)}-${dos(t.lunes.getDate())}.${ext}`;
const fechaLarga = (d) => d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });

function bajar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const encabezado = (t, plan) => [
  `Semana: ${nombreSemana(t.lunes)} de ${t.lunes.getFullYear()}`,
  `Meta: ${nombreAlcance(t.alcance, plan)} (${n(t.totalMeta)} viviendas habitadas)`,
  `Campaña: ${t.filtros.campana || 'todas'} · Actividad: ${t.filtros.actividad || 'todas'}`
];

// La frase del ritmo, igual en pantalla y en los reportes.
export function fraseRitmo(t) {
  if (t.totalMeta > 0 && t.faltan < 1) return 'Meta cumplida.';
  const frases = [];
  const LEJOS = 5 * 365 * 864e5; // más de 5 años: una fecha así no dice nada
  if (!t.ritmo) frases.push('Todavía no hay recorridos recientes para calcular el ritmo.');
  else if (t.ritmo.termina - t.lunes > LEJOS)
    frases.push(`Al ritmo actual (${n(t.ritmo.porSemana)} viviendas por semana) tardarían más de 5 años.`);
  else
    frases.push(
      `Al ritmo actual (${n(t.ritmo.porSemana)} viviendas por semana) terminan hacia el ${fechaLarga(t.ritmo.termina)}.`
    );
  if (t.necesario) {
    const { fecha, porSemana } = t.necesario;
    if (porSemana == null) frases.push(`La fecha límite (${fechaLarga(fecha)}) ya pasó y faltan ${n(t.faltan)} viviendas.`);
    else {
      const va = t.ritmo && t.ritmo.porSemana >= porSemana;
      frases.push(
        `Para llegar al ${fechaLarga(fecha)} se necesitan ${n(porSemana)} por semana: ${va ? 'van a tiempo' : 'van atrasados'}.`
      );
    }
  }
  return frases.join(' ');
}

export const notaAMano = (t) =>
  t.aMano === 0
    ? ''
    : ` ${t.aMano === 1 ? '1 recorrido en una zona dibujada a mano no suma' : `${t.aMano} recorridos en zonas dibujadas a mano no suman`} viviendas: el censo no dice cuántas hay ahí.`;

// ---------- PDF: el resumen para mandar -------------------------------------
export async function descargarPdf(t, plan) {
  const { nuevoPdf } = await import('./pdfSimple.js');
  const col = (titulo, w, num) => ({ t: titulo, w, num });
  const doc = nuevoPdf(`GeoBrigada · ${new Date().toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}`);
  doc.titulo('Reporte semanal de brigadas');
  encabezado(t, plan).forEach((l) => doc.parrafo(l));
  doc.espacio(8);
  doc.titulo(`Avance: ${porciento(t.porcentaje)}`, 14);
  doc.barra(t.porcentaje / 100);
  doc.parrafo(`${n(t.cubiertas)} de ${n(t.totalMeta)} viviendas cubiertas; ${n(t.nuevas)} son de esta semana. Faltan ${n(t.faltan)}.`);
  doc.parrafo(fraseRitmo(t));
  doc.espacio(8);
  doc.tabla(
    [col('', 4), col('Esta semana', 2, true), col('Acumulado', 2, true)],
    [
      ['Viviendas cubiertas (de la meta)', n(t.nuevas), n(t.cubiertas)],
      ['Recorridos reportados', n(t.semana.recorridos), n(t.acumulado.recorridos)],
      ['Kilómetros caminados', t.semana.km.toFixed(1), t.acumulado.km.toFixed(1)],
      ['Objetos entregados', n(t.semana.entregados), n(t.acumulado.entregados)],
      ['Colonias terminadas (80 % o más)', '', `${n(t.colonias.terminadas)} de ${n(t.colonias.total)}`]
    ]
  );

  doc.espacio(10);
  doc.titulo('Por brigada', 13);
  if (!t.porBrigada.length) doc.parrafo('Sin recorridos todavía.');
  else
    doc.tabla(
      [
        col('Brigada', 3.4),
        col('Viv. semana', 2, true),
        col('Viv. total', 2, true),
        col('De lo asignado', 2.4, true),
        col('Km semana', 2, true),
        col('Entreg. semana', 2.5, true)
      ],
      t.porBrigada.map((b) => [
        b.nombre,
        n(b.nuevas),
        n(b.cubiertas),
        b.asignadas ? porciento(parte(b.cubiertasAsignadas, b.asignadas)) : '-',
        b.semana.km.toFixed(1),
        n(b.semana.entregados)
      ])
    );

  doc.espacio(10);
  doc.titulo('Por distrito', 13);
  doc.tabla(
    [
      col('Distrito', 2.4),
      col('Meta (viv.)', 2, true),
      col('Cubiertas', 2, true),
      col('Avance', 2.2, true),
      col('Esta semana', 2.1, true),
      col('Colonias term.', 2.4, true)
    ],
    t.porDistrito.map((x) => [
      x.distrito ? `Distrito ${x.distrito}` : 'Sin distrito',
      n(x.meta),
      n(x.cubiertas),
      porciento(parte(x.cubiertas, x.meta)),
      n(x.nuevas),
      `${x.terminadas} de ${x.colonias}`
    ])
  );

  const avanzaron = t.detalle.filter((x) => x.avance > x.antes);
  if (avanzaron.length) {
    doc.espacio(10);
    doc.titulo('Colonias que avanzaron esta semana', 13);
    doc.tabla(
      [col('Colonia', 5), col('Distrito', 1.4, true), col('Viviendas', 1.7, true), col('Antes', 1.5, true), col('Ahora', 1.5, true)],
      avanzaron.map((x) => [
        nombreDe(x.c),
        x.distrito ?? '-',
        n(x.c.v),
        porciento(100 * x.antes),
        porciento(100 * x.avance)
      ])
    );
  }

  doc.espacio(8);
  doc.parrafo(
    'Viviendas cubiertas = viviendas habitadas de la colonia (Censo 2020) por la parte de su ruta que reportaron las brigadas.' +
      notaAMano(t),
    { tam: 8, color: '#666666' }
  );
  bajar(doc.blob(), archivo(t, 'pdf'));
}

// ---------- Excel: además, cada colonia y cada recorrido --------------------
export async function descargarExcel(t, plan) {
  const XLSX = await import('xlsx');
  const libro = XLSX.utils.book_new();
  // `formatos`: columna → formato de Excel. Los porcentajes van como número
  // (0.35 que se ve 35.0%), para que se puedan ordenar y filtrar.
  function hoja(nombre, filas, anchos, formatos = {}) {
    const h = XLSX.utils.aoa_to_sheet(filas, { cellDates: true });
    h['!cols'] = anchos.map((wch) => ({ wch }));
    for (let r = 1; r < filas.length; r++)
      for (const [c, z] of Object.entries(formatos)) {
        const celda = h[XLSX.utils.encode_cell({ r, c: Number(c) })];
        if (celda && celda.t !== 's') celda.z = z;
      }
    XLSX.utils.book_append_sheet(libro, h, nombre);
    return h;
  }
  const PCT = '0.0%';
  const r = Math.round;
  const km = (x) => r(x * 10) / 10;
  const f = (a, b) => (b > 0 ? a / b : 0);

  const arriba = [['Reporte semanal de brigadas'], ...encabezado(t, plan).map((l) => [l]), []];
  const resumen = hoja(
    'Resumen',
    [
      ...arriba,
      ['', 'Esta semana', 'Acumulado', 'Meta'],
      ['Viviendas cubiertas', r(t.nuevas), r(t.cubiertas), r(t.totalMeta)],
      ['Avance', f(t.nuevas, t.totalMeta), f(t.cubiertas, t.totalMeta), 1],
      ['Recorridos reportados', t.semana.recorridos, t.acumulado.recorridos],
      ['Kilómetros caminados', km(t.semana.km), km(t.acumulado.km)],
      ['Objetos entregados', t.semana.entregados, t.acumulado.entregados],
      ['Colonias terminadas (80 % o más)', '', t.colonias.terminadas, t.colonias.total],
      [],
      [fraseRitmo(t)]
    ],
    [34, 14, 14, 14]
  );
  for (const c of [1, 2, 3]) resumen[XLSX.utils.encode_cell({ r: arriba.length + 2, c })].z = PCT;

  hoja(
    'Por brigada',
    [
      ['Brigada', 'Viviendas semana', 'Viviendas total', 'Viviendas asignadas', 'Avance de lo asignado', 'Recorridos semana', 'Km semana', 'Entregados semana', 'Recorridos total', 'Km total', 'Entregados total'],
      ...t.porBrigada.map((b) => [
        b.nombre,
        r(b.nuevas),
        r(b.cubiertas),
        b.asignadas ?? '',
        b.asignadas ? f(b.cubiertasAsignadas, b.asignadas) : '',
        b.semana.recorridos,
        km(b.semana.km),
        b.semana.entregados,
        b.acumulado.recorridos,
        km(b.acumulado.km),
        b.acumulado.entregados
      ])
    ],
    [22, 17, 16, 19, 21, 18, 11, 18, 16, 10, 17],
    { 4: PCT }
  );
  hoja(
    'Por distrito',
    [
      ['Distrito', 'Meta (viviendas)', 'Cubiertas', 'Avance', 'Esta semana', 'Colonias', 'Terminadas'],
      ...t.porDistrito.map((x) => [x.distrito ?? 'Sin distrito', r(x.meta), r(x.cubiertas), f(x.cubiertas, x.meta), r(x.nuevas), x.colonias, x.terminadas])
    ],
    [12, 16, 12, 10, 12, 10, 12],
    { 3: PCT }
  );
  hoja(
    'Colonias',
    [
      ['Colonia', 'Distrito', 'Viviendas habitadas', 'Avance', 'Avance antes de la semana', 'Viviendas que faltan'],
      ...t.detalle.map((x) => [nombreDe(x.c), x.distrito ?? '', x.c.v, x.avance, x.antes, r(x.c.v * (1 - x.avance))])
    ],
    [38, 9, 19, 10, 25, 20],
    { 3: PCT, 4: PCT }
  );
  hoja(
    'Recorridos de la semana',
    [
      ['Fecha', 'Colonia', 'Campaña', 'Actividad', 'Brigada', 'Equipo', 'Km caminados', '% de su ruta', 'Entregados', 'Notas'],
      ...t.recorridos.map((x) => [
        new Date(x.fecha),
        x.colonia || '',
        x.campana || '',
        actividadDe(x),
        brigadaDe(x),
        x.equipo ?? '',
        km(kmDe(x)),
        (x.porcentaje || 0) / 100,
        entregadosDe(x),
        x.notas || ''
      ])
    ],
    [17, 34, 16, 14, 16, 8, 14, 13, 11, 40],
    { 0: 'dd/mm/yyyy hh:mm', 7: PCT }
  );

  const datos = XLSX.write(libro, { bookType: 'xlsx', type: 'array', cellDates: true });
  bajar(
    new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    archivo(t, 'xlsx')
  );
}
