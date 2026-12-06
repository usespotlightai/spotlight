ALTER TABLE "pattern" ADD COLUMN "linked_to" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "link_reason" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "linked_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "separated_from" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "merges" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_link_whole" CHECK (("pattern"."linked_to" is null) = ("pattern"."link_reason" is null) and ("pattern"."linked_to" is null) = ("pattern"."linked_at" is null) and ("pattern"."linked_to" is null or "pattern"."linked_to" <> "pattern"."id"));