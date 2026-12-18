# GeoBrigada

App web (React + Vite + Leaflet) para planear brigadas de reparto de material en
Morelia: divide colonias en rutas balanceadas por equipo, vista móvil con GPS
para brigadistas, registro de material repartido.

- El usuario es principiante en programación: explica en español y en términos
  sencillos; él opera, Claude desarrolla.
- La división de rutas (src/lib/partition.js) DEBE ser determinista (sin
  Math.random): los links de brigadista dependen de que cada teléfono recalcule
  la misma división. No introducir aleatoriedad ni reordenamientos no estables.
- Catálogo de colonias: `public/colonias_morelia.json`, 934 polígonos armados
  en 3 pasos (correr en orden tras una actualización del INEGI):
    1. `node scripts/build-colonias.mjs` — límites oficiales INEGI DCAH 2024
       (archivo nacional): 926 zonas = 715 colonias con nombre + 211 "Zona
       NNNN (sin nombre oficial)" (delimitadas por IMPLAN sin nombre).
    2. `node scripts/build-viviendas.mjs` — cruza Censo 2020 x Marco
       Geoestadístico por manzana, escribe el campo "v" (viviendas) de cada
       zona del paso 1.
    3. `node scripts/build-tenencias.mjs` — el DCAH solo cubre la ciudad
       (localidad 0001); las tenencias (Capula, Morelos, Jesús del Monte...)
       quedan fuera. Este paso agrupa por localidad las manzanas del Marco
       Geoestadístico que NO caen en ninguna zona del catálogo, suelda sus
       polígonos con turf (buffer+union+erode, tolerante a que estén
       separados por calles) y las agrega como zonas tipo "Tenencia" con
       viviendas reales del censo. Suma 8 tenencias, ~934 zonas totales.
    4. `node scripts/build-poblacion.mjs` — agrega a cada zona, SIN tocar "v"
       ni los polígonos: "vt" (viviendas TOTALES: habitadas + deshabitadas +
       uso temporal; VIVTOT), "p" (personas; POBTOT) y "d" (densidad bruta,
       personas/km² del polígono, incluye parques y baldíos). Asigna las
       manzanas con las mismas reglas que los pasos 2 y 3 (verificado: el
       recálculo de habitadas cuadra con "v" en las 934 zonas). "v" sigue
       siendo lo que usan las estimaciones de material y el reparto entre
       brigadas. Se puede correr solo, las veces que haga falta. Se muestra
       en src/components/DatosCenso.jsx (Planear y "Viendo colonia" en
       Bardas).
  SECCIONES ELECTORALES (oct 2026): `node scripts/build-secciones.mjs "<.7z
  BGD del INE>"` (mismo archivo que build-distritos) arma
  public/secciones_morelia.json (428 secciones, ~370 KB) con el mismo formato
  {colonias, polys} y clave "S"+número (S2881), más dl/df (distritos) y
  v/vt/p/d del censo (reusa de datos-fuente/inegi los archivos de build-poblacion). OJO: el
  INE numera Morelia como municipio 54 (el INEGI, 053): se busca por nombre.
  src/lib/colonias.js resuelve las claves "S…" contra ese archivo (que solo se
  baja al usarlo), así que una sección se busca por número, se planea, se
  manda en link de brigadista y sale en Cobertura/Historial como cualquier
  colonia. Toque largo en Bardas dice también la sección del punto. Sus
  calles se precargan aparte: `node scripts/precargar-calles.mjs secciones`.
  (La versión del caché de public/sw.js ya cambia sola al construir.)
  La búsqueda por nombre es local; las calles vienen de Overpass en runtime
  (consulta por bbox + recorte local en src/lib/units.js, NO por poly) —
  ya probado con Capula (calles reales, rutas generadas sin problema).
  La consulta/clave de caché vive en src/lib/calles-query.js (compartida por
  la app y por scripts/precargar-calles.mjs, que sube las calles de las 934
  zonas al caché de Supabase para que los teléfonos no dependan de Overpass;
  correrlo de nuevo si cambia la consulta o el catálogo). Si Overpass falla,
  la app usa como salvavidas el caché vencido (local o nube).
- VARIAS COLONIAS JUNTAS (nov 2026): en Planear, "➕ Agregar otra colonia"
  suma la siguiente que se elija (buscador o toque largo) a la zona en vez de
  reemplazarla; se reparte entre equipos como una sola colonia. La clave es
  la lista separada por comas ("k1,k2,S2881", ORDEN fijo: el teléfono del
  brigadista recalcula con el mismo orden). src/lib/colonias.js
  (ringsPorPartes/ringsPorClave/coloniaPorClave) entiende esas claves, y las
  calles se piden colonia por colonia con obtenerCallesDePartes (overpass.js:
  así salen del caché de cada una; se quitan repetidas por geometría).
  El recuadro del Censo enseña una tabla con el dato de CADA colonia y el
  total al final (DatosCenso con `partes`; la densidad total es personas
  entre área total, no el promedio). Planear, Brigadista, Historial y
  Cobertura usan esa misma función: si no,
  la división no coincidiría. Las dibujadas a mano no se pueden juntar (no
  tienen clave). Al dibujar a mano hay "↩ Quitar último punto".
