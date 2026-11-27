CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"review_file_task_id" uuid,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"latency_ms" integer,
	"estimated_cost" numeric,
	"status" text NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "ai_runs_purpose_check" CHECK ("ai_runs"."purpose" in ('analysis', 'verification', 'summary', 'explain', 'regenerate_fix', 'embedding'))
);
--> statement-breakpoint
CREATE TABLE "pull_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"github_node_id" text NOT NULL,
	"title" text NOT NULL,
	"author_login" text,
	"state" text NOT NULL,
	"is_draft" boolean NOT NULL,
	"base_branch" text NOT NULL,
	"head_branch" text NOT NULL,
	"base_sha" text NOT NULL,
	"head_sha" text NOT NULL,
	"html_url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pull_requests_repository_number_unique" UNIQUE("repository_id","number"),
	CONSTRAINT "pull_requests_number_check" CHECK ("pull_requests"."number" > 0),
	CONSTRAINT "pull_requests_state_check" CHECK ("pull_requests"."state" in ('open', 'closed', 'merged'))
);
--> statement-breakpoint
CREATE TABLE "review_file_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"file_path" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"skip_reason" text,
	"error_code" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"base_blob_sha" text,
	"head_blob_sha" text,
	"context_manifest" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "review_file_tasks_review_path_unique" UNIQUE("review_id","file_path"),
	CONSTRAINT "review_file_tasks_status_check" CHECK ("review_file_tasks"."status" in ('queued', 'running', 'succeeded', 'skipped', 'failed')),
	CONSTRAINT "review_file_tasks_attempt_count_check" CHECK ("review_file_tasks"."attempt_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pull_request_id" uuid NOT NULL,
	"request_key" text NOT NULL,
	"trigger" text NOT NULL,
	"triggered_by" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"base_sha" text NOT NULL,
	"head_sha" text NOT NULL,
	"settings_snapshot" jsonb NOT NULL,
	"policy_version" text NOT NULL,
	"prompt_version" text NOT NULL,
	"assessment" text,
	"merge_recommendation" text,
	"summary" text,
	"coverage" jsonb,
	"stats" jsonb,
	"github_review_id" bigint,
	"github_check_run_id" bigint,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "reviews_request_key_unique" UNIQUE("request_key"),
	CONSTRAINT "reviews_trigger_check" CHECK ("reviews"."trigger" in ('webhook', 'dashboard')),
	CONSTRAINT "reviews_status_check" CHECK ("reviews"."status" in ('queued', 'running', 'succeeded', 'partial', 'failed', 'superseded')),
	CONSTRAINT "reviews_assessment_check" CHECK ("reviews"."assessment" in ('approved', 'changes_recommended', 'blocked', 'inconclusive')),
	CONSTRAINT "reviews_merge_recommendation_check" CHECK ("reviews"."merge_recommendation" in ('ready', 'review_required', 'do_not_merge', 'unable_to_assess'))
);
--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_review_file_task_id_review_file_tasks_id_fk" FOREIGN KEY ("review_file_task_id") REFERENCES "public"."review_file_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pull_requests" ADD CONSTRAINT "pull_requests_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_file_tasks" ADD CONSTRAINT "review_file_tasks_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_pull_request_id_pull_requests_id_fk" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_runs_review_id_idx" ON "ai_runs" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "ai_runs_review_file_task_id_idx" ON "ai_runs" USING btree ("review_file_task_id");--> statement-breakpoint
CREATE INDEX "reviews_pr_created_at_idx" ON "reviews" USING btree ("pull_request_id","created_at");