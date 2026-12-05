package runner

import "usespotlight.ai/data-plane/help"

var runnerHelp = help.Command{
	Path:    "runner",
	Summary: "Do the runs and checks that the host delivers into this sandbox. The host starts it.",
	Usage:   []string{"spotlight runner", "spotlight runner harnesses <json>", "spotlight runner ssh", "spotlight runner dial <port>"},
	Notes:   []string{"spotlight runner ssh answers one SSH connection on stdin and stdout, as the agent user, in the workspace.", "spotlight runner dial <port> connects stdin and stdout to a server that listens on the port in this sandbox."},
	Docs:    "spotlight-command#spotlight-runner",
}

var Commands = []help.Command{runnerHelp}
