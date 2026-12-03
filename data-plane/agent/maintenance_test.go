package agent

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

const oldLint = `status=0
for f in $(grep -l LEGACY src/*); do echo "$f: legacy"; status=1; done
exit $status
`

const newLint = `[ -f .setup-ran ] || { echo "run the setup first"; exit 2; }
status=0
for f in $(grep -l LEGACY src/*); do echo "$f: legacy"; status=1; done
for f in $(grep -l -f rules/mistake.txt src/*); do echo "$f: mistake"; status=1; done
exit $status
`

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()

	command := exec.Command("git", append([]string{"-C", dir}, args...)...)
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

func write(t *testing.T, dir string, files map[string]string) {
	t.Helper()

	for name, body := range files {
		file := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func commit(t *testing.T, dir, message string, files map[string]string) string {
	t.Helper()

	write(t, dir, files)
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "--quiet", "-m", message)

	return git(t, dir, "rev-parse", "HEAD")
}

type correctedHistory struct {
	workspace, clone string
	before, after    []string
}

func correctedRepository(t *testing.T) correctedHistory {
	t.Helper()

	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	upstream := filepath.Join(t.TempDir(), "upstream")
	git(t, filepath.Dir(upstream), "init", "--quiet", "--initial-branch=main", upstream)

	history := correctedHistory{}
	commit(t, upstream, "base", map[string]string{"lint.sh": oldLint, "src/legacy.txt": "LEGACY\n"})
	history.before = append(history.before, commit(t, upstream, "add a", map[string]string{"src/a.txt": "MISTAKE\n"}))
	history.after = append(history.after, commit(t, upstream, "fix a", map[string]string{"src/a.txt": "fixed\n", "src/legacy.txt": "LEGACY again\n"}))
	history.before = append(history.before, commit(t, upstream, "add c", map[string]string{"src/c.txt": "MISTAKE one\n"}))
	history.after = append(history.after, commit(t, upstream, "change c", map[string]string{"src/c.txt": "MISTAKE two\n"}))
	history.before = append(history.before, commit(t, upstream, "add d", map[string]string{"src/d.txt": "oops\n"}))
	history.after = append(history.after, commit(t, upstream, "fix d", map[string]string{"src/d.txt": "fine\n"}))

	history.workspace = t.TempDir()
	git(t, history.workspace, "clone", "--quiet", upstream, "api")
	history.clone = filepath.Join(history.workspace, "api")

	git(t, history.clone, "checkout", "--quiet", "-b", "task")
	commit(t, history.clone, "add the rule", map[string]string{"lint.sh": newLint, "src/a.txt": "fixed again\n"})
	write(t, history.clone, map[string]string{"src/c.txt": "fixed\n", "rules/mistake.txt": "MISTAKE\n"})

	return history
}

type maintenanceAPI struct {
	mu       sync.Mutex
	recorded []protocol.MaintenanceCheck
}

func servingMaintenance(t *testing.T, corrections protocol.MaintenanceCorrections) *maintenanceAPI {
	t.Helper()

	api := &maintenanceAPI{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+handoverToken {
			fail(w, http.StatusUnauthorized, "not this run's token")
			return
		}

		switch {
		case r.Method == http.MethodGet && r.URL.Path == protocol.AgentAPIMaintenanceCorrectionsPath:
			answerJSON(w, corrections)
		case r.Method == http.MethodPost && r.URL.Path == protocol.AgentAPIMaintenanceChecksPath:
			body, _ := io.ReadAll(r.Body)
			var check protocol.MaintenanceCheck
			if err := json.Unmarshal(body, &check); err != nil {
				fail(w, http.StatusBadRequest, "unreadable maintenance check")
				return
			}
			api.mu.Lock()
			api.recorded = append(api.recorded, check)
			api.mu.Unlock()
			answerJSON(w, protocol.MaintenanceCheckAnswer{Caught: 1, Missed: 1, TooWide: 1, NotCheckable: 1})
		default:
			fail(w, http.StatusNotFound, "no such path")
		}
	}))
	t.Cleanup(server.Close)

	t.Setenv(protocol.AgentAPIURLVar, server.URL+"/")
	t.Setenv(protocol.AgentAPITokenVar, handoverToken)

	return api
}

func pointer(value string) *string { return &value }

