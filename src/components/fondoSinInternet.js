// Mapa de respaldo: cuando no hay señal y la imagen de una parte del mapa nunca
// se había visto en este teléfono, en vez de quedar en gris se dibujan ahí las
// calles con su nombre, con el archivo de calles que trae la app. Va DEBAJO de
// las imágenes de OpenStreetMap: donde sí hay imagen, no se ve.
//
// Se prende solo con el primer cuadro que no carga, para no gastar pila
// dibujando cuando hay señal.
import L from 'leaflet';
import { cargarCalles, lineasEn } from '../lib/callesLocales.js';

// Estilo por clase de línea (ver scripts/build-calles.mjs).
const ESTILO = {
  1: ['#f2b56b', 7], // avenida principal
  2: ['#f5cf7a', 6],
  3: ['#ffffff', 5],
  4: ['#ffffff', 4], // calle de colonia
  5: ['#ffffff', 2.5], // privada, andador
  6: ['#e892a2', 7], // libramiento
  7: ['#f0c0c8', 4],
  8: ['#d9cfc2', 1.5], // brecha, vereda
  9: ['#a9cbe8', 3], // río, canal
  10: ['#9b9b9b', 2] // vía del tren
};
const ZOOM_MIN = 13;

const Fondo = L.GridLayer.extend({
  createTile(coords, listo) {
    const lado = this.getTileSize();
    const c = document.createElement('canvas');
    c.width = lado.x;
    c.height = lado.y;
    if (coords.z < ZOOM_MIN) {
      setTimeout(() => listo(null, c));
      return c;
    }
    cargarCalles()
      .then((datos) => {
        this._dibujar(c, coords, datos);
        listo(null, c);
      })
      .catch(() => listo(null, c));
    return c;
  },

  _dibujar(c, coords, datos) {
    const map = this._map;
    const lado = this.getTileSize();
    const z = coords.z;
    const origen = coords.scaleBy(lado);
    const no = map.unproject(origen, z);
    const se = map.unproject(origen.add(lado), z);
    const m = 0.0004; // que no se corten las líneas en la orilla
    const lineas = lineasEn(datos, [se.lat - m, no.lng - m, no.lat + m, se.lng + m]);
    const g = c.getContext('2d');
    g.fillStyle = '#eeeae2';
    g.fillRect(0, 0, lado.x, lado.y);
    g.lineCap = g.lineJoin = 'round';
    const pixel = (p) => map.project([p[0], p[1]], z).subtract(origen);
    const ancho = (w) => Math.max(1, w * Math.pow(2, z - 16));
    const trazos = lineas.map((l) => ({ l, px: l.puntos.map(pixel) }));
    // Primero el borde gris de todas, luego el relleno: así los cruces se ven limpios.
    for (const capa of [0, 1]) {
      for (const { l, px } of [...trazos].sort((a, b) => b.l.clase - a.l.clase)) {
        const [color, w] = ESTILO[l.clase] || ESTILO[4];
        if (capa === 0 && l.clase > 7) continue;
        g.strokeStyle = capa === 0 ? '#c9c2b6' : color;
        g.lineWidth = ancho(w) + (capa === 0 ? 2 : 0);
        if (l.clase === 8) g.setLineDash([4, 3]);
        g.beginPath();
        px.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        g.stroke();
        g.setLineDash([]);
      }
    }
    if (z < 16) return;
    // Nombres: sobre el tramo más largo de cada calle, sin encimarse.
    g.font = `${z >= 18 ? 13 : 11}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const ocupado = [];
    const yaPuesto = new Set();
    for (const { l, px } of trazos) {
      if (!l.nombre || l.clase > 7 || yaPuesto.has(l.nombre)) continue;
      let mejor = null;
      for (let i = 1; i < px.length; i++) {
        const a = px[i - 1], b = px[i];
        const d = a.distanceTo(b);
        if (!mejor || d > mejor.d) mejor = { a, b, d };
      }
      const tw = g.measureText(l.nombre).width;
      if (!mejor || mejor.d < tw + 8) continue;
      const cx = (mejor.a.x + mejor.b.x) / 2, cy = (mejor.a.y + mejor.b.y) / 2;
      if (cx < 0 || cy < 0 || cx > lado.x || cy > lado.y) continue;
      let ang = Math.atan2(mejor.b.y - mejor.a.y, mejor.b.x - mejor.a.x);
      if (ang > Math.PI / 2) ang -= Math.PI;
      if (ang < -Math.PI / 2) ang += Math.PI;
      const r = tw / 2 + 6;
      if (ocupado.some(([x, y, rr]) => Math.hypot(x - cx, y - cy) < r + rr)) continue;
      ocupado.push([cx, cy, r]);
      yaPuesto.add(l.nombre);
      g.save();
      g.translate(cx, cy);
      g.rotate(ang);
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.strokeText(l.nombre, 0, 0);
      g.fillStyle = '#333';
      g.fillText(l.nombre, 0, 0);
      g.restore();
    }
  }
});

// Lo agrega al mapa en cuanto falla el primer cuadro de OpenStreetMap.
export function fondoSinInternet(map, capaOsm) {
  let puesto = false;
  capaOsm.on('tileerror', () => {
    if (puesto || !map._loaded) return;
    puesto = true;
    new Fondo({ maxZoom: 20, zIndex: 0, attribution: 'Calles: © OpenStreetMap' }).addTo(map);
    capaOsm.setZIndex(1);
  });
}
