<template>
  <f7-page ref="pageRef" name="search" :with-subnavbar="searchBarMode === 'subnavbar'" :class="{ 'page-searchbar-bottom': searchBarMode === 'bottom' }" @page:tabshow="onPageVisible" @page:afterin="onPageVisible">
    <f7-navbar title="Lexiklar">
      <f7-subnavbar v-if="searchBarMode === 'subnavbar' && canSearch" :inner="false">
        <f7-searchbar
          custom-search
          :value="searchQuery"
          :clear-button="false"
          :disable-button-text="t('search.cancel')"
          :placeholder="t('search.placeholder')"
          @searchbar:search="onSearch"
          @searchbar:clear="onClear"
        />
      </f7-subnavbar>
    </f7-navbar>

    <!-- ═══ DB not loaded / downloading ═══ -->
    <f7-block v-if="(!canSearch || dbDownloading) && !loading && !isSwUpdatePending" class="text-align-center db-error-block">
      <!-- Download in progress -->
      <template v-if="dbDownloading">
        <p id="db-download-status" role="status" aria-live="polite">
          <b>{{ dbDownloadStatusText }}</b>
        </p>
        <progress
          class="db-download-progress"
          aria-labelledby="db-download-status"
          :value="dbDownloadPhase === 'downloading' ? dbDownloadProgress : undefined"
          max="100"
        />
      </template>
      <!-- Download prompt (fallback if online search unavailable) -->
      <template v-else-if="isDbDownloadNeeded">
        <p><b>{{ t('db.downloadTitle') }}</b></p>
        <p class="text-secondary">{{ t('db.downloadHint', { size: dbDownloadSizeLabel }) }}</p>
        <p v-if="dbDownloadError" class="text-color-red">{{ dbDownloadError }}</p>
        <f7-button fill @click="startDownload">{{ t('db.download') }}</f7-button>
      </template>
      <!-- Download failed or other error -->
      <template v-else>
        <p><b>{{ t('db.notLoaded') }}</b></p>
        <p class="text-secondary">{{ t('db.notLoadedHint') }}</p>
        <f7-button fill @click="reload">{{ t('db.reload') }}</f7-button>
      </template>
    </f7-block>

    <!-- ═══ Search results (VL) — shown when a query is active ═══ -->
    <template v-else-if="canSearch && (searchQuery.length >= 2 || searchQuery.toLowerCase() === 'i')">
      <!-- Phrase suggestions from sequential searches -->
      <template v-if="phraseMatches.length">
        <f7-block-title>{{ t('search.matchingExpressions') }}</f7-block-title>
        <f7-list class="phrase-matches gloss-list" media-list>
          <f7-list-item
            v-for="item in visiblePhrases"
            :key="item.file"
            :subtitle="itemGlosses(item)"
            :link="`/word/${item.file}/`"
          >
            <template #title>
              <span v-html="highlightPhraseWords(item.lemma)"></span>
            </template>
            <template #after>
              <WordListBadges :pos="item.pos" />
            </template>
          </f7-list-item>
          <f7-list-button
            v-if="hiddenPhrasesCount > 0"
            :title="t('search.showMorePhrases').replace('{n}', String(hiddenPhrasesCount))"
            @click="phrasesExpanded = true"
          />
        </f7-list>
      </template>

      <f7-block-title v-if="phraseMatches.length && results.length > 0">{{ t('search.searchResults') }}</f7-block-title>
      <f7-list
        v-if="results.length > 0"
        class="search-results gloss-list"
        media-list
        virtual-list
        :virtual-list-params="vlParams"
      >
        <ul>
          <f7-list-item
            v-for="item in vlData.items"
            :key="item.file"
            :title="itemTitle(item)"
            :subtitle="itemGlosses(item)"
            :footer="itemFooter(item)"
            :link="isOnlineSearchMode ? `${ssrPrefix}${item.href || `/word/${item.file}/`}` : `/word/${item.file}/`"
            :external="isOnlineSearchMode"
            :style="`top: ${vlData.topPosition}px`"
            :virtual-list-index="item.index"
          >
            <template #after>
              <WordListBadges :pos="item.pos" :gender="item.gender" :plural-dominant="item.pluralDominant" />
            </template>
          </f7-list-item>
        </ul>
      </f7-list>
      <f7-list v-if="results.length > 0 && searchQuery.length >= 3" inset>
        <f7-list-button :title="t('report.notFound')" @click="reportMissing" />
      </f7-list>

      <!-- Grammar reference topics matching the query -->
      <template v-if="grammarHits.length">
        <f7-block-title>{{ t('search.grammarSection') }}</f7-block-title>
        <f7-list class="grammar-hits" inset strong-ios outline-ios>
          <f7-list-item
            v-for="hit in grammarHits"
            :key="hit.slug"
            :title="hit.title"
            :footer="hit.matched"
            :link="`/grammar/${hit.slug}/`"
          />
        </f7-list>
      </template>

      <!-- Search error state -->
      <f7-block v-if="!loading && searchError" class="text-align-center">
        <p class="text-color-red">{{ t('search.error') }}</p>
      </f7-block>

      <f7-block v-else-if="!loading && results.length === 0 && grammarHits.length === 0">
        <p>{{ t('search.noResults') }}</p>
      </f7-block>
      <template v-if="!loading && !searchError && results.length <= 2 && suggestions.length > 0">
        <f7-block-title>{{ t('search.didYouMean') }}</f7-block-title>
        <f7-list class="home-list gloss-list" inset media-list>
          <f7-list-item
            v-for="item in suggestions"
            :key="item.file"
            :title="itemTitle(item)"
            :subtitle="itemGlosses(item)"
            :link="`/word/${item.file}/`"
          >
            <template #after>
              <WordListBadges :pos="item.pos" :gender="item.gender" :plural-dominant="item.pluralDominant" />
            </template>
          </f7-list-item>
        </f7-list>
      </template>
      <f7-list v-if="!loading && !searchError && results.length === 0 && searchQuery.length >= 3" inset>
        <f7-list-button :title="t('report.missingWord').replace('{word}', searchQuery)" @click="reportMissing" />
      </f7-list>
    </template>

    <!-- ═══ Short query tip — shown for single char (except "i") ═══ -->
    <template v-else-if="searchQuery.length === 1">
      <f7-block>
        <p class="text-secondary">{{ t('search.typeMoreChars') }}</p>
      </f7-block>
    </template>

    <!-- ═══ Online web home (before offline DB is downloaded) ═══ -->
    <template v-else-if="isOnlineSearchMode && !loading">
      <!-- The offline DB was downloaded before but the browser deleted it -->
      <f7-block v-if="dbEvicted" strong inset class="evicted-notice">
        <p class="evicted-title"><b>{{ t('web.evictedTitle') }}</b></p>
        <p class="text-secondary">{{ t('web.evictedHint', { size: dbDownloadSizeLabel }) }}</p>
        <p class="text-secondary">{{ t('web.evictedTip') }}</p>
        <p v-if="dbDownloadError" class="text-color-red">{{ dbDownloadError }}</p>
        <div class="evicted-actions">
          <button type="button" class="offline-action-btn offline-action-btn--primary" @click="startDownload">{{ t('web.evictedDownload', { size: dbDownloadSizeLabel }) }}</button>
          <button type="button" class="offline-action-btn" @click="dismissEvicted">{{ t('web.evictedDismiss') }}</button>
        </div>
        <div class="store-badges store-badges--start">
          <a :href="APP_STORE_URL" class="external store-badge-link" target="_blank" rel="noopener">
            <img src="/app-store-badge.svg" :alt="t('web.appStoreAlt')" width="120" height="40" />
          </a>
          <a :href="PLAY_STORE_URL" class="external store-badge-link" target="_blank" rel="noopener">
            <img src="/google-play-badge.svg" :alt="t('web.googlePlayAlt')" width="135" height="40" />
          </a>
        </div>
      </f7-block>
      <f7-block class="online-home-card text-align-center">
        <h2 class="online-hero-title">{{ t('web.heroTitle') }}</h2>
        <p class="text-secondary online-hero-subtitle">{{ t('web.heroSubtitle') }}</p>
        <div class="online-quick-links">
          <a :href="`${ssrPrefix}/word/nouns/Tisch/`" class="link external online-pill">der Tisch</a>
          <a :href="`${ssrPrefix}/word/verbs/anfangen/`" class="link external online-pill">anfangen</a>
          <a :href="`${ssrPrefix}/word/adjectives/abgeschlossen/`" class="link external online-pill">abgeschlossen</a>
          <a :href="`${ssrPrefix}/words/false-friends/`" class="link external online-pill">{{ t('web.falseFriends') }}</a>
          <f7-link href="/grammar/" class="online-pill">{{ t('web.grammarGuides') }}</f7-link>
        </div>
        <p class="online-home-browse">
          <a :href="`${ssrPrefix}/words/`" class="link external">{{ t('search.browseDirectory') }}</a>
        </p>
      </f7-block>
      <f7-block v-if="!dbEvicted && !offlineBannerDismissed" strong inset class="text-align-center offline-banner">
        <button
          type="button"
          class="offline-banner-dismiss"
          :aria-label="t('web.dismissBanner')"
          @click="dismissOfflineBanner"
        >&times;</button>
        <p class="offline-banner-title"><b>{{ t('web.offlineTitle') }}</b></p>
        <p class="text-secondary offline-banner-hint">{{ t('web.offlineHint', { size: dbDownloadSizeLabel }) }}</p>
        <p v-if="dbDownloadError" class="text-color-red">{{ dbDownloadError }}</p>
        <div class="store-badges">
          <a :href="APP_STORE_URL" class="external store-badge-link" target="_blank" rel="noopener">
            <img src="/app-store-badge.svg" :alt="t('web.appStoreAlt')" width="120" height="40" />
          </a>
          <a :href="PLAY_STORE_URL" class="external store-badge-link" target="_blank" rel="noopener">
            <img src="/google-play-badge.svg" :alt="t('web.googlePlayAlt')" width="135" height="40" />
          </a>
        </div>
        <div class="offline-divider" aria-hidden="true"><span>{{ t('web.offlineOr') }}</span></div>
        <div class="offline-browser-row">
          <button type="button" class="offline-action-btn" @click="startDownload">
            <span>{{ t('web.offlineButton', { size: dbDownloadSizeLabel }) }}</span>
          </button>
        </div>
      </f7-block>
      <footer class="online-home-footer">
        <template v-if="!dbEvicted && offlineBannerDismissed">
          <button type="button" class="online-footer-link" @click="reopenOfflineBanner">{{ t('web.showOfflineOptions') }}</button>
          <span aria-hidden="true">&middot;</span>
        </template>
        <a href="/support" class="external online-footer-link">{{ t('settings.support') }}</a>
        <span aria-hidden="true">&middot;</span>
        <f7-link href="/privacy/" class="online-footer-link">{{ t('settings.privacyPolicy') }}</f7-link>
      </footer>
    </template>

    <!-- ═══ Home screen — shown when no query ═══ -->
    <template v-else-if="isDbReady && !loading">
      <!-- Recently Visited (excludes items already in Frequently Viewed) -->
      <template v-if="recentWords.length">
        <f7-block-title>{{ t('search.recentlyVisited') }}</f7-block-title>
        <f7-list class="home-list gloss-list" media-list>
          <f7-list-item
            v-for="item in recentWords"
            :key="item.file"
            :title="itemTitle(item)"
            :subtitle="itemGlosses(item)"
            :link="`/word/${item.file}/`"
          >
            <template #after>
              <WordListBadges :pos="item.pos" :gender="item.gender" :plural-dominant="item.pluralDominant" />
            </template>
          </f7-list-item>
        </f7-list>
      </template>

      <!-- Frequently Viewed -->
      <template v-if="freqWords.length">
        <f7-block-title>{{ t('search.frequentlyViewed') }}</f7-block-title>
        <f7-list class="home-list gloss-list" media-list>
          <f7-list-item
            v-for="item in freqWords"
            :key="item.file"
            :title="itemTitle(item)"
            :subtitle="itemGlosses(item)"
            :link="`/word/${item.file}/`"
          >
            <template #after>
              <WordListBadges :pos="item.pos" :gender="item.gender" :plural-dominant="item.pluralDominant" />
            </template>
          </f7-list-item>
        </f7-list>
      </template>

      <!-- First run (no history yet): welcome + starter words that each show off
           one strength of the dictionary, + a way into the grammar guides. -->
      <template v-if="!freqWords.length && !recentWords.length">
        <f7-block class="welcome-block">
          <h2 class="welcome-title">{{ t('home.welcomeTitle') }}</h2>
          <p class="text-secondary welcome-subtitle">{{ t('search.emptyHint') }}</p>
        </f7-block>
        <template v-if="starterWords.length">
          <f7-block-title>{{ t('home.tryWord') }}</f7-block-title>
          <f7-list class="home-list gloss-list" media-list>
            <f7-list-item
              v-for="item in starterWords"
              :key="item.word.file"
              :title="itemTitle(item.word)"
              :subtitle="itemGlosses(item.word)"
              :footer="t(item.hintKey)"
              :link="`/word/${item.word.file}/?section=${item.section}`"
            >
              <template #after>
                <WordListBadges :pos="item.word.pos" :gender="item.word.gender" :plural-dominant="item.word.pluralDominant" />
              </template>
            </f7-list-item>
          </f7-list>
        </template>
        <f7-block-title>{{ t('home.learn') }}</f7-block-title>
        <f7-list class="home-list">
          <f7-list-item :title="t('settings.grammarReference')" :footer="t('home.grammarHint')" link="/grammar/" />
        </f7-list>
      </template>
    </template>

    <f7-block v-if="loading" class="text-align-center">
      <f7-preloader />
    </f7-block>

    <f7-subnavbar v-if="searchBarMode === 'bottom' && canSearch" :inner="false" class="searchbar-bottom-toolbar">
      <f7-searchbar
        custom-search
        :value="searchQuery"
        :clear-button="!f7theme.ios"
        :disable-button-text="t('search.cancel')"
        :placeholder="t('search.placeholder')"
        @searchbar:search="onSearch"
        @searchbar:clear="onClear"
      />
    </f7-subnavbar>
  </f7-page>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { f7, theme as f7theme } from "framework7-vue";
