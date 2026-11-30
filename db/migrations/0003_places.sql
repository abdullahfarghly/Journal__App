-- Our own list of places with real coordinates. A model never adds a place or moves one.
CREATE TABLE places (
  id            TEXT PRIMARY KEY,
  name_ar       TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('city', 'region', 'country')),
  lat           REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon           REAL NOT NULL CHECK (lon BETWEEN -180 AND 180),
  aliases_json  TEXT NOT NULL DEFAULT '[]'   -- other names that count as a mention, e.g. وستمنستر for لندن
);

-- Which article happens where. `mention` is the exact words in the article that name the place;
-- the server drops the link if those words are not in the published headline or summary.
CREATE TABLE article_places (
  article_id  TEXT NOT NULL REFERENCES articles(id),
  place_id    TEXT NOT NULL REFERENCES places(id),
  mention     TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, place_id)
);
CREATE INDEX article_places_place ON article_places(place_id);
