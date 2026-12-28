package runner

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/cacerts"
	"usespotlight.ai/data-plane/runner/internal/config"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
	"usespotlight.ai/data-plane/runner/internal/harness"
	"usespotlight.ai/data-plane/runner/internal/hostsocket"
	"usespotlight.ai/data-plane/runner/internal/keptservers"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
	"usespotlight.ai/data-plane/runner/internal/pagetitle"
	"usespotlight.ai/data-plane/runner/internal/ports"
	"usespotlight.ai/data-plane/runner/internal/session"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
	"usespotlight.ai/data-plane/telemetry"
)

// Main runs one run. agentCommands names each agent command, as in "maintenance check", that this binary has.
func Main(args []string, version string, agentCommands []string) int {
	if len(args) > 0 && args[0] == "dial" {
		if err := serveDial(args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner dial:", err)
			return 1
		}
		return 0
	}

	if len(args) > 0 && args[0] == "start" {
		if err := serveStart(args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner start:", err)
			return 1
		}
		return 0
	}

	if len(args) > 0 && args[0] == "leftovers" {
		if err := serveLeftovers(args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner leftovers:", err)
			return 1
		}
		return 0
	}

	if len(args) > 0 && args[0] == "ports" {
		if err := servePorts(args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner ports:", err)
			return 1
		}
		return 0
	}

	if len(args) > 0 && args[0] == "ssh" {
		if err := serveSSH(args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner ssh:", err)
			return 1
		}
		return 0
	}

	if err := cacerts.Install(protocol.SandboxAuthority, protocol.SandboxBundle); err != nil {
		slog.Warn("could not trust the egress authority, so TLS through egress may fail", "error", err)
	}

	if len(args) == 2 && args[0] == "harnesses" {
		if err := report(args[1], version, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "spotlight runner:", err)
			return 1
		}
		return 0
	}

	if err := run(args, version, agentCommands); err != nil {
		slog.Error("runner stopped", "error", err)
		telemetry.Report(err, nil)
		return 1
	}

	return 0
}

func report(candidatesJSON, version string, out io.Writer) error {
	var candidates []protocol.HarnessProbe
	if err := json.Unmarshal([]byte(candidatesJSON), &candidates); err != nil {
		return fmt.Errorf("read the harnesses to look for: %w", err)
	}

	return json.NewEncoder(out).Encode(protocol.Registration{
		Release:   version,
		Harnesses: harness.Installed(context.Background(), candidates),
	})
}

func run(args []string, version string, agentCommands []string) error {
	log := telemetry.NewLogger("runner", os.Stdout)
	slog.SetDefault(log)

	delivered := make(chan os.Signal, 1)
	signal.Notify(delivered, syscall.SIGUSR1)
	defer signal.Stop(delivered)

	ctx, stop := signal.NotifyContext(
		context.Background(),
		syscall.SIGINT,
		syscall.SIGTERM,
	)
	defer stop()

	trace, traced := telemetry.TraceOf(os.Getenv(telemetry.TraceparentVar))
	if !traced {
		trace = telemetry.NewTrace()
	}
	ctx = telemetry.WithTrace(ctx, trace)
	log = log.With("trace_id", trace.ID())

	cfg, err := config.Load(args)
	if err != nil {
		return err
	}

	agentUser, err := account.LookupUser(cfg.AgentUser)
	if err != nil {
		return err
	}

	var egress *localproxy.Egress
	if cfg.Egress.Configured() {
		if egress, err = localproxy.To(cfg.Egress.URL, cfg.Egress.Credential, nil); err != nil {
			return err
		}
	}

	assigned, err := assignment(ctx, cfg, version, egress, log)
	if err != nil {
		return err
	}
	if assigned == nil {
		log.Info("runner stopped with no work")
		return nil
	}

	r := runner{
		cfg: cfg, agentUser: agentUser, log: log, sandbox: session.NewSandbox(), release: version, agentCommands: agentCommands,
		servers: &keptservers.Store{Path: keptServersPath},
		titles:  &pagetitle.Titles{},
	}
	closeNetwork := r.openNetwork(ctx, egress)
	defer closeNetwork()

	if !cfg.HasAssignmentFile() || assigned.SandboxID == "" {
		r.serve(ctx, *assigned)
		log.Info("runner stopped")
		return nil
	}

	if err := r.supervise(ctx, *assigned, delivered); err != nil {
		return err
	}
	log.Info("runner stopped; the sandbox drains")
	return nil
}