- NOMBRES ALTERNOS (nov 2026): src/lib/nombresAlternos.js lista otros
  nombres con los que se conoce una colonia (ej. Lomas de Morelia = U. Hab.
  Dr. Ignacio Chávez). Solo afectan al buscador (buscarColonias en
  colonias.js; el resultado trae `tambien` = "también le dicen: X" o "aquí
  queda: X" y las tres vistas lo muestran): no tocan claves, contornos ni la
  división. El buscador también iguala números con letra y con cifra
  ("Cuatro de Marzo" = "4 de marzo", del 1 al 31; conNumeros en
  colonias.js), comparando desde el inicio de palabra para que "2 de
  octubre" no encuentre "22 de octubre". La mayoría sale GENERADA en src/lib/nombresAlternosINE.json por
  `node scripts/comparar-colonias-ine.mjs` (capa COLONIA de la BGD del INE,
  833 colonias de Morelia, cruzadas por ÁREA encimada con el catálogo
  INEGI): nombres entre paréntesis del INE y contornos casi iguales con otro
  nombre → "también le dicen"; colonias del INE metidas dentro de una zona
  INEGI más grande → "aquí queda"; al revés, zona INEGI metida (≥ 90 %)
  dentro de una colonia del INE más grande → "también le dicen" si esa
  zona es lo único del catálogo que toca la colonia del INE (ej. Luis
  Córdoba Reyes = 22 % de LOMA COLORADA, el resto está fuera del catálogo)
  o "es parte de" si abarca varias. Descarta cualquier nombre que choque con
  el de OTRA colonia INEGI (ahí las instituciones trazan distinto el
  límite). El reporte completo queda en datos-fuente/ine/
  comparacion-colonias.json. A mano solo nombres confirmados: una lista
  sacada de un chat de IA resultó casi toda falsa (Nueva Chapultepec ≠
  Chapultepec Sur, Infonavit La Colina y Lázaro Cárdenas están a 5.6 km —
  en el catálogo INEGI son colonias distintas).
- RESULTADOS ELECTORALES (dic 2026): `node scripts/build-resultados.mjs` arma
  public/resultados_morelia.json con los cómputos oficiales de 2015, 2018,
  2021 (INE, datos-fuente/ine/elecciones/<año>/) y 2024 (IEM,
  datos-fuente/iem/): 10 elecciones entre ayuntamiento, diputaciones locales y
  gubernatura (2015 y 2021). Aborta si una casilla no suma, si el total no es
  el oficial, o si las coaliciones no cuadran con los archivos "por
  candidatura" del INE (2018 y 2021). Las casillas anuladas no cuentan; por
  eso la sección 1017 no tiene dato en gubernatura 2021. Las COALICIONES
  cambian en cada elección y en diputaciones hasta por distrito (tabla
  ELECCIONES del script, campo `salvo`); `p` son los partidos de cada fuerza y
  miLugar() en lib/resultados.js encuentra al nuestro aunque fuera de aliado.
  Trae también `cruce` (colonia → secciones, por población de cada manzana) y
  `hijas[corte]`: de qué sección vieja salió cada una de hoy (3 se partieron
  después de 2018, 4 después de 2021 y 7 después de 2024). OJO: esa
  equivalencia se DEDUJO (distrito, vecindad, población y lista nominal), no
  sale de una tabla oficial. El dato por sección es oficial; el de COLONIA es
  una estimación (`~` en pantalla). Vista src/views/Resultados.jsx: pinta
  ganamos/perdimos, subimos/bajamos (contra la anterior del mismo cargo),
  cuántas veces ganamos, quién ganó y participación; cada zona enseña su
  historia (HistorialVotos.jsx). "A dónde ir" = lib/prioridad.js: personas por
  convencer (pesa más donde quedó cerrado, nada con 25+ puntos de diferencia)
  + afines que no votaron, menos lo ya caminado; de fábrica usa solo la
  elección elegida y puede promediar las anteriores. Los colores de "ganamos o
  perdimos" son verde azulado/naranja a propósito: azul/rojo se leería como
  partidos. La fuerza propia se elige en pantalla (localStorage
  `geobrigada_mi_fuerza`).
- CAMPAÑA (dic 2026): pestaña con siete secciones (src/views/campana/):
  Simpatizantes y compromisos, Visitas, Día de la elección, Avisos, Incidentes,
  Personal y Material. TODO SIN CONTRASEÑA por decisión del usuario: la app
  aún no está en uso; usuarios y roles los pide él si la campaña da luz verde.
  Una sola tabla, `registros` (id, tipo, datos jsonb), para todo: agregar un
  campo o un tipo NO pide más SQL. Un trigger JUNTA los campos nuevos con los
  que ya había, así dos teléfonos pueden corregir la misma fila sin borrarse
  lo del otro; por eso se manda solo lo que cambió. La hora `actualizado` la
  pone la base. Nada se borra: `datos.borrado = true`. Hay rastro en
  historial_cambios y entra al respaldo.
  src/lib/registros.js es el único que habla con esa tabla: guarda primero en
  el aparato (IndexedDB `geobrigada_campana`), pone en cola y sube solo; las
  vistas usan useRegistros(tipo) y guardar(tipo, cambios, id). Si la tabla no
  existe o no hay señal, todo se queda en el aparato y se avisa. Las fotos van
  al bucket de siempre (bardas-fotos-nuevas, "acta_…" e "incidente_…").
  Casillas: public/casillas_morelia.json, las de 2024, con
  `node scripts/build-casillas.mjs`; las 46 secciones nuevas traen solo la
  Básica. Cuando el INE publique las de 2027 hay que rehacerlo; mientras, se
  agregan o quitan desde la pantalla. Fecha, elecciones y partidos se cambian
  en Conteo › Cambiar elecciones y partidos.
  Avisos: los enseña AvisoNuevo.jsx con la app abierta (pregunta cada 2 min)
  y, en la app con un recorrido grabando y la pantalla apagada, el motor
  (Nube.avisos en Java) con notificación. La regla de a quién le toca está en
  DOS lados: avisosParaMi (src/lib/campana.js) y esParaMi (Nube.java). Sin
  recorrido y con la app cerrada no llegan (haría falta Firebase).
- VISITAS CASA POR CASA (dic 2026): en el recorrido, "🚪 Anotar qué contestan"
  (src/components/Visitas.jsx, la misma en la web y en la app): un toque por
  casa, a favor / indeciso / en contra / no abrieron. Se guarda SOLO la cuenta
  por CUADRA (registros tipo `visita`), nunca la casa ni su ubicación, para no
  dejar anotada la opinión política de nadie. Una fila por aparato, día, ruta
  y cuadra; las pantallas suman las de todos. Reglas en src/lib/visitas.js:
  cuadraActual() no brinca de calle por el temblor del GPS y respeta la que se
  escoja a mano; "por regresar" = `nadie` menos `atendidas` (las que se
  alcanzaron con la casilla "Estoy regresando" puesta). Cada toque se guarda
  con `luego: true`: sube al cambiar de cuadra, al apagar la pantalla, al
  terminar o cada 2 min, no uno por casa (cada envío deja fila en
  historial_cambios). Se ve en Campaña › Visitas y junto a cada zona en
  Resultados; en "A dónde ir" se enseña pero NO cambia el orden, a propósito.
- TABLERO (dic 2026): src/views/Tablero.jsx. Viviendas cubiertas = "v" de la
  colonia × parte reportada de su ruta (lib/avance.js: con 3 equipos, cada uno
  vale un tercio; si un equipo salió dos veces cuenta su mejor vuelta). Las
  zonas dibujadas a mano no suman (no hay censo). Terminada = 80 %. Meta: el
  plan de Brigadas, todo Morelia o un distrito; meta y fecha límite viven solo
  en ese aparato (`geobrigada_meta`). Reporte semanal (lunes a domingo) en
  PDF (lib/pdfSimple.js, escrito a mano para no sumar dependencias) y Excel
  (lib/reporteSemanal.js). Sin contraseña todavía, por decisión del usuario.
- ARCHIVOS FUENTE: las descargas pesadas (BGD del INE `16 MICHOACAN DE
  OCAMPO.7z`, INEGI en `inegi/`, IEM en `iem/`) viven en `datos-fuente/` (en .gitignore). NUNCA en
  carpetas temporales: el .7z se perdió una vez así y hubo que volver a
  bajarlo (y las del INEGI, dos: por eso los scripts build-* del catálogo ya
  no usan la carpeta TEMP del sistema). Los scripts que lo usan (build-distritos, build-secciones,
  comparar-colonias-ine) reciben esa ruta.
- OVERPASS (nov 2026): overpass-api.de daba 502 y kumi/private.coffee no
  respondían; se agregó el espejo de VK (maps.mail.ru), que tarda 17-40 s por
  colonia, por eso ESPERA_MS = 45 s. El caché de calles en la nube solo
  tenía 97 de 934 colonias: precargar-calles.mjs ahora prueba todos los
  espejos ante cualquier falla (antes un 502 tiraba la colonia).
- SIN INTERNET (dic 2026, requisito crítico: "si falla en campo me puede
  costar el puesto"). Nada de lo que se usa caminando debe pedir red:
    · CALLES dentro de la app: public/calles_morelia.json (todo el municipio
      + margen; `node scripts/build-calles.mjs`, lee
      datos-fuente/osm/mexico-latest.osm.pbf de Geofabrik con un lector PBF
      propio, sin dependencias). Líneas en polyline de 6 decimales
      (src/lib/linea.js), ordenadas por id de OSM como las daba Overpass.
      Clases 1-5 = lo que se reparte (mismo filtro que calles-query.js);
      6-10 solo se dibujan. src/lib/callesLocales.js: callesEnCaja (la usa
      obtenerCalles en overpass.js ANTES que cualquier red; Overpass queda
      solo para zonas dibujadas fuera de la cobertura) y calleEnPunto (nombre
      de calle de una barda nueva, antes Nominatim). OJO DETERMINISMO: al
      rehacer el archivo cambian las calles y con ellas la división; rehacerlo
      sin brigadas a medias y con todos los teléfonos actualizados.
    · MAPA DE RESPALDO: src/components/fondoSinInternet.js (GridLayer en
      canvas DEBAJO de OpenStreetMap) dibuja calles y nombres con ese archivo;
      se prende solo con el primer azulejo que no carga. No se bajan
      azulejos en masa (lo prohíbe la política de OSM).
    · BARDAS: src/lib/colaBardas.js es el único que escribe en las 4 tablas
      de bardas. Guarda primero en IndexedDB (`geobrigada_bardas`: cola,
      fotos, copias de lo leído), sube solo (al volver la señal, al prender
      la pantalla, cada minuto) y la vista abre con la última copia. Si algo
      anotado sin señal llega DESPUÉS de lo que otro equipo hizo con la misma
      barda, gana lo de la nube y se avisa (llegoTarde). Las fotos suben al
      final; su URL definitiva se conoce desde antes y mientras se enseña la
      copia del teléfono (fotoLocal). primer_registro lo sigue poniendo el
      trigger: una visita anotada sin señal queda con la hora en que SUBIÓ.
    · REPORTES: entregarReporte (nube.js) lo forma en el teléfono ANTES de
      intentar subirlo; si la respuesta se perdió, yaSubio evita duplicarlo.
      Todas las peticiones a la nube tienen límite de tiempo (pedirRed).
    · WEB: public/sw.js guarda TODA la app al instalarse; la lista y la
      versión las escribe vite.config.js (ya no se sube la versión a mano).
      Abrir: red si contesta en 3 s, si no lo guardado.
    · APP: si Android dice que está con DATOS (navigator.connection.type
      'cellular', requiere ACCESS_NETWORK_STATE, que trae el APK de dic 2026)
      la actualización espera al Wi-Fi y Más ofrece "Bajarla ahora con datos"
      con el tamaño (`bytes` en version.json). Si no lo sabe (APK viejo), baja
      como antes: un teléfono que nunca se actualiza es peor.
  Lo que SÍ sigue necesitando señal: recibir el link por WhatsApp, En vivo y
  las vistas del coordinador con datos de otros, y fotos satelitales/
  azulejos nunca vistos (se ve el mapa de respaldo).
- EN PRODUCCIÓN: https://geobrigada.netlify.app — Netlify construye y publica
  solo con cada push a `master` de github.com/Richiecode027/geobrigada.
  Publicar un cambio = commit + `git push`. No usar Netlify Drop.
- Commits SIN "Co-Authored-By" y con autor Richiecode027: el plan gratis de
  Netlify bloquea builds de repos privados si detecta colaboradores no
  verificados (incluye coautores en el mensaje del commit).
- Nube (fase 2, hecha): Supabase, tablas `reportes`, `posiciones` (en vivo) y
  `calles_cache` (esquema en scripts/esquema-supabase.sql, credenciales en
  src/lib/nube.js). Los reportes de brigadistas suben solos; el Historial
  combina nube + localStorage. Vistas del coordinador: Planear, En vivo
  (posiciones cada ~25 s), Cobertura (colonias y cuadras cubiertas), Historial.
- Cada brigada lleva ACTIVIDAD (Folletos, Calendarios, Visita...; param `act`
  del link, default "Reparto"): separa avance, reportes y cobertura de visitas
  repetidas a la misma colonia. La Cobertura filtra por actividad.
- Jerarquía completa (params del link: camp, act, brig, t): CAMPAÑA (Presidencia,
  Diputación…) › ACTIVIDAD › BRIGADA (~10, se reparten colonias) › EQUIPOS (parten
  la colonia). La vista "Brigadas" (src/views/Brigadas.jsx) reparte colonias entre
  brigadas con src/lib/brigadas.js (greedy ponderado por viviendas INEGI y jornada
  completo=1/medio=0.5, determinista); el plan se guarda en localStorage. Tocar
  "Planear ▸" manda la colonia a Planear vía contexto en App.jsx. Cobertura filtra
  por campaña y actividad.
- BARDAS (jul 2026, fase de pintar bardas con el nombre del candidato): es OTRO
  problema que el reparto de folletos — no hay que cubrir todas las calles de
  una colonia, sino llegar a PUNTOS sueltos (posiblemente de varias colonias) a
  pedirle permiso al dueño. Por eso NO usa partition.js: src/lib/bardas.js
  ordena por "vecino más cercano" desde donde está parado el equipo (determinista).
  El catálogo (public/bardas.json) sale del Excel que llena quien busca bardas
  en carro: `node scripts/build-bardas.mjs "<ruta al .xlsx>"`. Ese Excel trae la
  ubicación como LINK CORTO de Google Maps, no como coordenadas: el script las
  resuelve leyendo solo la cabecera de redirección (redirect:'manual') — pedir
  la página completa dispara el captcha de Google y devuelve 200 sin
  coordenadas. También arregla los acentos (viene con doble codificación,
  "UniÃ³n"). Las bardas sin link se listan aparte en la vista, por dirección.
  El resultado de cada visita va a la tabla `bardas_permisos` de Supabase.
  Si el Excel trae fotos incrustadas EN CELDA (función de Excel 365, no el
  link de Drive de la columna FOTO), `node scripts/empotrar-fotos-excel.mjs
  "<xlsx>"` las comprime y las deja acotadas cada una a su celda (si no,
  salen como "#VALUE!" fuera de Excel 365); luego
  `node scripts/agregar-fotos-bardas.mjs "<xlsx con fotos en celda>"` las
  saca a public/bardas-fotos/<id>.jpg y llena el campo `foto` del catálogo —
  el link de Drive NUNCA se guarda ahí, solo fotos incrustadas de verdad.
  Además del catálogo (fijo, sale del Excel), cualquier equipo puede AGREGAR
  una barda nueva desde la propia app ("¿Encontraste una barda que no está en
  la lista?"): la ubicación es obligatoria (una sola lectura de GPS, ver
  obtenerPosicionActual en src/lib/gps.js) y la foto es opcional — se
  comprime en el celular (src/lib/imagen.js, createImageBitmap) antes de
  subirse al bucket público `bardas-fotos-nuevas` de Supabase Storage. La fila
  va a la tabla `bardas_nuevas` (id lo genera el celular) y al cargar la vista
  se mezcla con el catálogo del Excel (aBardaCatalogo en Bardas.jsx), así que
  sale igual en el mapa, la búsqueda y el cálculo de rutas. Esas SÍ se pueden
  corregir y quitar desde la ficha (botones Editar / Eliminar, este último con
  doble confirmación); las del Excel no, porque viven en un archivo del sitio
  y no en la nube — de ahí la bandera `agregadaEnApp`. Quitar no borra la
  fila: marca `borrado` (igual que `anulado` en bardas_permisos) y la consulta
  filtra por él. Al reemplazar la foto se sube con `x-upsert` sobre la
  anterior y la URL lleva `?v=<hora>` para que el celular no siga enseñando la
  vieja de su caché. Su nombre en listas y mapa (nombreBarda en Bardas.jsx)
  NUNCA es el id crudo (un uuid no dice nada); si falta la dirección se usa
  la colonia, y si dos bardas nuevas comparten el mismo nombre de calle —muy
  común, OSM repite el nombre en tramos largos, llegó a pasar 8 veces con la
  misma calle— se numeran en el orden en que se capturaron. En vez de GPS
  también se puede pegar un link de Google Maps (como los del Excel): un link
  LARGO ya trae las coordenadas y se leen directo en el navegador
  (src/lib/mapsLink.js); uno CORTO (maps.app.goo.gl) hay que resolverlo del
  lado del servidor porque el navegador no puede leer a dónde redirige un
  dominio ajeno (CORS) — para eso existe
  netlify/functions/resolver-link-maps.js (mismo truco que build-bardas.mjs,
  pero en vivo); esa función SOLO corre en Netlify, no en `npm run dev`.
  APARTAR (jul 2026, rediseñado): el equipo elige A MANO qué bardas va a
  hacer. En la ficha de cada barda, el campo "Equipo que la aparta / la hizo"
  ES el apartado: con nombre queda apartada en `bardas_reservadas`, sin
  nombre queda libre. NO vence ni necesita latido — por eso aguanta que se
  cierre la app, se acabe la pila o se pierda el teléfono (la columna `vence`
  se conserva por compatibilidad y se escribe en 2099). Se suelta al borrar
  el nombre, con "Soltar todas", o sola al registrar la visita.
  La RUTA se calcula después, con "🧭 Calcular mi ruta": toma lo que el
  equipo ya apartó y solo lo ORDENA (rutaDeBardasPorCalles ya no elige ni
  descarta nada). Antes la app escogía sola una "zona compacta" de N bardas
  al arrancar el recorrido y las apartaba con vencimiento de 45 min +
  renovación cada 10 min, y consultaba las reservas cada 30 s: eso era el
  ~90% de todo el tráfico a Supabase en una jornada (~6.7 MB por teléfono al
  día contra ~70 KB ahora), y ataba el apartado a que la sesión siguiera
  viva. Las reservas se leen al abrir, al calcular ruta y al guardar; nada de
  temporizadores (el único setInterval que queda es el de EnVivo.jsx).
  La jornada se sigue guardando en el teléfono (localStorage
  `geobrigada_bardas_sesion`: equipo, fase y ruta) pero ya solo para
  conservar el ORDEN: "Retomar recorrido" no vuelve a apartar nada porque las bardas
  nunca se soltaron. Ojo: el nombre del equipo se guarda siempre, porque de
  ahí depende que la app distinga sus bardas (pin azul 📌) de las de otro
  equipo (pin naranja 🔒). En la ficha, el botón "📌 Apartar para X" / "🔓
  Quitar apartado" (junto a "Cómo llegar") lo hace de un toque, sin pasar por
  el formulario de abajo — ese ya solo registra el resultado de la visita. Si
  "Tu equipo" está vacío el botón se deshabilita con su propio aviso: no hay
  a nombre de quién apartar.
- Cada visita guarda un ESTADO en `bardas_permisos.estado` (la columna vieja
  `permiso` se sigue llenando para el Excel y los scripts): `con_permiso`,
  `sin_permiso`, `visitado` (fue pero no había nadie) y `no_habitado` (casa
  sola). Los cuatro cierran la barda (ver bardaAtendida en src/lib/bardas.js):
  antes `visitado` volvía sola a pendientes al día siguiente, pero eso
  confundía al equipo cuando la veía "perdida" — ahora se queda así hasta que
  alguien la reabra y cambie el resultado a mano.
- La fecha del corte (columna REGISTRADO) es la del PRIMER registro, no la de
  la última corrección: importa para llevar control de cuándo se visitó
  cada barda de verdad. `bardas_permisos.primer_registro` se llena una sola
  vez; un trigger en Supabase (no el código del teléfono) impide que se
  toque después, sin importar qué mande el cliente — garantizado aunque
  cambie el código en el futuro. `actualizado` se sigue moviendo con cada
  edición, para lo que ya se usaba (orden de lectura); el corte lee de
  `primer_registro`, con `actualizado` como respaldo si esa columna aún no
  existe en la base.
- HISTORIAL DE CAMBIOS (oct 2026): tabla `historial_cambios` en Supabase.
  Un trigger (registrar_cambio, security definer) guarda cada alta, corrección
  o baja de bardas_permisos, bardas_nuevas, bardas_calidad y
  bardas_reservadas con la fila ANTES y DESPUÉS, la hora y el dispositivo.
  El teléfono solo puede LEERLA (no hay políticas de insert/update/delete):
  ni la app ni alguien con la llave anon puede borrar ese rastro. Guardados
  que no cambian nada no se anotan.
- RESPALDO DESCARGABLE (oct 2026): no hay otra base donde copiar, así que en
  Bardas (sección Respaldo) hay dos botones (src/lib/respaldo.js): "Respaldar
  datos" baja un .json con TODAS las tablas completas (leídas por páginas de
  1000, ver leerTablaCompleta en nube.js) + public/bardas.json; "Respaldar
  fotos" baja un .zip (fflate, chunk aparte) con TODO el bucket
  bardas-fotos-nuevas, incluidas fotos que ya no usa ninguna barda (~67 MB en
  oct 2026; mejor desde computadora). calles_cache no va (se rearma sola) ni
  las fotos del Excel (viven en el repo). Si una tabla falla, se anota en
  "errores" y se sigue con las demás.
- Registrar el resultado de una visita EXIGE nombre de equipo (botón Guardar
  bloqueado con aviso): sin él la columna RESPONSABLE del corte salía vacía.
- Corte para la oficina: botón "Exportar corte a Excel" en la vista Bardas
  (src/lib/corteBardas.js), con filtro Todas / Solo visitadas / Solo con
  permiso. Las columnas y su orden son EXACTO el archivo que ya usa la
  oficina para pasar bardas a pintura ("PINTA DE BARDAS MORELIA", hoja
  BARDAS): RESPONSABLE (nuestro `equipo`) / BRIGADA / NOMBRE / TELEFONO /
  DIRECCION (CALLE Y NUMERO) / COLONIA / DISTRITO / REFERENCIAS / STATUS
  (AUTORIZADO O VISTA — nuestros 4 resultados se reducen a Autorizada si
  hubo permiso, Vista si se visitó sin permiso, vacío si sigue pendiente) /
  COMENTARIOS / BRIGADA QUE ASISTE / FECHA DE PROGRAMACION (estas dos
  últimas las llena la oficina a mano después, siempre salen vacías de
  aquí). Al final, aparte de esas columnas oficiales, van BUENA (de
  bardas_calidad), COMPROMISO y REGISTRADO, que ya teníamos y no estorban
  al formato. Las bardas agregadas desde el teléfono nunca traen el link de
  Maps del Excel original (columna REFERENCIAS): sin esto salían con la
  ubicación en blanco en el corte, así que ahí se arma un link a partir de
  su lat/lng. `xlsx` es dependencia de runtime pero queda en su propio
  chunk: solo se descarga al tocar el botón, nunca en la app del
  brigadista. Todo el corte sale en MAYÚSCULAS (lo pide la oficina así),
  salvo la columna REFERENCIAS: es un link (los códigos cortos de Maps
  distinguen mayúsculas de minúsculas) y ponerlo en mayúsculas lo rompería.
  Las filas salen ordenadas por fecha de primer registro, las más recientes
  arriba y las pendientes (sin fecha) al final; rollback = ORDEN_DEL_CORTE
  'original' en corteBardas.js. REGISTRADO va como FECHA REAL de Excel
  (formato dd/mm/yyyy hh:mm), no como texto: con texto el filtro de la
  columna no deja filtrar por fechas.
- Al agregar una barda nueva, src/lib/ubicacion.js llena solos colonia,
  distrito y calle desde la ubicación. La COLONIA sale del catálogo INEGI que
  ya trae la app (local, sin internet); la CALLE de Nominatim; el DISTRITO del
  trazo OFICIAL del INE (ver abajo), con la deducción vieja (por colonia o
  barda vecina) ya solo de respaldo si el punto cae fuera de Morelia.
  Dirección y colonia quedan editables; el distrito NO se pregunta (ubicación
  + calle + colonia ya identifican la barda) pero sí se guarda, porque el
  corte lo lleva como columna. El número de casa no se pide: OSM casi no lo
  tiene en Morelia. El GPS arranca a pedirse en cuanto se abre el formulario,
  así que si el equipo pega un link para dar de alta una barda que NO es
  donde está parado, es normal que el GPS (de donde sí está) le gane la
  carrera y llene colonia/calle con su propia ubicación antes de que el link
  resuelva. Por eso `usarLink` borra esos tres campos justo antes de fijar
  las coordenadas del link: si no, el autollenado de arriba no los vuelve a
  tocar porque ya no están vacíos (esa regla existe para no pisar lo que el
  equipo escribió a mano) y se quedaban con la ubicación equivocada aunque
  el pin sí quedara bien puesto.
- DISTRITOS LOCALES (jul 2026): `public/distritos_morelia.json` (71 KB) trae
  los límites oficiales de los 4 distritos electorales LOCALES que cubren el
  municipio de Morelia — 10, 11, 16 y 17 — recortados al municipio (incluye
  las tenencias, que son parte de él). Se generan con
  `node scripts/build-distritos.mjs "<ruta al .7z del INE>"`, que baja de
  https://cartografia.ine.mx/sige8/productosCartograficos/bases (producto
  "BGD - BASE GEOGRÁFICA DIGITAL", entidad Michoacán, Shapefile, ~58 MB .7z,
  corte dic 2025; se descomprime con 7zip-min, viene en UTM 14N y el script
  reproyecta y simplifica). OJO: la base trae DOS capas parecidas,
  DISTRITO_FEDERAL y DISTRITO_LOCAL, con numeraciones distintas — se usa la
  LOCAL, y el script ABORTA si los distritos que salen no son exactamente
  10, 11, 16 y 17 (esa es la señal de que se agarró la capa equivocada o
  cambió la distritación). Verificado con
  `node scripts/debug-distritos.mjs`: de las 165 bardas con distrito escrito
  a mano en el Excel, las 165 coinciden con el polígono oficial, 0 discrepan,
  y ubica el 100% de las bardas con coordenadas. La vista Bardas los dibuja
  con un botón para ocultarlos (src/lib/distritos.js).
