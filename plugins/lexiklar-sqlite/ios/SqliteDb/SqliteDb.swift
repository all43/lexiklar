import Foundation
import SQLite3
import zlib

/// Minimal SQLite wrapper using the system sqlite3 C library (built into iOS).
public class SqliteDb {
    private var db: OpaquePointer?
    private let lock = NSLock()

    public init() {}

    /// Whether a connection is currently open.
    public var isOpen: Bool {
        lock.lock()
        defer { lock.unlock() }
        return db != nil
    }

    /// Open a database at the given file path.
    public func open(path: String, readOnly: Bool = false) throws {
        lock.lock()
        defer { lock.unlock() }
        try openLocked(path: path, readOnly: readOnly)
    }

    /// Close the connection, run `swap` (e.g. rename a new DB file over `path`), then
    /// reopen `path` — all under the lock. Concurrent queries wait for the new DB instead
    /// of failing with "not open", and a connection reopened in the meantime (WebView
    /// reload) is not left closed. If `swap` throws, `path` is reopened (best effort)
    /// before the error is rethrown.
    public func swapFile(reopening path: String, readOnly: Bool = false, _ swap: () throws -> Void) throws {
        lock.lock()
        defer { lock.unlock() }

        closeLocked()
        do {
            try swap()
        } catch {
            try? openLocked(path: path, readOnly: readOnly)
            throw error
        }
        try openLocked(path: path, readOnly: readOnly)
    }

    private func openLocked(path: String, readOnly: Bool) throws {
        // Re-opening (e.g. after a WebView reload) must not leak the old handle
        closeLocked()

        let flags = readOnly
            ? SQLITE_OPEN_READONLY
            : SQLITE_OPEN_READWRITE
        let rc = sqlite3_open_v2(path, &db, flags, nil)
        if rc != SQLITE_OK {
            let msg = db.flatMap { String(cString: sqlite3_errmsg($0)) } ?? "Unknown error"
            sqlite3_close(db)
            db = nil
            throw SqliteError.openFailed(message: msg, code: rc)
        }
    }

    /// Execute a SELECT query with bind parameters, returning rows as dictionaries.
    public func query(sql: String, params: [Any?] = []) throws -> [[String: Any?]] {
        lock.lock()
        defer { lock.unlock() }

        guard let db = db else { throw SqliteError.notOpen }

        var stmt: OpaquePointer?
        let rc = sqlite3_prepare_v2(db, sql, -1, &stmt, nil)
        if rc != SQLITE_OK {
            let msg = String(cString: sqlite3_errmsg(db))
            throw SqliteError.prepareFailed(message: msg, code: rc)
        }
        defer { sqlite3_finalize(stmt) }

        // Bind parameters
        for (i, param) in params.enumerated() {
            let idx = Int32(i + 1)
            try bindValue(stmt: stmt!, index: idx, value: param)
        }

        // Collect results
        var rows: [[String: Any?]] = []
        let colCount = sqlite3_column_count(stmt)

        while sqlite3_step(stmt) == SQLITE_ROW {
            var row: [String: Any?] = [:]
            for col in 0..<colCount {
                let name = String(cString: sqlite3_column_name(stmt, col))
                row[name] = columnValue(stmt: stmt!, col: col)
            }
            rows.append(row)
        }
        return rows
    }

    /// Execute one or more SQL statements (non-query). Returns total changes.
    public func execute(sql: String, transaction: Bool = true) throws -> Int {
        lock.lock()
        defer { lock.unlock() }

        guard let db = db else { throw SqliteError.notOpen }

        var errmsg: UnsafeMutablePointer<CChar>?

        if transaction {
            let beginRc = sqlite3_exec(db, "BEGIN TRANSACTION", nil, nil, nil)
            if beginRc != SQLITE_OK {
                throw SqliteError.execFailed(message: String(cString: sqlite3_errmsg(db)), code: beginRc)
            }
        }

        let rc = sqlite3_exec(db, sql, nil, nil, &errmsg)
        if rc != SQLITE_OK {
            let msg = errmsg.map { String(cString: $0) } ?? "Unknown error"
            sqlite3_free(errmsg)
            if transaction {
                sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            }
            throw SqliteError.execFailed(message: msg, code: rc)
        }
        sqlite3_free(errmsg)

        let changes = Int(sqlite3_changes(db))
        if transaction {
            let commitRc = sqlite3_exec(db, "COMMIT", nil, nil, nil)
            if commitRc != SQLITE_OK {
                let msg = String(cString: sqlite3_errmsg(db))
                sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
                throw SqliteError.execFailed(message: msg, code: commitRc)
            }
        }

        return changes
    }

    /// Close the database connection.
    public func close() {
        lock.lock()
        defer { lock.unlock() }
        closeLocked()
    }

    private func closeLocked() {
        if let db = db {
            sqlite3_close(db)
        }
        db = nil
    }

    deinit {
        close()
    }

    // MARK: - Private helpers

