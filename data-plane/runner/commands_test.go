package runner

import (
	"errors"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

var has = []string{"handover", "tools", "tools call", "maintenance", "maintenance check"}

func TestRefusesARunWhoseBriefingNeedsACommandThisCLILacks(t *testing.T) {
	run := protocol.Run{ID: "run_1", Spec: protocol.Spec{AgentCommands: []string{"maintenance check", "maintenance replay"}}}

	err := runner{release: "v0.4.0", agentCommands: has}.unreadyFor(run)

	if err == nil {
		t.Fatal("the run would start without a command its briefing needs")
	}
	for _, want := range []string{"release v0.4.0", "`spotlight maintenance replay`", "older than Spotlight", "Update or rebuild the runner image"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("%q does not say %q", err, want)
		}
	}
	if strings.Contains(err.Error(), "maintenance check`") {
		t.Errorf("%q names a command this CLI has", err)
	}
}

func TestStartsARunWhoseCommandsThisCLIHas(t *testing.T) {
	run := protocol.Run{ID: "run_1", Spec: protocol.Spec{AgentCommands: []string{"maintenance check"}}}

	if err := (runner{release: "dev", agentCommands: has}).unreadyFor(run); err != nil {
		t.Errorf("refused a run this CLI can do: %v", err)
	}
	if err := (runner{release: "dev", agentCommands: has}).unreadyFor(protocol.Run{ID: "run_2"}); err != nil {
		t.Errorf("refused a run that needs no command: %v", err)
	}
}

func TestKeepsAnEarlierReasonTheRunnerIsNotReady(t *testing.T) {
	proxy := errors.New("the local proxy did not open")
	run := protocol.Run{ID: "run_1", Spec: protocol.Spec{AgentCommands: []string{"maintenance replay"}}}

	if err := (runner{unready: proxy}).unreadyFor(run); !errors.Is(err, proxy) {
		t.Errorf("unready %v, want %v", err, proxy)
	}
}

func TestNamesTheAgentCommandsItLacks(t *testing.T) {
	lacking := lackingOf([]string{"maintenance check", " tools  call ", "maintenance replay", "handover"}, has)

	if len(lacking) != 1 || lacking[0] != "maintenance replay" {
		t.Errorf("lacking %q, want only maintenance replay", lacking)
	}
	if lacking := lackingOf(nil, has); len(lacking) != 0 {
		t.Errorf("lacking %q for a run that needs none", lacking)
	}
}
