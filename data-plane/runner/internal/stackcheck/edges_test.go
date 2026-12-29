package stackcheck_test

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/shell"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
)

func newFile(path, line string) string {
	return "diff --git a/" + path + " b/" + path + "\nnew file mode 100644\n--- /dev/null\n+++ b/" + path +
		"\n@@ -0,0 +1 @@\n+" + line + "\n"
}

func (r remote) checked(t *testing.T, check protocol.StackCheck) protocol.StackCheckResult {
	t.Helper()
	reported := &reporter{}
	stackcheck.Perform(context.Background(), reported, check, r.options())
	return reported.only()
}

func allPassed(t *testing.T, checked protocol.StackCheckResult, steps int) {
	t.Helper()
	if checked.Skipped != nil || len(checked.Steps) != steps {
		t.Fatalf("checked %+v, want %d steps", checked, steps)
	}
	for _, step := range checked.Steps {
		if !step.Passed {
			t.Errorf("%s failed: %s", step.Step, step.Output)
		}
	}
}

func TestPerformAddsTheHunksOfEachStepToThoseBeforeIt(t *testing.T) {
	r := setUp(t)
	check := r.check()
	check.Command = "ls *.txt | tr '\\n' ' '"
	for _, name := range []string{"a", "b", "c"} {
		check.Change.Files = append(check.Change.Files, protocol.ChangedFile{
			Header: "diff --git a/" + name + ".txt b/" + name + ".txt\nnew file mode 100644\n--- /dev/null\n+++ b/" + name + ".txt\n",
			Hunks:  []protocol.ChangedHunk{{ID: name, NewLines: 1, Lines: "+" + name}},
		})
	}
	check.Change.Steps = []protocol.CheckStep{
		{ID: "whole", StartsOver: true, Hunks: []string{"a", "b", "c"}},
		{ID: "c1.l1", StartsOver: true, Hunks: []string{"b"}},
		{ID: "c1.l2", Hunks: []string{"a"}},
		{ID: "c2.l1", StartsOver: true, Hunks: []string{"c"}},
	}

	checked := r.checked(t, check)

	allPassed(t, checked, 4)
	for at, want := range []string{"a.txt app.txt b.txt c.txt", "app.txt b.txt", "a.txt app.txt b.txt", "app.txt c.txt"} {
		if got := checked.Steps[at].Output; got != want {
			t.Errorf("%s saw %q, want %q", checked.Steps[at].Step, got, want)
		}
	}
}

func TestPerformSkipsACheckThatCameWithoutItsChange(t *testing.T) {
	r := setUp(t)

	skipped := r.checked(t, r.check()).Skipped

	if skipped == nil || skipped.Code != protocol.SkipWorkingCopyFailed || !strings.Contains(skipped.Detail, "same version") {
		t.Fatalf("skipped %+v", skipped)
	}
}

func TestPerformSaysThatTheBaseIsGoneAfterAForcePush(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	git(t, origin, "commit", "--quiet", "--amend", "--message", "forced")
	git(t, origin, "reflog", "expire", "--expire=now", "--all")
	git(t, origin, "gc", "--quiet", "--prune=now")

	skipped := r.checked(t, r.check(whole(r.whole))).Skipped

	if skipped == nil || skipped.Code != protocol.SkipCheckoutFailed || !strings.Contains(skipped.Detail, r.base) {
		t.Fatalf("skipped %+v, want the missing commit %s named", skipped, r.base)
	}
}

func TestPerformGoesOnAfterAStepWhoseSetupFailed(t *testing.T) {
	r := setUp(t)
	check := r.check(
		whole(r.whole),
		layer{ID: "c1.l1", Patch: r.appOnly, RunsSetup: true},
		layer{ID: "c1.l2", Patch: r.whole, RunsSetup: true},
	)
	check.Setup = "test -f lib.txt || { echo cannot install; exit 1; }"

	checked := r.checked(t, check)

	if checked.Skipped != nil || len(checked.Steps) != 3 {
		t.Fatalf("checked %+v", checked)
	}
	if checked.Steps[1].Passed || !strings.Contains(checked.Steps[1].Output, "cannot install") || !checked.Steps[2].Passed {
		t.Errorf("steps %+v", checked.Steps)
	}
}