    private func bindValue(stmt: OpaquePointer, index: Int32, value: Any?) throws {
        let rc: Int32
        switch value {
        case nil, is NSNull:
            // JS null arrives from the Capacitor bridge as NSNull, not nil
            rc = sqlite3_bind_null(stmt, index)
        case let v as String:
            rc = sqlite3_bind_text(stmt, index, (v as NSString).utf8String, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        case let v as Int:
            rc = sqlite3_bind_int64(stmt, index, Int64(v))
        case let v as Int64:
            rc = sqlite3_bind_int64(stmt, index, v)
        case let v as Double:
            rc = sqlite3_bind_double(stmt, index, v)
        case let v as NSNumber:
            rc = sqlite3_bind_double(stmt, index, v.doubleValue)
        default:
            // Treat as text
            rc = sqlite3_bind_text(stmt, index, "\(value!)", -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }
        if rc != SQLITE_OK {
            throw SqliteError.bindFailed(index: Int(index), code: rc)
        }
    }

    private func columnValue(stmt: OpaquePointer, col: Int32) -> Any? {
        switch sqlite3_column_type(stmt, col) {
        case SQLITE_NULL:
            return nil
        case SQLITE_INTEGER:
            return Int(sqlite3_column_int64(stmt, col))
        case SQLITE_FLOAT:
            return sqlite3_column_double(stmt, col)
        case SQLITE_TEXT:
            return String(cString: sqlite3_column_text(stmt, col))
        case SQLITE_BLOB:
            if let ptr = sqlite3_column_blob(stmt, col) {
                let size = Int(sqlite3_column_bytes(stmt, col))
                return Data(bytes: ptr, count: size)
            }
            return nil
        default:
            return nil
        }
    }

    // MARK: - Gzip

    /// Streaming gzip decompression from file to file using zlib.
    /// Memory usage stays under ~128 KB regardless of file size.
    /// Throws if the input is not gzip, is corrupt, or is truncated (no end-of-stream
    /// marker), so a partial download is never accepted as a complete database.
    public static func decompressGzipFile(from sourcePath: String, to destPath: String) throws {
        guard let sourceFile = fopen(sourcePath, "rb") else {
            throw SqliteError.execFailed(message: "Cannot open source file", code: -1)
        }
        defer { fclose(sourceFile) }

        guard let destFile = fopen(destPath, "wb") else {
            throw SqliteError.execFailed(message: "Cannot create dest file", code: -1)
        }
        defer { fclose(destFile) }

        var stream = z_stream()
        // 15 + 32 = auto-detect gzip/zlib header
        guard inflateInit2_(&stream, 15 + 32, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
            throw SqliteError.execFailed(message: "zlib init failed", code: -1)
        }
        defer { inflateEnd(&stream) }

        let chunkSize = 65536
        let inputBuf = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkSize)
        let outputBuf = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkSize)
        defer { inputBuf.deallocate(); outputBuf.deallocate() }

        var finished = false
        outer: while true {
            let bytesRead = fread(inputBuf, 1, chunkSize, sourceFile)
            if bytesRead == 0 { break }

            stream.next_in = inputBuf
            stream.avail_in = uInt(bytesRead)

            repeat {
                stream.next_out = outputBuf
                stream.avail_out = uInt(chunkSize)

                let status = inflate(&stream, Z_NO_FLUSH)
                guard status == Z_OK || status == Z_STREAM_END else {
                    throw SqliteError.execFailed(message: "zlib inflate failed (rc=\(status))", code: Int32(status))
                }

                let produced = chunkSize - Int(stream.avail_out)
                if produced > 0, fwrite(outputBuf, 1, produced, destFile) != produced {
                    throw SqliteError.execFailed(message: "Write failed (disk full?)", code: -1)
                }

                if status == Z_STREAM_END { finished = true; break outer }
            } while stream.avail_out == 0
        }
        guard finished else {
            throw SqliteError.execFailed(message: "Gzip stream is truncated", code: -1)
        }
        guard fflush(destFile) == 0 else {
            throw SqliteError.execFailed(message: "Write failed (disk full?)", code: -1)
        }
    }
}

public enum SqliteError: Error, LocalizedError {
    case notOpen
    case openFailed(message: String, code: Int32)
    case prepareFailed(message: String, code: Int32)
    case execFailed(message: String, code: Int32)
    case bindFailed(index: Int, code: Int32)

    public var errorDescription: String? {
        switch self {
        case .notOpen:
            return "Database is not open"
        case .openFailed(let msg, let code):
            return "Failed to open database (rc=\(code)): \(msg)"
        case .prepareFailed(let msg, let code):
            return "Failed to prepare statement (rc=\(code)): \(msg)"
        case .execFailed(let msg, let code):
            return "Failed to execute SQL (rc=\(code)): \(msg)"
        case .bindFailed(let idx, let code):
            return "Failed to bind parameter at index \(idx) (rc=\(code))"
        }
    }
}
