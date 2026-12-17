// Qué contestó la gente en una zona: barra de colores y los números al lado.
import React from 'react';
import { RESPUESTAS, frase } from '../lib/visitas.js';

export default function BarraVisitas({ t }) {
  return (
    <>
      {t.contestaron > 0 && (
        <span className="barra-visitas" role="img" aria-label={frase(t)}>
          {RESPUESTAS.filter((r) => r.id !== 'nadie' && t[r.id] > 0).map((r) => (
            <span key={r.id} style={{ flexGrow: t[r.id], background: r.color }} />
          ))}
        </span>
      )}
      <span className="detalle">{frase(t)}</span>
    </>
  );
}
