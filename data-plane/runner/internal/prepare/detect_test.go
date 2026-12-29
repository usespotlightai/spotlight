package prepare_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func detected(t *testing.T, files map[string]string) []prepare.SetupStep {
	t.Helper()

	tree := t.TempDir()
	git(t, tree, "init", "--quiet")
	for name, content := range files {
		write(t, filepath.Join(tree, filepath.FromSlash(name)), content)
	}

	steps, err := prepare.DetectSetup(context.Background(), account.OwnerOf(nil), tree)
	if err != nil {
		t.Fatal(err)
	}
	return steps
}

func TestDetectSetupInstallsEachLockfileWithItsManager(t *testing.T) {
	cases := map[string]string{
		"pnpm-lock.yaml":      "pnpm install --frozen-lockfile",
		"package-lock.json":   "npm ci",
		"npm-shrinkwrap.json": "npm ci",
		"uv.lock":             "uv sync --frozen",
		"poetry.lock":         "poetry install --no-root",
		"requirements.txt":    "python3 -m venv .venv && .venv/bin/pip install -r requirements.txt",
		"go.sum":              "go mod download",
		"bun.lock":            "bun install --frozen-lockfile",
		"bun.lockb":           "bun install --frozen-lockfile",
		"Cargo.lock":          "cargo fetch --locked",
		"Gemfile.lock":        "bundle install",
		"composer.lock":       "composer install --no-interaction",
	}

	for lockfile, command := range cases {
		steps := detected(t, map[string]string{lockfile: "x"})

		if len(steps) != 1 || steps[0].Command != command || steps[0].Dir != "." || steps[0].From != lockfile {
			t.Errorf("%s: got %+v, want %q at the root", lockfile, steps, command)
		}
	}
}

func TestDetectSetupTellsYarnOneFromLaterYarns(t *testing.T) {
	classic := detected(t, map[string]string{"yarn.lock": "x", "package.json": `{"name":"web"}`})
	pinned := detected(t, map[string]string{"yarn.lock": "x", "package.json": `{"packageManager":"yarn@4.5.0"}`})
	configured := detected(t, map[string]string{"yarn.lock": "x", ".yarnrc.yml": "nodeLinker: node-modules\n"})

	if classic[0].Command != "yarn install --frozen-lockfile" {
		t.Errorf("Yarn 1: got %q", classic[0].Command)
	}
	if pinned[0].Command != "yarn install --immutable" || configured[0].Command != "yarn install --immutable" {
		t.Errorf("Yarn 2 and later: got %q and %q", pinned[0].Command, configured[0].Command)
	}
}

func TestDetectSetupPrefersOneLockfileOfAnEcosystemInADirectory(t *testing.T) {
	steps := detected(t, map[string]string{
		"package-lock.json": "x", "pnpm-lock.yaml": "x", "requirements.txt": "x", "uv.lock": "x",
	})

	commands := []string{steps[0].Command, steps[1].Command}
	slices.Sort(commands)
	if len(steps) != 2 || !slices.Equal(commands, []string{"pnpm install --frozen-lockfile", "uv sync --frozen"}) {
		t.Errorf("got %+v, want pnpm and uv only", steps)
	}
}

func TestDetectSetupGivesEachIndependentProjectOfAMonorepoItsOwnStep(t *testing.T) {
	steps := detected(t, map[string]string{
		"pnpm-lock.yaml":      "x",
		"api/uv.lock":         "x",
		"worker/go.sum":       "x",
		"tools/cli/yarn.lock": "x",
	})

	want := []prepare.SetupStep{
		{Dir: ".", Command: "pnpm install --frozen-lockfile", From: "pnpm-lock.yaml"},
		{Dir: "api", Command: "uv sync --frozen", From: "api/uv.lock"},
		{Dir: "tools/cli", Command: "yarn install --frozen-lockfile", From: "tools/cli/yarn.lock"},
		{Dir: "worker", Command: "go mod download", From: "worker/go.sum"},
	}
	if !slices.Equal(steps, want) {
		t.Errorf("got %+v, want %+v", steps, want)
	}
}

