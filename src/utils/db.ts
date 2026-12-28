/**
 * Database abstraction layer for Lexiklar.
 *
 * On native (iOS/Android): uses @capacitor-community/sqlite for direct native SQLite.
 * On web/PWA: runs SQLite in a Web Worker using sqlite3-wasm (in-memory).
 * Provides async functions for all database operations.
 *
 * Usage:
 *   import { initDb, getWord, searchByLemma, ... } from './db.js';
 *   await initDb();          // call once at startup
 *   const word = await getWord('nouns/Tisch');
 */

import { Capacitor } from "@capacitor/core";
import type { SearchResult, WordRow } from "../../types/search.js";
import type { Word } from "../../types/word.js";
import type { Example } from "../../types/example.js";
// Loaded dynamically so Vite excludes it from the web bundle (native-only code)
type NativeMod = typeof import('./db-native.js');
let _nativeMod: NativeMod | null = null;
import { SEARCH_RESULT_LIMIT, PHRASE_SEARCH_LIMIT, SUGGESTION_LIMIT, UNRANKED_FREQUENCY, LEVENSHTEIN_SHORT_THRESHOLD, LEVENSHTEIN_LONG_THRESHOLD, PHRASE_MIN_MATCHES, SQLITE_HEADER_SIZE } from "./db-constants.js";
import { PHRASE_TERM_TTL_MS, UI_YIELD_DELAY_MS, BUILD_MARGIN_MS } from "./time-constants.js";
import { DB_VERSION_FILE, BUNDLED_DB_FILE, WEB_DB_CACHE_NAME, WEB_DB_CACHE_KEY } from "./db-paths.js";
import { foldUmlauts } from "./text.js";
import { clearOfflineDbMarker } from "./offline-marker.js";

// Re-exported for existing importers (search-state, SearchPage, etc.).
export { foldUmlauts };

const _isNative = Capacitor.isNativePlatform();

// Preserve worker state across Vite HMR reloads
let worker: Worker | null = (import.meta.hot?.data?.worker as Worker) ?? null;
let nextId: number = (import.meta.hot?.data?.nextId as number) ?? 0;
const pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }> =
  (import.meta.hot?.data?.pending as typeof pending) ?? new Map();

interface WorkerResponse {
  id: number;
  result?: unknown;
  error?: string;
}

function send(method: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, method, args }, transfer);
  });
}

async function query(sql: string, bind: unknown[] = []): Promise<Record<string, unknown>[]> {
  if (_isNative) return _nativeMod!.nativeQuery(sql, bind);
  return send("exec", { sql, bind }) as Promise<Record<string, unknown>[]>;
}

/**
 * Extract oscillating-verb flags from `osc_data` (selected only for oscillating
 * verbs so normal rows ship NULL and we avoid SQLite's `json_extract()`, which
 * is unavailable on Android 8–13 / API 26–33).
 */
function parseOscillatingData(oscData: unknown): { oscillating: boolean; separable: boolean | null } {
  if (typeof oscData !== "string" || !oscData) {
    return { oscillating: false, separable: null };
  }
  try {
    const parsed = JSON.parse(oscData) as { oscillating_verb?: unknown; separable?: unknown };
    return {
      oscillating: !!parsed.oscillating_verb,
      separable: parsed.separable != null ? !!parsed.separable : null,
    };
  } catch {
    return { oscillating: false, separable: null };
  }
}

/**
 * Process a search result row into the format expected by SearchPage.
 */
function processSearchRow(row: Record<string, unknown>): SearchResult {
  const { oscillating, separable } = parseOscillatingData(row.osc_data);
  return {
    id: row.id as number,
    lemma: row.lemma as string,
    pos: row.pos as string,
    gender: (row.gender as string) || null,
    frequency: (row.frequency as number) ?? null,
    pluralDominant: !!(row.plural_dominant as number),
    pluralForm: (row.plural_form as string) || null,
    accForm: (row.acc_form as string) || null,
    superlative: (row.superlative as string) || null,
    file: row.file as string,
    glossEn: row.gloss_en ? JSON.parse(row.gloss_en as string) as string[] : [],
    oscillating,
    separable,
  };
}

// ---- Cache API byte cache ----
// Works in Safari, WKWebView, and all modern browsers (unlike OPFS createWritable).

const CACHE_NAME = WEB_DB_CACHE_NAME;
const DB_CACHE_KEY = WEB_DB_CACHE_KEY;
const VERSION_CACHE_KEY = "/cache/lexiklar-version.txt";

async function cacheRead(): Promise<ArrayBuffer | null> {
  try {
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(DB_CACHE_KEY);
    return resp ? await resp.arrayBuffer() : null;
  } catch {
    return null;
  }
}

async function cacheWrite(bytes: ArrayBuffer): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(DB_CACHE_KEY, new Response(bytes));
  } catch {
    // Cache API not available — no caching, but app still works
  }
}

async function cacheVersionRead(): Promise<string | null> {
  try {
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(VERSION_CACHE_KEY);
    return resp ? (await resp.text()).trim() : null;
  } catch {
    return null;
  }
}

async function cacheVersionWrite(version: string): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(VERSION_CACHE_KEY, new Response(version));
  } catch {
    // Cache API not available
  }
}

/**
 * Clear all cached DB data (bytes + version).
 * Called when the cached DB is detected as corrupted,
 * or when the user wants to free up storage space.
 */
