// "Mi ruta": la vista del brigadista dentro de la app.
//
// La diferencia de fondo con la web (src/views/Brigadista.jsx): allá esta
// pantalla ES quien graba, y si se congela se pierde el recorrido. Aquí solo
// MUESTRA. Los puntos los guarda el servicio nativo en el teléfono, y esta
// vista le pide los que le faltan (sincronizar): al llegar uno nuevo, al
// prender la pantalla, al volver a la app o al abrirla desde cero. Siempre por
// el mismo camino, así que da igual cuánto tiempo estuvo apagada.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMap, marcadorInicio, marcadorEncuentro, marcadorFin } from '../../src/components/useMap.js';
import { useMiUbicacion } from '../../src/components/useMiUbicacion.js';
import Visitas from '../../src/components/Visitas.jsx';
import { coloniaEnPunto, ringsPorPartes, seccionEnPunto } from '../../src/lib/colonias.js';
import { obtenerCallesDePartes } from '../../src/api/overpass.js';
import { buildUnits } from '../../src/lib/units.js';
import { partition, orderRoute, recorridoContinuo, caminoACalle, puntoDeEncuentro, TEAM_COLORS } from '../../src/lib/partition.js';
import { ringsBounds, haversine, partirTrayectoria } from '../../src/lib/geo.js';
import { decodificarPoly } from '../../src/lib/links.js';
import {
  guardarReporte,
  cargarProgreso,
  limpiarProgreso,
  guardarRutaActiva,
  borrarRutaActiva
} from '../../src/lib/storage.js';
import { subirReporte, encolarPendiente, subirPosicion } from '../../src/lib/nube.js';
import { cargarYo } from '../../src/lib/campana.js';
import { sincronizar as subirCampana } from '../../src/lib/registros.js';
import { resumenDeHoy } from '../../src/lib/visitas.js';
import { compartirGPX } from '../../src/lib/gpx.js';
import { Rastreo, puntosDesde, telefonoListo } from '../lib/rastreo.js';
import {
  RADIO_CUBIERTO_M,
  claveDeRuta,
  agruparCalles,
  calcularPct,
  rumbo,
  clasificarVuelta,
  siguienteCalle,
  puntoMasCercano,
  destino,
  trozosPorMascara,
  avanzar
} from '../lib/guia.js';

// Una lectura con más error que esto no marca calles: podría ser la de junto.
const PRECISION_MAX_M = 50;
// ~40 m en grados: descarta de un vistazo lo lejano antes de medir bien.
const CERCA_GRADOS = 0.0004;

