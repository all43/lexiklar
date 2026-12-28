/**
 * SSR UI localization for Lexiklar SEO pages (`en` default, `de` supported).
 *
 * Matches the SPA convention (`src/js/i18n.ts`):
 * - Two locales: English (`en`, default) and German (`de`).
 * - Grammar case/tense labels (Nominativ, Akkusativ, Dativ, Genitiv, Präsens,
 *   Präteritum, Partizip II) stay in German in both locales.
 * - All UI chrome, headings, breadcrumbs, buttons, and metadata are 100%
 *   consistent in the active locale.
 */

export type SeoLocale = "en" | "de";

export const SEO_LANG_COOKIE = "lexiklar_lang";

/** URL path prefix for SSR pages: empty for default English, `/de` for German. */
export function seoPrefix(locale: SeoLocale): "" | "/de" {
  return locale === "de" ? "/de" : "";
}

/** Build an SSR path (with optional query suffix) for the given locale. */
export function seoUrlPath(neutralPath: string, locale: SeoLocale, querySuffix = ""): string {
  return `${seoPrefix(locale)}${neutralPath}${querySuffix}`;
}

/**
 * Strip a leading `/de` locale segment from `/de/word/...` or `/de/words/...` paths.
 * Uses a strict `/de/` segment boundary so words or routes like `/determiners` never match.
 */
export function stripSeoLocalePrefix(pathname: string): { locale: SeoLocale; neutralPath: string } {
  if (pathname === "/de" || pathname === "/de/") {
    return { locale: "de", neutralPath: "/" };
  }
  if (pathname.startsWith("/de/word/") || pathname.startsWith("/de/words/")) {
    return { locale: "de", neutralPath: pathname.slice(3) };
  }
  return { locale: "en", neutralPath: pathname };
}

export function parseLocale(val: string | null | undefined): SeoLocale | null {
  if (!val) return null;
  const norm = val.trim().toLowerCase();
  if (norm === "en" || norm.startsWith("en-")) return "en";
  if (norm === "de" || norm.startsWith("de-")) return "de";
  return null;
}

function getCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/**
 * Pick `de` only if German has a strictly higher quality factor than English
 * (or English is absent) in the `Accept-Language` header. Defaults to `en`.
 */
export function parseAcceptLanguage(header: string | null): SeoLocale {
  if (!header) return "en";
  let enQ = -1;
  let deQ = -1;

  for (const raw of header.split(",")) {
    const parts = raw.trim().split(";");
    const tag = parts[0]?.trim().toLowerCase() || "";
    let q = 1;
    for (const p of parts.slice(1)) {
      const m = p.trim().match(/^q=([0-9.]+)$/);
      if (m) q = Number.parseFloat(m[1]);
    }
    if (tag === "de" || tag.startsWith("de-")) {
      if (q > deQ) deQ = q;
    } else if (tag === "en" || tag.startsWith("en-")) {
      if (q > enQ) enQ = q;
    }
  }

  return deQ > enQ && deQ > 0 ? "de" : "en";
}

export interface DetectedLocale {
  locale: SeoLocale;
  fromQuery: boolean;
}

/**
 * Detect SSR locale from:
 *   1. `?lang=en|de` query parameter (explicit user toggle)
 *   2. `lexiklar_lang` cookie
 *   3. `Accept-Language` header
 *   4. Default: `en` (used by crawlers and English browsers)
 */
export function detectSeoLocale(request: Request): DetectedLocale {
  const url = new URL(request.url);
  const queryLang = parseLocale(url.searchParams.get("lang"));
  if (queryLang) {
    return { locale: queryLang, fromQuery: true };
  }

  const cookieLang = parseLocale(getCookie(request.headers.get("Cookie"), SEO_LANG_COOKIE));
  if (cookieLang) {
    return { locale: cookieLang, fromQuery: false };
  }

  return {
    locale: parseAcceptLanguage(request.headers.get("Accept-Language")),
    fromQuery: false,
  };
}

