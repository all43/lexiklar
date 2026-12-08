-- Case-insensitive prefix index for instant edge search (`/api/search?q=...`)
CREATE INDEX IF NOT EXISTS idx_seo_words_lemma_nocase
  ON seo_words(lemma COLLATE NOCASE, COALESCE(frequency, 999999));
