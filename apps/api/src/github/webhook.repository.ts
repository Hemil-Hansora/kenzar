import type { Database, NewOutboxEvent, NewWebhookDelivery } from "@repo/db";
import { and, eq, inArray, sql } from "@repo/db";
import {
  githubInstallations,
  outboxEvents,
  repositories,
  repositorySettings,
  webhookDeliveries,
} from "@repo/db";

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

export type RepositoryUpsert = {
  githubRepoId: number;
  owner: string;
  name: string;
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string;
};

export type OutboxInsert = Pick<NewOutboxEvent, "eventName" | "payload" | "idempotencyKey">;

export interface WebhookRepository {
  /** Inserts a delivery row; resolves false when the delivery id already exists. */
  insertDelivery(delivery: NewWebhookDelivery): Promise<boolean>;

  /** Updates the delivery lifecycle status after routing decides the outcome. */
  setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ): Promise<void>;

  /** Runs the callback inside a single database transaction. */
  withTransaction<T>(fn: (tx: WebhookTransaction) => Promise<T>): Promise<T>;
}

/**
 * Tx-scoped operations. Every method resolves internal ids from GitHub ids
 * against persisted ownership rows; an unknown GitHub id is a no-op at this
 * layer (the service records the outcome).
 */
export interface WebhookTransaction {
  findInstallation(githubInstallationId: number): Promise<{ id: string; status: string } | null>;

  updateInstallation(update: InstallationStatusUpdate): Promise<void>;

  /** Upserts repository metadata and creates settings defaults where missing. */
  upsertRepositories(input: {
    installationId: string;
    repositories: RepositoryUpsert[];
  }): Promise<void>;

  /** Disables repositories deselected from an installation (ordered disconnect is a later job). */
  markRepositoriesRemoved(input: {
    installationId: string;
    githubRepoIds: number[];
  }): Promise<void>;

  /** Resolves a persisted repository by its GitHub id. */
  findRepository(
    githubRepoId: number,
  ): Promise<{ id: string; installationId: string; fullName: string } | null>;

  /** Whether the repository exists with is_enabled and auto_review on. */
  isRepositoryReviewable(githubRepoId: number): Promise<boolean>;

  /** Appends an outbox row (idempotency key guards against duplicates). */
  insertOutboxEvent(event: OutboxInsert): Promise<void>;
}

export class DrizzleWebhookRepository implements WebhookRepository {
  constructor(private readonly db: Database) {}

  async insertDelivery(delivery: NewWebhookDelivery): Promise<boolean> {
    const rows = await this.db
      .insert(webhookDeliveries)
      .values(delivery)
      .onConflictDoNothing({ target: webhookDeliveries.deliveryId })
      .returning({ deliveryId: webhookDeliveries.deliveryId });
    return rows.length > 0;
  }

  async setDeliveryStatus(
    deliveryId: string,
    status: "processed" | "ignored" | "failed",
    errorCode?: string,
  ): Promise<void> {
    await this.db
      .update(webhookDeliveries)
      .set({ status, errorCode: errorCode ?? null, processedAt: new Date() })
      .where(eq(webhookDeliveries.deliveryId, deliveryId));
  }

  async withTransaction<T>(fn: (tx: WebhookTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => fn(new DrizzleWebhookTransaction(tx)));
  }
}

/** Transaction type handed to drizzle transaction callbacks. */
type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export class DrizzleWebhookTransaction implements WebhookTransaction {
  constructor(private readonly tx: DbTransaction) {}

  async findInstallation(githubInstallationId: number) {
    const rows = await this.tx
      .select({ id: githubInstallations.id, status: githubInstallations.status })
      .from(githubInstallations)
      .where(eq(githubInstallations.githubInstallationId, githubInstallationId))
      .limit(1);
    return rows[0] ?? null;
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

  async upsertRepositories(input: {
    installationId: string;
    repositories: RepositoryUpsert[];
  }): Promise<void> {
    if (input.repositories.length === 0) {
      return;
    }

    // RETURNING covers both freshly inserted and conflict-updated rows, which
    // is exactly the set that needs settings defaults.
    const stored = await this.tx
      .insert(repositories)
      .values(
        input.repositories.map((repo) => ({
          installationId: input.installationId,
          githubRepoId: repo.githubRepoId,
          owner: repo.owner,
          name: repo.name,
          fullName: repo.fullName,
          defaultBranch: repo.defaultBranch,
          isPrivate: repo.isPrivate,
          // Review stays opt-in per repository; the user toggles it in the UI.
          isEnabled: false,
        })),
      )
      .onConflictDoUpdate({
        target: repositories.githubRepoId,
        set: {
          // Refresh metadata only: never clobber the user's enable toggle,
          // default branch choice, or index state on webhook re-delivery.
          owner: sql`excluded.owner`,
          name: sql`excluded.name`,
          fullName: sql`excluded.full_name`,
          isPrivate: sql`excluded.is_private`,
          installationId: sql`excluded.installation_id`,
        },
      })
      .returning({ id: repositories.id, githubRepoId: repositories.githubRepoId });

    await this.tx
      .insert(repositorySettings)
      .values(stored.map((row) => ({ repositoryId: row.id })))
      .onConflictDoNothing({ target: repositorySettings.repositoryId });
  }

  async markRepositoriesRemoved(input: {
    installationId: string;
    githubRepoIds: number[];
  }): Promise<void> {
    if (input.githubRepoIds.length === 0) {
      return;
    }
    // Deliberately NOT deleting rows or review history: disconnect is an
    // explicit, ordered, idempotent job (AGENTS.md §3.18). Here we only stop
    // new work for the deselected repositories.
    await this.tx
      .update(repositories)
      .set({ isEnabled: false, disconnectedAt: new Date() })
      .where(
        and(
          eq(repositories.installationId, input.installationId),
          inArray(repositories.githubRepoId, input.githubRepoIds),
        ),
      );
  }

  async findRepository(githubRepoId: number) {
    const rows = await this.tx
      .select({
        id: repositories.id,
        installationId: repositories.installationId,
        fullName: repositories.fullName,
      })
      .from(repositories)
      .where(eq(repositories.githubRepoId, githubRepoId))
      .limit(1);
    return rows[0] ?? null;
  }

  async isRepositoryReviewable(githubRepoId: number): Promise<boolean> {
    const rows = await this.tx
      .select({ repositoryId: repositories.id })
      .from(repositories)
      .innerJoin(repositorySettings, eq(repositorySettings.repositoryId, repositories.id))
      .where(
        and(
          eq(repositories.githubRepoId, githubRepoId),
          eq(repositories.isEnabled, true),
          eq(repositorySettings.autoReview, true),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async insertOutboxEvent(event: OutboxInsert): Promise<void> {
    await this.tx
      .insert(outboxEvents)
      .values(event)
      .onConflictDoNothing({ target: outboxEvents.idempotencyKey });
  }
}
