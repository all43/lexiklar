/**
 * Pure HTML & XML renderers for Lexiklar SEO pages (words, directory hubs, sitemaps).
 *
 * Shared between Cloudflare Pages Functions (edge SSR backed by D1) and unit tests.
 * Zero Node.js built-in imports so it runs cleanly in the Cloudflare Workers runtime.
 */

import { getSeoStrings, seoPrefix, seoUrlPath, type SeoLocale, type SeoStrings } from "./i18n.js";
import adjEndings from "../../data/rules/adj-endings.json" with { type: "json" };
import {
  PLURAL_ARTICLES,
  VERB_PERSONS,
  getAdjectiveForm,
  getAdjectiveStem,
  getNounCaseForms,
  getSingularArticles,
  getVerbAuxLabel,
  getVerbReflexiveLabel,
  getVerbZuInfinitive,
  nounHasPlural,
  nounHasSingular,
  type AdjGender,
  type CaseKey,
} from "../utils/grammar-display.js";
import type { AdjEndingsTable, AdjectiveWord, NounWord, VerbWord } from "../../types/word.js";
import { OFFLINE_MARKER_COOKIE, WEB_DB_CACHE_KEY, WEB_DB_CACHE_NAME } from "../utils/db-paths.js";

const TYPED_ADJ_ENDINGS = adjEndings as AdjEndingsTable;

export const BASE_URL = "https://lexiklar.app";

export interface SeoWordRow {
  file: string;
  lemma: string;
  pos: string;
  gender: string | null;
  article: string | null;
  frequency: number | null;
  gloss_en: string | null;
  data: string;
  examples: string;
}

export interface DirectoryWordSummary {
  lemma: string;
  pos?: string;
  file: string;
  gloss_en: string | null;
  article?: string | null;
}

export interface FalseFriendEntry {
  lemma: string;
  file: string;
  ff: {
    en_word: string;
    meanings: { en: string; de: string[] }[];
  };
}

export interface ConfusablePairEntry {
  lemma: string;
  file: string;
  cp: {
    this_note: string;
    pairs: { en_word: string; other: string; other_note: string }[];
  };
}

export interface SitemapUrl {
  loc: string;
  priority: string;
  changefreq: string;
}

export const GRAMMAR_SLUGS = [
  "cases",
  "noun-gender",
  "determiners",
  "adjective-declension",
  "modal-verbs",
  "reflexive",
  "oscillating-verbs",
  "connectors",
  "tenses",
  "konjunktiv",
  "proadverb",
  "purpose-clauses",
  "verb-prepositions",
] as const;

export function escapeHtml(str: unknown): string {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeXml(str: unknown): string {
  return escapeHtml(str);
}

/**
 * Format `words.gloss_en` for display. In SQLite it is stored as a JSON array
 * of short English glosses (e.g. `["table","desk"]`); fall back to plain string.
 */
export function formatGlossEn(raw: string | null | undefined, maxItems = 3): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        return arr
          .filter((x): x is string => typeof x === "string" && x.length > 0)
          .slice(0, maxItems)
          .join(", ");
      }
    } catch {
      // fall through to raw string
    }
  }
  return trimmed;
}

