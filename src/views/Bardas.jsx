import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMap } from '../components/useMap.js';
import AsaPanel from '../components/AsaPanel.jsx';
import DatosCenso from '../components/DatosCenso.jsx';
import { iniciarGPS, obtenerPosicionActual } from '../lib/gps.js';
import { registrarAtras } from '../lib/atras.js';
import { comprimirImagen } from '../lib/imagen.js';
import { coordsDeLinkMaps } from '../lib/mapsLink.js';
import { ubicacionAproximada } from '../lib/ubicacion.js';
import { useMiUbicacion } from '../components/useMiUbicacion.js';
import useCapaDistritos from '../components/useCapaDistritos.js';
import { buscarColonias, ringsPorClave, coloniaEnPunto, seccionEnPunto } from '../lib/colonias.js';
// Solo las etiquetas y la función: la librería pesada (xlsx) se carga dentro
// de descargarCorteBardas, hasta que alguien toca el botón.
import { FILTROS as FILTROS_CORTE, descargarCorteBardas } from '../lib/corteBardas.js';
import { descargarRespaldoDatos, descargarRespaldoFotos } from '../lib/respaldo.js';
import {
  cargarBardas,
  bardasPendientes,
  bardaAtendida,
  rutaDeBardasPorCalles,
  largoDeRuta
} from '../lib/bardas.js';
import { nubeConfigurada } from '../lib/nube.js';
import {
  cargarPermisosBardas,
  guardarPermisoBarda,
  anularPermisoBarda,
  cargarBardasNuevas,
  guardarBardaNueva,
  actualizarBardaNueva,
  borrarBardaNueva,
  subirFotoBardaNueva,
  cargarReservasBardas,
  apartarBarda,
  liberarReservasBardas,
  cargarCalidadBardas,
  marcarCalidadBarda,
  fotoLocal,
  copiaDe,
  useColaBardas,
  olvidarAvisos
} from '../lib/colaBardas.js';

// Una fila de bardas_nuevas (la sube el equipo desde la app) al mismo formato
// que usa el resto de la vista para una barda del catálogo.
function aBardaCatalogo(n) {
  return {
    id: n.id,
    brigada: null,
    direccion: n.direccion,
    colonia: n.colonia,
    distrito: n.distrito,
    lat: n.lat,
    lng: n.lng,
    foto: n.foto,
    // Las filas viejas solo traían "foto" (una sola); "fotos" es el arreglo
    // nuevo. Si viene vacío se usa "foto" como respaldo para no perder las
    // ~110 que ya estaban así.
    fotos: Array.isArray(n.fotos) && n.fotos.length ? n.fotos : n.foto ? [n.foto] : [],
    referencia: null,
    creado: n.creado,
    // Las del Excel no se pueden tocar desde el teléfono (viven en un archivo
    // del sitio); estas sí, porque están en la nube.
    agregadaEnApp: true
  };
}

const idNuevo = () =>
  'n-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));

// Los cuatro resultados posibles de una visita. El orden es el de los botones.
const ESTADOS = [
  { id: 'con_permiso', etiqueta: '✅ Sí dio permiso', corto: 'Con permiso', color: '#2a9d3a', pin: '✓', boton: 'exito' },
  { id: 'sin_permiso', etiqueta: '❌ No dio permiso', corto: 'Sin permiso', color: '#c1121f', pin: '✕', boton: 'peligro' },
  { id: 'visitado', etiqueta: '🚪 No había nadie', corto: 'Visitado', color: '#7b61c9', pin: '?', boton: 'suave' },
  // Amarillo, no gris: en gris se confundía con las que faltan por visitar,
  // que es justo lo contrario (a esta ya nadie tiene que volver).
  { id: 'no_habitado', etiqueta: '🏚 Casa sola / abandonada', corto: 'No habitado', color: '#ffd21e', colorTexto: '#4a3b00', pin: '—', boton: 'suave' }
];
const ESTADO_POR_ID = new Map(ESTADOS.map((e) => [e.id, e]));

// Los registros de antes de que existiera `estado` solo traen el booleano.
const estadoDeRegistro = (p) =>
  p?.estado || (p?.permiso === true ? 'con_permiso' : p?.permiso === false ? 'sin_permiso' : null);

const infoEstado = (p) => ESTADO_POR_ID.get(estadoDeRegistro(p)) || null;

// --- la jornada se guarda en el teléfono -------------------------------------
// A varios equipos se les cerró la app a medio recorrido (Android mata la
// pestaña, se acaba la batería, le pican al botón equivocado) y al volver a
// entrar habían perdido su ruta Y sus bardas seguían apartadas a su nombre:
// no las podía tomar nadie, ni ellos. Guardando aquí quién es el equipo y qué
// ruta traía, al reabrir se puede retomar exactamente la misma.
const CLAVE_SESION = 'geobrigada_bardas_sesion';
const HORAS_SESION = 12;

function leerSesion() {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE_SESION));
    if (!s || !s.guardado) return null;
    // Una sesión de ayer ya no sirve para retomar (pero el nombre del equipo sí).
    if (Date.now() - s.guardado > HORAS_SESION * 3600000) return { equipo: s.equipo };
    return s;
  } catch {
    return null;
  }
}

function guardarSesion(s) {
  try {
    localStorage.setItem(CLAVE_SESION, JSON.stringify({ ...s, guardado: Date.now() }));
  } catch {
    /* sin espacio: solo se pierde poder retomar, la jornada sigue */
  }
}

function borrarSesion() {
  try {
    localStorage.removeItem(CLAVE_SESION);
  } catch {
    /* nada que hacer */
  }
}

// Las fotos del catálogo (Excel) son rutas locales ("bardas-fotos/1.jpg");
// las de bardas agregadas desde la app son URLs completas de Supabase Storage.
function haceCuanto(fecha) {
  const min = Math.round((Date.now() - fecha) / 60000);
  if (min < 2) return 'hace un momento';
  if (min < 90) return `hace ${min} minutos`;
  const h = Math.round(min / 60);
  if (h < 36) return `hace ${h} horas`;
  return `hace ${Math.round(h / 24)} días`;
}

// Ya no depende de la señal: todo se guarda primero en el teléfono.
const SIN_GUARDAR = 'El teléfono no pudo guardarlo (¿sin espacio?). Intenta de nuevo.';

const urlFoto = (foto) =>
  fotoLocal(foto) || (/^https?:/.test(foto) ? foto : import.meta.env.BASE_URL + foto);

// Todas las fotos de una barda, sin importar si viene del catálogo (siempre
// "foto", una sola) o de una barda agregada desde la app (puede traer varias
// en "fotos"; "foto" se conserva ahí solo como respaldo de las que ya
// existían antes de que se pudieran subir varias).
const fotosDeBarda = (b) =>
  Array.isArray(b.fotos) && b.fotos.length ? b.fotos : b.foto ? [b.foto] : [];

function metrosBonito(m) {
  return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`;
}

// Quita acentos y mayúsculas para buscar sin que estorben.
const normalizar = (s) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Pin numerado: verde = con permiso, rojo = sin permiso, azul = en la ruta de
// hoy (con su número de orden), gris = pendiente pero fuera de la ruta.
function pinBarda(latlng, texto, color, colorTexto, buena) {
  // Sobre fondos claros (el amarillo de "casa sola") el blanco de siempre no
  // se lee: por eso cada estado puede pedir su propio color de letra.
  const letra = colorTexto ? `;color:${colorTexto}` : '';
  // Las marcadas como "buena barda" llevan un anillo dorado alrededor, sin
  // tapar el color de estado de siempre. El estilo en línea reemplaza el
  // box-shadow de styles.css (siempre gana sobre la hoja de estilos), así
  // que aquí se repite la sombra de siempre además del anillo.
  const anillo = buena
    ? ';box-shadow:0 0 0 3px #e6b800, 0 1px 4px rgba(0,0,0,0.45)'
    : '';
  return L.marker(latlng, {
    icon: L.divIcon({
      className: 'pin-barda',
      html: `<div style="background:${color}${letra}${anillo}">${texto}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13]
    })
  });
}

