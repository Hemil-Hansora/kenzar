import { zValidator } from "@hono/zod-validator";
import type { z } from "zod";
import { ValidationError } from "./errors";

/**
 * The single validation entry point. Wraps zValidator so that a failed parse
 * throws a ValidationError (400) with flattened details, which the error
 * handler turns into the standard error envelope. Routes never parse bodies
 * by hand and never build validation responses.
 */
export function validate<TSchema extends z.ZodType>(
  target: "json" | "query" | "param" | "form",
  schema: TSchema,
) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      }));
      throw new ValidationError("Validation failed", details);
    }
  });
}
