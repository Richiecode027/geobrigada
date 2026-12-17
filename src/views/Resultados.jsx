// Resultados electorales de 2015 a 2024 en el mapa y, con ellos, a qué colonias conviene
// ir primero. Dos partes en la misma vista:
//   "Cómo se votó": las 428 secciones pintadas por ganador, por qué tan cerca
//     quedó nuestra fuerza, si subió o bajó, cuántas veces ha ganado, o por
//     participación. Se elige la elección, y cada zona enseña su historia.
//   "A dónde ir": lista de colonias en orden de prioridad (src/lib/prioridad.js),
//     que se pueden planear o pasar al reparto entre brigadas.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMap } from '../components/useMap.js';
import { useMiUbicacion } from '../components/useMiUbicacion.js';
import useCapaDistritos from '../components/useCapaDistritos.js';
import { useDatosCampana } from '../components/useDatosCampana.js';
import AsaPanel from '../components/AsaPanel.jsx';
import FichaResultado from '../components/FichaResultado.jsx';
import BarraVisitas from '../components/BarraVisitas.jsx';
import { contar, juntar, vacia } from '../lib/visitas.js';
import { useRegistros } from '../lib/registros.js';
import HistorialVotos from '../components/HistorialVotos.jsx';
import { buscarColonias, cargarSecciones, cargarCatalogo, coloniaPorClave } from '../lib/colonias.js';
import {
  resultadoSeccion,
  resultadoPorClave,
  resultadoColonia,
  lugares,
  balance,
  participacion,
  miLugar,
  delMismoCargo,
  laAnterior,
  cambioSeccion,
  vecesQueGano,
  COLOR_FUERZA,
  ESCALA_MARGEN,
  ESCALA_PARTICIPACION,
  ESCALA_CAMBIO,
  ESCALA_VECES,
  colorMargen,
  colorCambio,
  colorVeces,
  colorParticipacion,
  cargarMiFuerza,
  guardarMiFuerza
} from '../lib/resultados.js';
import { priorizar, porQue, distritoDeColonia, OBJETIVOS, ORDENES } from '../lib/prioridad.js';
import { avancePorColonia, filtrar, actividadDe } from '../lib/avance.js';
import { cargarPlan, guardarPlan } from '../lib/storage.js';
import { ringsBounds } from '../lib/geo.js';

const DISTRITOS = [10, 11, 16, 17];
const n = (x) => Math.round(x).toLocaleString('es-MX');
// De más a menos prioridad: un solo tono, de oscuro a claro.
const TONOS = ['#0f4a96', '#1b64be', '#257de0', '#519ced', '#84b9f3'];
const tono = (i, total) => TONOS[Math.min(TONOS.length - 1, Math.floor((i * TONOS.length) / total))];

