import Foundation
import Capacitor
import SqliteDb

@objc(LexiklarSqlitePlugin)
public class LexiklarSqlitePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LexiklarSqlitePlugin"
    public let jsName = "LexiklarSqlite"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "query", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "execute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteDatabase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDatabasePath", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importDatabaseFromUrl", returnType: CAPPluginReturnPromise)
    ]

    private let db = SqliteDb()
    private let pathLock = NSLock()
    private var _currentPath: String?
    private var currentPath: String? {
        get { pathLock.lock(); defer { pathLock.unlock() }; return _currentPath }
        set { pathLock.lock(); defer { pathLock.unlock() }; _currentPath = newValue }
    }
    /// True while importDatabaseFromUrl runs, so an open() from a reloaded WebView
    /// does not delete the staging file the import is still writing.
    private var _importInProgress = false
    private var importInProgress: Bool {
        get { pathLock.lock(); defer { pathLock.unlock() }; return _importInProgress }
        set { pathLock.lock(); defer { pathLock.unlock() }; _importInProgress = newValue }
    }

    /// Resolve a database path, preferring the writable copy if it exists,
    /// otherwise returning the bundled path directly (read-only, no copy).
    private func resolvePath(_ name: String) throws -> String {
        let dbDir = Self.databaseDirectory()
        let dbPath = (dbDir as NSString).appendingPathComponent(name)

        // If a writable copy exists (from OTA patch or full replacement), use it
        if FileManager.default.fileExists(atPath: dbPath) {
            return dbPath
        }

        // Otherwise use the bundled DB directly (opened read-only)
        let baseName = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        guard let bundlePath = Bundle.main.path(
            forResource: "public/data/\(baseName)",
            ofType: ext
        ) else {
            throw SqliteError.openFailed(
                message: "Bundled database '\(name)' not found in app assets",
                code: 0)
        }
        return bundlePath
    }

    /// Path to the bundled DB inside the app bundle, or nil if not found.
    private func bundlePath(for name: String) -> String? {
        let baseName = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        return Bundle.main.path(
            forResource: "public/data/\(baseName)",
            ofType: ext
        )
    }

    /// Whether the given path is inside the app bundle (read-only).
    private func isBundlePath(_ path: String) -> Bool {
        guard let bundleRoot = Bundle.main.bundlePath as String? else { return false }
        return path.hasPrefix(bundleRoot)
    }

    /// Copy the bundled DB to the writable directory and reopen as read-write.
    private func copyToWritable(_ name: String) throws -> String {
        guard let src = bundlePath(for: name) else {
            throw SqliteError.openFailed(
                message: "Bundled database '\(name)' not found",
                code: 0)
        }

        let dbDir = Self.databaseDirectory()
        let dbPath = (dbDir as NSString).appendingPathComponent(name)

        try FileManager.default.createDirectory(
            atPath: dbDir, withIntermediateDirectories: true)
        let stagingPath = dbPath + ".tmp"
        try? FileManager.default.removeItem(atPath: stagingPath)
        do {
            try FileManager.default.copyItem(atPath: src, toPath: stagingPath)
            try db.swapFile(reopening: dbPath) {
                try Self.replaceDbAtomically(from: stagingPath, to: dbPath)
            }
        } catch {
            try? FileManager.default.removeItem(atPath: stagingPath)
            // Keep the app working: fall back to the read-only bundled DB.
            if (try? db.open(path: src, readOnly: true)) != nil {
                currentPath = src
            }
            throw error
        }

        currentPath = dbPath
        return dbPath
    }

    /// The directory where databases are stored on this platform.
    static func databaseDirectory() -> String {
        let paths = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)
        return (paths[0].appendingPathComponent("databases").path)
    }

    // MARK: - Plugin Methods

    @objc func open(_ call: CAPPluginCall) {
        let name = call.getString("path") ?? "lexiklar.db"
        var readOnly = call.getBool("readOnly") ?? false

        // Leftovers from a copy/download interrupted by the app being killed. Skipped
        // while an import is running: its staging file is live, not a leftover.
        if !importInProgress {
            let base = (Self.databaseDirectory() as NSString).appendingPathComponent(name)
            for suffix in [".tmp", ".download"] {
                try? FileManager.default.removeItem(atPath: base + suffix)
            }
        }

        do {
            let path = try resolvePath(name)
            if isBundlePath(path) { readOnly = true }
            try db.open(path: path, readOnly: readOnly)
            currentPath = path
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func query(_ call: CAPPluginCall) {
        guard let sql = call.getString("sql") else {
            call.reject("Missing 'sql' parameter")
            return
        }
        let params = call.getArray("params") ?? []

        do {
            let rows = try db.query(sql: sql, params: params)
            // Convert rows to JSObject-compatible format
            let jsRows = rows.map { row -> [String: Any] in
                var jsRow: [String: Any] = [:]
                for (key, value) in row {
                    jsRow[key] = value ?? NSNull()
                }
                return jsRow
            }
            call.resolve(["rows": jsRows])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func execute(_ call: CAPPluginCall) {
        guard let sql = call.getString("sql") else {
            call.reject("Missing 'sql' parameter")
            return
        }
        let transaction = call.getBool("transaction") ?? true

        do {
            // Copy-on-write: if DB is read-only from bundle, copy to writable storage first
            if let path = currentPath, isBundlePath(path) {
                let name = call.getString("path") ?? "lexiklar.db"
                _ = try copyToWritable(name)
            }

            let changes = try db.execute(sql: sql, transaction: transaction)
            call.resolve(["changes": changes])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        db.close()
        call.resolve()
    }

    @objc func deleteDatabase(_ call: CAPPluginCall) {
        let name = call.getString("path") ?? "lexiklar.db"
        let dbDir = Self.databaseDirectory()
        let dbPath = (dbDir as NSString).appendingPathComponent(name)

        do {
            if FileManager.default.fileExists(atPath: dbPath) {
                try FileManager.default.removeItem(atPath: dbPath)
            }
            Self.removeSideFiles(at: dbPath)
            call.resolve()
        } catch {
            call.reject("Failed to delete database: \(error.localizedDescription)")
        }
    }

    /// Remove rollback-journal / WAL side files next to a DB. A stale journal
    /// left next to a replaced DB would be "recovered" into it.
    static func removeSideFiles(at dbPath: String) {
        for suffix in ["-journal", "-wal", "-shm"] {
            try? FileManager.default.removeItem(atPath: dbPath + suffix)
        }
    }

    /// Atomically replace `dbPath` with `stagingPath` via POSIX rename(2),
    /// leaving no window where neither the old nor new DB exists.
    static func replaceDbAtomically(from stagingPath: String, to dbPath: String) throws {
        removeSideFiles(at: dbPath)
        guard Darwin.rename(stagingPath, dbPath) == 0 else {
            let code = errno
            let msg = String(cString: strerror(code))
            throw SqliteError.execFailed(message: "Failed to replace database: \(msg)", code: code)
        }
    }

    /// After a failed swap, reopen whichever DB is now current (the Library copy, or
    /// the bundled one read-only) so the app keeps a working connection.
    private func reopenIfClosed(_ name: String) {
        guard !db.isOpen, let path = try? resolvePath(name) else { return }
        if (try? db.open(path: path, readOnly: isBundlePath(path))) != nil {
            currentPath = path
        }
    }

    @objc func getDatabasePath(_ call: CAPPluginCall) {
        call.resolve(["path": Self.databaseDirectory()])
    }

    @objc func importDatabaseFromUrl(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"),
              let url = URL(string: urlString) else {
            call.reject("Missing or invalid 'url' parameter")
            return
        }

        let name = call.getString("path") ?? "lexiklar.db"
        let dbDir = Self.databaseDirectory()
        let dbPath = (dbDir as NSString).appendingPathComponent(name)

        importInProgress = true
        let task = URLSession.shared.downloadTask(with: url) { [weak self] tempUrl, response, error in
            guard let self = self else { return }
            defer { self.importInProgress = false }

            if let error = error {
                call.reject("Download failed: \(error.localizedDescription)")
                return
            }
            if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                call.reject("Download failed: HTTP \(http.statusCode)")
                return
            }
            guard let tempUrl = tempUrl else {
                call.reject("Download returned no data")
                return
            }

            // Decompress into a temp file next to the DB, then swap it in. The
            // current DB stays in place (and open) until the new one is complete,
            // so a failed or truncated download leaves the app working.
            let stagingPath = dbPath + ".download"
            do {
                try FileManager.default.createDirectory(
                    atPath: dbDir, withIntermediateDirectories: true)
                try? FileManager.default.removeItem(atPath: stagingPath)
                try SqliteDb.decompressGzipFile(from: tempUrl.path, to: stagingPath)

                // Swap and reopen under the DB lock, so the connection is open on the
                // new file afterwards even if a reloaded page reopened it meanwhile.
                try self.db.swapFile(reopening: dbPath) {
                    try Self.replaceDbAtomically(from: stagingPath, to: dbPath)
                }
                self.currentPath = dbPath
                call.resolve()
            } catch {
                try? FileManager.default.removeItem(atPath: stagingPath)
                self.reopenIfClosed(name)
                call.reject("Import failed: \(error.localizedDescription)")
            }
        }
        task.resume()
    }
}
