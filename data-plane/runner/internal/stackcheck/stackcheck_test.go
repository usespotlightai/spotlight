package stackcheck_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
)

const consistent = `! grep -q lib app.txt || test -f lib.txt`

type reporter struct {
	mu       sync.Mutex
	recorded []protocol.StackCheckResult
	stacks   []string
	renewals int
	stop     bool
	renewErr error
}

func (r *reporter) RenewCheckLease(_ context.Context, _ string, _ bool) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.renewals++
	return r.stop, r.renewErr
}

func (r *reporter) RecordChangeStackCheck(
	_ context.Context, stackID string, _ bool, checked protocol.StackCheckResult,
) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.recorded = append(r.recorded, checked)
	r.stacks = append(r.stacks, stackID)
	return nil
}

func (r *reporter) renewed() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.renewals
}

func (r *reporter) only() protocol.StackCheckResult {
	if len(r.recorded) != 1 {
		panic("nothing recorded")
	}
	return r.recorded[0]
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()

	command := exec.Command("git", append([]string{"-c", "core.autocrlf=false", "-C", dir}, args...)...)
	command.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=Spotlight", "GIT_AUTHOR_EMAIL=noreply@usespotlight.ai",
		"GIT_COMMITTER_NAME=Spotlight", "GIT_COMMITTER_EMAIL=noreply@usespotlight.ai",
	)

	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, output)
	}

	return strings.TrimSpace(string(output))
}

