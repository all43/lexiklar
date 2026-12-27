/**
 * Tests for client-side SQLite queries in src/utils/db.ts.
 *
 * Covers:
 *  1. Static Android 8–13 (SQLite 3.19) SQL compatibility guard — ensures no
 *     runtime client SQL uses JSON1 (`json_extract`, etc.) or other features
 *     missing on stock Android < 14 (API 26–33).
 *  2. Functional tests running the real db.ts query functions against a
 *     simulated Android 10 (no-JSON1) SQLite backend (better-sqlite3 with a
 *     hard reject on any `json_*` SQL call).
 *  3. Cache concurrency, failure recovery, and applyUpdate() race-condition
 *     tests for both getPositiveCounterparts() and getSuggestions().
 *  4. Exhaustive parity checks against the built data/lexiklar.db (when
 *     present) comparing the rewritten queries to `json_extract()`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import { existsSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

// ---- Simulated Android 10 (API 29, SQLite 3.22, no JSON1) native backend ----

type QueryInterceptor = (
  sql: string,
  bind: unknown[],
  exec: () => Record<string, unknown>[],
) => Promise<Record<string, unknown>[]> | Record<string, unknown>[];

const mockState: {
  db: Database.Database | null;
  queryCount: number;
  queries: string[];
  interceptor: QueryInterceptor | null;
} = {
  db: null,
  queryCount: 0,
  queries: [],
  interceptor: null,
};

function assertNoJsonSql(sql: string): void {
  const m = sql.match(/(?<!\.)\b(json(?:_[a-z_]+)?)\s*\(/i);
  if (m) {
    throw new Error(`SQLiteException: no such function: ${m[1]}`);
  }
}

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
  },
}));

vi.mock("../src/utils/db-native.js", () => ({
  initNativeDb: async () => {
    if (!mockState.db) throw new Error("Mock DB not set");
  },
  nativeQuery: async (sql: string, bind: unknown[] = []) => {
    assertNoJsonSql(sql);
    mockState.queryCount++;
    mockState.queries.push(sql);
    const exec = () => {
      if (!mockState.db) throw new Error("Mock DB not set");
      return mockState.db.prepare(sql).all(...bind) as Record<string, unknown>[];
    };
    if (mockState.interceptor) {
      return await mockState.interceptor(sql, bind, exec);
    }
    return exec();
  },
  nativeExecBatch: async (sql: string) => {
    assertNoJsonSql(sql);
    if (!mockState.db) throw new Error("Mock DB not set");
    mockState.db.exec(sql);
  },
  nativeClose: async () => {},
  nativeDeleteDb: async () => {},
  nativeGetDbPath: async () => "/mock/databases",
  nativeImportDatabaseFromUrl: async () => {},
}));

// Import after mocks are registered
const dbMod = await import("../src/utils/db.js");

// ---- Fixture DB builder ----

function createFixtureDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE words (
      id INTEGER PRIMARY KEY,
      lemma TEXT NOT NULL,
      lemma_folded TEXT NOT NULL,
      pos TEXT NOT NULL,
      gender TEXT,
      frequency INTEGER,
      plural_dominant INTEGER,
      plural_form TEXT,
      acc_form TEXT,
      superlative TEXT,
      comparative TEXT,
      file TEXT NOT NULL UNIQUE,
      gloss_en TEXT,
      data TEXT NOT NULL,
      hash TEXT NOT NULL
    );
    CREATE TABLE word_forms (
      form TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      PRIMARY KEY (form, word_id)
    );
    CREATE TABLE en_terms (
      term TEXT NOT NULL,
      word_id INTEGER NOT NULL,
      PRIMARY KEY (term, word_id)
    );
    CREATE TABLE examples (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      hash TEXT NOT NULL
    );
  `);

  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("version", "v1");
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("built_at", "2026-12-26T00:00:00Z");
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("schema_version", "4");

  const insertWord = db.prepare(`
    INSERT INTO words (
      lemma, lemma_folded, pos, gender, frequency, plural_dominant,
      plural_form, acc_form, superlative, comparative, file, gloss_en, data, hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertForm = db.prepare("INSERT INTO word_forms (form, word_id) VALUES (?, ?)");
  const insertTerm = db.prepare("INSERT INTO en_terms (term, word_id) VALUES (?, ?)");

  const add = (opts: {
    lemma: string;
    lemmaFolded?: string;
    pos: string;
    gender?: string | null;
    frequency?: number | null;
    pluralForm?: string | null;
    superlative?: string | null;
    comparative?: string | null;
    file: string;
    glossEn?: string[];
    data: Record<string, unknown>;
    forms?: string[];
    terms?: string[];
  }) => {
    const info = insertWord.run(
      opts.lemma,
      opts.lemmaFolded ?? opts.lemma.toLowerCase(),
      opts.pos,
      opts.gender ?? null,
      opts.frequency ?? 100,
      0,
      opts.pluralForm ?? null,
      null,
      opts.superlative ?? null,
      opts.comparative ?? null,
      opts.file,
      opts.glossEn ? JSON.stringify(opts.glossEn) : null,
      JSON.stringify(opts.data),
      "h",
    );
    const id = Number(info.lastInsertRowid);
    for (const f of opts.forms ?? []) insertForm.run(f.toLowerCase(), id);
    for (const t of opts.terms ?? []) insertTerm.run(t.toLowerCase(), id);
  };

  // Oscillating verb pair (separable + inseparable)
  add({
    lemma: "übersetzen",
    lemmaFolded: "uebersetzen",
    pos: "VERB",
    frequency: 120,
    file: "verbs/übersetzen_sep",
    glossEn: ["ferry across"],
    data: { word: "übersetzen", pos: "verb", oscillating_verb: true, separable: true },
    forms: ["setzt über", "übergesetzt"],
    terms: ["ferry across", "ferry"],
  });
  add({
    lemma: "übersetzen",
    lemmaFolded: "uebersetzen",
    pos: "VERB",
    frequency: 80,
    file: "verbs/übersetzen_insep",
    glossEn: ["translate"],
    data: { word: "übersetzen", pos: "verb", oscillating_verb: true, separable: false },
    forms: ["übersetzt"],
    terms: ["translate"],
  });
  // Non-oscillating separable verb
  add({
    lemma: "anfangen",
    pos: "VERB",
    frequency: 50,
    file: "verbs/anfangen",
    glossEn: ["begin", "start"],
    data: { word: "anfangen", pos: "verb", separable: true },
    forms: ["fängt an"],
    terms: ["begin", "start"],
  });
  // Noun (also tests English plural singular pass: "houses" → Haus)
  add({
    lemma: "Haus",
    pos: "NOUN",
    gender: "N",
    frequency: 20,
    pluralForm: "Häuser",
    file: "nouns/Haus",
    glossEn: ["house"],
    data: { word: "Haus", pos: "noun" },
    forms: ["häuser", "hauses"],
    terms: ["house"],
  });
  // Adjectives with curated antonyms, comparatives, and related "type":"antonym" decoy
  add({
    lemma: "gut",
    pos: "ADJECTIVE",
    frequency: 10,
    comparative: "besser",
    superlative: "am besten",
    file: "adjectives/gut",
    glossEn: ["good"],
    data: { word: "gut", pos: "adjective", antonym: { word: "schlecht", negative: true } },
    forms: ["besser", "besten"],
    terms: ["good"],
  });
  add({
    lemma: "schlecht",
    pos: "ADJECTIVE",
    frequency: 30,
    comparative: "schlechter",
    superlative: "am schlechtesten",
    file: "adjectives/schlecht",
    glossEn: ["bad"],
    // Decoy: `related` has `"type":"antonym"` but no top-level `antonym` object
    data: { word: "schlecht", pos: "adjective", related: [{ file: "adjectives/gut", type: "antonym" }] },
    terms: ["bad"],
  });
  add({
    lemma: "jung",
    pos: "ADJECTIVE",
    frequency: 40,
    comparative: "jünger",
    superlative: "am jüngsten",
    file: "adjectives/jung",
    glossEn: ["young"],
    data: { word: "jung", pos: "adjective", antonym: { word: "alt" } },
    terms: ["young"],
  });
  add({
    lemma: "neu",
    pos: "ADJECTIVE",
    frequency: 25,
    comparative: "neuer",
    superlative: "am neuesten",
    file: "adjectives/neu",
    glossEn: ["new"],
    data: { word: "neu", pos: "adjective", antonym: { word: "alt" } },
    terms: ["new"],
  });
  add({
    lemma: "dick",
    pos: "ADJECTIVE",
    frequency: 90,
    comparative: "dicker",
    superlative: "am dicksten",
    file: "adjectives/dick",
    glossEn: ["thick"],
    data: { word: "dick", pos: "adjective", antonym: { word: "dünn" } },
    terms: ["thick"],
  });
  add({
    lemma: "schnell",
    pos: "ADJECTIVE",
    frequency: 60,
    comparative: "schneller",
    superlative: "am schnellsten",
    file: "adjectives/schnell",
    glossEn: ["fast"],
    data: { word: "schnell", pos: "adjective" },
    terms: ["fast"],
  });

  return db;
}

/** Strip JS/TS comments so regex checks only inspect executable code/SQL literals. */
function stripJsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

