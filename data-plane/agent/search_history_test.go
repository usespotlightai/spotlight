package agent

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func yes(value bool) *bool { return &value }

func searchHistory() protocol.History {
	history := sampleHistory()
	history.SeedBlock = json.RawMessage(`{"prompt":"Implement the task.","effort":"high"}`)

	priced := func(amount float64, currency string) *protocol.RunUsage {
		return &protocol.RunUsage{
			Known: true, Steps: count(3), Errors: count(0), TotalCost: &amount, Currency: &currency,
			SpentCosts: []protocol.Cost{{Amount: amount, Currency: currency}}, UnpricedCalls: count(0),
		}
	}

	replayed := func(original, task string, succeeded *bool, verdict *string, reasons []string, changes []protocol.HistoryChange) protocol.CandidateRun {
		return protocol.CandidateRun{
			RunID: "run_of_" + original, TaskID: task, Title: "Replay of " + task, Fingerprint: text(newerFingerprint),
			State: "completed", Attempt: 1, Harness: "claude-code",
			Changes:  changes,
			Trace:    protocol.Trace{Roots: []protocol.TraceNode{}},
			Original: original, Succeeded: succeeded, Reasons: reasons, Verdict: verdict,
		}
	}

	candidates := []protocol.HistoryCandidate{
		{
			CandidateName: "terse", Fingerprint: newerFingerprint,
			Hypothesis: "Shorter prompts finish sooner.\n",
			Block:      json.RawMessage(`{"prompt":"Be brief.","effort":"high"}`),
			Runs: []protocol.CandidateRun{
				replayed("run_1", "task_1", yes(true), text("pass"), nil,
					[]protocol.HistoryChange{{Path: "api/upload.go", Before: "a\n", After: "b\n"}}),
				replayed("run_2", "task_2", yes(false), text("fail"), []string{"check-failed", "judge-failed"}, nil),
				replayed("run_3", "task_3", nil, nil, nil, nil),
			},
		},
		{
			CandidateName: "untried", Fingerprint: olderFingerprint, Hypothesis: "Low effort is enough.",
			Block: json.RawMessage(`{"prompt":"Implement the task.","effort":"low"}`),
			Runs:  []protocol.CandidateRun{},
		},
	}

	candidates[0].Runs[1].Guidance = text("Give up on an upload that keeps failing instead of looping.")
	candidates[0].Runs[0].Usage = priced(0.25, "USD")
	candidates[0].Runs[1].Usage = priced(0.5, "USD")
	candidates[0].Runs[2].Usage = priced(0.1, "EUR")
	history.Candidates = candidates

	return history
}

func TestScoreCountsEveryKnownCostAndOnlyTheUnpricedCallsAsUnpriced(t *testing.T) {
	usd := 0.75
	dollars := "USD"
	candidate := protocol.HistoryCandidate{Runs: []protocol.CandidateRun{
		{Original: "run_1", Usage: &protocol.RunUsage{
			Known:         true,
			SpentCosts:    []protocol.Cost{{Amount: 0.5, Currency: "USD"}, {Amount: 0.2, Currency: "EUR"}},
			UnpricedCalls: count(2),
		}},
		{Original: "run_2", Usage: &protocol.RunUsage{
			Known: true, TotalCost: &usd, Currency: &dollars,
			SpentCosts: []protocol.Cost{{Amount: 0.75, Currency: "USD"}}, UnpricedCalls: count(0),
		}},
		{Original: "run_3", Usage: &protocol.RunUsage{Known: true, SpentCosts: []protocol.Cost{}, UnpricedCalls: count(0)}},
		{Original: "run_4"},
		{Original: "run_5", Usage: &protocol.RunUsage{Known: false, Reason: reasonOf("recording-failed")}},
	}}

	score := scoreOf(candidate)

	if len(score.Spent) != 2 || score.Spent["USD"] != 1.25 || score.Spent["EUR"] != 0.2 || score.Unpriced != 4 {
		t.Errorf("score %+v, want USD 1.25 and EUR 0.2 spent, 2 unpriced calls, 1 run with no usage and 1 run of unknown usage", score)
	}
}

