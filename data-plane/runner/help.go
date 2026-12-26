package runner

import "usespotlight.ai/data-plane/help"

var runnerHelp = help.Command{
	Path:    "runner",
	Summary: "Run jobs and checks assigned to this sandbox. The host starts this command.",
	Usage:   []string{"spotlight runner", "spotlight runner harnesses <json>", "spotlight runner ssh", "spotlight runner dial <port>"},
	Notes:   []string{"spotlight runner ssh answers one SSH connection on stdin and stdout, as the agent user, in the workspace.", "spotlight runner dial <port> connects stdin and stdout to a server that listens on the port in this sandbox."},
	Docs:    "spotlight-command#spotlight-runner",
}

var Commands = []help.Command{runnerHelp}
