---
paths:
  - "src/**"
  - "plugins/**"
  - "workers/**"
  - ".github/**"
---

# App Runtime Architecture

## Persistent storage (`src/utils/storage.ts`)
Uses `@capacitor/preferences` (iOS UserDefaults / Android SharedPreferences on native, localStorage on web/PWA). All known keys are preloaded into an in-memory `Map` at startup so that Vue `data()` initializers and module-level code can read synchronously via `getCached(key)`. Writes via `setItem(key, value)` update the cache immediately and persist asynchronously.

## Database layer (`src/utils/db.ts`, `src/utils/db-native.ts`)

Two backends, selected at startup via `Capacitor.isNativePlatform()`:

**Native (iOS/Android)** — `db-native.ts` uses `lexiklar-sqlite`, a custom Capacitor plugin (`plugins/lexiklar-sqlite/`) that wraps platform-built-in SQLite (iOS `sqlite3` C library, Android `android.database.sqlite`). No WASM, no Web Worker, no Cache API. The plugin copies the bundled DB from app assets to its storage on first launch, and compares `db-version.txt` against the installed version on app updates.

**Web/PWA** — `db.ts` runs SQLite in a Web Worker via `@sqlite.org/sqlite-wasm` (`sqlite3_deserialize` in-memory). DB bytes are cached using the **Cache API** (`caches.open()`). Flow:
  1. Try Cache API — if cached, load silently (skips `db-version.txt` check to avoid invalidation on SW update)
  2. If not cached: show download prompt with real size fetched from manifest
  3. User taps Download → `downloadDb()` fetches gzipped from `cdn.lexiklar.app` (R2)
  4. Decompresses via `DecompressionStream` or `fflate` fallback (iOS < 16.4)
  5. Cache downloaded bytes via Cache API for next time

All 20+ public query functions (`getWord`, `searchByLemma`, etc.) call the internal `query(sql, bind)` function which routes to the appropriate backend. The public API is identical regardless of platform.

**Gzip decompression** (web only): `DecompressionStream("gzip")` is a native streaming API (Chrome 80+, Firefox 113+, Safari 16.4+). Progress is tracked against the known uncompressed size from the manifest.

**Download loop prevention** (web only): `initDb()` does NOT compare cached version against `db-version.txt` (which changes on every build). Version validation happens via OTA update check instead.

**DB version hash** — content-deterministic, computed in `build-index.ts` from row-level content hashes (`SELECT file, hash FROM words` + `SELECT id, hash FROM examples`) plus `word_forms` row count and `PRAGMA table_info(words)` column list. Any data change, new search-indexed form, or schema column addition produces a new hash. Two builds of identical data always produce the same hash regardless of runner or timing. `built_at` is a full ISO timestamp (not just date).

**Schema version** — `meta.schema_version` (integer) is written by `build-index.ts` and checked by `initDb()` (web only) against `MIN_SCHEMA_VERSION` in `db.ts`. If the cached DB has a lower schema version, `initDb()` calls `cacheClear()` and throws `"download-needed"`, triggering the re-download prompt automatically. Bump both values in sync whenever columns are added or removed from the `words` table. Current: `schema_version = 4` (v3: added `superlative`; v4: added `acc_form`).

**Anti-downgrade guard** — `checkForUpdates()` requires the manifest's `built_at` to be >30 min newer than the local DB's timestamp. Prevents spurious updates when the bundled DB is ahead of R2 (e.g. `publish-data` pipeline delayed or failed). Same content hash = same data = no update regardless of timestamps.

**Native CORS** — `CapacitorHttp` is enabled in `capacitor.config.json`, routing all native `fetch()` calls through Swift/Kotlin networking instead of WKWebView. This bypasses CORS restrictions on `cdn.lexiklar.app` (which only allows `https://lexiklar.app` origins, not `capacitor://localhost`).

## Deep links

**Web (PWA)**: F7's `browserHistory` + `browserHistoryInitialMatch` on the main view handles `/word/:pos/:file/` and `/search/:query/` on reload. `main.ts` seeds browser history with `/` before pushing the deep path (preserving query string) so the back button returns home. `/favorites/` is handled in `App.vue`'s `onMounted` by switching tabs via `f7.tab.show()`. Query params `?sense=N` and `?section=<name>` are read by `WordPage.vue` and deferred to `onPageAfterIn` (or fired immediately if the page transition already completed).

