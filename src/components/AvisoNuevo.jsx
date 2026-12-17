// Aviso del coordinador que todavía no se lee: sale encima de cualquier
// pantalla hasta tocar "Enterado". También es quien mantiene al día los datos
// de Campaña mientras la app está a la vista.
import React, { useEffect, useState } from 'react';
import { guardar, useRegistros, useSincronizar } from '../lib/registros.js';
import { avisosParaMi, cuando, datosDeRuta, firma, idEnterado } from '../lib/campana.js';

const irALaRuta = (busqueda) => (window.location.search = busqueda);

export default function AvisoNuevo({ abrirRuta = irALaRuta }) {
  useSincronizar(120000);
  const avisos = useRegistros('aviso');
  const enterados = useRegistros('enterado');
  const [, refrescar] = useState(0);
  useEffect(() => {
    const f = () => refrescar((n) => n + 1);
    window.addEventListener('geobrigada:yo', f);
    window.addEventListener('geobrigada:link', f);
    return () => {
      window.removeEventListener('geobrigada:yo', f);
      window.removeEventListener('geobrigada:link', f);
    };
  }, []);

  const nuevos = avisosParaMi(avisos, enterados);
  const aviso = nuevos[nuevos.length - 1]; // el más viejo primero, para leerlos en orden
  if (!aviso) return null;
  const ruta = datosDeRuta(aviso.link);
  const enterado = () => {
    const { quien, brigadaQuien } = firma();
    return guardar('enterado', { aviso: aviso.id, quien, brigadaQuien }, idEnterado(aviso.id)).catch(() => {});
  };
  return (
    <div className="aviso-nuevo" role="alertdialog" aria-label="Aviso del coordinador">
      <p className="aviso-de">
        📣 {aviso.quien || 'Coordinación'} · {cuando(aviso.fecha)}
        {nuevos.length > 1 && ` · hay ${nuevos.length}`}
      </p>
      <p className="aviso-texto">{aviso.texto}</p>
      <div className="fila">
        <button className={'boton ' + (ruta ? 'suave' : 'primario')} onClick={enterado}>
          Enterado
        </button>
        {ruta && (
          <button
            className="boton primario"
            onClick={async () => {
              await enterado();
              abrirRuta(ruta);
            }}
          >
            Abrir la ruta
          </button>
        )}
      </div>
    </div>
  );
}
