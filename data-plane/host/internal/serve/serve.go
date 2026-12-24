package serve

import (
	"context"
	crand "crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"math/rand/v2"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/host/internal/config"
	"usespotlight.ai/data-plane/host/internal/images"
	"usespotlight.ai/data-plane/host/internal/mirror"
	"usespotlight.ai/data-plane/host/internal/sandbox"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/telemetry"
)

const (
	LabelHost    = "ai.usespotlight.host"
	LabelRunner  = "ai.usespotlight.runner"
	LabelSandbox = "ai.usespotlight.sandbox"
	LabelCall    = "ai.usespotlight.call"
	LabelImage   = "ai.usespotlight.image"
	LabelDigest  = "ai.usespotlight.digest"
	LabelEgress  = "ai.usespotlight.egress"
	LabelBase    = "ai.usespotlight.base"

	AssignmentPath = "/run/spotlight/assignment.json"
	MirrorRoot     = "/spotlight/mirrors"

	AuthorityPath     = protocol.SandboxAuthority
	BundlePath        = protocol.SandboxBundle
	EgressCABundleDir = "/etc/spotlight/trust"
	EgressAlias       = "egress"

	heartbeatEvery = 20 * time.Second
	stoppingWait   = 5 * time.Second
	// goodbyeWait limits the last report and the sign-off together: docker stop kills a host after ten seconds.
	goodbyeWait     = 9 * time.Second
	readyBeat       = 90 * time.Second
	refreshEvery    = time.Minute
	imageGrace      = 15 * time.Minute
	leaseEvery      = 20 * time.Second
	stopGrace       = 30 * time.Second
	snapshotGrace   = protocol.SnapshotSettle + 30*time.Second
	mirrorWait      = 15 * time.Second
	quickAnswer     = 2 * time.Second
	drainBudget     = 5 * time.Second
	egressWait      = 90 * time.Second
	probeEgressWait = 30 * time.Second
	egressPoll      = 250 * time.Millisecond
	mirrorLongest   = 30 * time.Minute
	probeLongest    = 2 * time.Minute
	inspectLongest  = 10 * time.Second
	cleanupBudget   = time.Minute
	sweepEvery      = 5 * time.Minute
	deliverWait     = 5 * time.Minute
	deliverCheck    = 250 * time.Millisecond
	placeWait       = 10 * time.Minute
	placePoll       = 500 * time.Millisecond
	retryFloor      = 2 * time.Second
	retryCeiling    = 30 * time.Second
	updateRetry     = 10 * time.Minute

	// The kernel, out of memory, stops a sandbox before the host that supervises it.
	sandboxOOMScore = 500
)

type Pool interface {
	Requirements(ctx context.Context) (protocol.HostRequirements, error)
	Credential() (protocol.HostCredential, error)
	Claim(ctx context.Context, offer protocol.HostClaim) (*protocol.Assignment, error)
	ClaimCall(ctx context.Context) (*protocol.HostCall, error)
	RecordCallResponse(ctx context.Context, id string, response protocol.HostCallResponse) error
	Heartbeat(ctx context.Context, heartbeat protocol.HostHeartbeat) (protocol.HeartbeatResponse, error)
	Deregister(ctx context.Context) error
	ForRun(assignment protocol.Assignment) (RunClient, error)
	// WorkingCopyArchive is the archive the sandbox of the assignment restores, as the runner in it reads it.
	WorkingCopyArchive(ctx context.Context, assignment protocol.Assignment) (*protocol.StoredArchive, error)
	SnapshotRemovals(ctx context.Context) (protocol.SnapshotRemovals, error)
	ForgetSnapshotRemoval(ctx context.Context, archiveID string) error
	ReportBaseBuild(ctx context.Context, id string, report protocol.BaseBuildReport) error
}

type RunClient interface {
	RenewLease(ctx context.Context, runID string) (bool, error)
	RenewCheckLease(ctx context.Context, stackID string, recheck bool) (bool, error)
	RenewPushDiffLease(ctx context.Context, diffID string) (bool, error)
	RecordImage(ctx context.Context, runID, image string) error
	Complete(ctx context.Context, runID string, done protocol.Completion) error
	RecordChangeStackCheck(ctx context.Context, stackID string, recheck bool, checked protocol.StackCheckResult) error
	FailPushDiff(ctx context.Context, diffID, reason string) error
}

type Updates interface {
	Replaced() bool
	To(ctx context.Context, release string) error
}

var ErrRestart = errors.New("the host restarts")

type Registry interface {
	For(image string) (string, error)
}

type Tunnel interface {
	Serve(ctx context.Context, open func(ctx context.Context, asked protocol.TunnelStream) (io.ReadWriteCloser, error))
}

var ErrNoSandbox = errors.New("no such sandbox on this host")

var ErrBadPort = errors.New("the port is not between 1 and 65535")

var sshCommand = []string{"spotlight", "runner", "ssh"}

func dialCommand(port int) []string {
	return []string{"spotlight", "runner", "dial", strconv.Itoa(port)}
}

func startCommand(port int) []string {
	return []string{"spotlight", "runner", "start", strconv.Itoa(port)}
}

func sandboxCommand(asked protocol.TunnelStream) ([]string, error) {
	if !asked.Forwards() {
		return sshCommand, nil
	}
	if asked.Port < 1 || asked.Port > protocol.MaxPort {
		return nil, fmt.Errorf("%w: %d", ErrBadPort, asked.Port)
	}
	if asked.Start {
		return startCommand(asked.Port), nil
	}
	return dialCommand(asked.Port), nil
}

type Options struct {
	HostID         string
	Name           string
	Version        string
	Images         images.Allowed
	Registry       Registry
	Updates        Updates
	AutoUpdate     bool
	RefreshEvery   time.Duration
	ImageGrace     time.Duration
	LeaseEvery     time.Duration
	HeartbeatEvery time.Duration
	SweepEvery     time.Duration
	EgressWait     time.Duration
	Capacity       int
	SandboxMemory  int64
	Runtime        string
	RunTimeout     time.Duration
	ControlURL     string
	SandboxURL     string
	SandboxEnv     []string
	Egress         Egress
	Network        string
	ExtraHosts     []string
	Tunnel         Tunnel
	// WorkingCopies is nil unless the host has a working copy hook.
	WorkingCopies WorkingCopies
	BaseBudget    time.Duration
	Clock         func() time.Time
}

type Egress struct {
	Image        string
	Allow        []string
	AllowPrivate []string
	Env          []string
	CABundle     []byte
}