- Tocar una barda (pin del mapa o lista) despliega el panel si estaba plegado
  y baja solo hasta su ficha: antes había que abrirlo y buscarla a mano.
- Bardas que caen en la MISMA coordenada exacta (ago 2026): pasa seguido con
  las del Excel (un link corto de Maps resolvió al centro de la cámara en vez
  del marcador preciso, y coincidió con otra barda cercana) y con las
  agregadas desde el teléfono (el GPS dio la misma lectura para varias
  capturadas seguidas en el mismo lugar). Sin arreglo, la que se dibuja
  después tapa por completo a la de abajo: no se ve como "dos pines
  pegados", se ve como si solo hubiera uno, y ese pin resulta ser el
  equivocado — se puede confundir con que la barda "no está" o con el estado
  de otra. `posicionParaDibujar` en Bardas.jsx agrupa por coordenada
  (redondeada a 5 decimales) y separa en círculo (~6 m) SOLO para dibujar;
  la ubicación real que usan la ruta, "Cómo llegar" y el corte de Excel no
  cambia. A un zoom muy alejado (toda la ciudad) el desplazamiento vuelve a
  verse pegado —6 m son menos de un pixel ahí— pero a la distancia real con
  la que se camina una colonia ya quedan separados y tocables.
- Qué teléfono hizo cada cambio (ago 2026): src/lib/dispositivo.js le inventa
  a cada aparato un código al azar la primera vez (guardado en su
  localStorage) y viaja en la columna `dispositivo` de bardas_permisos,
  bardas_nuevas, bardas_calidad y bardas_reservadas cada vez que ese teléfono
  sube algo. NO es un identificador de hardware — ningún navegador deja leer
  eso, por privacidad — así que se pierde si borran datos del navegador o
  reinstalan la app. Sirve para, ante un caso raro como el de las bardas 79 y
  80 (dos bardas cayendo en la misma coordenada exacta), poder agrupar qué
  cambios salieron del mismo aparato aunque no haya escrito su nombre de
  equipo esa vez — antes no había ninguna forma de saberlo.
