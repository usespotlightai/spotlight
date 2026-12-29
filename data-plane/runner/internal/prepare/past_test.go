package prepare_test

import (
	"bytes"
	"context"
	"io"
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
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func dated(t *testing.T, dir string, at time.Time, args ...string) string {
	t.Helper()

	date := at.UTC().Format(time.RFC3339)
	command := exec.Command("git", append([]string{"-C", dir}, args...)...)
	command.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Someone", "GIT_AUTHOR_EMAIL=someone@example.com", "GIT_AUTHOR_DATE="+date,
		"GIT_COMMITTER_NAME=Someone", "GIT_COMMITTER_EMAIL=someone@example.com", "GIT_COMMITTER_DATE="+date,
	)
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}
	return strings.TrimSpace(string(output))
}

func (f fixture) commitAt(t *testing.T, at time.Time, name string) string {
	t.Helper()

	write(t, filepath.Join(f.origin, name), name+"\n")
	git(t, f.origin, "add", "--all")
	dated(t, f.origin, at, "commit", "--quiet", "--message", name)
	return git(t, f.origin, "rev-parse", "HEAD")
}

// throughProxy serves the fixture's origin as the control plane would, behind the runner's git proxy.
func (f fixture) throughProxy(t *testing.T, at time.Time) (protocol.Checkout, prepare.Options) {
	t.Helper()

	gitPath, _ := exec.LookPath("git")
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "run_1", "acme"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(f.origin, filepath.Join(root, "run_1", "acme", "api")); err != nil {
		t.Fatal(err)
	}
	backend := &cgi.Handler{
		Path: gitPath,
		Args: []string{"http-backend"},
		Root: "/api/git",
		Env:  []string{"GIT_PROJECT_ROOT=" + root, "GIT_HTTP_EXPORT_ALL=1"},
	}
	control := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(body))
		r.ContentLength = int64(len(body))
		r.TransferEncoding = nil
		backend.ServeHTTP(w, r)
	}))
	t.Cleanup(control.Close)

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"acme/api"}, account.OwnerOf(nil), true, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = served.Close() })

	options := f.options()
	options.Frozen = true
	options.Past = &prepare.Past{At: at, Root: t.TempDir(), Via: served.Remote, Serve: served.ServeLocally}
	return protocol.Checkout{Remote: served.Remote + "/acme/api", Path: "acme/api"}, options
}