type Host struct {
	opts    Options
	pool    Pool
	engine  sandbox.Engine
	mirrors *mirror.Mirrors
	log     *slog.Logger

	slots            *slots
	live             atomic.Pointer[Settings]
	reloaded         chan struct{}
	loops            sync.WaitGroup
	sandboxes        sync.WaitGroup
	departure        *departure
	responding       sync.WaitGroup
	refreshes        sync.WaitGroup
	workspace        string
	containerRuntime string
	bootID           string

	beat atomic.Int64

	imaging sync.RWMutex

	networking sync.Mutex
	networks   map[string]int

	mu           sync.Mutex
	served       map[string]*served
	disallowed   []string
	required     protocol.HostRequirements
	running      map[string]string
	held         map[string]*held
	claimBackoff map[string]time.Time
	failures     map[string]int
	egressIs     string
	egressFor    string
	handedOut    map[string]time.Time
	repositories map[string]bool
	updateAfter  time.Time
	phase        hostPhase
	handover     chan struct{}
	stopClaiming context.CancelFunc
	checkedStore string
	unfitBy      string
}

func New(opts Options, pool Pool, engine sandbox.Engine, mirrors *mirror.Mirrors, log *slog.Logger) *Host {
	h := &Host{
		opts:         opts,
		pool:         pool,
		engine:       engine,
		mirrors:      mirrors,
		log:          log,
		slots:        newSlots(opts.Capacity),
		reloaded:     make(chan struct{}, 1),
		bootID:       crand.Text(),
		served:       map[string]*served{},
		running:      map[string]string{},
		held:         map[string]*held{},
		claimBackoff: map[string]time.Time{},
		failures:     map[string]int{},
		handedOut:    map[string]time.Time{},
		repositories: map[string]bool{},
		networks:     map[string]int{},
		handover:     make(chan struct{}),
		departure:    newDeparture(),
	}
	h.live.Store(new(settingsOf(opts)))

	return h
}

func (h *Host) Serve(ctx context.Context) error {
	claiming, stopClaiming := context.WithCancel(ctx)
	defer stopClaiming()
	h.mu.Lock()
	h.stopClaiming = stopClaiming
	if !h.phase.claims() {
		stopClaiming()
	}
	h.mu.Unlock()

	var (
		failure error
		failing sync.Once
	)
	stop := func(err error) {
		failing.Do(func() {
			failure = err
			h.log.Error("the control plane will not have this host; it stops claiming and lets its sandboxes finish", "error", err)
			telemetry.Report(err, telemetry.Tags{"host": h.opts.HostID, "workspace": h.workspace})
		})
		stopClaiming()
	}

	if err := retried(ctx, h.log, "the container runtime is not answering yet", func() (err error) {
		h.containerRuntime, err = h.engine.Describe(ctx)
		return err
	}); err != nil {
		return quiet(ctx, err)
	}
	h.log.Info("reached the container runtime", "containerRuntime", h.containerRuntime)
	if err := h.checkRuntime(ctx); err != nil {
		return quiet(ctx, err)
	}

	left := h.takeOver(ctx)

	if err := retried(ctx, h.log, "could not report to the control plane, still trying", func() error {
		heartbeat, err := h.sendHeartbeat(ctx)
		h.workspace = heartbeat.Workspace
		return err
	}); err != nil {
		return quiet(ctx, err)
	}

	h.reap(ctx, left)
	h.releaseLeftWorkingCopies(ctx, left.taken)
	h.failLeftBases(ctx, left.bases)

	tunneling, stopTunneling := context.WithCancel(ctx)
	var tunnel sync.WaitGroup
	defer func() {
		stopTunneling()
		tunnel.Wait()
	}()
	if h.opts.Tunnel != nil {
		tunnel.Go(func() { h.opts.Tunnel.Serve(tunneling, h.openStream) })
	}

	holding, stopHolding := context.WithCancel(context.WithoutCancel(ctx))
	var reporting, watching sync.WaitGroup
	defer func() {
		stopClaiming()
		stopHolding()
		reporting.Wait()
		watching.Wait()
	}()
	reporting.Go(func() { h.report(ctx, holding, claiming, stop) })

	if err := retried(claiming, h.log, "could not read what to serve, still trying", func() error {
		return h.refresh(claiming, claiming, ctx, stop)
	}); err != nil {
		switch {
		case final(err):
			stop(err)
		case claiming.Err() == nil:
			return quiet(ctx, err)
		}
	}

	if !h.current().restarts() {
		h.log.Info("serving", "name", h.now().Name, "capacity", h.slots.size(), "sandboxMemoryBytes", h.now().SandboxMemory,
			"runtime", h.opts.Runtime, "default", h.now().Images.Default, "tookOver", len(left.taken))

		watching.Go(func() { h.watch(claiming, ctx, stop) })
		watching.Go(func() { h.sweep(claiming) })
		watching.Go(func() { h.removeSnapshots(claiming) })
		h.loops.Go(func() {
			if err := h.calls(claiming, ctx, stop); err != nil {
				stop(err)
			}
		})
	}

	h.superviseTaken(claiming, ctx, left.taken)

	<-claiming.Done()
	h.loops.Wait()
	finished := make(chan struct{})
	var departing sync.WaitGroup
	departing.Go(func() {
		select {
		case <-h.handover:
		case <-finished:
			return
		}
		h.departure.allReady(ctx)
		h.responding.Wait()
		h.refreshes.Wait()
		h.letGo(ctx)
	})
	h.sandboxes.Wait()
	close(finished)
	departing.Wait()
	h.responding.Wait()
	h.refreshes.Wait()
	h.letGo(ctx)

	goodbye, cancel := context.WithTimeout(context.WithoutCancel(ctx), goodbyeWait)
	defer cancel()
	stopHolding()
	reporting.Wait()

	if !h.current().handsOver() {
		if err := h.pool.Deregister(goodbye); err != nil {
			h.log.Warn("could not deregister", "error", err)
		}
	}
	// These may wait for a hook that does not end, which must not hold up the sign-off.
	watching.Wait()

	h.stopIfAsked(ctx)
	if failure == nil && h.current().restarts() {
		return ErrRestart
	}
	return failure
}

func (h *Host) follow(ctx context.Context, release string) {
	if h.opts.Updates == nil || h.current().handsOver() {
		return
	}

	if h.opts.Updates.Replaced() {
		h.handOver("the host binary was replaced")
		return
	}

	h.mu.Lock()
	wait := time.Until(h.updateAfter)
	h.mu.Unlock()
	if !h.now().AutoUpdate || release == "" || release == h.opts.Version || wait > 0 {
		return
	}

	h.log.Info("the control plane is on another release, so the host updates to it", "from", h.opts.Version, "to", release)
	if err := h.opts.Updates.To(ctx, release); err != nil {
		if ctx.Err() == nil {
			h.log.Warn("could not update", "release", release, "error", err, "retryIn", updateRetry)
		}
		h.mu.Lock()
		h.updateAfter = time.Now().Add(updateRetry)
		h.mu.Unlock()
		return
	}

	h.handOver("updated to release " + release)
}

