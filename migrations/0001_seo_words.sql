CREATE TABLE IF NOT EXISTS seo_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seo_words (
  file TEXT PRIMARY KEY,
  lemma TEXT NOT NULL,
  pos TEXT NOT NULL,
  gender TEXT,
  article TEXT,
  frequency INTEGER,
  gloss_en TEXT,
  has_false_friend INTEGER NOT NULL DEFAULT 0,
  has_confusable INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  examples TEXT NOT NULL DEFAULT '{}',
  hash TEXT NOT NULL
);

-- Covering index for incremental sync (`SELECT file, hash FROM seo_words`)
CREATE INDEX IF NOT EXISTS idx_seo_words_file_hash ON seo_words(file, hash);

-- Covering index for dynamic sitemaps (`SELECT file, frequency FROM seo_words WHERE pos = ?`)
CREATE INDEX IF NOT EXISTS idx_seo_words_pos_sitemap ON seo_words(pos, frequency, file);

-- Expression index for paginated `/words/<pos>/` sorted by frequency (NULLs last), then lemma
CREATE INDEX IF NOT EXISTS idx_seo_words_pos_browse ON seo_words(pos, COALESCE(frequency, 999999), lemma);

-- Top frequent words on `/words/` directory index
CREATE INDEX IF NOT EXISTS idx_seo_words_freq ON seo_words(frequency) WHERE frequency IS NOT NULL;

-- Partial indexes for False Friends and Confusable Pairs hubs
CREATE INDEX IF NOT EXISTS idx_seo_words_ff ON seo_words(lemma) WHERE has_false_friend = 1;
CREATE INDEX IF NOT EXISTS idx_seo_words_cp ON seo_words(lemma) WHERE has_confusable = 1;
