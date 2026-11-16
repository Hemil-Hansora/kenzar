import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Tooling entry point (generate/migrate CLI) — the only place in @repo/db that
// reads process.env, because drizzle-kit needs a URL to run. Library code
// (createDb) never touches the environment; callers pass the URL in.
// dotenv loads the monorepo root .env regardless of this package's cwd.
config({ path: path.resolve(__dirname, "../../.env") });
const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error("DATABASE_URL is required to run drizzle-kit. Set it in .env or the shell.");
}

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
});