func TestAReplayWorksAgainstItsRemoteAsItWasWhenTheReplayedRunStarted(t *testing.T) {
	f := setUp(t)
	now := time.Now()
	started := now.Add(2 * time.Hour)

	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(10*time.Minute), "task.md")
	git(t, f.origin, "switch", "--quiet", "main")
	if _, err := prepared(context.Background(), []protocol.Checkout{f.checkout("spotlight/task-1")}, f.options()); err != nil {
		t.Fatal(err)
	}

	mergedBefore := f.commitAt(t, now.Add(time.Hour), "before.md")
	git(t, f.origin, "tag", "v1")
	mergedAfter := f.commitAt(t, now.Add(3*time.Hour), "after.md")
	dated(t, f.origin, now.Add(3*time.Hour), "tag", "--annotate", "--message", "later", "v2")
	git(t, f.origin, "branch", "spotlight/later")
	git(t, f.origin, "branch", "spotlight/plain", mergedBefore)
	git(t, f.origin, "switch", "--quiet", "spotlight/task-1")
	dated(t, f.origin, now.Add(3*time.Hour), "rebase", "--quiet", "main")
	rebased := git(t, f.origin, "rev-parse", "HEAD")
	git(t, f.origin, "switch", "--quiet", "main")

	replayed, options := f.throughProxy(t, started)
	replayed.Ref = task
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != mergedBefore {
		t.Errorf("origin/main is at %s, want what was merged before the run started, %s", got, mergedBefore)
	}
	if got := git(t, f.tree(), "rev-parse", "origin/spotlight/task-1"); got != task {
		t.Errorf("the task's branch is at %s, want it as the run started, %s", got, task)
	}
	refs := git(t, f.tree(), "for-each-ref", "--format=%(refname)")
	for _, later := range []string{"spotlight/later", "spotlight/plain", "refs/tags/v2"} {
		if strings.Contains(refs, later) {
			t.Errorf("%s shows, made after the run started:\n%s", later, refs)
		}
	}
	if !strings.Contains(refs, "refs/tags/v1") {
		t.Errorf("the tag made before the run started is gone:\n%s", refs)
	}

	git(t, f.tree(), "fetch", "--quiet", "origin")
	git(t, f.tree(), "rebase", "--quiet", "origin/main")
	git(t, f.tree(), "push", "--quiet", "--force-with-lease", "origin", "HEAD:spotlight/task-1")
	if got, want := git(t, f.tree(), "ls-remote", "origin", "refs/heads/spotlight/task-1"), git(t, f.tree(), "rev-parse", "HEAD"); !strings.HasPrefix(got, want) {
		t.Errorf("the remote's task branch is %q, want the pushed %s", got, want)
	}
	if got := git(t, f.origin, "rev-parse", "spotlight/task-1"); got != rebased {
		t.Errorf("the push reached the real remote: its task branch is %s, want %s", got, rebased)
	}
	if exec.Command("git", "-C", f.tree(), "cat-file", "-e", mergedAfter).Run() == nil {
		t.Errorf("the checkout holds %s, merged after the run started", mergedAfter)
	}

	// A commit named by its sha, as maintenance check fetches a correction, still comes from the copy.
	git(t, f.tree(), "fetch", "--quiet", "origin", mergedAfter)
	if output, err := exec.Command("git", "-C", f.tree(), "fetch", "origin", strings.Repeat("ab", 20)).CombinedOutput(); err == nil ||
		!strings.Contains(string(output), "not our ref") {
		t.Errorf("fetching an unknown commit: %v\n%s", err, output)
	}
}

func TestAReplayClonesItsRemoteAsItWasAndStartsFromACommitNoBranchHoldsNow(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(10*time.Minute), "task.md")
	git(t, f.origin, "switch", "--quiet", "main")
	mergedBefore := f.commitAt(t, now.Add(time.Hour), "before.md")
	mergedAfter := f.commitAt(t, now.Add(3*time.Hour), "after.md")
	git(t, f.origin, "switch", "--quiet", "spotlight/task-1")
	dated(t, f.origin, now.Add(3*time.Hour), "rebase", "--quiet", "main")
	git(t, f.origin, "switch", "--quiet", "main")
	git(t, f.origin, "config", "uploadpack.allowAnySHA1InWant", "true")

	replayed, options := f.throughProxy(t, now.Add(2*time.Hour))
	replayed.Ref = task
	output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != task {
		t.Errorf("started at %s, want %s", got, task)
	}
	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != mergedBefore {
		t.Errorf("origin/main is at %s, want %s", got, mergedBefore)
	}
	if exec.Command("git", "-C", f.tree(), "cat-file", "-e", mergedAfter).Run() == nil {
		t.Errorf("the clone holds %s, merged after the run started", mergedAfter)
	}
	if !strings.Contains(output, "as it was at") {
		t.Errorf("output %q, want it to say which remote it serves", output)
	}
}

func TestAReplayWithoutItsStartTakesItFromTheCommitItStartsFrom(t *testing.T) {
	f := setUp(t)
	now := time.Now()
	start := f.commitAt(t, now.Add(time.Hour), "start.md")
	f.commitAt(t, now.Add(3*time.Hour), "after.md")

	replayed, options := f.throughProxy(t, time.Time{})
	replayed.Ref = start
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != start {
		t.Errorf("origin/main is at %s, want the commit the replay starts from, %s", got, start)
	}
}

func TestAReplayWhoseStartCommitTheRemoteLacksSaysSo(t *testing.T) {
	f := setUp(t)

	replayed, options := f.throughProxy(t, time.Now())
	replayed.Ref = strings.Repeat("ab", 20)
	_, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err == nil || !strings.Contains(err.Error(), "the commit the replay starts from") {
		t.Errorf("prepared with %v, want it to name the missing start commit", err)
	}
}