/** URL-encode each path segment of a word file key (e.g. "nouns/Ärger" -> "nouns/%C3%84rger"). */
export function encodeWordPath(fileKey: string): string {
  return fileKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/** Map a URL slug like "proper-noun" back to DB pos value ("PROPER NOUN"). */
export function posSlugToDbPos(slug: string): string {
  return decodeURIComponent(slug).replace(/-/g, " ").toUpperCase();
}

/** Map a DB pos value like "PROPER NOUN" to URL slug ("proper-noun"). */
export function dbPosToSlug(pos: string): string {
  return pos.toLowerCase().replace(/\s+/g, "-");
}

// -------------------------------------------------------------
// Grammar Helpers
// -------------------------------------------------------------

const CASES: { key: CaseKey; label: string }[] = [
  { key: "nom", label: "Nominativ" },
  { key: "acc", label: "Akkusativ" },
  { key: "dat", label: "Dativ" },
  { key: "gen", label: "Genitiv" },
];

// -------------------------------------------------------------
// Shared CSS
// -------------------------------------------------------------

export const CRITICAL_CSS = `
:root {
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --color-primary: #1a73e8;
  --color-primary-hover: #1557b0;
  --color-bg: #f8f9fa;
  --color-surface: #ffffff;
  --color-border: #e0e0e0;
  --color-text: #202124;
  --color-text-secondary: #5f6368;
  --color-text-tertiary: #80868b;
  --color-gender-m: #1976d2;
  --color-gender-f: #c2185b;
  --color-gender-n: #388e3c;
  --color-rule-match: #2e7d32;
  --color-rule-bg: #e8f5e9;
  --color-warn-border: #ff9800;
  --color-warn-bg: #fff8e1;
  --color-warn-text: #e65100;
  --color-accent-tag: #6a1b9a;
  --color-accent-bg: #f3e5f5;
  --border-radius: 12px;
  --shadow-sm: 0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04);
}
@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #121212;
    --color-surface: #1e1e1e;
    --color-border: #333333;
    --color-text: #e8eaed;
    --color-text-secondary: #9aa0a6;
    --color-text-tertiary: #70757a;
    --color-gender-m: #90caf9;
    --color-gender-f: #f48fb1;
    --color-gender-n: #a5d6a7;
    --color-rule-match: #81c784;
    --color-rule-bg: rgba(76, 175, 80, 0.15);
    --color-warn-border: #ffa726;
    --color-warn-bg: rgba(255, 152, 0, 0.12);
    --color-warn-text: #ffb74d;
    --color-accent-tag: #ce93d8;
    --color-accent-bg: rgba(156, 39, 176, 0.15);
    --shadow-sm: 0 1px 3px rgba(0,0,0,0.3);
  }
}
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: var(--font-sans);
  background-color: var(--color-bg);
  color: var(--color-text);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
a { color: var(--color-primary); text-decoration: none; }
a:hover { text-decoration: underline; }
.top-nav {
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-border);
  position: sticky;
  top: 0;
  z-index: 100;
  padding: 10px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.brand-link {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 1.25rem;
  color: var(--color-text);
  text-decoration: none;
}
.brand-logo { width: 32px; height: 32px; border-radius: 8px; }
.nav-search { flex: 1; max-width: 480px; position: relative; }
.nav-search input {
  width: 100%;
  padding: 8px 14px 8px 36px;
  border-radius: 20px;
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  color: var(--color-text);
  font-size: 0.95rem;
  outline: none;
}
.nav-search input:focus { border-color: var(--color-primary); background: var(--color-surface); }
.nav-search svg {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  fill: var(--color-text-secondary);
  width: 16px;
  height: 16px;
  pointer-events: none;
}
.search-dropdown {
  display: none;
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
  overflow: hidden;
  z-index: 200;
  max-height: 360px;
  overflow-y: auto;
}
.search-dropdown.open { display: block; }
.search-result {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  color: var(--color-text);
  text-decoration: none;
  border-bottom: 1px solid var(--color-border);
}
.search-result:last-child { border-bottom: none; }
.search-result:hover, .search-result.active {
  background: var(--color-bg);
  text-decoration: none;
}
.search-result-main { display: flex; flex-direction: column; min-width: 0; }
.search-result-word { font-weight: 700; font-size: 0.95rem; }
.search-result-gloss {
  font-size: 0.82rem;
  color: var(--color-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.search-result-pos {
  font-size: 0.72rem;
  text-transform: uppercase;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}
.search-empty { padding: 12px 14px; font-size: 0.88rem; color: var(--color-text-secondary); }
.app-cta-btn {
  background: var(--color-primary);
  color: #fff !important;
  font-weight: 600;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 0.85rem;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.app-cta-btn:hover { background: var(--color-primary-hover); text-decoration: none; }
.nav-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
@media (max-width: 640px) {
  .top-nav { flex-wrap: wrap; row-gap: 10px; }
  .nav-search { order: 3; flex: 1 0 100%; max-width: none; }
}
.lang-switch {
  display: inline-flex;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  overflow: hidden;
  font-size: 0.78rem;
  font-weight: 600;
}
.lang-switch a, .lang-switch span {
  padding: 6px 8px;
  text-decoration: none;
  color: var(--color-text-secondary);
}
.lang-switch span.active {
  background: var(--color-bg);
  color: var(--color-text);
}
.lang-switch a:hover { color: var(--color-primary); text-decoration: none; }
.container { max-width: 820px; margin: 0 auto; padding: 20px 16px 60px; }
.usp-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; font-size: 0.82rem; color: var(--color-text-secondary); }
.usp-pill {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  padding: 4px 10px;
  border-radius: 16px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.breadcrumbs { font-size: 0.85rem; color: var(--color-text-secondary); margin-bottom: 16px; }
.breadcrumbs a { color: var(--color-text-secondary); }
.breadcrumbs span { margin: 0 6px; opacity: 0.5; }
.word-card {
  background: var(--color-surface);
  border-radius: var(--border-radius);
  border: 1px solid var(--color-border);
  padding: 24px;
  box-shadow: var(--shadow-sm);
  margin-bottom: 24px;
}
.word-title-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 12px; margin-bottom: 8px; }
.word-lemma { font-size: 2.2rem; font-weight: 800; line-height: 1.15; }
.gender-m { color: var(--color-gender-m); font-weight: 700; }
.gender-f { color: var(--color-gender-f); font-weight: 700; }
.gender-n { color: var(--color-gender-n); font-weight: 700; }
.gender-p { color: var(--color-text-secondary); font-weight: 700; }
.word-ipa { font-family: Menlo, Monaco, Consolas, monospace; font-size: 1.05rem; color: var(--color-text-secondary); }
.word-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.badge { font-size: 0.75rem; font-weight: 600; padding: 3px 8px; border-radius: 6px; text-transform: uppercase; letter-spacing: 0.5px; }
.badge-pos { background: var(--color-bg); border: 1px solid var(--color-border); color: var(--color-text-secondary); }
.badge-rule { background: var(--color-rule-bg); color: var(--color-rule-match); border: 1px solid var(--color-rule-match); }
.badge-freq { background: var(--color-bg); color: var(--color-text-tertiary); }
.badge-aux { background: #e3f2fd; color: #1565c0; }
.badge-sep { background: #fff3e0; color: #e65100; }
.section-title { font-size: 1.25rem; font-weight: 700; margin: 28px 0 14px; display: flex; align-items: center; gap: 8px; }
.sense-item { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--border-radius); padding: 16px; margin-bottom: 12px; }
.sense-header { display: flex; align-items: baseline; gap: 10px; margin-bottom: 6px; }
.sense-num { font-weight: 800; color: var(--color-primary); font-size: 1.1rem; }
.sense-gloss-en { font-weight: 700; font-size: 1.15rem; color: var(--color-text); }
.sense-gloss-de { color: var(--color-text-secondary); font-size: 0.95rem; margin-bottom: 8px; }
.sense-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.tag-pill { font-size: 0.75rem; background: var(--color-accent-bg); color: var(--color-accent-tag); padding: 2px 8px; border-radius: 4px; }
.examples-list { list-style: none; margin-top: 10px; border-left: 3px solid var(--color-primary); padding-left: 12px; }
.example-item { margin-bottom: 8px; }
.example-de { font-size: 0.95rem; color: var(--color-text); }
.example-en { font-size: 0.88rem; color: var(--color-text-secondary); font-style: italic; }
.warning-card { border-radius: var(--border-radius); padding: 16px; margin: 20px 0; border: 1px solid var(--color-warn-border); background: var(--color-warn-bg); }
.warning-card-title { font-weight: 700; font-size: 1rem; color: var(--color-warn-text); margin-bottom: 6px; display: flex; align-items: center; gap: 6px; }
.warning-card-desc { font-size: 0.92rem; color: var(--color-text); }
.pair-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
.pair-box { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 8px; padding: 10px; }
.pair-word { font-weight: 700; color: var(--color-primary); }
.table-wrap { overflow-x: auto; margin: 14px 0 24px; background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--border-radius); }
table.grammar-table { width: 100%; border-collapse: collapse; text-align: left; font-size: 0.95rem; }
table.grammar-table th, table.grammar-table td { padding: 10px 14px; border-bottom: 1px solid var(--color-border); }
table.grammar-table th { background: var(--color-bg); font-weight: 600; font-size: 0.85rem; color: var(--color-text-secondary); }
table.grammar-table tr:last-child td { border-bottom: none; }
.decl-ending { font-weight: 700; color: var(--color-primary); }
.example-word-link { color: inherit; text-decoration: underline; text-decoration-color: var(--color-border); text-underline-offset: 3px; }
.example-word-link:hover { color: var(--color-primary); text-decoration-color: var(--color-primary); }
.offline-card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--border-radius);
  padding: 18px 20px;
  margin: 24px 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: var(--shadow-sm);
}
.offline-info h3 { font-size: 1.05rem; font-weight: 700; margin-bottom: 2px; }
.offline-info p { font-size: 0.88rem; color: var(--color-text-secondary); }
.offline-actions { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.store-badges { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.store-badge-link { display: inline-block; line-height: 0; border-radius: 7px; transition: opacity 150ms ease-out, box-shadow 150ms ease-out, scale 150ms ease-out; }
.store-badge-link img { display: block; height: 40px; width: auto; border-radius: 7px; }
.store-badge-link:hover { opacity: 0.9; box-shadow: 0 2px 8px rgb(0 0 0 / 0.16); text-decoration: none; }
.store-badge-link:active { scale: 0.97; }
.store-badge-link:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.btn-offline-action {
  font-size: 0.85rem;
  font-weight: 600;
  padding: 8px 14px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  color: var(--color-text);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.btn-offline-action:hover { border-color: var(--color-primary); color: var(--color-primary); text-decoration: none; }
.btn-offline-primary { background: var(--color-primary); color: #fff !important; border-color: var(--color-primary); }
.btn-offline-primary:hover { background: var(--color-primary-hover); }
.pagination { display: flex; justify-content: center; align-items: center; gap: 12px; margin-top: 28px; }
footer.page-footer { margin-top: 40px; padding-top: 24px; border-top: 1px solid var(--color-border); font-size: 0.85rem; color: var(--color-text-secondary); text-align: center; }
.footer-links { display: flex; justify-content: center; flex-wrap: wrap; gap: 16px; margin-bottom: 12px; }
`;

// -------------------------------------------------------------
// Shared Top Nav & Live Search Script
// -------------------------------------------------------------

function renderCanonicalAndHreflang(neutralPath: string, locale: SeoLocale, querySuffix = ""): string {
  const enUrl = `${BASE_URL}${seoUrlPath(neutralPath, "en", querySuffix)}`;
  const deUrl = `${BASE_URL}${seoUrlPath(neutralPath, "de", querySuffix)}`;
  const canonicalUrl = locale === "de" ? deUrl : enUrl;
  return `<link rel="canonical" href="${canonicalUrl}">
  <link rel="alternate" hreflang="en" href="${enUrl}">
  <link rel="alternate" hreflang="de" href="${deUrl}">
  <link rel="alternate" hreflang="x-default" href="${enUrl}">`;
}

function renderTopNav(
  t: SeoStrings,
  locale: SeoLocale,
  opts: { neutralPath: string; querySuffix?: string; encodedWordPath?: string },
): string {
  const { neutralPath, querySuffix = "", encodedWordPath } = opts;
  const appHref = encodedWordPath
    ? `/?launch=${encodeURIComponent(`/word/${encodedWordPath}/`)}`
    : "/";
  const appLabel = encodedWordPath ? t.openApp : t.launchApp;
  const deepLinkAttr = encodedWordPath ? ` data-word-path="${encodedWordPath}"` : "";
  const nofollowAttr = encodedWordPath ? ` rel="nofollow"` : "";
  const enHref = seoUrlPath(neutralPath, "en", querySuffix);
  const deHref = seoUrlPath(neutralPath, "de", querySuffix);
  const langToggle =
    locale === "en"
      ? `<div class="lang-switch" aria-label="Language"><span class="active">EN</span><a href="${deHref}" hreflang="de">DE</a></div>`
      : `<div class="lang-switch" aria-label="Sprache"><a href="${enHref}" hreflang="en">EN</a><span class="active">DE</span></div>`;
  return `<header class="top-nav">
    <a href="/" class="brand-link">
      <img src="/icon.svg" alt="Lexiklar Logo" class="brand-logo" width="32" height="32">
      <span>Lexiklar</span>
    </a>
    <div class="nav-search">
      <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
      <input type="search" placeholder="${escapeHtml(t.searchPlaceholder)}" id="searchInput" autocomplete="off" aria-label="${escapeHtml(t.searchAriaLabel)}" aria-autocomplete="list" aria-controls="searchDropdown">
      <div class="search-dropdown" id="searchDropdown" role="listbox"></div>
    </div>
    <div class="nav-actions">
      ${langToggle}
      <a href="${appHref}" class="app-cta-btn" id="navAppBtn"${deepLinkAttr}${nofollowAttr} title="${escapeHtml(t.openAppTitle)}">
        <span>${escapeHtml(appLabel)}</span>
      </a>
    </div>
  </header>`;
}

function renderLiveSearchScript(t: SeoStrings, locale: SeoLocale = "en"): string {
  const prefix = seoPrefix(locale);
  return `<script>
(function() {
  var input = document.getElementById('searchInput');
  var dropdown = document.getElementById('searchDropdown');
  if (!input || !dropdown) return;
  var localePrefix = ${JSON.stringify(prefix)};
  var emptyPrefix = ${JSON.stringify(t.searchEmptyPrefix)};
  var emptySuffix = ${JSON.stringify(t.searchEmptySuffix)};
  var timer = null;
  var ctrl = null;
  var items = [];
  var activeIdx = -1;

  function close() {
    dropdown.classList.remove('open');
    activeIdx = -1;
  }

  function updateActive() {
    var els = dropdown.querySelectorAll('.search-result');
    for (var i = 0; i < els.length; i++) {
      els[i].classList.toggle('active', i === activeIdx);
    }
  }

  function render(results, q) {
    dropdown.textContent = '';
    items = results || [];
    activeIdx = -1;
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'search-empty';
      empty.textContent = emptyPrefix + q + emptySuffix;
      dropdown.appendChild(empty);
      dropdown.classList.add('open');
      return;
    }
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      var a = document.createElement('a');
      a.className = 'search-result';
      a.href = localePrefix + r.href;
      a.setAttribute('role', 'option');
      var main = document.createElement('div');
      main.className = 'search-result-main';
      var word = document.createElement('div');
      word.className = 'search-result-word';
      if (r.article) {
        var art = document.createElement('span');
        art.className = r.gender === 'M' ? 'gender-m' : r.gender === 'F' ? 'gender-f' : r.gender === 'N' ? 'gender-n' : '';
        art.textContent = r.article + ' ';
        word.appendChild(art);
      }
      word.appendChild(document.createTextNode(r.lemma));
      main.appendChild(word);
      if (r.gloss_en) {
        var gloss = document.createElement('div');
        gloss.className = 'search-result-gloss';
        gloss.textContent = r.gloss_en;
        main.appendChild(gloss);
      }
      var pos = document.createElement('span');
      pos.className = 'search-result-pos';
      pos.textContent = r.pos;
      a.appendChild(main);
      a.appendChild(pos);
      dropdown.appendChild(a);
    }
    dropdown.classList.add('open');
  }

  input.addEventListener('input', function() {
    var q = input.value.trim();
    clearTimeout(timer);
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (!q) { items = []; close(); return; }
    timer = setTimeout(function() {
      ctrl = new AbortController();
      fetch('/api/search?q=' + encodeURIComponent(q), { signal: ctrl.signal })
        .then(function(res) { return res.ok ? res.json() : { results: [] }; })
        .then(function(data) { render(data.results || [], q); })
        .catch(function() {});
    }, 180);
  });

  input.addEventListener('keydown', function(e) {
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % items.length;
      updateActive();
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + items.length) % items.length;
      updateActive();
    } else if (e.key === 'Escape') {
      close();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIdx >= 0 && items[activeIdx]) {
        window.location.href = localePrefix + items[activeIdx].href;
      } else if (items.length > 0) {
        window.location.href = localePrefix + items[0].href;
      } else if (input.value.trim()) {
        window.location.href = '/search/' + encodeURIComponent(input.value.trim()) + '/';
      }
    }
  });

  document.addEventListener('click', function(e) {
    if (!input.parentElement.contains(e.target)) close();
  });
})();
</script>`;
}

// -------------------------------------------------------------
// Word Page Renderer
// -------------------------------------------------------------

function renderExampleDe(ex: Record<string, unknown>, prefix = ""): string {
  if (ex.text_linked && typeof ex.text_linked === "string") {
    // Escape the plain text between links too — example text can contain `<`, `>` and `&`.
    const linkRe = /\[\[(.*?)\|(.*?)\]\]/g;
    const src = ex.text_linked;
    let out = "";
    let last = 0;
    for (const m of src.matchAll(linkRe)) {
      const file = String(m[2]).split("#")[0];
      out += escapeHtml(src.slice(last, m.index));
      out += `<a href="${prefix}/word/${encodeWordPath(file)}/" class="example-word-link">${escapeHtml(m[1])}</a>`;
      last = m.index + m[0].length;
    }
    return out + escapeHtml(src.slice(last));
  }
  return escapeHtml(ex.text || "");
}

function renderConfusableTargetHref(other: string, prefix = ""): string {
  const path = other.includes("/") ? other : `verbs/${other}`;
  return `${prefix}/word/${encodeWordPath(path)}/`;
}

export function renderWordPage(wordRow: SeoWordRow, locale: SeoLocale = "en"): string {
  const t = getSeoStrings(locale);
  const prefix = seoPrefix(locale);
  const data = JSON.parse(wordRow.data) as Record<string, unknown>;
  const exMap = JSON.parse(wordRow.examples || "{}") as Record<string, Record<string, unknown>>;

  const pos = wordRow.pos.toLowerCase();
  const posLabel = t.posLabel(wordRow.pos);
  const posSlug = dbPosToSlug(wordRow.pos);
  const rawWord = String(data.word || wordRow.lemma);
  const article = String(data.article || wordRow.article || "");
  const gender = String(data.gender || wordRow.gender || "");
  const sounds = data.sounds as { ipa?: string }[] | undefined;
  const ipa = sounds?.[0]?.ipa ? String(sounds[0].ipa) : "";
  const fileKey = wordRow.file;
  const encodedPath = encodeWordPath(fileKey);
  const neutralPath = `/word/${encodedPath}/`;
  const canonicalUrl = `${BASE_URL}${seoUrlPath(neutralPath, locale)}`;

  const senses = (data.senses as Record<string, unknown>[] | undefined) || [];
  const firstGlossEn = String(senses[0]?.gloss_en || formatGlossEn(wordRow.gloss_en, 1) || "");
  const titleArticle = article ? `${article} ` : "";

  let pageTitle = t.wordTitleDefault(`${titleArticle}${rawWord}`);
  if (pos === "noun") {
    pageTitle = t.wordTitleNoun(`${titleArticle}${rawWord}`);
  } else if (pos === "verb") {
    pageTitle = t.wordTitleVerb(rawWord);
  } else if (pos === "adjective") {
    pageTitle = t.wordTitleAdj(rawWord);
  }

  const metaDesc = t.wordMeta({
    posLabel,
    rawWord,
    article,
    plural: String(data.plural_form || "—"),
    firstGlossEn,
    pos,
  });

  const genderLabel = gender === "M" ? t.genderM : gender === "F" ? t.genderF : gender === "N" ? t.genderN : "";

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "DefinedTerm",
    name: rawWord,
    inLanguage: "de",
    termCode: fileKey,
    description: firstGlossEn || undefined,
    disambiguatingDescription: article && genderLabel ? `${article} ${rawWord} (${genderLabel})` : undefined,
    alternateName: data.plural_form || undefined,
  };

  const breadcrumbsLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Lexiklar", item: BASE_URL },
      { "@type": "ListItem", position: 2, name: t.breadcrumbDictionary, item: `${BASE_URL}${prefix}/words/` },
      { "@type": "ListItem", position: 3, name: posLabel, item: `${BASE_URL}${prefix}/words/${posSlug}/` },
      { "@type": "ListItem", position: 4, name: rawWord, item: canonicalUrl },
    ],
  };

  let genderClass = "";
  if (data.is_plural_only) genderClass = "gender-p";
  else if (gender === "M") genderClass = "gender-m";
  else if (gender === "F") genderClass = "gender-f";
  else if (gender === "N") genderClass = "gender-n";

  // Senses
  let sensesHtml = "";
  if (senses.length) {
    sensesHtml = `<section class="senses-section"><h2 class="section-title">${escapeHtml(t.sensesHeading)}</h2>`;
    senses.forEach((s, idx) => {
      const senseNum = idx + 1;
      const glossEn = (s.gloss_en as string) || "";
      const glossEnFull = (s.gloss_en_full as string) || "";
      const glossDe = (s.gloss as string) || "";
      const tags = (s.tags as string[]) || [];

      const tagsHtml = tags.length
        ? `<div class="sense-tags">${tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("")}</div>`
        : "";

      let exHtml = "";
      const exIds = (s.example_ids as string[]) || [];
      if (exIds.length) {
        const renderedEx = exIds
          .slice(0, 3)
          .map((id) => exMap[id])
          .filter(Boolean)
          .map(
            (ex) => `
            <li class="example-item">
              <div class="example-de">${renderExampleDe(ex, prefix)}</div>
              ${ex.translation ? `<div class="example-en">${escapeHtml(ex.translation)}</div>` : ""}
            </li>`,
          )
          .join("");
        if (renderedEx) {
          exHtml = `<ul class="examples-list">${renderedEx}</ul>`;
        }
      }

      sensesHtml += `
        <article class="sense-item">
          <div class="sense-header">
            <span class="sense-num">${senseNum}.</span>
            <span class="sense-gloss-en">${escapeHtml(glossEn)}</span>
          </div>
          ${glossEnFull && glossEnFull !== glossEn ? `<p class="sense-gloss-full" style="font-size:0.95rem; margin-bottom:6px;">${escapeHtml(glossEnFull)}</p>` : ""}
          ${glossDe ? `<p class="sense-gloss-de">${escapeHtml(glossDe)}</p>` : ""}
          ${tagsHtml}
          ${exHtml}
        </article>`;
    });
    sensesHtml += `</section>`;
  }

  // False Friends Warning
  let falseFriendHtml = "";
  if (data.false_friend_en) {
    const ff = data.false_friend_en as { en_word: string; meanings: { en: string; de: string[] }[] };
    const meaningsList = ff.meanings?.length
      ? `<ul style="margin: 8px 0 0 18px; font-size: 0.9rem;">${ff.meanings
          .map(
            (m) =>
              `<li><strong>${escapeHtml(m.en)}</strong>: ${m.de?.length ? m.de.map((d) => escapeHtml(d)).join(", ") : `<em>${escapeHtml(rawWord)}</em>`}</li>`,
          )
          .join("")}</ul>`
      : "";
    falseFriendHtml = `
      <div class="warning-card">
        <div class="warning-card-title"><span>${escapeHtml(t.falseFriendTitle)}</span></div>
        <p class="warning-card-desc">${t.falseFriendDesc(escapeHtml(rawWord), escapeHtml(ff.en_word))}</p>
        ${meaningsList}
      </div>`;
  }

  // Confusable Pairs
  let confusablePairHtml = "";
  if (data.confusable_pairs) {
    const cp = data.confusable_pairs as { this_note: string; pairs: { en_word: string; other: string; other_note: string }[] };
    if (cp.pairs?.length) {
      confusablePairHtml = `
        <div class="warning-card">
          <div class="warning-card-title"><span>${escapeHtml(t.confusableTitle)}</span></div>
          <p class="warning-card-desc"><strong>${escapeHtml(rawWord)}</strong> (${escapeHtml(cp.this_note)})</p>
          <div class="pair-grid">
            ${cp.pairs
              .map(
                (p) => `
              <div class="pair-box">
                <div class="pair-word"><a href="${renderConfusableTargetHref(p.other, prefix)}">${escapeHtml(p.other)}</a></div>
                <div style="font-size:0.85rem; color:var(--color-text-secondary); margin-top:4px;">${escapeHtml(p.other_note || p.en_word)}</div>
              </div>`,
              )
              .join("")}
          </div>
        </div>`;
    }
  }

  // Noun Declension Table (shared grammar-display.ts logic)
  let nounDeclHtml = "";
  if (pos === "noun" && data.case_forms) {
    const nounWord = data as unknown as Pick<NounWord, "case_forms" | "case_forms_alt">;
    const hasSingular = nounHasSingular(nounWord);
    const hasPlural = nounHasPlural(nounWord);
    const singArt = getSingularArticles(gender);

    if (hasSingular || hasPlural) {
      const rows = CASES.map((c) => {
        const sgForms = getNounCaseForms(nounWord, "singular", c.key);
        const plForms = getNounCaseForms(nounWord, "plural", c.key);
        const sgCell = hasSingular
          ? `<td>${sgForms.length ? `<span class="${genderClass}">${singArt[c.key]}</span> ${escapeHtml(sgForms.join(" / "))}` : "—"}</td>`
          : "";
        const plCell = `<td>${hasPlural && plForms.length ? `<span class="gender-p">${PLURAL_ARTICLES[c.key]}</span> ${escapeHtml(plForms.join(" / "))}` : "—"}</td>`;
        return `<tr><th>${c.label}</th>${sgCell}${plCell}</tr>`;
      }).join("");

      nounDeclHtml = `
      <section class="grammar-section">
        <h2 class="section-title">${escapeHtml(t.nounDeclHeading)}</h2>
        <div class="table-wrap">
          <table class="grammar-table" aria-label="${escapeHtml(t.nounDeclHeading)}">
            <thead>
              <tr>
                <th scope="col">${escapeHtml(t.caseCol)}</th>
                ${hasSingular ? `<th scope="col">${escapeHtml(t.singularCol)}</th>` : ""}
                <th scope="col">${escapeHtml(t.pluralCol)}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
    }
  }

  // Verb Conjugation Table (shared grammar-display.ts logic)
  const auxDisplay = getVerbAuxLabel(data.auxiliary as VerbWord["auxiliary"]);
  const reflexiveDisplay = getVerbReflexiveLabel(data.reflexive as VerbWord["reflexive"]);

  let verbConjHtml = "";
  if (pos === "verb" && data.conjugation) {
    const c = data.conjugation as {
      present?: Record<string, string>;
      preterite?: Record<string, string>;
      participle1?: string;
      participle2?: string;
    };
    const pres = c.present || {};
    const pret = c.preterite || {};
    const rows = VERB_PERSONS
      .map((p) => `<tr><th>${p.label}</th><td>${escapeHtml(pres[p.key] || "—")}</td><td>${escapeHtml(pret[p.key] || "—")}</td></tr>`)
      .join("");

    const zuInfinitive = getVerbZuInfinitive({
      word: rawWord,
      separable: Boolean(data.separable),
      prefix: typeof data.prefix === "string" ? data.prefix : null,
    });

    verbConjHtml = `
      <section class="grammar-section">
        <h2 class="section-title">${escapeHtml(t.verbConjHeading)}</h2>
        <div style="display:flex; gap:16px; margin-bottom:12px; font-size:0.9rem; flex-wrap:wrap;">
          ${auxDisplay ? `<div><strong>${escapeHtml(t.auxiliaryLabel)}</strong> ${escapeHtml(auxDisplay)}</div>` : ""}
          ${data.separable && data.prefix ? `<div><strong>${escapeHtml(t.typeLabel)}</strong> ${escapeHtml(t.separableType)} (${escapeHtml(data.prefix)}|)</div>` : ""}
          ${c.participle2 ? `<div><strong>Partizip II:</strong> ${escapeHtml(c.participle2)}</div>` : ""}
          ${zuInfinitive ? `<div><strong>zu-Infinitiv:</strong> ${escapeHtml(zuInfinitive)}</div>` : ""}
        </div>
        <div class="table-wrap">
          <table class="grammar-table" aria-label="${escapeHtml(t.verbConjHeading)}">
            <thead><tr><th scope="col">${escapeHtml(t.personCol)}</th><th scope="col">Präsens</th><th scope="col">Präteritum</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
  }

  // Adjective Declension Table (shared grammar-display.ts + adj-endings.json)
  let adjDeclHtml = "";
  if (pos === "adjective" && !data.is_indeclinable) {
    const adjWord = {
      word: rawWord,
      declension_stem: (data.declension_stem as string | undefined) ?? undefined,
      declension_regular: data.declension_regular !== false,
      declension: data.declension as AdjectiveWord["declension"],
    };
    const stem = getAdjectiveStem(adjWord);
    const adjCell = (g: AdjGender, c: CaseKey): string => {
      if (adjWord.declension_regular) {
        const ending = TYPED_ADJ_ENDINGS.weak?.[g]?.[c] ?? "";
        return `${escapeHtml(stem)}<span class="decl-ending">${escapeHtml(ending)}</span>`;
      }
      return escapeHtml(getAdjectiveForm(adjWord, TYPED_ADJ_ENDINGS, "weak", g, c));
    };
    adjDeclHtml = `
      <section class="grammar-section">
        <h2 class="section-title">${escapeHtml(t.adjDeclHeading)}</h2>
        ${
          data.comparative || data.superlative
            ? `<div style="display:flex; gap:20px; margin-bottom:14px; font-size:0.95rem; flex-wrap:wrap;">
                <div><strong>${escapeHtml(t.positiveLabel)}</strong> ${escapeHtml(rawWord)}</div>
                <div><strong>${escapeHtml(t.comparativeLabel)}</strong> ${escapeHtml(data.comparative || "—")}</div>
                <div><strong>${escapeHtml(t.superlativeLabel)}</strong> ${escapeHtml(data.superlative || "—")}</div>
              </div>`
            : ""
        }
        <div class="table-wrap">
          <table class="grammar-table" aria-label="${escapeHtml(t.adjDeclHeading)}">
            <thead>
              <tr>
                <th scope="col">${escapeHtml(t.caseCol)}</th>
                <th scope="col">${escapeHtml(t.mascCol)}</th>
                <th scope="col">${escapeHtml(t.femCol)}</th>
                <th scope="col">${escapeHtml(t.neutCol)}</th>
                <th scope="col">${escapeHtml(t.plurCol)}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Nominativ</th>
                <td><span class="gender-m">der</span> ${adjCell("masc", "nom")}</td>
                <td><span class="gender-f">die</span> ${adjCell("fem", "nom")}</td>
                <td><span class="gender-n">das</span> ${adjCell("neut", "nom")}</td>
                <td>die ${adjCell("plural", "nom")}</td>
              </tr>
              <tr>
                <th>Akkusativ</th>
                <td><span class="gender-m">den</span> ${adjCell("masc", "acc")}</td>
                <td><span class="gender-f">die</span> ${adjCell("fem", "acc")}</td>
                <td><span class="gender-n">das</span> ${adjCell("neut", "acc")}</td>
                <td>die ${adjCell("plural", "acc")}</td>
              </tr>
              <tr>
                <th>Dativ</th>
                <td><span class="gender-m">dem</span> ${adjCell("masc", "dat")}</td>
                <td><span class="gender-f">der</span> ${adjCell("fem", "dat")}</td>
                <td><span class="gender-n">dem</span> ${adjCell("neut", "dat")}</td>
                <td>den ${adjCell("plural", "dat")}</td>
              </tr>
              <tr>
                <th>Genitiv</th>
                <td><span class="gender-m">des</span> ${adjCell("masc", "gen")}</td>
                <td><span class="gender-f">der</span> ${adjCell("fem", "gen")}</td>
                <td><span class="gender-n">des</span> ${adjCell("neut", "gen")}</td>
                <td>der ${adjCell("plural", "gen")}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>`;
  }

  const grammarGuidesHtml = `
    <section class="grammar-links-section" style="margin-top:28px;">
      <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:10px;">${escapeHtml(t.grammarHeading)}</h3>
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <a href="/grammar/cases/" class="usp-pill">${escapeHtml(t.grammarCases)}</a>
        <a href="/grammar/noun-gender/" class="usp-pill">${escapeHtml(t.grammarGender)}</a>
        <a href="/grammar/adjective-declension/" class="usp-pill">${escapeHtml(t.grammarAdj)}</a>
        <a href="/grammar/modal-verbs/" class="usp-pill">${escapeHtml(t.grammarModal)}</a>
        <a href="/grammar/verb-prepositions/" class="usp-pill">${escapeHtml(t.grammarVerbPrep)}</a>
        <a href="${prefix}/words/false-friends/" class="usp-pill">${escapeHtml(t.grammarFalseFriends)}</a>
        <a href="${prefix}/words/confusable-pairs/" class="usp-pill">${escapeHtml(t.grammarConfusable)}</a>
      </div>
    </section>`;

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  ${renderCanonicalAndHreflang(neutralPath, locale)}
  <meta name="robots" content="index, follow">
  <meta property="og:site_name" content="Lexiklar">
  <meta property="og:title" content="${escapeHtml(pageTitle)}">
  <meta property="og:description" content="${escapeHtml(metaDesc)}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="${t.ogLocale}">
  <meta property="og:image" content="${BASE_URL}/pwa-512x512.png">
  <meta name="twitter:card" content="summary">
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}">
  <meta name="twitter:description" content="${escapeHtml(metaDesc)}">
  <meta name="twitter:image" content="${BASE_URL}/pwa-512x512.png">
  <link rel="icon" type="image/svg+xml" href="/icon.svg">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <script type="application/ld+json">${JSON.stringify(breadcrumbsLd)}</script>
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav(t, locale, { neutralPath, encodedWordPath: encodedPath })}

  <main class="container">
    <div class="usp-bar">
      <span class="usp-pill">${escapeHtml(t.uspFree)}</span>
      <span class="usp-pill">${escapeHtml(t.uspNoAds)}</span>
      <span class="usp-pill">${escapeHtml(t.uspOffline)}</span>
      <span class="usp-pill">${escapeHtml(t.uspPlatforms)}</span>
    </div>

    <nav class="breadcrumbs" aria-label="Breadcrumb">
      <a href="/">${escapeHtml(t.breadcrumbHome)}</a><span>&gt;</span>
      <a href="${prefix}/words/">${escapeHtml(t.breadcrumbDictionary)}</a><span>&gt;</span>
      <a href="${prefix}/words/${escapeHtml(posSlug)}/">${escapeHtml(posLabel)}</a><span>&gt;</span>
      <strong>${escapeHtml(rawWord)}</strong>
    </nav>

    <div class="word-card">
      <div class="word-title-row">
        <h1 class="word-lemma">
          ${article ? `<span class="${genderClass}">${escapeHtml(article)}</span> ` : ""}${escapeHtml(rawWord)}
        </h1>
        ${ipa ? `<span class="word-ipa">${escapeHtml(ipa)}</span>` : ""}
      </div>
      <div class="word-badges">
        <span class="badge badge-pos">${escapeHtml(posLabel)}</span>
        ${genderLabel ? `<span class="badge badge-pos">${escapeHtml(genderLabel)}</span>` : ""}
        ${wordRow.frequency ? `<span class="badge badge-freq">#${escapeHtml(wordRow.frequency)}</span>` : ""}
        ${auxDisplay ? `<span class="badge badge-aux">${escapeHtml(t.auxPrefix)} ${escapeHtml(auxDisplay)}</span>` : ""}
        ${data.separable ? `<span class="badge badge-sep">${escapeHtml(t.separable)}</span>` : ""}
        ${reflexiveDisplay ? `<span class="badge badge-pos">${escapeHtml(reflexiveDisplay)}</span>` : ""}
      </div>
    </div>

    ${falseFriendHtml}
    ${confusablePairHtml}
    ${sensesHtml}
    ${nounDeclHtml}
    ${verbConjHtml}
    ${adjDeclHtml}

    <div class="offline-card">
      <div class="offline-info">
        <h3 id="offlineHeading">${escapeHtml(t.offlineHeading)}</h3>
        <p id="offlineDesc">${escapeHtml(t.offlineDesc)}</p>
      </div>
      <div class="offline-actions">
        <div class="store-badges">
          <a href="https://apps.apple.com/app/id6761269667" class="store-badge-link" target="_blank" rel="noopener"><img src="/app-store-badge.svg" alt="${escapeHtml(t.appStoreAlt)}" width="120" height="40" loading="lazy"></a>
          <a href="https://play.google.com/store/apps/details?id=app.lexiklar" class="store-badge-link" target="_blank" rel="noopener"><img src="/google-play-badge.svg" alt="${escapeHtml(t.googlePlayAlt)}" width="135" height="40" loading="lazy"></a>
        </div>
        <a href="/?launch=${encodeURIComponent(`/word/${encodedPath}/`)}" class="btn-offline-action" id="btnWebOffline" rel="nofollow"><span>${escapeHtml(t.webOfflineBtn)}</span></a>
      </div>
    </div>

    ${grammarGuidesHtml}

    <footer class="page-footer">
      <div class="footer-links">
        <a href="/">${escapeHtml(t.footerHome)}</a>
        <a href="${prefix}/words/">${escapeHtml(t.footerDirectory)}</a>
        <a href="${prefix}/words/false-friends/">${escapeHtml(t.footerFalseFriends)}</a>
        <a href="${prefix}/words/confusable-pairs/">${escapeHtml(t.footerConfusable)}</a>
        <a href="/grammar/">${escapeHtml(t.footerGrammar)}</a>
        <a href="/privacy.html">${escapeHtml(t.footerPrivacy)}</a>
        <a href="/support.html">${escapeHtml(t.footerSupport)}</a>
      </div>
      <p>${escapeHtml(t.footerCopyright)}</p>
    </footer>
  </main>

  ${renderLiveSearchScript(t, locale)}
  <script>
    (function() {
      var navBtn = document.getElementById('navAppBtn');
      var wordPath = navBtn && navBtn.getAttribute('data-word-path');
      if (navBtn && wordPath) {
        var ua = navigator.userAgent || '';
        var isAndroid = /Android/i.test(ua);
        var isIOS = /iPhone|iPad|iPod/i.test(ua);
        if (isAndroid) {
          navBtn.href = 'intent://word/' + wordPath + '/#Intent;scheme=lexiklar;package=app.lexiklar;S.browser_fallback_url=' + encodeURIComponent('https://play.google.com/store/apps/details?id=app.lexiklar') + ';end';
        } else if (isIOS) {
          navBtn.addEventListener('click', function(e) {
            e.preventDefault();
            var fallback = setTimeout(function() {
              if (!document.hidden) window.location.href = 'https://apps.apple.com/app/id6761269667';
            }, 700);
            document.addEventListener('visibilitychange', function onVis() {
              if (document.hidden) {
                clearTimeout(fallback);
                document.removeEventListener('visibilitychange', onVis);
              }
            });
            window.location.href = 'lexiklar://word/' + wordPath + '/';
          });
        }
      }
      // Offline DB state — same cache/key as src/utils/db.ts (shared via db-paths.ts).
      // caches.has() first so we never create an empty cache.
      function hasOfflineDb() {
        if (!('caches' in window)) return Promise.resolve(false);
        return caches.has(${JSON.stringify(WEB_DB_CACHE_NAME)}).then(function(exists) {
          if (!exists) return false;
          return caches.open(${JSON.stringify(WEB_DB_CACHE_NAME)})
            .then(function(c) { return c.match(${JSON.stringify(WEB_DB_CACHE_KEY)}); })
            .then(function(r) { return !!r; });
        }).catch(function() { return false; });
      }
      hasOfflineDb().then(function(hasDb) {
        var h = document.getElementById('offlineHeading');
        var d = document.getElementById('offlineDesc');
        var b = document.getElementById('btnWebOffline');
        if (hasDb) {
          if (h) h.textContent = ${JSON.stringify(t.offlineActiveHeading)};
          if (b) {
            b.textContent = ${JSON.stringify(t.offlineActiveBtn)};
            b.href = '/?launch=' + encodeURIComponent(window.location.pathname.replace(/^\/de(?=\/word\/)/, ''));
          }
        } else if (document.cookie.split(';').some(function(c) { return c.trim() === ${JSON.stringify(`${OFFLINE_MARKER_COOKIE}=1`)}; })) {
          // Downloaded before, gone now: the browser evicted it.
          if (h) h.textContent = ${JSON.stringify(t.offlineEvictedHeading)};
          if (d) d.textContent = ${JSON.stringify(t.offlineEvictedDesc)};
          if (b) b.textContent = ${JSON.stringify(t.offlineEvictedBtn)};
        }
      });
    })();
  </script>