export default function Recorrido({ params, visible, alPreparar, alAnotar }) {
  const mapaRef = useRef(null);
  const map = useMap(mapaRef, { rotar: true });
  const yo = useMiUbicacion(map, { gpsPropio: false });
  const capaRuta = useRef(null);
  const capaProgreso = useRef(null);
  const capaTrack = useRef(null);
  const track = useRef([]);
  const rutaRef = useRef(null);
  const posActual = useRef(null);
  const modoVistaRef = useRef('territorio');
  // cubierto[i][j] = 1 si ya se pasó cerca del punto j del tramo i.
  const cubierto = useRef([]);
  const ultimoId = useRef(0); // último punto del teléfono que ya se procesó
  const sincronizando = useRef(null);
  const ultimaPosSubida = useRef(0);
  const montada = useRef(true);

  const claveRuta = claveDeRuta(params);
  const color = TEAM_COLORS[(params.equipo - 1) % TEAM_COLORS.length];

  const [fase, setFase] = useState('cargando'); // cargando | listo | formulario | terminado | error
  const [error, setError] = useState('');
  const [miRuta, setMiRuta] = useState(null);
  const [otras, setOtras] = useState([]);
  const [encuentro, setEncuentro] = useState(null);
  const [calles, setCalles] = useState([]);
  const [pct, setPct] = useState(0);
  const [metros, setMetros] = useState(0);
  const [grabando, setGrabando] = useState(false);
  const [senal, setSenal] = useState(null); // { segundos, precision, sinSubir }
  const [gpsError, setGpsError] = useState('');
  const [telefono, setTelefono] = useState(null);
  const [modoVista, setModoVista] = useState('territorio');
  const [guia, setGuia] = useState(null);
  const [entregados, setEntregados] = useState('');
  const [notas, setNotas] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [resumen, setResumen] = useState('');
  const [reporteFinal, setReporteFinal] = useState(null);
  const [estadoNube, setEstadoNube] = useState(''); // subiendo | ok | pendiente

  // --- carga: recalcula la misma división que vio el coordinador ------------
  useEffect(() => {
    montada.current = true;
    cargar();
    return () => {
      montada.current = false;
    };
  }, []);

  async function cargar() {
    setFase('cargando');
    setError('');
    try {
      let partes;
      if (params.col) {
        partes = await ringsPorPartes(params.col);
        if (!partes) throw new Error('No se encontró la colonia con clave ' + params.col);
      } else if (params.poly) {
        partes = [[decodificarPoly(params.poly)]];
      } else {
        throw new Error('El link no incluye la colonia.');
      }
      const ways = await obtenerCallesDePartes(partes);
      const units = buildUnits(ways, partes.flat(1));
      if (units.length === 0) throw new Error('No hay calles dentro del área.');
      const inicio = puntoDeEncuentro(units);
      const grupos = partition(units, params.nEquipos);
      if (params.equipo < 1 || params.equipo > grupos.length) {
        throw new Error('Número de equipo inválido para esta colonia.');
      }
      const rutas = grupos.map((g) => orderRoute(g, inicio));
      const mia = rutas[params.equipo - 1];
      rutaRef.current = mia;

      // Avance que haya dejado a medias la versión anterior de la app.
      const previo = cargarProgreso(claveRuta);
      track.current = Array.isArray(previo.track) ? previo.track : [];
      cubierto.current = mia.map((u, i) => {
        const c = previo.cubierto?.[i];
        return Array.isArray(c) && c.length === u.coords.length ? c : new Array(u.coords.length).fill(0);
      });
      ultimoId.current = 0;
      await sincronizar(true);
      if (!montada.current) return;

      guardarRutaActiva(params);
      setEncuentro(inicio);
      setMiRuta(mia);
      setOtras(rutas.filter((_, i) => i !== params.equipo - 1));
      setCalles(agruparCalles(mia));
      setFase('listo');
    } catch (err) {
      if (!montada.current) return;
      setError(err.message);
      setFase('error');
    }
  }

  // --- puntos guardados en el teléfono --------------------------------------
  // Marca avance y trazo con los puntos dados. Regresa true si algo cambió.
  function procesar(puntos) {
    let cambio = false;
    for (const pt of puntos) {
      ultimoId.current = pt.id;
      if (pt.precision > PRECISION_MAX_M) continue;
      const p = [pt.lat, pt.lng];
      const ultimo = track.current[track.current.length - 1];
      if (!ultimo || haversine(ultimo, p) > 15) {
        track.current.push(p);
        cambio = true;
      }
      rutaRef.current.forEach((u, ui) => {
        const c = cubierto.current[ui];
        u.coords.forEach((q, j) => {
          if (c[j] || Math.abs(q[0] - p[0]) > CERCA_GRADOS || Math.abs(q[1] - p[1]) > CERCA_GRADOS) return;
          if (haversine(p, q) < RADIO_CUBIERTO_M) {
            c[j] = 1;
            cambio = true;
          }
        });
      });
    }
    return cambio;
  }

  // Pide los puntos que faltan y se pone al corriente. Si ya hay una en curso
  // se espera a esa y se hace otra, para no dejar fuera lo recién llegado.
  async function sincronizar(forzar) {
    if (!rutaRef.current || (!forzar && document.hidden)) return;
    while (sincronizando.current) await sincronizando.current.catch(() => {});
    sincronizando.current = (async () => {
      const puntos = await puntosDesde(claveRuta, ultimoId.current);
      if (puntos.length === 0 || !montada.current) return;
      const cambio = procesar(puntos);
      const ult = puntos[puntos.length - 1];
      posActual.current = [ult.lat, ult.lng];
      if (cambio) setPct(calcularPct(rutaRef.current, cubierto.current));
      dibujos.current.alLlegar(ult, cambio);
    })();
    try {
      await sincronizando.current;
    } finally {
      sincronizando.current = null;
    }
  }

  // Los avisos del motor llegan a funciones registradas una sola vez; este ref
  // siempre apunta a las de la pantalla actual (con su mapa y su modo).
  const dibujos = useRef({});
  dibujos.current = {
    sincronizar,
    revisarEstado,
    alLlegar(ult, cambio) {
      const p = posActual.current;
      if (cambio) reportarEnVivo(p);
      if (!map || !miRuta) return;
      pintarProgreso();
      actualizarGuia(p);
      if (modoVistaRef.current === 'ruta') seguirCamara(p);
      yo.actualizar(p, ult.precision);
      if (cambio) dibujarTrack();
    }
  };

  // "En vivo" cada ~25 s mientras la pantalla está a la vista; con la pantalla
  // apagada de eso se encarga el servicio nativo.
  function datosEnVivo() {
    return {
      id: claveRuta,
      colonia: params.nombre,
      col: params.col || null,
      equipo: params.equipo,
      n_equipos: params.nEquipos,
      actividad: params.actividad,
      campana: params.campana || null,
      // Sin brigada en el link vale la del aparato: de ella dependen los avisos.
      brigada: params.brigada || cargarYo().brigada || null
    };
  }
  function reportarEnVivo(p) {
    if (Date.now() - ultimaPosSubida.current < 25000) return;
    ultimaPosSubida.current = Date.now();
    subirPosicion({
      ...datosEnVivo(),
      lat: p[0],
      lng: p[1],
      pct: calcularPct(rutaRef.current, cubierto.current)
    });
  }

  async function revisarEstado() {
    const e = await Rastreo.estado();
    if (!montada.current) return;
    const mio = e.grabando && e.ruta === claveRuta;
    setGrabando(mio);
    setSenal(mio ? { segundos: e.segundosSinLectura, precision: e.precision, sinSubir: e.sinSubir } : null);
    const r = await Rastreo.puntos({ ruta: claveRuta, desdeId: Number.MAX_SAFE_INTEGER });
    if (montada.current) setMetros(r.metros);
  }

  useEffect(() => {
    const alGuardar = Rastreo.addListener('guardado', () => dibujos.current.sincronizar().catch(() => {}));
    const alVolver = () => {
      if (document.hidden) return;
      dibujos.current.sincronizar().catch(() => {});
      dibujos.current.revisarEstado().catch(() => {});
    };
    document.addEventListener('visibilitychange', alVolver);
    const reloj = setInterval(() => {
      if (!document.hidden) dibujos.current.revisarEstado().catch(() => {});
    }, 5000);
    dibujos.current.revisarEstado().catch(() => {});
    return () => {
      alGuardar.then((h) => h.remove());
      document.removeEventListener('visibilitychange', alVolver);
      clearInterval(reloj);
    };
  }, []);

  // Al regresar de otra pestaña el mapa estuvo escondido: hay que remedirlo.
  useEffect(() => {
    if (!visible || !map) return;
    map.invalidateSize();
    if (modoVistaRef.current === 'ruta' && posActual.current) seguirCamara(posActual.current);
  }, [visible, map]);

  // --- dibujar ruta -----------------------------------------------------
  useEffect(() => {
    if (!map || !miRuta) return;
    dibujarBase();
    dibujarTrack(); // recorrido previo restaurado (si recargó a media caminata)
    pintarProgreso();
  }, [map, miRuta]);

  // --- cámara según el modo: 'territorio' encuadra toda la zona; 'ruta' es la
  //     vista guiada que te sigue (acercada y, al caminar, rotando como Waze).
  //     Es la ÚNICA vista de la app donde el mapa gira; en las demás el norte
  //     queda siempre arriba y solo gira la flecha de "aquí estás".
  useEffect(() => {
    modoVistaRef.current = modoVista;
    if (!map || !miRuta) return;
    dibujarBase();
    pintarProgreso();
    if (modoVista === 'ruta') {
      map.invalidateSize(); // el tamaño pudo cambiar al aparecer el letrero
      if (posActual.current) seguirCamara(posActual.current);
      else map.setView(miRuta[0].coords[0], 17);
    } else {
      if (map.setBearing) map.setBearing(0); // norte arriba en la vista de todo
      const todos = miRuta.flatMap((u) => u.coords);
      map.fitBounds(ringsBounds([todos]), { padding: [20, 20] });
    }
  }, [modoVista, map, miRuta]);

  function cambiarModo(m) {
    modoVistaRef.current = m;
    setModoVista(m);
  }

  // Base del mapa. En 'territorio' se ve TODA la ruta (para planear y rodear
  // calles cerradas); en 'ruta' la base queda limpia: solo se verá lo gris (ya
  // hecho) y la calle siguiente resaltada (las pinta pintarProgreso).
  function dibujarBase() {
    if (!map || !miRuta) return;
    if (capaRuta.current) capaRuta.current.remove();
    const g = L.layerGroup().addTo(map);
    if (modoVistaRef.current === 'territorio') {
      otras.forEach((r) =>
        r.forEach((u) =>
          L.polyline(u.coords, { color: '#999', weight: 2, opacity: 0.3 }).addTo(g)
        )
      );
      const pasos = recorridoContinuo(miRuta);
      pasos.forEach((p) =>
        p.tipo === 'cubrir'
          ? L.polyline(p.coords, { color, weight: 6, opacity: 0.5 }).addTo(g)
          : L.polyline(p.coords, { color, weight: 3, opacity: 0.55, dashArray: '2 9' }).addTo(g)
      );
      // Sin los triangulitos de sentido sobre la ruta (nov 2026, pedido del
      // equipo, igual que ya se habían quitado en Planear): estorbaban más de
      // lo que guiaban. El sentido lo dan el inicio, el "Fin" y la vista guiada.
      const linea = pasos.flatMap((p) => p.coords);
      marcadorInicio(miRuta[0].coords[0], params.equipo, color).addTo(g);
      if (encuentro) marcadorEncuentro(encuentro).addTo(g);
      const fin = linea[linea.length - 1];
      if (fin) marcadorFin(fin).addTo(g);
    }
    capaRuta.current = g;
  }

  // Ilumina el avance y —en vista guiada— resalta SOLO la calle siguiente.
  function pintarProgreso() {
    if (!map || !rutaRef.current) return;
    if (capaProgreso.current) capaProgreso.current.remove();
    const g = L.layerGroup().addTo(map);
    const guiado = modoVistaRef.current === 'ruta';

    // En vista guiada, marca DOS calles: el camino para llegar (punteado) y la
    // calle que sigue a repartir (sólida y gruesa).
    let objUi = -1;
    if (guiado && posActual.current) {
      objUi = siguienteCalle(rutaRef.current, cubierto.current, posActual.current);
      if (objUi >= 0) {
        const u = rutaRef.current[objUi];
        // 1) Camino para llegar: "ve por aquí" (punteado, desde tu posición hasta
        //    donde empieza la calle a repartir). Si está pegada, va directo a su esquina.
        const camino = caminoACalle(rutaRef.current, posActual.current, objUi);
        let wayPts;
        if (camino.length) {
          wayPts = [posActual.current, ...camino.flat()];
        } else {
          const e1 = u.coords[0];
          const e2 = u.coords[u.coords.length - 1];
          const esquina =
            haversine(posActual.current, e1) <= haversine(posActual.current, e2) ? e1 : e2;
          wayPts = [posActual.current, esquina];
        }
        if (wayPts.length > 1) {
          L.polyline(wayPts, {
            color,
            weight: 5,
            opacity: 0.85,
            dashArray: '3 9',
            lineCap: 'round'
          }).addTo(g);
        }
        // 2) Calle a repartir: "esta repartes" (sólida con contorno blanco).
        L.polyline(u.coords, { color: '#fff', weight: 13, opacity: 0.95 }).addTo(g);
        L.polyline(u.coords, { color, weight: 8, opacity: 1 }).addTo(g);
      }
    }
    // Lo ya recorrido, gris, punto por punto. Va ENCIMA para que la calle
    // siguiente se vaya poniendo gris conforme la caminas.
    rutaRef.current.forEach((u, ui) => {
      for (const run of trozosPorMascara(u.coords, cubierto.current[ui], true)) {
        L.polyline(run, { color: '#9aa3ab', weight: guiado ? 8 : 6, opacity: 0.95 }).addTo(g);
      }
    });
    // Flecha grande hacia la calle siguiente. Solo cuando el mapa NO rota (modo
    // de respaldo): con el mapa girado hacia adelante, la orientación ya guía y
    // una flecha encima confundiría.
    if (guiado && objUi >= 0 && posActual.current && !map.setBearing) {
      const { punto } = puntoMasCercano(rutaRef.current[objUi], posActual.current);
      const ang = rumbo(posActual.current, punto);
      L.marker(avanzar(posActual.current, punto, 14), {
        interactive: false,
        keyboard: false,
        zIndexOffset: 1100,
        icon: L.divIcon({
          className: 'flecha-grande',
          html: `<div style="transform:rotate(${ang}deg);color:${color}">▲</div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20]
        })
      }).addTo(g);
    }
    capaProgreso.current = g;
  }

  // Cámara estilo Waze: rota el mapa hacia donde caminas y te coloca en el
  // tercio inferior para ver lo que viene adelante.
  function seguirCamara(p) {
    if (!map) return;
    const z = Math.max(map.getZoom() || 0, 17);
    const head = rumboReciente();
    if (map.setBearing && head != null) {
      map.setBearing(-head); // gira el mapa para que "adelante" quede arriba
      map.setView(destino(p, head, 70), z, { animate: true, duration: 0.6 });
    } else {
      map.setView(p, z, { animate: true, duration: 0.6 });
    }
  }

  // Rumbo reciente de la caminata (un punto ~18 m atrás), para rotar y decir la vuelta.
  function rumboReciente() {
    const t = track.current;
    if (t.length < 2) return null;
    const fin = t[t.length - 1];
    for (let i = t.length - 2; i >= 0; i--) {
      if (haversine(t[i], fin) >= 18) return rumbo(t[i], fin);
    }
    return rumbo(t[0], fin);
  }

  // Actualiza el letrero (calle siguiente, distancia y vuelta). La vuelta se
  // calcula con el PRIMER paso del camino para llegar (no la línea recta).
  function actualizarGuia(p) {
    if (!rutaRef.current) return;
    const objUi = siguienteCalle(rutaRef.current, cubierto.current, p);
    if (objUi < 0) { setGuia({ fin: true }); return; }
    const u = rutaRef.current[objUi];
    const { punto, dist } = puntoMasCercano(u, p);
    const wayPts = [...caminoACalle(rutaRef.current, p, objUi).flat(), punto];
    let rumboObjetivo = rumbo(p, punto);
    for (const q of wayPts) {
      if (haversine(p, q) >= 12) { rumboObjetivo = rumbo(p, q); break; }
    }
    const head = rumboReciente();
    setGuia({
      calle: u.name,
      dist: Math.round(dist),
      vuelta: head == null ? null : clasificarVuelta(head, rumboObjetivo)
    });
  }

  // Dibuja el rastro real partido en segmentos: donde hubo un hueco grande
  // (teléfono bloqueado) no se pinta línea recta falsa.
  function dibujarTrack() {
    if (!map) return;
    if (capaTrack.current) capaTrack.current.remove();
    const segs = partirTrayectoria(track.current);
    if (segs.length === 0) return;
    const g = L.layerGroup().addTo(map);
    segs.forEach((s) =>
      L.polyline(s, { color: '#222', weight: 2, dashArray: '4 5' }).addTo(g)
    );
    capaTrack.current = g;
  }

  // --- empezar a grabar -------------------------------------------------------
  async function empezar() {
    setGpsError('');
    try {
      let p = await Rastreo.permisos();
      if (!p.ubicacion) p = await Rastreo.pedir({ cual: 'ubicacion' });
      if (!p.ubicacion) {
        setGpsError('Sin permiso de ubicación precisa no se puede grabar tu recorrido. Dáselo en «Preparar teléfono».');
        setTelefono(p);
        return;
      }
      if (!p.notificaciones) p = await Rastreo.pedir({ cual: 'notificaciones' });
      setTelefono(p);
      if (!p.gpsEncendido) {
        setGpsError('La ubicación del teléfono está apagada. Préndela y vuelve a tocar el botón.');
        await Rastreo.abrirAjuste({ cual: 'gps' });
        return;
      }
      const e = await Rastreo.estado();
      if (
        e.grabando &&
        e.ruta !== claveRuta &&
        !window.confirm(`Ya estás grabando "${e.titulo}". ¿Pausar esa y empezar esta? No se pierde lo que llevas.`)
      ) {
        return;
      }
      await Rastreo.iniciar({
        ruta: claveRuta,
        titulo: `${params.nombre} · Equipo ${params.equipo}`,
        posicion: datosEnVivo()
      });
      cambiarModo('ruta');
      await revisarEstado();
    } catch (err) {
      setGpsError('No se pudo empezar a grabar. (' + err.message + ')');
    }
  }

  async function pausar() {
    await Rastreo.pausar();
    await revisarEstado();
  }

  function centrarEnMi() {
    const p = posActual.current;
    if (!p || !map) return;
    if (modoVistaRef.current === 'ruta') seguirCamara(p);
    else map.setView(p, 17);
  }

  function pctCalle(grupo) {
    if (!grupo.metros) return 0;
    let m = 0;
    for (const ui of grupo.idx) {
      const c = cubierto.current[ui];
      m += (rutaRef.current[ui].length * c.reduce((s, v) => s + v, 0)) / c.length;
    }
    return (100 * m) / grupo.metros;
  }

  const todas = useMemo(() => [...(miRuta || []), ...otras.flat()], [miRuta, otras]);
  // Del que dijo "a favor" se pasa a anotarlo, ya con su colonia y sección.
  async function anotarSimpatizante(u) {
    const [c, s] = await Promise.all([coloniaEnPunto(...u.mid), seccionEnPunto(...u.mid)]).catch(() => []);
    alAnotar('simpatizantes', { colonia: c?.n || '', seccion: s ? String(s.s) : '', direccion: u.name });
  }

  const totalKm = miRuta ? miRuta.reduce((s, u) => s + u.length, 0) / 1000 : 0;

  function cerrarVista() {
    borrarRutaActiva();
    window.history.replaceState(null, '', window.location.pathname);
    window.dispatchEvent(new Event('geobrigada:link'));
  }

  // Salir sin terminar: el avance se queda guardado en el teléfono y sigue ahí
  // al volver a abrir el mismo link.
  async function salir() {
    if (!window.confirm('¿Salir de esta ruta? Se deja de grabar. Tu avance no se pierde: vuelve a abrir el mismo link para seguir.')) return;
    if (grabando) await Rastreo.pausar();
    cerrarVista();
  }

  // --- terminar ---------------------------------------------------------------
  async function terminar() {
    if (guardando) return;
    setGuardando(true);
    setGpsError('');
    try {
      // Lo primero: traer hasta el último punto que tenga el teléfono.
      await sincronizar(true);
      const pctFinal = calcularPct(rutaRef.current, cubierto.current);
      const n = parseInt(entregados, 10) || 0;
      const reporte = {
        fecha: new Date().toISOString(),
        colonia: params.nombre,
        col: params.col || null,
        poly: params.poly || null,
        equipo: params.equipo,
        nEquipos: params.nEquipos,
        actividad: params.actividad,
        campana: params.campana || null,
        brigada: params.brigada || null,
        km: Math.round(totalKm * 10) / 10,
        porcentaje: pctFinal,
        entregados: n,
        notas: notas.trim(),
        recorridoReal: track.current.map((q) => [+q[0].toFixed(5), +q[1].toFixed(5)])
      };
      guardarReporte(reporte);
      // Ya con el reporte a salvo se cierra el recorrido; antes no.
      await Rastreo.terminar({ ruta: claveRuta });
      limpiarProgreso(claveRuta);
      borrarRutaActiva();
      setGrabando(false);
      setPct(pctFinal);

      setEstadoNube('subiendo');
      subirCampana(); // las visitas que falten
      subirReporte(reporte).then((ok) => {
        if (!ok) encolarPendiente(reporte);
        setEstadoNube(ok ? 'ok' : 'pendiente');
      });

      setResumen(
        `🗺️ GeoBrigada – Reporte de recorrido\n` +
          (params.campana ? `Campaña: ${params.campana}\n` : '') +
          `Colonia: ${params.nombre}\n` +
          `Actividad: ${params.actividad}\n` +
          (params.brigada ? `Brigada: ${params.brigada}\n` : '') +
          `Equipo: ${params.equipo} de ${params.nEquipos}\n` +
          `Fecha: ${new Date().toLocaleString('es-MX')}\n` +
          `Ruta recorrida: ${pctFinal}% (${totalKm.toFixed(1)} km asignados)\n` +
          `Objetos entregados: ${n}` +
          resumenDeHoy(claveRuta) +
          (notas.trim() ? `\nNotas: ${notas.trim()}` : '')
      );
      setReporteFinal(reporte);
      setFase('terminado');
    } catch (err) {
      setGpsError('No se pudo guardar el reporte: ' + err.message + '. Tu recorrido sigue en el teléfono; intenta otra vez.');
    }
    setGuardando(false);
  }

  async function copiarResumen() {
    try {
      await navigator.clipboard.writeText(resumen);
    } catch {
      window.prompt('Copia el resumen:', resumen);
    }
  }

  // --- pantalla ---------------------------------------------------------------
  const sinSenal = grabando && senal && (senal.segundos < 0 || senal.segundos > 20);
  const buscando = !senal || senal.precision < 0; // todavía no llega la primera lectura
  return (
    <>
      <header className="encabezado">
        <h1>{params.nombre}</h1>
        <div className="encabezado-derecha">
          <span className="sub">
            {params.actividad}
            {params.brigada ? ' · ' + params.brigada : ''} · Equipo {params.equipo} de {params.nEquipos}
          </span>
          {fase !== 'terminado' && (
            <button className="salir-ruta" onClick={salir}>
              ✕ Salir
            </button>
          )}
        </div>
      </header>
      <div className="contenido">
        <div className="mapa" ref={mapaRef} />
        <div className="panel">
          {fase === 'cargando' && (
            <>
              <p>Cargando tu ruta…</p>
              <p className="nota">
                La primera vez se descargan las calles de tu colonia; puede tardar hasta un minuto. Después queda
                guardado en tu teléfono.
              </p>
            </>
          )}
          {fase === 'error' && (
            <>
              <div className="error">{error}</div>
              <button className="boton primario" onClick={cargar}>
                Intentar de nuevo
              </button>
            </>
          )}

          {(fase === 'listo' || fase === 'formulario') && (
            <>
              {modoVista === 'ruta' && grabando && guia && (
                <div className={'guia-banner' + (guia.fin ? ' fin' : '')}>
                  <span className="icono">{guia.fin ? '✅' : guia.vuelta ? guia.vuelta.icono : '🎯'}</span>
                  <span>
                    <span className="texto">
                      {guia.fin ? '¡Terminaste tu ruta!' : guia.vuelta ? guia.vuelta.texto : 'Ve a tu siguiente calle'}
                    </span>
                    <br />
                    <span className="detalle">
                      {guia.fin ? 'Ya cubriste todo lo posible.' : `${guia.calle} · a ${guia.dist} m`}
                    </span>
                  </span>
                </div>
              )}

              {grabando ? (
                <div className={'grabando' + (sinSenal ? ' sin-senal' : '')}>
                  <span className="punto-rojo" />
                  <span className="grabando-texto">
                    <strong>
                      {sinSenal ? 'Grabando, pero sin señal GPS' : buscando ? 'Buscando señal GPS…' : 'Grabando tu recorrido'}
                    </strong>
                    <span>
                      {sinSenal
                        ? 'Sal a un lugar abierto. Se sigue buscando sola.'
                        : buscando
                        ? 'Puede tardar unos segundos. Ya puedes apagar la pantalla.'
                        : `${(metros / 1000).toFixed(2)} km · precisión ±${Math.round(senal.precision)} m · puedes apagar la pantalla`}
                    </span>
                  </span>
                  <button className="boton suave mini" onClick={pausar}>
                    Pausar
                  </button>
                </div>
              ) : (
                <button className="boton primario grande" onClick={empezar}>
                  {track.current.length > 0 ? '▶ Seguir mi recorrido' : '▶ Empezar mi recorrido'}
                </button>
              )}
              {gpsError && <div className="error">{gpsError}</div>}
              {telefono && !telefonoListo(telefono) && (
                <div className="aviso">
                  A tu teléfono le falta un permiso para grabar horas con la pantalla apagada.{' '}
                  <button className="boton suave mini" onClick={alPreparar}>
                    Preparar teléfono
                  </button>
                </div>
              )}

              <Visitas
                unidades={todas}
                punto={posActual.current}
                activo={grabando}
                ruta={claveRuta}
                params={params}
                onSimpatizante={anotarSimpatizante}
              />

              <div className="fila avance">
                <span className="pct-grande" style={{ color }}>
                  {pct}%
                </span>
                <div className="progreso-barra">
                  <div style={{ width: pct + '%' }} />
                </div>
                <span className="km-total">de {totalKm.toFixed(1)} km</span>
              </div>

              <div className="fila">
                <button className="boton suave mini" onClick={() => cambiarModo(modoVista === 'ruta' ? 'territorio' : 'ruta')}>
                  {modoVista === 'ruta' ? '🗺️ Ver todo mi territorio' : '🧭 Vista guiada'}
                </button>
                <button className="boton suave mini" onClick={centrarEnMi}>
                  📍 Centrar en mí
                </button>
              </div>
              {/* Se abre otra sección; el recorrido se sigue grabando. */}
              <div className="fila">
                <button className="boton suave mini" onClick={() => alAnotar('simpatizantes')}>
                  🤝 Anotar simpatizante
                </button>
                <button className="boton suave mini" onClick={() => alAnotar('incidentes')}>
                  ⚠️ Incidente
                </button>
              </div>

              <details>
                <summary>¿Cómo se lee el mapa?</summary>
                <p className="nota">
                  La línea <strong>punteada</strong> es el camino para llegar; la <strong>gruesa</strong> es la calle que
                  toca repartir. Lo que ya caminaste se pone <strong>gris</strong> solo. Si una calle está cerrada, toca
                  «Ver todo mi territorio» para rodearla.
                </p>
              </details>

              <h3>Tus calles</h3>
              <ul className="lista-calles">
                {calles.map((c, i) => {
                  const pc = pctCalle(c);
                  return (
                    <li key={i}>
                      <span className={pc >= 70 ? 'hecha' : ''}>
                        {i + 1}. {c.nombre}
                      </span>
                      <span className="km">
                        {(c.metros / 1000).toFixed(2)} km · {pc >= 70 ? '✓' : Math.round(pc) + '%'}
                      </span>
                    </li>
                  );
                })}
              </ul>

              {fase === 'listo' && (
                <button className="boton primario grande" onClick={() => setFase('formulario')}>
                  ✓ Terminé mi recorrido
                </button>
              )}
              {fase === 'formulario' && (
                <>
                  <h3>¿Cuántos objetos entregaste?</h3>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    value={entregados}
                    onChange={(e) => setEntregados(e.target.value)}
                  />
                  <h3>Notas (opcional)</h3>
                  <textarea rows="2" value={notas} onChange={(e) => setNotas(e.target.value)} />
                  <div className="fila" style={{ marginTop: 10 }}>
                    <button className="boton exito" onClick={terminar} disabled={guardando}>
                      {guardando ? 'Guardando…' : 'Guardar reporte'}
                    </button>
                    <button className="boton suave" onClick={() => setFase('listo')}>
                      Volver
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {fase === 'terminado' && (
            <>
              <h2>✅ Recorrido registrado</h2>
              <div className="aviso">
                {estadoNube === 'subiendo' && '☁️ Enviando tu recorrido al coordinador…'}
                {estadoNube === 'ok' && '☁️ Tu recorrido ya le llegó al coordinador. No tienes que hacer nada más.'}
                {estadoNube === 'pendiente' && '📶 No hay señal: se envía solo en cuanto el teléfono tenga internet.'}
              </div>
              <div className="resumen-final">{resumen}</div>
              <div className="fila" style={{ marginTop: 10 }}>
                <button
                  className="boton suave"
                  onClick={() => window.open('https://wa.me/?text=' + encodeURIComponent(resumen), '_blank')}
                >
                  Enviar por WhatsApp
                </button>
                <button className="boton suave" onClick={copiarResumen}>
                  Copiar
                </button>
                <button
                  className="boton suave"
                  onClick={() => compartirGPX(reporteFinal)}
                  disabled={reporteFinal.recorridoReal.length < 2}
                >
                  Enviar recorrido (.gpx)
                </button>
              </div>
              <button className="boton primario grande" onClick={cerrarVista}>
                Listo
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