export interface SeoStrings {
  htmlLang: string;
  ogLocale: string;
  searchPlaceholder: string;
  searchAriaLabel: string;
  searchEmptyPrefix: string;
  searchEmptySuffix: string;
  openApp: string;
  openAppTitle: string;
  launchApp: string;
  uspFree: string;
  uspNoAds: string;
  uspOffline: string;
  uspPlatforms: string;
  breadcrumbHome: string;
  breadcrumbDictionary: string;
  genderM: string;
  genderF: string;
  genderN: string;
  auxPrefix: string;
  separable: string;
  sensesHeading: string;
  falseFriendTitle: string;
  falseFriendDesc: (word: string, enWord: string) => string;
  confusableTitle: string;
  nounDeclHeading: string;
  caseCol: string;
  singularCol: string;
  pluralCol: string;
  verbConjHeading: string;
  auxiliaryLabel: string;
  typeLabel: string;
  separableType: string;
  personCol: string;
  adjDeclHeading: string;
  positiveLabel: string;
  comparativeLabel: string;
  superlativeLabel: string;
  mascCol: string;
  femCol: string;
  neutCol: string;
  plurCol: string;
  offlineHeading: string;
  offlineDesc: string;
  offlineActiveHeading: string;
  offlineActiveBtn: string;
  offlineEvictedHeading: string;
  offlineEvictedDesc: string;
  offlineEvictedBtn: string;
  webOfflineBtn: string;
  appStoreAlt: string;
  googlePlayAlt: string;
  ctaHeading: string;
  ctaDesc: string;
  ctaOpenApp: string;
  ctaWebDict: string;
  grammarHeading: string;
  grammarCases: string;
  grammarGender: string;
  grammarAdj: string;
  grammarModal: string;
  grammarVerbPrep: string;
  grammarFalseFriends: string;
  grammarConfusable: string;
  footerHome: string;
  footerDirectory: string;
  footerFalseFriends: string;
  footerConfusable: string;
  footerGrammar: string;
  footerPrivacy: string;
  footerSupport: string;
  footerCopyright: string;
  // Directory & hubs
  dirTitle: string;
  dirMeta: string;
  dirHeading: string;
  dirIntro: string;
  dirPosHeading: string;
  dirEntriesCount: (n: number) => string;
  dirSpecialHeading: string;
  dirFalseFriendsTitle: string;
  dirFalseFriendsDesc: string;
  dirConfusableTitle: string;
  dirConfusableDesc: string;
  dirTopWordsHeading: string;
  posPageTitle: (label: string, total: string, page: number) => string;
  posPageMeta: (label: string, total: string) => string;
  posPageSubtitle: (page: number, totalPages: number) => string;
  prevPage: string;
  nextPage: string;
  pageOf: (page: number, totalPages: number) => string;
  ffHubTitle: string;
  ffHubMeta: string;
  ffHubBreadcrumb: string;
  ffHubHeading: string;
  ffHubIntro: string;
  ffNotEnglish: string;
  cpHubTitle: string;
  cpHubMeta: string;
  cpHubBreadcrumb: string;
  cpHubHeading: string;
  cpHubIntro: string;
  // Word title & meta
  wordTitleDefault: (titleWord: string) => string;
  wordTitleNoun: (titleWord: string) => string;
  wordTitleVerb: (word: string) => string;
  wordTitleAdj: (word: string) => string;
  wordMeta: (opts: {
    posLabel: string;
    rawWord: string;
    article: string;
    plural: string;
    firstGlossEn: string;
    pos: string;
  }) => string;
  posLabel: (pos: string) => string;
}

const POS_LABELS_EN: Record<string, string> = {
  NOUN: "Noun",
  VERB: "Verb",
  ADJECTIVE: "Adjective",
  ADVERB: "Adverb",
  PHRASE: "Phrase",
  "PROPER NOUN": "Proper Noun",
  PREPOSITION: "Preposition",
  PRONOUN: "Pronoun",
  DETERMINER: "Determiner",
  CONJUNCTION: "Conjunction",
  PARTICLE: "Particle",
  NUMERAL: "Numeral",
  INTERJECTION: "Interjection",
  ABBREVIATION: "Abbreviation",
};

const POS_LABELS_DE: Record<string, string> = {
  NOUN: "Nomen",
  VERB: "Verb",
  ADJECTIVE: "Adjektiv",
  ADVERB: "Adverb",
  PHRASE: "Redewendung",
  "PROPER NOUN": "Eigenname",
  PREPOSITION: "Präposition",
  PRONOUN: "Pronomen",
  DETERMINER: "Artikelwort",
  CONJUNCTION: "Konjunktion",
  PARTICLE: "Partikel",
  NUMERAL: "Zahlwort",
  INTERJECTION: "Interjektion",
  ABBREVIATION: "Abkürzung",
};

