-- One optional image per article, shown only with its credits and when rights allow it.
CREATE TABLE article_images (
  article_id    TEXT PRIMARY KEY REFERENCES articles(id),
  src           TEXT NOT NULL,
  alt           TEXT NOT NULL,
  caption       TEXT,
  width         INTEGER NOT NULL,
  height        INTEGER NOT NULL,
  credits_json  TEXT NOT NULL,          -- JSON array of {text, href}
  rights        TEXT NOT NULL DEFAULT 'unknown' CHECK (rights IN ('allowed', 'unknown', 'denied'))
);