func (h *Host) current() hostPhase {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.phase
}

func (h *Host) advance(event hostEvent) error {
	next, err := nextHost(h.phase, event)
	if err != nil {
		return err
	}
	h.phase = next
	return nil
}

func (h *Host) claimingEnded() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.phase.claims() {
		_ = h.advance(claimingEnded)
	}
}

func quiet(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return nil
	}
	return err
}

func (h *Host) sweep(ctx context.Context) {
	every := h.opts.SweepEvery
	if every <= 0 {
		every = sweepEvery
	}
	ticker := time.NewTicker(every)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}

		sweeping, cancel := context.WithTimeout(ctx, cleanupBudget)
		h.sweepNetworks(sweeping)
		cancel()
	}
}

func (h *Host) sweepNetworks(ctx context.Context) {
	networks, err := h.engine.Networks(ctx, LabelHost, h.opts.HostID)
	if err != nil {
		h.log.Warn("could not look for sandbox networks left behind", "error", err)
		return
	}

	h.networking.Lock()
	inUse := maps.Clone(h.networks)
	h.networking.Unlock()

	for _, network := range networks {
		if inUse[network.Name] > 0 {
			continue
		}
		attached, err := h.engine.Attached(ctx, network.ID)
		if err != nil {
			h.log.Warn("could not list the containers on a sandbox network left behind", "network", network.Name, "error", err)
			continue
		}
		for _, id := range attached {
			if err := h.engine.Destroy(ctx, id); err != nil {
				h.log.Warn("could not destroy a container on a sandbox network left behind", "network", network.Name, "container", id, "error", err)
			}
		}
		if err := h.engine.Unnetwork(ctx, network.ID); err != nil {
			h.log.Warn("could not remove a sandbox network left behind", "network", network.Name, "error", err)
			continue
		}
		h.log.Info("removed a sandbox network left behind", "network", network.Name)
	}
}

func (h *Host) holdNetwork(name string) {
	h.networking.Lock()
	defer h.networking.Unlock()
	h.networks[name]++
}

func (h *Host) releaseNetwork(name string) {
	h.networking.Lock()
	defer h.networking.Unlock()
	if h.networks[name]--; h.networks[name] <= 0 {
		delete(h.networks, name)
	}
}

func (h *Host) watch(claiming, serving context.Context, stop func(error)) {
	every := h.opts.RefreshEvery
	if every <= 0 {
		every = refreshEvery
	}
	ticker := time.NewTicker(every)
	defer ticker.Stop()

	for {
		select {
		case <-claiming.Done():
			return
		case <-ticker.C:
		case <-h.reloaded:
		}

		if err := h.refresh(claiming, claiming, serving, stop); err != nil {
			if final(err) {
				stop(err)
				return
			}
			if claiming.Err() == nil {
				h.log.Warn("could not read what to serve", "error", err)
			}
		}
	}
}

// report sends the heartbeats as long as the host holds sandboxes. Once serving ends, they say that the host stops.
func (h *Host) report(serving, holding, claiming context.Context, stop func(error)) {
	beating, stopBeating := context.WithCancel(serving)
	defer stopBeating()
	defer context.AfterFunc(holding, stopBeating)()

	every := h.opts.HeartbeatEvery
	if every <= 0 {
		every = heartbeatEvery
	}
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	stopped := claiming.Done()

	for {
		select {
		case <-beating.Done():
		case <-ticker.C:
		case <-stopped:
			stopped = nil
			h.claimingEnded()
		}

		if serving.Err() != nil {
			ticker.Reset(every)
			h.reportStopping(serving, holding, ticker.C)
			return
		}
		if beating.Err() != nil {
			return
		}

		if _, err := h.sendHeartbeat(beating); err != nil {
			if final(err) {
				stop(err)
				h.drainEvery()
				return
			}
			if beating.Err() == nil {
				h.log.Warn("could not send a heartbeat", "error", err)
			}
		}
	}
}

// reportStopping says at once that the host stops, and again on every tick while its sandboxes do, as they may take
// longer than the control plane waits for a silent host. Serve waits for the last report before it signs off, so that the
// sign-off is the last that Spotlight hears of the host.
func (h *Host) reportStopping(serving, holding context.Context, tick <-chan time.Time) {
	h.stopIfAsked(serving)
	if h.current().handsOver() {
		return
	}

	for {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(serving), stoppingWait)
		_, err := h.sendHeartbeat(ctx)
		cancel()
		if err != nil {
			h.log.Warn("could not say that the host stops", "error", err)
		}
		if final(err) {
			return
		}

		select {
		case <-holding.Done():
			return
		case <-tick:
		}
		if holding.Err() != nil {
			return
		}
	}
}

func (h *Host) sendHeartbeat(ctx context.Context) (protocol.HeartbeatResponse, error) {
	response, err := h.pool.Heartbeat(ctx, h.heartbeat())
	if err == nil {
		h.beat.Store(time.Now().UnixNano())
		h.drainAll(response.Drain)
	}
	return response, err
}

// Ready fails when no heartbeat reached Spotlight lately or the container runtime does not answer.
func (h *Host) Ready(ctx context.Context) error {
	last := h.beat.Load()
	if last == 0 {
		return errors.New("no heartbeat reached Spotlight yet")
	}
	if since := time.Since(time.Unix(0, last)); since > readyBeat {
		return fmt.Errorf("no heartbeat reached Spotlight for %s", since.Round(time.Second))
	}
	if _, err := h.engine.Describe(ctx); err != nil {
		return fmt.Errorf("the container runtime does not answer: %w", err)
	}
	return nil
}

func (h *Host) heartbeat() protocol.HostHeartbeat {
	h.mu.Lock()
	running := make([]string, 0, len(h.running))
	for _, runner := range h.running {
		running = append(running, runner)
	}
	sandboxes := make([]protocol.HostSandbox, 0, len(h.held))
	for id := range h.held {
		sandboxes = append(sandboxes, protocol.HostSandbox{ID: id})
	}
	h.mu.Unlock()
	slices.Sort(running)
	slices.SortFunc(sandboxes, func(a, b protocol.HostSandbox) int { return strings.Compare(a.ID, b.ID) })

	return protocol.HostHeartbeat{
		BootID:           h.bootID,
		Name:             h.now().Name,
		Release:          h.opts.Version,
		ContainerRuntime: h.containerRuntime,
		Capacity:         h.slots.size(),
		Running:          running,
		Sandboxes:        sandboxes,
		Images:           h.reportedImages(),
		Stopping:         h.current().stops(),
	}
}

