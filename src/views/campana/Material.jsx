// Material: qué llegó, a quién se le dio, cuánto repartió y cuánto queda.
import React, { useEffect, useMemo, useState } from 'react';
import { guardar, borrar, useRegistros } from '../../lib/registros.js';
import {
  CLASES_MATERIAL, brigadasConocidas, dia, fechaLarga, firma, numero, saldos, sinRepetir
} from '../../lib/campana.js';
import { cargarTodosLosReportes } from '../../lib/avance.js';
import { cargarActividades } from '../../lib/storage.js';
import { descargarExcel } from '../../lib/excel.js';
import { Campo, EstadoNube, Fichas, PorPartes, Quitar, Sugerido, Yo, useGuardar } from '../../components/campana.jsx';

const nombreClase = (id) => CLASES_MATERIAL.find((c) => c.id === id)?.n || id;

export default function Material() {
  const movimientos = useRegistros('material');
  const personas = useRegistros('persona');
  const [reportes, setReportes] = useState([]);
  const [sinNube, setSinNube] = useState(false);
  const [f, setF] = useState(null);
  const g = useGuardar();
  useEffect(() => {
    cargarTodosLosReportes().then((r) => {
      setReportes(r.reportes);
      setSinNube(r.sinNube);
    });
  }, []);
  const { materiales, sinMaterial } = useMemo(() => saldos(movimientos, reportes), [movimientos, reportes]);
  const nombres = sinRepetir([...materiales.map((m) => m.nombre), ...cargarActividades()]);
  const brigadas = brigadasConocidas(personas);
  const pideBrigada = f && f.clase !== 'entrada';
  const faltaBrigada = f && (f.clase === 'entrega' || f.clase === 'devolucion') && !f.brigada.trim();
  const poner = (c) => setF({ ...f, ...c });

  async function enviar(e) {
    e.preventDefault();
    const datos = {
      ...f,
      material: f.material.trim(),
      brigada: pideBrigada ? f.brigada.trim() : '',
      cantidad: Number(f.cantidad),
      ...firma()
    };
    if (await g.intentar(() => guardar('material', datos))) setF(null);
  }

  const excel = () =>
    g.intentar(() =>
      descargarExcel(`Material ${dia()}`, [
        {
          nombre: 'Existencias',
          filas: materiales.flatMap((m) => [
            { Material: m.nombre, Dónde: 'Bodega', Recibió: m.entrada, Repartió: '', Regresó: m.devolucion, Queda: m.bodega },
            ...m.brigadas.map((b) => ({
              Material: m.nombre, Dónde: b.nombre, Recibió: b.entrega, Repartió: b.repartido, Regresó: b.devolucion, Queda: b.queda
            }))
          ])
        },
        {
          nombre: 'Movimientos',
          filas: movimientos.map((x) => ({
            Día: x.dia, Movimiento: nombreClase(x.clase), Material: x.material, Cantidad: x.cantidad, Brigada: x.brigada,
            Notas: x.notas, Anotó: x.quien
          }))
        }
      ])
    );

  return (
    <div className="tablero campana">
      <Yo />
      <EstadoNube />
      {!f ? (
        <button
          className="boton primario ancho"
          onClick={() =>
            setF({ clase: movimientos.length ? 'entrega' : 'entrada', material: '', cantidad: '', brigada: '', dia: dia(), notas: '' })
          }
        >
          ➕ Anotar movimiento
        </button>
      ) : (
        <form className="tarjeta" onSubmit={enviar}>
          <h2>Anotar movimiento</h2>
          <Fichas
            una
            opciones={CLASES_MATERIAL.map((c) => [c.id, c.n])}
            elegidas={[f.clase]}
            onCambiar={([clase]) => poner({ clase })}
          />
          <div className="dos">
            <Campo titulo="Material">
              <Sugerido
                opciones={nombres}
                value={f.material}
                placeholder="Folletos, lonas…"
                onChange={(e) => poner({ material: e.target.value })}
              />
            </Campo>
            <Campo titulo="Cantidad">
              <input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={f.cantidad}
                onChange={(e) => poner({ cantidad: e.target.value })}
              />
            </Campo>
          </div>
          <div className="dos">
            {pideBrigada && (
              <Campo titulo={f.clase === 'repartido' ? 'Brigada (opcional)' : 'Brigada'}>
                <Sugerido opciones={brigadas} value={f.brigada} onChange={(e) => poner({ brigada: e.target.value })} />
              </Campo>
            )}
            <Campo titulo="Día">
              <input
                type="date"
                className="selector"
                required
                value={f.dia}
                max={dia()}
                onChange={(e) => poner({ dia: e.target.value })}
              />
            </Campo>
          </div>
          <Campo titulo="Notas">
            <input type="text" value={f.notas} onChange={(e) => poner({ notas: e.target.value })} />
          </Campo>
          <div className="fila">
            <button
              className="boton primario"
              disabled={g.ocupado || !f.material.trim() || !(Number(f.cantidad) > 0) || faltaBrigada}
            >
              Guardar
            </button>
            <button type="button" className="boton suave" onClick={() => setF(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {g.error}
      {sinNube && (
        <div className="aviso">
          No se pudieron leer los recorridos de la nube: lo repartido puede estar incompleto.
        </div>
      )}
      {materiales.length === 0 && <p className="nota">Empieza anotando lo que llegó a bodega.</p>}

      {materiales.map((m) => (
        <section className="tarjeta" key={m.nombre}>
          <h2>{m.nombre}</h2>
          <p>
            Quedan <strong className={m.bodega < 0 ? 'mal' : ''}>{numero(m.bodega)}</strong> en bodega, de{' '}
            {numero(m.entrada)} que llegaron.
          </p>
          {m.bodega < 0 && (
            <p className="mal">Se ha entregado más de lo que se anotó que llegó: falta anotar una entrada.</p>
          )}
          {m.brigadas.length > 0 && (
            <div className="tabla-ancha">
              <table className="tabla-avance">
                <thead>
                  <tr>
                    <th>Brigada</th>
                    <th className="num">Le queda</th>
                    <th className="num">Recibió</th>
                    <th className="num">Repartió</th>
                    <th className="num">Regresó</th>
                  </tr>
                </thead>
                <tbody>
                  {m.brigadas.map((b) => (
                    <tr key={b.nombre}>
                      <th scope="row">{b.nombre}</th>
                      <td className={'num' + (b.queda < 0 ? ' mal' : '')}>{numero(b.queda)}</td>
                      <td className="num">{numero(b.entrega)}</td>
                      <td className="num">{numero(b.repartido)}</td>
                      <td className="num">{numero(b.devolucion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {materiales.length > 0 && sinMaterial.length > 0 && (
        <div className="aviso">
          Hay entregas reportadas con actividades que no son ningún material:{' '}
          {sinMaterial.map((x) => `${x.actividad} (${numero(x.cantidad)})`).join(', ')}. Para que se descuenten solas, al
          planear pon como actividad el mismo nombre del material.
        </div>
      )}

      {movimientos.length > 0 && (
        <>
          <section className="tarjeta">
            <h2>Movimientos</h2>
            <PorPartes lista={movimientos} de={20}>
              {(x) => (
                <div className="renglon" key={x.id}>
                  <div>
                    <strong>
                      {numero(x.cantidad)} {x.material}
                    </strong>
                    <div className="tenue">{[nombreClase(x.clase), x.brigada, x.notas].filter(Boolean).join(' · ')}</div>
                    <div className="nota">
                      {fechaLarga(x.dia)}
                      {x.quien && ` · anotó ${x.quien}`}
                    </div>
                  </div>
                  <div className="fila">
                    <Quitar onQuitar={() => g.intentar(() => borrar('material', x.id))} />
                  </div>
                </div>
              )}
            </PorPartes>
          </section>
          <button className="boton exito" onClick={excel}>
            📊 Descargar Excel
          </button>
        </>
      )}
      <p className="nota">
        Lo repartido sale solo de los recorridos terminados cuya actividad se llama igual que el material, desde el día de
        su primer movimiento.
      </p>
    </div>
  );
}
