# Mentions API

A small slice of a media-monitoring backend: an idempotent bulk-ingest
endpoint, a search endpoint, and a stats endpoint over messy real-world
"mention" data, backed by PostgreSQL.

**Stack:** Node.js + TypeScript (strict), Express 5, raw SQL via `pg`
(no ORM), PostgreSQL 17, Vitest + Supertest.

**Live deployment:** <https://mentions-api.onrender.com> — already
seeded; try [the dashboard](https://mentions-api.onrender.com),
[`/mentions?q=ringgit`](https://mentions-api.onrender.com/mentions?q=ringgit)
or [`/mentions/stats?group_by=day`](https://mentions-api.onrender.com/mentions/stats?group_by=day).
It runs on Render's free tier, which sleeps after inactivity — the
first request after a gap can take 30–60 seconds.

- [How to run it](#how-to-run-it)
- [API](#api)
- [Schema and why it's modelled this way](#schema-and-why-its-modelled-this-way)
- [Duplicate-detection rule](#duplicate-detection-rule)
- [Assumptions](#assumptions)
- [Trade-offs knowingly accepted](#trade-offs-knowingly-accepted)
- [Time spent](#time-spent)
- [With another week, I would…](#with-another-week-i-would)

## How to run it

Prerequisites: Node 20+, Docker (for Postgres), `curl`.

```bash
git clone <repo-url> mentions-api && cd mentions-api
docker compose up -d --wait   # Postgres 17 on localhost:5432
npm install
npm run migrate               # applies migrations/*.sql
npm run dev                   # serves on http://localhost:3000
```

Then, in a second terminal:

```bash
npm run seed                  # POSTs seed_mentions.json to the bulk endpoint
npm run seed                  # run it again to see idempotency: inserted: 0
```

Open <http://localhost:3000> for a small read-only dashboard over the
API (optional extra — a list plus the two stat breakdowns).

If port 5432 is already taken by a local Postgres:
`POSTGRES_PORT=5433 docker compose up -d --wait`, then copy
`.env.example` to `.env` and change the port in `DATABASE_URL`.

### Tests

```bash
npm test
```

Tests use a separate `mentions_test` database (created automatically on
first run) so they never touch your dev data. Unit tests cover the
normalisation functions; integration tests exercise ingest idempotency,
duplicate merging, search filters and stats against real Postgres.

## API

### `POST /internal/mentions/bulk`

Accepts a JSON array of raw mention records, normalises and upserts
them. **Idempotent:** posting the same payload twice creates no new
rows. Invalid records are rejected individually without failing the
batch.

```bash
./scripts/seed.sh
# {"received":15,"inserted":13,"updated":0,"deduplicatedInBatch":2,"rejected":[]}
```

### `GET /mentions`

| Param    | Meaning                                                        |
|----------|----------------------------------------------------------------|
| `q`      | case-insensitive substring match across title and content      |
| `source` | canonical source name, case-insensitive (e.g. `The Star`)      |
| `from`   | inclusive lower bound on `published_at` (ISO date or datetime) |
| `to`     | inclusive upper bound; a date-only value covers that whole day |
| `limit`  | page size, default 20, max 100                                 |
| `offset` | rows to skip, default 0                                        |

**Sort order (documented and stable):** `published_at DESC NULLS LAST,
id DESC`. Newest first; rows without a date sort last; `id` breaks ties
deterministically so pagination never skips or repeats rows.

Response: `{ data: [...], meta: { total, limit, offset } }`.

### `GET /mentions/stats?group_by=source|day`

Counts for a dashboard chart. `group_by=day` buckets by UTC calendar
day and reports rows with no usable date separately as `unknownDates`
instead of silently dropping or mis-bucketing them. Any other
`group_by` value is a 400.

## Schema and why it's modelled this way

One table, `mentions` (see `migrations/001_init.sql`), created by a
committed SQL migration applied by a ~50-line runner
(`src/db/migrate.ts`) that records applied files in
`schema_migrations`.

Decisions worth calling out:

- **Raw and normalised columns side by side** (`source_raw`/`source`,
  `content_raw`/`content`). Normalisation is lossy and opinionated; if
  a rule changes (say, a better HTML stripper), rows can be
  re-processed from the raw values without re-ingesting from sources.
- **`url_canonical TEXT UNIQUE`** is the duplicate-detection key and
  the anchor of ingest idempotency (see below).
- **`published_at TIMESTAMPTZ NULL`** — a mention with an unparseable
  date is stored, not dropped; "we don't know when" is real state the
  analyst should see (surfaced as `unknownDates` in stats).
- **`engagement INTEGER NOT NULL DEFAULT 0`** — engagement is a count;
  "unknown" and "zero" are treated the same for charting purposes.
- **Indexes** mirror the read paths: `(published_at DESC NULLS LAST,
  id DESC)` matches the documented sort exactly, and `(source)`
  supports the filter and group-by.

## Duplicate-detection rule

**Two records are the same mention iff their canonical URLs are equal.**

Canonical URL = the URL with: scheme forced to `https`, host lowercased
and `www.` stripped, fragment dropped, tracking params (`utm_*`,
`fbclid`, `gclid`, `ref`) removed, remaining query params sorted,
trailing slash trimmed.

Why the URL and not `(source, external_id)`:

- The seed data itself shows `external_id` failing: `str-99120` and
  `nst-40021` are the same Star article (identical URL) arriving twice
  under different ids and inconsistent source labels. An id-based rule
  would store the same article twice.
- Retries — the case the brief says matters — always carry the same
  URL, so URL identity subsumes the retry case (`str-99120` appears
  twice verbatim).
- Conversely, near-identical *content* is **not** treated as duplicate:
  `mkn-1201` and `mkn-1202` (same story, different URLs) stay separate
  rows, as do the two syndicated "Tourism arrivals up 12%" pieces from
  The Star and NST. For a media-monitoring product these are distinct
  mentions — an analyst counting coverage wants both. Fuzzy content
  dedup is listed under "another week".

**Merge policy** when a duplicate arrives (SQL `ON CONFLICT`, mirrored
in-process for duplicates within one batch):

- `engagement` → `GREATEST(old, new)` — engagement counts only grow;
  the retry with 415 beats the original 412.
- `published_at` → earliest non-null — first publication time is the
  fact; later crawls see the same article, not a newer one.
- `title`, `author` → first non-null wins (later records only backfill
  NULLs).
- Everything else (`external_id`, `source`, content) → first-seen wins.

Records whose URL cannot be parsed at all are rejected (reported in
`rejected`), because without a URL there is no duplicate identity — in
production these would go to a dead-letter queue instead.

## Assumptions

- **Datetimes without a timezone** (`2026-08-10 08:20:00`) are **UTC**.
  The safer alternative (source-local time, MYT) can't be verified from
  the data; UTC keeps the pipeline consistent, and the raw value is
  preserved if the call turns out wrong.
- **`DD/MM/YYYY` dates are day-first** (`11/08/2026` = 11 Aug), per
  Malaysian convention and consistent with the surrounding records'
  dates. Parsed as midnight UTC.
- **Epoch timestamps are seconds**, not milliseconds (1786435200 lands
  in Aug 2026, consistent with its neighbours).
- **Unparseable engagement** becomes 0, unparseable dates become NULL:
  a bad optional field shouldn't reject a whole record.
- **Source names** are canonicalised through a small alias map
  (`thestar` → `The Star`, `TWITTER` → `Twitter`, …); unknown sources
  pass through trimmed rather than being rejected.
- **Stats days are UTC** calendar days. The dashboard's consumers
  are analysts in MYT; switching bucket timezone is a one-line change
  and would be a product decision.

## Trade-offs knowingly accepted

- **`ILIKE` substring search instead of full-text search.** Right for
  15–100k rows and exact-substring expectations (hashtags, "OPR",
  "MRT3"). At real scale I'd add a `tsvector` column or a `pg_trgm` GIN
  index; the raw/clean column split means that's an additive migration.
- **Offset pagination instead of keyset.** Simpler to consume and fine
  at this scale; deep pages on millions of rows would need a keyset
  cursor over `(published_at, id)` — the stable sort was chosen so that
  cursor is already well-defined.
- **Per-row upsert loop inside one transaction** rather than a single
  multi-row `INSERT ... SELECT unnest(...)`. Clearer merge logic and
  per-row insert/update counts; batch sizes here are small. The whole
  batch is still atomic.
- **No ORM, no query builder.** Six queries total; the schema and every
  query are visible in two files (`migrations/001_init.sql`,
  `src/mentions/repository.ts`).
- **`http` and `https` URLs canonicalise identically.** Merges the
  rare legitimate http/https pair; in return, re-crawls that upgrade
  protocol don't duplicate. Accepted deliberately.
- **SQLite was rejected** in favour of Postgres: `TIMESTAMPTZ`,
  `ON CONFLICT ... GREATEST/LEAST/COALESCE` merge expressions and
  timezone-aware day bucketing are load-bearing here, and the brief
  prefers it.

## Time spent

About 8 hours across 3 sessions: an initial session reading the brief
and the seed data and designing the schema and duplicate rule, a main
build session (migration, normalisation, endpoints, tests, dashboard),
and a final session for deployment and README polish.

## With another week, I would…

1. **Full-text search** — generated `tsvector` column + GIN index,
   `websearch_to_tsquery`, keeping `ILIKE` as fallback for exact
   fragments like `#banjir`.
2. **Near-duplicate detection** for the `mkn-1201`/`mkn-1202` case:
   `pg_trgm` similarity over title+content as a *flag* (`possible_
   duplicate_of` column), not an automatic merge — collapsing distinct
   URLs is a product decision an analyst should confirm.
3. **Keyset pagination** (`published_at`,`id` cursor) once offsets get
   deep.
4. **Dead-letter storage** for rejected records instead of only
   reporting them in the response.
5. **Operational hardening** of the internal endpoint: payload size
   limits per record, request ids, basic rate limiting, structured
   ingest metrics.
6. **Re-normalisation command** that replays `*_raw` columns through
   the current normalisers — the reason the raw columns exist.
