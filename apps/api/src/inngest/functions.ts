import { aiProvider } from "../ai/provider";
import { authEnv, reviewEnv } from "@repo/env";
import { RetryAfterError } from "inngest";
import { analyzeFile, finalizeAnalysis, listAnalysisTasks } from "../review/analyze";
import { createBaselineModel } from "../review/baseline";
import type { Database } from "@repo/db";
import { OUTBOX_EVENTS, reviewRequestSchema } from "@repo/shared";
import { z } from "zod";
import type { GitHubInstallationClient } from "../github/installation/client";
import { publishBaselineReview } from "../review/publish";
import { prepareReview } from "../review/intake";
import type { OutboxDispatcher } from "../outbox/dispatcher";
import { inngest } from "./client";

export function createFunctions(
  dispatcher: OutboxDispatcher,
  db: Database,
  github?: Pick<GitHubInstallationClient, "forRepository">,
) {
  const apiMode = reviewEnv.REVIEW_API_MODE ?? (reviewEnv.OPENAI_BASE_URL ? "chat" : "responses");
  const model =
    aiProvider && reviewEnv.REVIEW_MODEL
      ? createBaselineModel(
          apiMode === "chat"
            ? aiProvider.chat(reviewEnv.REVIEW_MODEL)
            : aiProvider.responses(reviewEnv.REVIEW_MODEL),
          {
            apiMode,
            timeoutMs: reviewEnv.REVIEW_TIMEOUT_MS,
            maxOutputTokens: reviewEnv.REVIEW_MAX_OUTPUT_TOKENS,
          },
        )
      : undefined;
  return [
    ...(github
      ? [
          inngest.createFunction(
            {
              id: "review-pr",
              triggers: [{ event: OUTBOX_EVENTS.prReviewRequested }],
              concurrency: [
                { limit: 3 },
                {
                  limit: 1,
                  key: "(has(event.data.repositoryId) ? event.data.repositoryId : string(event.data.repositoryGithubId)) + ':' + string(event.data.prNumber)",
                },
              ],
            },
            async ({ event, step }) => {
              const request = reviewRequestSchema.safeParse(event.data);
              const key = z.string().min(1).max(200).safeParse(event.id);
              if (!request.success || !key.success) return { status: "invalid_request" };
              const prepared = await step.run("prepare-review", async () => {
                try {
                  return await prepareReview(db, github, request.data, key.data);
                } catch {
                  // Provider and database errors can contain private file or authorization data.
                  throw new Error("REVIEW_PREPARATION_FAILED");
                }
              });
              if (
                !model ||
                !("reviewId" in prepared) ||
                (prepared.status !== "queued" && prepared.status !== "running")
              )
                return prepared;
              const reviewId = prepared.reviewId;
              const tasks = await step.run("list-analysis-tasks", () =>
                listAnalysisTasks(db, reviewId).catch(() => {
                  throw new Error("ANALYSIS_TASK_LIST_FAILED");
                }),
              );
              for (const taskId of tasks) {
                await step.run(`analyze-${taskId}`, async () => {
                  try {
                    await analyzeFile(
                      db,
                      github,
                      model,
                      reviewEnv.REVIEW_TOKEN_BUDGET,
                      request.data,
                      reviewId,
                      taskId,
                    );
                  } catch (error) {
                    if (error instanceof RetryAfterError) throw error;
                    // eslint-disable-next-line eslint/preserve-caught-error -- Provider errors can carry private source.
                    throw new Error("FILE_ANALYSIS_FAILED");
                  }
                });
              }
              await step.run("finalize-analysis", () =>
                finalizeAnalysis(db, reviewId).catch(() => {
                  throw new Error("ANALYSIS_FINALIZATION_FAILED");
                }),
              );
              await step.run("publish-review", () =>
                publishBaselineReview(
                  db,
                  github,
                  request.data,
                  reviewId,
                  authEnv.BETTER_AUTH_SECRET,
                ).catch(() => {
                  throw new Error("REVIEW_PUBLICATION_FAILED");
                }),
              );
              return { reviewId };
            },
          ),
        ]
      : []),
    inngest.createFunction(
      { id: "p0-noop", triggers: [{ event: "p0/ping" }] },
      async ({ step }) => {
        await step.run("noop", () => "pong");
        return { ok: true };
      },
    ),
    inngest.createFunction(
      {
        id: "dispatch-outbox",
        triggers: [{ cron: "* * * * *" }],
        concurrency: { limit: 1 },
      },
      async ({ step }) => {
        let claimed = 0;
        for (let batch = 0; batch < 10; batch += 1) {
          const result = await step.run(`dispatch-batch-${batch}`, () =>
            dispatcher.dispatchBatch(),
          );
          claimed += result.claimed;
          if (!result.hasMore) break;
        }
        return { claimed };
      },
    ),
  ];
}
