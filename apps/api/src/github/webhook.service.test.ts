import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { NewWebhookDelivery } from "@repo/db";
import { InMemoryWebhookRepository } from "./in-memory-webhook.repository";
import { WebhookService } from "./webhook.service";

const SECRET = "webhook-secret-for-tests";
const SHA = "1234567890abcdef1234567890abcdef12345678";

function signedHeaders(body: string) {
  return {
    deliveryId: "delivery-uuid-1",
    event: "pull_request",
    signature256: `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
  };
}

function prBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    action: "opened",
    installation: { id: 42 },
    number: 7,
    pull_request: { draft: false, head: { sha: SHA } },
    repository: {
      id: 101,
      name: "repo",
      full_name: "owner/repo",
      private: true,
      default_branch: "main",
    },
    ...overrides,
  });
}

function installationReposBody(action: "added" | "removed"): string {
  return JSON.stringify({
    action,
    installation: { id: 42 },
    repositories_added:
      action === "added"
        ? [
            {
              id: 101,
              name: "repo",
              full_name: "owner/repo",
              private: true,
              default_branch: "main",
            },
          ]
        : [],
    repositories_removed:
      action === "removed"
        ? [{ id: 101, name: "repo", full_name: "owner/repo", private: true }]
        : [],
  });
}

function pushBody(ref: string, defaultBranch = "main"): string {
  return JSON.stringify({
    ref,
    after: SHA,
    repository: { id: 101, full_name: "owner/repo", default_branch: defaultBranch },
  });
}

async function processWith(
  repo: InMemoryWebhookRepository,
  event: string,
  body: string,
  deliveryId = "delivery-uuid-1",
) {
  const service = new WebhookService(repo, SECRET);
  const headers = { ...signedHeaders(body), event, deliveryId };
  return service.processWebhook(headers, Buffer.from(body));
}

describe("WebhookService", () => {
  it("rejects a missing signature with 401 (UnauthorizedError)", async () => {
    const repo = new InMemoryWebhookRepository();
    const service = new WebhookService(repo, SECRET);
    await expect(
      service.processWebhook({ deliveryId: "d1", event: "pull_request" }, Buffer.from("{}")),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a bad signature with 401 and never touches the repository", async () => {
    const repo = new InMemoryWebhookRepository();
    const service = new WebhookService(repo, SECRET);
    const body = prBody();
    await expect(
      service.processWebhook(
        { deliveryId: "d1", event: "pull_request", signature256: "sha256=" + "a".repeat(64) },
        Buffer.from(body),
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(repo.deliveries).toHaveLength(0);
  });

  it("marks a delivery failed and rethrows when routing throws", async () => {
    const repo = new InMemoryWebhookRepository();
    const service = new WebhookService(repo, SECRET);
    await expect(
      service.processWebhook(signedHeaders("not-json"), Buffer.from("not-json")),
    ).rejects.toBeInstanceOf(Error);
    expect(repo.statusUpdates).toContainEqual(
      expect.objectContaining({ deliveryId: "delivery-uuid-1", status: "failed" }),
    );
  });

  it("ignores events outside the allowlist with a 200-style outcome", async () => {
    const outcome = await processWith(new InMemoryWebhookRepository(), "issue_comment", prBody());
    expect(outcome).toEqual({ status: "ignored", reason: "unlisted_event:issue_comment" });
  });

  it("dedupes by delivery id without reprocessing", async () => {
    const repo = new InMemoryWebhookRepository();
    repo.seedInstallation(42);
    repo.seedReviewableRepo(101);
    await processWith(repo, "pull_request", prBody());
    const outcome = await processWith(repo, "pull_request", prBody());

    expect(outcome).toEqual({ status: "duplicate" });
    expect(repo.outboxEvents).toHaveLength(1);
    expect(repo.deliveries).toHaveLength(1);
  });

  describe("pull_request", () => {
    it("enqueues a review for a known, reviewable repository", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      repo.seedReviewableRepo(101);

      const outcome = await processWith(repo, "pull_request", prBody());

      expect(outcome).toEqual({ status: "processed", enqueued: true });
      expect(repo.outboxEvents).toHaveLength(1);
      const event = repo.outboxEvents[0];
      expect(event?.eventName).toBe("pr.review.requested");
      expect(event?.payload).toMatchObject({
        installationGithubId: 42,
        repositoryGithubId: 101,
        prNumber: 7,
        headSha: SHA,
      });
      // Delivery status is updated to processed.
      expect(repo.statusUpdates).toContainEqual(expect.objectContaining({ status: "processed" }));
    });

    it("skips draft PRs", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      repo.seedReviewableRepo(101);
      const outcome = await processWith(
        repo,
        "pull_request",
        prBody({ pull_request: { draft: true, head: { sha: SHA } } }),
      );
      expect(outcome).toEqual({ status: "ignored", reason: "draft_pr" });
      expect(repo.outboxEvents).toHaveLength(0);
    });

    it("skips unknown installations", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedReviewableRepo(101);
      const outcome = await processWith(repo, "pull_request", prBody());
      expect(outcome).toEqual({ status: "ignored", reason: "unknown_installation" });
    });

    it("skips repositories without auto-review enabled", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const outcome = await processWith(repo, "pull_request", prBody());
      expect(outcome).toEqual({ status: "ignored", reason: "repository_not_reviewable" });
    });

    it("enqueues synchronize reviews without the reviewable check", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const outcome = await processWith(repo, "pull_request", prBody({ action: "synchronize" }));
      expect(outcome).toEqual({ status: "processed", enqueued: true });
      expect(repo.outboxEvents).toHaveLength(1);
    });

    it("ignores closed PRs", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const outcome = await processWith(repo, "pull_request", prBody({ action: "closed" }));
      expect(outcome).toEqual({ status: "ignored", reason: "pr_closed_no_review" });
    });
  });

  describe("installation", () => {
    it("ignores installation.created for an unknown installation (callback owns row creation)", async () => {
      const repo = new InMemoryWebhookRepository();
      const body = JSON.stringify({
        action: "created",
        installation: { id: 42, account: { login: "owner", type: "User" } },
      });
      const outcome = await processWith(repo, "installation", body);
      expect(outcome).toEqual({ status: "ignored", reason: "unknown_installation" });
    });

    it("updates status for a known installation", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const body = JSON.stringify({
        action: "suspend",
        installation: { id: 42, account: { login: "owner", type: "User" } },
      });
      const outcome = await processWith(repo, "installation", body);
      expect(outcome).toEqual({ status: "processed", enqueued: false });
      expect(repo.installationUpdates[0]).toMatchObject({ status: "suspended" });
    });
  });

  describe("installation_repositories", () => {
    it("upserts added repositories and enqueues index requests in one transaction", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const outcome = await processWith(
        repo,
        "installation_repositories",
        installationReposBody("added"),
      );

      expect(outcome).toEqual({ status: "processed", enqueued: true });
      expect(repo.repositoryUpserts[0]?.repositories[0]).toMatchObject({
        githubRepoId: 101,
        fullName: "owner/repo",
        defaultBranch: "main",
      });
      expect(repo.outboxEvents[0]?.eventName).toBe("repository.index.requested");
      // Domain write + outbox insert ran inside a single transaction.
      expect(repo.maxTransactionDepth).toBe(1);
    });

    it("disables removed repositories without deleting rows", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedInstallation(42);
      const outcome = await processWith(
        repo,
        "installation_repositories",
        installationReposBody("removed"),
      );
      expect(outcome).toEqual({ status: "processed", enqueued: false });
      expect(repo.repositoriesRemoved[0]?.githubRepoIds).toEqual([101]);
      expect(repo.outboxEvents).toHaveLength(0);
    });

    it("ignores unknown installations", async () => {
      const repo = new InMemoryWebhookRepository();
      const outcome = await processWith(
        repo,
        "installation_repositories",
        installationReposBody("added"),
      );
      expect(outcome).toEqual({ status: "ignored", reason: "unknown_installation" });
    });
  });

  describe("push", () => {
    it("enqueues an index request for default-branch pushes to a known repository", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedReviewableRepo(101);
      const outcome = await processWith(repo, "push", pushBody("refs/heads/main"));

      expect(outcome).toEqual({ status: "processed", enqueued: true });
      expect(repo.outboxEvents[0]).toMatchObject({
        eventName: "repository.index.requested",
        idempotencyKey: `index:push:101:${SHA}`,
      });
    });

    it("ignores pushes to non-default branches", async () => {
      const repo = new InMemoryWebhookRepository();
      repo.seedReviewableRepo(101);
      const outcome = await processWith(repo, "push", pushBody("refs/heads/feature"));
      expect(outcome).toEqual({ status: "ignored", reason: "not_default_branch" });
    });

    it("ignores pushes for unknown repositories", async () => {
      const repo = new InMemoryWebhookRepository();
      const outcome = await processWith(repo, "push", pushBody("refs/heads/main"));
      expect(outcome).toEqual({ status: "ignored", reason: "unknown_repository" });
    });
  });

  it("stores minimal delivery metadata only (no body)", async () => {
    const repo = new InMemoryWebhookRepository();
    await processWith(repo, "pull_request", prBody());
    const delivery: NewWebhookDelivery | undefined = repo.deliveries[0];
    expect(delivery).toMatchObject({
      deliveryId: "delivery-uuid-1",
      event: "pull_request",
      action: "opened",
    });
    expect(Object.keys(delivery ?? {})).not.toContain("payload");
  });
});
