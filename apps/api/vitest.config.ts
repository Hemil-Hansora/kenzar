import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // dbEnv is parsed at import time; unit tests never touch a real database,
    // so a placeholder URL satisfies the schema without connecting to Postgres.
    env: {
      DATABASE_URL: "postgres://localhost:5432/test-placeholder",
    },
  },
});
