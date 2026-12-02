package prepare_test

import (
	"context"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestAFrozenRestoredCheckoutNeverFetchesWhatWasPushedSince(t *testing.T) {
	f := setUp(t)
	f.restored(t, "spotlight/task-1")
	started := git(t, f.tree(), "rev-parse", "HEAD")
	f.commit(t, "merged.md", "the replayed run's work, merged later\n")
	git(t, f.origin, "branch", "spotlight/later")

	replayed := f.checkout("")
	replayed.Ref = started
	options := f.options()
	options.Frozen = true

	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != started {
		t.Errorf("origin/main is at %s, want it where the restored checkout saw it, %s", got, started)
	}
	if refs := git(t, f.tree(), "for-each-ref", "--format=%(refname)"); strings.Contains(refs, "spotlight/later") {
		t.Errorf("a branch pushed since shows: %s", refs)
	}
}

func TestAFrozenCloneKeepsOnlyWhatTheReplayedCommitContains(t *testing.T) {
	f := setUp(t)
	started := git(t, f.origin, "rev-parse", "HEAD")
	git(t, f.origin, "tag", "v1")
	git(t, f.origin, "branch", "spotlight/before")
	merged := f.commit(t, "merged.md", "the replayed run's work, merged later\n")
	git(t, f.origin, "branch", "spotlight/task-1")
	git(t, f.origin, "tag", "v2")
	git(t, f.origin, "tag", "--annotate", "--message", "later", "v3")

	replayed := f.checkout("")
	replayed.Ref = started
	options := f.options()
	options.Frozen = true

	if output, err := prepared(context.Background(), []protocol.Checkout{replayed}, options); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	refs := git(t, f.tree(), "for-each-ref", "--format=%(refname) %(objectname)")
	for _, later := range []string{"spotlight/task-1", "refs/tags/v2", "refs/tags/v3", merged} {
		if strings.Contains(refs, later) {
			t.Errorf("%s shows after the replayed commit:\n%s", later, refs)
		}
	}
	for _, kept := range []string{"refs/remotes/origin/spotlight/before", "refs/tags/v1"} {
		if !strings.Contains(refs, kept) {
			t.Errorf("%s is gone, want it kept:\n%s", kept, refs)
		}
	}
	for _, branch := range []string{"main", "origin/main", "origin/HEAD"} {
		if got := git(t, f.tree(), "rev-parse", branch); got != started {
			t.Errorf("%s is at %s, want the replayed commit %s", branch, got, started)
		}
	}
	if reflog := git(t, f.tree(), "reflog", "--all", "--format=%H"); strings.Contains(reflog, merged) {
		t.Errorf("the reflog still names the later commit:\n%s", reflog)
	}
}

func TestALiveCheckoutStillFetchesWhatWasPushedSince(t *testing.T) {
	f := setUp(t)
	f.restored(t, "spotlight/task-1")
	merged := f.commit(t, "merged.md", "merged since\n")

	if output, err := prepared(context.Background(), []protocol.Checkout{f.checkout("spotlight/task-1")}, f.options()); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "origin/main"); got != merged {
		t.Errorf("origin/main is at %s, want what was pushed since, %s", got, merged)
	}
}

func TestAFrozenCheckoutRefusesToStartWithoutItsCommit(t *testing.T) {
	f := setUp(t)
	options := f.options()
	options.Frozen = true

	if _, err := prepared(context.Background(), []protocol.Checkout{f.checkout("")}, options); err == nil {
		t.Error("a frozen checkout with no commit to start from was prepared")
	}
}
