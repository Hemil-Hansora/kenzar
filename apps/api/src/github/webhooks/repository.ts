import type { Database, DatabaseTransaction, NewWebhookDelivery } from "@repo/db";
import { account, and, eq, inArray, isNull } from "@repo/db";
import { githubInstallations, repositories, repositorySettings, webhookDeliveries } from "@repo/db";
import { enqueueOutboxEvent, type OutboxInsert } from "../../outbox/enqueue";
import {
  markRepositoriesRemoved,
  upsertRepositories,
  type RepositoryUpsert,
} from "../repository-sync";

/**
 * Data access for webhook intake (docs/DATABASE.md §7). Domain state changes
 * and outbox inserts must happen in one transaction (docs/GITHUB_INTEGRATION.md
 * §4), so the transaction surface is explicit: `withTransaction` hands the
 * service a tx-scoped view that cannot escape the transaction boundary.
 */

export type InstallationStatusUpdate = {
  githubInstallationId: number;
  status: "active" | "suspended" | "deleted";
  accountLogin?: string;
  accountType?: string;
};

export interface WebhookRepository {
  /** Runs the callback inside a single database transaction. */
  withTransaction<T>(fn: (tx: WebhookTransaction) => Promise<T>): Promise<T>;
}

/**
 * Tx-scoped operations. Every method resolves internal ids from GitHub ids
 * against persisted ownership rows; an unknown GitHub id is a no-op at this
 * layer (the service records the outcome).
 */
export interface WebhookTransaction {
  /** Inserts a delivery row; resolves false when the delivery id already exists. */
  insertDelivery(delivery: NewWebhookDelivery): Promise<boolean>;

  /** Updates the delivery lifecycle status after routing decides the outcome. */
  setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ): Promise<void>;

  findInstallation(
    githubInstallationId: number,
  ): Promise<{ id: string; status: string; accountType: string; ownerUserId: string } | null>;

  isInstallationOwner(ownerUserId: string, githubUserId: number): Promise<boolean>;

  updateInstallation(update: InstallationStatusUpdate): Promise<void>;

  /** Upserts repository metadata and creates settings defaults where missing. */
  upsertRepositories(input: {
    installationId: string;
    repositories: RepositoryUpsert[];
  }): Promise<{ id: string; githubRepoId: number }[]>;

  /** Disables repositories deselected from an installation (ordered disconnect is a later job). */
  markRepositoriesRemoved(input: {
    installationId: string;
    githubRepoIds: number[];
  }): Promise<void>;

  /** Resolves a persisted repository by its GitHub id. */
  findRepository(githubRepoId: number): Promise<{ id: string; installationId: string } | null>;

  /** Whether the repository exists with is_enabled and auto_review on. */
  isRepositoryReviewable(repositoryId: string): Promise<boolean>;

  /** Appends an outbox row (idempotency key guards against duplicates). */
  insertOutboxEvent(event: OutboxInsert): Promise<boolean>;
}

export class DrizzleWebhookRepository implements WebhookRepository {
  constructor(private readonly db: Database) {}

  async withTransaction<T>(fn: (tx: WebhookTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(new DrizzleWebhookTransaction(tx)));
  }
}

class DrizzleWebhookTransaction implements WebhookTransaction {
  constructor(private readonly tx: DatabaseTransaction) {}

  async insertDelivery(delivery: NewWebhookDelivery): Promise<boolean> {
    const rows = await this.tx
      .insert(webhookDeliveries)
      .values(delivery)
      .onConflictDoUpdate({
        target: webhookDeliveries.deliveryId,
        set: { status: "received", errorCode: null, processedAt: null },
        setWhere: and(
          inArray(webhookDeliveries.status, ["received", "failed"]),
          eq(webhookDeliveries.event, delivery.event),
        ),
      })
      .returning({ deliveryId: webhookDeliveries.deliveryId });
    return rows.length > 0;
  }

  async setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ): Promise<void> {
    await this.tx
      .update(webhookDeliveries)
      .set({ status, errorCode: errorCode ?? null, processedAt: new Date() })
      .where(eq(webhookDeliveries.deliveryId, deliveryId));
  }

  async findInstallation(githubInstallationId: number) {
    const rows = await this.tx
      .select({
        id: githubInstallations.id,
        status: githubInstallations.status,
        accountType: githubInstallations.accountType,
        ownerUserId: githubInstallations.ownerUserId,
      })
      .from(githubInstallations)
      .where(eq(githubInstallations.githubInstallationId, githubInstallationId))
      .limit(1)
      .for("update");
    return rows[0] ?? null;
  }

  async isInstallationOwner(ownerUserId: string, githubUserId: number) {
    const [owner] = await this.tx
      .select({ id: account.id })
      .from(account)
      .where(
        and(
          eq(account.userId, ownerUserId),
          eq(account.providerId, "github"),
          eq(account.accountId, String(githubUserId)),
        ),
      )
      .limit(1);
    return !!owner;
  }

  async updateInstallation(update: InstallationStatusUpdate): Promise<void> {
    await this.tx
      .update(githubInstallations)
      .set({
        status: update.status,
        accountLogin: update.accountLogin,
        accountType: update.accountType,
        updatedAt: new Date(),
        disconnectedAt: update.status === "deleted" ? new Date() : undefined,
      })
      .where(eq(githubInstallations.githubInstallationId, update.githubInstallationId));
  }

  upsertRepositories(input: Parameters<typeof upsertRepositories>[1]) {
    return upsertRepositories(this.tx, input);
  }

  markRepositoriesRemoved(input: Parameters<typeof markRepositoriesRemoved>[1]) {
    return markRepositoriesRemoved(this.tx, input);
  }

  async findRepository(githubRepoId: number) {
    const rows = await this.tx
      .select({
        id: repositories.id,
        installationId: repositories.installationId,
      })
      .from(repositories)
      .innerJoin(githubInstallations, eq(repositories.installationId, githubInstallations.id))
      .where(
        and(
          eq(repositories.githubRepoId, githubRepoId),
          eq(githubInstallations.status, "active"),
          isNull(repositories.disconnectedAt),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async isRepositoryReviewable(repositoryId: string): Promise<boolean> {
    const rows = await this.tx
      .select({ repositoryId: repositories.id })
      .from(repositories)
      .innerJoin(repositorySettings, eq(repositorySettings.repositoryId, repositories.id))
      .where(
        and(
          eq(repositories.id, repositoryId),
          eq(repositories.isEnabled, true),
          eq(repositorySettings.autoReview, true),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  insertOutboxEvent(event: OutboxInsert) {
    return enqueueOutboxEvent(this.tx, event);
  }
}
