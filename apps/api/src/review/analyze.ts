import {
  aiRuns,
  and,
  asc,
  eq,
  inArray,
  pullRequests,
  reviewFileTasks,
  reviews,
  sql,
  type Database,
} from "@repo/db";
import { reviewSettingsSnapshotSchema, type ReviewRequest } from "@repo/shared";
import { RetryAfterError } from "inngest";
import { z } from "zod";
import type { GitHubInstallationClient } from "../github/installation/client";
import { readPullRequestDiff } from "../github/pull-requests/read-diff";
import type { BaselineModel } from "./baseline";
import { reviewableRepository } from "./intake";

const taskManifest = z.object({
  page: z.number().int().min(1).max(30).optional(),
  coverageIncomplete: z.boolean().optional(),
});
const active = (status: string) => status === "queued" || status === "running";

export async function listAnalysisTasks(db: Database, reviewId: string) {
  const tasks = await db
    .select({ id: reviewFileTasks.id })
    .from(reviewFileTasks)
    .where(
      and(
        eq(reviewFileTasks.reviewId, reviewId),
        inArray(reviewFileTasks.status, ["queued", "running"]),
      ),
    )
    .orderBy(
      sql`(${reviewFileTasks.contextManifest}->>'additions')::int + (${reviewFileTasks.contextManifest}->>'deletions')::int desc`,
      asc(reviewFileTasks.filePath),
    );
  return tasks.map(({ id }) => id);
}

export async function analyzeFile(
  db: Database,
  github: Pick<GitHubInstallationClient, "forRepository">,
  model: BaselineModel,
  tokenBudget: number,
  request: ReviewRequest,
  reviewId: string,
  taskId: string,
) {
  const [[record], [task], [repository]] = await Promise.all([
    db
      .select({
        review: reviews,
        repositoryId: pullRequests.repositoryId,
        prNumber: pullRequests.number,
      })
      .from(reviews)
      .innerJoin(pullRequests, eq(pullRequests.id, reviews.pullRequestId))
      .where(eq(reviews.id, reviewId)),
    db
      .select()
      .from(reviewFileTasks)
      .where(and(eq(reviewFileTasks.id, taskId), eq(reviewFileTasks.reviewId, reviewId))),
    reviewableRepository(db, request),
  ]);
  const review = record?.review;
  if (!review || !active(review.status) || !task || !active(task.status)) return;
  if (!repository) {
    await db
      .update(reviews)
      .set({ status: "failed", errorCode: "REPOSITORY_UNAVAILABLE", completedAt: new Date() })
      .where(and(eq(reviews.id, reviewId), inArray(reviews.status, ["queued", "running"])));
    return;
  }

  if (
    record.repositoryId !== repository.id ||
    record.prNumber !== request.prNumber ||
    review.headSha !== request.headSha
  )
    return;

  const settings = reviewSettingsSnapshotSchema.parse(review.settingsSnapshot);
  const manifest = taskManifest.parse(task.contextManifest);
  const snapshot = await github
    .forRepository(repository.installationId, repository.githubRepoId)
    .then((client) =>
      readPullRequestDiff(
        client,
        {
          owner: repository.owner,
          repo: repository.name,
          githubRepositoryId: repository.githubRepoId,
          pullNumber: request.prNumber,
          expectedHeadSha: review.headSha,
          expectedBaseSha: review.baseSha,
        },
        manifest.page,
      ),
    )
    .catch(() => undefined);
  if (!snapshot && task.status === "queued") {
    await db
      .update(reviewFileTasks)
      .set({ status: "failed", errorCode: "GITHUB_DIFF_READ_FAILED", completedAt: new Date() })
      .where(and(eq(reviewFileTasks.id, taskId), eq(reviewFileTasks.status, "queued")));
    return;
  }
  if (snapshot?.status === "superseded" || snapshot?.status === "ineligible") {
    await db
      .update(reviews)
      .set({ status: "superseded", completedAt: new Date() })
      .where(and(eq(reviews.id, reviewId), inArray(reviews.status, ["queued", "running"])));
    return;
  }

  const file =
    snapshot?.status === "ready"
      ? snapshot.files.find(({ filename }) => filename === task.filePath)
      : undefined;
  const prepare = await db.transaction(async (tx) => {
    const [authorized] = await reviewableRepository(tx, request).for("update");
    if (
      !authorized ||
      authorized.id !== repository.id ||
      authorized.installationId !== repository.installationId
    ) {
      await tx
        .update(reviews)
        .set({ status: "failed", errorCode: "REPOSITORY_UNAVAILABLE", completedAt: new Date() })
        .where(and(eq(reviews.id, reviewId), inArray(reviews.status, ["queued", "running"])));
      return;
    }
    const [latestReview] = await tx
      .select({ status: reviews.status })
      .from(reviews)
      .where(eq(reviews.id, reviewId))
      .for("update");
    const [latestTask] = await tx
      .select()
      .from(reviewFileTasks)
      .where(eq(reviewFileTasks.id, taskId))
      .for("update");
    if (!latestReview || !active(latestReview.status) || !latestTask || !active(latestTask.status))
      return;

    if (latestTask.status === "running") {
      const now = new Date();
      if (latestTask.startedAt && now.getTime() - latestTask.startedAt.getTime() < 60_000) {
        throw new RetryAfterError(
          "FILE_ANALYSIS_IN_PROGRESS",
          new Date(latestTask.startedAt.getTime() + 60_000),
        );
      }
      await tx
        .update(aiRuns)
        .set({ status: "failed", errorCode: "ANALYSIS_INTERRUPTED", completedAt: now })
        .where(and(eq(aiRuns.reviewFileTaskId, taskId), eq(aiRuns.status, "running")));
      await tx
        .update(reviewFileTasks)
        .set({ status: "failed", errorCode: "ANALYSIS_INTERRUPTED", completedAt: now })
        .where(eq(reviewFileTasks.id, taskId));
      return;
    }

    const now = new Date();
    if (file?.diff.status !== "parsed" || file.sha !== (task.headBlobSha ?? task.baseBlobSha)) {
      await tx
        .update(reviewFileTasks)
        .set({ status: "failed", errorCode: "PINNED_PATCH_UNAVAILABLE", completedAt: now })
        .where(eq(reviewFileTasks.id, taskId));
      return;
    }

    const [usage] = await tx
      .select({
        tokens:
          sql<number>`coalesce(sum(coalesce(${aiRuns.inputTokens}, 0) + coalesce(${aiRuns.outputTokens}, 0)), 0)`.mapWith(
            Number,
          ),
      })
      .from(aiRuns)
      .where(eq(aiRuns.reviewId, reviewId));
    if ((usage?.tokens ?? 0) >= tokenBudget) {
      await tx
        .update(reviewFileTasks)
        .set({ status: "skipped", skipReason: "budget", completedAt: now })
        .where(eq(reviewFileTasks.id, taskId));
      return;
    }

    await tx
      .update(reviews)
      .set({ status: "running", startedAt: review.startedAt ?? now })
      .where(eq(reviews.id, reviewId));
    await tx
      .update(reviewFileTasks)
      .set({ status: "running", startedAt: now, attemptCount: latestTask.attemptCount + 1 })
      .where(eq(reviewFileTasks.id, taskId));
    const [run] = await tx
      .insert(aiRuns)
      .values({
        reviewId,
        reviewFileTaskId: taskId,
        model: model.model,
        provider: "openai-compatible",
        promptVersion: review.promptVersion,
        purpose: "analysis",
        status: "running",
      })
      .returning({ id: aiRuns.id });
    if (!run) throw new Error("AI_RUN_WRITE_FAILED");
    return { runId: run.id, diff: file.diff };
  });
  if (!prepare) return;

  const started = Date.now();
  const outcome = await model.review({ path: task.filePath, diff: prepare.diff, settings }).then(
    (output) => ({ ...output, errorCode: output.candidates ? null : "INVALID_MODEL_SUBMISSION" }),
    () => ({
      candidates: undefined,
      inputTokens: undefined,
      outputTokens: undefined,
      errorCode: "MODEL_REQUEST_FAILED",
    }),
  );
  await db.transaction(async (tx) => {
    const [currentTask] = await tx
      .select({ status: reviewFileTasks.status })
      .from(reviewFileTasks)
      .where(eq(reviewFileTasks.id, taskId))
      .for("update");
    if (currentTask?.status !== "running") return;
    const completedAt = new Date();
    const status = outcome.errorCode ? "failed" : "succeeded";
    const [run] = await tx
      .update(aiRuns)
      .set({
        status,
        errorCode: outcome.errorCode,
        completedAt,
        latencyMs: Date.now() - started,
        inputTokens: outcome.inputTokens,
        outputTokens: outcome.outputTokens,
      })
      .where(and(eq(aiRuns.id, prepare.runId), eq(aiRuns.status, "running")))
      .returning({ id: aiRuns.id });
    if (!run) return;

    await tx
      .update(reviewFileTasks)
      .set({
        status,
        completedAt,
        candidates: outcome.candidates ?? [],
        errorCode: outcome.errorCode,
      })
      .where(and(eq(reviewFileTasks.id, taskId), eq(reviewFileTasks.status, "running")));
  });
}

