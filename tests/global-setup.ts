/** Creates the test database if it does not exist yet. */
import pg from "pg";

export default async function setup(): Promise<void> {
  const testUrl = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://mentions:mentions@localhost:5432/mentions_test",
  );
  const dbName = testUrl.pathname.slice(1);

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = "/postgres";
  const client = new pg.Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    );
    if (!rowCount) {
      await client.query(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}
