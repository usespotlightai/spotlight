package prepare_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/prepare"
)

// sandboxPath makes a directory holding only the given programs, each a script with body, to stand for the PATH
// of a sandbox's image.
func sandboxPath(t *testing.T, programs map[string]string) map[string]string {
	t.Helper()

	bin := t.TempDir()
	for name, body := range programs {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return map[string]string{"PATH": bin}
}

func TestSetupSaysWhichToolTheImageLacksAndRunsNothing(t *testing.T) {
	tree := t.TempDir()

	output, err := prepare.Setup(context.Background(), tree, "uv sync --frozen && touch ran", nil, time.Minute,
		sandboxPath(t, nil))

	var missing *prepare.MissingToolError
	if !errors.As(err, &missing) {
		t.Fatalf("err %v, want a missing tool", err)
	}
	if missing.Tool != "`uv`" || missing.Command != "uv sync --frozen && touch ran" {
		t.Errorf("missing %+v", missing)
	}
	for _, want := range []string{
		"the sandbox's image has no `uv`, which `uv sync --frozen && touch ran` needs.",
		"Set `image` on the line's repository to a runner image that has `uv`",
		"or install it in the line's `setup` before this command.",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the error %q does not say %q", err, want)
		}
	}
	if output != "" {
		t.Errorf("output %q", output)
	}
	if _, err := os.Stat(filepath.Join(tree, "ran")); err == nil {
		t.Error("the setup ran though its tool is missing")
	}
}

func TestSetupSaysWhenPythonCannotMakeAVirtualEnvironment(t *testing.T) {
	tree := t.TempDir()
	noEnsurepip := sandboxPath(t, map[string]string{
		"python3": `case "$*" in *ensurepip*) echo "No module named ensurepip" >&2; exit 1;; esac; touch made`,
	})

	_, err := prepare.Setup(context.Background(), tree,
		"python3 -m venv .venv && .venv/bin/pip install -r requirements.txt", nil, time.Minute, noEnsurepip)

	var missing *prepare.MissingToolError
	if !errors.As(err, &missing) {
		t.Fatalf("err %v, want a missing venv module", err)
	}
	for _, want := range []string{
		"the image's python3 can't make a virtual environment with pip (no ensurepip)",
		"which `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` needs.",
		"python3-venv and python3-pip",
		"setup runs as `agent` and can't install them",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the error %q does not say %q", err, want)
		}
	}
	if _, err := os.Stat(filepath.Join(tree, "made")); err == nil {
		t.Error("the setup ran though python3 has no ensurepip")
	}
}

func TestSetupRunsWhenTheImageHasTheTool(t *testing.T) {
	withVenv := sandboxPath(t, map[string]string{"python3": "exit 0"})

	output, err := prepare.Setup(context.Background(), t.TempDir(), "python3 -m venv .venv && echo made", nil, time.Minute, withVenv)

	if err != nil || output != "made" {
		t.Fatalf("output %q, err %v", output, err)
	}
}

func TestSetupChecksOnlyTheToolItStartsWith(t *testing.T) {
	for _, command := range []string{
		// The first command installs the second's tool.
		"pip install --user poetry && poetry install",
		// The repository's own script, and shell built-ins, are the shell's to find.
		"./scripts/bootstrap.sh",
		"test -f deps || echo none",
		// Without pip, venv needs no ensurepip.
		"python3 -m venv --without-pip .venv",
	} {
		sandbox := sandboxPath(t, map[string]string{"pip": "exit 0", "python3": "exit 0"})

		_, err := prepare.Setup(context.Background(), t.TempDir(), command, nil, time.Minute, sandbox)

		var missing *prepare.MissingToolError
		if errors.As(err, &missing) {
			t.Errorf("%q: %v, want the setup run", command, err)
		}
	}
}

func TestSetupLooksPastCdAndAssignmentsForTheTool(t *testing.T) {
	for _, command := range []string{
		"cd api && uv sync --frozen",
		"UV_CACHE_DIR=/tmp/uv uv sync --frozen",
		"export CI=1; uv sync --frozen",
	} {
		tree := t.TempDir()
		if err := os.Mkdir(filepath.Join(tree, "api"), 0o755); err != nil {
			t.Fatal(err)
		}

		_, err := prepare.Setup(context.Background(), tree, command, nil, time.Minute, sandboxPath(t, nil))

		var missing *prepare.MissingToolError
		if !errors.As(err, &missing) || missing.Tool != "`uv`" {
			t.Errorf("%q: %v, want uv missing", command, err)
		}
	}
}

func TestSetupLooksForTheToolWhereItsOwnPathPutsIt(t *testing.T) {
	home := t.TempDir()
	tools := sandboxPath(t, map[string]string{"uv": "exit 0", "go": "exit 0"})["PATH"]
	if err := os.MkdirAll(filepath.Join(home, ".local"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(tools, filepath.Join(home, ".local", "bin")); err != nil {
		t.Fatal(err)
	}

	for _, command := range []string{
		"export PATH=$HOME/.local/bin:$PATH && uv sync",
		"export PATH=" + tools + ":$PATH; uv sync",
		"PATH=" + tools + ":$PATH go build ./...",
		"cd api && PATH=$HOME/.local/bin:$PATH uv sync",
	} {
		tree := t.TempDir()
		if err := os.Mkdir(filepath.Join(tree, "api"), 0o755); err != nil {
			t.Fatal(err)
		}
		env := sandboxPath(t, nil)
		env["HOME"] = home

		_, err := prepare.Setup(context.Background(), tree, command, nil, time.Minute, env)

		if err != nil {
			t.Errorf("%q: %v, want the setup run", command, err)
		}
	}
}

func TestSetupChecksATooNarrowPathItSetsItself(t *testing.T) {
	empty := t.TempDir()

	for _, command := range []string{
		"export PATH=" + empty + " && uv sync",
		"PATH=" + empty + " uv sync",
	} {
		env := sandboxPath(t, map[string]string{"uv": "exit 0"})

		_, err := prepare.Setup(context.Background(), t.TempDir(), command, nil, time.Minute, env)

		var missing *prepare.MissingToolError
		if !errors.As(err, &missing) || missing.Tool != "`uv`" {
			t.Errorf("%q: %v, want uv missing", command, err)
		}
	}
}

func TestSetupAllShowsTheMissingToolInTheStepsOutput(t *testing.T) {
	tree := t.TempDir()
	write(t, filepath.Join(tree, "api", "go.sum"), "")

	output, failures := prepare.SetupAll(context.Background(), tree, []prepare.SetupStep{
		{Dir: "api", Command: "go mod download"},
	}, nil, time.Minute, sandboxPath(t, nil))

	var missing *prepare.MissingToolError
	if len(failures) != 1 || !errors.As(failures[0], &missing) {
		t.Fatalf("failures %v, want go missing", failures)
	}
	if !strings.HasPrefix(failures[0].Error(), "setup failed in api/ (`go mod download`): the sandbox's image has no `go`") {
		t.Errorf("failure %q", failures[0])
	}
	if !strings.Contains(output, "== `go mod download` in api/ · not run in") ||
		!strings.Contains(output, "the sandbox's image has no `go`, which `go mod download` needs.") {
		t.Errorf("output %q, want the step not run and why", output)
	}
}
