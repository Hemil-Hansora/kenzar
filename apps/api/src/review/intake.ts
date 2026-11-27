import {
  and,
  eq,
  githubInstallations,
  isNull,
  inArray,
  ne,
  pullRequests,
  repositories,
  repositorySettings,
  reviewFileTasks,
  reviews,
  type Database,
  type DatabaseTransaction,
} from "@repo/db";
import { reviewSettingsSnapshotSchema, type ReviewRequest } from "@repo/shared";
import type { GitHubInstallationClient } from "../github/installation/client";
import { readPullRequestDiff } from "../github/pull-requests/read-diff";
import { BASELINE_POLICY_VERSION } from "../policy/baseline";
import { BASELINE_PROMPT_VERSION } from "./baseline";
import { planFiles } from "./eligibility";

export function reviewableRepository(
  db: Database | DatabaseTransaction,
  request: ReviewRequest,
  includeDisabled = false,
) {
  const identity =
    "repositoryId" in request
      ? eq(repositories.id, request.repositoryId)
      : and(
          eq(repositories.githubRepoId, request.repositoryGithubId),
          eq(githubInstallations.githubInstallationId, request.installationGithubId),
        );
  return db
    .select({
      id: repositories.id,
      githubRepoId: repositories.githubRepoId,
      owner: repositories.owner,
      name: repositories.name,
      installationId: githubInstallations.githubInstallationId,
      settings: repositorySettings,
    })
    .from(repositories)
    .innerJoin(githubInstallations, eq(githubInstallations.id, repositories.installationId))
    .innerJoin(repositorySettings, eq(repositorySettings.repositoryId, repositories.id))
    .where(
      and(
        identity,
        eq(githubInstallations.status, "active"),
        isNull(repositories.disconnectedAt),
        includeDisabled ? undefined : eq(repositories.isEnabled, true),
        includeDisabled ? undefined : eq(repositorySettings.autoReview, true),
      ),
    );
}

async function existingReview(db: Database | DatabaseTransaction, requestKey: string) {
  const [review] = await db
    .select({ reviewId: reviews.id, status: reviews.status })
    .from(reviews)
    .where(eq(reviews.requestKey, requestKey));
  return review;
}

export async function prepareReview(
  db: Database,
  github: Pick<GitHubInstallationClient, "forRepository">,
  request: ReviewRequest,
  requestKey: string,
) {
  const existing = await existingReview(db, requestKey);
  if (existing) return existing;

  const [repository] = await reviewableRepository(db, request);
  if (!repository) return { status: "repository_unavailable" };

  const client = await github.forRepository(repository.installationId, repository.githubRepoId);
  const snapshot = await readPullRequestDiff(client, {
    owner: repository.owner,
    repo: repository.name,
    githubRepositoryId: repository.githubRepoId,
    pullNumber: request.prNumber,
    expectedHeadSha: request.headSha,
  });
  if (snapshot.status === "superseded" || snapshot.status === "ineligible") {
    return { status: snapshot.status };
  }

  return db.transaction(async (tx) => {
    const [current] = await reviewableRepository(tx, request).for("update");
    if (
      !current ||
      current.id !== repository.id ||
      current.installationId !== repository.installationId
    ) {
      return { status: "repository_unavailable" };
    }
    const duplicate = await existingReview(tx, requestKey);
    if (duplicate) return duplicate;

    const settings = reviewSettingsSnapshotSchema.parse(current.settings);
    const pr = snapshot.pullRequest;
    const metadata = {
      githubNodeId: pr.node_id,
      title: pr.title,
      authorLogin: pr.user?.login ?? null,
      state: pr.state,
      isDraft: pr.draft,
      baseBranch: pr.base.ref,
      headBranch: pr.head.ref,
      baseSha: pr.base.sha,
      headSha: pr.head.sha,
      htmlUrl: pr.html_url,
      updatedAt: new Date(),
    };
    const [pullRequest] = await tx
      .insert(pullRequests)
      .values({ ...metadata, repositoryId: current.id, number: pr.number })
      .onConflictDoUpdate({
        target: [pullRequests.repositoryId, pullRequests.number],
        set: metadata,
      })
      .returning({ id: pullRequests.id });
    if (!pullRequest) throw new Error("PR_METADATA_WRITE_FAILED");

    const tasks =
      snapshot.status === "ready" ? planFiles(snapshot.files, settings.ignoredPaths) : [];
    const incomplete = snapshot.status !== "ready";
    const [review] = await tx
      .insert(reviews)
      .values({
        pullRequestId: pullRequest.id,
        requestKey,
        trigger: "webhook",
        status: incomplete ? "failed" : "queued",
        baseSha: pr.base.sha,
        headSha: pr.head.sha,
        settingsSnapshot: settings,
        policyVersion: BASELINE_POLICY_VERSION,
        promptVersion: BASELINE_PROMPT_VERSION,
        coverage: {
          total: pr.changed_files,
          queued: tasks.filter((task) => task.status === "queued").length,
          skipped: tasks.filter((task) => task.status === "skipped").length,
          complete: false,
        },
        ...(incomplete && {
          errorCode:
            snapshot.status === "file_limit" ? "GITHUB_FILE_LIMIT" : "INCOMPLETE_FILE_LIST",
          assessment: "inconclusive",
          mergeRecommendation: "unable_to_assess",
          completedAt: new Date(),
        }),
      })
      .returning({ reviewId: reviews.id, status: reviews.status });
    if (!review) throw new Error("REVIEW_WRITE_FAILED");

    if (tasks.length) {
      await tx.insert(reviewFileTasks).values(
        tasks.map((task) => ({
          ...task,
          reviewId: review.reviewId,
          completedAt: task.status === "skipped" ? new Date() : null,
        })),
      );
    }

    await tx
      .update(reviews)
      .set({ status: "superseded", completedAt: new Date() })
      .where(
        and(
          eq(reviews.pullRequestId, pullRequest.id),
          inArray(reviews.status, ["queued", "running"]),
          ne(reviews.headSha, pr.head.sha),
        ),
      );
    return review;
  });
}
