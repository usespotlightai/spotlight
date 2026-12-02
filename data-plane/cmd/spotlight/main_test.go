package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/credentials"
	"usespotlight.ai/data-plane/help"
	"usespotlight.ai/data-plane/protocol"
)

func outsideARun(t *testing.T) {
	t.Setenv(protocol.AgentAPIURLVar, "")
	t.Setenv(protocol.AgentAPITokenVar, "")
	t.Setenv(protocol.EditorSessionVar, "")
}

func inARun(t *testing.T, manifest string) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path != strings.TrimSuffix(protocol.AgentAPIToolsPath, "/") {
			http.NotFound(writer, request)
			return
		}
		writer.Write([]byte(manifest))
	}))
	t.Cleanup(server.Close)

	t.Setenv(protocol.AgentAPIURLVar, server.URL)
	t.Setenv(protocol.AgentAPITokenVar, "token")
}

func ran(args ...string) (int, string, string) {
	var out, errs bytes.Buffer
	code := run(args, &out, &errs)

	return code, out.String(), errs.String()
}

func TestEveryListedCommandIsKnown(t *testing.T) {
	for _, group := range [][]help.Section{operatorSections, agentSections, {sandboxSection}} {
		for _, section := range group {
			for _, path := range section.Paths {
				if _, ok := commands.Command(path); !ok {
					t.Errorf("section %q lists %q, which has no help", section.Title, path)
				}
			}
		}
	}
}

func TestEveryCommandHasASummaryAndUsage(t *testing.T) {
	for _, args := range [][]string{{"handover"}, {"tools", "call"}, {"host", "config", "set"}, {"replay", "check"}, {"login"}, {"ssh", "setup"}, {"ssh", "proxy"}, {"egress", "serve"}} {
		command, rest, found := commands.Resolve(args)
		if !found || len(rest) > 0 || command.Summary == "" || len(command.Usage) == 0 {
			t.Errorf("%q resolved to %+v, rest %q", args, command, rest)
		}
	}
}

func onAComputer(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv(credentials.DirVar, filepath.Join(home, "spotlight"))
	t.Setenv("SPOTLIGHT_HOST_CONFIG", filepath.Join(home, "host.env"))
	return home
}

func TestBareSpotlightShowsWhatIsSetUpOnThisComputer(t *testing.T) {
	outsideARun(t)
	onAComputer(t)
	saved, err := credentials.Saved(os.Getenv)
	if err != nil {
		t.Fatal(err)
	}
	if err := saved.Put("https://app.dev.example.com", credentials.Login{Token: "token", User: "person@example.com"}); err != nil {
		t.Fatal(err)
	}
	if err := saved.Save(); err != nil {
		t.Fatal(err)
	}

	code, out, errs := ran()
	if code != 0 {
		t.Fatalf("exit %d, printed\n%s%s", code, out, errs)
	}
	for _, want := range []string{
		"Logged in to https://app.dev.example.com as person@example.com.",
		"This computer has no host.",
		"spotlight " + version + " is installed.",
		"\n\nFor the commands: spotlight help\n",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("printed\n%s\nwant %q", out, want)
		}
	}
	if strings.Contains(out, "Usage") || strings.Contains(out, "host init  ") {
		t.Errorf("printed the commands:\n%s", out)
	}
}

func TestBareSpotlightOnAComputerWithNothingSetUp(t *testing.T) {
	outsideARun(t)
	onAComputer(t)

	code, out, errs := ran()
	if code != 0 || !strings.Contains(out, "Not logged in.") || !strings.HasSuffix(out, "For the commands: spotlight help\n") {
		t.Fatalf("exit %d, printed\n%s%s", code, out, errs)
	}
}

