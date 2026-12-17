package com.geobrigada.app.rastreo;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

// Revive el recorrido si algo lo mató: el fabricante del teléfono, la falta de
// memoria, una actualización de la app o que se haya reiniciado el aparato.
public class Vigia extends BroadcastReceiver {

    static void programar(Context c) {
        alarma(c, 5 * 60000);
    }

    static void programarPronto(Context c) {
        alarma(c, 5000);
    }

    static void cancelar(Context c) {
        alarmas(c).cancel(intento(c));
    }

    private static AlarmManager alarmas(Context c) {
        return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    }

    private static void alarma(Context c, long en) {
        alarmas(c).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + en, intento(c));
    }

    private static PendingIntent intento(Context c) {
        int banderas = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(c, 1, new Intent(c, Vigia.class), banderas);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        RastreoDB db = RastreoDB.de(c);
        if (db.grabando() == null) return;
        if (RastreoServicio.vivo == null) {
            try {
                RastreoServicio.arrancar(c);
                db.evento("vigia_revive", i.getAction());
            } catch (Exception e) {
                db.evento("vigia_bloqueado", e.getClass().getSimpleName());
                RastreoServicio.avisarInterrumpido(c);
            }
        }
        programar(c);
    }
}
