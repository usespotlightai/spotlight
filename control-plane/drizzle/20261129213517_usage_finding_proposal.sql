-- Custom SQL migration file, put your code below! --
UPDATE "pattern" SET "finding" = jsonb_set("finding", '{proposal}', 'null'::jsonb) WHERE "finding" IS NOT NULL AND NOT ("finding" ? 'proposal');
