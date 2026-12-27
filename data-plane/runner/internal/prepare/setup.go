package prepare

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

const DefaultSetupTimeout = 15 * time.Minute

// Setup runs command in tree as the setup of a checkout. Where it fails because the sandbox lacks a tool it needs,
// it fails with a *MissingToolError that says what to change.
func Setup(
	ctx context.Context, tree, command string, as *account.User, timeout time.Duration, env map[string]string,
) (string, error) {
	if timeout <= 0 {
		timeout = DefaultSetupTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	output, err := shell.Run(ctx, shell.Command{
		Dir: tree, Env: env, RunAs: as, Name: "/bin/sh", Args: []string{"-c", command}, Keep: shell.ExcerptFrom,
	})
	if ctx.Err() != nil {
		return shell.Excerpt(output), fmt.Errorf("did not finish within %s", timeout)
	}
	if missing := missingTool(command, output, err); missing != nil {
		return shell.Excerpt(output), missing
	}
	return shell.Excerpt(output), err
}

// toolchainTimeout bounds how long Toolchain waits for the tools to say their versions.
const toolchainTimeout = 30 * time.Second

// toolchainProbe asks for what an install is built for: the versions of Node.js and Python, the CPU architecture
// and the C library. A tool that is missing says so, which names the toolchain as well.
const toolchainProbe = "node --version; python3 --version; uname -m; { ldd --version 2>&1 || true; } | head -n 1"

// Toolchain names what a setup run in dir as as, with env, installs for. It fails where the probe could not run
// to its end.
func Toolchain(ctx context.Context, dir string, as *account.User, env map[string]string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, toolchainTimeout)
	defer cancel()

	output, err := shell.Run(ctx, shell.Command{Dir: dir, Env: env, RunAs: as, Name: "/bin/sh", Args: []string{"-c", toolchainProbe}})
	var exited *exec.ExitError
	if ctx.Err() != nil {
		return "", fmt.Errorf("the toolchain did not say its versions within %s", toolchainTimeout)
	}
	if err != nil && !errors.As(err, &exited) {
		return "", err
	}
	return output, nil
}

// PythonTravels says whether the virtual environment that a setup left in dir, if any, runs a Python that moves
// with the working copy: one under the working copy, or one of the image's, outside the home directory. A Python
// that uv downloaded lives in the home directory.
func PythonTravels(workingCopy, dir, home string) bool {
	venvPython := filepath.Join(dir, ".venv", "bin", "python")
	if _, err := os.Lstat(venvPython); errors.Is(err, fs.ErrNotExist) {
		return true
	}
	python, err := filepath.EvalSymlinks(venvPython)
	if err != nil {
		return false
	}
	return under(python, workingCopy) || !under(python, home)
}

func under(name, dir string) bool {
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		dir = resolved
	}
	inside, err := filepath.Rel(dir, name)
	return err == nil && filepath.IsLocal(inside)
}