func write(t *testing.T, path, body string) {
	t.Helper()

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

type remote struct {
	dir     string
	origin  string
	base    string
	whole   string
	appOnly string
}

func setUp(t *testing.T) remote {
	t.Helper()

	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	dir := t.TempDir()
	origin := filepath.Join(dir, "origin", "widgets")

	write(t, filepath.Join(origin, "app.txt"), "hello\n")
	write(t, filepath.Join(origin, ".gitignore"), "deps/\n")
	git(t, origin, "init", "--quiet")
	git(t, origin, "add", "--all")
	git(t, origin, "commit", "--quiet", "--message", "start")

	base := git(t, origin, "rev-parse", "HEAD")

	write(t, filepath.Join(origin, "app.txt"), "hello, using lib\n")
	write(t, filepath.Join(origin, "lib.txt"), "lib\n")
	git(t, origin, "add", "--intent-to-add", "--all")

	found := remote{
		dir:     dir,
		origin:  filepath.Join(dir, "origin"),
		base:    base,
		whole:   git(t, origin, "diff", base) + "\n",
		appOnly: git(t, origin, "diff", base, "--", "app.txt") + "\n",
	}

	git(t, origin, "reset", "--quiet", "--hard", base)
	git(t, origin, "clean", "-fdq")

	return found
}

func (r remote) options() stackcheck.Options {
	return stackcheck.Options{
		Dir:    filepath.Join(r.dir, "workspace"),
		Remote: r.origin,
		As:     account.OwnerOf(nil),
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
}

func (r remote) check(layers ...layer) protocol.StackCheck {
	return protocol.StackCheck{
		StackID:    "stack-1",
		Repository: "widgets",
		Base:       r.base,
		Command:    consistent,
		Change:     changeOf(layers),
	}
}

type layer struct {
	ID             string
	Patch          string
	StopsOnFailure bool
	RunsSetup      bool
}

func changeOf(layers []layer) protocol.StackChange {
	var change protocol.StackChange
	for _, each := range layers {
		change.Files = append(change.Files, protocol.ChangedFile{
			Header: each.Patch, Hunks: []protocol.ChangedHunk{{ID: each.ID}},
		})
		change.Steps = append(change.Steps, protocol.CheckStep{
			ID: each.ID, StartsOver: true, Hunks: []string{each.ID},
			StopsOnFailure: each.StopsOnFailure, RunsSetup: each.RunsSetup,
		})
	}
	return change
}

func whole(patch string) layer {
	return layer{ID: "whole", Patch: patch, StopsOnFailure: true, RunsSetup: true}
}

func TestPerformChecksTheWholeChangeThenEachLayerOnItsOwn(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	stackcheck.Perform(context.Background(), reported, r.check(
		whole(r.whole),
		layer{ID: "c1.l1", Patch: r.appOnly},
		layer{
			ID:    "c2.l1",
			Patch: "diff --git a/nowhere.txt b/nowhere.txt\n--- a/nowhere.txt\n+++ b/nowhere.txt\n@@ -1 +1 @@\n-a\n+b\n",
		},
	), r.options())

	checked := reported.only()
	if checked.Skipped != nil || len(checked.Steps) != 3 {
		t.Fatalf("checked %+v", checked)
	}

	passed := map[string]bool{}
	for _, step := range checked.Steps {
		passed[step.Step] = step.Passed
	}
	if !passed["whole"] || passed["c1.l1"] || passed["c2.l1"] {
		t.Fatalf("passed %v", passed)
	}
	if !strings.Contains(checked.Steps[2].Output, "don't apply") {
		t.Fatalf("output %q", checked.Steps[2].Output)
	}
	if reported.stacks[0] != "stack-1" {
		t.Fatalf("reported against %q", reported.stacks[0])
	}
}

func TestPerformStartsEachStepWithoutTheIgnoredFilesOfTheLast(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	committed := "diff --git a/deps/kept.txt b/deps/kept.txt\nnew file mode 100644\n" +
		"--- /dev/null\n+++ b/deps/kept.txt\n@@ -0,0 +1 @@\n+kept\n"

	check := r.check(
		whole(r.whole+committed),
		layer{ID: "c1.l1", Patch: committed},
		layer{ID: "c1.l2", Patch: r.whole},
	)
	check.Command = "ls deps; git status --porcelain; echo installed > deps/tool.txt"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	var outputs []string
	for _, step := range reported.only().Steps {
		if !step.Passed {
			t.Errorf("%s failed: %s", step.Step, step.Output)
		}
		outputs = append(outputs, step.Output)
	}
	if len(outputs) != 3 {
		t.Fatalf("outputs %q", outputs)
	}
	if !strings.Contains(outputs[1], "kept.txt") || strings.Contains(outputs[2], "kept.txt") {
		t.Errorf("a step saw files that are not its own: %q", outputs)
	}
	if !strings.Contains(outputs[2], "tool.txt") {
		t.Errorf("a step lost what was installed: %q", outputs)
	}
	if !strings.Contains(outputs[0], "?? lib.txt") {
		t.Errorf("the check sees the patch staged: %q", outputs[0])
	}
}

func TestPerformAppliesABinaryPatchToAFileWhoseLineEndsGitWouldChange(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	write(t, filepath.Join(origin, "l.txt"), "caf\xe9\r\n")
	git(t, origin, "add", "--all")
	write(t, filepath.Join(origin, ".gitattributes"), "* text=auto\n")
	git(t, origin, "add", ".gitattributes")
	git(t, origin, "commit", "--quiet", "--message", "old file")
	r.base = git(t, origin, "rev-parse", "HEAD")
	git(t, origin, "update-ref", stackcheck.BaseRef, r.base)
	write(t, filepath.Join(origin, "l.txt"), "caf\xe9\r\ntwo\r\n")
	diff, err := r.options().Diff(context.Background(), origin)
	if err != nil {
		t.Fatal(err)
	}

	reported := &reporter{}
	check := r.check(whole(diff))
	check.Command = "grep -q two l.txt"
	stackcheck.Perform(context.Background(), reported, check, r.options())

	if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("steps %+v of %q", steps, diff)
	}
}

func TestPerformLeavesFilesAStepDoesNotChangeAsTheyWere(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	added := func(path string) string {
		return "diff --git a/" + path + " b/" + path + "\nnew file mode 100644\n--- /dev/null\n+++ b/" + path + "\n@@ -0,0 +1 @@\n+new\n"
	}

	check := r.check(whole(added("one.txt")+added("two.txt")), layer{ID: "c1.l1", Patch: added("one.txt")})
	check.Command = `if [ -f deps/first ]; then test -z "$(find app.txt -newer deps/first)"; else mkdir -p deps && sleep 1.1 && touch deps/first && sleep 1.1; fi`

	stackcheck.Perform(context.Background(), reported, check, r.options())

	for _, step := range reported.only().Steps {
		if !step.Passed {
			t.Errorf("%s rewrote app.txt: %s", step.Step, step.Output)
		}
	}
}

func TestPerformStopsWhereAStepSaysItShould(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: r.appOnly})
	check.Command = "echo broken; exit 3"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	steps := reported.only().Steps
	if len(steps) != 1 || steps[0].Passed || steps[0].Output != "broken" {
		t.Fatalf("steps %+v", steps)
	}
}

