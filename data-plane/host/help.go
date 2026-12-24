package host

import (
	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/host/internal/config"
)

const docs = "spotlight-command"

var hostHelp = help.Command{
	Path:    "host",
	Group:   true,
	Summary: "Run sandboxes for your workspace's runs and checks on this machine.",
	Usage:   []string{"spotlight host <command> [flags]"},
	Examples: []help.Example{
		{Comment: "Connect this machine and install the host as a service", Command: "spotlight host init"},
		{Command: "spotlight host status"},
		{Comment: "Build a base for the working copies of the pool or trust", Command: "spotlight host base base-v1 --line acme/delivery"},
		{Comment: "Open the dashboard for the host and the login", Command: "spotlight"},
	},
	Notes: []string{
		"Without a command, it prints this help. The service runs spotlight host serve.",
	},
	Docs: docs + "#spotlight-host",
}

var serveHelp = help.Command{
	Path:    "host serve",
	Summary: "Serve in the foreground until SIGINT or SIGTERM. The service runs it this way.",
	Usage:   []string{"spotlight host serve"},
	Exits: []help.Exit{
		{Code: 0, Means: "Stopped on SIGINT or SIGTERM."},
		{Code: 1, Means: "A configuration or runtime error."},
		{Code: 3, Means: "Spotlight refused the host. The service does not restart it."},
	},
	Docs: docs + "#spotlight-host-serve",
}

var initHelp = help.Command{
	Path:    "host init",
	Summary: "Connect this machine to Spotlight, and install the host as a service.",
	Usage: []string{
		"spotlight host init",
		"spotlight host init [--url <address>] [--token <token> | --token-stdin] [flags]",
		"spotlight host init --trust <id> --oidc-token-file <path> [flags]",
	},
	Flags: []help.Flag{
		{Name: "url", Value: "<address>", Usage: "The Spotlight address. Default: https://app.usespotlight.tech."},
		{Name: "token", Value: "<token>", Usage: "The pool's token, from the Runners page. Without it, init reads SPOTLIGHT_POOL_TOKEN."},
		{Name: "token-stdin", Usage: "Read the pool's token from stdin."},
		{Name: "trust", Value: "<id>", Usage: "A runner trust. Use it in place of --token."},
		{Name: "oidc-token-file", Value: "<path>", Usage: "The file with the OIDC token that the trust exchanges."},
		{Name: "capacity", Value: "<n>", Usage: "How many sandboxes can run at the same time. Default: 5."},
		{Name: "sandbox-memory", Value: "<size>", Usage: "The memory limit of each sandbox, such as 6g or 512m. " +
			config.NoMemoryLimit + " sets no limit. Default: the runtime's memory less " +
			config.FormatSize(config.HostHeadroom) + ", divided by the capacity."},
		{Name: "image", Value: "<image>", Usage: "The runner image for sandboxes."},
		{Name: "name", Value: "<name>", Usage: "The host's name on the Runners page."},
		{Name: "no-service", Usage: "Save the settings, but do not install the service."},
		{Name: "yes", Usage: "Ask nothing. Use the flags, the saved settings and the defaults."},
	},
	Examples: []help.Example{
		{Comment: "Pick the agents, keep their keys in Spotlight and build the image, in the terminal", Command: "spotlight host init"},
		{Command: "spotlight host init --token $POOL_TOKEN --capacity 8 --yes"},
		{Comment: "Keep the token out of the command line and the shell history", Command: "read -rs SPOTLIGHT_POOL_TOKEN && export SPOTLIGHT_POOL_TOKEN && spotlight host init"},
	},
	Notes: []string{
		"With no flags in a terminal, init logs in, makes a pull pool for this host, keeps each agent's key as a workspace secret, and builds the image with the agents. That needs a workspace admin.",
		"With flags and a terminal, and without --yes, init asks for each value that no flag gives.",
	},
	Docs: docs + "#spotlight-host-init",
}

