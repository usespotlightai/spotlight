package replay

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"text/tabwriter"
	"time"

	"usespotlight.ai/data-plane/flagset"
)

const (
	checkPassed    = "passed"
	checkFailed    = "failed"
	checkUndecided = "undecided"
	checkRunning   = "running"
	checkUnchanged = "unchanged"
	checkErrored   = "errored"

	taskPending = "pending"

	errorExit     = 1
	undecidedExit = 3

	nothingToReplay   = "urn:spotlight:problem:nothing-to-replay"
	dependencyChanged = "urn:spotlight:problem:dependency-changed"
	noRunsToReplay    = "urn:spotlight:problem:no-runs-to-replay"
	ceilingTooLow     = "urn:spotlight:problem:check-ceiling-too-low"
	notNewestPush     = "urn:spotlight:problem:not-newest-push"

	// Tells Spotlight that this CLI knows notNewestPush. Without it, Spotlight answers with noRunsToReplay instead.
	knownProblemsHeader = "Spotlight-Known-Problems"
	knownProblems       = "not-newest-push"

	// Right after a force push, GitHub may still name the commit from before as the newest push.
	secondLookAfter = 30 * time.Second
)

type checkSide struct {
	State          *string       `json:"state"`
	Entries        int           `json:"entries"`
	Scored         int           `json:"scored"`
	Succeeded      *int          `json:"succeeded"`
	SuccessRate    *float64      `json:"successRate"`
	Interval       *interval     `json:"interval"`
	TasksScored    int           `json:"tasksScored"`
	Spent          *money        `json:"spent"`
	StoppedBecause *string       `json:"stoppedBecause"`
	Usage          *runUsage     `json:"usage"`
	SkippedHooks   []skippedHook `json:"skippedHooks"`
}

type runUsage struct {
	Runs        int      `json:"runs"`
	TotalCost   *money   `json:"totalCost"`
	MeteredCost *money   `json:"meteredCost"`
	Tokens      *float64 `json:"tokens"`
	Ms          *float64 `json:"ms"`
}

type skippedHook struct {
	Hook    string `json:"hook"`
	Because string `json:"because"`
}

type taskSide struct {
	Result      string   `json:"result"`
	SuccessRate *float64 `json:"successRate"`
	Reason      string   `json:"reason"`
}

type checkTask struct {
	TaskID        string   `json:"taskId"`
	OriginalRunID string   `json:"originalRunId"`
	Title         *string  `json:"title"`
	Regressed     bool     `json:"regressed"`
	Live          taskSide `json:"live"`
	Candidate     taskSide `json:"candidate"`
}

type checkRead struct {
	ID                  string   `json:"id"`
	ReplayID            *string  `json:"replayId"`
	ReusedReplayIDs     []string `json:"reusedReplayIds"`
	ScoringPinnedToLive []string `json:"scoringPinnedToLive"`
	Result              string   `json:"result"`
	UndecidedBecause    *string  `json:"undecidedBecause"`
	TaskCount           int      `json:"taskCount"`
	Compared            int      `json:"compared"`
	Threshold           struct {
		MaxRegressions int     `json:"maxRegressions"`
		MinGain        float64 `json:"minGain"`
		Ceiling        money   `json:"ceiling"`
	} `json:"threshold"`
	Repeats int           `json:"repeats"`
	Gain    *gainEstimate `json:"gain"`
	// The pattern the checked pull request fixes, and how the plan did on its tasks.
	Pattern   *checkPattern `json:"pattern"`
	Candidate checkSide     `json:"candidate"`
	Baseline  checkSide     `json:"baseline"`
	Tasks     []checkTask   `json:"tasks"`
}

type checkPattern struct {
	Shows  string `json:"shows"`
	Reason string `json:"reason"`
}

func (r *checkRead) regressions() int {
	count := 0
	for _, each := range r.Tasks {
		if each.Regressed {
			count++
		}
	}

	return count
}

