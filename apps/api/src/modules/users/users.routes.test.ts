import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { ErrorEnvelope, PaginatedEnvelope, SuccessEnvelope } from "@repo/shared";
import { requestContext } from "../../middleware/request-context";
import { handleError } from "../../middleware/error-handler";
import type { AppEnv } from "../../core/types";
import { UsersService } from "./users.service";
import { InMemoryUsersRepository } from "./in-memory-users.repository";
import { createUsersRoutes } from "./users.routes";

/** Route-level tests use a fake service dependency so no DB is required. */
function createTestApp() {
  const service = new UsersService(new InMemoryUsersRepository());
  const app = new Hono<AppEnv>();
  app.use(requestContext());
  app.onError(handleError);
  app.route("/api/v1/users", createUsersRoutes(service));
  return { app, service };
}

const post = (app: Hono<AppEnv>, body: unknown, url = "/api/v1/users") =>
  app.request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("users routes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a user and returns the success envelope with echoed requestId", async () => {
    const { app } = createTestApp();

    const res = await post(app, { email: "alice@example.com", name: "Alice" });

    expect(res.status).toBe(201);
    expect(res.headers.get("x-request-id")).toBeTruthy();

    const body = (await res.json()) as SuccessEnvelope<{ id: string; email: string; name: string }>;
    expect(body.success).toBe(true);
    expect(body.data.email).toBe("alice@example.com");
    expect(body.requestId).toBe(res.headers.get("x-request-id"));
  });

  it("returns the standard error envelope for an invalid body", async () => {
    const { app } = createTestApp();

    const res = await post(app, { email: "not-an-email", name: "" });

    expect(res.status).toBe(400);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details).toEqual([
      { path: "email", message: expect.any(String) },
      { path: "name", message: expect.any(String) },
    ]);
    expect(body.requestId).toBeTruthy();
  });

  it("returns 409 CONFLICT envelope when the repository reports a duplicate email", async () => {
    const { app } = createTestApp();
    await post(app, { email: "alice@example.com", name: "Alice" });

    const res = await post(app, { email: "alice@example.com", name: "Alice Again" });

    expect(res.status).toBe(409);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("CONFLICT");
    expect(body.error.message).toBe("Email already in use");
  });

  it("returns a paginated envelope for list requests", async () => {
    const { app, service } = createTestApp();
    await service.createUser({ email: "a@example.com", name: "A" });
    await service.createUser({ email: "b@example.com", name: "B" });

    const res = await app.request("/api/v1/users?page=1&limit=1");

    expect(res.status).toBe(200);
    const body = (await res.json()) as PaginatedEnvelope<{ email: string }>;
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.meta).toEqual({ page: 1, limit: 1, total: 2 });
  });

  it("returns a 500 envelope without internals when the service throws an unknown error", async () => {
    const { app, service } = createTestApp();
    vi.spyOn(service, "createUser").mockRejectedValue(new Error("boom: secret internals"));

    const res = await post(app, { email: "x@example.com", name: "X" });

    expect(res.status).toBe(500);
    const body = (await res.json()) as ErrorEnvelope;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(body.error.message).toBe("Internal Server Error");
    expect(JSON.stringify(body)).not.toContain("secret internals");
  });
});
