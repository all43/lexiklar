# App Store Optimisation (ASO) Notes

## Keyword rules — iOS

- 100 characters max per locale, comma-separated, no spaces
- App Store indexes **name + subtitle + keywords** automatically — never waste keyword slots repeating words already in the name or subtitle
- Keywords are indexed **per storefront**, not per device language — a user in Germany with an English-language phone still sees German storefront keywords
- Keywords are **not combined across locales** — "offline" in en-US and "Wörterbuch" in de-DE will not rank for "offline Wörterbuch"
- **The primary locale (en-US) is indexed in all storefronts worldwide** — any term in en-US keywords is already covered globally; never repeat it in another locale
- Each word is counted only once even if it appears in multiple locales for the same storefront — true zero overlap is required to maximise coverage

## Cross-localization — Germany storefront

English (U.K.) is the display localization for **all British-English storefronts** (UK, Australia, Ireland, New Zealand, India…) **and** the secondary fallback for the Germany storefront. So `en-GB` keywords are indexed in every one of those storefronts, *additively on top of* the globally-indexed `en-US` primary. In Germany specifically a user's search is matched against three localizations: de-DE + en-GB + en-US. en-GB is therefore not mere "overflow" — it is the second-most-valuable English surface, so it should hold genuinely good terms (its only constraint is zero overlap with en-US, since en-US is already indexed everywhere en-GB is).

**Setup:** `store/ios/en-GB/` was created as a copy of en-US with:
- `keywords.txt` — entirely different terms from en-US and de-DE (no overlap)
- `description.txt` — British spelling (`favourites`)

To activate: add the en-GB localisation in App Store Connect and copy content from `store/ios/en-GB/`.

## Current metadata (iOS)

| Field | en-US (global) | en-GB (UK + DE) | de-DE (DE) |
|---|---|---|---|
| Name (30) | `Lexiklar: German Dictionary` | same as en-US | `Lexiklar: Der Die Das Artikel` |
| Subtitle (30) | `Offline Der Die Das & Grammar` | same as en-US | `Grammatik & Wörterbuch offline` |

Name and subtitle carry far more ranking weight than the keyword field. Deliberate overlaps: en-GB mirrors en-US so the brand reads the same in UK English; de-DE repeats `der die das` and `offline` because they are the two biggest relevant terms in the DE storefront and rank better from the primary locale's name/subtitle. Keyword fields have zero overlap within each storefront.

**en-US (97/100)** — indexed in every storefront; only terms with measured demand (see rounds 5–6)
```
verbs,translator,vocabulary,conjugation,pronunciation,english,articles,finder,cases,learn,phrases
```

**de-DE (96/100)** — German terms only; en-US primary already covers English terms globally. `Finder` repeats en-US on purpose: keywords combine only within one locale, so `Artikel` (name) + `Finder` must both be in de-DE to match "artikel finder". `Deutsch` unlocks `Deutsch B1`, `Deutsch lernen`, `Deutsch Grammatik`, `Deutsch Wörterbuch`, and `Englisch Deutsch` within `de-DE`.
```
Deutsch,Deklination,Konjugation,Vokabeln,Verben,lernen,Nomen,Finder,Englisch,Aussprache,Kasus,B1
```

**en-GB (93/100)** — also indexed across all British-English storefronts (UK, AU, IE, NZ, IN) **and** Germany; all terms absent from en-US. Holds the low-demand grammar terms dropped from en-US.
```
GCSE,declension,gender,nouns,adjectives,language,study,examples,sentences,wiktionary,A2,B1,B2
```

**es-MX (92/100)** — indexed in the US storefront alongside en-US, so it holds English learner terms absent from en-US (overlap with en-GB is fine: they share no storefront)
```
words,declension,gender,nouns,adjectives,telc,wiktionary,dative,accusative,genitive,A2,B1,B2
```

## Round 6 (2026-12-10): promote `offline` + surface free / no ads / typo search

- **iOS (`en-US`, `en-GB`)**: Promoted `Offline` from the low-weight keyword field into the subtitle (`Offline Der Die Das & Grammar`, 29/30), moving `verbs` into `en-US/keywords.txt` (97/100) so zero indexed terms were lost. Kept `Lexiklar: German Dictionary` in Name (avoided abbreviating `Dictionary` → `Dict`, which risks losing exact-match weight for the top head term).
- **Android (`en-US`, `de-DE`)**: Kept brand + head terms in Titles; rewrote short descriptions to lead with `Offline` and include `English–German` / `Englisch–Deutsch`, grammar, `Free` / `Kostenlos`, and `no ads` / `werbefrei` (both 78/80).
- **iOS (`de-DE`)**: Swapped `Adjektive` → `Deutsch` in `de-DE/keywords.txt` (96/100) so `de-DE` can combine `Deutsch` with `B1`, `lernen`, `Grammatik`, `Wörterbuch`, and `Englisch`.
- **Descriptions & promo text (both platforms)**: Surfaced `free, no ads` / `kostenlos, ohne Werbung` in the opening paragraph and iOS promotional text, spelled out `A1, A2, B1 and B2` / `A1, A2, B1 und B2` so Google Play indexes `A2` and `B1`, and added a bullet covering umlaut-free and typo-tolerant search.

## Round 5 (2026-11-03): free autocomplete research

`npx tsx scripts/aso-research.ts --country us|gb|de` (terms in `config/aso-terms.json`, reports in `reports/aso-*`). It scores each term by how few characters must be typed before Apple's App Store autocomplete suggests it (0 = never suggested even when fully typed), does the same against Google autocomplete for web demand, and reads competition plus Lexiklar's position from the iTunes Search API. `--discover "seed "` lists what Apple suggests after a seed. Caveat: Apple's suggestions include app names, so brand-like terms (`wiktionary`, `der die das …`) score high partly because apps are called that.

