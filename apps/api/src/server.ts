import { serve } from "@hono/node-server";
import { createDb } from "@repo/db";
import { dbEnv, serverEnv } from "@repo/env";
import { logger } from "./core/logger";
import { createApp } from "./app";

const db = createDb(dbEnv.DATABASE_URL);
const app = createApp({ db: db.db });

const server = serve({ fetch: app.fetch, port: serverEnv.PORT }, (info) => {
  logger.info({ port: info.port, env: serverEnv.NODE_ENV }, "api listening");
});

/** Graceful shutdown: stop accepting requests, drain, then close the DB pool. */
async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");

  const stopped = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  if ("closeIdleConnections" in server) {
    server.closeIdleConnections();
  }

  const timedOut = await Promise.race([
    stopped.then(() => false),
    new Promise<true>((resolve) => setTimeout(() => resolve(true), 10_000)),
  ]);

  if (timedOut) {
    logger.warn("graceful shutdown timed out, forcing exit");
  }

  await db.close();
  logger.info("shutdown complete");
  process.exit(timedOut ? 1 : 0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
