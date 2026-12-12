-- Custom SQL migration file, put your code below! --
-- A slow-setup pattern is about the code since #1339, so it files a task. One no route holds (watching, surfaced or dismissed) takes the new type where it stands.
UPDATE "pattern" SET
	"type" = 'codebase',
	"version" = "version" + 1
WHERE "source" = 'usage' AND "detector" = 'slow-setup' AND "type" = 'process' AND "route_kind" IS NULL;--> statement-breakpoint
-- One the team is filing or fixing cannot go to a task it never had, so it surfaces again and files a task by the new rule.
UPDATE "pattern" SET
	"type" = 'codebase',
	"state" = 'surfaced',
	"route_kind" = NULL,
	"fixing_since" = NULL,
	"settling_runs" = NULL,
	"settling_tasks" = NULL,
	"settling_waiting_for" = NULL,
	"fix_proofs" = '[]'::jsonb,
	"version" = "version" + 1
WHERE "source" = 'usage' AND "detector" = 'slow-setup' AND "type" = 'process' AND "route_kind" = 'team' AND "state" IN ('filed', 'fixing');--> statement-breakpoint
-- One the team resolved has no task to keep as its route, so it goes back to watching: it surfaces again only if the runs still show slow setup.
UPDATE "pattern" SET
	"type" = 'codebase',
	"state" = 'watching',
	"surfaced_at" = NULL,
	"route_kind" = NULL,
	"fixing_since" = NULL,
	"settling_runs" = NULL,
	"settling_tasks" = NULL,
	"settling_waiting_for" = NULL,
	"fix_proofs" = '[]'::jsonb,
	"version" = "version" + 1
WHERE "source" = 'usage' AND "detector" = 'slow-setup' AND "type" = 'process' AND "route_kind" = 'team' AND "state" = 'resolved';