export async function cacheClear(): Promise<void> {
  if (_isNative) return; // Plugin manages DB file on disk
  // The app removed the DB itself, so a later "DB missing" is not a browser eviction.
  clearOfflineDbMarker();
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(DB_CACHE_KEY);
    await cache.delete(VERSION_CACHE_KEY);
  } catch {
    // Cache API not available
  }
}

/**
 * Get the size of the cached DB in bytes, or null if not cached.
 */
export async function cacheSize(): Promise<number | null> {
  if (_isNative) return null; // No Cache API on native
  try {
    const cache = await caches.open(CACHE_NAME);
    const resp = await cache.match(DB_CACHE_KEY);
    if (!resp) return null;
    // Clone to avoid consuming the response body
    const blob = await resp.clone().blob();
    return blob.size;
  } catch {
    return null;
  }
}

// ---- SQLite validation ----
// SQLite files start with "SQLite format 3\0" (16 bytes).
const SQLITE_MAGIC = "SQLite format 3\0";

function isValidSqlite(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < SQLITE_HEADER_SIZE) return false;
  const header = new Uint8Array(bytes, 0, SQLITE_HEADER_SIZE);
  for (let i = 0; i < SQLITE_HEADER_SIZE; i++) {
    if (header[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

// ---- Update manifest URL ----
import { MANIFEST_URL } from "./app-constants.js";

interface ManifestAsset { url: string; size: number; }
interface ManifestBundle { current_version: string; url: string; size: number; }
export interface Manifest {
  db: {
    current_version: string;
    built_at: string;
    patches: Record<string, ManifestAsset>;
    full_db_size: number;
    full_db_gz?: ManifestAsset;
    full_db?: ManifestAsset;
  };
  /** Legacy single bundle slot — only read by Capacitor 8 store builds; frozen at the last Capacitor 8 bundle. */
  bundle?: ManifestBundle;
  /** OTA app bundles keyed by Capacitor major version ("9", …). */
  bundles?: Record<string, ManifestBundle>;
}

// In-memory manifest cache — avoids redundant fetches within a session (5-min TTL).
// `pendingFetch` deduplicates concurrent callers (e.g. DB check + app update check).
let manifestCache: { data: Manifest; ts: number } | null = null;
let pendingFetch: Promise<Manifest> | null = null;
const MANIFEST_TTL = PHRASE_TERM_TTL_MS;

export async function fetchManifest(): Promise<Manifest> {
  const now = Date.now();
  if (manifestCache && now - manifestCache.ts < MANIFEST_TTL) return manifestCache.data;
  if (pendingFetch) return pendingFetch;
  pendingFetch = (async () => {
    try {
      const resp = await fetch(MANIFEST_URL, { cache: "no-cache" });
      if (!resp.ok) throw new Error("Failed to fetch update manifest. Please check your internet connection.");
      const data = await resp.json() as Manifest;
      manifestCache = { data, ts: Date.now() };
      return data;
    } finally {
      pendingFetch = null;
    }
  })();
  return pendingFetch;
}

export async function getDbDownloadSize(): Promise<number | null> {
  try {
    const manifest = await fetchManifest();
    return manifest.db.full_db_gz?.size ?? null;
  } catch {
    return null;
  }
}

// ---- Gzip decompression ----

const supportsDecompressionStream =
  typeof DecompressionStream !== "undefined";

/**
 * Fetch a gzipped URL and decompress to ArrayBuffer.
 * Prefers native DecompressionStream (streaming, zero-cost), falls back to
 * fflate (JS-based, ~8 KB) for browsers without DecompressionStream (iOS < 16.4).
 * Progress is tracked against uncompressedSize.
 */
async function fetchGzipped(
  url: string,
  onProgress?: (loaded: number, total: number) => void,
  uncompressedSize?: number,
): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  if (!resp.ok || !resp.body) throw new Error(`Download failed: ${resp.status}`);

  if (supportsDecompressionStream) {
    // Native streaming decompression
    const decompressed = resp.body.pipeThrough(new DecompressionStream("gzip"));
    const reader = decompressed.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      if (onProgress && uncompressedSize) {
        onProgress(Math.min(loaded, uncompressedSize), uncompressedSize);
      }
    }
    const buf = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      buf.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (onProgress && uncompressedSize) onProgress(uncompressedSize, uncompressedSize);
    return buf.buffer;
  }

  // Fallback: download compressed bytes, then decompress with fflate
  const compressedBuf = await resp.arrayBuffer();
  if (onProgress && uncompressedSize) onProgress(uncompressedSize / 2, uncompressedSize);
  const { gunzipSync } = await import("fflate");
  const decompressed = gunzipSync(new Uint8Array(compressedBuf));
  if (onProgress && uncompressedSize) onProgress(uncompressedSize, uncompressedSize);
  return decompressed.buffer as ArrayBuffer;
}

// ---- Public API ----

/**
 * Ensure the Web Worker is started (idempotent).
 */
function ensureWorker(): void {
  if (worker) return;
  worker = new Worker(new URL("./db-worker.js", import.meta.url), {
    type: "module",
  });
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const { id, result, error } = e.data;
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    error ? p.reject(new Error(error)) : p.resolve(result);
  };
}