func TestPerformKeepsAFailedTestFromTheMiddleOfLongOutput(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Command = `i=0; while [ $i -lt 400 ]; do echo " ✓ |api| src/part-$i.test.ts (12 tests) 40ms"; i=$((i+1)); done
echo " FAIL  |api| src/db/db-owner.test.ts > db owner > migrates the owner of an old database"
echo "Error: Test timed out in 5000ms."
i=0; while [ $i -lt 800 ]; do echo " ✓ |web| src/view-$i.test.ts (8 tests) 30ms"; i=$((i+1)); done
exit 1`

	stackcheck.Perform(context.Background(), reported, check, r.options())

	steps := reported.only().Steps
	if len(steps) != 1 || steps[0].Passed {
		t.Fatalf("steps %+v", steps)
	}
	output := steps[0].Output
	if len(output) > shell.MaxOutput {
		t.Fatalf("the output takes %d bytes, want at most %d", len(output), shell.MaxOutput)
	}
	for _, want := range []string{
		" FAIL  |api| src/db/db-owner.test.ts > db owner > migrates the owner of an old database",
		"Error: Test timed out in 5000ms.",
		" ✓ |web| src/view-799.test.ts (8 tests) 30ms",
		" lines cut …",
	} {
		if !strings.Contains(output, want) {
			t.Errorf("the output does not keep %q", want)
		}
	}
}

func TestPerformRunsEveryStepWhereNoneStopsTheRest(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(
		layer{ID: "whole", Patch: r.whole},
		layer{ID: "c1.l1", Patch: r.appOnly},
	)
	check.Command = "exit 1"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	if steps := reported.only().Steps; len(steps) != 2 {
		t.Fatalf("steps %+v", steps)
	}
}

func TestPerformMakesTheCheckoutReadyFirst(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Setup = "mkdir -p deps && echo installed > deps/tool.txt"
	check.Command = "test -f deps/tool.txt"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	steps := reported.only().Steps
	if len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("steps %+v", steps)
	}
}

func TestPerformSaysWhenTheCheckoutCouldNotBeMadeReady(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Setup = "echo no network; exit 1"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	skipped := reported.only().Skipped
	if skipped == nil || skipped.Code != protocol.SkipSetupFailed {
		t.Fatalf("skipped %+v", skipped)
	}
	if !strings.Contains(skipped.Detail, "no network") {
		t.Fatalf("detail %q", skipped.Detail)
	}
}

func TestPerformKeepsWhatSetupLaidDownBetweenSteps(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(
		whole(r.whole),
		layer{ID: "c1.l1", Patch: r.appOnly},
	)
	check.Setup = "mkdir -p deps && echo installed > deps/tool.txt"
	check.Command = "test -f deps/tool.txt"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	for _, step := range reported.only().Steps {
		if !step.Passed {
			t.Fatalf("%s lost what setup laid down: %q", step.Step, step.Output)
		}
	}
}

