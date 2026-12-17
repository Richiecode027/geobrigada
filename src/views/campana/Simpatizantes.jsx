// Simpatizantes (quién nos apoya y qué pidió) y Compromisos (lo prometido, con
// responsable y fecha, para que nada se quede sin cumplir).
import React, { useMemo, useState } from 'react';
import { guardar, borrar, useRegistros } from '../../lib/registros.js';
import {
  cuando, dia, enDias, fechaLarga, firma, igual, normal, numero, sinRepetir, telefono10
} from '../../lib/campana.js';
import { descargarExcel } from '../../lib/excel.js';
import {
  Campo, Contacto, EstadoNube, Fichas, Lugar, Partes, PorPartes, Quitar, Sugerido, Yo, useGuardar
} from '../../components/campana.jsx';

const POSTURAS = [
  ['apoya', 'Nos apoya'],
  ['duda', 'Lo está pensando']
];
const AYUDAS = [
  ['voluntario', '🙋 Ser voluntario'],
  ['representante', '🗳️ Cuidar una casilla']
];
// Lo que pide y hay que cumplirle: cada una crea un compromiso con fecha.
const PETICIONES = [
  ['lona', '🏷️ Lona', 'Llevar lona'],
  ['barda', '🧱 Prestar su barda', 'Pintar su barda'],
  ['visita', '🏠 Que lo visiten', 'Visitarlo en su casa']
];
const VACIO = {
  nombre: '', telefono: '', postura: 'apoya', ayuda: [], direccion: '', colonia: '', seccion: '', notas: '', contacto: false
};
const titulo = (lista, id) => lista.find((x) => x[0] === id)?.[1] || '';

