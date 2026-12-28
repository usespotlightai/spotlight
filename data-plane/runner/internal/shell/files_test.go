package shell_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

func TestReadsAFileUpToItsLimit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(path, []byte("12345"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got, err := shell.ReadFile(context.Background(), path, 5, account.OwnerOf(nil)); err != nil || string(got) != "12345" {
		t.Errorf("a file at the limit: %q, %v", got, err)
	}
	if _, err := shell.ReadFile(context.Background(), path, 4, account.OwnerOf(nil)); !errors.Is(err, syscall.EFBIG) {
		t.Errorf("a file over the limit: %v", err)
	}
}

func TestABareCommandGetsNothingOfTheRunnersEnvironment(t *testing.T) {
	t.Setenv("SOMETHING_PRIVATE", "made-up")
	got, err := shell.Run(context.Background(), shell.Command{As: account.OwnerOf(nil), Bare: true, Env: map[string]string{"LC_ALL": "C"}, Name: "env"})
	if err != nil || strings.Contains(got, "made-up") || !strings.Contains(got, "LC_ALL=C") {
		t.Errorf("got %q, %v", got, err)
	}
}

// A module cache has folders nobody may write to. As root nothing kept Spotlight from removing them.
func TestRemovesFoldersThatTheirOwnerMayNotWriteTo(t *testing.T) {
	root := t.TempDir()
	outside := filepath.Join(root, "outside")
	cache := filepath.Join(root, "cache")
	for _, dir := range []string{outside, filepath.Join(cache, "module", "inner")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "file"), nil, 0o444); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(cache, "module", "link")); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{outside, filepath.Join(cache, "module", "inner"), filepath.Join(cache, "module"), cache} {
		if err := os.Chmod(dir, 0o555); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _ = os.Chmod(outside, 0o755) })

	if err := shell.RemoveAll(context.Background(), account.OwnerOf(nil), cache); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(cache); !os.IsNotExist(err) {
		t.Errorf("the folder is still there: %v", err)
	}
	if info, err := os.Stat(outside); err != nil || info.Mode().Perm() != 0o555 {
		t.Errorf("it changed a folder behind a link: %v, %v", info.Mode(), err)
	}
}

func TestGitAnswersWithoutItsWarnings(t *testing.T) {
	t.Setenv("GIT_TRACE", "1")
	dir := t.TempDir()
	if said, err := shell.Git(context.Background(), dir, account.OwnerOf(nil), "init", "--quiet"); err != nil || said != "" {
		t.Errorf("git init said %q, %v", said, err)
	}
	if said, err := shell.Git(context.Background(), dir, account.OwnerOf(nil), "rev-parse", "nothing"); err == nil || !strings.Contains(said, "unknown revision") {
		t.Errorf("a failure said %q, %v", said, err)
	}
}
