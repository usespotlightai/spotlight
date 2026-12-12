-- An open pull request whose mergeability was never read (as one born conflicting, read only after its base moved) is read on the next pass.
UPDATE "github_pull_request" SET "mergeability_due_at" = now() WHERE "state" = 'open' AND "mergeable" IS NULL;