func TestPerformUndoesWhatACheckDidToTheRepository(t *testing.T) {
	for name, damage := range map[string]string{
		"edits and deletes tracked files": "echo broken > app.txt; rm .gitignore; echo left > new.txt",
		"stages its edits":                "echo broken > app.txt; git add --all",
		"commits":                         "echo broken > app.txt; git add --all; git -c user.name=a -c user.email=a@b commit -qm mine",
		"switches the branch":             "git checkout -q -b mine; echo broken > app.txt",
		"replaces a file by a folder":     "rm app.txt; mkdir app.txt; echo broken > app.txt/inside",
		"leaves a merge conflict": "git config user.name a; git config user.email a@b; git checkout -q -f -b one; echo 1 > app.txt; git commit -qam one; " +
			"git checkout -q -b two HEAD~1; echo 2 > app.txt; git commit -qam two; git merge -q one >/dev/null || true",
		"leaves git locked": "touch .git/index.lock .git/HEAD.lock",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := setUp(t)
			check := r.check(
				whole(r.whole), layer{ID: "c1.l1", Patch: newFile("deps/one.txt", "one")}, layer{ID: "c1.l2", Patch: newFile("deps/two.txt", "two")},
			)
			check.Command = `grep -q hello app.txt && test -f .gitignore && test ! -f new.txt || { echo "not clean"; exit 1; }
test "$(ls deps/one.txt deps/two.txt lib.txt 2>/dev/null | wc -l)" -eq 1 || { echo "files of another step"; exit 1; }
{ ` + damage + "; } 2>&1"

			allPassed(t, r.checked(t, check), 3)
		})
	}
}

func TestPerformReplacesAnIgnoredFileThatAnEarlierCheckMade(t *testing.T) {
	r := setUp(t)
	for name, made := range map[string]string{
		"a file":                       "mkdir -p deps; test -f deps/out.txt || echo built > deps/out.txt",
		"a folder in the file's place": "test -f deps/out.txt || mkdir -p deps/out.txt/inside",
	} {
		t.Run(name, func(t *testing.T) {
			check := r.check(
				whole(newFile("deps/out.txt", "committed")),
				layer{ID: "c1.l1", Patch: r.appOnly},
				layer{ID: "c1.l2", Patch: newFile("deps/out.txt", "committed")},
			)
			check.Command = made + "; cat deps/out.txt 2>/dev/null; true"

			checked := r.checked(t, check)

			allPassed(t, checked, 3)
			if output := checked.Steps[2].Output; output != "committed" {
				t.Errorf("the last step saw %q, want its own file", output)
			}
		})
	}
}

func TestPerformStartsAStepAfterOneThatLeftAFolderNobodyMayWriteTo(t *testing.T) {
	r := setUp(t)
	check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: r.whole})
	check.Command = "test ! -e cache && mkdir cache && echo module > cache/module && chmod 555 cache"
	options := r.options()
	t.Cleanup(func() { _ = os.Chmod(filepath.Join(options.Dir, "widgets", "cache"), 0o755) })

	reported := &reporter{}
	stackcheck.Perform(context.Background(), reported, check, options)
	allPassed(t, reported.only(), 2)
}