// ============================================================================
// 1. Static Android 8–13 (SQLite 3.19) SQL compatibility guardrail
// ============================================================================

describe("SQLite 3.19 (Android 8–13 / API 26–33) static compatibility", () => {
  const CLIENT_SQL_FILES = [
    "src/utils/db.ts",
    "src/utils/db-native.ts",
    "scripts/publish-update.ts",
    "scripts/build-index.ts",
  ];

  // Features added after SQLite 3.19 (Android 8.0) or missing in stock AOSP SQLite < API 34
  const FORBIDDEN_PATTERNS: { name: string; regex: RegExp }[] = [
    { name: "SQLite JSON1 functions (missing on Android 8–13)", regex: /(?<!\.)\bjson(?:_[a-z_]+)?\s*\(/i },
    { name: "SQLite JSON arrow operators (-> / ->>, 3.38+)", regex: /->>?'/ },
    { name: "UPSERT ON CONFLICT ... DO (3.24+)", regex: /\bON\s+CONFLICT\b[\s\S]{0,80}\bDO\b/i },
    { name: "Window functions OVER (...) (3.25+)", regex: /\bOVER\s*\(/i },
    { name: "FILTER (WHERE ...) aggregate clause (3.30+)", regex: /\bFILTER\s*\(\s*WHERE\b/i },
    { name: "Generated columns GENERATED ALWAYS (3.31+)", regex: /\bGENERATED\s+ALWAYS\b/i },
    { name: "RETURNING clause (3.35+)", regex: /\b(?:INSERT|UPDATE|DELETE)\b[\s\S]{0,200}\bRETURNING\b/i },
  ];

  for (const relPath of CLIENT_SQL_FILES) {
    it(`${relPath} avoids SQLite > 3.19 syntax`, () => {
      const code = stripJsComments(readFileSync(join(ROOT, relPath), "utf-8"));
      for (const { name, regex } of FORBIDDEN_PATTERNS) {
        expect(code, `${relPath} uses ${name}`).not.toMatch(regex);
      }
    });
  }
});

// ============================================================================
// 2. Functional tests against simulated Android 10 (no-JSON1) native backend
// ============================================================================

describe("db.ts queries on Android < 14 (no JSON1)", () => {
  beforeEach(async () => {
    mockState.db?.close();
    mockState.db = createFixtureDb();
    mockState.queryCount = 0;
    mockState.queries = [];
    mockState.interceptor = null;
    await dbMod.initDb();
  });

  afterEach(() => {
    mockState.interceptor = null;
    mockState.db?.close();
    mockState.db = null;
  });

  it("searchByLemma returns oscillating & separable flags without json_extract", async () => {
    const hits = await dbMod.searchByLemma("übersetzen");
    const sep = hits.find((r) => r.file === "verbs/übersetzen_sep");
    const insep = hits.find((r) => r.file === "verbs/übersetzen_insep");
    expect(sep).toMatchObject({ oscillating: true, separable: true });
    expect(insep).toMatchObject({ oscillating: true, separable: false });

    const nonOsc = await dbMod.searchByLemma("anfangen");
    expect(nonOsc[0]).toMatchObject({ file: "verbs/anfangen", oscillating: false, separable: null });

    const noun = await dbMod.searchByLemma("Haus");
    expect(noun[0]).toMatchObject({ file: "nouns/Haus", oscillating: false, separable: null });
  });

  it("searchByGlossEn returns oscillating flags for primary and plural passes without json_extract", async () => {
    const enSep = await dbMod.searchByGlossEn("ferry");
    expect(enSep[0]).toMatchObject({ file: "verbs/übersetzen_sep", oscillating: true, separable: true });

    const enInsep = await dbMod.searchByGlossEn("translate");
    expect(enInsep[0]).toMatchObject({ file: "verbs/übersetzen_insep", oscillating: true, separable: false });

    // Triggers the English-plural singular pass
    const pluralHits = await dbMod.searchByGlossEn("houses");
    expect(pluralHits[0]).toMatchObject({
      file: "nouns/Haus",
      enPlural: true,
      oscillating: false,
      separable: null,
    });
  });

  it("searchByWordForm returns oscillating flags without json_extract", async () => {
    const sepForm = await dbMod.searchByWordForm("übergesetzt");
    expect(sepForm[0]).toMatchObject({ file: "verbs/übersetzen_sep", oscillating: true, separable: true });

    const insepForm = await dbMod.searchByWordForm("übersetzt");
    expect(insepForm[0]).toMatchObject({ file: "verbs/übersetzen_insep", oscillating: true, separable: false });

    const regularForm = await dbMod.searchByWordForm("fängt an");
    expect(regularForm[0]).toMatchObject({ file: "verbs/anfangen", oscillating: false, separable: null });
  });

  it("getBaseAdjective parses antonym from data without json_extract", async () => {
    expect(await dbMod.getBaseAdjective("besser")).toEqual({
      word: "gut",
      superlative: "am besten",
      antonym: { word: "schlecht", negative: true },
    });
    expect(await dbMod.getBaseAdjective("schneller")).toEqual({
      word: "schnell",
      superlative: "am schnellsten",
      antonym: null,
    });
    expect(await dbMod.getBaseAdjective("nonexistent")).toBeNull();
  });

  it("getPositiveCounterparts matches curated antonyms, ignores related decoys, and returns defensive copies", async () => {
    expect(await dbMod.getPositiveCounterparts("schlecht")).toEqual([
      { word: "gut", file: "adjectives/gut" },
    ]);
    expect(await dbMod.getPositiveCounterparts("alt")).toEqual([
      { word: "jung", file: "adjectives/jung" },
      { word: "neu", file: "adjectives/neu" },
    ]);
    // Case-insensitive including Unicode umlauts
    expect(await dbMod.getPositiveCounterparts("DÜNN")).toEqual([
      { word: "dick", file: "adjectives/dick" },
    ]);
    // Decoy `"type":"antonym"` in `schlecht.related` must not match "gut"
    expect(await dbMod.getPositiveCounterparts("gut")).toEqual([]);

    // Mutating the returned array/object must not corrupt the internal cache
    const copy = await dbMod.getPositiveCounterparts("schlecht");
    copy[0].word = "MUTATED";
    copy.push({ word: "fake", file: "adjectives/fake" });
    expect(await dbMod.getPositiveCounterparts("schlecht")).toEqual([
      { word: "gut", file: "adjectives/gut" },
    ]);
  });

  it("handles malformed JSON in osc_data / antonym gracefully without crashing", async () => {
    mockState.db!.prepare(
      `UPDATE words SET data = '{broken_json "oscillating_verb":true' WHERE file = 'verbs/anfangen'`,
    ).run();
    const hits = await dbMod.searchByLemma("anfangen");
    expect(hits[0]).toMatchObject({ file: "verbs/anfangen", oscillating: false, separable: null });

    mockState.db!.prepare(
      `UPDATE words SET data = '{broken_json' WHERE file = 'adjectives/schnell'`,
    ).run();
    expect(await dbMod.getBaseAdjective("schneller")).toEqual({
      word: "schnell",
      superlative: "am schnellsten",
      antonym: null,
    });
  });

  // ---- Concurrency, retry, and OTA update race-condition tests ----

  it("deduplicates concurrent getPositiveCounterparts calls and caches subsequent lookups", async () => {
    let resolveQuery!: () => void;
    const gate = new Promise<void>((r) => { resolveQuery = r; });

    mockState.interceptor = async (_sql, _bind, exec) => {
      await gate;
      return exec();
    };

    const p1 = dbMod.getPositiveCounterparts("schlecht");
    const p2 = dbMod.getPositiveCounterparts("alt");
    resolveQuery();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual([{ word: "gut", file: "adjectives/gut" }]);
    expect(r2).toEqual([
      { word: "jung", file: "adjectives/jung" },
      { word: "neu", file: "adjectives/neu" },
    ]);
    expect(mockState.queryCount).toBe(1);

    // Subsequent call hits in-memory cache (still 1 SQL query total)
    expect(await dbMod.getPositiveCounterparts("dünn")).toEqual([
      { word: "dick", file: "adjectives/dick" },
    ]);
    expect(mockState.queryCount).toBe(1);
  });

  it("recovers cleanly if getPositiveCounterparts fails transiently (even on immediate .catch retry)", async () => {
    let failFirst = true;
    mockState.interceptor = (_sql, _bind, exec) => {
      if (failFirst) {
        failFirst = false;
        throw new Error("transient DB busy");
      }
      return exec();
    };

    const p1 = dbMod.getPositiveCounterparts("schlecht");
    // Second concurrent caller attaches an immediate retry inside .catch()
    const p2 = dbMod.getPositiveCounterparts("alt").catch(() =>
      dbMod.getPositiveCounterparts("alt"),
    );

    await expect(p1).rejects.toThrow("transient DB busy");
    expect(await p2).toEqual([
      { word: "jung", file: "adjectives/jung" },
      { word: "neu", file: "adjectives/neu" },
    ]);
    expect(mockState.queryCount).toBe(2);
  });

  it("prevents stale in-flight getPositiveCounterparts query from poisoning cache after applyUpdate()", async () => {
    let releaseSlowQuery!: () => void;
    const slowGate = new Promise<void>((r) => { releaseSlowQuery = r; });
    let intercepted = false;

    mockState.interceptor = async (_sql, _bind, exec) => {
      if (!intercepted) {
        intercepted = true;
        // Capture pre-update rows, then pause until after applyUpdate() completes
        const preUpdateRows = exec();
        await slowGate;
        return preUpdateRows;
      }
      return exec();
    };

    // Start a lookup before the OTA patch runs
    const stalePromise = dbMod.getPositiveCounterparts("langsam");

    // Apply an OTA SQL patch adding antonym: { word: "langsam" } to `schnell`
    const patchSql = `UPDATE words SET data = '{"word":"schnell","pos":"adjective","antonym":{"word":"langsam"}}' WHERE file = 'adjectives/schnell';`;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(patchSql, { status: 200 }),
    );
    try {
      const res = await dbMod.applyUpdate({
        available: true,
        type: "patch",
        url: "https://cdn.lexiklar.app/patches/v1_to_v2.sql",
        targetVersion: "v2",
      });
      expect(res).toEqual({ ok: true });
    } finally {
      fetchSpy.mockRestore();
    }

    // Release the pre-update query AFTER applyUpdate() finished
    releaseSlowQuery();
    expect(await stalePromise).toEqual([]);

    // Next call MUST NOT see the stale pre-update cache — it must query post-update DB
    expect(await dbMod.getPositiveCounterparts("langsam")).toEqual([
      { word: "schnell", file: "adjectives/schnell" },
    ]);
  });

  it("deduplicates concurrent getSuggestions calls and prevents stale cache after applyUpdate()", async () => {
    let releaseSlowQuery!: () => void;
    const slowGate = new Promise<void>((r) => { releaseSlowQuery = r; });
    let intercepted = false;

    mockState.interceptor = async (_sql, _bind, exec) => {
      if (!intercepted) {
        intercepted = true;
        const preUpdateRows = exec();
        await slowGate;
        return preUpdateRows;
      }
      return exec();
    };

    const p1 = dbMod.getSuggestions("Tish");
    const p2 = dbMod.getSuggestions("Tish");

    const patchSql = `INSERT INTO words (lemma, lemma_folded, pos, gender, frequency, plural_dominant, plural_form, acc_form, superlative, comparative, file, gloss_en, data, hash) VALUES ('Tisch', 'tisch', 'NOUN', 'M', 5, 0, 'Tische', NULL, NULL, NULL, 'nouns/Tisch', '["table"]', '{"word":"Tisch"}', 'h2');`;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(patchSql, { status: 200 }),
    );
    try {
      const res = await dbMod.applyUpdate({
        available: true,
        type: "patch",
        url: "https://cdn.lexiklar.app/patches/v1_to_v2.sql",
        targetVersion: "v2",
      });
      expect(res).toEqual({ ok: true });
    } finally {
      fetchSpy.mockRestore();
    }

    releaseSlowQuery();
    await Promise.all([p1, p2]);
    // Both concurrent pre-update calls shared a single SQL query
    expect(mockState.queryCount).toBe(1);

    // Post-update call must pick up newly inserted "Tisch"
    const after = await dbMod.getSuggestions("Tish");
    expect(after.some((r) => r.file === "nouns/Tisch")).toBe(true);
    expect(mockState.queryCount).toBe(2);
  });

  it("clears query caches on initDb() re-initialization", async () => {
    expect(await dbMod.getPositiveCounterparts("schlecht")).toEqual([
      { word: "gut", file: "adjectives/gut" },
    ]);
    expect(mockState.queryCount).toBe(1);

    // Swap DB under the hood and re-init
    mockState.db!.prepare(
      `UPDATE words SET data = '{"word":"gut","pos":"adjective"}' WHERE file = 'adjectives/gut'`,
    ).run();
    await dbMod.initDb();

    expect(await dbMod.getPositiveCounterparts("schlecht")).toEqual([]);
    expect(mockState.queryCount).toBe(2);
  });
});

// ============================================================================
// 3. Exhaustive parity checks against real data/lexiklar.db (when built)
// ============================================================================

const REAL_DB_PATH = join(ROOT, "data/lexiklar.db");

describe.skipIf(!existsSync(REAL_DB_PATH))("parity with json_extract on real data/lexiklar.db", () => {
  let refDb: Database.Database | undefined;

  beforeEach(async () => {
    refDb = new Database(REAL_DB_PATH, { readonly: true });
    mockState.db = refDb;
    mockState.queryCount = 0;
    mockState.queries = [];
    mockState.interceptor = null;
    await dbMod.initDb();
  });

  afterEach(() => {
    refDb?.close();
    refDb = undefined;
    mockState.db = null;
  });

  it("oscillating verb filter matches json_extract 1-to-1 across all 25K+ words", () => {
    const viaJson = refDb.prepare(`
      SELECT file,
             json_extract(data, '$.oscillating_verb') AS osc,
             json_extract(data, '$.separable') AS sep
      FROM words
      WHERE json_extract(data, '$.oscillating_verb') IS NOT NULL
      ORDER BY file
    `).all() as { file: string; osc: number; sep: number }[];

    const viaLike = refDb.prepare(`
      SELECT file, data
      FROM words
      WHERE pos = 'VERB' AND data LIKE '%oscillating_verb%'
      ORDER BY file
    `).all() as { file: string; data: string }[];

    expect(viaLike.length).toBe(viaJson.length);
    expect(viaLike.length).toBeGreaterThan(100);

    const parsed = viaLike.map((r) => {
      const d = JSON.parse(r.data) as { oscillating_verb?: boolean; separable?: boolean };
      return { file: r.file, osc: d.oscillating_verb ? 1 : 0, sep: d.separable ? 1 : 0 };
    });
    expect(parsed).toEqual(viaJson);
  });

  it("searchByLemma, searchByGlossEn, searchByWordForm match json_extract for oscillating verbs", async () => {
    for (const lemma of ["durchbrechen", "übersetzen", "umfahren"]) {
      const hits = await dbMod.searchByLemma(lemma);
      const exact = hits.filter((h) => h.lemma === lemma && h.pos === "VERB");
      expect(exact.length).toBeGreaterThanOrEqual(2);
      expect(exact.some((h) => h.oscillating && h.separable === true)).toBe(true);
      expect(exact.some((h) => h.oscillating && h.separable === false)).toBe(true);
    }

    const enHits = await dbMod.searchByGlossEn("translate");
    expect(enHits.some((h) => h.lemma === "übersetzen" && h.oscillating && h.separable === false)).toBe(true);

    const formHits = await dbMod.searchByWordForm("übersetzt");
    expect(formHits.some((h) => h.lemma === "übersetzen" && h.oscillating)).toBe(true);
  });

  it("getBaseAdjective matches json_extract across every comparative adjective in the DB", async () => {
    const comps = refDb.prepare(`
      SELECT DISTINCT comparative
      FROM words
      WHERE pos = 'ADJECTIVE' AND comparative IS NOT NULL AND comparative != ''
    `).all() as { comparative: string }[];

    expect(comps.length).toBeGreaterThan(50);

    const refStmt = refDb.prepare(`
      SELECT lemma, superlative, json_extract(data, '$.antonym') AS antonym
      FROM words
      WHERE pos = 'ADJECTIVE' AND lower(comparative) = lower(?)
      LIMIT 1
    `);

    for (const { comparative } of comps) {
      const expectedRow = refStmt.get(comparative) as
        | { lemma: string; superlative: string | null; antonym: string | null }
        | undefined;
      const expected = expectedRow
        ? {
            word: expectedRow.lemma,
            superlative: expectedRow.superlative || null,
            antonym: expectedRow.antonym ? JSON.parse(expectedRow.antonym) : null,
          }
        : null;
      const actual = await dbMod.getBaseAdjective(comparative);
      expect(actual).toEqual(expected);
    }
  });

  it("getPositiveCounterparts matches json_extract across every curated antonym in the DB", async () => {
    const targets = refDb.prepare(`
      SELECT DISTINCT lower(json_extract(data, '$.antonym.word')) AS word
      FROM words
      WHERE pos = 'ADJECTIVE' AND json_extract(data, '$.antonym.word') IS NOT NULL
    `).all() as { word: string }[];

    expect(targets.length).toBeGreaterThan(25);

    const refStmt = refDb.prepare(`
      SELECT lemma, file
      FROM words
      WHERE pos = 'ADJECTIVE' AND lower(json_extract(data, '$.antonym.word')) = lower(?)
    `);

    for (const { word } of targets) {
      const expected = (refStmt.all(word) as { lemma: string; file: string }[]).map((r) => ({
        word: r.lemma,
        file: r.file,
      }));
      const actual = await dbMod.getPositiveCounterparts(word);
      expect(actual).toEqual(expected);
    }

    // All lookups beyond the first were served from cache (1 SQL query total)
    expect(mockState.queryCount).toBe(1);
  });
});
