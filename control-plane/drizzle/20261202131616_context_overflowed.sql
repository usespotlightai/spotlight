ALTER TABLE "run_fact" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run_record" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "run_usage" ADD COLUMN "context_overflowed" boolean DEFAULT false NOT NULL;