func TestPerformSaysWhyItCouldNotCheck(t *testing.T) {
	r := setUp(t)

	for _, missing := range []struct {
		name  string
		code  string
		spoil func(*protocol.StackCheck)
	}{
		{"no base", protocol.SkipNoBase, func(c *protocol.StackCheck) { c.Base = "" }},
		{"no repository", protocol.SkipNoCheckout, func(c *protocol.StackCheck) { c.Repository = "" }},
		{"no such commit", protocol.SkipCheckoutFailed, func(c *protocol.StackCheck) {
			c.Base = "0123456789abcdef0123456789abcdef01234567"
		}},
		{"no such repository", protocol.SkipCheckoutFailed, func(c *protocol.StackCheck) { c.Repository = "other" }},
	} {
		t.Run(missing.name, func(t *testing.T) {
			reported := &reporter{}
			check := r.check(whole(r.whole))
			missing.spoil(&check)

			stackcheck.Perform(context.Background(), reported, check, r.options())

			skipped := reported.only().Skipped
			if skipped == nil || skipped.Code != missing.code {
				t.Fatalf("skipped %+v, want %s", skipped, missing.code)
			}
		})
	}
}

func TestPerformStopsAStepThatRunsTooLong(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Command = "sleep 30"

	options := r.options()
	options.Step = 200 * time.Millisecond

	stackcheck.Perform(context.Background(), reported, check, options)

	steps := reported.only().Steps
	if len(steps) != 1 || steps[0].Passed {
		t.Fatalf("steps %+v", steps)
	}
	if !strings.Contains(steps[0].Output, "didn't finish in time") {
		t.Fatalf("output %q", steps[0].Output)
	}
}

func TestPerformKeepsTheCheckLeasedWhileItRuns(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Command = "sleep 0.3"

	options := r.options()
	options.Renew = 20 * time.Millisecond

	stackcheck.Perform(context.Background(), reported, check, options)

	if renewed := reported.renewed(); renewed < 3 {
		t.Errorf("renewed %d times over a 300ms check", renewed)
	}
	if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("steps %+v", steps)
	}
}

func TestPerformKeepsCheckingThroughARenewalThatCouldNotReachTheControlPlane(t *testing.T) {
	r := setUp(t)
	reported := &reporter{renewErr: errors.New("connection refused")}

	check := r.check(whole(r.whole))
	check.Command = "sleep 0.2"

	options := r.options()
	options.Renew = 20 * time.Millisecond

	stackcheck.Perform(context.Background(), reported, check, options)

	if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("steps %+v", steps)
	}
}

func TestPerformStopsACheckItNoLongerLeases(t *testing.T) {
	for name, reported := range map[string]*reporter{
		"a stop was requested": {stop: true},
		"not found": {renewErr: &control.ResponseError{
			Status: http.StatusNotFound, Reason: "not-found", Err: errors.New("404 Not Found"),
		}},
	} {
		t.Run(name, func(t *testing.T) {
			r := setUp(t)

			check := r.check(whole(r.whole))
			check.Command = "sleep 30"

			options := r.options()
			options.Renew = 20 * time.Millisecond

			started := time.Now()
			stackcheck.Perform(context.Background(), reported, check, options)

			if took := time.Since(started); took > 10*time.Second {
				t.Errorf("kept checking for %s once the check was gone", took)
			}
			if len(reported.recorded) != 0 {
				t.Errorf("reported %+v for a check it no longer leases", reported.recorded)
			}
		})
	}
}

func TestPerformKeepsCheckingThroughARenewalRejectedForAWhile(t *testing.T) {
	for name, status := range map[string]int{
		"conflict":          http.StatusConflict,
		"unauthorized":      http.StatusUnauthorized,
		"request timeout":   http.StatusRequestTimeout,
		"too many requests": http.StatusTooManyRequests,
		"unavailable":       http.StatusServiceUnavailable,
	} {
		t.Run(name, func(t *testing.T) {
			r := setUp(t)
			reported := &reporter{renewErr: &control.ResponseError{
				Status: status, Err: errors.New(http.StatusText(status)),
			}}

			check := r.check(whole(r.whole))
			check.Command = "sleep 0.2"

			options := r.options()
			options.Renew = 20 * time.Millisecond

			stackcheck.Perform(context.Background(), reported, check, options)

			if renewed := reported.renewed(); renewed < 2 {
				t.Errorf("stopped renewing after %d tries", renewed)
			}
			if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
				t.Fatalf("steps %+v", steps)
			}
		})
	}
}