</body>
</html>`;
}

// -------------------------------------------------------------
// Directory & Hub Renderers
// -------------------------------------------------------------

export function renderDirectoryIndex(
  posCounts: { pos: string; count: number }[],
  topWords: DirectoryWordSummary[],
  locale: SeoLocale = "en",
): string {
  const t = getSeoStrings(locale);
  const prefix = seoPrefix(locale);
  const neutralPath = "/words/";

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t.dirTitle)}</title>
  <meta name="description" content="${escapeHtml(t.dirMeta)}">
  ${renderCanonicalAndHreflang(neutralPath, locale)}
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav(t, locale, { neutralPath })}
  <main class="container">
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">${escapeHtml(t.dirHeading)}</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">${escapeHtml(t.dirIntro)}</p>

    <h2 class="section-title">${escapeHtml(t.dirPosHeading)}</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:12px; margin-bottom:32px;">
      ${posCounts
        .map(
          (p) => `
        <div class="sense-item" style="margin-bottom:0;">
          <a href="${prefix}/words/${escapeHtml(dbPosToSlug(p.pos))}/" style="font-weight:700; font-size:1.1rem; display:block;">${escapeHtml(t.posLabel(p.pos))}</a>
          <span style="font-size:0.85rem; color:var(--color-text-secondary);">${escapeHtml(t.dirEntriesCount(p.count))}</span>
        </div>`,
        )
        .join("")}
    </div>

    <h2 class="section-title">${escapeHtml(t.dirSpecialHeading)}</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:14px; margin-bottom:36px;">
      <div class="warning-card" style="margin:0;">
        <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:6px;"><a href="${prefix}/words/false-friends/">${escapeHtml(t.dirFalseFriendsTitle)}</a></h3>
        <p style="font-size:0.88rem; color:var(--color-text-secondary);">${t.dirFalseFriendsDesc}</p>
      </div>
      <div class="warning-card" style="margin:0;">
        <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:6px;"><a href="${prefix}/words/confusable-pairs/">${escapeHtml(t.dirConfusableTitle)}</a></h3>
        <p style="font-size:0.88rem; color:var(--color-text-secondary);">${t.dirConfusableDesc}</p>
      </div>
    </div>

    <h2 class="section-title">${escapeHtml(t.dirTopWordsHeading)}</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px;">
      ${topWords
        .map(
          (w) => `
        <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:8px; padding:8px 12px;">
          <a href="${prefix}/word/${encodeWordPath(w.file)}/" style="font-weight:600;">
            ${w.article ? `<span style="font-weight:700; opacity:0.8;">${escapeHtml(w.article)} </span>` : ""}${escapeHtml(w.lemma)}
          </a>
          ${w.gloss_en ? `<div style="font-size:0.82rem; color:var(--color-text-secondary);">${escapeHtml(formatGlossEn(w.gloss_en))}</div>` : ""}
        </div>`,
        )
        .join("")}
    </div>
  </main>
  ${renderLiveSearchScript(t, locale)}
</body>
</html>`;
}