- "Aquí estás tú" (oct 2026): UN solo marcador para todos los mapas,
  src/components/useMiUbicacion.js. Es una flecha que gira con la brújula
  (src/lib/brujula.js: webkitCompassHeading en iOS, deviceorientationabsolute
  en Android, descontando el giro de pantalla); sin brújula apunta hacia donde
  vas CAMINANDO (rumbo entre lecturas del GPS separadas ≥8 m, para no hacer
  caso al temblor del GPS estando parado); sin ninguno de los dos, punto azul.
  Aparece SOLO, sin botón: en vistas sin GPS propio (Planear, En vivo,
  Cobertura, Historial, Brigadas) el hook prende el GPS en modo ligero; Bardas
  le pasa su posición y Brigadista cada lectura (actualizar()). El permiso de
  brújula en iPhone (y algunos Chrome) solo se puede pedir con un toque: se
  reintenta en el primer toque a la pantalla. El MAPA NO GIRA en ninguna vista
  — solo la flecha — con UNA excepción a propósito: la vista guiada del link
  del brigadista (modo 'ruta' en Brigadista.jsx, leaflet-rotate), que gira el
  mapa hacia donde camina; ahí la flecha descuenta el giro del mapa. Es un
  marcador NO interactivo (interactive:false + pointer-events:none): antes se
  quedaba con los toques cuando el equipo estaba parado junto a una barda
  recién registrada y no dejaba abrirla. Fuera de recorrido, Bardas corre el
  GPS en "modo ligero" (iniciarGPS con segundoPlano:false — sin la
  notificación permanente ni la entrega nativa del APK, que ahí sería abusiva).
