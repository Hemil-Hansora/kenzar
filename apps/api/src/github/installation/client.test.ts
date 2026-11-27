import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createGitHubInstallationClient } from "./client";

let directory: string;
let github: ReturnType<typeof createGitHubInstallationClient>;
const input = { installationId: 42, githubUserId: "123", code: "fixture", verifier: "verifier" };

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "kenzar-github-test-"));
  const privateKeyPath = join(directory, "app.pem");
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await writeFile(privateKeyPath, privateKey, { mode: 0o600 });
  github = createGitHubInstallationClient({
    appId: "12",
    clientId: "app-client-id",
    clientSecret: "app-client-secret",
    privateKeyPath: relative(resolve("../.."), privateKeyPath),
    callbackUrl: "http://localhost:3000/api/v1/github/callback",
  });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function githubRepository(id: number, admin: boolean) {
  return {
    id,
    owner: { login: "test-org" },
    name: `repo-${id}`,
    full_name: `test-org/repo-${id}`,
    private: true,
    default_branch: "trunk",
    permissions: { admin },
  };
}

function stubGitHub(
  options: {
    githubUserId?: number;
    appId?: number;
    clientId?: string;
    installations?: number;
    oauthError?: string;
  } = {},
) {
  const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const endpoint = new URL(url.toString());
    if (endpoint.pathname === "/login/oauth/access_token") {
      expect(init?.method).toBe("POST");
      const submitted = init?.body;
      expect(submitted).toBeInstanceOf(URLSearchParams);
      expect(submitted instanceof URLSearchParams && submitted.get("code_verifier")).toBe(
        input.verifier,
      );
      if (options.oauthError) return Response.json({ error: options.oauthError });
      return Response.json({ access_token: "temporary-user-token" });
    }
    const authorization = new Headers(init?.headers).get("authorization");
    if (endpoint.pathname === "/app") {
      expect(authorization).toMatch(/^bearer ey/i);
      return Response.json({ slug: "kenzar-test", client_id: options.clientId ?? "app-client-id" });
    }
    if (endpoint.pathname === "/user") {
      expect(authorization).toMatch(/temporary-user-token$/);
      return Response.json({ id: options.githubUserId ?? 123 });
    }
    if (endpoint.pathname === "/user/installations") {
      expect(authorization).toMatch(/temporary-user-token$/);
      expect(endpoint.searchParams.get("per_page")).toBe("2");
      const total_count = options.installations ?? 1;
      return Response.json({ total_count, installations: total_count ? [{ id: 42 }] : [] });
    }
    if (endpoint.pathname === "/app/installations/42") {
      expect(authorization).toMatch(/^bearer ey/i);
      return Response.json({
        id: 42,
        app_id: options.appId ?? 12,
        suspended_at: null,
        account: { id: 321, login: "test-org", type: "Organization" },
      });
    }
    if (endpoint.pathname === "/user/installations/42/repositories") {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(authorization).toMatch(/temporary-user-token$/);
      if (endpoint.searchParams.get("page") === "2") {
        const response = Response.json({
          total_count: 3,
          repositories: [githubRepository(3, true)],
        });
        Object.defineProperty(response, "url", { value: endpoint.href });
        return response;
      }
      return Response.json(
        { total_count: 3, repositories: [githubRepository(1, false), githubRepository(2, true)] },
        {
          headers: {
            link: '<https://api.github.com/user/installations/42/repositories?page=2>; rel="next"',
          },
        },
      );
    }
    throw new Error("Unexpected endpoint");
  });
  vi.stubGlobal("fetch", request);
  return request;
}

describe("GitHub installation verification", () => {
  it("discovers the installation URL with a key path relative to the repo root", async () => {
    stubGitHub();
    await expect(github.installUrl("state")).resolves.toBe(
      "https://github.com/apps/kenzar-test/installations/new?state=state",
    );
  });

  it("rejects installation credentials from a different registration", async () => {
    stubGitHub({ clientId: "other-app" });
    await expect(github.installUrl("state")).rejects.toMatchObject({ status: 503 });
  });

  it("verifies the App and GitHub identity and syncs only organization repositories the user administers", async () => {
    const request = stubGitHub();
    const result = await github.verify(input);
    expect(result).toMatchObject({
      githubInstallationId: 42,
      accountType: "Organization",
      repositories: [
        { githubRepoId: 2, defaultBranch: "trunk" },
        { githubRepoId: 3, defaultBranch: "trunk" },
      ],
    });
    expect(request).toHaveBeenCalledTimes(5);
  });

  it("rejects mismatched GitHub identities and installations from a different App", async () => {
    const differentUser = stubGitHub({ githubUserId: 999 });
    await expect(github.verify(input)).rejects.toMatchObject({ status: 403 });
    expect(differentUser).toHaveBeenCalledTimes(2);
    const differentApp = stubGitHub({ appId: 999 });
    await expect(github.verify(input)).rejects.toMatchObject({ status: 403 });
    expect(differentApp).toHaveBeenCalledTimes(3);
  });

  it("uses the signed-in GitHub user's only existing installation", async () => {
    stubGitHub();
    await expect(github.verify({ ...input, installationId: undefined })).resolves.toMatchObject({
      githubInstallationId: 42,
    });
  });

  it.each([
    [0, 404],
    [2, 409],
  ])(
    "rejects an ambiguous existing installation with %i matches",
    async (installations, status) => {
      const request = stubGitHub({ installations });
      await expect(github.verify({ ...input, installationId: undefined })).rejects.toMatchObject({
        status,
      });
      expect(request).toHaveBeenCalledTimes(3);
    },
  );

  it("reports the expected callback when GitHub rejects the redirect URI", async () => {
    stubGitHub({ oauthError: "redirect_uri_mismatch" });
    await expect(github.verify(input)).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining("http://localhost:3000/api/v1/github/callback"),
    });
  });
});

it("requests a token restricted to the target repository", async () => {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (new URL(url).pathname === "/app/installations/42/access_tokens") {
      expect(init.method).toBe("POST");
      expect(headers.get("authorization")).toMatch(/^bearer ey/i);
      expect(JSON.parse(String(init.body))).toMatchObject({ repository_ids: [17] });
      return Response.json({ token: "fixture-installation-token" });
    }
    expect(new URL(url).pathname).toBe("/repos/owner/repo/pulls/1");
    expect(headers.get("authorization")).toMatch(/fixture-installation-token$/);
    return Response.json({ number: 1 });
  });
  vi.stubGlobal("fetch", fetch);

  const client = await github.forRepository(42, 17);
  await client.rest.pulls.get({ owner: "owner", repo: "repo", pull_number: 1 });
  expect(fetch).toHaveBeenCalledTimes(2);
});