func TestAReplayStartsOnItsTasksBranchTrackingTheRemoteAsALiveRunDoes(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(10*time.Minute), "task.md")
	f.commitAt(t, now.Add(3*time.Hour), "later.md")
	git(t, f.origin, "switch", "--quiet", "main")

	replayed, options := f.throughProxy(t, now.Add(time.Hour))
	replayed.Ref = task
	replayed.Branch = "spotlight/task-1"
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "branch", "--show-current"); got != "spotlight/task-1" {
		t.Errorf("on %q, want the task's branch", got)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != task {
		t.Errorf("started at %s, want %s", got, task)
	}
	if got := git(t, f.tree(), "rev-parse", "--abbrev-ref", "@{upstream}"); got != "origin/spotlight/task-1" {
		t.Errorf("tracks %q, want origin/spotlight/task-1", got)
	}

	f.commitIn(t, "work.md")
	git(t, f.tree(), "push", "--quiet", "-u", "origin", "HEAD")
	if got, want := git(t, f.tree(), "ls-remote", "origin", "refs/heads/spotlight/task-1"), git(t, f.tree(), "rev-parse", "HEAD"); !strings.HasPrefix(got, want) {
		t.Errorf("the remote's task branch is %q, want the pushed %s", got, want)
	}
}

func TestAReplayWhoseBranchTheRemoteDidNotHaveYetStartsItAtTheReplayedCommit(t *testing.T) {
	f := setUp(t)
	now := time.Now()
	start := f.commitAt(t, now.Add(10*time.Minute), "start.md")
	f.commitAt(t, now.Add(3*time.Hour), "after.md")

	replayed, options := f.throughProxy(t, now.Add(time.Hour))
	replayed.Ref = start
	replayed.Branch = "spotlight/task-2"
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "branch", "--show-current"); got != "spotlight/task-2" {
		t.Errorf("on %q, want the task's branch", got)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != start {
		t.Errorf("started at %s, want %s", got, start)
	}

	f.commitIn(t, "work.md")
	git(t, f.tree(), "push", "--quiet", "-u", "origin", "HEAD")
	if got := git(t, f.tree(), "rev-parse", "--abbrev-ref", "@{upstream}"); got != "origin/spotlight/task-2" {
		t.Errorf("tracks %q after the push, want origin/spotlight/task-2", got)
	}
	if exec.Command("git", "-C", f.origin, "rev-parse", "--verify", "--quiet", "refs/heads/spotlight/task-2").Run() == nil {
		t.Error("the push reached the real remote")
	}
}

func TestARestoredReplayGoesBackToItsTasksBranchAtTheReplayedCommit(t *testing.T) {
	f := setUp(t)
	now := time.Now()
	f.restored(t, "spotlight/task-1")
	started := git(t, f.tree(), "rev-parse", "HEAD")
	f.commitIn(t, "unpushed.md")
	git(t, f.tree(), "switch", "--quiet", "-c", "spotlight/elsewhere")

	replayed, options := f.throughProxy(t, now.Add(time.Hour))
	replayed.Ref = started
	replayed.Branch = "spotlight/task-1"
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "branch", "--show-current"); got != "spotlight/task-1" {
		t.Errorf("on %q, want the task's branch", got)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != started {
		t.Errorf("started at %s, want %s", got, started)
	}
}

func (f fixture) commitIn(t *testing.T, name string) {
	t.Helper()

	write(t, filepath.Join(f.tree(), name), name+"\n")
	git(t, f.tree(), "add", "--all")
	git(t, f.tree(), "commit", "--quiet", "--message", name)
}

