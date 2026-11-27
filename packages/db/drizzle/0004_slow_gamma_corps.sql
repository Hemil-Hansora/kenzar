ALTER TABLE "review_file_tasks" ADD COLUMN "candidates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "analysis_completed_at" timestamp with time zone;