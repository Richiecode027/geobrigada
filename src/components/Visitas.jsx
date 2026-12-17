// "Visitas casa por casa" dentro del recorrido: un toque por casa con lo que
// contestó. La usan la web (Brigadista.jsx) y la app (app/views/Recorrido.jsx).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sincronizar, useRegistros } from '../lib/registros.js';
import { dia } from '../lib/campana.js';
import { RESPUESTAS, anotar, casas, claveCuadra, contar, cuadraActual, cuadrasCerca, deHoy, deshacer } from '../lib/visitas.js';

const nombreDe = (id) => RESPUESTAS.find((r) => r.id === id);

// Abierta o no, y si anda regresando: se recuerda por ruta y por día.
const KEY = 'geobrigada_visitas';
function recordado(ruta, actividad) {
  try {
    const x = JSON.parse(localStorage.getItem(KEY));
    if (x.ruta === ruta && x.dia === dia()) return x;
  } catch {
    /* nada guardado todavía */
  }
  return { abierta: /visita|puerta|casa/i.test(actividad || ''), regreso: false };
}

// `punto` = [lat, lng] de la última lectura; `activo` = el GPS está andando.
export default function Visitas({ unidades, punto, activo, ruta, params, onSimpatizante }) {
  const [modo, setModo] = useState(() => recordado(ruta, params.actividad));
  const [calle, setCalle] = useState(''); // la que se escogió a mano, si la app se equivocó
  const [hechas, setHechas] = useState([]); // para deshacer, de la última a la primera
  const [dicho, setDicho] = useState(null); // { texto, u, favor }
  const [error, setError] = useState('');
  const visitas = useRegistros('visita');
  const previa = useRef(null);

  const u = modo.abierta && activo && punto ? cuadraActual(unidades, punto, previa.current, calle) : null;
  const cerca = u ? cuadrasCerca(unidades, punto) : [];
  useEffect(() => {
    if (u && previa.current && previa.current !== u) sincronizar(); // acabó una cuadra
    previa.current = u;
    if (calle && u?.name !== calle) setCalle(''); // ya se alejó de la que escogió
  }, [u, calle]);
  useEffect(() => {
    const alApagar = () => document.hidden && sincronizar();
    document.addEventListener('visibilitychange', alApagar);
    return () => document.removeEventListener('visibilitychange', alApagar);
  }, []);

  const cuadra = u && claveCuadra(u);
  const aqui = useMemo(() => contar(visitas.filter((v) => v.cuadra === cuadra)), [visitas, cuadra]);
  const hoy = useMemo(() => deHoy(visitas, ruta), [visitas, ruta]);

  function cambiarModo(c) {
    const nuevo = { ...modo, ...c };
    setModo(nuevo);
    localStorage.setItem(KEY, JSON.stringify({ ...nuevo, ruta, dia: dia() }));
  }

  async function tocar(id) {
    const r = nombreDe(id);
    const regresa = modo.regreso && aqui.pendientes > 0;
    setError('');
    navigator.vibrate?.(30);
    if (regresa && id === 'nadie') {
      setDicho({ texto: `🚪 Sigue pendiente en ${u.name}`, u });
      return;
    }
    try {
      const hecha = await anotar(u, { [id]: 1, ...(regresa && { atendidas: 1 }) }, ruta, params);
      setHechas((h) => [{ ...hecha, texto: `${r.n} en ${u.name}` }, ...h].slice(0, 20));
      setDicho({ texto: `✓ ${r.n} en ${u.name}`, u, favor: id === 'favor' });
    } catch (e) {
      setError('No se pudo guardar: ' + (e?.message || 'el teléfono no respondió') + '. Toca otra vez.');
    }
  }
  async function quitar() {
    const [ultima, ...resto] = hechas;
    setHechas(resto);
    try {
      await deshacer(ultima);
      setDicho({ texto: `↩ Se quitó: ${ultima.texto}` });
    } catch (e) {
      setHechas(hechas);
      setError('No se pudo deshacer: ' + e.message);
    }
  }

  if (!modo.abierta) {
    return (
      <button className="boton suave ancho-visitas" onClick={() => cambiarModo({ abierta: true })}>
        🚪 Anotar qué contestan casa por casa
      </button>
    );
  }
  return (
    <section className="visitas" aria-label="Visitas casa por casa">
      <div className="visitas-titulo">
        <strong>¿Qué te contestaron?</strong>
        <button className="boton suave mini" onClick={() => cambiarModo({ abierta: false })}>
          Ocultar
        </button>
      </div>
      {!activo && <p className="nota">Para anotar, primero prende tu recorrido con el botón de arriba: así la app sabe en qué calle estás.</p>}
      {activo && !punto && <p className="nota">Buscando en qué calle estás…</p>}
      {activo && punto && !u && <p className="nota">Estás lejos de las calles de esta ruta.</p>}
      {u && (
        <>
          <label className="visitas-calle">
            Estás en
            <select className="selector" value={u.name} onChange={(e) => setCalle(e.target.value)}>
              {!cerca.some((x) => x.u.name === u.name) && <option value={u.name}>{u.name}</option>}
              {cerca.slice(0, 6).map((x) => (
                <option key={x.u.name} value={x.u.name}>
                  {x.u.name}
                </option>
              ))}
            </select>
          </label>
          {(aqui.pendientes > 0 || modo.regreso) && (
            <label className="casilla">
              <input
                type="checkbox"
                checked={modo.regreso}
                onChange={(e) => cambiarModo({ regreso: e.target.checked })}
              />
              <span>
                Estoy regresando a donde no abrieron
                <span className="nota">
                  {aqui.pendientes > 0 ? `En esta cuadra faltan ${casas(aqui.pendientes)}.` : 'En esta cuadra ya no falta ninguna.'}
                </span>
              </span>
            </label>
          )}
          <div className="visitas-botones">
            {RESPUESTAS.map((r) => (
              <button key={r.id} onClick={() => tocar(r.id)} style={{ borderColor: r.color }}>
                <span className="icono">{r.icono}</span>
                <span>{r.n}</span>
                <strong aria-label={`${hoy[r.id]} hoy`}>{hoy[r.id]}</strong>
              </button>
            ))}
          </div>
        </>
      )}
      {error && <div className="error">{error}</div>}
      <div className="visitas-dicho" aria-live="polite">
        <span>{dicho ? dicho.texto : u ? 'Un toque por casa. Los números son los de hoy en esta ruta.' : ''}</span>
        {hechas.length > 0 && (
          <button className="boton suave mini" onClick={quitar}>
            ↩ Deshacer
          </button>
        )}
      </div>
      {dicho?.favor && onSimpatizante && (
        <button className="boton suave mini" onClick={() => onSimpatizante(dicho.u)}>
          🤝 Quiere dejar sus datos
        </button>
      )}
    </section>
  );
}
