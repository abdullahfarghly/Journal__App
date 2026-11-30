-- Stage 3: a source registry with separate rights, and articles that remember where each date came from.
-- `sources` is rebuilt because SQLite cannot change a CHECK constraint in place.
PRAGMA defer_foreign_keys = true;

CREATE TABLE sources_v2 (
  id                          TEXT PRIMARY KEY,
  name                        TEXT NOT NULL,
  publisher_ar                TEXT NOT NULL,                 -- the name the reader sees under a story
  adapter                     TEXT NOT NULL CHECK (adapter IN ('archive', 'rss', 'govuk')),
  feed_url                    TEXT,
  allowed_hosts               TEXT NOT NULL,                 -- JSON array: feed, article and redirect hosts
  -- Four separate permissions. Each one is decided by a person after reading the source's terms.
  active_for_fetch            INTEGER NOT NULL DEFAULT 0 CHECK (active_for_fetch IN (0, 1)),
  allowed_to_process          INTEGER NOT NULL DEFAULT 0 CHECK (allowed_to_process IN (0, 1)),
  allowed_to_publish_summary  INTEGER NOT NULL DEFAULT 0 CHECK (allowed_to_publish_summary IN (0, 1)),
  image_rights                TEXT NOT NULL DEFAULT 'unknown' CHECK (image_rights IN ('allowed', 'unknown', 'denied')),
  raw_text_days               INTEGER NOT NULL DEFAULT 0 CHECK (raw_text_days BETWEEN 0 AND 7),
  default_topic_id            TEXT REFERENCES topics(id),
  region                      TEXT CHECK (region IN ('eg', 'me', 'world')),
  attribution                 TEXT,
  license_url                 TEXT,
  policy_url                  TEXT,
  reviewed_at                 TEXT,
  review_note                 TEXT,
  -- Runtime state, written by the fetcher.
  failure_count               INTEGER NOT NULL DEFAULT 0,
  next_attempt_at             TEXT,
  last_success_at             TEXT,
  last_error                  TEXT,
  CHECK (allowed_to_publish_summary = 0 OR allowed_to_process = 1),
  CHECK (active_for_fetch = 0 OR reviewed_at IS NOT NULL),
  CHECK (raw_text_days = 0 OR allowed_to_process = 1)
);

INSERT INTO sources_v2 (id, name, publisher_ar, adapter, feed_url, allowed_hosts, image_rights, attribution, reviewed_at, last_success_at)
SELECT id, name, name, CASE kind WHEN 'archive' THEN 'archive' ELSE 'rss' END, feed_url, allowed_hosts, image_rights, attribution, reviewed_at, last_success_at
FROM sources;

DROP TABLE sources;
ALTER TABLE sources_v2 RENAME TO sources;

ALTER TABLE articles ADD COLUMN published_at_source TEXT;      -- which field the date came from, e.g. rss:pubDate
ALTER TABLE articles ADD COLUMN published_precision TEXT CHECK (published_precision IN ('datetime', 'date'));
ALTER TABLE articles ADD COLUMN source_updated_at TEXT;        -- the source's own "updated" time, if it gives one
ALTER TABLE articles ADD COLUMN description TEXT;              -- short plain-text standfirst from the feed
ALTER TABLE articles ADD COLUMN raw_text TEXT;                 -- only when the source allows processing, and only until raw_expires_at
ALTER TABLE articles ADD COLUMN raw_expires_at TEXT;
ALTER TABLE articles ADD COLUMN language TEXT;
ALTER TABLE articles ADD COLUMN first_seen_at TEXT;
ALTER TABLE articles ADD COLUMN last_seen_at TEXT;
ALTER TABLE articles ADD COLUMN content_changed_at TEXT;
CREATE INDEX articles_raw_expiry ON articles (raw_expires_at) WHERE raw_expires_at IS NOT NULL;

-- One row per source per run: what came in, what was new, what was refused, and why it failed.
CREATE TABLE source_fetches (
  run_id       TEXT NOT NULL REFERENCES runs(id),
  source_id    TEXT NOT NULL REFERENCES sources(id),
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  status       TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'skipped')),
  http_status  INTEGER,
  seen         INTEGER NOT NULL DEFAULT 0,
  created      INTEGER NOT NULL DEFAULT 0,
  updated      INTEGER NOT NULL DEFAULT 0,
  unchanged    INTEGER NOT NULL DEFAULT 0,
  rejected     INTEGER NOT NULL DEFAULT 0,
  error        TEXT,
  PRIMARY KEY (run_id, source_id)
);
