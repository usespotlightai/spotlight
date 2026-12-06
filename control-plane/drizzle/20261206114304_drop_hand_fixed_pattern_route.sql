ALTER TABLE "pattern" DROP CONSTRAINT "pattern_route_by_of_config";--> statement-breakpoint
ALTER TABLE "pattern" DROP CONSTRAINT "pattern_config_fix_while_fixing";--> statement-breakpoint
ALTER TABLE "pattern" ALTER COLUMN "route_kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."pattern_route";--> statement-breakpoint
CREATE TYPE "public"."pattern_route" AS ENUM('task', 'search', 'memory', 'team', 'memory-change');--> statement-breakpoint
ALTER TABLE "pattern" ALTER COLUMN "route_kind" SET DATA TYPE "public"."pattern_route" USING "route_kind"::"public"."pattern_route";--> statement-breakpoint
ALTER TABLE "pattern" DROP COLUMN "route_by";--> statement-breakpoint
ALTER TABLE "pattern" ADD CONSTRAINT "pattern_config_fix_while_fixing" CHECK (("pattern"."config_fix_files" is null or "pattern"."config_fix_merged_at" is not null) and ("pattern"."config_fix_unapplied_parts" is null or ("pattern"."config_fix_unapplied_at" is not null and "pattern"."config_fix_files" is not null)) and ("pattern"."config_fix_unapplied_at" is null or "pattern"."config_fix_merged_at" is not null) and ("pattern"."config_fix_merged_at" is null or ("pattern"."config_fix_unapplied_at" is null and "pattern"."state" = 'fixing' and "pattern"."route_kind"::text in ('task', 'search')) or ("pattern"."config_fix_unapplied_at" is not null and "pattern"."state" = 'surfaced')));