type stationCheck struct {
	Station  string     `json:"station"`
	Resource string     `json:"resource"`
	Status   string     `json:"status"`
	Message  string     `json:"message,omitempty"`
	Check    *checkRead `json:"check,omitempty"`

	teamID   string
	pending  bool
	misses   int
	progress string
	// Spotlight said that a newer push is there, and started no check.
	overtaken bool
}

type checkReport struct {
	Stations []*stationCheck `json:"stations"`
	Notes    []string        `json:"notes"`
	ExitCode int             `json:"exitCode"`
}

type checking struct {
	api      *api
	sleep    func(time.Duration)
	now      func() time.Time
	progress io.Writer
}

type checkOptions struct {
	json        bool
	timeout     time.Duration
	every       time.Duration
	commit      string
	pullRequest int
	repeats     int
	plan        string
}

func checkOptionsOf(args []string) (checkOptions, error) {
	set := flag.NewFlagSet("check", flag.ContinueOnError)
	set.SetOutput(io.Discard)

	asJSON := set.Bool("json", false, "answer in JSON")
	timeout := set.Duration("timeout", 60*time.Minute, "how long to wait for the checks")
	every := set.Duration("every", 15*time.Second, "how often to read the status")
	commit := set.String("commit", "", "the commit that plans the change")
	pullRequest := set.Int("pull-request", 0, "the pull request that plans the change")
	repeats := set.Int("repeats", 1, "how many times to replay each run")

	positional, err := flagset.Interspersed(set, args)
	if err != nil {
		return checkOptions{}, fmt.Errorf("%w\n%s", err, checkHelp.Synopsis())
	}
	if len(positional) != 1 {
		return checkOptions{}, fmt.Errorf("name the plan, the output of `%s`, or - to read it from stdin\n%s", showCommand, checkHelp.Synopsis())
	}
	if *timeout <= 0 {
		return checkOptions{}, fmt.Errorf("--timeout is how long to wait, above 0, not %s", *timeout)
	}
	if *every < time.Second {
		return checkOptions{}, fmt.Errorf("--every is at least 1s, not %s", *every)
	}
	if *pullRequest < 0 {
		return checkOptions{}, fmt.Errorf("--pull-request is the number of a pull request, not %d", *pullRequest)
	}
	if *repeats < 1 || *repeats > maxRepeats {
		return checkOptions{}, fmt.Errorf("--repeats is how many times to replay each run, from 1 to %d, not %d", maxRepeats, *repeats)
	}

	return checkOptions{
		json:        *asJSON,
		timeout:     *timeout,
		every:       *every,
		commit:      *commit,
		pullRequest: *pullRequest,
		repeats:     *repeats,
		plan:        positional[0],
	}, nil
}

func check(args []string, in io.Reader, out, errOut io.Writer, env func(string) string, version string, sleep func(time.Duration), now func() time.Time) int {
	options, err := checkOptionsOf(args)
	if err != nil {
		fmt.Fprintln(errOut, "spotlight replay check:", err)
		return errorExit
	}

	plan, err := planFrom(options.plan, in)
	if err != nil {
		fmt.Fprintln(errOut, "spotlight replay check:", err)
		return errorExit
	}

	report := &checkReport{Notes: plan.Notes, Stations: []*stationCheck{}}

	var client *api
	if plan.wanted() > 0 {
		client, err = checkAPI(env, version, now)
		if err != nil {
			fmt.Fprintln(errOut, "spotlight replay check:", err)
			return errorExit
		}
	}

	c := &checking{api: client, sleep: sleep, now: now, progress: errOut}
	c.run(plan, options, report)

	report.ExitCode = report.exitCode()

	if options.json {
		encoder := json.NewEncoder(out)
		encoder.SetIndent("", "  ")
		if err := encoder.Encode(report); err != nil {
			fmt.Fprintln(errOut, "spotlight replay check:", err)
			return errorExit
		}
	} else {
		report.print(out)
	}

	if path := env("GITHUB_STEP_SUMMARY"); path != "" {
		if err := report.summarise(path); err != nil {
			fmt.Fprintln(errOut, "spotlight replay check: could not write the step summary:", err)
		}
	}

	return report.ExitCode
}