function Formulario({ inicial, base, todos, alAcabar }) {
  const nuevo = !inicial;
  const [f, setF] = useState(() => ({ ...VACIO, ...base, ...inicial }));
  const [pide, setPide] = useState([]);
  const [otra, setOtra] = useState('');
  const g = useGuardar();
  const cambiar = (c) => setF((x) => ({ ...x, ...c }));
  const t10 = telefono10(f.telefono);
  const repetido = t10.length === 10 && todos.find((s) => s.id !== inicial?.id && telefono10(s.telefono) === t10);
  const telMalo = t10.length > 0 && t10.length < 10;

  async function enviar(e) {
    e.preventDefault();
    const nombre = f.nombre.trim();
    const ok = await g.intentar(async () => {
      const campos = Object.fromEntries(
        [...Object.keys(VACIO), 'lat', 'lng'].filter((k) => f[k] !== undefined).map((k) => [k, f[k]])
      );
      const id = await guardar('simpatizante', { ...campos, nombre, ...(nuevo ? firma() : {}) }, inicial?.id);
      const textos = [...PETICIONES.filter((p) => pide.includes(p[0])).map((p) => p[2]), otra.trim()].filter(Boolean);
      for (const texto of textos) {
        await guardar('compromiso', {
          texto,
          simpatizante: id,
          nombre,
          telefono: f.telefono,
          colonia: f.colonia,
          direccion: f.direccion,
          responsable: '',
          limite: enDias(7),
          ...firma()
        });
      }
    });
    if (ok) alAcabar(nuevo ? `✓ ${nombre} quedó en la lista.` : '✓ Cambios guardados.');
  }

  return (
    <form className="tarjeta" onSubmit={enviar}>
      <h2>{nuevo ? 'Anotar simpatizante' : 'Corregir datos'}</h2>
      <Campo titulo="Nombre">
        <input type="text" value={f.nombre} onChange={(e) => cambiar({ nombre: e.target.value })} autoFocus={nuevo} />
      </Campo>
      <Campo titulo="Teléfono (10 dígitos)">
        <input type="text" inputMode="tel" value={f.telefono} onChange={(e) => cambiar({ telefono: e.target.value })} />
      </Campo>
      {telMalo && <p className="nota">Van {t10.length} de 10 dígitos.</p>}
      {repetido && <div className="aviso">Ese teléfono ya está a nombre de {repetido.nombre}.</div>}
      <span className="etiqueta">¿Qué piensa?</span>
      <Fichas una opciones={POSTURAS} elegidas={[f.postura]} onCambiar={([postura]) => cambiar({ postura })} />
      <span className="etiqueta">¿Dónde vive?</span>
      <Lugar valor={f} onCambiar={cambiar} />
      <p className="nota">La sección viene en el frente de su credencial del INE.</p>
      <Campo titulo="Calle y número">
        <input type="text" value={f.direccion} onChange={(e) => cambiar({ direccion: e.target.value })} />
      </Campo>
      <span className="etiqueta">¿En qué quiere ayudar?</span>
      <Fichas opciones={AYUDAS} elegidas={f.ayuda} onCambiar={(ayuda) => cambiar({ ayuda })} />
      <span className="etiqueta">¿Pidió algo?</span>
      <Fichas opciones={PETICIONES} elegidas={pide} onCambiar={setPide} />
      <input type="text" placeholder="Otra petición" value={otra} onChange={(e) => setOtra(e.target.value)} />
      <p className="nota">Cada petición se vuelve un compromiso para cumplir en 7 días.</p>
      <Campo titulo="Notas">
        <textarea rows="2" value={f.notas} onChange={(e) => cambiar({ notas: e.target.value })} />
      </Campo>
      <label className="casilla">
        <input type="checkbox" checked={f.contacto} onChange={(e) => cambiar({ contacto: e.target.checked })} />
        Aceptó que guardemos sus datos y lo contactemos
      </label>
      {g.error}
      <div className="fila">
        <button className="boton primario" disabled={g.ocupado || !f.nombre.trim() || telMalo || !f.contacto}>
          {g.ocupado ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="boton suave" onClick={() => alAcabar('')}>
          Cancelar
        </button>
      </div>
      {!f.contacto && f.nombre.trim() && (
        <p className="nota">Para guardar, la persona tiene que estar de acuerdo: marca la casilla de arriba.</p>
      )}
    </form>
  );
}

// `base` = datos que otra pantalla ya sabe (la colonia donde anda el equipo).
function ListaSimpatizantes({ base }) {
  const todos = useRegistros('simpatizante');
  const [editando, setEditando] = useState(base ? 'nuevo' : null); // null | 'nuevo' | simpatizante
  const [aviso, setAviso] = useState('');
  const [buscar, setBuscar] = useState('');
  const [filtro, setFiltro] = useState('');
  const g = useGuardar();

  const visibles = useMemo(() => {
    const q = normal(buscar);
    return todos.filter(
      (s) =>
        (!filtro || s.postura === filtro || s.ayuda?.includes(filtro)) &&
        (!q || normal(`${s.nombre} ${s.telefono} ${s.colonia} ${s.seccion} ${s.quien}`).includes(q))
    );
  }, [todos, buscar, filtro]);
  const porSeccion = useMemo(() => {
    const m = new Map();
    for (const s of visibles) m.set(s.seccion || '', (m.get(s.seccion || '') || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [visibles]);

  if (editando) {
    return (
      <Formulario
        inicial={editando === 'nuevo' ? null : editando}
        base={base}
        todos={todos}
        alAcabar={(m) => {
          setAviso(m);
          setEditando(null);
        }}
      />
    );
  }
  const cuantos = (fn) => numero(todos.filter(fn).length);
  return (
    <>
      <button className="boton primario ancho" onClick={() => setEditando('nuevo')}>
        ➕ Anotar simpatizante
      </button>
      {aviso && <div className="aviso bien">{aviso}</div>}
      <div className="cifras">
        <div className="tarjeta">
          <span>Nos apoyan</span>
          <strong>{cuantos((s) => s.postura === 'apoya')}</strong>
        </div>
        <div className="tarjeta">
          <span>Lo están pensando</span>
          <strong>{cuantos((s) => s.postura === 'duda')}</strong>
        </div>
        <div className="tarjeta">
          <span>Anotados hoy</span>
          <strong>{cuantos((s) => dia(s.fecha) === dia())}</strong>
        </div>
      </div>
      <section className="tarjeta">
        <div className="dos">
          <input
            type="text"
            placeholder="Nombre, teléfono, colonia o sección"
            value={buscar}
            onChange={(e) => setBuscar(e.target.value)}
          />
          <select className="selector" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Mostrar">
            <option value="">Todos</option>
            {[...POSTURAS, ...AYUDAS].map(([id, t]) => (
              <option key={id} value={id}>
                {t}
              </option>
            ))}
          </select>
        </div>
        {g.error}
        {visibles.length === 0 && (
          <p className="nota">{todos.length ? 'Nadie coincide con esa búsqueda.' : 'Todavía no hay nadie en la lista.'}</p>
        )}
        <PorPartes lista={visibles} key={buscar + filtro}>
          {(s) => (
            <div className="renglon" key={s.id}>
              <div>
                <strong>{s.nombre}</strong> <span className={'sello ' + s.postura}>{titulo(POSTURAS, s.postura)}</span>
                <div className="tenue">
                  {[s.colonia, s.seccion && `Sección ${s.seccion}`, s.telefono].filter(Boolean).join(' · ') ||
                    'Sin más datos'}
                </div>
                {s.ayuda?.length > 0 && (
                  <div className="tenue">{s.ayuda.map((a) => titulo(AYUDAS, a)).join(' · ')}</div>
                )}
                {s.notas && <div className="tenue">{s.notas}</div>}
                <div className="nota">
                  {cuando(s.fecha)}
                  {s.quien && ` · anotó ${s.quien}`}
                </div>
              </div>
              <div className="fila">
                <Contacto telefono={s.telefono} />
                <button
                  className="boton suave mini"
                  onClick={() => {
                    setAviso('');
                    setEditando(s);
                  }}
                >
                  Editar
                </button>
                <Quitar onQuitar={() => g.intentar(() => borrar('simpatizante', s.id))} />
              </div>
            </div>
          )}
        </PorPartes>
      </section>
      {porSeccion.length > 0 && (
        <details className="tarjeta">
          <summary>Cuántos hay por sección</summary>
          <table className="tabla-avance">
            <tbody>
              {porSeccion.map(([s, c]) => (
                <tr key={s}>
                  <th scope="row">{s ? `Sección ${s}` : 'Sin sección'}</th>
                  <td className="num">{numero(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <button
        className="boton exito"
        disabled={!visibles.length}
        onClick={() =>
          g.intentar(() =>
            descargarExcel(`Simpatizantes ${dia()}`, [
              {
                nombre: 'Simpatizantes',
                filas: visibles.map((s) => ({
                  Nombre: s.nombre,
                  Teléfono: s.telefono,
                  Postura: titulo(POSTURAS, s.postura),
                  'Quiere ayudar': (s.ayuda || []).map((a) => titulo(AYUDAS, a)).join(', '),
                  Dirección: s.direccion,
                  Colonia: s.colonia,
                  Sección: s.seccion,
                  Notas: s.notas,
                  Anotó: s.quien,
                  Brigada: s.brigadaQuien,
                  Fecha: new Date(s.fecha)
                }))
              }
            ])
          )
        }
      >
        📊 Descargar Excel
      </button>
    </>
  );
}

function ListaCompromisos() {
  const todos = useRegistros('compromiso');
  const personas = useRegistros('persona');
  const [ver, setVer] = useState('pendientes');
  const [responsable, setResponsable] = useState('');
  const [nuevo, setNuevo] = useState(null);
  const g = useGuardar();
  const hoy = dia();
  const pendientes = todos.filter((c) => !c.cumplido);
  const atrasados = pendientes.filter((c) => c.limite && c.limite < hoy);
  const visibles = todos
    .filter((c) => (ver === 'cumplidos' ? c.cumplido : !c.cumplido))
    .filter((c) => !responsable || (responsable === '-' ? !c.responsable : igual(c.responsable, responsable)))
    .sort((a, b) =>
      ver === 'cumplidos' ? (a.cumplido < b.cumplido ? 1 : -1) : (a.limite || '9') < (b.limite || '9') ? -1 : 1
    );
  const responsables = sinRepetir([...personas.map((p) => p.nombre), ...todos.map((c) => c.responsable)]);

  return (
    <>
      {!nuevo ? (
        <button
          className="boton primario ancho"
          onClick={() => setNuevo({ texto: '', nombre: '', telefono: '', responsable: '', limite: enDias(7) })}
        >
          ➕ Anotar compromiso
        </button>
      ) : (
        <form
          className="tarjeta"
          onSubmit={async (e) => {
            e.preventDefault();
            const datos = { ...nuevo, texto: nuevo.texto.trim(), ...firma() };
            if (await g.intentar(() => guardar('compromiso', datos))) setNuevo(null);
          }}
        >
          <h2>Anotar compromiso</h2>
          <Campo titulo="¿Qué se prometió?">
            <input
              type="text"
              value={nuevo.texto}
              autoFocus
              onChange={(e) => setNuevo({ ...nuevo, texto: e.target.value })}
            />
          </Campo>
          <div className="dos">
            <Campo titulo="¿A quién?">
              <input type="text" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
            </Campo>
            <Campo titulo="Teléfono">
              <input
                type="text"
                inputMode="tel"
                value={nuevo.telefono}
                onChange={(e) => setNuevo({ ...nuevo, telefono: e.target.value })}
              />
            </Campo>
          </div>
          <div className="dos">
            <Campo titulo="Responsable">
              <Sugerido
                opciones={responsables}
                value={nuevo.responsable}
                onChange={(e) => setNuevo({ ...nuevo, responsable: e.target.value })}
              />
            </Campo>
            <Campo titulo="Fecha límite">
              <input
                type="date"
                className="selector"
                value={nuevo.limite}
                onChange={(e) => setNuevo({ ...nuevo, limite: e.target.value })}
              />
            </Campo>
          </div>
          <div className="fila">
            <button className="boton primario" disabled={g.ocupado || !nuevo.texto.trim()}>
              Guardar
            </button>
            <button type="button" className="boton suave" onClick={() => setNuevo(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      {g.error}
      <div className="cifras">
        <div className="tarjeta">
          <span>Pendientes</span>
          <strong>{numero(pendientes.length)}</strong>
        </div>
        <div className="tarjeta">
          <span>Atrasados</span>
          <strong className={atrasados.length ? 'mal' : ''}>{numero(atrasados.length)}</strong>
        </div>
        <div className="tarjeta">
          <span>Cumplidos</span>
          <strong>{numero(todos.length - pendientes.length)}</strong>
        </div>
      </div>
      <section className="tarjeta">
        <div className="dos">
          <select className="selector" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Mostrar">
            <option value="pendientes">Pendientes</option>
            <option value="cumplidos">Cumplidos</option>
          </select>
          <select
            className="selector"
            value={responsable}
            onChange={(e) => setResponsable(e.target.value)}
            aria-label="Responsable"
          >
            <option value="">Todos los responsables</option>
            <option value="-">Sin responsable</option>
            {responsables.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        {visibles.length === 0 && <p className="nota">No hay compromisos {ver} aquí.</p>}
        <PorPartes lista={visibles} key={ver + responsable}>
          {(c) => {
            const tarde = !c.cumplido && c.limite && c.limite < hoy;
            return (
              <div className="renglon" key={c.id}>
                <div>
                  <strong>{c.texto}</strong>
                  <div className="tenue">{[c.nombre, c.direccion, c.colonia].filter(Boolean).join(' · ')}</div>
                  <div className={tarde ? 'mal' : 'tenue'}>
                    {c.cumplido
                      ? `Cumplido ${cuando(c.cumplido)}`
                      : c.limite
                        ? `${tarde ? 'Era para el' : 'Para el'} ${fechaLarga(c.limite)}`
                        : 'Sin fecha'}
                  </div>
                </div>
                {!c.cumplido && (
                  <div className="dos">
                    {/* Se guarda al salir del campo, no en cada letra. */}
                    <Sugerido
                      key={c.responsable}
                      opciones={responsables}
                      placeholder="¿Quién se encarga?"
                      aria-label="Responsable"
                      defaultValue={c.responsable}
                      onBlur={(e) => {
                        const r = e.target.value.trim();
                        if (r !== (c.responsable || '')) {
                          g.intentar(() => guardar('compromiso', { responsable: r }, c.id));
                        }
                      }}
                    />
                    <input
                      type="date"
                      className="selector"
                      aria-label="Fecha límite"
                      value={c.limite || ''}
                      onChange={(e) => g.intentar(() => guardar('compromiso', { limite: e.target.value }, c.id))}
                    />
                  </div>
                )}
                <div className="fila">
                  <button
                    className={'boton mini ' + (c.cumplido ? 'suave' : 'exito')}
                    onClick={() =>
                      g.intentar(() =>
                        guardar('compromiso', { cumplido: c.cumplido ? null : new Date().toISOString() }, c.id)
                      )
                    }
                  >
                    {c.cumplido ? 'Volver a pendiente' : '✓ Cumplido'}
                  </button>
                  <Contacto telefono={c.telefono} />
                  <Quitar onQuitar={() => g.intentar(() => borrar('compromiso', c.id))} />
                </div>
              </div>
            );
          }}
        </PorPartes>
      </section>
      <button
        className="boton exito"
        disabled={!todos.length}
        onClick={() =>
          g.intentar(() =>
            descargarExcel(`Compromisos ${dia()}`, [
              {
                nombre: 'Compromisos',
                filas: todos.map((c) => ({
                  Compromiso: c.texto,
                  'Para quién': c.nombre,
                  Teléfono: c.telefono,
                  Dirección: c.direccion,
                  Colonia: c.colonia,
                  Responsable: c.responsable,
                  'Fecha límite': c.limite,
                  Cumplido: c.cumplido ? new Date(c.cumplido) : '',
                  Anotó: c.quien
                }))
              }
            ])
          )
        }
      >
        📊 Descargar Excel
      </button>
    </>
  );
}

export default function Simpatizantes({ borrador }) {
  const [parte, setParte] = useState('simpatizantes');
  const pendientes = useRegistros('compromiso').filter((c) => !c.cumplido).length;
  return (
    <div className="tablero campana">
      <Partes
        valor={parte}
        onCambiar={setParte}
        opciones={[
          ['simpatizantes', 'Simpatizantes'],
          ['compromisos', `Compromisos${pendientes ? ` (${pendientes})` : ''}`]
        ]}
      />
      <Yo />
      <EstadoNube />
      {parte === 'simpatizantes' ? <ListaSimpatizantes base={borrador} /> : <ListaCompromisos />}
    </div>
  );
}
