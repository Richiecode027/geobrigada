// Arma public/calles_morelia.json: TODAS las calles de Morelia dentro de la app,
// para que nunca haya que pedirlas por internet (ni rutas ni mapa de respaldo).
//
//   1. Bajar (~700 MB) https://download.geofabrik.de/north-america/mexico-latest.osm.pbf
//      a datos-fuente/osm/
//   2. node scripts/build-calles.mjs
//
// Lee el archivo directo, sin dependencias (formato: wiki.openstreetmap.org/wiki/PBF_Format).
//
// OJO: la división de rutas sale de estas calles. Al rehacer el archivo, los
// links de brigadista que ya estén repartidos pueden dividirse distinto: hay que
// rehacerlo cuando no haya brigadas a medias y que todos actualicen la app.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { HIGHWAY_REGEX, SERVICE_EXCLUIR } from '../src/lib/calles-query.js';
import { codificarLinea } from '../src/lib/linea.js';

const FUENTE = process.argv[2] || 'datos-fuente/osm/mexico-latest.osm.pbf';
const SALIDA = 'public/calles_morelia.json';
const MARGEN = 0.004; // ~400 m alrededor de todas las zonas del catálogo
const AFUERA = 0.03; // para no cortar calles que entran y salen del recuadro

// ---------- recuadro: todas las colonias y secciones ----------------------------
let [s, w, n, e] = [90, 180, -90, -180];
for (const a of ['colonias', 'secciones']) {
  const { polys } = JSON.parse(fs.readFileSync(`public/${a}_morelia.json`, 'utf8'));
  for (const anillos of Object.values(polys)) {
    for (const [la, lo] of anillos.flat(1)) {
      s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo);
    }
  }
}
const caja = [s - MARGEN, w - MARGEN, n + MARGEN, e + MARGEN].map((x) => +x.toFixed(4));
[s, w, n, e] = caja;

