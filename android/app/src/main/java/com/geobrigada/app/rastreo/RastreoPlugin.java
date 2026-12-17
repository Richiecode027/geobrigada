package com.geobrigada.app.rastreo;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;
import org.json.JSONException;

// Puente entre la pantalla y el motor. La pantalla solo puede pedir: empieza,
// pausa, termina y "dame los puntos que me faltan". Nunca guarda nada ella.
@CapacitorPlugin(
    name = "Rastreo",
    permissions = {
        @Permission(alias = "ubicacion", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "siempre", strings = { RastreoPlugin.SIEMPRE }),
        @Permission(alias = "notificaciones", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class RastreoPlugin extends Plugin implements LocationListener {

    static final String SIEMPRE = "android.permission.ACCESS_BACKGROUND_LOCATION";
    private static final int PAGINA = 3000;

    private boolean mirando;
    private long ultimaGps;

    @Override
    public void load() {
        RastreoServicio.crearCanales(getContext());
        RastreoServicio.oyente = () -> notifyListeners("guardado", new JSObject());
        final Context c = getContext().getApplicationContext();
        new Thread(() -> {
            RastreoDB.de(c).limpiar();
            Nube.subirPendientes(c); // lo que se haya quedado sin señal
        })
            .start();
    }

    @Override
    protected void handleOnResume() {
        RastreoServicio.pantallaVisible = true;
        // Había un recorrido en curso y algo mató el motor: se levanta ya.
        RastreoDB db = RastreoDB.de(getContext());
        if (RastreoServicio.vivo == null && db.grabando() != null && puede(Manifest.permission.ACCESS_FINE_LOCATION)) {
            try {
                RastreoServicio.arrancar(getContext());
            } catch (Exception e) {
                db.evento("bloqueado", e.getClass().getSimpleName());
            }
        }
        if (mirando) escuchar();
        notifyListeners("guardado", new JSObject());
    }

    @Override
    protected void handleOnPause() {
        RastreoServicio.pantallaVisible = false;
        gps().removeUpdates(this); // "dónde estoy" solo con la app a la vista
    }

    @Override
    protected void handleOnDestroy() {
        RastreoServicio.pantallaVisible = false;
        RastreoServicio.oyente = null;
        gps().removeUpdates(this);
    }

    // ---------- recorrido ---------------------------------------------------

    @PluginMethod
    public void iniciar(PluginCall call) {
        String ruta = call.getString("ruta");
        if (ruta == null) {
            call.reject("Falta la ruta.");
            return;
        }
        if (!puede(Manifest.permission.ACCESS_FINE_LOCATION)) {
            call.reject("La app no tiene permiso de ubicación precisa.", "SIN_PERMISO");
            return;
        }
        if (!gps().isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("La ubicación del teléfono está apagada.", "GPS_APAGADO");
            return;
        }
        JSObject pos = call.getObject("posicion");
        RastreoDB db = RastreoDB.de(getContext());
        db.grabar(ruta, call.getString("titulo"), pos == null ? null : pos.toString());
        try {
            RastreoServicio.arrancar(getContext());
            call.resolve();
        } catch (Exception e) {
            db.pausar();
            call.reject("Android no dejó encender el rastreo: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pausar(PluginCall call) {
        RastreoDB.de(getContext()).pausar();
        apagar();
        call.resolve();
    }

    // El reporte ya se guardó: se cierra el recorrido de esta ruta.
    @PluginMethod
    public void terminar(PluginCall call) {
        RastreoDB db = RastreoDB.de(getContext());
        db.cerrar(call.getString("ruta", ""));
        if (db.grabando() == null) apagar();
        call.resolve();
    }

    private void apagar() {
        Vigia.cancelar(getContext());
        RastreoServicio.detener(getContext());
    }

    @PluginMethod
    public void estado(PluginCall call) {
        RastreoDB db = RastreoDB.de(getContext());
        RastreoDB.Sesion s = db.grabando();
        RastreoServicio sv = RastreoServicio.vivo;
        JSObject r = new JSObject();
        r.put("grabando", s != null);
        r.put("ruta", s == null ? null : s.ruta);
        r.put("titulo", s == null ? null : s.titulo);
        r.put("motorVivo", sv != null);
        r.put("segundosSinLectura", sv == null ? -1 : sv.segundosSinLectura());
        r.put("precision", sv == null ? -1 : sv.precision());
        r.put("sinSubir", db.sinSubir());
        call.resolve(r);
    }

    // Los puntos de una ruta a partir de desdeId, por páginas. Es la ÚNICA vía
    // por la que la pantalla se entera del recorrido, así que da igual si
    // estuvo apagada un minuto o tres horas: pide los que le faltan.
    @PluginMethod
    public void puntos(PluginCall call) {
        RastreoDB db = RastreoDB.de(getContext());
        RastreoDB.Sesion s = db.abierta(call.getString("ruta", ""));
        JSArray filas = new JSArray();
        boolean hayMas = false;
        if (s != null) {
            List<RastreoDB.Punto> lista = db.puntos(s.id, numero(call, "desdeId"), PAGINA);
            hayMas = lista.size() == PAGINA;
            try {
                for (RastreoDB.Punto p : lista) {
                    JSArray f = new JSArray();
                    f.put(p.id);
                    f.put(p.lat);
                    f.put(p.lng);
                    f.put(p.prec);
                    f.put(p.t);
                    filas.put(f);
                }
            } catch (JSONException e) {
                call.reject("No se pudo leer el recorrido: " + e.getMessage());
                return;
            }
        }
        JSObject r = new JSObject();
        r.put("puntos", filas);
        r.put("hayMas", hayMas);
        r.put("metros", s == null ? 0 : s.metros);
        call.resolve(r);
    }

    // getLong de Capacitor regresa el valor por defecto si el número cabía en
    // un entero (que es casi siempre): se lee a mano para no empezar de cero.
    private static long numero(PluginCall call, String llave) {
        return call.getData().optLong(llave, 0);
    }

    @PluginMethod
    public void bitacora(PluginCall call) {
        JSArray l = new JSArray();
        for (String[] e : RastreoDB.de(getContext()).eventos(60)) {
            JSObject o = new JSObject();
            o.put("t", Long.parseLong(e[0]));
            o.put("tipo", e[1]);
            o.put("detalle", e[2]);
            l.put(o);
        }
        JSObject r = new JSObject();
        r.put("eventos", l);
        call.resolve(r);
    }

    // ---------- "dónde estoy" (sin grabar) ----------------------------------

    @PluginMethod
    public void mirar(PluginCall call) {
        if (!puede(Manifest.permission.ACCESS_FINE_LOCATION) && !puede(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            call.reject("La app no tiene permiso de ubicación.", "SIN_PERMISO");
            return;
        }
        mirando = true;
        escuchar();
        call.resolve();
    }

    @PluginMethod
    public void dejarDeMirar(PluginCall call) {
        mirando = false;
        gps().removeUpdates(this);
        call.resolve();
    }

    private void escuchar() {
        LocationManager g = gps();
        g.removeUpdates(this);
        for (String prov : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                if (g.isProviderEnabled(prov)) g.requestLocationUpdates(prov, 1000, 0, this, Looper.getMainLooper());
            } catch (SecurityException | IllegalArgumentException ignorar) {
                // sin permiso fino o sin ese proveedor: se usa el otro
            }
        }
    }

    @Override
    public void onLocationChanged(Location l) {
        long ahora = System.currentTimeMillis();
        // La ubicación por antenas sirve para aparecer rápido en el mapa, pero
        // en cuanto hay GPS de verdad solo estorba (brinca decenas de metros).
        if (LocationManager.GPS_PROVIDER.equals(l.getProvider())) ultimaGps = ahora;
        else if (ahora - ultimaGps < 15000) return;
        JSObject o = new JSObject();
        o.put("lat", l.getLatitude());
        o.put("lng", l.getLongitude());
        o.put("precision", l.hasAccuracy() ? l.getAccuracy() : 50);
        notifyListeners("mirada", o);
    }

    @Override
    public void onStatusChanged(String p, int s, Bundle b) {}

    @Override
    public void onProviderEnabled(String p) {}

    @Override
    public void onProviderDisabled(String p) {}

    // ---------- permisos y ajustes del teléfono -----------------------------

    @PluginMethod
    public void permisos(PluginCall call) {
        Context c = getContext();
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        JSObject r = new JSObject();
        r.put("ubicacion", puede(Manifest.permission.ACCESS_FINE_LOCATION));
        r.put("siempre", Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || puede(SIEMPRE));
        r.put("notificaciones", NotificationManagerCompat.from(c).areNotificationsEnabled());
        r.put("bateria", pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("ahorro", pm.isPowerSaveMode());
        r.put("gpsEncendido", gps().isProviderEnabled(LocationManager.GPS_PROVIDER));
        r.put("xiaomi", esXiaomi());
        call.resolve(r);
    }

    @PluginMethod
    public void pedir(PluginCall call) {
        String cual = call.getString("cual", "ubicacion");
        boolean noExiste =
            ("notificaciones".equals(cual) && Build.VERSION.SDK_INT < 33) ||
            ("siempre".equals(cual) && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q);
        if (noExiste) permisos(call);
        else requestPermissionForAlias(cual, call, "trasPedir");
    }

    @PermissionCallback
    private void trasPedir(PluginCall call) {
        permisos(call);
    }

    @PluginMethod
    public void abrirAjuste(PluginCall call) {
        String cual = call.getString("cual", "app");
        Uri paquete = Uri.parse("package:" + getContext().getPackageName());
        Intent ficha = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, paquete);
        Intent i = ficha;
        if ("bateria".equals(cual)) {
            i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, paquete);
        } else if ("gps".equals(cual)) {
            i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        } else if ("inicio".equals(cual)) {
            i = new Intent().setComponent(
                new ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")
            );
        } else if ("bateriaXiaomi".equals(cual)) {
            i = new Intent()
                .setComponent(new ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"))
                .putExtra("package_name", getContext().getPackageName())
                .putExtra("package_label", "GeoBrigada");
        }
        try {
            getActivity().startActivity(i);
        } catch (Exception e) {
            // Ese menú no existe en este modelo: la ficha de la app siempre existe.
            getActivity().startActivity(ficha);
        }
        call.resolve();
    }

    private static boolean esXiaomi() {
        String m = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase();
        return m.contains("xiaomi") || m.contains("redmi") || m.contains("poco");
    }

    private boolean puede(String permiso) {
        return ContextCompat.checkSelfPermission(getContext(), permiso) == PackageManager.PERMISSION_GRANTED;
    }

    private LocationManager gps() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }
}
