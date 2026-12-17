// Piezas que comparten las pantallas de Campaña.
import React, { useEffect, useId, useRef, useState } from 'react';
import { cargarYo, guardarYo, brigadasConocidas, linkWhatsApp, telefono10 } from '../lib/campana.js';
import { guardarFoto, sincronizar, urlFoto, useEstadoNube, useRegistros } from '../lib/registros.js';
import { coloniaEnPunto, seccionEnPunto, todasLasColonias } from '../lib/colonias.js';
import { obtenerPosicionActual } from '../lib/gps.js';
import { comprimirImagen } from '../lib/imagen.js';

export function Campo({ titulo, nota, children }) {
  return (
    <label className="campo">
      <span className="etiqueta">{titulo}</span>
      {children}
      {nota && <span className="nota">{nota}</span>}
    </label>
  );
}

// Campo de texto con sugerencias, sin obligar a escoger una.
export function Sugerido({ opciones, ...resto }) {
  const id = useId();
  return (
    <>
      <input type="text" list={id} autoComplete="off" {...resto} />
      <datalist id={id}>
        {opciones.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

export function Partes({ opciones, valor, onCambiar }) {
  return (
    <div className="partes">
      {opciones.map(([id, titulo]) => (
        <button key={id} className={valor === id ? 'activa' : ''} onClick={() => onCambiar(id)}>
          {titulo}
        </button>
      ))}
    </div>
  );
}

export function Fichas({ opciones, elegidas, onCambiar, una = false }) {
  return (
    <div className="fichas">
      {opciones.map(([id, titulo]) => {
        const puesta = elegidas.includes(id);
        return (
          <button
            key={id}
            type="button"
            aria-pressed={puesta}
            className={puesta ? 'puesta' : ''}
            onClick={() => onCambiar(una ? [id] : puesta ? elegidas.filter((x) => x !== id) : [...elegidas, id])}
          >
            {titulo}
          </button>
        );
      })}
    </div>
  );
}

// Qué hay guardado en el aparato que todavía no llega a la nube, y por qué.
const TEXTO_ERROR = {
  'sin-red': 'Sin internet. Todo queda guardado en este aparato y se sube solo.',
  'sin-tabla':
    'Falta correr el script de Campaña en Supabase. Mientras tanto, lo que anotes se queda en este aparato.',
  nube: 'La nube no respondió bien. Lo anotado sigue guardado aquí y se vuelve a intentar.',
  aparato: 'Este navegador no deja guardar datos (¿ventana privada?). Ábrelo en una ventana normal.'
};
export function EstadoNube() {
  const { pendientes, error, cargado } = useEstadoNube();
  if (!cargado) return <p className="nota">Abriendo…</p>;
  if (!error && !pendientes) return null;
  return (
    <div className={error === 'aparato' ? 'error' : 'aviso'}>
      {error ? TEXTO_ERROR[error] || TEXTO_ERROR.nube : '☁️ Subiendo…'}
      {pendientes > 0 && ` (${pendientes} por subir)`}{' '}
      {error && error !== 'aparato' && (
        <button type="button" className="boton suave mini" onClick={sincronizar}>
          Intentar ya
        </button>
      )}
    </div>
  );
}

// Quién está anotando: se pregunta una vez y se recuerda en el aparato.
// No es un <form>: se usa también dentro de otros formularios.
export function Yo() {
  const [yo, setYo] = useState(cargarYo);
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState(yo.nombre || '');
  const [brigada, setBrigada] = useState(yo.brigada || '');
  const personas = useRegistros('persona');
  if (!abierto) {
    return (
      <p className="yo">
        {yo.nombre ? (
          <>
            Anota: <strong>{yo.nombre}</strong>
            {yo.brigada && ` · ${yo.brigada}`}
          </>
        ) : (
          'Este aparato todavía no tiene nombre.'
        )}{' '}
        <button type="button" className="boton suave mini" onClick={() => setAbierto(true)}>
          {yo.nombre ? 'Cambiar' : 'Poner mi nombre'}
        </button>
      </p>
    );
  }
  function guardarNombre() {
    const nuevo = { nombre: nombre.trim(), brigada: brigada.trim() };
    guardarYo(nuevo);
    setYo(nuevo);
    setAbierto(false);
  }
  return (
    <div className="tarjeta">
      <h2>¿Quién usa este aparato?</h2>
      <Campo titulo="Nombre">
        <Sugerido
          opciones={personas.map((p) => p.nombre)}
          value={nombre}
          onChange={(e) => {
            setNombre(e.target.value);
            const p = personas.find((x) => x.nombre === e.target.value);
            if (p?.brigada) setBrigada(p.brigada);
          }}
        />
      </Campo>
      <Campo titulo="Brigada" nota="Sirve para que te lleguen los avisos de tu brigada.">
        <Sugerido opciones={brigadasConocidas(personas)} value={brigada} onChange={(e) => setBrigada(e.target.value)} />
      </Campo>
      <div className="fila">
        <button type="button" className="boton primario" onClick={guardarNombre}>
          Guardar nombre
        </button>
        <button type="button" className="boton suave" onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

// Llamar o escribir por WhatsApp. Sin 10 dígitos no hay a dónde.
export function Contacto({ telefono, texto }) {
  if (telefono10(telefono).length !== 10) return null;
  return (
    <>
      <a className="boton suave mini" href={`tel:${telefono10(telefono)}`}>
        📞 Llamar
      </a>
      <a className="boton exito mini" href={linkWhatsApp(telefono, texto)} target="_blank" rel="noreferrer">
        WhatsApp
      </a>
    </>
  );
}

// Colonia y sección: se llenan solas con el GPS o se escriben a mano.
// Todo sale de los catálogos de la app; no se le pregunta a ningún servicio.
export function Lugar({ valor, onCambiar }) {
  const [colonias, setColonias] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    todasLasColonias()
      .then((l) => setColonias([...new Set(l.map((c) => c.n))]))
      .catch(() => {});
  }, []);
  async function aqui() {
    setBuscando(true);
    setError('');
    try {
      const { lat, lng } = await obtenerPosicionActual();
      const [c, s] = await Promise.all([coloniaEnPunto(lat, lng), seccionEnPunto(lat, lng)]);
      onCambiar({ lat, lng, colonia: c?.n || valor.colonia || '', seccion: s ? String(s.s) : valor.seccion || '' });
    } catch (e) {
      setError(e.message);
    }
    setBuscando(false);
  }
  return (
    <>
      <div className="fila">
        <button type="button" className="boton suave" onClick={aqui} disabled={buscando}>
          {buscando ? 'Buscando…' : '📍 Usar donde estoy'}
        </button>
        {valor.lat != null && <span className="nota">✓ Ubicación guardada</span>}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="dos">
        <Campo titulo="Colonia">
          <Sugerido
            opciones={colonias}
            value={valor.colonia || ''}
            onChange={(e) => onCambiar({ colonia: e.target.value })}
          />
        </Campo>
        <Campo titulo="Sección">
          <input
            type="text"
            inputMode="numeric"
            maxLength={4}
            value={valor.seccion || ''}
            onChange={(e) => onCambiar({ seccion: e.target.value.replace(/\D/g, '') })}
          />
        </Campo>
      </div>
    </>
  );
}

// Tomar o elegir fotos. Dos botones a propósito: con uno solo, muchos
// celulares se van directo a la cámara o a la galería sin preguntar.
export function Fotos({ nombres = [], onCambiar, tipo }) {
  const camara = useRef(null);
  const galeria = useRef(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  async function agregar(e) {
    const archivos = [...e.target.files];
    e.target.value = '';
    if (!archivos.length) return;
    setOcupado(true);
    setError('');
    const nuevas = [];
    try {
      // 1600 px: en la foto de un acta se tienen que poder leer los números.
      for (const a of archivos) nuevas.push(await guardarFoto(await comprimirImagen(a, 1600, 0.75), tipo));
    } catch (err) {
      setError('No se pudo guardar la foto: ' + err.message);
    }
    if (nuevas.length) onCambiar([...nombres, ...nuevas]);
    setOcupado(false);
  }
  return (
    <>
      <input ref={camara} type="file" accept="image/*" capture="environment" hidden onChange={agregar} />
      <input ref={galeria} type="file" accept="image/*" multiple hidden onChange={agregar} />
      <div className="fila">
        <button type="button" className="boton suave" disabled={ocupado} onClick={() => camara.current.click()}>
          {ocupado ? 'Guardando…' : '📷 Tomar foto'}
        </button>
        <button type="button" className="boton suave" disabled={ocupado} onClick={() => galeria.current.click()}>
          🖼️ Elegir de galería
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      <Miniaturas nombres={nombres} onQuitar={(n) => onCambiar(nombres.filter((x) => x !== n))} />
    </>
  );
}
export function Miniaturas({ nombres = [], onQuitar }) {
  if (!nombres.length) return null;
  return (
    <div className="galeria-miniaturas">
      {nombres.map((n) => (
        <div key={n} className="miniatura">
          <img src={urlFoto(n)} alt="Foto" onClick={() => window.open(urlFoto(n), '_blank')} />
          {onQuitar && (
            <button type="button" className="quitar-miniatura" aria-label="Quitar foto" onClick={() => onQuitar(n)}>
              ✕
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// Guardar con aviso si el aparato no pudo: nunca se pierde algo en silencio.
export function useGuardar() {
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  async function intentar(fn) {
    setOcupado(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError(`No se pudo: ${e?.message || 'el aparato no respondió'}. No cierres esta pantalla e intenta otra vez.`);
      return false;
    } finally {
      setOcupado(false);
    }
  }
  return { intentar, ocupado, error: error && <div className="error">{error}</div> };
}

// Enseña una lista por partes: con miles de renglones el teléfono se traba.
export function PorPartes({ lista, children, de = 50 }) {
  const [cuantos, setCuantos] = useState(de);
  return (
    <>
      {lista.slice(0, cuantos).map(children)}
      {lista.length > cuantos && (
        <button type="button" className="boton suave" onClick={() => setCuantos(cuantos + de)}>
          Ver más ({lista.length - cuantos})
        </button>
      )}
    </>
  );
}

// Quitar pide confirmar con un segundo toque.
export function Quitar({ onQuitar, texto = 'Quitar' }) {
  const [seguro, setSeguro] = useState(false);
  useEffect(() => {
    if (!seguro) return undefined;
    const t = setTimeout(() => setSeguro(false), 4000);
    return () => clearTimeout(t);
  }, [seguro]);
  return (
    <button type="button" className="boton peligro mini" onClick={() => (seguro ? onQuitar() : setSeguro(true))}>
      {seguro ? '¿Seguro? Toca otra vez' : texto}
    </button>
  );
}
