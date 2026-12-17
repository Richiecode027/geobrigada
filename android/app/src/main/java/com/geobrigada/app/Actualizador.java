package com.geobrigada.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

// Actualiza las pantallas de la app sin instalar otro APK. Baja un .zip del
// sitio, revisa que esté completo y lo deja listo; se estrena la SIGUIENTE vez
// que se abre la app, nunca a media captura.
//
// Red de seguridad: si la versión nueva no logra arrancar en 30 segundos (o en
// tres aperturas, por si la cierran antes) se descarta y se regresa sola a la
// última que sí servía. Lo nativo (el motor del recorrido) no se toca: eso solo
// cambia instalando un APK.
@CapacitorPlugin(name = "Actualizador")
public class Actualizador extends Plugin {

    // Súbelo cuando las pantallas necesiten algo NUEVO de la parte nativa, y
    // también NATIVO en scripts/build-app.mjs: así un teléfono con un APK viejo
    // no baja pantallas que no podría usar.
    private static final int NATIVO = 1;
    private static final String SITIO = "https://geobrigada.netlify.app/";
    private static final long TAMANO_MAX = 100L * 1024 * 1024;
    private static final long ARRANQUE_MS = 30000;

    private final Handler reloj = new Handler(Looper.getMainLooper());

    // Donde Capacitor busca qué pantallas cargar (com.getcapacitor.plugin.WebView).
    private static SharedPreferences capacitor(Context c) {
        return c.getSharedPreferences("CapWebViewSettings", Context.MODE_PRIVATE);
    }

    private static SharedPreferences propias(Context c) {
        return c.getSharedPreferences("actualizador", Context.MODE_PRIVATE);
    }

    private static File carpeta(Context c, String id) {
        return new File(new File(c.getFilesDir(), "pantallas"), id);
    }

    // Se llama ANTES de que Capacitor arranque: decide con qué pantallas abrir.
    static void alAbrir(Context c) {
        SharedPreferences p = propias(c);
        SharedPreferences.Editor e = p.edit();

        // APK nuevo: trae sus propias pantallas, lo bajado antes ya no sirve.
        String apk = String.valueOf(BuildConfig.VERSION_CODE);
        if (!apk.equals(p.getString("apk", null))) {
            e.clear().putString("apk", apk).commit();
            capacitor(c).edit().putString("serverBasePath", "").commit();
            borrar(new File(c.getFilesDir(), "pantallas"));
            return;
        }

        String lista = p.getString("lista", null);
        if (lista != null && new File(carpeta(c, lista), "index.html").exists()) {
            String anterior = capacitor(c).getString("serverBasePath", "");
            e.putString("estrenando", lista).putString("anterior", anterior).putInt("intentos", 0).remove("lista").commit();
            capacitor(c).edit().putString("serverBasePath", carpeta(c, lista).getPath()).commit();
        }

        if (p.getString("estrenando", null) == null) return;
        int intentos = p.getInt("intentos", 0);
        if (intentos >= 3) descartar(c);
        else p.edit().putInt("intentos", intentos + 1).commit();
    }

    // La versión nueva no sirvió: se anota para no volver a bajarla y se
    // regresa a la anterior. Regresa su carpeta, o "" si es la del APK.
    private static String descartar(Context c) {
        SharedPreferences p = propias(c);
        String mala = p.getString("estrenando", "");
        String anterior = p.getString("anterior", "");
        if (!new File(anterior, "index.html").exists()) anterior = "";
        p.edit().putString("mala", mala).remove("estrenando").remove("anterior").remove("intentos").commit();
        capacitor(c).edit().putString("serverBasePath", anterior).commit();
        borrar(carpeta(c, mala));
        return anterior;
    }

    @Override
    public void load() {
        vigilarArranque();
    }

    private void vigilarArranque() {
        reloj.removeCallbacksAndMessages(null);
        if (propias(getContext()).getString("estrenando", null) == null) return;
        reloj.postDelayed(() -> {
            if (propias(getContext()).getString("estrenando", null) != null) mostrar(descartar(getContext()));
        }, ARRANQUE_MS);
    }

    @Override
    protected void handleOnPause() {
        reloj.removeCallbacksAndMessages(null); // en el fondo no cuenta: ahí todo va más lento
    }

    @Override
    protected void handleOnResume() {
        vigilarArranque();
    }

    @Override
    protected void handleOnDestroy() {
        reloj.removeCallbacksAndMessages(null);
    }

