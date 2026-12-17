package com.geobrigada.app.rastreo;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

// Respaldo del recorrido en Supabase y posición para "En vivo". Es un EXTRA:
// si no hay señal no se pierde nada, los puntos siguen en el teléfono y se
// suben en el siguiente intento.
final class Nube {

    // La misma llave pública que usa la web (src/lib/nube.js).
    private static final String URL_BASE = "https://pxhiafunsxkdmcplwhul.supabase.co/rest/v1/";
    private static final String LLAVE =
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
        "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB4aGlhZnVuc3hrZG1jcGx3aHVsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODExNDgxNTAsImV4cCI6MjA5NjcyNDE1MH0." +
        "jl7qlsobopVgg7HBFvWjSnQ8FexBEkbK6wjvku2_zxw";
    private static final int LOTE = 200;

    private Nube() {}

    // Sube lo pendiente por lotes. Se llama siempre fuera del hilo principal.
    static synchronized void subirPendientes(Context ctx) {
        RastreoDB db = RastreoDB.de(ctx);
        try {
            while (true) {
                List<RastreoDB.Pendiente> lote = db.pendientes(LOTE);
                if (lote.isEmpty()) return;
                JSONArray filas = new JSONArray();
                for (RastreoDB.Pendiente x : lote) {
                    JSONObject f = new JSONObject();
                    // Prefijo "app:" y fecha del recorrido: así la versión
                    // web, que busca por la clave sola, nunca confunde estos
                    // puntos con los suyos ni con los de otra visita.
                    f.put("ruta", "app:" + x.ruta + ":" + x.creada);
                    f.put("lat", x.p.lat);
                    f.put("lng", x.p.lng);
                    f.put("creado", iso(x.p.t));
                    filas.put(f);
                }
                if (!post("rastro_nativo", filas.toString(), "return=minimal")) return;
                db.marcarSubidos(lote.get(0).p.id, lote.get(lote.size() - 1).p.id);
            }
        } catch (Exception e) {
            // Sin señal: se queda pendiente para la próxima.
        }
    }

    // Actualiza la posición del equipo en "En vivo" con la pantalla apagada.
    // No manda el porcentaje: se conserva el último que calculó la pantalla.
    static void posicion(String datos, double lat, double lng) {
        if (datos == null) return;
        try {
            JSONObject f = new JSONObject(datos);
            f.put("lat", lat);
            f.put("lng", lng);
            f.put("actualizado", iso(System.currentTimeMillis()));
            post("posiciones", f.toString(), "resolution=merge-duplicates,return=minimal");
        } catch (Exception e) {
            // Sin señal: simplemente no se reporta esta vez.
        }
    }

    // Avisos del coordinador (Campaña › Avisos) que llegan mientras se camina
    // con la pantalla apagada. Con la app a la vista los enseña ella, así que
    // aquí solo se recuerda hasta qué hora ya se vieron.
    static void avisos(Context ctx, String datos, boolean aLaVista) {
        SharedPreferences p = ctx.getSharedPreferences("avisos", Context.MODE_PRIVATE);
        long ahora = System.currentTimeMillis();
        String desde = p.getString("desde", null);
        if (aLaVista || desde == null) {
            // Unos minutos de sobra: mejor avisar dos veces que ninguna.
            p.edit().putString("desde", iso(ahora - 180000)).apply();
            if (aLaVista) return;
            desde = iso(ahora - 180000);
        }
        try {
            JSONObject yo = new JSONObject(datos == null ? "{}" : datos);
            String r = get(
                "registros?tipo=eq.aviso&select=id,datos,actualizado&order=actualizado.asc&limit=20&actualizado=gt." +
                URLEncoder.encode(desde, "UTF-8")
            );
            if (r == null) return;
            JSONArray filas = new JSONArray(r);
            for (int i = 0; i < filas.length(); i++) {
                JSONObject f = filas.getJSONObject(i);
                JSONObject a = f.getJSONObject("datos");
                if (!a.optBoolean("borrado") && esParaMi(a, yo)) {
                    RastreoServicio.avisarMensaje(ctx, f.getString("id"), a.optString("quien"), a.optString("texto"));
                }
                p.edit().putString("desde", f.getString("actualizado")).apply();
            }
        } catch (Exception e) {
            // Sin señal: se vuelve a preguntar en un rato.
        }
    }

    // Las mismas reglas que avisosParaMi en src/lib/campana.js.
    private static boolean esParaMi(JSONObject a, JSONObject yo) {
        String brigada = normal(a.optString("brigada"));
        String equipo = a.optString("equipo");
        return (
            (brigada.isEmpty() || brigada.equals(normal(yo.optString("brigada")))) &&
            (equipo.isEmpty() || equipo.equals(yo.optString("equipo")))
        );
    }

    private static String normal(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
    }

    private static String iso(long t) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(t));
    }

    private static String get(String ruta) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(URL_BASE + ruta).openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            c.setRequestProperty("apikey", LLAVE);
            c.setRequestProperty("Authorization", "Bearer " + LLAVE);
            if (c.getResponseCode() != 200) return null;
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            try (InputStream i = c.getInputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = i.read(b)) > 0; ) o.write(b, 0, n);
            }
            return o.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }

    private static boolean post(String tabla, String cuerpo, String prefer) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(URL_BASE + tabla).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            c.setDoOutput(true);
            c.setRequestProperty("apikey", LLAVE);
            c.setRequestProperty("Authorization", "Bearer " + LLAVE);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Prefer", prefer);
            try (OutputStream o = c.getOutputStream()) {
                o.write(cuerpo.getBytes(StandardCharsets.UTF_8));
            }
            int r = c.getResponseCode();
            return r >= 200 && r < 300;
        } finally {
            c.disconnect();
        }
    }
}
