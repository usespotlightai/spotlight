-- R11-P3-30: send-backs of the last 30 days with no cause are read again by commit order.
INSERT INTO "cause_unread_correction" ("correction_id") SELECT "id" FROM "correction" WHERE "source" IN ('agent-review', 'review-comment', 'sent-back', 'held') AND "outside_cause" IS NULL AND "at" > now() - interval '30 days' ON CONFLICT ("correction_id") DO NOTHING;
