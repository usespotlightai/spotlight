package session_test

import (
	"context"
	"io"
	"log/slog"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/session"
)

// originOnMain is a remote whose default branch is main.
func originOnMain(t *testing.T) string {
	t.Helper()

	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	origin := filepath.Join(t.TempDir(), "origin")
	for _, args := range [][]string{
		{"init", "--quiet", "--initial-branch", "main", origin},
		{"-C", origin, "-c", "user.name=Someone", "-c", "user.email=someone@example.com", "commit", "--quiet", "--allow-empty", "--message", "start"},
	} {
		if output, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	return origin
}

// cloneOnMain puts the checkout web in root on main, as a base or an image holds it.
func cloneOnMain(t *testing.T, origin, root string) {
	t.Helper()

	if output, err := exec.Command("git", "clone", "--quiet", origin, filepath.Join(root, "web")).CombinedOutput(); err != nil {
		t.Fatalf("clone: %v: %s", err, output)
	}
}

const echoPrompt = `output = msg.params.prompt[0].text;`

const lastRunNote = "The last run left web on the branch main."

func onTaskBranch(origin string) func(*runOptions) {
	return func(o *runOptions) {
		o.controlPlane = "http://127.0.0.1:1"
		o.checkouts = []protocol.Checkout{{Remote: origin, Path: "web", Branch: "spotlight/task-1"}}
	}
}

func inSandbox(sandbox *session.Sandbox, root string, archives *archives, host *session.HostWorkingCopy) func(*runOptions) {
	return func(o *runOptions) {
		o.sandbox = sandbox
		inStore(archives, root, host)(o)
	}
}

func openSandbox(t *testing.T, root string, archives *archives, host *session.HostWorkingCopy) *session.Sandbox {
	t.Helper()

	sandbox := session.NewSandbox()
	err := sandbox.Open(context.Background(), session.SandboxOptions{
		Workspace:   root,
		Archives:    &sandboxArchives{archives: archives},
		Log:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		WorkingCopy: host,
	})
	if err != nil {
		t.Fatal(err)
	}
	return sandbox
}

func wantFreshSwitch(t *testing.T, written *journal) {
	t.Helper()

	if got := step(t, written, "prepare"); !strings.Contains(got, "switched web to spotlight/task-1 from main") || strings.Contains(got, "last run") {
		t.Errorf("prepare said %q", got)
	}
	if got := agentOutput(t, written); strings.Contains(got, lastRunNote) {
		t.Errorf("the agent heard %q", got)
	}
}

func wantLastRunSwitch(t *testing.T, written *journal) {
	t.Helper()

	if got := step(t, written, "prepare"); !strings.Contains(got, "switched web back to spotlight/task-1 from main, where the last run left it") {
		t.Errorf("prepare said %q", got)
	}
	if got := agentOutput(t, written); !strings.Contains(got, lastRunNote) {
		t.Errorf("the agent heard %q", got)
	}
}

func TestATasksFirstRunFromABaseSwitchesToItsBranchWithoutALastRunNote(t *testing.T) {
	origin := originOnMain(t)
	root := t.TempDir()
	cloneOnMain(t, origin, root)

	written := run(t, harness(t, echoPrompt, "end_turn"),
		inStore(newArchives(t), root, &session.HostWorkingCopy{Store: store, Base: "line-base", Host: &hostSnapshots{}}),
		onTaskBranch(origin))

	wantFreshSwitch(t, written)
}

func TestATasksFirstRunInASandboxOpenedFromABaseSwitchesWithoutALastRunNote(t *testing.T) {
	origin := originOnMain(t)
	root := t.TempDir()
	cloneOnMain(t, origin, root)
	archives := newArchives(t)
	host := &session.HostWorkingCopy{Store: store, Base: "line-base", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, host)

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, host), onTaskBranch(origin))

	wantFreshSwitch(t, written)
}

func TestASandboxThatStartsAfreshSwitchesWithoutALastRunNote(t *testing.T) {
	origin := originOnMain(t)
	archives := newArchives(t)
	run(t, harness(t, `output = "kept";`, "end_turn"),
		inStore(archives, t.TempDir(), &session.HostWorkingCopy{Store: store, Host: &hostSnapshots{}}))

	root := t.TempDir()
	cloneOnMain(t, origin, root)
	unopened := &session.HostWorkingCopy{Store: store, Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, unopened)

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, unopened), onTaskBranch(origin))

	wantFreshSwitch(t, written)
}

func TestASandboxOpenedFromTheLastRunsArchiveSaysWhereItLeftACheckout(t *testing.T) {
	origin := originOnMain(t)
	archives := newArchives(t)
	run(t, harness(t, `execSync("git -C web switch --quiet main"); output = "left";`, "end_turn"), func(o *runOptions) {
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	}, onTaskBranch(origin))

	root := t.TempDir()
	sandbox := openSandbox(t, root, archives, nil)

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, nil), onTaskBranch(origin))

	wantLastRunSwitch(t, written)
}

func TestAWarmSandboxsFirstRunSwitchesWithoutALastRunNote(t *testing.T) {
	origin := originOnMain(t)
	mirrors := t.TempDir()
	if output, err := exec.Command("git", "clone", "--quiet", "--bare", origin, filepath.Join(mirrors, "web.git")).CombinedOutput(); err != nil {
		t.Fatalf("mirror: %v: %s", err, output)
	}
	root := t.TempDir()
	archives := newArchives(t)
	sandbox := openSandbox(t, root, archives, nil)
	if err := sandbox.Warm(context.Background(), protocol.WarmSandbox{Line: "line_1", Checkouts: []protocol.WarmCheckout{{Path: "web"}}},
		session.WarmOptions{Mirrors: mirrors, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}); err != nil {
		t.Fatal(err)
	}

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, nil), onTaskBranch(origin))

	wantFreshSwitch(t, written)
}

func TestARunThatFailedBeforePrepareLeavesTheNextRunNoLastRunNote(t *testing.T) {
	origin := originOnMain(t)
	root := t.TempDir()
	cloneOnMain(t, origin, root)
	archives := newArchives(t)
	sandbox := openSandbox(t, root, archives, nil)

	run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, nil), onTaskBranch(origin), func(o *runOptions) {
		o.controlPlane = ""
		o.wantErr = true
	})
	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, nil), onTaskBranch(origin))

	wantFreshSwitch(t, written)
}

func TestANextRunInTheSandboxSaysWhereTheLastRunLeftACheckout(t *testing.T) {
	origin := originOnMain(t)
	sandbox := session.NewSandbox()
	root := t.TempDir()
	same := func(o *runOptions) {
		o.sandbox = sandbox
		o.root = root
	}

	run(t, harness(t, `execSync("git -C web switch --quiet main"); output = "left";`, "end_turn"), same, onTaskBranch(origin))
	next := run(t, harness(t, echoPrompt, "end_turn"), same, onTaskBranch(origin))

	wantLastRunSwitch(t, next)
}
