import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { ConflictError, ForbiddenError, NotFoundError } from "../../core/errors";
import type { RepositoryUpsert } from "../repository-sync";

const githubId = z.number().int().positive();
const appSchema = z.object({
  client_id: z.string(),
  slug: z.string().regex(/^[a-z0-9-]+$/),
});
const installationSchema = z.object({
  id: githubId,
  app_id: githubId,
  account: z.object({ id: githubId, login: z.string(), type: z.enum(["User", "Organization"]) }),
  suspended_at: z.string().nullable(),
});
const githubRepositorySchema = z.object({
  id: githubId,
  owner: z.object({ login: z.string() }),
  name: z.string(),
  full_name: z.string(),
  private: z.boolean(),
  default_branch: z.string().min(1),
  permissions: z.object({ admin: z.boolean() }).optional(),
});
const repositoryPage = z.object({ repositories: z.array(githubRepositorySchema) });
const accessibleInstallations = z.object({
  total_count: z.number().int().nonnegative(),
  installations: z.array(z.object({ id: githubId })),
});
const oauthResponse = z.object({
  access_token: z.string().min(1).optional(),
  error: z.string().optional(),
});

export type AuthorizedInstallation = {
  githubInstallationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  repositories: RepositoryUpsert[];
};

export type GitHubInstallConfig = {
  appId: string;
  clientId: string;
  clientSecret: string;
  privateKeyPath: string;
  callbackUrl: string;
};

async function authenticateApp(config: GitHubInstallConfig) {
  const root = fileURLToPath(new URL("../../../../../", import.meta.url));
  const privateKey = await readFile(resolve(root, config.privateKeyPath), "utf8").catch(() => {
    throw new HTTPException(503, { message: "Cannot read GITHUB_APP_PRIVATE_KEY_PATH." });
  });
  return new Octokit({ authStrategy: createAppAuth, auth: { appId: config.appId, privateKey } });
}

export function createGitHubInstallationClient(config: GitHubInstallConfig) {
  return {
    async forRepository(installationId: number, repositoryId: number) {
      const app = await authenticateApp(config);
      const { data } = await app.rest.apps.createInstallationAccessToken({
        installation_id: installationId,
        repository_ids: [repositoryId],
        request: { signal: AbortSignal.timeout(10_000) },
      });
      return new Octokit({ auth: z.string().min(1).parse(data.token) });
    },

    async installUrl(state: string) {
      const app = await authenticateApp(config);
      const registration = await app
        .request("GET /app", { request: { signal: AbortSignal.timeout(10_000) } })
        .then(({ data }) => appSchema.parse(data))
        .catch(() => {
          throw new HTTPException(502, {
            message: "GitHub could not verify the App ID and private key.",
          });
        });
      if (registration.client_id !== config.clientId) {
        throw new HTTPException(503, {
          message: "GITHUB_APP_CLIENT_ID does not match the configured GitHub App.",
        });
      }
      const url = new URL(`https://github.com/apps/${registration.slug}/installations/new`);
      url.searchParams.set("state", state);
      return url.toString();
    },

    authorizationUrl(state: string, verifier: string) {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.callbackUrl,
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },

    async verify(input: {
      installationId: number | undefined;
      githubUserId: string;
      code: string;
      verifier: string;
    }): Promise<AuthorizedInstallation> {
      const signal = AbortSignal.timeout(20_000);
      try {
        const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          redirect: "error",
          headers: { accept: "application/json" },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            redirect_uri: config.callbackUrl,
            code: input.code,
            code_verifier: input.verifier,
          }),
          signal,
        });
        const token = oauthResponse.parse(await tokenResponse.json());
        if (token.error === "redirect_uri_mismatch") {
          throw new HTTPException(503, {
            message: `Add ${config.callbackUrl} as a Callback URL in the GitHub App settings.`,
          });
        }
        if (token.error === "incorrect_client_credentials") {
          throw new HTTPException(503, {
            message: "Check GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET for this GitHub App.",
          });
        }
        if (!tokenResponse.ok || token.error || !token.access_token) {
          throw new ForbiddenError(
            "GitHub App authorization did not complete. Start again from the dashboard.",
          );
        }

        const asUser = new Octokit({ auth: token.access_token, request: { signal } });
        const { data: user } = await asUser.request("GET /user", { request: { signal } });
        if (String(githubId.parse(user.id)) !== input.githubUserId) {
          throw new ForbiddenError("Use the same GitHub account that signed in to the dashboard.");
        }

        let installationId = input.installationId;
        if (installationId === undefined) {
          const { data } = await asUser.request("GET /user/installations", { per_page: 2 });
          const { total_count, installations } = accessibleInstallations.parse(data);
          if (total_count > 1) {
            throw new ConflictError(
              "GitHub returned multiple installations. Use Connect GitHub App to select one.",
            );
          }
          installationId = installations[0]?.id;
          if (installationId === undefined) {
            throw new NotFoundError(
              "No GitHub App installation is available. Use Connect GitHub App first.",
            );
          }
        }

        const asApp = await authenticateApp(config);
        const { data } = await asApp.request("GET /app/installations/{installation_id}", {
          installation_id: installationId,
          request: { signal },
        });
        const installation = installationSchema.parse(data);
        if (
          installation.id !== installationId ||
          String(installation.app_id) !== config.appId ||
          installation.suspended_at ||
          (installation.account.type === "User" &&
            String(installation.account.id) !== input.githubUserId)
        ) {
          throw new ForbiddenError("This GitHub App installation is unavailable for your account.");
        }

        // This endpoint returns the intersection of the installation and user access.
        const repositories: RepositoryUpsert[] = [];
        for await (const page of asUser.paginate.iterator(
          asUser.rest.apps.listInstallationReposForAuthenticatedUser,
          { installation_id: installation.id, per_page: 100, request: { signal } },
        )) {
          // Octokit normalizes paginated object responses to the item array.
          const items = Array.isArray(page.data)
            ? z.array(githubRepositorySchema).parse(page.data)
            : repositoryPage.parse(page.data).repositories;
          for (const repo of items) {
            if (installation.account.type === "Organization" && !repo.permissions?.admin) continue;
            repositories.push({
              githubRepoId: repo.id,
              owner: repo.owner.login,
              name: repo.name,
              fullName: repo.full_name,
              defaultBranch: repo.default_branch,
              isPrivate: repo.private,
            });
          }
        }
        if (installation.account.type === "Organization" && repositories.length === 0) {
          throw new ForbiddenError(
            "Administrator access to a selected organization repository is required.",
          );
        }
        return {
          githubInstallationId: installation.id,
          accountLogin: installation.account.login,
          accountType: installation.account.type,
          repositories,
        };
      } catch (error) {
        if (
          error instanceof ForbiddenError ||
          error instanceof ConflictError ||
          error instanceof NotFoundError ||
          error instanceof HTTPException
        )
          throw error;
        if (
          typeof error === "object" &&
          error &&
          "status" in error &&
          [401, 403, 404].includes(Number(error.status))
        ) {
          throw new ForbiddenError("This GitHub App installation is unavailable for your account.");
        }
        // Provider errors can contain authorization headers, OAuth codes, and request bodies.
        throw new HTTPException(502, {
          message: "GitHub installation verification failed. Try again.",
        });
      }
    },
  };
}

export type GitHubInstallationClient = ReturnType<typeof createGitHubInstallationClient>;
