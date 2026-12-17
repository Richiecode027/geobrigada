// "Preparar teléfono": los permisos que Android exige para grabar durante horas
// con la pantalla apagada, cada uno con su botón. Y la bitácora del motor, para
// saber qué pasó si alguna vez falta un tramo.
import React, { useEffect, useState } from 'react';
import { Rastreo } from '../lib/rastreo.js';

const CLAVE_MANUAL = 'geobrigada_ajustes_xiaomi';

const EVENTOS = {
  arranque: 'Empezó a grabar',
  revivido: 'Android lo cerró y se volvió a prender solo',
  vigia_revive: 'Se había detenido y se volvió a prender solo',
  vigia_bloqueado: '⚠️ Se detuvo y Android no lo dejó volver',
  bloqueado: '⚠️ Android no dejó prender el GPS sin la app abierta',
  quitada_de_recientes: 'Cerraste la app; siguió grabando',
  sin_senal: '⚠️ Se perdió la señal GPS',
  senal_recuperada: 'Volvió la señal GPS',
  ubicacion_apagada: '⚠️ Se apagó la ubicación del teléfono',
  ubicacion_prendida: 'Se prendió la ubicación del teléfono',
  sin_permiso: '⚠️ Le quitaron el permiso de ubicación',
  sin_gps: '⚠️ Este teléfono no tiene GPS'
};

// El detalle de los demás es técnico (la clave de la ruta, nombres de error).
const CON_DETALLE = new Set(['sin_senal', 'senal_recuperada']);

function Paso({ listo, titulo, texto, boton, alTocar }) {
  return (
    <li className={listo ? 'paso listo' : 'paso'}>
      <span className="paso-marca">{listo ? '✓' : '!'}</span>
      <span className="paso-texto">
        <strong>{titulo}</strong>
        <span>{texto}</span>
      </span>
      {!listo && (
        <button className="boton primario mini" onClick={alTocar}>
          {boton}
        </button>
      )}
    </li>
  );
}

export default function Preparar() {
  const [p, setP] = useState(null);
  const [eventos, setEventos] = useState([]);
  const [manual, setManual] = useState(() => JSON.parse(localStorage.getItem(CLAVE_MANUAL) || '{}'));

  async function revisar() {
    setP(await Rastreo.permisos());
    setEventos((await Rastreo.bitacora()).eventos);
  }

  // Al volver de los ajustes de Android se revisa otra vez, sin botón.
  useEffect(() => {
    const alVolver = () => !document.hidden && revisar();
    revisar();
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);
    return () => {
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', alVolver);
    };
  }, []);

  const pedir = (cual) => async () => {
    const r = await Rastreo.pedir({ cual });
    setP(r);
    // Si ya lo habían negado, Android ni pregunta: hay que ir a la ficha.
    if (!r[cual]) await Rastreo.abrirAjuste({ cual: 'app' });
  };
  const abrir = (cual) => () => Rastreo.abrirAjuste({ cual });
  // Xiaomi no deja consultar estos dos: se abre el menú y se confía en el dueño.
  const abrirManual = (cual) => async () => {
    await Rastreo.abrirAjuste({ cual });
    const m = { ...manual, [cual]: true };
    localStorage.setItem(CLAVE_MANUAL, JSON.stringify(m));
    setManual(m);
  };

  if (!p) return null;
  return (
    <div className="pagina">
      <h2>Preparar teléfono</h2>
      <p className="nota">Solo se hace una vez. Con todo en verde, graba aunque apagues la pantalla o cierres la app.</p>
      <ul className="pasos">
        <Paso
          listo={p.gpsEncendido}
          titulo="Ubicación del teléfono"
          texto="El interruptor general de ubicación."
          boton="Prender"
          alTocar={abrir('gps')}
        />
        <Paso
          listo={p.ubicacion}
          titulo="Ubicación precisa"
          texto="Para saber en qué calle vas."
          boton="Permitir"
          alTocar={pedir('ubicacion')}
        />
        {p.ubicacion && (
          <Paso
            listo={p.siempre}
            titulo="Permitir todo el tiempo"
            texto="Elige «Permitir todo el tiempo». Deja que se recupere solo si el teléfono lo cierra."
            boton="Permitir"
            alTocar={pedir('siempre')}
          />
        )}
        <Paso
          listo={p.notificaciones}
          titulo="Notificaciones"
          texto="El aviso de «Grabando tu recorrido»."
          boton="Permitir"
          alTocar={pedir('notificaciones')}
        />
        <Paso
          listo={p.bateria}
          titulo="Batería sin restricciones"
          texto="Para que no lo duerma a media caminata."
          boton="Permitir"
          alTocar={abrir('bateria')}
        />
        {p.ahorro && (
          <Paso
            listo={false}
            titulo="Ahorro de batería prendido"
            texto="Apágalo mientras caminas: frena el GPS con la pantalla apagada."
            boton="Ver"
            alTocar={abrir('app')}
          />
        )}
        {p.xiaomi && (
          <>
            <Paso
              listo={manual.inicio}
              titulo="Inicio automático (Xiaomi)"
              texto="Busca GeoBrigada en la lista y préndelo."
              boton="Abrir"
              alTocar={abrirManual('inicio')}
            />
            <Paso
              listo={manual.bateriaXiaomi}
              titulo="Ahorro por aplicación (Xiaomi)"
              texto="Elige «Sin restricciones»."
              boton="Abrir"
              alTocar={abrirManual('bateriaXiaomi')}
            />
          </>
        )}
      </ul>

      <details>
        <summary>Bitácora del GPS</summary>
        <p className="nota">Si algún día falta un tramo, manda una foto de esta lista: dice qué pasó y a qué hora.</p>
        <ul className="bitacora">
          {eventos.map((e, i) => (
            <li key={i}>
              <time>
                {new Date(e.t).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </time>
              {EVENTOS[e.tipo] || e.tipo}
              {CON_DETALLE.has(e.tipo) && e.detalle ? ` (${e.detalle})` : ''}
            </li>
          ))}
          {eventos.length === 0 && <li>Todavía no hay nada.</li>}
        </ul>
      </details>
    </div>
  );
}
