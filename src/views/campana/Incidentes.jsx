// Incidentes en la calle: qué pasó, dónde, con foto, y si ya se atendió.
import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { guardar, borrar, useRegistros } from '../../lib/registros.js';
import { cuando, dia, firma } from '../../lib/campana.js';
import { descargarExcel } from '../../lib/excel.js';
import { useMap } from '../../components/useMap.js';
import { useMiUbicacion } from '../../components/useMiUbicacion.js';
import AsaPanel from '../../components/AsaPanel.jsx';
import {
  Campo, EstadoNube, Fichas, Fotos, Lugar, Miniaturas, PorPartes, Quitar, Yo, useGuardar
} from '../../components/campana.jsx';

const CLASES = [
  ['propaganda', '🏷️ Propaganda dañada'],
  ['agresion', '🚨 Agresión o amenaza'],
  ['irregularidad', '🗳️ Irregularidad electoral'],
  ['accidente', '🩹 Accidente'],
  ['otro', '❗ Otro']
];
const tituloClase = (id) => CLASES.find((c) => c[0] === id)?.[1] || '❗ Otro';
const VACIO = { clase: 'propaganda', texto: '', colonia: '', seccion: '', lat: null, lng: null, fotos: [] };

export default function Incidentes({ borrador }) {
  const mapaRef = useRef(null);
  const panelRef = useRef(null);
  const map = useMap(mapaRef);
  useMiUbicacion(map);
  const todos = useRegistros('incidente');
  const [plegado, setPlegado] = useState(false);
  const [f, setF] = useState(() => (borrador ? { ...VACIO, ...borrador } : null));
  const [ver, setVer] = useState('abiertos');
  const g = useGuardar();
  const visibles = todos.filter((i) => ver === 'todos' || (ver === 'atendidos' ? i.atendido : !i.atendido));
  const cambiar = (c) => setF((x) => ({ ...x, ...c }));

  useEffect(() => {
    if (!map) return undefined;
    const capa = L.layerGroup().addTo(map);
    for (const i of visibles) {
      if (i.lat == null) continue;
      const pin = document.createElement('div');
      pin.style.background = i.atendido ? '#2a9d3a' : '#c1121f';
      pin.textContent = tituloClase(i.clase).split(' ')[0];
      L.marker([i.lat, i.lng], {
        icon: L.divIcon({ className: 'pin-barda', html: pin, iconSize: [26, 26], iconAnchor: [13, 13] })
      })
        .on('click', () => {
          setPlegado(false);
          document.getElementById('inc-' + i.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        })
        .addTo(capa);
    }
    return () => capa.remove();
  }, [map, todos, ver]);

  async function enviar(e) {
    e.preventDefault();
    const datos = { ...f, texto: f.texto.trim(), atendido: null, ...firma() };
    if (await g.intentar(() => guardar('incidente', datos))) setF(null);
  }
  const excel = () =>
    g.intentar(() =>
      descargarExcel(`Incidentes ${dia()}`, [
        {
          nombre: 'Incidentes',
          filas: todos.map((i) => ({
            Fecha: new Date(i.fecha),
            Tipo: tituloClase(i.clase).replace(/^\S+ /, ''),
            'Qué pasó': i.texto,
            Colonia: i.colonia,
            Sección: i.seccion,
            Ubicación: i.lat != null ? `https://www.google.com/maps?q=${i.lat},${i.lng}` : '',
            Reportó: i.quien,
            Atendido: i.atendido ? new Date(i.atendido) : '',
            Fotos: (i.fotos || []).length
          }))
        }
      ])
    );

  return (
    <div className="contenido">
      <div className="mapa" ref={mapaRef} />
      <div className={'panel campana' + (plegado ? ' plegado' : '')} ref={panelRef}>
        <AsaPanel plegado={plegado} onCambiar={setPlegado} panelRef={panelRef} />
        <EstadoNube />
        {!f ? (
          <button className="boton primario ancho" onClick={() => setF(VACIO)}>
            ⚠️ Reportar incidente
          </button>
        ) : (
          <form onSubmit={enviar}>
            <h2>Reportar incidente</h2>
            <Yo />
            <Fichas una opciones={CLASES} elegidas={[f.clase]} onCambiar={([clase]) => cambiar({ clase })} />
            {(f.clase === 'agresion' || f.clase === 'accidente') && (
              <div className="error">
                Primero ponte a salvo. Esto avisa a tu coordinador, no a emergencias.{' '}
                <a className="boton peligro mini" href="tel:911">
                  📞 Llamar al 911
                </a>
              </div>
            )}
            <Campo titulo="¿Qué pasó?">
              <textarea rows="3" value={f.texto} onChange={(e) => cambiar({ texto: e.target.value })} />
            </Campo>
            <Lugar valor={f} onCambiar={cambiar} />
            <Fotos tipo="incidente" nombres={f.fotos} onCambiar={(fotos) => cambiar({ fotos })} />
            <div className="fila">
              <button className="boton primario" disabled={g.ocupado || !f.texto.trim()}>
                Guardar
              </button>
              <button type="button" className="boton suave" onClick={() => setF(null)}>
                Cancelar
              </button>
            </div>
          </form>
        )}
        {g.error}
        <select className="selector" value={ver} onChange={(e) => setVer(e.target.value)} aria-label="Mostrar">
          <option value="abiertos">Sin atender ({todos.filter((i) => !i.atendido).length})</option>
          <option value="atendidos">Atendidos</option>
          <option value="todos">Todos</option>
        </select>
        {visibles.length === 0 && <p className="nota">No hay incidentes aquí.</p>}
        <PorPartes lista={visibles} de={20} key={ver}>
          {(i) => (
            <div className="renglon" key={i.id} id={'inc-' + i.id}>
              <div>
                <strong>{tituloClase(i.clase)}</strong>
                <div>{i.texto}</div>
                <div className="tenue">
                  {[i.colonia, i.seccion && `Sección ${i.seccion}`].filter(Boolean).join(' · ')}
                </div>
                <div className="nota">
                  {cuando(i.fecha)}
                  {i.quien && ` · ${i.quien}`}
                  {i.atendido && ` · atendido ${cuando(i.atendido)}`}
                </div>
                <Miniaturas nombres={i.fotos} />
              </div>
              <div className="fila">
                <button
                  className={'boton mini ' + (i.atendido ? 'suave' : 'exito')}
                  onClick={() =>
                    g.intentar(() =>
                      guardar('incidente', { atendido: i.atendido ? null : new Date().toISOString() }, i.id)
                    )
                  }
                >
                  {i.atendido ? 'Volver a abrir' : '✓ Atendido'}
                </button>
                {i.lat != null && (
                  <button className="boton suave mini" onClick={() => map?.setView([i.lat, i.lng], 17)}>
                    📍 Ver
                  </button>
                )}
                <Quitar onQuitar={() => g.intentar(() => borrar('incidente', i.id))} />
              </div>
            </div>
          )}
        </PorPartes>
        {todos.length > 0 && (
          <button className="boton exito" onClick={excel}>
            📊 Descargar Excel
          </button>
        )}
      </div>
    </div>
  );
}
