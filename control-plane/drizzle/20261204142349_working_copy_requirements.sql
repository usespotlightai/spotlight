CREATE TYPE "public"."working_copy_requirement" AS ENUM('any', 'spotlight', 'store');--> statement-breakpoint
ALTER TYPE "public"."run_wait_reason" ADD VALUE 'no-pool-keeps-its-working-copies' BEFORE 'no-pool-matches';--> statement-breakpoint
ALTER TABLE "line" ADD COLUMN "working_copy_store" text;--> statement-breakpoint
ALTER TABLE "workspace_runners" ADD COLUMN "working_copy_store" text;--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "working_copies" "working_copy_requirement" DEFAULT 'spotlight' NOT NULL;--> statement-breakpoint
ALTER TABLE "run" ADD COLUMN "working_copy_store" text;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_working_copy_store_named" CHECK (("run"."working_copies" = 'store') = ("run"."working_copy_store" is not null));