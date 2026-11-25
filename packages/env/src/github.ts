import { z } from "zod";
import { parseEnv } from "./parse";

/**
 * GitHub App concerns. The webhook secret is mandatory: every webhook request
 * is HMAC-verified against it, so without it the endpoint cannot be secure.
 * App id / private key path stay optional until the install-callback slice
 * makes App authentication (Octokit App auth) part of the boot contract.
 */
export const githubEnvSchema = z.object({
  GITHUB_WEBHOOK_SECRET: z.string().min(16, "must be at least 16 characters"),
  GITHUB_APP_ID: z.string().regex(/^\d+$/).optional(),
  GITHUB_APP_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_APP_PRIVATE_KEY_PATH: z.string().min(1).optional(),
});

export type GithubEnv = z.output<typeof githubEnvSchema>;

/** Fail fast: parsing happens once at import time, before the server starts. */
export const githubEnv = parseEnv(githubEnvSchema, process.env, "github environment");
