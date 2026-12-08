# Release Notes Guidelines

## File structure

Both platforms use numbered changelogs for history. iOS also keeps `release_notes.txt` as a copy of the latest entry (required by Fastlane/App Store Connect).

```
store/
  ios/
    en-US/
      release_notes.txt   ← always a copy of the latest changelogs/N.txt
      changelogs/
        1.txt, 2.txt, …, N.txt
    de-DE/
      release_notes.txt
      changelogs/
        1.txt, 2.txt, …, N.txt
  android/
    en-US/changelogs/1.txt … N.txt
    de-DE/changelogs/1.txt … N.txt
```

When writing a new release: create `N+1.txt` in all four changelogs dirs, then copy `ios/.../changelogs/N+1.txt` → `ios/.../release_notes.txt`.

## Content rules

**Platform scope** — only mention fixes/changes relevant to that platform. Android-specific fixes (e.g. database compatibility, back button, edge-to-edge display) go in Android only. iOS-specific fixes go in iOS only. Feature additions are shared across both.

**Language** — write for a non-technical user who doesn't know how the app works internally. Avoid technical terms. Use plain user-facing descriptions:
- SQL / SQLite → "word database"
- OTA update / patch / diff → skip entirely or say "faster updates" only if significant
- Wasm / Worker / plugin names → never mention

**Format** — bullet points (`•`) for all entries, no section headers. Short, one line per item.

**Locales** — always write EN and DE versions together. The DE version must be a faithful translation, not paraphrased differently.

**Tone** — describe what the user gets, not what was implemented. "Verb pages now show preposition badges" not "added preposition badge rendering to VerbConjugation.vue".

## Store listing & keywords (names, subtitles, keywords, descriptions)

- Strategy, cross-localization rules and the current keyword strings live in `store/ASO.md`; voice and must-mention differentiators in `store/TONE.md`. Update `ASO.md` (new "Round N" section) whenever keywords, names or subtitles change.
- Keyword demand without paid tools: `npx tsx scripts/aso-research.ts --country us|gb|de` (terms in `config/aso-terms.json`, reports in `reports/aso-*`). Check a term's score before adding it — most grammar terms (declension, gender, nouns, CEFR levels) are never searched in US/UK.
- Validate limits before committing: iOS name/subtitle 30, keywords 100, promo text 170; Play title 30, short description 80; descriptions 4000.
- Only claim features the app has — verify against the code (e.g. conjugation tables cover Präsens/Präteritum/Konjunktiv/imperative, not "every tense"; verb prepositions come from `data/rules/verb-prepositions.json`).
- Android full descriptions are generated from the iOS ones (uppercase headers → `<b>Sentence case</b>`, plus one extra opening sentence with "German dictionary" for Play's description indexing). Keep them in sync.