func planFrom(path string, in io.Reader) (planned, error) {
	if path == "-" {
		return readPlan(in)
	}

	file, err := os.Open(path)
	if err != nil {
		return planned{}, fmt.Errorf("open the plan: %w", err)
	}
	defer file.Close()

	return readPlan(file)
}

func (p planned) wanted() int {
	wanted := 0
	for _, each := range p.Stations {
		if !each.Undecided {
			wanted++
		}
	}

	return wanted
}

func (c *checking) run(plan planned, options checkOptions, report *checkReport) {
	var overtaken []func()
	for _, each := range plan.Stations {
		checked := &stationCheck{Station: each.Path, Resource: each.Resource, teamID: each.TeamID}
		report.Stations = append(report.Stations, checked)

		if each.Undecided {
			checked.Status = checkUndecided
			checked.Message = each.Because
			continue
		}

		c.start(checked, each, options)
		if checked.overtaken {
			overtaken = append(overtaken, func() { c.start(checked, each, options) })
		}
	}

	if len(overtaken) > 0 {
		c.sleep(min(secondLookAfter, options.timeout))
	}
	for _, askAgain := range overtaken {
		askAgain()
	}

	deadline := c.now().Add(options.timeout)
	for {
		waiting := false
		for _, checked := range report.Stations {
			if checked.pending {
				c.follow(checked)
				waiting = waiting || checked.pending
			}
		}

		left := deadline.Sub(c.now())
		if !waiting || left <= 0 {
			break
		}

		wait := options.every
		for _, checked := range report.Stations {
			if checked.pending && checked.misses > 0 {
				wait = max(wait, retryDelay(options.every, checked.misses))
			}
		}
		c.sleep(min(wait, left))
	}

	for _, checked := range report.Stations {
		if checked.pending {
			checked.pending = false
			checked.Status = checkRunning
			checked.Message = fmt.Sprintf("still running after %s. The check keeps running in Spotlight.", options.timeout)
		}
	}
}

func (c *checking) start(checked *stationCheck, each plannedStation, options checkOptions) {
	reference := map[string]any{}
	if options.commit != "" {
		reference["commit"] = options.commit
	}
	if options.pullRequest > 0 {
		reference["pullRequest"] = options.pullRequest
	}

	body := map[string]any{"lineId": each.LineID, "stationKey": each.Key, "station": each.Block, "reference": reference, "repeats": options.repeats}
	if each.Line != nil {
		body["line"] = each.Line
	}
	if !each.Changed.empty() {
		body["changed"] = each.Changed
	}

	key := checkKey(each, options)
	var read checkRead
	var err error
	for failures := 0; ; failures++ {
		err = c.api.call(http.MethodPost, teamPath(each.TeamID)+"/replay-checks", body, map[string]string{idempotencyHeader: key, knownProblemsHeader: knownProblems}, &read)
		if !transient(err) || failures+1 >= maxFailures {
			break
		}
		c.sleep(retryDelay(options.every, failures+1))
	}

	var answer *answered
	checked.overtaken = errors.As(err, &answer) && answer.errorBody.Type == notNewestPush
	checked.Message = ""
	switch {
	case checked.overtaken:
		checked.Status = checkUndecided
		checked.Message = answer.errorBody.Detail
	case errors.As(err, &answer) && answer.errorBody.Type == nothingToReplay:
		checked.Status = checkUnchanged
		checked.Message = answer.errorBody.Detail
	case errors.As(err, &answer) && (answer.errorBody.Type == dependencyChanged || answer.errorBody.Type == noRunsToReplay || answer.errorBody.Type == ceilingTooLow):
		checked.Status = checkUndecided
		checked.Message = answer.errorBody.Detail
	case errors.As(err, &answer) && answer.status == http.StatusRequestEntityTooLarge:
		checked.Status = checkUndecided
		checked.Message = "not checked, since the planned changes are too large to send to Spotlight"
	case err != nil:
		checked.Status = checkErrored
		checked.Message = err.Error()
	default:
		c.record(checked, read)
	}
}