type runner struct {
	cfg       config.Config
	agentUser *account.User
	log       *slog.Logger
	sandbox   *session.Sandbox
	transport http.RoundTripper
	proxyEnv  map[string]string
	unready   error
	release   string
	// agentCommands names each agent command this binary has.
	agentCommands []string
	supervised    bool
	archives      *control.Sandbox
	servers       *keptservers.Store
	titles        *pagetitle.Titles
	// keepEarlierPauses paces the retries that keep earlier sandboxes'
	// servers; the zero value uses the default pauses.
	keepEarlierPauses keepEarlierPauses
	// workspaceDisk replaces the check of the disk under the workspace in tests.
	workspaceDisk func() error
}

func (r runner) diskFailed() error {
	if r.workspaceDisk != nil {
		return r.workspaceDisk()
	}
	return r.sandbox.DiskFailed()
}

func (r runner) supervise(ctx context.Context, assigned protocol.Assignment, delivered <-chan os.Signal) error {
	log := r.log.With("sandboxId", assigned.SandboxID)
	log.Info("supervising the sandbox")

	archives := r.openSandbox(ctx, assigned, log)
	stopWatching := r.watchPorts(ctx, assigned, log)
	defer stopWatching()
	if warm := assigned.Work.Warm; assigned.StartsSandboxOnly() && warm != nil {
		err := r.unready
		if err == nil {
			err = r.sandbox.Warm(ctx, *warm, session.WarmOptions{
				Mirrors: os.Getenv("SPOTLIGHT_MIRRORS"), AgentUser: r.agentUser, ProxyEnv: r.proxyEnv, Log: log,
			})
		}
		switch {
		case err != nil && warm.Base != nil:
			return fmt.Errorf("could not warm the base %s: %w", warm.Base.Name, err)
		case err != nil:
			log.Error("could not warm the sandbox, so it drains", "line", warm.Line, "error", err)
			return nil
		case warm.Base != nil:
			log.Info("the base is warm, so the host can make it", "line", warm.Line, "base", warm.Base.Name)
			return nil
		}
		log.Info("the sandbox is warm", "line", warm.Line)
	}
	if err := os.WriteFile(workspaceOpenPath, nil, 0o644); err != nil {
		log.Warn("could not tell editors that the workspace is open; they wait for it", "error", err)
	}

	for {
		if !assigned.StartsSandboxOnly() {
			each := r
			each.transport = trustingTheSandbox(log)
			each.supervised = true
			each.archives = archives
			if archives != nil && each.transport != nil {
				archives.Through(each.transport)
			}
			each.serve(ctx, assigned)
			if ctx.Err() != nil {
				return nil
			}

			r.stopLeftovers(ctx, log)

			if err := r.diskFailed(); err != nil {
				log.Error("the disk under the workspace failed, so the sandbox ends and the next run gets a new one", "error", err)
				r.archiveSandbox(ctx, archives, log)
				return nil
			}
		}

		next, ok := r.nextAssignment(ctx, delivered, log)
		if !ok {
			r.archiveSandbox(ctx, archives, log)
			return nil
		}
		assigned = next

		if err := cacerts.Install(protocol.SandboxAuthority, protocol.SandboxBundle); err != nil {
			log.Warn("could not trust the egress authority of the next run, so TLS through egress may fail", "error", err)
		}
	}
}

func (r runner) watchPorts(ctx context.Context, assigned protocol.Assignment, log *slog.Logger) func() {
	if r.agentUser == nil {
		return func() {}
	}
	reports, err := control.ForSandbox(r.cfg.URL, assigned.SandboxID, assigned.SandboxToken)
	if err != nil {
		log.Warn("could not act for the sandbox, so it reports no listening ports", "error", err)
		return func() {}
	}
	report := func(ctx context.Context, found []protocol.SandboxPort) error {
		if transport := trustingTheSandbox(log); transport != nil {
			reports.Through(transport)
		}
		return reports.ReportPorts(ctx, found)
	}

	watching, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ports.Watcher{
			Scan:   r.titledScan(watching, scanAs(watching, r.agentUser)),
			Report: report,
			Log:    log,
		}.Run(watching)
	}()

	return func() {
		stop()
		<-done
	}
}

