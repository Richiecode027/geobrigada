// Genera public/resultados_morelia.json: los resultados electorales OFICIALES
// de 2015, 2018, 2021 y 2024 por sección (ayuntamiento, diputaciones locales
// y, en 2015 y 2021, gubernatura) del municipio de Morelia, y el cruce de cada
// colonia con sus secciones, para el mapa de Resultados y la lista de
// prioridad (src/lib/resultados.js).
//
// Fuentes:
//   2024: Instituto Electoral de Michoacán, SIEE → botón "Base de Datos"
//     (https://informatica.iem.org.mx/SIEE/assets/bd/base_siee.zip, 1.1 MB),
//     en datos-fuente/iem/base_siee/.
//   2015, 2018 y 2021: INE, Sistema de Consulta de la Estadística de las
//     Elecciones (https://siceen21.ine.mx → Base de Datos), archivos
//     ACTASSICEEN2021/download/LOCALES/<año>/MICH_PEL_<año>.zip, cada uno
//     descomprimido en datos-fuente/ine/elecciones/<año>/.
//
// Siete cosas que hay que saber de estos datos:
//  1. CASILLAS ESPECIALES (S…, SMR…): ahí vota gente de paso, de otras
//     secciones, y no tienen lista nominal. Se apartan del resultado de la
//     sección (si no, la 1178 saldría con 164 % de participación) pero sí
//     cuentan en el total oficial. Lo mismo el voto anticipado (VA).
//  2. SECCIONES DIVIDIDAS: después de 2024 el INE partió 7 secciones grandes
//     en 46 nuevas (2802–2885), que son las del mapa actual. No hay una tabla
//     oficial a la mano; se dedujo por distrito, vecindad y población (la
//     proporción lista nominal 2024 / habitantes 2020 da 0.66–0.76 en todas).
//     Cada sección nueva enseña el resultado de la vieja COMPLETA (avisando),
//     y para contar personas le toca su parte según habitantes.
//  3. Lo que se guarda por candidatura es la SUMA de la coalición o candidatura
//     común (votos de cada partido + los marcados juntos), no por partido.
//  4. En el distrito 17 el tribunal recompuso 4 casillas: los totales por
//     sección son los del cómputo; el oficial del distrito ya trae el ajuste
//     (360 votos de diferencia, 0.35 %).
//  5. COALICIONES: cambian en cada elección y, en diputaciones, hasta por
//     distrito (2021: PAN-PRI-PRD en 10 y 17, pero PAN-PRI sin PRD en 11 y 16).
//     `cols` dice qué columnas suman a cada fuerza y `salvo` a cuál se van en
//     ciertos distritos. Se comprueba contra los archivos oficiales "por
//     candidatura" (…MUNCAND, …DISCAND) de 2018 y 2021; de 2015 no existen, ahí
//     la señal son las columnas de votos marcados juntos (CC_…), que solo traen
//     votos donde sí hubo candidatura común. `p` = partidos que iban en cada
//     fuerza, para encontrar a un mismo partido en otra elección.
//  6. SECCIONES DE ANTES: 3 se partieron entre 2018 y 2021, y 4 entre 2021 y
//     2024. También se dedujo por ubicación, distrito y lista nominal (crece
//     entre 5 y 28 % entre una elección y otra, como las que no cambiaron).
//  7. CASILLAS ANULADAS por el tribunal (2021: 6 de ayuntamiento, 1 de
//     diputaciones y 16 de gubernatura): no cuentan ni sus votos ni su lista
//     nominal, igual que en los totales oficiales. La 1017 se quedó sin
//     resultado de gubernatura 2021 por eso (`sinDato`).
//
// El cruce colonia ↔ sección se hace por MANZANA del censo (mismos archivos
// que build-poblacion.mjs): qué parte de la gente de la colonia vive en cada
// sección. Por eso el resultado de una colonia es una ESTIMACIÓN.
//
// Uso:  node scripts/build-resultados.mjs

import fs from 'node:fs';
import path from 'node:path';
import shapefile from 'shapefile';
import proj4 from 'proj4';
import { pointInAnyRing } from '../src/lib/geo.js';

const IEM = 'datos-fuente/iem/base_siee';
const INEGI = 'datos-fuente/inegi';
const SALIDA = 'public/resultados_morelia.json';

