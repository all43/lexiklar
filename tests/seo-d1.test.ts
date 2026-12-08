import { describe, it, expect } from "vitest";
import {
  encodeWordPath,
  formatGlossEn,
  renderDirectoryIndex,
  renderPosDirectoryPage,
  renderSitemapIndex,
  renderSitemapUrlSet,
  renderWordPage,
  type SeoWordRow,
} from "../src/seo/renderer.js";
import { detectSeoLocale, parseAcceptLanguage } from "../src/seo/i18n.js";
import { WEB_DB_CACHE_KEY, WEB_DB_CACHE_NAME } from "../src/utils/db-paths.js";
import { readFileSync } from "fs";
import {
  buildSyncSqlBatches,
  computeSeoDiff,
  computeSeoRow,
  type LocalExampleRow,
  type LocalWordRow,
} from "../scripts/sync-d1-seo.js";

describe("SEO renderer", () => {
  it("encodes umlauts and special characters per path segment", () => {
    expect(encodeWordPath("nouns/Ärger")).toBe("nouns/%C3%84rger");
    expect(encodeWordPath("phrases/auf einmal")).toBe("phrases/auf%20einmal");
  });

  it("renders a noun word page with canonical URL, declension table, and linked examples", () => {
    const row: SeoWordRow = {
      file: "nouns/Ärger",
      lemma: "Ärger",
      pos: "NOUN",
      gender: "M",
      article: "der",
      frequency: 420,
      gloss_en: "trouble, anger",
      data: JSON.stringify({
        word: "Ärger",
        article: "der",
        gender: "M",
        plural_form: "—",
        case_forms: {
          singular: { nom: "Ärger", acc: "Ärger", dat: "Ärger", gen: "Ärgers" },
        },
        senses: [
          {
            gloss_en: "trouble, anger",
            gloss: "Unmut, Verdruss",
            example_ids: ["ex1"],
          },
        ],
      }),
      examples: JSON.stringify({
        ex1: {
          text: "Das macht nur Ärger.",
          text_linked: "Das [[macht|verbs/machen#1]] nur [[Ärger|nouns/Ärger#1]].",
          translation: "That only causes trouble.",
        },
      }),
    };

    const html = renderWordPage(row, "en");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<link rel="canonical" href="https://lexiklar.app/word/nouns/%C3%84rger/">');
    expect(html).toContain("der Ärger: Meaning, Gender &amp; Declension (German) | Lexiklar");
    expect(html).toContain("Meanings &amp; Translations");
    expect(html).not.toContain("Bedeutungen &amp; Übersetzungen");
    expect(html).not.toContain("Startseite");
    expect(html).toContain("Ärgers");
    expect(html).toContain('href="/word/verbs/machen/"');
    expect(html).toContain('href="/word/nouns/%C3%84rger/"');
    expect(html).toContain("That only causes trouble.");
    expect(html).toContain('<span class="badge badge-freq">#420</span>');
    expect(html).toContain('caches.has("lexiklar-db-v1")');
    expect(html).toContain('c.match("/cache/lexiklar.db")');
    expect(html).toContain("lexiklar_offline=1");
    expect(html).not.toContain("lexiklar-db-version");

    const htmlDe = renderWordPage(row, "de");
    expect(htmlDe).toContain('<html lang="de">');
    expect(htmlDe).toContain("Bedeutungen &amp; Übersetzungen");
    expect(htmlDe).toContain("Startseite");
    expect(htmlDe).toContain("App öffnen");
    expect(htmlDe).not.toContain("Meanings &amp; Translations");
    expect(htmlDe).not.toContain("Web Offline Mode");
  });

  it("escapes HTML-special characters in the plain text of linked examples", () => {
    const row: SeoWordRow = {
      file: "verbs/erhalten",
      lemma: "erhalten",
      pos: "VERB",
      gender: null,
      article: null,
      frequency: null,
      gloss_en: null,
      data: JSON.stringify({ word: "erhalten", senses: [{ gloss_en: "preserve", example_ids: ["ex1"] }] }),
      examples: JSON.stringify({
        ex1: { text_linked: "sum, eō (it <it< *h) & <[[Feuer|nouns/Feuer#3]] Ihrer Wahl> [[erhalten|verbs/erhalten#2]]." },
      }),
    };
    const html = renderWordPage(row, "en");
    expect(html).toContain(
      'sum, eō (it &lt;it&lt; *h) &amp; &lt;<a href="/word/nouns/Feuer/" class="example-word-link">Feuer</a> Ihrer Wahl&gt; <a href="/word/verbs/erhalten/" class="example-word-link">erhalten</a>.',
    );
    expect(html).not.toContain("<it<");
  });

  it("detects locale from query param, cookie, Accept-Language, and defaults to en", () => {
    expect(detectSeoLocale(new Request("https://lexiklar.app/word/nouns/Tisch/"))).toEqual({
      locale: "en",
      fromQuery: false,
    });
    expect(
      detectSeoLocale(
        new Request("https://lexiklar.app/word/nouns/Tisch/", {
          headers: { "Accept-Language": "de-DE,de;q=0.9,en;q=0.8" },
        }),
      ),
    ).toEqual({ locale: "de", fromQuery: false });
    expect(
      detectSeoLocale(
        new Request("https://lexiklar.app/word/nouns/Tisch/", {
          headers: {
            "Accept-Language": "en-US,en;q=0.9",
            Cookie: "foo=1; lexiklar_lang=de",
          },
        }),
      ),
    ).toEqual({ locale: "de", fromQuery: false });
    expect(
      detectSeoLocale(
        new Request("https://lexiklar.app/word/nouns/Tisch/?lang=en", {
          headers: { Cookie: "lexiklar_lang=de" },
        }),
      ),
    ).toEqual({ locale: "en", fromQuery: true });
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9,en;q=0.8,de;q=0.5")).toBe("en");
  });

  it("renders paginated POS directory pages", () => {
    const html = renderPosDirectoryPage(
      "PROPER NOUN",
      [{ lemma: "Berlin", file: "proper-nouns/Berlin", gloss_en: "capital of Germany" }],
      450,
      2,
      200,
    );
    expect(html).toContain('<link rel="canonical" href="https://lexiklar.app/words/proper-noun/?page=2">');
    expect(html).toContain("Page 2 of 3");
    expect(html).toContain('href="/words/proper-noun/"');
    expect(html).toContain('href="/words/proper-noun/?page=3"');
  });

  it("matches NounDeclension.vue for plural-only, singular-only, and alternative case forms", () => {
    const pluralOnly: SeoWordRow = {
      file: "nouns/Leute",
      lemma: "Leute",
      pos: "NOUN",
      gender: null,
      article: "die",
      frequency: 200,
      gloss_en: '["people"]',
      data: JSON.stringify({
        word: "Leute",
        article: "die",
        is_plural_only: true,
        case_forms: { plural: { nom: "Leute", acc: "Leute", dat: "Leuten", gen: "Leute" } },
        senses: [{ gloss_en: "people" }],
      }),
      examples: "{}",
    };
    const pluralHtml = renderWordPage(pluralOnly, "en");
    expect(pluralHtml).not.toContain('<th scope="col">Singular</th>');
    expect(pluralHtml).toContain("Leuten");

    const singularOnly: SeoWordRow = {
      file: "nouns/Milch",
      lemma: "Milch",
      pos: "NOUN",
      gender: "F",
      article: "die",
      frequency: 500,
      gloss_en: '["milk"]',
      data: JSON.stringify({
        word: "Milch",
        article: "die",
        gender: "F",
        is_singular_only: true,
        case_forms: { singular: { nom: "Milch", acc: "Milch", dat: "Milch", gen: "Milch" } },
        case_forms_alt: { singular: { gen: ["Milches"] } },
        senses: [{ gloss_en: "milk" }],
      }),
      examples: "{}",
    };
    const sgHtml = renderWordPage(singularOnly, "en");
    expect(sgHtml).toContain("<td>—</td>");
    expect(sgHtml).not.toContain("die</span> —");
    expect(sgHtml).toContain("Milch / Milches");
  });

  it("matches VerbConjugation.vue for auxiliary=both, reflexive, and separable zu-infinitive", () => {
    const verbRow: SeoWordRow = {
      file: "verbs/anfahren",
      lemma: "anfahren",
      pos: "VERB",
      gender: null,
      article: null,
      frequency: 900,
      gloss_en: '["drive off"]',
      data: JSON.stringify({
        word: "anfahren",
        auxiliary: "both",
        separable: true,
        prefix: "an",
        reflexive: "optional",
        conjugation: {
          present: { ich: "fahre an" },
          preterite: { ich: "fuhr an" },
          participle2: "angefahren",
        },
        senses: [{ gloss_en: "drive off" }],
      }),
      examples: "{}",
    };
    const html = renderWordPage(verbRow, "en");
    expect(html).toContain("with sein/haben");
    expect(html).not.toContain("with both");
    expect(html).toContain("sich (opt.)");
    expect(html).toContain("anzufahren");
  });

  it("preserves -en adjective stems and omits declension for indeclinable adjectives", () => {
    const adjRow: SeoWordRow = {
      file: "adjectives/abgeschlossen",
      lemma: "abgeschlossen",
      pos: "ADJECTIVE",
      gender: null,
      article: null,
      frequency: 1200,
      gloss_en: '["completed"]',
      data: JSON.stringify({
        word: "abgeschlossen",
        declension_regular: true,
        declension_stem: "abgeschlossen",
        senses: [{ gloss_en: "completed" }],
      }),
      examples: "{}",
    };
    const html = renderWordPage(adjRow, "en");
    expect(html).toContain('abgeschlossen<span class="decl-ending">e</span>');
    expect(html).toContain('abgeschlossen<span class="decl-ending">en</span>');
    expect(html).not.toContain('abgeschloss<span class="decl-ending">e</span>');

    const indeclHtml = renderWordPage(
      { ...adjRow, data: JSON.stringify({ word: "lila", is_indeclinable: true, senses: [] }) },
      "en",
    );
    expect(indeclHtml).not.toContain('<table class="grammar-table"');
  });

  it("formats JSON-array gloss_en values cleanly and falls back for plain strings", () => {
    expect(formatGlossEn('["first","firstly","a","b"]')).toBe("first, firstly, a");
    expect(formatGlossEn("table")).toBe("table");
    expect(formatGlossEn(null)).toBe("");
  });

  it("renders directory index and sitemaps", () => {
    const dir = renderDirectoryIndex(
      [{ pos: "NOUN", count: 10000 }],
      [{ lemma: "Tisch", file: "nouns/Tisch", gloss_en: '["table","desk"]', article: "der" }],
    );
    expect(dir).toContain('href="/words/noun/"');
    expect(dir).toContain('href="/word/nouns/Tisch/"');
    expect(dir).toContain("table, desk");
    expect(dir).toContain('id="searchDropdown"');

    const indexXml = renderSitemapIndex("2026-12-08");
    expect(indexXml).toContain("https://lexiklar.app/sitemap-nouns.xml");
    expect(indexXml).toContain("<lastmod>2026-12-08</lastmod>");

    const setXml = renderSitemapUrlSet(
      [{ loc: "https://lexiklar.app/word/nouns/Tisch/", priority: "0.8", changefreq: "monthly" }],
      "2026-12-08",
    );
    expect(setXml).toContain("<loc>https://lexiklar.app/word/nouns/Tisch/</loc>");
  });
});

