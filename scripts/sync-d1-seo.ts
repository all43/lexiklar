/**
 * Incrementally sync Lexiklar's local SQLite dictionary (`data/lexiklar.db`)
 * to Cloudflare D1 (`lexiklar-seo`) for edge SSR word pages, hubs, and sitemaps.
 *
 * Only upserts words whose content or displayed examples changed, and deletes
 * removed words. Self-healing: compares directly against D1's current (file, hash)
 * state so an empty or out-of-sync D1 database is automatically brought up to date.
 *
 * Usage:
 *   npx tsx scripts/sync-d1-seo.ts --local                  # sync to local wrangler D1
 *   npx tsx scripts/sync-d1-seo.ts --remote                 # incremental sync to production D1
 *   npx tsx scripts/sync-d1-seo.ts --remote --dry-run       # preview diff without writing
 *   npx tsx scripts/sync-d1-seo.ts --local --limit 50       # test sync on 50 words
 */

import Database from "better-sqlite3";
import { createHash } from "crypto";
import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { intArg, stringArg } from "./lib/cli.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DB_PATH = join(ROOT, "data", "lexiklar.db");
const DEFAULT_D1_NAME = "lexiklar-seo";
const MAX_BATCH_STATEMENTS = 250;
const MAX_BATCH_BYTES = 1_500_000;

export interface LocalWordRow {
  file: string;
  lemma: string;
  pos: string;
  gender: string | null;
  frequency: number | null;
  gloss_en: string | null;
  data: string;
  hash: string;
}

export interface LocalExampleRow {
  id: string;
  data: string;
  hash: string;
}

export interface SeoSyncRow {
  file: string;
  lemma: string;
  pos: string;
  gender: string | null;
  article: string | null;
  frequency: number | null;
  gloss_en: string | null;
  has_false_friend: 0 | 1;
  has_confusable: 0 | 1;
  data: string;
  examples: string;
  hash: string;
}

export interface SeoDiff {
  toUpsert: SeoSyncRow[];
  toDelete: string[];
  unchanged: number;
}

function sqlStr(val: string | null | undefined): string {
  if (val == null) return "NULL";
  return `'${val.replace(/'/g, "''")}'`;
}

function sqlNum(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return "NULL";
  return String(val);
}

/**
 * Build a self-contained SEO row (with up to 3 examples per sense embedded)
 * and compute a combined content hash covering both word data and examples.
 */
export function computeSeoRow(
  word: LocalWordRow,
  exampleMap: Map<string, LocalExampleRow>,
): SeoSyncRow {
  const parsed = JSON.parse(word.data) as Record<string, unknown>;
  const senses = (parsed.senses as { example_ids?: string[] }[] | undefined) || [];

  const embeddedExamples: Record<string, Record<string, unknown>> = {};
  const exampleHashParts: string[] = [];

  for (const s of senses) {
    for (const id of (s.example_ids || []).slice(0, 3)) {
      if (embeddedExamples[id]) continue;
      const exRow = exampleMap.get(id);
      if (!exRow) continue;
      const exData = JSON.parse(exRow.data) as Record<string, unknown>;
      embeddedExamples[id] = {
        text: exData.text,
        text_linked: exData.text_linked,
        translation: exData.translation,
      };
      exampleHashParts.push(`${id}:${exRow.hash}`);
    }
  }

  exampleHashParts.sort();
  const combinedHash = createHash("sha256")
    .update(word.hash)
    .update("\n")
    .update(exampleHashParts.join(","))
    .digest("hex")
    .slice(0, 16);

  const article = typeof parsed.article === "string" && parsed.article.length > 0 ? parsed.article : null;
  const hasFalseFriend: 0 | 1 = parsed.false_friend_en ? 1 : 0;
  const hasConfusable: 0 | 1 = parsed.confusable_pairs ? 1 : 0;

  return {
    file: word.file,
    lemma: word.lemma,
    pos: word.pos,
    gender: word.gender,
    article,
    frequency: word.frequency,
    gloss_en: word.gloss_en,
    has_false_friend: hasFalseFriend,
    has_confusable: hasConfusable,
    data: word.data,
    examples: JSON.stringify(embeddedExamples),
    hash: combinedHash,
  };
}