func (c *checking) follow(checked *stationCheck) {
	var read checkRead
	err := c.api.get(teamPath(checked.teamID)+"/replay-checks/"+url.PathEscape(checked.Check.ID), &read)
	if err != nil {
		if !transient(err) {
			checked.pending = false
			checked.Status = checkErrored
			checked.Message = err.Error()
			return
		}
		checked.misses++
		if checked.misses >= maxFailures {
			checked.pending = false
			checked.Status = checkErrored
			checked.Message = fmt.Sprintf("gave up after %d failed tries in a row: %v", checked.misses, err)
		}
		return
	}

	checked.misses = 0
	c.record(checked, read)
}

var checkResults = []string{checkRunning, checkPassed, checkFailed, checkUndecided}

func (c *checking) record(checked *stationCheck, read checkRead) {
	checked.Check = &read
	if !slices.Contains(checkResults, read.Result) {
		checked.pending = false
		checked.Status = checkErrored
		checked.Message = fmt.Sprintf("Spotlight answered with a result this CLI does not know: %q. Update the spotlight CLI", read.Result)
		return
	}
	checked.Status = read.Result
	checked.pending = read.Result == checkRunning

	if checked.pending {
		c.report(checked, read)
	}
}

func (c *checking) report(checked *stationCheck, read checkRead) {
	progress := read.progress()
	if c.progress == nil || progress == checked.progress {
		return
	}

	checked.progress = progress
	fmt.Fprintf(c.progress, "%s: %s\n", checked.Station, progress)
}

func (r *checkRead) progress() string {
	candidate, live := 0, 0
	for _, each := range r.Tasks {
		if each.Candidate.Result != taskPending {
			candidate++
		}
		if each.Live.Result != taskPending {
			live++
		}
	}

	return fmt.Sprintf("replaying, %d of %d tasks done with the plan, %d of %d with the live config", candidate, r.TaskCount, live, r.TaskCount)
}

func checkKey(each plannedStation, options checkOptions) string {
	written, _ := json.Marshal([]any{each.LineID, each.Key, each.Block, each.Line, each.Changed, options.commit, options.pullRequest, options.repeats})
	sum := sha256.Sum256(written)

	return "replay-check-" + hex.EncodeToString(sum[:])
}

func (r *checkReport) exitCode() int {
	worst := 0
	for _, each := range r.Stations {
		switch each.Status {
		case checkPassed, checkUnchanged:
		case checkFailed:
			worst = regressedExit
		case checkUndecided, checkRunning:
			if worst == 0 {
				worst = undecidedExit
			}
		default:
			return errorExit
		}
	}

	return worst
}

