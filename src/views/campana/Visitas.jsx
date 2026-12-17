// Lo que contestó la gente casa por casa, junto: mapa por cuadra y totales por
// colonia. Se captura en el recorrido (src/components/Visitas.jsx).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useRegistros } from '../../lib/registros.js';
import { dia, enDias, igual, normal, sinRepetir } from '../../lib/campana.js';
import {
  RESPUESTAS, ESCALA_SALDO, ESCALA_CASAS, casas, colorDe, contar, frase, juntar, vacia
} from '../../lib/visitas.js';
import { descargarExcel } from '../../lib/excel.js';
import { ringsBounds } from '../../lib/geo.js';
import { useMap } from '../../components/useMap.js';
import { useMiUbicacion } from '../../components/useMiUbicacion.js';
import AsaPanel from '../../components/AsaPanel.jsx';
import BarraVisitas from '../../components/BarraVisitas.jsx';
import { EstadoNube, Partes, PorPartes, useGuardar } from '../../components/campana.jsx';

const MODOS = [
  ['saldo', 'Cómo nos reciben'],
  ['pendientes', 'A dónde regresar'],
  ['indeciso', 'Indecisos']
];
const SIN_RESPUESTA = '#4a5563';
const pct = (a, b) => (b ? Math.round((100 * a) / b) + ' %' : '—');

