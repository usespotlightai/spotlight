package main

import (
	"fmt"
	"io"
	"os"
	"runtime"
	"strings"

	"usespotlight.ai/data-plane/agent"
	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/egress"
	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/host"
	"usespotlight.ai/data-plane/login"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/replay"
	"usespotlight.ai/data-plane/runner"
	"usespotlight.ai/data-plane/secret"
	"usespotlight.ai/data-plane/skills"
	"usespotlight.ai/data-plane/ssh"
	"usespotlight.ai/data-plane/telemetry"
)

var version = "dev"

var helpHelp = help.Command{
	Path:    "help",
	Summary: "Show help for spotlight, or for one command.",
	Usage:   []string{"spotlight help [<command>...]", "spotlight help --all"},
	Flags:   []help.Flag{{Name: "all", Usage: "List every command, in a run and outside one."}},
	Examples: []help.Example{
		{Command: "spotlight help replay check"},
		{Command: "spotlight help --all"},
	},
}

var versionHelp = help.Command{
	Path:    "version",
	Summary: "Print the release of this binary.",
	Usage:   []string{"spotlight version", "spotlight --version"},
}

var commands = help.NewRegistry(
	agent.Commands, host.Commands, replay.Commands, login.Commands, secret.Commands, skills.Commands, ssh.Commands, egress.Commands, runner.Commands,
	[]help.Command{helpHelp, versionHelp},
)

var agentSections = []help.Section{
	{Title: "Hand the task on", Paths: []string{"handover", "reply", "decide"}},
	{Title: "Tools", Paths: []string{"tools", "tools search", "tools describe", "tools call"}},
	{Title: "Team memory", Paths: []string{"recall", "remember"}},
	{Title: "Earlier work", Paths: []string{"trace", "history"}},
	{Title: "Servers", Paths: []string{"show"}},
	{Title: "Maintenance tasks", Paths: []string{"maintenance check"}},
	{Title: "Station search", Paths: []string{"candidate", "cause"}},
	{Title: "Assist sessions", Paths: []string{"submit"}},
}

var operatorSections = []help.Section{
	{Title: "Your login", Paths: []string{"login", "logout", "token"}},
	{Title: "Secrets for your runs", Paths: []string{"secret list", "secret set"}},
	{Title: "Skills for your own agents", Paths: []string{"skills add"}},
	{Title: "Open tasks in VS Code or Cursor", Paths: []string{"ssh setup", "ssh proxy"}},
	{Title: "Open servers of a task on this computer", Paths: []string{"forward"}},
	{Title: "Run agents on this computer", Paths: []string{"host init", "host", "host status", "host config", "host logs"}},
	{Title: "Check station changes", Paths: []string{"replay", "replay check"}},
	{Title: "Other", Paths: []string{"status", "update", "version", "help"}},
}

var sandboxSection = help.Section{Title: "Started by the host", Paths: []string{"runner", "egress"}}

// agentCommandPaths names each agent command this binary has, for the runner to refuse a run whose briefing needs another.
func agentCommandPaths() []string {
	paths := make([]string, 0, len(agent.Commands))
	for _, each := range agent.Commands {
		paths = append(paths, each.Path)
	}

	return paths
}

func inRun() bool {
	return os.Getenv(protocol.AgentAPIURLVar) != ""
}

func inEditorSession() bool {
	return os.Getenv(protocol.EditorSessionVar) != ""
}

const editorSessionNote = `This terminal is in the sandbox of a Spotlight task.
Run spotlight login, spotlight ssh setup and the host commands on your own computer.
Agent commands work only in a run. To see them: spotlight help --all`

const overviewNext = "For the commands: spotlight help"

