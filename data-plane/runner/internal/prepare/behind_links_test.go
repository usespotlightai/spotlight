package prepare_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

// An earlier run can leave links where prepare makes, moves and removes folders. They lead it to nothing of root's.
func TestPrepareChangesNothingOfTheRunnersBehindALink(t *testing.T) {
	agent := theAgent(t)

	t.Run("the folder of a checkout", func(t *testing.T) {
		f, roots := forBoth(t), reachable(t)
		if err := os.MkdirAll(f.workspace, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(roots, filepath.Join(f.workspace, "acme")); err != nil {
			t.Fatal(err)
		}
		own(t, agent, f.workspace)
		_, _ = preparedAs(context.Background(), agent, []protocol.Checkout{f.checkout("spotlight/task-1")}, f.options())
		if made, _ := os.ReadDir(roots); len(made) > 0 {
			t.Errorf("made %s in a folder of root", made[0].Name())
		}
	})

	t.Run("the git folder of a checkout", func(t *testing.T) {
		f, roots := forBoth(t), filepath.Join(reachable(t), "roots")
		git(t, filepath.Dir(roots), "clone", "--quiet", f.origin, roots)
		write(t, filepath.Join(roots, ".git", "rebase-merge", "kept"), "root's\n")
		before := git(t, roots, "config", "--list", "--local")
		if err := os.MkdirAll(f.tree(), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(filepath.Join(roots, ".git"), filepath.Join(f.tree(), ".git")); err != nil {
			t.Fatal(err)
		}
		own(t, agent, f.workspace)
		_, _ = preparedAs(context.Background(), agent, []protocol.Checkout{f.checkout("spotlight/task-1")}, f.options())
		if git(t, roots, "config", "--list", "--local") != before {
			t.Error("changed the settings of a repository of root")
		}
		if _, err := os.Stat(filepath.Join(roots, ".git", "rebase-merge", "kept")); err != nil {
			t.Error("removed a file of root")
		}
	})

	t.Run("the git folder a warm checkout names", func(t *testing.T) {
		_ = forBoth(t)
		mirrors, dir := reachable(t), reachable(t)
		source := mirrorOf(t, mirrors, "web")
		roots := filepath.Join(reachable(t), "roots")
		git(t, filepath.Dir(roots), "clone", "--quiet", source, roots)
		kept := filepath.Join(roots, ".git", "MERGE_MSG")
		write(t, kept, "root's\n")
		write(t, filepath.Join(dir, "web", ".git"), "gitdir: "+filepath.Join(roots, ".git")+"\n")
		own(t, agent, dir)
		_ = prepare.LatestFromMirror(context.Background(), account.OwnerOf(agent), mirrors, dir, protocol.WarmCheckout{Path: "web"})
		if _, err := os.Stat(kept); err != nil {
			t.Error("removed a file of root")
		}
	})
}