func TestAReplayServesItsBaseBranchAtTheCommitTheReplayedRunSawWhateverTheControlPlanesClockSays(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(10*time.Minute), "task.md")
	git(t, f.origin, "switch", "--quiet", "main")
	seen := f.commitAt(t, now.Add(time.Hour), "seen.md")
	mergedAfter := f.commitAt(t, now.Add(2*time.Hour), "after.md")
	git(t, f.origin, "branch", "spotlight/later")
	git(t, f.origin, "config", "uploadpack.allowAnySHA1InWant", "true")

	replayed, options := f.throughProxy(t, now.Add(29*24*time.Hour))
	replayed.Ref = task
	options.Past.Bases = map[string]string{"acme/api": seen}
	output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != seen {
		t.Errorf("origin/main is at %s, want the commit the replayed run saw, %s", got, seen)
	}
	if exec.Command("git", "-C", f.tree(), "cat-file", "-e", mergedAfter).Run() == nil {
		t.Errorf("the checkout holds %s, merged after the commit the run saw", mergedAfter)
	}
	if refs := git(t, f.tree(), "for-each-ref", "--format=%(refname)"); strings.Contains(refs, "spotlight/later") {
		t.Errorf("spotlight/later shows, made after the run's commits:\n%s", refs)
	}
}

func TestAReplayServesABaseBranchThatIsNotTheDefaultAtTheCommitTheReplayedRunSaw(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "develop")
	seen := f.commitAt(t, now.Add(time.Hour), "seen.md")
	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(90*time.Minute), "task.md")
	git(t, f.origin, "switch", "--quiet", "develop")
	mergedAfter := f.commitAt(t, now.Add(2*time.Hour), "after.md")
	git(t, f.origin, "switch", "--quiet", "main")
	mainAfter := f.commitAt(t, now.Add(3*time.Hour), "main-after.md")
	git(t, f.origin, "config", "uploadpack.allowAnySHA1InWant", "true")

	replayed, options := f.throughProxy(t, now.Add(29*24*time.Hour))
	replayed.Ref = task
	replayed.Base = "develop"
	options.Past.Bases = map[string]string{"acme/api": seen}
	output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/develop"); got != seen {
		t.Errorf("origin/develop is at %s, want the commit the replayed run saw, %s", got, seen)
	}
	if got := git(t, f.tree(), "rev-parse", "origin/main"); got == mainAfter {
		t.Errorf("origin/main is at %s, made after the run's commits", got)
	}
	for _, later := range []string{mergedAfter, mainAfter} {
		if exec.Command("git", "-C", f.tree(), "cat-file", "-e", later).Run() == nil {
			t.Errorf("the checkout holds %s, made after the commits the run saw", later)
		}
	}
}

func TestAReplayServesItsBaseBranchAtTheCommitTheReplayedRunSawEvenWhenTheBranchIsGoneSince(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "release")
	seen := f.commitAt(t, now.Add(time.Hour), "seen.md")
	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	task := f.commitAt(t, now.Add(90*time.Minute), "task.md")
	git(t, f.origin, "switch", "--quiet", "main")
	git(t, f.origin, "branch", "--quiet", "-D", "release")
	git(t, f.origin, "config", "uploadpack.allowAnySHA1InWant", "true")

	replayed, options := f.throughProxy(t, now.Add(29*24*time.Hour))
	replayed.Ref = task
	replayed.Base = "release"
	options.Past.Bases = map[string]string{"acme/api": seen}
	output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/release"); got != seen {
		t.Errorf("origin/release is at %s, want the commit the replayed run saw, %s", got, seen)
	}
}

