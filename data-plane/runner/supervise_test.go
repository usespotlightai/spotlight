package runner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/config"
	"usespotlight.ai/data-plane/runner/internal/keptservers"
	"usespotlight.ai/data-plane/runner/internal/session"
)

func TestTakesTheNextAssignmentOnceTheHostSignals(t *testing.T) {
	path := assignmentFile(t, protocol.Assignment{RunnerID: "runner_2", Token: "one-run-2", SandboxID: "sandbox_a"})
	r := runner{cfg: config.Config{AssignmentFile: path}, log: quiet}
	delivered := make(chan os.Signal, 1)
	delivered <- syscall.SIGUSR1

	next, ok := r.nextAssignment(context.Background(), delivered, quiet)

	if !ok || next.RunnerID != "runner_2" || next.Token != "one-run-2" {
		t.Fatalf("took %+v, %v", next, ok)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the next run's credential is still on disk: %v", err)
	}
}

func TestLeavesAHalfWrittenAssignmentForTheNextSignal(t *testing.T) {
	path := filepath.Join(t.TempDir(), "assignment.json")
	if err := os.WriteFile(path, []byte(`{"runnerId":"runner_2","tok`), 0o400); err != nil {
		t.Fatal(err)
	}
	r := runner{cfg: config.Config{AssignmentFile: path}, log: quiet}
	delivered := make(chan os.Signal, 2)
	delivered <- syscall.SIGUSR1

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, ok := r.nextAssignment(ctx, delivered, quiet); ok {
		t.Fatal("took a half-written assignment")
	}
	if _, err := os.Stat(path); err != nil {
		t.Errorf("removed a half-written assignment: %v", err)
	}
}