var statusHelp = help.Command{
	Path:     "host status",
	Summary:  "Show the service, the sandboxes in use, the settings and the checks.",
	Usage:    []string{"spotlight host status [--json]"},
	Flags:    []help.Flag{{Name: "json", Usage: "Print the status as JSON."}},
	Examples: []help.Example{{Command: "spotlight host status"}},
	Docs:     docs + "#spotlight-host-status",
}

var baseHelp = help.Command{
	Path:    "host base",
	Summary: "Build a base for the working copies of the pool or trust: a snapshot of a line's checkouts, set up.",
	Usage:   []string{"spotlight host base <name> --line <team/line> [--from <base>] [--wait <duration>]"},
	Flags: []help.Flag{
		{Name: "line", Value: "<team/line>", Usage: "The line whose repositories and setup the base holds."},
		{Name: "from", Value: "<base>", Usage: "A base in the store to build on. Default: an empty working copy."},
		{Name: "wait", Value: "<duration>", Usage: "How long to wait for the build, such as 30m. Default: 2h30m."},
	},
	Examples: []help.Example{
		{Command: "spotlight host base base-v1 --line acme/delivery"},
		{Comment: "Refresh a base: build a new one from the old one, then set the new name in Terraform", Command: "spotlight host base base-v2 --line acme/delivery --from base-v1"},
	},
	Exits: []help.Exit{
		{Code: 0, Means: "The base is built."},
		{Code: 1, Means: "Spotlight refused the order, the build failed, or it did not finish within --wait."},
	},
	Notes: []string{
		"It uses this host's settings, so it needs no login. A host of the same pool or trust builds the base. The pool or trust must keep working copies in a store.",
		"When the base is built, it prints the line to set on the pool or trust in Terraform: base = \"<name>\".",
	},
	Docs: docs + "#spotlight-host-base",
}

var configHelp = help.Command{
	Path:    "host config",
	Summary: "List and change the host's settings.",
	Usage:   []string{"spotlight host config [--json]", "spotlight host config <command> [flags]"},
	Flags:   []help.Flag{{Name: "json", Usage: "Print the settings as JSON."}},
	Examples: []help.Example{
		{Command: "spotlight host config"},
		{Command: "spotlight host config set capacity=8 --now"},
	},
	Notes: []string{"Without a command, it lists the settings in the file."},
	Docs:  docs + "#spotlight-host-config",
}

var configGetHelp = help.Command{
	Path:     "host config get",
	Summary:  "Print one setting.",
	Usage:    []string{"spotlight host config get <key>"},
	Examples: []help.Example{{Command: "spotlight host config get capacity"}},
	Docs:     docs + "#spotlight-host-config",
}

var configSetHelp = help.Command{
	Path:    "host config set",
	Summary: "Change settings, and apply them to the running host.",
	Usage:   []string{"spotlight host config set <key>=<value>... [--now]", "spotlight host config set <key> --stdin [--now]"},
	Flags: []help.Flag{
		{Name: "now", Usage: "Restart at once if a setting needs a restart. Default: restart when the sandboxes finish."},
		{Name: "stdin", Usage: "Read the value of the one key from stdin, so that a secret is not in the command line."},
	},
	Examples: []help.Example{
		{Command: "spotlight host config set capacity=8"},
		{Command: "spotlight host config set sandbox-memory=6g"},
		{Command: "spotlight host config set image=ghcr.io/acme/runner:2 --now"},
		{Command: "spotlight host config set token --stdin < token.txt"},
	},
	Docs: docs + "#spotlight-host-config",
}

var configUnsetHelp = help.Command{
	Path:     "host config unset",
	Summary:  "Remove settings, so that their defaults apply.",
	Usage:    []string{"spotlight host config unset <key>... [--now]"},
	Flags:    []help.Flag{{Name: "now", Usage: "Restart at once if a setting needs a restart."}},
	Examples: []help.Example{{Command: "spotlight host config unset image"}},
	Docs:     docs + "#spotlight-host-config",
}

