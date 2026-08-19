import pg from "pg";
import { config } from "../config.js";

// int8 (BIGSERIAL ids, COUNT) arrives as a string by default; our values
// stay far below Number.MAX_SAFE_INTEGER.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Render's managed Postgres requires TLS; local/docker does not offer it.
  ssl: config.databaseUrl.includes("render.com")
    ? { rejectUnauthorized: false }
    : undefined,
});