func (h *Host) claim(ctx, serving context.Context, image string) error {
	backoff := retryFloor

	for {
		current, ok := h.servedAs(image)
		if !ok {
			return nil
		}
		if current.unavailableReason != "" {
			if !sleep(ctx, jitter(retryCeiling)) {
				return nil
			}
			continue
		}

		if err := h.workingCopiesFit(ctx); err != nil {
			h.unfit(err)
			if !sleep(ctx, jitter(retryCeiling)) {
				return nil
			}
			continue
		}

		if wait := h.claimBackoffFor(image); wait > 0 {
			if !sleep(ctx, wait) {
				return nil
			}
			continue
		}

		if !h.slots.take(ctx) {
			return nil
		}

		if h.claimBackoffFor(image) > 0 {
			h.slots.give()
			continue
		}

		claimedAt := time.Now()
		trace := telemetry.NewTrace()
		assignment, err := h.pool.Claim(telemetry.WithTrace(ctx, trace), protocol.HostClaim{Image: image})
		if err != nil || assignment == nil {
			h.slots.give()

			if ctx.Err() != nil {
				return nil
			}
			if final(err) {
				return err
			}
			if err != nil {
				h.log.Warn("claim failed", "image", image, "error", err, "retryIn", backoff)
				if !sleep(ctx, jitter(backoff)) {
					return nil
				}
				backoff = min(backoff*2, retryCeiling)
			} else if time.Since(claimedAt) < quickAnswer && !sleep(ctx, jitter(retryFloor)) {
				return nil
			}
			continue
		}

		backoff = retryFloor
		h.holdSandbox(func() {
			defer h.slots.give()
			h.sandbox(telemetry.WithTrace(serving, trace), ctx, image, *assignment)
		})
	}
}

func (h *Host) claimBackoffFor(image string) time.Duration {
	h.mu.Lock()
	defer h.mu.Unlock()

	return time.Until(h.claimBackoff[image])
}

func (h *Host) started(image string, ok bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if ok {
		delete(h.failures, image)
		delete(h.claimBackoff, image)
		return
	}

	h.failures[image]++
	pause := min(retryFloor<<min(h.failures[image], 5), retryCeiling)
	h.claimBackoff[image] = time.Now().Add(jitter(pause))
}

func Final(err error) bool {
	return final(err)
}

func final(err error) bool {
	return errors.Is(err, control.ErrUnauthorized) ||
		control.HasReason(err, "host-in-use") ||
		control.HasReason(err, "host-unreported")
}

func (h *Host) checkRuntime(ctx context.Context) error {
	if h.opts.Runtime == "" {
		return nil
	}
	var runtimes []string
	if err := retried(ctx, h.log, "could not read the container runtime's runtimes, still trying", func() (err error) {
		runtimes, err = h.engine.Runtimes(ctx)
		return err
	}); err != nil {
		return err
	}
	if !slices.Contains(runtimes, h.opts.Runtime) {
		has := "none"
		if len(runtimes) > 0 {
			has = "only " + strings.Join(runtimes, ", ")
		}
		return fmt.Errorf("%s: the container runtime has no runtime %q, %s. Install it, or unset %s for the default runtime",
			config.EnvRuntime, h.opts.Runtime, has, config.EnvRuntime)
	}
	return nil
}

func (h *Host) sandboxLimits() sandbox.Limits {
	return sandbox.Limits{Memory: h.now().SandboxMemory, OOMScoreAdj: sandboxOOMScore}
}

