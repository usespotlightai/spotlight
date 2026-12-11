package serve_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"usespotlight.ai/data-plane/host/internal/mirror"
	"usespotlight.ai/data-plane/host/internal/sandbox"
	"usespotlight.ai/data-plane/host/internal/serve"
	"usespotlight.ai/data-plane/protocol"
)

type clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func buildsBase(sandboxID, name, from string) protocol.Assignment {
	work := sandboxOnly(sandboxID)
	work.Work.Warm = &protocol.WarmSandbox{
		Line: "line_1", Checkouts: []protocol.WarmCheckout{{Path: "web", Setup: "npm ci"}},
		Base: &protocol.WarmBase{Name: name, From: from},
	}
	return work
}

func buildingBase(t *testing.T) (*fakeEngine, *pool, *workingCopies) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	opts := baseOptions(t, pool, copies)
	servingBases(t, opts, engine, pool)
	return engine, pool, copies
}

func baseOptions(t *testing.T, pool *pool, copies *workingCopies) serve.Options {
	inStore(pool)
	opts := options(t)
	opts.WorkingCopies = copies
	opts.ControlURL = baseRemotes(t, "sandbox_b", "web")
	return opts
}

func servingBases(t *testing.T, opts serve.Options, engine *fakeEngine, pool *pool) (context.CancelFunc, func() error) {
	return servingFrom(t, context.Background(), opts, engine, pool, mirror.At(t.TempDir()))
}

func gitIn(t *testing.T, dir string, args ...string) {
	t.Helper()
	command := exec.Command("git", args...)
	command.Dir = dir
	command.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	if out, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
}

func baseRemotes(t *testing.T, buildID string, repositories ...string) string {
	t.Helper()
	control := t.TempDir()
	for _, repository := range repositories {
		source := t.TempDir()
		gitIn(t, source, "init", "--quiet", "--initial-branch", "main")
		if err := os.WriteFile(filepath.Join(source, "README"), []byte(repository), 0o644); err != nil {
			t.Fatal(err)
		}
		gitIn(t, source, "add", ".")
		gitIn(t, source, "commit", "--quiet", "-m", "one")
		remote := filepath.Join(control, "api", "hosts", "bases", buildID, "git", repository)
		if err := os.MkdirAll(filepath.Dir(remote), 0o755); err != nil {
			t.Fatal(err)
		}
		gitIn(t, control, "clone", "--quiet", "--bare", source, remote)
	}
	return control
}

func reportOf(t *testing.T, pool *pool, sandboxID string) protocol.BaseBuildReport {
	t.Helper()
	eventually(t, "the build reported", func() bool { _, ok := pool.baseReport(sandboxID); return ok })
	report, _ := pool.baseReport(sandboxID)
	return report
}

func TestMakesTheBaseOfAWarmSandboxThenClosesItsWorkingCopy(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	opts := baseOptions(t, pool, copies)
	clocked := &clock{}
	opts.Clock = clocked.Now
	servingBases(t, opts, engine, pool)
	pool.into <- reused("runner_2", "sandbox_b")

	pool.work <- buildsBase("sandbox_b", "base-v2", "base-v0")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	clocked.advance(12 * time.Minute)
	engine.finish(id)
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseBuilt || report.Error != "" || report.Timings.WarmMs != 720_000 {
		t.Errorf("reported %+v", report)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"snapshot base-v2", "close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
	if !slices.Equal(copies.from, []string{"base-v0"}) || copies.stores[0].Base != nil {
		t.Errorf("opened from %q in %+v, not from the base it names alone", copies.from, copies.stores)
	}
	if label := engine.sandbox(id).Labels[serve.LabelBase]; label != "base-v2" {
		t.Errorf("labelled the sandbox with base %q", label)
	}
	if len(pool.into) != 1 {
		t.Error("a sandbox that builds a base took a run")
	}
	if !engine.wasDestroyed(id) {
		t.Error("left the sandbox of a built base")
	}
}

func TestMakesNoBaseOfASandboxThatFailedToWarm(t *testing.T) {
	engine, pool, copies := buildingBase(t)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	engine.set(func(e *fakeEngine) { e.exits[id] <- 1 })
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "Host build-box: the runner exited with code 1") {
		t.Errorf("reported %+v", report)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
	if !slices.Equal(copies.from, []string{""}) {
		t.Errorf("opened from %q, not empty", copies.from)
	}
}

func TestFailsTheBaseWhenTheBaseToBuildFromIsNotInTheStore(t *testing.T) {
	engine, pool, copies := buildingBase(t)
	copies.missing = "base-v0"

	pool.work <- buildsBase("sandbox_b", "base-v2", "base-v0")
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "holds no snapshot base-v0") {
		t.Errorf("reported %+v", report)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
	if len(engine.workSandboxes()) != 0 {
		t.Error("started a sandbox for a base with nothing to build from")
	}
}

func TestFailsTheBaseWhenItsWorkingCopyDoesNotOpen(t *testing.T) {
	engine, pool, copies := buildingBase(t)
	copies.openFails = errors.New("the store is unreachable")

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "the store is unreachable") {
		t.Errorf("reported %+v", report)
	}
	if len(engine.workSandboxes()) != 0 || len(copies.happened()) != 0 {
		t.Errorf("went on after the working copy did not open: %v", copies.happened())
	}
}

