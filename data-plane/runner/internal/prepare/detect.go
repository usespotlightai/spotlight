package prepare

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

// SetupStep is one install that a checkout needs, found from a lockfile where the line names no setup.
type SetupStep struct {
	// Dir is where the command runs, relative to the checkout: "." for its root.
	Dir string
	// Command installs the dependencies the lockfile pins.
	Command string
	// From is the lockfile the step was found from, relative to the checkout.
	From string
}

type ecosystem string

const (
	javascript ecosystem = "javascript"
	python     ecosystem = "python"
	golang     ecosystem = "go"
	rust       ecosystem = "rust"
	ruby       ecosystem = "ruby"
	php        ecosystem = "php"
)

// lockfiles lists, for each ecosystem, the files a step is found from, the preferred first: a directory with two
// of one ecosystem's lockfiles installs with the first.
var lockfiles = map[ecosystem][]string{
	javascript: {"pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json"},
	python:     {"uv.lock", "poetry.lock", "requirements.txt"},
	golang:     {"go.work", "go.sum"},
	rust:       {"Cargo.lock"},
	ruby:       {"Gemfile.lock"},
	php:        {"composer.lock"},
}

// skippedDirs are directories detection never looks in: installed dependencies, and examples and fixtures that
// nobody installs to work on the repository.
var skippedDirs = []string{
	"node_modules", "vendor", ".git", "examples", "example", "fixtures", "fixture", "__fixtures__", "testdata",
}

// DetectSetup finds the installs a checkout needs from its lockfiles, one step per independent project. A
// workspace root (pnpm, Yarn or npm workspaces, a uv workspace, go.work, a Cargo workspace) covers every project of its ecosystem
// under it, which gets no step of its own. Files git ignores are not looked at.
func DetectSetup(ctx context.Context, as account.Owner, tree string) ([]SetupStep, error) {
	files, err := listedFiles(ctx, as, tree)
	if err != nil {
		return nil, err
	}

	found := map[string]map[ecosystem]string{}
	for _, name := range files {
		dir, base := path.Dir(name), path.Base(name)
		if skipped(dir) {
			continue
		}
		for kind, names := range lockfiles {
			at := slices.Index(names, base)
			if at < 0 || (base == "requirements.txt" && !pythonProjectAt(tree, dir)) {
				continue
			}
			if found[dir] == nil {
				found[dir] = map[ecosystem]string{}
			}
			if chosen, ok := found[dir][kind]; !ok || at < slices.Index(names, path.Base(chosen)) {
				found[dir][kind] = name
			}
		}
	}

	var steps []SetupStep
	for dir, kinds := range found {
		for kind, lockfile := range kinds {
			if coveredByWorkspace(tree, dir, kind, found) {
				continue
			}
			steps = append(steps, SetupStep{Dir: dir, Command: commandFor(tree, dir, lockfile), From: lockfile})
		}
	}

	slices.SortFunc(steps, func(a, b SetupStep) int {
		if a.Dir != b.Dir {
			return strings.Compare(a.Dir, b.Dir)
		}
		return strings.Compare(a.From, b.From)
	})
	return steps, nil
}

// Describe names the steps for a person, as "`npm ci` at the root · `uv sync --frozen` in api/".
func Describe(steps []SetupStep) string {
	parts := make([]string, len(steps))
	for i, step := range steps {
		parts[i] = fmt.Sprintf("`%s` %s", step.Command, where(step.Dir))
	}
	return strings.Join(parts, " · ")
}