func TestStopsWaitingForANextRunWhenTheSandboxDrains(t *testing.T) {
	r := runner{cfg: config.Config{AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")}, log: quiet}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if _, ok := r.nextAssignment(ctx, make(chan os.Signal), quiet); ok {
		t.Error("took work from a sandbox that drains")
	}
}

func TestReadsASandboxOnlyAssignmentWithItsSandboxCredential(t *testing.T) {
	path := assignmentFile(t, protocol.Assignment{
		SandboxID:    "sandbox_a",
		SandboxToken: "sandbox-token",
		Work:         protocol.ClaimResponse{Kind: protocol.ClaimedSandbox},
	})

	assigned, err := readAssignment(path)
	if err != nil || !assigned.StartsSandboxOnly() || assigned.SandboxToken != "sandbox-token" {
		t.Fatalf("read %+v, %v", assigned, err)
	}

	bare := assignmentFile(t, protocol.Assignment{SandboxID: "sandbox_a", Work: protocol.ClaimResponse{Kind: protocol.ClaimedSandbox}})
	if _, err := readAssignment(bare); err == nil {
		t.Error("took a sandbox with no credential")
	}
}

func TestStopsTheAgentsProcessesBeforeTheRunIsComplete(t *testing.T) {
	var order []string
	journal := stoppingFirst{
		Journal: completing{done: func() { order = append(order, "complete") }},
		stop:    func(context.Context) { order = append(order, "stop") },
	}

	if err := journal.Complete(context.Background(), "run_1", protocol.Completion{}); err != nil {
		t.Fatal(err)
	}

	if len(order) != 2 || order[0] != "stop" || order[1] != "complete" {
		t.Errorf("went %v", order)
	}
}

func TestATurnIsReportedOnlyOnce(t *testing.T) {
	var sent []protocol.Completion
	failing := errors.New("unreachable")
	var refuse error
	journal := &reportedOnce{Journal: recording{sent: &sent, err: &refuse}}
	ran := runner{log: slog.New(slog.NewTextHandler(io.Discard, nil))}

	refuse = failing
	if err := journal.Complete(context.Background(), "run_1", protocol.Completion{Outcome: protocol.CompletionEnded}); !errors.Is(err, failing) {
		t.Fatalf("a refused report went %v", err)
	}
	refuse = nil
	if err := journal.Complete(context.Background(), "run_1", protocol.Completion{Outcome: protocol.CompletionEnded}); err != nil {
		t.Fatalf("a report after a refused one went %v", err)
	}
	ran.timedOut(context.Background(), journal, "run_1")

	if len(sent) != 2 || sent[1].Outcome != protocol.CompletionEnded {
		t.Errorf("sent %+v", sent)
	}
}

func TestARunThatRanOutOfTimeBeforeItReportedSaysSo(t *testing.T) {
	var sent []protocol.Completion
	var refuse error
	journal := &reportedOnce{Journal: recording{sent: &sent, err: &refuse}}
	runner{log: slog.New(slog.NewTextHandler(io.Discard, nil))}.timedOut(context.Background(), journal, "run_1")

	if len(sent) != 1 || sent[0].Outcome != protocol.CompletionTimedOut || sent[0].Validate() != nil {
		t.Errorf("sent %+v", sent)
	}
}

type leaseTaken struct{}

func (leaseTaken) Error() string           { return "taken" }
func (leaseTaken) RunNoLongerLeased() bool { return true }

func TestOnlyARunThatStillHoldsItsLeaseRanOutOfTime(t *testing.T) {
	host := context.Background()
	ended, cancel := context.WithDeadline(host, time.Now())
	defer cancel()
	stopped, stop := context.WithCancel(host)
	stop()
	hostGone, goHome := context.WithCancel(host)
	goHome()

	for _, c := range []struct {
		name          string
		host, running context.Context
		err           error
		want          bool
	}{
		{"past its time", host, ended, context.DeadlineExceeded, true},
		{"past its time, then lost", host, ended, fmt.Errorf("leave: %w", leaseTaken{}), false},
		{"past its time, failed, then lost", host, ended, errors.Join(&control.ResponseError{Status: 500}, leaseTaken{}), false},
		{"stopped", host, stopped, context.Canceled, false},
		{"host stopping", hostGone, ended, context.DeadlineExceeded, false},
	} {
		if got := ranOutOfTime(c.host, c.running, c.err); got != c.want {
			t.Errorf("%s: ran out of time %t, want %t", c.name, got, c.want)
		}
	}
}

type recording struct {
	session.Journal
	sent *[]protocol.Completion
	err  *error
}

func (r recording) Complete(_ context.Context, _ string, done protocol.Completion) error {
	*r.sent = append(*r.sent, done)
	return *r.err
}

type completing struct {
	session.Journal
	done func()
}

func (c completing) Complete(context.Context, string, protocol.Completion) error {
	c.done()
	return nil
}

type sandboxPlane struct {
	mu       sync.Mutex
	server   *httptest.Server
	calls    []string
	uploaded []byte
	kept     []protocol.KeptServer
	failures int
}

func (p *sandboxPlane) serve(w http.ResponseWriter, r *http.Request) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls = append(p.calls, r.Method+" "+r.URL.Path)

	switch {
	case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/servers") && p.failures > 0:
		p.failures--
		w.WriteHeader(http.StatusServiceUnavailable)
	case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/servers"):
		_ = json.NewEncoder(w).Encode(protocol.KeptServers{Servers: p.kept})
	case r.Method == http.MethodGet:
		w.WriteHeader(http.StatusNoContent)
	case r.Method == http.MethodPut && strings.HasSuffix(r.URL.Path, "/servers"):
		var kept protocol.KeptServers
		_ = json.NewDecoder(r.Body).Decode(&kept)
		p.kept = kept.Servers
	case r.Method == http.MethodPut:
		p.uploaded, _ = io.ReadAll(r.Body)
	case strings.HasSuffix(r.URL.Path, "/complete"):
		w.WriteHeader(http.StatusNoContent)
	default:
		_ = json.NewEncoder(w).Encode(protocol.ArchiveGrant{ID: "archive_1", URL: p.server.URL + "/objects/archive_1"})
	}
}

func (p *sandboxPlane) called() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.calls)
}

