// Cómo ha votado una zona en las elecciones del mismo cargo: quién ganó cada
// vez, cuánto sacó nuestra fuerza y cuánta gente votó.
import React from 'react';
import { lugares, participacion, pct, miLugar, COLOR_FUERZA } from '../lib/resultados.js';

// filas: [{ eleccion, r }], de la más nueva a la más vieja; r puede faltar.
export default function HistorialVotos({ filas, fuerza, actual, onElegir }) {
  if (filas.length < 2) return null;
  const hayMia = filas.some((f) => miLugar(f.eleccion, fuerza) >= 0);
  return (
    <div className="historial-votos">
      <strong>Cómo ha votado</strong>
      <table>
        <thead>
          <tr>
            <th scope="col">Año</th>
            <th scope="col">Ganó</th>
            {hayMia && <th scope="col" className="num">Nosotros</th>}
            <th scope="col" className="num">Votó</th>
          </tr>
        </thead>
        <tbody>
          {filas.map(({ eleccion: e, r }) => {
            const g = r && lugares(r)[0];
            const i = miLugar(e, fuerza);
            return (
              <tr key={e.id} className={e.id === actual ? 'activa' : ''}>
                <th scope="row">
                  <button className="enlace" onClick={() => onElegir(e.id)} aria-label={`Ver ${e.nombre}`}>{e.anio}</button>
                </th>
                {r ? (
                  <>
                    <td>
                      <span className="punto-fuerza" style={{ background: COLOR_FUERZA[e.fuerzas[g.i].id] }} />
                      {e.fuerzas[g.i].n} <span className="tenue">{g.pct.toFixed(0)} %</span>
                    </td>
                    {hayMia && (
                      <td className="num">
                        {i < 0 ? '—' : (
                          <>
                            <strong>{pct(r.votos[i], r.total).toFixed(0)} %</strong>
                            {i === g.i ? ' ✓' : ''}
                          </>
                        )}
                      </td>
                    )}
                    <td className="num tenue">{participacion(r).toFixed(0)} %</td>
                  </>
                ) : (
                  <td colSpan={hayMia ? 3 : 2} className="tenue">Sin dato</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
