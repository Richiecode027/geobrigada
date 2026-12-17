// Escritor mínimo de PDF (tamaño carta: texto, tablas y barras) para el reporte
// semanal. Se hace a mano y no con una librería porque lo que se necesita cabe
// en este archivo y las librerías pesan cientos de KB. Tampoco con "imprimir":
// dentro de la app de Android esa función no existe.

const ANCHO = 612;
const ALTO = 792;
const MARGEN = 48;
const PISO = MARGEN + 14; // debajo va el pie de página

// Helvetica viene incluida en cualquier lector de PDF, pero solo entiende
// WinAnsi: los acentos y la ñ sí; guiones largos se cambian y emojis se quitan.
const limpiar = (s) =>
  String(s ?? '')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[ -​ ]/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
const escapar = (s) => limpiar(s).replace(/[\\()]/g, (c) => '\\' + c);

let medidor = null;
function medir(texto, tam, negrita) {
  medidor ||= document.createElement('canvas').getContext('2d');
  medidor.font = `${negrita ? 'bold ' : ''}100px Helvetica, Arial, sans-serif`; // Arial mide igual
  return (medidor.measureText(limpiar(texto)).width * tam) / 100;
}
function recortar(texto, ancho, tam, negrita) {
  let t = limpiar(texto);
  if (medir(t, tam, negrita) <= ancho) return t;
  while (t && medir(t + '...', tam, negrita) > ancho) t = t.slice(0, -1);
  return t.trimEnd() + '...';
}
const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
const num = (x) => x.toFixed(2);

export function nuevoPdf(pie) {
  const paginas = [];
  let ops;
  let y;
  function pagina() {
    ops = [];
    paginas.push(ops);
    y = ALTO - MARGEN;
  }
  const apartar = (alto) => {
    if (y - alto < PISO) pagina();
  };
  function texto(t, x, yy, tam, { negrita, color = '#1a1a2e', derecha } = {}) {
    const x0 = derecha ? x - medir(t, tam, negrita) : x;
    ops.push(`${rgb(color)} rg BT /F${negrita ? 2 : 1} ${tam} Tf ${num(x0)} ${num(yy)} Td (${escapar(t)}) Tj ET`);
  }
  function caja(x, yy, w, h, color) {
    if (w > 0) ops.push(`${rgb(color)} rg ${num(x)} ${num(yy)} ${num(w)} ${num(h)} re f`);
  }
  const anchoUtil = ANCHO - 2 * MARGEN;
  pagina();

  return {
    titulo(t, tam = 18) {
      apartar(tam + 60); // que un título no se quede solo al pie de la hoja
      y -= tam;
      texto(t, MARGEN, y, tam, { negrita: true, color: '#1d3557' });
      y -= tam * 0.5;
    },
    parrafo(t, { tam = 10, color, negrita } = {}) {
      const lineas = [];
      let linea = '';
      for (const p of limpiar(t).split(/\s+/)) {
        const junta = linea ? linea + ' ' + p : p;
        if (linea && medir(junta, tam, negrita) > anchoUtil) {
          lineas.push(linea);
          linea = p;
        } else linea = junta;
      }
      lineas.push(linea);
      for (const l of lineas) {
        apartar(tam * 1.4);
        y -= tam * 1.1;
        texto(l, MARGEN, y, tam, { color, negrita });
        y -= tam * 0.3;
      }
    },
    espacio(h) {
      y -= h;
    },
    barra(fraccion, alto = 12) {
      apartar(alto + 4);
      y -= alto;
      caja(MARGEN, y, anchoUtil, alto, '#cce3fd');
      caja(MARGEN, y, anchoUtil * Math.min(1, Math.max(0, fraccion)), alto, '#257de0');
      y -= 4;
    },
    // columnas: [{ t: título, w: parte del ancho, num: alinear a la derecha }]
    tabla(columnas, filas, tam = 9) {
      const total = columnas.reduce((s, c) => s + c.w, 0);
      const anchos = columnas.map((c) => (c.w / total) * anchoUtil);
      const alto = tam + 7;
      function renglon(celdas, negrita) {
        y -= alto;
        let x = MARGEN;
        celdas.forEach((t, i) => {
          const r = recortar(t, anchos[i] - 8, tam, negrita);
          texto(r, columnas[i].num ? x + anchos[i] - 4 : x + 4, y + 5, tam, { negrita, derecha: columnas[i].num });
          x += anchos[i];
        });
        caja(MARGEN, y, anchoUtil, 0.5, '#d8dee5');
      }
      function cabeza() {
        caja(MARGEN, y - alto, anchoUtil, alto, '#eef2f6');
        renglon(columnas.map((c) => c.t), true);
      }
      apartar(alto * 3);
      cabeza();
      for (const f of filas) {
        if (y - alto < PISO) {
          pagina();
          cabeza();
        }
        renglon(f);
      }
      y -= 6;
    },
    blob() {
      const n = paginas.length;
      const objetos = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Count ${n} /Kids [${paginas.map((_, i) => `${5 + 2 * i} 0 R`).join(' ')}] >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
      ];
      paginas.forEach((p, i) => {
        ops = p;
        texto(pie, MARGEN, MARGEN - 16, 8, { color: '#666666' });
        texto(`${i + 1} de ${n}`, ANCHO - MARGEN, MARGEN - 16, 8, { color: '#666666', derecha: true });
        const c = p.join('\n');
        objetos.push(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ANCHO} ${ALTO}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * i} 0 R >>`,
          `<< /Length ${c.length} >>\nstream\n${c}\nendstream`
        );
      });
      let s = '%PDF-1.4\n';
      const donde = objetos.map((o, i) => {
        const aqui = s.length;
        s += `${i + 1} 0 obj\n${o}\nendobj\n`;
        return aqui;
      });
      const xref = s.length;
      s += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
      s += donde.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('');
      s += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
      // Un byte por letra: Latin-1 = WinAnsi para todo lo que deja pasar limpiar().
      return new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))], { type: 'application/pdf' });
    }
  };
}
