// La app de Android completa: barra de secciones abajo y todas las funciones de
// GeoBrigada. "Mi ruta" es propia de la app (usa el motor nativo); las demás
// secciones son las mismas vistas de la web.
import React, { useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { leerParametros } from '../src/lib/links.js';
import { cargarRutaActiva } from '../src/lib/storage.js';
import { registrarAtras } from '../src/lib/atras.js';
import Coordinador from '../src/views/Coordinador.jsx';
import Bardas from '../src/views/Bardas.jsx';
import EnVivo from '../src/views/EnVivo.jsx';
import Cobertura from '../src/views/Cobertura.jsx';
import Historial from '../src/views/Historial.jsx';
import Brigadas from '../src/views/Brigadas.jsx';
import Resultados from '../src/views/Resultados.jsx';
import Tablero from '../src/views/Tablero.jsx';
import { SECCIONES as CAMPANA } from '../src/views/campana/index.jsx';
import AvisoNuevo from '../src/components/AvisoNuevo.jsx';
import Recorrido from './views/Recorrido.jsx';
import Preparar from './views/Preparar.jsx';
import { abrirLink } from './lib/abrirLink.js';
import { aplicar, buscarActualizacion, hayLista, pendienteConDatos, versionActual } from './lib/actualizar.js';

const BARRA = [
  { id: 'ruta', icono: '🚶', titulo: 'Mi ruta' },
  { id: 'coordinador', icono: '🗺️', titulo: 'Planear' },
  { id: 'bardas', icono: '🧱', titulo: 'Bardas' },
  { id: 'envivo', icono: '📡', titulo: 'En vivo' },
  { id: 'mas', icono: '☰', titulo: 'Más' }
];
const MAS = [
  ...CAMPANA,
  { id: 'cobertura', icono: '🎨', titulo: 'Cobertura', texto: 'Colonias y cuadras ya cubiertas' },
  { id: 'historial', icono: '📋', titulo: 'Historial', texto: 'Reportes de todos los equipos' },
  { id: 'brigadas', icono: '👥', titulo: 'Brigadas', texto: 'Repartir colonias entre brigadas' },
  { id: 'resultados', icono: '🗳️', titulo: 'Resultados', texto: 'Cómo se ha votado desde 2015 y a dónde conviene ir' },
  { id: 'tablero', icono: '📊', titulo: 'Tablero', texto: 'Avance contra la meta y reporte semanal' },
  { id: 'preparar', icono: '🔧', titulo: 'Preparar teléfono', texto: 'Permisos para grabar con la pantalla apagada' }
];
const TITULOS = Object.fromEntries([...BARRA, ...MAS].map((s) => [s.id, s.titulo]));

// "Mi ruta" cuando todavía no hay ruta: se abre desde el link del coordinador.
function SinRuta({ alPreparar }) {
  const [texto, setTexto] = useState('');
  const [error, setError] = useState('');
  function abrir() {
    if (!abrirLink(texto)) setError('Ese texto no trae un link de ruta. Copia el mensaje completo que te mandaron.');
  }
  return (
    <div className="pagina">
      <h2>Todavía no tienes ruta</h2>
      <p>Toca en WhatsApp el link que te mandó tu coordinador. Si se abre el navegador en vez de la app, pégalo aquí:</p>
      <textarea
        rows="3"
        value={texto}
        placeholder="Pega aquí el mensaje o el link"
        onChange={(e) => {
          setTexto(e.target.value);
          setError('');
        }}
      />
      {error && <div className="error">{error}</div>}
      <button className="boton primario grande" onClick={abrir} disabled={!texto.trim()}>
        Abrir mi ruta
      </button>
      <button className="boton suave grande" onClick={alPreparar}>
        🔧 Preparar mi teléfono
      </button>
    </div>
  );
}

// Al pie de "Más": qué versión trae el teléfono y si ya hay otra lista.
function Version() {
  const [fecha, setFecha] = useState(null);
  const [lista, setLista] = useState(false);
  const [conDatos, setConDatos] = useState(null);
  const [bajando, setBajando] = useState(false);
  useEffect(() => {
    const revisar = () => {
      setConDatos(pendienteConDatos());
      hayLista().then(setLista);
    };
    versionActual().then((v) => setFecha(new Date(v.fecha * 1000)));
    revisar();
    window.addEventListener('geobrigada:version-lista', revisar);
    return () => window.removeEventListener('geobrigada:version-lista', revisar);
  }, []);
  return (
    <div className="version">
      {lista && (
        <div className="aviso">
          Ya se descargó una versión nueva. Se pone sola la próxima vez que abras la app.
          <span className="boton exito grande" role="button" tabIndex={0} onClick={aplicar}>
            Actualizar ahora
          </span>
        </div>
      )}
      {!lista && conDatos && (
        <div className="aviso">
          Hay una versión nueva. Se baja sola cuando el teléfono esté en Wi-Fi, para no gastarte datos
          {conDatos.bytes ? ` (pesa ${(conDatos.bytes / 1048576).toFixed(1)} MB)` : ''}.
          <span
            className="boton suave"
            role="button"
            tabIndex={0}
            onClick={async () => {
              setBajando(true);
              await buscarActualizacion({ aunConDatos: true });
              setBajando(false);
            }}
          >
            {bajando ? 'Bajando…' : 'Bajarla ahora con datos'}
          </span>
        </div>
      )}
      {fecha && (
        <p className="nota">
          Versión del {fecha.toLocaleString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </p>
      )}
    </div>
  );
}

export default function AppMovil() {
  const [params, setParams] = useState(() => leerParametros() || cargarRutaActiva());
  const [seccion, setSeccion] = useState(params ? 'ruta' : 'coordinador');
  const [contexto, setContexto] = useState(null);
  const [borrador, setBorrador] = useState(null); // lo que otra sección deja ya escrito en una de Campaña

  useEffect(() => {
    const alCambiarLink = () => {
      setParams(leerParametros() || cargarRutaActiva());
      setSeccion('ruta');
    };
    window.addEventListener('geobrigada:link', alCambiarLink);
    return () => window.removeEventListener('geobrigada:link', alCambiarLink);
  }, []);

  // Botón "atrás": primero regresa a la sección principal y luego manda la app
  // al fondo. Nunca la cierra: un toque sin querer no debe costar nada.
  const inicio = params ? 'ruta' : 'coordinador';
  const actual = useRef();
  actual.current = { seccion, inicio };
  useEffect(
    () =>
      registrarAtras(() => {
        const { seccion: s, inicio: i } = actual.current;
        if (s === i) CapApp.minimizeApp();
        else setSeccion(MAS.some((m) => m.id === s) ? 'mas' : i);
        return true;
      }),
    []
  );

  const planear = (c) => {
    setContexto({ ...c, sello: Date.now() });
    setSeccion('coordinador');
  };
  const preparar = () => setSeccion('preparar');
  // Ir a una sección desde el menú empieza en limpio; desde otra pantalla, con su borrador.
  const ir = (id, conQue = null) => {
    setBorrador(conQue);
    setSeccion(id);
  };
  const deCampana = CAMPANA.find((s) => s.id === seccion);
  const enBarra = MAS.some((m) => m.id === seccion) ? 'mas' : seccion;

  return (
    <div className="app app-movil">
      <AvisoNuevo abrirRuta={(q) => abrirLink('https://geobrigada.netlify.app/' + q)} />
      {/* "Mi ruta" se queda montada aunque se vea otra sección: así no hay que
          volver a calcular la división cada vez que se cambia de pestaña. */}
      {params && (
        <div className="seccion" hidden={seccion !== 'ruta'}>
          <Recorrido key={JSON.stringify(params)} params={params} visible={seccion === 'ruta'} alPreparar={preparar} alAnotar={(id, conQue = {}) => ir(id, conQue)} />
        </div>
      )}
      {!(seccion === 'ruta' && params) && (
        <div className="seccion">
          <header className="encabezado">
            <h1>{TITULOS[seccion]}</h1>
          </header>
          {seccion === 'ruta' && <SinRuta alPreparar={preparar} />}
          {seccion === 'coordinador' && <Coordinador contexto={contexto} onAvisar={(b) => ir('avisos', b)} />}
          {seccion === 'bardas' && <Bardas />}
          {seccion === 'envivo' && <EnVivo />}
          {seccion === 'cobertura' && <Cobertura />}
          {seccion === 'historial' && <Historial />}
          {seccion === 'brigadas' && <Brigadas onPlanear={planear} />}
          {seccion === 'resultados' && <Resultados onPlanear={planear} />}
          {seccion === 'tablero' && <Tablero />}
          {seccion === 'preparar' && <Preparar />}
          {deCampana && <deCampana.Vista borrador={borrador || undefined} />}
          {seccion === 'mas' && (
            <div className="pagina menu-mas">
              {MAS.map((m) => (
                <button key={m.id} onClick={() => ir(m.id)}>
                  <span className="icono">{m.icono}</span>
                  <span>
                    <strong>{m.titulo}</strong>
                    <span>{m.texto}</span>
                  </span>
                </button>
              ))}
              <Version />
            </div>
          )}
        </div>
      )}
      <nav className="barra">
        {BARRA.map((s) => (
          <button key={s.id} className={enBarra === s.id ? 'activa' : ''} onClick={() => ir(s.id)}>
            <span className="icono">{s.icono}</span>
            {s.titulo}
          </button>
        ))}
      </nav>
    </div>
  );
}