func (h *Host) sandbox(ctx, claiming context.Context, image string, assignment protocol.Assignment) {
	log := h.log.With("runner", assignment.RunnerID)
	trace, traced := telemetry.TraceFrom(ctx)
	if traced {
		log = log.With("trace_id", trace.ID())
	}
	if assignment.Work.Run != nil {
		log = log.With("run", assignment.Work.Run.ID)
	}
	if assignment.Work.Check != nil {
		log = log.With("stack", assignment.Work.Check.StackID)
	}
	if assignment.Work.Diff != nil {
		log = log.With("diff", assignment.Work.Diff.DiffID)
	}
	if assignment.SandboxID != "" {
		log = log.With("sandboxId", assignment.SandboxID)
	}
	build := h.baseBuildOf(assignment)
	if build != nil {
		log = log.With("base", build.base.Name)
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, build.budget)
		defer cancel()
	}

	holding := h.hold(assignment.SandboxID)
	kept := false
	defer func() {
		if build != nil {
			h.reportBase(ctx, build, log)
		}
		if !kept {
			h.release(holding)
		}
	}()

	if ctx.Err() != nil {
		log.Info("the host is stopping, so the work is left to be claimed again")
		build.fail(errHostStopping)
		return
	}

	inSandbox := assignment
	inSandbox.EgressToken, inSandbox.AllowedHosts = "", nil
	body, err := json.Marshal(inSandbox)
	if err != nil {
		log.Error("could not encode the assignment", "error", err)
		build.fail(fmt.Errorf("encode the assignment: %w", err))
		h.reported(err, assignment)
		return
	}

	var client RunClient
	if !assignment.StartsSandboxOnly() {
		if client, err = h.pool.ForRun(assignment); err != nil {
			log.Error("could not act for the runner of its assignment", "error", err)
			h.reported(err, assignment)
			return
		}
	}

	stopRenewing, stopRequested := h.renewingLease(ctx, assignment, client, log)
	defer stopRenewing()

	ready, err := h.readied(ctx, image, assignment, client, log)
	if err != nil {
		build.fail(err)
		return
	}
	if stopRequested() {
		log.Info("a stop was requested, so no sandbox starts")
		build.fail(errors.New("a stop was requested before the sandbox started"))
		return
	}

	var workingCopy *sandboxCopy
	if build != nil {
		workingCopy, err = h.openBase(ctx, build, assignment, log)
	} else {
		workingCopy, err = h.openWorkingCopy(ctx, assignment, log)
	}
	if err != nil {
		log.Warn("failed the work: its working copy did not open", "error", err)
		build.fail(err)
		h.reported(err, assignment)
		h.failWork(ctx, assignment, client, fmt.Sprintf("The sandbox's working copy didn't open. Error: %v", err), log)
		return
	}
	defer func() {
		switch {
		case kept:
			workingCopy.stop()
		case build != nil:
			h.finishBase(ctx, build, workingCopy, log)
		default:
			workingCopy.close(ctx, log)
		}
	}()

	if build != nil {
		if err := h.refreshBaseMirrors(ctx, build, *assignment.Work.Warm); err != nil {
			log.Warn("failed the base: its mirrors are not up to date", "error", err)
			build.fail(err)
			return
		}
	}
	mounts := append(h.mountMirrors(ctx, assignment, log), workingCopy.mounts()...)
	if volume, ok := h.editorServers(); ok && assignment.SandboxID != "" {
		mounts = append(mounts, sandbox.Mount{Source: volume, Target: protocol.SandboxEditorServers, Volume: true})
	}
	if ctx.Err() != nil {
		log.Info("the host is stopping, so the work is left to be claimed again")
		build.fail(errHostStopping)
		return
	}

	starting, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Minute)
	defer cancel()

	sandboxEnv, keys := standInsFor(h.now().SandboxEnv)

	sidecar, err := h.egress(starting, assignment, keys, log)
	defer func() {
		if !kept {
			sidecar.close()
		}
	}()
	if err != nil {
		log.Warn("failed the work: its egress sidecar did not start", "error", err)
		build.fail(fmt.Errorf("start the egress: %w", err))
		h.reported(err, assignment)
		h.failWork(ctx, assignment, client, fmt.Sprintf("The sandbox's egress didn't start. Error: %v", err), log)
		return
	}

	if stopRequested() {
		log.Info("a stop was requested, so no sandbox starts")
		build.fail(errors.New("a stop was requested before the sandbox started"))
		return
	}

	env := append(sandboxEnv, sidecar.env()...)
	env = append(env, workingCopy.env()...)
	env = append(env,
		"SPOTLIGHT_URL="+h.now().SandboxURL,
		"SPOTLIGHT_ASSIGNMENT_FILE="+AssignmentPath,
		protocol.RunTimeoutVar+"="+h.now().RunTimeout.String(),
	)
	if len(mounts) > 0 {
		env = append(env, "SPOTLIGHT_MIRRORS="+MirrorRoot)
	}
	if traced {
		env = append(env, telemetry.TraceparentVar+"="+trace.Traceparent())
	}

	labels := map[string]string{LabelHost: h.opts.HostID, LabelImage: image, LabelDigest: ready.digest}
	if assignment.RunnerID != "" {
		labels[LabelRunner] = assignment.RunnerID
	}
	if assignment.SandboxID != "" {
		labels[LabelSandbox] = assignment.SandboxID
	}
	if build != nil {
		labels[LabelBase] = build.base.Name
	}

	starts := h.clock()
	id, err := h.engine.Start(starting, sandbox.Spec{
		Name:    "spotlight-" + nameOf(assignment),
		Image:   ready.id,
		Env:     env,
		Labels:  labels,
		Mounts:  mounts,
		Files:   append([]sandbox.File{{Path: AssignmentPath, Mode: 0o400, Body: body}}, sidecar.files()...),
		Network: sidecar.network,
		Runtime: h.opts.Runtime,
		Limits:  h.sandboxLimits(),
	})
	h.started(image, err == nil)
	if err != nil {
		h.destroy(id)
		log.Error("could not start a sandbox; claiming from this image pauses", "image", ready.digest, "error", err)
		build.fail(fmt.Errorf("start the sandbox: %w", err))
		h.reported(err, assignment)
		return
	}

	stopRenewing()
	switch {
	case build != nil:
		log.Info("started a sandbox that warms a base", "sandbox", id)
	case assignment.StartsSandboxOnly():
		log.Info("started a sandbox with no run; it restores its workspace and waits for runs", "sandbox", id)
	default:
		log.Info("started a sandbox", "sandbox", id)
	}

	h.placed(holding, id)
	ended := h.supervise(ctx, claiming, liveSandbox{
		id: id, sandboxID: assignment.SandboxID, runnerID: assignment.RunnerID, image: image, digest: ready.digest,
		sidecar: sidecar, started: time.Now(), base: build != nil, keepsWorkingCopy: workingCopy != nil,
	}, holding, time.Time{}, log)
	kept = ended.kept
	build.warmed(ended, starts)
}

type ended struct {
	kept    bool
	exited  bool
	code    int
	failure string
}

func (h *Host) supervise(
	ctx, claiming context.Context, live liveSandbox, holding *held, since time.Time, log *slog.Logger,
) (end ended) {
	id := live.id
	if live.runnerID != "" {
		h.track(id, live.runnerID)
	}
	defer func() {
		if !end.kept {
			h.untrack(id)
			h.destroy(id)
		}
	}()

	watching, stopWatching := context.WithCancel(context.WithoutCancel(ctx))
	defer stopWatching()

	followed, output := make(chan struct{}), &echo{log: log}
	go func() {
		defer close(followed)
		if err := h.engine.Follow(watching, id, since, output); err != nil && watching.Err() == nil {
			log.Warn("stopped following the sandbox", "error", err)
		}
	}()

	exited := make(chan int, 1)
	go func() { exited <- h.waited(watching, id, log) }()
	gone := make(chan struct{})

	var timeout <-chan time.Time
	broken := make(chan error, 1)
	delivered, stopTaking := make(chan struct{}), func() {}
	switch {
	case live.base:
		close(delivered)
	case live.sandboxID != "":
		delivering, stopDelivering := context.WithCancel(ctx)
		var taking context.Context
		taking, stopTaking = context.WithCancel(delivering)
		stopFollowingClaims := context.AfterFunc(claiming, stopTaking)
		defer func() {
			stopFollowingClaims()
			stopDelivering()
			<-delivered
		}()
		go func() {
			defer close(delivered)
			if err := h.nextRuns(taking, delivering, live, gone, log); err != nil {
				broken <- err
			}
		}()
	default:
		close(delivered)
		timer := time.NewTimer(h.now().RunTimeout - time.Since(live.started))
		defer timer.Stop()
		timeout = timer.C
	}

	drain := func() {
		drained := time.NewTimer(drainBudget)
		defer drained.Stop()
		select {
		case <-followed:
		case <-drained.C:
		}
	}
	finished := func(code int) ended {
		close(gone)
		drain()
		log.Info("the sandbox finished", "exit", code)
		return ended{exited: true, code: code, failure: output.lastFailure()}
	}

	select {
	case code := <-exited:
		return finished(code)
	case <-timeout:
		log.Warn("the sandbox ran past its time", "timeout", h.now().RunTimeout)
	case err := <-broken:
		log.Warn("the sandbox stops, because a run could not be delivered into it", "error", err)
	case <-holding.draining():
		log.Info("the control plane drains the sandbox")
	case <-ctx.Done():
		log.Info("the host is stopping, so is the sandbox")
	case <-h.handover:
		if live.base {
			log.Info("the host restarts, so the base it builds stops")
			break
		}
		stopTaking()
		select {
		case <-delivered:
		case code := <-exited:
			return finished(code)
		}
		select {
		case err := <-broken:
			log.Warn("the sandbox stops, because a run could not be delivered into it", "error", err)
		default:
			drained := false
			h.departure.count(0, 1)
			defer h.departure.count(0, -1)
			select {
			case <-h.departure.decided:
			case code := <-exited:
				return finished(code)
			case <-holding.draining():
				drained = true
			case <-ctx.Done():
			}
			if h.current() == hostHandedOver {
				log.Info("the host restarts, and leaves the sandbox running for the restarted host", "sandbox", id)
				return ended{kept: true}
			}
			if drained {
				log.Info("the control plane drains the sandbox")
			} else {
				log.Info("the host does not hand over after all, so the sandbox stops")
			}
		}
	}
	close(gone)

	grace := live.stopGrace()
	stopping, cancelStop := context.WithTimeout(context.WithoutCancel(ctx), grace+10*time.Second)
	defer cancelStop()
	if err := h.engine.Stop(stopping, id, grace); err != nil {
		log.Warn("could not stop the sandbox", "error", err)
	}
	drain()
	return ended{}
}

