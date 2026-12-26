package replay

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/credentials"
)

const token = "q3Vd0n8yXbT2c4kPzR7mW1sLhA9eJ5gUfN6oYiC0xEw"

const (
	deliveryLine = "3f7a2c9e-5d18-4b6a-8e2f-1c9d7b4a6e03"
	coreTeam     = "9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84"
)

func planFixture(t *testing.T) []byte {
	t.Helper()

	read, err := os.ReadFile(filepath.Join("testdata", "plan.json"))
	if err != nil {
		t.Fatal(err)
	}

	return read
}

func parsedFixture(t *testing.T, plan []byte) planned {
	t.Helper()

	read, err := readPlan(bytes.NewReader(plan))
	if err != nil {
		t.Fatal(err)
	}

	return read
}

func TestReadPlanChecksOnlyTheLiveStationsAnUpdateChanges(t *testing.T) {
	plan := parsedFixture(t, planFixture(t))

	if len(plan.Stations) != 3 {
		t.Fatalf("stations = %+v, want build, polish and review", plan.Stations)
	}

	build, polish, review := plan.Stations[0], plan.Stations[1], plan.Stations[2]
	if polish.Key != "polish" || !polish.Undecided || !strings.Contains(polish.Because, "removes ship and adds this station") {
		t.Fatalf("polish = %+v, want undecided as a station perhaps renamed", polish)
	}
	if build.Key != "build" || build.LineID != deliveryLine || build.TeamID != coreTeam || build.Path != "core/delivery/build" || build.Undecided {
		t.Fatalf("build = %+v", build)
	}
	if review.Key != "review" || !review.Undecided || !strings.Contains(review.Because, "knows its prompt only after apply") {
		t.Fatalf("review = %+v, want undecided on its prompt", review)
	}

	notes := strings.Join(plan.Notes, "\n")
	for _, want := range []string{
		"spotlight_line.delivery removes station ship",
		"spotlight_line.delivery adds station polish",
		"spotlight_line.fresh is a new line",
		"spotlight_line.renamed is replaced",
	} {
		if !strings.Contains(notes, want) {
			t.Errorf("notes lack %q:\n%s", want, notes)
		}
	}
}

func TestReadPlanSendsTheStationAsTheProviderWouldApplyIt(t *testing.T) {
	build := parsedFixture(t, planFixture(t)).Stations[0]

	written, _ := json.Marshal(build.Block)
	var block map[string]any
	_ = json.Unmarshal(written, &block)

	want := map[string]any{
		"key":      "build",
		"name":     "Build",
		"kind":     "work",
		"harness":  "claude-code",
		"model":    "claude-opus-4-5",
		"prompt":   "Build it, then drain the queue.",
		"check":    "npm run lint",
		"tools":    []any{},
		"skills":   []any{},
		"runners":  []any{},
		"passesTo": []any{"review"},
		"ends":     false,
		"judge":    map[string]any{"claims": []any{"The run drains the queue."}, "mustHold": []any{"The run drains the queue."}, "passThreshold": float64(1)},
		"alerts":   []any{map[string]any{"measure": "sent_back_rate", "risesBy": 0.2, "over": float64(20)}},
	}

	got, _ := json.Marshal(block)
	expected, _ := json.Marshal(want)
	if !bytes.Equal(got, expected) {
		t.Fatalf("block =\n%s\nwant\n%s", got, expected)
	}
}

func TestReadPlanRejectsTheStreamingLog(t *testing.T) {
	stream, err := os.ReadFile(filepath.Join("testdata", "stream.json"))
	if err != nil {
		t.Fatal(err)
	}

	_, err = readPlan(bytes.NewReader(stream))
	if !errors.Is(err, errStreamingLog) || !strings.Contains(err.Error(), "terraform show -json <planfile>") {
		t.Fatalf("err = %v, want the command to run instead", err)
	}

	if _, err := readPlan(strings.NewReader(`{"resources": []}`)); err == nil || !strings.Contains(err.Error(), "terraform show -json") {
		t.Fatalf("err = %v, want an error naming terraform show", err)
	}
}

func TestReadPlanIgnoresAThresholdChangedInThePlan(t *testing.T) {
	var shown map[string]any
	_ = json.Unmarshal(planFixture(t), &shown)

	for _, each := range shown["resource_changes"].([]any) {
		change := each.(map[string]any)["change"].(map[string]any)
		if before, ok := change["before"].(map[string]any); ok && before["key"] == "delivery" {
			before["replay_check"] = map[string]any{"max_regressions": 0, "ceiling": 10, "currency": "USD"}
			change["after"].(map[string]any)["replay_check"] = map[string]any{"max_regressions": 5, "ceiling": 900, "currency": "USD"}
		}
	}

	written, _ := json.Marshal(shown)
	for _, each := range parsedFixture(t, written).Stations {
		for key := range each.Block {
			if strings.Contains(strings.ToLower(key), "replay") || key == "maxRegressions" {
				t.Fatalf("station %s sends %s", each.Key, key)
			}
		}
	}
}

type checkServer struct {
	t         *testing.T
	mu        sync.Mutex
	posted    []map[string]any
	keys      []string
	known     []string
	tokens    []string
	result    []string
	post      func(w http.ResponseWriter) bool
	reads     int
	exchanges int
}