func TestAReplayWhoseBaseCommitTheRemoteNoLongerHasPutsItsBaseBranchBackByTimeAndSaysSo(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	seen := f.commitAt(t, now.Add(time.Hour), "seen.md")
	f.commitAt(t, now.Add(2*time.Hour), "after.md")
	git(t, f.origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	gone := strings.Repeat("cd", 20)

	replayed, options := f.throughProxy(t, now.Add(90*time.Minute))
	replayed.Ref = seen
	options.Past.Bases = map[string]string{"acme/api": gone}
	done, err := prepare.Checkouts(context.Background(), account.OwnerOf(nil), []protocol.Checkout{replayed}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, done.Output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != seen {
		t.Errorf("origin/main is at %s, want it put back by time to %s", got, seen)
	}
	if !strings.Contains(strings.Join(done.Notes, "\n"), gone) {
		t.Errorf("the notes %q do not name the base commit the remote lacks", done.Notes)
	}
}

// R11-P3-53: the agent's own fetch and pull --rebase reach the replay's frozen copy, never the real remote, so the
// task's change merged since the run started cannot make git drop the replay's commit as already applied.
func TestAReplaysOwnFetchAndPullRebaseSeeTheRemoteAsItWasNotTheTasksLaterMergedChange(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	start := f.commitAt(t, now.Add(10*time.Minute), "before.md")
	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	f.commitAt(t, now.Add(70*time.Minute), "change.md")
	git(t, f.origin, "switch", "--quiet", "main")
	write(t, filepath.Join(f.origin, "change.md"), "change.md\n")
	git(t, f.origin, "add", "--all")
	dated(t, f.origin, now.Add(2*time.Hour), "commit", "--quiet", "--message", "change (#1)")
	merged := git(t, f.origin, "rev-parse", "HEAD")

	replayed, options := f.throughProxy(t, now.Add(time.Hour))
	replayed.Ref = start
	replayed.Branch = "spotlight/task-1"
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	f.commitIn(t, "change.md")
	work := git(t, f.tree(), "rev-parse", "HEAD")
	git(t, f.tree(), "fetch", "--quiet", "origin")
	git(t, f.tree(), "pull", "--quiet", "--rebase", "origin", "main")

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != start {
		t.Errorf("after the agent's fetch origin/main is at %s, want where it was when the run started, %s", got, start)
	}
	if exec.Command("git", "-C", f.tree(), "cat-file", "-e", merged).Run() == nil {
		t.Errorf("the agent's fetch brought %s, the task's change merged after the run started", merged)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != work {
		t.Errorf("after pull --rebase HEAD is %s, want the replay's own commit %s kept", got, work)
	}
}

// R11-P3-53: the remote task branch today holds the replayed run's own commits and later ones. The replay's pull and
// fetch of it get the branch as it was when the run started, with the earlier runs' commits it started from.
func TestAReplaysPullAndFetchOfItsTasksBranchGetItAsItWasWhenTheRunStartedNotTheRunsOwnLaterCommits(t *testing.T) {
	f := setUp(t)
	now := time.Now()

	git(t, f.origin, "switch", "--quiet", "-c", "spotlight/task-1")
	earlier := f.commitAt(t, now.Add(10*time.Minute), "earlier-run.md")
	own := f.commitAt(t, now.Add(70*time.Minute), "replayed-run.md")
	final := f.commitAt(t, now.Add(3*time.Hour), "later-run.md")
	git(t, f.origin, "switch", "--quiet", "main")

	replayed, options := f.throughProxy(t, now.Add(time.Hour))
	replayed.Ref = earlier
	replayed.Branch = "spotlight/task-1"
	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != earlier {
		t.Errorf("started at %s, want the earlier runs' commit %s", got, earlier)
	}
	git(t, f.tree(), "pull", "--quiet", "--rebase")
	git(t, f.tree(), "fetch", "--quiet", "origin", "spotlight/task-1")

	if got := git(t, f.tree(), "rev-parse", "origin/spotlight/task-1"); got != earlier {
		t.Errorf("after the agent's fetch origin/spotlight/task-1 is at %s, want it as the run started, %s", got, earlier)
	}
	if got := git(t, f.tree(), "rev-parse", "FETCH_HEAD"); got != earlier {
		t.Errorf("fetching the task's branch got %s, want %s", got, earlier)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != earlier {
		t.Errorf("after pull HEAD is %s, want the earlier runs' commit %s", got, earlier)
	}
	for _, later := range []string{own, final} {
		if exec.Command("git", "-C", f.tree(), "cat-file", "-e", later).Run() == nil {
			t.Errorf("the checkout holds %s, made after the run started", later)
		}
	}
	if got := git(t, f.origin, "rev-parse", "spotlight/task-1"); got != final {
		t.Errorf("the real remote's task branch moved to %s", got)
	}
}