func TestHistoryWritesASearchsCandidatesAndTheBlockItStartedFrom(t *testing.T) {
	historian(t, searchHistory())
	root := t.TempDir()
	out := new(bytes.Buffer)

	if err := run([]string{"history", "--station", "implementation", "--out", root}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}
	dir := filepath.Join(root, "implementation")

	if !strings.Contains(out.String(), "2 candidates proposed so far, under "+filepath.Join(dir, "candidates")) {
		t.Errorf("receipt %q", out)
	}

	if got := readFile(t, filepath.Join(dir, "current.json")); got != "{\n  \"prompt\": \"Implement the task.\",\n  \"effort\": \"high\"\n}\n" {
		t.Errorf("current.json = %q", got)
	}

	terse := filepath.Join(dir, "candidates", "terse")
	if got := readFile(t, filepath.Join(terse, "block.json")); got != "{\n  \"prompt\": \"Be brief.\",\n  \"effort\": \"high\"\n}\n" {
		t.Errorf("block.json = %q", got)
	}
	if got := readFile(t, filepath.Join(terse, "hypothesis.md")); got != "Shorter prompts finish sooner.\n" {
		t.Errorf("hypothesis.md = %q", got)
	}
	if got := readFile(t, filepath.Join(terse, "changes.diff")); !strings.Contains(got, "-  \"prompt\": \"Implement the task.\",\n+  \"prompt\": \"Be brief.\",") {
		t.Errorf("changes.diff = %q", got)
	}

	var score struct {
		Succeeded int                `json:"succeeded"`
		Scored    int                `json:"scored"`
		Failed    []string           `json:"failed"`
		Verdicts  map[string]int     `json:"verdicts"`
		Spent     map[string]float64 `json:"spent"`
		Unpriced  int                `json:"unpriced"`
	}
	if err := json.Unmarshal([]byte(readFile(t, filepath.Join(terse, "score.json"))), &score); err != nil {
		t.Fatalf("score.json: %v", err)
	}
	if score.Succeeded != 1 || score.Scored != 2 || !slices.Equal(score.Failed, []string{"task_2"}) ||
		score.Verdicts["pass"] != 1 || score.Verdicts["fail"] != 1 || len(score.Verdicts) != 2 ||
		score.Spent["USD"] != 0.75 || score.Spent["EUR"] != 0.1 || len(score.Spent) != 2 || score.Unpriced != 0 {
		t.Errorf("score.json %+v", score)
	}

	if got := readFile(t, filepath.Join(terse, "runs", "run_1", "journal.md")); !strings.Contains(got, "# Replay of task_1") {
		t.Errorf("journal.md = %q", got)
	}
	if got := readFile(t, filepath.Join(terse, "runs", "run_1", "diff.patch")); !strings.Contains(got, "--- a/api/upload.go\n+++ b/api/upload.go\n") {
		t.Errorf("diff.patch = %q", got)
	}
	if _, err := os.Stat(filepath.Join(terse, "runs", "run_2", "diff.patch")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a replay without changes got a patch: %v", err)
	}

	var result struct {
		RunID     string             `json:"runId"`
		Original  string             `json:"original"`
		TaskID    string             `json:"taskId"`
		Succeeded *bool              `json:"succeeded"`
		Reasons   []string           `json:"reasons"`
		Verdict   *string            `json:"verdict"`
		Guidance  *string            `json:"guidance"`
		Usage     *protocol.RunUsage `json:"usage"`
	}
	written := readFile(t, filepath.Join(terse, "runs", "run_2", "result.json"))
	if err := json.Unmarshal([]byte(written), &result); err != nil {
		t.Fatalf("result.json: %v", err)
	}
	if result.RunID != "run_of_run_2" || result.Original != "run_2" || result.TaskID != "task_2" ||
		result.Succeeded == nil || *result.Succeeded || !slices.Equal(result.Reasons, []string{"check-failed", "judge-failed"}) ||
		result.Verdict == nil || *result.Verdict != "fail" ||
		result.Guidance == nil || *result.Guidance != "Give up on an upload that keeps failing instead of looping." ||
		result.Usage == nil || *result.Usage.TotalCost != 0.5 || *result.Usage.Currency != "USD" {
		t.Errorf("result.json %+v", result)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(written), &fields); err != nil {
		t.Fatalf("result.json: %v", err)
	}
	if keys := slices.Sorted(maps.Keys(fields)); !slices.Equal(keys, []string{"fingerprint", "guidance", "original", "reasons", "repeat", "runId", "state", "succeeded", "taskId", "usage", "verdict"}) {
		t.Errorf("result.json contains %v, not just the verdict and what to improve", keys)
	}
	if got := readFile(t, filepath.Join(terse, "runs", "run_1", "result.json")); !strings.Contains(got, `"guidance": null`) {
		t.Errorf("a passing replay's result.json = %q", got)
	}

	untried := filepath.Join(dir, "candidates", "untried")
	if got := readFile(t, filepath.Join(untried, "score.json")); !strings.Contains(got, `"scored": 0`) || !strings.Contains(got, `"failed": []`) || !strings.Contains(got, `"spent": {}`) {
		t.Errorf("an untried candidate's score.json = %q", got)
	}

	index := readFile(t, filepath.Join(dir, "index.md"))
	for _, want := range []string{"## Candidates", "current.json", "| [terse](candidates/terse/score.json) | bbbbbbbbbbbb | 1 | 2 | 1 | 50% | Shorter prompts finish sooner. |"} {
		if !strings.Contains(index, want) {
			t.Errorf("index missing %q in\n%s", want, index)
		}
	}
}

