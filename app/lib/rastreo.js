// El motor de rastreo nativo, visto desde la pantalla. El trabajo de verdad
// está en android/app/src/main/java/com/geobrigada/app/rastreo/: aquí solo se
// le pide que empiece, que termine, o que entregue los puntos que faltan.
import { registerPlugin } from '@capacitor/core';

export const Rastreo = registerPlugin('Rastreo');

// Trae todos los puntos guardados de una ruta después de `desdeId`, en orden.
// Llegan por páginas: un recorrido de varias horas no cabe en una sola.
export async function puntosDesde(ruta, desdeId) {
  const todos = [];
  let desde = desdeId;
  for (;;) {
    const r = await Rastreo.puntos({ ruta, desdeId: desde });
    for (const [id, lat, lng, precision, t] of r.puntos) {
      todos.push({ id, lat, lng, precision, t });
    }
    if (!r.hayMas) return todos;
    desde = todos[todos.length - 1].id;
  }
}

// ¿El teléfono está listo para grabar horas con la pantalla apagada?
export const telefonoListo = (p) =>
  p.ubicacion && p.siempre && p.notificaciones && p.bateria && !p.ahorro;
