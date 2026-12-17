// Personal: quién es quién, pasar lista, y días, horas y km de cada uno.
import React, { useMemo, useState } from 'react';
import { guardar, borrar, useRegistros } from '../../lib/registros.js';
import {
  brigadasConocidas, cuando, dia, firma, hora, horasDe, igual, jornadasAqui, normal, numero, olvidoSalida,
  resumenPersonal, telefono10
} from '../../lib/campana.js';
import { inicioDeSemana, masDias, nombreSemana } from '../../lib/avance.js';
import { idDispositivo } from '../../lib/dispositivo.js';
import { obtenerPosicionActual } from '../../lib/gps.js';
import { descargarExcel } from '../../lib/excel.js';
import {
  Campo, Contacto, EstadoNube, Partes, PorPartes, Quitar, Sugerido, Yo, useGuardar
} from '../../components/campana.jsx';

function PasarLista({ personas, asistencias }) {
  const abiertas = asistencias.filter((a) => !a.salida && !olvidoSalida(a));
  const dentro = new Set(abiertas.map((a) => a.persona));
  const mias = jornadasAqui(abiertas);
  const [marcadas, setMarcadas] = useState([]);
  const [buscar, setBuscar] = useState('');
  const g = useGuardar();
  const libres = personas.filter(
    (p) => !dentro.has(p.id) && normal(`${p.nombre} ${p.brigada}`).includes(normal(buscar))
  );

  async function entrar() {
    const entrada = new Date().toISOString();
    const ok = await g.intentar(async () => {
      // La hora cuenta aunque el GPS no responda: la ubicación es un extra.
      const pos = await obtenerPosicionActual(8000).catch(() => null);
      for (const p of personas.filter((x) => marcadas.includes(x.id))) {
        await guardar('asistencia', {
          persona: p.id,
          nombre: p.nombre,
          brigada: p.brigada || '',
          entrada,
          salida: null,
          lat: pos?.lat ?? null,
          lng: pos?.lng ?? null,
          aparato: idDispositivo(),
          ...firma()
        });
      }
    });
    if (ok) setMarcadas([]);
  }
  const salir = (lista) =>
    g.intentar(async () => {
      const salida = new Date().toISOString();
      for (const a of lista) await guardar('asistencia', { salida }, a.id);
    });

  return (
    <>
      {mias.length > 0 && (
        <section className="tarjeta">
          <h2>En jornada desde este aparato</h2>
          {mias.map((a) => (
            <div className="renglon en-linea" key={a.id}>
              <span>
                <strong>{a.nombre}</strong> <span className="tenue">desde las {hora(a.entrada)}</span>
              </span>
              <button className="boton suave mini" disabled={g.ocupado} onClick={() => salir([a])}>
                Marcar salida
              </button>
            </div>
          ))}
          <button className="boton primario ancho" disabled={g.ocupado} onClick={() => salir(mias)}>
            Terminar la jornada de todos
          </button>
          <p className="nota">Los recorridos que termines en este aparato se les apuntan a ellos.</p>
        </section>
      )}
      <section className="tarjeta">
        <h2>Marcar entrada</h2>
        {personas.length === 0 && <p className="nota">Primero agrega a tu gente en la parte «Personas».</p>}
        {personas.length > 8 && (
          <input
            type="text"
            placeholder="Buscar por nombre o brigada"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
        )}
        <PorPartes lista={libres} key={buscar}>
          {(p) => (
            <label className="casilla" key={p.id}>
              <input
                type="checkbox"
                checked={marcadas.includes(p.id)}
                onChange={(e) =>
                  setMarcadas(e.target.checked ? [...marcadas, p.id] : marcadas.filter((x) => x !== p.id))
                }
              />
              <span>
                {p.nombre} <span className="tenue">{p.brigada}</span>
              </span>
            </label>
          )}
        </PorPartes>
        {g.error}
        {personas.length > 0 && (
          <button className="boton exito ancho" disabled={g.ocupado || !marcadas.length} onClick={entrar}>
            {g.ocupado ? 'Guardando…' : `Marcar entrada${marcadas.length ? ` (${marcadas.length})` : ''}`}
          </button>
        )}
      </section>
      <section className="tarjeta">
        <h2>Trabajando ahora: {abiertas.length}</h2>
        {abiertas.map((a) => (
          <div key={a.id} className="tenue">
            {a.nombre}
            {a.brigada && ` · ${a.brigada}`} · desde las {hora(a.entrada)}
          </div>
        ))}
      </section>
    </>
  );
}