func nameOf(assignment protocol.Assignment) string {
	if assignment.RunnerID != "" {
		return assignment.RunnerID
	}
	return "sandbox-" + assignment.SandboxID
}

type liveSandbox struct {
	id        string
	sandboxID string
	runnerID  string
	image     string
	digest    string
	sidecar   *egressSidecar
	started   time.Time
	base      bool
	// keepsWorkingCopy is set when the host keeps the sandbox's workspace in a store of its working copy hook.
	keepsWorkingCopy bool
}

func (l liveSandbox) stopGrace() time.Duration {
	if l.keepsWorkingCopy {
		return snapshotGrace
	}
	return stopGrace
}

func (h *Host) nextRuns(
	taking, delivering context.Context, live liveSandbox, gone <-chan struct{}, log *slog.Logger,
) error {
	backoff := retryFloor

	for {
		claimedAt := time.Now()
		trace := telemetry.NewTrace()
		next, err := h.pool.Claim(telemetry.WithTrace(taking, trace), protocol.HostClaim{
			Image: live.image, Sandbox: live.sandboxID, SandboxDigest: live.digest,
		})
		switch {
		case taking.Err() != nil:
			return nil
		case final(err):
			return err
		case err != nil:
			log.Warn("could not claim the next run for the sandbox", "error", err, "retryIn", backoff)
			if !sleep(taking, jitter(backoff)) {
				return nil
			}
			backoff = min(backoff*2, retryCeiling)
			continue
		case next == nil:
			if time.Since(claimedAt) < quickAnswer && !sleep(taking, jitter(retryFloor)) {
				return nil
			}
			continue
		}

		backoff = retryFloor
		if err := h.deliver(telemetry.WithTrace(delivering, trace), live, *next, gone, log); err != nil {
			return err
		}
	}
}

func (h *Host) deliver(
	ctx context.Context, live liveSandbox, assignment protocol.Assignment, gone <-chan struct{}, log *slog.Logger,
) error {
	log = log.With("runner", assignment.RunnerID)
	if run := assignment.Work.Run; run != nil {
		log = log.With("run", run.ID)
	}

	client, err := h.pool.ForRun(assignment)
	if err != nil {
		h.reported(err, assignment)
		return fmt.Errorf("act for the runner of the next run: %w", err)
	}

	if !assignment.Reused || assignment.SandboxID != live.sandboxID {
		err := fmt.Errorf("the claim for sandbox %s assigned work for sandbox %q", live.sandboxID, assignment.SandboxID)
		h.reported(err, assignment)
		h.failWork(ctx, assignment, client, "The run was assigned to the wrong sandbox.", log)
		return err
	}

	stopRenewing, _ := h.renewingLease(ctx, assignment, client, log)
	defer stopRenewing()

	if run := assignment.Work.Run; run != nil {
		if err := client.RecordImage(ctx, run.ID, live.digest); err != nil {
			log.Warn("could not record the image the run starts from", "image", live.digest, "error", err)
		}
	}

	failed := func(err error) error {
		h.reported(err, assignment)
		h.failWork(ctx, assignment, client, fmt.Sprintf("The run couldn't be delivered into its sandbox. Error: %v", err), log)
		return err
	}

	if err := live.sidecar.rekey(ctx, assignment.EgressToken, assignment.RunnerID); err != nil {
		return failed(fmt.Errorf("re-key the sandbox's egress: %w", err))
	}
	if err := h.engine.Put(ctx, live.id, live.sidecar.authorityFile()); err != nil {
		return failed(fmt.Errorf("hand the sandbox its egress authority: %w", err))
	}

	inSandbox := assignment
	inSandbox.EgressToken = ""
	body, err := json.Marshal(inSandbox)
	if err != nil {
		return failed(fmt.Errorf("encode the assignment: %w", err))
	}
	if err := h.engine.Put(ctx, live.id, sandbox.File{Path: AssignmentPath, Mode: 0o400, Body: body}); err != nil {
		return failed(fmt.Errorf("hand the sandbox its assignment: %w", err))
	}

	h.track(live.id, assignment.RunnerID)
	log.Info("delivered the next run into the sandbox", "sandbox", live.id)

	return h.handedOver(ctx, live.id, gone, log)
}

func (h *Host) handedOver(ctx context.Context, id string, gone <-chan struct{}, log *slog.Logger) error {
	every := h.opts.LeaseEvery
	if every <= 0 {
		every = leaseEvery
	}
	signalAgain := time.NewTicker(every)
	defer signalAgain.Stop()
	check := time.NewTicker(min(every, deliverCheck))
	defer check.Stop()
	limit := time.NewTimer(deliverWait)
	defer limit.Stop()

	signal := func() {
		if err := h.engine.Signal(ctx, id, "SIGUSR1"); err != nil && ctx.Err() == nil {
			log.Warn("could not signal the sandbox", "error", err)
		}
	}
	signal()

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-gone:
			return nil
		case <-limit.C:
			return fmt.Errorf("the runner did not take its assignment within %s", deliverWait)
		case <-signalAgain.C:
			signal()
		case <-check.C:
			if _, err := h.engine.Read(ctx, id, AssignmentPath); errors.Is(err, os.ErrNotExist) {
				return nil
			}
		}
	}
}

