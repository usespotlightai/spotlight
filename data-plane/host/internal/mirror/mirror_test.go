package mirror_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/host/internal/mirror"
)

func run(t *testing.T, dir string, args ...string) string {
	t.Helper()

	command := exec.Command("git", args...)
	command.Dir = dir
	command.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	out, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}

	return strings.TrimSpace(string(out))
}

func upstream(t *testing.T) string {
	t.Helper()

	dir := t.TempDir()
	run(t, dir, "init", "--quiet", "--initial-branch", "main")
	if err := os.WriteFile(filepath.Join(dir, "README"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, dir, "add", ".")
	run(t, dir, "commit", "--quiet", "-m", "one")

	return dir
}

func TestMirrorsARepositoryThenKeepsItUpToDate(t *testing.T) {
	source := upstream(t)
	mirrors := mirror.At(t.TempDir())
	fetch := mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: source, Headers: []string{"Authorization: Bearer one-run"}}

	dir, err := mirrors.Refresh(context.Background(), fetch)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if got, ok := mirrors.Dir("workspace_1", "api"); !ok || got != dir {
		t.Fatalf("dir %q %v, want %q", got, ok, dir)
	}

	first := run(t, source, "rev-parse", "HEAD")
	if got := run(t, dir, "rev-parse", "refs/heads/main"); got != first {
		t.Errorf("mirrored %s, want %s", got, first)
	}

	if err := os.WriteFile(filepath.Join(source, "README"), []byte("two\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, source, "commit", "--quiet", "-am", "two")

	if _, err := mirrors.Refresh(context.Background(), fetch); err != nil {
		t.Fatalf("refresh again: %v", err)
	}
	if got, want := run(t, dir, "rev-parse", "refs/heads/main"), run(t, source, "rev-parse", "HEAD"); got != want {
		t.Errorf("mirrored %s, want %s", got, want)
	}
}

func TestACheckoutBorrowsFromTheMirrorAndIsIndependent(t *testing.T) {
	source := upstream(t)
	mirrors := mirror.At(t.TempDir())

	dir, err := mirrors.Refresh(context.Background(), mirror.Fetch{
		Workspace: "workspace_1", Repository: "api", Remote: source,
	})
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}

	checkout := filepath.Join(t.TempDir(), "api")
	run(t, "", "clone", "--quiet", "--reference-if-able", dir, "--dissociate", source, checkout)

	if _, err := os.Stat(filepath.Join(checkout, ".git/objects/info/alternates")); !os.IsNotExist(err) {
		t.Errorf("the checkout still leans on the mirror: %v", err)
	}
}

func TestAFailedFirstFetchLeavesNoMirrorBehind(t *testing.T) {
	root := t.TempDir()
	mirrors := mirror.At(root)

	_, err := mirrors.Refresh(context.Background(), mirror.Fetch{
		Workspace: "workspace_1", Repository: "api", Remote: filepath.Join(root, "missing"),
	})
	if err == nil {
		t.Fatal("expected the fetch to fail")
	}

	if _, ok := mirrors.Dir("workspace_1", "api"); ok {
		t.Error("a mirror was left behind")
	}
	entries, _ := os.ReadDir(filepath.Join(root, "workspace_1"))
	if len(entries) != 0 {
		t.Errorf("left %d entries behind", len(entries))
	}
}

func TestRejectsANameThatWouldLeaveTheMirrors(t *testing.T) {
	mirrors := mirror.At(t.TempDir())

	for _, repository := range []string{"../escape", "a/b", ""} {
		if _, err := mirrors.Refresh(context.Background(), mirror.Fetch{
			Workspace: "workspace_1", Repository: repository,
		}); err == nil {
			t.Errorf("%q was taken", repository)
		}
	}
}

func TestPruneClearsWhatAKilledFetchLeft(t *testing.T) {
	source := upstream(t)
	root := t.TempDir()
	mirrors := mirror.At(root)

	dir, err := mirrors.Refresh(context.Background(), mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: source})
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}

	stale := filepath.Join(dir, "refs", "heads", "main.lock")
	aside := filepath.Join(root, "workspace_1", ".api-12345")
	if err := os.WriteFile(stale, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(aside, 0o755); err != nil {
		t.Fatal(err)
	}

	if err := mirrors.Prune(); err != nil {
		t.Fatalf("prune: %v", err)
	}

	for _, left := range []string{stale, aside} {
		if _, err := os.Stat(left); !os.IsNotExist(err) {
			t.Errorf("%s is still there: %v", left, err)
		}
	}
	if _, err := mirrors.Refresh(context.Background(), mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: source}); err != nil {
		t.Errorf("the mirror no longer fetches: %v", err)
	}
}