// ---------- lector de protobuf ----------------------------------------------------
class Lector {
  constructor(b, i = 0, fin = b.length) { this.b = b; this.i = i; this.fin = fin; }
  varint() {
    let r = 0, m = 1, x;
    do { x = this.b[this.i++]; r += (x & 127) * m; m *= 128; } while (x > 127);
    return r;
  }
  // zigzag; sin operaciones de bits porque los ids pasan de 32 bits
  con_signo() { const v = this.varint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  *campos() {
    while (this.i < this.fin) {
      const t = this.varint(), campo = Math.floor(t / 8), tipo = t % 8;
      if (tipo === 0) yield [campo, this.varint()];
      else if (tipo === 2) {
        const l = this.varint(), ini = this.i;
        this.i += l;
        yield [campo, new Lector(this.b, ini, ini + l)];
      } else if (tipo === 1) this.i += 8;
      else if (tipo === 5) this.i += 4;
      else throw new Error('tipo raro ' + tipo);
    }
  }
  bytes() { return this.b.subarray(this.i, this.fin); }
}
const lista = (l, fn) => { const r = []; while (l.i < l.fin) r.push(l[fn]()); return r; };

// ---------- qué se guarda ------------------------------------------------------------
const CAMINABLE = new RegExp(HIGHWAY_REGEX);
const NO_SERVICIO = new RegExp(SERVICE_EXCLUIR);
// Clase de cada línea: las de 1 a 5 se reparten (mismo filtro que se le pedía a
// Overpass); las de 6 en adelante solo se dibujan en el mapa sin internet.
function clase(t) {
  const h = t.highway;
  if (h) {
    if (CAMINABLE.test(h) && !(t.service && NO_SERVICIO.test(t.service))) {
      return { primary: 1, secondary: 2, tertiary: 3, service: 5, footway: 5, pedestrian: 5 }[h] || 4;
    }
    if (/^(motorway|trunk)(_link)?$/.test(h)) return 6;
    if (/_link$/.test(h)) return 7;
    if (/^(track|path|steps|cycleway|service)$/.test(h)) return 8;
    return 0;
  }
  if (/^(river|canal|stream)$/.test(t.waterway || '')) return t.waterway === 'stream' && !t.name ? 0 : 9;
  if (t.railway === 'rail' && !t.service) return 10;
  return 0;
}

// ---------- lectura, de corrido: primero vienen los puntos y luego las calles -----------
const nodos = new Map();
const vias = [];
let fecha = '';
function bloque(datos) {
  const textos = [], grupos = [];
  let gran = 100, dLat = 0, dLon = 0;
  for (const [c, v] of new Lector(datos).campos()) {
    if (c === 1) for (const [, x] of v.campos()) textos.push(x);
    else if (c === 2) grupos.push(v);
    else if (c === 17) gran = v;
    else if (c === 19) dLat = v;
    else if (c === 20) dLon = v;
  }
  const texto = (i) => (typeof textos[i] === 'string' ? textos[i] : (textos[i] = Buffer.from(textos[i].bytes()).toString('utf8')));
  for (const g of grupos) {
    for (const [c, v] of g.campos()) {
      if (c === 1) throw new Error('puntos sueltos: formato no previsto');
      if (c === 2) {
        const p = {};
        for (const [k, x] of v.campos()) if (k === 1 || k === 8 || k === 9) p[k] = x;
        let id = 0, la = 0, lo = 0;
        while (p[1].i < p[1].fin) {
          id += p[1].con_signo(); la += p[8].con_signo(); lo += p[9].con_signo();
          const lat = (dLat + gran * la) / 1e9, lon = (dLon + gran * lo) / 1e9;
          if (lat > s - AFUERA && lat < n + AFUERA && lon > w - AFUERA && lon < e + AFUERA) nodos.set(id, [lat, lon]);
        }
      } else if (c === 3) {
        const p = {};
        for (const [k, x] of v.campos()) if (k === 1 || k === 2 || k === 3 || k === 8) p[k] = x;
        if (!p[2] || !p[8]) continue;
        let r = 0;
        const geo = [];
        while (p[8].i < p[8].fin) { r += p[8].con_signo(); const q = nodos.get(r); if (q) geo.push(q); }
        if (geo.length < 2) continue;
        const ks = lista(p[2], 'varint'), vs = lista(p[3], 'varint');
        const t = Object.fromEntries(ks.map((k, i) => [texto(k), texto(vs[i])]));
        const cl = clase(t);
        if (cl) vias.push({ id: p[1], cl, nombre: t.name || '', geo });
      }
    }
  }
}

const fd = fs.openSync(FUENTE, 'r');
const tam = fs.fstatSync(fd).size;
const leer = (pos, largo) => { const b = Buffer.allocUnsafe(largo); if (fs.readSync(fd, b, 0, largo, pos) !== largo) throw new Error('archivo incompleto'); return b; };
let aviso = 0;
for (let pos = 0; pos < tam; ) {
  const l = leer(pos, 4).readUInt32BE(0);
  let tipo = '', largo = 0;
  for (const [c, v] of new Lector(leer(pos + 4, l)).campos()) { if (c === 1) tipo = Buffer.from(v.bytes()).toString(); if (c === 3) largo = v; }
  const b = {};
  for (const [c, v] of new Lector(leer(pos + 4 + l, largo)).campos()) b[c] = v;
  pos += 4 + l + largo;
  const datos = b[3] ? zlib.inflateSync(b[3].bytes()) : b[1]?.bytes();
  if (!datos) throw new Error('compresión no prevista');
  if (tipo === 'OSMHeader') { for (const [c, v] of new Lector(datos).campos()) if (c === 32) fecha = new Date(v * 1000).toISOString().slice(0, 10); }
  else bloque(datos);
  if (pos / tam > aviso) { console.log(`${Math.round((100 * pos) / tam)} % · ${nodos.size} puntos · ${vias.length} líneas`); aviso += 0.1; }
}

// ---------- recorte y salida ----------------------------------------------------------
const toca = (g) => {
  const la = g.map((p) => p[0]), lo = g.map((p) => p[1]);
  return Math.max(...la) >= s && Math.min(...la) <= n && Math.max(...lo) >= w && Math.min(...lo) <= e;
};
// Por id: es el orden en que las daba Overpass, y de él depende la división.
const utiles = vias.filter((v) => toca(v.geo)).sort((a, b) => a.id - b.id);
const nombres = [''], indice = new Map([['', 0]]);
const lineas = utiles.map((v) => {
  if (!indice.has(v.nombre)) { indice.set(v.nombre, nombres.length); nombres.push(v.nombre); }
  return [v.cl, indice.get(v.nombre), codificarLinea(v.geo)];
});
const reparto = utiles.filter((v) => v.cl <= 5).length;
if (reparto < 10000) throw new Error(`Solo salieron ${reparto} calles: algo anda mal, no se escribe nada.`);
fs.writeFileSync(
  SALIDA,
  JSON.stringify({ fuente: '© colaboradores de OpenStreetMap (ODbL)', fecha, caja, nombres, lineas })
);
const peso = fs.readFileSync(SALIDA);
console.log(`${SALIDA}: ${utiles.length} líneas (${reparto} calles de reparto), ${nombres.length} nombres, al ${fecha}`);
console.log(`${(peso.length / 1024).toFixed(0)} KB · comprimido ${(zlib.gzipSync(peso).length / 1024).toFixed(0)} KB`);
