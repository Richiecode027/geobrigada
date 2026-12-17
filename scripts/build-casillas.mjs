// Genera public/casillas_morelia.json: las casillas que hubo en Morelia en 2024
// con su lista nominal, por sección. Es el punto de partida de "Día de la
// elección" mientras el INE publica las de la siguiente elección (el encarte).
//
// Las 46 secciones que nacieron de dividir otras 7 no existían en 2024: salen
// con una casilla Básica sin lista nominal, y las demás se agregan en la app.
//
// Fuente: la misma base del IEM que build-resultados.mjs.
// Uso:  node scripts/build-casillas.mjs
import fs from 'node:fs';

const CSV = 'datos-fuente/iem/base_siee/resultados_ayun_casilla.csv';
const [cabeza, ...filas] = fs.readFileSync(CSV, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/).map((l) => l.split(','));
const col = (n) => {
  const i = cabeza.indexOf(n);
  if (i < 0) throw new Error('Falta la columna ' + n);
  return i;
};
const [MUN, SEC, CAS, LISTA] = ['MUNICIPIO', 'SECCION', 'CASILLA', 'LISTA NOMINAL'].map(col);

const de2024 = {};
for (const f of filas) {
  if (f[MUN] !== 'Morelia' || f[CAS].startsWith('VA')) continue; // VA = voto anticipado, no es casilla
  (de2024[f[SEC]] ||= []).push([f[CAS], Number(f[LISTA]) || 0]);
}

const actuales = JSON.parse(fs.readFileSync('public/secciones_morelia.json', 'utf8')).colonias;
const secciones = {};
let nuevas = 0;
for (const { s } of actuales) {
  secciones[s] = de2024[s]?.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (!secciones[s]) {
    secciones[s] = [['B', 0]];
    nuevas++;
  }
}
const todas = Object.values(secciones).flat();
if (nuevas !== 46) throw new Error(`Se esperaban 46 secciones nuevas y salieron ${nuevas}`);
fs.writeFileSync('public/casillas_morelia.json', JSON.stringify({ fuente: 'IEM, SIEE, ayuntamientos 2024', secciones }));
console.log(`${todas.length} casillas en ${actuales.length} secciones (${nuevas} nuevas, sin datos de 2024); lista nominal ${todas.reduce((a, c) => a + c[1], 0)}`);