// Sección vieja → nuevas (puntos 2 y 6), según después de qué elección se partió.
const DIVIDIDAS = {
  2024: {
    1191: [2802, 2808],
    1221: [2809, 2816],
    1216: [2842, 2847],
    1264: [2848, 2853],
    1035: [2867, 2871],
    1224: [2872, 2877],
    1233: [2878, 2885]
  },
  2021: {
    1202: [2747, 2748],
    1268: [2749, 2753],
    1263: [2770, 2777],
    1107: [2787, 2793]
  },
  2018: {
    1267: [2704, 2716],
    1192: [2717, 2724],
    1265: [2729, 2730]
  }
};

const INE = 'datos-fuente/ine/elecciones';
const AYUN = (a, n) => `${INE}/${a}/MICH_PEL_${a}/AYUNTAMIENTOS_csv/${a}_SEE_AYUN_MICH_${n}.csv`;
const DIP = (a, n) => `${INE}/${a}/MICH_PEL_${a}/DIPUTACIONES_LOC_MR_csv/${a}_SEE_DIP_LOC_MR_MICH_${n}.csv`;
const GOB = (a, n) => `${INE}/${a}/MICH_PEL_${a}/GUBERNATURA_csv/${a}_SEE_GOB_MICH_${n}.csv`;

// Fuerzas que se repiten tal cual.
const F24 = [
  { id: 'pan', n: 'PAN-PRD', p: ['pan', 'prd'], cols: ['PAN', 'PRD', 'C_PAN_PRD'], suma: 'SUMA_C_PAN_PRD' },
  { id: 'morena', n: 'MORENA-PT-PVEM', p: ['morena', 'pt', 'pvem'], cols: ['MORENA', 'PT', 'PVEM', 'PT_PVEM_MORENA', 'PT_PVEM', 'PT_MORENA', 'PVEM_MORENA'], suma: 'SUMA_PT_PVEM_MORENA' },
  { id: 'pri', n: 'PRI', cols: ['PRI'] },
  { id: 'mc', n: 'MC', cols: ['MC'] },
  { id: 'tmx', n: 'Tiempo X México', cols: ['TMX'] },
  { id: 'pes', n: 'Encuentro Solidario', cols: ['PESM'] }
];
const MORENA_PT = { id: 'morena', n: 'MORENA-PT', p: ['morena', 'pt'], cols: ['MORENA', 'PT', 'PT_MORENA'], cand: 'PT_MORENA' };
const PAN_PRI_PRD = ['PAN', 'PRI', 'PRD', 'PAN_PRI_PRD', 'PAN_PRI', 'PAN_PRD', 'PRI_PRD'];
const CHICOS21 = [
  { id: 'pvem', n: 'PVEM', cols: ['PVEM'] },
  { id: 'mc', n: 'MC', cols: ['MC'] },
  { id: 'pes', n: 'Encuentro Solidario', cols: ['PES'] },
  { id: 'rsp', n: 'Redes Sociales Progresistas', cols: ['RSP'] },
  { id: 'fxm', n: 'Fuerza por México', cols: ['FXM'] }
];
const PAN_PRD_MC = { id: 'pan', n: 'PAN-PRD-MC', p: ['pan', 'prd', 'mc'], cols: ['PAN', 'PRD', 'MC', 'PAN_PRD_MC', 'PAN_PRD', 'PAN_MC', 'PRD_MC'], cand: 'PAN_PRD_MC' };
const CHICOS18 = [
  { id: 'pri', n: 'PRI', cols: ['PRI'] },
  { id: 'pvem', n: 'PVEM', cols: ['PVEM'] },
  { id: 'es', n: 'Encuentro Social', cols: ['ES'] },
  { id: 'na', n: 'Nueva Alianza', cols: ['NA'] }
];
const PRI_PVEM = { id: 'pri', n: 'PRI-PVEM', p: ['pri', 'pvem'], cols: ['PRI', 'PVEM', 'PRI_PVEM'] };
const CHICOS15 = [
  { id: 'mc', n: 'MC', cols: ['MC'] },
  { id: 'na', n: 'Nueva Alianza', cols: ['NVA_ALIANZA'] },
  { id: 'ph', n: 'Partido Humanista', cols: ['PH'] }
];

