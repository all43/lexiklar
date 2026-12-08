/**
 * Pure HTML & XML renderers for Lexiklar SEO pages (words, directory hubs, sitemaps).
 *
 * Shared between Cloudflare Pages Functions (edge SSR backed by D1) and unit tests.
 * Zero Node.js built-in imports so it runs cleanly in the Cloudflare Workers runtime.
 */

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

interface CaseRow {
  nom?: string;
  acc?: string;
  dat?: string;
  gen?: string;
}

const SINGULAR_ARTICLES: Record<string, CaseRow> = {
  M: { nom: "der", acc: "den", dat: "dem", gen: "des" },
  F: { nom: "die", acc: "die", dat: "der", gen: "der" },
  N: { nom: "das", acc: "das", dat: "dem", gen: "des" },
};

const PLURAL_ARTICLES: CaseRow = { nom: "die", acc: "die", dat: "den", gen: "der" };

const CASES = [
  { key: "nom" as const, label: "Nominativ" },
  { key: "acc" as const, label: "Akkusativ" },
  { key: "dat" as const, label: "Dativ" },
  { key: "gen" as const, label: "Genitiv" },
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
  padding: 16px 20px;
  margin: 24px 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  box-shadow: var(--shadow-sm);
}
.offline-info h3 { font-size: 1.05rem; font-weight: 700; margin-bottom: 2px; }
.offline-info p { font-size: 0.88rem; color: var(--color-text-secondary); }
.offline-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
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
.cta-banner { background: linear-gradient(135deg, #1a73e8, #0d47a1); color: #fff; border-radius: var(--border-radius); padding: 24px; margin: 36px 0; text-align: center; }
.cta-banner h2 { font-size: 1.4rem; margin-bottom: 8px; }
.cta-banner p { font-size: 0.95rem; opacity: 0.9; margin-bottom: 18px; max-width: 540px; margin-left: auto; margin-right: auto; }
.cta-buttons { display: flex; justify-content: center; flex-wrap: wrap; gap: 12px; }
.cta-btn-white { background: #fff; color: #1a73e8 !important; font-weight: 700; padding: 10px 18px; border-radius: 8px; text-decoration: none; }
.cta-btn-outline { border: 1.5px solid #fff; color: #fff !important; font-weight: 600; padding: 10px 18px; border-radius: 8px; text-decoration: none; }
.pagination { display: flex; justify-content: center; align-items: center; gap: 12px; margin-top: 28px; }
footer.page-footer { margin-top: 40px; padding-top: 24px; border-top: 1px solid var(--color-border); font-size: 0.85rem; color: var(--color-text-secondary); text-align: center; }
.footer-links { display: flex; justify-content: center; flex-wrap: wrap; gap: 16px; margin-bottom: 12px; }
`;

// -------------------------------------------------------------
// Shared Top Nav & Live Search Script
// -------------------------------------------------------------

function renderTopNav(encodedWordPath?: string): string {
  const appHref = encodedWordPath ? `lexiklar://word/${encodedWordPath}/` : "/";
  const appLabel = encodedWordPath ? "App öffnen" : "App starten";
  return `<header class="top-nav">
    <a href="/" class="brand-link">
      <img src="/icon.svg" alt="Lexiklar Logo" class="brand-logo" width="32" height="32">
      <span>Lexiklar</span>
    </a>
    <div class="nav-search">
      <svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
      <input type="search" placeholder="Deutsches Wort suchen…" id="searchInput" autocomplete="off" aria-label="Deutsches Wort suchen" aria-autocomplete="list" aria-controls="searchDropdown">
      <div class="search-dropdown" id="searchDropdown" role="listbox"></div>
    </div>
    <a href="${appHref}" class="app-cta-btn" title="In der Lexiklar App öffnen">
      <span>${appLabel}</span>
    </a>
  </header>`;
}

const LIVE_SEARCH_SCRIPT = `<script>
(function() {
  var input = document.getElementById('searchInput');
  var dropdown = document.getElementById('searchDropdown');
  if (!input || !dropdown) return;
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
      empty.textContent = 'No instant match for "' + q + '" — press Enter for full search';
      dropdown.appendChild(empty);
      dropdown.classList.add('open');
      return;
    }
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      var a = document.createElement('a');
      a.className = 'search-result';
      a.href = r.href;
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
        window.location.href = items[activeIdx].href;
      } else if (items.length > 0) {
        window.location.href = items[0].href;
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

// -------------------------------------------------------------
// Word Page Renderer
// -------------------------------------------------------------

function renderExampleDe(ex: Record<string, unknown>): string {
  if (ex.text_linked && typeof ex.text_linked === "string") {
    return (ex.text_linked as string).replace(/\[\[(.*?)\|(.*?)\]\]/g, (_match, word, target) => {
      const file = String(target).split("#")[0];
      return `<a href="/word/${encodeWordPath(file)}/" class="example-word-link">${escapeHtml(word)}</a>`;
    });
  }
  return escapeHtml(ex.text || "");
}

function renderConfusableTargetHref(other: string): string {
  const path = other.includes("/") ? other : `verbs/${other}`;
  return `/word/${encodeWordPath(path)}/`;
}

export function renderWordPage(wordRow: SeoWordRow): string {
  const data = JSON.parse(wordRow.data) as Record<string, unknown>;
  const exMap = JSON.parse(wordRow.examples || "{}") as Record<string, Record<string, unknown>>;

  const pos = wordRow.pos.toLowerCase();
  const posSlug = dbPosToSlug(wordRow.pos);
  const rawWord = String(data.word || wordRow.lemma);
  const article = String(data.article || wordRow.article || "");
  const gender = String(data.gender || wordRow.gender || "");
  const sounds = data.sounds as { ipa?: string }[] | undefined;
  const ipa = sounds?.[0]?.ipa ? String(sounds[0].ipa) : "";
  const fileKey = wordRow.file;
  const encodedPath = encodeWordPath(fileKey);
  const canonicalUrl = `${BASE_URL}/word/${encodedPath}/`;

  const senses = (data.senses as Record<string, unknown>[] | undefined) || [];
  const firstGlossEn = String(senses[0]?.gloss_en || formatGlossEn(wordRow.gloss_en, 1) || "");
  const titleArticle = article ? `${article} ` : "";

  let pageTitle = `${titleArticle}${rawWord} — Meaning, Declension & Conjugation | Lexiklar`;
  if (pos === "noun") {
    pageTitle = `${titleArticle}${rawWord}: Meaning, Gender & Declension (German) | Lexiklar`;
  } else if (pos === "verb") {
    pageTitle = `${rawWord}: German Conjugation, Auxiliary & Meaning | Lexiklar`;
  } else if (pos === "adjective") {
    pageTitle = `${rawWord}: German Meaning, Comparative & Declension | Lexiklar`;
  }

  let metaDesc = `German ${pos} '${rawWord}'`;
  if (article) metaDesc += ` (${article} ${rawWord}, plural ${String(data.plural_form || "—")})`;
  if (firstGlossEn) metaDesc += `: ${firstGlossEn}.`;
  if (pos === "noun") metaDesc += ` Full 4-case declension table, example sentences, and grammar rules.`;
  if (pos === "verb") metaDesc += ` Full conjugation (Präsens, Präteritum, Perfekt), auxiliary verb, and examples.`;
  metaDesc += ` 100% free, ad-free offline dictionary.`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "DefinedTerm",
    name: rawWord,
    inLanguage: "de",
    termCode: fileKey,
    description: firstGlossEn || undefined,
    disambiguatingDescription: article
      ? `${article} ${rawWord} (${gender === "M" ? "masculine" : gender === "F" ? "feminine" : "neuter"} noun)`
      : undefined,
    alternateName: data.plural_form || undefined,
  };

  const breadcrumbsLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Lexiklar", item: BASE_URL },
      { "@type": "ListItem", position: 2, name: "Wörterbuch", item: `${BASE_URL}/words/` },
      { "@type": "ListItem", position: 3, name: pos.charAt(0).toUpperCase() + pos.slice(1), item: `${BASE_URL}/words/${posSlug}/` },
      { "@type": "ListItem", position: 4, name: rawWord, item: canonicalUrl },
    ],
  };

  let genderClass = "";
  if (gender === "M") genderClass = "gender-m";
  else if (gender === "F") genderClass = "gender-f";
  else if (gender === "N") genderClass = "gender-n";

  // Senses
  let sensesHtml = "";
  if (senses.length) {
    sensesHtml = `<section class="senses-section"><h2 class="section-title">Bedeutungen &amp; Übersetzungen</h2>`;
    senses.forEach((s, idx) => {
      const senseNum = idx + 1;
      const glossEn = (s.gloss_en as string) || "";
      const glossEnFull = (s.gloss_en_full as string) || "";
      const glossDe = (s.gloss as string) || "";
      const tags = (s.tags as string[]) || [];

      const tagsHtml = tags.length
        ? `<div class="sense-tags">${tags.map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`).join("")}</div>`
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
              <div class="example-de">${renderExampleDe(ex)}</div>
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
        <div class="warning-card-title"><span>⚠️ Falscher Freund (False Friend Warning)</span></div>
        <p class="warning-card-desc"><strong>${escapeHtml(rawWord)}</strong> does <em>not</em> mean <strong>&ldquo;${escapeHtml(ff.en_word)}&rdquo;</strong> in English!</p>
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
          <div class="warning-card-title"><span>💡 Leicht zu verwechseln (Commonly Confused)</span></div>
          <p class="warning-card-desc"><strong>${escapeHtml(rawWord)}</strong> (${escapeHtml(cp.this_note)})</p>
          <div class="pair-grid">
            ${cp.pairs
              .map(
                (p) => `
              <div class="pair-box">
                <div class="pair-word"><a href="${renderConfusableTargetHref(p.other)}">${escapeHtml(p.other)}</a></div>
                <div style="font-size:0.85rem; color:var(--color-text-secondary); margin-top:4px;">${escapeHtml(p.other_note || p.en_word)}</div>
              </div>`,
              )
              .join("")}
          </div>
        </div>`;
    }
  }

  // Noun Declension Table
  let nounDeclHtml = "";
  if (pos === "noun" && data.case_forms) {
    const cf = data.case_forms as { singular?: CaseRow; plural?: CaseRow };
    const singArt = SINGULAR_ARTICLES[gender] || { nom: "", acc: "", dat: "", gen: "" };
    const rows = CASES.map((c) => {
      const sgForm = cf.singular?.[c.key] || rawWord;
      const plForm = cf.plural?.[c.key] || (data.plural_form as string) || "—";
      return `
        <tr>
          <th>${c.label}</th>
          <td><span class="${genderClass}">${singArt[c.key]}</span> ${escapeHtml(sgForm)}</td>
          <td><span class="gender-p">${PLURAL_ARTICLES[c.key]}</span> ${escapeHtml(plForm)}</td>
        </tr>`;
    }).join("");

    nounDeclHtml = `
      <section class="grammar-section">
        <h2 class="section-title">Deklination (Cases &amp; Declension)</h2>
        <div class="table-wrap">
          <table class="grammar-table" aria-label="Deklinationstabelle">
            <thead>
              <tr><th scope="col">Fall</th><th scope="col">Singular</th><th scope="col">Plural</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
  }

  // Verb Conjugation Table
  let verbConjHtml = "";
  if (pos === "verb" && data.conjugation) {
    const c = data.conjugation as { present?: Record<string, string>; preterite?: Record<string, string>; participle2?: string };
    const pres = c.present || {};
    const pret = c.preterite || {};
    const persons = [
      { key: "ich", label: "ich" },
      { key: "du", label: "du" },
      { key: "er", label: "er / sie / es" },
      { key: "wir", label: "wir" },
      { key: "ihr", label: "ihr" },
      { key: "sie", label: "sie / Sie" },
    ];
    const rows = persons
      .map((p) => `<tr><th>${p.label}</th><td>${escapeHtml(pres[p.key] || "—")}</td><td>${escapeHtml(pret[p.key] || "—")}</td></tr>`)
      .join("");

    verbConjHtml = `
      <section class="grammar-section">
        <h2 class="section-title">Konjugation (Conjugation)</h2>
        <div style="display:flex; gap:16px; margin-bottom:12px; font-size:0.9rem; flex-wrap:wrap;">
          <div><strong>Hilfsverb:</strong> ${escapeHtml(data.auxiliary || "haben")}</div>
          ${data.separable ? `<div><strong>Typ:</strong> trennbar (${escapeHtml(data.prefix)}|)</div>` : ""}
          ${c.participle2 ? `<div><strong>Partizip II:</strong> ${escapeHtml(c.participle2)}</div>` : ""}
        </div>
        <div class="table-wrap">
          <table class="grammar-table" aria-label="Konjugationstabelle">
            <thead><tr><th scope="col">Person</th><th scope="col">Präsens</th><th scope="col">Präteritum</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>`;
  }

  // Adjective Declension Table
  let adjDeclHtml = "";
  if (pos === "adjective") {
    const stem = rawWord.replace(/(e|en|er|el)$/, "") || rawWord;
    adjDeclHtml = `
      <section class="grammar-section">
        <h2 class="section-title">Deklination (Adjective Endings)</h2>
        ${
          data.comparative || data.superlative
            ? `<div style="display:flex; gap:20px; margin-bottom:14px; font-size:0.95rem; flex-wrap:wrap;">
                <div><strong>Positiv:</strong> ${escapeHtml(rawWord)}</div>
                <div><strong>Komparativ:</strong> ${escapeHtml(data.comparative || "—")}</div>
                <div><strong>Superlativ:</strong> ${escapeHtml(data.superlative || "—")}</div>
              </div>`
            : ""
        }
        <div class="table-wrap">
          <table class="grammar-table" aria-label="Adjektiv-Endungen">
            <thead>
              <tr>
                <th scope="col">Fall</th>
                <th scope="col">Maskulin (der ...)</th>
                <th scope="col">Feminin (die ...)</th>
                <th scope="col">Neutrum (das ...)</th>
                <th scope="col">Plural (die ...)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Nominativ</th>
                <td><span class="gender-m">der</span> ${escapeHtml(stem)}<span class="decl-ending">e</span></td>
                <td><span class="gender-f">die</span> ${escapeHtml(stem)}<span class="decl-ending">e</span></td>
                <td><span class="gender-n">das</span> ${escapeHtml(stem)}<span class="decl-ending">e</span></td>
                <td>die ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
              </tr>
              <tr>
                <th>Akkusativ</th>
                <td><span class="gender-m">den</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td><span class="gender-f">die</span> ${escapeHtml(stem)}<span class="decl-ending">e</span></td>
                <td><span class="gender-n">das</span> ${escapeHtml(stem)}<span class="decl-ending">e</span></td>
                <td>die ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
              </tr>
              <tr>
                <th>Dativ</th>
                <td><span class="gender-m">dem</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td><span class="gender-f">der</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td><span class="gender-n">dem</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td>den ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
              </tr>
              <tr>
                <th>Genitiv</th>
                <td><span class="gender-m">des</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td><span class="gender-f">der</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td><span class="gender-n">des</span> ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
                <td>der ${escapeHtml(stem)}<span class="decl-ending">en</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>`;
  }

  const grammarGuidesHtml = `
    <section class="grammar-links-section" style="margin-top:28px;">
      <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:10px;">Verwandte Grammatikthemen</h3>
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <a href="/grammar/cases/" class="usp-pill">Kasus (Cases Guide)</a>
        <a href="/grammar/noun-gender/" class="usp-pill">Der, Die, Das Regeln</a>
        <a href="/grammar/adjective-declension/" class="usp-pill">Adjektivdeklination</a>
        <a href="/grammar/modal-verbs/" class="usp-pill">Modalverben</a>
        <a href="/grammar/verb-prepositions/" class="usp-pill">Verben mit Präpositionen</a>
        <a href="/words/false-friends/" class="usp-pill">Falsche Freunde Liste</a>
        <a href="/words/confusable-pairs/" class="usp-pill">Leicht zu verwechseln</a>
      </div>
    </section>`;

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  <link rel="canonical" href="${canonicalUrl}">
  <meta name="robots" content="index, follow">
  <meta property="og:site_name" content="Lexiklar">
  <meta property="og:title" content="${escapeHtml(pageTitle)}">
  <meta property="og:description" content="${escapeHtml(metaDesc)}">
  <meta property="og:url" content="${canonicalUrl}">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="de_DE">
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
  ${renderTopNav(encodedPath)}

  <main class="container">
    <div class="usp-bar">
      <span class="usp-pill">✨ 100% Kostenlos</span>
      <span class="usp-pill">🚫 Keine Werbung</span>
      <span class="usp-pill">📶 Funktioniert Offline</span>
      <span class="usp-pill">📱 Web, iOS, Android</span>
    </div>

    <nav class="breadcrumbs" aria-label="Breadcrumb">
      <a href="/">Startseite</a><span>&gt;</span>
      <a href="/words/">Wörterbuch</a><span>&gt;</span>
      <a href="/words/${escapeHtml(posSlug)}/">${escapeHtml(pos.charAt(0).toUpperCase() + pos.slice(1))}</a><span>&gt;</span>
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
        <span class="badge badge-pos">${escapeHtml(pos)}</span>
        ${gender ? `<span class="badge badge-pos">${gender === "M" ? "Maskulinum" : gender === "F" ? "Femininum" : "Neutrum"}</span>` : ""}
        ${data.frequency ? `<span class="badge badge-freq">#${escapeHtml(data.frequency)}</span>` : ""}
        ${data.auxiliary ? `<span class="badge badge-aux">mit ${escapeHtml(data.auxiliary)}</span>` : ""}
        ${data.separable ? `<span class="badge badge-sep">trennbar</span>` : ""}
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
        <h3 id="offlineHeading">Offline-Wörterbuch (100% Kostenlos)</h3>
        <p>Nutze Lexiklar ohne Internet auf Reisen, im Flugzeug oder in der Bahn — komplett ohne Werbung.</p>
      </div>
      <div class="offline-actions">
        <a href="https://apps.apple.com/app/id6761269667" class="btn-offline-action" target="_blank" rel="noopener"><span> iOS App</span></a>
        <a href="https://play.google.com/store/apps/details?id=app.lexiklar" class="btn-offline-action" target="_blank" rel="noopener"><span>Android App</span></a>
        <a href="/?launch=${encodeURIComponent(`/word/${encodedPath}/`)}" class="btn-offline-action btn-offline-primary" id="btnWebOffline"><span>Web Offline-Modus</span></a>
      </div>
    </div>

    <div class="cta-banner">
      <h2>Lerne Deutsch mit voller Grammatik-Tiefe</h2>
      <p>Lexiklar erklärt Artikel, Kasus, Verben und typische Fehler ohne Werbung und ohne Abo. Funktioniert 100% offline auf deinem Smartphone und Tablet.</p>
      <div class="cta-buttons">
        <a href="lexiklar://word/${encodedPath}/" class="cta-btn-white">In Lexiklar öffnen</a>
        <a href="/" class="cta-btn-outline">Online-Wörterbuch nutzen</a>
      </div>
    </div>

    ${grammarGuidesHtml}

    <footer class="page-footer">
      <div class="footer-links">
        <a href="/">Home</a>
        <a href="/words/">Wörterbuch-Verzeichnis</a>
        <a href="/words/false-friends/">Falsche Freunde</a>
        <a href="/words/confusable-pairs/">Leicht zu verwechseln</a>
        <a href="/grammar/">Grammatik-Übersicht</a>
        <a href="/privacy.html">Datenschutz</a>
        <a href="/support.html">Hilfe &amp; Kontakt</a>
      </div>
      <p>&copy; 2026 Lexiklar. 100% kostenlos und werbefrei. Alle Rechte vorbehalten.</p>
    </footer>
  </main>

  ${LIVE_SEARCH_SCRIPT}
  <script>
    if ('caches' in window) {
      caches.open('lexiklar-db-version').then(function(c) {
        c.keys().then(function(keys) {
          if (keys.length > 0) {
            var h = document.getElementById('offlineHeading');
            if (h) h.innerHTML = '⚡️ Offline-Datenbank im Browser aktiv';
            var b = document.getElementById('btnWebOffline');
            if (b) {
              b.innerHTML = 'Interaktive App starten';
              b.href = '/?launch=' + encodeURIComponent(window.location.pathname);
            }
          }
        });
      });
    }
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
): string {
  const canonicalUrl = `${BASE_URL}/words/`;
  const pageTitle = `German Dictionary Directory — 25,000+ Words with Grammar | Lexiklar`;
  const metaDesc = `Browse 25,000+ German words with complete declension tables, verb conjugations, and article rules. 100% free, ad-free offline dictionary.`;

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  <link rel="canonical" href="${canonicalUrl}">
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav()}
  <main class="container">
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">Deutsches Wörterbuch (Dictionary Directory)</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">
      Über 25.000 deutsche Wörter mit vollständigen Deklinationstabellen, Konjugationen und Beispielsätzen. 100% kostenlos und werbefrei.
    </p>

    <h2 class="section-title">Wortarten (Parts of Speech)</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:12px; margin-bottom:32px;">
      ${posCounts
        .map(
          (p) => `
        <div class="sense-item" style="margin-bottom:0;">
          <a href="/words/${escapeHtml(dbPosToSlug(p.pos))}/" style="font-weight:700; font-size:1.1rem; display:block;">${escapeHtml(p.pos)}</a>
          <span style="font-size:0.85rem; color:var(--color-text-secondary);">${p.count} Einträge</span>
        </div>`,
        )
        .join("")}
    </div>

    <h2 class="section-title">Spezielle Themen &amp; Fallen</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:14px; margin-bottom:36px;">
      <div class="warning-card" style="margin:0;">
        <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:6px;"><a href="/words/false-friends/">⚠️ Falsche Freunde (False Friends)</a></h3>
        <p style="font-size:0.88rem; color:var(--color-text-secondary);">Wörter wie <em>aktuell</em> (nicht &ldquo;actual&rdquo;) oder <em>Chef</em> (nicht &ldquo;chef&rdquo;).</p>
      </div>
      <div class="warning-card" style="margin:0;">
        <h3 style="font-size:1.05rem; font-weight:700; margin-bottom:6px;"><a href="/words/confusable-pairs/">💡 Leicht zu verwechseln</a></h3>
        <p style="font-size:0.88rem; color:var(--color-text-secondary);">Paare wie <em>kennen vs wissen</em> oder <em>liegen vs legen</em> im direkten Vergleich.</p>
      </div>
    </div>

    <h2 class="section-title">Häufigste Wörter (Most Common German Words)</h2>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px;">
      ${topWords
        .map(
          (w) => `
        <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:8px; padding:8px 12px;">
          <a href="/word/${encodeWordPath(w.file)}/" style="font-weight:600;">
            ${w.article ? `<span style="font-weight:700; opacity:0.8;">${escapeHtml(w.article)} </span>` : ""}${escapeHtml(w.lemma)}
          </a>
          ${w.gloss_en ? `<div style="font-size:0.82rem; color:var(--color-text-secondary);">${escapeHtml(formatGlossEn(w.gloss_en))}</div>` : ""}
        </div>`,
        )
        .join("")}
    </div>
  </main>
  ${LIVE_SEARCH_SCRIPT}
</body>
</html>`;
}

export function renderPosDirectoryPage(
  pos: string,
  words: DirectoryWordSummary[],
  total: number,
  page: number,
  pageSize: number,
): string {
  const posSlug = dbPosToSlug(pos);
  const label = pos.charAt(0).toUpperCase() + pos.slice(1).toLowerCase();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const canonicalUrl =
    page > 1 ? `${BASE_URL}/words/${posSlug}/?page=${page}` : `${BASE_URL}/words/${posSlug}/`;
  const pageTitle = `German ${label}s (${total.toLocaleString("en-US")} Words)${page > 1 ? ` — Page ${page}` : ""} | Lexiklar`;
  const metaDesc = `Browse ${total.toLocaleString("en-US")} German ${label.toLowerCase()} entries with meanings, grammar tables, and example sentences. 100% free, ad-free offline dictionary.`;

  const prevLink = page > 1 ? `<a href="/words/${escapeHtml(posSlug)}/${page - 1 > 1 ? `?page=${page - 1}` : ""}" class="btn-offline-action">&larr; Previous</a>` : "";
  const nextLink = page < totalPages ? `<a href="/words/${escapeHtml(posSlug)}/?page=${page + 1}" class="btn-offline-action">Next &rarr;</a>` : "";

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  <link rel="canonical" href="${canonicalUrl}">
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav()}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">Startseite</a><span>&gt;</span>
      <a href="/words/">Wörterbuch</a><span>&gt;</span>
      <strong>${escapeHtml(label)}</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:8px;">${escapeHtml(label)} (${total.toLocaleString("en-US")})</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">Page ${page} of ${totalPages}</p>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px;">
      ${words
        .map(
          (w) => `
        <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:8px; padding:8px 12px;">
          <a href="/word/${encodeWordPath(w.file)}/" style="font-weight:600;">
            ${w.article ? `<span style="font-weight:700; opacity:0.8;">${escapeHtml(w.article)} </span>` : ""}${escapeHtml(w.lemma)}
          </a>
          ${w.gloss_en ? `<div style="font-size:0.82rem; color:var(--color-text-secondary);">${escapeHtml(formatGlossEn(w.gloss_en))}</div>` : ""}
        </div>`,
        )
        .join("")}
    </div>
    ${prevLink || nextLink ? `<nav class="pagination" aria-label="Pagination">${prevLink}<span>Page ${page} / ${totalPages}</span>${nextLink}</nav>` : ""}
  </main>
  ${LIVE_SEARCH_SCRIPT}
</body>
</html>`;
}

export function renderFalseFriendsHub(words: FalseFriendEntry[]): string {
  const canonicalUrl = `${BASE_URL}/words/false-friends/`;
  const pageTitle = `German False Friends List (Falsche Freunde) — Avoid Common Pitfalls | Lexiklar`;
  const metaDesc = `Essential list of German-English false friends (Falsche Freunde). Avoid confusing aktuell with actual, Gift with gift, Chef with chef. Free grammar reference.`;

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  <link rel="canonical" href="${canonicalUrl}">
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav()}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">Startseite</a><span>&gt;</span>
      <a href="/words/">Wörterbuch</a><span>&gt;</span>
      <strong>Falsche Freunde</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">⚠️ Falsche Freunde (German False Friends)</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">
      German and English share many cognates, but beware of &ldquo;false friends&rdquo; (Falsche Freunde) — words that look or sound almost identical in both languages but have completely different meanings.
    </p>
    <div style="display:flex; flex-direction:column; gap:14px;">
      ${words
        .map(
          (w) => `
        <div class="warning-card" style="margin:0;">
          <div class="warning-card-title">
            <a href="/word/${encodeWordPath(w.file)}/" style="font-size:1.15rem; color:var(--color-text);">${escapeHtml(w.lemma)}</a>
            <span style="font-size:0.9rem; font-weight:normal;">&ne; English <strong>&ldquo;${escapeHtml(w.ff.en_word)}&rdquo;</strong></span>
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
  ${LIVE_SEARCH_SCRIPT}
</body>
</html>`;
}

export function renderConfusablePairsHub(words: ConfusablePairEntry[]): string {
  const canonicalUrl = `${BASE_URL}/words/confusable-pairs/`;
  const pageTitle = `Commonly Confused German Words (Verwirrende Wörter) | Lexiklar`;
  const metaDesc = `Direct comparison of easily confused German words: kennen vs wissen, liegen vs legen, anfangen vs beginnen. Clear usage explanations and examples.`;

  return `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(metaDesc)}">
  <link rel="canonical" href="${canonicalUrl}">
  <style>${CRITICAL_CSS}</style>
</head>
<body>
  ${renderTopNav()}
  <main class="container">
    <nav class="breadcrumbs">
      <a href="/">Startseite</a><span>&gt;</span>
      <a href="/words/">Wörterbuch</a><span>&gt;</span>
      <strong>Leicht zu verwechseln</strong>
    </nav>
    <h1 style="font-size:2rem; font-weight:800; margin-bottom:10px;">💡 Leicht zu verwechselnde deutsche Wörter</h1>
    <p style="color:var(--color-text-secondary); margin-bottom:24px;">
      German learners often struggle with subtle distinctions between similar verbs and nouns. Here is a curated guide comparing confusing pairs side by side.
    </p>
    <div style="display:flex; flex-direction:column; gap:16px;">
      ${words
        .map(
          (w) => `
        <div class="warning-card" style="margin:0;">
          <div class="warning-card-title">
            <a href="/word/${encodeWordPath(w.file)}/" style="font-size:1.15rem; color:var(--color-text);">${escapeHtml(w.lemma)}</a>
            <span style="font-size:0.9rem; font-weight:normal;">(${escapeHtml(w.cp.this_note)})</span>
          </div>
          <div class="pair-grid">
            ${(w.cp.pairs || [])
              .map(
                (p) => `
              <div class="pair-box">
                <div class="pair-word"><a href="${renderConfusableTargetHref(p.other)}">${escapeHtml(p.other)}</a></div>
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
  ${LIVE_SEARCH_SCRIPT}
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
