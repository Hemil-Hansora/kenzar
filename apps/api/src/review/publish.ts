import { createHmac } from "node:crypto";
import { and, eq, isNull, pullRequests, reviewFileTasks, reviews, type Database } from "@repo/db";
import {
  findingCandidateSchema,
  reviewSettingsSnapshotSchema,
  type FindingCandidate,
  type ReviewRequest,
} from "@repo/shared";
import { z } from "zod";
import type { GitHubInstallationClient } from "../github/installation/client";
import { reviewPublication, type InlineComment } from "../github/pull-requests/publish-review";
import { BASELINE_POLICY_VERSION, selectBaselineComments } from "../policy/baseline";
import { reviewableRepository } from "./intake";

const coverageSchema = z.object({
  total: z.number().int().nonnegative(),
  reviewed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  complete: z.boolean(),
});

function plainMarkdown(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replaceAll("@", "＠")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_~[\]()!]/g, "\\$&");
}

export async function publishBaselineReview(
  db: Database,
  github: Pick<GitHubInstallationClient, "forRepository">,
  request: ReviewRequest,
  reviewId: string,
  markerKey: string,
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
    reviewableRepository(db, request),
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
  if (review.status !== "running" || !review.analysisCompletedAt) return;

  const coverage = coverageSchema.parse(review.coverage);
  const client = await github.forRepository(repository.installationId, repository.githubRepoId);
  const remote = reviewPublication(client, {
    owner: repository.owner,
    repo: repository.name,
    githubRepositoryId: repository.githubRepoId,
    pullNumber: request.prNumber,
    expectedHeadSha: review.headSha,
    expectedBaseSha: review.baseSha,
  });
  const sign = (...parts: unknown[]) =>
    createHmac("sha256", markerKey)
      .update(JSON.stringify([repository.githubRepoId, request.prNumber, ...parts]))
      .digest("hex");
  const marker = `<!-- ai-pr-reviewer:review=${sign("review", review.id)} -->`;
  const runningReview = and(eq(reviews.id, review.id), eq(reviews.status, "running"));
  async function finish(githubReviewId: number) {
    await db
      .update(reviews)
      .set({
        githubReviewId,
        status: coverage.complete ? "succeeded" : "partial",
        errorCode: null,
        completedAt: new Date(),
      })
      .where(runningReview);
  }
  async function supersede() {
    await db
      .update(reviews)
      .set({
        status: "superseded",
        assessment: null,
        mergeRecommendation: null,
        completedAt: new Date(),
      })
      .where(runningReview);
  }

  if (review.publicationStartedAt) {
    const published = await remote.findReview(marker);
    if (published) return finish(published.id);
    if (!(await remote.isCurrent())) return supersede();
    // A failed response may have followed a successful write. Reconcile without re-posting.
    await db
      .update(reviews)
      .set({ errorCode: "GITHUB_PUBLICATION_UNCONFIRMED" })
      .where(runningReview);
    throw new Error("GITHUB_PUBLICATION_UNCONFIRMED");
  }

  const settings = reviewSettingsSnapshotSchema.parse(review.settingsSnapshot);
  const tasks = await db
    .select({
      status: reviewFileTasks.status,
      filePath: reviewFileTasks.filePath,
      candidates: reviewFileTasks.candidates,
      reason: reviewFileTasks.skipReason,
      errorCode: reviewFileTasks.errorCode,
    })
    .from(reviewFileTasks)
    .where(eq(reviewFileTasks.reviewId, reviewId))
    .orderBy(reviewFileTasks.filePath);
  const candidates = tasks.flatMap((task) =>
    task.status !== "succeeded"
      ? []
      : z
          .array(findingCandidateSchema)
          .max(5)
          .parse(task.candidates)
          .filter(({ path }) => path === task.filePath),
  );
  const seen = candidates.length ? await remote.fingerprints() : new Set<string>();
  const fingerprint = (finding: FindingCandidate) =>
    `<!-- ai-pr-reviewer:fingerprint=${sign(
      "finding",
      finding.path,
      finding.line,
      finding.endLine ?? finding.line,
      finding.category,
      finding.evidence,
    )} -->`;
  const selection = selectBaselineComments(candidates, settings, (finding) => {
    const id = fingerprint(finding);
    if (seen.has(id)) return true;
    seen.add(id);
    return false;
  });
  const inline: InlineComment[] = selection.comments.map((finding) => ({
    path: finding.path,
    line: finding.endLine ?? finding.line,
    side: "RIGHT",
    ...(finding.endLine && finding.endLine > finding.line
      ? { start_line: finding.line, start_side: "RIGHT" }
      : {}),
    body: `**${finding.severity} · ${finding.category}** — ${plainMarkdown(finding.title)}\n\n${plainMarkdown(finding.explanation)}\n\nEvidence: ${plainMarkdown(finding.evidence)}\n${fingerprint(finding)}`,
  }));

  const reasons = new Map<string, number>();
  for (const task of tasks) {
    const reason = task.reason ?? task.errorCode;
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const reasonSummary = [...reasons].map(([reason, count]) => `${reason}: ${count}`).join(", ");
  const plan = (published: number, dropped = 0) => {
    const assessment =
      !coverage.complete || selection.needsVerification || dropped || !selection.actionableCount
        ? "inconclusive"
        : "changes_recommended";
    const mergeRecommendation =
      assessment === "inconclusive" ? "unable_to_assess" : "review_required";
    const summary = [
      "### AI PR Review",
      selection.actionableCount
        ? "The diff-only review found changes worth checking."
        : "The diff-only review found nothing it could report. Use a human review to decide whether to merge.",
      `Reviewed ${coverage.reviewed} of ${coverage.total} files · skipped ${coverage.skipped} · failed ${coverage.failed}`,
      reasonSummary && `File outcomes: ${reasonSummary}`,
      `Coverage: ${coverage.complete ? "complete" : "incomplete"} · Assessment: ${assessment}`,
      `Commits: \`${review.baseSha}\` → \`${review.headSha}\``,
      `Inline comments: ${published} · duplicate or over-limit: ${selection.actionableCount - inline.length}`,
      selection.needsVerification && "Some findings require verification before publication.",
      dropped > 0 && `GitHub rejected ${dropped} inline comment(s).`,
    ]
      .filter(Boolean)
      .join("\n\n");
    return { assessment, mergeRecommendation, summary };
  };
  let publication = plan(inline.length);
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
      .set({
        ...publication,
        policyVersion: BASELINE_POLICY_VERSION,
        publicationStartedAt: new Date(),
      })
      .where(and(runningReview, isNull(reviews.publicationStartedAt)))
      .returning({ id: reviews.id });
  });
  if (!claimed.length) return;

  const current = await remote.isCurrent().catch(async () => {
    // The first POST has not started, so the next step attempt can safely claim it again.
    await db.update(reviews).set({ publicationStartedAt: null }).where(runningReview);
    throw new Error("GITHUB_PREPUBLICATION_READ_FAILED");
  });
  if (!current) return supersede();
  let result = await remote.submit(`${publication.summary}\n\n${marker}`, inline);
  if (result.status === "invalid_comments") {
    const dropped = result.indices;
    const remaining = inline.filter((_, index) => !dropped.has(index));
    publication = plan(remaining.length, dropped.size);
    await db
      .update(reviews)
      .set({ ...publication, errorCode: "GITHUB_INLINE_COMMENTS_REJECTED" })
      .where(runningReview);
    if (!(await remote.isCurrent())) return supersede();
    result = await remote.submit(`${publication.summary}\n\n${marker}`, remaining);
  }
  if (result.status === "posted") return finish(result.id);
  await db
    .update(reviews)
    .set({
      status: "failed",
      assessment: "inconclusive",
      mergeRecommendation: "unable_to_assess",
      errorCode: "GITHUB_REVIEW_REJECTED",
      completedAt: new Date(),
    })
    .where(runningReview);
}