func TestHelpListsThePersonsCommands(t *testing.T) {
	outsideARun(t)

	code, out, _ := ran("help")
	if code != 0 || !strings.Contains(out, "host init") || !strings.Contains(out, "token") || strings.Contains(out, "handover") {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
	if !strings.Contains(out, "spotlight help --all") {
		t.Errorf("printed\n%s\nwant it to name help --all", out)
	}
}

func TestHelpInARunListsTheAgentsCommands(t *testing.T) {
	inARun(t, `[]`)

	code, out, _ := ran("--help")
	if code != 0 || !strings.Contains(out, "handover") || !strings.Contains(out, "tools call") || strings.Contains(out, "host init") {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
}

func TestHelpAllListsEveryCommand(t *testing.T) {
	outsideARun(t)

	_, out, _ := ran("help", "--all")
	for _, want := range []string{"host init", "replay check", "runner", "handover", "Tools (in a run):"} {
		if !strings.Contains(out, want) {
			t.Errorf("printed\n%s\nwant it to list %q", out, want)
		}
	}
}

func TestEveryFormOfHelpPrintsTheSameCommandHelp(t *testing.T) {
	outsideARun(t)

	_, want, _ := ran("replay", "check", "--help")
	if !strings.Contains(want, "Exit codes:") {
		t.Fatalf("printed\n%s", want)
	}
	for _, args := range [][]string{{"help", "replay", "check"}, {"replay", "check", "-h"}, {"replay", "check", "plan.json", "--help"}} {
		if code, out, _ := ran(args...); code != 0 || out != want {
			t.Errorf("%q: exit %d, printed\n%s", args, code, out)
		}
	}
}

func TestAGroupWithoutACommandPrintsItsHelp(t *testing.T) {
	outsideARun(t)

	code, out, _ := ran("replay")
	if code != 0 || !strings.Contains(out, "Commands:\n  check") {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
	for _, removed := range []string{"propose", "candidates", "show", "set", "start", "status", "watch", "stop"} {
		if strings.Contains(out, "\n  "+removed+" ") {
			t.Errorf("replay help lists %s:\n%s", removed, out)
		}
	}
}

func TestSuggestsTheCommandNearATypo(t *testing.T) {
	outsideARun(t)

	code, _, errs := ran("replay", "chek", "plan.json")
	if code != 1 || !strings.Contains(errs, `no command "replay chek"`) || !strings.Contains(errs, "Did you mean spotlight replay check?") {
		t.Fatalf("exit %d, said\n%s", code, errs)
	}
}

func TestPointsAToolTypedAsACommandToToolsCall(t *testing.T) {
	inARun(t, `[{"name": "linear.comment", "description": "Comment on the issue."}]`)

	code, _, errs := ran("linear", "comment", "--body", "Done.")
	if code != 1 || !strings.Contains(errs, "Tools are called with spotlight tools call, as in: spotlight tools call linear.comment") {
		t.Fatalf("exit %d, said\n%s", code, errs)
	}
}

func TestPointsAToolAfterToolsToToolsCall(t *testing.T) {
	inARun(t, `[{"name": "linear.comment", "description": "Comment on the issue."}]`)

	code, _, errs := ran("tools", "linear.comment", "--body", "Done.")
	if code != 1 || !strings.Contains(errs, "as in: spotlight tools call linear.comment") {
		t.Fatalf("exit %d, said\n%s", code, errs)
	}
}

func TestHelpForAToolCallDescribesTheTool(t *testing.T) {
	inARun(t, `[{"name": "linear.comment", "description": "Comment on the issue."}]`)

	code, out, _ := ran("tools", "call", "linear.comment", "--help")
	if code != 0 || !strings.Contains(out, "Comment on the issue.") || !strings.Contains(out, "spotlight tools call linear.comment") {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
}

func TestPrintsTheVersion(t *testing.T) {
	for _, args := range [][]string{{"version"}, {"--version"}} {
		if code, out, _ := ran(args...); code != 0 || out != "dev\n" {
			t.Errorf("%q: exit %d, printed %q", args, code, out)
		}
	}
}

func TestBareSpotlightInAnEditorSessionSaysWhereItIs(t *testing.T) {
	outsideARun(t)
	t.Setenv(protocol.EditorSessionVar, "1")

	code, out, _ := ran()
	if code != 0 || out != editorSessionNote+"\n" {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
}

func TestHostInARunPrintsItsHelp(t *testing.T) {
	inARun(t, `[]`)

	code, out, _ := ran("host")
	if code != 0 || !strings.Contains(out, "spotlight host init") {
		t.Fatalf("exit %d, printed\n%s", code, out)
	}
}

func TestHandsTheRunnerTheAgentCommandsThisBinaryHas(t *testing.T) {
	if !slices.Contains(agentCommandPaths(), "maintenance check") {
		t.Errorf("agent commands %q lack maintenance check", agentCommandPaths())
	}
}
