package session

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/archive"
	"usespotlight.ai/data-plane/runner/internal/workspace"
)

const thisSandbox sandboxID = "this-sandbox"

func TestAWorkingCopySkipsASetupWhoseInputsDidNotChange(t *testing.T) {
	dir := t.TempDir()
	tree := filepath.Join(dir, "web")
	if err := os.MkdirAll(tree, 0o755); err != nil {
		t.Fatal(err)
	}
	if output, err := exec.Command("git", "-C", tree, "init", "--quiet").CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	lockfile := filepath.Join(tree, "package-lock.json")
	writeFile(t, lockfile, "{}")
	installs := filepath.Join(dir, "installs")

	checkouts := []protocol.Checkout{{Path: "web", Setup: "test ! -e fail && echo installed >> " + installs}}
	journal := &journalWriter{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	setUp := func() []setupFailure {
		return Options{}.setUp(context.Background(), &workspace.Workspace{Dir: dir}, thisSandbox, checkouts, sandboxEnv{}, journal, log)
	}

	count := func() int {
		body, err := os.ReadFile(installs)
		if os.IsNotExist(err) {
			return 0
		}
		if err != nil {
			t.Fatal(err)
		}
		return strings.Count(string(body), "installed")
	}

	setUp()
	setUp()
	if count() != 1 {
		t.Fatalf("setup ran %d times for unchanged inputs, want 1", count())
	}
	if last := journal.pending[len(journal.pending)-1]; !strings.HasPrefix(endedOf(t, last).Output, "Skipped setup for web:") {
		t.Errorf("the journal says %q for the skipped setup", last.Data)
	}

	writeFile(t, lockfile, `{"lockfileVersion":3}`)
	setUp()
	if count() != 2 {
		t.Fatalf("setup ran %d times after the lockfile changed, want 2", count())
	}

	writeFile(t, lockfile, `{"lockfileVersion":3,"packages":{}}`)
	writeFile(t, filepath.Join(tree, "fail"), "")
	if failures := setUp(); len(failures) != 1 {
		t.Fatalf("a failing setup reported %d failures", len(failures))
	}
	if err := os.Remove(filepath.Join(tree, "fail")); err != nil {
		t.Fatal(err)
	}
	setUp()
	if count() != 3 {
		t.Errorf("setup ran %d times after a failed setup, want 3: a failed setup must not count as done", count())
	}
}

func TestASetupRunsAgainWhenTheSecretsInItsEnvironmentChange(t *testing.T) {
	dir := t.TempDir()
	tree := filepath.Join(dir, "web")
	if err := os.MkdirAll(tree, 0o755); err != nil {
		t.Fatal(err)
	}
	if output, err := exec.Command("git", "-C", tree, "init", "--quiet").CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	seen := filepath.Join(dir, "seen")

	checkouts := []protocol.Checkout{{Path: "web", Setup: "echo \"[$APP_KEY]\" >> " + seen}}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	setUp := func(secrets sandboxEnv) {
		Options{}.setUp(context.Background(), &workspace.Workspace{Dir: dir}, thisSandbox, checkouts, secrets, &journalWriter{}, log)
	}

	setUp(sandboxEnv{})
	setUp(sandboxEnv{values: map[string]string{"APP_KEY": "one"}})
	setUp(sandboxEnv{values: map[string]string{"APP_KEY": "one"}})
	setUp(sandboxEnv{values: map[string]string{"APP_KEY": "two"}})

	body, err := os.ReadFile(seen)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(body); got != "[]\n[one]\n[two]\n" {
		t.Errorf("the setup saw %q", got)
	}
}

func writeFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSetupsThatMissRunAtTheSameTime(t *testing.T) {
	dir := t.TempDir()
	waitFor := func(own, other string) string {
		return "touch ../" + own + ".started; i=0; while [ ! -e ../" + other + ".started ] && [ $i -lt 600 ]; do sleep 0.05; i=$((i+1)); done; test -e ../" + other + ".started"
	}
	checkouts := []protocol.Checkout{
		{Path: "cli", Setup: "exit 4"},
		{Path: "web", Setup: waitFor("web", "api")},
		{Path: "docs"},
		{Path: "api", Setup: waitFor("api", "web")},
		{Path: "infra", Setup: "exit 3"},
	}
	for _, checkout := range checkouts {
		if err := os.MkdirAll(filepath.Join(dir, checkout.Path), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	failures := Options{}.setUp(context.Background(), &workspace.Workspace{Dir: dir}, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)

	if len(failures) != 2 || failures[0].path != "cli" || failures[1].path != "infra" {
		t.Errorf("the setups that wait for each other did not overlap, or the failures are not in checkout order: %+v", failures)
	}
}

func TestACheckoutWithNoSetupGetsOneSetupPerLockfileItFinds(t *testing.T) {
	dir := t.TempDir()
	for _, path := range []string{"web", "docs", "named"} {
		if output, err := exec.Command("git", "init", "--quiet", filepath.Join(dir, path)).CombinedOutput(); err != nil {
			t.Fatalf("git init: %v: %s", err, output)
		}
	}
	writeFile(t, filepath.Join(dir, "web", "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n")
	if err := os.MkdirAll(filepath.Join(dir, "web", "api"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "web", "api", "uv.lock"), "version = 1\n")
	writeFile(t, filepath.Join(dir, "docs", "README.md"), "no dependencies\n")
	writeFile(t, filepath.Join(dir, "named", "package-lock.json"), "{}")
	journal := &journalWriter{}

	got := withDetectedSetups(context.Background(), account.OwnerOf(nil), dir, []protocol.Checkout{
		{Path: "web"}, {Path: "docs"}, {Path: "named", Setup: "make deps"},
	}, nil, journal, slog.New(slog.NewTextHandler(io.Discard, nil)))

	want := []setup{
		{path: "web", command: "pnpm install --frozen-lockfile"},
		{path: "web/api", command: "uv sync --frozen", staysInTree: true},
		{path: "named", command: "make deps"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("setup %d: got %+v, want %+v", i, got[i], want[i])
		}
	}
	if len(journal.pending) != 1 || !strings.Contains(endedOf(t, journal.pending[0]).Output,
		"The line names no setup for web. Spotlight found `pnpm install --frozen-lockfile` at the root · `uv sync --frozen` in api/.") {
		t.Errorf("the journal says %+v", journal.pending)
	}
}

func TestTheRunSaysWhichToolTheImageLacksForASetup(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "api"), 0o755); err != nil {
		t.Fatal(err)
	}
	journal := &journalWriter{}
	noUV := Options{ProxyEnv: map[string]string{"PATH": t.TempDir()}}

	failures := noUV.setUp(context.Background(), &workspace.Workspace{Dir: dir}, thisSandbox,
		[]protocol.Checkout{{Path: "api", Setup: "uv sync --frozen"}}, sandboxEnv{}, journal, slog.New(slog.NewTextHandler(io.Discard, nil)))

	if len(failures) != 1 || failures[0].path != "api" {
		t.Fatalf("failures %+v, want api's", failures)
	}
	last := endedOf(t, journal.pending[len(journal.pending)-1])
	if !strings.Contains(last.Output, "Setup failed for api. Error: the sandbox's image has no `uv`, which `uv sync --frozen` needs.") ||
		!strings.Contains(last.Output, "Set `image` on the line's repository") {
		t.Errorf("the journal says %q", last.Output)
	}
}

func setupTree(t *testing.T, dir, path string) string {
	t.Helper()
	tree := filepath.Join(dir, path)
	if output, err := exec.Command("git", "init", "--quiet", tree).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	writeFile(t, filepath.Join(tree, "package-lock.json"), "{}")
	return tree
}

// installers gives options whose PATH has a stand-in for each tool, which only counts its installs.
func installers(t *testing.T, tools ...string) (Options, func(tool string) int) {
	t.Helper()
	bin, installs := t.TempDir(), filepath.Join(t.TempDir(), "installs")
	for _, tool := range tools {
		script := "#!/bin/sh\necho " + tool + " >> " + installs + "\n"
		if err := os.WriteFile(filepath.Join(bin, tool), []byte(script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	count := func(tool string) int {
		body, err := os.ReadFile(installs)
		if errors.Is(err, os.ErrNotExist) {
			return 0
		}
		if err != nil {
			t.Fatal(err)
		}
		return strings.Count(string(body), tool+"\n")
	}
	return Options{ProxyEnv: map[string]string{"PATH": bin + ":" + os.Getenv("PATH")}}, count
}

func TestASetupIsSkippedInAWorkingCopyRestoredWithItsRecord(t *testing.T) {
	first, moved := t.TempDir(), t.TempDir()
	setupTree(t, first, "web")
	installing, count := installers(t, "npm")
	checkouts := []protocol.Checkout{{Path: "web", Setup: "npm ci --ignore-scripts"}}
	secrets := sandboxEnv{values: map[string]string{"APP_KEY": "a-secret-value"}}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), &workspace.Workspace{Dir: first}, "first", checkouts, secrets, &journalWriter{}, log)
	if output, err := exec.Command("cp", "-a", first+"/.", moved).CombinedOutput(); err != nil {
		t.Fatalf("copy the working copy: %v: %s", err, output)
	}
	journal := &journalWriter{}
	installing.setUp(context.Background(), &workspace.Workspace{Dir: moved}, "second", checkouts, secrets, journal, log)

	if got := count("npm"); got != 1 {
		t.Errorf("setup ran %d times, want 1: the restored working copy records the setup", got)
	}
	if last := endedOf(t, journal.pending[len(journal.pending)-1]); last.Output != "Skipped setup for web: nothing it depends on changed since it last ran." {
		t.Errorf("the run journaled %q", last.Output)
	}
	record, err := os.ReadFile(filepath.Join(moved, setupRecordPath))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(record), "a-secret-value") || strings.Contains(string(record), secrets.fingerprint()) {
		t.Errorf("the setup record names the secrets: %s", record)
	}
}

func TestARecordFromAnotherSandboxHoldsOnlyForASetupThatBuildsInTheWorkingCopy(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	api := setupTree(t, dir, "api")
	crate := setupTree(t, dir, "crate")
	for _, tree := range []string{api, crate} {
		if err := os.Remove(filepath.Join(tree, "package-lock.json")); err != nil {
			t.Fatal(err)
		}
	}
	writeFile(t, filepath.Join(api, "uv.lock"), "version = 1\n")
	writeFile(t, filepath.Join(crate, "Cargo.lock"), "version = 3\n")
	setupTree(t, dir, "named")
	installing, count := installers(t, "npm", "uv", "cargo", "make")
	checkouts := []protocol.Checkout{{Path: "web"}, {Path: "api"}, {Path: "crate"}, {Path: "named", Setup: "make"}}
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)

	if got := count("uv"); got != 1 {
		t.Errorf("uv sync ran %d times, want 1: .venv moves with the working copy", got)
	}
	if got := count("npm"); got != 2 {
		t.Errorf("npm ci ran %d times, want 2: the dependencies' scripts may write outside the working copy", got)
	}
	if got := count("cargo"); got != 2 {
		t.Errorf("cargo fetch ran %d times, want 2: ~/.cargo stays in the sandbox that ran it", got)
	}
	if got := count("make"); got != 2 {
		t.Errorf("the line's setup ran %d times, want 2: what it builds may stay in the sandbox that ran it", got)
	}
}

func TestTwoSetupsDetectedInOneDirectoryAreRecordedApart(t *testing.T) {
	dir := t.TempDir()
	tree := setupTree(t, dir, "web")
	writeFile(t, filepath.Join(tree, "uv.lock"), "version = 1\n")
	installing, count := installers(t, "npm", "uv")
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web"}}, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web"}}, sandboxEnv{}, &journalWriter{}, log)

	if count("npm") != 1 || count("uv") != 1 {
		t.Errorf("npm ran %d times and uv %d, want once each", count("npm"), count("uv"))
	}
}