/**
 * Initialize the database. Must be called before any queries.
 *
 * On native: DB is bundled as a static asset → loads immediately.
 * On web: checks Cache API first → if cached, loads silently.
 *         If not cached and DB isn't bundled, throws 'download-needed'
 *         so the UI can prompt the user before downloading ~51 MB.
 */
export async function initDb(): Promise<void> {
  // Native: use lexiklar-sqlite plugin (direct native SQLite, no WASM)
  if (_isNative) {
    _nativeMod = await import('./db-native.js');
    await _nativeMod.initNativeDb();
    resetQueryCaches();
    return;
  }

  ensureWorker();

  let bytes: ArrayBuffer | null = null;

  if (import.meta.env.DEV) {
    // Dev server — DB is available as a local file.
    // Use db-version.txt for cache validation to avoid re-deserializing on every launch.
    const versionResp = await fetch(DB_VERSION_FILE);
    const bundledVersion = (await versionResp.text()).trim();
    const cachedVersion = await cacheVersionRead();

    if (cachedVersion === bundledVersion) {
      bytes = await cacheRead();
    }
    if (!bytes) {
      const dbResp = await fetch(BUNDLED_DB_FILE);
      bytes = await dbResp.arrayBuffer();
      // Cache for next time
      cacheWrite(bytes.slice(0)).then(() => cacheVersionWrite(bundledVersion));
    }
  } else {
    // Web/PWA — DB is not bundled (exceeds Cloudflare Pages 25 MB limit).
    // Cached via Cache API after user-confirmed download from R2 CDN.
    bytes = await cacheRead();
  }

  if (!bytes) {
    // DB not bundled and not cached — user confirmation needed before download
    throw new Error("download-needed");
  }

  // Validate SQLite header before sending to worker.
  // Catches corrupted cache (e.g. HTML cached as DB by a stale SW rule).
  if (!isValidSqlite(bytes)) {
    console.error("Cached DB has invalid SQLite header, clearing cache");
    await cacheClear();
    throw new Error("download-needed");
  }

  // Step 3: Send bytes to worker for deserialization + sanity check
  try {
    await send("init", { bytes }, [bytes]);
    // Verify the DB is actually usable (sqlite3_deserialize accepts any bytes,
    // corruption only surfaces on first query)
    await send("exec", { sql: "SELECT 1 FROM meta LIMIT 1", bind: [] });
  } catch (err) {
    // DB is corrupted — clear the bad cache so the user gets a fresh download prompt.
    console.error("Cached DB is corrupted, clearing cache:", err);
    await cacheClear();
    throw new Error("download-needed");
  }

  // Step 4: Schema compatibility check — clears cache if columns were added/removed.
  // Bump MIN_SCHEMA_VERSION in sync with the schema_version value in build-index.ts.
  const MIN_SCHEMA_VERSION = 4;
  try {
    const rows = await query("SELECT value FROM meta WHERE key = 'schema_version'") as { value: string }[];
    const dbSchemaVersion = rows.length ? parseInt(rows[0].value, 10) : 0;
    if (dbSchemaVersion < MIN_SCHEMA_VERSION) {
      console.warn(`Cached DB schema v${dbSchemaVersion} < required v${MIN_SCHEMA_VERSION}, clearing cache`);
      await cacheClear();
      throw new Error("download-needed");
    }
  } catch (err) {
    if ((err as Error).message === "download-needed") throw err;
    // Older DBs without schema_version in meta — treat as incompatible
    console.warn("Could not read schema_version from meta, clearing cache:", err);
    await cacheClear();
    throw new Error("download-needed");
  }
  resetQueryCaches();
}

/**
 * Fetch gzipped DB as ArrayBuffer with progress tracking.
 */
async function fetchDbBytes(
  gzUrl: string,
  uncompressedSize: number,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  return fetchGzipped(gzUrl, onProgress, uncompressedSize);
}

export type DbDownloadPhase = "connecting" | "downloading" | "saving";

/**
 * Download the DB from R2 CDN (called after user confirmation).
 * Always downloads gzipped (~42–51 MB), decompresses via DecompressionStream
 * or fflate fallback on older browsers.
 */
export async function downloadDb(
  onProgress?: (loaded: number, total: number) => void,
  onPhase?: (phase: DbDownloadPhase) => void,
): Promise<void> {
  if (_isNative) throw new Error("downloadDb not available on native — DB is bundled");
  onPhase?.("connecting");
  ensureWorker();

  const manifest = await fetchManifest();
  const db = manifest.db;
  if (!db?.full_db_gz) throw new Error("No database URL found in manifest");

  let started = false;
  const bytes = await fetchDbBytes(
    db.full_db_gz.url,
    db.full_db_size || db.full_db?.size || db.full_db_gz.size,
    (loaded, total) => {
      if (!started && loaded > 0) {
        started = true;
        onPhase?.("downloading");
      }
      onProgress?.(loaded, total);
    },
  );

  // Cache before transferring to worker (transfer zeroes the buffer).
  // Yield a tick first so the UI paints the "saving" phase before the
  // synchronous ~120 MB ArrayBuffer copy.
  onPhase?.("saving");
  await new Promise((r) => setTimeout(r, 0));
  await cacheWrite(bytes.slice(0));
  await cacheVersionWrite(db.current_version);

  // Initialize worker with downloaded bytes
  await send("init", { bytes }, [bytes]);
  resetQueryCaches();
}

/**
 * Get a word by its file path (e.g., "nouns/Tisch").
 * Returns the parsed word JSON, or null if not found.
 */
