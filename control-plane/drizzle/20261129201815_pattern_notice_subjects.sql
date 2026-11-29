-- Custom SQL migration file, put your code below! --
UPDATE "notice" SET "subject" = 'pattern ' || substr("subject", length('correction-pattern ') + 1) WHERE "form" = 'pattern' AND "resolved_at" IS NULL AND "subject" LIKE 'correction-pattern %';