func (s *checkServer) serve() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()

		s.tokens = append(s.tokens, r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodPost && r.URL.Path == exchangePath:
			var received map[string]string
			_ = json.NewDecoder(r.Body).Decode(&received)
			if received["trust"] != "trust_1" || received["token"] != "oidc-token" {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = io.WriteString(w, `{"statusCode":401,"message":"No such trust, or a workload it does not match"}`)
				return
			}
			s.exchanges++
			_, _ = io.WriteString(w, `{"token":"issued","expiresAt":"2026-10-02T10:00:00Z"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/teams/"+coreTeam+"/replay-checks":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			s.posted = append(s.posted, body)
			s.keys = append(s.keys, r.Header.Get(idempotencyHeader))
			s.known = append(s.known, r.Header.Get("Spotlight-Known-Problems"))
			if s.post != nil && s.post(w) {
				return
			}
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, checkAnswer("running"))
		case r.Method == http.MethodGet && r.URL.Path == "/api/teams/"+coreTeam+"/replay-checks/check_1":
			result := "running"
			if s.reads < len(s.result) {
				result = s.result[s.reads]
			}
			s.reads++
			_, _ = io.WriteString(w, checkAnswer(result))
		default:
			s.t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func checkAnswer(result string) string {
	drained := `"candidate":{"result":"succeeded","successRate":1,"reason":"Judge passed it: The queue is empty"}`
	if result == "failed" {
		drained = `"candidate":{"result":"failed","successRate":0,"reason":"Checks failed: npm test"}`
	}
	undecided := `null`
	stopped := ``
	replays := `"replayId":"replay_1","reusedReplayIds":[]`
	if result == "reused" {
		result = "passed"
		replays = `"replayId":null,"reusedReplayIds":["replay_searched","replay_held_out"]`
	}
	if result == "undecided" {
		undecided = `"too-few-scored"`
	}
	candidateUsage, baselineUsage := ``, ``
	if result == "hooked" {
		result = "passed"
		candidateUsage = `"usage":{"runs":9,"pricedRuns":9,"totalCost":{"amount":0.52,"currency":"USD"},"meteredCost":{"amount":0.02,"currency":"USD"},"tokens":41000,"ms":95000},
    "skippedHooks":[{"hook":"ticket","because":"Step open calls linear.create-issue, which is not read-only."}],`
		baselineUsage = `"usage":{"runs":3,"pricedRuns":3,"totalCost":{"amount":0.8,"currency":"USD"},"meteredCost":{"amount":0,"currency":"USD"},"tokens":60000,"ms":140000},`
	}
	pattern := ``
	if result == "patterned" {
		result = "failed"
		pattern = `"pattern":{"shows":"The run calls cat on a path that is not there.","reason":"The change showed the pattern in 5 of 6 runs of its tasks, no fewer than the live config’s 5 of 6."},`
	}
	if result == "stopped" {
		result = "undecided"
		undecided = `"stopped"`
		stopped = `"stoppedBecause":"insufficient-credits",`
	}

	return `{"id":"check_1",` + replays + `,"scoringPinnedToLive":["check","judge"],
  "result":"` + result + `","undecidedBecause":` + undecided + `,"taskCount":3,"compared":3,
  "threshold":{"maxRegressions":0,"minGain":0.05,"ceiling":{"amount":10,"currency":"USD"}},
  "repeats":3,` + pattern + `"gain":{"gain":-0.3333,"low":-1,"high":0,"significance":"within-noise","minGain":0.05,"tasks":3},
  "candidate":{"state":"finished",` + stopped + candidateUsage + `"entries":9,"scored":9,"succeeded":6,"successRate":0.6667,"interval":{"rate":0.6667,"low":0.3333,"high":1},"tasksScored":3,"spent":{"amount":1.5,"currency":"USD"}},
  "baseline":{"state":"finished",` + baselineUsage + `"entries":3,"scored":3,"succeeded":3,"successRate":1,"interval":{"rate":1,"low":1,"high":1},"tasksScored":3,"spent":{"amount":1.2,"currency":"USD"}},
  "tasks":[
    {"taskId":"task_2","originalRunId":"run_2","title":"Drain the queue","regressed":` + strconv.FormatBool(result == "failed") + `,
     "live":{"result":"succeeded","successRate":1,"reason":"Judge passed it: The queue is empty"},` + drained + `},
    {"taskId":"5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57","originalRunId":"run_3","title":null,"regressed":false,
     "live":{"result":"absent","successRate":null,"reason":"Not replayed"},"candidate":{"result":"mixed","successRate":0.6667,"reason":"Judge failed it: The tests do not cover\nthe new branch"}}
  ]}`
}

func loggedIn(t *testing.T, address, token string) {
	t.Helper()

	path, err := credentials.Path(os.Getenv)
	if err != nil {
		t.Fatal(err)
	}
	key, err := credentials.Address(address)
	if err != nil {
		t.Fatal(err)
	}

	file, err := credentials.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Put(key, credentials.Login{Token: token, User: "person@example.com"}); err != nil {
		t.Fatal(err)
	}
	if err := file.Save(); err != nil {
		t.Fatal(err)
	}
}

type ran struct {
	code   int
	out    string
	errOut string
	waited time.Duration
}

type fakeClock struct{ at time.Time }

func (f *fakeClock) now() time.Time           { return f.at }
func (f *fakeClock) sleep(wait time.Duration) { f.at = f.at.Add(wait) }

func runCheck(t *testing.T, env map[string]string, plan []byte, args ...string) ran {
	t.Helper()

	var out, errOut bytes.Buffer
	clock := &fakeClock{at: time.Date(2026, 10, 2, 9, 0, 0, 0, time.UTC)}
	began := clock.at
	code := check(append(args, "-"), bytes.NewReader(plan), &out, &errOut, func(name string) string { return env[name] }, "1.2.3", clock.sleep, clock.now)

	return ran{code: code, out: out.String(), errOut: errOut.String(), waited: clock.at.Sub(began)}
}

func TestCheckPassesOnceTheCheckPassesAndSendsNoThreshold(t *testing.T) {
	s := &checkServer{t: t, result: []string{"running", "passed"}}
	server := s.serve()
	defer server.Close()

	summary := filepath.Join(t.TempDir(), "summary.md")
	got := runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token, "GITHUB_STEP_SUMMARY": summary}, planFixture(t), "--commit", "4F7C2A9E", "--pull-request", "42")

	if got.code != undecidedExit {
		t.Fatalf("code = %d (review is undecided), out:\n%s%s", got.code, got.out, got.errOut)
	}
	if len(s.posted) != 1 {
		t.Fatalf("posted %d checks, want only build's", len(s.posted))
	}

	body := s.posted[0]
	if body["lineId"] != deliveryLine || body["stationKey"] != "build" {
		t.Fatalf("body = %v", body)
	}
	if reference := body["reference"].(map[string]any); reference["commit"] != "4F7C2A9E" || reference["pullRequest"] != float64(42) {
		t.Fatalf("reference = %v", reference)
	}
	if len(body) != 5 || body["repeats"] != float64(1) {
		t.Fatalf("body carries more than the station, its reference and its repeats: %v", body)
	}
	if !strings.HasPrefix(s.keys[0], "replay-check-") || s.tokens[0] != "Bearer "+token {
		t.Fatalf("key %q, token %q", s.keys[0], s.tokens[0])
	}

	for _, want := range []string{
		"core/delivery/build: PASSED",
		"0 of 3 tasks regressed (at most 0 may)",
		"replaying the station's replay set",
		"scored with the live check, judge",
		"Drain the queue",
		"Succeeded: Judge passed it: The queue is empty",
		"Untitled task",
		"Not replayed",
		"Succeeded 67%: Judge failed it: The tests do not cover the new branch",
		"core/delivery/review: UNDECIDED",
		"not checked, since Terraform knows its prompt only after apply",
		"note: spotlight_line.fresh is a new line",
	} {
		if !strings.Contains(got.out, want) {
			t.Errorf("output lacks %q:\n%s", want, got.out)
		}
	}

	if strings.Contains(got.out, "http") {
		t.Errorf("output links somewhere:\n%s", got.out)
	}

	written, _ := os.ReadFile(summary)
	for _, want := range []string{
		"| core/delivery/build | passed |",
		"| Task | Live config | Candidate | Regressed |",
		"| Drain the queue | Succeeded: Judge passed it: The queue is empty | Succeeded: Judge passed it: The queue is empty | No |",
		"| Untitled task | Not replayed | Succeeded 67%: Judge failed it: The tests do not cover the new branch | No |",
	} {
		if !strings.Contains(string(written), want) {
			t.Errorf("summary lacks %q:\n%s", want, written)
		}
	}
	if strings.Contains(string(written), "http") || strings.Contains(string(written), "Replay |") {
		t.Errorf("summary links somewhere:\n%s", written)
	}
}

func TestCheckSaysHowFarTheReplayGotOnlyWhenItMoves(t *testing.T) {
	s := &checkServer{t: t, result: []string{"running", "running", "passed"}}
	server := s.serve()
	defer server.Close()

	got := runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, planFixture(t))

	line := "core/delivery/build: replaying, 2 of 3 tasks done with the plan, 2 of 3 with the live config\n"
	if strings.Count(got.errOut, line) != 1 {
		t.Fatalf("progress written to stderr:\n%s", got.errOut)
	}
	if strings.Contains(got.out, "replaying,") {
		t.Fatalf("progress leaked into the report:\n%s", got.out)
	}
}

func TestCheckReplaysEachRunAsOftenAsRequestedAndSaysWhenTheGainIsWithinNoise(t *testing.T) {
	s := &checkServer{t: t, result: []string{"passed"}}
	server := s.serve()
	defer server.Close()

	summary := filepath.Join(t.TempDir(), "summary.md")
	env := map[string]string{urlVar: server.URL, tokenVar: token, "GITHUB_STEP_SUMMARY": summary}
	got := runCheck(t, env, withoutUnknowns(t, planFixture(t)), "--repeats", "3")
	runCheck(t, env, withoutUnknowns(t, planFixture(t)))

	if got.code != 0 {
		t.Fatalf("code = %d, out:\n%s%s", got.code, got.out, got.errOut)
	}
	if s.posted[0]["repeats"] != float64(3) || s.keys[0] == s.keys[1] {
		t.Fatalf("posted %v with keys %v, want 3 repeats under a key of their own", s.posted[0], s.keys)
	}
	for _, want := range []string{
		"each run replayed 3 times",
		"candidate 6 of 9 succeeded, 67% (33–100%) over 3 tasks, baseline 3 of 3 succeeded, 100% (100–100%) over 3 tasks",
		"Within noise of the baseline: -33 points (-100 to +0) over 3 tasks, not clearly past the 5-point gain that counts as real",
	} {
		if !strings.Contains(got.out, want) {
			t.Errorf("output lacks %q:\n%s", want, got.out)
		}
	}

	written, _ := os.ReadFile(summary)
	if !strings.Contains(string(written), "| Gain |") || !strings.Contains(string(written), "-33 points (-100 to +0), within noise") {
		t.Fatalf("summary:\n%s", written)
	}

	if bad := runCheck(t, env, planFixture(t), "--repeats", "6"); bad.code != errorExit || !strings.Contains(bad.errOut, "--repeats") {
		t.Fatalf("--repeats 6 answered %d: %s", bad.code, bad.errOut)
	}
}

func TestCheckSaysWhenItReusesASearchsReplays(t *testing.T) {
	s := &checkServer{t: t, result: []string{"reused"}}
	server := s.serve()
	defer server.Close()

	env := map[string]string{urlVar: server.URL, tokenVar: token, "GITHUB_STEP_SUMMARY": filepath.Join(t.TempDir(), "summary.md")}
	got := runCheck(t, env, withoutUnknowns(t, planFixture(t)))

	if got.code != 0 {
		t.Fatalf("code = %d, out:\n%s%s", got.code, got.out, got.errOut)
	}
	if want := "reuses a search's replays of the same config, against the search's live baseline"; !strings.Contains(got.out, want) {
		t.Fatalf("output lacks %q:\n%s", want, got.out)
	}
}

func TestCheckLooksASecondTimeBeforeItEndsWithoutACheckOfAnOlderPush(t *testing.T) {
	overtaken := func(w http.ResponseWriter) bool {
		w.WriteHeader(http.StatusConflict)
		_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:not-newest-push","status":409,"detail":"Commit 4f7c2a9 is not the newest push of PR #42. There is a newer push, so Spotlight started no check for this commit."}`)

		return true
	}

	for name, each := range map[string]struct {
		answers []func(w http.ResponseWriter) bool
		args    []string
		waits   time.Duration
		code    int
		says    string
	}{
		"is still older":        {[]func(w http.ResponseWriter) bool{overtaken, overtaken}, nil, 30 * time.Second, 3, "is not the newest push of PR #42"},
		"is the newest by then": {[]func(w http.ResponseWriter) bool{overtaken}, nil, 30 * time.Second, 0, ""},
		"has less time":         {[]func(w http.ResponseWriter) bool{overtaken, overtaken}, []string{"--timeout", "10s"}, 10 * time.Second, 3, "is not the newest push of PR #42"},
	} {
		t.Run(name, func(t *testing.T) {
			asked := 0
			s := &checkServer{t: t, result: []string{"passed"}, post: func(w http.ResponseWriter) bool {
				asked++

				return asked <= len(each.answers) && each.answers[asked-1](w)
			}}
			server := s.serve()
			defer server.Close()

			env := map[string]string{urlVar: server.URL, tokenVar: token}
			got := runCheck(t, env, withoutUnknowns(t, planFixture(t)), each.args...)

			if got.code != each.code {
				t.Fatalf("code = %d, want %d, out:\n%s%s", got.code, each.code, got.out, got.errOut)
			}
			if len(s.keys) != 2 || s.keys[0] != s.keys[1] {
				t.Fatalf("asked with keys %q, want the same one twice", s.keys)
			}
			if strings.Contains(got.out, "newest push") != (each.says != "") || !strings.Contains(got.out, each.says) {
				t.Fatalf("out = %q, want it to say %q", got.out, each.says)
			}
			for _, known := range s.known {
				if known != "not-newest-push" {
					t.Fatalf("known problems = %q", known)
				}
			}
			if waited := got.waited; waited != each.waits {
				t.Fatalf("waited %s, want %s before the second look", waited, each.waits)
			}
		})
	}
}