export async function getWord(file: string): Promise<Word | null> {
  const rows = await query("SELECT data FROM words WHERE file = ?", [file]);
  return rows[0] ? JSON.parse(rows[0].data as string) as Word : null;
}

/**
 * Get examples by their IDs.
 * Returns an object mapping id → example data.
 */
export async function getExamples(ids: string[]): Promise<Record<string, Example>> {
  if (!ids.length) return {};
  const placeholders = ids.map(() => "?").join(",");
  const rows = await query(
    `SELECT id, data FROM examples WHERE id IN (${placeholders})`,
    ids,
  );
  const result: Record<string, Example> = {};
  for (const row of rows) {
    result[row.id as string] = JSON.parse(row.data as string) as Example;
  }
  return result;
}

/**
 * Search words by lemma prefix (German word).
 */
export async function searchByLemma(q: string): Promise<SearchResult[]> {
  const folded = foldUmlauts(q);
  const rows = await query(
    `SELECT lemma, pos, gender, frequency, plural_dominant, plural_form, acc_form, file, gloss_en,
            CASE WHEN pos = 'VERB' AND data LIKE '%oscillating_verb%' THEN data END as osc_data
     FROM words
     WHERE lemma LIKE ? COLLATE NOCASE
        OR lemma_folded LIKE ?
     ORDER BY
       CASE WHEN lower(lemma) = lower(?) OR lemma_folded = ? THEN 0 ELSE 1 END,
       LENGTH(lemma),
       CASE WHEN frequency IS NULL THEN ${UNRANKED_FREQUENCY} ELSE frequency END
     LIMIT ${SEARCH_RESULT_LIMIT}`,
    [q + "%", folded + "%", q, folded],
  );
  return rows.map(processSearchRow);
}

/**
 * Irregular English plural → singular (noun subset). en_terms stores singular
 * tokens, so a plural query like "mice" must be mapped back to "mouse".
 */
const EN_IRREGULAR_PLURALS: Record<string, string> = {
  children: "child", women: "woman", men: "man", people: "person",
  feet: "foot", teeth: "tooth", mice: "mouse", geese: "goose",
  lives: "life", wives: "wife", knives: "knife", halves: "half",
  leaves: "leaf", selves: "self", loaves: "loaf", thieves: "thief",
  shelves: "shelf", wolves: "wolf", calves: "calf", elves: "elf",
};

/**
 * Words that end in -s (or look plural) but must NOT be singularized — the
 * stripped form would be a different real English word and produce a false
 * reverse-search hit (e.g. "news" → "new", "means" → "mean"). Extendable;
 * covers the common cases, not every uncountable noun.
 */
const EN_PLURAL_BLOCKLIST = new Set<string>([
  // uncountables / pseudo-plurals whose stem is a common word
  "news", "means", "series", "species", "lens", "bias",
  // academic fields ending in -ics
  "physics", "mathematics", "maths", "economics", "politics", "ethics",
  "statistics", "electronics", "athletics", "gymnastics", "mechanics",
  "linguistics", "logistics", "genetics", "robotics",
  // -us latinates / common -s singulars
  "status", "focus", "virus", "bonus", "campus", "census", "bus", "gas",
  "this", "his", "has", "its", "yes", "plus", "minus", "versus", "always",
]);

/**
 * Candidate singular forms for an English plural query. Returns guesses (e.g.
 * "boxes" → ["box"], "houses" → ["house"]) which are matched EXACT-only against
 * en_terms, so over-generation is harmless — only the real singular hits a term.
 * Returns [] when the word is too short, blocklisted, or doesn't look plural.
 */
function englishSingulars(term: string): string[] {
  if (term.length < 4 || EN_PLURAL_BLOCKLIST.has(term)) return [];
  const irregular = EN_IRREGULAR_PLURALS[term];
  if (irregular) return [irregular];
  if (!term.endsWith("s") || term.endsWith("ss")) return [];
  const cands: string[] = [];
  if (term.endsWith("ies")) cands.push(term.slice(0, -3) + "y"); // babies → baby
  if (term.endsWith("es")) cands.push(term.slice(0, -2));        // boxes → box, dishes → dish
  cands.push(term.slice(0, -1));                                 // houses → house, cars → car
  return [...new Set(cands)].filter(c => c !== term && c.length >= 3);
}

// Column list shared by the English reverse-search queries (matches the fields
// read by processSearchRow; w.id is intentionally omitted — results key on file).
const EN_SEARCH_COLS =
  `w.lemma, w.pos, w.gender, w.frequency, w.plural_dominant, w.plural_form,
   w.acc_form, w.file, w.gloss_en,
   CASE WHEN w.pos = 'VERB' AND w.data LIKE '%oscillating_verb%' THEN w.data END as osc_data`;

function mapEnRow(row: Record<string, unknown>): SearchResult {
  const r = processSearchRow(row);
  r.enMatchTier = row.en_match_tier as number;
  return r;
}

/**
 * Search words by English term (via pre-built en_terms table).
 * Matches by prefix so typing "manufact" finds "manufacture".
 *
 * Plural queries are handled by a separate singular pass (see englishSingulars):
 * en_terms stores singular tokens, so "houses" also looks up "house". That pass
 * matches EXACT-only and its hits are merged into the primary results.
 *
 * Ranking tiers:
 *   0 — exact gloss_en match (the English term IS a primary translation)
 *   1 — exact en_terms match (synonym or token match)
 *   2 — prefix match only
 * Within each tier, results are ordered by word frequency.
 */