// De la más nueva a la más vieja: así salen en la pantalla.
const ELECCIONES = [
  { id: 'ayun24', anio: 2024, cargo: 'ayun', nombre: 'Presidencia municipal 2024', iem: 'ayun', fuerzas: F24 },
  {
    id: 'dip24', anio: 2024, cargo: 'dip', nombre: 'Diputaciones locales 2024', iem: 'dip_mr',
    fuerzas: [...F24, { id: 'mm', n: 'Más Michoacán', cols: ['MM'] }, { id: 'mich1', n: 'Michoacán Primero', cols: ['MICH1'] }]
  },
  {
    id: 'ayun21', anio: 2021, cargo: 'ayun', nombre: 'Presidencia municipal 2021', ine: AYUN, cand: 'MUNCAND',
    fuerzas: [
      { id: 'pan', n: 'PAN-PRD', p: ['pan', 'prd'], cols: ['PAN', 'PRD', 'PAN_PRD'], cand: 'PAN_PRD' },
      MORENA_PT,
      { id: 'pri', n: 'PRI', cols: ['PRI'] },
      ...CHICOS21
    ]
  },
  {
    // Coalición PAN-PRI-PRD en los distritos 10 y 17; en 11 y 16 el PRD fue solo.
    id: 'dip21', anio: 2021, cargo: 'dip', nombre: 'Diputaciones locales 2021', ine: DIP, cand: 'DISCAND',
    nota: 'El PRD fue con PAN y PRI en los distritos 10 y 17; en el 11 y el 16 fue solo.',
    fuerzas: [
      { id: 'pan', n: 'PAN-PRI-PRD', p: ['pan', 'pri', 'prd'], cols: PAN_PRI_PRD, salvo: { 11: { PRD: 'prd' }, 16: { PRD: 'prd' } } },
      MORENA_PT,
      { id: 'prd', n: 'PRD solo (distritos 11 y 16)', cols: [] },
      ...CHICOS21
    ]
  },
  {
    id: 'gob21', anio: 2021, cargo: 'gob', nombre: 'Gubernatura 2021', ine: GOB, cand: 'DISCAND',
    fuerzas: [{ id: 'pan', n: 'PAN-PRI-PRD', p: ['pan', 'pri', 'prd'], cols: PAN_PRI_PRD }, MORENA_PT, ...CHICOS21]
  },
  {
    id: 'ayun18', anio: 2018, cargo: 'ayun', nombre: 'Presidencia municipal 2018', ine: AYUN, cand: 'MUNCAND',
    nota: 'El independiente fue Alfonso Martínez, que en 2021 ganó con PAN-PRD.',
    fuerzas: [MORENA_PT, { id: 'ind', n: 'Independiente (Alfonso Martínez)', cols: ['CAND_IND14'] }, PAN_PRD_MC, ...CHICOS18]
  },
  {
    id: 'dip18', anio: 2018, cargo: 'dip', nombre: 'Diputaciones locales 2018', ine: DIP, cand: 'DISCAND',
    nota: 'Hubo un candidato independiente distinto en cada distrito; aquí van juntos.',
    fuerzas: [PAN_PRD_MC, MORENA_PT, ...CHICOS18, { id: 'ind', n: 'Independientes', cols: ['CAND_IND36', 'CAND_IND37', 'CAND_IND38', 'CAND_IND39'] }]
  },
  {
    id: 'ayun15', anio: 2015, cargo: 'ayun', nombre: 'Presidencia municipal 2015', ine: AYUN,
    nota: 'El independiente fue Alfonso Martínez, que en 2021 ganó con PAN-PRD.',
    fuerzas: [
      { id: 'ind', n: 'Independiente (Alfonso Martínez)', cols: ['CAND_IND7'] },
      { ...PRI_PVEM, cols: ['PRI', 'PVEM', 'CC_PRI_PVEM'] },
      { id: 'pan', n: 'PAN', cols: ['PAN'] },
      { id: 'prd', n: 'PRD', cols: ['PRD'] },
      { id: 'pt', n: 'PT-Encuentro Social', p: ['pt', 'es'], cols: ['PT', 'ES', 'CC_PT_ES'] },
      { id: 'morena', n: 'MORENA', cols: ['MORENA'] },
      ...CHICOS15
    ]
  },
  {
    // Candidaturas comunes por distrito: PRI-PVEM y PT-Encuentro Social en 11 y
    // 17; PRD-PT en 10 y 16 (en el 8, que tenía 2 secciones de Morelia, PRI-PVEM
    // y PRD-PT).
    id: 'dip15', anio: 2015, cargo: 'dip', nombre: 'Diputaciones locales 2015', ine: DIP,
    nota: 'El PVEM fue con el PRI en los distritos 11 y 17. El PT fue con el PRD en el 10 y el 16, y con Encuentro Social en el 11 y el 17. Son los distritos de entonces.',
    fuerzas: [
      { id: 'pan', n: 'PAN', cols: ['PAN'] },
      { id: 'pri', n: 'PRI (con PVEM en 11 y 17)', p: ['pri'], cols: ['PRI', 'PVEM', 'PRI_PVEM'], salvo: { 10: { PVEM: 'pvem' }, 16: { PVEM: 'pvem' } } },
      { id: 'prd', n: 'PRD (con PT en 10 y 16)', p: ['prd'], cols: ['PRD', 'PT', 'CC_PRD_PT'], salvo: { 11: { PT: 'es' }, 17: { PT: 'es' } } },
      { id: 'pvem', n: 'PVEM solo (distritos 10 y 16)', cols: [] },
      { id: 'es', n: 'Encuentro Social (con PT en 11 y 17)', p: ['es'], cols: ['ES', 'CC_PT_ES'] },
      { id: 'morena', n: 'MORENA', cols: ['MORENA'] },
      ...CHICOS15
    ]
  },
  {
    id: 'gob15', anio: 2015, cargo: 'gob', nombre: 'Gubernatura 2015', ine: GOB,
    fuerzas: [
      { id: 'pan', n: 'PAN', cols: ['PAN'] },
      { id: 'prd', n: 'PRD-PT-Nueva Alianza', p: ['prd', 'pt', 'na'], cols: ['PRD', 'PT', 'NVA_ALIANZA', 'PRD_PT_NVA_ALIANZA'] },
      PRI_PVEM,
      { id: 'morena', n: 'MORENA', cols: ['MORENA'] },
      { id: 'mc', n: 'MC', cols: ['MC'] },
      { id: 'ph', n: 'Partido Humanista', cols: ['PH'] }
    ],
    sueltos: ['ES'] // 2 votos en todo Morelia a un partido sin candidatura
  }
];

