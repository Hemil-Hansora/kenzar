import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { account, session, user, verification, type Database } from "@repo/db";
import { authEnv } from "@repo/env";

/**
 * Better Auth runtime configuration. Identity tables are the ones generated
 * by the Better Auth CLI into @repo/db (docs/DATABASE.md §2) — never
 * hand-edit them; regenerate with `better-auth generate` instead.
 *
 * Created via factory so the composition root (app.ts) injects the client.
 */
export function createAuth(db: Database) {
  const socialProviders =
    authEnv.GITHUB_CLIENT_ID && authEnv.GITHUB_CLIENT_SECRET
      ? {
          github: {
            clientId: authEnv.GITHUB_CLIENT_ID,
            clientSecret: authEnv.GITHUB_CLIENT_SECRET,
          },
        }
      : {};

  return betterAuth({
    baseURL: authEnv.BETTER_AUTH_URL,
    trustedOrigins: [authEnv.WEB_ORIGIN],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification },
    }),
    socialProviders,
  });
}

export type Auth = ReturnType<typeof createAuth>;