export async function searchByGlossEn(q: string): Promise<SearchResult[]> {
  const term = q.toLowerCase().trim();
  if (!term) return [];

  // --- Primary query: prefix match on the typed term (original behaviour) ---
  // Tier 0: exact gloss_en entry — "drug" matches ["drug","hashish"] but not ["drug dealer"]
  const glossExact = `%"${term}"%`;
  // Tier 1: term is the head noun in a compound gloss (last word or before parenthetical)
  //   "psychoactive drug" → trailing word before entry end
  //   "drug (substance)"  → entry-start word before parenthetical
  const glossTrailing = `% ${term}"%`;
  const glossBeforeParen = `% ${term} (%`;
  const glossStartParen = `%"${term} (%`;
  const rows = await query(
    `SELECT ${EN_SEARCH_COLS},
            CASE
              WHEN w.gloss_en LIKE ? THEN 0
              WHEN lower(w.gloss_en) LIKE ? OR lower(w.gloss_en) LIKE ?
                OR lower(w.gloss_en) LIKE ? THEN 1
              WHEN w.id IN (SELECT word_id FROM en_terms WHERE term = ?) THEN 2
              ELSE 3
            END as en_match_tier
     FROM words w
     WHERE w.id IN (SELECT word_id FROM en_terms WHERE term LIKE ? ESCAPE '\\')
     ORDER BY
       en_match_tier,
       CASE WHEN w.frequency IS NULL THEN ${UNRANKED_FREQUENCY} ELSE w.frequency END
     LIMIT ${SEARCH_RESULT_LIMIT}`,
    [glossExact, glossTrailing, glossBeforeParen, glossStartParen, term, term + "%"],
  );
  const results = rows.map(mapEnRow);

  // --- Singular pass: only when the query looks plural ---
  const singulars = englishSingulars(term);
  if (singulars.length === 0) return results;

  // Every matched row already satisfies exact en_terms membership (the WHERE), so
  // the tier is at worst 2 — no separate membership check needed in the CASE.
  const tier0 = singulars.map(() => "w.gloss_en LIKE ?").join(" OR ");
  const tier1 = singulars
    .map(() => "(lower(w.gloss_en) LIKE ? OR lower(w.gloss_en) LIKE ? OR lower(w.gloss_en) LIKE ?)")
    .join(" OR ");
  const inPlaceholders = singulars.map(() => "?").join(",");
  const sParams: unknown[] = [];
  for (const t of singulars) sParams.push(`%"${t}"%`);                          // tier 0
  for (const t of singulars) sParams.push(`% ${t}"%`, `% ${t} (%`, `%"${t} (%`); // tier 1
  sParams.push(...singulars);                                                    // WHERE IN
  const singRows = await query(
    `SELECT ${EN_SEARCH_COLS},
            CASE WHEN ${tier0} THEN 0 WHEN ${tier1} THEN 1 ELSE 2 END as en_match_tier
     FROM words w
     WHERE w.id IN (SELECT word_id FROM en_terms WHERE term IN (${inPlaceholders}))`,
    sParams,
  );

  // Merge: primary results win on duplicate files (their tier reflects the typed
  // term); then re-rank the union by tier, then frequency, and cap at the limit.
  const seen = new Set(results.map(r => r.file));
  for (const row of singRows) {
    const r = mapEnRow(row);
    if (seen.has(r.file)) continue;
    seen.add(r.file);
    r.enPlural = true;        // only reached via the singular pass — let the UI flag it
    r.enPluralQuery = term;   // the plural the user typed, for the "(pl.) houses → (pl.) …" tip
    results.push(r);
  }
  results.sort((a, b) =>
    (a.enMatchTier ?? 3) - (b.enMatchTier ?? 3) ||
    (a.frequency ?? UNRANKED_FREQUENCY) - (b.frequency ?? UNRANKED_FREQUENCY));
  return results.slice(0, SEARCH_RESULT_LIMIT);
}

/**
 * Search words by inflected form — verb conjugations and noun case forms (exact match).
 */
export async function searchByWordForm(q: string): Promise<SearchResult[]> {
  const rows = await query(
    `SELECT w.lemma, w.pos, w.gender, w.frequency, w.superlative, w.plural_dominant,
            w.plural_form, w.acc_form, w.file, w.gloss_en,
            CASE WHEN w.pos = 'VERB' AND w.data LIKE '%oscillating_verb%' THEN w.data END as osc_data
     FROM word_forms wf
     JOIN words w ON w.id = wf.word_id
     WHERE wf.form = ? COLLATE NOCASE
     ORDER BY
       CASE WHEN w.frequency IS NULL THEN ${UNRANKED_FREQUENCY} ELSE w.frequency END
     LIMIT ${SEARCH_RESULT_LIMIT}`,
    [q.toLowerCase()],
  );
  return rows.map(processSearchRow);
}

/**
 * Find the base adjective that lists the given lemma as its comparative form.
 * Used to show the comparison scale when landing on a standalone comparative entry (e.g. "besser" → gut).
 */
