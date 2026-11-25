import {
  and,
  eq,
  inArray,
  repositories,
  repositorySettings,
  sql,
  type DatabaseTransaction,
} from "@repo/db";

export type RepositoryUpsert = {
  githubRepoId: number;
  owner: string;
  name: string;
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string | null;
};

export async function upsertRepositories(
  tx: DatabaseTransaction,
  input: { installationId: string; repositories: RepositoryUpsert[] },
) {
  if (input.repositories.length === 0) {
    return [];
  }

  // RETURNING covers both freshly inserted and conflict-updated rows, which
  // is exactly the set that needs settings defaults.
  const stored = await tx
    .insert(repositories)
    .values(
      input.repositories.map((repo) => ({
        installationId: input.installationId,
        githubRepoId: repo.githubRepoId,
        owner: repo.owner,
        name: repo.name,
        fullName: repo.fullName,
        defaultBranch: repo.defaultBranch ?? undefined,
        isPrivate: repo.isPrivate,
        // Review stays opt-in per repository; the user toggles it in the UI.
        isEnabled: false,
      })),
    )
    .onConflictDoUpdate({
      target: repositories.githubRepoId,
      setWhere: eq(repositories.installationId, input.installationId),
      set: {
        owner: sql`excluded.owner`,
        name: sql`excluded.name`,
        fullName: sql`excluded.full_name`,
        isPrivate: sql`excluded.is_private`,
        defaultBranch: input.repositories.every((repo) => repo.defaultBranch !== null)
          ? sql`excluded.default_branch`
          : undefined,
        disconnectedAt: null,
      },
    })
    .returning({ id: repositories.id, githubRepoId: repositories.githubRepoId });

  if (stored.length > 0) {
    await tx
      .insert(repositorySettings)
      .values(stored.map((row) => ({ repositoryId: row.id })))
      .onConflictDoNothing({ target: repositorySettings.repositoryId });
  }
  return stored;
}

export async function markRepositoriesRemoved(
  tx: DatabaseTransaction,
  input: {
    installationId: string;
    githubRepoIds: number[];
  },
): Promise<void> {
  if (input.githubRepoIds.length === 0) {
    return;
  }
  // Deliberately NOT deleting rows or review history: disconnect is an
  // explicit, ordered, idempotent job (AGENTS.md §3.18). Here we only stop
  // new work for the deselected repositories.
  await tx
    .update(repositories)
    .set({ isEnabled: false, disconnectedAt: new Date() })
    .where(
      and(
        eq(repositories.installationId, input.installationId),
        inArray(repositories.githubRepoId, input.githubRepoIds),
      ),
    );
}