func (h *Host) readied(
	ctx context.Context, image string, assignment protocol.Assignment, client RunClient, log *slog.Logger,
) (examined, error) {
	h.mu.Lock()
	each, ok := h.served[image]
	h.mu.Unlock()
	if !ok {
		each = &served{image: image}
	}

	before, _ := h.servedAs(image)
	ready, err := h.examine(ctx, each)
	if ctx.Err() != nil {
		log.Info("the host is stopping, so the work is left to be claimed again")
		return examined{}, errHostStopping
	}

	reason := ""
	switch {
	case err != nil:
		reason = fmt.Sprintf("Runner image %s can't be pulled. Error: %v", image, err)
	case ready.unavailableReason != "":
		reason = fmt.Sprintf("Runner image %s is unavailable. %s", image, ready.unavailableReason)
	case assignment.Work.Run != nil && assignment.Work.Run.Harness != "" && !ready.hasHarness(assignment.Work.Run.Harness):
		reason = fmt.Sprintf("Runner image %s no longer has the %s harness.", ready.digest, assignment.Work.Run.Harness)
	}

	if ok && (ready.id != before.id || ready.unavailableReason != before.unavailableReason) {
		if _, err := h.sendHeartbeat(ctx); err != nil {
			log.Warn("could not report what it serves", "error", err)
		}
	}

	if reason != "" {
		log.Warn("failed the work it could not start", "reason", reason)
		h.failWork(ctx, assignment, client, reason, log)
		return examined{}, errors.New(reason)
	}

	if run := assignment.Work.Run; run != nil {
		if err := client.RecordImage(ctx, run.ID, ready.digest); err != nil {
			log.Warn("could not record the image the run starts from", "image", ready.digest, "error", err)
		}
	}

	return ready, nil
}

func (h *Host) renewingLease(
	ctx context.Context, assignment protocol.Assignment, client RunClient, log *slog.Logger,
) (release func(), stopRequested func() bool) {
	renew := renewal(assignment.Work, client)
	if renew == nil {
		return func() {}, func() bool { return false }
	}

	every := h.opts.LeaseEvery
	if every <= 0 {
		every = leaseEvery
	}

	renewing, stop := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	var stopped atomic.Bool

	go func() {
		defer close(done)
		ticker := time.NewTicker(every)
		defer ticker.Stop()

		for {
			select {
			case <-renewing.Done():
				return
			case <-ticker.C:
				stop, err := renew(renewing)
				switch {
				case err == nil && stop:
					log.Info("a stop was requested while the sandbox starts")
					stopped.Store(true)
					return
				case err != nil && renewing.Err() == nil:
					log.Warn("could not renew the lease while the sandbox starts", "error", err)
				}
			}
		}
	}()

	release = func() {
		stop()
		<-done
	}

	return release, stopped.Load
}

func renewal(work protocol.ClaimResponse, client RunClient) func(context.Context) (bool, error) {
	switch {
	case work.Run != nil:
		return func(ctx context.Context) (bool, error) {
			// A run with a request to stop still starts. Only its runner can say that it stopped.
			_, err := client.RenewLease(ctx, work.Run.ID)
			return false, err
		}
	case work.Check != nil:
		return func(ctx context.Context) (bool, error) {
			stop, err := client.RenewCheckLease(ctx, work.Check.StackID, work.Check.Recheck)
			if control.CheckLeaseLost(err) {
				return true, nil
			}
			return stop, err
		}
	case work.Diff != nil:
		return func(ctx context.Context) (bool, error) {
			stop, err := client.RenewPushDiffLease(ctx, work.Diff.DiffID)
			if control.CheckLeaseLost(err) {
				return true, nil
			}
			return stop, err
		}
	}

	return nil
}

func (h *Host) reported(err error, assignment protocol.Assignment) {
	tags := telemetry.Tags{"host": h.opts.HostID, "workspace": h.workspace, "runner": assignment.RunnerID}
	if run := assignment.Work.Run; run != nil {
		tags["run"] = run.ID
	}
	if check := assignment.Work.Check; check != nil {
		tags["stack"] = check.StackID
	}
	if diff := assignment.Work.Diff; diff != nil {
		tags["diff"] = diff.DiffID
	}
	telemetry.Report(err, tags)
}

func (h *Host) failWork(ctx context.Context, assignment protocol.Assignment, client RunClient, reason string, log *slog.Logger) {
	telling, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()

	var err error
	switch work := assignment.Work; {
	case work.Run != nil:
		err = client.Complete(telling, work.Run.ID, protocol.Completion{Outcome: protocol.CompletionSetupFailed, ExitCode: protocol.NotRun, Message: reason})
	case work.Check != nil:
		err = client.RecordChangeStackCheck(telling, work.Check.StackID, work.Check.Recheck, protocol.StackCheckResult{
			Skipped: &protocol.SkippedCheck{Code: protocol.SkipNoImage, Detail: reason},
		})
	case work.Diff != nil:
		err = client.FailPushDiff(telling, work.Diff.DiffID, reason)
	}
	if err != nil {
		log.Error("could not say why the work did not start", "error", err)
	}
}

func (h *Host) waited(ctx context.Context, id string, log *slog.Logger) int {
	for {
		code, err := h.engine.Wait(ctx, id)
		if err == nil || ctx.Err() != nil {
			return code
		}
		if errors.Is(err, sandbox.ErrGone) {
			log.Warn("the sandbox is gone from the engine", "error", err)
			return code
		}

		log.Warn("lost track of the sandbox, waiting on it again", "error", err)
		if !sleep(ctx, retryFloor) {
			return code
		}
	}
}

func (h *Host) mountMirrors(ctx context.Context, assignment protocol.Assignment, log *slog.Logger) []sandbox.Mount {
	if h.mirrors == nil || h.workspace == "" {
		return nil
	}

	if warm := assignment.Work.Warm; warm != nil {
		return h.warmMirrors(*warm)
	}

	subject, repositories := proxiedRepositories(assignment.Work)

	budget, cancel := context.WithTimeout(ctx, mirrorWait)
	defer cancel()

	type mirrorDir struct{ repository, dir string }
	found := make(chan mirrorDir, len(repositories))
	for _, repository := range repositories {
		go func() {
			dir, _ := h.mirrored(ctx, budget, subject, repository, assignment.Token, log)
			found <- mirrorDir{repository, dir}
		}()
	}

	var mounts []sandbox.Mount
	for range repositories {
		if each := <-found; each.dir != "" {
			mounts = append(mounts, sandbox.Mount{
				Source: each.dir, Target: MirrorRoot + "/" + each.repository + ".git", ReadOnly: true,
			})
		}
	}
	slices.SortFunc(mounts, func(a, b sandbox.Mount) int { return strings.Compare(a.Target, b.Target) })

	return mounts
}