func (r *checkReport) print(out io.Writer) {
	for _, note := range r.Notes {
		fmt.Fprintf(out, "note: %s\n", note)
	}

	if len(r.Stations) == 0 {
		fmt.Fprintln(out, "The plan changes no live station of a line, so there is nothing to check.")
		return
	}

	for _, each := range r.Stations {
		fmt.Fprintf(out, "\n%s: %s\n", each.Station, strings.ToUpper(each.Status))
		if each.Message != "" {
			fmt.Fprintf(out, "  %s\n", each.Message)
		}

		read := each.Check
		if read == nil {
			continue
		}

		fmt.Fprintf(out, "  %d of %d tasks regressed (at most %d may), replaying the station's replay set: %d tasks, %d scored on both sides\n",
			read.regressions(), read.TaskCount, read.Threshold.MaxRegressions, read.TaskCount, read.Compared)
		if read.UndecidedBecause != nil {
			fmt.Fprintf(out, "  undecided: %s\n", read.undecided())
		}
		if read.Pattern != nil {
			fmt.Fprintf(out, "  pattern: %s %s\n", read.Pattern.Shows, read.Pattern.Reason)
		}
		if read.Repeats > 1 {
			fmt.Fprintf(out, "  each run replayed %d times\n", read.Repeats)
		}
		if len(read.ReusedReplayIDs) > 0 {
			fmt.Fprintln(out, "  reuses a search's replays of the same config, against the search's live baseline")
		}
		fmt.Fprintf(out, "  candidate %s, baseline %s\n", describeSide(read.Candidate), describeSide(read.Baseline))
		if read.Gain != nil {
			fmt.Fprintf(out, "  %s\n", describeGain(*read.Gain, "the baseline"))
		}
		fmt.Fprintf(out, "  spent %s of a %s ceiling\n", describeSpent(read.Candidate.Spent), formatMoney(read.Threshold.Ceiling))
		if usage := read.usageCompared(); usage != "" {
			fmt.Fprintf(out, "  %s\n", usage)
		}
		for _, skipped := range read.skippedHooks() {
			fmt.Fprintf(out, "  %s\n", skipped)
		}
		if len(read.ScoringPinnedToLive) > 0 {
			fmt.Fprintf(out, "  scored with the live %s, which the plan also changes\n", strings.Join(read.ScoringPinnedToLive, ", "))
		}
		if len(read.Tasks) > 0 {
			fmt.Fprintln(out)
			table := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
			fmt.Fprintln(table, "  Task\tLive config\tCandidate\tRegressed")
			for _, task := range read.Tasks {
				fmt.Fprintf(table, "  %s\t%s\t%s\t%s\n", describeTask(task), describeTaskSide(task.Live), describeTaskSide(task.Candidate), regressedMark(task.Regressed))
			}
			table.Flush()
		}
	}
}

func (r *checkReport) summarise(path string) error {
	file, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer file.Close()

	var written strings.Builder
	written.WriteString("## Spotlight replay check\n\n")
	for _, note := range r.Notes {
		fmt.Fprintf(&written, "> %s\n\n", markdownCell(note))
	}

	if len(r.Stations) == 0 {
		written.WriteString("The plan changes no live station of a line, so there is nothing to check.\n")
		_, err := file.WriteString(written.String())
		return err
	}

	written.WriteString("| Station | Result | Regressed | Candidate | Baseline | Gain | Spent |\n")
	written.WriteString("| --- | --- | --- | --- | --- | --- | --- |\n")
	for _, each := range r.Stations {
		regressed, candidate, baseline, gain, spent := "", "", "", "", ""
		if read := each.Check; read != nil {
			regressed = fmt.Sprintf("%d of %d (at most %d)", read.regressions(), read.TaskCount, read.Threshold.MaxRegressions)
			candidate = describeSide(read.Candidate)
			baseline = describeSide(read.Baseline)
			gain = gainCell(read.Gain)
			spent = describeSpent(read.Candidate.Spent)
		}
		fmt.Fprintf(&written, "| %s | %s | %s | %s | %s | %s | %s |\n", markdownCell(each.Station), markdownCell(each.Status), markdownCell(regressed), markdownCell(candidate), markdownCell(baseline), markdownCell(gain), markdownCell(spent))
	}

	for _, each := range r.Stations {
		if each.Message == "" && (each.Check == nil || (len(each.Check.Tasks) == 0 && each.Check.Gain == nil && each.Check.Pattern == nil && each.Check.usageCompared() == "" && len(each.Check.skippedHooks()) == 0)) {
			continue
		}
		fmt.Fprintf(&written, "\n### %s\n\n", markdownCell(each.Station))
		if each.Message != "" {
			fmt.Fprintf(&written, "%s\n\n", markdownCell(each.Message))
		}
		if each.Check != nil && each.Check.UndecidedBecause != nil {
			fmt.Fprintf(&written, "Undecided: %s\n\n", markdownCell(each.Check.undecided()))
		}
		if each.Check != nil && each.Check.Pattern != nil {
			fmt.Fprintf(&written, "Pattern: %s %s\n\n", markdownCell(each.Check.Pattern.Shows), markdownCell(each.Check.Pattern.Reason))
		}
		if each.Check != nil && each.Check.Gain != nil {
			fmt.Fprintf(&written, "%s\n\n", markdownCell(describeGain(*each.Check.Gain, "the baseline")))
		}
		if each.Check != nil && each.Check.usageCompared() != "" {
			fmt.Fprintf(&written, "%s\n\n", markdownCell(each.Check.usageCompared()))
		}
		if each.Check != nil {
			for _, skipped := range each.Check.skippedHooks() {
				fmt.Fprintf(&written, "%s\n\n", markdownCell(skipped))
			}
		}
		if each.Check != nil && len(each.Check.Tasks) > 0 {
			written.WriteString("| Task | Live config | Candidate | Regressed |\n")
			written.WriteString("| --- | --- | --- | --- |\n")
			for _, task := range each.Check.Tasks {
				fmt.Fprintf(&written, "| %s | %s | %s | %s |\n", markdownCell(describeTask(task)), markdownCell(describeTaskSide(task.Live)), markdownCell(describeTaskSide(task.Candidate)), regressedMark(task.Regressed))
			}
		}
	}

	_, err = file.WriteString(written.String())
	return err
}

