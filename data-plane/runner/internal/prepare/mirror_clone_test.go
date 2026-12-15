package prepare_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestClonesFromAMirrorWhoseCommitGraphHoldsTheBranch(t *testing.T) {
	f := setUp(t)
	head := f.commit(t, "CHANGELOG.md", "merged\n")
	options := f.mirrored(t)
	// A gc in the mirror writes this graph; git then failed the checkout with "unable to parse commit" (R11-P3-63).
	git(t, filepath.Join(options.Mirrors, "acme", "api.git"), "commit-graph", "write", "--reachable")

	// Over a transport, as through the proxy: a clone from a local path takes git's shortcut, which never fails so.
	checkout := f.checkout("")
	checkout.Remote = "file://" + f.origin

	output, err := prepared(context.Background(), []protocol.Checkout{checkout}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != head {
		t.Errorf("at %s, want %s", got, head)
	}
	if strings.Contains(output, "again without the host's mirror") {
		t.Errorf("cloned twice: %q", output)
	}
}

// failingWithTheMirror puts a git first on PATH that clones as asked, then fails with message whenever the clone
// borrows from a mirror. It returns the file each clone that borrowed from a mirror leaves a line in.
func failingWithTheMirror(t *testing.T, message string) string {
	t.Helper()

	real, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is not installed")
	}

	bin := t.TempDir()
	borrowed := filepath.Join(bin, "borrowed")
	script := `#!/bin/sh
for arg in "$@"; do
  if [ "$arg" = --reference-if-able ]; then
    echo borrowed >> '` + borrowed + `'
    '` + real + `' "$@" || exit $?
    printf '%s\n' '` + message + `' >&2
    exit 128
  fi
done
exec '` + real + `' "$@"
`
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	return borrowed
}

func clonesThatBorrowed(t *testing.T, borrowed string) int {
	t.Helper()

	lines, err := os.ReadFile(borrowed)
	if os.IsNotExist(err) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	return strings.Count(string(lines), "\n")
}

func TestClonesAgainWithoutTheMirrorWhenTheCheckoutCameOutIncomplete(t *testing.T) {
	f := setUp(t)
	head := f.commit(t, "CHANGELOG.md", "merged\n")
	options := f.mirrored(t)
	borrowed := failingWithTheMirror(t, "fatal: unable to parse commit "+head+"\nwarning: Clone succeeded, but checkout failed.")

	output, err := prepared(context.Background(), []protocol.Checkout{f.checkout("")}, options)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}

	if got := clonesThatBorrowed(t, borrowed); got != 1 {
		t.Errorf("%d clones borrowed from the mirror, want 1", got)
	}
	if got := git(t, f.tree(), "rev-parse", "HEAD"); got != head {
		t.Errorf("at %s, want %s", got, head)
	}
	if !strings.Contains(output, "cloning acme/api again without the host's mirror") {
		t.Errorf("output %q", output)
	}
	if _, err := os.Stat(filepath.Join(f.tree(), ".git", "objects", "info", "alternates")); !os.IsNotExist(err) {
		t.Errorf("the clone leans on the mirror: %v", err)
	}
}

func TestFailsWithoutCloningAgainWhenTheMirrorIsNotWhyTheCloneFailed(t *testing.T) {
	f := setUp(t)
	options := f.mirrored(t)
	borrowed := failingWithTheMirror(t, "fatal: README.md: smudge filter lfs failed\nwarning: Clone succeeded, but checkout failed.")

	output, err := prepared(context.Background(), []protocol.Checkout{f.checkout("")}, options)
	if err == nil || !strings.Contains(err.Error(), "smudge filter lfs failed") {
		t.Fatalf("got %v\n%s", err, output)
	}

	if got := clonesThatBorrowed(t, borrowed); got != 1 {
		t.Errorf("%d clones borrowed from the mirror, want 1", got)
	}
	if strings.Contains(output, "again without the host's mirror") {
		t.Errorf("cloned again: %q", output)
	}
}
