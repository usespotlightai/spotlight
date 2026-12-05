package ssh

import (
	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/help"
)

const docs = "spotlight-command"

var urlFlag = help.Flag{Name: "url", Value: "<address>", Usage: "The Spotlight address. Default: " + credentials.URLVar + ", else the address of your one login, else " + credentials.DefaultAddress + "."}

var sshHelp = help.Command{
	Path:    "ssh",
	Group:   true,
	Summary: "Open the working copy of a task or chat in VS Code, Cursor or ssh.",
	Usage:   []string{"spotlight ssh <command> [flags]"},
	Examples: []help.Example{
		{Comment: "One time, after spotlight login", Command: "spotlight ssh setup"},
		{Comment: "Then open the working copy of a task", Command: "ssh task-<id>.<workspace>.spotlight"},
	},
	Docs: docs + "#spotlight-ssh",
}

var setupHelp = help.Command{
	Path:    "ssh setup",
	Summary: "Configure ssh to reach Spotlight sandboxes at <task-or-chat>.<workspace>.spotlight.",
	Usage:   []string{"spotlight ssh setup [--url <address>] [--editor-timeout | --no-editor-timeout] [--print]"},
	Flags: []help.Flag{
		urlFlag,
		{Name: "editor-timeout", Usage: "Set remote.SSH.connectTimeout to 600 in the VS Code and Cursor settings. Do not ask."},
		{Name: "no-editor-timeout", Usage: "Do not change the VS Code and Cursor settings. Do not ask."},
		{Name: "print", Usage: "Show the configuration. Write nothing."},
	},
	Env: []help.Flag{{Name: credentials.URLVar, Usage: "The Spotlight address, if --url is not set."}},
	Examples: []help.Example{
		{Command: "spotlight ssh setup"},
		{Comment: "Also set the editor connect timeout, without a question", Command: "spotlight ssh setup --editor-timeout"},
		{Comment: "Show the configuration first", Command: "spotlight ssh setup --print"},
	},
	Notes: []string{
		"Writes " + managedShown + " with a Host *.spotlight block, and adds Include " + managedShown + " to the top of ~/.ssh/config. Other lines in ~/.ssh/config do not change.",
		"VS Code and Cursor stop a connection that is slower than their remote.SSH.connectTimeout setting. A stopped sandbox can take minutes to start. When the setting is less than 600, setup asks to set it to 600. Comments and other settings in settings.json do not change. With no terminal and no flag, it shows the line to add.",
		"With several logins and no --url or " + credentials.URLVar + ", setup names the logins and stops.",
		"Run it again after you move the spotlight binary. It changes nothing when the configuration is current.",
	},
	Docs: docs + "#spotlight-ssh-setup",
}

var proxyHelp = help.Command{
	Path:    "ssh proxy",
	Summary: "Connect stdin and stdout to the SSH server of a sandbox. ssh runs it as the ProxyCommand.",
	Usage:   []string{"spotlight ssh proxy [--url <address>] <task-or-chat>.<workspace>.spotlight"},
	Flags:   []help.Flag{urlFlag},
	Env:     []help.Flag{{Name: credentials.URLVar, Usage: "The Spotlight address, if --url is not set."}},
	Examples: []help.Example{
		{Command: "spotlight ssh proxy task-0d6c1f9e-1b7e-4c55-9a51-1f0f6b8d2c3a.acme.spotlight"},
	},
	Notes: []string{
		"Uses the login from spotlight login. If there is no login, or the login expired, it opens the login page in the browser and waits for your approval. It writes the page and the code to stderr.",
		"If the sandbox is not running, Spotlight starts it, and the command waits until it is ready.",
		"Writes one line to stderr when the sandbox does not answer in 10 seconds, and one line if the connection fails.",
	},
	Exits: []help.Exit{
		{Code: 0, Means: "The connection closed normally."},
		{Code: 1, Means: "Spotlight refused the connection, or it closed with an error."},
		{Code: 130, Means: "Stopped on SIGINT or SIGTERM."},
	},
	Docs: docs + "#spotlight-ssh-proxy",
}

var forwardHelp = help.Command{
	Path:    "forward",
	Summary: "Open a server that an agent runs in the sandbox of a task on a port of this computer.",
	Usage:   []string{"spotlight forward [--url <address>] [--local-port <port>] <task-id> <port>"},
	Flags: []help.Flag{
		urlFlag,
		{Name: "local-port", Value: "<port>", Usage: "The port of this computer to listen on. Default: the same port, else a free one."},
	},
	Env: []help.Flag{{Name: credentials.URLVar, Usage: "The Spotlight address, if --url is not set."}},
	Examples: []help.Example{
		{Command: "spotlight forward 0d6c1f9e-1b7e-4c55-9a51-1f0f6b8d2c3a 5173"},
		{Comment: "On another port of this computer", Command: "spotlight forward --local-port 8080 0d6c1f9e-1b7e-4c55-9a51-1f0f6b8d2c3a 5173"},
	},
	Notes: []string{
		"Listens on 127.0.0.1 only. Each connection to it opens one connection to the server in the sandbox.",
		"The sandbox stays up while connections are open, for at most 12 hours.",
		"Uses the login from spotlight login. If there is no login, or the login expired, it opens the login page in the browser and waits for your approval.",
	},
	Exits: []help.Exit{
		{Code: 1, Means: "Spotlight refused the forward, or no server of the sandbox listens on the port."},
		{Code: 130, Means: "Stopped on SIGINT or SIGTERM."},
	},
	Docs: docs + "#spotlight-forward",
}

var Commands = []help.Command{sshHelp, setupHelp, proxyHelp, forwardHelp}