func (r runner) titled(ctx context.Context, ports []protocol.SandboxPort) []protocol.SandboxPort {
	if r.titles == nil {
		return ports
	}
	return r.titles.Add(ctx, ports)
}

func (r runner) titledScan(ctx context.Context, scan func() ([]protocol.SandboxPort, error)) func() ([]protocol.SandboxPort, error) {
	return func() ([]protocol.SandboxPort, error) {
		found, err := scan()
		if err != nil {
			return nil, err
		}
		return r.titled(ctx, found), nil
	}
}

func (r runner) openSandbox(ctx context.Context, assigned protocol.Assignment, log *slog.Logger) *control.Sandbox {
	archives, err := control.ForSandbox(r.cfg.URL, assigned.SandboxID, assigned.SandboxToken)
	if err != nil {
		log.Warn("could not act for the sandbox; each run restores the workspace on its own", "error", err)
		return nil
	}

	if err := r.sandbox.Open(ctx, r.sandboxOptions(archives, log)); err != nil {
		log.Warn("could not open the sandbox's workspace", "error", err)
	}
	r.keepEarlierServers(ctx, archives, log)

	return archives
}

const keepEarlierAttempts = 5

// keepEarlierPauses belongs to each runner, not to the package, so a retry
// still running in the background never reads pauses another caller changes.
type keepEarlierPauses struct {
	first   time.Duration
	longest time.Duration
}

func (p keepEarlierPauses) orDefault() keepEarlierPauses {
	if p.first <= 0 {
		p.first = 2 * time.Second
	}
	if p.longest <= 0 {
		p.longest = 30 * time.Second
	}
	return p
}

func (r runner) keepEarlierServers(ctx context.Context, archives *control.Sandbox, log *slog.Logger) {
	if r.servers == nil {
		return
	}

	pauses := r.keepEarlierPauses.orDefault()
	var err error
	for attempt := range keepEarlierAttempts {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Duration(attempt) * pauses.first):
			}
		}

		var kept int
		if kept, err = r.keepEarlier(ctx, archives); err == nil {
			if kept > 0 {
				log.Info("kept the servers earlier sandboxes kept", "count", kept)
			}
			return
		}
	}
	log.Warn("could not keep the servers earlier sandboxes kept yet, so it keeps trying", "error", err)
	go r.keepEarlierLater(ctx, archives, pauses, log)
}

func (r runner) keepEarlierLater(ctx context.Context, archives *control.Sandbox, pauses keepEarlierPauses, log *slog.Logger) {
	pause := pauses.first
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(pause):
		}

		kept, err := r.keepEarlier(ctx, archives)
		if err == nil {
			log.Info("kept the servers earlier sandboxes kept", "count", kept)
			return
		}
		pause = min(pause*2, pauses.longest)
	}
}

func (r runner) keepEarlier(ctx context.Context, archives *control.Sandbox) (int, error) {
	earlier, err := archives.KeptServers(ctx)
	if err != nil || len(earlier) == 0 {
		return 0, err
	}

	kept, err := r.servers.KeepEarlier(earlier)
	if err != nil {
		return 0, err
	}
	return len(kept), archives.KeepServers(ctx, kept)
}

func (r runner) archiveSandbox(ctx context.Context, archives *control.Sandbox, log *slog.Logger) {
	if archives == nil {
		return
	}

	log.Info("the sandbox ends between runs, so it archives the workspace")
	r.sandbox.Archive(ctx, r.sandboxOptions(archives, log))
}

func (r runner) sandboxOptions(archives *control.Sandbox, log *slog.Logger) session.SandboxOptions {
	transport := trustingTheSandbox(log)
	if transport != nil {
		archives.Through(transport)
	}

	return session.SandboxOptions{
		Workspace:   r.cfg.Workspace,
		Archives:    archives,
		Transport:   transport,
		AgentUser:   r.agentUser,
		Log:         log,
		WorkingCopy: r.workingCopy(),
	}
}

// workingCopy is the store that the host keeps the workspace in, or nil when the runner archives tars.
func (r runner) workingCopy() *session.HostWorkingCopy {
	if !r.cfg.WorkingCopy.InStore() {
		return nil
	}

	return &session.HostWorkingCopy{
		Store:    r.cfg.WorkingCopy.Store,
		Restored: r.cfg.WorkingCopy.Restored,
		Rebase:   r.cfg.WorkingCopy.Rebase,
		Base:     r.cfg.WorkingCopy.Base,
		Host:     hostsocket.New(protocol.SandboxHostSocket),
	}
}

