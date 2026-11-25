import type { NewWebhookDelivery } from "@repo/db";
import type { OutboxInsert } from "../../outbox/enqueue";
import type { RepositoryUpsert } from "../repository-sync";
import type { InstallationStatusUpdate, WebhookRepository, WebhookTransaction } from "./repository";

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

  readonly installationsById = new Map<
    number,
    { id: string; status: string; accountType: string; ownerUserId: string }
  >();
  readonly reviewableRepoIds = new Set<string>();
  readonly repositoriesByGithubId = new Map<number, { id: string; installationId: string }>();

  /** Test seed: known installation row. */
  seedInstallation(githubInstallationId: number, status = "active", accountType = "User"): void {
    this.installationsById.set(githubInstallationId, {
      id: `inst-${githubInstallationId}`,
      status,
      accountType,
      ownerUserId: "owner-user",
    });
  }

  /** Test seed: repository counts as enabled with auto_review on. */
  seedReviewableRepo(githubRepoId: number, installationId = 42): void {
    this.reviewableRepoIds.add(`repo-${githubRepoId}`);
    this.repositoriesByGithubId.set(githubRepoId, {
      id: `repo-${githubRepoId}`,
      installationId: `inst-${installationId}`,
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
    const deliveryCount = this.deliveries.length;
    const outboxCount = this.outboxEvents.length;
    const statusCount = this.statusUpdates.length;
    this.transactionDepth += 1;
    this.maxTransactionDepth = Math.max(this.maxTransactionDepth, this.transactionDepth);
    try {
      return await fn(new InMemoryWebhookTransaction(this));
    } catch (error) {
      this.deliveries.length = deliveryCount;
      this.outboxEvents.length = outboxCount;
      this.statusUpdates.length = statusCount;
      throw error;
    } finally {
      this.transactionDepth -= 1;
    }
  }
}

export class InMemoryWebhookTransaction implements WebhookTransaction {
  constructor(private readonly store: InMemoryWebhookRepository) {}

  insertDelivery(delivery: NewWebhookDelivery) {
    return this.store.insertDelivery(delivery);
  }

  setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ) {
    return this.store.setDeliveryStatus(deliveryId, status, errorCode);
  }

  async isInstallationOwner(ownerUserId: string, githubUserId: number) {
    return ownerUserId === "owner-user" && githubUserId === 123;
  }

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
    return input.repositories.map((repo) => ({
      id: `repo-${repo.githubRepoId}`,
      githubRepoId: repo.githubRepoId,
    }));
  }

  async markRepositoriesRemoved(input: { installationId: string; githubRepoIds: number[] }) {
    this.store.repositoriesRemoved.push(input);
  }

  async findRepository(githubRepoId: number) {
    const seeded = this.store.repositoriesByGithubId.get(githubRepoId);
    const installation = [...this.store.installationsById.values()].find(
      (value) => value.id === seeded?.installationId,
    );
    return installation?.status === "active" ? (seeded ?? null) : null;
  }

  async isRepositoryReviewable(repositoryId: string) {
    return this.store.reviewableRepoIds.has(repositoryId);
  }

  async insertOutboxEvent(event: OutboxInsert): Promise<boolean> {
    if (this.store.outboxEvents.some((e) => e.idempotencyKey === event.idempotencyKey)) {
      return false;
    }
    this.store.outboxEvents.push(event);
    return true;
  }
}