var configKeysHelp = help.Command{
	Path:    "host config keys",
	Summary: "List every key, and if it applies at once or at a restart.",
	Usage:   []string{"spotlight host config keys"},
	Docs:    docs + "#spotlight-host-config",
}

var startHelp = help.Command{
	Path:    "host start",
	Summary: "Start the service.",
	Usage:   []string{"spotlight host start"},
	Docs:    docs + "#spotlight-host-start-stop-and-restart",
}

var stopHelp = help.Command{
	Path:    "host stop",
	Summary: "Stop the service.",
	Usage:   []string{"spotlight host stop"},
	Notes:   []string{"Running sandboxes stop too. Saving a large workspace may take up to 4 minutes."},
	Docs:    docs + "#spotlight-host-start-stop-and-restart",
}

var reloadHelp = help.Command{
	Path:    "host reload",
	Summary: "Apply host.env, sandbox.env and egress.env without a restart.",
	Usage:   []string{"spotlight host reload"},
	Docs:    docs + "#spotlight-host-reload",
}

var restartHelp = help.Command{
	Path:    "host restart",
	Summary: "Restart the service when its running sandboxes finish.",
	Usage:   []string{"spotlight host restart [--now]"},
	Flags:   []help.Flag{{Name: "now", Usage: "Restart at once. Running sandboxes stop, and saving a large workspace may take up to 4 minutes."}},
	Docs:    docs + "#spotlight-host-start-stop-and-restart",
}

var logsHelp = help.Command{
	Path:    "host logs",
	Summary: "Show the service's log.",
	Usage:   []string{"spotlight host logs [-f] [-n <lines>]"},
	Flags: []help.Flag{
		{Name: "f", Usage: "Follow the log. --follow is the same."},
		{Name: "n", Value: "<lines>", Usage: "How many lines to show first. Default: 100."},
	},
	Examples: []help.Example{{Command: "spotlight host logs -f"}},
	Docs:     docs + "#spotlight-host-logs",
}

var updateServiceHelp = help.Command{
	Path:    "host update-service",
	Summary: "Give an installed service the stop limit of this release.",
	Usage:   []string{"spotlight host update-service"},
	Notes: []string{
		"The host then has 4 minutes to stop and save its workspaces. It does not restart. On macOS the new limit counts only once the file is loaded again: when no run works and nobody uses a sandbox in an editor, run spotlight host stop and then spotlight host start.",
		"On Linux without root, systemd may still end the host about 2 minutes after the computer starts to shut down.",
		"If the service file was edited, the command changes nothing and prints the lines to set.",
	},
	Docs: docs + "#spotlight-host-start-stop-and-restart",
}

var uninstallHelp = help.Command{
	Path:    "host uninstall",
	Summary: "Remove the service.",
	Usage:   []string{"spotlight host uninstall [--purge] [--yes]"},
	Flags: []help.Flag{
		{Name: "purge", Usage: "Also delete the settings and the state."},
		{Name: "yes", Usage: "Ask nothing. Without --purge, keep the settings and the state."},
	},
	Docs: docs + "#spotlight-host-uninstall",
}

var updateHelp = help.Command{
	Path:    "update",
	Summary: "Replace this binary with a release.",
	Usage:   []string{"spotlight update [<release>]"},
	Examples: []help.Example{
		{Comment: "Update to the release of the control plane", Command: "spotlight update"},
		{Command: "spotlight update 20261020-01"},
	},
	Notes: []string{"Default release: the release of the Spotlight that this computer's host serves. Without a host, name a release. A running host restarts on the new binary at once and keeps its running sandboxes."},
	Docs:  docs + "#spotlight-update",
}

var Commands = []help.Command{
	hostHelp, serveHelp, initHelp, statusHelp, baseHelp, configHelp, configGetHelp, configSetHelp, configUnsetHelp, configKeysHelp,
	startHelp, stopHelp, reloadHelp, restartHelp, logsHelp, updateServiceHelp, uninstallHelp, updateHelp, homeHelp,
}
