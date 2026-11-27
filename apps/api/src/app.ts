import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { timeout } from "hono/timeout";
import { bodyLimit } from "hono/body-limit";
import type { Database } from "@repo/db";
import { sql } from "@repo/db";
import { authEnv } from "@repo/env";
import { requestContext } from "./middleware/request-context";
import { handleError } from "./middleware/error-handler";
import { ok } from "./core/response";
import { ERROR_CODES } from "@repo/shared";
import type { AppEnv } from "./core/types";
import { DrizzleWebhookRepository } from "./github/webhooks/repository";
import { WebhookService } from "./github/webhooks/processor";
import { createWebhookRoutes } from "./github/webhooks/routes";
import { createInngestHandler } from "./inngest/serve";
import { inngest } from "./inngest/client";
import { OutboxDispatcher } from "./outbox/dispatcher";
import { createGitHubInstallationClient } from "./github/installation/client";
import { createInstallationRoutes } from "./github/installation/routes";
import { InstallationRepository } from "./github/installation/repository";
import { logger } from "./core/logger";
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
  app.use("*", (c, next) =>
    timeout(c.req.path === "/api/inngest" ? 60_000 : REQUEST_TIMEOUT_MS)(c, next),
  );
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

  const auth = createAuth(deps.db);
  const dispatcher = new OutboxDispatcher(deps.db, (event) => inngest.send(event));
  let dispatchInProgress = false;
  const requestDispatch = () => {
    if (dispatchInProgress) return;
    dispatchInProgress = true;
    void dispatcher
      .dispatchBatch()
      .catch(() => logger.error("Immediate outbox dispatch failed; scheduled dispatch will retry"))
      .finally(() => {
        dispatchInProgress = false;
      });
  };

  const {
    GITHUB_APP_ID,
    GITHUB_APP_CLIENT_ID,
    GITHUB_APP_CLIENT_SECRET,
    GITHUB_APP_PRIVATE_KEY_PATH,
  } = githubEnv;
  const github =
    GITHUB_APP_ID && GITHUB_APP_CLIENT_ID && GITHUB_APP_CLIENT_SECRET && GITHUB_APP_PRIVATE_KEY_PATH
      ? createGitHubInstallationClient({
          appId: GITHUB_APP_ID,
          clientId: GITHUB_APP_CLIENT_ID,
          clientSecret: GITHUB_APP_CLIENT_SECRET,
          privateKeyPath: GITHUB_APP_PRIVATE_KEY_PATH,
          callbackUrl: new URL("/api/v1/github/callback", authEnv.BETTER_AUTH_URL).toString(),
        })
      : undefined;
  app.route(
    "/api/v1",
    createInstallationRoutes({
      getSession: (headers) => auth.api.getSession({ headers }),
      repository: new InstallationRepository(deps.db),
      github,
      secret: authEnv.BETTER_AUTH_SECRET,
      apiUrl: authEnv.BETTER_AUTH_URL,
      webOrigin: authEnv.WEB_ORIGIN,
      afterConnect: requestDispatch,
    }),
  );

  // GitHub's payload cap is 25 MB. Bound the body before reading it as bytes.
  app.use("/api/webhooks/github", bodyLimit({ maxSize: 25 * 1024 * 1024 }));
  const webhookService = new WebhookService(
    new DrizzleWebhookRepository(deps.db),
    githubEnv.GITHUB_WEBHOOK_SECRET,
  );
  app.route("/api/webhooks/github", createWebhookRoutes(webhookService, requestDispatch));
  app.use("/api/inngest", createInngestHandler(dispatcher, deps.db, github));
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
