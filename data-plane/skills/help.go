package skills

import "usespotlight.ai/data-plane/help"

const docs = "spotlight-command"

var skillsHelp = help.Command{
	Path:    "skills",
	Group:   true,
	Summary: "Add Spotlight's skills to the agents on this computer.",
	Usage:   []string{"spotlight skills <command> [flags]"},
	Examples: []help.Example{
		{Command: "spotlight skills add setup"},
	},
	Docs: docs + "#spotlight-skills",
}

var addHelp = help.Command{
	Path:    "skills add",
	Summary: "Write a Spotlight skill into this repository, for Claude Code, Codex and other agents that read skills.",
	Usage:   []string{"spotlight skills add <name> [--url <address>]"},
	Flags: []help.Flag{
		{Name: "url", Value: "<address>", Usage: "The Spotlight address. Default: " + urlVar + ", else the address of your one login, else " + defaultAddress + "."},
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
