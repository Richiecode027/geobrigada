// Avisos a los equipos: un mensaje (y si hace falta, una ruta nueva) que sale
// encima de la app de cada quien, y quién ya se enteró.
import React, { useState } from 'react';
import { guardar, borrar, useRegistros } from '../../lib/registros.js';
import { brigadasConocidas, cuando, datosDeRuta, firma } from '../../lib/campana.js';
import { idDispositivo } from '../../lib/dispositivo.js';
import { Campo, EstadoNube, PorPartes, Quitar, Sugerido, Yo, useGuardar } from '../../components/campana.jsx';

const VACIO = { texto: '', brigada: '', equipo: '', link: '' };
const para = (a) => [a.brigada, a.equipo && `equipo ${a.equipo}`].filter(Boolean).join(', ') || 'todos';

export default function Avisos({ borrador }) {
  const avisos = useRegistros('aviso');
  const enterados = useRegistros('enterado');
  const personas = useRegistros('persona');
  const [f, setF] = useState({ ...VACIO, ...borrador });
  const [mandado, setMandado] = useState(false);
  const g = useGuardar();
  const cambiar = (c) => {
    setF({ ...f, ...c });
    setMandado(false);
  };
  const linkMalo = Boolean(f.link.trim() && !datosDeRuta(f.link));

  async function mandar(e) {
    e.preventDefault();
    const datos = {
      texto: f.texto.trim(),
      brigada: f.brigada.trim(),
      equipo: f.equipo,
      link: f.link.trim(),
      aparato: idDispositivo(),
      ...firma()
    };
    if (await g.intentar(() => guardar('aviso', datos))) {
      setF(VACIO);
      setMandado(true);
    }
  }

  return (
    <div className="tablero campana">
      <Yo />
      <EstadoNube />
      <form className="tarjeta" onSubmit={mandar}>
        <h2>Mandar un aviso</h2>
        <Campo titulo="Mensaje">
          <textarea rows="3" value={f.texto} onChange={(e) => cambiar({ texto: e.target.value })} />
        </Campo>
        <div className="dos">
          <Campo titulo="Brigada" nota="Vacío = todas.">
            <Sugerido
              opciones={brigadasConocidas(personas)}
              value={f.brigada}
              onChange={(e) => cambiar({ brigada: e.target.value })}
            />
          </Campo>
          <Campo titulo="Equipo" nota="Si alguien no tiene ruta abierta, también le sale.">
            <select className="selector" value={f.equipo} onChange={(e) => cambiar({ equipo: e.target.value })}>
              <option value="">Todos</option>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={String(n)}>
                  Equipo {n}
                </option>
              ))}
            </select>
          </Campo>
        </div>
        <Campo titulo="Cambiarles la ruta (opcional)" nota="Pega el link de la ruta nueva, el que sale en Planear.">
          <input type="text" value={f.link} onChange={(e) => cambiar({ link: e.target.value })} />
        </Campo>
        {linkMalo && <div className="error">Ese texto no trae un link de ruta.</div>}
        {g.error}
        <button className="boton primario ancho" disabled={g.ocupado || !f.texto.trim() || linkMalo}>
          📣 Mandar aviso
        </button>
        {mandado && (
          <div className="aviso bien">
            ✓ Aviso guardado. A cada quien le sale cuando tiene internet y la app abierta, o el recorrido grabando.
          </div>
        )}
      </form>
      <section className="tarjeta">
        <h2>Avisos mandados</h2>
        {avisos.length === 0 && <p className="nota">Todavía no hay avisos.</p>}
        <PorPartes lista={avisos} de={20}>
          {(a) => {
            const leyeron = enterados.filter((e) => e.aviso === a.id);
            return (
              <div className="renglon" key={a.id}>
                <div>
                  <strong>{a.texto}</strong>
                  <div className="tenue">
                    Para {para(a)}
                    {a.link && ' · lleva ruta nueva'}
                  </div>
                  <div className="nota">
                    {cuando(a.fecha)}
                    {a.quien && ` · ${a.quien}`}
                  </div>
                  {leyeron.length > 0 ? (
                    <details>
                      <summary>
                        ✓ {leyeron.length} {leyeron.length === 1 ? 'enterado' : 'enterados'}
                      </summary>
                      {leyeron.map((e) => (
                        <div className="tenue" key={e.id}>
                          {e.quien || 'Sin nombre'}
                          {e.brigadaQuien && ` · ${e.brigadaQuien}`} · {cuando(e.fecha)}
                        </div>
                      ))}
                    </details>
                  ) : (
                    <div className="tenue">Nadie ha tocado «Enterado» todavía.</div>
                  )}
                </div>
                <div className="fila">
                  <Quitar onQuitar={() => g.intentar(() => borrar('aviso', a.id))} />
                </div>
              </div>
            );
          }}
        </PorPartes>
      </section>
    </div>
  );
}
