package prepare_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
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

func TestSetupSaysWhichToolTheImageLacks(t *testing.T) {
	_, err := prepare.Setup(context.Background(), t.TempDir(), "uv sync --frozen", account.OwnerOf(nil), time.Minute, sandboxPath(t, nil))

	var missing *prepare.MissingToolError
	if !errors.As(err, &missing) {
		t.Fatalf("err %v, want a missing tool", err)
	}
	if missing.Tool != "`uv`" || missing.Command != "uv sync --frozen" {
		t.Errorf("missing %+v", missing)
	}
	for _, want := range []string{
		"the sandbox's image has no `uv`, which `uv sync --frozen` needs.",
		"Set `image` on the line's repository to a runner image that has `uv`",
		"or install it in the line's `setup` before this command.",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the error %q does not say %q", err, want)
		}
	}
}

func TestSetupFindsAMissingToolWhereverTheSetupNeedsIt(t *testing.T) {
	for command, script := range map[string]string{
		"cd api && go mod download":                       "",
		"UV_CACHE_DIR=/tmp/uv uv sync --frozen; go build": "",
		"./bootstrap.sh":                                  "#!/bin/sh\ngo version\n",
	} {
		tree := t.TempDir()
		if err := os.Mkdir(filepath.Join(tree, "api"), 0o755); err != nil {
			t.Fatal(err)
		}
		if script != "" {
			if err := os.WriteFile(filepath.Join(tree, "bootstrap.sh"), []byte(script), 0o755); err != nil {
				t.Fatal(err)
			}
		}

		_, err := prepare.Setup(context.Background(), tree, command, account.OwnerOf(nil), time.Minute, sandboxPath(t, nil))

		var missing *prepare.MissingToolError
		if !errors.As(err, &missing) || missing.Tool != "`go`" {
			t.Errorf("%q: %v, want go missing", command, err)
		}
	}
}

func TestSetupSaysWhenPythonCannotMakeAVirtualEnvironment(t *testing.T) {
	noEnsurepip := sandboxPath(t, map[string]string{
		"python3": `echo "The virtual environment was not created successfully because ensurepip is not available." >&2; exit 1`,
	})

	_, err := prepare.Setup(context.Background(), t.TempDir(),
		"python3 -m venv .venv && .venv/bin/pip install -r requirements.txt", account.OwnerOf(nil), time.Minute, noEnsurepip)

	var missing *prepare.MissingToolError
	if !errors.As(err, &missing) {
		t.Fatalf("err %v, want a missing venv module", err)
	}
	for _, want := range []string{
		"the image's Python can't make a virtual environment with pip (no ensurepip)",
		"which `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` needs.",
		"python3-venv and python3-pip",
		"setup runs as `agent` and can't install them",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the error %q does not say %q", err, want)
		}
	}
}

func TestSetupRunsWhenTheImageHasTheTool(t *testing.T) {
	withVenv := sandboxPath(t, map[string]string{"python3": "exit 0", "echo": `printf '%s\n' "$*"`})

	output, err := prepare.Setup(context.Background(), t.TempDir(), "python3 -m venv .venv && echo made", account.OwnerOf(nil), time.Minute, withVenv)

	if err != nil || output != "made" {
		t.Fatalf("output %q, err %v", output, err)
	}
}

func TestSetupNamesNoMissingToolForOtherFailures(t *testing.T) {
	for _, command := range []string{
		// The repository's own file is missing, not a tool of the image's.
		"./scripts/bootstrap.sh",
		// The tool is there and fails on its own, though its output says "not found".
		"npm ci",
		// The setup's own exit status, with no shell message.
		"exit 127",
	} {
		sandbox := sandboxPath(t, map[string]string{"npm": `echo "npm: left-pad: not found" >&2; exit 1`})

		_, err := prepare.Setup(context.Background(), t.TempDir(), command, account.OwnerOf(nil), time.Minute, sandbox)

		var missing *prepare.MissingToolError
		if err == nil || errors.As(err, &missing) {
			t.Errorf("%q: %v, want a plain failure", command, err)
		}
	}
}

func TestSetupAllShowsTheMissingToolInTheStepsOutput(t *testing.T) {
	tree := t.TempDir()
	write(t, filepath.Join(tree, "api", "go.sum"), "")

	output, failures := prepare.SetupAll(context.Background(), tree, []prepare.SetupStep{
		{Dir: "api", Command: "go mod download"},
	}, account.OwnerOf(nil), time.Minute, sandboxPath(t, nil))

	var missing *prepare.MissingToolError
	if len(failures) != 1 || !errors.As(failures[0], &missing) {
		t.Fatalf("failures %v, want go missing", failures)
	}
	if !strings.HasPrefix(failures[0].Error(), "setup failed in api/ (`go mod download`): the sandbox's image has no `go`") {
		t.Errorf("failure %q", failures[0])
	}
	if !strings.Contains(output, "== `go mod download` in api/ · failed in") ||
		!strings.Contains(output, "the sandbox's image has no `go`, which `go mod download` needs.") ||
		!strings.Contains(output, "not found") {
		t.Errorf("output %q, want the step failed, why, and the shell's own output", output)
	}
}
