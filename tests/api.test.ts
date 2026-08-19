/**
 * Integration tests against a real Postgres (see vitest.config.ts for the
 * test database). Focused on the riskiest logic: ingest idempotency,
 * duplicate merging, search filters and stats.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";

const SEED_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../seed_mentions.json",
);

const app = createApp({ logger: false });
let seed: unknown[];

beforeAll(async () => {
  seed = JSON.parse(await readFile(SEED_PATH, "utf8"));
  await migrate();
  await pool.query("TRUNCATE mentions");
});

afterAll(async () => {
  await pool.end();
});

async function rowCount(): Promise<number> {
  const { rows } = await pool.query("SELECT COUNT(*) AS n FROM mentions");
  return Number(rows[0].n);
}

describe("POST /internal/mentions/bulk", () => {
  it("ingests the seed file, collapsing same-URL duplicates", async () => {
    const res = await request(app)
      .post("/internal/mentions/bulk")
      .send(seed)
      .expect(200);

    // 15 records -> 13 rows: str-99120 appears twice and nst-40021
    // points at the same article URL, so all three collapse into one.
    expect(res.body).toMatchObject({
      received: 15,
      inserted: 13,
      updated: 0,
      deduplicatedInBatch: 2,
      rejected: [],
    });
    expect(await rowCount()).toBe(13);
  });

  it("is idempotent: re-posting the same file creates no new rows", async () => {
    const res = await request(app)
      .post("/internal/mentions/bulk")
      .send(seed)
      .expect(200);

    expect(res.body.inserted).toBe(0);
    expect(res.body.updated).toBe(13);
    expect(await rowCount()).toBe(13);
  });

  it("merges duplicates by keeping the highest engagement", async () => {
    const { rows } = await pool.query(
      `SELECT engagement, source FROM mentions
       WHERE url_canonical LIKE '%ringgit-strengthens%'`,
    );
    expect(rows).toHaveLength(1);
    // max(412, 415, "1,204") across the three duplicate records
    expect(rows[0].engagement).toBe(1204);
    // first-seen source wins
    expect(rows[0].source).toBe("The Star");
  });

  it("rejects invalid records without failing the batch", async () => {
    const res = await request(app)
      .post("/internal/mentions/bulk")
      .send([{ external_id: "x-1", source: "X" }])
      .expect(200);
    expect(res.body.rejected).toHaveLength(1);
    expect(res.body.inserted).toBe(0);
  });

  it("rejects non-array bodies", async () => {
    await request(app)
      .post("/internal/mentions/bulk")
      .send({ not: "an array" })
      .expect(400);
  });
});

describe("GET /mentions", () => {
  it("searches title and content case-insensitively", async () => {
    const res = await request(app).get("/mentions?q=ringgit").expect(200);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0].title).toMatch(/ringgit/i);
  });

  it("filters by canonical source, case-insensitively", async () => {
    const res = await request(app).get("/mentions?source=the%20star").expect(200);
    expect(res.body.meta.total).toBe(3);
    for (const row of res.body.data) expect(row.source).toBe("The Star");
  });

  it("filters by published date range", async () => {
    const res = await request(app)
      .get("/mentions?from=2026-08-13&to=2026-08-14")
      .expect(200);
    for (const row of res.body.data) {
      expect(row.published_at >= "2026-08-13").toBe(true);
      expect(row.published_at < "2026-08-15").toBe(true);
    }
    expect(res.body.meta.total).toBe(3);
  });

  it("paginates with a stable, documented sort order", async () => {
    const page1 = await request(app).get("/mentions?limit=5").expect(200);
    const page2 = await request(app).get("/mentions?limit=5&offset=5").expect(200);
    expect(page1.body.data).toHaveLength(5);
    expect(page1.body.meta).toEqual({ total: 13, limit: 5, offset: 0 });

    const ids = [...page1.body.data, ...page2.body.data].map(
      (r: { id: number }) => r.id,
    );
    expect(new Set(ids).size).toBe(10);

    // published_at DESC NULLS LAST across pages
    const dates = [...page1.body.data, ...page2.body.data]
      .map((r: { published_at: string | null }) => r.published_at)
      .filter((d): d is string => d !== null);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("rejects invalid pagination params", async () => {
    await request(app).get("/mentions?limit=0").expect(400);
    await request(app).get("/mentions?limit=101").expect(400);
  });
});

describe("GET /mentions/stats", () => {
  it("groups by source", async () => {
    const res = await request(app)
      .get("/mentions/stats?group_by=source")
      .expect(200);
    const total = res.body.data.reduce(
      (sum: number, r: { count: number }) => sum + r.count,
      0,
    );
    expect(total).toBe(13);
    const star = res.body.data.find(
      (r: { source: string }) => r.source === "The Star",
    );
    expect(star.count).toBe(3);
  });

  it("groups by day and reports rows without dates separately", async () => {
    const res = await request(app)
      .get("/mentions/stats?group_by=day")
      .expect(200);
    const total = res.body.data.reduce(
      (sum: number, r: { count: number }) => sum + r.count,
      0,
    );
    // mkn-1201 has published_at: null
    expect(res.body.unknownDates).toBe(1);
    expect(total).toBe(12);
    for (const row of res.body.data) {
      expect(row.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("rejects unknown group_by values", async () => {
    await request(app).get("/mentions/stats?group_by=author").expect(400);
    await request(app).get("/mentions/stats").expect(400);
  });
});