export async function getBaseAdjective(lemma: string): Promise<{ word: string; superlative: string | null; antonym: { word: string; negative?: boolean } | null } | null> {
  const rows = await query(
    `SELECT lemma, superlative, data FROM words WHERE pos = 'ADJECTIVE' AND lower(comparative) = lower(?) LIMIT 1`,
    [lemma],
  ) as { lemma: string; superlative: string | null; data: string | null }[];
  if (!rows.length) return null;
  let antonym: { word: string; negative?: boolean } | null = null;
  if (rows[0].data) {
    try {
      const parsed = JSON.parse(rows[0].data) as { antonym?: { word: string; negative?: boolean } | null };
      antonym = parsed.antonym ?? null;
    } catch {
      antonym = null;
    }
  }
  return {
    word: rows[0].lemma,
    superlative: rows[0].superlative || null,
    antonym,
  };
}

// ---- In-memory query caches (invalidated on DB init/download/update) ----
// Epoch guards against an in-flight pre-update query committing stale data
// after resetQueryCaches() runs; pending-entry cleanup happens inside the
// promise's own finally block so callers resuming from await/catch never
// observe a stale pending entry.
let _dbCacheEpoch = 0;
let _allLemmas: Record<string, unknown>[] | null = null;
let _allLemmasPending: { epoch: number; promise: Promise<Record<string, unknown>[]> } | null = null;
let _positiveCounterpartsCache: Map<string, { word: string; file: string }[]> | null = null;
let _positiveCounterpartsPending: {
  epoch: number;
  promise: Promise<Map<string, { word: string; file: string }[]>>;
} | null = null;

function resetQueryCaches(): void {
  _dbCacheEpoch++;
  _allLemmas = null;
  _allLemmasPending = null;
  _positiveCounterpartsCache = null;
  _positiveCounterpartsPending = null;
}

function loadPositiveCounterpartsMap(): Promise<Map<string, { word: string; file: string }[]>> {
  if (_positiveCounterpartsCache) return Promise.resolve(_positiveCounterpartsCache);
  if (_positiveCounterpartsPending && _positiveCounterpartsPending.epoch === _dbCacheEpoch) {
    return _positiveCounterpartsPending.promise;
  }
  const epoch = _dbCacheEpoch;
  const entry: {
    epoch: number;
    promise: Promise<Map<string, { word: string; file: string }[]>>;
  } = { epoch, promise: null! };
  entry.promise = (async () => {
    try {
      // Pre-filter on `"antonym":` (matches curated top-level antonym objects,
      // not `"type":"antonym"` in `related`) and verify via JSON.parse so we
      // never rely on SQLite's JSON1 extension (missing on Android 8–13).
      const rows = await query(
        `SELECT lemma, file, data FROM words WHERE pos = 'ADJECTIVE' AND data LIKE '%"antonym":%'`,
      ) as { lemma: string; file: string; data: string | null }[];
      const map = new Map<string, { word: string; file: string }[]>();
      for (const row of rows) {
        if (!row.data) continue;
        try {
          const parsed = JSON.parse(row.data) as { antonym?: { word?: string } | null };
          const key = parsed.antonym?.word?.toLowerCase();
          if (!key) continue;
          let list = map.get(key);
          if (!list) {
            list = [];
            map.set(key, list);
          }
          list.push({ word: row.lemma, file: row.file });
        } catch {
          // Ignore malformed JSON row
        }
      }
      if (_dbCacheEpoch === epoch) {
        _positiveCounterpartsCache = map;
      }
      return map;
    } finally {
      if (_positiveCounterpartsPending === entry) {
        _positiveCounterpartsPending = null;
      }
    }
  })();
  _positiveCounterpartsPending = entry;
  return entry.promise;
}

/**
 * Find all adjectives that list the given lemma as their curated antonym.
 * Returns all candidates so the caller can pick the best one based on context (e.g. word history).
 */
export async function getPositiveCounterparts(lemma: string): Promise<{ word: string; file: string }[]> {
  const map = await loadPositiveCounterpartsMap();
  return (map.get(lemma.toLowerCase()) ?? []).map((r) => ({ ...r }));
}

/**
 * Get display info for related words by their file keys.
 * Returns an array with lemma, pos, gender, file, glossEn for each.
 */
export async function getRelatedWords(fileKeys: string[]): Promise<SearchResult[]> {
  if (!fileKeys.length) return [];
  const placeholders = fileKeys.map(() => "?").join(",");
  const rows = await query(
    `SELECT lemma, pos, gender, plural_dominant, plural_form, acc_form, file, gloss_en FROM words WHERE file IN (${placeholders})`,
    fileKeys,
  );
  return rows.map(processSearchRow);
}

/**
 * Get all words, ordered by frequency.
 * Used for the initial search page listing.
 */
export async function getAllWords(): Promise<SearchResult[]> {
  const rows = await query(
    `SELECT lemma, pos, gender, frequency, plural_dominant, plural_form, acc_form, file, gloss_en
     FROM words
     ORDER BY frequency ASC`,
  );
  return rows.map(processSearchRow);
}

/**
 * Search phrases whose lemma contains ALL of the given words (whole-word match).
 * Uses ' ' || lemma || ' ' to enforce word boundaries in LIKE patterns.
 */
