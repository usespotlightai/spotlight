package skills

import "usespotlight.ai/data-plane/help"

const docs = "spotlight-command"

var skillsHelp = help.Command{
	Path:    "skills",
	Group:   true,
	Summary: "Install Spotlight skills for agents on this computer.",
	Usage:   []string{"spotlight skills <command> [flags]"},
	Examples: []help.Example{
		{Command: "spotlight skills add setup"},
	},
	Docs: docs + "#spotlight-skills",
}

var addHelp = help.Command{
	Path:    "skills add",
	Summary: "Add a Spotlight skill to this repository for Claude Code, Codex and other compatible agents.",
	Usage:   []string{"spotlight skills add <name> [--url <address>]"},
	Flags: []help.Flag{
		{Name: "url", Value: "<address>", Usage: "Spotlight address. Defaults to " + urlVar + ", then your only signed-in account’s address, then " + defaultAddress + "."},
	},
	Env: []help.Flag{{Name: urlVar, Usage: "The Spotlight address, if --url is not set."}},
	Examples: []help.Example{
		{Comment: "Set up the team's configuration as code. Then ask your agent: /spotlight-setup", Command: "spotlight skills add setup"},
	},
	Exits: []help.Exit{
		{Code: 0, Means: "The skill is written."},
		{Code: 1, Means: "Nothing is written. The error says why."},
	},
	Notes: []string{
		"It writes the skill to .claude/skills/spotlight-<name>/ and .agents/skills/spotlight-<name>/ at the top of the git repository, else in this folder. It replaces the files of an earlier add.",
		"Skills: setup.",
	},
	Docs: docs + "#spotlight-skills-add",
}

var Commands = []help.Command{skillsHelp, addHelp}
