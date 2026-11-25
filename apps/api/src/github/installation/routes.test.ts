import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { installUrlSchema } from "@repo/shared";
import { z } from "zod";
import type { AppEnv } from "../../core/types";
import { handleError } from "../../middleware/error-handler";
import { createInstallationRoutes } from "./routes";

function fixture() {
  const getSession = vi.fn(async (headers: Headers) => {
    const sessionId = headers.get("x-test-session");
    return sessionId ? { session: { id: sessionId }, user: { id: "owner" } } : null;
  });
  const verified = {
    githubInstallationId: 42,
    accountLogin: "owner",
    accountType: "User" as const,
    repositories: [],
  };
  const github = {
    installUrl: async (state: string) =>
      `https://github.com/apps/test/installations/new?state=${state}`,
    authorizationUrl: (state: string) => `https://github.com/login/oauth/authorize?state=${state}`,
    verify: vi.fn(async () => verified),
  };
  const repository = {
    requireGitHubAccount: vi.fn(async () => "123"),
    connect: vi.fn(async () => {}),
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    setEnabled: vi.fn(async () => ({
      id: "4e00db56-5536-44b0-aece-214d975eb466",
      fullName: "owner/test",
      isPrivate: true,
      isEnabled: true,
      defaultBranch: "main",
    })),
  };
  const afterConnect = vi.fn();
  const app = new Hono<AppEnv>();
  app.onError(handleError);
  app.route(
    "/api/v1",
    createInstallationRoutes({
      getSession,
      repository,
      github,
      afterConnect,
      secret: "session-state-test-key",
      apiUrl: "http://localhost:3000",
      webOrigin: "http://localhost:3001",
    }),
  );
  return { app, github, repository, afterConnect, verified };
}

const sessionHeaders = { "x-test-session": "session-one" };

async function start(app: ReturnType<typeof fixture>["app"]) {
  const response = await app.request("/api/v1/github/install-url", { headers: sessionHeaders });
  expect(response.status).toBe(200);
  const { data } = z.object({ data: installUrlSchema }).parse(await response.json());
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { cookie, state: new URL(data.url).searchParams.get("state") };
}

describe("GitHub App routes", () => {
  it("links an installation only after the session-bound setup and authorization steps", async () => {
    const { app, repository, github, verified, afterConnect } = fixture();
    const { cookie, state } = await start(app);
    const setup = await app.request(
      `/api/v1/github/setup?installation_id=42&setup_action=install&state=${state}`,
      {
        headers: { ...sessionHeaders, cookie },
      },
    );
    expect(setup.status).toBe(302);
    const authState = new URL(setup.headers.get("location")!).searchParams.get("state");
    const authCookie = setup.headers.get("set-cookie")?.split(";")[0] ?? "";
    const callback = await app.request(
      `/api/v1/github/callback?code=fixture&state=${authState}&installation_id=999`,
      {
        headers: { ...sessionHeaders, cookie: authCookie },
      },
    );

    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("http://localhost:3001");
    expect(github.verify).toHaveBeenCalledWith(
      expect.objectContaining({
        installationId: 42,
        githubUserId: "123",
        code: "fixture",
      }),
    );
    expect(repository.connect).toHaveBeenCalledWith("owner", verified);
    expect(afterConnect).toHaveBeenCalledOnce();
  });

  it("rejects setup state from another session or an unrecognized nonce", async () => {
    const { app, github, repository } = fixture();
    const { cookie, state } = await start(app);
    const setup = "/api/v1/github/setup?installation_id=42&setup_action=install&state=";
    const differentSession = await app.request(setup + state, {
      headers: { "x-test-session": "session-two", cookie },
    });
    const differentState = await app.request(setup + "A".repeat(43), {
      headers: { ...sessionHeaders, cookie },
    });
    expect(differentSession.status).toBe(403);
    expect(differentState.status).toBe(403);
    expect(github.verify).not.toHaveBeenCalled();
    expect(repository.connect).not.toHaveBeenCalled();
  });

  it("requires sessions for repository reads and the dashboard origin for mutations", async () => {
    const { app, repository } = fixture();
    expect((await app.request("/api/v1/repositories")).status).toBe(401);
    const path = "/api/v1/repositories/4e00db56-5536-44b0-aece-214d975eb466/enable";
    const crossOrigin = await app.request(path, {
      method: "POST",
      headers: { ...sessionHeaders, origin: "https://example.com" },
    });
    expect(crossOrigin.status).toBe(403);
    expect(repository.setEnabled).not.toHaveBeenCalled();
    const dashboard = await app.request(path, {
      method: "POST",
      headers: { ...sessionHeaders, origin: "http://localhost:3001" },
    });
    expect(dashboard.status).toBe(200);
    expect(repository.setEnabled).toHaveBeenCalledWith(
      "owner",
      "4e00db56-5536-44b0-aece-214d975eb466",
      true,
    );
  });
});