export function renderPosDirectoryPage(
  pos: string,
  words: DirectoryWordSummary[],
  total: number,
  page: number,
  pageSize: number,
  locale: SeoLocale = "en",
): string {
  const t = getSeoStrings(locale);
  const prefix = seoPrefix(locale);
  const posSlug = dbPosToSlug(pos);
  const label = t.posLabel(pos);
  const totalFormatted = total.toLocaleString(locale === "de" ? "de-DE" : "en-US");
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const neutralPath = `/words/${posSlug}/`;
  const querySuffix = page > 1 ? `?page=${page}` : "";
  const pageTitle = t.posPageTitle(label, totalFormatted, page);
  const metaDesc = t.posPageMeta(label, totalFormatted);

  const prevLink = page > 1 ? `<a href="${prefix}/words/${escapeHtml(posSlug)}/${page - 1 > 1 ? `?page=${page - 1}` : ""}" class="btn-offline-action">${escapeHtml(t.prevPage)}</a>` : "";
  const nextLink = page < totalPages ? `<a href="${prefix}/words/${escapeHtml(posSlug)}/?page=${page + 1}" class="btn-offline-action">${escapeHtml(t.nextPage)}</a>` : "";

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  ${renderCanonicalAndHreflang(neutralPath, locale, querySuffix)}
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav(t, locale, { neutralPath, querySuffix })}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">${escapeHtml(t.breadcrumbHome)}</a><span>&gt;</span>
      <a href="${prefix}/words/">${escapeHtml(t.breadcrumbDictionary)}</a><span>&gt;</span>
      <strong>${escapeHtml(label)}</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:8px;">${escapeHtml(label)} (${escapeHtml(totalFormatted)})</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">${escapeHtml(t.posPageSubtitle(page, totalPages))}</p>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px;">
      ${words
        .map(
          (w) => `
        <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:8px; padding:8px 12px;">
          <a href="${prefix}/word/${encodeWordPath(w.file)}/" style="font-weight:600;">
            ${w.article ? `<span style="font-weight:700; opacity:0.8;">${escapeHtml(w.article)} </span>` : ""}${escapeHtml(w.lemma)}
          </a>
          ${w.gloss_en ? `<div style="font-size:0.82rem; color:var(--color-text-secondary);">${escapeHtml(formatGlossEn(w.gloss_en))}</div>` : ""}
        </div>`,
        )
        .join("")}
    </div>
    ${prevLink || nextLink ? `<nav class="pagination" aria-label="Pagination">${prevLink}<span>${escapeHtml(t.pageOf(page, totalPages))}</span>${nextLink}</nav>` : ""}
  </main>
  ${renderLiveSearchScript(t, locale)}