func TestFailsTheBaseWhenTheStoreRefusesItsSnapshot(t *testing.T) {
	engine, pool, copies := buildingBase(t)
	copies.baseFails = errors.New("the store already holds the checkpoint base-v2")

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	engine.finish(engine.workSandboxes()[0])
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || report.Error != "Host build-box: the store already holds the checkpoint base-v2" {
		t.Errorf("reported %+v", report)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"snapshot base-v2", "close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
}

func TestKeepsReportingTheSandboxOfABaseUntilItReportsTheBuild(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	opts := baseOptions(t, pool, copies)
	opts.HeartbeatEvery = 5 * time.Millisecond
	pool.reporting, pool.reportsWait = make(chan string, 1), make(chan struct{})
	servingBases(t, opts, engine, pool)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	engine.finish(engine.workSandboxes()[0])
	<-pool.reporting
	beats := len(pool.heartbeatsSent())
	eventually(t, "a heartbeat while the build reports", func() bool { return len(pool.heartbeatsSent()) > beats })
	close(pool.reportsWait)

	if listed := pool.heartbeatsSent()[beats].Sandboxes; !slices.Contains(listed, protocol.HostSandbox{ID: "sandbox_b"}) {
		t.Errorf("the heartbeat listed %v before the build was reported, so the control plane would count it lost", listed)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"snapshot base-v2", "close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
}

func TestFailsTheBaseWhenItsImageCannotBePulled(t *testing.T) {
	engine, pool, _ := buildingBase(t)
	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})
	engine.set(func(e *fakeEngine) {
		e.failPull = true
		delete(e.images, "runner:1")
	})

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "Runner image runner:1 can't be pulled") {
		t.Errorf("reported %+v", report)
	}
}

func TestFailsTheBaseThatRunsPastItsBudget(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	opts := baseOptions(t, pool, copies)
	opts.BaseBudget = 200 * time.Millisecond
	servingBases(t, opts, engine, pool)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || report.Error != "Host build-box: the build did not finish within 200ms of its claim" {
		t.Errorf("reported %+v", report)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
}

func TestFailsTheBaseWhenTheHostStops(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	stop, stopped := servingBases(t, baseOptions(t, pool, copies), engine, pool)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	stop()
	stopped()

	report, ok := pool.baseReport("sandbox_b")
	if !ok || report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "the host stopped the sandbox before the workspace was warm") {
		t.Errorf("reported %+v, %v", report, ok)
	}
	if got := copies.happened(); !slices.Equal(got, []string{"close sandbox-sandbox_b"}) {
		t.Errorf("the store saw %q", got)
	}
}

func TestEndsTheBaseItBuildsWhenTheHostRestarts(t *testing.T) {
	engine, pool, copies, binary := harnessed(), newPool(), newWorkingCopies(t), &updates{}
	opts := baseOptions(t, pool, copies)
	opts.Version, opts.Updates = "v0.4.0", binary
	_, stopped := servingBases(t, opts, engine, pool)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	binary.mu.Lock()
	binary.replaced = true
	binary.mu.Unlock()
	if err := stopped(); !errors.Is(err, serve.ErrRestart) {
		t.Fatalf("stopped with %v", err)
	}

	report, ok := pool.baseReport("sandbox_b")
	if !ok || report.Outcome != protocol.BaseFailed {
		t.Errorf("reported %+v, %v", report, ok)
	}
	if !engine.wasDestroyed(id) || !slices.Equal(copies.happened(), []string{"close sandbox-sandbox_b"}) {
		t.Errorf("left the base's sandbox for the restarted host; the store saw %q", copies.happened())
	}
}

func TestClosesAndFailsTheBaseAnEarlierHostLeft(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	engine.started["sandbox_left"] = sandbox.Spec{Labels: map[string]string{
		serve.LabelHost: "host_1", serve.LabelImage: "runner:1", serve.LabelSandbox: "sandbox_b", serve.LabelBase: "base-v2",
	}}
	engine.exits["sandbox_left"] = make(chan int, 1)
	if err := os.MkdirAll(filepath.Join(copies.root, "sandbox-sandbox_b"), 0o755); err != nil {
		t.Fatal(err)
	}
	copies.left = []string{"sandbox-sandbox_b"}
	servingBases(t, baseOptions(t, pool, copies), engine, pool)

	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || report.Error != "Host build-box: the host stopped while it built the base" {
		t.Errorf("reported %+v", report)
	}
	if !engine.wasDestroyed("sandbox_left") || !slices.Equal(copies.closes(), []string{"sandbox-sandbox_b"}) {
		t.Errorf("destroyed %v; closed %q", engine.destroyed, copies.closes())
	}
}