func TestMaintenanceCheckTellsWhichCorrectionsTheNewRuleCatches(t *testing.T) {
	history := correctedRepository(t)
	repository := pointer("acme/api")
	api := servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Summary:   "Mistakes in text files",
		Setups:    map[string]string{"acme/api": "touch .setup-ran"},
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "push", Text: pointer("Do not write MISTAKE\nIt breaks the build."), Repository: repository,
				Before: pointer(history.before[0]), After: pointer(history.after[0])},
			{ID: "c2", Source: "review-comment", Repository: repository, Path: pointer("src/c.txt"),
				Before: pointer(history.before[1]), After: pointer(history.after[1])},
			{ID: "c3", Source: "message", Repository: repository, Path: pointer("src/d.txt"),
				Before: pointer(history.before[2]), After: pointer(history.after[2])},
			{ID: "c4", Source: "message", Text: pointer("Be kinder in reviews."), Uncheckable: pointer(protocol.MaintenanceUncheckableMessage)},
			{ID: "c5", Source: "review-comment", Text: pointer("Split this function."), Repository: repository, Path: pointer("src/e.txt"),
				Uncheckable: pointer(protocol.MaintenanceUncheckableAwaitingAgentPush)},
			{ID: "c6", Source: "review-comment", Text: pointer("Name it after the domain."), Repository: repository},
		},
	})
	t.Chdir(history.clone)
	out := new(bytes.Buffer)

	if err := run([]string{"maintenance", "check", "--", "sh", "lint.sh"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(api.recorded) != 1 {
		t.Fatalf("recorded %+v", api.recorded)
	}
	check := api.recorded[0]
	want := []protocol.MaintenanceResult{
		{CorrectionID: "c1", Outcome: protocol.MaintenanceCaught, Paths: []string{"src/a.txt"}},
		{CorrectionID: "c2", Outcome: protocol.MaintenanceTooWide, Paths: []string{"src/c.txt"}},
		{CorrectionID: "c3", Outcome: protocol.MaintenanceMissed, Paths: []string{"src/d.txt"}},
		{CorrectionID: "c4", Outcome: protocol.MaintenanceNotCheckable, Paths: []string{}},
		{CorrectionID: "c5", Outcome: protocol.MaintenanceNotCheckable, Paths: []string{"src/e.txt"}},
		{CorrectionID: "c6", Outcome: protocol.MaintenanceNotCheckable, Paths: []string{}},
	}
	if check.Command != "sh lint.sh" || !slices.EqualFunc(check.Results, want, func(a, b protocol.MaintenanceResult) bool {
		return a.CorrectionID == b.CorrectionID && a.Outcome == b.Outcome && slices.Equal(a.Paths, b.Paths)
	}) {
		t.Errorf("recorded %+v, want %+v", check, want)
	}

	for _, line := range []string{
		"Checked 6 corrections with `sh lint.sh` for the pattern \"Mistakes in text files\":",
		"- Caught in acme/api at src/a.txt: Do not write MISTAKE\n",
		"- Too wide in acme/api at src/c.txt\n",
		"- Missed in acme/api at src/d.txt\n",
		"- Not checkable (a message names no commits): Be kinder in reviews.\n",
		"- Not checkable (the agent pushed no commit after the review comment yet) in acme/api at src/e.txt: Split this function.\n",
		"- Not checkable (it has no pair of commits, before and after the fix) in acme/api: Name it after the domain.\n",
		"Caught 1, missed 1, too wide 1, not checkable 1.",
		"Ran on uncommitted changes, so on no commit: commit the fix and run the check again",
	} {
		if !strings.Contains(out.String(), line) {
			t.Errorf("missing %q in\n%s", line, out.String())
		}
	}

	if len(check.Commits) != 0 {
		t.Errorf("a check of uncommitted changes names commits %+v", check.Commits)
	}

	if listed := git(t, history.clone, "worktree", "list"); strings.Count(listed, "\n") != 0 {
		t.Errorf("worktrees left behind:\n%s", listed)
	}
	if status := git(t, history.clone, "status", "--porcelain"); status != "?? rules/\n M src/c.txt" && status != "M src/c.txt\n?? rules/" {
		t.Errorf("the clone changed: %q", status)
	}
}

func TestMaintenanceCheckSaysAResultThatCheckedNothingShowsNothing(t *testing.T) {
	task := protocol.MaintenanceCorrections{
		PatternID: "p1",
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "review-comment", Text: pointer("Fixtures time out under load.")},
		},
	}
	results := []protocol.MaintenanceResult{{CorrectionID: "c1", Outcome: protocol.MaintenanceNotCheckable}}

	nothing := checkSummary(task, []string{"npm", "test"}, results, protocol.MaintenanceCheckAnswer{NotCheckable: 1})
	if !strings.Contains(nothing, "Caught 0, missed 0, too wide 0, not checkable 1.\n"+nothingChecked) {
		t.Errorf("a check of nothing does not say it shows nothing:\n%s", nothing)
	}

	caught := checkSummary(task, []string{"npm", "test"}, results, protocol.MaintenanceCheckAnswer{Caught: 1, NotCheckable: 1})
	if strings.Contains(caught, nothingChecked) {
		t.Errorf("a check that caught a correction says it shows nothing:\n%s", caught)
	}
}

