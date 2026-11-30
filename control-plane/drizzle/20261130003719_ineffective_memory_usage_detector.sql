ALTER TYPE "public"."pattern_route" ADD VALUE 'memory-change';--> statement-breakpoint
ALTER TYPE "public"."pattern_type" ADD VALUE 'memory';--> statement-breakpoint
ALTER TYPE "public"."usage_detector" ADD VALUE 'ineffective-memory';--> statement-breakpoint
ALTER TYPE "public"."memory_upkeep_finding" ADD VALUE 'no-effect' BEFORE 'overlap';--> statement-breakpoint
ALTER TYPE "public"."memory_upkeep_proposal_state" ADD VALUE 'applied' BEFORE 'rejected';--> statement-breakpoint
ALTER TABLE "pattern" DROP CONSTRAINT "pattern_settling_while_fixing";--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "route_upkeep_id" text;--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_settling_while_fixing" CHECK (("pattern"."settling_runs" is null) = ("pattern"."settling_waiting_for" is null) and ("pattern"."settling_runs" is not null) = ("pattern"."source" = 'usage' and "pattern"."state" = 'fixing' and "pattern"."detector"::text <> 'ineffective-memory') and ("pattern"."settling_runs" is null or "pattern"."settling_runs" >= 0));