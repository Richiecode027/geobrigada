package com.geobrigada.app.rastreo;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.geobrigada.app.R;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// El motor del recorrido. Corre como servicio de Android con su notificación
// permanente, en su propio hilo y con el procesador despierto, así que sigue
// igual con la pantalla prendida, apagada o con la app cerrada. No usa nada de
// la parte web: si la pantalla no existe, esto ni se entera.
public class RastreoServicio extends Service implements LocationListener {

    private static final String CANAL = "recorrido";
    private static final String CANAL_AVISOS = "avisos";
    private static final int ID_NOTA = 4101;
    private static final int ID_AVISO = 4102;

    private static final float PRECISION_MAX = 100f; // peor que esto ni se guarda
    private static final float PRECISION_TRAZO = 50f; // peor que esto no cuenta como trazo
    private static final float PASO_M = 4f; // se guarda un punto cada ~4 m
    private static final float PASO_TRAZO_M = 15f; // y se respalda uno cada ~15 m
    private static final long LATIDO_MS = 60000; // parado: un punto por minuto
    private static final long SIN_SENAL_MS = 40000;
    private static final long REVISAR_MS = 20000;
    // Sin señal, cada cuánto se vuelve a pedir el GPS desde cero. No más
    // seguido: reiniciarlo le tira lo que lleva buscado, y con señal débil
    // (bajo techo, entre edificios) nunca alcanzaría a encontrarla.
    private static final long REINTENTAR_MS = 180000;
    private static final long SUBIR_MS = 60000;
    private static final long EN_VIVO_MS = 60000;
    private static final long AVISOS_MS = 120000;

    interface Oyente {
        void alGuardar();
    }

    static volatile RastreoServicio vivo;
    static volatile Oyente oyente; // la pantalla, si está abierta
    static volatile boolean pantallaVisible;

    private final ExecutorService red = Executors.newSingleThreadExecutor();
    private HandlerThread hilo;
    private Handler mano;
    private LocationManager gps;
    private PowerManager.WakeLock despierto;
    private RastreoDB db;

    private volatile RastreoDB.Sesion sesion;
    private RastreoDB.Punto ultimo;
    private RastreoDB.Punto ultimoTrazo;
    private volatile long ultimaLectura; // reloj desde que prendió el teléfono
    private volatile float ultimaPrecision = -1;
    private boolean avisadoSinSenal;
    private long ultimaPeticion;
    private long ultimaSubida;
    private long ultimaEnVivo;
    private long ultimosAvisos;
    private String textoNota = "";

    static void arrancar(Context c) {
        ContextCompat.startForegroundService(c, new Intent(c, RastreoServicio.class));
    }

    static void detener(Context c) {
        c.stopService(new Intent(c, RastreoServicio.class));
    }

    long segundosSinLectura() {
        return ultimaLectura == 0 ? -1 : (SystemClock.elapsedRealtime() - ultimaLectura) / 1000;
    }

    float precision() {
        return ultimaPrecision;
    }

    // ---------- arranque ----------------------------------------------------