- App abre en la pestaña Planear (App.jsx; nov 2026 — de jul a nov abría en
  Bardas, que era la actividad del momento). En Bardas, el mapa además se centra solo en la ubicación del equipo en cuanto
  llega la primera lectura de GPS (una vez, no vuelve a moverlo solo después):
  antes arrancaba mostrando todo Morelia y había que buscarse entre cientos
  de pines.
- El asa para plegar/desplegar el panel en el teléfono (src/components/
  AsaPanel.jsx, usada en Bardas y Coordinador) es solo la barrita, sin texto,
  y se puede arrastrar además de tocar: hacia abajo pliega, hacia arriba
  despliega, como el tirador de una hoja a media pantalla en cualquier app
  nativa.
- El equipo se puede editar AL registrar cada barda, no solo en la pantalla de
  inicio: sirve para capturar las que otro equipo hizo a mano. Al reabrir una
  barda ya registrada se respeta el equipo original en vez de reasignarla.
- "¿Es buena barda?" (ago 2026): checkbox en la ficha, aparte de "Guardar" —
  se guarda solo al tocarlo, en `bardas_calidad` (independiente de si ya se le
  preguntó al dueño: sirve para decidir por dónde empezar). El pin en el mapa
  lleva un anillo dorado (box-shadow, no tapa el color de estado).
