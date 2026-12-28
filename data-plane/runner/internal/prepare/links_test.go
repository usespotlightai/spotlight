package prepare_test

import (
	"context"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func TestASetupDependsOnNoFileOutsideTheCheckout(t *testing.T) {
	outside := filepath.Join(t.TempDir(), "package.json")
	tree := t.TempDir()
	git(t, tree, "init", "--quiet")
	write(t, filepath.Join(tree, "lib", "package.json"), `{"name":"lib"}`)
	for at, to := range map[string]string{"package.json": outside, "web/package.json": "../lib/package.json"} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(tree, at)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(to, filepath.Join(tree, at)); err != nil {
			t.Fatal(err)
		}
	}
	inputs := func() string {
		got, err := prepare.SetupInputs(context.Background(), tree, "npm ci")
		if err != nil {
			t.Fatal(err)
		}
		return got
	}

	write(t, outside, "one")
	first := inputs()
	write(t, outside, "two")
	if inputs() != first {
		t.Error("a file outside the checkout counts for its setup")
	}
	write(t, filepath.Join(tree, "lib", "package.json"), `{"name":"other"}`)
	if inputs() == first {
		t.Error("a file behind a link within the checkout does not count for its setup")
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
		_, _ = prepare.SetupInputs(context.Background(), tree, "npm ci")
	}()
	select {
	case <-looked:
	case <-time.After(20 * time.Second):
		t.Fatal("waits for a pipe of the agent")
	}
}
