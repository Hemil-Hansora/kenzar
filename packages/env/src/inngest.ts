import { z } from "zod";
import { parseEnv } from "./parse";

/**
 * Inngest concerns. All optional: dev mode needs no keys; production sets
 * INNGEST_SIGNING_KEY. The SDK also reads these from process.env directly —
 * parsing here only fails fast on malformed values at boot.
 */
export const inngestEnvSchema = z.object({
  INNGEST_DEV: z.stringbool().default(false),
  INNGEST_SIGNING_KEY: z.string().optional(),
  INNGEST_EVENT_KEY: z.string().optional(),
});

export type InngestEnv = z.output<typeof inngestEnvSchema>;

/** Fail fast: parsing happens once at import time, before the server starts. */
export const inngestEnv = parseEnv(inngestEnvSchema, process.env, "inngest environment");