export async function searchPhrasesByWords(words: string[]): Promise<SearchResult[]> {
  if (words.length < PHRASE_MIN_MATCHES) return [];
  // Sum boolean matches — require at least 2 words to appear (whole-word boundary)
  const matchExprs = words.map(() => "((' ' || lower(lemma) || ' ') LIKE ? ESCAPE '\\')");
  const params = words.map(w => `% ${w.toLowerCase()} %`);
  const rows = await query(
    `SELECT lemma, pos, gender, frequency, plural_dominant, plural_form, acc_form, file, gloss_en
     FROM words
     WHERE pos = 'PHRASE' AND (${matchExprs.join(" + ")}) >= ${PHRASE_MIN_MATCHES}
     ORDER BY CASE WHEN frequency IS NULL THEN ${UNRANKED_FREQUENCY} ELSE frequency END
     LIMIT ${PHRASE_SEARCH_LIMIT}`,
    params,
  );
  return rows.map(processSearchRow);
}

// ---- Fuzzy suggestions (Levenshtein) ----

/**
 * Compute Levenshtein distance between two strings.
 */
function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function loadAllLemmas(): Promise<Record<string, unknown>[]> {
  if (_allLemmas) return Promise.resolve(_allLemmas);
  if (_allLemmasPending && _allLemmasPending.epoch === _dbCacheEpoch) {
    return _allLemmasPending.promise;
  }
  const epoch = _dbCacheEpoch;
  const entry: { epoch: number; promise: Promise<Record<string, unknown>[]> } = {
    epoch,
    promise: null!,
  };
  entry.promise = (async () => {
    try {
      const rows = await query(
        `SELECT lemma, lemma_folded, pos, gender, frequency, plural_dominant, plural_form, acc_form, file, gloss_en FROM words`,
      );
      if (_dbCacheEpoch === epoch) {
        _allLemmas = rows;
      }
      return rows;
    } finally {
      if (_allLemmasPending === entry) {
        _allLemmasPending = null;
      }
    }
  })();
  _allLemmasPending = entry;
  return entry.promise;
}

/**
 * Get spelling suggestions for a query with no results.
 * Uses Levenshtein distance against all lemmas (cached after first call).
 * Returns up to 3 matches as processSearchRow objects.
 */
export async function getSuggestions(q: string): Promise<SearchResult[]> {
  const allLemmas = await loadAllLemmas();

  const qLower = q.toLowerCase();
  const qFolded = foldUmlauts(q);
  const maxDist = q.length <= 3 ? LEVENSHTEIN_SHORT_THRESHOLD : LEVENSHTEIN_LONG_THRESHOLD;
  const scored: { row: Record<string, unknown>; dist: number }[] = [];

  for (const row of allLemmas) {
    const d = Math.min(
      levenshtein(qLower, (row.lemma as string).toLowerCase()),
      levenshtein(qFolded, row.lemma_folded as string),
    );
    if (d > 0 && d <= maxDist) {
      scored.push({ row, dist: d });
    }
  }

  scored.sort((a, b) =>
    a.dist - b.dist
    || ((a.row.frequency as number) ?? UNRANKED_FREQUENCY) - ((b.row.frequency as number) ?? UNRANKED_FREQUENCY),
  );

  return scored.slice(0, SUGGESTION_LIMIT).map((s) => processSearchRow(s.row));
}

// ---- OTA Update API ----

interface DbVersionInfo {
  version: string | null;
  builtAt: string | null;
}

/**
 * Get the current database version and build date.
 * Returns { version, builtAt } or null if DB not initialized.
 */
export async function getDbVersion(): Promise<DbVersionInfo> {
  const rows = await query("SELECT key, value FROM meta");
  const meta: Record<string, string> = {};
  for (const row of rows) meta[row.key as string] = row.value as string;
  return {
    version: meta.version || null,
    builtAt: meta.built_at || null,
  };
}

export interface UpdateInfo {
  available: boolean;
  type?: "patch" | "full";
  url?: string;
  size?: number;
  uncompressedSize?: number;
  gzUrl?: string;
  gzSize?: number;
  targetVersion?: string;
  builtAt?: string;
}

/**
 * Check for available OTA updates.
 * Returns:
 *   { available: false } — already up to date
 *   { available: true, type: 'patch', url, size } — incremental patch
 *   { available: true, type: 'full', url, size } — full DB download
 *   null — check failed (network error, etc.)
 */
export async function checkForUpdates(): Promise<UpdateInfo | null> {
  try {
    const { version: localVersion, builtAt: localBuiltAt } = await getDbVersion();
    const manifest = await fetchManifest();
    const db = manifest.db;
    if (!db) return null;

    if (db.current_version === localVersion) {
      return { available: false };
    }

    // Only offer update if manifest is genuinely newer. 30-min margin accounts
    // for concurrent CI builds where publish-data finishes after the native build.
    if (localBuiltAt && db.built_at) {
      const localTs = new Date(localBuiltAt).getTime();
      const remoteTs = new Date(db.built_at).getTime();
      if (remoteTs - localTs <= BUILD_MARGIN_MS) {
        return { available: false };
      }
    }

    // Check if a patch exists for our version (URLs are absolute)
    const patch = db.patches?.[localVersion as string];
    if (patch) {
      return {
        available: true,
        type: "patch",
        url: patch.url,
        size: patch.size,
        targetVersion: db.current_version,
        builtAt: db.built_at,
      };
    }

    // Fall back to full download (URL is absolute)
    return {
      available: true,
      type: "full",
      url: db.full_db_gz?.url || db.full_db?.url,
      size: db.full_db_gz?.size || db.full_db?.size,
      uncompressedSize: db.full_db_size,
      gzUrl: db.full_db_gz?.url,
      targetVersion: db.current_version,
      builtAt: db.built_at,
    };
  } catch {
    return null;
  }
}

