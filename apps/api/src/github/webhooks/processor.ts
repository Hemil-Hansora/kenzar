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
} from "@repo/shared";
import { UnauthorizedError, ValidationError } from "../../core/errors";
import { verifyGithubSignature } from "./verify-signature";
import type { WebhookRepository, WebhookTransaction } from "./repository";

export class WebhookService {
  constructor(
    private readonly repository: WebhookRepository,
    private readonly webhookSecret: string,
  ) {}

  async processWebhook(headers: RawWebhookHeaders, rawBody: Buffer): Promise<WebhookOutcome> {
    if (
      !headers.signature256 ||
      !verifyGithubSignature(rawBody, headers.signature256, this.webhookSecret)
    ) {
      throw new UnauthorizedError("Invalid webhook signature");
    }
    const parsedHeaders = webhookHeadersSchema.safeParse(headers);
    if (!parsedHeaders.success) throw new ValidationError("Missing webhook headers");
    const { deliveryId, event } = parsedHeaders.data;
    const body = parseJson(rawBody);
    const action =
      body && typeof body === "object" && "action" in body && typeof body.action === "string"
        ? body.action.slice(0, 64)
        : null;

    // Delivery dedupe, domain state, and outbox rows must commit together.
    return this.repository.withTransaction(async (tx) => {
      const inserted = await tx.insertDelivery({ deliveryId, event, action, status: "received" });
      if (!inserted) return { status: "duplicate" };
      const outcome = await this.route(tx, event, body, deliveryId);
      await tx.setDeliveryStatus(
        deliveryId,
        outcome.status === "processed" ? "processed" : "ignored",
      );
      return outcome;
    });
  }

  private async route(
    tx: WebhookTransaction,
    event: string,
    body: unknown,
    deliveryId: string,
  ): Promise<WebhookOutcome> {
    if (!WEBHOOK_EVENTS.some((allowed) => allowed === event)) {
      return { status: "ignored", reason: `unlisted_event:${event}` };
    }
    if (body === null) throw new ValidationError("Malformed JSON body");
    switch (event) {
      case "installation":
        return this.handleInstallation(tx, body);
      case "installation_repositories":
        return this.handleInstallationRepositories(tx, body, deliveryId);
      case "pull_request":
        return this.handlePullRequest(tx, body);
      case "push":
        return this.handlePush(tx, body);
      default:
        return { status: "ignored", reason: "unlisted_event" };
    }
  }

  private async handleInstallation(tx: WebhookTransaction, body: unknown): Promise<WebhookOutcome> {
    const parsed = installationEventSchema.safeParse(body);
    if (!parsed.success) return { status: "ignored", reason: "malformed_payload" };
    const { installation, action } = parsed.data;
    const known = await tx.findInstallation(installation.id);
    if (!known) return { status: "ignored", reason: "unknown_installation" };
    if (known.status === "deleted" || action === "created") {
      return { status: "ignored", reason: "installation_already_recorded" };
    }
    const status = action === "suspend" ? "suspended" : action === "deleted" ? "deleted" : "active";
    await tx.updateInstallation({
      githubInstallationId: installation.id,
      status,
      accountLogin: installation.account.login,
      accountType: installation.account.type,
    });
    return { status: "processed", enqueued: false };
  }

  private async handleInstallationRepositories(
    tx: WebhookTransaction,
    body: unknown,
    deliveryId: string,
  ): Promise<WebhookOutcome> {
    const parsed = installationRepositoriesEventSchema.safeParse(body);
    if (!parsed.success) return { status: "ignored", reason: "malformed_payload" };
    const payload = parsed.data;
    const installation = await tx.findInstallation(payload.installation.id);
    if (!installation) return { status: "ignored", reason: "unknown_installation" };
    if (payload.action === "removed") {
      await tx.markRepositoriesRemoved({
        installationId: installation.id,
        githubRepoIds: payload.repositories_removed.map((repo) => repo.id),
      });
      return { status: "processed", enqueued: false };
    }
    if (installation.status !== "active")
      return { status: "ignored", reason: "inactive_installation" };
    if (
      installation.accountType === "Organization" &&
      (!payload.sender ||
        !(await tx.isInstallationOwner(installation.ownerUserId, payload.sender.id)))
    ) {
      return { status: "ignored", reason: "organization_repo_requires_owner_sync" };
    }
    const repos = await tx.upsertRepositories({
      installationId: installation.id,
      repositories: payload.repositories_added.map((repo) => ({
        githubRepoId: repo.id,
        owner: repo.full_name.split("/")[0] ?? repo.name,
        name: repo.name,
        fullName: repo.full_name,
        isPrivate: repo.private,
        defaultBranch: repo.default_branch ?? null,
      })),
    });
    let enqueued = false;
    for (const repo of repos) {
      const inserted = await tx.insertOutboxEvent({
        eventName: OUTBOX_EVENTS.repoIndexRequested,
        payload: { repositoryId: repo.id },
        idempotencyKey: `index:delivery:${deliveryId}:${repo.id}`,
      });
      enqueued ||= inserted;
    }
    return { status: "processed", enqueued };
  }

  private async handlePullRequest(tx: WebhookTransaction, body: unknown): Promise<WebhookOutcome> {
    const parsed = pullRequestEventSchema.safeParse(body);
    if (!parsed.success) return { status: "ignored", reason: "malformed_payload" };
    const payload = parsed.data;
    if (payload.action === "closed") return { status: "ignored", reason: "pr_closed_no_review" };
    if (payload.pull_request.draft) return { status: "ignored", reason: "draft_pr" };
    const installation = await tx.findInstallation(payload.installation.id);
    if (!installation) return { status: "ignored", reason: "unknown_installation" };
    if (installation.status !== "active")
      return { status: "ignored", reason: "inactive_installation" };
    const repo = await tx.findRepository(payload.repository.id);
    if (
      !repo ||
      repo.installationId !== installation.id ||
      !(await tx.isRepositoryReviewable(repo.id))
    ) {
      return { status: "ignored", reason: "repository_not_reviewable" };
    }
    const headSha = payload.pull_request.head.sha;
    const enqueued = await tx.insertOutboxEvent({
      eventName: OUTBOX_EVENTS.prReviewRequested,
      payload: { repositoryId: repo.id, prNumber: payload.number, action: payload.action, headSha },
      idempotencyKey: `pr-review:${repo.id}:${payload.number}:${headSha}`,
    });
    return { status: "processed", enqueued };
  }

  private async handlePush(tx: WebhookTransaction, body: unknown): Promise<WebhookOutcome> {
    const parsed = pushEventSchema.safeParse(body);
    if (!parsed.success) return { status: "ignored", reason: "malformed_payload" };
    const payload = parsed.data;
    if (payload.ref !== `refs/heads/${payload.repository.default_branch}`) {
      return { status: "ignored", reason: "not_default_branch" };
    }
    if (payload.deleted || /^0+$/.test(payload.after))
      return { status: "ignored", reason: "deleted_ref" };
    const repo = await tx.findRepository(payload.repository.id);
    if (!repo) return { status: "ignored", reason: "unknown_repository" };
    const enqueued = await tx.insertOutboxEvent({
      eventName: OUTBOX_EVENTS.repoIndexRequested,
      payload: { repositoryId: repo.id, headSha: payload.after },
      idempotencyKey: `index:push:${repo.id}:${payload.after}`,
    });
    return { status: "processed", enqueued };
  }
}

function parseJson(rawBody: Buffer): unknown {
  try {
    return JSON.parse(rawBody.toString("utf8")) as unknown;
  } catch {
    return null;
  }
}
