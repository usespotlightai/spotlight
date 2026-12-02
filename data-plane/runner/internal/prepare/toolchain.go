package prepare

import (
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strings"
)

// MissingToolError says that a setup failed because the sandbox's image lacks a tool it needs, so the person reads
// what to change instead of a shell's "not found".
type MissingToolError struct {
	// Command is the setup that needs the tool.
	Command string
	// Tool is what the image lacks, as a person names it: "`uv`", or "Python's venv module".
	Tool string
	// Why says, where it helps, what the image has instead, as "the image's Python has no venv module".
	Why string
	// Fix says what to change, where the usual fix does not apply.
	Fix string
}

func (e *MissingToolError) Error() string {
	lacks := fmt.Sprintf("the sandbox's image has no %s", e.Tool)
	if e.Why != "" {
		lacks = e.Why
	}
	fix := e.Fix
	if fix == "" {
		fix = fmt.Sprintf(
			"Set `image` on the line's repository to a runner image that has %s, or install it in the line's `setup` before this command.",
			e.Tool,
		)
	}
	return fmt.Sprintf("%s, which `%s` needs. %s", lacks, e.Command, fix)
}

// commandNotFound is how a shell says it found no program to run: dash's "sh: 1: uv: not found", bash's "bash: line
// 3: go: command not found". A name with a slash in it is a file of the repository's own, not the image's.
var commandNotFound = regexp.MustCompile(`(?m)^\S.*?: ([^\s/:]+): (?:command )?not found\s*$`)

// noEnsurepip is what Python's venv module prints when it can't put pip in the new environment, as on Debian
// without python3-venv.
const noEnsurepip = "ensurepip is not available"

// missingTool reads a failed setup's exit status and output for a tool the image lacks. A shell exits 127 when it
// finds no program to run, wherever in the setup, or in a script the setup calls, that happens.
func missingTool(command, output string, err error) *MissingToolError {
	if err == nil {
		return nil
	}

	if strings.Contains(output, noEnsurepip) {
		return &MissingToolError{
			Command: command,
			Tool:    "Python's venv module with pip (Debian's python3-venv)",
			Why:     "the image's Python can't make a virtual environment with pip (no ensurepip)",
			Fix: "Set `image` on the line's repository to a runner image with Debian's python3-venv and python3-pip " +
				"packages: setup runs as `agent` and can't install them.",
		}
	}

	var exited *exec.ExitError
	if !errors.As(err, &exited) || exited.ExitCode() != 127 {
		return nil
	}
	found := commandNotFound.FindAllStringSubmatch(output, -1)
	if len(found) == 0 {
		return nil
	}
	return &MissingToolError{Command: command, Tool: "`" + found[len(found)-1][1] + "`"}
}