**Native (iOS/Android)**: Custom URL scheme `lexiklar://` registered in `Info.plist` (`CFBundleURLTypes`) and `AndroidManifest.xml` (intent-filter via `@string/custom_url_scheme`). `@capacitor/app`'s `appUrlOpen` listener in `App.vue` parses the URL (stripping `lexiklar:///` prefix manually — `new URL()` misparses custom schemes by treating the first path segment as hostname) and navigates F7's router via `router.navigate(path + search)`. `f7route.query.section` is read by `WordPage.vue` identically to the web path.

| URL | Platform |
|---|---|
| `lexiklar://word/nouns/Tisch/` | native |
| `lexiklar://word/nouns/Tisch/?sense=2` | native |
| `lexiklar://word/nouns/Tisch/?section=grammar` | native |
| `lexiklar://word/verbs/kennen/?section=confusable-pairs` | native |
| `lexiklar://word/adjectives/schnell/?section=grammar&tab=table` | native |
| `lexiklar://word/adjectives/groß/?section=grammar&tab=rules` | native |
| `lexiklar://search/Bank/` | native |
| `lexiklar://favorites/` | native |
| `lexiklar://grammar/` | native |
| `lexiklar://grammar/noun-gender/` | native |
| `/word/nouns/Tisch/?section=grammar` | web |
| `/search/Bank/` | web |
| `/favorites/` | web |
| `/grammar/` | web |
| `/grammar/noun-gender/` | web |

**Grammar pages** (`/grammar/*`) are listed and searched from a single source of truth, `src/data/grammar-topics.ts` (`slug` + `titleKey` + bilingual `keywords`) — see schema-and-search.md → Grammar Topic Search for the client-side search mechanics. They are routed through `#tab-search` (the only view with `browserHistory: true`) so their URLs update in the browser bar. `SettingsPage` navigates programmatically via `f7.tab.show("#tab-search"); f7.views.get("#tab-search")?.router.navigate("/grammar/")`. The `appUrlOpen` handler treats `/grammar/` paths identically to `/word/` and `/search/`. The `main.ts` history seeder inserts an intermediate `/grammar/` entry for subpages (e.g. `/grammar/noun-gender/` seeds `["/" → "/grammar/" → "/grammar/noun-gender/"]`) so the back button lands on `/grammar/` with the correct URL.

**`?section=<name>` convention** — scrolls `WordPage` to element `#word-<name>` after load. Supported values: `grammar` (`#word-grammar`), `false-friend` (`#word-false-friend`), `confusable-pairs` (`#word-confusable-pairs`). Scroll is scoped to `.page-current` to avoid hitting same-named IDs on stale pages kept in F7's DOM stack. Section is read from `f7route.query.section` on both web and native.

**`?tab=<view>` convention** — for adjective word pages, overrides the cached tab preference. Values: `table` (declension table) or `rules` (condensed rules view). Passed as `initialView` prop to `AdjectiveDeclension.vue`, taking precedence over the `CONDENSED_GRAMMAR_KEY` preference. Combinable with `?section=grammar` to both scroll and set the tab in one URL.

Test on simulator: `xcrun simctl openurl booted "lexiklar:///word/nouns/Tisch/?section=grammar"`

## Custom SQLite plugin (`plugins/lexiklar-sqlite/`)

A minimal Capacitor plugin using platform-native SQLite. No encryption, no external dependencies. SPM-native (no CocoaPods).

**API** (`src/definitions.ts`):
- `open({ path, readOnly })` — open DB (Android copies the bundled DB on first use; iOS opens the bundled DB read-only and copies on first write)
- `query({ sql, params })` → `{ rows: Record<string, unknown>[] }`
- `execute({ sql, transaction })` → `{ changes: number }` — multi-statement SQL for OTA patches
- `close()` / `deleteDatabase({ path })` / `getDatabasePath()`