    @Override
    public void onCreate() {
        super.onCreate();
        db = RastreoDB.de(this);
        crearCanales(this);
        gps = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        hilo = new HandlerThread("rastreo");
        hilo.start();
        mano = new Handler(hilo.getLooper());
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        despierto = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GeoBrigada::recorrido");
        despierto.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        final RastreoDB.Sesion s = db.grabando();
        try {
            Notification n = nota(s, "Buscando señal GPS…");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(ID_NOTA, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(ID_NOTA, n);
            }
        } catch (Exception e) {
            // Android no dejó revivir el GPS sin la app abierta (falta el
            // permiso "Permitir todo el tiempo"). Se avisa en vez de callarlo.
            db.evento("bloqueado", e.getClass().getSimpleName());
            avisarInterrumpido(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (s == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        // Un arranque sin intent es Android reviviendo el servicio él solo.
        if (vivo == null) db.evento(intent == null ? "revivido" : "arranque", s.ruta);
        vivo = this;
        notificaciones(this).cancel(ID_AVISO);
        despierto.acquire();
        mano.post(() -> {
            sesion = s;
            ultimo = db.ultimo(s.id);
            ultimoTrazo = db.ultimoDelTrazo(s.id);
            ultimaLectura = SystemClock.elapsedRealtime();
            avisadoSinSenal = false;
            escuchar();
            mano.removeCallbacks(vigilar);
            mano.postDelayed(vigilar, REVISAR_MS);
        });
        Vigia.programar(this);
        return START_STICKY;
    }

    private void escuchar() {
        ultimaPeticion = SystemClock.elapsedRealtime();
        try {
            gps.removeUpdates(this);
            // Distancia 0 a propósito: así una lectura por segundo confirma que
            // el GPS sigue vivo aunque el brigadista esté parado. Qué se
            // guarda y qué no se decide en onLocationChanged.
            gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, hilo.getLooper());
        } catch (SecurityException e) {
            db.evento("sin_permiso", null);
        } catch (IllegalArgumentException e) {
            db.evento("sin_gps", e.getMessage());
        }
    }

    // ---------- cada lectura del GPS ----------------------------------------

    @Override
    public void onLocationChanged(Location l) {
        RastreoDB.Sesion s = sesion;
        if (s == null) return;
        long ahora = SystemClock.elapsedRealtime();
        long hueco = ahora - ultimaLectura;
        ultimaLectura = ahora;
        ultimaPrecision = l.hasAccuracy() ? l.getAccuracy() : -1;
        if (avisadoSinSenal) {
            avisadoSinSenal = false;
            db.evento("senal_recuperada", (hueco / 1000) + " s sin GPS");
        }

        RastreoDB.Punto p = new RastreoDB.Punto();
        p.lat = l.getLatitude();
        p.lng = l.getLongitude();
        p.prec = l.hasAccuracy() ? l.getAccuracy() : 999f;
        p.t = System.currentTimeMillis();
        if (p.prec <= PRECISION_MAX && (ultimo == null || metros(ultimo, p) >= PASO_M || p.t - ultimo.t >= LATIDO_MS)) {
            boolean trazo = p.prec <= PRECISION_TRAZO && (ultimoTrazo == null || metros(ultimoTrazo, p) >= PASO_TRAZO_M);
            if (trazo && ultimoTrazo != null) {
                float d = metros(ultimoTrazo, p);
                if (d <= 100) s.metros += d; // un salto grande es un hueco, no metros caminados
            }
            p.id = db.agregar(s.id, p, trazo, s.metros);
            ultimo = p;
            if (trazo) ultimoTrazo = p;
            Oyente o = oyente;
            if (o != null) o.alGuardar();
        }
        actualizarNota(String.format(Locale.US, "%.1f km · puedes apagar la pantalla", s.metros / 1000));
    }

    private static float metros(RastreoDB.Punto a, RastreoDB.Punto b) {
        float[] r = new float[1];
        Location.distanceBetween(a.lat, a.lng, b.lat, b.lng, r);
        return r[0];
    }

    // Revisa que el GPS siga vivo y, de paso, respalda en la nube.
    private final Runnable vigilar = new Runnable() {
        @Override
        public void run() {
            RastreoDB.Sesion s = sesion;
            if (s == null) return;
            long ahora = SystemClock.elapsedRealtime();
            boolean mudo = ahora - ultimaLectura > SIN_SENAL_MS;
            if (mudo) {
                if (!avisadoSinSenal) {
                    avisadoSinSenal = true;
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    db.evento(
                        "sin_senal",
                        "pantalla " + (pm.isInteractive() ? "prendida" : "apagada") + (pm.isPowerSaveMode() ? ", ahorro de batería" : "")
                    );
                }
                actualizarNota(
                    gps.isProviderEnabled(LocationManager.GPS_PROVIDER)
                        ? "⚠️ Sin señal GPS. Buscando…"
                        : "⚠️ Prende la ubicación del teléfono"
                );
                if (ahora - ultimaPeticion > REINTENTAR_MS) escuchar();
            }
            if (ahora - ultimaSubida > SUBIR_MS) {
                ultimaSubida = ahora;
                red.execute(() -> Nube.subirPendientes(getApplicationContext()));
            }
            // Con la pantalla a la vista ya reporta ella (con porcentaje).
            final RastreoDB.Punto p = ultimo;
            if (!mudo && !pantallaVisible && p != null && ahora - ultimaEnVivo > EN_VIVO_MS) {
                ultimaEnVivo = ahora;
                red.execute(() -> Nube.posicion(s.posicion, p.lat, p.lng));
            }
            if (ahora - ultimosAvisos > AVISOS_MS) {
                ultimosAvisos = ahora;
                final boolean aLaVista = pantallaVisible;
                red.execute(() -> Nube.avisos(getApplicationContext(), s.posicion, aLaVista));
            }
            mano.postDelayed(this, REVISAR_MS);
        }
    };

    // ---------- notificaciones ----------------------------------------------

    private static NotificationManager notificaciones(Context c) {
        return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private void actualizarNota(String texto) {
        if (!texto.equals(textoNota) && sesion != null) notificaciones(this).notify(ID_NOTA, nota(sesion, texto));
    }

    private Notification nota(RastreoDB.Sesion s, String texto) {
        textoNota = texto;
        return new NotificationCompat.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_recorrido)
            .setContentTitle("Grabando tu recorrido" + (s != null && s.titulo != null ? " · " + s.titulo : ""))
            .setContentText(texto)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(abrirApp(this))
            .build();
    }

    private static PendingIntent abrirApp(Context c) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void crearCanales(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel r = new NotificationChannel(CANAL, "Recorrido en curso", NotificationManager.IMPORTANCE_DEFAULT);
        r.setSound(null, null);
        r.enableVibration(false);
        notificaciones(c).createNotificationChannel(r);
        notificaciones(c).createNotificationChannel(
            new NotificationChannel(CANAL_AVISOS, "Avisos importantes", NotificationManager.IMPORTANCE_HIGH)
        );
    }

    static void avisarInterrumpido(Context c) {
        crearCanales(c);
        Notification n = new NotificationCompat.Builder(c, CANAL_AVISOS)
            .setSmallIcon(R.drawable.ic_recorrido)
            .setContentTitle("⚠️ Tu recorrido se detuvo")
            .setContentText("Toca aquí para seguir grabando.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(abrirApp(c))
            .build();
        notificaciones(c).notify(ID_AVISO, n);
    }

    // Mensaje del coordinador. Cada uno con su número, para que no se tapen.
    static void avisarMensaje(Context c, String id, String quien, String texto) {
        if (texto.isEmpty()) return;
        crearCanales(c);
        Notification n = new NotificationCompat.Builder(c, CANAL_AVISOS)
            .setSmallIcon(R.drawable.ic_recorrido)
            .setContentTitle("📣 " + (quien.isEmpty() ? "Aviso del coordinador" : quien))
            .setContentText(texto)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(texto))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(abrirApp(c))
            .build();
        notificaciones(c).notify(id, ID_AVISO, n);
    }

    // ---------- cierre ------------------------------------------------------

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Quitaron la app de Recientes: el recorrido SIGUE. El vigía revisa en
        // unos segundos por si el fabricante mató el proceso de todos modos.
        db.evento("quitada_de_recientes", null);
        Vigia.programarPronto(this);
    }

    @Override
    public void onDestroy() {
        if (vivo == this) vivo = null;
        sesion = null;
        gps.removeUpdates(this);
        mano.removeCallbacksAndMessages(null);
        hilo.quitSafely();
        if (despierto.isHeld()) despierto.release();
        // Lo último que quedó por respaldar; si falla, se sube al reabrir.
        red.execute(() -> Nube.subirPendientes(getApplicationContext()));
        red.shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // Antes de Android 11 estos métodos son obligatorios.
    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(String provider) {
        db.evento("ubicacion_prendida", null);
    }

    @Override
    public void onProviderDisabled(String provider) {
        db.evento("ubicacion_apagada", null);
        actualizarNota("⚠️ Prende la ubicación del teléfono");
    }
}
