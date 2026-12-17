// Las secciones de Campaña. Esta lista es la única: la web (pestaña "Campaña")
// y la app (menú "Más") salen de aquí, así que una nueva aparece en las dos.
import React, { useState } from 'react';
import Simpatizantes from './Simpatizantes.jsx';
import Visitas from './Visitas.jsx';
import Eleccion from './Eleccion.jsx';
import Avisos from './Avisos.jsx';
import Incidentes from './Incidentes.jsx';
import Personal from './Personal.jsx';
import Material from './Material.jsx';

export const SECCIONES = [
  { id: 'simpatizantes', icono: '🤝', titulo: 'Simpatizantes', texto: 'Quién nos apoya y qué le prometimos', Vista: Simpatizantes },
  { id: 'visitas', icono: '🚪', titulo: 'Visitas', texto: 'Qué contestó la gente casa por casa y a dónde regresar', Vista: Visitas },
  { id: 'eleccion', icono: '📥', titulo: 'Día de la elección', texto: 'Casillas, movilizar y conteo de actas', Vista: Eleccion },
  { id: 'avisos', icono: '📣', titulo: 'Avisos', texto: 'Mandar un mensaje o una ruta nueva a los equipos', Vista: Avisos },
  { id: 'incidentes', icono: '⚠️', titulo: 'Incidentes', texto: 'Reportar un problema con foto y ubicación', Vista: Incidentes },
  { id: 'personal', icono: '🙋', titulo: 'Personal', texto: 'Pasar lista, horas y km de cada quien', Vista: Personal },
  { id: 'material', icono: '📦', titulo: 'Material', texto: 'Qué llegó, quién lo tiene y cuánto queda', Vista: Material }
];

// `inicial` = { id, borrador, sello }: otra pantalla pide abrir una sección
// con algo ya puesto (Planear → "Avisar en la app").
export default function Campana({ inicial }) {
  const [abierta, setAbierta] = useState(inicial?.id || null);
  const s = SECCIONES.find((x) => x.id === abierta);
  if (!s) {
    return (
      <div className="tablero menu-campana">
        {SECCIONES.map((x) => (
          <button key={x.id} className="tarjeta" onClick={() => setAbierta(x.id)}>
            <span className="icono">{x.icono}</span>
            <span>
              <strong>{x.titulo}</strong>
              <span>{x.texto}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <>
      <nav className="sub-campana">
        {SECCIONES.map((x) => (
          <button key={x.id} className={x.id === abierta ? 'activa' : ''} onClick={() => setAbierta(x.id)}>
            {x.icono} {x.titulo}
          </button>
        ))}
      </nav>
      <s.Vista borrador={inicial?.id === abierta ? inicial.borrador : undefined} />
    </>
  );
}