import { effectiveLocale, t } from "../js/i18n.js";
import { submitReport } from "../utils/report.js";
import { isIOS26Plus } from "../utils/device.js";
import { getCached, setItem, removeItem, SHOW_ARTICLES_KEY, SEARCH_BAR_POSITION_KEY, OFFLINE_BANNER_DISMISSED_KEY, type SearchBarPosition } from "../utils/storage.js";
import { RECENTS_KEY, COUNTS_KEY, PHRASE_TERMS_KEY } from "../utils/storage-keys.js";
import { PHRASE_TERM_TTL_MS, SEARCH_DEBOUNCE_MS } from "../utils/time-constants.js";
import { UNRANKED_FREQUENCY, PHRASE_TOKEN_MIN_LENGTH } from "../utils/db-constants.js";
import { BYTES_PER_MB } from "../utils/ui-constants.js";
import type { SearchResult } from "../../types/search.js";
import WordListBadges from "../components/WordListBadges.vue";
import { wordListTitle, wordListGlosses, stripArticle, isArticle } from "../utils/word-list.js";
import { searchGrammarTopics } from "../utils/grammar-search.js";
import {
  searchByLemma,
  searchByGlossEn,
  searchByWordForm,
  searchPhrasesByWords,
  getRelatedWords,
  getSuggestions,
  foldUmlauts,
  downloadDb,
  type DbDownloadPhase,
} from "../utils/db.js";
import { dbReady, dbDownloadNeeded, dbDownloadSize, dbEvicted, swUpdatePending } from "../utils/db-update-state.js";
import { clearOfflineDbMarker, markOfflineDbInstalled } from "../utils/offline-marker.js";
import { searchQuery } from "../utils/search-state.js";
import { APP_STORE_URL, PLAY_STORE_URL } from "../utils/app-constants.js";

