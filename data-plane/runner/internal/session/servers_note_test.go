package session

import (
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func keptServer(port int, label string, listening bool, command ...string) KeptServer {
	return KeptServer{
		KeptServer: protocol.KeptServer{
			SandboxPort: protocol.SandboxPort{Port: port, Command: command, Cwd: "/workspace/web"},
			Label:       label,
		},
		Listening: listening,
	}
}

func TestTellsTheAgentWhichServersStillRunAndWhichStopped(t *testing.T) {
	note := serversNote([]KeptServer{
		keptServer(5173, "Web app", true, "npm", "run", "dev"),
		keptServer(6006, "", false, "npx", "storybook", "dev"),
	})

	for _, want := range []string{
		"still run in your sandbox: Web app on port 5173 (`npm run dev` in /workspace/web).",
		"stopped: a server on port 6006 (`npx storybook dev` in /workspace/web).",
	} {
		if !strings.Contains(note, want) {
			t.Errorf("the note lacks %q:\n%s", want, note)
		}
	}
}

func TestSaysThatTheCommandOfAServerWasNotKept(t *testing.T) {
	note := serversNote([]KeptServer{keptServer(6006, "Docs", false)})

	want := "stopped: Docs on port 6006 (command not kept, for example because it was too long, in /workspace/web)."
	if !strings.Contains(note, want) {
		t.Errorf("the note lacks %q:\n%s", want, note)
	}
}

func TestSaysNothingOfServersInASandboxThatKeptNone(t *testing.T) {
	if note := serversNote(nil); note != "" {
		t.Errorf("note %q", note)
	}
}