func TestCheckSaysHowThePlanDidOnThePatternItFixes(t *testing.T) {
	s := &checkServer{t: t, result: []string{"patterned"}}
	server := s.serve()
	defer server.Close()

	summary := filepath.Join(t.TempDir(), "summary.md")
	env := map[string]string{urlVar: server.URL, tokenVar: token, "GITHUB_STEP_SUMMARY": summary}
	got := runCheck(t, env, withoutUnknowns(t, planFixture(t)))

	want := "pattern: The run calls cat on a path that is not there. The change showed the pattern in 5 of 6 runs of its tasks, no fewer than the live config’s 5 of 6."
	if !strings.Contains(got.out, want) {
		t.Fatalf("output lacks %q:\n%s", want, got.out)
	}
	written, err := os.ReadFile(summary)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(written), "Pattern: The run calls cat on a path that is not there.") {
		t.Fatalf("summary lacks the pattern:\n%s", written)
	}
}

func TestCheckComparesRunUsageAndNamesTheHooksReplaysSkipped(t *testing.T) {
	s := &checkServer{t: t, result: []string{"hooked"}}
	server := s.serve()
	defer server.Close()

	summary := filepath.Join(t.TempDir(), "summary.md")
	env := map[string]string{urlVar: server.URL, tokenVar: token, "GITHUB_STEP_SUMMARY": summary}
	got := runCheck(t, env, withoutUnknowns(t, planFixture(t)))

	if got.code != 0 {
		t.Fatalf("code = %d, out:\n%s%s", got.code, got.out, got.errOut)
	}
	written, err := os.ReadFile(summary)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"mean run of the candidate against the baseline: cost 0.52 USD against 0.8 USD, tool cost 0.02 USD against 0 USD, 41000 harness tokens against 60000, 1m35s against 2m20s",
		"hook ticket did not run in replays: Step open calls linear.create-issue, which is not read-only.",
	} {
		if !strings.Contains(got.out, want) {
			t.Fatalf("output lacks %q:\n%s", want, got.out)
		}
	}
	if !strings.Contains(string(written), "hook ticket did not run in replays") {
		t.Fatalf("summary lacks the skipped hook:\n%s", written)
	}
}

func TestCheckReusesTheSameKeyForTheSameChange(t *testing.T) {
	s := &checkServer{t: t, result: []string{"passed", "passed"}}
	server := s.serve()
	defer server.Close()

	env := map[string]string{urlVar: server.URL, tokenVar: token}
	runCheck(t, env, planFixture(t), "--commit", "abc1234")
	runCheck(t, env, planFixture(t), "--commit", "abc1234")
	runCheck(t, env, planFixture(t), "--commit", "def5678")

	if len(s.keys) != 3 || s.keys[0] != s.keys[1] || s.keys[0] == s.keys[2] {
		t.Fatalf("keys = %v, want one per change and commit", s.keys)
	}
}