func TestPerformChecksOnTopOfACheckoutTheImageBaked(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	options := r.options()

	baked := filepath.Join(options.Dir, "widgets")
	git(t, r.dir, "clone", "--quiet", filepath.Join(r.origin, "widgets"), baked)
	write(t, filepath.Join(baked, "deps", "installed.txt"), "from the image\n")

	check := r.check(whole(r.whole))
	check.Setup = "test -f deps/installed.txt"

	stackcheck.Perform(context.Background(), reported, check, options)

	if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("checked %+v", reported.only())
	}
	if _, err := os.Stat(filepath.Join(baked, "deps", "installed.txt")); err != nil {
		t.Errorf("what the image installed is gone: %v", err)
	}
}

func TestDiffGathersEverythingChangedSinceTheRunBegan(t *testing.T) {
	r := setUp(t)
	checkout := filepath.Join(r.origin, "widgets")
	git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)
	write(t, filepath.Join(checkout, "deps", "tool.txt"), "installed\n")
	write(t, filepath.Join(checkout, "app.txt"), "hello, using lib\n")
	write(t, filepath.Join(checkout, "lib.txt"), "lib\n")

	before := git(t, checkout, "status", "--porcelain")

	diff, err := r.options().Diff(context.Background(), checkout)
	if err != nil {
		t.Fatalf("diff: %v", err)
	}

	for _, want := range []string{"+++ b/lib.txt", "+hello, using lib", "new file mode"} {
		if !strings.Contains(diff, want) {
			t.Errorf("diff lacks %q:\n%s", want, diff)
		}
	}
	if strings.Contains(diff, "deps/tool.txt") {
		t.Errorf("diff contains an ignored file:\n%s", diff)
	}
	if after := git(t, checkout, "status", "--porcelain"); after != before {
		t.Errorf("the checkout's index changed:\nbefore %q\nafter  %q", before, after)
	}
}

func TestDiffSeesAnEditOfTheSameSizeMadeInTheMomentTheCheckoutWasWritten(t *testing.T) {
	r := setUp(t)
	checkout := filepath.Join(r.origin, "widgets")
	git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)
	git(t, checkout, "config", "core.trustctime", "false")

	app := filepath.Join(checkout, "app.txt")
	moment := time.Now().Add(-2 * time.Second)
	if err := os.Chtimes(app, moment, moment); err != nil {
		t.Fatal(err)
	}
	git(t, checkout, "update-index", "--really-refresh")
	if err := os.Chtimes(filepath.Join(checkout, ".git", "index"), moment, moment); err != nil {
		t.Fatal(err)
	}
	write(t, app, "jello\n")
	if err := os.Chtimes(app, moment, moment); err != nil {
		t.Fatal(err)
	}

	diff, err := r.options().Diff(context.Background(), checkout)
	if err != nil {
		t.Fatalf("diff: %v", err)
	}

	if !strings.Contains(diff, "+jello") {
		t.Errorf("diff lacks the edit:\n%s", diff)
	}
}

func TestCommittedDiffsOnlyWhatWasCommittedSinceTheRunBegan(t *testing.T) {
	r := setUp(t)
	checkout := filepath.Join(r.origin, "widgets")
	git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)

	write(t, filepath.Join(checkout, "pulled.txt"), "from the pull request\n")
	git(t, checkout, "add", "pulled.txt")
	git(t, checkout, "commit", "--quiet", "--message", "pull request")
	write(t, filepath.Join(checkout, "lib.txt"), "lib\n")

	diff, err := r.options().Committed(context.Background(), checkout)
	if err != nil {
		t.Fatalf("diff: %v", err)
	}

	if !strings.Contains(diff, "+from the pull request") {
		t.Errorf("diff lacks what was committed:\n%s", diff)
	}
	if strings.Contains(diff, "lib.txt") {
		t.Errorf("diff contains what was left in the working tree:\n%s", diff)
	}
}

