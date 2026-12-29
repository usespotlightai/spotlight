ALTER TABLE "arrival_ledger" ADD COLUMN "announced_opened" jsonb;--> statement-breakpoint
ALTER TABLE "arrival_ledger" ADD COLUMN "sighted_from" integer;--> statement-breakpoint
ALTER TABLE "arrival_ledger" ADD COLUMN "sighted_from_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "read_by" text;--> statement-breakpoint
ALTER TABLE "task_note" ADD COLUMN "read_by_at" timestamp (3) with time zone;