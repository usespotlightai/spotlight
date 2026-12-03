CREATE TYPE "public"."pattern_concern" AS ENUM('change', 'pull-request');--> statement-breakpoint
ALTER TABLE "pattern" ADD COLUMN "concerns" "pattern_concern";