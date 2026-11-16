import { z } from "zod";
import { parseEnv } from "./parse";

/** Database concerns only, so non-DB apps can skip it entirely. */
export const dbEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
});

export type DbEnv = z.output<typeof dbEnvSchema>;

/** Fail fast: parsing happens once at import time, before the server starts. */
export const dbEnv = parseEnv(dbEnvSchema, process.env, "db environment");