export async function finalizeAnalysis(db: Database, reviewId: string) {
  return db.transaction(async (tx) => {
    const [review] = await tx.select().from(reviews).where(eq(reviews.id, reviewId)).for("update");
    if (!review || !active(review.status) || review.analysisCompletedAt) return;
    const tasks = await tx
      .select()
      .from(reviewFileTasks)
      .where(eq(reviewFileTasks.reviewId, reviewId));
    if (tasks.some((task) => active(task.status))) return;

    const skipped = tasks.filter((task) => task.status === "skipped");
    const failed = tasks.filter((task) => task.status === "failed").length;
    const runs = await tx.select().from(aiRuns).where(eq(aiRuns.reviewId, reviewId));
    await tx
      .update(reviews)
      .set({
        status: "running",
        analysisCompletedAt: new Date(),
        coverage: {
          total: tasks.length,
          reviewed: tasks.length - skipped.length - failed,
          skipped: skipped.length,
          failed,
          complete:
            failed === 0 &&
            skipped.every(
              (task) =>
                task.skipReason !== "budget" &&
                !taskManifest.parse(task.contextManifest).coverageIncomplete,
            ),
        },
        stats: {
          models: [...new Set(runs.map((run) => run.model))],
          inputTokens: runs.reduce((total, run) => total + (run.inputTokens ?? 0), 0),
          outputTokens: runs.reduce((total, run) => total + (run.outputTokens ?? 0), 0),
          invocations: runs.length,
        },
      })
      .where(eq(reviews.id, reviewId));
  });
}
