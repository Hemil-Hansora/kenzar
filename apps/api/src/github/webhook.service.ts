import {
  OUTBOX_EVENTS,
  WEBHOOK_EVENTS,
  installationEventSchema,
  installationRepositoriesEventSchema,
  pullRequestEventSchema,
  pushEventSchema,
  webhookHeadersSchema,
  type RawWebhookHeaders,
  type WebhookOutcome,
  type InstallationEvent,
  type InstallationRepositoriesEvent,
  type PullRequestEvent,
  type PushEvent,
} from "@repo/shared";
import { UnauthorizedError, ValidationError } from "../core/errors";
import { verifyGithubSignature } from "./verify-signature";
import type { OutboxInsert, RepositoryUpsert, WebhookRepository } from "./webhook.repository";

/**
 * Webhook intake business logic (docs/GITHUB_INTEGRATION.md §4). Order is
 * fixed by the spec: raw bytes → HMAC → delivery dedupe → allowlist → one
 * transaction for domain state + outbox → return. No review, indexing, or
 * model work ever happens inside a webhook request.
 */
export class WebhookService {
  constructor(
    private readonly repository: WebhookRepository,
    private readonly webhookSecret: string,
  ) {}

  async processWebhook(headers: RawWebhookHeaders, rawBody: Buffer): Promise<WebhookOutcome> {
    // 1–3. Signature first: missing/malformed/unverifiable → 401, no parsing.
    const signature = headers.signature256;
    if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) {
      throw new UnauthorizedError("Missing or malformed webhook signature");
    }
    if (!verifyGithubSignature(rawBody, signature, this.webhookSecret)) {
      throw new UnauthorizedError("Invalid webhook signature");
    }

    // Headers needed for routing; strict shapes, distinct from the secret check.
    const parsedHeaders = webhookHeadersSchema.safeParse(headers);
    if (!parsedHeaders.success) {
      throw new ValidationError("Missing webhook headers", parsedHeaders.error.issues);
    }
    const { deliveryId, event } = parsedHeaders.data;

    // 5. Dedupe under the unique delivery id BEFORE parsing/acting.
    const action = readAction(rawBody);
    const inserted = await this.repository.insertDelivery({
      deliveryId,
      event,
      action: action ?? null,
      status: "received",
    });
    if (!inserted) {
      // GitHub retries reuse the delivery id: acknowledge without any effect.
      return { status: "duplicate" };
    }

