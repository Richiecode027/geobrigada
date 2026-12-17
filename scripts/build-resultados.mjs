// Genera public/resultados_morelia.json: los resultados electorales OFICIALES
// de 2024 por sección (ayuntamiento y diputaciones locales) del municipio de
// Morelia, y el cruce de cada colonia con sus secciones, para el mapa de
// Resultados y la lista de prioridad (src/lib/resultados.js).
//
// Fuente: Instituto Electoral de Michoacán, SIEE → botón "Base de Datos"
// (https://informatica.iem.org.mx/SIEE/assets/bd/base_siee.zip, 1.1 MB),
// guardado y descomprimido en datos-fuente/iem/base_siee/.
//
// Cuatro cosas que hay que saber de estos datos:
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

// Sección vieja → nuevas (ver punto 2).
const DIVIDIDAS = {
  1191: [2802, 2808],
  1221: [2809, 2816],
  1216: [2842, 2847],
  1264: [2848, 2853],
  1035: [2867, 2871],
  1224: [2872, 2877],
  1233: [2878, 2885]
};

const ELECCIONES = [
  {
    id: 'ayun24',
    nombre: 'Presidencia municipal 2024',
    archivo: 'ayun',
    fuerzas: [
      { id: 'pan', n: 'PAN-PRD', cols: ['PAN', 'PRD', 'C_PAN_PRD'], suma: 'SUMA_C_PAN_PRD' },
      { id: 'morena', n: 'MORENA-PT-PVEM', cols: ['MORENA', 'PT', 'PVEM', 'PT_PVEM_MORENA', 'PT_PVEM', 'PT_MORENA', 'PVEM_MORENA'], suma: 'SUMA_PT_PVEM_MORENA' },
      { id: 'pri', n: 'PRI', cols: ['PRI'] },
      { id: 'mc', n: 'MC', cols: ['MC'] },
      { id: 'tmx', n: 'Tiempo X México', cols: ['TMX'] },
      { id: 'pes', n: 'Encuentro Solidario', cols: ['PESM'] }
    ]
  },
  {
    id: 'dip24',
    nombre: 'Diputaciones locales 2024',
    archivo: 'dip_mr',
    fuerzas: [
      { id: 'pan', n: 'PAN-PRD', cols: ['PAN', 'PRD', 'C_PAN_PRD'], suma: 'SUMA_C_PAN_PRD' },
      { id: 'morena', n: 'MORENA-PT-PVEM', cols: ['MORENA', 'PT', 'PVEM', 'PT_PVEM_MORENA', 'PT_PVEM', 'PT_MORENA', 'PVEM_MORENA'], suma: 'SUMA_PT_PVEM_MORENA' },
      { id: 'pri', n: 'PRI', cols: ['PRI'] },
      { id: 'mc', n: 'MC', cols: ['MC'] },
      { id: 'tmx', n: 'Tiempo X México', cols: ['TMX'] },
      { id: 'pes', n: 'Encuentro Solidario', cols: ['PESM'] },
      { id: 'mm', n: 'Más Michoacán', cols: ['MM'] },
      { id: 'mich1', n: 'Michoacán Primero', cols: ['MICH1'] }
    ]
  }
];

function fallar(msg) {
  console.error('❌ ' + msg + '\nNo se escribió nada.');
  process.exit(1);
}

