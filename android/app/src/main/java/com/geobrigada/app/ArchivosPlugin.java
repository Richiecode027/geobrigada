package com.geobrigada.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

// Compartir y guardar archivos (GPX, Excel, respaldos). La vista web de
// Android no sabe descargar archivos que genera la propia página ni abrir el
// menú de "Compartir": sin esto esos botones no hacían nada dentro de la app.
@CapacitorPlugin(name = "Archivos")
public class ArchivosPlugin extends Plugin {

    private File carpeta() {
        File d = new File(getContext().getCacheDir(), "compartir");
        d.mkdirs();
        return d;
    }

    // Solo el nombre, sin rutas: no se puede escribir fuera de la carpeta.
    private File archivo(PluginCall call) {
        String n = call.getString("nombre", "archivo").replaceAll("[\\\\/:*?\"<>|]", "_");
        return new File(carpeta(), n);
    }

    // Llega en pedazos: un respaldo de fotos pesa decenas de MB y de un jalón
    // se acabaría la memoria.
    @PluginMethod
    public void escribir(PluginCall call) {
        try (FileOutputStream o = new FileOutputStream(archivo(call), !call.getBoolean("inicio", false))) {
            o.write(Base64.decode(call.getString("datos", ""), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo preparar el archivo: " + e.getMessage());
        }
    }

    @PluginMethod
    public void entregar(PluginCall call) {
        File f = archivo(call);
        String tipo = call.getString("tipo", "application/octet-stream");
        if (tipo.isEmpty()) tipo = "application/octet-stream";
        JSObject r = new JSObject();
        if (call.getBoolean("guardar", false)) r.put("guardado", guardarEnDescargas(f, tipo));
        try {
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_SEND)
                .setType(tipo)
                .putExtra(Intent.EXTRA_STREAM, u)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(android.content.ClipData.newRawUri(f.getName(), u));
            getActivity().startActivity(Intent.createChooser(i, f.getName()));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No se pudo compartir: " + e.getMessage());
        }
    }

    private boolean guardarEnDescargas(File f, String tipo) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false; // queda el menú de compartir
        ContentResolver cr = getContext().getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, f.getName());
        v.put(MediaStore.Downloads.MIME_TYPE, tipo);
        v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri u = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (u == null) return false;
        try (InputStream in = new FileInputStream(f); OutputStream out = cr.openOutputStream(u)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return true;
        } catch (Exception e) {
            cr.delete(u, null, null);
            return false;
        }
    }
}