const escapar = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export default function Resultados({ onPlanear }) {
  const mapaRef = useRef(null);
  const panelRef = useRef(null);
  const map = useMap(mapaRef);
  useMiUbicacion(map);
  const { d, colonias, reportes, cargando, sinNube, error } = useDatosCampana();

  const [plegado, setPlegado] = useState(false);
  const [parte, setParte] = useState('mapa'); // 'mapa' | 'prioridad'
  const [eleccionId, setEleccionId] = useState('ayun24');
  const [fuerza, setFuerza] = useState(cargarMiFuerza);
  const [modo, setModo] = useState(() => (cargarMiFuerza() ? 'margen' : 'ganador'));
  const [verDistritos, setVerDistritos] = useState(true);
  useCapaDistritos(map, verDistritos);

  const [query, setQuery] = useState('');
  const [encontradas, setEncontradas] = useState(null);
  const [elegida, setElegida] = useState(null); // { k, n, r, vieja, rings }

  const [objetivo, setObjetivo] = useState('ambos');
  const [orden, setOrden] = useState('total');
  const [distrito, setDistrito] = useState('');
  const [actividad, setActividad] = useState('');
  const [cuantas, setCuantas] = useState(10);
  const [conPasadas, setConPasadas] = useState(false);
  const [aviso, setAviso] = useState('');

  // Lo que contestó la gente casa por casa, por colonia y por sección.
  const visitas = useRegistros('visita');
  const porZona = useMemo(() => {
    const m = new Map();
    for (const [k, vs] of juntar(visitas, 'col')) m.set(k, contar(vs));
    for (const [s, vs] of juntar(visitas, 'seccion')) m.set('S' + s, contar(vs));
    return m;
  }, [visitas]);
  const lasVisitas = (k) => {
    const t = porZona.get(k);
    return t && !vacia(t) ? (
      <span className="detalle visitas-zona">
        🚪 En las visitas:
        <BarraVisitas t={t} />
      </span>
    ) : null;
  };

  const eleccion = d?.elecciones.find((e) => e.id === eleccionId);
  const mia = miLugar(eleccion, fuerza);
  const anterior = eleccion ? laAnterior(d, eleccion) : null;
  const sePuede = {
    margen: mia >= 0,
    cambio: mia >= 0 && miLugar(anterior, fuerza) >= 0,
    veces: !!fuerza,
    ganador: true,
    participacion: true
  };
  const modoReal = sePuede[modo] ? modo : sePuede.margen ? 'margen' : 'ganador';
  // Con quién va la campaña se escoge de la boleta más reciente (la más larga).
  const opciones = useMemo(() => {
    const nuevas = d?.elecciones.filter((e) => e.anio === d.elecciones[0].anio) || [];
    return nuevas.reduce((a, e) => (e.fuerzas.length > a.length ? e.fuerzas : a), []);
  }, [d]);
  const anios = useMemo(() => [...new Set((d?.elecciones || []).map((e) => e.anio))], [d]);

  function elegirFuerza(id) {
    setFuerza(id);
    guardarMiFuerza(id);
    setModo(id ? 'margen' : 'ganador');
  }

  // --- elegir una zona (toque en el mapa, buscador o lista) -----------------
  async function elegir(k, encuadrar) {
    const esSec = /^S\d+$/.test(k);
    const [zona, cat] = await Promise.all([coloniaPorClave(k), esSec ? cargarSecciones() : cargarCatalogo()]);
    setElegida({ k, c: zona, rings: cat.polys[k], esSec });
    if (encuadrar && map) map.fitBounds(ringsBounds(cat.polys[k]), { padding: [40, 40], maxZoom: 16 });
  }
  const elegirRef = useRef(elegir);
  elegirRef.current = elegir;

  const [fichaElegida, setFichaElegida] = useState(null);
  useEffect(() => {
    if (!elegida || !eleccion) return setFichaElegida(null);
    let vivo = true;
    const todas = delMismoCargo(d, eleccion);
    Promise.all(todas.map((e) => resultadoPorClave(d, e, elegida.k))).then((rs) => {
      if (!vivo) return;
      const filas = todas.map((e, i) => ({ eleccion: e, r: rs[i] }));
      setFichaElegida({ k: elegida.k, id: eleccion.id, r: filas.find((f) => f.eleccion === eleccion).r, filas });
    });
    return () => {
      vivo = false;
    };
  }, [elegida, eleccion]);

  // --- capa de secciones ----------------------------------------------------
  const capaSecciones = useRef(null);
  const pintarRef = useRef(null);
  pintarRef.current = (s) => {
    const r = resultadoSeccion(d, eleccion, s);
    if (modoReal === 'veces') {
      const v = vecesQueGano(d, s, fuerza);
      return { color: colorVeces(v.de ? v.gano / v.de : 0), texto: `<strong>Sección ${s}</strong><br>Ganó ${v.gano} de ${v.de} elecciones` };
    }
    if (!r) return { color: '#ccc', texto: `<strong>Sección ${s}</strong><br>Sin dato: el tribunal anuló su casilla` };
    if (modoReal === 'cambio') {
      const c = cambioSeccion(d, eleccion, anterior, s, fuerza);
      if (c === null) return { color: '#ccc', texto: `<strong>Sección ${s}</strong><br>Sin dato para comparar` };
      return {
        color: colorCambio(c),
        texto: `<strong>Sección ${s}</strong><br>${c >= 0 ? 'Subió' : 'Bajó'} ${Math.abs(c).toFixed(1)} puntos desde ${anterior.anio}`
      };
    }
    const g = lugares(r)[0];
    const nombre = (i) => eleccion.fuerzas[i].n;
    const base = `<strong>Sección ${s}</strong><br>${escapar(nombre(g.i))} ${g.pct.toFixed(0)} %`;
    if (modoReal === 'participacion') {
      const p = participacion(r);
      return { color: colorParticipacion(p), texto: `<strong>Sección ${s}</strong><br>Votó el ${p.toFixed(0)} %` };
    }
    if (modoReal === 'margen') {
      const b = balance(r, mia);
      return {
        color: colorMargen(b.margen),
        texto: `<strong>Sección ${s}</strong><br>${b.margen >= 0 ? 'Ganó' : 'Perdió'} por ${Math.abs(b.margen).toFixed(1)} puntos`
      };
    }
    return { color: COLOR_FUERZA[eleccion.fuerzas[g.i].id], texto: base };
  };
  useEffect(() => {
    if (!map || !d || parte !== 'mapa') return;
    const g = L.layerGroup();
    let vivo = true;
    cargarSecciones().then(({ colonias: secciones, polys }) => {
      if (!vivo) return;
      for (const s of secciones) {
        const p = L.polygon(polys[s.k].map((r) => [r]), { weight: 1, color: '#fff', opacity: 0.9, fillOpacity: 0.6 });
        p.seccion = s.s;
        p.bindTooltip(() => pintarRef.current(s.s).texto, { sticky: true });
        p.on('click', () => elegirRef.current(s.k, false));
        g.addLayer(p);
      }
      g.addTo(map);
      capaSecciones.current = g;
      repintar();
    });
    return () => {
      vivo = false;
      g.remove();
      capaSecciones.current = null;
    };
  }, [map, d, parte]);
  function repintar() {
    capaSecciones.current?.eachLayer((p) => p.setStyle({ fillColor: pintarRef.current(p.seccion).color }));
  }
  useEffect(repintar, [modoReal, eleccionId, fuerza, d]);

  // Contorno de la zona elegida, encima de todo.
  useEffect(() => {
    if (!map || !elegida?.rings) return;
    const c = L.polygon(elegida.rings.map((r) => [r]), { color: '#1a1a2e', weight: 3, fill: false, interactive: false }).addTo(map);
    return () => c.remove();
  }, [map, elegida]);

  // --- prioridad ------------------------------------------------------------
  const pasadas = useMemo(
    () =>
      eleccion
        ? delMismoCargo(d, eleccion)
            .filter((e) => e.anio < eleccion.anio && miLugar(e, fuerza) >= 0)
            .map((e) => ({ eleccion: e, mia: miLugar(e, fuerza) }))
        : [],
    [d, eleccion, fuerza]
  );
  // "2015 ✕ · 2018 ✓…" de una colonia, de la más vieja a la elegida.
  function historia(c) {
    return [...pasadas].reverse().concat({ eleccion, mia }).map(({ eleccion: e, mia: i }) => {
      const r = resultadoColonia(d, e, c);
      return `${e.anio} ${r ? (balance(r, i).margen > 0 ? '✓' : '✕') : '—'}`;
    }).join(' · ');
  }
  const actividades = useMemo(() => [...new Set(reportes.map(actividadDe))].sort(), [reportes]);
  const lista = useMemo(() => {
    if (!eleccion || mia < 0) return [];
    const avance = avancePorColonia(filtrar(reportes, { actividad }), d);
    return priorizar(d, eleccion, colonias, { mia, objetivo, orden, distrito, avance, pasadas: conPasadas ? pasadas : [] });
  }, [d, eleccion, mia, colonias, reportes, objetivo, orden, distrito, actividad, conPasadas, pasadas]);
  const visibles = lista.slice(0, cuantas);
  const maxPuntos = visibles[0]?.puntos || 1;

  useEffect(() => {
    if (!map || !d || parte !== 'prioridad' || !visibles.length) return;
    const g = L.layerGroup();
    let vivo = true;
    cargarCatalogo().then(({ polys }) => {
      if (!vivo) return;
      const todos = [];
      visibles.forEach((x, i) => {
        const p = L.polygon(polys[x.c.k].map((r) => [r]), {
          color: '#fff',
          weight: 2,
          fillColor: tono(i, visibles.length),
          fillOpacity: 0.65
        });
        p.bindTooltip(`<strong>${i + 1}. ${escapar(x.c.n)}</strong>`, { sticky: true });
        p.on('click', () => elegirRef.current(x.c.k, false));
        g.addLayer(p);
        const mayor = polys[x.c.k].reduce((a, b) => (b.length > a.length ? b : a));
        g.addLayer(
          L.marker(L.polygon(mayor).getBounds().getCenter(), {
            interactive: false,
            icon: L.divIcon({ className: 'etiqueta-lugar', html: `<div>${i + 1}</div>`, iconSize: [24, 24], iconAnchor: [12, 12] })
          })
        );
        todos.push(...polys[x.c.k]);
      });
      g.addTo(map);
      map.fitBounds(ringsBounds(todos), { padding: [25, 25] });
    });
    return () => {
      vivo = false;
      g.remove();
    };
    // `lista` ya cambia con todos los filtros
  }, [map, d, parte, lista, cuantas]);

  function planear(x) {
    const plan = cargarPlan();
    onPlanear?.({ clave: x.c.k, nombre: x.c.n, campana: plan?.campana || '', actividad: actividad || plan?.actividad || '', brigada: '' });
  }

  function pasarABrigadas() {
    const plan = cargarPlan() || { campana: '', actividad: '', asignacion: {} };
    const pool = plan.pool || [];
    const yaEstan = new Set(pool.map((c) => c.k));
    const nuevas = visibles.filter((x) => !yaEstan.has(x.c.k)).map((x) => ({ k: x.c.k, n: x.c.n, v: x.c.v || 0 }));
    // Sin brigadas en el plan, la vista Brigadas pone las suyas de arranque.
    guardarPlan({ ...plan, pool: [...pool, ...nuevas] });
    setAviso(
      nuevas.length
        ? `Se agregaron ${nuevas.length} colonias a la pestaña Brigadas${pool.length ? ` (ya había ${pool.length})` : ''}. Ahí toca “Repartir”.`
        : 'Esas colonias ya estaban en la pestaña Brigadas.'
    );
  }
  useEffect(() => setAviso(''), [lista, cuantas]);

  // --- buscador -------------------------------------------------------------
  useEffect(() => {
    if (query.trim().length < 2) return setEncontradas(null);
    let vivo = true;
    const tid = setTimeout(() => buscarColonias(query).then((r) => vivo && setEncontradas(r)), 250);
    return () => {
      vivo = false;
      clearTimeout(tid);
    };
  }, [query]);

  // --- pedazos de pantalla --------------------------------------------------
  const nombreFuerza = (i) => eleccion.fuerzas[i].n;
  const ganadas = useMemo(() => {
    if (!eleccion) return [];
    const c = new Map();
    for (const s of d.porSeccion.keys()) {
      const r = resultadoSeccion(d, eleccion, s);
      if (r) c.set(lugares(r)[0].i, (c.get(lugares(r)[0].i) || 0) + 1);
    }
    return [...c].sort((a, b) => b[1] - a[1]);
  }, [d, eleccion]);

  function notaDe(x) {
    if (!x.esSec) {
      const dl = distritoDeColonia(d, x.k);
      return `Estimado con las secciones que le tocan (${(d.cruce[x.k] || []).map((s) => s[0]).join(', ')})${dl ? ` · Distrito ${dl}` : ''}`;
    }
    const vieja = d.hijas[eleccion.corte][x.c.s]?.[0];
    return vieja
      ? `Distrito ${x.c.dl} · Esta sección es nueva: en ${eleccion.anio} era parte de la ${vieja}. Es el resultado de toda la ${vieja}.`
      : `Distrito ${x.c.dl} · Resultado oficial`;
  }

  const totalDe = (e) => ({ ...e.total, total: e.total.votos.reduce((a, b) => a + b, 0) + e.total.otros });
  const historial = (filas) => <HistorialVotos filas={filas} fuerza={fuerza} actual={eleccionId} onElegir={setEleccionId} />;
  // Si los aliados cambiaron, parte de la subida o bajada es por ellos.
  const otrosAliados =
    modoReal === 'cambio' && nombreFuerza(mia) !== anterior.fuerzas[miLugar(anterior, fuerza)].n
      ? `Ojo: en ${anterior.anio} iba como ${anterior.fuerzas[miLugar(anterior, fuerza)].n} y en ${eleccion.anio} como ${nombreFuerza(mia)}. Parte del cambio es por los aliados.`
      : '';

  return (
    <div className="contenido">
      <div className="mapa" ref={mapaRef} />
      <div className={'panel' + (plegado ? ' plegado' : '')} ref={panelRef}>
        <AsaPanel plegado={plegado} onCambiar={setPlegado} panelRef={panelRef} />
        <div className="partes" role="tablist">
          <button role="tab" aria-selected={parte === 'mapa'} className={parte === 'mapa' ? 'activa' : ''} onClick={() => { setParte('mapa'); setElegida(null); }}>
            🗳️ Cómo se votó
          </button>
          <button role="tab" aria-selected={parte === 'prioridad'} className={parte === 'prioridad' ? 'activa' : ''} onClick={() => { setParte('prioridad'); setElegida(null); }}>
            🎯 A dónde ir
          </button>
        </div>

        {cargando && <p>Cargando resultados…</p>}
        {error && <div className="error">{error}</div>}

        {eleccion && (
          <>
            <label className="etiqueta" htmlFor="res-eleccion">Elección</label>
            <select id="res-eleccion" className="selector" value={eleccionId} onChange={(e) => setEleccionId(e.target.value)}>
              {anios.map((a) => (
                <optgroup key={a} label={String(a)}>
                  {d.elecciones.filter((e) => e.anio === a).map((e) => (
                    <option key={e.id} value={e.id}>{e.nombre}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {eleccion.nota && <p className="nota" style={{ margin: '4px 0 0' }}>{eleccion.nota}</p>}
            <label className="etiqueta" htmlFor="res-fuerza">¿Con quién va tu campaña?</label>
            <select id="res-fuerza" className="selector" value={opciones.some((f) => f.id === fuerza) ? fuerza : ''} onChange={(e) => elegirFuerza(e.target.value)}>
              <option value="">Elegir…</option>
              {opciones.map((f) => (
                <option key={f.id} value={f.id}>{f.n}</option>
              ))}
            </select>
            {fuerza && mia < 0 && <p className="nota" style={{ margin: '4px 0 0' }}>No compitió en esta elección.</p>}
            {mia >= 0 && eleccion.fuerzas[mia].id !== fuerza && (
              <p className="nota" style={{ margin: '4px 0 0' }}>En esta elección iba dentro de {nombreFuerza(mia)}.</p>
            )}

            {parte === 'mapa' && (
              <>
                <div className="fila modos" style={{ marginTop: 10 }}>
                  {[
                    ['margen', 'Ganamos o perdimos'],
                    ['cambio', 'Subimos o bajamos'],
                    ['veces', 'Cuántas veces ganamos'],
                    ['ganador', 'Quién ganó'],
                    ['participacion', 'Cuánta gente votó']
                  ].map(([id, texto]) => (
                    <button
                      key={id}
                      className={'boton mini ' + (modoReal === id ? 'primario' : 'suave')}
                      disabled={!sePuede[id]}
                      title={sePuede[id] ? '' : !fuerza ? 'Primero elige con quién va tu campaña' : 'No hay con qué comparar en esta elección'}
                      onClick={() => setModo(id)}
                    >
                      {texto}
                    </button>
                  ))}
                </div>
                <ul className="leyenda">
                  {modoReal === 'ganador' &&
                    ganadas.map(([i, cuantasSec]) => (
                      <li key={i}>
                        <span style={{ background: COLOR_FUERZA[eleccion.fuerzas[i].id] }} />
                        {nombreFuerza(i)}: ganó en {cuantasSec} secciones
                      </li>
                    ))}
                  {modoReal === 'margen' && ESCALA_MARGEN.map((e) => <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>)}
                  {modoReal === 'cambio' && ESCALA_CAMBIO.map((e) => <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>)}
                  {modoReal === 'veces' && ESCALA_VECES.map((e) => <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>)}
                  {modoReal === 'participacion' && ESCALA_PARTICIPACION.map((e) => <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>)}
                </ul>
                {modoReal === 'cambio' && <p className="nota">Comparado con {anterior.nombre.toLowerCase()}. {otrosAliados}</p>}
                {modoReal === 'veces' && (
                  <p className="nota">
                    Cuenta las {d.elecciones.length} elecciones de {anios[anios.length - 1]} a {anios[0]}: alcaldía, diputaciones y
                    gubernatura. Incluye las que ganó yendo en coalición.
                  </p>
                )}
                <button className="boton suave mini" onClick={() => setVerDistritos((v) => !v)}>
                  🗺️ {verDistritos ? 'Ocultar distritos' : 'Ver distritos'}
                </button>

                <label className="etiqueta" htmlFor="res-buscar">Buscar colonia o número de sección</label>
                <input id="res-buscar" type="text" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
                {encontradas?.length === 0 && <p className="nota">No se encontró.</p>}
                {encontradas?.map((x) => (
                  <div key={x.k} className="resultado" onClick={() => { setQuery(''); elegir(x.k, true); }}>
                    <strong>{x.n}</strong> · {x.t}
                    {x.tambien && <div className="alias-colonia">{x.tambien}</div>}
                  </div>
                ))}
              </>
            )}

            {elegida && fichaElegida?.k === elegida.k && fichaElegida.id === eleccionId &&
              (fichaElegida.r ? (
                <FichaResultado titulo={elegida.c.n} nota={notaDe(elegida)} r={fichaElegida.r} eleccion={eleccion} mia={mia} estimado={!elegida.esSec}>
                  {historial(fichaElegida.filas)}
                  {lasVisitas(elegida.k)}
                  <button className="boton suave mini" style={{ marginTop: 8 }} onClick={() => setElegida(null)}>Cerrar</button>
                </FichaResultado>
              ) : fichaElegida.filas.some((f) => f.r) ? (
                <div className="ficha-resultado">
                  <strong className="ficha-titulo">{elegida.c.n}</strong>
                  <p className="nota">Sin dato en esta elección: el tribunal anuló su casilla.</p>
                  {historial(fichaElegida.filas)}
                  <button className="boton suave mini" style={{ marginTop: 8 }} onClick={() => setElegida(null)}>Cerrar</button>
                </div>
              ) : (
                <div className="aviso">{elegida.c.n}: según el censo no vive nadie ahí, no hay votos que estimar.</div>
              ))}

            {parte === 'mapa' && !elegida && (
              <>
                <FichaResultado titulo="Todo Morelia" nota="Total oficial del municipio. Toca una sección en el mapa para ver la suya." r={totalDe(eleccion)} eleccion={eleccion} mia={mia}>
                  {historial(delMismoCargo(d, eleccion).map((e) => ({ eleccion: e, r: totalDe(e) })))}
                </FichaResultado>
                <p className="nota" style={{ marginTop: 10 }}>
                  Fuente: {d.fuente}. Los votos son de cada coalición completa. Los de casillas especiales cuentan en
                  el total, no en su sección.
                </p>
              </>
            )}

            {parte === 'prioridad' && mia < 0 && (
              <div className="aviso">
                {fuerza
                  ? 'Tu campaña no compitió en esta elección: elige otra para armar la lista.'
                  : 'Elige arriba con quién va tu campaña: la lista depende de dónde ganó y dónde perdió.'}
              </div>
            )}
            {parte === 'prioridad' && mia >= 0 && (
              <>
                {eleccion.anio < anios[0] && (
                  <div className="aviso">Estás usando la elección de {eleccion.anio}. Para decidir a dónde ir conviene la de {anios[0]}.</div>
                )}
                <div className="filtros">
                  <label>Qué buscas
                    <select className="selector" value={objetivo} onChange={(e) => setObjetivo(e.target.value)}>
                      {OBJETIVOS.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                    </select>
                  </label>
                  <label>Primero
                    <select className="selector" value={orden} onChange={(e) => setOrden(e.target.value)}>
                      {ORDENES.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                    </select>
                  </label>
                  <label>Distrito
                    <select className="selector" value={distrito} onChange={(e) => setDistrito(e.target.value)}>
                      <option value="">Todos</option>
                      {DISTRITOS.map((x) => <option key={x} value={x}>Distrito {x}</option>)}
                    </select>
                  </label>
                  {pasadas.length > 0 && (
                    <label>Elecciones que cuentan
                      <select className="selector" value={conPasadas ? 'varias' : 'una'} onChange={(e) => setConPasadas(e.target.value === 'varias')}>
                        <option value="una">Solo la de {eleccion.anio}</option>
                        <option value="varias">También las anteriores</option>
                      </select>
                    </label>
                  )}
                  {actividades.length > 1 && (
                    <label>Descontar lo ya hecho de
                      <select className="selector" value={actividad} onChange={(e) => setActividad(e.target.value)}>
                        <option value="">Todas las actividades</option>
                        {actividades.map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                {sinNube && <div className="aviso">No se pudo leer la nube: solo se descuenta lo hecho en este aparato.</div>}

                <h3>Conviene ir a estas {visibles.length}</h3>
                {visibles.map((x, i) => (
                  <div key={x.c.k} className={'prioridad' + (elegida?.k === x.c.k ? ' activa' : '')}>
                    <button className="prioridad-datos" onClick={() => elegir(x.c.k, true)}>
                      <span className="lugar">{i + 1}</span>
                      <span className="cuerpo">
                        <strong>{x.c.n}{x.c.k.startsWith('T') ? ' (tenencia)' : ''}</strong>
                        <span className="barra-prioridad"><span style={{ width: `${(100 * x.puntos) / maxPuntos}%` }} /></span>
                        <span className="detalle">
                          {[
                            objetivo !== 'mover' && x.convencer > 0 && `~${n(x.convencer)} por convencer`,
                            objetivo !== 'convencer' && x.mover > 0 && `~${n(x.mover)} afines que no votaron`
                          ].filter(Boolean).join(' · ')}
                        </span>
                        <span className="detalle">{porQue(x, nombreFuerza(x.b.rival))}</span>
                        {pasadas.length > 0 && <span className="detalle">Ganamos: {historia(x.c)}</span>}
                        <span className="detalle">
                          Distrito {x.dl} · {n(x.c.v)} viviendas habitadas · {x.cubierto > 0 ? `cubierta al ${Math.round(100 * x.cubierto)} %` : 'sin visitar'}
                        </span>
                        {lasVisitas(x.c.k)}
                      </span>
                    </button>
                    <button className="boton exito mini" onClick={() => planear(x)}>Planear ▸</button>
                  </div>
                ))}
                {!visibles.length && <p>No queda ninguna colonia con esos filtros.</p>}
                <div className="fila">
                  {lista.length > cuantas && (
                    <button className="boton suave" onClick={() => setCuantas((c) => c + 10)}>Ver 10 más</button>
                  )}
                  {cuantas > 10 && <button className="boton suave" onClick={() => setCuantas(10)}>Solo 10</button>}
                  {visibles.length > 0 && (
                    <button className="boton primario" onClick={pasarABrigadas}>Pasar estas {visibles.length} a Brigadas</button>
                  )}
                </div>
                {aviso && <div className="aviso">{aviso}</div>}
                <details className="explicacion">
                  <summary>¿Cómo se calcula?</summary>
                  <p>
                    <strong>Por convencer:</strong> quienes votaron por otros. Cuentan más donde la votación quedó cerrada,
                    y nada donde hubo 25 puntos o más de diferencia.
                  </p>
                  <p>
                    <strong>Afines que no votaron:</strong> los que se quedaron en su casa, por el porcentaje que sacó{' '}
                    {nombreFuerza(mia)} ahí.
                  </p>
                  <p>
                    <strong>También las anteriores:</strong> promedia qué tan cerrada quedó cada vez; las recientes pesan más.
                    Sirve para encontrar las colonias que siempre están en disputa. Ojo: los aliados cambian de una elección a otra.
                  </p>
                  <p>
                    Lo que contestan en las visitas se enseña junto a cada colonia, pero no cambia el orden: son pocas casas y
                    moverían la lista por casualidad. Se descuenta lo que las brigadas ya caminaron. Son estimaciones con la votación de {eleccion.anio} para ordenar el
                    trabajo; no predicen la elección. “Donde rinde más cada casa” deja fuera colonias de menos de 100 viviendas.
                  </p>
                </details>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
