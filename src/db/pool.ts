import pg from "pg";
import { config } from "../config.js";

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Render's managed Postgres requires TLS; local/docker does not offer it.
  ssl: config.databaseUrl.includes("render.com")
    ? { rejectUnauthorized: false }
    : undefined,
});
