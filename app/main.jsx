// Entrada de la APP de Android. La web entra por src/main.jsx.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App as CapApp } from '@capacitor/app';
import 'leaflet/dist/leaflet.css';
import '../src/styles.css';
import './app.css';
import './lib/puente.js'; // antes que las vistas: les presta compartir, descargar, etc.
import { abrirLink } from './lib/abrirLink.js';
import { buscarActualizacion, confirmar } from './lib/actualizar.js';
import { subirPendientes } from '../src/lib/nube.js';
import AppMovil from './AppMovil.jsx';

async function arrancar() {
  try {
    // Link de brigadista que abrió la app estando cerrada. Solo se pregunta
    // una vez: getLaunchUrl() siempre regresa ESE, aunque lleguen otros.
    const lanzada = await CapApp.getLaunchUrl();
    if (lanzada?.url) abrirLink(lanzada.url);
    CapApp.addListener('appUrlOpen', (e) => abrirLink(e.url));
  } catch {
    /* sin esto la app abre igual, solo que sin el atajo del link */
  }
  createRoot(document.getElementById('root')).render(<AppMovil />);
  // Si la pantalla principal sí se dibujó, esta versión sirve.
  setTimeout(() => {
    if (!document.querySelector('.barra')) return;
    confirmar();
    buscarActualizacion();
  }, 3000);
}
arrancar();

// Reportes que se terminaron sin señal: salen solos en cuanto hay internet,
// sin que el brigadista tenga que volver a abrir su ruta.
const reintentar = () => subirPendientes().catch(() => {});
reintentar();
window.addEventListener('online', reintentar);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  reintentar();
  buscarActualizacion();
});
// Al pasar de datos a Wi-Fi, que baje la versión nueva que estaba esperando.
navigator.connection?.addEventListener?.('change', () => {
  if (navigator.connection.type === 'wifi') buscarActualizacion();
});

// Guarda los mapas ya vistos para que se sigan viendo sin señal.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
