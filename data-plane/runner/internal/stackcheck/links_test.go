package stackcheck

import (
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
)

// A checkout of the agent, and a folder only the runner may write.
func checkoutOfAgent(t *testing.T) (o Options, tree, private string) {
	t.Helper()
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and an agent user")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	private = t.TempDir()
	for at := dir; at != os.TempDir() && at != "/"; at = filepath.Dir(at) {
		_ = os.Chmod(at, 0o755)
	}
	tree = filepath.Join(dir, "api")
	for _, args := range [][]string{
		{"init", "--quiet", tree},
		{"-C", tree, "-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "--quiet", "--allow-empty", "-m", "one"},
		{"-C", tree, "update-ref", BaseRef, "HEAD"},
	} {
		if out, err := exec.Command("git", args...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
	}
	if err := os.WriteFile(filepath.Join(tree, "new.txt"), []byte("new\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "-C", tree, "add", "new.txt").CombinedOutput(); err != nil {
		t.Fatalf("git add: %v: %s", err, out)
	}
	if out, err := exec.Command("chown", "-R", name, dir).CombinedOutput(); err != nil {
		t.Fatalf("chown: %v: %s", err, out)
	}
	return Options{Dir: dir, As: account.OwnerOf(agent), Log: slog.New(slog.NewTextHandler(io.Discard, nil))}, tree, private
}

func TestADiffWritesNoFileOfTheRunner(t *testing.T) {
	o, tree, private := checkoutOfAgent(t)
	file := filepath.Join(private, "settings")
	if err := os.WriteFile(file, []byte("of the runner"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(file, filepath.Join(tree, ".git", "spotlight-stack-index")); err != nil {
		t.Fatal(err)
	}

	diff, err := o.Diff(t.Context(), tree)
	if got, _ := os.ReadFile(file); string(got) != "of the runner" {
		t.Error("the diff wrote a file of the runner")
	}
	if err != nil || diff == "" {
		t.Errorf("the diff is %q, %v", diff, err)
	}
}

func TestADiffShowsTheAgentNoFileOfTheRunner(t *testing.T) {
	o, tree, private := checkoutOfAgent(t)
	secret, taken := filepath.Join(private, "secret"), filepath.Join(o.Dir, "taken")
	if err := os.WriteFile(secret, []byte("made-up-secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(tree, ".git", "index")); err != nil {
		t.Fatal(err)
	}
	for at, to := range map[string]string{"index": secret, "spotlight-stack-index": taken} {
		if err := os.Symlink(to, filepath.Join(tree, ".git", at)); err != nil {
			t.Fatal(err)
		}
	}

	_, _ = o.Diff(t.Context(), tree)
	if got, _ := os.ReadFile(taken); string(got) == "made-up-secret" {
		t.Error("the diff copied a file of the runner to the agent")
	}
}

func TestAMirrorIsNamedInTheCheckoutAlone(t *testing.T) {
	o, tree, private := checkoutOfAgent(t)
	file := filepath.Join(private, "settings")
	if err := os.WriteFile(file, []byte("of the runner"), 0o644); err != nil {
		t.Fatal(err)
	}
	o.Mirrors = t.TempDir()
	if err := os.MkdirAll(filepath.Join(o.Mirrors, "api.git", "objects"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(file, filepath.Join(tree, ".git", "objects", "info", "alternates")); err != nil {
		t.Fatal(err)
	}
	o.useMirrorAlternates(t.Context(), tree, "api")
	if got, _ := os.ReadFile(file); string(got) != "of the runner" {
		t.Errorf("wrote %q to a file of the runner", got)
	}
}

// The index behind the link is a whole one, so only who reads it decides whether the diff goes on.
func TestADiffReadsNoIndexTheAgentCannotRead(t *testing.T) {
	o, tree, private := checkoutOfAgent(t)
	index, hidden := filepath.Join(tree, ".git", "index"), filepath.Join(private, "index")
	content, err := os.ReadFile(index)
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(os.WriteFile(hidden, content, 0o600), os.Remove(index), os.Symlink(hidden, index)); err != nil {
		t.Fatal(err)
	}
	_, done, err := o.stagedWorktree(t.Context(), tree)
	if err == nil {
		done()
	}
	if err == nil || !strings.Contains(err.Error(), "copy") {
		t.Errorf("the copy of an index of the runner gave %v", err)
	}
}

func TestRemovesNoFileOfTheRunnerBehindALink(t *testing.T) {
	o, tree, private := checkoutOfAgent(t)
	kept := filepath.Join(private, "kept.lock")
	if err := os.WriteFile(kept, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(filepath.Join(tree, ".git", "refs", "spotlight")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(private, filepath.Join(tree, ".git", "refs", "spotlight")); err != nil {
		t.Fatal(err)
	}
	o.unlock(t.Context(), tree)
	if _, err := os.Stat(kept); err != nil {
		t.Fatal("unlock removed a file of the runner")
	}
	o.drop(t.Context(), filepath.Join(tree, ".git", "refs", "spotlight", "kept.lock"))
	if _, err := os.Stat(kept); err != nil {
		t.Error("drop removed a file of the runner")
	}
}

// Each git of a push's diff runs as the agent, also the one that makes the copy.
func TestAPushIsDiffedAsTheAgent(t *testing.T) {
	o, tree, _ := checkoutOfAgent(t)
	origin := t.TempDir()
	for at := origin; at != os.TempDir() && at != "/"; at = filepath.Dir(at) {
		_ = os.Chmod(at, 0o755)
	}
	o.Remote = origin
	if out, err := exec.Command("cp", "-a", tree, filepath.Join(origin, "api")).CombinedOutput(); err != nil {
		t.Fatalf("cp: %v: %s", err, out)
	}
	head, err := exec.Command("git", "-c", "safe.directory=*", "-C", tree, "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatal(err)
	}
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	said := filepath.Join(o.Dir, "said")
	bin := filepath.Join(o.Dir, "bin")
	script := "#!/bin/sh\nid -u >> '" + said + "'\nexec '" + real + "' \"$@\"\n"
	if err := errors.Join(os.Mkdir(bin, 0o755), os.WriteFile(filepath.Join(bin, "git"), []byte(script), 0o755)); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))

	id := strings.TrimSpace(string(head))
	if _, _, failed := o.diffPush(t.Context(), protocol.PushDiff{DiffID: "pd_1", Repository: "api", BaseTip: id, Head: id}); failed != "" {
		t.Fatal(failed)
	}
	ran, err := os.ReadFile(said)
	if err != nil {
		t.Fatal(err)
	}
	for _, uid := range strings.Fields(string(ran)) {
		if uid != strconv.Itoa(int(as(t, o).UID)) {
			t.Fatalf("git ran as %s", uid)
		}
	}
}

func as(t *testing.T, o Options) *account.User {
	t.Helper()
	user, err := o.As.User()
	if err != nil {
		t.Fatal(err)
	}
	return user
}
