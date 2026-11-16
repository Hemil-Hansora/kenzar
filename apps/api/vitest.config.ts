import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Env singletons parse at import time; unit tests never touch a real
    // database or auth flow, so placeholder values satisfy the schemas.
    env: {
      DATABASE_URL: "postgres://localhost:5432/test-placeholder",
      BETTER_AUTH_SECRET: "test-secret-value-at-least-32-characters-long!!",
      GITHUB_WEBHOOK_SECRET: "test-webhook-secret-16ch",
    },
  },
});
