// Lo que un navegador sabe hacer y la pantalla de una app de Android no:
// descargar archivos, compartirlos, abrir una foto en otra pestaña y llamar a
// las funciones de Netlify con dirección corta. Sin esto, dentro de la app no
// servían: enviar el .gpx, exportar el corte a Excel, los respaldos, exportar
// el historial ni pegar un link corto de Google Maps.
//
// Se arregla aquí UNA vez, en vez de tocar cada vista: así las vistas siguen
// siendo las mismas de la web.
import { CapacitorHttp, registerPlugin } from '@capacitor/core';

const Archivos = registerPlugin('Archivos');
const SITIO = 'https://geobrigada.netlify.app';
const PEDAZO = 3 * 256 * 1024; // múltiplo de 3 para que el base64 pegue exacto

const aBase64 = (blob) =>
  new Promise((ok, mal) => {
    const l = new FileReader();
    l.onload = () => ok(l.result.slice(l.result.indexOf(',') + 1));
    l.onerror = () => mal(l.error);
    l.readAsDataURL(blob);
  });

// Pasa el archivo a Android por pedazos (un respaldo de fotos pesa decenas de
// MB) y abre el menú de compartir. guardar = además lo deja en Descargas.
async function entregar(blob, nombre, guardar) {
  for (let i = 0; i === 0 || i < blob.size; i += PEDAZO) {
    await Archivos.escribir({
      nombre,
      datos: await aBase64(blob.slice(i, i + PEDAZO)),
      inicio: i === 0
    });
  }
  await Archivos.entregar({ nombre, tipo: (blob.type || '').split(';')[0], guardar });
}

// ---------- compartir -------------------------------------------------------
const definir = (nombre, fn) =>
  Object.defineProperty(navigator, nombre, { value: fn, configurable: true });
definir('canShare', (d) => Boolean(d?.files?.length));
definir('share', async (d) => {
  for (const f of d.files || []) await entregar(f, f.name, false);
});

// ---------- descargar -------------------------------------------------------
const blobs = new Map();
const crear = URL.createObjectURL.bind(URL);
const revocar = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (o) => {
  const u = crear(o);
  if (o instanceof Blob) blobs.set(u, o);
  return u;
};
URL.revokeObjectURL = (u) => {
  blobs.delete(u);
  revocar(u);
};
const clicNormal = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  const blob = this.download && blobs.get(this.href);
  if (!blob) return clicNormal.call(this);
  entregar(blob, this.download, true).catch((e) => window.alert(e.message));
};

// ---------- ver fotos -------------------------------------------------------
// Las fotos del catálogo viven dentro de la app: abrirlas "en otra pestaña"
// reemplazaba la app completa por la foto, sin manera de regresar.
const abrirNormal = window.open.bind(window);
window.open = (url, ...resto) => {
  if (!/\.(jpe?g|png|webp)(\?|$)/i.test(url)) return abrirNormal(url, ...resto);
  const visor = document.createElement('div');
  visor.className = 'visor-foto';
  const img = document.createElement('img');
  img.src = url;
  visor.append(img);
  visor.onclick = () => visor.remove();
  document.body.append(visor);
  return null;
};

// ---------- funciones de Netlify --------------------------------------------
const fetchNormal = window.fetch.bind(window);
window.fetch = async (recurso, opciones) => {
  if (typeof recurso !== 'string' || !recurso.startsWith('/.netlify/')) {
    return fetchNormal(recurso, opciones);
  }
  const r = await CapacitorHttp.get({ url: SITIO + recurso });
  const cuerpo = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
  return new Response(cuerpo, { status: r.status });
};
