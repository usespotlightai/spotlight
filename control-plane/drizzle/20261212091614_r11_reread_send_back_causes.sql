ALTER TABLE "cause_unread_correction" ADD COLUMN "unknown_reads" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cause_unread_correction" ADD COLUMN "unknown_since" timestamp (3) with time zone;--> statement-breakpoint
-- R11-P3-30: reviews, send-backs and holds of the last 30 days with no cause are read again by commit order. Due in 30 minutes, so code still running from before this deploy does not read them by its older rule.
INSERT INTO "cause_unread_correction" ("correction_id", "due_at") SELECT "id", now() + interval '30 minutes' FROM "correction" WHERE "source" IN ('agent-review', 'review-comment', 'sent-back', 'held') AND "outside_cause" IS NULL AND "at" > now() - interval '30 days' ON CONFLICT ("correction_id") DO NOTHING;