func TestASetupThatRunsAgainIsForgottenBeforeItStarts(t *testing.T) {
	dir := t.TempDir()
	tree := setupTree(t, dir, "web")
	space := &workspace.Workspace{Dir: dir}
	checkouts := []protocol.Checkout{{Path: "web", Setup: "! grep -qs '\"path\":\"web\"' " + filepath.Join(dir, setupRecordPath)}}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	if failures := (Options{}).setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log); len(failures) != 0 {
		t.Fatalf("the first setup failed: %+v", failures)
	}
	if _, ok := readSetupRecord(space, log)[setupKey{path: "web", command: checkouts[0].Setup}]; !ok {
		t.Fatal("a setup that succeeded left no record")
	}

	writeFile(t, filepath.Join(tree, "package-lock.json"), `{"lockfileVersion":3}`)
	if failures := (Options{}).setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log); len(failures) != 0 {
		t.Errorf("the record still held the setup while it ran again: %+v", failures)
	}
}

func TestAFailedSetupLeavesNoRecordThatItWasDone(t *testing.T) {
	dir := t.TempDir()
	tree := setupTree(t, dir, "web")
	space := &workspace.Workspace{Dir: dir}
	checkouts := []protocol.Checkout{{Path: "web", Setup: "test ! -e fail"}}
	key := setupKey{path: "web", command: checkouts[0].Setup}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	Options{}.setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)
	if _, ok := readSetupRecord(space, log)[key]; !ok {
		t.Fatal("a setup that succeeded left no record")
	}

	writeFile(t, filepath.Join(tree, "package-lock.json"), `{"lockfileVersion":3}`)
	writeFile(t, filepath.Join(tree, "fail"), "")
	if failures := (Options{}).setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log); len(failures) != 1 {
		t.Fatalf("a failing setup reported %d failures", len(failures))
	}
	if recorded, ok := readSetupRecord(space, log)[key]; ok {
		t.Errorf("a failed setup left the record %+v", recorded)
	}
}