func (h *Host) mirrored(ctx, budget context.Context, subject, repository, token string, log *slog.Logger) (string, bool) {
	remote, err := url.JoinPath(h.opts.ControlURL, "api", "git", subject, repository)
	if err != nil {
		return "", false
	}

	refreshing, cancel := context.WithTimeout(ctx, mirrorLongest)
	refreshed := make(chan string, 1)

	h.refreshes.Go(func() {
		defer cancel()
		dir, err := h.mirrors.Refresh(refreshing, mirror.Fetch{
			Workspace: h.workspace, Repository: repository, Remote: remote, Headers: []string{"Authorization: Bearer " + token},
		})
		if err != nil {
			log.Warn("could not bring the mirror up to date", "repository", repository, "error", err)
			close(refreshed)
			return
		}
		refreshed <- dir
	})

	if dir, ok := h.mirrors.Dir(h.workspace, repository); ok {
		return dir, true
	}

	select {
	case dir, ok := <-refreshed:
		return dir, ok
	case <-budget.Done():
		if ctx.Err() == nil {
			log.Info("the first mirror is still cloning, so this run clones on its own", "repository", repository)
		}
	}

	return "", false
}

func (h *Host) warmMirrors(warm protocol.WarmSandbox) []sandbox.Mount {
	var mounts []sandbox.Mount
	for _, checkout := range warm.Checkouts {
		if dir, ok := h.mirrors.Dir(h.workspace, checkout.Path); ok {
			mounts = append(mounts, sandbox.Mount{
				Source: dir, Target: MirrorRoot + "/" + checkout.Path + ".git", ReadOnly: true,
			})
		}
	}
	slices.SortFunc(mounts, func(a, b sandbox.Mount) int { return strings.Compare(a.Target, b.Target) })

	return mounts
}

func proxiedRepositories(work protocol.ClaimResponse) (string, []string) {
	switch {
	case work.Run != nil:
		var repositories []string
		for _, checkout := range work.Run.Spec.Checkouts {
			if checkout.Remote == protocol.RemoteViaGitProxy {
				repositories = append(repositories, checkout.Path)
			}
		}
		return work.Run.ID, repositories
	case work.Check != nil:
		return work.Check.StackID, []string{work.Check.Repository}
	case work.Diff != nil:
		return work.Diff.DiffID, []string{work.Diff.Repository}
	default:
		return "", nil
	}
}

func (h *Host) destroy(id string) {
	if id == "" {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), cleanupBudget)
	defer cancel()

	if err := h.engine.Destroy(ctx, id); err != nil {
		h.log.Error("could not destroy a sandbox; the next start destroys it", "sandbox", id, "error", err)
	}
}

func (h *Host) track(id, runner string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.running[id] = runner
}

func (h *Host) untrack(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.running, id)
}

type held struct {
	sandboxID string
	phase     heldPhase
	container string
	drain     chan struct{}
}

func (each *held) draining() <-chan struct{} {
	if each == nil {
		return nil
	}
	return each.drain
}

func (each *held) advance(event heldEvent) error {
	next, err := nextHeld(each.phase, event)
	if err != nil {
		return err
	}
	each.phase = next
	return nil
}

func (each *held) drained() {
	if each.advance(draining) == nil {
		close(each.drain)
	}
}

func (h *Host) hold(sandboxID string) *held {
	if sandboxID == "" {
		return nil
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if earlier, ok := h.held[sandboxID]; ok {
		h.log.Warn("the sandbox was assigned again while its earlier container runs, so the earlier one drains", "sandboxId", sandboxID)
		earlier.drained()
	}
	each := &held{sandboxID: sandboxID, drain: make(chan struct{})}
	h.held[sandboxID] = each
	if h.phase == hostAbandoned {
		each.drained()
	}
	return each
}

func (h *Host) placed(each *held, container string) {
	if each == nil {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if each.advance(placing) == nil {
		each.container = container
	}
}

func (h *Host) openStream(ctx context.Context, asked protocol.TunnelStream) (io.ReadWriteCloser, error) {
	command, err := sandboxCommand(asked)
	if err != nil {
		return nil, err
	}
	sandboxID := asked.SandboxID

	waiting, cancel := context.WithTimeout(ctx, placeWait)
	defer cancel()

	for {
		container, held := h.containerOf(sandboxID)
		switch {
		case !held:
			return nil, fmt.Errorf("%w: %s", ErrNoSandbox, sandboxID)
		case container != "":
			return h.engine.Exec(ctx, container, command, &echo{log: h.log.With("sandboxId", sandboxID, "port", asked.Port)})
		}

		if !sleep(waiting, placePoll) {
			return nil, fmt.Errorf("%w: %s did not start in time", ErrNoSandbox, sandboxID)
		}
	}
}

func (h *Host) containerOf(sandboxID string) (string, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	each, ok := h.held[sandboxID]
	switch {
	case !ok:
		return "", false
	case each.phase == heldStarting:
		return "", true
	case each.phase == heldPlaced:
		return each.container, true
	default:
		return "", false
	}
}

// Each sandbox can write to this volume, so sandboxes of other workspaces must not mount it.
func (h *Host) editorServers() (string, bool) {
	if h.workspace == "" {
		return "", false
	}

	return "spotlight-editor-servers-" + volumeName(h.opts.HostID) + "-" + volumeName(h.workspace), true
}

func volumeName(part string) string {
	return strings.ToLower(strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.' {
			return r
		}
		return -1
	}, part))
}

func (h *Host) release(each *held) {
	if each == nil {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if err := each.advance(releasing); err != nil {
		h.log.Warn("could not release a held sandbox", "sandboxId", each.sandboxID, "error", err)
		return
	}
	if h.held[each.sandboxID] == each {
		delete(h.held, each.sandboxID)
	}
}

// No heartbeat reaches the control plane after this, so it cannot drain a sandbox that starts later.
func (h *Host) drainEvery() {
	h.mu.Lock()
	defer h.mu.Unlock()

	if err := h.advance(refused); err != nil {
		h.log.Warn("could not give up the host", "error", err)
	}
	for _, each := range h.held {
		each.drained()
	}
}

func (h *Host) drainAll(sandboxIDs []string) {
	h.mu.Lock()
	defer h.mu.Unlock()

	for _, id := range sandboxIDs {
		if each, ok := h.held[id]; ok {
			each.drained()
		}
	}
}

func retried(ctx context.Context, log *slog.Logger, failed string, try func() error) error {
	backoff := retryFloor

	for {
		err := try()
		if err == nil || ctx.Err() != nil || final(err) {
			return err
		}

		log.Warn(failed, "error", err, "retryIn", backoff)
		if !sleep(ctx, jitter(backoff)) {
			return ctx.Err()
		}
		backoff = min(backoff*2, retryCeiling)
	}
}

func jitter(d time.Duration) time.Duration {
	return d/2 + time.Duration(rand.Int64N(int64(d)))
}

func sleep(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()

	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}
