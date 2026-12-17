// Tablero del coordinador: cómo va la campaña contra la meta, por brigada y
// por distrito, con el reporte de la semana en PDF o Excel.
import React, { useEffect, useMemo, useState } from 'react';
import { useDatosCampana } from '../components/useDatosCampana.js';
import { cargarPlan } from '../lib/storage.js';
import {
  actividadDe,
  cargarMeta,
  guardarMeta,
  inicioDeSemana,
  masDias,
  nombreSemana,
  diaCorto
} from '../lib/avance.js';
import { calcularTablero, planAplica, nombreAlcance } from '../lib/tablero.js';
import {
  descargarPdf,
  descargarExcel,
  fraseRitmo,
  notaAMano,
  numero as n,
  porciento as p,
  parte
} from '../lib/reporteSemanal.js';

const SEMANAS_ATRAS = 12;

function Medidor({ valor, etiqueta }) {
  return (
    <span className="medidor" role="img" aria-label={etiqueta}>
      <span style={{ width: `${Math.min(100, Math.max(0, valor))}%` }} />
    </span>
  );
}

function GraficaSemanas({ semanas }) {
  const max = Math.max(...semanas.map((s) => s.nuevas));
  if (!(max > 0)) {
    return <p className="nota">Aquí se verán las viviendas cubiertas cada semana en cuanto haya recorridos.</p>;
  }
  const mayor = semanas.findIndex((s) => s.nuevas === max);
  return (
    <div className="grafica-semanas" role="list" aria-label="Viviendas cubiertas por semana">
      {semanas.map((s, i) => {
        const texto = `${nombreSemana(s.lunes)}: ${n(s.nuevas)} viviendas`;
        // Solo la semana más alta y la última llevan su número; las demás, al tocarlas.
        const conNumero = i === mayor || i === semanas.length - 1;
        return (
          <div key={i} role="listitem" tabIndex={0} aria-label={texto} className="columna">
            <span className="area">
              <span className="valor">{conNumero ? n(s.nuevas) : ''}</span>
              <span className="fuste" style={{ height: `calc((100% - 18px) * ${s.nuevas / max})` }} />
            </span>
            <span className="pie">{diaCorto(s.lunes)}</span>
            <span className="globo">{texto}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function Tablero() {
  const { d, colonias, reportes, cargando, sinNube, error } = useDatosCampana();
  const [plan] = useState(cargarPlan);
  const [meta, setMeta] = useState(cargarMeta);
  const [campana, setCampana] = useState('');
  const [actividad, setActividad] = useState('');
  const [atras, setAtras] = useState(0); // cuántas semanas hacia atrás
  const [bajando, setBajando] = useState('');
  const [fallo, setFallo] = useState('');

  const campanas = useMemo(
    () => [...new Set(reportes.map((r) => r.campana).filter(Boolean))].sort(),
    [reportes]
  );
  const actividades = useMemo(() => [...new Set(reportes.map(actividadDe))].sort(), [reportes]);

  // Si hay colonias repartidas en Brigadas, esa es la meta mientras no se elija otra.
  const hayPlan = planAplica(plan, { campana, actividad });
  const elegido = meta.alcance && (meta.alcance !== 'plan' || hayPlan) ? meta.alcance : null;
  const alcance = elegido || (hayPlan ? 'plan' : 'todo');
  function cambiarMeta(cambio) {
    const m = { ...meta, ...cambio };
    setMeta(m);
    guardarMeta(m);
  }

  const semanas = useMemo(
    () => Array.from({ length: SEMANAS_ATRAS }, (_, i) => masDias(inicioDeSemana(), -7 * i)),
    []
  );
  const t = useMemo(
    () =>
      d &&
      calcularTablero({
        d,
        colonias,
        reportes,
        plan,
        filtros: { campana, actividad },
        alcance,
        limite: meta.limite || '',
        lunes: semanas[atras]
      }),
    [d, colonias, reportes, plan, campana, actividad, alcance, meta.limite, atras, semanas]
  );

  useEffect(() => setFallo(''), [t]);
  async function bajar(tipo, fn) {
    setBajando(tipo);
    setFallo('');
    try {
      await fn(t, plan);
    } catch (e) {
      setFallo('No se pudo hacer el reporte: ' + e.message);
    }
    setBajando('');
  }

  if (error) return <div className="tablero"><div className="error">{error}</div></div>;
  if (cargando || !t) return <div className="tablero"><p>Cargando avance…</p></div>;

  const cuando = atras === 0 ? 'esta semana' : 'esa semana';
  return (
    <div className="tablero">
      <div className="tablero-filtros">
        <label>
          Meta
          <select className="selector" value={alcance} onChange={(e) => cambiarMeta({ alcance: e.target.value })}>
            {hayPlan && <option value="plan">{nombreAlcance('plan', plan)}</option>}
            <option value="todo">Todo Morelia</option>
            {[10, 11, 16, 17].map((x) => (
              <option key={x} value={String(x)}>Distrito {x}</option>
            ))}
          </select>
        </label>
        <label>
          Fecha límite
          <input
            type="date"
            className="selector"
            value={meta.limite || ''}
            onChange={(e) => cambiarMeta({ limite: e.target.value })}
          />
        </label>
        <label>
          Semana
          <select className="selector" value={atras} onChange={(e) => setAtras(Number(e.target.value))}>
            {semanas.map((s, i) => (
              <option key={i} value={i}>
                {i === 0 ? 'Esta semana' : i === 1 ? 'La semana pasada' : nombreSemana(s)}
              </option>
            ))}
          </select>
        </label>
        {campanas.length > 0 && (
          <label>
            Campaña
            <select className="selector" value={campana} onChange={(e) => setCampana(e.target.value)}>
              <option value="">Todas</option>
              {campanas.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        {actividades.length > 1 && (
          <label>
            Actividad
            <select className="selector" value={actividad} onChange={(e) => setActividad(e.target.value)}>
              <option value="">Todas</option>
              {actividades.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        )}
      </div>

      {sinNube && (
        <div className="aviso">No se pudo leer la nube: solo se ve lo reportado en este aparato.</div>
      )}
      {!reportes.length && !sinNube && (
        <div className="aviso">
          Todavía no hay recorridos reportados. El avance empieza a contar cuando las brigadas terminen su primera ruta.
        </div>
      )}

      <section className="tarjeta principal">
        <h2>Avance de la meta</h2>
        <div className="cifra">{p(t.porcentaje)}</div>
        <Medidor valor={t.porcentaje} etiqueta={`Avance ${p(t.porcentaje)}`} />
        <p>
          <strong>{n(t.cubiertas)}</strong> de {n(t.totalMeta)} viviendas habitadas. Faltan {n(t.faltan)}.
        </p>
        <p className="tenue">{fraseRitmo(t)}</p>
      </section>

      <div className="cifras">
        <div className="tarjeta">
          <span>Viviendas cubiertas {cuando}</span>
          <strong>{n(t.nuevas)}</strong>
        </div>
        <div className="tarjeta">
          <span>Colonias terminadas</span>
          <strong>{n(t.colonias.terminadas)} <small>de {n(t.colonias.total)}</small></strong>
          <span>{n(t.colonias.empezadas)} {t.colonias.empezadas === 1 ? 'empezada' : 'empezadas'}</span>
        </div>
        <div className="tarjeta">
          <span>Entregados {cuando}</span>
          <strong>{n(t.semana.entregados)}</strong>
          <span>{n(t.acumulado.entregados)} en total</span>
        </div>
        <div className="tarjeta">
          <span>Km caminados {cuando}</span>
          <strong>{t.semana.km.toFixed(1)}</strong>
          <span>{t.acumulado.km.toFixed(1)} en total</span>
        </div>
      </div>

      <section className="tarjeta">
        <h2>Viviendas cubiertas por semana</h2>
        <GraficaSemanas semanas={t.semanas} />
      </section>

      <section className="tarjeta">
        <h2>Por brigada</h2>
        {t.porBrigada.length > 0 ? (
          <div className="tabla-ancha">
            <table className="tabla-avance">
              <thead>
                <tr>
                  <th>Brigada</th>
                  <th>Avance de lo asignado</th>
                  <th className="num">Viviendas {cuando}</th>
                  <th className="num">Viviendas total</th>
                  <th className="num">Km total</th>
                  <th className="num">Entregados total</th>
                </tr>
              </thead>
              <tbody>
                {t.porBrigada.map((b) => {
                  const avance = parte(b.cubiertasAsignadas, b.asignadas);
                  return (
                    <tr key={b.nombre}>
                      <th scope="row">{b.nombre}</th>
                      <td>
                        {b.asignadas ? (
                          <span className="con-medidor">
                            <Medidor valor={avance} etiqueta={`${b.nombre}: ${p(avance)}`} />
                            {p(avance)} <small className="tenue">de {n(b.asignadas)}</small>
                          </span>
                        ) : (
                          <span className="tenue">Sin colonias asignadas</span>
                        )}
                      </td>
                      <td className="num">{n(b.nuevas)}</td>
                      <td className="num">{n(b.cubiertas)}</td>
                      <td className="num">{b.acumulado.km.toFixed(1)}</td>
                      <td className="num">{n(b.acumulado.entregados)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="nota">Todavía ninguna brigada ha reportado.</p>
        )}
        {!t.conPlan && (
          <p className="nota">
            Reparte colonias en la pestaña Brigadas para ver el avance de cada una contra lo que le toca.
          </p>
        )}
      </section>

      <section className="tarjeta">
        <h2>Por distrito</h2>
        <div className="tabla-ancha">
          <table className="tabla-avance">
            <thead>
              <tr>
                <th>Distrito</th>
                <th>Avance</th>
                <th className="num">Viviendas {cuando}</th>
                <th className="num">Cubiertas</th>
                <th className="num">Meta</th>
                <th className="num">Colonias terminadas</th>
              </tr>
            </thead>
            <tbody>
              {t.porDistrito.map((x) => {
                const avance = parte(x.cubiertas, x.meta);
                return (
                  <tr key={x.distrito ?? 'sin'}>
                    <th scope="row">{x.distrito ? `Distrito ${x.distrito}` : 'Sin distrito'}</th>
                    <td>
                      <span className="con-medidor">
                        <Medidor valor={avance} etiqueta={`Avance ${p(avance)}`} />
                        {p(avance)}
                      </span>
                    </td>
                    <td className="num">{n(x.nuevas)}</td>
                    <td className="num">{n(x.cubiertas)}</td>
                    <td className="num">{n(x.meta)}</td>
                    <td className="num">{x.terminadas} de {x.colonias}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="tarjeta">
        <h2>Reporte de la semana {nombreSemana(t.lunes)}</h2>
        <div className="fila">
          <button className="boton primario" disabled={Boolean(bajando)} onClick={() => bajar('pdf', descargarPdf)}>
            {bajando === 'pdf' ? 'Haciendo…' : '📄 Descargar PDF'}
          </button>
          <button className="boton exito" disabled={Boolean(bajando)} onClick={() => bajar('xlsx', descargarExcel)}>
            {bajando === 'xlsx' ? 'Haciendo…' : '📊 Descargar Excel'}
          </button>
        </div>
        {fallo && <div className="error">{fallo}</div>}
        <p className="nota">El PDF es el resumen para mandar. El Excel trae además cada colonia y cada recorrido.</p>
      </section>

      <p className="nota">
        Viviendas cubiertas = viviendas habitadas de la colonia (Censo 2020) por la parte de su ruta que reportaron las
        brigadas. Una colonia cuenta como terminada desde el 80 %. La meta y la fecha se guardan en este aparato.
        {notaAMano(t)}
      </p>
    </div>
  );
}