// Go reads the system authorities one time. Each run's egress has a new authority, so read them again.
func trustingTheSandbox(log *slog.Logger) http.RoundTripper {
	pem, err := os.ReadFile(protocol.SandboxBundle)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			log.Warn("could not read the sandbox's trusted authorities", "error", err)
		}
		return nil
	}

	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		log.Warn("the sandbox's trusted authorities hold no certificate")
		return nil
	}

	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	return transport
}

func (r runner) nextAssignment(ctx context.Context, delivered <-chan os.Signal, log *slog.Logger) (protocol.Assignment, bool) {
	log.Info("waiting for the next run")

	for {
		select {
		case <-ctx.Done():
			return protocol.Assignment{}, false
		case <-delivered:
		}

		assigned, err := readAssignment(r.cfg.AssignmentFile)
		if err != nil {
			log.Warn("could not read the next assignment; waiting for the host to signal again", "error", err)
			continue
		}

		return *assigned, true
	}
}

func (r runner) serve(ctx context.Context, assigned protocol.Assignment) {
	client, err := control.ForRun(r.cfg.URL, assigned)
	if err != nil {
		r.log.Error("could not act for the assigned runner", "error", err)
		return
	}
	if r.transport != nil {
		client.Through(r.transport)
	}

	r.log = r.log.With("runner", client.RunnerID())

	switch work := assigned.Work; {
	case work.Kind == protocol.ClaimedRun && work.Run != nil:
		r.execute(ctx, client, *work.Run)
	case work.Kind == protocol.ClaimedCheck && work.Check != nil:
		r.check(ctx, client, *work.Check)
	case work.Kind == protocol.ClaimedDiff && work.Diff != nil:
		r.diff(ctx, client, *work.Diff)
	default:
		r.log.Warn("was assigned something it does not know how to do", "kind", work.Kind)
	}
}

func (r runner) execute(ctx context.Context, client *control.Client, run protocol.Run) {
	r.log.Info("running", "run", run.ID)

	running, cancel := ctx, context.CancelFunc(func() {})
	if r.cfg.RunTimeout > 0 {
		running, cancel = context.WithTimeout(ctx, r.cfg.RunTimeout)
	}
	defer cancel()

	var reporter session.Journal = client
	if r.supervised {
		reporter = stoppingFirst{Journal: client, stop: func(ctx context.Context) { r.stopLeftovers(ctx, r.log) }}
	}
	journal := &reportedOnce{Journal: reporter}

	var sandbox session.ArchivingSandbox
	if r.archives != nil {
		sandbox = r.archives
	}

	err := r.sandbox.Execute(running, run, session.Options{
		Workspace:      r.cfg.Workspace,
		Journal:        journal,
		Log:            r.log,
		AgentUser:      r.agentUser,
		Author:         r.cfg.Author,
		Mirrors:        os.Getenv("SPOTLIGHT_MIRRORS"),
		ControlPlane:   r.cfg.URL,
		Token:          client.Token(),
		Transport:      r.transport,
		ProxyEnv:       r.proxyEnv,
		Enforced:       r.enforced(),
		Unready:        r.unreadyFor(run),
		BackgroundWait: r.cfg.BackgroundWait,
		Sandbox:        sandbox,
		HarnessFrames:  r.cfg.HarnessFrames,
		WorkingCopy:    r.workingCopy(),
		Servers:        r.showing(),
	})
	if err == nil {
		return
	}

	r.log.Error("run failed", "run", run.ID, "error", err)
	if ranOutOfTime(ctx, running, err) {
		r.timedOut(ctx, journal, run.ID)
	}
}

func ranOutOfTime(host, running context.Context, err error) bool {
	if session.RunLost(err) {
		return false
	}
	return errors.Is(running.Err(), context.DeadlineExceeded) && host.Err() == nil
}

func (r runner) unreadyFor(run protocol.Run) error {
	if r.unready != nil {
		return r.unready
	}

	return lackingCommands(run, r.release, r.agentCommands)
}

