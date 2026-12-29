package secret

import "usespotlight.ai/data-plane/help"

const docs = "spotlight-command"

var urlFlag = help.Flag{Name: "url", Value: "<address>", Usage: "Spotlight address. Defaults to " + urlVar + " or the address of your only signed-in account."}

var workspaceFlag = help.Flag{Name: "workspace", Value: "<slug>", Usage: "Workspace slug. Defaults to " + workspaceVar + " or your only workspace."}

var env = []help.Flag{
	{Name: urlVar, Usage: "The Spotlight address, if --url is not set."},
	{Name: workspaceVar, Usage: "The workspace slug, if --workspace is not set."},
	{Name: tokenVar, Usage: "Workspace token with the secrets scope. Defaults to your signed-in account."},
}

var secretHelp = help.Command{
	Path:    "secret",
	Group:   true,
	Summary: "View workspace secrets and set values that Terraform doesn’t manage.",
	Usage:   []string{"spotlight secret <command> [flags]"},
	Examples: []help.Example{
		{Command: "spotlight secret list"},
		{Command: "spotlight secret set STAGING_LOGIN_PASSWORD"},
	},
	Docs: docs + "#spotlight-secret",
}

var listHelp = help.Command{
	Path:    "secret list",
	Summary: "List workspace secrets, their sources and the hosts that receive them.",
	Usage:   []string{"spotlight secret list [--workspace <slug>] [--url <address>]"},
	Flags:   []help.Flag{workspaceFlag, urlFlag},
	Env:     env,
	Examples: []help.Example{
		{Command: "spotlight secret list"},
	},
	Notes: []string{"It never shows a value. A run that needs a secret without a value fails. Start the run again after you set the value."},
	Docs:  docs + "#spotlight-secret-list",
}

var setHelp = help.Command{
	Path:    "secret set",
	Summary: "Set a secret’s value. Spotlight encrypts it and sends it to the configured hosts. With sandbox = \"env\", Spotlight also makes it available in sandboxes whose harness profile lists it in env.",
	Usage:   []string{"spotlight secret set <NAME> [--workspace <slug>] [--url <address>]"},
	Flags:   []help.Flag{workspaceFlag, urlFlag},
	Env:     env,
	Examples: []help.Example{
		{Comment: "Type the value. The terminal does not show it", Command: "spotlight secret set STAGING_LOGIN_PASSWORD"},
		{Comment: "Read the value from another command", Command: "op read op://staging/login/password | spotlight secret set STAGING_LOGIN_PASSWORD"},
	},
	Exits: []help.Exit{
		{Code: 0, Means: "Spotlight stores the new value."},
		{Code: 1, Means: "Spotlight did not store the value. The error says why."},
	},
	Notes: []string{
		"The value comes from stdin, never from an argument, so it stays out of your shell history. One newline at its end is removed.",
		"Terraform defines the secret first. Spotlight refuses a value while Terraform sets it with value_wo_version.",
	},
	Docs: docs + "#spotlight-secret-set",
}

var Commands = []help.Command{secretHelp, listHelp, setHelp}
