-- Custom SQL migration file, put your code below! --
-- A pattern a person marked fixed in the station config becomes a dismissal by that person, from now, and its history no longer counts the hand fix as filed and merged.
UPDATE "pattern" SET
	"state" = 'dismissed',
	"route_kind" = NULL,
	"route_by" = NULL,
	"fixing_since" = NULL,
	"config_fix_merged_at" = NULL,
	"config_fix_files" = NULL,
	"config_fix_unapplied_at" = NULL,
	"config_fix_unapplied_parts" = NULL,
	"settling_runs" = NULL,
	"settling_tasks" = NULL,
	"settling_waiting_for" = NULL,
	"fix_proofs" = '[]'::jsonb,
	"dismissed_by" = "route_by",
	"dismissed_at" = now(),
	"dismissed_until" = now() + interval '90 days',
	"dismissed_reason" = NULL,
	"filed_count" = greatest("filed_count" - 1, 0),
	"merged_count" = greatest("merged_count" - 1, 0),
	"dismissed_count" = "dismissed_count" + 1,
	"version" = "version" + 1
WHERE "route_kind" = 'config';
