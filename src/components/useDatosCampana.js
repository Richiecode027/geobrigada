// Lo que necesitan Resultados y Tablero: votaciones pasadas, catálogo de colonias y
// todos los reportes de las brigadas. Se carga una vez al abrir la vista.
import { useEffect, useState } from 'react';
import { cargarResultados } from '../lib/resultados.js';
import { todasLasColonias } from '../lib/colonias.js';
import { cargarTodosLosReportes } from '../lib/avance.js';

export function useDatosCampana() {
  const [datos, setDatos] = useState({ cargando: true, reportes: [], colonias: [], d: null });
  useEffect(() => {
    let vivo = true;
    Promise.all([cargarResultados(), todasLasColonias(), cargarTodosLosReportes()])
      .then(([d, colonias, { reportes, sinNube }]) => {
        if (vivo) setDatos({ cargando: false, d, colonias, reportes, sinNube });
      })
      .catch((e) => {
        if (vivo) setDatos((x) => ({ ...x, cargando: false, error: e.message }));
      });
    return () => {
      vivo = false;
    };
  }, []);
  return datos;
}