func TestASandboxWithNoRunRestoresWaitsAndArchivesItsEditsWhenItDrains(t *testing.T) {
	plane := &sandboxPlane{}
	plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(plane.server.Close)

	workspace := t.TempDir()
	before := workspaceOpenPath
	workspaceOpenPath = filepath.Join(t.TempDir(), "workspace-open")
	t.Cleanup(func() { workspaceOpenPath = before })
	r := runner{
		cfg:     config.Config{URL: plane.server.URL, Workspace: workspace, AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
		log:     quiet,
		sandbox: session.NewSandbox(),
	}
	ctx, drain := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		r.supervise(ctx, protocol.Assignment{
			SandboxID:    "sandbox_a",
			SandboxToken: "sandbox-token",
			Work:         protocol.ClaimResponse{Kind: protocol.ClaimedSandbox},
		}, make(chan os.Signal))
	}()

	// An edit counts only once the runner knows how the workspace was, and it opens the workspace after that.
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(workspaceOpenPath); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err := os.WriteFile(filepath.Join(workspace, "notes.md"), []byte("edited"), 0o644); err != nil {
		t.Fatal(err)
	}
	drain()
	<-done

	want := []string{
		"GET /api/sandboxes/sandbox_a/working-copy-archive",
		"POST /api/sandboxes/sandbox_a/working-copy-archive",
		"PUT /objects/archive_1",
		"POST /api/sandboxes/sandbox_a/working-copy-archive/archive_1/complete",
	}
	if got := plane.called(); !slices.Equal(got, want) {
		t.Errorf("called %v, want %v", got, want)
	}
}

