package prepare_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func mirrorOf(t *testing.T, mirrors, name string) string {
	t.Helper()

	source := t.TempDir()
	git(t, source, "init", "--quiet", "--initial-branch", "trunk")
	write(t, filepath.Join(source, "package-lock.json"), "{}")
	git(t, source, "add", ".")
	git(t, source, "commit", "--quiet", "-m", "one")

	mirror := filepath.Join(mirrors, name+".git")
	git(t, mirrors, "clone", "--quiet", "--bare", source, mirror)
	return mirror
}

func TestAWarmCheckoutIsClonedFromTheHostsMirrorAtItsDefaultBranch(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()
	mirrorOf(t, mirrors, "web")

	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}

	if got := git(t, filepath.Join(dir, "web"), "branch", "--show-current"); got != "trunk" {
		t.Errorf("the warm checkout is on %q, want trunk", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "web", "package-lock.json")); err != nil {
		t.Errorf("the warm checkout has no files: %v", err)
	}
}

func TestAWarmCheckoutIsClonedFromAMirrorThatAnotherUserOwns(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()
	mirrorOf(t, mirrors, "web")
	t.Setenv("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1")

	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "web", "package-lock.json")); err != nil {
		t.Errorf("the warm checkout has no files: %v", err)
	}
}

func TestAWarmCheckoutKeepsTheUsersGlobalGitConfig(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()
	mirrorOf(t, mirrors, "web")
	home := t.TempDir()
	write(t, filepath.Join(home, ".gitconfig"), "[clone]\n\tdefaultRemoteName = upstream\n")
	t.Setenv("HOME", home)

	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	if got := git(t, filepath.Join(dir, "web"), "remote"); got != "upstream" {
		t.Errorf("the warm checkout's remote is %q, want the user's upstream", got)
	}
}

func TestAWarmCheckoutRefusesAMissingMirrorOrAMirrorWithNoDefaultBranch(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()

	err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"})
	if err == nil || !strings.Contains(err.Error(), "no mirror of web") {
		t.Errorf("a missing mirror gave %v", err)
	}

	mirror := mirrorOf(t, mirrors, "api")
	git(t, mirror, "symbolic-ref", "HEAD", "refs/heads/gone")

	err = prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "api"})
	if err == nil || !strings.Contains(err.Error(), "names no default branch") {
		t.Errorf("a mirror with a dangling HEAD gave %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "api")); !os.IsNotExist(err) {
		t.Errorf("the empty clone stayed: %v", err)
	}
}

func TestAWarmCheckoutRefusesAPathOutsideTheWorkspace(t *testing.T) {
	for _, path := range []string{"../web", "a/b", ""} {
		if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), t.TempDir(), t.TempDir(), protocol.WarmCheckout{Path: path}); err == nil {
			t.Errorf("the path %q was taken", path)
		}
	}
}

func TestALatestCheckoutMovesToTheMirrorsHeadAndKeepsOnlyIgnoredFiles(t *testing.T) {
	source, mirrors, dir := t.TempDir(), t.TempDir(), t.TempDir()
	git(t, source, "init", "--quiet", "--initial-branch", "trunk")
	write(t, filepath.Join(source, ".gitignore"), "node_modules/\n")
	write(t, filepath.Join(source, "README"), "one\n")
	git(t, source, "add", ".")
	git(t, source, "commit", "--quiet", "-m", "one")
	mirror := filepath.Join(mirrors, "web.git")
	git(t, mirrors, "clone", "--quiet", "--bare", source, mirror)
	checkout := protocol.WarmCheckout{Path: "web"}
	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, checkout); err != nil {
		t.Fatal(err)
	}
	tree := filepath.Join(dir, "web")
	write(t, filepath.Join(tree, "README"), "edited\n")
	write(t, filepath.Join(tree, "notes.txt"), "untracked\n")
	write(t, filepath.Join(tree, "node_modules", "kept.js"), "installed\n")

	write(t, filepath.Join(source, "README"), "two\n")
	git(t, source, "commit", "--quiet", "-am", "two")
	git(t, mirror, "fetch", "--quiet", source, "+refs/heads/*:refs/heads/*")
	head := git(t, source, "rev-parse", "HEAD")

	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, checkout); err != nil {
		t.Fatal(err)
	}
	if got := git(t, tree, "rev-parse", "HEAD"); got == head {
		t.Error("a plain warm checkout moved to the mirror's head")
	}

	if err := prepare.LatestFromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, checkout); err != nil {
		t.Fatal(err)
	}
	if got := git(t, tree, "rev-parse", "HEAD"); got != head {
		t.Errorf("the checkout is at %s, want the mirror's head %s", got, head)
	}
	if got := git(t, tree, "branch", "--show-current"); got != "trunk" {
		t.Errorf("the checkout is on %q, want trunk", got)
	}
	if body, _ := os.ReadFile(filepath.Join(tree, "README")); string(body) != "two\n" {
		t.Errorf("README holds %q", body)
	}
	if _, err := os.Stat(filepath.Join(tree, "notes.txt")); !os.IsNotExist(err) {
		t.Errorf("an untracked file is left: %v", err)
	}
	if _, err := os.Stat(filepath.Join(tree, "node_modules", "kept.js")); err != nil {
		t.Errorf("the installed dependencies are gone: %v", err)
	}
}

