package com.geobrigada.app.rastreo;

import android.content.Context;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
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

    private static String iso(long t) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(t));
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