func TestCheckExitsByTheWorstResult(t *testing.T) {
	onlyBuild := withoutUnknowns(t, planFixture(t))

	for name, tc := range map[string]struct {
		results  []string
		post     func(w http.ResponseWriter) bool
		want     int
		contains string
	}{
		"passed":    {results: []string{"passed"}, want: 0, contains: "PASSED"},
		"failed":    {results: []string{"failed"}, want: regressedExit, contains: "1 of 3 tasks regressed (at most 0 may)"},
		"undecided": {results: []string{"undecided"}, want: undecidedExit, contains: "fewer than half the tasks were scored on both sides"},
		"stopped":   {results: []string{"stopped"}, want: undecidedExit, contains: "undecided: the replay was stopped; the replay of the plan stopped because the judge model account has insufficient credits"},
		"timed out": {results: nil, want: undecidedExit, contains: "still running after 1m0s"},
		"unknown":   {results: []string{"waived"}, want: errorExit, contains: "does not know"},
		"conflict": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:conflict","status":409,"title":"conflict","detail":"No replay set gates the changes of the station build"}`)
				return true
			},
			want: errorExit, contains: "No replay set gates the changes of the station build",
		},
		"invalid": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusUnprocessableEntity)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:invalid","status":422,"title":"The replay check is not valid","errors":[{"path":"station.effort","message":"is low, medium, high, xhigh or max","severity":"error"}]}`)
				return true
			},
			want: errorExit, contains: "station.effort: is low, medium, high, xhigh or max",
		},
		"nothing to replay": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:nothing-to-replay","status":409,"detail":"The plan changes only check of the station"}`)
				return true
			},
			want: 0, contains: "UNCHANGED",
		},
		"a changed secret the station uses": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:dependency-changed","status":409,"detail":"Spotlight cannot decide this change. The plan changes LINEAR_KEY, which the station uses"}`)
				return true
			},
			want: undecidedExit, contains: "The plan changes LINEAR_KEY",
		},
		"a station with no runs to replay yet": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:no-runs-to-replay","status":409,"detail":"Station build has no replay set yet. Spotlight keeps one after a run of the station ends."}`)
				return true
			},
			want: undecidedExit, contains: "Station build has no replay set yet",
		},
		"a ceiling that cannot pay for a check": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"type":"urn:spotlight:problem:check-ceiling-too-low","status":409,"detail":"The line's replay_check ceiling of 10.00 USD cannot pay for the 5 paired tasks a check needs, about 14.00 USD."}`)
				return true
			},
			want: undecidedExit, contains: "cannot pay for the 5 paired tasks",
		},
		"planned changes too large to send": {
			post: func(w http.ResponseWriter) bool {
				w.WriteHeader(http.StatusRequestEntityTooLarge)
				return true
			},
			want: undecidedExit, contains: "too large to send to Spotlight",
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := &checkServer{t: t, result: tc.results, post: tc.post}
			server := s.serve()
			defer server.Close()

			got := runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, onlyBuild, "--timeout", "1m")
			if got.code != tc.want || !strings.Contains(got.out, tc.contains) {
				t.Fatalf("code = %d, want %d; output:\n%s%s", got.code, tc.want, got.out, got.errOut)
			}
		})
	}
}

func TestCheckAnswersInJSON(t *testing.T) {
	s := &checkServer{t: t, result: []string{"failed"}}
	server := s.serve()
	defer server.Close()

	got := runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, withoutUnknowns(t, planFixture(t)), "--json")

	var report struct {
		Stations []struct {
			Station string `json:"station"`
			Status  string `json:"status"`
			Check   struct {
				Tasks []struct {
					TaskID    string `json:"taskId"`
					Regressed bool   `json:"regressed"`
					Candidate struct {
						Reason string `json:"reason"`
					} `json:"candidate"`
				} `json:"tasks"`
			} `json:"check"`
		} `json:"stations"`
		Notes    []string `json:"notes"`
		ExitCode int      `json:"exitCode"`
	}
	if err := json.Unmarshal([]byte(got.out), &report); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, got.out)
	}
	if got.code != regressedExit || report.ExitCode != regressedExit || len(report.Stations) != 1 || report.Stations[0].Status != "failed" || report.Stations[0].Check.Tasks[0].TaskID != "task_2" || !report.Stations[0].Check.Tasks[0].Regressed || report.Stations[0].Check.Tasks[0].Candidate.Reason != "Checks failed: npm test" || strings.Contains(got.out, "url") || len(report.Notes) == 0 {
		t.Fatalf("report = %+v", report)
	}
}

func TestCheckExchangesTheJobsOIDCTokenThroughATrust(t *testing.T) {
	s := &checkServer{t: t, result: []string{"passed"}}
	server := s.serve()
	defer server.Close()

	got := runCheck(t, map[string]string{urlVar: server.URL, trustVar: "trust_1", oidcTokenVar: "oidc-token"}, withoutUnknowns(t, planFixture(t)))
	if got.code != 0 {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
	if s.tokens[1] != "Bearer issued" {
		t.Fatalf("tokens = %v", s.tokens)
	}

	untrusted := runCheck(t, map[string]string{urlVar: server.URL, trustVar: "trust_1", oidcTokenVar: "forged"}, withoutUnknowns(t, planFixture(t)))
	if untrusted.code != errorExit || !strings.Contains(untrusted.out, "did not accept the OIDC token: No such trust, or a workload it does not match") || strings.Contains(untrusted.out, "statusCode") {
		t.Fatalf("code = %d\n%s%s", untrusted.code, untrusted.out, untrusted.errOut)
	}
}

func TestCheckNeedsNoSpotlightWhenNothingIsChecked(t *testing.T) {
	got := runCheck(t, map[string]string{}, []byte(`{"format_version":"1.2","resource_changes":[]}`))

	if got.code != 0 || !strings.Contains(got.out, "nothing to check") {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
}

func TestCheckRejectsWithoutCredentials(t *testing.T) {
	got := runCheck(t, map[string]string{urlVar: "http://127.0.0.1:9"}, withoutUnknowns(t, planFixture(t)))

	if got.code != errorExit || !strings.Contains(got.errOut, tokenVar) || !strings.Contains(got.errOut, trustVar) {
		t.Fatalf("code = %d\n%s", got.code, got.errOut)
	}
}

func TestCheckFallsBackToTheLoginForTheAddress(t *testing.T) {
	s := &checkServer{t: t, result: []string{"passed"}}
	server := s.serve()
	defer server.Close()

	t.Setenv(credentials.DirVar, t.TempDir())
	loggedIn(t, server.URL, token)

	got := runCheck(t, map[string]string{urlVar: server.URL, credentials.DirVar: os.Getenv(credentials.DirVar)}, withoutUnknowns(t, planFixture(t)))
	if got.code != 0 {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
	if len(s.tokens) == 0 || s.tokens[0] != "Bearer "+token {
		t.Fatalf("tokens = %v, want the login's token", s.tokens)
	}
}

func TestCheckUsesTheOneLoginWithoutAnAddress(t *testing.T) {
	s := &checkServer{t: t, result: []string{"passed"}}
	server := s.serve()
	defer server.Close()

	t.Setenv(credentials.DirVar, t.TempDir())
	loggedIn(t, server.URL, token)

	got := runCheck(t, map[string]string{credentials.DirVar: os.Getenv(credentials.DirVar)}, withoutUnknowns(t, planFixture(t)))
	if got.code != 0 {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
	if len(s.tokens) == 0 || s.tokens[0] != "Bearer "+token {
		t.Fatalf("tokens = %v, want the login's token", s.tokens)
	}
}

func TestCheckWithATokenNeedsTheAddress(t *testing.T) {
	t.Setenv(credentials.DirVar, t.TempDir())
	loggedIn(t, "https://staging.example.com", token)

	got := runCheck(t, map[string]string{credentials.DirVar: os.Getenv(credentials.DirVar), tokenVar: token}, withoutUnknowns(t, planFixture(t)))
	if got.code == 0 || !strings.Contains(got.errOut, "set "+urlVar) {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
}

func withoutUnknowns(t *testing.T, plan []byte) []byte {
	t.Helper()

	var shown map[string]any
	_ = json.Unmarshal(plan, &shown)

	remaining := []any{}
	for _, each := range shown["resource_changes"].([]any) {
		change := each.(map[string]any)
		if change["address"] != "spotlight_line.delivery" {
			remaining = append(remaining, change)
			continue
		}

		inner := change["change"].(map[string]any)
		after := inner["after"].(map[string]any)
		unknowns := inner["after_unknown"].(map[string]any)
		stations, unknownStations := []any{}, []any{}
		for at, station := range after["station"].([]any) {
			values := station.(map[string]any)
			if values["key"] == "polish" {
				continue
			}
			if values["key"] == "review" {
				values["prompt"] = "Review."
				values["passes_to"] = []any{"completed"}
			}
			unknown := unknowns["station"].([]any)[at].(map[string]any)
			delete(unknown, "prompt")
			stations = append(stations, values)
			unknownStations = append(unknownStations, unknown)
		}
		after["station"] = stations
		unknowns["station"] = unknownStations
		remaining = append(remaining, change)
	}
	shown["resource_changes"] = remaining

	written, _ := json.Marshal(shown)
	return written
}

func mutated(t *testing.T, plan []byte, change func(changes []any) []any) []byte {
	t.Helper()

	var shown map[string]any
	_ = json.Unmarshal(plan, &shown)
	shown["resource_changes"] = change(shown["resource_changes"].([]any))

	written, _ := json.Marshal(shown)
	return written
}

func lineChange(changes []any, address string) map[string]any {
	for _, each := range changes {
		if change := each.(map[string]any); change["address"] == address {
			return change["change"].(map[string]any)
		}
	}

	return nil
}

func stationIn(side map[string]any, key string) map[string]any {
	for _, each := range side["station"].([]any) {
		if station := each.(map[string]any); station["key"] == key {
			return station
		}
	}

	return nil
}

func TestReadPlanChecksEveryWorkStationWhenTheLinesRepositoriesChange(t *testing.T) {
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		after := lineChange(changes, "spotlight_line.delivery")["after"].(map[string]any)
		after["repository"] = []any{map[string]any{"name": "acme/api", "image": "ghcr.io/acme/api:next", "setup": nil}}
		return changes
	})

	stations := parsedFixture(t, plan).Stations
	keys := []string{}
	for _, each := range stations {
		keys = append(keys, each.Key)
		want := map[string]any{"repositories": []any{map[string]any{"name": "acme/api", "image": "ghcr.io/acme/api:next"}}}
		if !sameValue(each.Line, want) || each.Undecided {
			t.Fatalf("%s line = %v", each.Key, each.Line)
		}
	}
	if strings.Join(keys, ",") != "build,review" {
		t.Fatalf("checked %v, want every live work station", keys)
	}
}

func TestReadPlanSendsTheSkillsAndProfilesOfTheStationsTeamThePlanChanges(t *testing.T) {
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		delivery := lineChange(changes, "spotlight_line.delivery")
		for _, side := range []string{"before", "after"} {
			stationIn(delivery[side].(map[string]any), "review")["skills"] = []any{"tdd"}
		}
		return append(changes,
			map[string]any{
				"address": "spotlight_skill.core_tdd", "mode": "managed", "type": "spotlight_skill",
				"provider_name": "registry.terraform.io/usespotlightai/spotlight",
				"change": map[string]any{
					"actions": []any{"update"},
					"before":  map[string]any{"team_id": coreTeam, "key": "tdd"},
					"after":   map[string]any{"team_id": coreTeam, "key": "tdd"},
				},
			},
			map[string]any{
				"address": "spotlight_harness_profile.other_careful", "mode": "managed", "type": "spotlight_harness_profile",
				"provider_name": "registry.terraform.io/usespotlightai/spotlight",
				"change": map[string]any{
					"actions": []any{"update"},
					"before":  map[string]any{"team_id": "another-team", "key": "careful"},
					"after":   map[string]any{"team_id": "another-team", "key": "careful"},
				},
			},
		)
	})

	stations := parsedFixture(t, plan).Stations
	want := plannedChanges{Skills: []string{"tdd"}}
	if len(stations) != 2 || undecidedKeys(stations) != "" || !reflect.DeepEqual(stations[0].Changed, want) || !reflect.DeepEqual(stations[1].Changed, want) {
		t.Fatalf("stations = %+v", stations)
	}

	s := &checkServer{t: t, result: []string{"passed", "passed"}}
	server := s.serve()
	defer server.Close()
	runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, plan)
	if len(s.posted) != 2 || !reflect.DeepEqual(s.posted[1]["changed"], map[string]any{"skills": []any{"tdd"}}) {
		t.Fatalf("posted = %+v", s.posted)
	}
}

func TestReadPlanNotesRemovedLinesIgnoresOtherProvidersAndStationsWhereNothingRuns(t *testing.T) {
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		delivery := lineChange(changes, "spotlight_line.delivery")
		stationIn(delivery["after"].(map[string]any), "backlog")["name"] = "Inbox"
		return append(changes,
			map[string]any{
				"address": "spotlight_line.gone", "mode": "managed", "type": "spotlight_line",
				"provider_name": "registry.terraform.io/usespotlightai/spotlight",
				"change":        map[string]any{"actions": []any{"delete"}, "before": map[string]any{"id": "line_gone"}, "after": nil},
			},
			map[string]any{
				"address": "spotlight_line.lookalike", "mode": "managed", "type": "spotlight_line",
				"provider_name": "registry.terraform.io/not-usespotlightai/spotlight",
				"change":        map[string]any{"actions": []any{"create"}, "before": nil, "after": map[string]any{}},
			},
		)
	})

	read := parsedFixture(t, plan)
	notes := strings.Join(read.Notes, "\n")
	if !strings.Contains(notes, "spotlight_line.gone is removed") || strings.Contains(notes, "lookalike") || !strings.Contains(notes, "changes station backlog, where nothing runs") {
		t.Fatalf("notes:\n%s", notes)
	}
	for _, each := range read.Stations {
		if each.Key == "backlog" {
			t.Fatalf("checked a station where nothing runs")
		}
	}
}

func TestReadPlanCountsDecisionsLeftOutAsChangedWhenTheyWereOn(t *testing.T) {
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		delivery := lineChange(changes, "spotlight_line.delivery")
		stationIn(delivery["before"].(map[string]any), "review")["decisions"] = true
		return changes
	})

	stations := parsedFixture(t, plan).Stations
	if len(stations) != 2 || stations[1].Key != "review" || stations[1].Undecided {
		t.Fatalf("stations = %+v", stations)
	}
	if _, sent := stations[1].Block["decisions"]; sent {
		t.Fatalf("sent decisions Terraform leaves for Spotlight to fill in")
	}
}

func TestCheckRetriesTheStartWithTheSameKeyUntilSpotlightAnswers(t *testing.T) {
	failures := 0
	s := &checkServer{t: t, result: []string{"passed"}, post: func(w http.ResponseWriter) bool {
		if failures < 2 {
			failures++
			w.WriteHeader(http.StatusServiceUnavailable)
			return true
		}
		return false
	}}
	server := s.serve()
	defer server.Close()

	got := runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, withoutUnknowns(t, planFixture(t)))
	if got.code != 0 || len(s.keys) != 3 || s.keys[0] != s.keys[2] {
		t.Fatalf("code = %d, keys = %v\n%s", got.code, s.keys, got.out)
	}
}

func TestCheckRenewsAnExchangedTokenBeforeItExpires(t *testing.T) {
	results := make([]string, 300)
	for at := range results {
		results[at] = "running"
	}
	results[len(results)-1] = "passed"
	s := &checkServer{t: t, result: results}
	server := s.serve()
	defer server.Close()

	got := runCheck(t, map[string]string{urlVar: server.URL, trustVar: "trust_1", oidcTokenVar: "oidc-token"}, withoutUnknowns(t, planFixture(t)), "--timeout", "2h")
	if got.code != 0 || s.exchanges < 2 {
		t.Fatalf("code = %d, exchanges = %d\n%s", got.code, s.exchanges, got.out)
	}
}

func TestStepSummaryEscapesMarkdown(t *testing.T) {
	path := filepath.Join(t.TempDir(), "summary.md")
	title := "Drop *all* [links](https://evil.test) | <b>"
	report := &checkReport{Stations: []*stationCheck{{
		Station: "core/delivery/build",
		Status:  checkFailed,
		Check: &checkRead{Tasks: []checkTask{{
			TaskID: "task_1", Title: &title, Regressed: true,
			Live:      taskSide{Result: "succeeded", Reason: "Judge passed it: | <i>"},
			Candidate: taskSide{Result: "failed", Reason: "Checks failed:\nnpm test"},
		}}},
	}}}

	if err := report.summarise(path); err != nil {
		t.Fatal(err)
	}

	written, _ := os.ReadFile(path)
	if strings.Contains(string(written), "*all*") || strings.Contains(string(written), "[links](") || strings.Contains(string(written), "<b>") || strings.Contains(string(written), "<i>") || strings.Contains(string(written), "failed:\n") || !strings.Contains(string(written), `\*all\*`) {
		t.Fatalf("summary:\n%s", written)
	}
}

func catalogResource(address, kind string, before map[string]any) map[string]any {
	return map[string]any{
		"address": address, "mode": "managed", "type": kind,
		"provider_name": "registry.terraform.io/usespotlightai/spotlight",
		"change":        map[string]any{"actions": []any{"update"}, "before": before, "after": before},
	}
}

func undecidedKeys(stations []plannedStation) string {
	keys := []string{}
	for _, each := range stations {
		if each.Undecided {
			keys = append(keys, each.Key)
		}
	}

	return strings.Join(keys, ",")
}

func TestReadPlanSendsTheIntegrationsAndHooksOfTheStationsTeamAndLeavesUndecidedWhatIsNamedOnlyAfterApply(t *testing.T) {
	for name, tc := range map[string]struct {
		resource  map[string]any
		changed   plannedChanges
		undecided string
		contains  string
	}{
		"an integration": {
			resource: catalogResource("spotlight_integration.core_linear", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "linear"}),
			changed:  plannedChanges{Integrations: []plannedIntegration{{Key: "linear"}}},
		},
		"an integration of another team": {
			resource: catalogResource("spotlight_integration.other_linear", "spotlight_integration", map[string]any{"team_id": "another-team", "integration": "linear"}),
		},
		"a hook": {
			resource: catalogResource("spotlight_hook.core_notify", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "notify", "match": map[string]any{"stations": []any{"build"}}}),
			changed:  plannedChanges{Hooks: []plannedHook{{Key: "notify", Lines: []string{}, Stations: []string{"build"}, Definition: map[string]any{"key": "notify", "steps": []any{}, "match": map[string]any{"stations": []any{"build"}}}}}},
		},
		"a hook with its planned definition": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_extract", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "extract"})
				hook["change"].(map[string]any)["after"] = map[string]any{
					"team_id": coreTeam, "key": "extract", "on": "run.starting", "when": nil, "vars": map[string]any{"limit": "3"},
					"match":           map[string]any{"tools": nil, "lines": []any{}, "stations": []any{"build"}},
					"steps":           []any{map[string]any{"name": "extract", "call": "clairic.extract", "with": map[string]any{"text": "${{ task.title }}"}, "request": nil}},
					"brief":           "Failing test: ${{ step.extract.output.test }}",
					"signing":         nil,
					"failure":         "continue",
					"timeout_seconds": 10,
				}
				return hook
			}(),
			changed: plannedChanges{Hooks: []plannedHook{{Key: "extract", Lines: []string{}, Stations: []string{"build"}, Definition: map[string]any{
				"key": "extract", "on": "run.starting", "vars": map[string]any{"limit": "3"},
				"match":          map[string]any{"stations": []any{"build"}},
				"steps":          []any{map[string]any{"name": "extract", "call": "clairic.extract", "with": map[string]any{"text": "${{ task.title }}"}}},
				"brief":          "Failing test: ${{ step.extract.output.test }}",
				"failure":        "continue",
				"timeoutSeconds": json.Number("10"),
			}}}},
		},
		"a hook that signs with a secret": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_audit", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "audit"})
				hook["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "key": "audit", "signing": map[string]any{"secret_wo": nil, "secret_wo_version": 2, "oidc": nil}}
				return hook
			}(),
			changed: plannedChanges{Hooks: []plannedHook{{Key: "audit", Lines: []string{}, Stations: []string{}, Definition: map[string]any{"key": "audit", "steps": []any{}, "match": map[string]any{}, "signing": map[string]any{"secretVersion": json.Number("2")}}}}},
		},
		"a hook the plan removes": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_gone", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "gone"})
				hook["change"].(map[string]any)["actions"] = []any{"delete"}
				hook["change"].(map[string]any)["after"] = nil
				return hook
			}(),
			changed: plannedChanges{Hooks: []plannedHook{{Key: "gone", Lines: []string{}, Stations: []string{}, Removed: true}}},
		},
		"a hook whose steps are known only after apply": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_steps", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "steps"})
				hook["change"].(map[string]any)["after_unknown"] = map[string]any{"steps": true}
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_steps, which the CLI does not send to Spotlight since its planned definition is known only after apply",
		},
		"a hook whose planned vars are sensitive": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_vars", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "vars", "vars": map[string]any{"token": "value"}})
				hook["change"].(map[string]any)["after_sensitive"] = map[string]any{"vars": map[string]any{"token": true}}
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_vars, which the CLI does not send to Spotlight since its planned definition holds sensitive values",
		},
		"a hook whose planned definition is too large to send": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_large", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "large", "brief": strings.Repeat("x", maxDefinitionBytes)})
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_large, which the CLI does not send to Spotlight since its planned definition is larger than 16 KiB",
		},
		"a hook that sets attributes the CLI does not read": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_newer", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "newer"})
				hook["change"].(map[string]any)["after"] = map[string]any{
					"team_id": coreTeam, "key": "newer", "on": "run.starting", "retries": 3, "later": nil,
					"match":   map[string]any{"stations": []any{"build"}, "labels": []any{"urgent"}},
					"signing": map[string]any{"oidc": map[string]any{"audience": "spotlight", "issuer": "other"}},
				}
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_newer, which the CLI does not send to Spotlight since its planned definition sets retries, match.labels, signing.oidc.issuer, which this CLI does not read; update the CLI",
		},
		"a hook whose steps set attributes the CLI does not read": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_later", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "later"})
				hook["change"].(map[string]any)["after"] = map[string]any{
					"team_id": coreTeam, "key": "later", "on": "run.starting",
					"steps": []any{
						map[string]any{"name": "extract", "call": "clairic.extract", "retries": 2},
						map[string]any{"name": "post", "request": map[string]any{"url": "https://dba.acme.dev", "method": "PUT", "body": nil}},
					},
				}
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_later, which the CLI does not send to Spotlight since its planned definition sets steps[0].retries, steps[1].request.method, which this CLI does not read; update the CLI",
		},
		"an integration with its planned definition": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_posthog", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "posthog"})
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "posthog", "definition": map[string]any{"marks": "planned"}}
				return integration
			}(),
			changed: plannedChanges{Integrations: []plannedIntegration{{Key: "posthog", Definition: map[string]any{"marks": "planned"}}}},
		},
		"an integration whose definition is known only after apply": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_later", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "later"})
				integration["change"].(map[string]any)["after_unknown"] = map[string]any{"definition": true}
				return integration
			}(),
			undecided: "build,review", contains: "integration spotlight_integration.core_later",
		},
		"an integration the plan renames": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_linear", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "linear"})
				integration["change"].(map[string]any)["actions"] = []any{"delete", "create"}
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "tracker", "definition": map[string]any{"integration": "tracker"}}
				return integration
			}(),
			changed: plannedChanges{Integrations: []plannedIntegration{{Key: "linear"}, {Key: "tracker", Definition: map[string]any{"integration": "tracker"}}}},
		},
		"an integration whose planned definition holds sensitive values": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_secret", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "secret"})
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "secret", "definition": map[string]any{"token": "value"}}
				integration["change"].(map[string]any)["after_sensitive"] = map[string]any{"definition": map[string]any{"token": true}}
				return integration
			}(),
			undecided: "build,review", contains: "integration spotlight_integration.core_secret, which the CLI does not send to Spotlight since its planned definition holds sensitive values",
		},
		"an integration whose planned definition is sensitive as a whole": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_whole", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "whole"})
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "whole", "definition": map[string]any{"token": "value"}}
				integration["change"].(map[string]any)["after_sensitive"] = map[string]any{"definition": true}
				return integration
			}(),
			undecided: "build,review", contains: "spotlight_integration.core_whole, which the CLI does not send to Spotlight since its planned definition holds sensitive values",
		},
		"an integration whose planned definition is just under the limit with escaped characters": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_cel", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "cel"})
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "cel", "definition": map[string]any{"when": strings.Repeat("&", maxDefinitionBytes-20)}}
				return integration
			}(),
			changed: plannedChanges{Integrations: []plannedIntegration{{Key: "cel", Definition: map[string]any{"when": strings.Repeat("&", maxDefinitionBytes-20)}}}},
		},
		"an integration whose planned definition is too large to send": {
			resource: func() map[string]any {
				integration := catalogResource("spotlight_integration.core_large", "spotlight_integration", map[string]any{"team_id": coreTeam, "integration": "large"})
				integration["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "integration": "large", "definition": map[string]any{"text": strings.Repeat("x", maxDefinitionBytes)}}
				return integration
			}(),
			undecided: "build,review", contains: "integration spotlight_integration.core_large, which the CLI does not send to Spotlight since its planned definition is larger than 16 KiB",
		},
		"a hook whose match is known only after apply": {
			resource: func() map[string]any {
				hook := catalogResource("spotlight_hook.core_later", "spotlight_hook", map[string]any{"team_id": coreTeam, "key": "later"})
				hook["change"].(map[string]any)["after_unknown"] = map[string]any{"match": true}
				return hook
			}(),
			undecided: "build,review", contains: "hook spotlight_hook.core_later",
		},
		"a skill the plan renames": {
			resource: func() map[string]any {
				skill := catalogResource("spotlight_skill.core_tdd", "spotlight_skill", map[string]any{"team_id": coreTeam, "key": "tdd"})
				skill["change"].(map[string]any)["actions"] = []any{"delete", "create"}
				skill["change"].(map[string]any)["after"] = map[string]any{"team_id": coreTeam, "key": "test-first"}
				return skill
			}(),
			changed: plannedChanges{Skills: []string{"tdd", "test-first"}},
		},
		"a skill whose key is known only after apply": {
			resource:  catalogResource("spotlight_skill.core_new", "spotlight_skill", map[string]any{"team_id": coreTeam}),
			undecided: "build,review", contains: "skill spotlight_skill.core_new",
		},
		"a secret whose name is known only after apply": {
			resource:  catalogResource("spotlight_secret.linear_key", "spotlight_secret", map[string]any{"workspace_id": "ws"}),
			undecided: "build,review", contains: "secret spotlight_secret.linear_key",
		},
	} {
		t.Run(name, func(t *testing.T) {
			plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
				return append(changes, tc.resource)
			})

			stations := parsedFixture(t, plan).Stations
			if got := undecidedKeys(stations); got != tc.undecided {
				t.Fatalf("undecided = %q, want %q: %+v", got, tc.undecided, stations)
			}
			for _, each := range stations {
				if each.Undecided && !strings.Contains(each.Because, tc.contains) {
					t.Fatalf("%s: %s", each.Key, each.Because)
				}
				if !each.Undecided && !reflect.DeepEqual(each.Changed, tc.changed) {
					t.Fatalf("%s: changed = %+v, want %+v", each.Key, each.Changed, tc.changed)
				}
			}
		})
	}
}

func TestReadPlanAsksSpotlightWhetherAChangedSecretReachesEachWorkStation(t *testing.T) {
	secret := func(address, name string, actions ...any) map[string]any {
		changed := catalogResource(address, "spotlight_secret", map[string]any{"workspace_id": "ws", "name": name})
		changed["change"].(map[string]any)["actions"] = actions
		return changed
	}
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		return append(changes,
			secret("spotlight_secret.b", "B_KEY", "update"),
			secret("spotlight_secret.a", "A_KEY", "delete"),
			secret("spotlight_secret.a_again", "A_KEY", "create"),
			secret("spotlight_secret.same", "SAME_KEY", "no-op"),
		)
	})

	stations := parsedFixture(t, plan).Stations
	if len(stations) != 2 {
		t.Fatalf("stations = %+v", stations)
	}
	for _, each := range stations {
		if each.Undecided || !slices.Equal(each.Changed.Secrets, []string{"A_KEY", "B_KEY"}) {
			t.Fatalf("%s: %+v", each.Key, each)
		}
	}

	s := &checkServer{t: t, result: []string{"passed", "passed"}}
	server := s.serve()
	defer server.Close()
	runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, plan)
	for _, body := range s.posted {
		if !reflect.DeepEqual(body["changed"], map[string]any{"secrets": []any{"A_KEY", "B_KEY"}}) {
			t.Fatalf("posted = %+v", body)
		}
	}
	if len(s.posted) != 2 {
		t.Fatalf("posted %d checks", len(s.posted))
	}
}

func TestReadPlanLeavesUndecidedTheWorkStationsOfAReplacedLine(t *testing.T) {
	plan := mutated(t, planFixture(t), func(changes []any) []any {
		renamed := lineChange(changes, "spotlight_line.renamed")
		after := renamed["after"].(map[string]any)
		after["station"] = append(after["station"].([]any), map[string]any{"key": "build", "name": "Build", "kind": "work"})
		return changes
	})

	var replaced []plannedStation
	for _, each := range parsedFixture(t, plan).Stations {
		if each.Resource == "spotlight_line.renamed" {
			replaced = append(replaced, each)
		}
	}
	if len(replaced) != 1 || replaced[0].Key != "build" || !replaced[0].Undecided || !strings.Contains(replaced[0].Because, "replaces its line") {
		t.Fatalf("replaced = %+v", replaced)
	}

	got := runCheck(t, map[string]string{}, mutated(t, plan, func(changes []any) []any {
		remaining := []any{}
		for _, each := range changes {
			if each.(map[string]any)["address"] != "spotlight_line.delivery" {
				remaining = append(remaining, each)
			}
		}
		return remaining
	}))
	if got.code != undecidedExit {
		t.Fatalf("code = %d\n%s%s", got.code, got.out, got.errOut)
	}
}

func TestUndecidedSaysWhyThereIsNoBaseline(t *testing.T) {
	if !strings.Contains(describeUndecided("no-baseline"), "none can come") {
		t.Fatal(describeUndecided("no-baseline"))
	}
}

func TestTheCheckKnowsEveryResultSpotlightSends(t *testing.T) {
	raw, err := os.ReadFile("../protocol/testdata/replay-check-results.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Results []string `json:"results"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(shared.Results, checkResults) {
		t.Errorf("protocol/testdata/replay-check-results.json lists %v, the CLI %v", shared.Results, checkResults)
	}
}

