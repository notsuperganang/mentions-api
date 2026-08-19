import { defineConfig } from "vitest/config";

// Integration tests run against a dedicated database so they can truncate
// freely. Override with TEST_DATABASE_URL if yours lives elsewhere.
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://mentions:mentions@localhost:5432/mentions_test";

export default defineConfig({
  test: {
    env: { DATABASE_URL: TEST_DATABASE_URL },
    globalSetup: "tests/global-setup.ts",
  },
});