func TestASetupRunsWhenTheWorkingCopyHoldsAnUnreadableRecord(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	space := &workspace.Workspace{Dir: dir}
	installing, count := installers(t, "make")
	checkouts := []protocol.Checkout{{Path: "web", Setup: "make"}}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)
	writeFile(t, filepath.Join(dir, setupRecordPath), "not json")
	if failures := installing.setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log); len(failures) != 0 {
		t.Fatalf("an unreadable record failed the setup: %+v", failures)
	}

	if got := count("make"); got != 2 {
		t.Errorf("setup ran %d times, want 2: an unreadable record records nothing", got)
	}
	if _, ok := readSetupRecord(space, log)[setupKey{path: "web", command: "make"}]; !ok {
		t.Error("the setup that ran over an unreadable record left no record")
	}
}

// builtTree is a checkout whose line's setup builds node_modules, which git ignores.
func builtTree(t *testing.T, dir string) (checkouts []protocol.Checkout, installs func() int) {
	t.Helper()
	tree := setupTree(t, dir, "web")
	writeFile(t, filepath.Join(tree, ".gitignore"), "node_modules/\n")
	log := filepath.Join(t.TempDir(), "installs")
	installs = func() int {
		body, _ := os.ReadFile(log)
		return strings.Count(string(body), "installed")
	}
	return []protocol.Checkout{{Path: "web", Setup: "mkdir -p node_modules && echo installed >> " + log}}, installs
}

