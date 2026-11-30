-- Morning Journal: first schema (D1 / SQLite).
-- One shared edition per day for every reader. Reader choices stay on the device.

PRAGMA foreign_keys = ON;

-- Fixed two-level taxonomy that we curate: sections hold topics.
CREATE TABLE sections (
  id        TEXT PRIMARY KEY,
  title_ar  TEXT NOT NULL,
  position  INTEGER NOT NULL
);

CREATE TABLE topics (
  id          TEXT PRIMARY KEY,
  section_id  TEXT NOT NULL REFERENCES sections(id),
  title_ar    TEXT NOT NULL,
  position    INTEGER NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

-- A source is only fetched from its allowed hosts, and only published when rights allow it.
CREATE TABLE sources (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('rss', 'arxiv', 'pubmed', 'archive')),
  feed_url        TEXT,
  allowed_hosts   TEXT NOT NULL,          -- JSON array of host names
  summary_rights  TEXT NOT NULL DEFAULT 'unknown' CHECK (summary_rights IN ('allowed', 'unknown', 'denied')),
  image_rights    TEXT NOT NULL DEFAULT 'unknown' CHECK (image_rights IN ('allowed', 'unknown', 'denied')),
  attribution     TEXT,
  reviewed_at     TEXT,
  last_success_at TEXT,
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE source_topics (
  source_id  TEXT NOT NULL REFERENCES sources(id),
  topic_id   TEXT NOT NULL REFERENCES topics(id),
  PRIMARY KEY (source_id, topic_id)
);

CREATE TABLE articles (
  id             TEXT PRIMARY KEY,
  source_id      TEXT NOT NULL REFERENCES sources(id),
  canonical_url  TEXT NOT NULL,
  title          TEXT NOT NULL,
  publisher      TEXT NOT NULL,
  place          TEXT,
  region         TEXT CHECK (region IN ('eg', 'me', 'world')),
  published_at   TEXT,                    -- NULL when the source does not say: never guessed
  fetched_at     TEXT NOT NULL,
  topic_id       TEXT REFERENCES topics(id),
  content_hash   TEXT,
  UNIQUE (source_id, canonical_url)
);

-- One summary version per article content + prompt version. Shared by all readers.
CREATE TABLE briefs (
  id              TEXT PRIMARY KEY,
  article_id      TEXT NOT NULL REFERENCES articles(id),
  content_hash    TEXT,
  prompt_version  TEXT NOT NULL,
  model           TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('ok', 'abstain', 'rejected')),
  headline        TEXT,
  summary         TEXT,
  evidence_json   TEXT,
  created_at      TEXT NOT NULL
);

CREATE TABLE editions (
  id            TEXT PRIMARY KEY,
  market        TEXT NOT NULL,
  local_date    TEXT NOT NULL,
  timezone      TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('archive', 'complete', 'partial', 'delayed')),
  revision      INTEGER NOT NULL DEFAULT 1,
  published_at  TEXT,                     -- NULL until the edition is complete and visible
  UNIQUE (market, local_date, revision)
);

CREATE TABLE edition_items (
  edition_id  TEXT NOT NULL REFERENCES editions(id),
  topic_id    TEXT NOT NULL REFERENCES topics(id),
  position    INTEGER NOT NULL,
  brief_id    TEXT NOT NULL REFERENCES briefs(id),
  is_lead     INTEGER NOT NULL DEFAULT 0 CHECK (is_lead IN (0, 1)),
  PRIMARY KEY (edition_id, topic_id, position),
  UNIQUE (edition_id, brief_id)
);

-- Push subscription per device. The device keeps a random key; we store only its hash.
CREATE TABLE subscriptions (
  id               TEXT PRIMARY KEY,
  manage_key_hash  TEXT NOT NULL,
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  timezone         TEXT NOT NULL,
  local_time       TEXT NOT NULL DEFAULT '10:00',
  next_due_utc     TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX subscriptions_due ON subscriptions (next_due_utc);

CREATE TABLE deliveries (
  subscription_id  TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  edition_id       TEXT NOT NULL REFERENCES editions(id),
  status           TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'failed', 'expired')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  last_error       TEXT,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (subscription_id, edition_id)
);

-- Every scheduled run leaves a record: what it fetched, summarized, failed, and how many model calls.
CREATE TABLE runs (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  status       TEXT NOT NULL CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  stats_json   TEXT
);