func TestMaintenanceCheckNamesTheCommitItRanOnWhenNothingIsUncommitted(t *testing.T) {
	history := correctedRepository(t)
	head := commit(t, history.clone, "fix c", map[string]string{})
	api := servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Setups:    map[string]string{"acme/api": "touch .setup-ran"},
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "push", Repository: pointer("acme/api"),
				Before: pointer(history.before[0]), After: pointer(history.after[0])},
		},
	})
	t.Chdir(history.clone)
	out := new(bytes.Buffer)

	if err := run([]string{"maintenance", "check", "--", "sh", "lint.sh"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	want := []protocol.MaintenanceCommit{{Repository: "acme/api", Commit: head}}
	if len(api.recorded) != 1 || !slices.Equal(api.recorded[0].Commits, want) {
		t.Fatalf("recorded %+v, want commits %+v", api.recorded, want)
	}
	if line := "Ran on commit " + short(head) + " of acme/api"; !strings.Contains(out.String(), line) {
		t.Errorf("missing %q in\n%s", line, out.String())
	}
}

func TestMaintenanceCheckNamesTheCommitWhenTheCheckItselfWritesIntoTheClone(t *testing.T) {
	history := correctedRepository(t)
	head := commit(t, history.clone, "fix c", map[string]string{})
	api := servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Setups:    map[string]string{"acme/api": "touch .setup-ran"},
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "push", Repository: pointer("acme/api"),
				Before: pointer(history.before[0]), After: pointer(history.after[0])},
		},
	})
	t.Chdir(history.clone)
	t.Setenv("SPOTLIGHT_TEST_CLONE", history.clone)
	out := new(bytes.Buffer)

	if err := run([]string{"maintenance", "check", "--", "sh", "-c", `mkdir -p "$SPOTLIGHT_TEST_CLONE/.cache" && touch "$SPOTLIGHT_TEST_CLONE/.cache/out" && sh lint.sh`}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if status := git(t, history.clone, "status", "--porcelain"); status != "?? .cache/" {
		t.Fatalf("the check did not write into the clone: %q", status)
	}
	want := []protocol.MaintenanceCommit{{Repository: "acme/api", Commit: head}}
	if len(api.recorded) != 1 || !slices.Equal(api.recorded[0].Commits, want) {
		t.Fatalf("recorded %+v, want commits %+v", api.recorded, want)
	}
	if strings.Contains(out.String(), "Ran on uncommitted changes") {
		t.Errorf("blames uncommitted changes the check wrote:\n%s", out.String())
	}
}

func TestMaintenanceCheckReportsABoundedSampleOfAPushThatChangedManyFiles(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}

	upstream := filepath.Join(t.TempDir(), "upstream")
	git(t, filepath.Dir(upstream), "init", "--quiet", "--initial-branch=main", upstream)
	commit(t, upstream, "base", map[string]string{"lint.sh": oldLint})
	before, after := map[string]string{}, map[string]string{}
	for at := range protocol.MaintenanceMaxPaths + 20 {
		before[fmt.Sprintf("src/%03d.txt", at)] = "one\n"
		after[fmt.Sprintf("src/%03d.txt", at)] = "two\n"
	}
	first := commit(t, upstream, "add many", before)
	second := commit(t, upstream, "change many", after)
	workspace := t.TempDir()
	git(t, workspace, "clone", "--quiet", upstream, "api")
	clone := filepath.Join(workspace, "api")
	api := servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "push", Repository: pointer("acme/api"), Before: pointer(first), After: pointer(second)},
		},
	})
	t.Chdir(clone)

	out := new(bytes.Buffer)

	if err := run([]string{"maintenance", "check", "--", "sh", "lint.sh"}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	if len(api.recorded) != 1 || len(api.recorded[0].Results) != 1 {
		t.Fatalf("recorded %+v", api.recorded)
	}
	result := api.recorded[0].Results[0]
	if result.Outcome != protocol.MaintenanceMissed || len(result.Paths) != protocol.MaintenanceMaxPaths || result.Paths[0] != "src/000.txt" || result.PathsOmitted != 20 {
		t.Errorf("recorded %s with %d paths and %d left out, want missed with %d and 20 left out",
			result.Outcome, len(result.Paths), result.PathsOmitted, protocol.MaintenanceMaxPaths)
	}
	if !strings.Contains(out.String(), " and 20 more") {
		t.Errorf("the summary does not say how many paths it left out:\n%s", out.String())
	}
}

