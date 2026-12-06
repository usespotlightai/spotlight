UPDATE "configuration_change" SET "as_code" = true
WHERE "actor" <> 'spotlight'
  AND "resource" NOT IN ('workspace-token', 'terraform-state')
  AND "client" <> 'web'
  AND "client" NOT LIKE 'cli/%';
