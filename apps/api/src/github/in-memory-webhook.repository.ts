import type { NewOutboxEvent, NewWebhookDelivery } from "@repo/db";
import type {
  InstallationStatusUpdate,
  OutboxInsert,
  RepositoryUpsert,
  WebhookRepository,
  WebhookTransaction,
} from "./webhook.repository";

/**
 * In-memory WebhookRepository for unit tests. Records every call so tests can
 * assert on transaction boundaries and exact effects.
 */
export class InMemoryWebhookRepository implements WebhookRepository {
  readonly deliveries: NewWebhookDelivery[] = [];
  readonly outboxEvents: OutboxInsert[] = [];
  readonly statusUpdates: { deliveryId: string; status: string; errorCode?: string }[] = [];
  readonly installationUpdates: InstallationStatusUpdate[] = [];
  readonly repositoryUpserts: { installationId: string; repositories: RepositoryUpsert[] }[] = [];
  readonly repositoriesRemoved: { installationId: string; githubRepoIds: number[] }[] = [];
  transactionDepth = 0;
  maxTransactionDepth = 0;

  readonly installationsById = new Map<number, { id: string; status: string }>();
  readonly reviewableRepoIds = new Set<number>();
  readonly repositoriesByGithubId = new Map<
    number,
    { id: string; installationId: string; fullName: string }
  >();
  private nextId = 1;

  /** Test seed: known installation row. */
  seedInstallation(githubInstallationId: number, status = "active"): void {
    this.installationsById.set(githubInstallationId, {
      id: `inst-${githubInstallationId}`,
      status,
    });
  }

  /** Test seed: repository counts as enabled with auto_review on. */
  seedReviewableRepo(githubRepoId: number, opts?: { fullName?: string }): void {
    this.reviewableRepoIds.add(githubRepoId);
    this.repositoriesByGithubId.set(githubRepoId, {
      id: `repo-${githubRepoId}`,
      installationId: `inst-repo-${githubRepoId}`,
      fullName: opts?.fullName ?? `owner/repo-${githubRepoId}`,
    });
  }

  async insertDelivery(delivery: NewWebhookDelivery): Promise<boolean> {
    if (this.deliveries.some((d) => d.deliveryId === delivery.deliveryId)) {
      return false;
    }
    this.deliveries.push(delivery);
    return true;
  }

  async setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ) {
    this.statusUpdates.push({ deliveryId, status, errorCode });
  }

  async withTransaction<T>(fn: (tx: WebhookTransaction) => Promise<T>): Promise<T> {
    this.transactionDepth += 1;
    this.maxTransactionDepth = Math.max(this.maxTransactionDepth, this.transactionDepth);
    try {
      return await fn(new InMemoryWebhookTransaction(this));
    } finally {
      this.transactionDepth -= 1;
    }
  }
}

export class InMemoryWebhookTransaction implements WebhookTransaction {
  constructor(private readonly store: InMemoryWebhookRepository) {}

  async findInstallation(githubInstallationId: number) {
    return this.store.installationsById.get(githubInstallationId) ?? null;
  }

  async updateInstallation(update: InstallationStatusUpdate): Promise<void> {
    this.store.installationUpdates.push(update);
    const existing = this.store.installationsById.get(update.githubInstallationId);
    if (existing) {
      existing.status = update.status;
    }
  }

  async upsertRepositories(input: { installationId: string; repositories: RepositoryUpsert[] }) {
    this.store.repositoryUpserts.push(input);
  }

  async markRepositoriesRemoved(input: { installationId: string; githubRepoIds: number[] }) {
    this.store.repositoriesRemoved.push(input);
  }

  async findRepository(githubRepoId: number) {
    const seeded = this.store.repositoriesByGithubId.get(githubRepoId);
    return seeded ?? null;
  }

  async isRepositoryReviewable(githubRepoId: number) {
    return this.store.reviewableRepoIds.has(githubRepoId);
  }

  async insertOutboxEvent(event: OutboxInsert): Promise<void> {
    if (this.store.outboxEvents.some((e) => e.idempotencyKey === event.idempotencyKey)) {
      return;
    }
    // Keep the shared NewOutboxEvent shape for the fake's storage.
    this.store.outboxEvents.push(event as NewOutboxEvent);
  }
}