func TestFailsTheBaseForItsBudgetOnceItsClockPassesIt(t *testing.T) {
	engine, pool, copies := harnessed(), newPool(), newWorkingCopies(t)
	opts := baseOptions(t, pool, copies)
	clocked := &clock{}
	opts.Clock = clocked.Now
	opts.BaseBudget = time.Hour
	servingBases(t, opts, engine, pool)

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	clocked.advance(time.Hour)
	engine.set(func(e *fakeEngine) { e.exits[id] <- 1 })
	report := reportOf(t, pool, "sandbox_b")

	if report.Error != "Host build-box: the build did not finish within 1h0m0s of its claim" {
		t.Errorf("reported %+v", report)
	}
}

func TestBringsTheMirrorsOfABaseUpToDateBeforeItsSandboxStarts(t *testing.T) {
	engine, _, _ := buildingBaseFor(t, buildsBase("sandbox_b", "base-v2", ""))
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	mounts := engine.sandbox(engine.workSandboxes()[0]).Mounts
	if !slices.ContainsFunc(mounts, func(mount sandbox.Mount) bool {
		return mount.Target == serve.MirrorRoot+"/web.git" && mount.ReadOnly
	}) {
		t.Errorf("mounted %+v, without the mirror of web", mounts)
	}
}

func TestFailsTheBaseWhenAMirrorCannotBeBroughtUpToDate(t *testing.T) {
	work := buildsBase("sandbox_b", "base-v2", "")
	work.Work.Warm.Checkouts = append(work.Work.Warm.Checkouts, protocol.WarmCheckout{Path: "api"})
	engine, pool, copies := buildingBaseFor(t, work)
	report := reportOf(t, pool, "sandbox_b")

	if report.Outcome != protocol.BaseFailed || !strings.Contains(report.Error, "Host build-box: bring the mirror of api up to date:") {
		t.Errorf("reported %+v", report)
	}
	if len(engine.workSandboxes()) != 0 || !slices.Equal(copies.happened(), []string{"close sandbox-sandbox_b"}) {
		t.Errorf("went on without the mirror; the store saw %q", copies.happened())
	}
}

func buildingBaseFor(t *testing.T, work protocol.Assignment) (*fakeEngine, *pool, *workingCopies) {
	engine, pool, copies := buildingBase(t)
	pool.work <- work
	return engine, pool, copies
}

func TestFailsTheBaseWithTheRunnersLastError(t *testing.T) {
	engine, pool, _ := buildingBase(t)
	engine.says = `{"level":"INFO","msg":"supervising the sandbox"}
{"level":"ERROR","msg":"could not report","error":"an earlier error"}
{"level":"ERROR","msg":"runner stopped","error":"could not warm the base base-v2: setup failed for web: the image has no go"}
`

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	engine.set(func(e *fakeEngine) { e.exits[id] <- 1 })
	report := reportOf(t, pool, "sandbox_b")

	want := "Host build-box: the runner exited with code 1: could not warm the base base-v2: setup failed for web: the image has no go"
	if report.Error != want {
		t.Errorf("reported %q, want %q", report.Error, want)
	}
}

func TestCutsALongRunnerErrorAtACharacter(t *testing.T) {
	engine, pool, _ := buildingBase(t)
	long := "x" + strings.Repeat("é", 800)
	engine.says = `{"level":"ERROR","msg":"runner stopped","error":"` + long + "\"}\n"

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	engine.set(func(e *fakeEngine) { e.exits[id] <- 1 })
	report := reportOf(t, pool, "sandbox_b")

	want := "Host build-box: the runner exited with code 1: x" + strings.Repeat("é", 498) + "..."
	if report.Error != want || !utf8.ValidString(report.Error) {
		t.Errorf("reported %d bytes: %q", len(report.Error), report.Error)
	}
}

func TestCutsTheWholeFailureReasonAtACharacter(t *testing.T) {
	engine, pool, copies := buildingBase(t)
	copies.baseFails = errors.New(strings.Repeat("é", 1500))

	pool.work <- buildsBase("sandbox_b", "base-v2", "")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	engine.finish(engine.workSandboxes()[0])
	report := reportOf(t, pool, "sandbox_b")

	want := "Host build-box: " + strings.Repeat("é", 990) + "..."
	if report.Error != want || !utf8.ValidString(report.Error) {
		t.Errorf("reported %d bytes: %q", len(report.Error), report.Error)
	}
}
