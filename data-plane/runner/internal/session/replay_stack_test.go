package session_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
	"usespotlight.ai/data-plane/runner/internal/session"
)

func inRepository(t *testing.T, dir string, args ...string) string {
	t.Helper()

	command := exec.Command("git", append([]string{"-C", dir}, args...)...)
	command.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Spotlight", "GIT_AUTHOR_EMAIL=noreply@usespotlight.ai",
		"GIT_COMMITTER_NAME=Spotlight", "GIT_COMMITTER_EMAIL=noreply@usespotlight.ai",
	)

	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}

	return strings.TrimSpace(string(output))
}

type servedRepository struct {
	url    string
	commit string
	work   string
	bare   string
}

func (s servedRepository) merge(t *testing.T, name string, at time.Time) string {
	t.Helper()

	if err := os.WriteFile(filepath.Join(s.work, name), []byte(name+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	inRepository(t, s.work, "add", ".")
	date := at.UTC().Format(time.RFC3339)
	committing := exec.Command("git", "-C", s.work, "commit", "--quiet", "--message", name, "--date", date)
	committing.Env = append(os.Environ(), "GIT_COMMITTER_DATE="+date,
		"GIT_AUTHOR_NAME=Someone", "GIT_AUTHOR_EMAIL=someone@example.com",
		"GIT_COMMITTER_NAME=Someone", "GIT_COMMITTER_EMAIL=someone@example.com")
	if output, err := committing.CombinedOutput(); err != nil {
		t.Fatalf("commit %s: %v\n%s", name, err, output)
	}
	commit := inRepository(t, s.work, "rev-parse", "HEAD")
	inRepository(t, s.work, "push", "--quiet", s.bare, "HEAD:refs/heads/main")
	return commit
}

func servingGit(t *testing.T, runID string) servedRepository {
	t.Helper()

	gitPath, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is not installed")
	}

	root := t.TempDir()
	work := filepath.Join(t.TempDir(), "api")
	if err := os.MkdirAll(work, 0o755); err != nil {
		t.Fatal(err)
	}
	inRepository(t, work, "init", "--quiet", "--initial-branch=main")
	if err := os.WriteFile(filepath.Join(work, "queue.js"), []byte("stall()\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	inRepository(t, work, "add", ".")
	inRepository(t, work, "commit", "--quiet", "--message", "start")
	commit := inRepository(t, work, "rev-parse", "HEAD")

	bare := filepath.Join(root, runID, "api")
	if err := os.MkdirAll(filepath.Dir(bare), 0o755); err != nil {
		t.Fatal(err)
	}
	inRepository(t, filepath.Dir(bare), "clone", "--quiet", "--bare", work, bare)

	backend := &cgi.Handler{
		Path: gitPath,
		Args: []string{"http-backend"},
		Root: "/api/git",
		Env:  []string{"GIT_PROJECT_ROOT=" + root, "GIT_HTTP_EXPORT_ALL=1"},
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		r.ContentLength = int64(len(body))
		r.TransferEncoding = nil
		backend.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)

	return servedRepository{url: server.URL, commit: commit, work: work, bare: bare}
}

func TestAReplayHandsOverItsChangeBeforeItEndsFromABaseItsCheckCanFetch(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID:      "run_1",
		Attempt: 3,
		Spec: protocol.Spec{
			Command: protocol.Command{Executable: harness(t,
				`require("node:fs").writeFileSync("api/queue.js", "drain()\n"); output = "drained";`, "end_turn")},
			Resume:    protocol.Resume{Key: "replay-run_1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
			Diffs:     true,
			Replay: &protocol.Replay{Checkouts: []protocol.CheckoutHead{
				{Path: "api", Commit: served.commit},
			}},
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	if len(written.generated) != 1 {
		t.Fatalf("generated %d stacks, want the one checkout's", len(written.generated))
	}
	generated := written.generated[0]
	if !strings.Contains(generated.diff, "+drain()") {
		t.Errorf("generated %q, want the replay's change", generated.diff)
	}
	if generated.attempt != 3 {
		t.Errorf("handed over attempt %d, want the run's third", generated.attempt)
	}
	if generated.base != served.commit {
		t.Errorf("generated from base %q, want the commit the replay started at, %q", generated.base, served.commit)
	}
	if got := strings.Join(written.calls, ","); !strings.HasSuffix(got, "generate,complete") {
		t.Errorf("called %s, want the stack generated before the run completed", got)
	}

	fetching, err := gitproxy.Serve(served.url, "check-token", "run_1", "", []string{"api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	defer func() { _ = fetching.Close() }()

	checking := t.TempDir()
	inRepository(t, checking, "init", "--quiet")
	inRepository(t, checking, "fetch", "--quiet", fetching.Remote+"/api", generated.base)
	if got := inRepository(t, checking, "rev-parse", "FETCH_HEAD"); got != served.commit {
		t.Errorf("a check fetched %q, want the base %q", got, served.commit)
	}

	pushing := exec.Command("git", "-C", checking, "push", "--quiet", fetching.Remote+"/api", "FETCH_HEAD:refs/heads/elsewhere")
	if output, err := pushing.CombinedOutput(); err == nil {
		t.Errorf("a check pushed through a fetch-only proxy: %s", output)
	}
}

func TestATaskRunHandsOverItsChangeBeforeItsTurnIsReported(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1",
		Spec: protocol.Spec{
			Command: protocol.Command{Executable: harness(t,
				`require("node:fs").writeFileSync("api/queue.js", "drain()\n"); output = "drained";`, "end_turn")},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
			Diffs:     true,
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	if got := strings.Join(written.calls, ","); !strings.HasSuffix(got, "generate,complete") {
		t.Errorf("called %s, want the stack generated while the runner still holds the run", got)
	}
	if len(written.generated) != 1 || !strings.Contains(written.generated[0].diff, "+drain()") {
		t.Errorf("generated %+v, want the run's change", written.generated)
	}
}

func TestAStoppedTaskRunHandsOverNoChange(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{stopAfter: 1}

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1",
		Spec: protocol.Spec{
			Command:   protocol.Command{Executable: stallingAfter(t, `require("node:fs").writeFileSync("api/queue.js", "drain()\n");`)},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
			Diffs:     true,
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
		Heartbeat:    20 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	if written.done == nil || written.done.Outcome != protocol.CompletionStopped {
		t.Fatalf("completed %+v, want a stopped run", written.done)
	}
	if len(written.generated) != 0 {
		t.Errorf("generated %d stacks for a stopped run", len(written.generated))
	}
}

func fetchingAgent(t *testing.T) string {
	return harness(t, `try {
		execSync("git -C api fetch --quiet origin", { stdio: "pipe" });
		output = "fetched";
	} catch (error) {
		output = String(error.stderr);
	}`, "end_turn")
}

func TestAReplaysAgentFetchesAndPushesItsRemoteAsItWasWhenTheReplayedRunStarted(t *testing.T) {
	served := servingGit(t, "run_1")
	started := time.Now().Add(time.Hour)
	mergedBefore := served.merge(t, "before.md", started.Add(-30*time.Minute))
	served.merge(t, "after.md", started.Add(time.Hour))
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1",
		Spec: protocol.Spec{
			Command: protocol.Command{Executable: harness(t, `
				const run = (c) => execSync(c, { cwd: "api", stdio: "pipe" }).toString().trim();
				run("git fetch --quiet origin");
				const main = run("git rev-parse origin/main");
				run("git -c user.name=A -c user.email=a@example.com commit --quiet --allow-empty -m replayed");
				run("git push --quiet origin HEAD:refs/heads/task");
				output = main + " " + run("git ls-remote origin refs/heads/task").split("\t")[0] + " " + run("git rev-parse HEAD");`,
				"end_turn")},
			Resume:    protocol.Resume{Key: "replay-run_1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
			Replay: &protocol.Replay{
				Checkouts: []protocol.CheckoutHead{{Path: "api", Commit: served.commit}},
				AsOf:      &started,
			},
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	seen := strings.Fields(agentOutput(t, written))
	if len(seen) != 3 {
		t.Fatalf("the replay's agent said %q, want origin/main, the pushed branch and HEAD", agentOutput(t, written))
	}
	if seen[0] != mergedBefore {
		t.Errorf("origin/main is %s, want what was merged before the replayed run started, %s", seen[0], mergedBefore)
	}
	if seen[1] != seen[2] {
		t.Errorf("the remote's task branch is %s, want the pushed %s", seen[1], seen[2])
	}
	if refs := inRepository(t, served.bare, "for-each-ref", "--format=%(refname)"); strings.Contains(refs, "refs/heads/task") {
		t.Errorf("the replay's push reached the real remote: %s", refs)
	}
}

func TestATaskRunsAgentStillFetches(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1",
		Spec: protocol.Spec{
			Command:   protocol.Command{Executable: fetchingAgent(t)},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	if got := agentOutput(t, written); got != "fetched" {
		t.Errorf("the task run's agent could not fetch: %q", got)
	}
}

func TestARunJournalsWhatItsWorkingCopyChangedWithoutAnEditTool(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID: "run_1",
		Spec: protocol.Spec{
			Command: protocol.Command{Executable: harness(t,
				`require("node:fs").writeFileSync("api/queue.js", "drain()\n"); output = "drained";`, "end_turn")},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	var diffs []protocol.WorkingCopyDiff
	for _, event := range written.events {
		if event.Type != protocol.EventWorkingCopyDiff {
			continue
		}
		var diffed protocol.WorkingCopyDiff
		if err := json.Unmarshal(event.Data, &diffed); err != nil {
			t.Fatalf("decode: %v", err)
		}
		diffs = append(diffs, diffed)
	}

	if len(diffs) != 1 || len(diffs[0].Checkouts) != 1 {
		t.Fatalf("journalled %+v, want one diff of the one checkout", diffs)
	}
	checkout := diffs[0].Checkouts[0]
	if checkout.Path != "api" || checkout.ChangedLines != 2 || checkout.Cut {
		t.Errorf("journalled %+v, want api with 2 changed lines", checkout)
	}
	if !strings.Contains(checkout.Diff, "-stall()\n+drain()") {
		t.Errorf("journalled %q, want the change", checkout.Diff)
	}
	if len(written.generated) != 0 {
		t.Errorf("generated %d stacks for a station without diffs", len(written.generated))
	}
}

func TestAChangeTooLargeToHandOverIsSaidToBeTooLarge(t *testing.T) {
	served := servingGit(t, "run_1")
	written := &journal{}

	err := session.Execute(context.Background(), protocol.Run{
		ID:      "run_1",
		Attempt: 1,
		Spec: protocol.Spec{
			Command: protocol.Command{Executable: harness(t,
				`require("node:fs").writeFileSync("api/queue.js", "drain()\n".repeat(3_000_000)); output = "drained";`, "end_turn")},
			Resume:    protocol.Resume{Key: "task-1"},
			Checkouts: []protocol.Checkout{{Remote: "spotlight:repository", Path: "api", Ref: served.commit}},
			Diffs:     true,
		},
	}, session.Options{
		Workspace:    t.TempDir(),
		Journal:      written,
		Log:          slog.New(slog.NewTextHandler(io.Discard, nil)),
		ControlPlane: served.url,
		Token:        "runner-token",
	})
	if err != nil {
		t.Fatalf("execute: %v", err)
	}

	if len(written.generated) != 1 || !written.generated[0].tooLarge || written.generated[0].repository != "api" {
		t.Errorf("handed over %d changes, want one said to be too large", len(written.generated))
	}
}