export default function Visitas() {
  const mapaRef = useRef(null);
  const panelRef = useRef(null);
  const map = useMap(mapaRef);
  useMiUbicacion(map);
  const todas = useRegistros('visita');
  const g = useGuardar();
  const [plegado, setPlegado] = useState(false);
  const [modo, setModo] = useState('saldo');
  const [desde, setDesde] = useState('');
  const [brigada, setBrigada] = useState('');
  const [actividad, setActividad] = useState('');
  const [elegida, setElegida] = useState(null); // clave de cuadra
  const encuadrado = useRef(false);

  const brigadas = useMemo(() => sinRepetir(todas.map((v) => v.brigada)), [todas]);
  const actividades = useMemo(() => sinRepetir(todas.map((v) => v.actividad)), [todas]);
  const cuadras = useMemo(() => {
    const deQuien = todas.filter(
      (v) => (!brigada || igual(v.brigada, brigada)) && (!actividad || igual(v.actividad, actividad))
    );
    return [...juntar(deQuien, 'cuadra')]
      .map(([clave, vs]) => {
        const t = contar(vs.filter((v) => !desde || v.dia >= desde));
        // Lo que falta por tocar es lo de HOY, sin importar el periodo que se
        // esté viendo ni qué brigada alcanzó después a esa casa.
        t.pendientes = contar(todas.filter((v) => v.cuadra === clave)).pendientes;
        const ultima = vs.reduce((m, v) => (v.dia > m ? v.dia : m), '');
        return { ...vs[0], clave, t, ultima };
      })
      .filter((c) => !vacia(c.t));
  }, [todas, desde, brigada, actividad]);

  const sumar = (lista) => {
    const t = contar(lista.map((c) => c.t));
    t.pendientes = lista.reduce((s, c) => s + c.t.pendientes, 0);
    return t;
  };
  const total = useMemo(() => sumar(cuadras), [cuadras]);
  const colonias = useMemo(() => {
    const m = new Map();
    for (const c of cuadras) {
      const k = c.col || normal(c.colonia);
      if (!m.has(k)) m.set(k, { k, colonia: c.colonia, cuadras: [] });
      m.get(k).cuadras.push(c);
    }
    return [...m.values()].map((x) => ({ ...x, t: sumar(x.cuadras) })).sort((a, b) => b.t.contestaron - a.t.contestaron);
  }, [cuadras]);
  const porCasas = useMemo(
    () => (modo === 'saldo' ? [] : cuadras.filter((c) => c.t[modo] > 0).sort((a, b) => b.t[modo] - a.t[modo])),
    [cuadras, modo]
  );

  useEffect(() => {
    if (!map) return undefined;
    const capa = L.layerGroup().addTo(map);
    for (const c of modo === 'saldo' ? cuadras : porCasas) {
      const color =
        modo !== 'saldo' ? colorDe(ESCALA_CASAS, c.t[modo]) : c.t.saldo == null ? SIN_RESPUESTA : colorDe(ESCALA_SALDO, c.t.saldo);
      const marcada = c.clave === elegida;
      const tocar = () => {
        setElegida(c.clave);
        setPlegado(false);
        panelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      };
      // La línea oscura de abajo hace que los colores claros se vean sobre el mapa.
      L.polyline(c.linea, { color: marcada ? '#12305a' : '#333', weight: marcada ? 14 : 9, opacity: marcada ? 1 : 0.55 })
        .on('click', tocar)
        .addTo(capa);
      L.polyline(c.linea, {
        color,
        weight: 6,
        opacity: 1,
        dashArray: modo === 'saldo' && c.t.saldo == null ? '2 9' : null
      })
        .on('click', tocar)
        .addTo(capa);
    }
    return () => capa.remove();
  }, [map, cuadras, porCasas, modo, elegida]);

  const encuadrar = (lista) => map?.fitBounds(ringsBounds(lista.map((c) => c.linea)), { padding: [40, 40], maxZoom: 17 });
  useEffect(() => {
    if (!map || encuadrado.current || !cuadras.length) return;
    encuadrado.current = true;
    encuadrar(cuadras);
  }, [map, cuadras]);

  const ficha = cuadras.find((c) => c.clave === elegida);
  const excel = () =>
    g.intentar(() => {
      const fila = (t) => ({
        'A favor': t.favor,
        Indecisos: t.indeciso,
        'En contra': t.contra,
        Contestaron: t.contestaron,
        'No abrieron (falta regresar)': t.pendientes
      });
      return descargarExcel(`Visitas casa por casa ${dia()}`, [
        { nombre: 'Por colonia', filas: colonias.map((x) => ({ Colonia: x.colonia, Cuadras: x.cuadras.length, ...fila(x.t) })) },
        {
          nombre: 'Por cuadra',
          filas: cuadras.map((c) => ({
            Calle: c.calle,
            Colonia: c.colonia,
            Sección: c.seccion,
            ...fila(c.t),
            'Última visita': c.ultima,
            Ubicación: `https://www.google.com/maps?q=${c.clave}`
          }))
        }
      ]);
    });

  const cuadraRenglon = (c) => (
    <div className="renglon" key={c.clave}>
      <strong>{c.calle}</strong>
      <div className="tenue">
        {[c.colonia, c.seccion && `Sección ${c.seccion}`].filter(Boolean).join(' · ')}
      </div>
      <BarraVisitas t={c.t} />
      <div className="nota">Última visita: {new Date(c.ultima + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}</div>
      <div className="fila">
        <button
          className="boton suave mini"
          onClick={() => {
            setElegida(c.clave);
            encuadrar([c]);
          }}
        >
          📍 Ver
        </button>
        <a
          className="boton exito mini"
          href={`https://www.google.com/maps/dir/?api=1&destination=${c.clave}`}
          target="_blank"
          rel="noreferrer"
        >
          Cómo llegar
        </a>
        {c.clave === elegida && (
          <button className="boton suave mini" onClick={() => setElegida(null)}>
            Cerrar
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="contenido">
      <div className="mapa" ref={mapaRef} />
      <div className={'panel campana' + (plegado ? ' plegado' : '')} ref={panelRef}>
        <AsaPanel plegado={plegado} onCambiar={setPlegado} panelRef={panelRef} />
        <EstadoNube />
        {!todas.length ? (
          <>
            <h2>Todavía no hay visitas anotadas</h2>
            <p>
              Se anotan desde el recorrido: el brigadista abre su ruta, toca «🚪 Anotar qué contestan casa por casa» y da
              un toque por cada casa. Aquí se junta lo de todos los equipos.
            </p>
          </>
        ) : (
          <>
            {ficha && <div className="tarjeta">{cuadraRenglon(ficha)}</div>}
            <Partes opciones={MODOS} valor={modo} onCambiar={setModo} />
            <div className="dos">
              <select className="selector" value={desde} onChange={(e) => setDesde(e.target.value)} aria-label="Periodo">
                <option value="">Desde el principio</option>
                <option value={enDias(-29)}>Últimos 30 días</option>
                <option value={enDias(-6)}>Últimos 7 días</option>
                <option value={dia()}>Hoy</option>
              </select>
              {brigadas.length > 0 && (
                <select className="selector" value={brigada} onChange={(e) => setBrigada(e.target.value)} aria-label="Brigada">
                  <option value="">Todas las brigadas</option>
                  {brigadas.map((b) => <option key={b}>{b}</option>)}
                </select>
              )}
              {actividades.length > 1 && (
                <select className="selector" value={actividad} onChange={(e) => setActividad(e.target.value)} aria-label="Actividad">
                  <option value="">Todas las actividades</option>
                  {actividades.map((a) => <option key={a}>{a}</option>)}
                </select>
              )}
            </div>
            <div className="cifras">
              <div className="tarjeta"><span>Contestaron</span><strong>{total.contestaron.toLocaleString('es-MX')}</strong></div>
              {RESPUESTAS.filter((r) => r.id !== 'nadie').map((r) => (
                <div className="tarjeta" key={r.id}>
                  <span>{r.icono} {r.n}</span>
                  <strong>{pct(total[r.id], total.contestaron)}</strong>
                </div>
              ))}
              <div className="tarjeta"><span>🚪 Por regresar</span><strong>{total.pendientes.toLocaleString('es-MX')}</strong></div>
            </div>
            <ul className="leyenda">
              {(modo === 'saldo' ? ESCALA_SALDO : ESCALA_CASAS).map((e) => (
                <li key={e.texto}><span style={{ background: e.color }} />{e.texto}</li>
              ))}
              {modo === 'saldo' && <li><span style={{ background: SIN_RESPUESTA }} />Nadie ha abierto</li>}
            </ul>

            {modo === 'saldo' ? (
              <>
                <h2>Por colonia</h2>
                {!colonias.length && <p className="nota">No hay visitas con esos filtros.</p>}
                <PorPartes lista={colonias} de={20} key={'col' + desde + brigada + actividad}>
                  {(x) => (
                    <div className="renglon" key={x.k}>
                      <strong>{x.colonia || 'Sin colonia'}</strong>
                      <span className="tenue"> · {x.cuadras.length} {x.cuadras.length === 1 ? 'cuadra' : 'cuadras'}</span>
                      <BarraVisitas t={x.t} />
                      <div className="fila">
                        <button className="boton suave mini" onClick={() => encuadrar(x.cuadras)}>📍 Ver</button>
                      </div>
                    </div>
                  )}
                </PorPartes>
              </>
            ) : (
              <>
                <h2>
                  {modo === 'pendientes' ? 'Faltan por abrir' : 'Indecisos'}: {casas(total[modo])}
                </h2>
                {!porCasas.length && <p className="nota">No hay ninguna con esos filtros.</p>}
                <PorPartes lista={porCasas} de={20} key={modo + desde + brigada + actividad}>{cuadraRenglon}</PorPartes>
              </>
            )}
            {g.error}
            <button className="boton exito" onClick={excel} disabled={g.ocupado}>📊 Descargar Excel</button>
            <p className="nota">
              Cuenta lo que contestaron en las casas donde tocaron; no es una encuesta ni predice la votación. Se guarda por
              cuadra, sin nombres ni números de casa. «Por regresar» es lo que falta hoy en las cuadras que estás viendo.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
