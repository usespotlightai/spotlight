package session_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// A restored checkout belongs to root until it is handed over, and prepare works in it as the agent.
func TestARestoredCheckoutIsTheAgentsBeforeItIsPrepared(t *testing.T) {
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and an agent user")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}
	origin := originOnMain(t)
	root := t.TempDir()
	for _, dir := range []string{origin, root} {
		for at := filepath.Dir(dir); at != os.TempDir() && at != "/"; at = filepath.Dir(at) {
			_ = os.Chmod(at, 0o755)
		}
	}
	cloneOnMain(t, origin, root)
	// The remote is a folder here, and git reads it only for its owner.
	if out, err := exec.Command("chown", "-R", name, origin).CombinedOutput(); err != nil {
		t.Fatalf("chown: %v: %s", err, out)
	}

	written := run(t, harness(t, echoPrompt, "end_turn"), onTaskBranch(origin), func(o *runOptions) {
		o.root, o.agentUser = root, agent
	})
	if got := step(t, written, "prepare"); got == "" {
		t.Error("nothing was prepared")
	}
	info, err := os.Stat(filepath.Join(root, "web", ".git", "HEAD"))
	if err != nil {
		t.Fatal(err)
	}
	if uid := info.Sys().(*syscall.Stat_t).Uid; uid != agent.UID {
		t.Errorf("the branch was switched as %d", uid)
	}
}
