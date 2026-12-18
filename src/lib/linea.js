// Línea de puntos escrita en pocas letras (método "polyline" de Google, con 6
// decimales: los mismos con que units.js reconoce una esquina).
const ESCALA = 1e6;

export function codificarLinea(puntos) {
  let s = '';
  const previo = [0, 0];
  for (const p of puntos) {
    for (let k = 0; k < 2; k++) {
      const v = Math.round(p[k] * ESCALA);
      const d = v - previo[k];
      previo[k] = v;
      let x = d < 0 ? -2 * d - 1 : 2 * d;
      while (x >= 32) {
        s += String.fromCharCode((x % 32) + 95);
        x = Math.floor(x / 32);
      }
      s += String.fromCharCode(x + 63);
    }
  }
  return s;
}

export function decodificarLinea(s) {
  const puntos = [];
  let i = 0;
  let la = 0;
  let lo = 0;
  const numero = () => {
    let r = 0;
    let m = 1;
    let c;
    do {
      c = s.charCodeAt(i++) - 63;
      r += (c & 31) * m;
      m *= 32;
    } while (c >= 32);
    return r % 2 ? -(r + 1) / 2 : r / 2;
  };
  while (i < s.length) {
    la += numero();
    lo += numero();
    puntos.push([la / ESCALA, lo / ESCALA]);
  }
  return puntos;
}