var markdownSpecials = strings.NewReplacer(
	"\\", "\\\\", "`", "\\`", "*", "\\*", "_", "\\_", "[", "\\[", "]", "\\]",
	"<", "\\<", ">", "\\>", "#", "\\#", "!", "\\!", "|", "\\|", "~", "\\~",
	"\n", " ", "\r", " ",
)

func markdownCell(text string) string {
	return markdownSpecials.Replace(text)
}

func (r *checkRead) undecided() string {
	because := describeUndecided(*r.UndecidedBecause)
	switch {
	case r.Candidate.StoppedBecause != nil:
		return because + "; the replay of the plan stopped because " + describeStop(*r.Candidate.StoppedBecause)
	case r.Baseline.StoppedBecause != nil:
		return because + "; the baseline replay stopped because " + describeStop(*r.Baseline.StoppedBecause)
	default:
		return because
	}
}

func (r *checkRead) usageCompared() string {
	candidate, baseline := r.Candidate.Usage, r.Baseline.Usage
	if candidate == nil || baseline == nil || candidate.Runs == 0 || baseline.Runs == 0 {
		return ""
	}

	parts := []string{}
	if candidate.TotalCost != nil && baseline.TotalCost != nil {
		parts = append(parts, fmt.Sprintf("cost %s against %s", formatMoney(*candidate.TotalCost), formatMoney(*baseline.TotalCost)))
	}
	if candidate.MeteredCost != nil && baseline.MeteredCost != nil && (candidate.MeteredCost.Amount > 0 || baseline.MeteredCost.Amount > 0) {
		parts = append(parts, fmt.Sprintf("tool cost %s against %s", formatMoney(*candidate.MeteredCost), formatMoney(*baseline.MeteredCost)))
	}
	if candidate.Tokens != nil && baseline.Tokens != nil {
		parts = append(parts, fmt.Sprintf("%.0f harness tokens against %.0f", *candidate.Tokens, *baseline.Tokens))
	}
	if candidate.Ms != nil && baseline.Ms != nil {
		parts = append(parts, fmt.Sprintf("%s against %s", durationOf(*candidate.Ms), durationOf(*baseline.Ms)))
	}
	if len(parts) == 0 {
		return ""
	}

	return "mean run of the candidate against the baseline: " + strings.Join(parts, ", ")
}

func durationOf(ms float64) string {
	return (time.Duration(ms) * time.Millisecond).Round(time.Second).String()
}

