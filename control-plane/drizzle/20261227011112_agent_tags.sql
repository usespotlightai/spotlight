ALTER TYPE "public"."task_note_form" ADD VALUE 'agent-talk';--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "tagged" jsonb DEFAULT '[]'::jsonb NOT NULL;