    // Recarga las pantallas desde esa carpeta ("" = las que trae el APK).
    private void mostrar(String ruta) {
        getActivity().runOnUiThread(() -> {
            if (ruta.isEmpty()) getBridge().setServerAssetPath("public");
            else getBridge().setServerBasePath(ruta);
        });
    }

    // Las pantallas ya arrancaron bien: se quedan y se borran las anteriores.
    @PluginMethod
    public void confirmar(PluginCall call) {
        propias(getContext()).edit().remove("estrenando").remove("anterior").remove("intentos").commit();
        String enUso = capacitor(getContext()).getString("serverBasePath", "");
        String lista = propias(getContext()).getString("lista", "");
        File[] todas = new File(getContext().getFilesDir(), "pantallas").listFiles();
        if (todas != null) {
            for (File f : todas) {
                if (!f.getPath().equals(enUso) && !f.getName().equals(lista)) borrar(f);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        SharedPreferences p = propias(getContext());
        JSObject r = new JSObject();
        r.put("nativo", NATIVO);
        r.put("lista", p.getString("lista", null));
        r.put("mala", p.getString("mala", null));
        call.resolve(r);
    }

    // Baja y prepara la versión { id, archivo, sha256 }.
    @PluginMethod
    public void bajar(PluginCall call) {
        final String id = call.getString("id", "");
        final String archivo = call.getString("archivo", "");
        final String sha256 = call.getString("sha256", "");
        if (!id.matches("[0-9a-f]{8,64}") || !archivo.matches("app/[\\w.-]+\\.zip")) {
            call.reject("Versión no válida.");
            return;
        }
        new Thread(() -> {
            Context c = getContext();
            File zip = new File(c.getCacheDir(), "pantallas.zip");
            File dir = carpeta(c, id);
            try {
                if (!sha256.equals(descargar(new URL(SITIO + archivo), zip))) throw new IOException("llegó incompleta");
                borrar(dir);
                extraer(zip, dir);
                if (!new File(dir, "index.html").exists()) throw new IOException("le faltan archivos");
                propias(c).edit().putString("lista", id).commit();
                call.resolve();
            } catch (Exception e) {
                borrar(dir);
                call.reject("No se pudo bajar la actualización: " + e.getMessage());
            } finally {
                zip.delete();
            }
        })
            .start();
    }

    // "Actualizar ahora": estrena la que está lista sin esperar a reabrir.
    @PluginMethod
    public void aplicar(PluginCall call) {
        call.resolve();
        if (propias(getContext()).getString("lista", null) == null) return;
        alAbrir(getContext());
        vigilarArranque();
        mostrar(capacitor(getContext()).getString("serverBasePath", ""));
    }

    // Regresa la huella SHA-256 de lo descargado.
    private static String descargar(URL url, File destino) throws Exception {
        HttpURLConnection con = (HttpURLConnection) url.openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(30000);
        try {
            if (con.getResponseCode() != 200) throw new IOException("el sitio respondió " + con.getResponseCode());
            MessageDigest huella = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = con.getInputStream(); FileOutputStream out = new FileOutputStream(destino)) {
                byte[] b = new byte[65536];
                int n;
                while ((n = in.read(b)) > 0) {
                    total += n;
                    if (total > TAMANO_MAX) throw new IOException("pesa demasiado");
                    huella.update(b, 0, n);
                    out.write(b, 0, n);
                }
            }
            StringBuilder s = new StringBuilder();
            for (byte x : huella.digest()) s.append(String.format("%02x", x));
            return s.toString();
        } finally {
            con.disconnect();
        }
    }

    private static void extraer(File zip, File dir) throws IOException {
        String raiz = dir.getCanonicalPath() + File.separator;
        long total = 0;
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry e;
            byte[] b = new byte[65536];
            while ((e = in.getNextEntry()) != null) {
                File f = new File(dir, e.getName());
                // Un nombre con "../" podría escribir fuera de la carpeta.
                if (!f.getCanonicalPath().startsWith(raiz)) throw new IOException("archivo no válido");
                if (e.isDirectory()) continue;
                f.getParentFile().mkdirs();
                try (FileOutputStream out = new FileOutputStream(f)) {
                    int n;
                    while ((n = in.read(b)) > 0) {
                        total += n;
                        if (total > TAMANO_MAX) throw new IOException("pesa demasiado");
                        out.write(b, 0, n);
                    }
                }
            }
        }
    }

    private static void borrar(File f) {
        File[] hijos = f.listFiles();
        if (hijos != null) for (File h : hijos) borrar(h);
        f.delete();
    }
}
