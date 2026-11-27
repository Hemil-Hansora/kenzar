import { and, eq, inArray, isNull, pullRequests, reviews, type Database } from "@repo/db";
import type { ReviewRequest } from "@repo/shared";
import type { GitHubInstallationClient } from "../github/installation/client";
import { pullRequestCheck, type BaselineConclusion } from "../github/pull-requests/check-run";
import { readPullRequestMetadata } from "../github/pull-requests/read-diff";
import { reviewableRepository } from "./intake";

const activeStates = ["queued", "running"];

export async function syncReviewCheck(
  db: Database,
  github: Pick<GitHubInstallationClient, "forRepository">,
  request: ReviewRequest,
  reviewId: string,
  appId: number,
  phase: "start" | "complete" | "failed",
) {
  const [[record], [repository]] = await Promise.all([
    db
      .select({
        review: reviews,
        repositoryId: pullRequests.repositoryId,
        prNumber: pullRequests.number,
      })
      .from(reviews)
      .innerJoin(pullRequests, eq(pullRequests.id, reviews.pullRequestId))
      .where(eq(reviews.id, reviewId)),
    reviewableRepository(db, request, phase !== "start"),
  ]);
  if (
    !record ||
    !repository ||
    record.repositoryId !== repository.id ||
    record.prNumber !== request.prNumber ||
    record.review.headSha !== request.headSha
  )
    return;
  const { review } = record;
  const terminal = !activeStates.includes(review.status);
  if (
    phase === "start" &&
    (review.githubCheckRunId ||
      (terminal && review.status !== "failed" && !review.checkRunStartedAt))
  )
    return;
  const publicationUnconfirmed =
    phase === "failed" && !terminal && Boolean(review.publicationStartedAt);
  if (
    phase !== "start" &&
    ((!terminal && !publicationUnconfirmed) ||
      (!review.githubCheckRunId && !review.checkRunStartedAt))
  )
    return;

  const target = {
    owner: repository.owner,
    repo: repository.name,
    githubRepositoryId: repository.githubRepoId,
    pullNumber: request.prNumber,
    expectedHeadSha: review.headSha,
    expectedBaseSha: review.baseSha,
  };
  const client = await github.forRepository(repository.installationId, repository.githubRepoId);
  const check = pullRequestCheck(client, target, appId);
  const externalId = `kenzar-review:${review.id}`;
  let checkRunId = review.githubCheckRunId;
  if (!checkRunId && review.checkRunStartedAt) {
    checkRunId = (await check.find(externalId)) ?? null;
    if (!checkRunId) throw new Error("GITHUB_CHECK_CREATION_UNCONFIRMED");
    await db.update(reviews).set({ githubCheckRunId: checkRunId }).where(eq(reviews.id, review.id));
  }
  const pr = await readPullRequestMetadata(client, target, check.signal);
  const current =
    pr.head.sha === review.headSha &&
    pr.base.sha === review.baseSha &&
    pr.state === "open" &&
    !pr.draft;

  if (phase !== "start" && checkRunId) {
    const cancelled = !current || review.status === "superseded";
    const conclusion: BaselineConclusion = cancelled
      ? "cancelled"
      : review.status === "succeeded" && review.assessment === "approved"
        ? "success"
        : "neutral";
    const summary = cancelled
      ? "The pull request moved on from the reviewed snapshot."
      : review.status === "failed"
        ? "Kenzar could not complete the review."
        : publicationUnconfirmed
          ? "Kenzar could not confirm that GitHub accepted the pull request review."
          : (review.summary ?? "Review coverage is inconclusive.");
    await check.complete(
      checkRunId,
      conclusion,
      review.completedAt ?? new Date(),
      `Reviewed commit: \`${review.headSha}\`\n\n${summary}`,
    );
    return;
  }

  if (phase !== "start") return;
  if (!current) {
    await db
      .update(reviews)
      .set({ status: "superseded", completedAt: new Date() })
      .where(and(eq(reviews.id, review.id), inArray(reviews.status, activeStates)));
    return;
  }
  if (!checkRunId) {
    const startedAt = new Date();
    const claimed = await db.transaction(async (tx) => {
      const [allowed] = await reviewableRepository(tx, request).for("update");
      if (
        !allowed ||
        allowed.id !== repository.id ||
        allowed.installationId !== repository.installationId
      )
        return [];
      return tx
        .update(reviews)
        .set({ checkRunStartedAt: startedAt })
        .where(
          and(
            eq(reviews.id, review.id),
            eq(reviews.status, review.status),
            isNull(reviews.checkRunStartedAt),
          ),
        )
        .returning({ id: reviews.id });
    });
    if (!claimed.length) throw new Error("GITHUB_CHECK_CLAIM_CHANGED");
    checkRunId = await check.start(externalId, startedAt);
    await db.update(reviews).set({ githubCheckRunId: checkRunId }).where(eq(reviews.id, review.id));
  }
}
