import { z } from "zod";
import { parseEnv } from "./parse";

/**
 * Better Auth / login concerns. The secret is mandatory (sessions are signed
 * with it). GitHub OAuth credentials are optional at boot — they are only
 * exercised when a user actually starts a GitHub sign-in.
 */
export const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: z.url().default("http://localhost:3000"),
  WEB_ORIGIN: z.url().default("http://localhost:3001"),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
});

export type AuthEnv = z.output<typeof authEnvSchema>;

/** Fail fast: parsing happens once at import time, before the server starts. */
export const authEnv = parseEnv(authEnvSchema, process.env, "auth environment");