/**
 * `allowDeletes: false` must be used whenever `localRows` is only a subset of the
 * dictionary (e.g. `--limit`), otherwise every remote row outside the subset is deleted.
 */
export function computeSeoDiff(
  localRows: SeoSyncRow[],
  remoteHashes: Map<string, string>,
  { allowDeletes = true }: { allowDeletes?: boolean } = {},
): SeoDiff {
  const toUpsert: SeoSyncRow[] = [];
  const localFiles = new Set<string>();
  let unchanged = 0;

  for (const row of localRows) {
    localFiles.add(row.file);
    if (remoteHashes.get(row.file) === row.hash) {
      unchanged++;
    } else {
      toUpsert.push(row);
    }
  }

  const toDelete: string[] = [];
  for (const remoteFile of allowDeletes ? remoteHashes.keys() : []) {
    if (!localFiles.has(remoteFile)) {
      toDelete.push(remoteFile);
    }
  }

  return { toUpsert, toDelete, unchanged };
}

export function buildSyncSqlBatches(
  diff: SeoDiff,
  meta: { dbVersion: string; syncedAt: string },
  maxStatements = MAX_BATCH_STATEMENTS,
  maxBytes = MAX_BATCH_BYTES,
): string[] {
  const statements: string[] = [];

  for (const file of diff.toDelete) {
    statements.push(`DELETE FROM seo_words WHERE file = ${sqlStr(file)};`);
  }

  for (const r of diff.toUpsert) {
    statements.push(
      `INSERT OR REPLACE INTO seo_words (file, lemma, pos, gender, article, frequency, gloss_en, has_false_friend, has_confusable, data, examples, hash) VALUES (${sqlStr(r.file)}, ${sqlStr(r.lemma)}, ${sqlStr(r.pos)}, ${sqlStr(r.gender)}, ${sqlStr(r.article)}, ${sqlNum(r.frequency)}, ${sqlStr(r.gloss_en)}, ${r.has_false_friend}, ${r.has_confusable}, ${sqlStr(r.data)}, ${sqlStr(r.examples)}, ${sqlStr(r.hash)});`,
    );
  }

  statements.push(
    `INSERT OR REPLACE INTO seo_meta (key, value) VALUES ('db_version', ${sqlStr(meta.dbVersion)});`,
    `INSERT OR REPLACE INTO seo_meta (key, value) VALUES ('synced_at', ${sqlStr(meta.syncedAt)});`,
  );

  const batches: string[] = [];
  let current: string[] = [];
  let currentBytes = 0;

  for (const stmt of statements) {
    const stmtBytes = Buffer.byteLength(stmt, "utf-8") + 1;
    if (
      current.length > 0 &&
      (current.length >= maxStatements || currentBytes + stmtBytes > maxBytes)
    ) {
      batches.push(current.join("\n"));
      current = [];
      currentBytes = 0;
    }
    current.push(stmt);
    currentBytes += stmtBytes;
  }

  if (current.length > 0) {
    batches.push(current.join("\n"));
  }

  return batches;
}