function fallar(msg) {
  console.error('❌ ' + msg + '\nNo se escribió nada.');
  process.exit(1);
}

// Los renglones de Morelia no traen comas dentro de los campos (se comprueba).
function leer(nombre) {
  if (!fs.existsSync(nombre)) fallar(`Falta ${nombre} (arriba dice de dónde se baja).`);
  const L = fs.readFileSync(nombre, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const cab = L[0].split(',');
  const iMun = cab.indexOf('MUNICIPIO');
  const filas = [];
  for (const l of L.slice(1)) {
    const c = l.split(',');
    if (iMun >= 0 && c[iMun].toUpperCase() !== 'MORELIA') continue;
    if (iMun >= 0 && c.length !== cab.length) fallar(`${nombre}: renglón con ${c.length} columnas en vez de ${cab.length}`);
    filas.push(Object.fromEntries(cab.map((k, i) => [k, c[i]])));
  }
  return filas;
}
const num = (x) => Number(x || 0);
const total = (a) => a.reduce((s, x) => s + x, 0);

// --- 1) resultados por sección ------------------------------------------------
const secciones = JSON.parse(fs.readFileSync('public/secciones_morelia.json', 'utf8'));
const porNumero = new Map(secciones.colonias.map((s) => [s.s, s]));
const elecciones = [];
for (const e of ELECCIONES) {
  const casillas = leer(e.iem ? path.join(IEM, `resultados_${e.iem}_casilla.csv`) : e.ine(e.anio, 'CAS'));
  const oficialSec = leer(e.iem ? path.join(IEM, `resultados_${e.iem}_seccion.csv`) : e.ine(e.anio, 'SEC'));
  const K = e.iem
    ? { total: 'TOTAL VOTOS', nulos: 'VOTOS NULOS', noReg: 'CANDIDATOS NO REGISTRADOS', lista: 'LISTA NOMINAL' }
    : { total: 'TOTAL_VOTOS', nulos: 'NUM_VOTOS_NULOS', noReg: 'NUM_VOTOS_CAN_NREG', lista: 'LISTA_NOMINAL' };
  const n = e.fuerzas.length;
  const acumulado = {};
  const especiales = new Array(n + 2).fill(0);
  const porDistrito = {};
  let anuladas = 0;
  const conAnuladas = new Set();
  for (const r of casillas) {
    if (/^anulada/i.test(r.TRIBUNAL || '')) { anuladas++; conAnuladas.add(+r.SECCION); continue; }
    const dl = Number(r.ID_DISTRITO_LOCAL || r.ID_DISTRITO) || 0;
    const votos = new Array(n).fill(0);
    e.fuerzas.forEach((f, i) => {
      for (const c of f.cols) {
        if (!(c in r)) fallar(`${e.id}: no existe la columna ${c}`);
        const otra = f.salvo?.[dl]?.[c];
        votos[otra ? e.fuerzas.findIndex((x) => x.id === otra) : i] += num(r[c]);
      }
    });
    e.fuerzas.forEach((f, i) => {
      if (f.suma && votos[i] !== num(r[f.suma])) fallar(`${e.id} casilla ${r.SECCION}/${r.CASILLA}: ${f.n} suma ${votos[i]} y el IEM dice ${r[f.suma]}`);
    });
    const otros = num(r[K.nulos]) + num(r[K.noReg]) + total((e.sueltos || []).map((c) => num(r[c])));
    // Si falta un partido o uno se cuenta dos veces, aquí se nota.
    if (total(votos) + otros !== num(r[K.total])) fallar(`${e.id} casilla ${r.SECCION}/${r.CASILLA}: suman ${total(votos) + otros} y el total dice ${r[K.total]}`);
    votos.forEach((v, i) => ((porDistrito[dl] ??= new Array(n).fill(0))[i] += v));
    // Especiales, voto anticipado y (2015) la mesa del voto desde el extranjero.
    if (/^(S|VA|M)/.test(r.CASILLA)) {
      [...votos, otros, num(r[K.lista])].forEach((v, i) => (especiales[i] += v));
      continue;
    }
    const fila = (acumulado[+r.SECCION] ??= new Array(n + 2).fill(0));
    [...votos, otros, num(r[K.lista])].forEach((v, i) => (fila[i] += v));
  }
  const suma = new Array(n + 2).fill(0);
  for (const f of Object.values(acumulado)) f.forEach((v, i) => (suma[i] += v));
  const conEspeciales = total(suma.slice(0, -1)) + total(especiales.slice(0, -1));
  const oficial = total(oficialSec.map((r) => num(r[K.total])));
  if (conEspeciales !== oficial) fallar(`${e.id}: suman ${conEspeciales} votos y el total oficial es ${oficial}`);

  // Votos por candidatura según el propio INE: prueba que las coaliciones
  // están bien armadas, distrito por distrito.
  let probadas = 0;
  if (e.cand) {
    for (const r of leer(e.ine(e.anio, e.cand))) {
      const dl = Number(r.ID_DISTRITO_LOCAL) || null;
      // Otro distrito, o el voto desde el extranjero (sin distrito).
      if (e.cand === 'DISCAND' && !porDistrito[dl]) continue;
      const mios = dl ? porDistrito[dl] : e.fuerzas.map((_, i) => total(Object.values(porDistrito).map((x) => x[i])));
      const suyos = Object.entries(r)
        .filter(([k, v]) => num(v) > 0 && !/^(ID_|NOMBRE|CABECERA|MUNICIPIO|CIRC|SECCIONES|CASILLAS|NUM_|TOTAL|LISTA|RUTA|TRIBUNAL|PARTICIP)/.test(k))
        .map(([, v]) => num(v))
        .sort((a, b) => b - a);
      const nuestros = mios.filter((v) => v > 0).sort((a, b) => b - a);
      if (suyos.join() !== nuestros.join())
        fallar(`${e.id} distrito ${dl ?? 'todos'}: las coaliciones no cuadran\n  INE:   ${suyos}\n  aquí:  ${nuestros}`);
      probadas++;
    }
    if (!probadas) fallar(`${e.id}: no se pudo comprobar contra ${e.cand}`);
  }

  elecciones.push({
    id: e.id,
    anio: e.anio,
    cargo: e.cargo,
    nombre: e.nombre,
    nota: e.nota,
    // qué secciones existían: sirve para saber de cuál salió cada una de hoy
    corte: e.anio === 2015 ? 2018 : e.anio,
    // secciones que se quedaron sin ninguna casilla válida
    sinDato: [...conAnuladas].filter((x) => !acumulado[x]),
    fuerzas: e.fuerzas.map(({ id, n: nombre, p }) => ({ id, n: nombre, p: p || [id] })),
    // total del municipio CON casillas especiales y voto anticipado
    total: { votos: suma.slice(0, n).map((v, i) => v + especiales[i]), otros: suma[n] + especiales[n], lista: suma[n + 1] + especiales[n + 1] },
    // sección → [votos de cada fuerza…, nulos y no registrados, lista nominal]
    secciones: acumulado
  });
  console.log(`${e.nombre}: ${Object.keys(acumulado).length} secciones · ${conEspeciales} votos (${total(especiales.slice(0, -1))} en casillas especiales/anticipado) ✓ cuadra con el total oficial${anuladas ? ` (sin ${anuladas} casillas anuladas)` : ''}${probadas ? ` · coaliciones ✓ (${probadas})` : ''}`);
}

// --- 2) secciones divididas ---------------------------------------------------
// corte (año) → { sección de hoy: [la que había entonces, parte de sus habitantes] }
const hijas = {};
const cortes = Object.keys(DIVIDIDAS).map(Number).sort((a, b) => b - a);
for (const corte of cortes) {
  hijas[corte] = {};
  // En 2018 tampoco se habían hecho las divisiones de después.
  for (const c of cortes.filter((x) => x >= corte)) {
    for (const [vieja, [de, a]] of Object.entries(DIVIDIDAS[c])) {
      const nuevas = secciones.colonias.filter((s) => s.s >= de && s.s <= a);
      const gente = total(nuevas.map((s) => s.p));
      for (const s of nuevas) hijas[corte][s.s] = [Number(vieja), +(s.p / gente).toFixed(4)];
      if (c !== corte) continue;
      const antes = elecciones.find((e) => e.corte === corte && e.cargo === 'dip').secciones[vieja]?.at(-1);
      // Si ya hubo una elección con las nuevas, su lista nominal debe parecerse.
      const despues = corte < 2024 ? elecciones.find((e) => e.anio === corte + 3 && e.cargo === 'dip').secciones : null;
      const listaNueva = despues && total(nuevas.map((s) => despues[s.s]?.at(-1) || 0));
      if (!antes || (listaNueva && (listaNueva < antes || listaNueva > antes * 1.35))) fallar(`sección ${vieja}: tenía ${antes} electores y las nuevas ${listaNueva}`);
      console.log(`  ${vieja} (${corte}) → ${de}–${a}: ${nuevas.length} secciones, ${gente} habitantes, lista ${antes}${listaNueva ? ` → ${listaNueva}` : ''}`);
    }
  }
}
for (const e of elecciones) {
  const h = hijas[e.corte];
  const viejas = new Set(Object.values(h).map((x) => x[0]));
  const sin = secciones.colonias.filter((s) => !e.secciones[h[s.s]?.[0] ?? s.s] && !e.sinDato.includes(s.s)).map((s) => s.s);
  const sobran = Object.keys(e.secciones).filter((s) => !porNumero.has(+s) && !viejas.has(+s));
  if (sin.length || sobran.length) fallar(`${e.id}: secciones del mapa sin resultado: ${sin.join(',') || 'ninguna'} · resultados sin mapa: ${sobran.join(',') || 'ninguno'}`);
}

// --- 3) cruce colonia ↔ sección, por manzana ----------------------------------
console.log('Cruzando colonias con secciones por manzana…');
const CSV = path.join(INEGI, 'ageb_mza_urbana_16_cpv2020', 'conjunto_de_datos', 'conjunto_de_datos_ageb_urbana_16_cpv2020.csv');
const MG = path.join(INEGI, 'mg16', 'conjunto_de_datos', '16m');
if (!fs.existsSync(CSV) || !fs.existsSync(MG + '.shp')) fallar('Faltan los archivos del INEGI: corre antes node scripts/build-poblacion.mjs (los baja).');
const L = fs.readFileSync(CSV, 'utf8').split('\n');
const cab = L[0].replace(/^﻿/, '').trim().split(',');
const ix = Object.fromEntries(['ENTIDAD', 'MUN', 'LOC', 'AGEB', 'MZA', 'POBTOT'].map((n) => [n, cab.indexOf(n)]));
const gente = new Map();
for (const l of L) {
  const c = l.split(',');
  if (c[ix.MUN] !== '053' || !c[ix.MZA] || c[ix.MZA] === '000') continue;
  gente.set(c[ix.ENTIDAD] + c[ix.MUN] + c[ix.LOC] + c[ix.AGEB] + c[ix.MZA], parseInt(c[ix.POBTOT], 10) || 0);
}
const catalogo = JSON.parse(fs.readFileSync('public/colonias_morelia.json', 'utf8'));
function conCaja(lista, polys) {
  return lista.map((c) => {
    const pts = polys[c.k].flat();
    const la = pts.map((p) => p[0]);
    const lo = pts.map((p) => p[1]);
    return { ...c, rings: polys[c.k], caja: [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)] };
  });
}
const cual = (zonas, p) =>
  zonas.find((z) => p[0] >= z.caja[0] && p[0] <= z.caja[2] && p[1] >= z.caja[1] && p[1] <= z.caja[3] && pointInAnyRing(p, z.rings));
