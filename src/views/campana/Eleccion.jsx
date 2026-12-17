// Día de la elección, en un solo mapa de secciones:
//   Casillas: quién cuida cada una y cómo va (llegó, se instaló, cerró).
//   Movilizar: a qué simpatizantes falta preguntarles si ya votaron.
//   Conteo: captura de actas con foto, para tener un conteo propio.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { guardar, borrar, useRegistros, useSincronizar } from '../../lib/registros.js';
import {
  ID_ELECCION, ajustesEleccion, cargarCasillas, contar, cuando, dia, fechaLarga, firma, hora, idActa, idCasilla,
  juntarCasillas, nombreCasilla, normal, numero, siguienteCasilla, sinRepetir, telefono10
} from '../../lib/campana.js';
import { cargarSecciones } from '../../lib/colonias.js';
import { COLOR_FUERZA } from '../../lib/resultados.js';
import { obtenerPosicionActual } from '../../lib/gps.js';
import { ringsBounds } from '../../lib/geo.js';
import { descargarExcel } from '../../lib/excel.js';
import { useMap } from '../../components/useMap.js';
import { useMiUbicacion } from '../../components/useMiUbicacion.js';
import AsaPanel from '../../components/AsaPanel.jsx';
import {
  Campo, Contacto, EstadoNube, Fotos, Miniaturas, Partes, PorPartes, Quitar, Sugerido, Yo, useGuardar
} from '../../components/campana.jsx';

const DISTRITOS = [10, 11, 16, 17];
const GRIS = '#aab2bb';
const AMBAR = '#e08a1e';
const VERDE = '#2a9d3a';
const PASOS = [
  ['llego', 'Llegó el representante'],
  ['instalada', 'Se instaló'],
  ['cerrada', 'Cerró']
];
// Una casilla tiene a lo mucho 750 electores en la lista, más los representantes.
const TOPE_VOTOS = 800;
const esNumero = (v) => /^\d+$/.test(String(v));

// Cuántas de una sección cumplen algo: todas = verde, algunas = ámbar.
const semaforo = (lista, fn) => {
  const n = lista.filter(fn).length;
  return n === 0 ? GRIS : n === lista.length ? VERDE : AMBAR;
};

function Leyenda({ puntos }) {
  return (
    <ul className="leyenda">
      {puntos.map(([color, texto]) => (
        <li key={texto}>
          <span style={{ background: color }} /> {texto}
        </li>
      ))}
    </ul>
  );
}