func TestAnArchiveThatLeavesOutWhatSetupsBuildLeavesOutTheirRecord(t *testing.T) {
	dir := t.TempDir()
	checkouts, _ := builtTree(t, dir)
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	Options{}.setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)
	run := protocol.Run{Spec: protocol.Spec{Checkouts: checkouts}}
	archiving := newArchiver(account.OwnerOf(nil), run, space, &journalWriter{}, nil, nil, log, nil)

	leaveOut := archiving.rebuilt(context.Background())

	if !slices.Contains(leaveOut, "web/node_modules") || !slices.Contains(leaveOut, setupRecordPath) {
		t.Fatalf("the archive leaves out %q, want the setup's output and its record", leaveOut)
	}
	if err := space.Clear(archiving.preserved(context.Background())); err != nil {
		t.Fatal(err)
	}
	for _, kept := range []string{"web/node_modules", setupRecordPath} {
		if _, err := os.Stat(filepath.Join(dir, kept)); err != nil {
			t.Errorf("clearing for a restore in the same sandbox dropped %s: %v", kept, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "web", "package-lock.json")); !os.IsNotExist(err) {
		t.Errorf("clearing for a restore kept what the archive holds: %v", err)
	}

	hosted := &HostWorkingCopy{}
	if kept := newArchiver(account.OwnerOf(nil), run, space, &journalWriter{}, nil, nil, log, hosted).rebuilt(context.Background()); kept != nil {
		t.Errorf("a store of the host leaves out %q, want the record kept with the setup's output", kept)
	}
	detected := protocol.Run{Spec: protocol.Spec{Checkouts: []protocol.Checkout{{Path: "web"}}}}
	if kept := newArchiver(account.OwnerOf(nil), detected, space, &journalWriter{}, nil, nil, log, nil).rebuilt(context.Background()); kept != nil {
		t.Errorf("an archive with no named setup leaves out %q, want the record kept with what it archives", kept)
	}
}

