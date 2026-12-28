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