func TestMaintenanceCheckFindsTheCloneFromTheWorkspaceOrASiblingRepository(t *testing.T) {
	history := correctedRepository(t)
	other := filepath.Join(history.workspace, "web")
	git(t, history.workspace, "init", "--quiet", other)
	nested := filepath.Join(other, "src")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}

	for _, here := range []string{history.workspace, other, nested, history.clone, filepath.Join(history.clone, "src")} {
		found, err := (&maintenanceChecker{here: here, clones: map[string]string{}}).clone("acme/api")
		if err != nil {
			t.Errorf("from %s: %v", here, err)
			continue
		}
		if !isToplevel(found) || filepath.Base(found) != "api" {
			t.Errorf("from %s found %s", here, found)
		}
	}

	if _, err := (&maintenanceChecker{here: other, clones: map[string]string{}}).clone("acme/mobile"); err == nil ||
		!strings.Contains(err.Error(), "find the clone of acme/mobile") {
		t.Errorf("err = %v", err)
	}
}

func TestMaintenanceOverlayCarriesTheBranchChangesExceptTheCorrectedFiles(t *testing.T) {
	history := correctedRepository(t)
	git(t, history.clone, "rm", "--quiet", "src/legacy.txt")
	git(t, history.clone, "commit", "--quiet", "-m", "drop legacy")

	files, err := (&maintenanceChecker{here: history.clone}).overlayOf(history.clone, []string{"src/a.txt", "src/c.txt"})
	if err != nil {
		t.Fatal(err)
	}

	slices.Sort(files.write)
	if !slices.Equal(files.write, []string{"lint.sh", "rules/mistake.txt"}) || !slices.Equal(files.remove, []string{"src/legacy.txt"}) {
		t.Errorf("overlay %+v", files)
	}

	named, err := (&maintenanceChecker{here: history.clone, overlays: []string{"rules"}}).overlayOf(history.clone, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(named.write, []string{"rules/mistake.txt"}) || len(named.remove) != 0 {
		t.Errorf("named overlay %+v", named)
	}
}

func TestMaintenanceCheckTakesAnOverlayInTheCorrectedRepositoryWhenNoCorrectionIsCheckable(t *testing.T) {
	history := correctedRepository(t)
	api := servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "review-comment", Repository: pointer("acme/api"), Path: pointer("src/c.txt")},
		},
	})
	t.Chdir(history.clone)

	for _, named := range []string{"rules/mistake.txt", filepath.Join(history.clone, "rules")} {
		if err := run([]string{"maintenance", "check", "--overlay", named, "--", "sh", "lint.sh"}, strings.NewReader(""), new(bytes.Buffer)); err != nil {
			t.Errorf("--overlay %s: %v", named, err)
		}
	}
	if len(api.recorded) != 2 || api.recorded[0].Results[0].Outcome != protocol.MaintenanceNotCheckable {
		t.Errorf("recorded %+v", api.recorded)
	}

	outside := filepath.Join(t.TempDir(), "rule.txt")
	if err := run([]string{"maintenance", "check", "--overlay", outside, "--", "sh", "lint.sh"}, strings.NewReader(""), new(bytes.Buffer)); err == nil ||
		!strings.Contains(err.Error(), "is outside the clones of the corrected repositories") {
		t.Errorf("--overlay outside the clone: %v", err)
	}
}

