import XCTest
import zlib
@testable import SqliteDb

final class SqliteDbTests: XCTestCase {
    var db: SqliteDb!
    var testDbPath: String!

    override func setUp() {
        super.setUp()
        db = SqliteDb()

        // Copy bundled test.db to a temp location (so tests don't modify the original)
        let bundle = Bundle.module
        guard let src = bundle.path(forResource: "test", ofType: "db", inDirectory: "Fixtures") else {
            XCTFail("test.db not found in test bundle")
            return
        }
        testDbPath = NSTemporaryDirectory() + "test_\(UUID().uuidString).db"
        try? FileManager.default.copyItem(atPath: src, toPath: testDbPath)
    }

    override func tearDown() {
        db.close()
        try? FileManager.default.removeItem(atPath: testDbPath)
        super.tearDown()
    }

    // MARK: - Open / Close

    func testOpenReadOnly() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT 1 as n")
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows[0]["n"] as? Int, 1)
    }

    func testOpenReadWrite() throws {
        try db.open(path: testDbPath, readOnly: false)
        let rows = try db.query(sql: "SELECT 1 as n")
        XCTAssertEqual(rows.count, 1)
    }

    func testOpenNonExistentFails() {
        XCTAssertThrowsError(
            try db.open(path: "/nonexistent/path.db", readOnly: true)
        )
    }

    func testQueryWithoutOpenFails() {
        XCTAssertThrowsError(
            try db.query(sql: "SELECT 1")
        )
    }

    // MARK: - Query

    func testQueryMeta() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT value FROM meta WHERE key = ?", params: ["version"])
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows[0]["value"] as? String, "test123")
    }

    func testQueryMultipleRows() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT id, lemma FROM words ORDER BY id")
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0]["lemma"] as? String, "Tisch")
        XCTAssertEqual(rows[1]["lemma"] as? String, "laufen")
    }

    func testQueryNoResults() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT * FROM words WHERE lemma = ?", params: ["xyz"])
        XCTAssertEqual(rows.count, 0)
    }

    func testQueryColumnTypes() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT id, lemma, data FROM words WHERE id = 1")
        XCTAssertEqual(rows.count, 1)
        // INTEGER column
        XCTAssertEqual(rows[0]["id"] as? Int, 1)
        // TEXT columns
        XCTAssertEqual(rows[0]["lemma"] as? String, "Tisch")
        XCTAssertTrue((rows[0]["data"] as? String)?.contains("noun") == true)
    }

    func testQueryNullValue() throws {
        try db.open(path: testDbPath, readOnly: false)
        _ = try db.execute(sql: "CREATE TABLE t (a TEXT, b TEXT)", transaction: false)
        _ = try db.execute(sql: "INSERT INTO t VALUES ('hello', NULL)", transaction: false)
        let rows = try db.query(sql: "SELECT a, b FROM t")
        XCTAssertEqual(rows[0]["a"] as? String, "hello")
        XCTAssertNil(rows[0]["b"] as? String)
    }

    // MARK: - Execute

    func testExecuteInsert() throws {
        try db.open(path: testDbPath, readOnly: false)
        let changes = try db.execute(
            sql: "INSERT INTO words VALUES (3, 'gehen', '{}')",
            transaction: true)
        XCTAssertEqual(changes, 1)

        let rows = try db.query(sql: "SELECT COUNT(*) as cnt FROM words")
        XCTAssertEqual(rows[0]["cnt"] as? Int, 3)
    }

    func testExecuteMultiStatement() throws {
        try db.open(path: testDbPath, readOnly: false)
        let sql = """
        INSERT INTO words VALUES (3, 'gehen', '{}');
        INSERT INTO words VALUES (4, 'sehen', '{}');
        UPDATE words SET data = '{"updated":true}' WHERE id = 1;
        """
        _ = try db.execute(sql: sql, transaction: true)

        let rows = try db.query(sql: "SELECT COUNT(*) as cnt FROM words")
        XCTAssertEqual(rows[0]["cnt"] as? Int, 4)

        let updated = try db.query(sql: "SELECT data FROM words WHERE id = 1")
        XCTAssertTrue((updated[0]["data"] as? String)?.contains("updated") == true)
    }

    func testExecuteRollbackOnError() throws {
        try db.open(path: testDbPath, readOnly: false)

        // This should fail (duplicate primary key) and roll back
        let sql = """
        INSERT INTO words VALUES (3, 'gehen', '{}');
        INSERT INTO words VALUES (1, 'duplicate', '{}');
        """
        XCTAssertThrowsError(try db.execute(sql: sql, transaction: true))

        // Verify rollback — count should still be 2
        let rows = try db.query(sql: "SELECT COUNT(*) as cnt FROM words")
        XCTAssertEqual(rows[0]["cnt"] as? Int, 2)
    }

    // MARK: - Close and reopen

    func testCloseAndReopen() throws {
        try db.open(path: testDbPath, readOnly: true)
        let rows1 = try db.query(sql: "SELECT COUNT(*) as cnt FROM words")
        XCTAssertEqual(rows1[0]["cnt"] as? Int, 2)

        db.close()

        try db.open(path: testDbPath, readOnly: true)
        let rows2 = try db.query(sql: "SELECT COUNT(*) as cnt FROM words")
        XCTAssertEqual(rows2[0]["cnt"] as? Int, 2)
    }

    func testReopenWithoutCloseKeepsWorking() throws {
        try db.open(path: testDbPath, readOnly: true)
        try db.open(path: testDbPath, readOnly: false)
        _ = try db.execute(sql: "CREATE TABLE t (x TEXT)")
        XCTAssertEqual(try db.query(sql: "SELECT count(*) AS n FROM t")[0]["n"] as? Int, 0)
    }

    // MARK: - swapFile

    func testSwapFileReopensOnNewFile() throws {
        // Staging copy with a marker table, swapped over the open DB
        let staging = testDbPath + ".staging"
        try FileManager.default.copyItem(atPath: testDbPath, toPath: staging)
        let other = SqliteDb()
        try other.open(path: staging, readOnly: false)
        _ = try other.execute(sql: "CREATE TABLE swapped (x TEXT)")
        other.close()

        try db.open(path: testDbPath, readOnly: false)
        // (The closure runs under the DB lock, so it must not call back into `db`.)
        try db.swapFile(reopening: testDbPath) {
            XCTAssertEqual(rename(staging, testDbPath), 0)
        }

        XCTAssertTrue(db.isOpen)
        let rows = try db.query(sql: "SELECT count(*) AS n FROM sqlite_master WHERE name = 'swapped'")
        XCTAssertEqual(rows[0]["n"] as? Int, 1)
    }

    func testSwapFileReopensOldFileWhenSwapThrows() throws {
        try db.open(path: testDbPath, readOnly: false)
        XCTAssertThrowsError(try db.swapFile(reopening: testDbPath) {
            throw SqliteError.execFailed(message: "rename failed", code: 1)
        })
        XCTAssertTrue(db.isOpen)
        XCTAssertEqual(try db.query(sql: "SELECT 1 AS n")[0]["n"] as? Int, 1)
    }

    // MARK: - Parameter binding

    func testBindNSNullAsSqlNull() throws {
        // JS null arrives from the Capacitor bridge as NSNull
        try db.open(path: testDbPath, readOnly: true)
        let rows = try db.query(sql: "SELECT ? IS NULL AS was_null", params: [NSNull()])
        XCTAssertEqual(rows[0]["was_null"] as? Int, 1)
    }

    // MARK: - Gzip

    func testDecompressGzipRoundTrip() throws {
        let original = try Data(contentsOf: URL(fileURLWithPath: testDbPath))
        let gz = try gzipViaZlib(original)
        let out = NSTemporaryDirectory() + "out_\(UUID().uuidString).db"
        defer { try? FileManager.default.removeItem(atPath: out); try? FileManager.default.removeItem(atPath: gz) }
        try SqliteDb.decompressGzipFile(from: gz, to: out)
        XCTAssertEqual(try Data(contentsOf: URL(fileURLWithPath: out)), original)
    }

    func testDecompressTruncatedGzipFails() throws {
        let original = try Data(contentsOf: URL(fileURLWithPath: testDbPath))
        let gz = try gzipViaZlib(original)
        let full = try Data(contentsOf: URL(fileURLWithPath: gz))
        try full.prefix(full.count / 2).write(to: URL(fileURLWithPath: gz))
        let out = NSTemporaryDirectory() + "out_\(UUID().uuidString).db"
        defer { try? FileManager.default.removeItem(atPath: out); try? FileManager.default.removeItem(atPath: gz) }
        XCTAssertThrowsError(try SqliteDb.decompressGzipFile(from: gz, to: out))
    }

    func testDecompressNonGzipFails() throws {
        let path = NSTemporaryDirectory() + "html_\(UUID().uuidString)"
        try Data("<html>404 Not Found</html>".utf8).write(to: URL(fileURLWithPath: path))
        let out = path + ".db"
        defer { try? FileManager.default.removeItem(atPath: out); try? FileManager.default.removeItem(atPath: path) }
        XCTAssertThrowsError(try SqliteDb.decompressGzipFile(from: path, to: out))
    }

    /// gzip-compress with zlib (Process is unavailable on iOS).
    private func gzipViaZlib(_ data: Data) throws -> String {
        var stream = z_stream()
        // 15 + 16 = gzip wrapper
        XCTAssertEqual(deflateInit2_(&stream, Z_DEFAULT_COMPRESSION, Z_DEFLATED, 15 + 16, 8,
                                     Z_DEFAULT_STRATEGY, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)), Z_OK)
        defer { deflateEnd(&stream) }
        var out = Data()
        let chunk = 65536
        var buf = [UInt8](repeating: 0, count: chunk)
        var input = [UInt8](data)
        let inCount = input.count
        input.withUnsafeMutableBufferPointer { inPtr in
            stream.next_in = inPtr.baseAddress
            stream.avail_in = uInt(inCount)
            var status: Int32 = Z_OK
            repeat {
                buf.withUnsafeMutableBufferPointer { outPtr in
                    stream.next_out = outPtr.baseAddress
                    stream.avail_out = uInt(chunk)
                    status = deflate(&stream, Z_FINISH)
                    out.append(outPtr.baseAddress!, count: chunk - Int(stream.avail_out))
                }
            } while status == Z_OK
        }
        let path = NSTemporaryDirectory() + "gz_\(UUID().uuidString).gz"
        try out.write(to: URL(fileURLWithPath: path))
        return path
    }
}
