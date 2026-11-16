import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { timeout } from "hono/timeout";
import type { Database } from "@repo/db";
import { sql } from "@repo/db";
import { authEnv } from "@repo/env";
import { requestContext } from "./middleware/request-context";
import { handleError } from "./middleware/error-handler";
import { ok } from "./core/response";
import { ERROR_CODES } from "@repo/shared";
import type { AppEnv } from "./core/types";
import { DrizzleUsersRepository } from "./modules/users/users.repository";
import { UsersService } from "./modules/users/users.service";
import { createUsersRoutes } from "./modules/users/users.routes";
import { DrizzleWebhookRepository } from "./github/webhook.repository";
import { WebhookService } from "./github/webhook.service";
import { createWebhookRoutes } from "./github/webhook.routes";
import { inngestHandler } from "./inngest/serve";
import { createAuth } from "@repo/auth/server";
import { githubEnv } from "@repo/env";

/** Bounded request timeout; failures surface as a 503 HTTPException. */
const REQUEST_TIMEOUT_MS = 30_000;

/** Dependencies injected at composition time. app.ts is the only wiring site. */
export type AppDeps = {
  db: Database;
};

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use(requestContext());
  app.use(secureHeaders());
  // The dashboard (:3001) calls this API (:3000) cross-origin with session
  // cookies — a specific origin + credentials is required; "*" breaks cookies.
  app.use("*", cors({ origin: authEnv.WEB_ORIGIN, credentials: true }));
  app.use("*", timeout(REQUEST_TIMEOUT_MS)); // Liveness: process is up, no external checks.
  app.get("/health", (c) => ok(c, { status: "healthy" }));

  // Readiness: DB is reachable.
  app.get("/ready", async (c) => {
    try {
      await deps.db.execute(sql`select 1`);
      return ok(c, { status: "ready" });
    } catch {
      throw new HTTPException(503, { message: "Service unavailable: database not ready" });
    }
  });

  // Module wiring. Adding a module = new folder in modules/ + one line here.
  const usersService = new UsersService(new DrizzleUsersRepository(deps.db));
  const apiV1 = new Hono<AppEnv>();
  apiV1.route("/users", createUsersRoutes(usersService));
  app.route("/api/v1", apiV1);

  // GitHub webhook intake: raw-body HMAC, delivery dedupe, allowlist routing.
  // Needs the raw body, so it stays outside the JSON-parsing /api/v1 group.
  const webhookService = new WebhookService(
    new DrizzleWebhookRepository(deps.db),
    githubEnv.GITHUB_WEBHOOK_SECRET,
  );
  app.route("/api/webhooks/github", createWebhookRoutes(webhookService));

  // Inngest durable-function endpoint (GET + POST), outside /api/v1.
  app.use("/api/inngest", inngestHandler);

  // Better Auth identity endpoints (session, OAuth, callback).
  const auth = createAuth(deps.db);
  app.on(["POST", "GET"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  app.notFound((c) =>
    c.json(
      {
        success: false,
        error: { code: ERROR_CODES.NOT_FOUND, message: "Route not found" },
        requestId: c.get("requestId"),
      },
      404,
    ),
  );

  app.onError(handleError);

  return app;
}

/** Hono RPC type for frontend clients via hc<AppType>. */
export type AppType = ReturnType<typeof createApp>;