const VACIA = { nombre: '', telefono: '', brigada: '' };

function Personas({ personas }) {
  const [f, setF] = useState(null);
  const g = useGuardar();
  const repetida = f && personas.find((p) => p.id !== f.id && igual(p.nombre, f.nombre));
  const telMalo = f && telefono10(f.telefono).length % 10 !== 0;
  async function enviar(e) {
    e.preventDefault();
    const datos = { nombre: f.nombre.trim(), telefono: f.telefono.trim(), brigada: f.brigada.trim() };
    // Al agregar se queda abierto con la misma brigada, para dar de alta a varios seguidos.
    if (await g.intentar(() => guardar('persona', datos, f.id))) {
      setF(f.id ? null : { ...VACIA, brigada: datos.brigada });
    }
  }
  return (
    <>
      {!f ? (
        <button className="boton primario ancho" onClick={() => setF(VACIA)}>
          ➕ Agregar persona
        </button>
      ) : (
        <form className="tarjeta" onSubmit={enviar}>
          <h2>{f.id ? 'Corregir datos' : 'Agregar persona'}</h2>
          <Campo titulo="Nombre">
            <input type="text" value={f.nombre} autoFocus onChange={(e) => setF({ ...f, nombre: e.target.value })} />
          </Campo>
          <div className="dos">
            <Campo titulo="Teléfono">
              <input
                type="text"
                inputMode="tel"
                value={f.telefono}
                onChange={(e) => setF({ ...f, telefono: e.target.value })}
              />
            </Campo>
            <Campo titulo="Brigada">
              <Sugerido
                opciones={brigadasConocidas(personas)}
                value={f.brigada}
                onChange={(e) => setF({ ...f, brigada: e.target.value })}
              />
            </Campo>
          </div>
          {repetida && <div className="aviso">Ya hay alguien con ese nombre.</div>}
          <div className="fila">
            <button className="boton primario" disabled={g.ocupado || !f.nombre.trim() || telMalo}>
              Guardar
            </button>
            <button type="button" className="boton suave" onClick={() => setF(null)}>
              Cerrar
            </button>
          </div>
        </form>
      )}
      {g.error}
      <section className="tarjeta">
        <h2>
          {numero(personas.length)} {personas.length === 1 ? 'persona' : 'personas'}
        </h2>
        <PorPartes lista={[...personas].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))}>
          {(p) => (
            <div className="renglon" key={p.id}>
              <div>
                <strong>{p.nombre}</strong>
                <div className="tenue">{[p.brigada, p.telefono].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="fila">
                <Contacto telefono={p.telefono} />
                <button className="boton suave mini" onClick={() => setF({ ...VACIA, ...p })}>
                  Editar
                </button>
                <Quitar onQuitar={() => g.intentar(() => borrar('persona', p.id))} />
              </div>
            </div>
          )}
        </PorPartes>
      </section>
    </>
  );
}