func TestDetectSetupLetsAWorkspaceRootInstallTheProjectsUnderIt(t *testing.T) {
	pnpm := detected(t, map[string]string{
		"pnpm-lock.yaml": "x", "pnpm-workspace.yaml": "packages: [apps/*]\n", "apps/web/pnpm-lock.yaml": "x",
	})
	npm := detected(t, map[string]string{
		"package-lock.json": "x", "package.json": `{"workspaces":["apps/*"]}`, "apps/web/package-lock.json": "x",
	})
	uv := detected(t, map[string]string{
		"uv.lock": "x", "pyproject.toml": "[tool.uv.workspace]\nmembers = [\"api\"]\n", "api/uv.lock": "x",
	})
	golang := detected(t, map[string]string{"go.work": "go 1.24\n", "svc/go.sum": "x"})
	cargo := detected(t, map[string]string{
		"Cargo.lock": "x", "Cargo.toml": "[workspace]\nmembers = [\"crates/*\"]\n", "crates/cli/Cargo.lock": "x",
	})

	for name, steps := range map[string][]prepare.SetupStep{"pnpm": pnpm, "npm": npm, "uv": uv, "cargo": cargo} {
		if len(steps) != 1 || steps[0].Dir != "." {
			t.Errorf("%s: got %+v, want the workspace root only", name, steps)
		}
	}
	if len(golang) != 1 || golang[0].Dir != "." || golang[0].Command != "go mod download" {
		t.Errorf("go.work: got %+v, want one download at the workspace root", golang)
	}
}

func TestDetectSetupKeepsAProjectNoWorkspaceCovers(t *testing.T) {
	steps := detected(t, map[string]string{
		"package-lock.json": "x", "package.json": `{"name":"root"}`, "site/package-lock.json": "x",
	})

	if len(steps) != 2 {
		t.Errorf("got %+v, want the root and site/ apart", steps)
	}
}

func TestDetectSetupSkipsIgnoredFilesExamplesAndFixtures(t *testing.T) {
	steps := detected(t, map[string]string{
		".gitignore":                           "build/\n",
		"go.sum":                               "x",
		"build/package-lock.json":              "x",
		"examples/demo/package-lock.json":      "x",
		"internal/testdata/poetry.lock":        "x",
		"web/node_modules/x/package-lock.json": "x",
		"src/__fixtures__/app/yarn.lock":       "x",
	})

	if len(steps) != 1 || steps[0].From != "go.sum" {
		t.Errorf("got %+v, want go.sum only", steps)
	}
}

func TestDetectSetupInstallsARequirementsFileOnlyWhereAPythonProjectIs(t *testing.T) {
	steps := detected(t, map[string]string{
		"requirements.txt":         "x",
		"docs/requirements.txt":    "sphinx\n",
		"scripts/requirements.txt": "x",
		"api/requirements.txt":     "x",
		"api/pyproject.toml":       "[project]\nname = \"api\"\n",
		"worker/requirements.txt":  "x",
		"worker/setup.py":          "x",
		"legacy/requirements.txt":  "x",
		"legacy/setup.cfg":         "x",
	})

	var dirs []string
	for _, step := range steps {
		dirs = append(dirs, step.Dir)
	}
	if !slices.Equal(dirs, []string{".", "api", "legacy", "worker"}) {
		t.Errorf("installs in %v, want the root and the Python projects, never docs/ or scripts/", dirs)
	}
}

func TestDetectSetupFindsNothingWithoutALockfile(t *testing.T) {
	if steps := detected(t, map[string]string{"README.md": "hello"}); len(steps) != 0 {
		t.Errorf("got %+v, want no steps", steps)
	}
}