</body>
</html>`;
}

export function renderFalseFriendsHub(words: FalseFriendEntry[], locale: SeoLocale = "en"): string {
  const t = getSeoStrings(locale);
  const prefix = seoPrefix(locale);
  const neutralPath = "/words/false-friends/";

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t.ffHubTitle)}</title>
  <meta name="description" content="${escapeHtml(t.ffHubMeta)}">
  ${renderCanonicalAndHreflang(neutralPath, locale)}
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav(t, locale, { neutralPath })}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">${escapeHtml(t.breadcrumbHome)}</a><span>&gt;</span>
      <a href="${prefix}/words/">${escapeHtml(t.breadcrumbDictionary)}</a><span>&gt;</span>
      <strong>${escapeHtml(t.ffHubBreadcrumb)}</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">${escapeHtml(t.ffHubHeading)}</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">${escapeHtml(t.ffHubIntro)}</p>
    <div style="display:flex; flex-direction:column; gap:14px;">
      ${words
        .map(
          (w) => `
        <div class="warning-card" style="margin:0;">
          <div class="warning-card-title">
            <a href="${prefix}/word/${encodeWordPath(w.file)}/" style="font-size:1.15rem; color:var(--color-text);">${escapeHtml(w.lemma)}</a>
            <span style="font-size:0.9rem; font-weight:normal;">${escapeHtml(t.ffNotEnglish)} <strong>&ldquo;${escapeHtml(w.ff.en_word)}&rdquo;</strong></span>
          </div>
          <ul style="margin:8px 0 0 20px; font-size:0.92rem;">
            ${(w.ff.meanings || [])
              .map(
                (m) =>
                  `<li><strong>${escapeHtml(m.en)}</strong>: ${m.de?.length ? m.de.map((d) => escapeHtml(d)).join(", ") : `<em>${escapeHtml(w.lemma)}</em>`}</li>`,
              )
              .join("")}
          </ul>
        </div>`,
        )
        .join("")}
    </div>
  </main>
  ${renderLiveSearchScript(t, locale)}
</body>
</html>`;
}

