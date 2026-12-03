-- Custom SQL migration file, put your code below! --
-- Corrections about a repository were given to the run they were said during; each goes to the run that wrote what it is about once Spotlight attributes it.
INSERT INTO "unattributed_correction" ("correction_id")
SELECT "id" FROM "correction" WHERE "repository" IS NOT NULL;
