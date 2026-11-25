import { Hono } from "hono";
import { ok } from "../../core/response";
import type { AppEnv } from "../../core/types";
import type { RawWebhookHeaders } from "@repo/shared";
import type { WebhookService } from "./processor";

/**
 * Controller layer for GitHub webhook intake. The raw body is read as bytes
 * BEFORE any parsing so HMAC verification sees exactly what GitHub signed.
 * Every verified delivery answers 200 with a small outcome body; error
 * responses are owned by the error-handler middleware.
 */
export function createWebhookRoutes(service: WebhookService, requestDispatch: () => void) {
  const routes = new Hono<AppEnv>();

  routes.post("/", async (c) => {
    const rawBody = Buffer.from(await c.req.arrayBuffer());
    const headers: RawWebhookHeaders = {
      deliveryId: c.req.header("x-github-delivery"),
      event: c.req.header("x-github-event"),
      signature256: c.req.header("x-hub-signature-256"),
    };
    const outcome = await service.processWebhook(headers, rawBody);
    if (outcome.status === "processed" && outcome.enqueued) requestDispatch();
    return ok(c, outcome);
  });

  return routes;
}
