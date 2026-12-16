package app.lexiklar.sqlite;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPInputStream;

@CapacitorPlugin(name = "LexiklarSqlite")
public class LexiklarSqlitePlugin extends Plugin {
    private final SqliteDb db = new SqliteDb();
    /**
     * True while importDatabaseFromUrl runs, so an open() from a reloaded WebView
     * does not delete the staging file the import is still writing.
     */
    private final AtomicBoolean importInProgress = new AtomicBoolean(false);

    /**
     * Resolve a database name to its filesystem path.
     * On first use, copies the bundled DB from app assets.
     */
    private String resolvePath(String name) throws Exception {
        File dbDir = new File(getContext().getFilesDir(), "databases");
        if (!dbDir.exists()) dbDir.mkdirs();

        File dbFile = new File(dbDir, name);

        // Leftovers from a copy/download interrupted by the app being killed.
        // Skipped while an import is running: its staging file is live.
        if (!importInProgress.get()) {
            for (String suffix : new String[] { ".tmp", ".download", ".download.tmp" }) {
                File stale = new File(dbFile.getPath() + suffix);
                if (stale.exists()) stale.delete();
            }
        }

        if (!dbFile.exists()) {
            // Copy from bundled assets (public/data/). Write to a temp file and
            // rename, so a copy interrupted by the app being killed never leaves
            // a truncated DB that later launches would open.
            String assetPath = "public/data/" + name;
            try (InputStream in = getContext().getAssets().open(assetPath)) {
                writeAtomically(in, dbFile);
            }
        }

        return dbFile.getAbsolutePath();
    }

    /**
     * Stream `in` into `dest` and fsync. Deletes `dest` if streaming fails.
     */
    static void streamToFile(InputStream in, File dest) throws IOException {
        try (FileOutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            out.getFD().sync();
        } catch (IOException e) {
            dest.delete();
            throw e;
        }
    }

    /**
     * Stream `in` into `dest` via `dest.tmp` + atomic rename(2). The previous
     * `dest` stays intact until replaced in a single rename.
     */
    static void writeAtomically(InputStream in, File dest) throws IOException {
        File tmp = new File(dest.getPath() + ".tmp");
        streamToFile(in, tmp);
        deleteSideFiles(dest);
        if (!tmp.renameTo(dest)) {
            tmp.delete();
            throw new IOException("Failed to move new database into place");
        }
    }

    /** Delete rollback-journal / WAL side files next to a DB. */
    static void deleteSideFiles(File dbFile) {
        for (String suffix : new String[] { "-journal", "-wal", "-shm" }) {
            File f = new File(dbFile.getPath() + suffix);
            if (f.exists()) f.delete();
        }
    }

    /** Delete a DB file and its rollback-journal / WAL side files. */
    static void deleteDbFiles(File dbFile) {
        if (dbFile.exists()) dbFile.delete();
        deleteSideFiles(dbFile);
    }

    private static String databaseDirectory(Context context) {
        return new File(context.getFilesDir(), "databases").getAbsolutePath();
    }

    @PluginMethod
    public void open(PluginCall call) {
        String name = call.getString("path", "lexiklar.db");
        boolean readOnly = call.getBoolean("readOnly", false);

        try {
            String path = resolvePath(name);
            db.open(path, readOnly);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void query(PluginCall call) {
        String sql = call.getString("sql");
        if (sql == null) {
            call.reject("Missing 'sql' parameter");
            return;
        }

        JSArray jsParams = call.getArray("params");
        Object[] params = null;
        if (jsParams != null) {
            try {
                params = new Object[jsParams.length()];
                for (int i = 0; i < jsParams.length(); i++) {
                    Object val = jsParams.get(i);
                    params[i] = val == JSONObject.NULL ? null : val;
                }
            } catch (Exception e) {
                call.reject("Invalid params: " + e.getMessage());
                return;
            }
        }

        try {
            JSONArray rows = db.query(sql, params);
            JSObject result = new JSObject();
            result.put("rows", rows);
            call.resolve(result);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void execute(PluginCall call) {
        String sql = call.getString("sql");
        if (sql == null) {
            call.reject("Missing 'sql' parameter");
            return;
        }
        boolean transaction = call.getBoolean("transaction", true);

        try {
            int changes = db.execute(sql, transaction);
            JSObject result = new JSObject();
            result.put("changes", changes);
            call.resolve(result);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        db.close();
        call.resolve();
    }

    @PluginMethod
    public void deleteDatabase(PluginCall call) {
        String name = call.getString("path", "lexiklar.db");
        String dbDir = databaseDirectory(getContext());
        File dbFile = new File(dbDir, name);

        deleteDbFiles(dbFile);
        call.resolve();
    }

    @PluginMethod
    public void getDatabasePath(PluginCall call) {
        JSObject result = new JSObject();
        result.put("path", databaseDirectory(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void importDatabaseFromUrl(PluginCall call) {
        String urlString = call.getString("url");
        if (urlString == null) {
            call.reject("Missing 'url' parameter");
            return;
        }

        String name = call.getString("path", "lexiklar.db");
        String dbDir = databaseDirectory(getContext());
        File dbFile = new File(dbDir, name);

        importInProgress.set(true);
        new Thread(() -> {
            HttpURLConnection conn = null;
            File tmp = new File(dbFile.getPath() + ".download");
            try {
                new File(dbDir).mkdirs();

                // Download + decompress into a temp file first. The current DB
                // stays in place (and open) until the new one is complete, so a
                // failed or interrupted download leaves the app working.
                conn = (HttpURLConnection) new URL(urlString).openConnection();
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IOException("HTTP " + status);
                }
                try (InputStream raw = new BufferedInputStream(conn.getInputStream());
                     GZIPInputStream gzip = new GZIPInputStream(raw)) {
                    streamToFile(gzip, tmp);
                }

                // Swap and reopen under the DB lock (SqliteDb's methods are
                // synchronized on it): concurrent queries wait for the new DB, and a
                // connection reopened during the download (WebView reload) is not
                // left closed. On a failed rename the old file is reopened.
                synchronized (db) {
                    db.close();
                    deleteSideFiles(dbFile);
                    boolean moved = tmp.renameTo(dbFile);
                    if (dbFile.exists()) db.open(dbFile.getAbsolutePath(), false);
                    if (!moved) {
                        tmp.delete();
                        throw new IOException("Failed to move new database into place");
                    }
                }

                call.resolve();
            } catch (Exception e) {
                if (tmp.exists()) tmp.delete();
                call.reject("Import failed: " + e.getMessage());
            } finally {
                importInProgress.set(false);
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
