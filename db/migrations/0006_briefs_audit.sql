-- Stage 4: every summary records what made it, what it cost, why it failed, and what a person decided.
ALTER TABLE briefs ADD COLUMN adapter TEXT;                 -- gemini, workers-ai, mock
ALTER TABLE briefs ADD COLUMN is_mock INTEGER NOT NULL DEFAULT 0 CHECK (is_mock IN (0, 1));
ALTER TABLE briefs ADD COLUMN tokens_in INTEGER;
ALTER TABLE briefs ADD COLUMN tokens_out INTEGER;
ALTER TABLE briefs ADD COLUMN cost_micros INTEGER NOT NULL DEFAULT 0;   -- millionths of a US dollar
ALTER TABLE briefs ADD COLUMN latency_ms INTEGER;
ALTER TABLE briefs ADD COLUMN problems_json TEXT;           -- why the reply was rejected, or warnings
ALTER TABLE briefs ADD COLUMN abstain_reason TEXT;
ALTER TABLE briefs ADD COLUMN review_verdict TEXT CHECK (review_verdict IN ('publishable', 'needs_edit', 'reject'));
ALTER TABLE briefs ADD COLUMN reviewed_by TEXT;
ALTER TABLE briefs ADD COLUMN reviewed_at TEXT;
-- The cache: one summary per article text and instruction version, shared by every reader.
CREATE INDEX briefs_cache ON briefs (article_id, content_hash, prompt_version, status);
CREATE INDEX briefs_created ON briefs (created_at);