func TestDescribeNamesEachStepAndWhereItRuns(t *testing.T) {
	got := prepare.Describe([]prepare.SetupStep{
		{Dir: ".", Command: "pnpm install --frozen-lockfile"},
		{Dir: "api", Command: "uv sync --frozen"},
	})

	if want := "`pnpm install --frozen-lockfile` at the root · `uv sync --frozen` in api/"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestSetupAllRunsEveryStepAndNamesTheOnesThatFailed(t *testing.T) {
	tree := t.TempDir()
	write(t, filepath.Join(tree, "web", "package.json"), "{}")
	write(t, filepath.Join(tree, "api", "uv.lock"), "")

	output, failures := prepare.SetupAll(context.Background(), tree, []prepare.SetupStep{
		{Dir: "web", Command: "echo installed web"},
		{Dir: "api", Command: "echo broken api; exit 3"},
	}, account.OwnerOf(nil), time.Minute, nil)

	if len(failures) != 2 || failures[0] != nil {
		t.Fatalf("failures %v, want none for web", failures)
	}
	if failures[1] == nil || !strings.Contains(failures[1].Error(), "setup failed in api/ (`echo broken api; exit 3`)") {
		t.Fatalf("failure %v, want the api step named", failures[1])
	}
	for _, part := range []string{
		"== `echo installed web` in web/ · done in", "installed web",
		"== `echo broken api; exit 3` in api/ · failed in", "broken api",
	} {
		if !strings.Contains(output, part) {
			t.Errorf("output %q lacks %q", output, part)
		}
	}
}

func TestInstallsThatStayInTheTreeAreKnownByTheirCommand(t *testing.T) {
	dir, berry := t.TempDir(), t.TempDir()
	write(t, filepath.Join(berry, ".yarnrc.yml"), "nodeLinker: node-modules\n")

	for command, want := range map[string]bool{
		"npm ci --ignore-scripts || npm install --ignore-scripts":                        true,
		"  npm i --ignore-scripts  &&  pnpm install --frozen-lockfile --ignore-scripts ": true,
		"yarn install --frozen-lockfile --ignore-scripts":                                true,
		"composer install --no-interaction --no-scripts":                                 true,
		"bun install --frozen-lockfile --ignore-scripts":                                 true,
		"uv sync --frozen": true,
		"python3 -m venv .venv && .venv/bin/pip install -r requirements.txt": true,
		"bun install --frozen-lockfile":                                      false,
		"npm ci --ignore-scripts || npm install":                             false,
		"npm ci":                                                             false,
		"pnpm install --frozen-lockfile":                                     false,
		"yarn install --frozen-lockfile":                                     false,
		"composer install --no-interaction":                                  false,
		"npm ci --ignore-scripts -g":                                         false,
		"npm ci --ignore-scripts --global":                                   false,
		"npm ci --ignore-scripts --prefix /x":                                false,
		"npm ci --ignore-scripts --prefix=/x":                                false,
		"npm ci --ignore-scripts && make":                                    false,
		"cd web && npm ci --ignore-scripts":                                  false,
		"FOO=1 npm ci --ignore-scripts":                                      false,
		"npm ci --ignore-scripts; make":                                      false,
		"npm ci --ignore-scripts | tee log":                                  false,
		"npm ci --ignore-scripts > log":                                      false,
		"npm ci --ignore-scripts --cache $HOME/x":                            false,
		"npm ci '--ignore-scripts'":                                          false,
		"npm install --ignore-scripts lodash":                                false,
		"poetry install":                                                     false,
		"uv sync --python 3.12":                                              false,
		"uv sync --link-mode=symlink":                                        false,
		"npm ci --ignore-scripts --root=/x":                                  false,
		"uv sync -t":                                                         false,
		"bun install --backend=symlink":                                      false,
		"composer install --no-scripts -d web":                               false,
		"pnpm install --ignore-scripts --store-dir=x":                        false,
		"npm ci --ignore-scripts &&":                                         false,
		"":                                                                   false,
	} {
		if got := prepare.InstallsInTree(dir, command, nil); got != want {
			t.Errorf("InstallsInTree(%q) = %v, want %v", command, got, want)
		}
	}
	if prepare.InstallsInTree(berry, "yarn install --frozen-lockfile --ignore-scripts", nil) {
		t.Error("Yarn 2 and later install into a global cache, yet count as staying in the tree")
	}
	if prepare.InstallsInTree(dir, "uv sync", map[string]string{"UV_PROJECT_ENVIRONMENT": "/venvs/web"}) ||
		prepare.InstallsInTree(dir, "npm ci --ignore-scripts", map[string]string{"NPM_CONFIG_PREFIX": "/x"}) ||
		prepare.InstallsInTree(dir, "pnpm install --ignore-scripts", map[string]string{"npm_config_store_dir": "/x"}) {
		t.Error("an install that the setup's environment moves elsewhere counts as staying in the tree")
	}
}

func TestTheToolchainNamesTheMachineItRunsOn(t *testing.T) {
	machine, err := exec.Command("uname", "-m").Output()
	if err != nil {
		t.Fatal(err)
	}

	toolchain, err := prepare.Toolchain(context.Background(), t.TempDir(), account.OwnerOf(nil), nil)

	if err != nil || !strings.Contains(toolchain, strings.TrimSpace(string(machine))) {
		t.Errorf("the toolchain is %q (%v), want it to name %s", toolchain, err, machine)
	}
}

func TestAVirtualEnvironmentTravelsOnlyWithAPythonOutsideHome(t *testing.T) {
	workingCopy, home, image := t.TempDir(), t.TempDir(), t.TempDir()
	for _, python := range []string{filepath.Join(home, "uv", "python3"), filepath.Join(image, "python3")} {
		write(t, python, "")
	}
	venv := func(python string) string {
		dir := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dir, ".venv", "bin"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(python, filepath.Join(dir, ".venv", "bin", "python")); err != nil {
			t.Fatal(err)
		}
		return dir
	}

	if !prepare.PythonTravels(workingCopy, t.TempDir(), home) {
		t.Error("a setup that left no virtual environment does not travel")
	}
	if !prepare.PythonTravels(workingCopy, venv(filepath.Join(image, "python3")), home) {
		t.Error("a virtual environment on the image's Python does not travel")
	}
	if prepare.PythonTravels(workingCopy, venv(filepath.Join(home, "uv", "python3")), home) {
		t.Error("a virtual environment on a Python that uv downloaded into home travels")
	}
	if prepare.PythonTravels(workingCopy, venv(filepath.Join(home, "gone")), home) {
		t.Error("a virtual environment whose Python is gone travels")
	}
}