func TestASetupRunsAgainInAFreshSandboxThatAnArchiveRestored(t *testing.T) {
	dir, fresh := t.TempDir(), t.TempDir()
	checkouts, installs := builtTree(t, dir)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	Options{}.setUp(context.Background(), &workspace.Workspace{Dir: dir}, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)
	run := protocol.Run{Spec: protocol.Spec{Checkouts: checkouts}}

	packed, err := archive.Pack(dir, t.TempDir(), newArchiver(account.OwnerOf(nil), run, &workspace.Workspace{Dir: dir}, &journalWriter{}, nil, nil, log, nil).rebuilt(context.Background()))
	if err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(packed.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := archive.Unpack(file, fresh); err != nil {
		t.Fatal(err)
	}
	Options{}.setUp(context.Background(), &workspace.Workspace{Dir: fresh}, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)

	if got := installs(); got != 2 {
		t.Errorf("setup ran %d times, want 2: the archive left out node_modules, so its record too", got)
	}
}

func TestARestoreKeepsNoRecordOfSetupsWhoseOutputsItCouldNotList(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "web", ".git"), "gitdir: "+filepath.Join(dir, "gone")+"\n")
	if err := os.MkdirAll(filepath.Join(dir, ".spotlight"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, setupRecordPath), "[]")
	space := &workspace.Workspace{Dir: dir}
	run := protocol.Run{Spec: protocol.Spec{Checkouts: []protocol.Checkout{{Path: "web", Setup: "make"}}}}
	archiving := newArchiver(account.OwnerOf(nil), run, space, &journalWriter{}, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)

	if leaveOut := archiving.rebuilt(context.Background()); !slices.Contains(leaveOut, setupRecordPath) {
		t.Errorf("the archive leaves out %q, want the record left out with what the setup built", leaveOut)
	}
	if err := space.Clear(archiving.preserved(context.Background())); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, setupRecordPath)); !os.IsNotExist(err) {
		t.Errorf("a restore kept the setup record while what the setup built went unlisted: %v", err)
	}
}

// archiveControl is a control plane that answers only which archive the run restores.
type archiveControl struct {
	Journal
	stored *protocol.StoredArchive
}

func (s archiveControl) WorkingCopyArchive(context.Context, string) (*protocol.StoredArchive, error) {
	return s.stored, nil
}

func TestAReplayThatTheHostRestoredKeepsTheRecordOfItsSnapshot(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, ".spotlight"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, setupRecordPath), `{"version":1,"setups":[]}`)
	id := "archive_1"
	run := protocol.Run{ID: "run_1", Spec: protocol.Spec{Replay: &protocol.Replay{Archive: &id}}}
	control := archiveControl{stored: &protocol.StoredArchive{ID: id, Snapshot: &protocol.StoredSnapshot{Store: "pando", Name: "snap"}}}
	host := &HostWorkingCopy{Store: "pando", Restored: id}
	archiving := newArchiver(account.OwnerOf(nil), run, &workspace.Workspace{Dir: dir}, &journalWriter{}, control, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), host)

	if err := archiving.restore(context.Background()); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(dir, setupRecordPath)); err != nil {
		t.Errorf("a replay dropped the record that the snapshot it restored holds: %v", err)
	}
}

func TestAReplayRestoredFromAnArchiveKeepsNoRecordOfThisSandboxsSetups(t *testing.T) {
	dir := t.TempDir()
	checkouts, _ := builtTree(t, dir)
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	Options{}.setUp(context.Background(), space, thisSandbox, checkouts, sandboxEnv{}, &journalWriter{}, log)
	id := "archive_1"
	replay := newArchiver(account.OwnerOf(nil), protocol.Run{Spec: protocol.Spec{Checkouts: checkouts, Replay: &protocol.Replay{Archive: &id}}},
		space, &journalWriter{}, nil, nil, log, nil)

	kept := replay.preserved(context.Background())

	if slices.Contains(kept, setupRecordPath) || !slices.Contains(kept, "web/node_modules") {
		t.Errorf("a replay keeps %q of this sandbox, want node_modules without the record of its setup", kept)
	}
	if leaveOut := replay.rebuilt(context.Background()); !slices.Contains(leaveOut, setupRecordPath) {
		t.Errorf("a replay's archive leaves out %q, want the record left out with what the setup built", leaveOut)
	}
}

