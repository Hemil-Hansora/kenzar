import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ERROR_CODES } from "@repo/shared";
import { logger as rootLogger } from "../core/logger";
import { AppError } from "../core/errors";
import type { AppEnv } from "../core/types";

const STATUS_TO_CODE: Record<number, (typeof ERROR_CODES)[keyof typeof ERROR_CODES]> = {
  400: ERROR_CODES.VALIDATION_ERROR,
  401: ERROR_CODES.UNAUTHORIZED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
  409: ERROR_CODES.CONFLICT,
};

function codeForStatus(status: number): (typeof ERROR_CODES)[keyof typeof ERROR_CODES] {
  return STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL_SERVER_ERROR;
}

/**
 * The single place errors become HTTP responses. Routes and services never
 * build error responses themselves.
 *
 * - AppError: status/code/message are ours by construction. Warn-level log.
 * - HTTPException (thrown by hono middleware such as timeout): status is
 *   preserved, message is generic. Warn-level log.
 * - Unknown: generic 500 envelope, full error logged with stack. Never leaks
 *   internals to the client.
 */
export function handleError(err: Error, c: Context<AppEnv>) {
  const requestId = c.get("requestId");
  const log = c.get("logger") ?? rootLogger.child({ requestId: requestId ?? "unknown" });

  if (err instanceof AppError) {
    log.warn({ err, code: err.code }, err.message);
    return c.json(
      {
        success: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
        requestId,
      },
      err.status as 400 | 401 | 403 | 404 | 409,
    );
  }

  if (err instanceof HTTPException) {
    const status = err.status;
    log.warn({ err, status }, err.message || "HTTP exception");
    return c.json(
      {
        success: false,
        error: {
          code: codeForStatus(status),
          message: err.message || "Request failed",
        },
        requestId,
      },
      status as 400 | 401 | 403 | 404 | 409 | 500,
    );
  }

  log.error({ err }, "unhandled error");
  return c.json(
    {
      success: false,
      error: {
        code: ERROR_CODES.INTERNAL_SERVER_ERROR,
        message: "Internal Server Error",
      },
      requestId,
    },
    500,
  );
}
