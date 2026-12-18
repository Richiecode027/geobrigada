// Actualizaciones de la app sin reinstalar. Al abrir con internet se pregunta al
// sitio si hay versión nueva (eso pesa menos de 1 KB) y, SOLO CON WI-FI, se baja
// en silencio (son varios MB: con datos del teléfono se espera a que el equipo
// lo pida en Más); se estrena sola la próxima
// vez que se abra la app, o al tocar "Actualizar ahora" en Más. Nunca a media
// captura. La parte delicada (bajar, revisar, regresar a la anterior si la
// nueva falla) está en Actualizador.java.
import { CapacitorHttp, registerPlugin } from '@capacitor/core';

const Actualizador = registerPlugin('Actualizador');
const SITIO = 'https://geobrigada.netlify.app/app/version.json';
const CADA_MS = 30 * 60000;

let ultima = 0;
let buscando = false;
let esperando = null; // versión nueva que no se bajó por estar con datos

// ¿Con datos del teléfono? Android lo dice en navigator.connection (pide el
// permiso ACCESS_NETWORK_STATE). Si no lo sabe se baja igual, como antes: un
// teléfono que nunca se actualiza es peor que gastar unos MB.
const conDatos = () => navigator.connection?.type === 'cellular';
export const pendienteConDatos = () => esperando;

export const versionActual = () => fetch('/version-app.json').then((r) => r.json());
export const hayLista = async () => Boolean((await Actualizador.info()).lista);
export const aplicar = () => Actualizador.aplicar();

// Se llama cuando las pantallas ya se dibujaron: confirma que esta versión
// sirve. Si nunca se confirma, la app regresa sola a la anterior.
export const confirmar = () => Actualizador.confirmar();

export async function buscarActualizacion({ aunConDatos = false } = {}) {
  if (buscando || !navigator.onLine || (!aunConDatos && Date.now() - ultima < CADA_MS)) return;
  buscando = true;
  try {
    const { status, data: nueva } = await CapacitorHttp.get({ url: SITIO, headers: { 'Cache-Control': 'no-cache' } });
    if (status !== 200 || !nueva?.id) return;
    ultima = Date.now();
    const [mia, info] = await Promise.all([versionActual(), Actualizador.info()]);
    const sirve =
      nueva.id !== mia.id &&
      nueva.fecha > mia.fecha &&
      nueva.nativo <= info.nativo &&
      nueva.id !== info.mala;
    if (!sirve) return;
    if (nueva.id !== info.lista) {
      if (conDatos() && !aunConDatos) {
        esperando = nueva;
        ultima = 0; // que se vuelva a ver en cuanto haya Wi-Fi
        window.dispatchEvent(new Event('geobrigada:version-lista'));
        return;
      }
      await Actualizador.bajar(nueva);
    }
    esperando = null;
    window.dispatchEvent(new Event('geobrigada:version-lista'));
  } catch {
    /* sin señal o a medias: se intenta la próxima vez */
  } finally {
    buscando = false;
  }
}