func TestAMirrorPointsItsHeadAtTheRemotesDefaultBranch(t *testing.T) {
	source := upstream(t)
	run(t, source, "branch", "--quiet", "--move", "main", "trunk")
	run(t, source, "branch", "--quiet", "feature")
	mirrors := mirror.At(t.TempDir())

	dir, err := mirrors.Refresh(context.Background(), mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: source})
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}

	if got := run(t, dir, "symbolic-ref", "HEAD"); got != "refs/heads/trunk" {
		t.Errorf("the mirror's HEAD is %s, want refs/heads/trunk", got)
	}

	clone := filepath.Join(t.TempDir(), "api")
	run(t, t.TempDir(), "clone", "--quiet", dir, clone)
	if got := run(t, clone, "branch", "--show-current"); got != "trunk" {
		t.Errorf("a clone of the mirror is on %q, want trunk", got)
	}
}

func TestSendsEveryHeaderOfTheFetchToTheRemote(t *testing.T) {
	var mu sync.Mutex
	var auth, trust string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		auth, trust = r.Header.Get("Authorization"), r.Header.Get("Spotlight-Trust")
		http.NotFound(w, r)
	}))
	t.Cleanup(server.Close)

	_, err := mirror.At(t.TempDir()).Refresh(context.Background(), mirror.Fetch{
		Workspace: "workspace_1", Repository: "api", Remote: server.URL + "/api.git",
		Headers: []string{"Authorization: Bearer pool-token", "Spotlight-Trust: trust_1"},
	})
	if err == nil {
		t.Fatal("fetched from a remote that has no repository")
	}

	mu.Lock()
	defer mu.Unlock()
	if auth != "Bearer pool-token" || trust != "trust_1" {
		t.Errorf("the remote got Authorization %q and Spotlight-Trust %q", auth, trust)
	}
}

func TestStopsWaitingForAnotherRefreshOfTheMirrorWhenItsContextEnds(t *testing.T) {
	asked, release := make(chan struct{}, 1), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case asked <- struct{}{}:
		default:
		}
		<-release
		http.NotFound(w, r)
	}))
	t.Cleanup(server.Close)
	time.AfterFunc(3*time.Second, func() { close(release) })
	mirrors := mirror.At(t.TempDir())
	fetch := mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: server.URL + "/api.git"}

	go func() { _, _ = mirrors.Refresh(context.Background(), fetch) }()
	<-asked
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	started := time.Now()
	_, err := mirrors.Refresh(ctx, fetch)

	if !errors.Is(err, context.DeadlineExceeded) || time.Since(started) > 2*time.Second {
		t.Errorf("waited %s for the other refresh and got %v", time.Since(started), err)
	}
}

func TestARefreshLeavesNoCommitGraphThatWouldBreakACheckoutBorrowingFromTheMirror(t *testing.T) {
	source := upstream(t)
	mirrors := mirror.At(t.TempDir())
	fetch := mirror.Fetch{Workspace: "workspace_1", Repository: "api", Remote: source}

	dir, err := mirrors.Refresh(context.Background(), fetch)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	// A mirror an older host kept has a graph its gc wrote; every refresh may run a gc too.
	run(t, dir, "commit-graph", "write", "--reachable")
	global := filepath.Join(t.TempDir(), "gitconfig")
	if err := os.WriteFile(global, []byte("[gc]\n\tauto = 1\n\tautoPackLimit = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", global)

	if err := os.WriteFile(filepath.Join(source, "README"), []byte("merged\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, source, "commit", "--quiet", "-am", "merged")
	if _, err := mirrors.Refresh(context.Background(), fetch); err != nil {
		t.Fatalf("refresh again: %v", err)
	}

	for _, graph := range []string{"commit-graph", "commit-graphs"} {
		if _, err := os.Stat(filepath.Join(dir, "objects", "info", graph)); !os.IsNotExist(err) {
			t.Errorf("the mirror keeps %s: %v", graph, err)
		}
	}
	checkout := filepath.Join(t.TempDir(), "api")
	run(t, "", "clone", "--quiet", "--reference-if-able", dir, "--dissociate", "file://"+source, checkout)
	if got, want := run(t, checkout, "rev-parse", "HEAD"), run(t, source, "rev-parse", "HEAD"); got != want {
		t.Errorf("the checkout is at %s, want %s", got, want)
	}
}
