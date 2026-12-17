// Resultado de una zona: barras por fuerza política, participación y, si ya se
// eligió con quién va la campaña, cómo quedó contra el rival más fuerte.
import React from 'react';
import { lugares, participacion, balance, COLOR_FUERZA } from '../lib/resultados.js';

const n = (x) => Math.round(x).toLocaleString('es-MX');

export default function FichaResultado({ titulo, nota, r, eleccion, mia = -1, estimado, children }) {
  const orden = lugares(r);
  const b = mia >= 0 ? balance(r, mia) : null;
  // "Casi empate" con la misma frontera que el color del mapa.
  const puntos = b && (Math.abs(b.margen) < 10 ? Math.abs(b.margen).toFixed(1) : Math.round(Math.abs(b.margen)));
  return (
    <div className="ficha-resultado">
      <strong className="ficha-titulo">{titulo}</strong>
      <div className="nota" style={{ margin: '2px 0 8px' }}>{nota}</div>
      {b && (
        <div className="ficha-balance">
          <strong>{eleccion.fuerzas[mia].n}</strong>{' '}
          {b.margen >= 0 ? 'ganó aquí por' : 'perdió aquí por'} <strong>{puntos} puntos</strong>
          {' '}({estimado ? '~' : ''}{n(Math.abs(b.diferencia))} votos) {b.margen >= 0 ? 'a' : 'contra'} {eleccion.fuerzas[b.rival].n}
        </div>
      )}
      <table className="tabla-votos">
        <tbody>
          {orden.map((x) => (
            <tr key={x.i}>
              <th scope="row">{eleccion.fuerzas[x.i].n}</th>
              <td className="celda-barra">
                <span
                  style={{
                    width: `${(100 * x.pct) / Math.max(1, orden[0].pct)}%`,
                    background: COLOR_FUERZA[eleccion.fuerzas[x.i].id]
                  }}
                />
              </td>
              <td className="num">{x.pct.toFixed(1)} %</td>
              <td className="num tenue">{n(x.votos)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="nota" style={{ margin: '6px 0 0' }}>
        Votó el <strong>{participacion(r).toFixed(0)} %</strong>: {estimado ? '~' : ''}{n(r.total)} de {n(r.lista)} electores
        {' '}· {n(r.otros)} nulos o no registrados
      </div>
      {children}
    </div>
  );
}
