-- Mentions: one row per unique piece of content (article / social post).
--
-- Duplicate identity is the canonical URL (url_canonical, UNIQUE below):
-- retries and re-crawls of the same story always point at the same URL,
-- while (source, external_id) does not survive scrapers that relabel the
-- same article under a different id. See README for the full reasoning.
--
-- Raw values (source_raw, content_raw) are kept alongside normalised ones
-- so records can be re-processed later without re-ingesting.

CREATE TABLE mentions (
  id            BIGSERIAL PRIMARY KEY,
  external_id   TEXT        NOT NULL,
  source        TEXT        NOT NULL,           -- canonical name, e.g. 'The Star'
  source_raw    TEXT        NOT NULL,           -- as received
  title         TEXT,                           -- '' normalised to NULL
  content       TEXT        NOT NULL,           -- plain text, HTML stripped
  content_raw   TEXT        NOT NULL,           -- as received
  url           TEXT        NOT NULL,
  url_canonical TEXT        NOT NULL UNIQUE,    -- duplicate-detection key
  author        TEXT,
  published_at  TIMESTAMPTZ,                    -- NULL when absent/unparseable
  engagement    INTEGER     NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Matches the documented sort order of GET /mentions.
CREATE INDEX idx_mentions_published_at ON mentions (published_at DESC NULLS LAST, id DESC);
CREATE INDEX idx_mentions_source ON mentions (source);
