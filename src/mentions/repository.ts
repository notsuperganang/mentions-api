/** All SQL for the mentions module lives here. */
import { pool } from "../db/pool.js";
import type { NormalizedMention } from "./normalize.js";
import type { SearchQuery } from "./validation.js";

export interface MentionRow {
  id: number;
  external_id: string;
  source: string;
  title: string | null;
  content: string;
  url: string;
  author: string | null;
  published_at: Date | null;
  engagement: number;
}

const UPSERT_SQL = `
  INSERT INTO mentions (
    external_id, source, source_raw, title, content, content_raw,
    url, url_canonical, author, published_at, engagement
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  ON CONFLICT (url_canonical) DO UPDATE SET
    -- Merge policy (see README): engagement only grows, the earliest
    -- publish date wins, first-seen values win everywhere else and
    -- NULLs are backfilled from the new record.
    engagement   = GREATEST(mentions.engagement, EXCLUDED.engagement),
    published_at = LEAST(mentions.published_at, EXCLUDED.published_at),
    title        = COALESCE(mentions.title, EXCLUDED.title),
    author       = COALESCE(mentions.author, EXCLUDED.author),
    updated_at   = now()
  RETURNING (xmax = 0) AS inserted
`;

/** Upserts one batch in a single transaction. */
export async function upsertMentions(
  mentions: NormalizedMention[],
): Promise<{ inserted: number; updated: number }> {
  const client = await pool.connect();
  let inserted = 0;
  let updated = 0;
  try {
    await client.query("BEGIN");
    for (const m of mentions) {
      const { rows } = await client.query<{ inserted: boolean }>(UPSERT_SQL, [
        m.externalId,
        m.source,
        m.sourceRaw,
        m.title,
        m.content,
        m.contentRaw,
        m.url,
        m.urlCanonical,
        m.author,
        m.publishedAt,
        m.engagement,
      ]);
      if (rows[0]?.inserted) inserted++;
      else updated++;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return { inserted, updated };
}

/** Escapes %, _ and \ so user input matches literally inside ILIKE. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const SEARCH_WHERE = `
  ($1::text IS NULL OR title ILIKE $1 ESCAPE '\\' OR content ILIKE $1 ESCAPE '\\')
  AND ($2::text IS NULL OR lower(source) = lower($2))
  AND ($3::timestamptz IS NULL OR published_at >= $3)
  AND ($4::timestamptz IS NULL OR published_at <= $4)
`;

export async function searchMentions(
  query: SearchQuery,
): Promise<{ rows: MentionRow[]; total: number }> {
  const filters = [
    query.q ? `%${escapeLike(query.q)}%` : null,
    query.source ?? null,
    query.from ?? null,
    query.to ?? null,
  ];
  const [result, countResult] = await Promise.all([
    pool.query<MentionRow>(
      `SELECT id, external_id, source, title, content, url, author,
              published_at, engagement
       FROM mentions
       WHERE ${SEARCH_WHERE}
       ORDER BY published_at DESC NULLS LAST, id DESC
       LIMIT $5 OFFSET $6`,
      [...filters, query.limit, query.offset],
    ),
    pool.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM mentions WHERE ${SEARCH_WHERE}`,
      filters,
    ),
  ]);
  return { rows: result.rows, total: Number(countResult.rows[0]?.total ?? 0) };
}

export async function statsBySource(): Promise<
  { source: string; count: number }[]
> {
  const { rows } = await pool.query<{ source: string; count: string }>(
    `SELECT source, COUNT(*) AS count
     FROM mentions
     GROUP BY source
     ORDER BY count DESC, source ASC`,
  );
  return rows.map((r) => ({ source: r.source, count: Number(r.count) }));
}

export async function statsByDay(): Promise<{
  days: { day: string; count: number }[];
  unknownDates: number;
}> {
  const [days, unknown] = await Promise.all([
    pool.query<{ day: string; count: string }>(
      `SELECT to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COUNT(*) AS count
       FROM mentions
       WHERE published_at IS NOT NULL
       GROUP BY day
       ORDER BY day ASC`,
    ),
    pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM mentions WHERE published_at IS NULL`,
    ),
  ]);
  return {
    days: days.rows.map((r) => ({ day: r.day, count: Number(r.count) })),
    unknownDates: Number(unknown.rows[0]?.count ?? 0),
  };
}