func TestMaintenanceCheckRefusesAnOverlayOnlyARepositoryWithNothingCheckableHas(t *testing.T) {
	history := correctedRepository(t)
	web := filepath.Join(history.workspace, "web")
	git(t, history.workspace, "init", "--quiet", web)
	write(t, web, map[string]string{"rule.txt": "MISTAKE\n"})
	servingMaintenance(t, protocol.MaintenanceCorrections{
		PatternID: "p1",
		Corrections: []protocol.MaintenanceCorrection{
			{ID: "c1", Source: "push", Repository: pointer("acme/api"), Before: pointer(history.before[0]), After: pointer(history.after[0])},
			{ID: "c2", Source: "review-comment", Repository: pointer("acme/web"), Path: pointer("rule.txt")},
		},
	})
	t.Chdir(history.clone)

	err := run([]string{"maintenance", "check", "--overlay", filepath.Join(web, "rule.txt"), "--", "sh", "lint.sh"}, strings.NewReader(""), new(bytes.Buffer))
	if err == nil || !strings.Contains(err.Error(), "is outside the clones of the corrected repositories") {
		t.Errorf("err = %v", err)
	}
}

func TestMaintenanceCheckWantsACommandAfterTheMarker(t *testing.T) {
	servingMaintenance(t, protocol.MaintenanceCorrections{})

	for _, args := range [][]string{
		{"maintenance", "check", "sh", "lint.sh"},
		{"maintenance", "check", "--"},
		{"maintenance", "check", "lint", "--", "sh"},
		{"maintenance"},
		{"maintenance", "verify"},
	} {
		if err := run(args, strings.NewReader(""), new(bytes.Buffer)); err == nil {
			t.Errorf("%q ran", args)
		}
	}
}

func TestMentionsMatchesAWholePathOnly(t *testing.T) {
	for output, want := range map[string]bool{
		"src/a.ts:3:5 error":         true,
		"/tmp/tree/src/a.ts: error":  true,
		"error in src/a.ts.":         true,
		"src/a.tsx:1 error":          false,
		"lib/src/a.ts.map":           false,
		"xsrc/a.ts":                  false,
		"src/a.tsx then src/a.ts ok": true,
	} {
		if got := mentions(output, "src/a.ts"); got != want {
			t.Errorf("mentions(%q) = %v", output, got)
		}
	}
}

func TestMentionsAnyOfMatchesAPathRelativeToItsPackage(t *testing.T) {
	for output, want := range map[string]bool{
		"packages/api/src/a.ts:3 error": true,
		"api/src/a.ts:3 error":          true,
		"src/a.ts:3 error":              true,
		"a.ts:3 error":                  false,
		"xsrc/a.ts:3 error":             false,
		"other/src/b.ts:3 error":        false,
	} {
		if got := mentionsAnyOf(output, "packages/api/src/a.ts", []string{"packages/api/src/a.ts", "packages/api/src/b.ts"}); got != want {
			t.Errorf("mentionsAnyOf(%q) = %v", output, got)
		}
	}
}

func TestMentionsAnyOfMatchesOnlyASuffixNoOtherFileEndsIn(t *testing.T) {
	files := []string{"packages/api/src/index.ts", "packages/web/src/index.ts"}
	for output, want := range map[string]bool{
		"packages/api/src/index.ts:3 error": true,
		"api/src/index.ts:3 error":          true,
		"src/index.ts:3 error":              false,
		"web/src/index.ts:3 error":          false,
	} {
		if got := mentionsAnyOf(output, "packages/api/src/index.ts", files); got != want {
			t.Errorf("mentionsAnyOf(%q) = %v", output, got)
		}
	}
}

func TestShellLineQuotesOnlyWhatTheShellWouldSplit(t *testing.T) {
	if got := shellLine([]string{"npx", "oxlint", "src", "it's here", ""}); got != `npx oxlint src 'it'\''s here' ''` {
		t.Errorf("got %s", got)
	}
}

func TestMaintenanceCheckSaysOneCorrectionInTheSingular(t *testing.T) {
	task := protocol.MaintenanceCorrections{
		PatternID:   "p1",
		Corrections: []protocol.MaintenanceCorrection{{ID: "c1", Source: "message"}},
	}
	results := []protocol.MaintenanceResult{{CorrectionID: "c1", Outcome: protocol.MaintenanceNotCheckable}}

	if summary := checkSummary(task, []string{"npm", "test"}, results, protocol.MaintenanceCheckAnswer{NotCheckable: 1}); !strings.HasPrefix(summary, "Checked 1 correction with `npm test`") {
		t.Errorf("summary %q", summary)
	}
}