// Los renglones de Morelia no traen comas dentro de los campos (se comprueba).
function leer(nombre) {
  const L = fs.readFileSync(path.join(IEM, nombre), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const cab = L[0].split(',');
  const iMun = cab.indexOf('MUNICIPIO');
  const filas = [];
  for (const l of L.slice(1)) {
    const c = l.split(',');
    if (iMun >= 0 && c[iMun] !== 'Morelia') continue;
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
  const casillas = leer(`resultados_${e.archivo}_casilla.csv`);
  const oficialSec = leer(`resultados_${e.archivo}_seccion.csv`);
  const acumulado = {};
  const especiales = new Array(e.fuerzas.length + 2).fill(0);
  for (const r of casillas) {
    const votos = e.fuerzas.map((f) => total(f.cols.map((c) => num(r[c]))));
    e.fuerzas.forEach((f, i) => {
      if (f.suma && votos[i] !== num(r[f.suma])) fallar(`${e.id} casilla ${r.SECCION}/${r.CASILLA}: ${f.n} suma ${votos[i]} y el IEM dice ${r[f.suma]}`);
    });
    const otros = num(r['VOTOS NULOS']) + num(r['CANDIDATOS NO REGISTRADOS']);
    if (total(votos) + otros !== num(r['TOTAL VOTOS'])) fallar(`${e.id} casilla ${r.SECCION}/${r.CASILLA}: los votos no suman el total`);
    if (/^(S|VA)/.test(r.CASILLA)) {
      [...votos, otros, num(r['LISTA NOMINAL'])].forEach((v, i) => (especiales[i] += v));
      continue;
    }
    const fila = (acumulado[+r.SECCION] ??= new Array(e.fuerzas.length + 2).fill(0));
    [...votos, otros, num(r['LISTA NOMINAL'])].forEach((v, i) => (fila[i] += v));
  }
  const suma = new Array(e.fuerzas.length + 2).fill(0);
  for (const f of Object.values(acumulado)) f.forEach((v, i) => (suma[i] += v));
  const conEspeciales = total(suma.slice(0, -1)) + total(especiales.slice(0, -1));
  const segunIEM = total(oficialSec.map((r) => num(r['TOTAL VOTOS'])));
  if (conEspeciales !== segunIEM) fallar(`${e.id}: suman ${conEspeciales} votos y el IEM dice ${segunIEM}`);

  const n = e.fuerzas.length;
  elecciones.push({
    id: e.id,
    nombre: e.nombre,
    fuerzas: e.fuerzas.map(({ id, n: nombre }) => ({ id, n: nombre })),
    // total del municipio CON casillas especiales y voto anticipado
    total: { votos: suma.slice(0, n).map((v, i) => v + especiales[i]), otros: suma[n] + especiales[n], lista: suma[n + 1] + especiales[n + 1] },
    // sección → [votos de cada fuerza…, nulos y no registrados, lista nominal]
    secciones: acumulado
  });
  console.log(`${e.nombre}: ${Object.keys(acumulado).length} secciones · ${conEspeciales} votos (${total(especiales.slice(0, -1))} en casillas especiales/anticipado) ✓ cuadra con el IEM`);
}

// --- 2) secciones divididas ---------------------------------------------------
const hijas = {}; // nueva → [vieja, parte de sus habitantes]
for (const [vieja, [de, a]] of Object.entries(DIVIDIDAS)) {
  const nuevas = secciones.colonias.filter((s) => s.s >= de && s.s <= a);
  const gente = total(nuevas.map((s) => s.p));
  const lista = elecciones[0].secciones[vieja].at(-1);
  for (const s of nuevas) hijas[s.s] = [Number(vieja), +(s.p / gente).toFixed(4)];
  console.log(`  ${vieja} → ${de}–${a}: ${nuevas.length} secciones, ${gente} habitantes, lista ${lista} (${(lista / gente).toFixed(2)})`);
}
for (const e of elecciones) {
  const sin = secciones.colonias.filter((s) => !e.secciones[hijas[s.s]?.[0] ?? s.s]).map((s) => s.s);
  const sobran = Object.keys(e.secciones).filter((s) => !porNumero.has(+s) && !DIVIDIDAS[s]);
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
    fuente: 'Instituto Electoral de Michoacán, SIEE, Proceso Electoral Local 2023-2024',
    elecciones,
    hijas,
    cruce
  })
);
console.log(`✅ ${SALIDA} (${Math.round(fs.statSync(SALIDA).size / 1024)} KB)`);