func TestHistoryWritesExactlyTheCandidatesAndRunsItIsSent(t *testing.T) {
	history := searchHistory()
	historian(t, history)
	root := t.TempDir()

	if err := run([]string{"history", "--station", "implementation", "--out", root}, strings.NewReader(""), new(bytes.Buffer)); err != nil {
		t.Fatalf("run: %v", err)
	}

	sent := []string{}
	for _, candidate := range history.Candidates {
		sent = append(sent, filepath.Join("candidates", candidate.CandidateName))
		for _, ran := range candidate.Runs {
			sent = append(sent, filepath.Join("candidates", candidate.CandidateName, "runs", ran.Original))
		}
	}

	dir := filepath.Join(root, "implementation")
	written := []string{}
	err := filepath.WalkDir(filepath.Join(dir, "candidates"), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		relative, _ := filepath.Rel(dir, path)
		parent := filepath.Base(filepath.Dir(path))
		if entry.IsDir() && (parent == "candidates" || parent == "runs") {
			written = append(written, relative)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	slices.Sort(sent)
	slices.Sort(written)
	if !slices.Equal(written, sent) {
		t.Errorf("wrote %v, want exactly %v", written, sent)
	}
}

func TestHistoryOfAStationRunWritesNoCandidates(t *testing.T) {
	server, err := serveHandover([]string{"spec"}, nil)
	if err != nil {
		t.Fatalf("serve: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	plain, err := json.Marshal(sampleHistory())
	if err != nil {
		t.Fatal(err)
	}
	var shaped map[string]json.RawMessage
	if err := json.Unmarshal(plain, &shaped); err != nil {
		t.Fatal(err)
	}
	shaped["candidates"] = json.RawMessage(`[]`)
	shaped["seedBlock"] = json.RawMessage(`null`)
	server.Histories(func(protocol.HistoryRequest) (json.RawMessage, error) { return json.Marshal(shaped) })
	t.Setenv(protocol.AgentAPIURLVar, server.URL())
	t.Setenv(protocol.AgentAPITokenVar, server.Token())
	root := t.TempDir()
	out := new(bytes.Buffer)

	if err := run([]string{"history", "--station", "implementation", "--out", root}, strings.NewReader(""), out); err != nil {
		t.Fatalf("run: %v", err)
	}

	dir := filepath.Join(root, "implementation")
	for _, absent := range []string{"candidates", "current.json"} {
		if _, err := os.Stat(filepath.Join(dir, absent)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s written for a station run: %v", absent, err)
		}
	}
	if strings.Contains(readFile(t, filepath.Join(dir, "index.md")), "## Candidates") || strings.Contains(out.String(), "candidate") {
		t.Error("a station run's history speaks of candidates")
	}
}

func TestHistoryRejectsACandidateOrReplayNamedOutsideItsFolder(t *testing.T) {
	for _, spoil := range []func(*protocol.History){
		func(h *protocol.History) { h.Candidates[0].CandidateName = "../escape" },
		func(h *protocol.History) { h.Candidates[0].Runs[0].Original = "../../runs" },
		func(h *protocol.History) { h.Candidates[0].Runs[0].Original = "" },
		func(h *protocol.History) { h.Candidates[1].CandidateName = "Terse" },
		func(h *protocol.History) { h.Candidates[0].Runs[1].Original = h.Candidates[0].Runs[0].Original },
	} {
		history := searchHistory()
		spoil(&history)
		historian(t, history)
		root := t.TempDir()

		err := run([]string{"history", "--station", "implementation", "--out", root}, strings.NewReader(""), new(bytes.Buffer))

		if err == nil || !strings.Contains(err.Error(), "Spotlight named") {
			t.Errorf("err = %v", err)
		}
		if _, statErr := os.Stat(filepath.Join(root, "implementation")); !errors.Is(statErr, os.ErrNotExist) {
			t.Errorf("wrote a history anyway: %v", statErr)
		}
	}
}

func TestHistoryWritesEachRepeatOfACalibratedSeed(t *testing.T) {
	history := searchHistory()
	seed := history.Candidates[0]
	seed.CandidateName = "seed"
	seed.Runs = nil
	for repeat := 1; repeat <= 3; repeat++ {
		ran := history.Candidates[0].Runs[0]
		ran.RunID = ran.RunID + "_" + strconv.Itoa(repeat)
		ran.Repeat = repeat
		seed.Runs = append(seed.Runs, ran)
	}
	history.Candidates = []protocol.HistoryCandidate{seed}
	historian(t, history)
	root := t.TempDir()

	if err := run([]string{"history", "--station", "implementation", "--out", root}, strings.NewReader(""), new(bytes.Buffer)); err != nil {
		t.Fatalf("run: %v", err)
	}

	for repeat := 1; repeat <= 3; repeat++ {
		result := filepath.Join(root, "implementation", "candidates", "seed", "runs", "run_1", strconv.Itoa(repeat), "result.json")
		if _, err := os.Stat(result); err != nil {
			t.Errorf("repeat %d: %v", repeat, err)
		}
	}
}

func TestSearchFilesKeepEachRepeatOfARepeatedRunApartAndRateEachTaskByItsRepeats(t *testing.T) {
	repeatOf := func(original, task string, repeat int, succeeded bool) protocol.CandidateRun {
		return protocol.CandidateRun{
			RunID: "run_of_" + original + "_" + string(rune('0'+repeat)), TaskID: task, State: "completed",
			Trace: protocol.Trace{Roots: []protocol.TraceNode{}}, Original: original, Repeat: repeat, Succeeded: yes(succeeded),
		}
	}
	history := protocol.History{Candidates: []protocol.HistoryCandidate{{
		CandidateName: "twice", Fingerprint: newerFingerprint, Hypothesis: "Twice is surer.",
		Block: json.RawMessage(`{"prompt":"Be sure."}`),
		Runs: []protocol.CandidateRun{
			repeatOf("run_1", "task_1", 1, true),
			repeatOf("run_2", "task_2", 1, false),
			repeatOf("run_1", "task_1", 2, false),
			repeatOf("run_2", "task_2", 2, false),
		},
	}}}
	files := map[string]string{}

	if err := searchFiles(files, history); err != nil {
		t.Fatalf("searchFiles: %v", err)
	}
	for _, each := range []string{"runs/run_1/1/result.json", "runs/run_1/2/result.json", "runs/run_2/1/journal.md", "runs/run_2/2/journal.md"} {
		if _, ok := files[filepath.Join("candidates", "twice", filepath.FromSlash(each))]; !ok {
			t.Errorf("no %s among %v", each, slices.Sorted(maps.Keys(files)))
		}
	}

	var score struct {
		Succeeded   int      `json:"succeeded"`
		Scored      int      `json:"scored"`
		Repeats     int      `json:"repeats"`
		TasksScored int      `json:"tasksScored"`
		Rate        *float64 `json:"rate"`
		Failed      []string `json:"failed"`
	}
	if err := json.Unmarshal([]byte(files[filepath.Join("candidates", "twice", "score.json")]), &score); err != nil {
		t.Fatalf("score.json: %v", err)
	}
	if score.Succeeded != 1 || score.Scored != 4 || score.Repeats != 2 || score.TasksScored != 2 || score.Rate == nil || *score.Rate != 0.25 || !slices.Equal(score.Failed, []string{"task_2", "task_1"}) {
		t.Errorf("score.json %+v", score)
	}
	if index := candidatesIndex(history); !strings.Contains(index, "| 1 | 4 | 2 | 25% |") || !strings.Contains(index, "runs/<original>/<repeat>/") {
		t.Errorf("index:\n%s", index)
	}
}

func reasonOf(reason string) *string {
	return &reason
}
