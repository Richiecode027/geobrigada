package com.geobrigada.app.rastreo;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import java.util.ArrayList;
import java.util.List;

// La libreta del recorrido: cada punto del GPS se escribe AQUÍ, en el
// teléfono, antes que en ningún otro lado. No depende de que haya internet,
// de que la pantalla esté prendida ni de que la app esté abierta. La pantalla
// solo lee de aquí; nunca es ella la que guarda.
final class RastreoDB extends SQLiteOpenHelper {

    static final class Sesion {
        long id;
        String ruta;
        String titulo;
        String posicion;
        double metros;
        long creada;
    }

    static final class Punto {
        long id;
        double lat;
        double lng;
        double prec;
        long t;
    }

    // Un punto por respaldar, con los datos de su recorrido.
    static final class Pendiente {
        Punto p;
        String ruta;
        long creada;
    }

    private static final String[] COLS_SESION = { "id", "ruta", "titulo", "posicion", "metros", "creada" };
    private static final String[] COLS_PUNTO = { "id", "lat", "lng", "prec", "t" };

    private static RastreoDB unica;

    static synchronized RastreoDB de(Context c) {
        if (unica == null) unica = new RastreoDB(c.getApplicationContext());
        return unica;
    }

    private RastreoDB(Context c) {
        super(c, "rastreo.db", null, 1);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        // grabando: el GPS está corriendo para esta ruta (solo una a la vez).
        // cerrada: el brigadista ya mandó su reporte; la siguiente vez que
        // abra la misma ruta empieza de cero.
        db.execSQL(
            "CREATE TABLE sesiones (id INTEGER PRIMARY KEY AUTOINCREMENT, ruta TEXT NOT NULL, titulo TEXT, " +
            "posicion TEXT, grabando INTEGER NOT NULL DEFAULT 0, cerrada INTEGER NOT NULL DEFAULT 0, " +
            "creada INTEGER NOT NULL, metros REAL NOT NULL DEFAULT 0)"
        );
        // nube: 0 = no es parte del trazo (no se sube), 1 = pendiente, 2 = ya subió.
        db.execSQL(
            "CREATE TABLE puntos (id INTEGER PRIMARY KEY AUTOINCREMENT, sesion INTEGER NOT NULL, lat REAL NOT NULL, " +
            "lng REAL NOT NULL, prec REAL NOT NULL, t INTEGER NOT NULL, nube INTEGER NOT NULL DEFAULT 0)"
        );
        db.execSQL("CREATE INDEX puntos_sesion ON puntos (sesion, id)");
        db.execSQL("CREATE INDEX puntos_nube ON puntos (nube, id)");
        // Bitácora para saber QUÉ pasó si algún día vuelve a faltar un tramo.
        db.execSQL("CREATE TABLE eventos (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, tipo TEXT NOT NULL, detalle TEXT)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int vieja, int nueva) {}

    // ---------- recorridos --------------------------------------------------

    synchronized Sesion abierta(String ruta) {
        return sesion("ruta = ? AND cerrada = 0", new String[] { ruta });
    }

    synchronized Sesion grabando() {
        return sesion("grabando = 1 AND cerrada = 0", null);
    }

    private Sesion sesion(String donde, String[] args) {
        try (Cursor c = getReadableDatabase().query("sesiones", COLS_SESION, donde, args, null, null, "id DESC", "1")) {
            if (!c.moveToFirst()) return null;
            Sesion s = new Sesion();
            s.id = c.getLong(0);
            s.ruta = c.getString(1);
            s.titulo = c.getString(2);
            s.posicion = c.getString(3);
            s.metros = c.getDouble(4);
            s.creada = c.getLong(5);
            return s;
        }
    }

    // Empieza a grabar una ruta, o CONTINÚA la que ya estaba a medias.
    synchronized void grabar(String ruta, String titulo, String posicion) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.execSQL("UPDATE sesiones SET grabando = 0 WHERE grabando = 1");
            Sesion s = abierta(ruta);
            ContentValues v = new ContentValues();
            v.put("titulo", titulo);
            v.put("posicion", posicion);
            v.put("grabando", 1);
            if (s == null) {
                v.put("ruta", ruta);
                v.put("creada", System.currentTimeMillis());
                db.insertOrThrow("sesiones", null, v);
            } else {
                db.update("sesiones", v, "id = ?", new String[] { String.valueOf(s.id) });
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    synchronized void pausar() {
        getWritableDatabase().execSQL("UPDATE sesiones SET grabando = 0 WHERE grabando = 1");
    }

    synchronized void cerrar(String ruta) {
        getWritableDatabase().execSQL("UPDATE sesiones SET grabando = 0, cerrada = 1 WHERE ruta = ? AND cerrada = 0", new Object[] { ruta });
    }

    // ---------- puntos ------------------------------------------------------

    synchronized long agregar(long sesion, Punto p, boolean trazo, double metros) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues v = new ContentValues();
            v.put("sesion", sesion);
            v.put("lat", p.lat);
            v.put("lng", p.lng);
            v.put("prec", p.prec);
            v.put("t", p.t);
            v.put("nube", trazo ? 1 : 0);
            long id = db.insertOrThrow("puntos", null, v);
            db.execSQL("UPDATE sesiones SET metros = ? WHERE id = ?", new Object[] { metros, sesion });
            db.setTransactionSuccessful();
            return id;
        } finally {
            db.endTransaction();
        }
    }

    synchronized List<Punto> puntos(long sesion, long desdeId, int limite) {
        return leer("sesion = ? AND id > ?", new String[] { String.valueOf(sesion), String.valueOf(desdeId) }, "id ASC", limite);
    }

    synchronized Punto ultimo(long sesion) {
        List<Punto> l = leer("sesion = ?", new String[] { String.valueOf(sesion) }, "id DESC", 1);
        return l.isEmpty() ? null : l.get(0);
    }

    // El último que sí era parte del trazo (no un punto de "sigo vivo").
    synchronized Punto ultimoDelTrazo(long sesion) {
        List<Punto> l = leer("sesion = ? AND nube > 0", new String[] { String.valueOf(sesion) }, "id DESC", 1);
        return l.isEmpty() ? null : l.get(0);
    }

    private List<Punto> leer(String donde, String[] args, String orden, int limite) {
        List<Punto> out = new ArrayList<>();
        try (Cursor c = getReadableDatabase().query("puntos", COLS_PUNTO, donde, args, null, null, orden, String.valueOf(limite))) {
            while (c.moveToNext()) out.add(punto(c));
        }
        return out;
    }

    private static Punto punto(Cursor c) {
        Punto p = new Punto();
        p.id = c.getLong(0);
        p.lat = c.getDouble(1);
        p.lng = c.getDouble(2);
        p.prec = c.getDouble(3);
        p.t = c.getLong(4);
        return p;
    }

    // ---------- respaldo en la nube -----------------------------------------

    synchronized List<Pendiente> pendientes(int limite) {
        List<Pendiente> out = new ArrayList<>();
        String sql =
            "SELECT p.id, p.lat, p.lng, p.prec, p.t, s.ruta, s.creada FROM puntos p JOIN sesiones s ON s.id = p.sesion " +
            "WHERE p.nube = 1 ORDER BY p.id LIMIT " +
            limite;
        try (Cursor c = getReadableDatabase().rawQuery(sql, null)) {
            while (c.moveToNext()) {
                Pendiente x = new Pendiente();
                x.p = punto(c);
                x.ruta = c.getString(5);
                x.creada = c.getLong(6);
                out.add(x);
            }
        }
        return out;
    }

    synchronized void marcarSubidos(long desde, long hasta) {
        getWritableDatabase().execSQL("UPDATE puntos SET nube = 2 WHERE nube = 1 AND id BETWEEN ? AND ?", new Object[] { desde, hasta });
    }

    synchronized int sinSubir() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM puntos WHERE nube = 1", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    // ---------- bitácora y limpieza -----------------------------------------

    synchronized void evento(String tipo, String detalle) {
        ContentValues v = new ContentValues();
        v.put("t", System.currentTimeMillis());
        v.put("tipo", tipo);
        v.put("detalle", detalle);
        getWritableDatabase().insert("eventos", null, v);
    }

    synchronized List<String[]> eventos(int limite) {
        List<String[]> out = new ArrayList<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT t, tipo, detalle FROM eventos ORDER BY id DESC LIMIT " + limite, null)) {
            while (c.moveToNext()) out.add(new String[] { c.getString(0), c.getString(1), c.getString(2) });
        }
        return out;
    }

    // Borra del teléfono lo de hace más de 60 días que ya se cerró Y ya está
    // respaldado. Nada que siga pendiente se borra, por viejo que sea.
    synchronized void limpiar() {
        SQLiteDatabase db = getWritableDatabase();
        Object[] corte = { System.currentTimeMillis() - 60L * 86400000L };
        db.execSQL(
            "DELETE FROM puntos WHERE sesion IN (SELECT id FROM sesiones s WHERE cerrada = 1 AND creada < ? " +
            "AND NOT EXISTS (SELECT 1 FROM puntos p WHERE p.sesion = s.id AND p.nube = 1))",
            corte
        );
        db.execSQL("DELETE FROM eventos WHERE t < ?", corte);
    }
}