func TestANamedSetupOfInstallsThatStayInTheTreeIsSkippedInAnotherSandbox(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	installing, count := installers(t, "npm")
	checkouts := []protocol.Checkout{{Path: "web", Setup: "npm ci --ignore-scripts || npm install --ignore-scripts"}}
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)

	if got := count("npm"); got != 1 {
		t.Errorf("the line's npm ci ran %d times, want 1: node_modules moves with the working copy", got)
	}
}

func TestARecordFromAnotherSandboxHoldsOnlyForTheToolchainItWasBuiltWith(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	installing, count := installers(t, "npm")
	version := filepath.Join(t.TempDir(), "version")
	writeFile(t, version, "v20.0.0")
	bin := strings.SplitN(installing.ProxyEnv["PATH"], ":", 2)[0]
	if err := os.WriteFile(filepath.Join(bin, "node"), []byte("#!/bin/sh\ncat "+version+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	checkouts := []protocol.Checkout{{Path: "web", Setup: "npm ci --ignore-scripts"}}
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	writeFile(t, version, "v22.0.0")
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)

	if got := count("npm"); got != 2 {
		t.Errorf("npm ci ran %d times, want 2: node_modules built for another Node.js does not hold", got)
	}
}

func TestARunSetsAsideOnlyTheRecordOfTheCheckoutsItSetsUp(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	setupTree(t, dir, "api")
	if output, err := exec.Command("git", "init", "--quiet", filepath.Join(dir, "docs")).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	installing, _ := installers(t, "npm")
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	apiKey := setupKey{path: "api", command: "npm ci"}

	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web"}, {Path: "api"}}, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web", Setup: "make"}}, sandboxEnv{}, &journalWriter{}, log)
	if _, ok := readSetupRecord(space, log)[apiKey]; !ok {
		t.Error("a run that set up only web dropped api's record")
	}
	if _, ok := readSetupRecord(space, log)[setupKey{path: "web", command: "npm ci"}]; ok {
		t.Error("a run that set web up with another command kept the record of its last")
	}

	recorded, err := os.ReadFile(filepath.Join(dir, setupRecordPath))
	if err != nil {
		t.Fatal(err)
	}
	before := string(recorded) + "\n"
	writeFile(t, filepath.Join(dir, setupRecordPath), before)
	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "docs"}}, sandboxEnv{}, &journalWriter{}, log)
	after, err := os.ReadFile(filepath.Join(dir, setupRecordPath))
	if err != nil || string(after) != before {
		t.Errorf("a run with no setup changed the record from %s to %s: %v", before, after, err)
	}
}

func TestARecordOfAnotherVersionIsNotRead(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	installing, count := installers(t, "npm")
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web"}}, sandboxEnv{}, &journalWriter{}, log)

	path := filepath.Join(dir, setupRecordPath)
	record, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(record), `"version":1`) {
		t.Fatalf("the record names no version: %s", record)
	}
	writeFile(t, path, strings.Replace(string(record), `"version":1`, `"version":2`, 1))
	installing.setUp(context.Background(), space, thisSandbox, []protocol.Checkout{{Path: "web"}}, sandboxEnv{}, &journalWriter{}, log)

	if got := count("npm"); got != 2 {
		t.Errorf("npm ci ran %d times, want 2: a record of another version records nothing", got)
	}
}