func listedFiles(ctx context.Context, as account.Owner, tree string) ([]string, error) {
	listed, err := shell.Git(ctx, tree, as, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
	if err != nil {
		return nil, fmt.Errorf("list the files of %s: %w: %s", tree, err, shell.Tail(listed))
	}

	names := slices.DeleteFunc(strings.Split(listed, "\x00"), func(name string) bool { return name == "" })
	slices.Sort(names)
	return slices.Compact(names), nil
}

func skipped(dir string) bool {
	for segment := range strings.SplitSeq(dir, "/") {
		if slices.Contains(skippedDirs, segment) {
			return true
		}
	}
	return false
}

// coveredByWorkspace says whether a workspace root of the same ecosystem above dir installs it.
func coveredByWorkspace(tree, dir string, kind ecosystem, found map[string]map[ecosystem]string) bool {
	for above := parent(dir); above != ""; above = parent(above) {
		if _, ok := found[above][kind]; ok && workspaceRoot(tree, above, kind) {
			return true
		}
	}
	return false
}

// pythonProjectAt says whether a requirements.txt in dir belongs to a Python project, and so is worth installing:
// one at the repository's root, or beside a pyproject.toml, setup.py or setup.cfg. One in docs/ or scripts/ is not.
func pythonProjectAt(tree, dir string) bool {
	if dir == "." {
		return true
	}
	for _, marker := range []string{"pyproject.toml", "setup.py", "setup.cfg"} {
		if exists(filepath.Join(tree, filepath.FromSlash(dir), marker)) {
			return true
		}
	}
	return false
}

func parent(dir string) string {
	if dir == "." {
		return ""
	}
	return path.Dir(dir)
}

func workspaceRoot(tree, dir string, kind ecosystem) bool {
	at := func(name string) string { return filepath.Join(tree, filepath.FromSlash(dir), name) }

	switch kind {
	case javascript:
		if exists(at("pnpm-workspace.yaml")) {
			return true
		}
		var manifest struct {
			Workspaces json.RawMessage `json:"workspaces"`
		}
		return readJSON(tree, path.Join(dir, "package.json"), &manifest) && len(manifest.Workspaces) > 0
	case python:
		content, err := readIn(tree, path.Join(dir, "pyproject.toml"))
		return err == nil && bytes.Contains(content, []byte("[tool.uv.workspace]"))
	case golang:
		return exists(at("go.work"))
	case rust:
		content, err := readIn(tree, path.Join(dir, "Cargo.toml"))
		return err == nil && bytes.Contains(content, []byte("[workspace]"))
	}
	return false
}

func commandFor(tree, dir, lockfile string) string {
	switch path.Base(lockfile) {
	case "pnpm-lock.yaml":
		return "pnpm install --frozen-lockfile"
	case "yarn.lock":
		if berry(tree, dir) {
			return "yarn install --immutable"
		}
		return "yarn install --frozen-lockfile"
	case "bun.lock", "bun.lockb":
		return "bun install --frozen-lockfile"
	case "package-lock.json", "npm-shrinkwrap.json":
		return "npm ci"
	case "uv.lock":
		return "uv sync --frozen"
	case "poetry.lock":
		return "poetry install --no-root"
	case "requirements.txt":
		// Into a virtual environment of the project's own, as uv and Poetry install: a distribution's Python refuses
		// packages installed over its own (PEP 668), and setup does not run as root.
		return "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
	case "Cargo.lock":
		return "cargo fetch --locked"
	case "Gemfile.lock":
		return "bundle install"
	case "composer.lock":
		return "composer install --no-interaction"
	default:
		return "go mod download"
	}
}

// inTreeInstaller is an install that puts what it installs under the directory it runs in: node_modules, .venv
// or vendor.
type inTreeInstaller struct {
	words []string
	// needs is the flag without which the install runs the dependencies' own scripts, which write where they like,
	// as Puppeteer, Cypress and Playwright download browsers into the home directory.
	needs string
}

// inTreeInstallers are the installs known to build in the tree. Poetry, Bundler, Yarn 2 and later, Cargo and Go
// install into the home directory instead. pnpm and Bun link node_modules from a store in the home directory,
// which a working copy carries as files unless pnpm is set to a global virtual store.
var inTreeInstallers = []inTreeInstaller{
	{words: []string{"npm", "ci"}, needs: "--ignore-scripts"},
	{words: []string{"npm", "install"}, needs: "--ignore-scripts"},
	{words: []string{"npm", "i"}, needs: "--ignore-scripts"},
	{words: []string{"pnpm", "install"}, needs: "--ignore-scripts"},
	{words: []string{"yarn", "install"}, needs: "--ignore-scripts"},
	{words: []string{"composer", "install"}, needs: "--no-scripts"},
	{words: []string{"bun", "install"}, needs: "--ignore-scripts"},
	{words: []string{"uv", "sync"}},
	{words: []string{"python3", "-m", "venv", ".venv"}},
	{words: []string{".venv/bin/pip", "install", "-r", "requirements.txt"}},
}

// elsewhereFlags are the installers' flags that put what they install, or the directory they work in, somewhere
// else than where they run.
var elsewhereFlags = []string{
	"-g", "--global", "--location", "--prefix", "--modules-folder", "--target", "--store-dir", "--virtual-store-dir",
	"-C", "--dir", "--cwd", "--directory", "--project", "-d", "--working-dir", "--vendor-dir", "--root", "-t",
	"-p", "--python", "--no-project", "--active", "--link-mode", "--backend",
}

// elsewhereEnv are the variables of a setup's environment, in any case, that put what the installers install
// elsewhere.
var elsewhereEnv = []string{
	"UV_LINK_MODE", "UV_PROJECT_ENVIRONMENT", "UV_PYTHON_INSTALL_DIR",
	"npm_config_global", "npm_config_prefix", "npm_config_store_dir", "npm_config_virtual_store_dir",
}

var (
	commandParts = regexp.MustCompile(`\s*(?:\|\||&&)\s*`)
	plainWord    = regexp.MustCompile(`^[A-Za-z0-9._/=:@+,-]+$`)
	plainFlag    = regexp.MustCompile(`^(?:-[A-Za-z]|--[a-z][a-z0-9-]*(?:=[A-Za-z0-9._/:@+,-]*)?)$`)
)

// InstallsInTree says whether command, run in dir with env over the runner's own environment, is known to install
// only under dir, so what it installs moves with the working copy. It is when the command is installs of
// inTreeInstallers joined by || or &&, each with the flag it needs, plain flags and none of elsewhereFlags; Yarn
// only as Yarn 1, and neither environment sets one of elsewhereEnv. Anything else, from another program to a
// variable, a redirect or a quote, is not known to.
//
// The installers' own configuration files are not read, so one that moves the install elsewhere goes unseen: pnpm's
// store or global virtual store in .npmrc or pnpm-workspace.yaml, Bun's backend or global directory in
// bunfig.toml, Yarn's modules folder in .yarnrc, Composer's vendor-dir in composer.json.
func InstallsInTree(dir, command string, env map[string]string) bool {
	if setsElsewhere(env) {
		return false
	}
	for _, part := range commandParts.Split(strings.TrimSpace(command), -1) {
		if !installsInTree(dir, strings.Fields(part)) {
			return false
		}
	}
	return true
}

func installsInTree(dir string, words []string) bool {
	for _, word := range words {
		if !plainWord.MatchString(word) {
			return false
		}
	}
	for _, installer := range inTreeInstallers {
		if len(words) < len(installer.words) || !slices.Equal(words[:len(installer.words)], installer.words) {
			continue
		}
		flags := words[len(installer.words):]
		switch {
		case installer.needs != "" && !slices.Contains(flags, installer.needs):
			return false
		case installer.words[0] == "yarn" && berry(dir, "."):
			return false
		}
		for _, flag := range flags {
			name, _, _ := strings.Cut(flag, "=")
			if !plainFlag.MatchString(flag) || slices.Contains(elsewhereFlags, name) {
				return false
			}
		}
		return true
	}
	return false
}

// setsElsewhere says whether env, or the runner's own environment under it, sets one of elsewhereEnv.
func setsElsewhere(env map[string]string) bool {
	elsewhere := func(name, value string) bool {
		return value != "" && slices.ContainsFunc(elsewhereEnv, func(each string) bool { return strings.EqualFold(each, name) })
	}
	for name, value := range env {
		if elsewhere(name, value) {
			return true
		}
	}
	for _, entry := range os.Environ() {
		if name, value, _ := strings.Cut(entry, "="); elsewhere(name, value) {
			return true
		}
	}
	return false
}

// berry says whether a Yarn project uses Yarn 2 or later, which takes --immutable instead of --frozen-lockfile.
func berry(tree, dir string) bool {
	at := func(name string) string { return filepath.Join(tree, filepath.FromSlash(dir), name) }

	if exists(at(".yarnrc.yml")) {
		return true
	}
	var manifest struct {
		PackageManager string `json:"packageManager"`
	}
	if !readJSON(tree, path.Join(dir, "package.json"), &manifest) {
		return false
	}
	version, ok := strings.CutPrefix(manifest.PackageManager, "yarn@")
	if !ok {
		return false
	}
	major, err := strconv.Atoi(strings.SplitN(version, ".", 2)[0])
	return err == nil && major >= 2
}

func readJSON(tree, name string, into any) bool {
	content, err := readIn(tree, name)
	return err == nil && json.Unmarshal(content, into) == nil
}

// parallelSteps bounds how many setup steps of one checkout install at once.
const parallelSteps = 4

// SetupAll runs each step in its own directory under tree, at most parallelSteps at once. The output keeps each
// step's in a section of its own. Failures has one entry per step, nil where it installed, naming the step where
// it failed; the others still finish.
func SetupAll(
	ctx context.Context, tree string, steps []SetupStep, as account.Owner, timeout time.Duration, env map[string]string,
) (output string, failures []error) {
	outputs := make([]string, len(steps))
	failures = make([]error, len(steps))
	slots := make(chan struct{}, parallelSteps)
	var installing sync.WaitGroup
	for i, step := range steps {
		installing.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()

			started := time.Now()
			output, err := Setup(ctx, filepath.Join(tree, filepath.FromSlash(step.Dir)), step.Command, as, timeout, env)
			outcome := "done"
			if err != nil {
				outcome = "failed"
				failures[i] = fmt.Errorf("setup failed %s (`%s`): %w", where(step.Dir), step.Command, err)
			}
			var missing *MissingToolError
			if errors.As(err, &missing) {
				output = missing.Error() + "\n\n" + output
			}
			outputs[i] = fmt.Sprintf("== `%s` %s · %s in %s ==\n%s",
				step.Command, where(step.Dir), outcome, time.Since(started).Round(time.Second), strings.TrimSpace(output))
		})
	}
	installing.Wait()

	return strings.Join(outputs, "\n\n"), failures
}

func where(dir string) string {
	if dir == "." {
		return "at the root"
	}
	return "in " + dir + "/"
}