export default function Bardas() {
  const mapaRef = useRef(null);
  const panelRef = useRef(null);
  const map = useMap(mapaRef);
  const capaBardas = useRef(null);
  const capaColoniaVista = useRef(null);
  const capaLineaDirecta = useRef(null);
  const detenerGPS = useRef(null);
  // Los dos <input type="file"> del selector de fotos van ocultos: cada botón
  // visible (Cámara / Galería) solo les hace click por debajo.
  const inputCamaraRef = useRef(null);
  const inputGaleriaRef = useRef(null);
  const yaCalculada = useRef(false);

  const [todas, setTodas] = useState([]);
  const [permisos, setPermisos] = useState([]);
  const [reservas, setReservas] = useState([]);
  const [calidad, setCalidad] = useState([]);
  const [miPos, setMiPos] = useState(null);
  const [miPrecision, setMiPrecision] = useState(null);
  // Apagado por omisión: dibujar los 4 polígonos encima de ~250 pines se
  // siente pesado en el teléfono, y para caminar no hacen falta. Quien los
  // necesite los prende.
  const [verDistritos, setVerDistritos] = useState(false);
  // Colonia que se ve en el mapa: al tocar y mantener presionado un punto, o
  // al elegir un resultado del buscador. Sirve para saber qué calles tocan a
  // esa colonia sin tener que adivinar por dónde va su límite.
  const [coloniaVista, setColoniaVista] = useState(null);
  const [buscandoColonia, setBuscandoColonia] = useState(false);
  const [textoColonia, setTextoColonia] = useState('');
  const [resultadosColonia, setResultadosColonia] = useState(null);
  const [avisoColonia, setAvisoColonia] = useState('');

  // Qué bardas se ven en el mapa según su resultado. 'pendiente' cubre las
  // que aún no se registran (apartadas o no) — el resto son los 4 ESTADOS.
  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [filtrosMapa, setFiltrosMapa] = useState(
    () => new Set(['pendiente', ...ESTADOS.map((e) => e.id)])
  );
  const alternarFiltroMapa = (id) =>
    setFiltrosMapa((f) => {
      const n = new Set(f);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  // Aparte de los ESTADOS: "buena" no es un resultado de visita, es una
  // etiqueta que se le pone a cualquier barda sin importar su estado.
  const [soloBuenas, setSoloBuenas] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [gpsError, setGpsError] = useState('');

  // Lo que quedó guardado la última vez que se usó la app en este teléfono.
  const [sesionInicial] = useState(leerSesion);

  // 'config' = antes de empezar (equipo, cuántas bardas) · 'recorrido' = en camino
  const [fase, setFase] = useState('config');
  const [equipo, setEquipo] = useState(sesionInicial?.equipo || '');
  // Recorrido a medias que se puede retomar (se decide al abrir, no antes).
  const [sesionPrevia, setSesionPrevia] = useState(
    sesionInicial?.fase === 'recorrido' && sesionInicial.ruta?.length ? sesionInicial : null
  );
  const [ruta, setRuta] = useState([]);
  const [porCalles, setPorCalles] = useState(false);
  const [calculando, setCalculando] = useState(false);

  // Buscador para marcar una barda que alguien hizo SIN la app.
  const [busqueda, setBusqueda] = useState('');
  // En el teléfono el panel se puede plegar (queda solo el asa) para ver el
  // mapa casi a pantalla completa mientras se camina.
  const [panelPlegado, setPanelPlegado] = useState(false);

  const [registrando, setRegistrando] = useState(null);
  const [form, setForm] = useState({
    estado: null, nombre: '', telefono: '', aCambio: '', notas: '', equipo: ''
  });
  const [guardando, setGuardando] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [respaldando, setRespaldando] = useState(null); // null | 'datos' | 'fotos'
  const [avisoRespaldo, setAvisoRespaldo] = useState('');
  const [filtroCorte, setFiltroCorte] = useState('todo');

  // Agregar una barda que no está en el catálogo (la encontró el equipo en la calle).
  const [agregando, setAgregando] = useState(false);
  // fotos: arreglo de { tipo:'existente', url } (ya subidas, al corregir) o
  // { tipo:'nueva', archivo, previewUrl } (elegidas en este formulario, aún
  // sin subir). Se pueden agregar varias y quitar una por una.
  const [formNueva, setFormNueva] = useState({
    direccion: '', colonia: '', distrito: '', fotos: []
  });
  const [autollenando, setAutollenando] = useState(false);
  const [comoSeDedujo, setComoSeDedujo] = useState('');
  const [posNueva, setPosNueva] = useState(null);
  const [gpsNuevaError, setGpsNuevaError] = useState('');
  const [guardandoNueva, setGuardandoNueva] = useState(false);
  const [linkNueva, setLinkNueva] = useState('');
  const [resolviendoLink, setResolviendoLink] = useState(false);
  const [linkNuevaError, setLinkNuevaError] = useState('');
  // null = se está dando de alta una barda nueva · id = se está corrigiendo esa
  const [editandoId, setEditandoId] = useState(null);

  // --- carga inicial: catálogo + lo que ya se visitó -----------------------
  // Primero lo que guardó este teléfono la última vez (abre al instante y sin
  // señal) y luego, si hay internet, lo de la nube encima.
  const [copiaVieja, setCopiaVieja] = useState(null); // fecha de lo que se ve, si no se pudo actualizar
  const cola = useColaBardas();
  // Al volver la señal (o al terminar de subir lo pendiente), lo de la nube.
  const releerNube = useRef(null);
  useEffect(() => {
    const otraVez = () => releerNube.current?.();
    window.addEventListener('online', otraVez);
    return () => window.removeEventListener('online', otraVez);
  }, []);
  const habiaPendientes = useRef(0);
  useEffect(() => {
    if (habiaPendientes.current > 0 && cola.pendientes === 0) releerNube.current?.();
    habiaPendientes.current = cola.pendientes;
  }, [cola.pendientes]);
  useEffect(() => {
    let vivo = true;
    (async () => {
      let bardas;
      try {
        bardas = await cargarBardas();
      } catch (e) {
        setError(e.message);
        setCargando(false);
        return;
      }
      const conNuevas = (nuevas) => [...bardas, ...nuevas.map(aBardaCatalogo)];
      const PON = {
        bardas_permisos: setPermisos,
        bardas_nuevas: (f) => setTodas(conNuevas(f)),
        bardas_reservadas: setReservas,
        bardas_calidad: setCalidad
      };
      setTodas(bardas);
      if (nubeConfigurada()) {
        let fecha = null;
        for (const [tabla, poner] of Object.entries(PON)) {
          const c = await copiaDe(tabla);
          if (c && vivo) {
            poner(c.filas);
            fecha = fecha ? Math.min(fecha, c.fecha) : c.fecha;
          }
        }
        if (!vivo) return;
        setCargando(false);
        releerNube.current = async () => {
          const leidas = await Promise.allSettled([
            cargarPermisosBardas(),
            cargarBardasNuevas(),
            cargarReservasBardas(),
            cargarCalidadBardas()
          ]);
          if (!vivo || leidas[0].status === 'rejected') return;
          Object.values(PON).forEach((poner, k) => leidas[k].status === 'fulfilled' && poner(leidas[k].value));
          setCopiaVieja(null);
          setError('');
        };
        const leidas = await Promise.allSettled([
          cargarPermisosBardas(),
          cargarBardasNuevas(),
          cargarReservasBardas(),
          cargarCalidadBardas()
        ]);
        if (!vivo) return;
        Object.values(PON).forEach((poner, k) => leidas[k].status === 'fulfilled' && poner(leidas[k].value));
        if (leidas[0].status === 'rejected') {
          if (fecha) setCopiaVieja(fecha);
          else setError('Sin señal y es la primera vez que se abre aquí: se ven todas como pendientes hasta que haya internet.');
        } else setCopiaVieja(null);
      }
      setCargando(false);
    })();
    return () => {
      vivo = false;
      if (detenerGPS.current) detenerGPS.current();
    };
  }, []);

  // Antes esto se preguntaba cada 30 segundos, y era el 90% de todo lo que la
  // app le pedía a la nube en una jornada. Como apartar ahora es un acto
  // deliberado y no vence, basta con leerlo al abrir y volver a leerlo justo
  // antes de calcular la ruta (que es el único momento en que estorbaría
  // traer datos viejos).
  async function refrescarReservas(esperarNube = false) {
    if (!nubeConfigurada()) return [];
    const nube = cargarReservasBardas().then((r) => {
      setReservas(r);
      return r;
    });
    if (esperarNube) return nube.catch(() => reservas);
    nube.catch(() => {});
    const c = await copiaDe('bardas_reservadas');
    if (c) setReservas(c.filas);
    return c ? c.filas : reservas;
  }


  // Solo los registros vigentes (no anulados) cierran la barda.
  const permisosVigentes = useMemo(() => permisos.filter(bardaAtendida), [permisos]);
  const pendientes = useMemo(() => bardasPendientes(todas, permisos), [todas, permisos]);
  const porEstado = useMemo(() => {
    const cuenta = new Map(ESTADOS.map((e) => [e.id, 0]));
    for (const p of permisosVigentes) {
      const id = estadoDeRegistro(p);
      if (cuenta.has(id)) cuenta.set(id, cuenta.get(id) + 1);
    }
    return cuenta;
  }, [permisosVigentes]);

  // Nombre legible para las bardas agregadas desde la app: nunca el id crudo
  // (un uuid no le dice nada a nadie). Si falta la dirección, se usa la
  // colonia; si dos bardas nuevas caen en la misma calle —muy común, OSM
  // repite el mismo nombre en tramos largos— se numeran para distinguirlas,
  // en el orden en que se capturaron.
  const nombresBardasNuevas = useMemo(() => {
    const nuevas = todas
      .filter((b) => b.agregadaEnApp)
      .slice()
      .sort((a, b) => String(a.creado || '').localeCompare(String(b.creado || '')));

    const base = new Map();
    for (const b of nuevas) {
      const nombre =
        (b.direccion && b.direccion.trim()) ||
        (b.colonia ? `Barda en ${b.colonia}` : 'Barda sin dirección');
      base.set(b.id, nombre);
    }
    const cuenta = new Map();
    for (const nombre of base.values()) cuenta.set(nombre, (cuenta.get(nombre) || 0) + 1);

    const contador = new Map();
    const resultado = new Map();
    for (const b of nuevas) {
      const nombre = base.get(b.id);
      if (cuenta.get(nombre) > 1) {
        const n = (contador.get(nombre) || 0) + 1;
        contador.set(nombre, n);
        resultado.set(b.id, `${nombre} ${n}`);
      } else {
        resultado.set(b.id, nombre);
      }
    }
    return resultado;
  }, [todas]);

  function nombreBarda(b) {
    if (b.agregadaEnApp) return nombresBardasNuevas.get(b.id) || 'Barda sin dirección';
    return b.direccion || 'Barda ' + b.id;
  }

  // Bardas apartadas por OTRO equipo (las propias van aparte, más abajo).
  const reservasAjenas = useMemo(() => {
    const miEquipo = equipo.trim();
    const m = new Map();
    for (const r of reservas) {
      if ((r.equipo || '') === miEquipo) continue;
      m.set(String(r.barda_id), r);
    }
    return m;
  }, [reservas, equipo]);

  // Las que MI equipo apartó y todavía no ha registrado: esas son las que la
  // app va a ordenar cuando pida la ruta.
  const misApartadas = useMemo(() => {
    const miEquipo = equipo.trim();
    if (!miEquipo) return [];
    const mias = new Set(
      reservas.filter((r) => (r.equipo || '') === miEquipo).map((r) => String(r.barda_id))
    );
    return pendientes.filter((b) => mias.has(String(b.id)));
  }, [reservas, equipo, pendientes]);

  const apartadaPor = (bardaId) =>
    reservas.find((r) => String(r.barda_id) === String(bardaId))?.equipo || null;

  // Cuáles bardas marcó algún equipo como "se ve buena", para decidir por
  // dónde empezar. Independiente de si ya se le preguntó al dueño o no.
  const bardasBuenas = useMemo(
    () => new Set(calidad.filter((c) => c.buena).map((c) => String(c.barda_id))),
    [calidad]
  );
  const esBuena = (bardaId) => bardasBuenas.has(String(bardaId));

  async function marcarBuena(bardaId, buena) {
    setCalidad((c) => [
      ...c.filter((x) => String(x.barda_id) !== String(bardaId)),
      { barda_id: String(bardaId), buena, equipo: equipo.trim() || null }
    ]);
    await marcarCalidadBarda(bardaId, buena, equipo.trim() || null);
  }

  // Guarda la jornada en el teléfono a cada cambio, para poder retomarla si la
  // app se cierra. Mientras haya una sesión previa esperando respuesta no se
  // toca nada: si no, el arranque en fase 'config' la borraría.
  useEffect(() => {
    if (sesionPrevia) return;
    if (fase === 'recorrido' && ruta.length > 0) {
      guardarSesion({ equipo, fase, ruta, porCalles });
    } else if (equipo.trim()) {
      // Aunque no traiga ruta, se recuerda QUIÉN es: de ahí depende que la app
      // reconozca cuáles bardas apartó él y cuáles son de otro equipo.
      guardarSesion({ equipo, fase: 'config', ruta: [] });
    }
  }, [equipo, fase, ruta, porCalles, sesionPrevia]);

  // El GPS lo maneja este efecto y nadie más. Fuera de recorrido va en modo
  // ligero (sin notificación permanente) porque ver dónde estás parado y hacia
  // dónde ves ayuda aunque no traigas ruta; durante el recorrido pasa a modo
  // completo, que sigue registrando con la pantalla apagada.
  useEffect(() => {
    arrancarGPS({ segundoPlano: fase === 'recorrido' });
    return () => {
      if (detenerGPS.current) detenerGPS.current();
      detenerGPS.current = null;
    };
  }, [fase]);

  function arrancarGPS({ segundoPlano = true } = {}) {
    if (detenerGPS.current) detenerGPS.current();
    detenerGPS.current = iniciarGPS(
      'bardas',
      (p) => {
        setMiPos([p.lat, p.lng]);
        setMiPrecision(p.precision);
        setGpsError('');
      },
      (msg) => {
        setGpsError(msg);
        setCalculando(false);
      },
      { segundoPlano }
    );
  }

  // Retoma el recorrido tal cual iba: MISMO orden, sin recalcular (recalcular
  // le cambiaría el camino a media jornada). Solo se quitan las bardas que
  // alguien haya registrado mientras la app estuvo cerrada. Ya no hay que
  // volver a apartarlas: siguen apartadas en la nube, que es justo el punto.
  function retomarRecorrido() {
    const guardada = sesionPrevia;
    setSesionPrevia(null);
    const vivas = new Set(pendientes.map((b) => String(b.id)));
    setRuta(guardada.ruta.filter((b) => vivas.has(String(b.id))));
    setPorCalles(Boolean(guardada.porCalles));
    yaCalculada.current = true;
    setFase('recorrido'); // el efecto del GPS lo pasa solo a modo completo
    setError('');
    setGpsError('');
  }

  // Solo olvida el orden guardado. Las bardas SIGUEN apartadas: el equipo las
  // eligió a propósito y soltarlas es otra decisión, con su propio botón.
  function descartarSesionPrevia() {
    borrarSesion();
    setSesionPrevia(null);
  }

  function terminarRecorrido() {
    borrarSesion();
    setFase('config'); // el efecto del GPS regresa solo a modo ligero
    setRuta([]);
  }

  // Soltar la barda que se está viendo, de un toque. Se puede hacer también
  // borrando el nombre del equipo y guardando, pero eso obliga a pelearse con
  // el teclado en plena calle.
  // Apartar / quitar apartado: acción de un toque junto a "Cómo llegar", sin
  // pasar por el formulario de abajo (que ya solo registra el resultado de
  // la visita). Deshabilitado si no hay equipo escrito: no hay a nombre de
  // quién apartarla.
  async function alternarApartado() {
    if (!registrando) return;
    const miEquipo = equipo.trim();
    if (!miEquipo) return;
    const id = String(registrando.id);
    const esMia = registrando.apartadaPor === miEquipo;
    setGuardando(true);
    const ok = esMia ? ((await liberarReservasBardas([id])), true) : await apartarBarda(id, miEquipo);
    await refrescarReservas();
    setGuardando(false);
    if (!ok) {
      setError(SIN_GUARDAR);
      return;
    }
    const nuevoApartador = esMia ? null : miEquipo;
    setRegistrando((r) => (r ? { ...r, apartadaPor: nuevoApartador } : r));
    setForm((f) => ({ ...f, equipo: nuevoApartador || '' }));
    if (esMia) setRuta((r) => r.filter((b) => String(b.id) !== id));
    setError('');
  }

  // Suelta de golpe todo lo que trae apartado este equipo.
  async function soltarTodas() {
    const ids = misApartadas.map((b) => b.id);
    if (ids.length === 0) return;
    if (!window.confirm(`¿Soltar las ${ids.length} bardas que traes apartadas? Quedarán libres para cualquier equipo.`)) return;
    await liberarReservasBardas(ids);
    await refrescarReservas();
    setRuta([]);
    borrarSesion();
    setFase('config');
  }

  // Botón "atrás" de Android: en vez de cerrar la app, cierra lo que esté
  // abierto. Primero el formulario, luego el recorrido; ya en el inicio, sí
  // deja salir.
  useEffect(() => {
    return registrarAtras(() => {
      if (agregando) {
        cerrarAgregar();
        return true;
      }
      if (registrando) {
        setRegistrando(null);
        return true;
      }
      if (fase === 'recorrido') {
        terminarRecorrido();
        return true;
      }
      return false;
    });
    // `ruta` va en la lista porque terminarRecorrido la usa para soltar las
    // reservas: sin esto se quedaría con una copia vieja.
  }, [agregando, registrando, fase, ruta]);

  // --- agregar una barda que no está en el catálogo -------------------------
  // Si el equipo pega un link de Maps, esa ubicación manda sobre la del GPS
  // (que puede seguir resolviéndose de fondo y llegar después): esta bandera
  // evita que el GPS, al llegar tarde, le gane al link ya elegido a propósito.
  const posDeLinkRef = useRef(false);

  // Libera los blob: URL de las fotos elegidas y aún no subidas, para no
  // dejar memoria colgada al cerrar o cambiar de formulario.
  function liberarPreviews(fotos) {
    for (const f of fotos) if (f.tipo === 'nueva') URL.revokeObjectURL(f.previewUrl);
  }

  // Comparten esta función los dos <input type="file"> (Cámara y Galería):
  // agregan lo elegido a lo que ya traía el formulario, no lo reemplazan.
  function agregarFotosElegidas(archivos) {
    const elegidos = Array.from(archivos || []);
    if (!elegidos.length) return;
    const nuevas = elegidos.map((archivo) => ({
      tipo: 'nueva',
      archivo,
      previewUrl: URL.createObjectURL(archivo)
    }));
    setFormNueva((f) => ({ ...f, fotos: [...f.fotos, ...nuevas] }));
  }

  function abrirAgregar() {
    setError('');
    setAgregando(true);
    liberarPreviews(formNueva.fotos);
    setFormNueva({ direccion: '', colonia: '', distrito: '', fotos: [] });
    setPosNueva(null);
    setGpsNuevaError('');
    setLinkNueva('');
    setLinkNuevaError('');
    setComoSeDedujo('');
    posDeLinkRef.current = false;
    ubicacionResuelta.current = null;
    obtenerPosicionActual()
      .then((p) => {
        if (posDeLinkRef.current) return;
        setPosNueva([p.lat, p.lng]);
      })
      .catch((e) => {
        if (posDeLinkRef.current) return;
        setGpsNuevaError(e.message);
      });
  }

  function cerrarAgregar() {
    liberarPreviews(formNueva.fotos);
    setAgregando(false);
    setEditandoId(null);
  }

  // Corregir una barda que ya se había agregado desde la app: se abre el mismo
  // formulario, pero con sus datos puestos y sin volver a preguntar la
  // ubicación (la que trae es la buena, salvo que la cambien a propósito).
  function abrirEditar(b) {
    setError('');
    setRegistrando(null);
    setEditandoId(b.id);
    setAgregando(true);
    const fotosPrevias = Array.isArray(b.fotos) && b.fotos.length ? b.fotos : b.foto ? [b.foto] : [];
    setFormNueva({
      direccion: b.direccion || '',
      colonia: b.colonia || '',
      distrito: b.distrito || '',
      fotos: fotosPrevias.map((url) => ({ tipo: 'existente', url }))
    });
    setPosNueva(b.lat != null ? [b.lat, b.lng] : null);
    setGpsNuevaError('');
    setLinkNueva('');
    setLinkNuevaError('');
    setComoSeDedujo('');
    posDeLinkRef.current = true; // que el GPS no le gane a la ubicación guardada
    ubicacionResuelta.current = b.lat != null ? [b.lat, b.lng].join(',') : null;
  }

  async function borrarBarda(b) {
    if (!window.confirm(`¿Seguro que quieres eliminar la barda "${nombreBarda(b)}"?`)) return;
    if (!window.confirm('¿De verdad seguro? Va a desaparecer de la lista de todos los equipos.')) return;
    setGuardando(true);
    const ok = await borrarBardaNueva(b.id);
    setGuardando(false);
    if (!ok) {
      setError(SIN_GUARDAR);
      return;
    }
    setTodas((t) => t.filter((x) => String(x.id) !== String(b.id)));
    setRuta((r) => r.filter((x) => String(x.id) !== String(b.id)));
    await liberarReservasBardas([String(b.id)]);
    await refrescarReservas();
    setRegistrando(null);
    setError('');
  }

  // Con la ubicación ya se puede saber casi todo: la colonia sale del catálogo
  // del INEGI que trae la app, el distrito se deduce de las bardas ya
  // capturadas y la calle la da OpenStreetMap. Solo se rellena lo que esté
  // vacío: si el equipo ya escribió algo, manda lo que escribió.
  const ubicacionResuelta = useRef(null);
  useEffect(() => {
    // Al corregir una barda no se autollena: sus datos ya están y sería
    // pisarlos con una suposición.
    if (!agregando || !posNueva || editandoId) return;
    const clave = posNueva.join(',');
    if (ubicacionResuelta.current === clave) return;
    ubicacionResuelta.current = clave;

    let cancelado = false;
    setAutollenando(true);
    setComoSeDedujo('');
    ubicacionAproximada(posNueva[0], posNueva[1], todas)
      .then((u) => {
        if (cancelado) return;
        setFormNueva((f) => ({
          ...f,
          direccion: f.direccion || u.calle,
          colonia: f.colonia || u.colonia,
          distrito: f.distrito || u.distrito
        }));
        const partes = [];
        if (u.colonia) partes.push('colonia');
        if (u.calle) partes.push('calle');
        if (u.distrito) partes.push(`distrito (según ${u.distritoSegun})`);
        setComoSeDedujo(partes.length ? 'Se llenó sola la ' + partes.join(', ') + '.' : '');
      })
      .finally(() => {
        if (!cancelado) setAutollenando(false);
      });

    return () => {
      cancelado = true;
    };
  }, [agregando, posNueva, todas, editandoId]);

  async function usarLink() {
    if (!linkNueva.trim()) return;
    setResolviendoLink(true);
    setLinkNuevaError('');
    try {
      const coords = await coordsDeLinkMaps(linkNueva);
      posDeLinkRef.current = true;
      // Si el GPS ganó la carrera antes de pegar el link, colonia/calle ya
      // quedaron llenas con la ubicación de quien está capturando — y el
      // autollenado de abajo solo escribe en campos VACÍOS, así que sin este
      // borrón se quedarían con la ubicación equivocada aunque el pin (que
      // sí se corrige) ya apunte bien al link.
      setFormNueva((f) => ({ ...f, direccion: '', colonia: '', distrito: '' }));
      setPosNueva(coords);
      setGpsNuevaError('');
    } catch (e) {
      setLinkNuevaError(e.message);
    }
    setResolviendoLink(false);
  }

  async function guardarNueva() {
    if (!posNueva) return;
    setGuardandoNueva(true);
    const id = editandoId || idNuevo();

    // Las que ya estaban subidas (al corregir) se conservan tal cual; las
    // elegidas en este formulario se comprimen y suben, cada una con su
    // propio nombre de archivo (antes siempre era "<id>.jpg", bueno solo
    // para una foto por barda).
    const existentes = formNueva.fotos.filter((f) => f.tipo === 'existente').map((f) => f.url);
    const nuevas = formNueva.fotos.filter((f) => f.tipo === 'nueva');
    const subidas = [];
    for (let i = 0; i < nuevas.length; i++) {
      try {
        const comprimida = await comprimirImagen(nuevas[i].archivo);
        const url = await subirFotoBardaNueva(`${id}-${Date.now()}-${i}`, comprimida);
        if (url) subidas.push(url);
      } catch {
        /* si falla una foto, se guardan las demás (la ubicación es lo importante) */
      }
    }
    const fotos = [...existentes, ...subidas];

    const datos = {
      direccion: formNueva.direccion.trim() || null,
      colonia: formNueva.colonia.trim() || null,
      distrito: formNueva.distrito.trim() || null,
      lat: posNueva[0],
      lng: posNueva[1],
      fotos,
      foto: fotos[0] || null // respaldo para código/reportes viejos que solo leen "foto"
    };

    const ok = editandoId
      ? await actualizarBardaNueva(id, datos)
      : await guardarBardaNueva({ ...datos, id, equipo: equipo.trim() || null });
    setGuardandoNueva(false);
    if (!ok) {
      setError(
        editandoId
          ? SIN_GUARDAR
          : SIN_GUARDAR
      );
      return;
    }

    setTodas((t) =>
      editandoId
        ? t.map((b) => (String(b.id) === String(id) ? { ...b, ...datos } : b))
        : [...t, aBardaCatalogo({ ...datos, id })]
    );
    setAgregando(false);
    setEditandoId(null);
    // Si el intento anterior había fallado, el aviso viejo tiene que irse:
    // si no, queda diciendo "no se pudo guardar" sobre una barda ya guardada.
    setError('');
  }

  // --- armar la ruta con lo que el equipo ya apartó -------------------------
  async function iniciarRecorrido() {
    setError('');
    setGpsError('');
    // Se relee por si alguien soltó o tomó algo desde otro teléfono.
    await refrescarReservas(true);
    yaCalculada.current = false;
    setCalculando(true);
    setFase('recorrido'); // el efecto del GPS lo pasa solo a modo completo
  }

  // Ordena las bardas que el equipo YA apartó. No elige ni descarta ninguna:
  // eso lo decidió el equipo al apartarlas.
  async function calcularRuta(desde, seleccionadas) {
    setCalculando(true);
    const r = await rutaDeBardasPorCalles(desde, seleccionadas);
    setRuta(r.ruta);
    setPorCalles(r.porCalles);
    setCalculando(false);
  }

  // Con la primera ubicación se arma la ruta (una sola vez: si se recalculara
  // a cada paso del GPS, el orden cambiaría mientras el equipo camina).
  useEffect(() => {
    if (fase !== 'recorrido' || !miPos || yaCalculada.current || misApartadas.length === 0) return;
    yaCalculada.current = true;
    calcularRuta(miPos, misApartadas);
  }, [fase, miPos, misApartadas]);

  // Rehace el orden desde donde está parado ahora, con lo que le quede.
  async function recalcular() {
    if (!miPos) return;
    await refrescarReservas();
    await calcularRuta(miPos, misApartadas);
  }

  // --- mapa ----------------------------------------------------------------
  // OJO con la lista de dependencias de aquí abajo: este efecto tira y vuelve
  // a crear los ~350 pines, que son la mayor parte de los elementos de la
  // pantalla. Tenía `miPos` entre sus dependencias, así que se rehacía con
  // CADA lectura del GPS — o sea, cada pocos segundos mientras el brigadista
  // camina, que es justo cuando necesita mover el mapa. De ahí que se sintiera
  // trabado en el teléfono. Solo debe rehacerse cuando cambian los DATOS.
  useEffect(() => {
    if (!map) return;
    if (capaBardas.current) capaBardas.current.remove();
    const g = L.layerGroup().addTo(map);
    const porId = new Map(permisosVigentes.map((p) => [String(p.barda_id), p]));
    const enRuta = new Map(ruta.map((b, i) => [String(b.id), i + 1]));
    const esMia = new Set(misApartadas.map((b) => String(b.id)));

    // Bardas que caen en la MISMA coordenada exacta (casi siempre porque un
    // link corto de Maps resolvió al centro de la cámara en vez del marcador
    // preciso, y ese centro coincidió con otra barda cercana): sin esto, la
    // que se dibuja después tapa por completo a la de abajo — no se ve como
    // "dos pines pegados", se ve como si solo hubiera uno, y ese resulta ser
    // el equivocado. Se agrupan sobre TODAS las bardas (no solo las que se
    // van a dibujar), para que el grupo no cambie según los filtros activos.
    const gruposPorCoordenada = new Map();
    for (const b of todas) {
      if (b.lat == null) continue;
      const clave = b.lat.toFixed(5) + ',' + b.lng.toFixed(5);
      if (!gruposPorCoordenada.has(clave)) gruposPorCoordenada.set(clave, []);
      gruposPorCoordenada.get(clave).push(b);
    }
    // Separa en círculo (unos metros) SOLO para dibujar: su ubicación real
    // (ruta, "Cómo llegar", el corte de Excel) no se toca. El orden dentro
    // del grupo sale siempre igual (mismo arreglo `todas`), así que el
    // desplazamiento de cada barda es siempre el mismo, no al azar.
    function posicionParaDibujar(b) {
      const clave = b.lat.toFixed(5) + ',' + b.lng.toFixed(5);
      const grupo = gruposPorCoordenada.get(clave);
      if (grupo.length <= 1) return [b.lat, b.lng];
      const i = grupo.findIndex((x) => String(x.id) === String(b.id));
      const angulo = (2 * Math.PI * i) / grupo.length;
      const radioMetros = 6;
      const dLat = (radioMetros * Math.cos(angulo)) / 111320;
      const dLng = (radioMetros * Math.sin(angulo)) / (111320 * Math.cos((b.lat * Math.PI) / 180));
      return [b.lat + dLat, b.lng + dLng];
    }

    for (const b of todas) {
      if (b.lat == null) continue;
      const visita = porId.get(String(b.id));
      const orden = enRuta.get(String(b.id));
      const apartada = reservasAjenas.get(String(b.id));
      const info = visita ? infoEstado(visita) : null;
      if (!filtrosMapa.has(info ? info.id : 'pendiente')) continue;
      if (soloBuenas && !esBuena(b.id)) continue;
      const miaApartada = !visita && !orden && esMia.has(String(b.id));
      let color = '#9aa5b1';
      let texto = '';
      let colorTexto = null;
      if (info) {
        color = info.color;
        texto = info.pin;
        colorTexto = info.colorTexto || null;
      } else if (orden) {
        color = '#1d6fd1';
        texto = String(orden);
      } else if (miaApartada) {
        // Apartada por mí pero todavía sin orden de ruta.
        color = '#1d6fd1';
        texto = '📌';
      } else if (apartada) {
        color = '#e8a33d';
        texto = '🔒';
      }
      const buena = esBuena(b.id);
      pinBarda(posicionParaDibujar(b), texto, color, colorTexto, buena)
        .bindTooltip(
          `<strong>${nombreBarda(b)}</strong><br>${b.colonia || ''}` +
            (buena ? '<br>⭐ Se ve buena' : '') +
            (info
              ? `<br>${info.etiqueta}${visita.equipo ? ` · ${visita.equipo}` : ''}`
              : miaApartada
              ? '<br>📌 La tienes apartada'
              : apartada
              ? `<br>🔒 Apartada por ${apartada.equipo || 'otro equipo'}`
              : '')
        )
        .on('click', () => abrirRegistro(b))
        .addTo(g);
    }

    // Trazo del recorrido por calles reales. (La línea punteada de respaldo va
    // en su propia capa, más abajo: esa sí depende de dónde estás parado y no
    // puede arrastrar a los pines a redibujarse con ella.)
    for (const b of ruta) {
      if (b.trazo && b.trazo.length > 1) {
        L.polyline(b.trazo, { color: '#1d6fd1', weight: 4, opacity: 0.75 }).addTo(g);
      }
    }
    capaBardas.current = g;
  }, [map, todas, permisosVigentes, reservasAjenas, misApartadas, ruta, porCalles, bardasBuenas, filtrosMapa, soloBuenas]);

  // Línea punteada de tu posición a las bardas, solo cuando no se pudieron
  // bajar las calles. Capa aparte y ligera (una polilínea), para que seguir el
  // GPS no cueste rehacer los cientos de pines de arriba.
  useEffect(() => {
    if (!map) return;
    if (capaLineaDirecta.current) {
      capaLineaDirecta.current.remove();
      capaLineaDirecta.current = null;
    }
    if (porCalles || !miPos || ruta.length === 0) return;
    capaLineaDirecta.current = L.polyline([miPos, ...ruta.map((b) => [b.lat, b.lng])], {
      color: '#1d6fd1', weight: 3, opacity: 0.5, dashArray: '6 6', interactive: false
    }).addTo(map);
  }, [map, miPos, ruta, porCalles]);

  // Al plegar o desplegar el panel, el mapa cambia de tamaño: hay que avisarle
  // a Leaflet o se queda con el tamaño viejo y los pines salen corridos. El
  // panel ahora tarda ~220ms en deslizarse (antes era un cambio de golpe),
  // así que se espera a que termine esa animación antes de medir.
  useEffect(() => {
    if (!map) return;
    const tid = setTimeout(() => map.invalidateSize({ animate: false }), 260);
    return () => clearTimeout(tid);
  }, [map, panelPlegado]);

  // Límites de los distritos locales (trazo oficial del INE).
  useCapaDistritos(map, verDistritos);

  // Ver de qué colonia se trata: mantener presionado un punto del mapa (en
  // computadora, click derecho — `contextmenu` dispara con los dos gestos sin
  // código propio de temporizador táctil) busca la colonia que lo contiene.
  useEffect(() => {
    if (!map) return;
    const alPresionar = async (e) => {
      setAvisoColonia('');
      const [c, s] = await Promise.all([
        coloniaEnPunto(e.latlng.lat, e.latlng.lng),
        // La sección electoral del punto, de paso (si su catálogo no carga, no
        // pasa nada: solo no se dice).
        seccionEnPunto(e.latlng.lat, e.latlng.lng).catch(() => null)
      ]);
      if (c) {
        setResultadosColonia(null);
        setColoniaVista({ nombre: c.n, rings: c.rings, censo: c, seccion: s && s.s });
      } else if (s) {
        // Fuera de toda colonia (un baldío, una tenencia sin delimitar): al
        // menos se ve la sección.
        setResultadosColonia(null);
        setColoniaVista({ nombre: s.n, rings: s.rings, censo: s });
      } else {
        setAvisoColonia('Ahí no hay ninguna colonia del catálogo.');
      }
    };
    map.on('contextmenu', alPresionar);
    return () => map.off('contextmenu', alPresionar);
  }, [map]);

  // Dibuja el polígono y el nombre de la colonia que se está viendo.
  useEffect(() => {
    if (!map) return;
    if (capaColoniaVista.current) {
      capaColoniaVista.current.remove();
      capaColoniaVista.current = null;
    }
    if (!coloniaVista) return;
    const g = L.layerGroup().addTo(map);
    coloniaVista.rings.forEach((r) =>
      L.polygon(r, {
        color: '#1d3557',
        weight: 3,
        fillColor: '#457b9d',
        fillOpacity: 0.1,
        interactive: false
      }).addTo(g)
    );
    const mayor = coloniaVista.rings.reduce((a, b) => (b.length > a.length ? b : a), coloniaVista.rings[0]);
    const centro = L.polygon(mayor).getBounds().getCenter();
    L.marker(centro, {
      interactive: false,
      icon: L.divIcon({
        className: 'etiqueta-colonia',
        html: `<div>${coloniaVista.nombre}</div>`,
        iconSize: [160, 24],
        iconAnchor: [80, 12]
      })
    }).addTo(g);
    capaColoniaVista.current = g;
    map.fitBounds(L.polygon(coloniaVista.rings).getBounds(), { maxZoom: 17, padding: [30, 30] });
  }, [map, coloniaVista]);

  // Buscador de colonias: como el de más abajo (bardas), pero para ver el
  // polígono en el mapa en vez de para registrar una visita.
  useEffect(() => {
    if (textoColonia.trim().length < 2) {
      setResultadosColonia(null);
      return;
    }
    let vivo = true;
    const tid = setTimeout(async () => {
      const r = await buscarColonias(textoColonia);
      if (vivo) setResultadosColonia(r);
    }, 250);
    return () => {
      vivo = false;
      clearTimeout(tid);
    };
  }, [textoColonia]);

  async function elegirResultadoColonia(r) {
    const rings = await ringsPorClave(r.k);
    if (!rings) {
      setAvisoColonia('Esa colonia no trae límites dibujados en el catálogo.');
      return;
    }
    setResultadosColonia(null);
    setTextoColonia('');
    setColoniaVista({ nombre: r.n, rings, censo: r });
  }

  // Dónde estás y hacia dónde ves o caminas: el mismo marcador de todos los
  // mapas (src/components/useMiUbicacion.js), con la posición del GPS de esta
  // vista — que no se duplica: Bardas ya trae el suyo, en modo ligero o de
  // recorrido según la fase.
  useMiUbicacion(map, { posicion: miPos, precision: miPrecision });

  // Al abrir, en cuanto llega la primera ubicación el mapa se va ahí. Antes
  // arrancaba mostrando todo Morelia y había que buscarse a uno mismo entre
  // cientos de pines. Solo la primera vez: después el brigadista manda, que
  // para eso mueve el mapa.
  const yaCentrado = useRef(false);
  useEffect(() => {
    if (!map || !miPos || yaCentrado.current) return;
    yaCentrado.current = true;
    // Si ya hay ruta, el encuadre de abajo sabe más (mete todas las bardas).
    if (ruta.length > 0) return;
    map.invalidateSize({ animate: false });
    map.setView(miPos, 16, { animate: false });
  }, [map, miPos, ruta.length]);

  // Encuadra al armarse la ruta (una vez por ruta nueva).
  const encuadrado = useRef(0);
  useEffect(() => {
    if (!map || ruta.length === 0 || !miPos || encuadrado.current === ruta.length) return;
    map.invalidateSize({ animate: false });
    map.fitBounds(L.latLngBounds([miPos, ...ruta.map((b) => [b.lat, b.lng])]), {
      padding: [40, 40], animate: false
    });
    encuadrado.current = ruta.length;
  }, [map, ruta, miPos]);

  // Al tocar una barda (en el mapa o en la lista) la ficha queda a la vista
  // sola: se despliega el panel si estaba plegado y se baja hasta ella. Antes
  // había que abrir el panel y buscarla a mano cada vez.
  const fichaRef = useRef(null);
  useEffect(() => {
    if (!registrando) return;
    setPanelPlegado(false);
    // Un respiro para que el panel termine de desplegarse antes de medir
    // dónde quedó la ficha.
    const tid = setTimeout(() => {
      fichaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => clearTimeout(tid);
  }, [registrando]);

  // Mismo truco para el formulario de agregar/corregir barda: el botón que lo
  // abre ahora vive arriba, lejos de donde aparece el formulario.
  const formNuevaRef = useRef(null);
  useEffect(() => {
    if (!agregando) return;
    setPanelPlegado(false);
    const tid = setTimeout(() => {
      formNuevaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => clearTimeout(tid);
  }, [agregando]);

  // --- registrar el resultado de la visita ----------------------------------
  function abrirRegistro(b) {
    const previo = permisosVigentes.find((p) => String(p.barda_id) === String(b.id));
    const apartador = apartadaPor(b.id);
    setRegistrando({ ...b, previo: previo || null, apartadaPor: apartador });
    setForm(
      previo
        ? {
            estado: estadoDeRegistro(previo),
            nombre: previo.nombre || '',
            telefono: previo.telefono || '',
            aCambio: previo.a_cambio || '',
            notas: previo.notas || '',
            // Se respeta el equipo que ya traía: si lo hizo otro, no hay por
            // qué reescribirlo con el de quien está mirando la barda ahora.
            equipo: previo.equipo || equipo
          }
        : {
            estado: null, nombre: '', telefono: '', aCambio: '', notas: '',
            // Si ya la apartó alguien se muestra ese nombre (borrarlo la
            // suelta); si está libre, se propone el equipo de quien la abre,
            // para que apartarla sea un solo toque.
            equipo: apartador || equipo
          }
    );
  }

  // Un solo botón para las dos cosas que se pueden hacer con una barda, según
  // lo que traiga lleno el formulario:
  //   · con un resultado marcado -> se registra la visita (y se suelta, porque
  //     ya se atendió: nadie más tiene por qué esperarla).
  //   · sin resultado pero con nombre de equipo -> queda APARTADA para ese
  //     equipo, sin vencimiento.
  //   · sin resultado y sin nombre -> se suelta y vuelve a estar libre.
  async function guardar() {
    const nombreEquipo = form.equipo.trim();
    if (!registrando || !form.estado || !nombreEquipo) return;
    const id = String(registrando.id);
    setGuardando(true);

    const fila = {
      barda_id: id,
      estado: form.estado,
      nombre: form.nombre.trim() || null,
      telefono: form.telefono.trim() || null,
      a_cambio: form.aCambio.trim() || null,
      notas: form.notas.trim() || null,
      equipo: nombreEquipo || null,
      lat: miPos ? miPos[0] : null,
      lng: miPos ? miPos[1] : null
    };
    const ok = await guardarPermisoBarda(fila);
    setGuardando(false);
    if (!ok) {
      setError(SIN_GUARDAR);
      return;
    }
    const ahora = new Date().toISOString();
    const anterior = permisos.find((x) => String(x.barda_id) === id);
    // primer_registro no se mueve al corregir (en la base lo garantiza un
    // trigger); aquí se conserva también en memoria, si no el corte
    // exportado en esta misma sesión saldría con la fecha de la corrección.
    const guardada = {
      ...fila,
      anulado: false,
      actualizado: ahora,
      primer_registro: anterior?.primer_registro ?? ahora
    };
    setPermisos((p) => [...p.filter((x) => String(x.barda_id) !== id), guardada]);
    // Sale de la ruta de hoy; el resto conserva su orden (no se recalcula sola
    // para no cambiarle el camino al equipo a media jornada).
    setRuta((r) => r.filter((b) => String(b.id) !== id));
    await liberarReservasBardas([id]);
    await refrescarReservas();
    setRegistrando(null);
    setError('');
  }

  async function deshacer(bardaId) {
    if (!window.confirm('¿Quitar este registro? La barda volverá a la lista de pendientes.')) return;
    setGuardando(true);
    const ok = await anularPermisoBarda(String(bardaId));
    setGuardando(false);
    if (!ok) {
      setError(SIN_GUARDAR);
      return;
    }
    setPermisos((p) =>
      p.map((x) => (String(x.barda_id) === String(bardaId) ? { ...x, anulado: true } : x))
    );
    setRegistrando(null);
    setError('');
  }

  // --- corte para la oficina -------------------------------------------------
  async function exportarCorte() {
    setExportando(true);
    setError('');
    try {
      await descargarCorteBardas(todas, permisos, filtroCorte, calidad);
    } catch (e) {
      setError('No se pudo armar el Excel del corte. (' + e.message + ')');
    }
    setExportando(false);
  }

  // --- respaldo descargable (src/lib/respaldo.js) ---------------------------
  async function respaldarDatos() {
    setRespaldando('datos');
    setAvisoRespaldo('');
    try {
      const { nombre, resumen, errores } = await descargarRespaldoDatos();
      const filas = Object.values(resumen).reduce((a, n) => a + n, 0);
      const fallas = Object.keys(errores);
      setAvisoRespaldo(
        `✅ Se bajó "${nombre}" con ${filas.toLocaleString('es-MX')} registros.` +
          (fallas.length ? ` ⚠ No se pudo leer: ${fallas.join(', ')}.` : '')
      );
    } catch (e) {
      setAvisoRespaldo('⚠ No se pudo armar el respaldo (' + e.message + '). Revisa tu señal e intenta de nuevo.');
    }
    setRespaldando(null);
  }

  async function respaldarFotos() {
    setRespaldando('fotos');
    setAvisoRespaldo('Buscando las fotos de la nube…');
    try {
      const { nombre, total, fallidas } = await descargarRespaldoFotos((hechas, de) =>
        setAvisoRespaldo(`Bajando fotos: ${hechas} de ${de}…`)
      );
      setAvisoRespaldo(
        `✅ Se bajó "${nombre}" con ${total - fallidas.length} de ${total} fotos.` +
          (fallidas.length ? ` ⚠ ${fallidas.length} no se pudieron bajar; vuelve a intentarlo.` : '')
      );
    } catch (e) {
      setAvisoRespaldo('⚠ No se pudieron bajar las fotos (' + e.message + '). Revisa tu señal e intenta de nuevo.');
    }
    setRespaldando(null);
  }

  function comoLlegar(b) {
    const destino = b.lat != null
      ? `${b.lat},${b.lng}`
      : encodeURIComponent(`${b.direccion || ''} ${b.colonia || ''} Morelia Michoacán`);
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${destino}`, '_blank');
  }

  // --- buscador para marcar una barda hecha sin la app ---------------------
  const resultados = useMemo(() => {
    const q = normalizar(busqueda).trim();
    if (q.length < 2) return [];
    return todas
      .filter((b) => normalizar(b.direccion + ' ' + b.colonia + ' ' + b.id).includes(q))
      .slice(0, 12);
  }, [busqueda, todas]);

  const estadoDe = (b) => permisosVigentes.find((p) => String(p.barda_id) === String(b.id));

  // --- render ---------------------------------------------------------------
  return (
    <div className="contenido">
      <div className="mapa" ref={mapaRef} />
      <div ref={panelRef} className={'panel' + (panelPlegado ? ' plegado' : '')}>
        <AsaPanel plegado={panelPlegado} onCambiar={setPanelPlegado} panelRef={panelRef} />
        <h2>Bardas por pedir permiso</h2>

        {cargando && <p>Cargando bardas…</p>}
        {error && <div className="error">{error}</div>}
        {copiaVieja && (
          <div className="aviso">
            📵 Sin señal: ves lo que este teléfono supo {haceCuanto(copiaVieja)}. Lo que otros equipos hayan
            hecho después aparece al volver la señal.
          </div>
        )}
        {cola.pendientes > 0 && (
          <div className="aviso">
            ⏳ {cola.pendientes === 1 ? '1 cambio guardado' : `${cola.pendientes} cambios guardados`} en este
            teléfono, esperando señal para subir. Se suben solos; no cierres sesión ni borres datos del navegador.
            {cola.rechazados > 0 && ` (${cola.rechazados} no los aceptó la nube: avisa a quien lleva la app.)`}
          </div>
        )}
        {cola.avisos.map((a, i) => (
          <div key={i} className="error">
            {a}{' '}
            <button type="button" className="boton suave mini" onClick={olvidarAvisos}>
              Enterado
            </button>
          </div>
        ))}
        {gpsError && <div className="error">{gpsError}</div>}

        {!cargando && (
          <p style={{ fontSize: '0.9rem' }}>
            <strong>{pendientes.length}</strong> pendientes
            {ESTADOS.map((e) =>
              porEstado.get(e.id) ? (
                <span key={e.id}>
                  {' · '}
                  <strong>{porEstado.get(e.id)}</strong> {e.corto.toLowerCase()}
                </span>
              ) : null
            )}
            {reservasAjenas.size > 0 && (
              <>
                {' · '}
                <strong>{reservasAjenas.size}</strong> 🔒 apartadas por otro equipo
              </>
            )}
          </p>
        )}

        {!cargando && (
          <div className="fila">
            <button
              className={verDistritos ? 'boton primario mini' : 'boton suave mini'}
              onClick={() => setVerDistritos((v) => !v)}
            >
              {verDistritos ? '🗺️ Ocultar distritos' : '🗺️ Ver distritos'}
            </button>
            <button
              className={buscandoColonia ? 'boton primario mini' : 'boton suave mini'}
              onClick={() => {
                setBuscandoColonia((v) => !v);
                setResultadosColonia(null);
                setTextoColonia('');
                setAvisoColonia('');
              }}
            >
              🔎 Buscar colonia
            </button>
            <button
              className={mostrarFiltros ? 'boton primario mini' : 'boton suave mini'}
              onClick={() => setMostrarFiltros((v) => !v)}
            >
              🔍 Filtros{filtrosMapa.size < ESTADOS.length + 1 || soloBuenas ? ' •' : ''}
            </button>
            {!agregando && (
              <button className="boton suave mini" onClick={abrirAgregar}>
                ➕ Agregar barda
              </button>
            )}
          </div>
        )}

        {/* ---------- QUÉ BARDAS SE VEN EN EL MAPA ---------- */}
        {!cargando && mostrarFiltros && (
          <div className="tarjeta-equipo" style={{ borderLeftColor: '#457b9d' }}>
            <p className="nota" style={{ marginTop: 0 }}>Qué bardas mostrar en el mapa:</p>
            <label className="fila" style={{ alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={filtrosMapa.has('pendiente')}
                onChange={() => alternarFiltroMapa('pendiente')}
              />
              ⚪ Sin visitar
            </label>
            {ESTADOS.map((e) => (
              <label key={e.id} className="fila" style={{ alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={filtrosMapa.has(e.id)}
                  onChange={() => alternarFiltroMapa(e.id)}
                />
                {e.etiqueta}
              </label>
            ))}
            <label
              className="fila"
              style={{ alignItems: 'center', gap: 6, marginTop: 6, borderTop: '1px solid #e3e8ee', paddingTop: 6 }}
            >
              <input
                type="checkbox"
                checked={soloBuenas}
                onChange={(e) => setSoloBuenas(e.target.checked)}
              />
              ⭐ Solo las marcadas como buenas
            </label>
          </div>
        )}

        {/* ---------- BUSCAR / VER UNA COLONIA EN EL MAPA ---------- */}
        {!cargando && buscandoColonia && (
          <div className="tarjeta-equipo" style={{ borderLeftColor: '#457b9d' }}>
            <p className="nota" style={{ marginTop: 0 }}>
              También puedes mantener presionado un punto del mapa para ver de
              qué colonia se trata.
            </p>
            <input
              type="text"
              autoComplete="off"
              placeholder="Nombre de la colonia o número de sección…"
              value={textoColonia}
              onChange={(e) => setTextoColonia(e.target.value)}
            />
            {resultadosColonia && resultadosColonia.length === 0 && (
              <p className="nota">Sin resultados.</p>
            )}
            {resultadosColonia && resultadosColonia.length > 0 && (
              <div>
                {resultadosColonia.map((r) => (
                  <div
                    key={r.k}
                    className="resultado"
                    onClick={() => elegirResultadoColonia(r)}
                  >
                    <strong>{r.n}</strong> · {r.t}
                    {r.tambien && <div className="alias-colonia">{r.tambien}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!cargando && avisoColonia && <div className="aviso">⚠ {avisoColonia}</div>}

        {!cargando && coloniaVista && (
          <div className="aviso" style={{ background: '#eef4fc', borderColor: '#c3d8f0' }}>
            🗺️ Viendo <strong>{coloniaVista.nombre}</strong>
            {coloniaVista.seccion && <> · sección <strong>{coloniaVista.seccion}</strong></>}
            <button
              className="boton suave mini"
              style={{ marginLeft: 8 }}
              onClick={() => setColoniaVista(null)}
            >
              ✕ Quitar
            </button>
          </div>
        )}
        {!cargando && coloniaVista && <DatosCenso c={coloniaVista.censo} />}

        {/* ---------- RETOMAR UN RECORRIDO QUE SE QUEDÓ A MEDIAS ---------- */}
        {!cargando && sesionPrevia && (
          <div className="tarjeta-equipo" style={{ borderLeftColor: '#e8a33d' }}>
            <strong>Traías un recorrido sin terminar</strong>
            <div className="datos">
              {sesionPrevia.equipo ? sesionPrevia.equipo + ' · ' : ''}
              {sesionPrevia.ruta.length} bardas
            </div>
            <div className="fila" style={{ marginTop: 8 }}>
              <button className="boton primario" onClick={retomarRecorrido}>
                ▶ Retomar recorrido
              </button>
              <button className="boton suave" onClick={descartarSesionPrevia}>
                Armar el orden de nuevo
              </button>
            </div>
          </div>
        )}

        {!cargando && !sesionPrevia && fase === 'config' && (
          <>
            <label className="etiqueta">Tu equipo</label>
            <input
              type="text"
              autoComplete="off"
              value={equipo}
              onChange={(e) => setEquipo(e.target.value)}
            />

            {!equipo.trim() ? null : misApartadas.length === 0 ? (
              <div className="aviso">Aún no traes bardas apartadas.</div>
            ) : (
              <>
                <div className="aviso" style={{ background: '#eef4fc', borderColor: '#c3d8f0' }}>
                  📌 Traes <strong>{misApartadas.length}</strong>{' '}
                  {misApartadas.length === 1 ? 'barda apartada' : 'bardas apartadas'}.
                </div>
                <ul className="lista-calles">
                  {misApartadas.map((b) => (
                    <li key={b.id} onClick={() => abrirRegistro(b)} style={{ cursor: 'pointer' }}>
                      <span>
                        {nombreBarda(b)}
                        {esBuena(b.id) ? ' ⭐' : ''}
                        {fotosDeBarda(b).length > 0 ? ' 📷' : ''}
                        <br />
                        <span style={{ fontSize: '0.8rem', color: '#666' }}>{b.colonia}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="fila" style={{ marginTop: 10 }}>
                  <button className="boton primario" onClick={iniciarRecorrido}>
                    🧭 Calcular mi ruta
                  </button>
                  <button className="boton suave mini" onClick={soltarTodas}>
                    Soltar todas
                  </button>
                </div>
              </>
            )}

            {pendientes.length === 0 && (
              <div className="aviso" style={{ background: '#f0f6ee', borderColor: '#cde3c8' }}>
                🎉 ¡Ya se preguntó en todas las bardas del listado!
              </div>
            )}
          </>
        )}

        {/* ---------- EN RECORRIDO ---------- */}
        {fase === 'recorrido' && (
          <>
            {calculando && (
              <div className="aviso">
                ⏳ {miPos ? 'Trazando la ruta por las calles…' : 'Buscando tu ubicación…'}
              </div>
            )}

            {ruta.length > 0 && (
              <>
                <h3>
                  Tu ruta de hoy ({ruta.length} bardas · {metrosBonito(largoDeRuta(ruta))})
                </h3>
                {!porCalles && (
                  <p className="nota" style={{ marginTop: 0 }}>
                    Sin señal para bajar las calles: el orden y las distancias son en línea recta.
                  </p>
                )}
                {/* Si no hay bardas cerca, el primer tramo es largo: mejor
                    decirlo de frente que dejar al equipo descubrirlo caminando. */}
                {ruta[0] && ruta[0].metrosDesdeAnterior > 1200 && (
                  <div className="aviso">
                    🚗 La barda más cercana está a{' '}
                    <strong>{metrosBonito(ruta[0].metrosDesdeAnterior)}</strong> de donde
                    estás: conviene trasladarse hasta allá. Ya en la zona, las demás
                    quedan a pocos metros entre sí.
                  </div>
                )}
                <ul className="lista-calles">
                  {ruta.map((b, i) => (
                    <li key={b.id} onClick={() => abrirRegistro(b)} style={{ cursor: 'pointer' }}>
                      <span>
                        <strong>{i + 1}.</strong> {nombreBarda(b)}
                        {fotosDeBarda(b).length > 0 ? ' 📷' : ''}
                        <br />
                        <span style={{ fontSize: '0.8rem', color: '#666' }}>
                          {b.colonia}
                          {b.metrosDesdeAnterior != null
                            ? ` · a ${metrosBonito(b.metrosDesdeAnterior)}`
                            : ''}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="fila" style={{ marginTop: 8 }}>
                  <button className="boton suave mini" onClick={recalcular} disabled={calculando}>
                    🔄 Recalcular desde donde estoy
                  </button>
                </div>
              </>
            )}

            {!calculando && ruta.length === 0 && miPos && (
              <div className="aviso" style={{ background: '#f0f6ee', borderColor: '#cde3c8' }}>
                ✅ Terminaste todas las que traías apartadas. Vuelve al inicio y
                aparta otras para seguir.
                <div className="fila" style={{ marginTop: 8 }}>
                  <button className="boton primario mini" onClick={terminarRecorrido}>
                    Apartar más bardas
                  </button>
                </div>
              </div>
            )}

            <div className="fila" style={{ marginTop: 6 }}>
              <button className="boton suave mini" onClick={terminarRecorrido}>
                ⏹ Terminar recorrido
              </button>
            </div>
          </>
        )}

        {/* ---------- AGREGAR / CORREGIR UNA BARDA ---------- */}
        {!cargando && agregando && (
          <>
            <h3>{editandoId ? 'Corregir la barda' : 'Barda nueva'}</h3>
            <div ref={formNuevaRef} className="tarjeta-equipo" style={{ borderLeftColor: '#1d6fd1' }}>
                {editandoId && (
                  <p className="nota" style={{ marginTop: 0 }}>
                    Las fotos que ya tenía se conservan salvo que las quites con la ✕.
                  </p>
                )}
                <label className="etiqueta">Dirección (opcional)</label>
                <input
                  type="text"
                  autoComplete="off"
                  value={formNueva.direccion}
                  onChange={(e) => setFormNueva((f) => ({ ...f, direccion: e.target.value }))}
                />

                <label className="etiqueta">Colonia (opcional)</label>
                <input
                  type="text"
                  autoComplete="off"
                  value={formNueva.colonia}
                  onChange={(e) => setFormNueva((f) => ({ ...f, colonia: e.target.value }))}
                />

                {/* El distrito NO se pregunta: se deduce de la ubicación y se
                    guarda solo, porque el corte de la oficina lo lleva como
                    columna. Con la ubicación, la calle y la colonia ya está
                    identificada la barda; un campo más solo estorba en la calle. */}
                {(autollenando || comoSeDedujo) && (
                  <p className="nota" style={{ marginTop: 4 }}>
                    {autollenando
                      ? '🔎 Buscando la dirección de donde estás…'
                      : `✨ ${comoSeDedujo} Corrígelo si algo no cuadra.`}
                  </p>
                )}

                <label className="etiqueta">Fotos (opcional, se pueden agregar varias)</label>
                {/* Dos <input> separados: uno fuerza la cámara (capture), el
                    otro abre la galería (sin capture). Un solo <input> sin
                    capture debería enseñar las dos opciones, pero en la
                    práctica varios celulares (sobre todo Android) se van
                    derecho a una sola sin preguntar — con dos botones ya no
                    depende de adivinar qué hace el navegador. */}
                <input
                  ref={inputCamaraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  hidden
                  onChange={(e) => {
                    agregarFotosElegidas(e.target.files);
                    e.target.value = ''; // para poder tomar otra igual después
                  }}
                />
                <input
                  ref={inputGaleriaRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    agregarFotosElegidas(e.target.files);
                    e.target.value = ''; // para poder elegir el mismo archivo otra vez si se quita
                  }}
                />
                <div className="fila">
                  <button
                    type="button"
                    className="boton suave mini"
                    onClick={() => inputCamaraRef.current?.click()}
                  >
                    📷 Tomar foto
                  </button>
                  <button
                    type="button"
                    className="boton suave mini"
                    onClick={() => inputGaleriaRef.current?.click()}
                  >
                    🖼️ Elegir de galería
                  </button>
                </div>
                {formNueva.fotos.length > 0 && (
                  <div className="galeria-miniaturas">
                    {formNueva.fotos.map((f, i) => (
                      <div key={i} className="miniatura">
                        <img src={f.tipo === 'existente' ? urlFoto(f.url) : f.previewUrl} alt="" />
                        <button
                          type="button"
                          className="quitar-miniatura"
                          aria-label="Quitar esta foto"
                          onClick={() => {
                            if (f.tipo === 'nueva') URL.revokeObjectURL(f.previewUrl);
                            setFormNueva((form) => ({
                              ...form,
                              fotos: form.fotos.filter((_, j) => j !== i)
                            }));
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <label className="etiqueta">O pega el link de ubicación de Google Maps (opcional)</label>
                <div className="fila">
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="https://maps.app.goo.gl/..."
                    value={linkNueva}
                    onChange={(e) => setLinkNueva(e.target.value)}
                  />
                  <button
                    className="boton suave mini"
                    onClick={usarLink}
                    disabled={resolviendoLink || !linkNueva.trim()}
                  >
                    {resolviendoLink ? 'Leyendo…' : 'Usar este link'}
                  </button>
                </div>
                {linkNuevaError && (
                  <div className="aviso" style={{ background: '#fff0f0', borderColor: '#e3b3b3' }}>
                    ⚠ {linkNuevaError}
                  </div>
                )}

                <div className="aviso" style={{ marginTop: 8 }}>
                  {posNueva
                    ? `📍 Ubicación lista (${posNueva[0].toFixed(5)}, ${posNueva[1].toFixed(5)})`
                    : gpsNuevaError
                    ? `⚠ ${gpsNuevaError}`
                    : '📍 Obteniendo tu ubicación…'}
                  {gpsNuevaError && (
                    <div className="fila" style={{ marginTop: 6 }}>
                      <button className="boton suave mini" onClick={abrirAgregar}>
                        🔄 Reintentar
                      </button>
                    </div>
                  )}
                </div>

                <div className="fila" style={{ marginTop: 8 }}>
                  <button
                    className="boton primario mini"
                    onClick={guardarNueva}
                    disabled={guardandoNueva || !posNueva}
                  >
                    {guardandoNueva
                      ? 'Guardando…'
                      : editandoId
                      ? '✅ Guardar cambios'
                      : '✅ Guardar barda'}
                  </button>
                  <button className="boton suave mini" onClick={cerrarAgregar}>
                    Cancelar
                  </button>
                </div>
            </div>
          </>
        )}

        {/* ---------- MARCAR UNA BARDA HECHA SIN LA APP ---------- */}
        {!cargando && (
          <>
            <h3>Buscar una barda</h3>
            <input
              type="text"
              autoComplete="off"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
            {resultados.map((b) => {
              const est = estadoDe(b);
              return (
                <div key={b.id} className="resultado" onClick={() => abrirRegistro(b)}>
                  <strong>{nombreBarda(b)}</strong>
                  {fotosDeBarda(b).length > 0 ? ' 📷' : ''}
                  <div style={{ fontSize: '0.8rem', color: '#666' }}>
                    {b.colonia}
                    {est
                      ? ` · ${infoEstado(est)?.etiqueta || 'atendida'}`
                      : apartadaPor(b.id)
                      ? ` · 📌 apartada por ${apartadaPor(b.id)}`
                      : ' · libre'}
                    {b.lat == null ? ' · sin ubicación' : ''}
                  </div>
                </div>
              );
            })}
            {busqueda.trim().length >= 2 && resultados.length === 0 && (
              <div className="aviso">No hay bardas que coincidan con «{busqueda}».</div>
            )}
          </>
        )}

        {/* ---------- CORTE PARA LA OFICINA ---------- */}
        {!cargando && (
          <>
            <h3>Corte</h3>
            <label className="etiqueta">¿Qué bardas incluir?</label>
            <div className="fila" style={{ flexWrap: 'wrap' }}>
              {FILTROS_CORTE.map((f) => (
                <button
                  key={f.id}
                  className={filtroCorte === f.id ? 'boton primario mini' : 'boton suave mini'}
                  onClick={() => setFiltroCorte(f.id)}
                >
                  {f.etiqueta}
                </button>
              ))}
            </div>
            <div className="fila">
              <button className="boton suave mini" onClick={exportarCorte} disabled={exportando}>
                {exportando ? 'Armando el Excel…' : '📄 Exportar corte a Excel'}
              </button>
            </div>

            <h3>Respaldo</h3>
            <p className="nota" style={{ marginTop: 0 }}>
              Baja una copia de todo lo que hay en la nube para guardarla en tu
              computadora, una USB o tu Drive. Conviene hacerlo seguido.
            </p>
            <div className="fila" style={{ flexWrap: 'wrap' }}>
              <button className="boton suave mini" onClick={respaldarDatos} disabled={!!respaldando}>
                {respaldando === 'datos' ? 'Bajando datos…' : '💾 Respaldar datos'}
              </button>
              <button className="boton suave mini" onClick={respaldarFotos} disabled={!!respaldando}>
                {respaldando === 'fotos' ? 'Bajando fotos…' : '🖼️ Respaldar fotos'}
              </button>
            </div>
            {avisoRespaldo && <div className="aviso">{avisoRespaldo}</div>}
          </>
        )}

        {/* ---------- FORMULARIO ---------- */}
        {registrando && (
          <div
            ref={fichaRef}
            className="tarjeta-equipo"
            style={{ borderLeftColor: '#1d6fd1', marginTop: 12 }}
          >
            <strong>{nombreBarda(registrando)}</strong>
            <div className="datos">{registrando.colonia}</div>

            {registrando.previo && (
              <div className="aviso" style={{ background: '#fff8e6', borderColor: '#f0d9a0' }}>
                Esta barda ya se registró como{' '}
                <strong>{infoEstado(registrando.previo)?.corto || 'atendida'}</strong>
                {registrando.previo.equipo ? ` (${registrando.previo.equipo})` : ''}. Puedes
                corregir los datos y volver a guardar, o quitar el registro si fue por error.
              </div>
            )}

            {!registrando.previo && registrando.apartadaPor && (
              <div
                className="aviso"
                style={
                  registrando.apartadaPor === equipo.trim()
                    ? { background: '#eef4fc', borderColor: '#c3d8f0' }
                    : { background: '#fff3e0', borderColor: '#f0cf9a' }
                }
              >
                📌 Apartada por <strong>{registrando.apartadaPor}</strong>
                {registrando.apartadaPor === equipo.trim() ? ' (tu equipo).' : '.'}
              </div>
            )}

            <label className="fila" style={{ alignItems: 'center', gap: 6, marginTop: 8 }}>
              <input
                type="checkbox"
                checked={esBuena(registrando.id)}
                onChange={(e) => marcarBuena(registrando.id, e.target.checked)}
              />
              ⭐ ¿Es buena barda?
            </label>

            {fotosDeBarda(registrando).length > 0 && (
              <div className="galeria-fotos">
                {fotosDeBarda(registrando).map((foto, i) => (
                  <img
                    key={i}
                    src={urlFoto(foto)}
                    alt="Foto de la barda"
                    onClick={() => window.open(urlFoto(foto), '_blank')}
                  />
                ))}
              </div>
            )}

            <div className="fila">
              <button className="boton suave mini" onClick={() => comoLlegar(registrando)}>
                🧭 Cómo llegar
              </button>
              {!registrando.previo && (
                <button
                  className="boton suave mini"
                  onClick={alternarApartado}
                  disabled={guardando || !equipo.trim()}
                >
                  {!equipo.trim()
                    ? 'Escribe tu equipo arriba para apartar'
                    : registrando.apartadaPor === equipo.trim()
                    ? '🔓 Quitar apartado'
                    : '📌 Apartar para ' + equipo.trim()}
                </button>
              )}
              {/* Solo las que se capturaron desde la app se pueden corregir o
                  quitar: las del Excel viven en un archivo del sitio, no en la
                  nube, y desde el teléfono no hay forma de tocarlas. */}
              {registrando.agregadaEnApp && (
                <>
                  <button className="boton suave mini" onClick={() => abrirEditar(registrando)}>
                    ✏️ Editar
                  </button>
                  <button
                    className="boton peligro mini"
                    onClick={() => borrarBarda(registrando)}
                    disabled={guardando}
                  >
                    🗑 Eliminar
                  </button>
                </>
              )}
            </div>

            <label className="etiqueta">Equipo (obligatorio para guardar)</label>
            <input
              type="text"
              autoComplete="off"
              value={form.equipo}
              onChange={(e) => setForm((f) => ({ ...f, equipo: e.target.value }))}
              style={!form.equipo.trim() ? { borderColor: '#c1121f' } : undefined}
            />

            <h3>¿Ya la hiciste?</h3>
            <div className="fila" style={{ flexWrap: 'wrap' }}>
              {ESTADOS.map((e) => (
                <button
                  key={e.id}
                  className={form.estado === e.id ? 'boton ' + e.boton : 'boton suave'}
                  style={
                    form.estado === e.id && e.boton === 'suave'
                      ? { background: e.color, color: '#fff', borderColor: e.color }
                      : undefined
                  }
                  onClick={() => setForm((f) => ({ ...f, estado: e.id }))}
                >
                  {e.etiqueta}
                </button>
              ))}
            </div>

            <label className="etiqueta">Nombre de quien atendió</label>
            <input
              type="text"
              autoComplete="off"
              value={form.nombre}
              onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
            />

            <label className="etiqueta">Teléfono</label>
            <input
              type="tel"
              autoComplete="off"
              value={form.telefono}
              onChange={(e) => setForm((f) => ({ ...f, telefono: e.target.value }))}
            />

            {form.estado === 'con_permiso' && (
              <>
                <label className="etiqueta">¿Qué se dará a cambio?</label>
                <input
                  type="text"
                  autoComplete="off"
                  value={form.aCambio}
                  onChange={(e) => setForm((f) => ({ ...f, aCambio: e.target.value }))}
                />
              </>
            )}

            <label className="etiqueta">Notas (opcional)</label>
            <textarea
              rows="2"
              value={form.notas}
              onChange={(e) => setForm((f) => ({ ...f, notas: e.target.value }))}
            />

            {/* Sin equipo, la columna RESPONSABLE del corte salía vacía y no
                había forma de saber quién hizo la visita. */}
            {!form.equipo.trim() && (
              <div className="aviso" style={{ background: '#fff0f0', borderColor: '#e3b3b3', marginTop: 10 }}>
                ✍️ Escribe el nombre del equipo arriba para poder guardar.
              </div>
            )}
            <div className="fila" style={{ marginTop: 10 }}>
              <button
                className="boton primario"
                onClick={guardar}
                disabled={guardando || !form.estado || !form.equipo.trim()}
              >
                {guardando ? 'Guardando…' : 'Guardar el resultado'}
              </button>
              <button className="boton suave" onClick={() => setRegistrando(null)}>
                Cancelar
              </button>
            </div>
            {registrando.previo && (
              <div className="fila" style={{ marginTop: 4 }}>
                <button
                  className="boton peligro mini"
                  onClick={() => deshacer(registrando.id)}
                  disabled={guardando}
                >
                  ↩ Quitar este registro (fue por error)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