function runWrangler(args: string[]): string {
  return execFileSync("npx", ["wrangler", ...args], {
    cwd: ROOT,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function fetchRemoteHashes(d1Name: string, targetFlag: "--remote" | "--local"): Map<string, string> {
  const raw = runWrangler([
    "d1",
    "execute",
    d1Name,
    targetFlag,
    "--command",
    "SELECT file, hash FROM seo_words",
    "--json",
  ]);

  const parsed = JSON.parse(raw) as { results?: { file: string; hash: string }[] }[];
  const rows = parsed[0]?.results || [];
  const map = new Map<string, string>();
  for (const r of rows) {
    map.set(r.file, r.hash);
  }
  return map;
}

async function main() {
  const args = process.argv.slice(2);
  const isRemote = args.includes("--remote");
  const targetFlag: "--remote" | "--local" = isRemote ? "--remote" : "--local";
  const d1Name = stringArg(args, "--db") ?? DEFAULT_D1_NAME;
  const dbPath = stringArg(args, "--sqlite") ?? DEFAULT_DB_PATH;
  const fullSync = args.includes("--full");
  const dryRun = args.includes("--dry-run");
  const limit = intArg(args, "--limit", 0);

  if (!existsSync(dbPath)) {
    console.error(`Local SQLite DB not found at ${dbPath}. Run 'pnpm run build-index' first.`);
    process.exit(1);
  }

  console.log(`=== Syncing SEO data to D1 (${d1Name}, ${targetFlag}) ===`);
  const db = new Database(dbPath, { readonly: true });

  const dbVersionRow = db
    .prepare("SELECT value FROM meta WHERE key = 'version'")
    .get() as { value: string } | undefined;
  const dbVersion = dbVersionRow?.value || "unknown";

  const wordSql = limit > 0
    ? `SELECT file, lemma, pos, gender, frequency, gloss_en, data, hash FROM words LIMIT ${limit}`
    : "SELECT file, lemma, pos, gender, frequency, gloss_en, data, hash FROM words";
  const wordRows = db.prepare(wordSql).all() as LocalWordRow[];

  // Collect needed example IDs (up to 3 per sense)
  const exIds = new Set<string>();
  for (const w of wordRows) {
    try {
      const parsed = JSON.parse(w.data) as { senses?: { example_ids?: string[] }[] };
      for (const s of parsed.senses || []) {
        for (const id of (s.example_ids || []).slice(0, 3)) {
          exIds.add(id);
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }

  const exampleMap = new Map<string, LocalExampleRow>();
  const allExIds = Array.from(exIds);
  for (let i = 0; i < allExIds.length; i += 900) {
    const chunk = allExIds.slice(i, i + 900);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = db
      .prepare(`SELECT id, data, hash FROM examples WHERE id IN (${placeholders})`)
      .all(...chunk) as LocalExampleRow[];
    for (const r of rows) {
      exampleMap.set(r.id, r);
    }
  }

  const localSeoRows = wordRows.map((w) => computeSeoRow(w, exampleMap));
  db.close();

  console.log(`Prepared ${localSeoRows.length} local SEO rows (DB version: ${dbVersion}).`);

  let remoteHashes = new Map<string, string>();
  if (!fullSync) {
    console.log(`Fetching existing hashes from D1 (${d1Name})...`);
    remoteHashes = fetchRemoteHashes(d1Name, targetFlag);
    console.log(`Found ${remoteHashes.size} existing rows in D1.`);
  }

  // A --limit run only sees a subset of local words: never treat the rest as removed.
  if (limit > 0) {
    console.log(`--limit ${limit}: partial sync, remote deletions are disabled.`);
  }
  const diff = computeSeoDiff(localSeoRows, remoteHashes, { allowDeletes: limit === 0 });
  console.log(
    `Diff: ${diff.toUpsert.length} to upsert, ${diff.toDelete.length} to delete, ${diff.unchanged} unchanged.`,
  );

  if (diff.toUpsert.length === 0 && diff.toDelete.length === 0) {
    console.log("D1 SEO database is already up to date.");
    return;
  }

  const batches = buildSyncSqlBatches(diff, {
    dbVersion,
    syncedAt: new Date().toISOString(),
  });
  console.log(`Generated ${batches.length} SQL batch(es).`);

  if (dryRun) {
    console.log("Dry run — skipping D1 execution.");
    return;
  }

  const tmpDir = mkdtempSync(join(tmpdir(), "lexiklar-d1-sync-"));
  try {
    for (let i = 0; i < batches.length; i++) {
      const batchFile = join(tmpDir, `batch-${String(i + 1).padStart(4, "0")}.sql`);
      writeFileSync(batchFile, batches[i], "utf-8");
      runWrangler(["d1", "execute", d1Name, targetFlag, "--file", batchFile, "--yes"]);
      if ((i + 1) % 10 === 0 || i + 1 === batches.length) {
        console.log(`  Executed batch ${i + 1} / ${batches.length}`);
      }
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("D1 SEO sync completed successfully.");
}

// Only execute CLI when run directly (not when imported by unit tests)
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((err) => {
    console.error("D1 SEO sync failed:", err);
    process.exit(1);
  });
}