    try {
      const outcome = await this.route(event, rawBody);
      await this.repository.setDeliveryStatus(
        deliveryId,
        outcome.status === "processed" ? "processed" : "ignored",
      );
      return outcome;
    } catch (error) {
      await this.repository.setDeliveryStatus(
        deliveryId,
        "failed",
        error instanceof Error ? error.name : "UnknownError",
      );
      throw error;
    }
  }

  /** Allowlist routing. Anything unlisted is recorded and ignored safely. */
  private async route(event: string, rawBody: Buffer): Promise<WebhookOutcome> {
    if (!WEBHOOK_EVENTS.includes(event as (typeof WEBHOOK_EVENTS)[number])) {
      return { status: "ignored", reason: `unlisted_event:${event}` };
    }

    const body = parseJson(rawBody);
    if (body === null) {
      throw new ValidationError("Malformed JSON body");
    }

    switch (event) {
      case "installation":
        return this.handleInstallation(body);
      case "installation_repositories":
        return this.handleInstallationRepositories(body);
      case "pull_request":
        return this.handlePullRequest(body);
      case "push":
        return this.handlePush(body);
      default:
        // WEBHOOK_EVENTS.includes above filters unknown events; this keeps
        // TypeScript's exhaustiveness checker happy regardless.
        return { status: "ignored", reason: `unlisted_event:${event}` };
    }
  }

  /**
   * installation.created: owner linking happens in the authenticated install
   * callback (next slice), which owns row creation. The webhook only updates
   * metadata/status for installations we already know.
   */
  private async handleInstallation(body: unknown): Promise<WebhookOutcome> {
    const parsed = installationEventSchema.safeParse(body);
    if (!parsed.success) {
      return { status: "ignored", reason: "malformed_payload" };
    }
    const payload: InstallationEvent = parsed.data;

    const known = await this.repository.withTransaction((tx) =>
      tx.findInstallation(payload.installation.id),
    );
    if (!known) {
      return { status: "ignored", reason: "unknown_installation" };
    }

    const status =
      payload.action === "suspend"
        ? "suspended"
        : payload.action === "deleted"
          ? "deleted"
          : "active";
    await this.repository.withTransaction((tx) =>
      tx.updateInstallation({
        githubInstallationId: payload.installation.id,
        status,
        accountLogin: payload.installation.account.login,
        accountType: payload.installation.account.type,
      }),
    );
    return { status: "processed", enqueued: false };
  }

  private async handleInstallationRepositories(body: unknown): Promise<WebhookOutcome> {
    const parsed = installationRepositoriesEventSchema.safeParse(body);
    if (!parsed.success) {
      return { status: "ignored", reason: "malformed_payload" };
    }
    const payload: InstallationRepositoriesEvent = parsed.data;

    return this.repository.withTransaction(async (tx) => {
      const installation = await tx.findInstallation(payload.installation.id);
      if (!installation) {
        return { status: "ignored", reason: "unknown_installation" } as WebhookOutcome;
      }

      if (payload.action === "removed") {
        await tx.markRepositoriesRemoved({
          installationId: installation.id,
          githubRepoIds: payload.repositories_removed.map((r) => r.id),
        });
        // Ordered disconnect (deletion of rows/history) is a dedicated job.
        return { status: "processed", enqueued: false } as WebhookOutcome;
      }

      const repos = payload.repositories_added.map(toUpsert);
      await tx.upsertRepositories({ installationId: installation.id, repositories: repos });
      // One index request per repository: consumers are per-repo workers.
      await Promise.all(
        repos.map((repo) =>
          tx.insertOutboxEvent({
            eventName: OUTBOX_EVENTS.repoIndexRequested,
            payload: {
              repositoryGithubId: repo.githubRepoId,
              repositoryFullName: repo.fullName,
            },
            idempotencyKey: `index:delivery:${payload.installation.id}:${repo.githubRepoId}`,
          }),
        ),
      );
      return { status: "processed", enqueued: repos.length > 0 } as WebhookOutcome;
    });
  }

  private async handlePullRequest(body: unknown): Promise<WebhookOutcome> {
    const parsed = pullRequestEventSchema.safeParse(body);
    if (!parsed.success) {
      return { status: "ignored", reason: "malformed_payload" };
    }
    const payload: PullRequestEvent = parsed.data;

    if (payload.action === "closed") {
      // PR state sync belongs to the review workflow once it tracks PRs.
      return { status: "ignored", reason: "pr_closed_no_review" };
    }
    // Payload-side gating (docs/GITHUB_INTEGRATION.md §3). Settings-side
    // gating (is_enabled/auto_review) is checked here; the heavy review work
    // happens in the worker, not in the webhook request.
    if (payload.pull_request.draft) {
      return { status: "ignored", reason: "draft_pr" };
    }

    return this.repository.withTransaction(async (tx) => {
      const installation = await tx.findInstallation(payload.installation.id);
      if (!installation) {
        return { status: "ignored", reason: "unknown_installation" } as WebhookOutcome;
      }

      const event: OutboxInsert = {
        eventName: OUTBOX_EVENTS.prReviewRequested,
        payload: {
          installationGithubId: payload.installation.id,
          repositoryGithubId: payload.repository.id,
          repositoryFullName: payload.repository.full_name,
          prNumber: payload.number,
          action: payload.action,
          headSha: payload.pull_request.head.sha,
        },
        idempotencyKey: `pr-review:${payload.installation.id}:${payload.number}:${payload.pull_request.head.sha}`,
      };

      if (payload.action === "synchronize") {
        // Debouncing rapid pushes lands with the review orchestrator; the
        // stable idempotency key (fixed by head SHA) keeps duplicates harmless.
        await tx.insertOutboxEvent(event);
        return { status: "processed", enqueued: true } as WebhookOutcome;
      }

      // opened / reopened / ready_for_review.
      const reviewable = await tx.isRepositoryReviewable(payload.repository.id);
      if (!reviewable) {
        return { status: "ignored", reason: "repository_not_reviewable" } as WebhookOutcome;
      }

      await tx.insertOutboxEvent(event);
      return { status: "processed", enqueued: true } as WebhookOutcome;
    });
  }

  private async handlePush(body: unknown): Promise<WebhookOutcome> {
    const parsed = pushEventSchema.safeParse(body);
    if (!parsed.success) {
      return { status: "ignored", reason: "malformed_payload" };
    }
    const payload: PushEvent = parsed.data;

    if (payload.ref !== `refs/heads/${payload.repository.default_branch}`) {
      return { status: "ignored", reason: "not_default_branch" };
    }

    return this.repository.withTransaction(async (tx) => {
      // Push bodies carry no installation object; ownership is resolved from
      // the persisted repository row instead.
      const repo = await tx.findRepository(payload.repository.id);
      if (!repo) {
        return { status: "ignored", reason: "unknown_repository" } as WebhookOutcome;
      }
      await tx.insertOutboxEvent({
        eventName: OUTBOX_EVENTS.repoIndexRequested,
        payload: {
          repositoryId: repo.id,
          repositoryGithubId: payload.repository.id,
          repositoryFullName: repo.fullName,
          headSha: payload.after,
        },
        idempotencyKey: `index:push:${payload.repository.id}:${payload.after}`,
      });
      return { status: "processed", enqueued: true } as WebhookOutcome;
    });
  }
}

/** Reads the `action` field without assuming the rest of the body's shape. */
function readAction(rawBody: Buffer): string | null {
  const body = parseJson(rawBody);
  if (body === null || typeof body !== "object" || body === null) {
    return null;
  }
  const action = (body as { action?: unknown }).action;
  return typeof action === "string" ? action : null;
}

function parseJson(rawBody: Buffer): unknown {
  try {
    return JSON.parse(rawBody.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/** Maps an installation_repositories/pull_request repository identity to our upsert shape. */
function toUpsert(repo: {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
}): RepositoryUpsert {
  const owner = repo.full_name.split("/")[0] ?? repo.name;
  return {
    githubRepoId: repo.id,
    owner,
    name: repo.name,
    fullName: repo.full_name,
    isPrivate: repo.private,
    defaultBranch: repo.default_branch,
  };
}