func TestPerformStopsWhatACheckLeavesRunning(t *testing.T) {
	for name, background := range map[string]string{
		"holding the output":     "sleep 60 &",
		"not holding the output": "sleep 60 >/dev/null 2>&1 &",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := setUp(t)
			left := filepath.Join(t.TempDir(), "pid")
			check := r.check(whole(r.whole))
			check.Command = background + " echo $! > " + left + "; echo done"

			checked := r.checked(t, check)

			allPassed(t, checked, 1)
			if checked.Steps[0].Output != "done" {
				t.Errorf("output %q", checked.Steps[0].Output)
			}
			raw, err := os.ReadFile(left)
			if err != nil {
				t.Fatal(err)
			}
			pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
			if err != nil {
				t.Fatal(err)
			}
			for deadline := time.Now().Add(5 * time.Second); syscall.Kill(pid, 0) == nil; time.Sleep(10 * time.Millisecond) {
				if time.Now().After(deadline) {
					_ = syscall.Kill(pid, syscall.SIGKILL)
					t.Fatalf("process %d still runs", pid)
				}
			}
		})
	}
}

func TestPerformKeepsWhatTheSetupLeavesRunning(t *testing.T) {
	r := setUp(t)
	left := filepath.Join(t.TempDir(), "pid")
	check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: r.whole})
	check.Setup = "sleep 60 >/dev/null 2>&1 & echo $! > " + left
	check.Command = `kill -0 "$(cat ` + left + `)"`
	t.Cleanup(func() {
		if raw, err := os.ReadFile(left); err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(raw))); err == nil {
				_ = syscall.Kill(pid, syscall.SIGKILL)
			}
		}
	})

	allPassed(t, r.checked(t, check), 2)
}

func TestPerformReportsACheckThatPrintsAHundredMegabytes(t *testing.T) {
	r := setUp(t)
	check := r.check(whole(r.whole))
	check.Command = "echo first; yes 'a line of forty characters, more or less' | head -c 104857600; echo; echo 'FAIL the last test'; exit 1"

	checked := r.checked(t, check)

	if len(checked.Steps) != 1 || checked.Steps[0].Passed {
		t.Fatalf("checked %+v", checked)
	}
	output := checked.Steps[0].Output
	if len(output) > shell.MaxOutput || !strings.HasPrefix(output, "first\n") || !strings.HasSuffix(output, "FAIL the last test") {
		t.Errorf("output of %d bytes: %.60q … %q", len(output), output, output[max(0, len(output)-60):])
	}
}

func TestPerformChecksInACopyWhereARunnerDiedInTheMiddleOfALayer(t *testing.T) {
	r := setUp(t)
	allPassed(t, r.checked(t, r.check(whole(r.whole))), 1)

	copied := filepath.Join(r.options().Dir, "widgets")
	write(t, filepath.Join(copied, "app.txt"), "half of a layer\n")
	write(t, filepath.Join(copied, "stray.txt"), "of a layer\n")
	for _, lock := range []string{"index.lock", "HEAD.lock", "config.lock", "spotlight-check-index", "spotlight-check-index.lock", "refs/spotlight/base.lock"} {
		write(t, filepath.Join(copied, ".git", lock), "")
	}

	check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: newFile("one.txt", "one")})
	check.Command = consistent + " && test ! -f stray.txt && ! grep half app.txt"

	allPassed(t, r.checked(t, check), 2)
}

func TestPerformStopsAtTheLayerWhereItsTimeRanOut(t *testing.T) {
	r := setUp(t)
	reported := &reporter{}
	check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: r.whole}, layer{ID: "c1.l2", Patch: r.whole})
	check.Command = "if [ -f deps/ran ]; then sleep 30; fi; mkdir -p deps; touch deps/ran"
	options := r.options()
	options.Total = 3 * time.Second

	stackcheck.Perform(context.Background(), reported, check, options)

	if checked := reported.only(); len(checked.Steps) != 1 || checked.Steps[0].Step != "whole" || !checked.Steps[0].Passed {
		t.Errorf("checked %+v, want only the step that finished", checked)
	}
}