- Varias fotos por barda (ago 2026): el selector de foto al agregar/corregir
  acepta `multiple`; cada una se sube con su propio nombre de archivo (antes
  siempre era "<id>.jpg", bueno solo para una) y se guardan en el arreglo
  `bardas_nuevas.fotos`. `foto` (singular) se conserva como respaldo de las
  que ya estaban antes de que se pudiera subir más de una. La ficha las
  enseña en una franja que se desliza con el dedo (`scroll-snap` de CSS, no
  JS propio de arrastre — para no repetir el bug de eventos táctiles pasivos
  de AsaPanel). Son DOS botones, "📷 Tomar foto" y "🖼️ Elegir de galería",
  cada uno con su propio `<input type="file">` oculto (uno con
  `capture="environment"`, el otro sin ese atributo): un solo `<input>` sin
  capture debería dejar elegir entre las dos opciones, pero en la práctica
  varios celulares (sobre todo Android) se van derecho a una sola sin
  preguntar — a veces cámara, a veces galería, según el navegador — así que
  ya no depende de adivinar qué hace cada uno.
- Ver una colonia en el mapa (ago 2026): mantener presionado un punto dibuja
  su polígono y nombre (`map.on('contextmenu', …)`, que dispara igual con
  long-press en el teléfono y clic derecho en computadora — sin temporizador
  táctil propio). También hay un buscador por nombre. Sirve para saber qué
  calles tocan a una colonia sin tener que adivinar por dónde va su límite;
  antes había que ir tocando bardas una por una para ubicarse.