func root(all bool) help.Root {
	footer := []string{"Run spotlight <command> --help for flags and examples."}

	switch {
	case all:
		sections := append(append([]help.Section{}, operatorSections...), sandboxSection)
		for _, each := range agentSections {
			sections = append(sections, help.Section{Title: each.Title + " (in a run)", Paths: each.Paths})
		}
		return help.Root{Summary: "Spotlight command line.", Sections: sections, Footer: append(footer, "Docs: "+help.DocsBase+"spotlight-command")}
	case inRun():
		return help.Root{Summary: "Commands for this Spotlight run.", Sections: agentSections, Footer: append(footer, "Docs: "+help.DocsBase+"agent-commands")}
	default:
		return help.Root{
			Summary:  "Spotlight command line: your login, editors, hosts for your runs, and replays.",
			Sections: operatorSections,
			Footer: append(footer,
				"spotlight without a command shows what is set up on this computer: your logins, editors, host and version. In a terminal, it opens them in a dashboard.",
				"Run spotlight help --all for the commands that agents use in a run.",
				"Docs: "+help.DocsBase+"spotlight-command"),
		}
	}
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, out, errs io.Writer) int {
	if len(args) == 0 && !inRun() && inEditorSession() {
		fmt.Fprintln(out, editorSessionNote)
		return 0
	}
	if len(args) == 0 && !inRun() && host.Interactive() {
		if err := host.OpenDashboard(version, nil); err != nil {
			fmt.Fprintln(errs, "spotlight:", err)
			return 1
		}
		return 0
	}
	if len(args) == 0 && !inRun() {
		if err := host.Overview(out, version); err != nil {
			fmt.Fprintln(errs, "spotlight:", err)
			return 1
		}
		fmt.Fprintln(out)
		fmt.Fprintln(out, overviewNext)
		return 0
	}
	if len(args) == 0 {
		fmt.Fprintln(out, commands.RenderRoot(root(false)))
		return 0
	}

	switch args[0] {
	case "help":
		return helpFor(args[1:], out, errs)
	case "-h", "-help", "--help":
		return helpFor(args[1:], out, errs)
	case "--version", "-v":
		args = []string{"version"}
	}

	command, rest, found := commands.Resolve(args)
	if !found {
		return unknown("", args, errs)
	}
	if help.Wanted(args) || (command.Group && len(rest) == 0) {
		return helpFor(args, out, errs)
	}
	if len(rest) > 0 && !strings.HasPrefix(rest[0], "-") && len(commands.Children(command.Path)) > 0 {
		return unknown(command.Path, rest, errs)
	}

	defer telemetry.Start(roleOf(args[0]), version).Stop()

	switch args[0] {
	case "host":
		return host.Main(args[1:], version)
	case "update":
		return host.Update(args[1:], version)
	case "status":
		return host.Home(args[1:], version)
	case "runner":
		return runner.Main(args[1:], version, agentCommandPaths())
	case "egress":
		return egress.Main(args[1:], version)
	case "replay":
		return replay.Main(args[1:], version)
	case "login":
		address, code := login.Main(args[1:], version)
		if code == 0 {
			if next := loginNext(address); next != "" {
				fmt.Fprintln(out, next)
			}
		}
		return code
	case "logout":
		return login.Logout(args[1:], version)
	case "token":
		return login.Token(args[1:], version)
	case "secret":
		return secret.Main(args[1:], version)
	case "skills":
		return skills.Main(args[1:], version)
	case "ssh":
		return ssh.Main(args[1:], version)
	case "forward":
		return ssh.Forward(args[1:], version)
	case "version":
		fmt.Fprintln(out, version)
		return 0
	default:
		return agent.Main(args)
	}
}

func helpFor(args []string, out, errs io.Writer) int {
	var words []string
	all := false
	for _, each := range args {
		switch each {
		case "--all", "-all":
			all = true
		case "-h", "-help", "--help":
		default:
			words = append(words, each)
		}
	}

	if len(words) == 0 {
		fmt.Fprintln(out, commands.RenderRoot(root(all)))
		return 0
	}

	command, rest, found := commands.Resolve(words)
	if !found {
		return unknown("", words, errs)
	}
	if command.Path == "tools call" && len(rest) > 0 && inRun() {
		if err := agent.Describe(toolOf(rest), out); err != nil {
			fmt.Fprintln(errs, err)
			return 1
		}
		return 0
	}
	if len(rest) > 0 && len(commands.Children(command.Path)) > 0 {
		return unknown(command.Path, rest, errs)
	}

	fmt.Fprintln(out, commands.Render(command))
	return 0
}

func toolOf(args []string) []string {
	var named []string
	for _, each := range args {
		if strings.HasPrefix(each, "-") || len(named) == 2 {
			break
		}
		named = append(named, each)
	}

	return named
}

func unknown(parent string, args []string, errs io.Writer) int {
	asked := strings.TrimSpace(parent + " " + args[0])
	fmt.Fprintf(errs, "spotlight: no command %q.\n", asked)

	if near := commands.Nearest(parent, args[0]); len(near) > 0 {
		fmt.Fprintf(errs, "Did you mean spotlight %s?\n", strings.Join(near, " or spotlight "))
	} else if (parent == "" || parent == "tools") && inRun() {
		if call, ok := agent.ToolCommand(args); ok {
			fmt.Fprintf(errs, "Tools are called with spotlight tools call, as in: %s\n", call)
		}
	}

	if parent == "" {
		fmt.Fprintln(errs, "Run spotlight --help for the commands.")
	} else {
		fmt.Fprintf(errs, "Run spotlight %s --help for its commands.\n", parent)
	}

	return 1
}

func loginNext(address string) string {
	if ssh.Inspect(os.Getenv, runtime.GOOS).Configured {
		return ""
	}
	return "Next: to open tasks in VS Code or Cursor, run: " + credentials.Command("spotlight ssh setup", address)
}

func roleOf(command string) string {
	switch command {
	case "host", "runner", "egress", "replay":
		return command
	case "login", "logout", "token", "secret", "skills", "ssh", "forward", "update", "status":
		return "login"
	default:
		return "agent"
	}
}
