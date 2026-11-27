import { z } from "zod";
import { parseEnv } from "./parse";

export const reviewEnvSchema = z
  .object({
    OPENAI_API_KEY: z.string().trim().min(1).optional(),
    OPENAI_BASE_URL: z
      .string()
      .trim()
      .pipe(z.url({ protocol: /^https?$/ }))
      .refine((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return !url.username && !url.password && !url.search && !url.hash;
      }, "Use a base URL without credentials, query parameters, or a fragment")
      .optional(),
    REVIEW_API_MODE: z.enum(["chat", "responses"]).optional(),
    REVIEW_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(2_000),
    REVIEW_TIMEOUT_MS: z.coerce.number().int().positive().max(25_000).default(20_000),
    REVIEW_MODEL: z.string().trim().min(1).max(100).optional(),
    REVIEW_TOKEN_BUDGET: z.coerce.number().int().positive().default(400_000),
  })
  .refine((env) => Boolean(env.OPENAI_API_KEY) === Boolean(env.REVIEW_MODEL), {
    message: "Set OPENAI_API_KEY and REVIEW_MODEL together",
  });
export const reviewEnv = parseEnv(reviewEnvSchema, process.env, "review environment");
