-- Stage 5: publishing records and visible corrections.
ALTER TABLE editions ADD COLUMN built_at TEXT;
ALTER TABLE editions ADD COLUMN coverage_json TEXT;      -- counts and the reason for partial or delayed
ALTER TABLE editions ADD COLUMN replaces_id TEXT;        -- a corrected revision points at the one it replaces

-- A published story that changed later gets a new dated revision of the edition, and a visible note.
CREATE TABLE corrections (
  edition_id    TEXT NOT NULL REFERENCES editions(id),
  article_id    TEXT NOT NULL REFERENCES articles(id),
  old_brief_id  TEXT NOT NULL REFERENCES briefs(id),
  new_brief_id  TEXT NOT NULL REFERENCES briefs(id),
  note_ar       TEXT NOT NULL,
  corrected_at  TEXT NOT NULL,
  PRIMARY KEY (edition_id, article_id)
);
