import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { repositories } from "./github";

export const pullRequests = pgTable(
  "pull_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    repositoryId: uuid("repository_id")
      .notNull()
      .references(() => repositories.id),
    number: integer("number").notNull(),
    githubNodeId: text("github_node_id").notNull(),
    title: text("title").notNull(),
    authorLogin: text("author_login"),
    state: text("state").notNull(),
    isDraft: boolean("is_draft").notNull(),
    baseBranch: text("base_branch").notNull(),
    headBranch: text("head_branch").notNull(),
    baseSha: text("base_sha").notNull(),
    headSha: text("head_sha").notNull(),
    htmlUrl: text("html_url").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("pull_requests_repository_number_unique").on(t.repositoryId, t.number),
    check("pull_requests_number_check", sql`${t.number} > 0`),
    check("pull_requests_state_check", sql`${t.state} in ('open', 'closed', 'merged')`),
  ],
);

export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pullRequestId: uuid("pull_request_id")
      .notNull()
      .references(() => pullRequests.id),
    requestKey: text("request_key").notNull().unique(),
    trigger: text("trigger").notNull(),
    triggeredBy: text("triggered_by"),
    status: text("status").notNull().default("queued"),
    baseSha: text("base_sha").notNull(),
    headSha: text("head_sha").notNull(),
    settingsSnapshot: jsonb("settings_snapshot").notNull(),
    policyVersion: text("policy_version").notNull(),
    promptVersion: text("prompt_version").notNull(),
    analysisCompletedAt: timestamp("analysis_completed_at", { withTimezone: true }),
    assessment: text("assessment"),
    mergeRecommendation: text("merge_recommendation"),
    summary: text("summary"),
    coverage: jsonb("coverage"),
    stats: jsonb("stats"),
    publicationStartedAt: timestamp("publication_started_at", { withTimezone: true }),
    githubReviewId: bigint("github_review_id", { mode: "number" }),
    checkRunStartedAt: timestamp("check_run_started_at", { withTimezone: true }),
    githubCheckRunId: bigint("github_check_run_id", { mode: "number" }),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("reviews_pr_created_at_idx").on(t.pullRequestId, t.createdAt),
    check("reviews_trigger_check", sql`${t.trigger} in ('webhook', 'dashboard')`),
    check(
      "reviews_status_check",
      sql`${t.status} in ('queued', 'running', 'succeeded', 'partial', 'failed', 'superseded')`,
    ),
    check(
      "reviews_assessment_check",
      sql`${t.assessment} in ('approved', 'changes_recommended', 'blocked', 'inconclusive')`,
    ),
    check(
      "reviews_merge_recommendation_check",
      sql`${t.mergeRecommendation} in ('ready', 'review_required', 'do_not_merge', 'unable_to_assess')`,
    ),
  ],
);

export const reviewFileTasks = pgTable(
  "review_file_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id),
    filePath: text("file_path").notNull(),
    status: text("status").notNull().default("queued"),
    skipReason: text("skip_reason"),
    errorCode: text("error_code"),
    attemptCount: integer("attempt_count").notNull().default(0),
    baseBlobSha: text("base_blob_sha"),
    headBlobSha: text("head_blob_sha"),
    contextManifest: jsonb("context_manifest").notNull().default({}),
    candidates: jsonb("candidates").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("review_file_tasks_review_path_unique").on(t.reviewId, t.filePath),
    check(
      "review_file_tasks_status_check",
      sql`${t.status} in ('queued', 'running', 'succeeded', 'skipped', 'failed')`,
    ),
    check("review_file_tasks_attempt_count_check", sql`${t.attemptCount} >= 0`),
  ],
);

export const aiRuns = pgTable(
  "ai_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id),
    reviewFileTaskId: uuid("review_file_task_id").references(() => reviewFileTasks.id),
    purpose: text("purpose").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    latencyMs: integer("latency_ms"),
    estimatedCost: numeric("estimated_cost"),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_runs_review_id_idx").on(t.reviewId),
    index("ai_runs_review_file_task_id_idx").on(t.reviewFileTaskId),
    check(
      "ai_runs_purpose_check",
      sql`${t.purpose} in ('analysis', 'verification', 'summary', 'explain', 'regenerate_fix', 'embedding')`,
    ),
  ],
);
