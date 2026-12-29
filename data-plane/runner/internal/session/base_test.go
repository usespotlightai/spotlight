package session

import (
	"context"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
)

func git(t *testing.T, dir string, args ...string) string {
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

func TestMarkBasesRecordsWhereEachCheckoutBegan(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	repository := filepath.Join(dir, "widgets")

	if err := os.MkdirAll(repository, 0o755); err != nil {
		t.Fatal(err)
	}

	git(t, repository, "init", "--quiet")
	git(t, repository, "commit", "--quiet", "--allow-empty", "--message", "start")
	began := git(t, repository, "rev-parse", "HEAD")

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	marked := markBases(context.Background(), account.OwnerOf(nil), dir, []protocol.Checkout{{Path: "widgets"}, {Path: "missing"}}, logger)

	git(t, repository, "commit", "--quiet", "--allow-empty", "--message", "work")

	if got := git(t, repository, "rev-parse", stackcheck.BaseRef); got != began {
		t.Fatalf("base is %s, want %s", got, began)
	}
	if marked["widgets"] != began {
		t.Fatalf("reported %q, want %s", marked["widgets"], began)
	}
	if _, found := marked["missing"]; found {
		t.Fatalf("reported a base for a checkout that is not there: %q", marked["missing"])
	}
}

func TestMarkStartsKeepsTheTreeTheRunsFirstAttemptBeganOn(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	repository := filepath.Join(dir, "widgets")

	if err := os.MkdirAll(repository, 0o755); err != nil {
		t.Fatal(err)
	}

	git(t, repository, "init", "--quiet")
	writeFile(t, filepath.Join(repository, "app.txt"), "committed\n")
	git(t, repository, "add", "app.txt")
	git(t, repository, "commit", "--quiet", "--message", "start")
	// An earlier run left work uncommitted: the run found it, so it is not the run's own.
	writeFile(t, filepath.Join(repository, "earlier.txt"), "an earlier run's\n")

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	checkouts := []protocol.Checkout{{Path: "widgets"}}
	checking := stackcheck.Options{As: account.OwnerOf(nil), Log: logger}
	markStarts(context.Background(), dir, "run_1", checkouts, checking, logger)
	writeFile(t, filepath.Join(repository, "first.txt"), "the first attempt's work\n")
	markStarts(context.Background(), dir, "run_1", checkouts, checking, logger)

	if got := git(t, repository, "ls-tree", "--name-only", stackcheck.StartRef("run_1")); got != "app.txt\nearlier.txt" {
		t.Fatalf("run_1 began on %q, want the commit and the uncommitted work it found", got)
	}
	markStarts(context.Background(), dir, "run_2", checkouts, checking, logger)

	if got := git(t, repository, "ls-tree", "--name-only", stackcheck.StartRef("run_2")); got != "app.txt\nearlier.txt\nfirst.txt" {
		t.Fatalf("run_2 began on %q, want what run_1 left", got)
	}
	if got := git(t, repository, "for-each-ref", "--format=%(refname)", "refs/spotlight/start/"); got != stackcheck.StartRef("run_2") {
		t.Fatalf("start marks are %q, want only the latest run's", got)
	}
	if got := git(t, repository, "status", "--porcelain"); got != "?? earlier.txt\n?? first.txt" {
		t.Fatalf("marking the start changed the run's index: %q", got)
	}
}

func TestMarkBasesRecordsWhereTheBranchLeftTheDefaultBranch(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	origin := filepath.Join(dir, "origin")
	repository := filepath.Join(dir, "widgets")

	if err := os.MkdirAll(origin, 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, origin, "init", "--quiet", "--initial-branch", "develop")
	git(t, origin, "commit", "--quiet", "--allow-empty", "--message", "start")
	branched := git(t, origin, "rev-parse", "HEAD")

	git(t, dir, "clone", "--quiet", origin, repository)
	git(t, repository, "switch", "--quiet", "-c", "task")
	git(t, repository, "commit", "--quiet", "--allow-empty", "--message", "an earlier run")

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	marked := markBases(context.Background(), account.OwnerOf(nil), dir, []protocol.Checkout{{Path: "widgets"}}, logger)

	if got := git(t, repository, "rev-parse", stackcheck.BaseRef); got != branched {
		t.Fatalf("base is %s, want where the branch left develop, %s", got, branched)
	}
	if marked["widgets"] != branched {
		t.Fatalf("reported %q, want %s", marked["widgets"], branched)
	}
}

func TestToolNamesAreTheManifestsOwn(t *testing.T) {
	manifest := []protocol.ToolManifest{{Name: "pull-request"}, {Name: "propose-task"}}

	got := toolNames(manifest)
	if len(got) != 2 || got[0] != "pull-request" || got[1] != "propose-task" {
		t.Fatalf("tool names %v", got)
	}
}

func TestMarkBasesRecordsWhereTheBranchLeftItsBaseBranch(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	origin := filepath.Join(dir, "origin")
	repository := filepath.Join(dir, "widgets")

	if err := os.MkdirAll(origin, 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, origin, "init", "--quiet", "--initial-branch", "develop")
	git(t, origin, "commit", "--quiet", "--allow-empty", "--message", "start")
	git(t, origin, "switch", "--quiet", "-c", "release/1.x")
	git(t, origin, "commit", "--quiet", "--allow-empty", "--message", "release")
	released := git(t, origin, "rev-parse", "HEAD")
	git(t, origin, "switch", "--quiet", "develop")
	git(t, origin, "commit", "--quiet", "--allow-empty", "--message", "later on develop")

	git(t, dir, "clone", "--quiet", origin, repository)
	git(t, repository, "switch", "--quiet", "-c", "fix/hotfix", "origin/release/1.x")
	git(t, repository, "commit", "--quiet", "--allow-empty", "--message", "fix")

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	marked := markBases(context.Background(), account.OwnerOf(nil), dir, []protocol.Checkout{{Path: "widgets", Base: "release/1.x"}}, logger)

	if marked["widgets"] != released {
		t.Fatalf("base is %q, want where the branch left release/1.x, %s", marked["widgets"], released)
	}
	if got := git(t, repository, "symbolic-ref", stackcheck.BaseBranchRef); got != "refs/remotes/origin/release/1.x" {
		t.Fatalf("base branch is %q, want refs/remotes/origin/release/1.x", got)
	}
}

func TestCheckBranchesNotesACheckoutThatEndsOffTheTasksBranch(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	for _, name := range []string{"on", "off"} {
		repository := filepath.Join(dir, name)
		if err := os.MkdirAll(repository, 0o755); err != nil {
			t.Fatal(err)
		}
		git(t, repository, "init", "--quiet", "--initial-branch", "feat/task")
		git(t, repository, "commit", "--quiet", "--allow-empty", "--message", "start")
	}
	git(t, filepath.Join(dir, "off"), "switch", "--quiet", "-c", "elsewhere")

	journal := &journalWriter{}
	checkBranches(context.Background(), account.OwnerOf(nil), dir, []protocol.Checkout{
		{Path: "on", Branch: "feat/task"},
		{Path: "off", Branch: "feat/task"},
		{Path: "reviewed"},
	}, journal)

	if len(journal.pending) != 1 {
		t.Fatalf("noted %d events, want 1: %+v", len(journal.pending), journal.pending)
	}
	noted := journal.pending[0]
	if noted.Message != branchStep || !strings.Contains(string(noted.Data), "off on the branch elsewhere, not on feat/task") {
		t.Errorf("noted %s %s", noted.Message, noted.Data)
	}
}
