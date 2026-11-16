import type { MiddlewareHandler } from "hono";
import { logger as rootLogger } from "../core/logger";
import type { AppEnv } from "../core/types";

const MAX_REQUEST_ID_LENGTH = 64;

/**
 * First middleware in the chain. Honors an incoming x-request-id (bounded in
 * length to prevent log abuse), stores it on the context, echoes it back as a
 * response header, and attaches a child logger so every log line in the
 * request carries the requestId. Also emits one structured access log per
 * request with duration.
 */
export const requestContext = (): MiddlewareHandler<AppEnv> => async (c, next) => {
  const incoming = c.req.header("x-request-id");
  const requestId =
    incoming && incoming.length > 0
      ? incoming.slice(0, MAX_REQUEST_ID_LENGTH)
      : crypto.randomUUID();

  c.set("requestId", requestId);
  c.set("logger", rootLogger.child({ requestId }));
  c.header("x-request-id", requestId);

  const start = performance.now();
  await next();

  c.get("logger").info(
    {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - start),
    },
    "request completed",
  );
};