const props = defineProps<{ f7route: any }>();

interface SearchResultWithForm extends SearchResult {
  href?: string;
  matchedForm?: string;
  articleMismatch?: string; // the wrong article the user typed (e.g. "der")
  articleCorrect?: string;  // the correct article for the matched form (may differ from singular gender)
  index?: number;
}

interface VLData {
  items: SearchResultWithForm[];
  topPosition: number;
}

interface PhraseTerm {
  term: string;
  ts: number;
}

const HOME_FREQ_COUNT = 5;
const HOME_RECENT_COUNT = 5;
const PHRASE_TERM_MAX_AGE_MS = PHRASE_TERM_TTL_MS;

function loadPhraseTerms(): PhraseTerm[] {
  try {
    const raw = JSON.parse(getCached(PHRASE_TERMS_KEY) || "[]");
    if (raw.length && typeof raw[0] === "string") return [];
    return raw as PhraseTerm[];
  } catch { return []; }
}

// --- Reactive state ---
const ssrPrefix = computed(() => (effectiveLocale() === "de" ? "/de" : ""));
const results = ref<SearchResultWithForm[]>([]);
const suggestions = ref<SearchResult[]>([]);
const phraseMatches = ref<SearchResult[]>([]);
const phrasesExpanded = ref(false);
const phraseTerms = ref(loadPhraseTerms());
const matchedTerms = ref<string[]>([]);
const vlData = ref<VLData>({ items: [], topPosition: 0 });
let vl: unknown = null;
const freqWords = ref<SearchResult[]>([]);
const recentWords = ref<SearchResult[]>([]);

/** First-run home screen: each word showcases one thing the dictionary does well. */
/** `section` opens the word page scrolled to what the caption promises. */
const STARTER_WORDS = [
  { file: "nouns/Tisch", hintKey: "home.hintGenderCases", section: "grammar" },
  { file: "verbs/anfangen", hintKey: "home.hintSeparable", section: "grammar" },
  { file: "adjectives/gut", hintKey: "home.hintComparison", section: "grammar" },
  { file: "verbs/bekommen", hintKey: "home.hintFalseFriend", section: "false-friend" },
] as const;
const starterWords = ref<{ word: SearchResult; hintKey: string; section: string }[]>([]);
const loading = ref(true);
const searchError = ref(false);
const dbDownloading = ref(false);
const dbDownloadPhase = ref<DbDownloadPhase>("connecting");
const dbDownloadProgress = ref(0);
const dbDownloadError = ref("");
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let onlineSearchAbort: AbortController | null = null;
let searchGen = 0;
const showArticles = ref(getCached(SHOW_ARTICLES_KEY) !== "0");
const searchBarPosition = ref<SearchBarPosition>((getCached(SEARCH_BAR_POSITION_KEY) || "auto") as SearchBarPosition);
const offlineBannerDismissed = ref(getCached(OFFLINE_BANNER_DISMISSED_KEY) === "1");

// --- Computed ---
const isWeb = !Capacitor.isNativePlatform();
const isDbReady = computed(() => dbReady.value);
const isDbDownloadNeeded = computed(() => dbDownloadNeeded.value);
const isOnlineSearchMode = computed(() => isWeb && !isDbReady.value && isDbDownloadNeeded.value);
const canSearch = computed(() => isDbReady.value || isOnlineSearchMode.value);
const isSwUpdatePending = computed(() => swUpdatePending.value);
const dbDownloadSizeLabel = computed(() =>
  dbDownloadSize.value ? `${(dbDownloadSize.value / BYTES_PER_MB).toFixed(0)} MB` : "~50 MB",
);
const dbDownloadStatusText = computed(() => {
  if (dbDownloadPhase.value === "connecting") return t("db.connecting");
  if (dbDownloadPhase.value === "saving") return t("db.saving");
  return t("db.downloadingPercent", { percent: String(dbDownloadProgress.value) });
});

const searchBarMode = computed((): "subnavbar" | "bottom" => {
  if (searchBarPosition.value === "bottom") return "bottom";
  if (searchBarPosition.value === "top") return "subnavbar";
  return isIOS26Plus() ? "bottom" : "subnavbar";
});

const grammarHits = computed(() =>
  searchQuery.value.length >= 2 ? searchGrammarTopics(searchQuery.value) : []
);

const visiblePhrases = computed(() =>
  phrasesExpanded.value ? phraseMatches.value : phraseMatches.value.slice(0, 3)
);

const hiddenPhrasesCount = computed(() =>
  phraseMatches.value.length - visiblePhrases.value.length
);

const vlItems = computed(() =>
  results.value.map((item, i) => ({ ...item, index: i }))
);

const vlParams = computed(() => ({
  items: vlItems.value,
  renderExternal: renderExternal,
  height: (item: SearchResultWithForm) => {
    const hasGloss = (item.glossEn?.length ?? 0) > 0;
    const hasFooter = !!item.matchedForm || !!item.articleMismatch || !!pluralTip(item);
    if (hasGloss && hasFooter) return f7theme.ios ? 79 : 85;
    if (hasGloss || hasFooter) return f7theme.ios ? 63 : 69;
    return f7theme.ios ? 44 : 48;
  },
}));