**Write safety** — every write that replaces the DB file goes to a temp file first and is renamed into place only once complete: the first-launch asset copy (Android), copy-on-write from the bundle (iOS), and `importDatabaseFromUrl` (both — downloads to `<db>.download`, rejects non-2xx, and iOS rejects gzip without an end-of-stream marker). The current DB stays open and untouched until then, so a killed app or failed download never leaves a truncated DB that later launches would open. `open()` deletes stale `.tmp`/`.download` leftovers; deleting or replacing a DB also removes `-journal`/`-wal`/`-shm` side files. The swap itself (close → rename → reopen) runs under the DB lock (`SqliteDb.swapFile` on iOS, `synchronized (db)` on Android), so the connection is open on the new file afterwards even if a WebView reload reopened it during the download, and `open()` skips the leftover cleanup while an import is running. `applyUpdate()` reopens the DB if a native import fails.

**Parameter binding** is typed on all three backends (null / integer / real / text). Android uses `rawQueryWithFactory` + `SQLiteQuery.bind*` — plain `rawQuery(String[])` binds everything as text and throws on null.

**Structure**: `ios/SqliteDb/` (Swift target `SqliteDb` — the core SQLite wrapper, no Capacitor dependency), `ios/Plugin/` (Capacitor bridge target, imports `SqliteDb`), `android/src/main/` (Java). Tests in `ios/Tests/` (20 unit tests for `SqliteDb`, incl. truncated/non-gzip input, NSNull binding and `swapFile`, fixture DB in `Fixtures/` — a folder named `Resources` breaks iOS bundle code signing). Run via `cd plugins/lexiklar-sqlite && pnpm test:ios` (`xcodebuild test` on an iOS simulator — `swift test` can't work because it builds the iOS-only Capacitor package for macOS). Requires a prior `npx cap sync ios`.

**Package.swift** finds Capacitor by walking up from its own directory to `ios/App/CapApp-SPM/symlinks/capacitor-ios` (the link `cap sync` creates), so it resolves both from `plugins/` and from pnpm's hard-linked copy in `node_modules/.pnpm`. The `.package(name:path:)` call uses variables on purpose — `cap sync` only rewrites dependency calls that name Capacitor literally, and its rewrite would pin a path valid from `node_modules` only. pnpm copies only the folders in `package.json` `files`; editing the plugin can break its hard links, so after changing plugin files run `pnpm install --force` before syncing.

**Why custom**: `@capacitor-community/sqlite` requires CocoaPods (no SPM support). Capawesome SQLite is paywalled. Our needs are minimal (open, query, execute, close) so a ~300-line custom plugin is simpler and dependency-free.

## Grammar Table Color System

Declension tables use a consistent color system defined as CSS custom properties in `src/css/app.css` (`:root` scope), with dark mode overrides under `.dark` and high-contrast overrides under `.high-contrast`:

| Token | Light (700-level) | Dark (200-level) | High contrast light | High contrast dark | Usage |
|---|---|---|---|---|---|
| `--color-gender-m` | `#1976d2` (blue-700) | `#90caf9` (blue-200) | `#0d47a1` (blue-900) | `#bbdefb` (blue-100) | Masculine articles |
| `--color-gender-f` | `#c2185b` (pink-700) | `#f48fb1` (pink-200) | `#880e4f` (pink-900) | `#fce4ec` (pink-100) | Feminine articles |
| `--color-gender-n` | `#388e3c` (green-700) | `#a5d6a7` (green-200) | `#1b5e20` (green-900) | `#c8e6c9` (green-100) | Neuter articles |
| `--color-rule-match` | `#4caf50` (green) | `#66bb6a` | — | — | Rule badges (n-Deklination), n-declension endings |
| `--color-rule-exception` | `#ff9800` (orange) | `#ffa726` | — | — | Gender rule exception badges |
| `--color-vowel-change` | `#d32f2f` (red) | `#ef5350` | — | — | Umlaut vowel changes in plural forms |
| `var(--f7-theme-color)` | — | — | — | — | Adjective declension endings |
| `--color-tag-register` / `-bg` | amber | lighter amber | — | — | Sense register tags (informal, fig., dated…) |
| `--color-tag-dialect` / `-bg` | blue | lighter blue | — | — | Sense dialect tags (Austrian, Swiss, regional…) |
| `--color-tag-domain` / `-bg` | purple | lighter purple | — | — | Sense domain tags (physics, law, finance…) |
| `--color-tag-grammar-bg` | grey `rgba(0,0,0,.06)` | white tint | — | — | Sense grammar tags (transitive, reflexive…) |

The gender colors were updated to Material 700-level in light mode (WCAG AA pass ≥5:1 on white), Material 200-level in dark mode, and Material 900/100 for high-contrast. The previous `.decl-article { opacity: 0.8 }` rule was removed as it compounded contrast issues.

Global classes `.gender-m`, `.gender-f`, `.gender-n` use `!important` to override component-level `color` rules (e.g. `.decl-num-header`).

### High-contrast mode (`HIGH_CONTRAST_KEY = "lexiklar_high_contrast"`)

A user-controlled toggle in Settings (under the theme picker) applies `.high-contrast` to `<html>`. This activates 900/100-level gender colors, bold badge font-weight, F7 Material "vibrant" color scheme, and bolder article font-weight. `applyHighContrast(on: boolean)` in `src/js/theme.ts` toggles the class and dynamically switches F7's scheme:

```ts
const app = f7 as any;
app.mdColorScheme = on ? "vibrant" : "default";
app.setColors(); // reads app.colors + app.mdColorScheme — takes NO arguments
```

`initTheme()` also calls `applyHighContrast()` on startup. The `@media (prefers-contrast: more)` query applies the same 900/100-level values automatically for OS-level high-contrast preference.

### Adjective declension highlighting (`AdjectiveDeclension.vue`)
- **Condensed rules view**: articles colored by gender; in the no-article (strong) section, collocation nouns colored by gender instead
- **Full table view**: column headers M/F/N colored by gender; endings highlighted in theme color

### Noun declension highlighting (`NounDeclension.vue`)
- **Articles**: singular articles colored by gender (`.gender-m/f/n`); plural articles uncolored
- **N-declension endings**: detected via `isNDeclension` computed property (masculine, acc=dat=gen≠nom). Added suffix highlighted in green (`--color-rule-match`), matching the "n-Deklination" badge
- **Umlaut in plurals**: `splitUmlaut()` from `src/utils/umlaut.ts` compares singular nom with each plural form character-by-character. Detects a→ä, o→ö, u→ü, au→äu (digraph highlighted as unit). Changed vowel highlighted in red (`--color-vowel-change`). Works for compounds (Krankenhaus→Krankenhäuser). 36 test cases in `tests/umlaut.test.ts`

## Adjective declension rules

`data/rules/adj-endings.json` — static lookup table of standard endings:

```json
{
  "strong": {
    "masc":   { "nom": "er",  "acc": "en",  "dat": "em",  "gen": "en" },
    "fem":    { "nom": "e",   "acc": "e",   "dat": "er",  "gen": "er" },
    "neut":   { "nom": "es",  "acc": "es",  "dat": "em",  "gen": "en" },
    "plural": { "nom": "e",   "acc": "e",   "dat": "en",  "gen": "er" }
  },
  "weak":  { "..." },
  "mixed": { "..." }
}
```

At runtime, for a regular adjective: `form = declension_stem + endings[declType][gender][case]`.

## i18n (`src/js/i18n.ts`)
Two locales: **English** (default) and **German**. UI chrome is translated; grammar terminology (Indikativ, Konjunktiv, Nom., etc.) stays in German in both modes.

```js
import { t } from "../js/i18n.js";
// In template: {{ t('verb.zuInfinitive') }}
// In script:   computed: { t() { return t; } }
```

- Keys are namespaced by component/domain: `tab.*`, `word.*`, `noun.*`, `adj.*`, `verb.*`, `related.*`, `settings.*`, `report.*`, `pwa.*`, `dbUpdate.*`
- `t(key)` falls back to English, then to the raw key — so missing translations degrade gracefully
- Locale preference stored via `@capacitor/preferences` under `lexiklar_language` (`"auto" | "en" | "de"`)
- `"auto"` resolves to `"de"` if `navigator.language` starts with `"de"`, otherwise `"en"`
- **When adding UI text**: add the key to both `en` and `de` blocks. Grammar term labels (Partizip I, Infinitiv mit zu) stay in German in both locales.

## PWA (Progressive Web App)

Configured via `vite-plugin-pwa` in `vite.config.ts`. Capacitor provides no PWA infrastructure — it only provides cross-platform plugin APIs with web fallbacks.

**Service worker** (Workbox, `generateSW` mode):
- **Precaches app shell**: JS, CSS, HTML, fonts, icons (~2.3 MB, 13 entries)
- **Excludes from precache**: `data/lexiklar.db`, `sqlite3/*.wasm`, sqlite3 helper workers — large, handled separately
- **Runtime caching**:
  - `db-version.txt` → `NetworkFirst` (always check for fresh version)
  - `lexiklar.db` → `CacheFirst` (large file, versioned by db.ts Cache API logic)
  - `sqlite3.wasm` → `CacheFirst` (stable binary, rarely changes)
- **NavigateFallback**: `index.html` for SPA routing — except `/word/`, `/words/`, `/api/`, `/sitemap*` (denylisted, these have Cloudflare Pages Functions)
- **`/word/*` navigations** (custom route in `vite.config.ts`): offline DB cached (`WEB_DB_CACHE_NAME` / `WEB_DB_CACHE_KEY` in `db-paths.ts`) → precached app shell, **no network**; no DB → network (SSR word page); no DB + offline → app shell. Rule: with the DB present the web app makes no network calls except update checks. The handler is serialized by Workbox, so it inlines the cache name/key literals — `tests/seo-d1.test.ts` asserts they match `db-paths.ts`
- **Favicon** (`icon.svg`) is precached via `includeAssets` — without a declared, precached icon the browser fetches `/favicon.ico` on every launch

**Browser-evicted DB** (`src/utils/offline-marker.ts`): after a download, `POST /api/offline-marker` sets a server-side cookie `lexiklar_offline=1` (400 days) and the app calls `navigator.storage.persist()`. A server-set cookie survives what wipes the Cache API (Safari's 7-day purge of script-writable storage, quota eviction), so "no DB + cookie" = the browser removed it → `dbEvicted` → SearchPage shows a "your offline dictionary was removed" notice (download again / continue online), and SSR word pages swap their offline card text. `cacheClear()` deletes the cookie, since an app-initiated removal (Settings, corruption, schema bump) is not an eviction.

**Update flow** (`registerType: 'prompt'`):
- When a new SW is detected, `PwaUpdatePrompt.vue` shows a toast at the bottom of the screen
- User taps "Update" → `updateServiceWorker()` activates the new SW and reloads
- User taps "Later" → dismisses until next visit
- Only shown on web (`v-if="isWeb"` in App.vue) — native builds don't use the SW

**Web app manifest** (generated by plugin):
- `name: "Lexiklar"`, `display: "standalone"`, `theme_color: "#1a73e8"`
- Icons: `pwa-192x192.png`, `pwa-512x512.png` (+ maskable), `apple-touch-icon.png`
- Generated from SVG source at `public/icon.svg`

**COOP/COEP headers**: set in `vite.config.ts` `server.headers` for dev only. Not needed in production — the web WASM path uses `sqlite3_deserialize` with plain `ArrayBuffer`, not `SharedArrayBuffer`. Native builds don't use WASM at all.

**Cloudflare Pages deployment**:
- `npm run deploy` — removes `lexiklar.db` from `dist/` (exceeds 25 MB limit) and deploys to Cloudflare Pages
- App shell (~4 MB: JS, CSS, HTML, WASM, icons) is served from `lexiklar.app`
- DB is fetched from `cdn.lexiklar.app` (R2) on first load after user confirmation
- Auto-deploy via `.github/workflows/deploy-pwa.yml` on push to `src/`, `public/`, etc.

**Cloudflare R2** (`cdn.lexiklar.app`):
- Bucket `lexiklar-data` with custom domain `cdn.lexiklar.app`
- CORS: restricted to `https://lexiklar.app` and `https://*.lexiklar.app`
- Stores: `manifest.json`, `lexiklar.db`, `lexiklar.db.gz`, `patches/*.sql.gz`, `bundles/cap<major>/<version>.zip`
- Updated by `.github/workflows/publish-data.yml` via `wrangler r2 object put`

**Interaction with OTA DB updates**: the SW does not interfere with `checkForUpdates()` — those are cross-origin fetches to CDN URLs which bypass the SW's scope.

**App version vs DB version**: these are independent. App version (`package.json`) tracks UI/code; DB version (content hash in `db-version.txt`) tracks dictionary data; SW version is implicit from Workbox content hashes.

## OTA Updates

Three independent update channels:

| Channel | What updates | Mechanism | Trigger |
|---|---|---|---|
| **PWA service worker** | App shell (HTML/CSS/JS) on web | Workbox `registerType: 'prompt'` → `PwaUpdatePrompt.vue` | Automatic (SW lifecycle) |
| **DB data update** | Dictionary content (words, examples) | `checkForUpdates()` in `db.ts` → `DbUpdatePrompt.vue` toast | Auto on startup (24h throttle) + manual in Settings |
| **Capawesome live update** | App shell on native iOS/Android | `@capawesome/capacitor-live-update` → `live-update.ts` → `AppUpdatePrompt.vue` toast | Auto on startup (no throttle) + manual in Settings |

**Asset hosting**:
- **R2 CDN** (`cdn.lexiklar.app`) — all assets: `manifest.json`, `lexiklar.db`, `lexiklar.db.gz`, `patches/*.sql.gz`, `bundles/cap<major>/<version>.zip`
- **GitHub Releases** — `data-*` tags kept for archival only

**Unified manifest format** (on the `manifest` release):
```json
{
  "db": {
    "current_version": "<16-char DB hash>",
    "built_at": "YYYY-MM-DD",
    "patches": { "<old_version>": { "url": "https://cdn.lexiklar.app/patches/old_to_new.sql.gz", "size": 1234 } },
    "full_db_size": 232763392,
    "full_db_gz": { "url": "https://cdn.lexiklar.app/lexiklar.db.gz", "size": 54242223 }
  },
  "bundle": { "current_version": "1.2.3", "url": "https://cdn.lexiklar.app/bundles/1.2.3.zip", "size": 2345678 },
  "bundles": {
    "9": { "current_version": "1.3.0", "url": "https://cdn.lexiklar.app/bundles/cap9/1.3.0.zip", "size": 2345678 }
  }
}
```

**OTA bundles are keyed by Capacitor major** (`bundles["<major>"]`). A JS bundle must only run on a native shell built with the same Capacitor major — the JS bridge and native plugins have to match. Clients read `bundles[__CAPACITOR_MAJOR__]` (Vite define from the installed `@capacitor/core`). The legacy `bundle` key is what Capacitor 8 store builds read (their code can't change), so `deploy-pwa.yml` only writes it for Capacitor 8 bundles — it stays frozen at the last Capacitor 8 bundle. When bumping Capacitor's major, nothing else is needed: the new major gets its own slot and old store builds keep their own.

All asset URLs in the manifest are absolute R2 CDN URLs (`cdn.lexiklar.app`).

**DB update flow**:
1. `main.ts` calls `checkForUpdates()` after `initDb()` (fire-and-forget, 24h throttle via `lexiklar_last_update_check`)
2. Fetches `manifest.json` from `cdn.lexiklar.app`, reads `db` section, compares `current_version` against local DB `meta.version`
3. Prefers gzipped SQL patch (small) over full DB download (large) — patches are keyed by source version
4. **Patch apply**: download gzipped SQL → decompress → `exec_batch` (transactional). On native, plugin writes to disk directly (no serialize/cache step). On web, worker applies patch then serializes back to Cache API.
5. **Full DB replace (web)**: streams decompressed bytes to Cache API first, then reads back into worker — avoids ~500 MB peak memory that crashes iOS Safari. **On native**: `nativeImportDatabaseFromUrl()` downloads + decompresses entirely in native code (streaming gzip via zlib on iOS, GZIPInputStream on Android) — avoids the ~500 MB JS memory peak from base64-encoding 128 MB through the Capacitor bridge.
6. `DbUpdatePrompt.vue` shows a toast; user can apply immediately or dismiss. Hides itself while an app shell update is pending (app update takes priority)

**Manifest fetch deduplication**: `fetchManifest()` in `db.ts` is shared by both `checkForUpdates()` and `checkAppUpdate()`. A `pendingFetch` promise deduplicates concurrent callers — prevents CapacitorHttp from failing one of two simultaneous requests to the same URL.

**Capawesome flow** (`src/utils/live-update.ts`):
1. `notifyReady()` called on every startup to confirm current bundle is stable (prevents rollback)
2. `checkAppUpdate()` uses the shared `fetchManifest()`, reads `bundles[__CAPACITOR_MAJOR__]`, compares version against `__APP_VERSION__` using semver (ignores `+build` suffix, only updates when manifest is strictly newer — no downgrades)
3. If update available, `AppUpdatePrompt.vue` shows a toast (mounted in `App.vue`, native only). Also visible as a list item in Settings.
4. `downloadAndApplyAppUpdate()` downloads zip via `LiveUpdate.downloadBundle()`, stages with `setNextBundle()`
5. User taps "Restart" in toast or Settings to load new bundle via `LiveUpdate.reload()`
6. No-op on web — PWA service worker handles app shell updates
7. Bundle excludes DB (~4 MB app shell only) — native loads DB from `Library/databases/`, not web assets

**Update priority**: when both app shell and DB updates are available, the app update toast takes priority — `DbUpdatePrompt.vue` hides itself while `pendingAppUpdate.available` is true. After app update is applied or dismissed, DB toast reappears.

**SQL patch generation** (`scripts/publish-update.ts`):
```bash
npx tsx scripts/publish-update.ts --old <old.db> --out <dir> [--keep-patches 3] [--release-url <url>]
npx tsx scripts/publish-update.ts --old-hashes-dir <dir> --out <dir>   # multi-hop: one patch per snapshot in <dir>
```
Diffs `words` and `examples` tables using the `hash` column (SHA-256 of JSON `data`). Generates INSERT/UPDATE/DELETE statements; uses `(SELECT id FROM words WHERE file = ?)` subqueries for word_id references since client DBs have different autoincrement IDs. Patches are written as `.sql.gz` (gzip level 9) and decompressed by the client before applying via `exec_batch`. `--release-url` sets the base URL for asset links in the manifest (CI passes `https://cdn.lexiklar.app`). Also generates `lexiklar.db.gz` (gzip level 9) alongside the raw DB. `mergeManifestPatches()` drops stale carried-forward patches whose target doesn't match the new version — prevents wasting the 3 patch slots on intermediate versions that no client can reach.

**Multi-hop patches** — A client only gets a patch if `manifest.db.patches[<its DB version>]` exists. A single patch (from the immediately-previous publish) means any app more than one publish behind — including every native store build, whose bundled DB is usually several publishes old — falls back to a full download. So `publish-update.ts` accepts `--old-hashes-dir <dir>`: it loads every `*.json` hash snapshot in the dir and generates a fresh **direct-to-current** patch from each (a client applies exactly one patch regardless of how far back it is). All target current, so `mergeManifestPatches` keeps them up to `--keep-patches`. `buildPatchEntry()` does per-snapshot generate+gzip+size-check — **>50% rows changed, or patch >50% of DB size → skipped** (that version falls back to full download). This guard auto-caps far-back versions, so a generous hop count is safe. `publish-data.yml` sets the count via the job-level `KEEP_PATCHES` env (currently **15** — tune in one place), builds the keep-set as `[prev current_version, ...existing patch keys]` (trimmed to `KEEP_PATCHES`), downloads each version's snapshot, and runs publish-update against the dir. Each publish archives its snapshot to **both** `db-hashes.json` (latest mirror, plain) and `hashes/<version>.json.gz` (gzipped per-version archive, ~2.5 MB), so a later run can patch FROM that version. It also **backfills** a gzipped archive for every keep-set source it just used — without this, a version only reachable via `db-hashes.json` while current (e.g. the deployed production DB, never per-version-archived) would fall off after a single publish; the backfill keeps it patch-able for the full window. Only versions with no recoverable snapshot anywhere (published before multi-hop and already superseded) warn and fall back to full download.

**Client apply is single-shot and atomic** — `applyUpdate()` (db.ts) downloads exactly ONE patch (the client's version → current, regardless of how many publishes behind) and applies it transactionally: web via worker `BEGIN/COMMIT/ROLLBACK`, native via `execute({ transaction: true })` (Android `beginTransaction` + `setTransactionSuccessful` only on success, `endTransaction` in `finally`). There is no multi-patch sequence to partially apply. A truncated/half-downloaded patch fails to gunzip → `applyUpdate` throws → `cacheVersionWrite` never runs, so the client stays on its old version and retries. Patches are `.sql.gz`; the client decodes via `DecompressionStream("gzip")` or an `fflate` fallback (iOS < 16.4). The native split parser (`SqliteDb.java splitStatements`) is quote-aware so semicolons inside JSON `data` literals don't break statement splitting.

**Publish idempotency guard** — `publish-data.yml`'s `Check whether DB content changed` step compares the freshly-built DB version against R2's manifest `current_version`; if equal, all publish/upload steps are skipped (`if: steps.guard.outputs.changed == 'true'`). The DB hash is content-deterministic, so "version unchanged" exactly means "data unchanged" — a push touching `data/**` without altering built content (e.g. stripped `_meta` fields, whitespace) won't republish or churn the manifest.

**Native bundle preflight** (`scripts/check-bundle-db-published.ts`) — wired into `npm run build:mobile` between `build` and `cap sync`. Compares local `data/db-version.txt` against R2 `current_version` and prints a loud warning when the about-to-be-bundled DB is not a published version (orphan off the patch chain → every install gets a full download). Warn-only by default (offline builds, intentional unpublished-data testing); `LEXIKLAR_REQUIRE_PUBLISHED_DB=1` makes it a hard error. **Operational rule: publish data first, then build the native release from the same commit**, so the bundle ships the published DB and stays patchable for the next `KEEP_PATCHES` publishes.

**GitHub Actions**:
- **`publish-data.yml`** (`publish-db` job): triggers on push to `data/`, `scripts/build-index.ts`, or manual dispatch. Builds index, uploads DB + gzipped DB + patches + manifest to R2 CDN.
- **`deploy-pwa.yml`** (`deploy` job): triggers on push to `src/`, `public/`, etc. Builds app, deploys to Cloudflare Pages.
- **`deploy-pwa.yml`** (`publish-bundle` job): manual dispatch checkbox. Builds Capawesome OTA bundle zip, uploads to R2 (`bundles/cap<major>/<version>.zip`), writes it to the manifest's `bundles[<Capacitor major>]` (and legacy `bundle` only for Capacitor 8).
- Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (for Pages + R2). `GITHUB_TOKEN` automatic (used by publish-data for archival releases).

## Report Worker (`workers/report-worker.js`)

Cloudflare Worker at `reports.lexiklar.app` — stores user reports (missing words, incorrect data) privately in KV.

**Configuration** (`workers/wrangler.toml`):
- KV namespace `RATE_LIMITS` for rate limiting (100/hour per IP) and report storage (`report:*` keys)
- Secret: `LEXIKLAR_ADMIN_TOKEN` (Bearer token for `GET /reports`)

**Endpoints**:
- `POST /report` — submit a report (public, rate-limited)
- `GET /reports` — list all reports (requires `Authorization: Bearer <LEXIKLAR_ADMIN_TOKEN>`)

**Deploy**: `cd workers && npx wrangler deploy`
**Set admin token**: `cd workers && npx wrangler secret put LEXIKLAR_ADMIN_TOKEN`
**View reports**: `curl -H "Authorization: Bearer <token>" https://reports.lexiklar.app/reports`

Client-side: `src/utils/report.ts` sends reports to `https://reports.lexiklar.app/report`.

## In-app review prompt (`src/utils/review-prompt.ts`)

Native only (`@capawesome/capacitor-app-review`). Asks for a rating after 15 word-page opens across 3 distinct days, at most once per native app version, only when no search field is focused and no toast/dialog/sheet is open. State in `REVIEW_STATE_KEY` (storage.ts). Triggered from `WordPage.vue`; Settings has a native-only "Rate Lexiklar" row that opens the store page (`APP_STORE_ID`). The OS decides whether the sheet actually appears (iOS: max 3/year).
