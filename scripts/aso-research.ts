/**
 * Free keyword research for the App Store, without paid ASO tools.
 *
 * Signals per term:
 * - App Store popularity proxy: shortest prefix at which Apple's search
 *   autocomplete suggests the exact term. A term suggested after 3 typed
 *   characters is searched far more often than one that needs the full string.
 *   Score = 100 × (1 − (prefix − 1) / length); 0 if never suggested.
 * - Google web popularity proxy: the same walk against Google autocomplete.
 *   Web demand for the concept, not app-store volume.
 * - Competition: top-10 median rating count from the iTunes Search API, and
 *   Lexiklar's position in those results (an approximation of store ranking).
 *
 * Usage:
 *   npx tsx scripts/aso-research.ts --country de
 *   npx tsx scripts/aso-research.ts --country us --terms "german dictionary,der die das"
 *   npx tsx scripts/aso-research.ts --country de --no-google
 *   npx tsx scripts/aso-research.ts --country us --discover "german ,der die das "
 *
 * Terms default to config/aso-terms.json. Reports go to reports/.
 */

import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { stringArg, intArg } from "./lib/cli.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEXIKLAR_ID = 6761269667;

// Storefront id + language id for the X-Apple-Store-Front header
const STOREFRONTS: Record<string, { front: string; hl: string; gl: string }> = {
  us: { front: "143441-1,29", hl: "en", gl: "us" },
  gb: { front: "143444-2,29", hl: "en", gl: "gb" },
  de: { front: "143443-4,29", hl: "de", gl: "de" },
};

const args = process.argv.slice(2);
const country = (stringArg(args, "--country") ?? "us").toLowerCase();
const store = STOREFRONTS[country];
if (!store) {
  console.error(`Unknown --country ${country}. Use one of: ${Object.keys(STOREFRONTS).join(", ")}`);
  process.exit(1);
}
const useGoogle = !args.includes("--no-google");
const delayMs = intArg(args, "--delay", 150);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchText(url: string, headers: Record<string, string> = {}): Promise<string> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.text();
    if (res.status !== 429 && res.status < 500) throw new Error(`${res.status} ${url}`);
    await sleep(2000 * 2 ** attempt);
  }
  throw new Error(`Gave up after retries: ${url}`);
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

async function appleHints(term: string): Promise<string[]> {
  const url = `https://search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints?clientApplication=Software&term=${encodeURIComponent(term)}`;
  const xml = await fetchText(url, { "X-Apple-Store-Front": store.front });
  await sleep(delayMs);
  return [...xml.matchAll(/<key>term<\/key>\s*<string>(.*?)<\/string>/g)].map((m) => decodeXml(m[1]).toLowerCase());
}

async function googleHints(term: string): Promise<string[]> {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&hl=${store.hl}&gl=${store.gl}&q=${encodeURIComponent(term)}`;
  const json = JSON.parse(await fetchText(url));
  await sleep(delayMs);
  return (json[1] as string[]).map((s) => s.toLowerCase());
}

interface PrefixResult {
  prefix: number | null; // characters typed before the term was suggested
  position: number | null; // 1-based position in the suggestion list at that prefix
  score: number;
}

/** Walk prefixes from 2 chars upward until the exact term is suggested. */
async function prefixWalk(term: string, hints: (q: string) => Promise<string[]>): Promise<PrefixResult> {
  const t = term.toLowerCase();
  for (let len = Math.min(2, t.length); len <= t.length; len++) {
    const q = t.slice(0, len);
    if (q.endsWith(" ")) continue;
    const idx = (await hints(q)).indexOf(t);
    if (idx >= 0) {
      return { prefix: len, position: idx + 1, score: Math.round(100 * (1 - (len - 1) / t.length)) };
    }
  }
  return { prefix: null, position: null, score: 0 };
}

interface Competition {
  results: number;
  medianTop10Ratings: number;
  lexiklarRank: number | null;
  top3: string[];
}

async function competition(term: string): Promise<Competition> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${country}&entity=software&limit=200`;
  const json = JSON.parse(await fetchText(url));
  await sleep(delayMs);
  const apps = json.results as { trackId: number; trackName: string; userRatingCount?: number }[];
  const ratings = apps.slice(0, 10).map((a) => a.userRatingCount ?? 0).sort((a, b) => a - b);
  const rank = apps.findIndex((a) => a.trackId === LEXIKLAR_ID);
  return {
    results: apps.length,
    medianTop10Ratings: ratings.length ? ratings[Math.floor(ratings.length / 2)] : 0,
    lexiklarRank: rank >= 0 ? rank + 1 : null,
    top3: apps.slice(0, 3).map((a) => a.trackName),
  };
}

/** Expand seeds with a–z to list what people actually type after them. */
async function discover(seeds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const seed of seeds) {
    const found = new Set<string>(await appleHints(seed.trim()));
    for (const c of "abcdefghijklmnopqrstuvwxyz") for (const h of await appleHints(seed + c)) found.add(h);
    out.set(seed, [...found].sort());
  }
  return out;
}

async function main() {
  const ts = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  mkdirSync(join(ROOT, "reports"), { recursive: true });

  const discoverArg = stringArg(args, "--discover");
  if (discoverArg) {
    const lines = [`# App Store autocomplete discovery (${country.toUpperCase()}, ${ts})`, ""];
    for (const [seed, hints] of await discover(discoverArg.split(","))) {
      lines.push(`## "${seed}" (${hints.length})`, "", ...hints.map((h) => `- ${h}`), "");
      console.log(`\n"${seed}": ${hints.join(" · ")}`);
    }
    const file = join(ROOT, "reports", `aso-discover-${country}-${ts}.md`);
    writeFileSync(file, lines.join("\n"));
    console.log(`\nReport: ${file}`);
    return;
  }

  const termsArg = stringArg(args, "--terms");
  const terms = termsArg
    ? termsArg.split(",").map((t) => t.trim()).filter(Boolean)
    : (JSON.parse(readFileSync(join(ROOT, "config", "aso-terms.json"), "utf-8"))[country] as string[]);

  const rows: string[] = [];
  for (const term of terms) {
    const apple = await prefixWalk(term, appleHints);
    const google = useGoogle ? await prefixWalk(term, googleHints) : null;
    const comp = await competition(term);
    const row = [
      term,
      apple.score,
      apple.prefix ?? "–",
      google ? google.score : "",
      comp.results,
      comp.medianTop10Ratings,
      comp.lexiklarRank ?? "–",
      comp.top3.join(" / "),
    ];
    rows.push(`| ${row.join(" | ")} |`);
    console.log(`${term.padEnd(28)} store ${String(apple.score).padStart(3)}  web ${String(google?.score ?? "").padStart(3)}  apps ${String(comp.results).padStart(3)}  medRatings ${String(comp.medianTop10Ratings).padStart(6)}  lexiklar ${comp.lexiklarRank ?? "–"}`);
  }

  const header = [
    `# App Store keyword research (${country.toUpperCase()}, ${ts})`,
    "",
    "Store/Web score: 100 × (1 − (prefix − 1) / length) from Apple / Google autocomplete; 0 = never suggested.",
    "Apps: iTunes Search API results (max 200). Median ratings: top-10 results. Lexiklar: position in those results.",
    "",
    "| Term | Store | Prefix | Web | Apps | Median ratings top 10 | Lexiklar | Top 3 |",
    "|---|---|---|---|---|---|---|---|",
  ];
  const file = join(ROOT, "reports", `aso-research-${country}-${ts}.md`);
  writeFileSync(file, [...header, ...rows, ""].join("\n"));
  console.log(`\nReport: ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