- Filtro de qué se ve en el mapa (ago 2026): checkboxes por resultado (sin
  visitar, con permiso, sin permiso, visitado, no habitado) sobre el efecto
  que dibuja los pines — no son listas aparte, así que no hay que
  mantenerlas sincronizadas con nada más. Aparte va "solo las marcadas como
  buenas": no es un resultado de visita, es la etiqueta de bardas_calidad, así
  que se cruza con cualquier estado en vez de vivir en el mismo Set.
- Es PWA: public/manifest.webmanifest + public/sw.js (service worker: app y
  azulejos del mapa sin internet). Íconos: `node scripts/gen-iconos.mjs`.
- APP DE ANDROID (rediseñada dic 2026): ya NO es la web envuelta tal cual.
  Motivo: se perdían tramos con la pantalla apagada, porque la pantalla web
  era quien grababa. Ahora hay dos productos en este repo que comparten las
  vistas de src/:
    · WEB: `npm run build` → dist/ → Netlify. Entra por src/main.jsx.
    · APP: `npm run apk` (build:app con vite.app.config.js → dist-app/ → cap
      sync → gradle); sale en android/app/build/outputs/apk/debug/. Entra por
      app/main.jsx. Todo lo propio de la app vive en app/ y android/.
  Para no tocar la web al trabajar en la app: no editar src/ y comprobar que
  `npm run build` da archivos idénticos antes y después (sha256 de dist/).
  OJO: quitar o actualizar dependencias de package.json también cambia la web
  (@capacitor/local-notifications la importa src/lib/gps.js aunque la app ya
  no la use).
  MOTOR DE RASTREO (android/.../rastreo/, Java): RastreoServicio es un
  servicio en primer plano con su hilo y wakelock que guarda cada punto en
  SQLite DENTRO del teléfono (RastreoDB) antes que nada; no necesita pantalla,
  internet ni la app abierta. Vigia (alarma cada 5 min + arranque del
  teléfono) lo revive si algo lo mata. Nube respalda en lotes a
  `rastro_nativo` con ruta "app:<clave>:<fecha>" (el prefijo evita que la web,
  que busca la clave sola, los confunda con los suyos) y mantiene "En vivo"
  con la pantalla apagada. La pantalla (app/views/Recorrido.jsx) solo LEE: pide
  los puntos que le faltan por id (sincronizar) al llegar uno nuevo, al prender
  la pantalla o al abrir. Nunca guarda ella. Un recorrido se cierra hasta que
  el reporte ya quedó guardado.
  Revivir solo requiere "Permitir todo el tiempo": sin él Android lo bloquea y
  sale el aviso "Tu recorrido se detuvo". Los permisos y la bitácora del GPS
  (qué pasó y a qué hora si falta un tramo) están en Más › Preparar teléfono.
  app/lib/gps.js sustituye a src/lib/gps.js (alias en vite.app.config.js) y es
  solo "dónde estoy": no graba ni puede cortar un recorrido.
  app/lib/puente.js le presta a las vistas lo que un WebView no sabe hacer:
  compartir y descargar archivos (GPX, Excel, respaldos), abrir fotos y llamar
  a las funciones de Netlify. CapacitorHttp NO debe activarse global: convierte
  los Blob en "{}" y rompe la subida de fotos.
  Recorrido.jsx y app/lib/guia.js salieron de src/views/Brigadista.jsx: un
  arreglo de cálculo en uno probablemente toca en el otro.
  ACTUALIZACIONES SIN REINSTALAR (dic 2026): `npm run build` (lo que corre
  Netlify) además compila la app y deja su paquete en dist/app/
  (scripts/build-app.mjs --publicar; si eso falla, la web se publica igual).
  El teléfono lo baja al abrir con internet y lo estrena la SIGUIENTE vez que
  se abre, o con "Actualizar ahora" en Más (app/lib/actualizar.js +
  Actualizador.java). Si la versión nueva no arranca en 30 s regresa sola a la
  última buena. O sea: con `git push` se actualizan la web Y las pantallas de
  la app. Lo que NO viaja así es lo de android/ (motor, permisos, plugins):
  eso pide repartir otro APK; si las pantallas pasan a necesitar algo nuevo de
  ahí, subir NATIVO en build-app.mjs y en Actualizador.java a la vez.
  Una sección NUEVA de la web hay que agregarla también en app/AppMovil.jsx
  (las de Campaña no: salen solas de SECCIONES en src/views/campana/index.jsx).
  La app tiene su propio app/sw.js (solo mapas): con el de la web se
  quedaban pegados los catálogos viejos.
  Gradle usa el Java de Android Studio (~/.gradle/gradle.properties; el del
  PATH es 1.8) y el SDK de %LOCALAPPDATA%/Android/Sdk. Íconos/splash:
  `node scripts/gen-iconos-android.mjs`. El ícono dice "GeoBrigada App" a
  propósito: el acceso directo que crea Chrome con la web se ve igual, y en nov
  2026 se hizo la prueba de campo con ese creyendo que era el APK.
- Probar: `npm run dev` y preview en puerto 5180 (.claude/launch.json). GPS
  requiere HTTPS (`npm run dev:movil` para probar desde teléfono en LAN).
  Algoritmo: `node scripts/test-rutas.mjs` y
  `node scripts/debug-colonia.mjs "<colonia>" <equipos>`.
- Pendiente (fase 3): panel del coordinador con estadísticas y mapa de
  cobertura acumulada.