describe("service worker /word/ route", () => {
  it("checks the same offline DB cache name and key as db.ts", () => {
    // The SW handler in vite.config.ts is serialized by Workbox, so it inlines these literals.
    const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf-8");
    expect(config).toContain(`caches.has('${WEB_DB_CACHE_NAME}')`);
    expect(config).toContain(`caches.open('${WEB_DB_CACHE_NAME}')`);
    expect(config).toContain(`dbCache.match('${WEB_DB_CACHE_KEY}')`);
  });
});

describe("D1 SEO incremental sync helpers", () => {
  const baseWord: LocalWordRow = {
    file: "nouns/Tisch",
    lemma: "Tisch",
    pos: "NOUN",
    gender: "M",
    frequency: 300,
    gloss_en: "table",
    data: JSON.stringify({
      word: "Tisch",
      article: "der",
      gender: "M",
      senses: [{ gloss_en: "table", example_ids: ["e1", "e2", "e3", "e4"] }],
    }),
    hash: "wordhash1",
  };

  const makeExamples = (e1Hash = "eh1"): Map<string, LocalExampleRow> =>
    new Map([
      ["e1", { id: "e1", data: JSON.stringify({ text: "Am Tisch.", translation: "At the table." }), hash: e1Hash }],
      ["e2", { id: "e2", data: JSON.stringify({ text: "Zweiter Satz." }), hash: "eh2" }],
      ["e3", { id: "e3", data: JSON.stringify({ text: "Dritter Satz." }), hash: "eh3" }],
      ["e4", { id: "e4", data: JSON.stringify({ text: "Vierter Satz (excluded)." }), hash: "eh4" }],
    ]);

  it("embeds at most 3 examples per sense and changes hash when an example changes", () => {
    const row1 = computeSeoRow(baseWord, makeExamples("eh1"));
    const row2 = computeSeoRow(baseWord, makeExamples("eh1-changed"));

    const embedded = JSON.parse(row1.examples) as Record<string, unknown>;
    expect(Object.keys(embedded)).toEqual(["e1", "e2", "e3"]);
    expect(row1.article).toBe("der");
    expect(row1.hash).not.toBe(row2.hash);
  });

  it("computes minimal upsert and delete diffs", () => {
    const rowA = computeSeoRow(baseWord, makeExamples());
    const rowB = computeSeoRow({ ...baseWord, file: "verbs/gehen", lemma: "gehen", pos: "VERB", hash: "h2" }, makeExamples());

    const remote = new Map<string, string>([
      ["nouns/Tisch", rowA.hash], // unchanged
      ["verbs/gehen", "stale-hash"], // changed
      ["nouns/Removed", "old-hash"], // deleted
    ]);

    const diff = computeSeoDiff([rowA, rowB], remote);
    expect(diff.unchanged).toBe(1);
    expect(diff.toUpsert.map((r) => r.file)).toEqual(["verbs/gehen"]);
    expect(diff.toDelete).toEqual(["nouns/Removed"]);
  });

  it("never deletes remote rows on a partial (--limit) sync", () => {
    const rowA = computeSeoRow(baseWord, makeExamples());
    const remote = new Map<string, string>([
      ["nouns/Tisch", "stale-hash"],
      ["verbs/gehen", "other-hash"],
    ]);
    const diff = computeSeoDiff([rowA], remote, { allowDeletes: false });
    expect(diff.toUpsert.map((r) => r.file)).toEqual(["nouns/Tisch"]);
    expect(diff.toDelete).toEqual([]);
  });

  it("generates escaped SQL batches respecting statement limits", () => {
    const rowWithQuote = computeSeoRow(
      { ...baseWord, gloss_en: "man's table" },
      makeExamples(),
    );
    const batches = buildSyncSqlBatches(
      { toUpsert: [rowWithQuote], toDelete: ["nouns/O'Neill"], unchanged: 0 },
      { dbVersion: "v1", syncedAt: "2026-12-08T00:00:00Z" },
      2,
    );

    expect(batches.length).toBe(2);
    expect(batches.join("\n")).toContain("'man''s table'");
    expect(batches.join("\n")).toContain("'nouns/O''Neill'");
    expect(batches.join("\n")).toContain("'db_version', 'v1'");
  });
});
