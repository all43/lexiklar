package app.lexiklar.sqlite;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Minimal SQLite wrapper using Android's built-in SQLite.
 */
public class SqliteDb {
    private SQLiteDatabase db;

    public synchronized void open(String path, boolean readOnly) {
        int flags = readOnly
                ? SQLiteDatabase.OPEN_READONLY
                : SQLiteDatabase.OPEN_READWRITE;
        db = SQLiteDatabase.openDatabase(path, null, flags);
    }

    public synchronized JSONArray query(String sql, String[] params) throws Exception {
        if (db == null) throw new IllegalStateException("Database is not open");

        JSONArray rows = new JSONArray();
        try (Cursor cursor = db.rawQuery(sql, params)) {
            String[] columns = cursor.getColumnNames();
            while (cursor.moveToNext()) {
                JSONObject row = new JSONObject();
                for (int i = 0; i < columns.length; i++) {
                    switch (cursor.getType(i)) {
                        case Cursor.FIELD_TYPE_NULL:
                            row.put(columns[i], JSONObject.NULL);
                            break;
                        case Cursor.FIELD_TYPE_INTEGER:
                            row.put(columns[i], cursor.getLong(i));
                            break;
                        case Cursor.FIELD_TYPE_FLOAT:
                            row.put(columns[i], cursor.getDouble(i));
                            break;
                        case Cursor.FIELD_TYPE_STRING:
                            row.put(columns[i], cursor.getString(i));
                            break;
                        case Cursor.FIELD_TYPE_BLOB:
                            // Return blob as null for simplicity — not used in our schema
                            row.put(columns[i], JSONObject.NULL);
                            break;
                    }
                }
                rows.put(row);
            }
        }
        return rows;
    }

    public synchronized int execute(String sql, boolean transaction) throws Exception {
        if (db == null) throw new IllegalStateException("Database is not open");

        if (transaction) {
            db.beginTransaction();
        }
        try {
            int totalChanges = 0;
            for (String stmt : splitStatements(sql)) {
                db.execSQL(stmt);
            }
            totalChanges = getChanges();
            if (transaction) {
                db.setTransactionSuccessful();
            }
            return totalChanges;
        } finally {
            if (transaction) {
                db.endTransaction();
            }
        }
    }

    /**
     * Split a multi-statement SQL string into individual statements, respecting
     * single-quoted string literals so semicolons inside JSON data values are
     * not treated as statement terminators.
     */
    private static List<String> splitStatements(String sql) {
        List<String> statements = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean inString = false;
        int len = sql.length();
        for (int i = 0; i < len; i++) {
            char c = sql.charAt(i);
            if (inString) {
                current.append(c);
                if (c == '\'') {
                    if (i + 1 < len && sql.charAt(i + 1) == '\'') {
                        // Escaped quote '' — consume both characters
                        current.append('\'');
                        i++;
                    } else {
                        inString = false;
                    }
                }
            } else {
                if (c == '\'') {
                    inString = true;
                    current.append(c);
                } else if (c == ';') {
                    String stmt = current.toString().trim();
                    if (!stmt.isEmpty()) statements.add(stmt);
                    current = new StringBuilder();
                } else {
                    current.append(c);
                }
            }
        }
        String last = current.toString().trim();
        if (!last.isEmpty()) statements.add(last);
        return statements;
    }

    public synchronized void close() {
        if (db != null) {
            db.close();
            db = null;
        }
    }

    private int getChanges() {
        try (Cursor c = db.rawQuery("SELECT changes()", null)) {
            if (c.moveToFirst()) return c.getInt(0);
            return 0;
        }
    }
}
