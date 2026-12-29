package replay

import "usespotlight.ai/data-plane/help"

const docs = "replay-command"

var replayHelp = help.Command{
	Path:    "replay",
	Group:   true,
	Summary: "Test a station configuration against its replay set.",
	Usage:   []string{"spotlight replay <command> [flags]"},
	Examples: []help.Example{
		{Command: "terraform show -json plan.out | spotlight replay check -"},
	},
	Notes: []string{
		"Spotlight keeps one replay set for each station and refreshes it from the station's runs.",
	},
	Docs: docs,
}

var checkHelp = help.Command{
	Path:    "replay check",
	Summary: "Test each station changed by a Terraform plan against its replay set.",
	Usage:   []string{"spotlight replay check <plan.json | -> [flags]"},
	Flags: []help.Flag{
		{Name: "commit", Value: "<sha>", Usage: "Commit SHA for the proposed change."},
		{Name: "pull-request", Value: "<n>", Usage: "Pull request number for the proposed change."},
		{Name: "repeats", Value: "<n>", Usage: "How many times to replay each run, 1 to 5. Default: 1."},
		{Name: "timeout", Value: "<duration>", Usage: "How long to wait for the checks. Default: 60m."},
		{Name: "every", Value: "<duration>", Usage: "How often to check progress. Default: 15s."},
		{Name: "json", Usage: "Print the report as JSON."},
	},
	Env: []help.Flag{
		{Name: urlVar, Usage: "Spotlight address. Defaults to your only signed-in account’s address, then https://app.usespotlight.tech. Required with " + tokenVar + " or " + trustVar + "."},
		{Name: tokenVar, Usage: "A workspace token that can plan."},
		{Name: trustVar, Usage: "An OIDC trust. The command exchanges the CI job's OIDC token through it."},
		{Name: "SPOTLIGHT_OIDC_TOKEN", Usage: "The OIDC token to exchange. Default: a token from GitHub Actions."},
		{Name: "GITHUB_STEP_SUMMARY", Usage: "If set, the command appends a summary to this file."},
	},
	Examples: []help.Example{
		{Comment: "In CI, after terraform plan -out=plan.out", Command: "terraform show -json plan.out | spotlight replay check -"},
		{Comment: "The newest commit of the pull request; in GitHub Actions, ${{ github.event.pull_request.head.sha }}", Command: "spotlight replay check plan.json --pull-request 42 --commit 4f7c2a9"},
		{Command: "spotlight replay check plan.json --repeats 3"},
	},
	Exits: []help.Exit{
		{Code: 0, Means: "Every station passed or is unchanged, or the plan changes no station."},
		{Code: 1, Means: "A check did not start or did not run."},
		{Code: 2, Means: "A change regressed past its threshold."},
		{Code: 3, Means: "A check is undecided, or still runs at the timeout."},
	},
	Notes: []string{
		"Each changed station is replayed on the replay set that Spotlight keeps for it.",
		"The line's replay_check sets the threshold and the ceiling.",
		"Without SPOTLIGHT_API_TOKEN or SPOTLIGHT_OIDC_TRUST, the login from spotlight login is used.",
	},
	Docs: docs + "#spotlight-replay-check",
}

var Commands = []help.Command{
	replayHelp, checkHelp,
}