function Horas({ personas, asistencias, recorridos }) {
  const [atras, setAtras] = useState('0'); // semanas hacia atrás, o 'todo'
  const g = useGuardar();
  const [desde, hasta] = useMemo(() => {
    if (atras === 'todo') return [null, null];
    const lunes = masDias(inicioDeSemana(), -7 * Number(atras));
    return [lunes, masDias(lunes, 7)];
  }, [atras]);
  const filas = useMemo(
    () =>
      resumenPersonal(personas, asistencias, recorridos, desde, hasta).sort((a, b) => b.horas - a.horas || b.km - a.km),
    [personas, asistencias, recorridos, desde, hasta]
  );
  const enPeriodo = asistencias.filter(
    (a) => !desde || (Date.parse(a.entrada) >= +desde && Date.parse(a.entrada) < +hasta)
  );
  // Corregir una jornada a la que se le olvidó la salida.
  function ponerSalida(a, horaTexto) {
    if (!horaTexto) return;
    const s = new Date(`${dia(a.entrada)}T${horaTexto}`);
    if (+s < Date.parse(a.entrada)) s.setDate(s.getDate() + 1); // acabó pasada la medianoche
    g.intentar(() => guardar('asistencia', { salida: s.toISOString() }, a.id));
  }
  const excel = () =>
    g.intentar(() =>
      descargarExcel(`Personal ${dia()}`, [
        {
          nombre: 'Resumen',
          filas: filas.map((f) => ({
            Persona: f.nombre, Brigada: f.brigada, Días: f.dias, Horas: +f.horas.toFixed(2), Km: +f.km.toFixed(2),
            Entregados: f.entregados, Recorridos: f.salidas
          }))
        },
        {
          nombre: 'Jornadas',
          filas: enPeriodo.map((a) => ({
            Persona: a.nombre, Brigada: a.brigada, Entrada: new Date(a.entrada), Salida: a.salida ? new Date(a.salida) : '',
            Horas: +horasDe(a).toFixed(2)
          }))
        }
      ])
    );
  return (
    <>
      <section className="tarjeta">
        <select className="selector" value={atras} onChange={(e) => setAtras(e.target.value)} aria-label="Periodo">
          <option value="0">Esta semana</option>
          <option value="1">La semana pasada</option>
          {[2, 3, 4, 5, 6, 7].map((n) => (
            <option key={n} value={n}>
              {nombreSemana(masDias(inicioDeSemana(), -7 * n))}
            </option>
          ))}
          <option value="todo">Desde el principio</option>
        </select>
        <div className="tabla-ancha">
          <table className="tabla-avance">
            <thead>
              <tr>
                <th>Persona</th>
                <th className="num">Días</th>
                <th className="num">Horas</th>
                <th className="num">Km</th>
                <th className="num">Entregó</th>
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id}>
                  <th scope="row">
                    {f.nombre}
                    {f.olvidos > 0 && <span className="mal"> *</span>}
                  </th>
                  <td className="num">{f.dias}</td>
                  <td className="num">{f.horas.toFixed(1)}</td>
                  <td className="num">{f.km.toFixed(1)}</td>
                  <td className="num">{numero(f.entregados)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filas.some((f) => f.olvidos > 0) && (
          <p className="nota">
            <span className="mal">*</span> Tiene jornadas sin salida marcada; esas horas no se cuentan. Corrígelas abajo.
          </p>
        )}
        <p className="nota">Si salen varios juntos, a cada uno se le apuntan los km y lo entregado por el equipo.</p>
        {g.error}
      </section>
      <section className="tarjeta">
        <h2>Jornadas</h2>
        {enPeriodo.length === 0 && <p className="nota">No hay jornadas en este periodo.</p>}
        <PorPartes lista={enPeriodo} de={20} key={atras}>
          {(a) => (
            <div className="renglon" key={a.id}>
              <div>
                <strong>{a.nombre}</strong>
                <div className={olvidoSalida(a) ? 'mal' : 'tenue'}>
                  {cuando(a.entrada)} – {a.salida ? hora(a.salida) : olvidoSalida(a) ? 'no marcó salida' : 'trabajando'}
                  {horasDe(a) > 0 && ` · ${horasDe(a).toFixed(1)} h`}
                </div>
              </div>
              <div className="fila">
                {olvidoSalida(a) && (
                  <input
                    type="time"
                    className="selector corto"
                    aria-label={`Hora de salida de ${a.nombre}`}
                    onBlur={(e) => ponerSalida(a, e.target.value)}
                  />
                )}
                <Quitar onQuitar={() => g.intentar(() => borrar('asistencia', a.id))} />
              </div>
            </div>
          )}
        </PorPartes>
      </section>
      <button className="boton exito" disabled={!filas.length} onClick={excel}>
        📊 Descargar Excel
      </button>
    </>
  );
}

export default function Personal() {
  const personas = useRegistros('persona');
  const asistencias = useRegistros('asistencia');
  const recorridos = useRegistros('recorrido');
  const [parte, setParte] = useState('lista');
  return (
    <div className="tablero campana">
      <Partes
        valor={parte}
        onCambiar={setParte}
        opciones={[
          ['lista', 'Pasar lista'],
          ['horas', 'Horas y km'],
          ['personas', 'Personas']
        ]}
      />
      {parte === 'lista' && <Yo />}
      <EstadoNube />
      {parte === 'lista' && <PasarLista personas={personas} asistencias={asistencias} />}
      {parte === 'horas' && <Horas personas={personas} asistencias={asistencias} recorridos={recorridos} />}
      {parte === 'personas' && <Personas personas={personas} />}
    </div>
  );
}