func TestChangesLeaveOutWhatTheBaseBranchGainedOnceTheRunBuiltOnIt(t *testing.T) {
	for name, catchUp := range map[string][]string{
		"rebased":        {"rebase", "--quiet", "refs/remotes/origin/main"},
		"merged":         {"merge", "--quiet", "--no-edit", "refs/remotes/origin/main"},
		"only fetched":   nil,
		"taken in":       {"update-ref", "refs/remotes/origin/main", "HEAD"},
		"no base branch": nil,
	} {
		t.Run(name, func(t *testing.T) {
			r := setUp(t)
			checkout := filepath.Join(r.origin, "widgets")
			git(t, checkout, "checkout", "--quiet", "-b", "task")
			git(t, checkout, "update-ref", "refs/remotes/origin/main", r.base)
			git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)
			if name != "no base branch" {
				git(t, checkout, "symbolic-ref", stackcheck.BaseBranchRef, "refs/remotes/origin/main")
			}

			write(t, filepath.Join(checkout, "mine.txt"), "the run's\n")
			git(t, checkout, "add", "mine.txt")
			git(t, checkout, "commit", "--quiet", "--message", "mine")

			git(t, checkout, "checkout", "--quiet", "-b", "upstream", r.base)
			write(t, filepath.Join(checkout, "theirs.txt"), "merged on main meanwhile\n")
			git(t, checkout, "add", "theirs.txt")
			git(t, checkout, "commit", "--quiet", "--message", "theirs")
			git(t, checkout, "update-ref", "refs/remotes/origin/main", "HEAD")
			git(t, checkout, "checkout", "--quiet", "task")
			if catchUp != nil {
				git(t, checkout, catchUp...)
			}
			write(t, filepath.Join(checkout, "wip.txt"), "not committed\n")

			changes, err := r.options().Changes(context.Background(), checkout)
			if err != nil {
				t.Fatalf("changes: %v", err)
			}
			committed, err := r.options().CommittedChanges(context.Background(), checkout)
			if err != nil {
				t.Fatalf("committed changes: %v", err)
			}

			for _, want := range []string{"+the run's", "+not committed"} {
				if !strings.Contains(changes, want) {
					t.Errorf("changes lack %q:\n%s", want, changes)
				}
			}
			if !strings.Contains(committed, "+the run's") || strings.Contains(committed, "wip.txt") {
				t.Errorf("committed changes:\n%s", committed)
			}
			for _, diff := range []string{changes, committed} {
				if strings.Contains(diff, "theirs.txt") {
					t.Errorf("the base branch's commit is in the run's change:\n%s", diff)
				}
			}
		})
	}
}