// ---------- casillas ----------------------------------------------------------
function FichaCasilla({ c, acta, candidatos, alCapturar }) {
  const [f, setF] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const g = useGuardar();
  const campos = ['representante', 'telefono', 'suplente', 'telSuplente', 'direccion'];
  const base = { seccion: c.seccion, casilla: c.casilla };
  const poner = (cambio) => g.intentar(() => guardar('casilla', { ...base, ...cambio }, c.id));
  const telMalo = f && [f.telefono, f.telSuplente].some((t) => telefono10(t).length % 10 !== 0);
  const elegir = (campo, tel) => (e) => {
    const p = candidatos.find((x) => x.nombre === e.target.value);
    setF({ ...f, [campo]: e.target.value, ...(p?.telefono ? { [tel]: p.telefono } : {}) });
  };

  async function aqui() {
    setBuscando(true);
    await g.intentar(async () => {
      const { lat, lng } = await obtenerPosicionActual();
      await guardar('casilla', { ...base, lat, lng }, c.id);
    });
    setBuscando(false);
  }

  return (
    <div className="renglon">
      <div>
        <strong>
          {c.seccion} · {nombreCasilla(c.casilla)}
        </strong>
        {c.nominal > 0 && <span className="tenue"> · {numero(c.nominal)} electores en 2024</span>}
        <div className={c.representante ? '' : 'mal'}>{c.representante || 'Sin representante'}</div>
        {c.suplente && <div className="tenue">Suplente: {c.suplente}</div>}
        {c.direccion && <div className="tenue">{c.direccion}</div>}
      </div>
      {f ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await poner(Object.fromEntries(campos.map((k) => [k, f[k].trim()])))) setF(null);
          }}
        >
          <div className="dos">
            <Campo titulo="Representante">
              <Sugerido
                opciones={candidatos.map((x) => x.nombre)}
                value={f.representante}
                onChange={elegir('representante', 'telefono')}
              />
            </Campo>
            <Campo titulo="Teléfono">
              <input
                type="text"
                inputMode="tel"
                value={f.telefono}
                onChange={(e) => setF({ ...f, telefono: e.target.value })}
              />
            </Campo>
          </div>
          <div className="dos">
            <Campo titulo="Suplente">
              <Sugerido
                opciones={candidatos.map((x) => x.nombre)}
                value={f.suplente}
                onChange={elegir('suplente', 'telSuplente')}
              />
            </Campo>
            <Campo titulo="Teléfono del suplente">
              <input
                type="text"
                inputMode="tel"
                value={f.telSuplente}
                onChange={(e) => setF({ ...f, telSuplente: e.target.value })}
              />
            </Campo>
          </div>
          <Campo titulo="¿Dónde se pone?">
            <input
              type="text"
              placeholder="Escuela, calle y número"
              value={f.direccion}
              onChange={(e) => setF({ ...f, direccion: e.target.value })}
            />
          </Campo>
          <div className="fila">
            <button className="boton primario" disabled={g.ocupado || telMalo}>
              Guardar
            </button>
            <button type="button" className="boton suave" onClick={() => setF(null)}>
              Cancelar
            </button>
            <button type="button" className="boton suave" disabled={buscando} onClick={aqui}>
              {buscando ? 'Buscando…' : c.lat != null ? '📍 Corregir ubicación' : '📍 Estoy en la casilla'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="fichas">
            {PASOS.map(([campo, texto]) => (
              <button
                key={campo}
                type="button"
                aria-pressed={Boolean(c[campo])}
                className={c[campo] ? 'puesta' : ''}
                onClick={() => poner({ [campo]: c[campo] ? null : new Date().toISOString() })}
              >
                {c[campo] ? `✓ ${texto} ${hora(c[campo])}` : texto}
              </button>
            ))}
          </div>
          <div className="fila">
            <button
              className="boton suave mini"
              onClick={() => setF(Object.fromEntries(campos.map((k) => [k, c[k] || ''])))}
            >
              Editar
            </button>
            <Contacto telefono={c.telefono} />
            <button className="boton primario mini" onClick={() => alCapturar(c)}>
              {acta ? '✓ Ver acta' : '📝 Capturar acta'}
            </button>
            {c.lat != null && (
              <a
                className="boton suave mini"
                href={`https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                Cómo llegar
              </a>
            )}
            <Quitar texto="No hay esta casilla" onQuitar={() => poner({ quitada: true })} />
          </div>
        </>
      )}
      {g.error}
    </div>
  );
}

function Casillas({ lista, seccion, porSeccion, actas, eleccion, candidatos, alCapturar }) {
  const [ver, setVer] = useState('');
  const g = useGuardar();
  const FILTROS = [
    ['', 'Todas'],
    ['sin', 'Sin representante', (c) => !c.representante],
    ['falta', 'No ha llegado el representante', (c) => c.representante && !c.llego],
    ['noinst', 'Sin instalar', (c) => !c.instalada],
    ['noacta', 'Sin acta', (c) => !actas.has(idActa(eleccion.id, c.seccion, c.casilla))]
  ];
  const filtro = FILTROS.find((x) => x[0] === ver)[2] || (() => true);
  const visibles = lista.filter(filtro);
  const con = (fn) => numero(lista.filter(fn).length);
  return (
    <>
      <div className="cifras">
        <div className="tarjeta">
          <span>Con representante</span>
          <strong>
            {con((c) => c.representante)} <small>de {numero(lista.length)}</small>
          </strong>
        </div>
        <div className="tarjeta">
          <span>Instaladas</span>
          <strong>{con((c) => c.instalada)}</strong>
        </div>
      </div>
      <select className="selector" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Mostrar casillas">
        {FILTROS.map(([id, t]) => (
          <option key={id} value={id}>
            {t}
          </option>
        ))}
      </select>
      {seccion && (
        <button
          className="boton suave"
          onClick={() => {
            const casilla = siguienteCasilla((porSeccion.get(seccion) || []).map((c) => c.casilla));
            g.intentar(() =>
              guardar('casilla', { seccion, casilla, quitada: false, agregada: true }, idCasilla(seccion, casilla))
            );
          }}
        >
          ➕ Agregar otra casilla a la sección {seccion}
        </button>
      )}
      {g.error}
      {visibles.length === 0 && <p className="nota">No hay casillas así.</p>}
      <PorPartes lista={visibles} de={20} key={ver + '|' + seccion}>
        {(c) => (
          <FichaCasilla
            key={c.id}
            c={c}
            acta={actas.get(idActa(eleccion.id, c.seccion, c.casilla))}
            candidatos={candidatos}
            alCapturar={alCapturar}
          />
        )}
      </PorPartes>
      <p className="nota">
        Las casillas son las que hubo en 2024; el INE publica las nuevas semanas antes de la elección. Toca una sección en
        el mapa para agregarle o quitarle. Las 46 secciones nuevas empiezan solo con la Básica.
      </p>
    </>
  );
}

// ---------- movilizar ---------------------------------------------------------
function Movilizar({ simpatizantes }) {
  const [buscar, setBuscar] = useState('');
  const [quien, setQuien] = useState('');
  const [ver, setVer] = useState('faltan');
  const [dudas, setDudas] = useState(false);
  const g = useGuardar();
  const grupo = simpatizantes.filter((s) => dudas || s.postura === 'apoya');
  const votaron = grupo.filter((s) => s.voto).length;
  const avance = grupo.length ? (100 * votaron) / grupo.length : 0;
  const q = normal(buscar);
  const visibles = grupo.filter(
    (s) =>
      (ver === 'faltan' ? !s.voto : s.voto) &&
      (!quien || s.quien === quien) &&
      (!q || normal(`${s.nombre} ${s.colonia} ${s.seccion} ${s.telefono}`).includes(q))
  );
  return (
    <>
      <div className="fila avance-fila">
        <span className="pct-grande">{Math.round(avance)}%</span>
        <span>
          <strong>{numero(votaron)}</strong> de {numero(grupo.length)} ya votaron.
          <br />
          Faltan {numero(grupo.length - votaron)}.
        </span>
      </div>
      <div className="progreso-barra">
        <div style={{ width: avance + '%' }} />
      </div>
      <input
        type="text"
        placeholder="Nombre, colonia o sección"
        value={buscar}
        onChange={(e) => setBuscar(e.target.value)}
      />
      <div className="dos">
        <select className="selector" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Mostrar">
          <option value="faltan">Faltan de votar</option>
          <option value="votaron">Ya votaron</option>
        </select>
        <select className="selector" value={quien} onChange={(e) => setQuien(e.target.value)} aria-label="Quién lo anotó">
          <option value="">De todos</option>
          {sinRepetir(simpatizantes.map((s) => s.quien)).map((x) => (
            <option key={x} value={x}>
              Los que anotó {x}
            </option>
          ))}
        </select>
      </div>
      <label className="casilla">
        <input type="checkbox" checked={dudas} onChange={(e) => setDudas(e.target.checked)} />
        Incluir a los que lo están pensando
      </label>
      {g.error}
      {visibles.length === 0 && (
        <p className="nota">
          {grupo.length ? 'Nadie coincide.' : 'Aquí salen los simpatizantes que anoten antes de la elección.'}
        </p>
      )}
      <PorPartes lista={visibles} key={ver + buscar + quien}>
        {(s) => (
          <div className="renglon" key={s.id}>
            <div>
              <strong>{s.nombre}</strong>
              <div className="tenue">
                {[s.colonia, s.seccion && `Sección ${s.seccion}`, s.direccion].filter(Boolean).join(' · ')}
              </div>
              {s.voto && <div className="tenue">Votó · {cuando(s.voto)}</div>}
            </div>
            <div className="fila">
              <button
                className={'boton mini ' + (s.voto ? 'suave' : 'exito')}
                onClick={() =>
                  g.intentar(() =>
                    guardar('simpatizante', { voto: s.voto ? null : new Date().toISOString() }, s.id)
                  )
                }
              >
                {s.voto ? 'Todavía no vota' : '✓ Ya votó'}
              </button>
              <Contacto telefono={s.telefono} texto={`Hola ${s.nombre.split(' ')[0]}, ¿ya pudiste ir a votar?`} />
            </div>
          </div>
        )}
      </PorPartes>
    </>
  );
}

// ---------- conteo ------------------------------------------------------------
function FormularioActa({ c, eleccion, acta, alAcabar }) {
  const aTexto = (v) => (v == null ? '' : String(v));
  const [votos, setVotos] = useState(() =>
    Object.fromEntries(eleccion.opciones.map((o) => [o.id, aTexto(acta?.votos?.[o.id])]))
  );
  const [noReg, setNoReg] = useState(aTexto(acta?.noReg));
  const [nulos, setNulos] = useState(aTexto(acta?.nulos));
  const [total, setTotal] = useState(aTexto(acta?.total));
  const [fotos, setFotos] = useState(acta?.fotos || []);
  const g = useGuardar();
  const valores = [...eleccion.opciones.map((o) => votos[o.id]), noReg, nulos];
  const completa = valores.every(esNumero) && esNumero(total);
  const suma = valores.reduce((a, v) => a + (Number(v) || 0), 0);
  const noCuadra = completa && suma !== Number(total);
  const campo = (titulo, valor, poner) => (
    <React.Fragment key={titulo}>
      <span>{titulo}</span>
      <input
        type="text"
        inputMode="numeric"
        maxLength={4}
        aria-label={titulo}
        value={valor}
        onChange={(e) => poner(e.target.value.replace(/\D/g, ''))}
      />
    </React.Fragment>
  );
  async function enviar(e) {
    e.preventDefault();
    const datos = {
      eleccion: eleccion.id,
      seccion: c.seccion,
      casilla: c.casilla,
      votos: Object.fromEntries(eleccion.opciones.map((o) => [o.id, Number(votos[o.id])])),
      noReg: Number(noReg),
      nulos: Number(nulos),
      total: Number(total),
      fotos,
      capturada: new Date().toISOString(),
      borrado: false,
      ...firma()
    };
    if (await g.intentar(() => guardar('acta', datos, idActa(eleccion.id, c.seccion, c.casilla)))) alAcabar();
  }
  return (
    <form className="tarjeta" onSubmit={enviar}>
      <h2>
        {eleccion.n} · {c.seccion} {nombreCasilla(c.casilla)}
      </h2>
      <p className="nota">Copia los números tal como vienen en el acta. Pon 0 donde no hubo votos.</p>
      <div className="form-material">
        {eleccion.opciones.map((o) => campo(o.n, votos[o.id], (v) => setVotos({ ...votos, [o.id]: v })))}
        {campo('No registrados', noReg, setNoReg)}
        {campo('Votos nulos', nulos, setNulos)}
        {campo('TOTAL que dice el acta', total, setTotal)}
      </div>
      <p>
        Suma: <strong>{numero(suma)}</strong>
      </p>
      {noCuadra && (
        <div className="error">
          La suma da {numero(suma)} y el acta dice {numero(total)}. Revisa los números; si el acta viene mal sumada, guárdala
          así y quedará marcada.
        </div>
      )}
      {completa && suma > TOPE_VOTOS && (
        <div className="aviso">Son más de {TOPE_VOTOS} votos en una casilla: revisa que no sobre un dígito.</div>
      )}
      <span className="etiqueta">Foto del acta</span>
      <Fotos tipo="acta" nombres={fotos} onCambiar={setFotos} />
      {!fotos.length && <p className="nota">Sin foto no hay cómo comprobarla después.</p>}
      {acta && (
        <p className="nota">
          La capturó {acta.quien || 'alguien sin nombre'}, {cuando(acta.capturada)}.
        </p>
      )}
      {g.error}
      <div className="fila">
        <button className="boton primario" disabled={g.ocupado || !completa}>
          {noCuadra ? 'Guardar aunque no cuadre' : 'Guardar acta'}
        </button>
        <button type="button" className="boton suave" onClick={alAcabar}>
          Cerrar
        </button>
        {acta && <Quitar onQuitar={() => g.intentar(() => borrar('acta', acta.id)).then((ok) => ok && alAcabar())} />}
      </div>
    </form>
  );
}

function Ajustes({ ajustes, conActas }) {
  const [f, setF] = useState(null);
  const g = useGuardar();
  const otro = (n) => `${n}_${Date.now().toString(36)}`;
  if (!f) {
    return (
      <button className="boton suave" onClick={() => setF({ dia: ajustes.dia, elecciones: ajustes.elecciones })}>
        ⚙️ Cambiar elecciones y partidos
      </button>
    );
  }
  const cambiarE = (i, c) => setF({ ...f, elecciones: f.elecciones.map((e, j) => (j === i ? { ...e, ...c } : e)) });
  const limpio = f.elecciones
    .map((e) => ({
      ...e,
      n: e.n.trim(),
      opciones: e.opciones.map((o) => ({ ...o, n: o.n.trim() })).filter((o) => o.n)
    }))
    .filter((e) => e.n && e.opciones.length);
  return (
    <form
      className="tarjeta"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await g.intentar(() => guardar('ajuste', { dia: f.dia, elecciones: limpio }, ID_ELECCION))) setF(null);
      }}
    >
      <h2>Elecciones y partidos</h2>
      <p className="nota">Vale para todos los aparatos. Están los de 2024: ponlos como vengan en la boleta nueva.</p>
      <Campo titulo="Día de la elección">
        <input
          type="date"
          className="selector"
          required
          value={f.dia}
          onChange={(e) => setF({ ...f, dia: e.target.value })}
        />
      </Campo>
      {f.elecciones.map((e, i) => (
        <fieldset key={e.id}>
          <Campo titulo="Elección">
            <input type="text" value={e.n} onChange={(x) => cambiarE(i, { n: x.target.value })} />
          </Campo>
          {e.opciones.map((o, j) => (
            <input
              key={o.id}
              type="text"
              aria-label={`Partido ${j + 1}`}
              placeholder="Vacío = se quita"
              value={o.n}
              onChange={(x) =>
                cambiarE(i, { opciones: e.opciones.map((y, k) => (k === j ? { ...y, n: x.target.value } : y)) })
              }
            />
          ))}
          <button
            type="button"
            className="boton suave mini"
            onClick={() => cambiarE(i, { opciones: [...e.opciones, { id: otro('op'), n: '' }] })}
          >
            ➕ Partido o candidato
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="boton suave"
        onClick={() =>
          setF({
            ...f,
            elecciones: [
              ...f.elecciones,
              { id: otro('el'), n: '', opciones: ajustes.elecciones[0].opciones.map((o) => ({ ...o })) }
            ]
          })
        }
      >
        ➕ Otra elección
      </button>
      {conActas && (
        <div className="aviso">Ya hay actas capturadas. Si quitas un partido, sus votos dejan de salir en el conteo.</div>
      )}
      {g.error}
      <div className="fila">
        <button className="boton primario" disabled={g.ocupado || !limpio.length}>
          Guardar
        </button>
        <button type="button" className="boton suave" onClick={() => setF(null)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

const sumaActa = (a, eleccion) =>
  eleccion.opciones.reduce((s, o) => s + (a.votos?.[o.id] || 0), 0) + (a.noReg || 0) + (a.nulos || 0);

function Conteo({ lista, actas, eleccion, ajustes, setEleccion, capturando, setCapturando, incluye }) {
  const g = useGuardar();
  const suyas = [...actas.values()].filter((a) => a.eleccion === eleccion.id && incluye(a.seccion));
  const r = contar(suyas, eleccion);
  const faltan = lista.filter((c) => !actas.has(idActa(eleccion.id, c.seccion, c.casilla)));
  const avance = lista.length ? (100 * r.actas) / lista.length : 0;
  const porCasilla = (a) => ({ seccion: a.seccion, casilla: a.casilla });

  if (capturando) {
    return (
      <FormularioActa
        key={eleccion.id + capturando.seccion + capturando.casilla}
        c={capturando}
        eleccion={eleccion}
        acta={actas.get(idActa(eleccion.id, capturando.seccion, capturando.casilla))}
        alAcabar={() => setCapturando(null)}
      />
    );
  }
  const excel = () =>
    g.intentar(() =>
      descargarExcel(`Conteo ${eleccion.n} ${dia()}`, [
        {
          nombre: 'Conteo',
          filas: [
            ...r.lugares.map((l) => ({ Opción: l.n, Votos: l.votos, '%': +l.pct.toFixed(2) })),
            { Opción: 'Nulos y no registrados', Votos: r.otros, '%': r.total ? +((100 * r.otros) / r.total).toFixed(2) : 0 },
            { Opción: 'Total', Votos: r.total, '%': 100 }
          ]
        },
        {
          nombre: 'Actas',
          filas: suyas.map((a) => ({
            Sección: a.seccion,
            Casilla: nombreCasilla(a.casilla),
            ...Object.fromEntries(eleccion.opciones.map((o) => [o.n, a.votos?.[o.id] ?? ''])),
            'No registrados': a.noReg,
            Nulos: a.nulos,
            'Total del acta': a.total,
            Cuadra: sumaActa(a, eleccion) === a.total ? 'Sí' : 'NO',
            Fotos: (a.fotos || []).length,
            Capturó: a.quien
          }))
        }
      ])
    );
  return (
    <>
      <select
        className="selector"
        value={eleccion.id}
        onChange={(e) => setEleccion(e.target.value)}
        aria-label="Elección"
      >
        {ajustes.elecciones.map((e) => (
          <option key={e.id} value={e.id}>
            {e.n}
          </option>
        ))}
      </select>
      <p>
        <strong>{numero(r.actas)}</strong> de {numero(lista.length)} actas capturadas ({avance.toFixed(1)} %)
      </p>
      <div className="progreso-barra">
        <div style={{ width: Math.min(100, avance) + '%' }} />
      </div>
      {r.total > 0 && (
        <table className="tabla-votos">
          <tbody>
            {r.lugares.map((l) => (
              <tr key={l.id}>
                <th scope="row">{l.n}</th>
                <td className="celda-barra">
                  <span style={{ width: l.pct + '%', background: COLOR_FUERZA[l.id] || '#57606a' }} />
                </td>
                <td className="num">{numero(l.votos)}</td>
                <td className="num">{l.pct.toFixed(1)} %</td>
              </tr>
            ))}
            <tr className="tenue">
              <th scope="row">Nulos y no registrados</th>
              <td />
              <td className="num">{numero(r.otros)}</td>
              <td className="num">{((100 * r.otros) / r.total).toFixed(1)} %</td>
            </tr>
          </tbody>
        </table>
      )}
      {r.total > 0 && avance < 100 && (
        <p className="nota">Es un conteo parcial y nuestro: puede cambiar mucho según qué casillas falten.</p>
      )}
      {g.error}
      {r.actas > 0 && (
        <button className="boton exito" onClick={excel}>
          📊 Descargar Excel
        </button>
      )}
      <details open={lista.length < 20}>
        <summary>Faltan {numero(faltan.length)} actas</summary>
        <PorPartes lista={faltan} de={20}>
          {(c) => (
            <div className="renglon en-linea" key={c.id}>
              <span>
                {c.seccion} · {nombreCasilla(c.casilla)}
              </span>
              <button className="boton primario mini" onClick={() => setCapturando(c)}>
                📝 Capturar
              </button>
            </div>
          )}
        </PorPartes>
      </details>
      {suyas.length > 0 && (
        <details open={lista.length < 20}>
          <summary>Actas capturadas</summary>
          <PorPartes lista={suyas} de={20}>
            {(a) => (
              <div className="renglon" key={a.id}>
                <div>
                  <strong>
                    {a.seccion} · {nombreCasilla(a.casilla)}
                  </strong>
                  <div className={sumaActa(a, eleccion) === a.total ? 'tenue' : 'mal'}>
                    {sumaActa(a, eleccion) === a.total
                      ? `${numero(a.total)} votos`
                      : `No cuadra: suma ${numero(sumaActa(a, eleccion))} y dice ${numero(a.total)}`}
                    {!a.fotos?.length && ' · sin foto'}
                  </div>
                  <Miniaturas nombres={a.fotos} />
                </div>
                <div className="fila">
                  <button className="boton suave mini" onClick={() => setCapturando(porCasilla(a))}>
                    Revisar
                  </button>
                </div>
              </div>
            )}
          </PorPartes>
        </details>
      )}
      <Ajustes ajustes={ajustes} conActas={actas.size > 0} />
    </>
  );
}

// ---------- la vista ----------------------------------------------------------
export default function Eleccion() {
  useSincronizar(30000); // ese día los datos cambian a cada rato
  const mapaRef = useRef(null);
  const panelRef = useRef(null);
  const map = useMap(mapaRef);
  useMiUbicacion(map);
  const capturadas = useRegistros('casilla');
  const simpatizantes = useRegistros('simpatizante');
  const personas = useRegistros('persona');
  const listaActas = useRegistros('acta');
  const ajustes = ajustesEleccion(useRegistros('ajuste'));

  const [plegado, setPlegado] = useState(false);
  const [parte, setParte] = useState('casillas');
  const [pintar, setPintar] = useState('representante');
  const [distrito, setDistrito] = useState('');
  const [seccion, setSeccion] = useState(null);
  const [eleccionId, setEleccionId] = useState(ajustes.elecciones[0].id);
  const [capturando, setCapturando] = useState(null);
  const [base, setBase] = useState(null); // { casillas, secciones, polys }
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([cargarCasillas(), cargarSecciones()])
      .then(([casillas, s]) => setBase({ casillas, secciones: s.colonias, polys: s.polys }))
      .catch((e) => setError(e.message));
  }, []);

  const eleccion = ajustes.elecciones.find((e) => e.id === eleccionId) || ajustes.elecciones[0];
  const actas = useMemo(() => new Map(listaActas.map((a) => [a.id, a])), [listaActas]);
  const porSeccion = useMemo(
    () => (base ? juntarCasillas(base.casillas, capturadas) : new Map()),
    [base, capturadas]
  );
  const distritoDe = useMemo(() => new Map((base?.secciones || []).map((s) => [s.s, s.dl])), [base]);
  const incluye = (s) => (seccion ? s === seccion : !distrito || distritoDe.get(s) === Number(distrito));
  const lista = useMemo(
    () => [...porSeccion].filter(([s]) => incluye(s)).flatMap(([, l]) => l),
    [porSeccion, seccion, distrito, distritoDe]
  );
  const gente = useMemo(
    () => simpatizantes.filter((s) => (!seccion && !distrito) || incluye(Number(s.seccion))),
    [simpatizantes, seccion, distrito, distritoDe]
  );
  // Quién puede cuidar casilla: los que se ofrecieron y el personal.
  const candidatos = useMemo(
    () => [...simpatizantes.filter((s) => s.ayuda?.includes('representante')), ...personas],
    [simpatizantes, personas]
  );

  // --- mapa -----------------------------------------------------------------
  const capa = useRef(null);
  useEffect(() => {
    if (!map || !base) return undefined;
    const poligonos = new Map();
    const g = L.layerGroup().addTo(map);
    for (const { s, k } of base.secciones) {
      const p = L.polygon(base.polys[k], { weight: 1, fillOpacity: 0.5 })
        .bindTooltip(`Sección ${s}`)
        .on('click', () => {
          setSeccion(s);
          setCapturando(null);
          setPlegado(false);
        })
        .addTo(g);
      poligonos.set(s, p);
    }
    capa.current = poligonos;
    return () => {
      capa.current = null;
      g.remove();
    };
  }, [map, base]);

  const faltanPorSeccion = useMemo(() => {
    const m = new Map();
    for (const s of simpatizantes) {
      if (s.postura === 'apoya' && !s.voto && s.seccion) m.set(Number(s.seccion), (m.get(Number(s.seccion)) || 0) + 1);
    }
    return m;
  }, [simpatizantes]);

  useEffect(() => {
    if (!capa.current) return;
    const lideres = new Map();
    if (parte === 'conteo') {
      for (const s of new Set(listaActas.map((a) => a.seccion))) {
        const r = contar(listaActas, eleccion, (a) => a.seccion === s);
        if (r.total > 0) lideres.set(s, COLOR_FUERZA[r.lugares[0].id] || '#57606a');
      }
    }
    for (const [s, p] of capa.current) {
      const casillas = porSeccion.get(s) || [];
      let color = GRIS;
      if (parte === 'casillas') color = semaforo(casillas, (c) => c[pintar]);
      else if (parte === 'conteo') color = lideres.get(s) || GRIS;
      else {
        const n = faltanPorSeccion.get(s) || 0;
        color = n === 0 ? GRIS : n < 5 ? '#9dc8f7' : n < 20 ? '#519ced' : '#0f4a96';
      }
      const dentro = incluye(s);
      const elegida = s === seccion;
      p.setStyle({
        color: elegida ? '#1a1a2e' : '#fff',
        weight: elegida ? 4 : 1,
        fillColor: color,
        fillOpacity: dentro ? 0.6 : 0.12
      });
      if (elegida) p.bringToFront();
    }
  }, [map, base, parte, pintar, porSeccion, listaActas, eleccion, faltanPorSeccion, seccion, distrito, distritoDe]);

  // Las casillas con ubicación, encima de las secciones.
  useEffect(() => {
    if (!map || parte !== 'casillas') return undefined;
    const g = L.layerGroup().addTo(map);
    for (const c of lista) {
      if (c.lat == null) continue;
      L.circleMarker([c.lat, c.lng], {
        radius: 8, color: '#fff', weight: 2, fillColor: c[pintar] ? VERDE : '#c1121f', fillOpacity: 1
      })
        .bindTooltip(`${c.seccion} · ${nombreCasilla(c.casilla)}`)
        .on('click', () => setSeccion(c.seccion))
        .addTo(g);
    }
    return () => g.remove();
  }, [map, parte, pintar, lista]);

  function irASeccion(texto) {
    const s = Number(texto);
    if (!base || !porSeccion.has(s)) return;
    setSeccion(s);
    setCapturando(null);
    map?.fitBounds(ringsBounds(base.polys['S' + s]), { padding: [40, 40], maxZoom: 16 });
  }

  const faltanDias = Math.round((new Date(ajustes.dia + 'T00:00') - new Date(dia() + 'T00:00')) / 86400000);
  return (
    <div className="contenido">
      <div className="mapa" ref={mapaRef} />
      <div className={'panel campana' + (plegado ? ' plegado' : '')} ref={panelRef}>
        <AsaPanel plegado={plegado} onCambiar={setPlegado} panelRef={panelRef} />
        <Partes
          valor={parte}
          onCambiar={(p) => {
            setParte(p);
            setCapturando(null);
          }}
          opciones={[
            ['casillas', 'Casillas'],
            ['movilizar', 'Movilizar'],
            ['conteo', 'Conteo']
          ]}
        />
        <p className="nota">
          {fechaLarga(ajustes.dia)}
          {faltanDias > 0 && ` · faltan ${faltanDias} días`}
          {faltanDias === 0 && ' · es hoy'}
        </p>
        <EstadoNube />
        {error && <div className="error">{error}</div>}
        <div className="dos">
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            placeholder="Ir a la sección…"
            aria-label="Ir a la sección"
            onChange={(e) => irASeccion(e.target.value)}
          />
          <select
            className="selector"
            value={distrito}
            aria-label="Distrito"
            onChange={(e) => {
              setDistrito(e.target.value);
              setSeccion(null);
            }}
          >
            <option value="">Todo Morelia</option>
            {DISTRITOS.map((d) => (
              <option key={d} value={d}>
                Distrito {d}
              </option>
            ))}
          </select>
        </div>
        {seccion && (
          <div className="renglon en-linea">
            <strong>Solo la sección {seccion}</strong>
            <button className="boton suave mini" onClick={() => setSeccion(null)}>
              Ver todas
            </button>
          </div>
        )}
        {!base && !error && <p>Cargando casillas…</p>}
        {base && parte === 'casillas' && (
          <>
            <Campo titulo="Pintar el mapa por">
              <select className="selector" value={pintar} onChange={(e) => setPintar(e.target.value)}>
                <option value="representante">Tiene representante</option>
                <option value="llego">Ya llegó el representante</option>
                <option value="instalada">Ya se instaló</option>
                <option value="cerrada">Ya cerró</option>
              </select>
            </Campo>
            <Leyenda
              puntos={[
                [VERDE, 'Todas sus casillas'],
                [AMBAR, 'Solo algunas'],
                [GRIS, 'Ninguna']
              ]}
            />
            <Yo />
            <Casillas
              lista={lista}
              seccion={seccion}
              porSeccion={porSeccion}
              actas={actas}
              eleccion={eleccion}
              candidatos={candidatos}
              alCapturar={(c) => {
                setParte('conteo');
                setCapturando(c);
              }}
            />
          </>
        )}
        {base && parte === 'movilizar' && (
          <>
            <Leyenda
              puntos={[
                ['#0f4a96', 'Faltan 20 o más de votar'],
                ['#519ced', 'De 5 a 19'],
                ['#9dc8f7', 'De 1 a 4'],
                [GRIS, 'Ninguno']
              ]}
            />
            <Movilizar simpatizantes={gente} />
          </>
        )}
        {base && parte === 'conteo' && (
          <>
            <Yo />
            <Conteo
              lista={lista}
              actas={actas}
              eleccion={eleccion}
              ajustes={ajustes}
              setEleccion={setEleccionId}
              capturando={capturando}
              setCapturando={setCapturando}
              incluye={incluye}
            />
          </>
        )}
      </div>
    </div>
  );
}
