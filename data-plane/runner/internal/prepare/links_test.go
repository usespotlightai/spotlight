package prepare_test

import (
	"context"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

// A setup is skipped when its inputs are the same, so a link must never hide a change.
func TestALinkedLockfileNeverHidesAChange(t *testing.T) {
	for name, c := range map[string]struct {
		to     func(tree, outside string) string
		inside bool
	}{
		"a link within the checkout":                 {func(_, _ string) string { return "../lib/package.json" }, true},
		"a link to a whole path within the checkout": {func(tree, _ string) string { return filepath.Join(tree, "lib", "package.json") }, true},
		"a link out of the checkout":                 {func(_, outside string) string { return outside }, false},
	} {
		t.Run(name, func(t *testing.T) {
			tree, outside := t.TempDir(), filepath.Join(t.TempDir(), "package.json")
			git(t, tree, "init", "--quiet")
			behind := filepath.Join(tree, "lib", "package.json")
			write(t, behind, "one")
			write(t, outside, "one")
			// Only the link may show the change, so git does not list the file itself.
			write(t, filepath.Join(tree, ".gitignore"), "lib/\n")
			if err := os.MkdirAll(filepath.Join(tree, "web"), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(c.to(tree, outside), filepath.Join(tree, "web", "package.json")); err != nil {
				t.Fatal(err)
			}

			before, err := prepare.SetupInputs(context.Background(), account.OwnerOf(nil), tree, "npm ci")
			if !c.inside {
				if err == nil {
					t.Error("says what the setup depends on, without the file outside")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			write(t, behind, "two")
			if after, err := prepare.SetupInputs(context.Background(), account.OwnerOf(nil), tree, "npm ci"); err != nil || after == before {
				t.Errorf("a change behind the link does not count: %v", err)
			}
		})
	}
}

func TestATrackedLockfileInAFolderThatLeadsOutsideHidesNoChange(t *testing.T) {
	tree, outside := t.TempDir(), t.TempDir()
	git(t, tree, "init", "--quiet")
	write(t, filepath.Join(tree, "web", "package.json"), "one")
	write(t, filepath.Join(outside, "package.json"), "one")
	git(t, tree, "add", "web")
	if err := os.RemoveAll(filepath.Join(tree, "web")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(tree, "web")); err != nil {
		t.Fatal(err)
	}
	if _, err := prepare.SetupInputs(context.Background(), account.OwnerOf(nil), tree, "npm ci"); err == nil {
		t.Error("says what the setup depends on, without the file outside")
	}
}

func TestAPipeInACheckoutDoesNotHoldTheLookForASetup(t *testing.T) {
	tree := t.TempDir()
	git(t, tree, "init", "--quiet")
	write(t, filepath.Join(tree, "package.json"), "{}")
	git(t, tree, "add", "package.json")
	if err := os.Remove(filepath.Join(tree, "package.json")); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(filepath.Join(tree, "package.json"), 0o644); err != nil {
		t.Fatal(err)
	}
	looked := make(chan struct{})
	go func() {
		defer close(looked)
		_, _ = prepare.SetupInputs(context.Background(), account.OwnerOf(nil), tree, "npm ci")
	}()
	select {
	case <-looked:
	case <-time.After(20 * time.Second):
		t.Fatal("waits for a pipe of the agent")
	}
}