const STRINGS: Record<SeoLocale, SeoStrings> = {
  en: {
    htmlLang: "en",
    ogLocale: "en_US",
    searchPlaceholder: "Search German word…",
    searchAriaLabel: "Search German word",
    searchEmptyPrefix: 'No instant match for "',
    searchEmptySuffix: '" — press Enter for full search',
    openApp: "Open App",
    openAppTitle: "Open in the Lexiklar app",
    launchApp: "Open App",
    uspFree: "✨ 100% Free",
    uspNoAds: "🚫 No Ads",
    uspOffline: "📶 Works Offline",
    uspPlatforms: "📱 Web, iOS, Android",
    breadcrumbHome: "Home",
    breadcrumbDictionary: "Dictionary",
    genderM: "Masculine",
    genderF: "Feminine",
    genderN: "Neuter",
    auxPrefix: "with",
    separable: "separable",
    sensesHeading: "Meanings & Translations",
    falseFriendTitle: "⚠️ False Friend Warning",
    falseFriendDesc: (word, enWord) =>
      `<strong>${word}</strong> does <em>not</em> mean <strong>&ldquo;${enWord}&rdquo;</strong> in English.`,
    confusableTitle: "💡 Commonly Confused",
    nounDeclHeading: "Declension",
    caseCol: "Case",
    singularCol: "Singular",
    pluralCol: "Plural",
    verbConjHeading: "Conjugation",
    auxiliaryLabel: "Auxiliary:",
    typeLabel: "Type:",
    separableType: "separable",
    personCol: "Person",
    adjDeclHeading: "Adjective Declension",
    positiveLabel: "Positive:",
    comparativeLabel: "Comparative:",
    superlativeLabel: "Superlative:",
    mascCol: "Masculine (der ...)",
    femCol: "Feminine (die ...)",
    neutCol: "Neuter (das ...)",
    plurCol: "Plural (die ...)",
    offlineHeading: "Offline Dictionary (100% Free)",
    offlineDesc: "Use Lexiklar without internet on flights, trains, or while traveling — completely ad-free.",
    offlineActiveHeading: "⚡️ Offline database active in browser",
    offlineActiveBtn: "Open interactive app",
    offlineEvictedHeading: "Your offline dictionary was removed",
    offlineEvictedDesc: "Your browser deleted the downloaded dictionary to free up storage (it does this for sites not opened for a while, or when space is low). Download it again to keep using Lexiklar offline.",
    offlineEvictedBtn: "Download again",
    webOfflineBtn: "Save in this browser",
    appStoreAlt: "Download on the App Store",
    googlePlayAlt: "Get it on Google Play",
    ctaHeading: "Learn German with full grammar depth",
    ctaDesc:
      "Lexiklar explains articles, cases, verbs, and common pitfalls with no ads and no subscription. Works 100% offline on phone and tablet.",
    ctaOpenApp: "Open in Lexiklar",
    ctaWebDict: "Use Web Dictionary",
    grammarHeading: "Related Grammar Guides",
    grammarCases: "German Cases",
    grammarGender: "Der, Die, Das Rules",
    grammarAdj: "Adjective Declension",
    grammarModal: "Modal Verbs",
    grammarVerbPrep: "Verbs with Prepositions",
    grammarFalseFriends: "False Friends List",
    grammarConfusable: "Commonly Confused",
    footerHome: "Home",
    footerDirectory: "Dictionary Directory",
    footerFalseFriends: "False Friends",
    footerConfusable: "Commonly Confused",
    footerGrammar: "Grammar Overview",
    footerPrivacy: "Privacy",
    footerSupport: "Help & Contact",
    footerCopyright: "© 2026 Lexiklar. 100% free and ad-free. All rights reserved.",
    dirTitle: "German Dictionary Directory — 25,000+ Words with Grammar | Lexiklar",
    dirMeta:
      "Browse 25,000+ German words with complete declension tables, verb conjugations, and article rules. 100% free, ad-free offline dictionary.",
    dirHeading: "German Dictionary Directory",
    dirIntro:
      "Over 25,000 German words with complete declension tables, verb conjugations, and example sentences. 100% free and ad-free.",
    dirPosHeading: "Parts of Speech",
    dirEntriesCount: (n) => `${n.toLocaleString("en-US")} entries`,
    dirSpecialHeading: "Special Guides & Pitfalls",
    dirFalseFriendsTitle: "⚠️ False Friends",
    dirFalseFriendsDesc: 'Words like <em>aktuell</em> (not "actual") or <em>Chef</em> (not "chef").',
    dirConfusableTitle: "💡 Commonly Confused",
    dirConfusableDesc: "Side-by-side comparisons like <em>kennen vs wissen</em> or <em>liegen vs legen</em>.",
    dirTopWordsHeading: "Most Common German Words",
    posPageTitle: (label, total, page) =>
      `German ${label}s (${total} Words)${page > 1 ? ` — Page ${page}` : ""} | Lexiklar`,
    posPageMeta: (label, total) =>
      `Browse ${total} German ${label.toLowerCase()} entries with meanings, grammar tables, and example sentences. 100% free, ad-free offline dictionary.`,
    posPageSubtitle: (page, totalPages) => `Page ${page} of ${totalPages}`,
    prevPage: "← Previous",
    nextPage: "Next →",
    pageOf: (page, totalPages) => `Page ${page} / ${totalPages}`,
    ffHubTitle: "German False Friends List — Avoid Common Pitfalls | Lexiklar",
    ffHubMeta:
      "Essential list of German-English false friends. Avoid confusing aktuell with actual, Gift with gift, Chef with chef. Free grammar reference.",
    ffHubBreadcrumb: "False Friends",
    ffHubHeading: "⚠️ German False Friends",
    ffHubIntro:
      'German and English share many cognates, but watch out for "false friends" — words that look or sound similar in both languages but have completely different meanings.',
    ffNotEnglish: "≠ English",
    cpHubTitle: "Commonly Confused German Words | Lexiklar",
    cpHubMeta:
      "Direct comparison of easily confused German words: kennen vs wissen, liegen vs legen, anfangen vs beginnen. Clear usage explanations and examples.",
    cpHubBreadcrumb: "Commonly Confused",
    cpHubHeading: "💡 Commonly Confused German Words",
    cpHubIntro:
      "German learners often run into subtle distinctions between similar verbs and nouns. Here is a curated guide comparing confusing pairs side by side.",
    wordTitleDefault: (titleWord) => `${titleWord} — Meaning, Declension & Conjugation | Lexiklar`,
    wordTitleNoun: (titleWord) => `${titleWord}: Meaning, Gender & Declension (German) | Lexiklar`,
    wordTitleVerb: (word) => `${word}: German Conjugation, Auxiliary & Meaning | Lexiklar`,
    wordTitleAdj: (word) => `${word}: German Meaning, Comparative & Declension | Lexiklar`,
    wordMeta: ({ posLabel, rawWord, article, plural, firstGlossEn, pos }) => {
      let meta = `German ${posLabel.toLowerCase()} '${rawWord}'`;
      if (article) meta += ` (${article} ${rawWord}, plural ${plural})`;
      if (firstGlossEn) meta += `: ${firstGlossEn}.`;
      if (pos === "noun") meta += ` Full 4-case declension table, example sentences, and grammar rules.`;
      if (pos === "verb") meta += ` Full conjugation (Präsens, Präteritum, Perfekt), auxiliary verb, and examples.`;
      return `${meta} 100% free, ad-free offline dictionary.`;
    },
    posLabel: (pos) => POS_LABELS_EN[pos.toUpperCase()] || pos.charAt(0).toUpperCase() + pos.slice(1).toLowerCase(),
  },

  de: {
    htmlLang: "de",
    ogLocale: "de_DE",
    searchPlaceholder: "Deutsches Wort suchen…",
    searchAriaLabel: "Deutsches Wort suchen",
    searchEmptyPrefix: 'Kein Soforttreffer für „',
    searchEmptySuffix: '“ — Enter für vollständige Suche',
    openApp: "App öffnen",
    openAppTitle: "In der Lexiklar App öffnen",
    launchApp: "App starten",
    uspFree: "✨ 100% Kostenlos",
    uspNoAds: "🚫 Keine Werbung",
    uspOffline: "📶 Funktioniert Offline",
    uspPlatforms: "📱 Web, iOS, Android",
    breadcrumbHome: "Startseite",
    breadcrumbDictionary: "Wörterbuch",
    genderM: "Maskulinum",
    genderF: "Femininum",
    genderN: "Neutrum",
    auxPrefix: "mit",
    separable: "trennbar",
    sensesHeading: "Bedeutungen & Übersetzungen",
    falseFriendTitle: "⚠️ Falscher Freund",
    falseFriendDesc: (word, enWord) =>
      `<strong>${word}</strong> bedeutet im Englischen <em>nicht</em> <strong>„${enWord}“</strong>.`,
    confusableTitle: "💡 Leicht zu verwechseln",
    nounDeclHeading: "Deklination",
    caseCol: "Fall",
    singularCol: "Singular",
    pluralCol: "Plural",
    verbConjHeading: "Konjugation",
    auxiliaryLabel: "Hilfsverb:",
    typeLabel: "Typ:",
    separableType: "trennbar",
    personCol: "Person",
    adjDeclHeading: "Adjektivdeklination",
    positiveLabel: "Positiv:",
    comparativeLabel: "Komparativ:",
    superlativeLabel: "Superlativ:",
    mascCol: "Maskulin (der ...)",
    femCol: "Feminin (die ...)",
    neutCol: "Neutrum (das ...)",
    plurCol: "Plural (die ...)",
    offlineHeading: "Offline-Wörterbuch (100% Kostenlos)",
    offlineDesc: "Nutze Lexiklar ohne Internet auf Reisen, im Flugzeug oder in der Bahn — komplett ohne Werbung.",
    offlineActiveHeading: "⚡️ Offline-Datenbank im Browser aktiv",
    offlineActiveBtn: "Interaktive App starten",
    offlineEvictedHeading: "Dein Offline-Wörterbuch wurde entfernt",
    offlineEvictedDesc: "Dein Browser hat das heruntergeladene Wörterbuch gelöscht, um Speicherplatz freizugeben (das passiert bei Websites, die länger nicht geöffnet wurden, oder bei knappem Speicher). Lade es erneut herunter, um Lexiklar weiter offline zu nutzen.",
    offlineEvictedBtn: "Erneut laden",
    webOfflineBtn: "In diesem Browser speichern",
    appStoreAlt: "Im App Store laden",
    googlePlayAlt: "Bei Google Play herunterladen",
    ctaHeading: "Lerne Deutsch mit voller Grammatik-Tiefe",
    ctaDesc:
      "Lexiklar erklärt Artikel, Kasus, Verben und typische Fehler ohne Werbung und ohne Abo. Funktioniert 100% offline auf Smartphone und Tablet.",
    ctaOpenApp: "In Lexiklar öffnen",
    ctaWebDict: "Online-Wörterbuch nutzen",
    grammarHeading: "Verwandte Grammatikthemen",
    grammarCases: "Kasus (Die 4 Fälle)",
    grammarGender: "Der, Die, Das Regeln",
    grammarAdj: "Adjektivdeklination",
    grammarModal: "Modalverben",
    grammarVerbPrep: "Verben mit Präpositionen",
    grammarFalseFriends: "Falsche Freunde",
    grammarConfusable: "Leicht zu verwechseln",
    footerHome: "Startseite",
    footerDirectory: "Wörterbuch-Verzeichnis",
    footerFalseFriends: "Falsche Freunde",
    footerConfusable: "Leicht zu verwechseln",
    footerGrammar: "Grammatik-Übersicht",
    footerPrivacy: "Datenschutz",
    footerSupport: "Hilfe & Kontakt",
    footerCopyright: "© 2026 Lexiklar. 100% kostenlos und werbefrei. Alle Rechte vorbehalten.",
    dirTitle: "Deutsches Wörterbuch — Über 25.000 Wörter mit Grammatik | Lexiklar",
    dirMeta:
      "Über 25.000 deutsche Wörter mit Deklinationstabellen, Konjugationen und Artikelregeln. 100% kostenloses, werbefreies Offline-Wörterbuch.",
    dirHeading: "Deutsches Wörterbuch",
    dirIntro:
      "Über 25.000 deutsche Wörter mit vollständigen Deklinationstabellen, Konjugationen und Beispielsätzen. 100% kostenlos und werbefrei.",
    dirPosHeading: "Wortarten",
    dirEntriesCount: (n) => `${n.toLocaleString("de-DE")} Einträge`,
    dirSpecialHeading: "Spezielle Themen & Fallen",
    dirFalseFriendsTitle: "⚠️ Falsche Freunde",
    dirFalseFriendsDesc: "Wörter wie <em>aktuell</em> (nicht „actual“) oder <em>Chef</em> (nicht „chef“).",
    dirConfusableTitle: "💡 Leicht zu verwechseln",
    dirConfusableDesc: "Paare wie <em>kennen vs. wissen</em> oder <em>liegen vs. legen</em> im direkten Vergleich.",
    dirTopWordsHeading: "Häufigste deutsche Wörter",
    posPageTitle: (label, total, page) =>
      `${label} (${total} Wörter)${page > 1 ? ` — Seite ${page}` : ""} | Lexiklar`,
    posPageMeta: (label, total) =>
      `Entdecke ${total} deutsche Einträge der Wortart ${label} mit Bedeutungen, Grammatiktabellen und Beispielsätzen. 100% kostenlos und werbefrei.`,
    posPageSubtitle: (page, totalPages) => `Seite ${page} von ${totalPages}`,
    prevPage: "← Zurück",
    nextPage: "Weiter →",
    pageOf: (page, totalPages) => `Seite ${page} / ${totalPages}`,
    ffHubTitle: "Falsche Freunde (Deutsch–Englisch) — Typische Fallen vermeiden | Lexiklar",
    ffHubMeta:
      "Wichtige deutsch-englische Falsche Freunde im Überblick: aktuell ≠ actual, Gift ≠ gift, Chef ≠ chef. Kostenlose Grammatikhilfe.",
    ffHubBreadcrumb: "Falsche Freunde",
    ffHubHeading: "⚠️ Falsche Freunde (Deutsch–Englisch)",
    ffHubIntro:
      "Deutsch und Englisch teilen viele ähnliche Wörter — aber Vorsicht vor „Falschen Freunden“, die ähnlich aussehen oder klingen, jedoch etwas ganz anderes bedeuten.",
    ffNotEnglish: "≠ Englisch",
    cpHubTitle: "Leicht zu verwechselnde deutsche Wörter | Lexiklar",
    cpHubMeta:
      "Direkter Vergleich leicht zu verwechselnder deutscher Wörter: kennen vs. wissen, liegen vs. legen, anfangen vs. beginnen.",
    cpHubBreadcrumb: "Leicht zu verwechseln",
    cpHubHeading: "💡 Leicht zu verwechselnde deutsche Wörter",
    cpHubIntro:
      "Beim Deutschlernen sorgen ähnliche Verben und Nomen oft für Verwirrung. Hier findest du typische Wortpaare im direkten Vergleich.",
    wordTitleDefault: (titleWord) => `${titleWord} — Bedeutung, Deklination & Konjugation | Lexiklar`,
    wordTitleNoun: (titleWord) => `${titleWord}: Bedeutung, Artikel & Deklination | Lexiklar`,
    wordTitleVerb: (word) => `${word}: Konjugation, Hilfsverb & Bedeutung | Lexiklar`,
    wordTitleAdj: (word) => `${word}: Bedeutung, Steigerung & Deklination | Lexiklar`,
    wordMeta: ({ posLabel, rawWord, article, plural, firstGlossEn, pos }) => {
      let meta = `Deutsches ${posLabel} „${rawWord}“`;
      if (article) meta += ` (${article} ${rawWord}, Plural ${plural})`;
      if (firstGlossEn) meta += `: ${firstGlossEn}.`;
      if (pos === "noun") meta += ` Vollständige Deklinationstabelle (4 Fälle), Beispielsätze und Grammatikregeln.`;
      if (pos === "verb") meta += ` Vollständige Konjugation (Präsens, Präteritum, Perfekt), Hilfsverb und Beispiele.`;
      return `${meta} 100% kostenloses Offline-Wörterbuch ohne Werbung.`;
    },
    posLabel: (pos) => POS_LABELS_DE[pos.toUpperCase()] || pos.charAt(0).toUpperCase() + pos.slice(1).toLowerCase(),
  },
};

export function getSeoStrings(locale: SeoLocale): SeoStrings {
  return STRINGS[locale];
}