func (r *checkRead) skippedHooks() []string {
	seen := map[string]bool{}
	lines := []string{}
	for _, side := range []checkSide{r.Candidate, r.Baseline} {
		for _, each := range side.SkippedHooks {
			if seen[each.Hook] {
				continue
			}
			seen[each.Hook] = true
			lines = append(lines, fmt.Sprintf("hook %s did not run in replays: %s", each.Hook, each.Because))
		}
	}

	return lines
}

func describeStop(cause string) string {
	switch cause {
	case "superseded":
		return "a later push to the pull request started its own check"
	case "insufficient-credits":
		return "the judge model account has insufficient credits"
	case "search-ended":
		return "the search that ran it ended"
	case "stale":
		return "the live config moved on"
	case "check-failed":
		return "more tasks had regressed than the line allows"
	default:
		return cause
	}
}

func describeUndecided(because string) string {
	switch because {
	case "stopped":
		return "the replay was stopped"
	case "over-ceiling":
		return "the replay hit its ceiling before every task ran"
	case "baseline-unfinished":
		return "the baseline replay of the live config did not finish"
	case "no-baseline":
		return "no baseline replay of the live config the check started against is left, and none can come, since the live config or its set moved on"
	case "too-few-scored":
		return "fewer than half the tasks were scored on both sides"
	case "replay-gone":
		return "the replay is gone"
	case "pattern-not-reproduced":
		return "the live config did not show the pattern in replay, so only its live rate can prove the fix"
	case "pattern-unmeasured":
		return "no run of the pattern's tasks could be scored, so the fix is unproven"
	default:
		return because
	}
}

func describeSide(side checkSide) string {
	if side.Succeeded == nil || side.SuccessRate == nil {
		return "nothing scored yet"
	}
	if side.Interval == nil {
		return fmt.Sprintf("%d of %d succeeded (%.0f%%)", *side.Succeeded, side.Scored, *side.SuccessRate*100)
	}

	return fmt.Sprintf("%d of %d succeeded, %s over %d tasks", *side.Succeeded, side.Scored, describeInterval(*side.Interval), side.TasksScored)
}

func gainCell(gain *gainEstimate) string {
	if gain == nil {
		return "-"
	}

	significance := gain.Significance
	if significance == "within-noise" {
		significance = "within noise"
	}

	return fmt.Sprintf("%s points (%s to %s), %s", points(gain.Gain), points(gain.Low), points(gain.High), significance)
}

func describeSpent(spent *money) string {
	if spent == nil {
		return "nothing"
	}

	return formatMoney(*spent)
}

const (
	maxReason  = 160
	untitled   = "Untitled task"
	regressedY = "Yes"
	regressedN = "No"
)

func describeTask(task checkTask) string {
	if task.Title != nil && strings.TrimSpace(*task.Title) != "" {
		return oneLine(*task.Title, maxReason)
	}

	return untitled
}

func describeResult(side taskSide) string {
	switch side.Result {
	case "succeeded":
		return "Succeeded"
	case "failed":
		return "Failed"
	case "mixed":
		if side.SuccessRate != nil {
			return fmt.Sprintf("Succeeded %.0f%%", *side.SuccessRate*100)
		}
		return "Succeeded in part"
	case "unscored":
		return "Not scored"
	case "pending":
		return "Running"
	case "absent":
		return "Not replayed"
	default:
		return side.Result
	}
}

func describeTaskSide(side taskSide) string {
	result := describeResult(side)
	reason := oneLine(side.Reason, maxReason)
	if reason == "" || reason == result {
		return result
	}

	return result + ": " + reason
}

func regressedMark(regressed bool) string {
	if regressed {
		return regressedY
	}

	return regressedN
}

func oneLine(text string, limit int) string {
	flat := strings.Join(strings.Fields(text), " ")
	runes := []rune(flat)
	if len(runes) <= limit {
		return flat
	}

	return strings.TrimSpace(string(runes[:limit-1])) + "…"
}