func TestWarningsOfGitAreNotReadAsWhatItSays(t *testing.T) {
	r := setUp(t)
	opts := r.options()
	opts.Env = map[string]string{"GIT_TRACE": "1"}

	reported := &reporter{}
	stackcheck.Perform(context.Background(), reported, r.check(whole(r.whole)), opts)
	allPassed(t, reported.only(), 1)

	checkout := filepath.Join(r.origin, "widgets")
	git(t, checkout, "update-ref", stackcheck.BaseRef, "HEAD")
	write(t, filepath.Join(checkout, "image.bin"), "\x00image")

	diff, err := opts.Diff(context.Background(), checkout)
	if err != nil || !strings.Contains(diff, "GIT binary patch") {
		t.Errorf("diff %q, error %v", diff, err)
	}
}

func TestPerformChangesAFileThatIsNotStoredTheWayItsAttributesSay(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	write(t, filepath.Join(origin, "dos.txt"), "one\r\n")
	git(t, origin, "add", "--all")
	write(t, filepath.Join(origin, ".gitattributes"), "*.txt text eol=lf\n")
	git(t, origin, "add", ".gitattributes")
	git(t, origin, "commit", "--quiet", "--message", "old file")
	r.base = git(t, origin, "rev-parse", "HEAD")

	const header = "diff --git a/dos.txt b/dos.txt\n--- a/dos.txt\n+++ b/dos.txt\n"
	check := r.check(
		whole(header+"@@ -1 +1 @@\n-one\r\n+two\r\n"),
		layer{ID: "c1.l1", Patch: r.appOnly},
		layer{ID: "c1.l2", Patch: header + "@@ -1 +1 @@\n-one\r\n+three\r\n"},
	)
	check.Command = "head -c 5 dos.txt | tr -d '\\r'"

	checked := r.checked(t, check)

	allPassed(t, checked, 3)
	for at, want := range []string{"two", "one", "three"} {
		if got := strings.TrimSpace(checked.Steps[at].Output); got != want {
			t.Errorf("%s saw %q, want %q", checked.Steps[at].Step, got, want)
		}
	}
}

func TestPerformStartsWithoutTheIgnoredFilesOfAStepThatWasStopped(t *testing.T) {
	const ignored = "deps/left.txt"

	next := func(t *testing.T, r remote) {
		t.Helper()
		check := r.check(whole(r.whole), layer{ID: "c1.l1", Patch: r.appOnly})
		check.Command = "test ! -e " + ignored
		allPassed(t, r.checked(t, check), 2)
	}

	t.Run("where its time ran out", func(t *testing.T) {
		r := setUp(t)
		check := r.check(whole(newFile(ignored, "left")))
		check.Command = "sleep 30"
		options := r.options()
		options.Total = 3 * time.Second
		reported := &reporter{}
		stackcheck.Perform(context.Background(), reported, check, options)
		if skipped := reported.only().Skipped; skipped == nil || skipped.Code != protocol.SkipOutOfTime {
			t.Fatalf("skipped %+v", skipped)
		}

		next(t, r)
	})

	t.Run("where its runner died", func(t *testing.T) {
		r := setUp(t)
		copied, died := filepath.Join(r.options().Dir, "widgets"), filepath.Join(t.TempDir(), "died")
		check := r.check(whole(newFile(ignored, "left")))
		check.Command = "cp -R . " + died
		allPassed(t, r.checked(t, check), 1)
		if err := os.RemoveAll(copied); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(died, copied); err != nil {
			t.Fatal(err)
		}

		next(t, r)
	})
}

func TestPerformPassesACheckThatEndedInTimeWhileWhatItLeftRunningDidNot(t *testing.T) {
	r := setUp(t)
	check := r.check(whole(r.whole))
	check.Command = "sleep 60 & echo done"
	options := r.options()
	options.Step = 2 * time.Second
	reported := &reporter{}

	stackcheck.Perform(context.Background(), reported, check, options)

	allPassed(t, reported.only(), 1)
}