interface UpdateResult {
  ok: boolean;
  error?: string;
}

/**
 * Apply an OTA update (patch or full DB replacement).
 * After applying, re-caches the updated DB bytes.
 *
 * @param {Object} update - Result from checkForUpdates() with available: true
 * @returns {{ ok: boolean, error?: string }}
 */
export async function applyUpdate(
  update: UpdateInfo,
  onProgress?: (loaded: number, total: number) => void,
  onApplying?: () => void,
): Promise<UpdateResult> {
  try {
    if (update.type === "patch") {
      // Download SQL patch (may be gzip-compressed)
      let patchSql: string;
      if (update.url!.endsWith(".gz")) {
        const bytes = await fetchGzipped(update.url!, onProgress);
        patchSql = new TextDecoder().decode(bytes);
      } else {
        const resp = await fetch(update.url!);
        if (!resp.ok) return { ok: false, error: `Download failed: ${resp.status}` };
        const total = update.size || Number(resp.headers.get("content-length")) || 0;
        patchSql = await resp.text();
        if (onProgress && total) onProgress(total, total);
      }

      // Yield to UI before heavy work
      if (onApplying) {
        onApplying();
        await new Promise((r) => setTimeout(r, UI_YIELD_DELAY_MS));
      }

      if (_isNative) {
        // Native: execute patch directly — plugin writes to disk
        await _nativeMod!.nativeExecBatch(patchSql);
      } else {
        // Web: apply patch in worker, then re-cache
        await send("exec_batch", { sql: patchSql });

        const updatedBytes = await send("serialize") as ArrayBuffer;
        await cacheWrite(updatedBytes);
        await cacheVersionWrite(update.targetVersion!);
      }
    } else if (_isNative) {
      // Native full DB replacement: download + decompress entirely in native code.
      // Avoids the ~500 MB JS memory peak from base64-encoding 128 MB through the bridge.
      const url = update.gzUrl || update.url!;

      if (onApplying) {
        onApplying();
        await new Promise((r) => setTimeout(r, UI_YIELD_DELAY_MS));
      }

      try {
        await _nativeMod!.nativeImportDatabaseFromUrl(url);
      } catch (err) {
        // The plugin keeps the old DB until the new one is complete, but make
        // sure a connection is open again so the app keeps working.
        await _nativeMod!.initNativeDb().catch(() => {});
        throw err;
      }

      // Reopen with new DB (skip bundled check — we just wrote the OTA DB)
      await _nativeMod!.initNativeDb(true);
    } else {
      // Web full DB replacement — stream to Cache API first, then load into worker.
      // Avoids holding decompressed bytes + worker copy simultaneously (~500 MB peak)
      // which crashes iOS Safari.
      const url = update.gzUrl || update.url!;
      const uncompressedSize = update.uncompressedSize || update.size || 0;

      if (supportsDecompressionStream) {
        const resp = await fetch(url);
        if (!resp.ok || !resp.body) throw new Error(`Download failed: ${resp.status}`);
        const decompressed = resp.body.pipeThrough(new DecompressionStream("gzip"));

        let loaded = 0;
        const progress = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            loaded += chunk.byteLength;
            if (onProgress && uncompressedSize) {
              onProgress(Math.min(loaded, uncompressedSize), uncompressedSize);
            }
            controller.enqueue(chunk);
          },
        });
        const tracked = decompressed.pipeThrough(progress);

        const cache = await caches.open(CACHE_NAME);
        await cache.put(DB_CACHE_KEY, new Response(tracked));
      } else {
        // Fallback: download + decompress with fflate, write to cache.
        // Scoped tightly so compressed + decompressed buffers can be GC'd
        // before we read back from cache into the worker.
        await (async () => {
          const resp = await fetch(url);
          if (!resp.ok) throw new Error(`Download failed: ${resp.status}`);
          const compressedBuf = new Uint8Array(await resp.arrayBuffer());
          if (onProgress && uncompressedSize) onProgress(uncompressedSize / 2, uncompressedSize);
          const { gunzipSync } = await import("fflate");
          const decompressed = gunzipSync(compressedBuf);
          if (onProgress && uncompressedSize) onProgress(uncompressedSize, uncompressedSize);
          await cacheWrite(decompressed.buffer as ArrayBuffer);
        })();
      }

      await cacheVersionWrite(update.targetVersion!);

      if (onApplying) {
        onApplying();
        await new Promise((r) => setTimeout(r, UI_YIELD_DELAY_MS));
      }

      // Read cached bytes back into worker (only ~232 MB in memory at a time)
      const bytes = await cacheRead();
      if (!bytes) throw new Error("Cache write failed");
      await send("init", { bytes }, [bytes]);
    }

    // Clear in-memory caches so queries pick up new data
    resetQueryCaches();

    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// ---- Vite HMR: preserve DB worker across hot reloads ----
if (import.meta.hot) {
  import.meta.hot.accept();
  import.meta.hot.dispose(() => {
    import.meta.hot!.data.worker = worker;
    import.meta.hot!.data.nextId = nextId;
    import.meta.hot!.data.pending = pending;
  });
}
