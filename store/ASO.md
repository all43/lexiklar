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
| Subtitle (30) | `Der Die Das, Verbs & Grammar` | same as en-US | `Grammatik & Wörterbuch offline` |

Name and subtitle carry far more ranking weight than the keyword field. Deliberate overlaps: en-GB mirrors en-US so the brand reads the same in UK English; de-DE repeats `der die das` and `offline` because they are the two biggest relevant terms in the DE storefront and rank better from the primary locale's name/subtitle. Keyword fields have zero overlap within each storefront.

**en-US (97/100)** — indexed in every storefront
```
offline,declension,conjugation,vocabulary,learn,nouns,gender,articles,adjectives,cases,english,B1
```

**de-DE (100/100)** — German terms only; en-US primary already covers English terms globally
```
Deklination,Konjugation,Vokabeln,Verben,lernen,Nomen,Genus,Adjektive,Englisch,Aussprache,Kasus,Sätze
```

**en-GB (99/100)** — also indexed across all British-English storefronts (UK, AU, IE, NZ, IN) **and** Germany; all terms absent from en-US
```
language,study,phrases,trainer,pronunciation,accusative,examples,sentences,fluency,wiktionary,A2,B2
```

**es-MX (96/100)** — indexed in the US storefront alongside en-US, so it holds English learner terms absent from en-US (overlap with en-GB is fine: they share no storefront)
```
dative,accusative,subjunctive,prepositions,pronouns,genitive,examples,sentences,wiktionary,A2,B2
```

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

Per-term search volume is not visible in App Store Connect's metadata editor. The authoritative source is **Apple Search Ads → Search Popularity** (0–100 score per term, free with an ASA account) or a third-party tool (AppTweak, Sensor Tower, MobileAction). Check `b1`, `a2`, `a1`, `trainer`, `gcse` there before any future swaps.