func TestTheToolchainIsProbedOnlyWhenARecordNeedsIt(t *testing.T) {
	dir := t.TempDir()
	setupTree(t, dir, "web")
	installing, count := installers(t, "npm")
	probes := filepath.Join(t.TempDir(), "probes")
	bin := strings.SplitN(installing.ProxyEnv["PATH"], ":", 2)[0]
	if err := os.WriteFile(filepath.Join(bin, "node"), []byte("#!/bin/sh\necho probed >> "+probes+"\necho v20.0.0\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	probed := func() int {
		body, _ := os.ReadFile(probes)
		return strings.Count(string(body), "probed")
	}
	checkouts := []protocol.Checkout{{Path: "web", Setup: "npm ci --ignore-scripts"}}
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, "first", []protocol.Checkout{{Path: "web", Setup: "npm ci"}}, sandboxEnv{}, &journalWriter{}, log)
	if got := probed(); got != 0 {
		t.Errorf("the toolchain was probed %d times for a setup whose record holds only in its sandbox", got)
	}
	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	if got := probed(); got != 1 {
		t.Errorf("the toolchain was probed %d times, want once: for the setup recorded, not for the one skipped in the same sandbox", got)
	}
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)
	if got := probed(); got != 2 {
		t.Errorf("the toolchain was probed %d times, want twice: again for the record from another sandbox", got)
	}
	if got := count("npm"); got != 2 {
		t.Errorf("npm ran %d times, want 2: once without and once with --ignore-scripts", got)
	}
}

func TestARecordWithAToolchainThatCouldNotBeToldHoldsInNoOtherSandbox(t *testing.T) {
	inTree := setup{path: "web", command: "npm ci --ignore-scripts", staysInTree: true}
	record := setupRecord{inTree.key(): {digest: "d", sandbox: "first", toolchain: "", staysInTree: true}}
	untold := sandboxNow{
		toolchain:     func() toolchainID { return "" },
		pythonTravels: func(setup) bool { return true },
	}

	untold.sandbox = "second"
	if record.holds(inTree, "d", untold) {
		t.Error("a record whose toolchain could not be told holds in another sandbox whose toolchain could not be told either")
	}
	untold.sandbox = ""
	if (setupRecord{inTree.key(): {digest: "d", staysInTree: true}}).holds(inTree, "d", untold) {
		t.Error("a record that names no sandbox holds for a sandbox that has no name")
	}
	untold.sandbox = "first"
	if !record.holds(inTree, "d", untold) {
		t.Error("a record does not hold in the sandbox that wrote it")
	}
}

func TestARecordFromAnotherSandboxDoesNotHoldOverAVirtualEnvironmentWhosePythonIsGone(t *testing.T) {
	dir := t.TempDir()
	tree := setupTree(t, dir, "api")
	if err := os.Remove(filepath.Join(tree, "package-lock.json")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(tree, "uv.lock"), "version = 1\n")
	installing, count := installers(t, "uv")
	python := filepath.Join(t.TempDir(), "python3")
	writeFile(t, python, "")
	bin := strings.SplitN(installing.ProxyEnv["PATH"], ":", 2)[0]
	uv := "#!/bin/sh\nmkdir -p .venv/bin && ln -sf " + python + " .venv/bin/python\n" + "exec " + filepath.Join(bin, "uv-count") + "\n"
	if err := os.Rename(filepath.Join(bin, "uv"), filepath.Join(bin, "uv-count")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "uv"), []byte(uv), 0o755); err != nil {
		t.Fatal(err)
	}
	checkouts := []protocol.Checkout{{Path: "api"}}
	space := &workspace.Workspace{Dir: dir}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	installing.setUp(context.Background(), space, "first", checkouts, sandboxEnv{}, &journalWriter{}, log)
	if err := os.Remove(python); err != nil {
		t.Fatal(err)
	}
	installing.setUp(context.Background(), space, "second", checkouts, sandboxEnv{}, &journalWriter{}, log)

	if got := count("uv"); got != 2 {
		t.Errorf("uv sync ran %d times, want 2: the virtual environment's Python is gone in this sandbox", got)
	}
}

func TestAPythonIsNotKnownToTravelWhereTheAgentHasNoHome(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	if (Options{AgentUser: &account.User{Name: "agent"}}).pythonTravels(t.TempDir(), setup{path: "api"}, log) {
		t.Error("a virtual environment travels for an agent without a home")
	}
}

func TestASetupIsWithinItsCheckoutHoweverThePathsAreWritten(t *testing.T) {
	if !within("web/./api", "web/") || !within("web", "./web") || within("webapp", "web") {
		t.Error("within does not compare clean paths")
	}
	record := setupRecord{{path: "web/api", command: "uv sync"}: {}, {path: "docs", command: "npm ci"}: {}}
	if kept := record.without([]string{"./web/"}); len(kept) != 1 {
		t.Errorf("setting aside ./web/ kept %+v, want docs only", kept)
	}
}
