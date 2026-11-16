import type { Logger } from "pino";
import type { Hono } from "hono";

/**
 * Typed app environment. Every handler/middleware gets a requestId and a
 * child logger carrying that requestId, set by the requestContext middleware.
 */
export type AppEnv = {
  Variables: {
    requestId: string;
    logger: Logger;
  };
};

export type AppHono = Hono<AppEnv>;