Store scores (US / UK / DE):
- **Strong, now in name/subtitle**: `german dictionary` 88/88/88, `der die das` 82/82/82, `der die das artikel` DE 89, `wörterbuch` DE 90, `offline` DE 86, `grammatik` DE 67.
- **Strong, added to keywords**: `german translator` 82/88/–, `german vocabulary` 59/76/88, `german pronunciation` 65/0/65, `german article finder` 62/–/67 (only 32 apps in DE), `artikel finder` DE 71, `german conjugation` 61/61/61, `german phrases` US 50, `german cases` US/DE 33 (Lexiklar #27 of 46 in DE).
- **Dead (0 in every tested storefront)**: `german declension`, `german gender`, `german articles` (US/UK), `german nouns`, `german adjectives`, `german b1/a2/b2` (US/UK), `german trainer`, `dative`, `accusative`, `genus`. Moved out of en-US into en-GB/es-MX, where slots are cheap.
- **Low competition, keep**: `deklination` DE 73 with only 37 apps (Lexiklar already #17), `kasus` (19 apps, Lexiklar #12).
- `gcse german` UK 55 with weak competition, so `GCSE` (rejected in round 3) is now in en-GB.
- `translator` added despite round 4 dropping `translation`: demand is high everywhere, and single-word lookups are what Lexiklar does. `vokabeltrainer` (DE 86) and `german flashcards` (US 59) still skipped: no flashcard feature.

At research time the live listing still had the old name, and Lexiklar did not appear in the top 200 iTunes results for any head term.

## Round 4 (2026-11-03): name field + der/die/das

Zero organic downloads. ASOMobile exports (`aso/*.xlsx`, 2026-08-06) showed:
- **US**: ranked only for `german dictionary` #29 (SAP 25), `german dictionary offline` #34, `german conjugation` #98. Rank 29 gets essentially no taps.
- **DE**: #16 for `german declension` with only 18 competing apps, #31 of 32 for `german gender`, #52 of 60 for `german nouns`. Sitting near the bottom with almost no competition points to a weak relevance signal, not to competition.
- The iOS name was just `Lexiklar`, so the highest-weight field carried no searchable term (Android already used `Lexiklar: German Dictionary`).
- Biggest relevant DE terms: `offline` (SAP 61), `der die das` (SAP 44; ASOMobile flags it BRAND because an app uses it as its name, but it is the generic name for German articles), `englisch` (27), `grammatik` (15). `vokabeltrainer` (29) skipped: Lexiklar is not a flashcard trainer, so those searchers would not convert.
- US head terms `dictionary` (60), `german` (32), `grammar` (30) now sit in name/subtitle.

Changes: iOS name gained `German Dictionary` / `Der Die Das Artikel`; subtitles lead with der/die/das; `verbs` moved from keywords to subtitle; `translation` (Lexiklar is not a sentence translator) and `Phrasen` dropped for `articles`, `english` and `Englisch`; `articles` moved from en-GB/es-MX to en-US (global) and replaced there with `accusative`/`genitive`. Descriptions rewritten around one page per word, inflected-form search, false friends, confusable pairs and the grammar guides. Android short descriptions and the DE title follow the same angle.

**Re-check ranks about 4 weeks after the release that ships this metadata** (ASOMobile, same keyword list) before changing anything else.

## What was changed and why (2026-06-03)

**Round 1:** en-US and de-DE both wasted slots on words already covered by the subtitle ("German", "dictionary", "grammar" / "Wörterbuch", "Deutsch", "Grammatik"). Both also included low-signal terms: `B2`, `articles`, `der`, `die`, `das`. Created en-GB for Germany cross-localization.

**Round 2:** Discovered that en-US primary is indexed in all storefronts globally. This meant:
- de-DE had 4 redundant English terms already covered by en-US: `offline`, `dictionary` (in subtitle), `verbs`, `nouns` — replaced with unique German terms: `Phrasen`, `Aussprache`, `Kasus`, `Sätze`
- en-GB had 9 of 11 terms redundant with en-US — rebuilt entirely with terms absent from en-US: `language`, `study`, `phrases`, `learner`, `pronunciation`, `articles`, `examples`, `sentences`, `fluency`, `wiktionary`, `IPA`, `B2`

**Round 3 (level terms + dead-slot cleanup):**
- en-US: `word` (generic, low-signal, sits in the global-primary slot) → `B1`. CEFR level terms are proven high-volume — competitors put `A1`/`A2`/`B1` directly in their app *names* (e.g. "B1-Deutsch", "Learn German Vocab A1 A2 B1"). `B1` is the highest-intent level (Germany integration/citizenship exam + UK learners) and at 2 chars fits without dropping any other term. Placed in en-US so it's indexed in every storefront globally.
- en-GB: `learner` → `trainer` (`learn` in en-US already covers `learner`/`learning` via Apple's stemmer, so that slot was redundant; "german trainer" is a real search). `IPA` (too niche — `pronunciation` already covers the intent) → `A2`.
- Net level coverage: A2 (en-GB) · B1 (en-US, global) · B2 (en-GB). `A1` deliberately skipped — highest raw volume but most saturated and the weakest fit for a declension/conjugation reference. `GCSE` rejected — UK-only, revision-platform intent, no German dictionary/grammar apps target it.

**Coverage after round 3: 295 chars across 3 locales with zero overlap.**

## How to verify keyword volume

Per-term search volume is not visible in App Store Connect's metadata editor. The authoritative source is **Apple Search Ads → Search Popularity** (0–100 score per term, free with an ASA account) or a third-party tool (AppTweak, Sensor Tower, MobileAction). For a free approximation, run `scripts/aso-research.ts` (round 5).