// lackingCommands refuses a run whose briefing has the agent run a command that this runner's CLI does not have,
// as when the runner image is older than the control plane.
func lackingCommands(run protocol.Run, release string, has []string) error {
	lacking := lackingOf(run.Spec.AgentCommands, has)
	if len(lacking) == 0 {
		return nil
	}

	return fmt.Errorf("this runner's spotlight CLI (release %s) has no `spotlight %s`, which this run needs: "+
		"the runner image is older than Spotlight. Update or rebuild the runner image, then run it again",
		release, strings.Join(lacking, "` or `spotlight "))
}

// lackingOf names each of the needed agent commands, as in "maintenance check", that is not among those this CLI has.
func lackingOf(needed, has []string) []string {
	var lacking []string
	for _, path := range needed {
		path = strings.Join(strings.Fields(path), " ")
		if !slices.Contains(has, path) {
			lacking = append(lacking, path)
		}
	}

	return lacking
}

// Stop the agent's processes before Complete: the host re-keys egress for the next run once the control plane has the completion.
type stoppingFirst struct {
	session.Journal
	stop func(ctx context.Context)
}

func (s stoppingFirst) Complete(ctx context.Context, runID string, done protocol.Completion) error {
	s.stop(ctx)
	return s.Journal.Complete(ctx, runID, done)
}

var errReported = errors.New("the run's turn was already reported")

type reportedOnce struct {
	session.Journal
	mu       sync.Mutex
	reported bool
}

func (o *reportedOnce) Complete(ctx context.Context, runID string, done protocol.Completion) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.reported {
		return errReported
	}
	if err := o.Journal.Complete(ctx, runID, done); err != nil {
		return err
	}
	o.reported = true
	return nil
}

func (r runner) timedOut(ctx context.Context, client session.Journal, runID string) {
	r.log.Warn("the run ran past its time", "run", runID, "timeout", r.cfg.RunTimeout)

	err := client.Complete(ctx, runID, protocol.Completion{
		Outcome:  protocol.CompletionTimedOut,
		ExitCode: protocol.NotRun,
		Message:  fmt.Sprintf("Run stopped at the host's time limit. Time limit: %s", r.cfg.RunTimeout),
	})
	switch {
	case errors.Is(err, errReported):
		r.log.Info("the run reported its turn before it ran out of time")
	case err != nil:
		r.log.Warn("could not say the run ran out of time; its lease will expire instead", "error", err)
	}
}

func (r runner) check(ctx context.Context, client *control.Client, claimed protocol.StackCheck) {
	log := r.log.With("stack", claimed.StackID)
	log.Info("checking a change stack")

	report := func(why error) {
		if err := client.RecordChangeStackCheck(ctx, claimed.StackID, claimed.Recheck, unready(why)); err != nil {
			log.Warn("could not report a change stack check", "error", err)
		}
	}

	if r.unready != nil {
		log.Error("could not check, because the proxy for the agent did not open", "error", r.unready)
		report(r.unready)
		return
	}

	serving, err := gitproxy.Serve(r.cfg.URL, client.Token(), claimed.StackID, "", named(claimed.Repository), account.OwnerOf(r.agentUser), true, r.transport)
	if err != nil {
		log.Warn("could not serve git for a check", "error", err)
		report(err)
		return
	}
	defer func() {
		if err := serving.Close(); err != nil {
			log.Warn("could not stop serving git", "error", err)
		}
	}()

	stackcheck.Perform(ctx, client, claimed, stackcheck.Options{
		Dir:     r.cfg.Workspace,
		Remote:  serving.Remote,
		Mirrors: os.Getenv("SPOTLIGHT_MIRRORS"),
		As:      account.OwnerOf(r.agentUser),
		Env:     r.proxyEnv,
		Log:     log,
	})
}

func (r runner) diff(ctx context.Context, client *control.Client, claimed protocol.PushDiff) {
	log := r.log.With("diff", claimed.DiffID)
	log.Info("diffing a push")

	report := func(why error) {
		if err := client.FailPushDiff(ctx, claimed.DiffID, why.Error()); err != nil {
			log.Warn("could not say why a push could not be diffed", "error", err)
		}
	}

	if r.unready != nil {
		log.Error("could not diff, because the proxy for the agent did not open", "error", r.unready)
		report(r.unready)
		return
	}

	serving, err := gitproxy.Serve(r.cfg.URL, client.Token(), claimed.DiffID, "", named(claimed.Repository), account.OwnerOf(r.agentUser), true, r.transport)
	if err != nil {
		log.Warn("could not serve git for a push diff", "error", err)
		report(err)
		return
	}
	defer func() {
		if err := serving.Close(); err != nil {
			log.Warn("could not stop serving git", "error", err)
		}
	}()

	stackcheck.PerformDiff(ctx, client, claimed, stackcheck.Options{
		Dir:     r.cfg.Workspace,
		Remote:  serving.Remote,
		Mirrors: os.Getenv("SPOTLIGHT_MIRRORS"),
		As:      account.OwnerOf(r.agentUser),
		Env:     r.proxyEnv,
		Log:     log,
	})
}

