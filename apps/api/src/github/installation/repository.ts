import {
  account,
  and,
  asc,
  eq,
  githubInstallations,
  gt,
  isNull,
  repositories,
  type Database,
} from "@repo/db";
import { OUTBOX_EVENTS, repositoryPageSchema, connectedRepositorySchema } from "@repo/shared";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../core/errors";
import type { AuthorizedInstallation } from "./client";
import { enqueueOutboxEvent } from "../../outbox/enqueue";
import { markRepositoriesRemoved, upsertRepositories } from "../repository-sync";

const REPOSITORY_PAGE_SIZE = 50;
const dashboardRepositoryFields = {
  id: repositories.id,
  fullName: repositories.fullName,
  defaultBranch: repositories.defaultBranch,
  isPrivate: repositories.isPrivate,
  isEnabled: repositories.isEnabled,
};

function activeInstallationForOwner(ownerUserId: string) {
  return and(
    eq(githubInstallations.ownerUserId, ownerUserId),
    eq(githubInstallations.status, "active"),
  );
}

export class InstallationRepository {
  constructor(private readonly db: Database) {}

  async requireGitHubAccount(ownerUserId: string) {
    const identities = await this.db
      .select({ githubId: account.accountId })
      .from(account)
      .where(and(eq(account.userId, ownerUserId), eq(account.providerId, "github")))
      .limit(2);
    const [identity] = identities;
    if (!identity || identities.length !== 1) {
      throw new UnauthorizedError(
        "A single linked GitHub identity is required to connect an installation.",
      );
    }
    return identity.githubId;
  }

  async connect(ownerUserId: string, installation: AuthorizedInstallation) {
    await this.db.transaction(async (tx) => {
      const [linked] = await tx
        .insert(githubInstallations)
        .values({
          ownerUserId,
          githubInstallationId: installation.githubInstallationId,
          accountLogin: installation.accountLogin,
          accountType: installation.accountType,
        })
        .onConflictDoUpdate({
          target: githubInstallations.githubInstallationId,
          setWhere: activeInstallationForOwner(ownerUserId),
          set: {
            accountLogin: installation.accountLogin,
            accountType: installation.accountType,
            status: "active",
            disconnectedAt: null,
            updatedAt: new Date(),
          },
        })
        .returning({ id: githubInstallations.id });
      if (!linked)
        throw new ConflictError("This GitHub App installation is already linked or inactive.");

      const oldRepositories = await tx
        .select({
          githubRepoId: repositories.githubRepoId,
          disconnectedAt: repositories.disconnectedAt,
        })
        .from(repositories)
        .where(eq(repositories.installationId, linked.id));
      const activeGitHubIds = new Set(
        oldRepositories.filter((repo) => !repo.disconnectedAt).map((repo) => repo.githubRepoId),
      );
      const authorizedIds = new Set(installation.repositories.map((repo) => repo.githubRepoId));
      await markRepositoriesRemoved(tx, {
        installationId: linked.id,
        githubRepoIds: [...activeGitHubIds].filter((id) => !authorizedIds.has(id)),
      });
      const synced = await upsertRepositories(tx, {
        installationId: linked.id,
        repositories: installation.repositories,
      });
      if (synced.length !== authorizedIds.size) {
        throw new ConflictError("A selected repository is already linked to another installation.");
      }
      for (const repo of synced) {
        if (activeGitHubIds.has(repo.githubRepoId)) continue;
        await enqueueOutboxEvent(tx, {
          eventName: OUTBOX_EVENTS.repoIndexRequested,
          payload: { repositoryId: repo.id },
          idempotencyKey: `index:connect:${repo.id}:${crypto.randomUUID()}`,
        });
      }
    });
  }

  async list(ownerUserId: string, cursor?: string) {
    const rows = await this.db
      .select(dashboardRepositoryFields)
      .from(repositories)
      .innerJoin(githubInstallations, eq(repositories.installationId, githubInstallations.id))
      .where(
        and(
          activeInstallationForOwner(ownerUserId),
          isNull(repositories.disconnectedAt),
          cursor ? gt(repositories.id, cursor) : undefined,
        ),
      )
      .orderBy(asc(repositories.id))
      .limit(REPOSITORY_PAGE_SIZE + 1);
    const items = rows.slice(0, REPOSITORY_PAGE_SIZE);
    return repositoryPageSchema.parse({
      items,
      nextCursor: rows.length > REPOSITORY_PAGE_SIZE ? items.at(-1)?.id : null,
    });
  }

  async setEnabled(ownerUserId: string, repositoryId: string, isEnabled: boolean) {
    const [row] = await this.db
      .update(repositories)
      .set({ isEnabled })
      .from(githubInstallations)
      .where(
        and(
          eq(repositories.id, repositoryId),
          eq(repositories.installationId, githubInstallations.id),
          activeInstallationForOwner(ownerUserId),
          isNull(repositories.disconnectedAt),
        ),
      )
      .returning(dashboardRepositoryFields);
    if (!row) throw new NotFoundError("Repository not found");
    return connectedRepositorySchema.parse(row);
  }
}
