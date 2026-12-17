// Resultados electorales 2024 en el mapa y, con ellos, a qué colonias conviene
// ir primero. Dos partes en la misma vista:
//   "Cómo se votó": las 428 secciones pintadas por ganador, por qué tan cerca
//     quedó nuestra fuerza, o por participación.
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
import { buscarColonias, cargarSecciones, cargarCatalogo, coloniaPorClave } from '../lib/colonias.js';
import {
  resultadoSeccion,
  resultadoPorClave,
  lugares,
  balance,
  participacion,
  COLOR_FUERZA,
  ESCALA_MARGEN,
  ESCALA_PARTICIPACION,
  colorMargen,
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
  const [aviso, setAviso] = useState('');

  const eleccion = d?.elecciones.find((e) => e.id === eleccionId);
  const mia = eleccion ? eleccion.fuerzas.findIndex((f) => f.id === fuerza) : -1;
  const modoReal = modo === 'margen' && mia < 0 ? 'ganador' : modo;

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
    resultadoPorClave(d, eleccion, elegida.k).then((r) => vivo && setFichaElegida({ k: elegida.k, r }));
    return () => {
      vivo = false;
    };
  }, [elegida, eleccion]);

  // --- capa de secciones ----------------------------------------------------
  const capaSecciones = useRef(null);
  const pintarRef = useRef(null);
  pintarRef.current = (s) => {
    const r = resultadoSeccion(d, eleccion, s);
    if (!r) return { color: '#ccc', texto: 'Sin resultado' };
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
  const actividades = useMemo(() => [...new Set(reportes.map(actividadDe))].sort(), [reportes]);
  const lista = useMemo(() => {
    if (!eleccion || mia < 0) return [];
    const avance = avancePorColonia(filtrar(reportes, { actividad }), d);
    return priorizar(d, eleccion, colonias, { mia, objetivo, orden, distrito, avance });
  }, [d, eleccion, mia, colonias, reportes, objetivo, orden, distrito, actividad]);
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
    const vieja = d.hijas[x.c.s]?.[0];
    return vieja
      ? `Distrito ${x.c.dl} · Esta sección es nueva: en 2024 era parte de la ${vieja}. Es el resultado de toda la ${vieja}.`
      : `Distrito ${x.c.dl} · Resultado oficial`;
  }

  const totalMunicipio = eleccion && {
    votos: eleccion.total.votos,
    otros: eleccion.total.otros,
    lista: eleccion.total.lista,
    total: eleccion.total.votos.reduce((a, b) => a + b, 0) + eleccion.total.otros
  };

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
              {d.elecciones.map((e) => (
                <option key={e.id} value={e.id}>{e.nombre}</option>
              ))}
            </select>
            <label className="etiqueta" htmlFor="res-fuerza">¿Con quién va tu campaña?</label>
            <select id="res-fuerza" className="selector" value={mia >= 0 ? fuerza : ''} onChange={(e) => elegirFuerza(e.target.value)}>
              <option value="">Elegir…</option>
              {eleccion.fuerzas.map((f) => (
                <option key={f.id} value={f.id}>{f.n}</option>
              ))}
            </select>

            {parte === 'mapa' && (
              <>
                <div className="fila modos" style={{ marginTop: 10 }}>
                  {[
                    ['margen', 'Ganamos o perdimos'],
                    ['ganador', 'Quién ganó'],
                    ['participacion', 'Cuánta gente votó']
                  ].map(([id, texto]) => (
                    <button
                      key={id}
                      className={'boton mini ' + (modoReal === id ? 'primario' : 'suave')}
                      disabled={id === 'margen' && mia < 0}
                      title={id === 'margen' && mia < 0 ? 'Primero elige con quién va tu campaña' : ''}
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
                  {modoReal === 'participacion' && ESCALA_PARTICIPACION.map((e) => <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>)}
                </ul>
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

            {elegida && fichaElegida?.k === elegida.k &&
              (fichaElegida.r ? (
                <FichaResultado titulo={elegida.c.n} nota={notaDe(elegida)} r={fichaElegida.r} eleccion={eleccion} mia={mia} estimado={!elegida.esSec}>
                  <button className="boton suave mini" style={{ marginTop: 8 }} onClick={() => setElegida(null)}>Cerrar</button>
                </FichaResultado>
              ) : (
                <div className="aviso">{elegida.c.n}: según el censo no vive nadie ahí, no hay votos que estimar.</div>
              ))}

            {parte === 'mapa' && !elegida && (
              <>
                <FichaResultado titulo="Todo Morelia" nota="Total oficial del municipio. Toca una sección en el mapa para ver la suya." r={totalMunicipio} eleccion={eleccion} mia={mia} />
                <p className="nota" style={{ marginTop: 10 }}>
                  Fuente: {d.fuente}. Los votos son de cada coalición completa. Los de casillas especiales cuentan en
                  el total, no en su sección.
                </p>
              </>
            )}

            {parte === 'prioridad' && mia < 0 && (
              <div className="aviso">Elige arriba con quién va tu campaña: la lista depende de dónde ganó y dónde perdió.</div>
            )}
            {parte === 'prioridad' && mia >= 0 && (
              <>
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
                        <span className="detalle">
                          Distrito {x.dl} · {n(x.c.v)} viviendas habitadas · {x.cubierto > 0 ? `cubierta al ${Math.round(100 * x.cubierto)} %` : 'sin visitar'}
                        </span>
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
                    Se descuenta lo que las brigadas ya caminaron. Son estimaciones con la votación de 2024 para ordenar el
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