export function renderConfusablePairsHub(words: ConfusablePairEntry[], locale: SeoLocale = "en"): string {
  const t = getSeoStrings(locale);
  const prefix = seoPrefix(locale);
  const neutralPath = "/words/confusable-pairs/";

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t.cpHubTitle)}</title>
  <meta name="description" content="${escapeHtml(t.cpHubMeta)}">
  ${renderCanonicalAndHreflang(neutralPath, locale)}
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav(t, locale, { neutralPath })}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">${escapeHtml(t.breadcrumbHome)}</a><span>&gt;</span>
      <a href="${prefix}/words/">${escapeHtml(t.breadcrumbDictionary)}</a><span>&gt;</span>
      <strong>${escapeHtml(t.cpHubBreadcrumb)}</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">${escapeHtml(t.cpHubHeading)}</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">${escapeHtml(t.cpHubIntro)}</p>
    <div style="display:flex; flex-direction:column; gap:16px;">
      ${words
        .map(
          (w) => `
        <div class="warning-card" style="margin:0;">
          <div class="warning-card-title">
            <a href="${prefix}/word/${encodeWordPath(w.file)}/" style="font-size:1.15rem; color:var(--color-text);">${escapeHtml(w.lemma)}</a>
            <span style="font-size:0.9rem; font-weight:normal;">(${escapeHtml(w.cp.this_note)})</span>
          </div>
          <div class="pair-grid">
            ${(w.cp.pairs || [])
              .map(
                (p) => `
              <div class="pair-box">
                <div class="pair-word"><a href="${renderConfusableTargetHref(p.other, prefix)}">${escapeHtml(p.other)}</a></div>
                <div style="font-size:0.85rem; color:var(--color-text-secondary); margin-top:4px;">${escapeHtml(p.other_note || p.en_word)}</div>
              </div>`,
              )
              .join("")}
          </div>
        </div>`,
        )
        .join("")}
    </div>
  </main>
  ${renderLiveSearchScript(t, locale)}