func TestChangedSinceStartSaysWhetherTheRunLeftTheCheckoutOtherThanItFoundIt(t *testing.T) {
	for name, want := range map[string]bool{
		"read only":            false,
		"edited, uncommitted":  true,
		"committed":            true,
		"rebased only":         false,
		"merged the base only": false,
		"rebased and edited":   true,
		"read only, on work an earlier run left uncommitted": false,
		"edited, on work an earlier run left uncommitted":    true,
	} {
		t.Run(name, func(t *testing.T) {
			r := setUp(t)
			checkout := filepath.Join(r.origin, "widgets")
			git(t, checkout, "checkout", "--quiet", "-b", "task")
			git(t, checkout, "update-ref", "refs/remotes/origin/main", r.base)
			// An earlier run's work on the task's branch, which this run began on.
			write(t, filepath.Join(checkout, "earlier.txt"), "an earlier run's\n")
			git(t, checkout, "add", "earlier.txt")
			git(t, checkout, "commit", "--quiet", "--message", "earlier")
			git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)
			git(t, checkout, "symbolic-ref", stackcheck.BaseBranchRef, "refs/remotes/origin/main")
			if strings.HasSuffix(name, "left uncommitted") {
				write(t, filepath.Join(checkout, "left.txt"), "an earlier run's, uncommitted\n")
			}
			if err := r.options().MarkStart(context.Background(), checkout, "run_1"); err != nil {
				t.Fatalf("mark start: %v", err)
			}

			git(t, checkout, "checkout", "--quiet", "-b", "upstream", r.base)
			write(t, filepath.Join(checkout, "theirs.txt"), "merged on main meanwhile\n")
			git(t, checkout, "add", "theirs.txt")
			git(t, checkout, "commit", "--quiet", "--message", "theirs")
			git(t, checkout, "update-ref", "refs/remotes/origin/main", "HEAD")
			git(t, checkout, "checkout", "--quiet", "task")

			switch name {
			case "edited, uncommitted":
				write(t, filepath.Join(checkout, "app.txt"), "edited with sed\n")
			case "committed":
				write(t, filepath.Join(checkout, "mine.txt"), "the run's\n")
				git(t, checkout, "add", "mine.txt")
				git(t, checkout, "commit", "--quiet", "--message", "mine")
			case "rebased only":
				git(t, checkout, "rebase", "--quiet", "refs/remotes/origin/main")
			case "merged the base only":
				git(t, checkout, "merge", "--quiet", "--no-edit", "refs/remotes/origin/main")
			case "edited, on work an earlier run left uncommitted":
				write(t, filepath.Join(checkout, "app.txt"), "edited with sed\n")
			case "rebased and edited":
				git(t, checkout, "rebase", "--quiet", "refs/remotes/origin/main")
				write(t, filepath.Join(checkout, "app.txt"), "edited with sed\n")
			}

			changed, err := r.options().ChangedSinceStart(context.Background(), checkout, "run_1")
			if err != nil {
				t.Fatalf("changed since start: %v", err)
			}
			if changed != want {
				t.Errorf("changed since start is %v, want %v", changed, want)
			}
		})
	}
}

func TestChangedSinceStartRejectsACheckoutWithNoRecordOfTheCommitTheRunBeganOn(t *testing.T) {
	r := setUp(t)
	checkout := filepath.Join(r.origin, "widgets")
	git(t, checkout, "update-ref", stackcheck.BaseRef, r.base)

	if _, err := r.options().ChangedSinceStart(context.Background(), checkout, "run_1"); err == nil {
		t.Fatal("expected an error")
	}
}

func TestDiffRejectsACheckoutWithNoRecordOfWhereItBegan(t *testing.T) {
	r := setUp(t)

	if _, err := r.options().Diff(context.Background(), filepath.Join(r.origin, "widgets")); err == nil {
		t.Fatal("expected an error")
	}
}

func TestPerformMakesTheCheckoutReadyAgainOnlyWhereAStepRequestsIt(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(
		whole(r.whole),
		layer{ID: "c1.l1", Patch: r.appOnly},
		layer{ID: "c1.l2", Patch: r.appOnly, RunsSetup: true},
	)
	check.Setup = "mkdir -p deps && printf x >> deps/marks.txt"
	check.Command = "true"

	options := r.options()

	stackcheck.Perform(context.Background(), reported, check, options)

	if steps := reported.only().Steps; len(steps) != 3 {
		t.Fatalf("steps %+v", steps)
	}

	// deps/ is ignored, so git clean keeps it between steps, as it keeps an
	// installed node_modules. deps/ has a mark for each time that setup made
	// the checkout ready.
	ready, err := os.ReadFile(
		filepath.Join(r.dir, "workspace", "widgets", "deps", "marks.txt"),
	)
	if err != nil {
		t.Fatalf("read what setup left: %v", err)
	}
	if string(ready) != "xx" {
		t.Fatalf("setup ran %d times, want once for the whole change and once for the step that requested it", len(ready))
	}
}

