package prepare

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

// MissingToolError says that a setup can't run because the sandbox's image lacks the tool it starts with. It
// fails the setup before it runs, so the person reads what to change instead of a shell's "not found".
type MissingToolError struct {
	// Command is the setup that needs the tool.
	Command string
	// Tool is what the image lacks, as a person names it: "uv", or "Python's venv module".
	Tool string
	// Why says, where it helps, what the image has instead, as "the image's python3 has no venv module".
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

// toolCheck is what a setup's first command needs from the sandbox, and the shell test that says it is there.
type toolCheck struct {
	tool string
	why  string
	fix  string
	test string
}

// knownTools are the programs a setup starts with that Spotlight checks for: the ones its detected steps use and
// the package managers a line's own setup most often names. Any other first word, such as a script of the
// repository's own, is left to the shell.
var knownTools = []string{
	"npm", "npx", "pnpm", "yarn", "bun", "node",
	"uv", "uvx", "poetry", "pip", "pip3", "python", "python3",
	"go", "cargo", "bundle", "gem", "composer", "make",
}

// requiredTools gives what a setup's first command needs. Only the first is checked: a later one may use what an
// earlier one installs, as in `pip install --user poetry && poetry install`. Leading `cd` and `export` commands
// and variable assignments are skipped over, so `cd api && uv sync` checks uv.
func requiredTools(command string) []toolCheck {
	for segment := range strings.FieldsFuncSeq(command, func(r rune) bool { return strings.ContainsRune("&|;\n", r) }) {
		words := strings.Fields(segment)
		for len(words) > 0 && isAssignment(words[0]) {
			words = words[1:]
		}
		if len(words) == 0 || words[0] == "cd" || words[0] == "export" {
			continue
		}

		program := words[0]
		if !slices.Contains(knownTools, program) {
			return nil
		}
		checks := []toolCheck{{tool: "`" + program + "`", test: "command -v " + program}}
		if strings.HasPrefix(program, "python") && venvWithPip(words[1:]) {
			checks = append(checks, toolCheck{
				tool: "Python's venv module with pip (Debian's python3-venv)",
				why:  fmt.Sprintf("the image's %s can't make a virtual environment with pip (no ensurepip)", program),
				fix: "Set `image` on the line's repository to a runner image with Debian's python3-venv and python3-pip " +
					"packages: setup runs as `agent` and can't install them.",
				test: program + " -c 'import ensurepip'",
			})
		}
		return checks
	}
	return nil
}

func isAssignment(word string) bool {
	name, _, ok := strings.Cut(word, "=")
	return ok && name != "" && !strings.ContainsAny(name, "-/.'\"$")
}

// venvWithPip says whether python's arguments make a virtual environment with pip in it, which needs ensurepip.
func venvWithPip(args []string) bool {
	at := slices.Index(args, "-m")
	return at >= 0 && at+1 < len(args) && args[at+1] == "venv" && !slices.Contains(args, "--without-pip")
}

// missingTool checks, in the sandbox as the setup would run, that the setup's first command has what it needs. A
// check that can't run at all says nothing is missing: the setup then runs and fails, or not, on its own.
func missingTool(
	ctx context.Context, tree, command string, as *account.User, env map[string]string,
) *MissingToolError {
	checks := requiredTools(command)
	if len(checks) == 0 {
		return nil
	}

	var script strings.Builder
	for i, check := range checks {
		fmt.Fprintf(&script, "if ! %s >/dev/null 2>&1; then echo missing:%d; exit 0; fi\n", check.test, i)
	}
	output, err := shell.Run(ctx, shell.Command{Dir: tree, Env: env, RunAs: as, Name: "/bin/sh", Args: []string{"-c", script.String()}})
	if err != nil {
		return nil
	}

	for i, check := range checks {
		if strings.Contains(output, fmt.Sprintf("missing:%d", i)) {
			return &MissingToolError{Command: command, Tool: check.tool, Why: check.why, Fix: check.fix}
		}
	}
	return nil
}
