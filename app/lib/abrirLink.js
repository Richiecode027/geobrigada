// Abre un link de brigadista (https://geobrigada.netlify.app/?col=...&n=...&t=...)
// dentro de la app: se copian sus datos a la dirección local y se avisa a
// AppMovil. Regresa false si el texto no trae un link de ruta.
export function abrirLink(texto) {
  const encontrado = String(texto || '').match(/https?:\/\/\S+/);
  if (!encontrado) return false;
  try {
    const u = new URL(encontrado[0]);
    if (!u.searchParams.get('t') || !u.searchParams.get('n')) return false;
    window.history.replaceState(null, '', window.location.pathname + u.search);
    window.dispatchEvent(new Event('geobrigada:link'));
    return true;
  } catch {
    return false;
  }
}