func TestEveryStatusHasAnExitCode(t *testing.T) {
	for status, want := range map[string]int{
		checkPassed: 0, checkUnchanged: 0, checkFailed: regressedExit, checkUndecided: undecidedExit,
		checkRunning: undecidedExit, checkErrored: errorExit, "": errorExit, "waived": errorExit,
	} {
		report := checkReport{Stations: []*stationCheck{{Status: status}}}
		if got := report.exitCode(); got != want {
			t.Errorf("%q exits %d, want %d", status, got, want)
		}
	}
}

func memorySet(address string, before, after map[string]any, actions ...any) map[string]any {
	if len(actions) == 0 {
		actions = []any{"update"}
	}
	return map[string]any{
		"address": address, "mode": "managed", "type": "spotlight_memories",
		"provider_name": "registry.terraform.io/usespotlightai/spotlight",
		"change":        map[string]any{"actions": actions, "before": before, "after": after},
	}
}

func memorySetAt(line, station any, files map[string]any) map[string]any {
	return map[string]any{"team_id": coreTeam, "line": line, "station": station, "source": nil, "files": files}
}

func TestReadPlanSendsThePlannedMemoriesToTheStationsTheyApplyTo(t *testing.T) {
	retries := map[string]any{"upload-retries": "Uploads retry in the request.\n"}
	planned := map[string]string{"upload-retries": "Uploads retry in the request.\n"}

	for name, tc := range map[string]struct {
		resource  map[string]any
		extra     map[string]any
		changed   map[string][]plannedMemories
		undecided string
		contains  string
		note      string
	}{
		"a team's memories": {
			resource: memorySet("spotlight_memories.core", memorySetAt(nil, nil, map[string]any{}), memorySetAt(nil, nil, retries)),
			changed: map[string][]plannedMemories{
				"build":  {{Files: planned}},
				"review": {{Files: planned}},
			},
		},
		"a line's memories": {
			resource: memorySet("spotlight_memories.delivery", memorySetAt("delivery", nil, map[string]any{}), memorySetAt("delivery", nil, retries)),
			changed: map[string][]plannedMemories{
				"build":  {{Line: "delivery", Files: planned}},
				"review": {{Line: "delivery", Files: planned}},
			},
		},
		"a station's memories": {
			resource: memorySet("spotlight_memories.build", memorySetAt("delivery", "build", map[string]any{}), memorySetAt("delivery", "build", retries)),
			changed:  map[string][]plannedMemories{"build": {{Line: "delivery", Station: "build", Files: planned}}},
		},
		"new memories for a station": {
			resource: memorySet("spotlight_memories.build", nil, memorySetAt("delivery", "build", retries), "create"),
			changed:  map[string][]plannedMemories{"build": {{Line: "delivery", Station: "build", Files: planned}}},
		},
		"memories the plan removes": {
			resource: memorySet("spotlight_memories.review", memorySetAt("delivery", "review", retries), nil, "delete"),
			changed:  map[string][]plannedMemories{"review": {{Line: "delivery", Station: "review", Removed: true}}},
		},
		"memories the plan moves to another station": {
			resource: memorySet("spotlight_memories.moved", memorySetAt("delivery", "build", retries), memorySetAt("delivery", "review", retries), "delete", "create"),
			changed: map[string][]plannedMemories{
				"build":  {{Line: "delivery", Station: "build", Removed: true}},
				"review": {{Line: "delivery", Station: "review", Files: planned}},
			},
		},
		"memories the plan moves while another set takes their place": {
			resource: memorySet("spotlight_memories.moved", memorySetAt("delivery", "build", retries), memorySetAt("delivery", "review", retries), "delete", "create"),
			extra:    memorySet("spotlight_memories.replacing", nil, memorySetAt("delivery", "build", retries), "create"),
			changed: map[string][]plannedMemories{
				"build":  {{Line: "delivery", Station: "build", Files: planned}},
				"review": {{Line: "delivery", Station: "review", Files: planned}},
			},
		},
		"another line's memories": {
			resource: memorySet("spotlight_memories.billing", memorySetAt("billing", nil, map[string]any{}), memorySetAt("billing", nil, retries)),
			note:     "spotlight_memories.billing changes memories, but the plan holds no live line they apply to",
		},
		"another team's memories": {
			resource: func() map[string]any {
				other := map[string]any{"team_id": "another-team", "line": nil, "station": nil, "files": retries}
				return memorySet("spotlight_memories.other", other, other)
			}(),
			note: "spotlight_memories.other changes memories, but the plan holds no live line they apply to",
		},
		"a line's memories whose files are known only after apply": {
			resource: func() map[string]any {
				set := memorySet("spotlight_memories.delivery", memorySetAt("delivery", nil, retries), memorySetAt("delivery", nil, nil))
				set["change"].(map[string]any)["after_unknown"] = map[string]any{"files": true}
				return set
			}(),
			undecided: "build,review", contains: "memory set spotlight_memories.delivery, which the CLI does not send to Spotlight since its planned files are known only after apply",
		},
		"a station's memories whose files are sensitive": {
			resource: func() map[string]any {
				set := memorySet("spotlight_memories.build", memorySetAt("delivery", "build", retries), memorySetAt("delivery", "build", retries))
				set["change"].(map[string]any)["after_sensitive"] = map[string]any{"files": map[string]any{"upload-retries": true}}
				return set
			}(),
			undecided: "build", contains: "since its planned files hold sensitive values",
		},
		"a station's memories too large to send": {
			resource: memorySet("spotlight_memories.build", memorySetAt("delivery", "build", retries),
				memorySetAt("delivery", "build", map[string]any{"long": strings.Repeat("x", maxMemoryBytes)})),
			undecided: "build", contains: "since its planned files are larger than 256 KiB",
		},
		"memories whose station is known only after apply": {
			resource: func() map[string]any {
				set := memorySet("spotlight_memories.later", nil, memorySetAt("delivery", nil, retries), "create")
				set["change"].(map[string]any)["after_unknown"] = map[string]any{"station": true}
				return set
			}(),
			undecided: "build,review", contains: "memory set spotlight_memories.later, which Terraform names only after apply",
		},
	} {
		t.Run(name, func(t *testing.T) {
			plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
				changes = append(changes, tc.resource)
				if tc.extra != nil {
					changes = append(changes, tc.extra)
				}
				return changes
			})

			read := parsedFixture(t, plan)
			if got := undecidedKeys(read.Stations); got != tc.undecided {
				t.Fatalf("undecided = %q, want %q: %+v", got, tc.undecided, read.Stations)
			}
			got := map[string][]plannedMemories{}
			for _, each := range read.Stations {
				if each.Undecided {
					if !strings.Contains(each.Because, tc.contains) {
						t.Fatalf("%s: %s", each.Key, each.Because)
					}
					continue
				}
				if len(each.Changed.Memories) > 0 {
					got[each.Key] = each.Changed.Memories
				}
			}
			if tc.changed == nil {
				tc.changed = map[string][]plannedMemories{}
			}
			if !reflect.DeepEqual(got, tc.changed) {
				t.Fatalf("memories = %+v, want %+v", got, tc.changed)
			}
			if notes := strings.Join(read.Notes, "\n"); !strings.Contains(notes, tc.note) {
				t.Fatalf("notes:\n%s", notes)
			}
		})
	}
}

