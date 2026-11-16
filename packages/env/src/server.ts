import { z } from "zod";
import { parseEnv } from "./parse";

/** HTTP server concerns: runtime, port, logging. Every server app needs this. */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type ServerEnv = z.output<typeof serverEnvSchema>;

/** Fail fast: parsing happens once at import time, before the server starts. */
export const serverEnv = parseEnv(serverEnvSchema, process.env, "server environment");