func TestASandboxEndsAfterARunOnlyWhenTheDiskUnderItsWorkspaceFailed(t *testing.T) {
	for name, tc := range map[string]struct {
		failure error
		within  time.Duration
	}{"failed": {syscall.EROFS, 10 * time.Second}, "works": {nil, 300 * time.Millisecond}} {
		t.Run(name, func(t *testing.T) {
			plane := &sandboxPlane{}
			plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
			t.Cleanup(plane.server.Close)
			workspace := t.TempDir()
			r := runner{
				cfg:     config.Config{URL: plane.server.URL, Workspace: workspace, AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
				log:     quiet,
				sandbox: session.NewSandbox(),
				workspaceDisk: func() error {
					if err := os.WriteFile(filepath.Join(workspace, "notes.md"), []byte("edited"), 0o644); err != nil {
						t.Error(err)
					}
					return tc.failure
				},
			}
			ctx, cancel := context.WithTimeout(context.Background(), tc.within)
			defer cancel()

			err := r.supervise(ctx, protocol.Assignment{
				RunnerID: "runner_1", Token: "one-run", SandboxID: "sandbox_a", SandboxToken: "sandbox-token",
				Work: protocol.ClaimResponse{Kind: "unknown"},
			}, make(chan os.Signal))
			if err != nil {
				t.Fatal(err)
			}

			if ended := ctx.Err() == nil; ended != (tc.failure != nil) {
				t.Errorf("ended by itself: %v, with the disk's error %v", ended, tc.failure)
			}
			if !slices.Contains(plane.called(), "PUT /objects/archive_1") {
				t.Errorf("lost the edits made between runs: %v", plane.called())
			}
		})
	}
}

func TestASandboxKeepsTheServersEarlierSandboxesOfItsTaskKept(t *testing.T) {
	vite := protocol.KeptServer{
		SandboxPort: protocol.SandboxPort{Port: 5173, Address: "127.0.0.1", Process: "node", Command: []string{"node", "vite"}, Cwd: "/workspace"},
		Label:       "Web app",
	}
	plane := &sandboxPlane{kept: []protocol.KeptServer{vite}}
	plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(plane.server.Close)

	store := &keptservers.Store{Path: filepath.Join(t.TempDir(), "kept-servers.json")}
	r := runner{
		cfg:     config.Config{URL: plane.server.URL, Workspace: t.TempDir(), AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
		log:     quiet,
		sandbox: session.NewSandbox(),
		servers: store,
	}
	r.openSandbox(context.Background(), protocol.Assignment{SandboxID: "sandbox_a", SandboxToken: "sandbox-token"}, quiet)

	found, ok, err := store.Find(5173)
	if err != nil || !ok || found.Label != "Web app" || !slices.Equal(found.Command, vite.Command) {
		t.Fatalf("kept %+v %v %v", found, ok, err)
	}
	if !slices.Contains(plane.called(), "PUT /api/sandboxes/sandbox_a/servers") {
		t.Errorf("did not record the kept servers: %v", plane.called())
	}
}

func TestASandboxKeepsTryingToKeepTheServersEarlierSandboxesKept(t *testing.T) {
	files := protocol.KeptServer{SandboxPort: protocol.SandboxPort{Port: 8000, Command: []string{"python3", "-m", "http.server"}, Cwd: "/workspace"}}
	plane := &sandboxPlane{kept: []protocol.KeptServer{files}, failures: keepEarlierAttempts + 3}
	plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(plane.server.Close)

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	store := &keptservers.Store{Path: filepath.Join(t.TempDir(), "kept-servers.json")}
	r := runner{
		cfg:               config.Config{URL: plane.server.URL, Workspace: t.TempDir(), AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
		log:               quiet,
		sandbox:           session.NewSandbox(),
		servers:           store,
		keepEarlierPauses: keepEarlierPauses{first: time.Millisecond, longest: 5 * time.Millisecond},
	}
	r.openSandbox(ctx, protocol.Assignment{SandboxID: "sandbox_a", SandboxToken: "sandbox-token"}, quiet)

	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, ok, _ := store.Find(8000); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("never kept the earlier server: %v", plane.called())
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestASandboxThatBuildsABaseEndsOnceItIsWarm(t *testing.T) {
	plane := &sandboxPlane{}
	plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(plane.server.Close)
	r := runner{
		cfg:     config.Config{URL: plane.server.URL, Workspace: t.TempDir(), AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
		log:     quiet,
		sandbox: session.NewSandbox(),
	}

	err := r.supervise(context.Background(), protocol.Assignment{
		SandboxID:    "sandbox_a",
		SandboxToken: "sandbox-token",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedSandbox, Warm: &protocol.WarmSandbox{
			Line: "line_1", Base: &protocol.WarmBase{Name: "base-v1"},
		}},
	}, make(chan os.Signal))
	if err != nil {
		t.Fatalf("the base did not warm: %v", err)
	}

	if got := plane.called(); slices.ContainsFunc(got, func(call string) bool { return strings.HasPrefix(call, "POST ") }) {
		t.Errorf("a base archived its workspace: %v", got)
	}
}

func TestASandboxThatBuildsABaseFailsWhenItCannotWarm(t *testing.T) {
	plane := &sandboxPlane{}
	plane.server = httptest.NewServer(http.HandlerFunc(plane.serve))
	t.Cleanup(plane.server.Close)
	t.Setenv("SPOTLIGHT_MIRRORS", t.TempDir())
	r := runner{
		cfg:     config.Config{URL: plane.server.URL, Workspace: t.TempDir(), AssignmentFile: filepath.Join(t.TempDir(), "assignment.json")},
		log:     quiet,
		sandbox: session.NewSandbox(),
	}

	err := r.supervise(context.Background(), protocol.Assignment{
		SandboxID:    "sandbox_a",
		SandboxToken: "sandbox-token",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedSandbox, Warm: &protocol.WarmSandbox{
			Line: "line_1", Checkouts: []protocol.WarmCheckout{{Path: "web"}}, Base: &protocol.WarmBase{Name: "base-v1"},
		}},
	}, make(chan os.Signal))
	if err == nil || !strings.Contains(err.Error(), "could not warm the base base-v1") {
		t.Errorf("a base that could not warm ended with %v", err)
	}
}