// --- Methods ---
function reload() {
  window.location.reload();
}

async function startDownload() {
  if (dbDownloading.value) return;
  dbDownloading.value = true;
  dbDownloadPhase.value = "connecting";
  dbDownloadProgress.value = 0;
  dbDownloadError.value = "";
  await nextTick();
  try {
    await downloadDb(
      (loaded, total) => {
        dbDownloadProgress.value = Math.max(1, Math.min(100, Math.round((loaded / total) * 100)));
      },
      (phase) => {
        dbDownloadPhase.value = phase;
      },
    );
    markOfflineDbInstalled();
    dbReady.value = true;
    dbDownloadNeeded.value = false;
    dbEvicted.value = false;
    dbDownloading.value = false;
    loadHomeScreen();
  } catch (err) {
    console.error("DB download failed:", err);
    dbDownloading.value = false;
    const msg = (err as Error).message || "";
    dbDownloadError.value = msg.includes("Failed to fetch")
      ? t("db.downloadFailed")
      : msg || t("db.downloadFailed");
  }
}

/** User acknowledged the eviction notice and keeps using online search. */
function dismissEvicted() {
  clearOfflineDbMarker();
  dbEvicted.value = false;
}

function dismissOfflineBanner() {
  offlineBannerDismissed.value = true;
  setItem(OFFLINE_BANNER_DISMISSED_KEY, "1");
}

function reopenOfflineBanner() {
  offlineBannerDismissed.value = false;
  removeItem(OFFLINE_BANNER_DISMISSED_KEY);
}

function onPageVisible() {
  showArticles.value = getCached(SHOW_ARTICLES_KEY) !== "0";
  searchBarPosition.value = (getCached(SEARCH_BAR_POSITION_KEY) || "auto") as SearchBarPosition;
  phraseTerms.value = loadPhraseTerms();
  const urlQuery = props.f7route?.params?.query as string | undefined;
  if (urlQuery && urlQuery !== searchQuery.value) {
    searchQuery.value = decodeURIComponent(urlQuery);
  } else if (!searchQuery.value) {
    loadHomeScreen();
  }
}

function onSearch(searchbarOrQuery: unknown, query?: string) {
  searchQuery.value = (typeof searchbarOrQuery === "string" ? searchbarOrQuery : query) || "";
}

function onClear() {
  searchQuery.value = "";
}

// German plural to surface when a result was found via the English-plural pass
// (e.g. searching "houses" finds Haus \u2014 show "Pl. H\u00e4user"). Nouns only, and only
// when the plural differs from the displayed title.
function pluralTip(item: SearchResultWithForm): string | null {
  if (!item.enPlural || item.pos !== "NOUN" || item.pluralDominant) return null;
  if (!item.pluralForm || item.pluralForm.toLowerCase() === item.lemma.toLowerCase()) return null;
  return item.pluralForm;
}

function itemFooter(item: SearchResultWithForm): string {
  const displayTitle = item.pluralDominant ? item.pluralForm : item.lemma;
  const parts: string[] = [];
  if (item.matchedForm && item.matchedForm.toLowerCase() !== displayTitle?.toLowerCase()) {
    parts.push(`\u2190 ${item.matchedForm}`);
  } else if (item.articleMismatch) {
    const correct = item.articleCorrect ?? (item.gender === "M" ? "der" : item.gender === "F" ? "die" : item.gender === "N" ? "das" : undefined);
    if (correct) parts.push(t("search.articleMismatch", { wrong: item.articleMismatch, correct }));
  }
  const pt = pluralTip(item);
  if (pt) parts.push(t("search.pluralMatch", { en: item.enPluralQuery ?? "", de: pt }));
  if (item.oscillating) {
    parts.push(item.separable ? "trennbar" : "untrennbar");
  }
  return parts.join(" \u00b7 ");
}

const itemGlosses = wordListGlosses;

function itemTitle(item: SearchResultWithForm): string {
  return wordListTitle(item, showArticles.value);
}

function renderExternal(vlInstance: unknown, data: VLData) {
  vl = vlInstance;
  vlData.value = data;
}

function highlightPhraseWords(lemma: string): string {
  if (!matchedTerms.value.length) return lemma;
  const termsLower = matchedTerms.value.map(t => t.toLowerCase());
  const termsFolded = matchedTerms.value.map(t => foldUmlauts(t));
  return lemma.split(/(\s+)/).map(token => {
    if (/^\s+$/.test(token)) return token;
    const lower = token.toLowerCase();
    const folded = foldUmlauts(token);
    const matches = termsLower.includes(lower) || termsFolded.includes(folded);
    return matches ? `<b style="color: var(--f7-theme-color)">${token}</b>` : token;
  }).join("");
}

function updateBrowserUrl(q: string) {
  const view = f7.views.get('#tab-search');
  if (!view) return;
  const viewId = (view as unknown as { id: string }).id;
  const url = `/search/${encodeURIComponent(q)}/`;
  const state = { ...(history.state || {}), [viewId]: { url: '/' } };
  if (window.location.pathname.startsWith('/search/')) {
    history.replaceState(state, '', url);
  } else {
    history.pushState(state, '', url);
  }
}