</body>
</html>`;
}

// -------------------------------------------------------------
// Sitemap Renderers
// -------------------------------------------------------------

export function renderSitemapIndex(lastmod: string): string {
  const files = [
    "sitemap-main.xml",
    "sitemap-nouns.xml",
    "sitemap-verbs.xml",
    "sitemap-adjectives.xml",
    "sitemap-other.xml",
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${files
  .map(
    (name) => `  <sitemap>
    <loc>${BASE_URL}/${name}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
  </sitemap>`,
  )
  .join("\n")}
</sitemapindex>`;
}

export function renderSitemapUrlSet(urls: SitemapUrl[], lastmod: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>`;
}

export function getMainSitemapUrls(): SitemapUrl[] {
  return [
    { loc: `${BASE_URL}/`, priority: "1.0", changefreq: "daily" },
    { loc: `${BASE_URL}/words/`, priority: "0.9", changefreq: "weekly" },
    { loc: `${BASE_URL}/words/false-friends/`, priority: "0.8", changefreq: "weekly" },
    { loc: `${BASE_URL}/words/confusable-pairs/`, priority: "0.8", changefreq: "weekly" },
    { loc: `${BASE_URL}/de/words/`, priority: "0.9", changefreq: "weekly" },
    { loc: `${BASE_URL}/de/words/false-friends/`, priority: "0.8", changefreq: "weekly" },
    { loc: `${BASE_URL}/de/words/confusable-pairs/`, priority: "0.8", changefreq: "weekly" },
    { loc: `${BASE_URL}/grammar/`, priority: "0.9", changefreq: "weekly" },
    ...GRAMMAR_SLUGS.map((slug) => ({
      loc: `${BASE_URL}/grammar/${slug}/`,
      priority: "0.8",
      changefreq: "monthly",
    })),
    { loc: `${BASE_URL}/privacy.html`, priority: "0.3", changefreq: "yearly" },
    { loc: `${BASE_URL}/support.html`, priority: "0.3", changefreq: "yearly" },
  ];
}