func TestCheckSendsThePlannedMemoriesOfTheStation(t *testing.T) {
	plan := mutated(t, withoutUnknowns(t, planFixture(t)), func(changes []any) []any {
		return append(changes,
			memorySet("spotlight_memories.build", nil, memorySetAt("delivery", "build", map[string]any{"upload-retries": "---\nrepository: acme/api\n---\nUploads retry.\n"}), "create"),
			memorySet("spotlight_memories.core", memorySetAt(nil, nil, map[string]any{"old": "Gone.\n"}), nil, "delete"),
		)
	})

	s := &checkServer{t: t, result: []string{"passed", "passed"}}
	server := s.serve()
	defer server.Close()
	runCheck(t, map[string]string{urlVar: server.URL, tokenVar: token}, plan)

	if len(s.posted) != 2 {
		t.Fatalf("posted = %+v", s.posted)
	}
	byStation := map[string]any{}
	for _, body := range s.posted {
		byStation[body["stationKey"].(string)] = body["changed"]
	}
	want := map[string]any{
		"build": map[string]any{"memories": []any{
			map[string]any{"files": nil, "removed": true},
			map[string]any{"line": "delivery", "station": "build", "files": map[string]any{"upload-retries": "---\nrepository: acme/api\n---\nUploads retry.\n"}},
		}},
		"review": map[string]any{"memories": []any{
			map[string]any{"files": nil, "removed": true},
		}},
	}
	if !reflect.DeepEqual(byStation, want) {
		t.Fatalf("posted changed = %+v", byStation)
	}
}
