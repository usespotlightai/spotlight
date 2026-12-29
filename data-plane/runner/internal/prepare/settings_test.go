package prepare_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func home(t *testing.T, settings string) string {
	t.Helper()
	dir := t.TempDir()
	write(t, filepath.Join(dir, ".gitconfig"), settings)
	t.Setenv("HOME", dir)
	return dir
}

// The agent can leave a mistake in its own git settings. Git then works nowhere, and the checkout may be fine.
func TestKeepsACheckoutInPlaceWhenTheAgentsGitSettingsAreBroken(t *testing.T) {
	for name, settings := range map[string]string{
		"everywhere":            "[broken\n",
		"only in the workspace": "[includeIf \"gitdir:**/api/\"]\n\tpath = broken\n",
	} {
		t.Run(name, func(t *testing.T) {
			f := setUp(t)
			checkout := f.restored(t, "spotlight/task-1")
			write(t, filepath.Join(f.tree(), "notes.md"), "kept\n")
			dir := home(t, settings)
			write(t, filepath.Join(dir, "broken"), "[broken\n")

			_, err := prepared(context.Background(), []protocol.Checkout{checkout}, f.options())
			if err == nil || !strings.Contains(err.Error(), "bad config") || !strings.Contains(err.Error(), "left acme/api as it is") {
				t.Errorf("got %v", err)
			}
			if _, err := os.Stat(filepath.Join(f.tree(), "notes.md")); err != nil {
				t.Errorf("the checkout is gone: %v", err)
			}
			if aside, _ := filepath.Glob(f.tree() + ".unusable*"); len(aside) > 0 {
				t.Errorf("moved a good checkout to %v", aside)
			}
		})
	}
}

func TestMovesACheckoutAsideWhenItsOwnSettingsAreBroken(t *testing.T) {
	f := setUp(t)
	checkout := f.restored(t, "spotlight/task-1")
	write(t, filepath.Join(f.tree(), ".git", "config"), "[broken\n")

	if output, err := prepared(context.Background(), []protocol.Checkout{checkout}, f.options()); err != nil {
		t.Fatalf("prepare: %v\n%s", err, output)
	}
	if _, err := os.Stat(f.tree() + ".unusable"); err != nil {
		t.Error(err)
	}
}

// Git's warnings are no changes, and nobody types the password of the agent's signing key.
func TestRebasesWithWarningsAndWithSignedCommits(t *testing.T) {
	f := setUp(t)
	checkout := f.restored(t, "spotlight/task-1")
	write(t, filepath.Join(f.tree(), "mine.md"), "mine\n")
	git(t, f.tree(), "add", "--all")
	git(t, f.tree(), "commit", "--quiet", "--message", "mine")
	pushed := f.push(t, "spotlight/task-1", "theirs.md", "theirs\n")
	home(t, "[commit]\n\tgpgSign = true\n[gpg]\n\tprogram = false\n")
	t.Setenv("GIT_TRACE", "1")

	done, err := prepare.Checkouts(context.Background(), account.OwnerOf(nil), []protocol.Checkout{checkout}, f.options())
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, done.Output)
	}
	t.Setenv("GIT_TRACE", "0")
	if got := git(t, f.tree(), "rev-parse", "HEAD~1"); got != pushed || !strings.Contains(done.Output, "rebased the commits") {
		t.Errorf("the commit is on %s, want %s\n%s", got, pushed, done.Output)
	}
}