async function search(q: string, gen: number) {
  try {
    updateBrowserUrl(q);
    searchError.value = false;

    // Web-only online edge search fallback (never runs on native Capacitor apps)
    if (isOnlineSearchMode.value) {
      if (q.length < 2 && q.toLowerCase() !== "i") {
        results.value = [];
        suggestions.value = [];
        phraseMatches.value = [];
        loading.value = false;
        return;
      }
      loading.value = true;
      if (onlineSearchAbort) onlineSearchAbort.abort();
      onlineSearchAbort = new AbortController();
      const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=25`, {
        signal: onlineSearchAbort.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as {
        results?: {
          file: string;
          href: string;
          lemma: string;
          pos: string;
          article: string | null;
          gender: string | null;
          gloss_en: string;
        }[];
      };
      if (gen !== searchGen) return;
      results.value = (json.results || []).map((r, idx) => ({
        id: idx + 1,
        file: r.file,
        href: r.href,
        lemma: r.lemma,
        pos: r.pos.toUpperCase(),
        gender: r.gender,
        frequency: null,
        pluralDominant: false,
        pluralForm: null,
        accForm: null,
        superlative: null,
        glossEn: r.gloss_en ? [r.gloss_en] : null,
      }));
      suggestions.value = [];
      phraseMatches.value = [];
      loading.value = false;
      return;
    }

    if (q.length < 2) {
      if (q.toLowerCase() === "i") {
        const hits = await searchByLemma("ich");
        if (gen !== searchGen) return;
        results.value = hits.filter(r => r.lemma.toLowerCase() === "ich");
      } else {
        results.value = [];
      }
      suggestions.value = [];
      phraseMatches.value = [];
      return;
    }
    loading.value = true;
    const qLower = q.toLowerCase();
    const qFolded = foldUmlauts(q);
    const artInfo = stripArticle(q);
    const amStem = qLower.startsWith("am ") ? q.slice(3).trim() : null;

    const searches: [Promise<SearchResult[]>, Promise<SearchResult[]>, Promise<SearchResult[]>, Promise<SearchResult[]>, Promise<SearchResult[]>, Promise<SearchResult[]>] = [
      searchByWordForm(q),
      searchByLemma(q),
      searchByGlossEn(q),
      artInfo ? searchByLemma(artInfo.remainder) : Promise.resolve([]),
      amStem ? searchByWordForm(amStem) : Promise.resolve([]),
      artInfo ? searchByWordForm(artInfo.remainder) : Promise.resolve([]),
    ];
    const [formHits, lemmaHits, enHits, artLemmaHits, amFormHits, artFormHits] = await Promise.all(searches);

    const seen = new Set<string>();
    const res: SearchResultWithForm[] = [];

    for (const r of [...formHits, ...amFormHits]) {
      if (seen.has(r.file)) continue;
      seen.add(r.file);
      // Always show full superlative form (e.g. "am besten") when this is a superlative match
      const supStem = r.superlative?.startsWith("am ") ? r.superlative.slice(3) : r.superlative;
      const displayForm = r.superlative && supStem?.toLowerCase() === (amStem ?? q).toLowerCase()
        ? r.superlative
        : amStem ? `am ${amStem}` : q;
      res.push({ ...r, matchedForm: displayForm });
    }

    const lemmaExact: SearchResult[] = [];
    const lemmaRest: SearchResult[] = [];
    for (const r of lemmaHits) {
      if (seen.has(r.file)) continue;
      const lemmaLower = r.lemma.toLowerCase();
      if (lemmaLower === qLower || foldUmlauts(r.lemma) === qFolded) lemmaExact.push(r);
      else lemmaRest.push(r);
    }

    const enExact: SearchResult[] = [];
    const enRest: SearchResult[] = [];
    for (const r of enHits) {
      if (seen.has(r.file)) continue;
      if (r.enMatchTier != null && r.enMatchTier <= 2) enExact.push(r);
      else enRest.push(r);
    }

    // Genitive articles where the singular form almost always differs from the nominative
    // (94%+ of M/N nouns add -s/-es in genitive). Typing "des Tisch" with the nominative
    // form is usually wrong, so suggest the canonical nominative article instead.
    const GENITIVE_ARTICLES = new Set(["des", "eines"]);
    // Accusative articles: acc = nom for 96% of nouns, but n-declension nouns differ.
    const ACCUSATIVE_ARTICLES = new Set(["den", "einen"]);
    // Dative articles: dat = nom for 94% of nouns, but n-declension nouns differ.
    const DATIVE_ARTICLES = new Set(["dem", "einem"]);

    // Article-stripped results: gender-matching first, then mismatching
    const artMatch: SearchResultWithForm[] = [];
    const artMismatch: SearchResultWithForm[] = [];
    if (artInfo && artLemmaHits.length) {
      for (const r of artLemmaHits) {
        if (seen.has(r.file)) continue;
        const genderMatches = r.gender
          ? artInfo.genders.includes(r.gender) || (artInfo.article === "die" && r.pluralDominant)
          : false;
        if (genderMatches) {
          // For n-declension nouns (accForm set), acc/dat/gen all differ from nominative —
          // correct any non-nominative article typed with the lemma form.
          const isNonNomArticle =
            GENITIVE_ARTICLES.has(artInfo.article) ||
            (r.accForm != null && (ACCUSATIVE_ARTICLES.has(artInfo.article) || DATIVE_ARTICLES.has(artInfo.article)));
          if (isNonNomArticle) {
            const correctArticle = r.gender === "M" ? "der" : r.gender === "F" ? "die" : "das";
            artMismatch.push({ ...r, articleMismatch: artInfo.article, articleCorrect: correctArticle });
          } else {
            artMatch.push(r);
          }
        } else {
          artMismatch.push({ ...r, articleMismatch: artInfo.article });
        }
      }
    }
    if (artInfo && artFormHits.length) {
      for (const r of artFormHits) {
        if (seen.has(r.file)) continue;
        const remainderLower = artInfo.remainder.toLowerCase();
        const nomPl = r.pluralForm?.toLowerCase() ?? null;
        // Dative plural = nominative plural + "n", unless it already ends in -n or -s (then dat = nom)
        const datPl = nomPl ? ((!nomPl.endsWith("n") && !nomPl.endsWith("s")) ? nomPl + "n" : nomPl) : null;

        // Which plural case does the searched form represent? (independent of which article was typed)
        const isNomAccPl = nomPl != null && remainderLower === nomPl;  // article: "die" for all genders
        const isDatPl    = datPl != null && remainderLower === datPl;  // article: "den" for all genders (may equal isNomAccPl)
        // Genitive plural typically has the same form as nominative plural for most German nouns
        const isGenPl = isNomAccPl;                                    // article: "der"

        // Is the typed article correct for this plural form?
        const articleValid =
          (isNomAccPl && artInfo.article === "die") ||
          (isDatPl    && artInfo.article === "den") ||
          (isGenPl    && artInfo.article === "der") ||
          (artInfo.article === "die" && r.pluralDominant);

        const isAnyPl = isNomAccPl || isDatPl;
        const genderMatches = articleValid ||
          (!isAnyPl && r.gender ? artInfo.genders.includes(r.gender) : false);

        if (genderMatches) {
          artMatch.push(r);
        } else if (isAnyPl) {
          // Plural form but wrong article — correct article depends on the form shape, not what was typed
          const correctArticle = (isDatPl && !isNomAccPl) ? "den" : "die";
          artMismatch.push({ ...r, articleMismatch: artInfo.article, articleCorrect: correctArticle });
        } else {
          const correctArticle = r.gender === "M" ? "der" : r.gender === "F" ? "die" : r.gender === "N" ? "das" : undefined;
          artMismatch.push({ ...r, articleMismatch: artInfo.article, articleCorrect: correctArticle });
        }
      }
    }

    // Merge: form hits → article-matching nouns → exact lemma/en → article-mismatching → prefix matches
    for (const r of artMatch) {
      if (!seen.has(r.file)) { seen.add(r.file); res.push(r); }
    }

    const exactMerged = [...lemmaExact, ...enExact]
      .sort((a, b) => {
        const tierA = a.enMatchTier ?? -1;
        const tierB = b.enMatchTier ?? -1;
        if (tierA !== tierB) return tierA - tierB;
        return (a.frequency ?? UNRANKED_FREQUENCY) - (b.frequency ?? UNRANKED_FREQUENCY);
      });
    for (const r of exactMerged) {
      if (!seen.has(r.file)) {
        seen.add(r.file);
        res.push(r);
      }
    }

    for (const r of artMismatch) {
      if (!seen.has(r.file)) { seen.add(r.file); res.push(r); }
    }

    for (const r of lemmaRest) {
      if (!seen.has(r.file)) {
        seen.add(r.file);
        res.push(r);
      }
    }

    for (const r of enRest) {
      if (!seen.has(r.file)) {
        seen.add(r.file);
        res.push(r);
      }
    }

    if (gen !== searchGen) return;
    results.value = res;

    if (res.length <= 2 && q.length >= 3) {
      const sugQ = artInfo ? artInfo.remainder : q;
      const resultFiles = new Set(res.map((r) => r.file));
      try {
        const raw = await getSuggestions(sugQ);
        if (gen === searchGen) {
          suggestions.value = raw.filter((s) => !resultFiles.has(s.file));
        }
      } catch (e) {
        console.warn("Suggestions lookup failed:", e);
      }
    } else {
      suggestions.value = [];
    }

    if (gen !== searchGen) return;
    const bestMatch = lemmaExact[0] || (artMatch[0] || artMismatch[0]) || formHits[0];
    if (bestMatch) {
      addPhraseTerm(bestMatch.lemma);
    }

    try {
      await findPhraseMatches(artInfo ? artInfo.remainder : q, seen);
    } catch (e) {
      console.warn("Phrase match lookup failed:", e);
      phraseMatches.value = [];
    }
    if (gen !== searchGen) {
      phraseMatches.value = [];
      return;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    console.error("Search failed:", err);
    if (gen === searchGen) {
      searchError.value = true;
      results.value = [];
      suggestions.value = [];
      phraseMatches.value = [];
    }
  } finally {
    if (gen === searchGen) {
      loading.value = false;
    }
  }
}

function addPhraseTerm(lemma: string) {
  if (lemma.length < 3 || isArticle(lemma)) return;
  const now = Date.now();
  phraseTerms.value = phraseTerms.value.filter(
    e => e.term.toLowerCase() !== lemma.toLowerCase(),
  );
  phraseTerms.value.push({ term: lemma, ts: now });
  if (phraseTerms.value.length > 10) phraseTerms.value = phraseTerms.value.slice(-10);
  setItem(PHRASE_TERMS_KEY, JSON.stringify(phraseTerms.value));
}

function recentPhraseTermStrings(): string[] {
  const cutoff = Date.now() - PHRASE_TERM_MAX_AGE_MS;
  return phraseTerms.value
    .filter(e => e.ts >= cutoff)
    .slice(-3)
    .map(e => e.term);
}

async function findPhraseMatches(q: string, alreadySeen: Set<string>) {
  phraseMatches.value = [];
  matchedTerms.value = [];
  phrasesExpanded.value = false;

  const queryTokens = q.split(/[\s,]+/).filter(t => t.length >= PHRASE_TOKEN_MIN_LENGTH);

  const seen = new Set<string>();
  const terms: string[] = [];
  for (const t of [...recentPhraseTermStrings(), ...queryTokens]) {
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      terms.push(t);
    }
  }
  if (terms.length < 2) return;

  const phraseHits = await searchPhrasesByWords(terms);
  const filtered: SearchResult[] = [];
  const usedTerms = new Set<string>();
  for (const r of phraseHits) {
    if (alreadySeen.has(r.file)) continue;
    const phraseWords = r.lemma.toLowerCase().split(/\s+/);
    const phraseWordsFolded = phraseWords.map(w => foldUmlauts(w));
    const hits = terms.filter(t => {
      const tLower = t.toLowerCase();
      const tFolded = foldUmlauts(t);
      return phraseWords.includes(tLower) || phraseWordsFolded.includes(tFolded);
    });
    if (hits.length >= 2) {
      filtered.push(r);
      for (const h of hits) usedTerms.add(h);
    }
  }
  if (!filtered.length) return;

  phraseMatches.value = filtered;
  matchedTerms.value = [...usedTerms];
}

function reportMissing() {
  const word = searchQuery.value;
  f7.dialog.create({
    title: t("report.missingWord").replace("{word}", word),
    text: t("report.details"),
    content: '<div class="dialog-input-field input"><input type="text" class="dialog-input"></div>',
    buttons: [
      { text: t("report.cancel"), keyCodes: [27] },
      // @ts-expect-error — F7 DialogButton type is incomplete
      { text: t("report.send"), bold: true, close: false },
    ],
    onClick(dialog: { $el: { find(sel: string): { val(): string } }; close(): void }, index: number) {
      if (index === 0) return;
      const details = dialog.$el.find(".dialog-input").val();
      dialog.close();
      submitReport({ type: "missing_word", word, details }).then((result) => {
        f7.toast.create({
          text: result.ok ? t("report.success") : t("report.error"),
          closeTimeout: 2000,
          position: "center",
        }).open();
      });
    },
  }).open();
}

async function loadHomeScreen(gen = 0) {
  if (!isDbReady.value) {
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const counts: Record<string, number> = JSON.parse(getCached(COUNTS_KEY) || "{}");
    const freqKeys = Object.entries(counts)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, HOME_FREQ_COUNT)
      .map(([file]) => file);

    const freqSet = new Set(freqKeys);
    const stored = getCached(RECENTS_KEY);
    const allRecents: string[] = stored ? JSON.parse(stored) : [];
    const recentKeys = allRecents
      .filter((f) => !freqSet.has(f))
      .slice(0, HOME_RECENT_COUNT);

    const allKeys = [...freqKeys, ...recentKeys];
    if (!allKeys.length) {
      freqWords.value = [];
      recentWords.value = [];
      if (!starterWords.value.length) {
        const words = await getRelatedWords(STARTER_WORDS.map((s) => s.file));
        if (gen && gen !== searchGen) return;
        const byFile = new Map(words.map((w) => [w.file, w]));
        starterWords.value = STARTER_WORDS.flatMap((s) => {
          const word = byFile.get(s.file);
          return word ? [{ word, hintKey: s.hintKey, section: s.section }] : [];
        });
      }
      loading.value = false;
      return;
    }

    const words = await getRelatedWords(allKeys);
    if (gen && gen !== searchGen) return;
    const infoMap = new Map(words.map((w) => [w.file, w]));

    freqWords.value = freqKeys
      .map((f) => infoMap.get(f))
      .filter((w): w is SearchResult => !!w);
    recentWords.value = recentKeys
      .map((f) => infoMap.get(f))
      .filter((w): w is SearchResult => !!w);
  } catch {
    freqWords.value = [];
    recentWords.value = [];
  }
  if (gen && gen !== searchGen) return;
  loading.value = false;
}

// iOS paste fix: F7's touch-highlight fires on every pointerdown and scales
// .searchbar-input-wrap by 1.05x over 300ms. While that animation is playing,
// iOS can't recognise a second tap as a double-tap on the same point, so the
// native paste menu never appears. Suppress the scale when the input is already
// focused (user is in editing mode) by immediately resetting it after F7 sets it.
function applyPasteFix() {
  if (!f7theme.ios) return;
  nextTick(() => {
    document.querySelectorAll<HTMLInputElement>('.searchbar input[type="search"]').forEach(input => {
      if (input.dataset.lxPasteFix) return;
      input.dataset.lxPasteFix = "1";
      const wrap = input.closest<HTMLElement>('.searchbar-input-wrap');
      if (wrap) {
        // Fallback for iOS < 15.4 where CSS :has() is unsupported.
        wrap.addEventListener('pointerdown', () => {
          if (document.activeElement === input) {
            wrap.style.scale = '1';
          }
        }, { capture: true });
      }
    });
  });
}

// Dismiss the keyboard when the user drags the result list (iOS/Android/mobile
// web). Uses touchmove rather than scroll: with Keyboard resize "body" the
// keyboard opening itself resizes/scrolls the page, which must not blur.
const pageRef = ref<{ $el: HTMLElement } | null>(null);

/** F7 searchbar instance, plus runtime members its typings leave out. */
type F7Searchbar = NonNullable<ReturnType<typeof f7.searchbar.get>> & {
  $backdropEl?: { hasClass(name: string): boolean };
  backdropHide(): void;
  /** `internal`: update F7's query state without touching the input or enabling. */
  search(query: string, internal?: boolean): unknown;
};
function getSearchbar(el: HTMLElement | null | undefined): F7Searchbar | undefined {
  return el ? (f7.searchbar.get(el) as F7Searchbar | undefined) : undefined;
}
const SCROLL_DISMISS_THRESHOLD_PX = 10;
let touchStartY: number | null = null;
function onTouchStart(e: TouchEvent) {
  // TouchEvent.target can be a Text node on iOS WebKit, which lacks .closest().
  const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
  // Touches on the searchbar itself (caret moves, text selection) never dismiss.
  touchStartY = target?.closest(".searchbar") ? null : e.touches[0]?.clientY ?? null;
}
function onTouchMove(e: TouchEvent) {
  if (touchStartY === null) return;
  const y = e.touches[0]?.clientY;
  if (y === undefined || Math.abs(y - touchStartY) < SCROLL_DISMISS_THRESHOLD_PX) return;
  touchStartY = null;
  const active = document.activeElement as HTMLInputElement | null;
  if (!active?.matches('.searchbar input[type="search"]')) return;
  const searchbar = getSearchbar(active.closest<HTMLElement>(".searchbar"));
  if (searchbar && !active.value) {
    // Empty query: F7 dims the page with a backdrop while the searchbar is
    // enabled. Blurring alone would leave the backdrop over the home list (the
    // next tap would land on it), so close the searchbar the way Cancel does.
    closeSearchbar(searchbar);
  } else if (searchbar?.$backdropEl?.hasClass("searchbar-backdrop-in")) {
    // A backdrop over real results blocks scrolling; drop it, keep the query.
    searchbar.backdropHide();
  }
  // Always blur: disable() is a no-op (and leaves focus) when F7 doesn't
  // consider the searchbar enabled.
  active.blur();
  if (!isWeb) Keyboard.hide().catch(() => {});
}

/**
 * Close an F7 searchbar the way Cancel does, safe to call right after focus.
 * On iOS, F7 sets `enabled` on focus but applies the enabled UI (backdrop,
 * Cancel button) 400ms later. Disabling inside that window lets the late
 * enable run anyway, leaving a backdrop that blocks scrolling while F7
 * thinks the searchbar is closed, so Cancel and backdrop taps do nothing.
 * Wait for that enable before disabling.
 */
function closeSearchbar(searchbar: F7Searchbar) {
  if (!searchbar.enabled) return;
  if (searchbar.$el.hasClass("searchbar-enabled")) searchbar.disable();
  else searchbar.once("enable", () => searchbar.disable());
}
function onTouchEnd() { touchStartY = null; }
const onPopState = () => {
  if (!window.location.pathname.startsWith('/search/')) {
    searchQuery.value = '';
    results.value = [];
    suggestions.value = [];
    phraseMatches.value = [];
    loading.value = false;
    loadHomeScreen(++searchGen);
  }
};
onMounted(() => {
  applyPasteFix();
  window.addEventListener('popstate', onPopState);
  const el = pageRef.value?.$el;
  el?.addEventListener('touchstart', onTouchStart, { passive: true });
  el?.addEventListener('touchmove', onTouchMove, { passive: true });
  el?.addEventListener('touchend', onTouchEnd, { passive: true });
  el?.addEventListener('touchcancel', onTouchEnd, { passive: true });
  // Restore search query from URL on page reload (e.g. /search/Bank/)
  const urlQuery = props.f7route?.params?.query as string | undefined;
  if (!searchQuery.value && canSearch.value && urlQuery) {
    searchQuery.value = decodeURIComponent(urlQuery);
    nextTick(() => f7.searchbar.get('#tab-search .page-current .searchbar')?.enable());
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('popstate', onPopState);
  const el = pageRef.value?.$el;
  el?.removeEventListener('touchstart', onTouchStart);
  el?.removeEventListener('touchmove', onTouchMove);
  el?.removeEventListener('touchend', onTouchEnd);
  el?.removeEventListener('touchcancel', onTouchEnd);
  if (onlineSearchAbort) {
    onlineSearchAbort.abort();
    onlineSearchAbort = null;
  }
});
watch(canSearch, applyPasteFix);
watch(searchBarMode, applyPasteFix);

// Keep F7's own query in step with searchQuery when it's set from outside the
// searchbar (deep link, URL restore, back navigation). Otherwise F7 still thinks
// the query is empty and shows its empty-query backdrop over the results on focus.
function syncSearchbarQuery(q: string) {
  const searchbar = getSearchbar(pageRef.value?.$el?.querySelector<HTMLElement>(".searchbar"));
  if (searchbar && searchbar.query !== q) searchbar.search(q, true);
}

// --- Watchers ---
watch(searchQuery, (q) => {
  syncSearchbarQuery(q);
  if (!canSearch.value) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  const trimmed = q.trim();
  const gen = ++searchGen;
  searchError.value = false;
  if (!trimmed || (trimmed.length < 2 && trimmed.toLowerCase() !== "i")) {
    if (!trimmed) {
      if (window.location.pathname.startsWith('/search/')) {
        history.back(); // popstate handler clears search state
        return;
      }
    }
    results.value = [];
    suggestions.value = [];
    phraseMatches.value = [];
    loadHomeScreen(gen);
    return;
  }
  results.value = [];
  suggestions.value = [];
  phraseMatches.value = [];
  loading.value = true;
  debounceTimer = setTimeout(() => search(trimmed, gen), SEARCH_DEBOUNCE_MS);
});

watch(results, (newResults) => {
  if (!newResults.length) {
    vl = null;
    return;
  }
  if (!vl) return;
  (vl as { replaceAllItems(items: SearchResultWithForm[]): void }).replaceAllItems(
    newResults.map((item, i) => ({ ...item, index: i })),
  );
});
</script>

<style scoped>
/* Phrase match section — subtle background to distinguish from regular results */
.phrase-matches {
  --f7-list-bg-color: color-mix(in srgb, var(--f7-theme-color) 5%, var(--f7-page-bg-color));
}
.db-error-block {
  padding-top: 30vh;
}
.db-error-block .button {
  max-width: 240px;
  margin: 12px auto 0;
}
.db-download-progress {
  appearance: none;
  border: 0 solid;
  overflow: clip;
  display: block;
  inline-size: min(320px, 100%);
  block-size: 6px;
  margin: 14px auto 0;
  --progress-bar-radius: 1e5px;
  border-radius: var(--progress-bar-radius);
  background: var(--f7-list-item-border-color, rgba(0, 0, 0, 0.12));
  box-shadow: inset 0 1px 2px rgb(0 0 0 / 0.1);
  container-type: inline-size;
  --progress-bar-indeterminate-size: 32%;
  --progress-bar-indeterminate-animation-duration: 1.4s;
}
@media (prefers-reduced-motion: reduce) {
  .db-download-progress {
    --progress-bar-indeterminate-animation-duration: 10s;
  }
}
.db-download-progress:dir(rtl) {
  --progress-bar-indeterminate-animation: progress-bar-indeterminate var(--progress-bar-indeterminate-animation-duration) infinite linear reverse;
}
.db-download-progress:indeterminate {
  --progress-bar-animation: var(
    --progress-bar-indeterminate-animation,
    progress-bar-indeterminate var(--progress-bar-indeterminate-animation-duration) infinite linear
  );
}
.db-download-progress::-webkit-progress-bar {
  background: transparent;
}
.db-download-progress::-webkit-progress-value {
  background: var(--f7-theme-color);
  border-radius: var(--progress-bar-radius);
  transition: inline-size 0.25s ease-out;
  animation: var(--progress-bar-animation, revert-rule);
}
.db-download-progress::-moz-progress-bar {
  background: var(--f7-theme-color);
  border-radius: var(--progress-bar-radius);
  transition: inline-size 0.25s ease-out;
  animation: var(--progress-bar-animation, revert-rule);
}
@keyframes progress-bar-indeterminate {
  from, to {
    inline-size: var(--progress-bar-indeterminate-size);
    margin-right: auto;
  }
  from { translate: -100%; }
  to { translate: 100cqi; }
}
.welcome-block {
  margin: 20px 0 24px;
}
.welcome-title {
  font-size: 1.5rem;
  font-weight: 700;
  margin: 0 0 6px;
}
.welcome-subtitle {
  font-size: 0.95rem;
  line-height: 1.45;
  margin: 0;
}
.online-home-card {
  max-width: 560px;
  margin: 28px auto 16px;
}
.online-hero-title {
  font-size: 1.35rem;
  font-weight: 700;
  margin: 0 0 8px;
}
.online-hero-subtitle {
  font-size: 0.92rem;
  line-height: 1.5;
  margin: 0 0 18px;
}
.online-quick-links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-bottom: 16px;
}
.online-pill {
  font-size: 0.85rem;
  padding: 6px 12px;
  border-radius: 16px;
  border: 1px solid var(--f7-list-item-border-color, rgba(0, 0, 0, 0.12));
  background: var(--f7-block-bg-color, #f4f4f4);
  color: var(--f7-text-color);
  text-decoration: none;
}
.online-home-browse {
  margin-top: 8px;
  font-size: 0.9rem;
}
.evicted-notice {
  max-width: 520px;
  margin: 20px auto 0;
  font-size: 0.88rem;
  line-height: 1.45;
}
.evicted-notice p {
  margin: 0 0 8px;
}
.evicted-title {
  font-size: 0.95rem;
}
.evicted-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-start;
  flex-wrap: wrap;
  margin-top: 10px;
}
.offline-banner {
  position: relative;
  max-width: 520px;
  margin: 20px auto;
}
.offline-banner-dismiss {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--f7-list-item-footer-text-color, #8e8e93);
  font-size: 1.25rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 150ms ease-out, color 150ms ease-out, scale 150ms ease-out;
}
.offline-banner-dismiss:hover {
  background: color-mix(in srgb, var(--f7-text-color) 8%, transparent);
  color: var(--f7-text-color);
}
.offline-banner-dismiss:active {
  scale: 0.92;
}
.offline-banner-dismiss:focus-visible {
  outline: 2px solid var(--f7-theme-color);
  outline-offset: 2px;
}
.online-home-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 10px;
  margin: 16px auto 24px;
  font-size: 0.82rem;
  color: var(--f7-list-item-footer-text-color, #8e8e93);
}
.online-footer-link {
  border: none;
  background: transparent;
  padding: 4px 2px;
  width: auto;
  font-family: inherit;
  font-size: inherit;
  color: var(--f7-list-item-footer-text-color, #8e8e93);
  text-decoration: none;
  cursor: pointer;
  border-radius: 4px;
  transition: color 150ms ease-out;
}
.online-footer-link:hover {
  color: var(--f7-theme-color);
  text-decoration: underline;
}
.online-footer-link:focus-visible {
  outline: 2px solid var(--f7-theme-color);
  outline-offset: 2px;
}
.offline-banner-title {
  font-size: 1rem;
  margin: 0 0 6px;
}
.offline-banner-hint {
  font-size: 0.86rem;
  line-height: 1.45;
  margin: 0 0 14px;
}
.store-badges {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
}
.store-badges--start {
  justify-content: flex-start;
  margin-top: 12px;
}
.store-badge-link {
  display: inline-block;
  line-height: 0;
  border-radius: 7px;
  transition: opacity 150ms ease-out, box-shadow 150ms ease-out, scale 150ms ease-out;
}
.store-badge-link img {
  display: block;
  height: 40px;
  width: auto;
  border-radius: 7px;
}
.store-badge-link:hover {
  opacity: 0.9;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.16);
}
.store-badge-link:active {
  scale: 0.97;
}
.store-badge-link:focus-visible {
  outline: 2px solid var(--f7-theme-color);
  outline-offset: 3px;
}
.offline-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 260px;
  margin: 12px auto;
  font-size: 0.78rem;
  color: var(--f7-list-item-footer-text-color, #8e8e93);
}
.offline-divider::before,
.offline-divider::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--f7-list-item-border-color, rgba(0, 0, 0, 0.12));
}
.offline-browser-row {
  display: flex;
  justify-content: center;
}
.offline-action-btn {
  width: auto;
  font-family: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  line-height: 1.25;
  padding: 8px 14px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid var(--f7-list-item-border-color, rgba(0, 0, 0, 0.14));
  background: var(--f7-page-bg-color);
  color: var(--f7-text-color);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: border-color 150ms ease-out, background-color 150ms ease-out, color 150ms ease-out, box-shadow 150ms ease-out, scale 150ms ease-out;
}
.offline-action-btn:hover {
  border-color: var(--f7-theme-color);
  color: var(--f7-theme-color);
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.08);
  text-decoration: none;
}
.offline-action-btn:active {
  scale: 0.97;
}
.offline-action-btn:focus-visible {
  outline: 2px solid var(--f7-theme-color);
  outline-offset: 3px;
}
.offline-action-btn--primary {
  background: var(--f7-theme-color);
  color: #fff;
  border-color: var(--f7-theme-color);
}
.offline-action-btn--primary:hover {
  background: color-mix(in srgb, var(--f7-theme-color) 88%, #000);
  border-color: color-mix(in srgb, var(--f7-theme-color) 88%, #000);
  color: #fff;
}
</style>
