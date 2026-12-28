package session_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/session"
)

// loggingGit puts a git first in the path that writes down who runs it, and where.
func loggingGit(t *testing.T) func() string {
	t.Helper()
	real, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is not installed")
	}
	dir := t.TempDir()
	reachableByAll(t, dir)
	log := filepath.Join(dir, "log")
	if err := os.WriteFile(log, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(log, 0o666); err != nil {
		t.Fatal(err)
	}
	script := fmt.Sprintf("#!/bin/sh\necho \"$(id -u) in $(pwd): $*\" >> '%s'\nexec '%s' \"$@\"\n", log, real)
	if err := os.WriteFile(filepath.Join(dir, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	return func() string {
		said, err := os.ReadFile(log)
		if err != nil {
			t.Fatal(err)
		}
		return string(said)
	}
}

func reachableByAll(t *testing.T, dirs ...string) {
	t.Helper()
	for _, dir := range dirs {
		for at := dir; at != filepath.Clean(os.TempDir()) && at != "/"; at = filepath.Dir(at) {
			if err := os.Chmod(at, 0o755); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func imagesAgent(t *testing.T) *account.User {
	t.Helper()
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and an agent user")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}
	return agent
}

func onlyTheAgentIn(t *testing.T, workspace string, agent *account.User, said string) {
	t.Helper()
	worked := 0
	for _, line := range strings.Split(strings.TrimSpace(said), "\n") {
		if !strings.Contains(line, workspace) {
			continue
		}
		worked++
		if !strings.HasPrefix(line, fmt.Sprintf("%d in ", agent.UID)) {
			t.Errorf("git worked in the workspace as another user: %s", line)
		}
	}
	if worked == 0 {
		t.Errorf("no git worked in the workspace:\n%s", said)
	}
}

func TestEveryGitInTheWorkspaceRunsAsTheAgent(t *testing.T) {
	agent := imagesAgent(t)
	settings := filepath.Join(t.TempDir(), "gitconfig")
	if err := os.WriteFile(settings, []byte("[safe]\n\tdirectory = *\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	reachableByAll(t, filepath.Dir(settings))
	t.Setenv("GIT_CONFIG_SYSTEM", settings)

	t.Run("a restored run", func(t *testing.T) {
		origin, root := originOnMain(t), t.TempDir()
		reachableByAll(t, origin, root)
		cloneOnMain(t, origin, root)
		said := loggingGit(t)
		run(t, harness(t, echoPrompt, "end_turn"), onTaskBranch(origin), func(o *runOptions) {
			o.root, o.agentUser = root, agent
		})
		onlyTheAgentIn(t, root, agent, said())
	})

	t.Run("a replay", func(t *testing.T) {
		served, root := servingGit(t, "run_1"), t.TempDir()
		reachableByAll(t, root)
		program := harness(t, `require("node:fs").writeFileSync("api/queue.js", "drain()\n"); output = "drained";`, "end_turn")
		reachableByAll(t, filepath.Dir(program))
		said := loggingGit(t)
		written := &journal{}
		err := session.Execute(context.Background(), protocol.Run{
			ID: "run_1", Attempt: 1,
			Spec: protocol.Spec{
				Command:   protocol.Command{Executable: program},
				Resume:    protocol.Resume{Key: "replay-run_1"},
				Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
				Diffs:     true,
				Replay:    &protocol.Replay{Checkouts: []protocol.CheckoutHead{{Path: "api", Commit: served.commit}}},
			},
		}, session.Options{
			Workspace: root, Journal: written, AgentUser: agent, ControlPlane: served.url, Token: "runner-token",
			Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		})
		if err != nil || len(written.generated) != 1 {
			t.Errorf("the replay handed over %d changes: %v", len(written.generated), err)
		}
		onlyTheAgentIn(t, root, agent, said())
	})

	t.Run("a warm start", func(t *testing.T) {
		origin, root, mirrors := originOnMain(t), t.TempDir(), t.TempDir()
		reachableByAll(t, root, mirrors)
		if out, err := exec.Command("git", "clone", "--quiet", "--bare", origin, filepath.Join(mirrors, "web.git")).CombinedOutput(); err != nil {
			t.Fatalf("mirror: %v: %s", err, out)
		}
		sandbox := openSandbox(t, root, newArchives(t), nil)
		said := loggingGit(t)
		for _, base := range []*protocol.WarmBase{nil, {Name: "base-v1"}} {
			if err := sandbox.Warm(context.Background(), protocol.WarmSandbox{
				Line: "line_1", Checkouts: []protocol.WarmCheckout{{Path: "web"}}, Base: base,
			}, session.WarmOptions{Mirrors: mirrors, AgentUser: agent, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}); err != nil {
				t.Fatal(err)
			}
		}
		onlyTheAgentIn(t, root, agent, said())
	})
}

func TestAPushOfARunIsCheckedAsTheAgent(t *testing.T) {
	agent := imagesAgent(t)
	served, root := servingGit(t, "run_1"), t.TempDir()
	reachableByAll(t, root)
	inRepository(t, served.bare, "config", "http.receivepack", "true")
	inRepository(t, served.bare, "branch", "spotlight/task-1", served.commit)
	program := harness(t, `execSync("git -c user.name=a -c user.email=a@b.c commit --quiet --allow-empty -m mine && git push --quiet origin HEAD:refs/heads/spotlight/task-1", { cwd: "api" }); output = "pushed";`, "end_turn")
	reachableByAll(t, filepath.Dir(program))
	said := loggingGit(t)

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1", Attempt: 1,
		Spec: protocol.Spec{
			Command:   protocol.Command{Executable: program},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Branch: "spotlight/task-1"}},
		},
	}, session.Options{
		Workspace: root, Journal: &journal{}, AgentUser: agent, ControlPlane: served.url, Token: "runner-token",
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := inRepository(t, served.bare, "rev-parse", "spotlight/task-1~1"); got != served.commit {
		t.Errorf("the push did not arrive: the branch has %s before its last commit", got)
	}
	ran := said()
	if !strings.Contains(ran, " cat-file --batch") {
		t.Errorf("the push was not checked:\n%s", ran)
	}
	onlyTheAgentIn(t, root, agent, ran)
}
