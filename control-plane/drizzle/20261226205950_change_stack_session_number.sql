ALTER TYPE "public"."change_stack_failure" ADD VALUE 'no-draft-in-time';--> statement-breakpoint
ALTER TABLE "change_stack" ADD COLUMN "session_number" integer;--> statement-breakpoint
ALTER TABLE "change_stack" ADD CONSTRAINT "change_stack_session_number_positive" CHECK ("change_stack"."session_number" IS NULL OR "change_stack"."session_number" >= 1);