import type { z } from "zod";

/**
 * Thrown when required environment variables are missing or invalid.
 * Intended to crash the process at boot (fail fast), never at request time.
 */
export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

/**
 * Parses `source` against a Zod schema and returns the typed result.
 * Throws a single EnvError listing every problem, so boot failures are readable.
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
  context: string,
): z.output<T> {
  const result = schema.safeParse(source);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new EnvError(`Invalid ${context}:\n${problems}`);
  }

  return result.data;
}