func latestFixture(t *testing.T) (source, mirror, mirrors, dir, tree string) {
	t.Helper()
	source, mirrors, dir = t.TempDir(), t.TempDir(), t.TempDir()
	git(t, source, "init", "--quiet", "--initial-branch", "trunk")
	write(t, filepath.Join(source, "README"), "one\n")
	git(t, source, "add", ".")
	git(t, source, "commit", "--quiet", "-m", "one")
	mirror = filepath.Join(mirrors, "web.git")
	git(t, mirrors, "clone", "--quiet", "--bare", source, mirror)
	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	return source, mirror, mirrors, dir, filepath.Join(dir, "web")
}

func advance(t *testing.T, source, mirror, readme string) string {
	t.Helper()
	write(t, filepath.Join(source, "README"), readme)
	git(t, source, "commit", "--quiet", "-am", readme)
	git(t, mirror, "fetch", "--quiet", source, "+refs/heads/*:refs/heads/*")
	return git(t, source, "rev-parse", "HEAD")
}

func TestALatestCheckoutFindsTheDefaultBranchBesideATagOfItsName(t *testing.T) {
	source, mirror, mirrors, dir, tree := latestFixture(t)
	git(t, mirror, "tag", "trunk")
	head := advance(t, source, mirror, "two\n")

	if err := prepare.LatestFromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	if got := git(t, tree, "rev-parse", "HEAD"); got != head {
		t.Errorf("the checkout is at %s, want %s", got, head)
	}
	if got := git(t, tree, "branch", "--show-current"); got != "trunk" {
		t.Errorf("the checkout is on %q, want trunk", got)
	}
}

func TestALatestCheckoutEndsARebaseInProgress(t *testing.T) {
	source, mirror, mirrors, dir, tree := latestFixture(t)
	write(t, filepath.Join(tree, "README"), "mine\n")
	git(t, tree, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-am", "mine")
	head := advance(t, source, mirror, "theirs\n")
	git(t, tree, "fetch", "--quiet", mirror, "trunk")
	rebase := exec.Command("git", "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "FETCH_HEAD")
	rebase.Dir = tree
	if err := rebase.Run(); err == nil {
		t.Fatal("the rebase had no conflict")
	}

	if err := prepare.LatestFromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, protocol.WarmCheckout{Path: "web"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(tree, ".git", "rebase-merge")); !os.IsNotExist(err) {
		t.Errorf("the rebase is still in progress: %v", err)
	}
	if got := git(t, tree, "status", "--porcelain"); got != "" {
		t.Errorf("the checkout has changes: %q", got)
	}
	if got := git(t, tree, "rev-parse", "HEAD"); got != head {
		t.Errorf("the checkout is at %s, want %s", got, head)
	}
}

func TestABaseIsMadeAgainOverFoldersThatTheirOwnerMayNotWriteTo(t *testing.T) {
	mirrors, dir := t.TempDir(), t.TempDir()
	mirrorOf(t, mirrors, "web")
	web := protocol.WarmCheckout{Path: "web"}
	if err := prepare.FromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, web); err != nil {
		t.Fatal(err)
	}
	cache := filepath.Join(dir, "web", "cache")
	write(t, filepath.Join(cache, "module"), "read only")
	if err := os.Chmod(cache, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(cache, 0o755) })

	if err := prepare.LatestFromMirror(context.Background(), account.OwnerOf(nil), mirrors, dir, web); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(cache); !os.IsNotExist(err) {
		t.Errorf("the folder is still there: %v", err)
	}
}