const ciudad = conCaja(catalogo.colonias.filter((c) => !c.k.startsWith('T')), catalogo.polys);
const tenencias = new Set(catalogo.colonias.filter((c) => c.k.startsWith('T')).map((c) => c.k));
const zonasSec = conCaja(secciones.colonias, secciones.polys);

const aWGS = proj4(
  '+proj=lcc +lat_1=17.5 +lat_2=29.5 +lat_0=12 +lon_0=-102 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs',
  'WGS84'
);
const juntos = {}; // colonia → { sección: personas }
const src = await shapefile.open(MG + '.shp', MG + '.dbf', { encoding: 'latin1' });
for (let r = await src.read(); !r.done; r = await src.read()) {
  const cve = r.value.properties.CVEGEO;
  const p = cve?.startsWith('16053') ? gente.get(cve) : 0;
  if (!p) continue;
  const g = r.value.geometry;
  const an = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
  const [lon, lat] = aWGS.forward([total(an.map((q) => q[0])) / an.length, total(an.map((q) => q[1])) / an.length]);
  // Mismas reglas que build-poblacion.mjs: zona del IMPLAN o, si no, tenencia.
  const kT = 'T16053' + cve.slice(5, 9);
  const col = cual(ciudad, [lat, lon])?.k || (tenencias.has(kT) ? kT : null);
  const sec = cual(zonasSec, [lat, lon])?.s;
  if (!col || !sec) continue;
  (juntos[col] ??= {})[sec] = (juntos[col][sec] || 0) + p;
}
// colonia → [[sección, parte de su gente]…]; las migajas (< 2 %) son manzanas
// del borde que cayeron del otro lado de la línea.
const cruce = {};
let sinGente = 0;
for (const c of catalogo.colonias) {
  const s = Object.entries(juntos[c.k] || {});
  if (!s.length) { sinGente++; continue; }
  const t = total(s.map((x) => x[1]));
  const buenas = s.filter((x) => x[1] / t >= 0.02);
  const t2 = total(buenas.map((x) => x[1]));
  cruce[c.k] = buenas.sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([n, p]) => [Number(n), +(p / t2).toFixed(3)]);
}
const nSec = Object.values(cruce).map((x) => x.length);
console.log(`${Object.keys(cruce).length} colonias cruzadas (${nSec.filter((n) => n === 1).length} en una sola sección, máximo ${Math.max(...nSec)}) · ${sinGente} sin habitantes en el censo`);

fs.writeFileSync(
  SALIDA,
  JSON.stringify({
    generado: new Date().toISOString().slice(0, 10),
    fuente: '2024: Instituto Electoral de Michoacán (SIEE). 2015, 2018 y 2021: INE, Estadística de las Elecciones',
    elecciones,
    hijas,
    cruce
  })
);
console.log(`✅ ${SALIDA} (${Math.round(fs.statSync(SALIDA).size / 1024)} KB)`);