// openNetwork opens what the agent reaches the network through. When it cannot, r.unready says why no work can start.
func (r *runner) openNetwork(ctx context.Context, egress *localproxy.Egress) func() {
	if err := localproxy.ForgetAddress(); err != nil {
		r.log.Warn("could not forget the proxy relay of an earlier runner", "error", err)
	}

	var network opened
	var err error
	switch {
	case egress != nil:
		r.transport = egress.Transport(nil)
		network, err = r.openLocalProxy(ctx, egress)
	case localproxy.HasPasswordProxy(os.Getenv):
		network, err = r.openRelay()
	}
	r.proxyEnv, r.unready = network.env, err
	if network.close == nil {
		return func() {}
	}
	return network.close
}

type opened struct {
	env   map[string]string
	close func()
}

func (r runner) openLocalProxy(ctx context.Context, egress *localproxy.Egress) (opened, error) {
	proxy, err := localproxy.Open(ctx, egress, localproxy.Options{Direct: r.cfg.Egress.Direct, Log: r.log})
	if err != nil {
		r.log.Error("could not open the local proxy, so the work fails", "error", err)
		return opened{}, fmt.Errorf("the local proxy did not open, so the agent cannot send requests with its run's secrets: %w", err)
	}

	if err := cacerts.Add(proxy.PEM(), protocol.SandboxAuthority, protocol.SandboxBundle); err != nil {
		r.log.Warn("could not trust the authority of the local proxy, so TLS through it can fail", "error", err)
	}

	return opened{env: proxy.Env(), close: func() {
		if err := proxy.Close(); err != nil {
			r.log.Warn("could not close the local proxy", "error", err)
		}
	}}, nil
}

// openRelay opens what stands in for a proxy with a password. The agent never gets such an address, so without the
// relay it would have no network.
func (r runner) openRelay() (opened, error) {
	upstream, found := localproxy.PasswordProxy(os.Getenv)
	if !found && localproxy.HasOpenProxy(os.Getenv) {
		r.log.Warn("the agent goes without a proxy that has a password and no http:// or https:// address, and uses the others")
		return opened{}, nil
	}
	if !found {
		return opened{}, errors.New("the agent would have no network: its proxy has a password, which Spotlight keeps from the agent, " +
			"and Spotlight can stand in only for a proxy with an http:// or https:// address. Give the runner such an address")
	}

	relay, err := localproxy.OpenRelay(upstream, localproxy.Options{Log: r.log})
	if err != nil {
		r.log.Error("could not open the proxy relay, so the work fails", "error", err)
		return opened{}, fmt.Errorf("the agent would have no network: Spotlight could not stand in for its proxy, whose password it keeps from the agent: %w", err)
	}

	if err := relay.WriteDownAddress(); err != nil {
		r.log.Warn("could not write down where the proxy relay is, so editors look for it at its usual port", "error", err)
	}

	return opened{env: localproxy.WithoutPassword(os.Getenv), close: func() {
		if err := localproxy.ForgetAddress(); err != nil {
			r.log.Warn("could not remove the address of the proxy relay", "error", err)
		}
		if err := relay.Close(); err != nil {
			r.log.Warn("could not close the proxy relay", "error", err)
		}
	}}, nil
}

// named is the repository of a check or a diff. A stack can have none.
func named(repository string) []string {
	if repository == "" {
		return nil
	}
	return []string{repository}
}

func unready(err error) protocol.StackCheckResult {
	return protocol.StackCheckResult{Skipped: &protocol.SkippedCheck{Code: protocol.SkipSetupFailed, Detail: err.Error()}}
}

func (r runner) enforced() func(ctx context.Context) bool {
	if !r.cfg.Egress.Configured() {
		return nil
	}

	return func(ctx context.Context) bool { return localproxy.Enforced(ctx, r.cfg.URL) }
}
