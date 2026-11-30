-- Stage 6: one push subscription per browser, and one delivery per subscription per day.
-- The endpoint is a secret address of the reader's browser: it is never logged and never leaves this table.
-- Replaces the placeholder tables from 0001, which nothing has written to yet.
DROP TABLE IF EXISTS deliveries;
DROP TABLE IF EXISTS subscriptions;
CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,                       -- random, held by the browser
  manage_hash TEXT NOT NULL,                 -- SHA-256 of the browser's random manage key (the key itself is never stored)
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'eg',
  timezone TEXT NOT NULL,                    -- IANA, e.g. Africa/Cairo
  local_time TEXT NOT NULL,                  -- HH:MM in that zone
  next_due_utc TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT,
  end_reason TEXT
);
CREATE INDEX subscriptions_due ON subscriptions (active, next_due_utc);

CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions (id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,                  -- the reader's day: one notification a day, corrections never notify again
  edition_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'accepted', 'gone', 'failed', 'expired')),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  next_attempt_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,                  -- after this a "today" notification is no longer useful
  last_http INTEGER,
  seen_token TEXT NOT NULL UNIQUE,           -- random, lets the device report "shown" / "opened" without any identity
  created_at TEXT NOT NULL,
  accepted_at TEXT,                          -- the push service took it: not proof that the phone showed it
  shown_at TEXT,                             -- the phone reported showing it
  opened_at TEXT,
  UNIQUE (subscription_id, local_date)
);
CREATE INDEX deliveries_work ON deliveries (status, next_attempt_at);