func TestPerformJudgesAStepThatCannotBeMadeReady(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(
		whole(r.whole),
		layer{ID: "c1.l1", Patch: r.appOnly, RunsSetup: true},
	)
	check.Setup = "test -f lib.txt || { echo cannot install; exit 1; }"
	check.Command = "true"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	checked := reported.only()
	if checked.Skipped != nil {
		t.Fatalf("skipped the whole check for one step: %+v", checked.Skipped)
	}
	if len(checked.Steps) != 2 || checked.Steps[1].Passed {
		t.Fatalf("steps %+v", checked.Steps)
	}
	if !strings.Contains(checked.Steps[1].Output, "cannot install") {
		t.Fatalf("output %q", checked.Steps[1].Output)
	}
}

func TestPerformBorrowsTheHostsMirrorWhereThereIsOne(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	mirrors := filepath.Join(r.dir, "mirrors")
	git(t, r.dir, "clone", "--quiet", "--bare", filepath.Join(r.origin, "widgets"), filepath.Join(mirrors, "widgets.git"))

	options := r.options()
	options.Mirrors = mirrors

	stackcheck.Perform(context.Background(), reported, r.check(whole(r.whole)), options)

	if steps := reported.only().Steps; len(steps) != 1 || !steps[0].Passed {
		t.Fatalf("steps %+v", reported.only())
	}

	alternates, err := os.ReadFile(filepath.Join(
		r.dir, "workspace", "widgets", ".git", "objects", "info", "alternates"))
	if err != nil {
		t.Fatalf("the checkout does not use the mirror alternates: %v", err)
	}
	if want := filepath.Join(mirrors, "widgets.git", "objects"); strings.TrimSpace(string(alternates)) != want {
		t.Errorf("alternates are %q, want %q", alternates, want)
	}
}

func TestPerformRunsTheCheckThroughTheLocalProxy(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	check := r.check(whole(r.whole))
	check.Command = `test "$HTTPS_PROXY" = http://127.0.0.1:3128`
	options := r.options()
	options.Env = map[string]string{"HTTPS_PROXY": "http://127.0.0.1:3128"}

	stackcheck.Perform(context.Background(), reported, check, options)

	if checked := reported.only(); len(checked.Steps) != 1 || !checked.Steps[0].Passed {
		t.Errorf("checked %+v", checked)
	}
}

func TestPerformChecksWithoutAnInstallFoundFromTheLockfilesThatFailed(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	origin := filepath.Join(r.origin, "widgets")
	write(t, filepath.Join(origin, "package-lock.json"), "not a lockfile npm can read\n")
	git(t, origin, "add", "--all")
	git(t, origin, "commit", "--quiet", "--message", "lock")
	r.base = git(t, origin, "rev-parse", "HEAD")

	check := r.check(layer{ID: "whole", StopsOnFailure: true, RunsSetup: true})
	check.Command = "true"

	stackcheck.Perform(context.Background(), reported, check, r.options())

	checked := reported.only()
	if checked.Skipped != nil || len(checked.Steps) != 1 || !checked.Steps[0].Passed {
		t.Fatalf("an install the line never asked for skipped or failed the check: %+v", checked)
	}
	if output := checked.Steps[0].Output; !strings.Contains(output, "ran without what these installs") ||
		!strings.Contains(output, "setup failed at the root (`npm ci`)") {
		t.Errorf("the check says %q, want the failed npm ci named", output)
	}
}

func TestPerformSaysWhichToolTheLinesSetupLacks(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}

	check := r.check(whole(r.whole))
	check.Setup = "uv sync --frozen"
	options := r.options()
	options.Env = map[string]string{"PATH": t.TempDir()}

	stackcheck.Perform(context.Background(), reported, check, options)

	skipped := reported.only().Skipped
	if skipped == nil || skipped.Code != protocol.SkipSetupFailed {
		t.Fatalf("skipped %+v", skipped)
	}
	if !strings.Contains(skipped.Detail, "The line's setup failed in this checkout: the sandbox's image has no `uv`") ||
		!strings.Contains(skipped.Detail, "Set `image` on the line's repository") {
		t.Fatalf("detail %q", skipped.Detail)
	}
}
