package serve_test

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	crand "crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"math/big"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"usespotlight.ai/data-plane/control"
	"usespotlight.ai/data-plane/host/internal/images"
	"usespotlight.ai/data-plane/host/internal/mirror"
	"usespotlight.ai/data-plane/host/internal/sandbox"
	"usespotlight.ai/data-plane/host/internal/serve"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/telemetry"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

const leastRelease = "v0.3.0"

type fakeEngine struct {
	mu        sync.Mutex
	next      int
	started   map[string]sandbox.Spec
	exits     map[string]chan int
	destroyed []string
	stopped   []string
	graces    map[string]time.Duration
	left      []string
	found     []protocol.HarnessReport
	release   string
	runtimes  []string
	images    map[string]sandbox.Image
	pullTo    map[string]sandbox.Image
	pulls     []string
	auths     []string
	dangling  []sandbox.Image
	removed   []string
	untagged  []string
	failStart bool
	failProbe bool
	failPull  bool
	pullTakes time.Duration
	waitFails int
	starts    int
	probes    int

	egresses       map[string]sandbox.Spec
	networks       map[string]map[string]string
	unnetworked    []string
	leftNets       []string
	unnetworkFails map[string]int
	destroyFails   int
	sweeps         int
	egressMute     bool
	egressFails    bool
	callMute       bool
	// stopHangs keeps each stop of a sandbox waiting until it is closed.
	stopHangs chan struct{}

	put       map[string]map[string]sandbox.File
	signals   map[string][]string
	keepsFile bool
	says      string
	execs     map[string][][]string
	created   map[string]time.Time
	followed  map[string][]time.Time
}

func newEngine() *fakeEngine {
	return &fakeEngine{
		started:  map[string]sandbox.Spec{},
		exits:    map[string]chan int{},
		release:  leastRelease,
		runtimes: []string{"runc"},
		images:   map[string]sandbox.Image{egressImage: {ID: "sha256:egress"}},
		pullTo:   map[string]sandbox.Image{},

		egresses: map[string]sandbox.Spec{},
		networks: map[string]map[string]string{},
		put:      map[string]map[string]sandbox.File{},
		signals:  map[string][]string{},
		execs:    map[string][][]string{},
		created:  map[string]time.Time{},
		followed: map[string][]time.Time{},
	}
}

func (e *fakeEngine) Exec(_ context.Context, id string, command []string, _ io.Writer) (io.ReadWriteCloser, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if _, ok := e.started[id]; !ok || slices.Contains(e.destroyed, id) {
		return nil, sandbox.ErrGone
	}
	e.execs[id] = append(e.execs[id], command)
	ours, _ := net.Pipe()
	return ours, nil
}

func (e *fakeEngine) execsIn(id string) [][]string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.execs[id])
}

func (e *fakeEngine) Put(_ context.Context, id string, file sandbox.File) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	if e.put[id] == nil {
		e.put[id] = map[string]sandbox.File{}
	}
	e.put[id][file.Path] = file
	return nil
}

func (e *fakeEngine) Signal(_ context.Context, id, signal string) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	e.signals[id] = append(e.signals[id], signal)
	if signal == "SIGUSR1" && !e.keepsFile {
		delete(e.put[id], serve.AssignmentPath)
	}
	return nil
}

func (e *fakeEngine) putIn(id, path string) (sandbox.File, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	file, ok := e.put[id][path]
	return file, ok
}

func (e *fakeEngine) signalled(id string) []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.signals[id])
}

func (e *fakeEngine) liveEgressesOfSandbox(sandboxID string) []sandbox.Spec {
	e.mu.Lock()
	defer e.mu.Unlock()

	var live []sandbox.Spec
	for id, spec := range e.egresses {
		if spec.Labels[serve.LabelSandbox] == sandboxID && !slices.Contains(e.destroyed, id) {
			live = append(live, spec)
		}
	}
	return live
}

const egressImage = "egress:1"

func isEgress(spec sandbox.Spec) bool {
	return slices.Equal(spec.Entrypoint, []string{"spotlight", "egress"})
}

func imageAt(name, hex string) sandbox.Image {
	return sandbox.Image{ID: "sha256:" + hex, Digests: []string{name + "@sha256:" + hex}}
}

func (e *fakeEngine) Describe(context.Context) (string, error) { return "fake engine", nil }

func (e *fakeEngine) Runtimes(context.Context) ([]string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.runtimes), nil
}

func (e *fakeEngine) Inspect(_ context.Context, image string) (sandbox.Image, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if found, ok := e.images[image]; ok {
		return found, nil
	}
	for _, found := range e.images {
		if found.ID == image {
			return found, nil
		}
	}
	return sandbox.Image{}, sandbox.ErrNoImage
}

func (e *fakeEngine) Pull(_ context.Context, image, auth string) error {
	e.mu.Lock()
	takes := e.pullTakes
	e.mu.Unlock()
	time.Sleep(takes)

	e.mu.Lock()
	defer e.mu.Unlock()

	e.pulls = append(e.pulls, image)
	e.auths = append(e.auths, auth)
	if e.failPull {
		return errors.New("the registry is down")
	}

	pulled, ok := e.pullTo[image]
	if !ok {
		name, _, _ := strings.Cut(image, ":")
		pulled = imageAt(name, strings.Repeat("a", 64))
	}
	if before, ok := e.images[image]; ok && before.ID != pulled.ID && !e.referenced(before.ID, image) {
		e.dangling = append(e.dangling, sandbox.Image{ID: before.ID, Digests: before.Digests})
	}
	e.images[image] = pulled
	return nil
}

func (e *fakeEngine) referenced(id, except string) bool {
	for ref, each := range e.images {
		if ref != except && each.ID == id {
			return true
		}
	}
	return false
}

func (e *fakeEngine) Images(context.Context) ([]sandbox.Image, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	byID := map[string]*sandbox.Image{}
	var order []string
	for ref, each := range e.images {
		found, ok := byID[each.ID]
		if !ok {
			found = &sandbox.Image{ID: each.ID, Digests: slices.Clone(each.Digests)}
			byID[each.ID] = found
			order = append(order, each.ID)
		}
		if !strings.Contains(ref, "@") {
			found.Tags = append(found.Tags, ref)
		}
	}
	listed := slices.Clone(e.dangling)
	for _, id := range order {
		listed = append(listed, *byID[id])
	}
	return listed, nil
}

func (e *fakeEngine) Remove(_ context.Context, image string) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	id := image
	if each, ok := e.images[image]; ok {
		id = each.ID
	}
	if e.runsFrom(id) && (image == id || !e.referenced(id, image)) {
		return sandbox.ErrInUse
	}
	e.untagged = append(e.untagged, image)

	if image != id {
		delete(e.images, image)
		if !e.referenced(id, "") {
			e.dangling = append(e.dangling, sandbox.Image{ID: id})
		}
		return nil
	}
	for ref, each := range e.images {
		if each.ID == id {
			delete(e.images, ref)
		}
	}
	e.dangling = slices.DeleteFunc(e.dangling, func(each sandbox.Image) bool { return each.ID == id })
	e.removed = append(e.removed, id)
	return nil
}

func (e *fakeEngine) Used(_ context.Context, image string) (bool, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.runsFrom(image), nil
}

func (e *fakeEngine) runsFrom(id string) bool {
	for sandboxID, spec := range e.started {
		if spec.Image == id && !slices.Contains(e.destroyed, sandboxID) {
			return true
		}
	}
	return false
}

func (e *fakeEngine) imagesRemoved() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.removed)
}

func (e *fakeEngine) Start(_ context.Context, spec sandbox.Spec) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if isEgress(spec) {
		if e.egressFails {
			return "", errors.New("the egress image will not run")
		}
		e.next++
		id := fmt.Sprintf("egress_%d", e.next)
		e.egresses[id] = spec
		e.created[id] = time.Now()
		return id, nil
	}

	if len(spec.Args) > 0 {
		e.probes++
		if e.failProbe {
			return "", errors.New("the image will not run")
		}
	}
	if len(spec.Args) == 0 {
		e.starts++
		if e.failStart {
			return "", errors.New("no such image")
		}
	}

	e.next++
	id := fmt.Sprintf("sandbox_%d", e.next)
	e.started[id] = spec
	e.created[id] = time.Now()
	e.exits[id] = make(chan int, 1)
	if len(spec.Args) > 0 && spec.Args[0] == "harnesses" {
		e.exits[id] <- 0
	}

	return id, nil
}

func (e *fakeEngine) Follow(_ context.Context, id string, since time.Time, out io.Writer) error {
	e.mu.Lock()
	e.followed[id] = append(e.followed[id], since)
	spec := e.started[id]
	reported := protocol.Registration{Release: e.release, Harnesses: e.found}
	e.mu.Unlock()

	if len(spec.Args) > 0 && spec.Args[0] == "harnesses" {
		return json.NewEncoder(out).Encode(reported)
	}

	e.mu.Lock()
	says := e.says
	e.mu.Unlock()
	_, err := io.WriteString(out, says)
	return err
}

func (e *fakeEngine) Wait(ctx context.Context, id string) (int, error) {
	e.mu.Lock()
	exit := e.exits[id]
	if e.waitFails > 0 && len(e.started[id].Args) == 0 {
		e.waitFails--
		e.mu.Unlock()
		return -1, errors.New("the engine hung up")
	}
	e.mu.Unlock()

	select {
	case code := <-exit:
		exit <- code
		return code, nil
	case <-ctx.Done():
		return -1, ctx.Err()
	}
}

func (e *fakeEngine) Stop(_ context.Context, id string, grace time.Duration) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	e.stopped = append(e.stopped, id)
	if e.graces == nil {
		e.graces = map[string]time.Duration{}
	}
	e.graces[id] = grace
	if hangs := e.stopHangs; hangs != nil {
		e.mu.Unlock()
		<-hangs
		e.mu.Lock()
	}
	select {
	case e.exits[id] <- 143:
	default:
	}

	return nil
}

func (e *fakeEngine) Destroy(_ context.Context, id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	if _, egress := e.egresses[id]; egress && e.destroyFails > 0 {
		e.destroyFails--
		return errors.New("context deadline exceeded")
	}
	e.destroyed = append(e.destroyed, id)
	return nil
}

func (e *fakeEngine) Labelled(_ context.Context, key, value string) ([]sandbox.Container, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	var found []sandbox.Container
	for _, id := range e.left {
		found = append(found, sandbox.Container{ID: id})
	}
	for _, id := range slices.Sorted(maps.Keys(e.started)) {
		if spec := e.started[id]; spec.Labels[key] == value && !slices.Contains(e.destroyed, id) {
			found = append(found, sandbox.Container{
				ID: id, Labels: spec.Labels, Running: len(e.exits[id]) == 0, Created: e.created[id],
			})
		}
	}
	for _, id := range slices.Sorted(maps.Keys(e.egresses)) {
		if spec := e.egresses[id]; spec.Labels[key] == value && !slices.Contains(e.destroyed, id) {
			found = append(found, sandbox.Container{ID: id, Labels: spec.Labels, Running: true, Created: e.created[id]})
		}
	}
	return found, nil
}

func (e *fakeEngine) Read(_ context.Context, id, path string) ([]byte, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if file, ok := e.put[id][path]; ok {
		return file.Body, nil
	}

	spec, ok := e.egresses[id]
	if !ok || (e.egressMute && spec.Labels[serve.LabelRunner] != "") {
		return nil, os.ErrNotExist
	}
	if path == protocol.EgressConfigPath {
		return nil, os.ErrNotExist
	}
	for _, file := range spec.Files {
		if file.Path == path {
			return file.Body, nil
		}
	}
	if call := spec.Labels[serve.LabelCall]; call != "" {
		if e.callMute || path != protocol.EgressSendPath {
			return nil, os.ErrNotExist
		}
		return json.Marshal(protocol.HostCallResponse{Status: 200, Body: "c2VudA==", Ms: 7})
	}
	return authorityFor(id), nil
}

func authorityFor(id string) []byte {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), crand.Reader)
	template := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: id}, NotAfter: time.Now().Add(time.Hour)}
	der, _ := x509.CreateCertificate(crand.Reader, template, template, &key.PublicKey, key)
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
}

func (e *fakeEngine) Network(_ context.Context, name string, labels map[string]string) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	e.networks[name] = labels
	return name, nil
}

func (e *fakeEngine) Unnetwork(_ context.Context, id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()

	if e.unnetworkFails[id] > 0 {
		e.unnetworkFails[id]--
		return errors.New("context deadline exceeded")
	}
	if len(e.attachedTo(id)) > 0 {
		return errors.New("error while removing network: network has active endpoints")
	}
	e.unnetworked = append(e.unnetworked, id)
	return nil
}

func (e *fakeEngine) Networks(context.Context, string, string) ([]sandbox.Network, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	e.sweeps++
	var networks []sandbox.Network
	for _, name := range slices.Concat(slices.Sorted(maps.Keys(e.networks)), e.leftNets) {
		if !slices.Contains(e.unnetworked, name) {
			networks = append(networks, sandbox.Network{ID: name, Name: name})
		}
	}
	return networks, nil
}

func (e *fakeEngine) Attached(_ context.Context, network string) ([]string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	return e.attachedTo(network), nil
}

func (e *fakeEngine) attachedTo(network string) []string {
	var attached []string
	for _, id := range slices.Sorted(maps.Keys(e.egresses)) {
		if slices.Contains(e.destroyed, id) {
			continue
		}
		for _, join := range e.egresses[id].Joins {
			if join.Network == network {
				attached = append(attached, id)
			}
		}
	}
	return attached
}

func (e *fakeEngine) egressOf(runner string) (string, sandbox.Spec, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()

	for id, spec := range e.egresses {
		if spec.Labels[serve.LabelRunner] == runner {
			return id, spec, true
		}
	}
	return "", sandbox.Spec{}, false
}

func (e *fakeEngine) egressFor(call string) (string, sandbox.Spec, bool) {
	e.mu.Lock()
	defer e.mu.Unlock()

	for id, spec := range e.egresses {
		if spec.Labels[serve.LabelCall] == call {
			return id, spec, true
		}
	}
	return "", sandbox.Spec{}, false
}

func (e *fakeEngine) set(apply func(e *fakeEngine)) {
	e.mu.Lock()
	defer e.mu.Unlock()
	apply(e)
}

func (e *fakeEngine) finish(id string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.exits[id] <- 0
}

func (e *fakeEngine) workSandboxes() []string {
	e.mu.Lock()
	defer e.mu.Unlock()

	var ids []string
	for id, spec := range e.started {
		if len(spec.Args) == 0 {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids
}

func (e *fakeEngine) sandbox(id string) sandbox.Spec {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.started[id]
}

func (e *fakeEngine) wasDestroyed(id string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Contains(e.destroyed, id)
}

func (e *fakeEngine) pulled() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.pulls)
}

type runClient struct {
	mu         sync.Mutex
	renewed    []string
	renewedBy  map[string]int
	checksGone bool
	checkLost  error
	images     map[string]string
	completed  map[string]protocol.Completion
	checked    map[string]protocol.StackCheckResult
	diffsGone  bool
	diffFailed map[string]string
}

func (c *runClient) RenewLease(_ context.Context, runID string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.renewed = append(c.renewed, runID)
	return false, nil
}

func (c *runClient) RenewCheckLease(_ context.Context, stackID string, _ bool) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.renewed = append(c.renewed, stackID)
	return c.checksGone, c.checkLost
}

func (c *runClient) RenewPushDiffLease(_ context.Context, diffID string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.renewed = append(c.renewed, diffID)
	return c.diffsGone, nil
}

func (c *runClient) FailPushDiff(_ context.Context, diffID, reason string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.diffFailed[diffID] = reason
	return nil
}

func (c *runClient) failure(diffID string) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	reason, ok := c.diffFailed[diffID]
	return reason, ok
}

func (c *runClient) RecordImage(_ context.Context, runID, image string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.images[runID] = image
	return nil
}

func (c *runClient) Complete(_ context.Context, runID string, done protocol.Completion) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.completed[runID] = done
	if c.renewedBy == nil {
		c.renewedBy = map[string]int{}
	}
	c.renewedBy[runID] = len(c.renewed)
	return nil
}

func (c *runClient) RecordChangeStackCheck(_ context.Context, stackID string, _ bool, checked protocol.StackCheckResult) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checked[stackID] = checked
	return nil
}

func (c *runClient) imageOf(runID string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.images[runID]
}

func (c *runClient) completion(runID string) (protocol.Completion, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	done, ok := c.completed[runID]
	return done, ok
}

func (c *runClient) check(stackID string) (protocol.StackCheckResult, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	checked, ok := c.checked[stackID]
	return checked, ok
}

type pool struct {
	instant      bool
	claims       int
	traces       []string
	inUse        bool
	work         chan protocol.Assignment
	into         chan protocol.Assignment
	revoke       chan struct{}
	offered      chan protocol.HostClaim
	named        []string
	harnessKeys  []string
	minimum      string
	release      string
	unoffer      bool
	runClient    *runClient
	mu           sync.Mutex
	heartbeats   []protocol.HostHeartbeat
	drain        []string
	deregistered bool
	// signingOff, when set, sees the sign-off before the control plane has it.
	signingOff func(ctx context.Context)
	// stopping, when set, takes the place of the control plane's answer to a report that the host stops.
	stopping func(ctx context.Context) error
	// afterwards counts the reports that arrived once the host had signed off.
	afterwards int

	calls       chan protocol.HostCall
	revokeCalls chan struct{}
	responses   map[string]protocol.HostCallResponse

	workingCopies *protocol.WorkingCopyStore
	restores      *protocol.StoredArchive
	asked         []protocol.Assignment
	removals      protocol.SnapshotRemovals
	forgotten     []string
	baseReports   map[string]protocol.BaseBuildReport
	reporting     chan string
	reportsWait   chan struct{}
}

func newPool() *pool {
	return &pool{
		work:    make(chan protocol.Assignment, 8),
		into:    make(chan protocol.Assignment, 8),
		revoke:  make(chan struct{}),
		offered: make(chan protocol.HostClaim, 256),

		calls:       make(chan protocol.HostCall, 8),
		revokeCalls: make(chan struct{}),
		responses:   map[string]protocol.HostCallResponse{},
		runClient: &runClient{
			images:     map[string]string{},
			completed:  map[string]protocol.Completion{},
			checked:    map[string]protocol.StackCheckResult{},
			diffFailed: map[string]string{},
		},
	}
}

func (p *pool) Credential() (protocol.HostCredential, error) {
	return protocol.HostCredential{Authorization: "Bearer pool-token"}, nil
}

func (p *pool) Requirements(context.Context) (protocol.HostRequirements, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	return protocol.HostRequirements{
		Host:          protocol.HostRequirement{Release: p.release},
		Runner:        protocol.RunnerRequirement{Minimum: p.minimumOr()},
		Harnesses:     []protocol.HarnessProbe{{ID: "claude-code", Executable: "claude"}},
		Images:        slices.Clone(p.named),
		HarnessKeys:   slices.Clone(p.harnessKeys),
		WorkingCopies: p.workingCopies,
	}, nil
}

func (p *pool) WorkingCopyArchive(_ context.Context, assignment protocol.Assignment) (*protocol.StoredArchive, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.asked = append(p.asked, assignment)
	return p.restores, nil
}

func (p *pool) SnapshotRemovals(context.Context) (protocol.SnapshotRemovals, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.removals, nil
}

func (p *pool) ForgetSnapshotRemoval(_ context.Context, archiveID string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.forgotten = append(p.forgotten, archiveID)
	kept := p.removals.Removals[:0]
	for _, each := range p.removals.Removals {
		if each.ArchiveID != archiveID {
			kept = append(kept, each)
		}
	}
	p.removals.Removals = kept
	return nil
}

func (p *pool) ReportBaseBuild(_ context.Context, id string, report protocol.BaseBuildReport) error {
	if p.reporting != nil {
		p.reporting <- id
		<-p.reportsWait
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.baseReports == nil {
		p.baseReports = map[string]protocol.BaseBuildReport{}
	}
	p.baseReports[id] = report
	return nil
}

func (p *pool) baseReport(id string) (protocol.BaseBuildReport, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	report, ok := p.baseReports[id]
	return report, ok
}

func (p *pool) minimumOr() string {
	if p.minimum != "" {
		return p.minimum
	}
	return leastRelease
}

func (p *pool) need(release string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.minimum = release
}

func (p *pool) name(images ...string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.named = images
}

func (p *pool) Claim(ctx context.Context, offer protocol.HostClaim) (*protocol.Assignment, error) {
	p.mu.Lock()
	p.claims++
	if trace, ok := telemetry.TraceFrom(ctx); ok {
		p.traces = append(p.traces, trace.ID())
	}
	instant := p.instant
	unoffer := p.unoffer
	p.mu.Unlock()

	if unoffer {
		return nil, fmt.Errorf("claim: %w",
			&control.ResponseError{Status: 409, Reason: "image-unreported", Err: errors.New("unreported")})
	}

	if offer.Sandbox != "" {
		select {
		case p.offered <- offer:
		default:
		}
		select {
		case assignment := <-p.into:
			return &assignment, nil
		case <-time.After(20 * time.Millisecond):
			return nil, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}

	select {
	case p.offered <- offer:
	default:
	}

	if instant {
		select {
		case assignment := <-p.work:
			return &assignment, nil
		default:
			return nil, nil
		}
	}

	select {
	case assignment := <-p.work:
		return &assignment, nil
	case <-p.revoke:
		return nil, fmt.Errorf("claim: %w", control.ErrUnauthorized)
	case <-time.After(20 * time.Millisecond):
		return nil, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (p *pool) ClaimCall(ctx context.Context) (*protocol.HostCall, error) {
	select {
	case call := <-p.calls:
		return &call, nil
	case <-p.revokeCalls:
		return nil, fmt.Errorf("claim a call: %w", control.ErrUnauthorized)
	case <-time.After(20 * time.Millisecond):
		return nil, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (p *pool) RecordCallResponse(_ context.Context, id string, response protocol.HostCallResponse) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.responses[id] = response
	return nil
}

func (p *pool) responded(id string) (protocol.HostCallResponse, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	response, ok := p.responses[id]
	return response, ok
}

func (p *pool) Heartbeat(ctx context.Context, heartbeat protocol.HostHeartbeat) (protocol.HeartbeatResponse, error) {
	if err := ctx.Err(); err != nil {
		return protocol.HeartbeatResponse{}, err
	}
	p.mu.Lock()
	stopping := p.stopping
	p.mu.Unlock()
	if heartbeat.Stopping && stopping != nil {
		if err := stopping(ctx); err != nil {
			return protocol.HeartbeatResponse{}, err
		}
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	if p.deregistered {
		p.afterwards++
	}
	if p.inUse {
		return protocol.HeartbeatResponse{}, fmt.Errorf("send a heartbeat: %w",
			&control.ResponseError{Status: 409, Reason: "host-in-use", Err: errors.New("in use")})
	}
	p.heartbeats = append(p.heartbeats, heartbeat)
	return protocol.HeartbeatResponse{Workspace: "workspace_1", Drain: slices.Clone(p.drain)}, nil
}

func (p *pool) drainSandboxes(ids ...string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.drain = ids
}

func (p *pool) heartbeatsSent() []protocol.HostHeartbeat {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.heartbeats)
}

func (p *pool) stoppingReports() []protocol.HostHeartbeat {
	return slices.DeleteFunc(p.heartbeatsSent(), func(beat protocol.HostHeartbeat) bool { return !beat.Stopping })
}

func (p *pool) signedOff() (bool, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.deregistered, p.afterwards
}

func (p *pool) reportedSandboxes() []string {
	var ids []string
	for _, each := range p.lastHeartbeat().Sandboxes {
		ids = append(ids, each.ID)
	}
	return ids
}

func (p *pool) Deregister(ctx context.Context) error {
	if p.signingOff != nil {
		p.signingOff(ctx)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.deregistered = true
	return nil
}

func (p *pool) ForRun(protocol.Assignment) (serve.RunClient, error) {
	return p.runClient, nil
}

func (p *pool) lastHeartbeat() protocol.HostHeartbeat {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.heartbeats) == 0 {
		return protocol.HostHeartbeat{}
	}
	return p.heartbeats[len(p.heartbeats)-1]
}

func (p *pool) reported(image string) (protocol.HostImage, bool) {
	for _, each := range p.lastHeartbeat().Images {
		if each.Image == image {
			return each, true
		}
	}
	return protocol.HostImage{}, false
}

type registry struct{}

func (registry) For(image string) (string, error) { return "auth-for-" + image, nil }

func assignment(runner string) protocol.Assignment {
	return protocol.Assignment{
		RunnerID:    runner,
		Token:       "one-run-" + runner,
		EgressToken: "egress-" + runner,
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedRun, Run: &protocol.Run{
			ID: "run-" + runner, Harness: "claude-code",
		}},
	}
}

func allowed(t *testing.T, entries ...string) images.Allowed {
	t.Helper()

	parsed, err := images.Parse(entries, "runner:default")
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func options(t *testing.T) serve.Options {
	return serve.Options{
		HostID:       "host_1",
		Name:         "build-box",
		Images:       allowed(t, "runner:1"),
		Registry:     registry{},
		RefreshEvery: 50 * time.Millisecond,
		Capacity:     1,
		RunTimeout:   time.Minute,
		ControlURL:   "https://spotlight.test",
		SandboxURL:   "https://spotlight.test",
		SandboxEnv:   []string{"ANTHROPIC_API_KEY=sk-test"},
		Egress: serve.Egress{
			Image:        egressImage,
			Allow:        []string{"api.anthropic.com"},
			AllowPrivate: []string{"grafana.acme.internal"},
			Env:          []string{"ACME_REGION=eu-west-1"},
		},
	}
}

func harnessed() *fakeEngine {
	engine := newEngine()
	engine.found = []protocol.HarnessReport{{ID: "claude-code", Version: "2.1.0"}}
	return engine
}

func serving(t *testing.T, opts serve.Options, engine *fakeEngine, pool *pool) (context.CancelFunc, func() error) {
	return servingWithin(t, context.Background(), opts, engine, pool)
}

func servingWithin(t *testing.T, parent context.Context, opts serve.Options, engine *fakeEngine, pool *pool) (context.CancelFunc, func() error) {
	t.Helper()
	return servingFrom(t, parent, opts, engine, pool, nil)
}

func servingFrom(
	t *testing.T, parent context.Context, opts serve.Options, engine *fakeEngine, pool *pool, mirrors *mirror.Mirrors,
) (context.CancelFunc, func() error) {
	t.Helper()

	ctx, cancel := context.WithCancel(parent)
	done := make(chan struct{})
	var served error
	go func() {
		served = serve.New(opts, pool, engine, mirrors, quiet).Serve(ctx)
		close(done)
	}()

	stopped := func() error {
		select {
		case <-done:
			return served
		case <-time.After(5 * time.Second):
			t.Error("the host did not stop")
			return nil
		}
	}

	t.Cleanup(func() {
		cancel()
		stopped()
	})

	return cancel, stopped
}

func eventually(t *testing.T, what string, isTrue func() bool) {
	t.Helper()

	deadline := time.Now().Add(3 * time.Second)
	for !isTrue() {
		if time.Now().After(deadline) {
			t.Fatalf("never saw: %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestEveryPieceOfWorkGetsAFreshSandboxThatIsDestroyedAfterwards(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	pool.work <- assignment("runner_2")
	eventually(t, "two sandboxes", func() bool { return len(engine.workSandboxes()) == 2 })

	ids := engine.workSandboxes()
	for _, id := range ids {
		spec := engine.sandbox(id)

		if len(spec.Files) == 0 || spec.Files[0].Path != serve.AssignmentPath || spec.Files[0].Mode != 0o400 {
			t.Fatalf("%s got %+v", id, spec.Files)
		}
		var got protocol.Assignment
		if err := json.Unmarshal(spec.Files[0].Body, &got); err != nil || !strings.HasPrefix(got.Token, "one-run-") {
			t.Errorf("%s got %+v (%v)", id, got, err)
		}
		if !slices.Contains(spec.Env, "ANTHROPIC_API_KEY=spotlight-egress:ANTHROPIC_API_KEY") {
			t.Errorf("%s lacks the stand-in for the harness key: %v", id, spec.Env)
		}
		if spec.Labels[serve.LabelHost] != "host_1" {
			t.Errorf("%s is not labelled with its host: %v", id, spec.Labels)
		}
	}
	if engine.sandbox(ids[0]).Labels[serve.LabelRunner] == engine.sandbox(ids[1]).Labels[serve.LabelRunner] {
		t.Error("two runs shared a runner")
	}

	for _, id := range ids {
		engine.finish(id)
	}
	eventually(t, "both destroyed", func() bool {
		return engine.wasDestroyed(ids[0]) && engine.wasDestroyed(ids[1])
	})
}

func TestASandboxContinuesTheTraceOfItsClaim(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	id := engine.workSandboxes()[0]
	var continued string
	for _, entry := range engine.sandbox(id).Env {
		if value, ok := strings.CutPrefix(entry, telemetry.TraceparentVar+"="); ok {
			if trace, ok := telemetry.TraceOf(value); ok {
				continued = trace.ID()
			}
		}
	}
	pool.mu.Lock()
	claimed := slices.Clone(pool.traces)
	pool.mu.Unlock()
	if continued == "" || !slices.Contains(claimed, continued) {
		t.Errorf("the sandbox continues trace %q, not one of its claims %v", continued, claimed)
	}

	engine.finish(id)
	eventually(t, "destroyed", func() bool { return engine.wasDestroyed(id) })
}

func TestEverySandboxIsToldHowLongOneRunMayTake(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.RunTimeout = 90 * time.Second
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	id := engine.workSandboxes()[0]
	if spec := engine.sandbox(id); !slices.Contains(spec.Env, "SPOTLIGHT_RUN_TIMEOUT=1m30s") {
		t.Errorf("the sandbox did not get the run time limit: %v", spec.Env)
	}

	engine.finish(id)
	eventually(t, "destroyed", func() bool { return engine.wasDestroyed(id) })
}

func TestTakesNoMoreWorkThanItsCapacity(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	pool.work <- assignment("runner_2")
	eventually(t, "one sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	time.Sleep(100 * time.Millisecond)
	if got := len(engine.workSandboxes()); got != 1 {
		t.Fatalf("started %d sandboxes with room for one", got)
	}

	engine.finish(engine.workSandboxes()[0])
	eventually(t, "the second sandbox", func() bool { return len(engine.workSandboxes()) == 2 })
}

func TestDestroysWhatACrashedHostLeftBehindBeforeTakingWork(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.left = []string{"orphan_1"}
	serving(t, options(t), engine, pool)

	eventually(t, "the orphan destroyed", func() bool { return engine.wasDestroyed("orphan_1") })
}

func TestStoppingTheHostStopsAndDestroysItsSandboxes(t *testing.T) {
	engine, pool := harnessed(), newPool()
	cancel, stopped := serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	cancel()
	if err := stopped(); err != nil {
		t.Fatalf("serve: %v", err)
	}

	if !slices.Contains(engine.stopped, id) || !engine.wasDestroyed(id) {
		t.Errorf("stopped %v, destroyed %v", engine.stopped, engine.destroyed)
	}
	if !pool.deregistered {
		t.Error("never deregistered")
	}
}

func TestAStoppedHostSaysSoAtOnceWhileItsSandboxesStillStop(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.stopHangs = make(chan struct{})
	release := sync.OnceFunc(func() { close(engine.stopHangs) })
	cancel, stopped := serving(t, options(t), engine, pool)
	t.Cleanup(release)

	pool.work <- inSandbox("runner_1", "sandbox_a")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	cancel()
	eventually(t, "the host says it stops", func() bool { return len(pool.stoppingReports()) > 0 })
	if beat := pool.stoppingReports()[0]; len(beat.Sandboxes) != 1 || beat.Sandboxes[0].ID != "sandbox_a" {
		t.Errorf("it reported the sandboxes %+v while sandbox_a still stops", beat.Sandboxes)
	}
	if off, _ := pool.signedOff(); off {
		t.Error("the host signed off before its sandbox had stopped")
	}

	release()
	if err := stopped(); err != nil {
		t.Fatalf("serve: %v", err)
	}
	if off, afterwards := pool.signedOff(); !off || afterwards != 0 {
		t.Errorf("signed off: %t, with %d reports after it", off, afterwards)
	}
	if reports := pool.stoppingReports(); len(reports) != 1 {
		t.Errorf("said %d times that it stops", len(reports))
	}
}

func TestAStoppingHostKeepsSayingSoUntilItsSandboxesAreGone(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.stopHangs = make(chan struct{})
	release := sync.OnceFunc(func() { close(engine.stopHangs) })
	opts := options(t)
	opts.HeartbeatEvery = 10 * time.Millisecond
	cancel, stopped := serving(t, opts, engine, pool)
	t.Cleanup(release)

	pool.work <- inSandbox("runner_1", "sandbox_a")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	cancel()
	eventually(t, "the host says again and again that it stops", func() bool { return len(pool.stoppingReports()) >= 4 })
	for _, beat := range pool.stoppingReports()[:4] {
		if len(beat.Sandboxes) != 1 || beat.Sandboxes[0].ID != "sandbox_a" {
			t.Errorf("it reported the sandboxes %+v while sandbox_a still stops", beat.Sandboxes)
		}
	}

	release()
	if err := stopped(); err != nil {
		t.Fatalf("serve: %v", err)
	}
	time.Sleep(50 * time.Millisecond)
	if off, afterwards := pool.signedOff(); !off || afterwards != 0 {
		t.Errorf("signed off: %t, with %d reports after it", off, afterwards)
	}
}

func TestAStoppingHostSaysNoMoreOnceItIsRefused(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.stopHangs = make(chan struct{})
	release := sync.OnceFunc(func() { close(engine.stopHangs) })
	var said atomic.Int64
	pool.stopping = func(context.Context) error {
		said.Add(1)
		return control.ErrUnauthorized
	}
	opts := options(t)
	opts.HeartbeatEvery = 10 * time.Millisecond
	cancel, stopped := serving(t, opts, engine, pool)
	t.Cleanup(release)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	cancel()
	eventually(t, "the host says it stops", func() bool { return said.Load() > 0 })
	time.Sleep(100 * time.Millisecond)
	if times := said.Load(); times != 1 {
		t.Errorf("said %d times that it stops, though Spotlight refused it", times)
	}

	release()
	if err := stopped(); err != nil {
		t.Fatalf("serve: %v", err)
	}
}

func TestAReportOfTheStopThatHangsHoldsUpOnlyTheSignOff(t *testing.T) {
	for _, tc := range []struct {
		name   string
		answer error
	}{
		{name: "it arrives late"},
		{name: "it is given up", answer: context.DeadlineExceeded},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine, pool := harnessed(), newPool()
			answered, limits := make(chan struct{}), make(chan time.Duration, 1)
			answer := sync.OnceFunc(func() { close(answered) })
			pool.stopping = func(ctx context.Context) error {
				limit := time.Duration(0)
				if deadline, ok := ctx.Deadline(); ok {
					limit = time.Until(deadline)
				}
				limits <- limit
				<-answered
				return tc.answer
			}
			cancel, stopped := serving(t, options(t), engine, pool)
			t.Cleanup(answer)

			pool.work <- assignment("runner_1")
			eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
			id := engine.workSandboxes()[0]

			cancel()
			select {
			case limit := <-limits:
				if limit <= 0 || limit > 5*time.Second {
					t.Errorf("the report may take %s", limit)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("the host never said that it stops")
			}
			eventually(t, "the sandbox gone though the report hangs", func() bool { return engine.wasDestroyed(id) })
			time.Sleep(50 * time.Millisecond)
			if off, _ := pool.signedOff(); off {
				t.Error("the host signed off while its report was still on its way, which would bring it back")
			}

			answer()
			if err := stopped(); err != nil {
				t.Fatalf("serve: %v", err)
			}
			if off, afterwards := pool.signedOff(); !off || afterwards != 0 {
				t.Errorf("signed off: %t, with %d reports after it", off, afterwards)
			}
		})
	}
}

func TestAHostThatWaitsToRestartSaysItStopsAgainWhenItIsStopped(t *testing.T) {
	engine, pool := harnessed(), newPool()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	host := serve.New(options(t), pool, engine, nil, quiet)
	done := make(chan error, 1)
	go func() { done <- host.Serve(ctx) }()

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	host.Restart()
	eventually(t, "the host says it restarts", func() bool { return len(pool.stoppingReports()) == 1 })

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("a stopped host ended with %v, so it would start again", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the host did not stop")
	}
	if reports := pool.stoppingReports(); len(reports) != 2 {
		t.Errorf("said %d times that it stops", len(reports))
	}
	if off, afterwards := pool.signedOff(); !off || afterwards != 0 {
		t.Errorf("signed off: %t, with %d reports after it", off, afterwards)
	}
}

func TestAHostStoppedWhileItSignsOffToRestartDoesNotStartAgain(t *testing.T) {
	pool := newPool()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	pool.signingOff = func(context.Context) { cancel() }
	host := serve.New(options(t), pool, harnessed(), nil, quiet)
	done := make(chan error, 1)
	go func() { done <- host.Serve(ctx) }()
	eventually(t, "the host serves", func() bool { return len(pool.heartbeatsSent()) > 0 })

	host.Restart()
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("a stopped host ended with %v, so it would start again", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the host did not stop")
	}
}

// docker stop kills a host after ten seconds.
func TestAnIdleHostHasGoneWithinTenSecondsWhenSpotlightDoesNotAnswer(t *testing.T) {
	pool := newPool()
	pool.stopping = func(context.Context) error {
		time.Sleep(1200 * time.Millisecond)
		return context.DeadlineExceeded
	}
	var until time.Time
	pool.signingOff = func(ctx context.Context) { until, _ = ctx.Deadline() }
	cancel, stopped := serving(t, options(t), harnessed(), pool)
	eventually(t, "the host serves", func() bool { return len(pool.heartbeatsSent()) > 0 })

	told := time.Now()
	cancel()
	if err := stopped(); err != nil {
		t.Fatalf("serve: %v", err)
	}
	if goodbye := until.Sub(told); goodbye <= 5*time.Second || goodbye > 9500*time.Millisecond {
		t.Errorf("the goodbye may take %s", goodbye)
	}
}

func TestASandboxThatRunsPastItsTimeIsStoppedAndDestroyed(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.RunTimeout = 50 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	eventually(t, "destroyed after its time", func() bool { return engine.wasDestroyed(id) })
	if !slices.Contains(engine.stopped, id) {
		t.Errorf("destroyed without being stopped: %v", engine.stopped)
	}
}

func TestARunWhoseSandboxFinishesInTimeIsLeftToItsRunnerToReport(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	engine.finish(id)

	eventually(t, "destroyed once finished", func() bool { return engine.wasDestroyed(id) })
	if done, ok := pool.runClient.completion("run-runner_1"); ok {
		t.Errorf("the host reported the run itself: %+v", done)
	}
}

func inSandbox(runner, sandboxID string) protocol.Assignment {
	each := assignment(runner)
	each.SandboxID = sandboxID
	return each
}

func TestLabelsAndReportsEachRunsSandboxUntilItsContainerIsGone(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	serving(t, opts, engine, pool)

	pool.work <- inSandbox("runner_1", "sandbox_a")
	pool.work <- inSandbox("runner_2", "sandbox_b")
	eventually(t, "two sandboxes", func() bool { return len(engine.workSandboxes()) == 2 })
	eventually(t, "both sandboxes reported", func() bool {
		return slices.Equal(pool.reportedSandboxes(), []string{"sandbox_a", "sandbox_b"})
	})

	labelled := map[string]string{}
	for _, id := range engine.workSandboxes() {
		labelled[engine.sandbox(id).Labels[serve.LabelSandbox]] = id
	}
	if labelled["sandbox_a"] == "" || labelled["sandbox_b"] == "" {
		t.Fatalf("containers are not labelled with their sandboxes: %v", labelled)
	}

	engine.finish(labelled["sandbox_a"])
	eventually(t, "the finished sandbox no longer reported", func() bool {
		return engine.wasDestroyed(labelled["sandbox_a"]) &&
			slices.Equal(pool.reportedSandboxes(), []string{"sandbox_b"})
	})
}

func reused(runner, sandboxID string) protocol.Assignment {
	each := inSandbox(runner, sandboxID)
	each.Reused = true
	return each
}

func liveSandbox(t *testing.T, engine *fakeEngine, pool *pool, opts serve.Options) string {
	t.Helper()

	serving(t, opts, engine, pool)
	pool.work <- inSandbox("runner_1", "sandbox_a")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	return engine.workSandboxes()[0]
}

func egressTokenOf(t *testing.T, egress sandbox.Spec) protocol.EgressConfig {
	t.Helper()

	var config protocol.EgressConfig
	if len(egress.Files) == 0 || json.Unmarshal(egress.Files[0].Body, &config) != nil {
		t.Fatalf("egress got %+v", egress.Files)
	}
	return config
}

func TestDeliversTheNextRunIntoTheLiveSandbox(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.keepsFile = true
	opts := options(t)
	opts.LeaseEvery = 5 * time.Millisecond
	id := liveSandbox(t, engine, pool, opts)

	pool.into <- reused("runner_2", "sandbox_a")
	eventually(t, "the next assignment in the sandbox", func() bool {
		_, ok := engine.putIn(id, serve.AssignmentPath)
		return ok
	})

	file, _ := engine.putIn(id, serve.AssignmentPath)
	var got protocol.Assignment
	if err := json.Unmarshal(file.Body, &got); err != nil || got.RunnerID != "runner_2" || got.Token != "one-run-runner_2" {
		t.Errorf("the sandbox got %s (%v)", file.Body, err)
	}
	if file.Mode != 0o400 || got.EgressToken != "" || strings.Contains(string(file.Body), "egress-runner_2") {
		t.Errorf("the sandbox got the egress credential or a readable file: %o %s", file.Mode, file.Body)
	}
	eventually(t, "the runner signalled", func() bool { return slices.Contains(engine.signalled(id), "SIGUSR1") })
	eventually(t, "the next run's runner reported", func() bool {
		return slices.Equal(pool.lastHeartbeat().Running, []string{"runner_2"})
	})
	if image := pool.runClient.imageOf("run-runner_2"); image == "" {
		t.Error("the next run did not record its image")
	}
	if len(engine.workSandboxes()) != 1 {
		t.Errorf("started %d containers for two runs of one sandbox", len(engine.workSandboxes()))
	}
}

func TestClaimsIntoALiveSandboxWithTheDigestItWasMadeFrom(t *testing.T) {
	engine, pool := harnessed(), newPool()
	id := liveSandbox(t, engine, pool, options(t))
	made := engine.sandbox(id).Labels[serve.LabelDigest]

	eventually(t, "a claim into the sandbox", func() bool {
		for len(pool.offered) > 0 {
			if offer := <-pool.offered; offer.Sandbox == "sandbox_a" {
				if offer.SandboxDigest != made || made != "runner@sha256:"+strings.Repeat("a", 64) {
					t.Fatalf("claimed into the sandbox made from %s with %+v", made, offer)
				}
				return true
			}
		}
		return false
	})
}

func TestReportsTheNewDigestOfATagRebuiltOnTheHost(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)
	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.Digest == "runner@sha256:"+strings.Repeat("a", 64)
	})

	rebuilt := sandbox.Image{ID: "sha256:" + strings.Repeat("c", 64)}
	engine.set(func(e *fakeEngine) { e.images["runner:1"] = rebuilt })

	eventually(t, "the rebuilt image reported", func() bool {
		each, _ := pool.reported("runner:1")
		return each.Digest == "runner@"+rebuilt.ID
	})
}

func TestRenewsTheNextRunsLeaseUntilTheRunnerTakesItsAssignment(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.keepsFile = true
	opts := options(t)
	opts.LeaseEvery = 5 * time.Millisecond
	id := liveSandbox(t, engine, pool, opts)

	pool.into <- reused("runner_2", "sandbox_a")
	renewals := func() int {
		pool.runClient.mu.Lock()
		defer pool.runClient.mu.Unlock()
		return len(slices.DeleteFunc(slices.Clone(pool.runClient.renewed), func(each string) bool { return each != "run-runner_2" }))
	}
	eventually(t, "the next run's lease renewed", func() bool { return renewals() >= 3 })
	if signals := engine.signalled(id); len(signals) < 2 {
		t.Errorf("signalled %v while the assignment waited", signals)
	}

	engine.set(func(e *fakeEngine) { delete(e.put[id], serve.AssignmentPath) })
	time.Sleep(30 * time.Millisecond)
	taken := renewals()
	time.Sleep(30 * time.Millisecond)
	if renewals() != taken {
		t.Error("the host still renews the lease after the runner took its assignment")
	}
}

func TestStopsRenewingSoonAfterTheRunnerTakesItsAssignment(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.LeaseEvery = 2 * time.Second
	id := liveSandbox(t, engine, pool, opts)
	handOvers := func() int {
		return len(slices.DeleteFunc(engine.signalled(id), func(each string) bool { return each != "SIGUSR1" }))
	}
	before := handOvers()

	pool.into <- reused("runner_2", "sandbox_a")
	pool.into <- reused("runner_3", "sandbox_a")
	deadline := time.Now().Add(time.Second)
	for handOvers() < before+2 {
		if time.Now().After(deadline) {
			t.Fatal("the host waited a lease interval before it saw the runner take its assignment")
		}
		time.Sleep(5 * time.Millisecond)
	}

	pool.runClient.mu.Lock()
	defer pool.runClient.mu.Unlock()
	if slices.Contains(pool.runClient.renewed, "run-runner_2") {
		t.Error("the host renewed the lease of a run whose runner took its assignment at once")
	}
}

func TestReKeysTheEgressForEachRunAndHandsTheSandboxItsAuthority(t *testing.T) {
	engine, pool := harnessed(), newPool()
	id := liveSandbox(t, engine, pool, options(t))
	firstEgress, first, _ := engine.egressOf("runner_1")
	before := egressTokenOf(t, first)

	pool.into <- reused("runner_2", "sandbox_a")
	eventually(t, "the egress re-keyed and labelled with the run's runner", func() bool {
		live := engine.liveEgressesOfSandbox("sandbox_a")
		return len(live) == 1 && egressTokenOf(t, live[0]).Token == "egress-runner_2" &&
			live[0].Labels[serve.LabelRunner] == "runner_2"
	})

	after := egressTokenOf(t, engine.liveEgressesOfSandbox("sandbox_a")[0])
	if after.Credential != before.Credential {
		t.Error("the re-keyed egress takes another proxy credential than the sandbox has")
	}
	if !engine.wasDestroyed(firstEgress) {
		t.Error("the last run's egress is still there")
	}
	eventually(t, "the sandbox got the new egress's authority", func() bool {
		_, ok := engine.putIn(id, serve.AuthorityPath)
		return ok
	})
	authority, _ := engine.putIn(id, serve.AuthorityPath)
	if !strings.Contains(string(authority.Body), "BEGIN CERTIFICATE") || authority.Mode != 0o644 {
		t.Errorf("the sandbox got %+v for the new egress's authority", authority)
	}
}

func TestAWorkSandboxClaimsNothingForItself(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	pool.into <- reused("runner_2", "sandbox_a")
	time.Sleep(100 * time.Millisecond)

	if len(pool.into) != 1 {
		t.Error("work with no sandbox claimed a run into one")
	}
}

func TestStopsTheSandboxAndFailsTheRunAssignedToAnotherSandbox(t *testing.T) {
	engine, pool := harnessed(), newPool()
	id := liveSandbox(t, engine, pool, options(t))

	pool.into <- reused("runner_2", "sandbox_b")

	eventually(t, "the run failed", func() bool {
		done, ok := pool.runClient.completion("run-runner_2")
		return ok && done.Outcome == protocol.CompletionSetupFailed
	})
	eventually(t, "the sandbox stopped", func() bool { return engine.wasDestroyed(id) })
}

type fakeTunnel struct {
	open chan func(ctx context.Context, asked protocol.TunnelStream) (io.ReadWriteCloser, error)
}

func (f fakeTunnel) Serve(ctx context.Context, open func(ctx context.Context, asked protocol.TunnelStream) (io.ReadWriteCloser, error)) {
	f.open <- open
	<-ctx.Done()
}

func TestOpensADialToTheAskedPortInALiveSandboxForAForward(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	tunnel := fakeTunnel{open: make(chan func(context.Context, protocol.TunnelStream) (io.ReadWriteCloser, error), 1)}
	opts.Tunnel = tunnel
	id := liveSandbox(t, engine, pool, opts)
	open := <-tunnel.open

	stream, err := open(context.Background(), protocol.TunnelStream{SandboxID: "sandbox_a", Port: 5173})
	if err != nil {
		t.Fatal(err)
	}
	stream.Close()
	if execs := engine.execsIn(id); len(execs) != 1 || !slices.Equal(execs[0], []string{"spotlight", "runner", "dial", "5173"}) {
		t.Errorf("ran %v", execs)
	}

	for _, port := range []int{-1, 65536} {
		if _, err := open(context.Background(), protocol.TunnelStream{SandboxID: "sandbox_a", Port: port}); !errors.Is(err, serve.ErrBadPort) {
			t.Errorf("port %d opened: %v", port, err)
		}
	}
	if execs := engine.execsIn(id); len(execs) != 1 {
		t.Errorf("ran %v", execs)
	}
}

func TestStartsAKeptServerOfTheAskedPortInALiveSandbox(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	tunnel := fakeTunnel{open: make(chan func(context.Context, protocol.TunnelStream) (io.ReadWriteCloser, error), 1)}
	opts.Tunnel = tunnel
	id := liveSandbox(t, engine, pool, opts)
	open := <-tunnel.open

	stream, err := open(context.Background(), protocol.TunnelStream{SandboxID: "sandbox_a", Port: 5173, Start: true})
	if err != nil {
		t.Fatal(err)
	}
	stream.Close()
	if execs := engine.execsIn(id); len(execs) != 1 || !slices.Equal(execs[0], []string{"spotlight", "runner", "start", "5173"}) {
		t.Errorf("ran %v", execs)
	}
}

func TestOpensSSHInALiveSandboxForTheTunnelAndKeepsEditorServersOnAVolumeOfItsWorkspace(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	tunnel := fakeTunnel{open: make(chan func(context.Context, protocol.TunnelStream) (io.ReadWriteCloser, error), 1)}
	opts.Tunnel = tunnel
	id := liveSandbox(t, engine, pool, opts)
	open := <-tunnel.open

	started := engine.sandbox(id)
	if !slices.Contains(started.Mounts, sandbox.Mount{
		Source: "spotlight-editor-servers-host_1-workspace_1", Target: protocol.SandboxEditorServers, Volume: true,
	}) {
		t.Errorf("mounted %+v", started.Mounts)
	}

	stream, err := open(context.Background(), protocol.TunnelStream{SandboxID: "sandbox_a"})
	if err != nil {
		t.Fatal(err)
	}
	stream.Close()
	if execs := engine.execsIn(id); len(execs) != 1 || !slices.Equal(execs[0], []string{"spotlight", "runner", "ssh"}) {
		t.Errorf("ran %v", execs)
	}

	if _, err := open(context.Background(), protocol.TunnelStream{SandboxID: "sandbox_other"}); !errors.Is(err, serve.ErrNoSandbox) {
		t.Errorf("opened a sandbox of another host: %v", err)
	}
}

func TestALiveSandboxOutlivesTheRunTimeLimit(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.RunTimeout = 20 * time.Millisecond
	id := liveSandbox(t, engine, pool, opts)

	time.Sleep(100 * time.Millisecond)
	if engine.wasDestroyed(id) {
		t.Error("the host stopped a sandbox at the run time limit; only a drain ends it")
	}
}

func sandboxOnly(sandboxID string) protocol.Assignment {
	return protocol.Assignment{
		SandboxID:    sandboxID,
		SandboxToken: "sandbox-token-" + sandboxID,
		AllowedHosts: []string{"archives.example.com"},
		Work:         protocol.ClaimResponse{Kind: protocol.ClaimedSandbox},
	}
}

func TestStartsASandboxWithNoRunThatThenTakesRuns(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.keepsFile = true
	opts := options(t)
	opts.LeaseEvery = 5 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- sandboxOnly("sandbox_r")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	started := engine.sandbox(id)
	if started.Labels[serve.LabelSandbox] != "sandbox_r" {
		t.Errorf("labelled %v", started.Labels)
	}
	if _, ok := started.Labels[serve.LabelRunner]; ok {
		t.Errorf("labelled a sandbox with no run with a runner: %v", started.Labels)
	}
	var first protocol.Assignment
	for _, file := range started.Files {
		if file.Path == serve.AssignmentPath {
			_ = json.Unmarshal(file.Body, &first)
		}
	}
	if !first.StartsSandboxOnly() || first.SandboxToken != "sandbox-token-sandbox_r" || first.AllowedHosts != nil {
		t.Errorf("the sandbox got %+v", first)
	}

	egress := engine.liveEgressesOfSandbox("sandbox_r")
	if len(egress) != 1 {
		t.Fatalf("started %d egresses for the sandbox", len(egress))
	}
	config := egressTokenOf(t, egress[0])
	if config.Token != "" || !slices.Equal(config.SandboxHosts, []string{"archives.example.com"}) {
		t.Errorf("the egress of a sandbox with no run got %+v", config)
	}
	eventually(t, "the sandbox reported", func() bool {
		return slices.Equal(pool.reportedSandboxes(), []string{"sandbox_r"})
	})
	if running := pool.lastHeartbeat().Running; len(running) != 0 {
		t.Errorf("reported %v running in a sandbox with no run", running)
	}

	pool.into <- reused("runner_2", "sandbox_r")
	eventually(t, "the run delivered into the sandbox", func() bool {
		file, ok := engine.putIn(id, serve.AssignmentPath)
		var got protocol.Assignment
		return ok && json.Unmarshal(file.Body, &got) == nil && got.RunnerID == "runner_2"
	})
	eventually(t, "the egress re-keyed for the run", func() bool {
		live := engine.liveEgressesOfSandbox("sandbox_r")
		return len(live) == 1 && egressTokenOf(t, live[0]).Token == "egress-runner_2"
	})
	if len(engine.workSandboxes()) != 1 {
		t.Errorf("started %d containers", len(engine.workSandboxes()))
	}
}

func TestReportsNoSandboxForWorkThatHasNone(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]
	eventually(t, "a report after it started", func() bool { return len(pool.lastHeartbeat().Running) == 1 })

	if reported := pool.reportedSandboxes(); len(reported) != 0 {
		t.Errorf("reported %v for work with no sandbox", reported)
	}
	if label, ok := engine.sandbox(id).Labels[serve.LabelSandbox]; ok {
		t.Errorf("labelled work with no sandbox as sandbox %q", label)
	}
}

func TestStopsAndDestroysASandboxTheControlPlaneDrains(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	serving(t, opts, engine, pool)

	pool.work <- inSandbox("runner_1", "sandbox_a")
	pool.work <- inSandbox("runner_2", "sandbox_b")
	eventually(t, "both sandboxes reported", func() bool {
		return slices.Equal(pool.reportedSandboxes(), []string{"sandbox_a", "sandbox_b"})
	})
	labelled := map[string]string{}
	for _, id := range engine.workSandboxes() {
		labelled[engine.sandbox(id).Labels[serve.LabelSandbox]] = id
	}

	pool.drainSandboxes("sandbox_a", "sandbox_unknown")

	eventually(t, "the drained sandbox stopped and destroyed", func() bool {
		return engine.wasDestroyed(labelled["sandbox_a"])
	})
	engine.mu.Lock()
	stopped := slices.Contains(engine.stopped, labelled["sandbox_a"])
	keptOther := !slices.Contains(engine.stopped, labelled["sandbox_b"])
	engine.mu.Unlock()
	if !stopped {
		t.Error("destroyed the drained sandbox without stopping it first")
	}
	if !keptOther || engine.wasDestroyed(labelled["sandbox_b"]) {
		t.Error("drained a sandbox the control plane did not name")
	}
	eventually(t, "the drained sandbox no longer reported", func() bool {
		return slices.Equal(pool.reportedSandboxes(), []string{"sandbox_b"})
	})
	if _, ok := pool.runClient.completion("run-runner_1"); ok {
		t.Error("the host reported the run of a drained sandbox itself")
	}
}

func TestReportsAnImageBeforeClaimingForIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.found = []protocol.HarnessReport{{ID: "claude-code", Version: "2.1.0"}}
	serving(t, options(t), engine, pool)

	offer := <-pool.offered
	if offer.Image != "runner:1" {
		t.Fatalf("offered %+v", offer)
	}

	pool.mu.Lock()
	defer pool.mu.Unlock()
	reported := false
	for _, each := range pool.heartbeats {
		for _, image := range each.Images {
			if image.Image == "runner:1" && image.IsDefault && len(image.Harnesses) == 1 && image.Harnesses[0].Version == "2.1.0" {
				reported = true
			}
		}
	}
	if !reported {
		t.Error("claimed for an image it had not reported serving")
	}
}

func TestAHostWhoseCredentialIsUnauthorizedStops(t *testing.T) {
	engine, pool := harnessed(), newPool()
	_, stopped := serving(t, options(t), engine, pool)

	close(pool.revoke)

	if err := stopped(); !errors.Is(err, control.ErrUnauthorized) {
		t.Fatalf("stopped with %v", err)
	}
}

func TestReportsWhatItIsRunning(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	var first protocol.HostHeartbeat
	eventually(t, "a report", func() bool {
		pool.mu.Lock()
		defer pool.mu.Unlock()
		if len(pool.heartbeats) > 0 {
			first = pool.heartbeats[0]
		}
		return len(pool.heartbeats) > 0
	})

	if first.Name != "build-box" || first.Capacity != 1 || first.ContainerRuntime != "fake engine" {
		t.Errorf("reported %+v", first)
	}

	if first.BootID == "" {
		t.Errorf("reported no boot id: %+v", first)
	}
}

func TestReportsTheHarnessesItsImagesOffer(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.found = []protocol.HarnessReport{{ID: "claude-code", Models: []string{"opus"}, Version: "2.1.0"}}
	opts := options(t)
	opts.Images = allowed(t, "runner:1", "runner:2")
	pool.name("runner:2")
	serving(t, opts, engine, pool)

	eventually(t, "a report with each image's harnesses", func() bool {
		reported := pool.lastHeartbeat().Images
		return len(reported) == 2 && reported[0].Image == "runner:1" && reported[0].IsDefault &&
			reported[1].Image == "runner:2" && !reported[1].IsDefault &&
			len(reported[1].Harnesses) == 1 && reported[1].Harnesses[0].Models[0] == "opus" &&
			reported[1].Release == leastRelease
	})
}

func TestAHostStoppedBySignalStopsCleanly(t *testing.T) {
	engine, pool := harnessed(), newPool()
	signalled, signal := context.WithCancelCause(context.Background())
	_, stopped := servingWithin(t, signalled, options(t), engine, pool)

	eventually(t, "a report", func() bool {
		pool.mu.Lock()
		defer pool.mu.Unlock()
		return len(pool.heartbeats) > 0
	})
	signal(errors.New("terminated signal received"))

	if err := stopped(); err != nil {
		t.Fatalf("a signal stopped it with %v", err)
	}
}

func TestPausesAnImageWhoseSandboxesWillNotStart(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.failStart = true
	serving(t, options(t), engine, pool)

	for runner := range 4 {
		pool.work <- assignment(fmt.Sprintf("runner_%d", runner))
	}

	eventually(t, "a failed start", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return engine.starts > 0
	})
	time.Sleep(500 * time.Millisecond)

	engine.mu.Lock()
	defer engine.mu.Unlock()
	if engine.starts != 1 {
		t.Errorf("tried %d sandboxes while its image would not start", engine.starts)
	}
}

func TestDoesNotSpinOnAQueueThatAnswersAtOnce(t *testing.T) {
	engine, pool := harnessed(), newPool()
	pool.instant = true
	serving(t, options(t), engine, pool)

	time.Sleep(time.Second)

	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.claims > 5 {
		t.Errorf("claimed %d times in a second from a queue that answered at once", pool.claims)
	}
}

func TestAHostWhoseIDServesAnotherCredentialSourceStops(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.left = []string{"someone_elses"}
	pool.inUse = true
	_, stopped := serving(t, options(t), engine, pool)

	if err := stopped(); !control.HasReason(err, "host-in-use") {
		t.Fatalf("stopped with %v", err)
	}
	if engine.wasDestroyed("someone_elses") {
		t.Error("reaped sandboxes before the control plane owned it as this host")
	}
}

func TestKeepsWaitingOnASandboxItLostSightOf(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.waitFails = 1
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	time.Sleep(3 * time.Second)
	if engine.wasDestroyed(id) {
		t.Fatal("destroyed a sandbox the engine only hung up on")
	}

	engine.finish(id)
	eventually(t, "destroyed once it finished", func() bool { return engine.wasDestroyed(id) })
}

func TestAnUnauthorizedCredentialStopsClaimingButLetsRunningSandboxesFinish(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	_, stopped := serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	close(pool.revoke)
	time.Sleep(300 * time.Millisecond)

	engine.mu.Lock()
	stoppedEarly := slices.Contains(engine.stopped, id)
	engine.mu.Unlock()
	if stoppedEarly || engine.wasDestroyed(id) {
		t.Fatal("an unauthorized credential stopped a sandbox running on its own")
	}

	engine.finish(id)
	if err := stopped(); !errors.Is(err, control.ErrUnauthorized) {
		t.Fatalf("stopped with %v", err)
	}
	if !engine.wasDestroyed(id) {
		t.Error("the finished sandbox was not destroyed")
	}
}

func TestATransientConflictDoesNotStopTheHost(t *testing.T) {
	err := fmt.Errorf("claim: %w", &control.ResponseError{Status: 409, Err: errors.New("the runner changed")})
	if control.HasReason(err, "host-in-use") || errors.Is(err, control.ErrUnauthorized) {
		t.Fatal("a plain conflict read as final")
	}
}

func TestStartsEachRunFromTheDigestItPulledForIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	digest := "runner@sha256:" + strings.Repeat("a", 64)
	if got := engine.sandbox(engine.workSandboxes()[0]).Image; got != "sha256:"+strings.Repeat("a", 64) {
		t.Errorf("started from %q, not the image it pulled", got)
	}
	if got := pool.runClient.imageOf("run-runner_1"); got != digest {
		t.Errorf("recorded %q on the run", got)
	}
	if pulls := engine.pulled(); len(pulls) < 2 {
		t.Errorf("pulled %v: once to look inside, and again for the run", pulls)
	}
	engine.mu.Lock()
	defer engine.mu.Unlock()
	if !slices.Contains(engine.auths, "auth-for-runner:1") {
		t.Errorf("pulled with %v, not the host's registry credentials", engine.auths)
	}
}

func TestLooksInsideAgainWhenATagMovesAndFailsARunItsHarnessLeft(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && len(each.Harnesses) == 1
	})

	engine.set(func(e *fakeEngine) {
		e.pullTo["runner:1"] = imageAt("runner", strings.Repeat("b", 64))
		e.found = []protocol.HarnessReport{{ID: "codex"}}
	})
	pool.work <- assignment("runner_1")

	eventually(t, "the run failed", func() bool {
		_, ok := pool.runClient.completion("run-runner_1")
		return ok
	})

	done, _ := pool.runClient.completion("run-runner_1")
	if done.Outcome != protocol.CompletionSetupFailed || !strings.Contains(done.Message, "no longer has the claude-code harness") {
		t.Errorf("completed %+v", done)
	}
	if got := len(engine.workSandboxes()); got != 0 {
		t.Errorf("started %d sandboxes for a run its image cannot do", got)
	}
	eventually(t, "the new harnesses reported", func() bool {
		each, _ := pool.reported("runner:1")
		return len(each.Harnesses) == 1 && each.Harnesses[0].ID == "codex" &&
			each.Digest == "runner@sha256:"+strings.Repeat("b", 64)
	})
}

func TestRemovesTheImageATagMovedFromOnceNothingRunsIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.ImageGrace = time.Millisecond
	opts.Capacity = 2
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	running := engine.workSandboxes()[0]
	first := "sha256:" + strings.Repeat("a", 64)
	engine.set(func(e *fakeEngine) {
		e.images["runner:previous"] = imageAt("runner", strings.Repeat("a", 64))
		e.images["runner:older"] = imageAt("runner", strings.Repeat("a", 64))
	})

	engine.set(func(e *fakeEngine) { e.pullTo["runner:1"] = imageAt("runner", strings.Repeat("b", 64)) })
	pool.work <- assignment("runner_2")
	eventually(t, "a sandbox from the moved tag", func() bool { return len(engine.workSandboxes()) == 2 })
	time.Sleep(100 * time.Millisecond)
	engine.mu.Lock()
	removed, untagged := slices.Clone(engine.removed), slices.Clone(engine.untagged)
	engine.mu.Unlock()
	if len(removed)+len(untagged) != 0 {
		t.Fatalf("removed %v and untagged %v while a sandbox runs from it", removed, untagged)
	}

	engine.finish(running)
	eventually(t, "the old image removed", func() bool { return slices.Equal(engine.imagesRemoved(), []string{first}) })
	if _, err := engine.Inspect(context.Background(), "runner:1"); err != nil {
		t.Errorf("removed the image it serves: %v", err)
	}
}

func TestLeavesImagesItDidNotPull(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.images["runner:dev"] = sandbox.Image{ID: "sha256:built-here"}
	engine.images["ghcr.io/acme/tool:2"] = imageAt("ghcr.io/acme/tool", strings.Repeat("d", 64))
	engine.images["runner:other"] = sandbox.Image{
		ID:      "sha256:shared",
		Digests: []string{"runner@sha256:" + strings.Repeat("e", 64), "ghcr.io/acme/runner@sha256:" + strings.Repeat("e", 64)},
	}
	opts := options(t)
	opts.ImageGrace = time.Millisecond
	serving(t, opts, engine, pool)

	eventually(t, "the image served", func() bool {
		_, ok := pool.reported("runner:1")
		return ok
	})
	time.Sleep(200 * time.Millisecond)

	if removed := engine.imagesRemoved(); len(removed) != 0 {
		t.Errorf("removed %v, which it never pulled or another repository holds", removed)
	}
}

func TestRunsTheCopyItHasWhenAPullFails(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		_, ok := pool.reported("runner:1")
		return ok
	})
	engine.set(func(e *fakeEngine) { e.failPull = true })

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
}

func TestSkipsACheckWhenThereIsNoImageAtAll(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})

	engine.set(func(e *fakeEngine) {
		e.failPull = true
		delete(e.images, "runner:1")
	})

	pool.work <- protocol.Assignment{
		RunnerID: "runner_1",
		Token:    "one-run",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedCheck, Check: &protocol.StackCheck{
			StackID: "stack_1",
		}},
	}

	eventually(t, "the check skipped", func() bool {
		_, ok := pool.runClient.check("stack_1")
		return ok
	})
	checked, _ := pool.runClient.check("stack_1")
	if checked.Skipped == nil || checked.Skipped.Code != protocol.SkipNoImage {
		t.Errorf("checked %+v", checked)
	}
	eventually(t, "the image unavailable until it can be pulled", func() bool {
		each, _ := pool.reported("runner:1")
		return strings.Contains(each.UnavailableReason, "can't be pulled")
	})
}

func TestReportsAnImageGoneFromTheHostUnavailableAndStopsClaimingForIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})

	engine.set(func(e *fakeEngine) {
		e.failPull = true
		delete(e.images, "runner:1")
	})

	eventually(t, "the image unavailable", func() bool {
		each, _ := pool.reported("runner:1")
		return strings.Contains(each.UnavailableReason, "can't be pulled")
	})

	time.Sleep(50 * time.Millisecond)
	pool.mu.Lock()
	before := pool.claims
	pool.mu.Unlock()
	time.Sleep(300 * time.Millisecond)
	pool.mu.Lock()
	after := pool.claims
	pool.mu.Unlock()
	if after > before+1 {
		t.Errorf("claimed %d more times for an image it reports unavailable", after-before)
	}
}

func TestPullsAnImageGoneFromTheHostAgainAndKeepsServingIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})

	engine.set(func(e *fakeEngine) { delete(e.images, "runner:1") })

	eventually(t, "the image pulled again", func() bool {
		_, err := engine.Inspect(context.Background(), "runner:1")
		return err == nil
	})
	if each, _ := pool.reported("runner:1"); each.UnavailableReason != "" {
		t.Errorf("reported the image unavailable: %q", each.UnavailableReason)
	}
}

func TestFailsAPushDiffWhenThereIsNoImageAtAll(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})

	engine.set(func(e *fakeEngine) {
		e.failPull = true
		delete(e.images, "runner:1")
	})

	pool.work <- protocol.Assignment{
		RunnerID: "runner_1",
		Token:    "one-run",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedDiff, Diff: &protocol.PushDiff{
			DiffID: "diff_1", Repository: "widgets", BaseTip: "abc", Head: "def",
		}},
	}

	eventually(t, "the push diff failed", func() bool {
		_, ok := pool.runClient.failure("diff_1")
		return ok
	})
	if reason, _ := pool.runClient.failure("diff_1"); !strings.Contains(reason, "can't be pulled") {
		t.Errorf("reason %q", reason)
	}
}

func TestDoesNotPullADigestItAlreadyHas(t *testing.T) {
	engine, pool := harnessed(), newPool()
	pinned := "runner@sha256:" + strings.Repeat("c", 64)
	engine.images[pinned] = imageAt("runner", strings.Repeat("c", 64))
	opts := options(t)
	opts.Images = allowed(t, pinned)
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	if pulls := engine.pulled(); len(pulls) != 0 {
		t.Errorf("pulled %v though it had the digest", pulls)
	}
}

func TestServesTheImagesLinesNameThatItsAllowListAllows(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Images = allowed(t, "runner:1", "ghcr.io/acme/*")
	pool.name("ghcr.io/acme/api:main", "ghcr.io/someone-else/runner:main")
	serving(t, opts, engine, pool)

	seen := map[string]bool{}
	eventually(t, "claims from both images", func() bool {
		select {
		case offer := <-pool.offered:
			seen[offer.Image] = true
		default:
		}
		return seen["runner:1"] && seen["ghcr.io/acme/api:main"]
	})

	if seen["ghcr.io/someone-else/runner:main"] {
		t.Error("claimed for an image its allow-list does not allow")
	}
	eventually(t, "the unavailable reason reported", func() bool {
		each, ok := pool.reported("ghcr.io/someone-else/runner:main")
		return ok && strings.Contains(each.UnavailableReason, "doesn't allow")
	})
}

func TestStopsServingAnImageNoLineNamesAnyMore(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Images = allowed(t, "runner:1", "ghcr.io/acme/*")
	pool.name("ghcr.io/acme/api:main")
	serving(t, opts, engine, pool)

	eventually(t, "the named image served", func() bool {
		_, ok := pool.reported("ghcr.io/acme/api:main")
		return ok
	})

	pool.name()
	eventually(t, "the named image dropped", func() bool {
		_, ok := pool.reported("ghcr.io/acme/api:main")
		return !ok
	})

	time.Sleep(50 * time.Millisecond)
	for len(pool.offered) > 0 {
		<-pool.offered
	}
	time.Sleep(100 * time.Millisecond)
	for len(pool.offered) > 0 {
		if offer := <-pool.offered; offer.Image == "ghcr.io/acme/api:main" {
			t.Fatal("still claims for an image no line names")
		}
	}
}

func TestAnImageWhoseRunnerIsTooOldIsUnavailable(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.release = "v0.1.0"
	serving(t, options(t), engine, pool)

	eventually(t, "the unavailable reason reported", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && strings.Contains(each.UnavailableReason, "Minimum version required: "+leastRelease)
	})

	time.Sleep(100 * time.Millisecond)
	if len(pool.offered) > 0 {
		t.Error("claimed work for an image whose runner is too old")
	}
}

func TestAnImageItCannotLookInsideIsUnavailableAndTheHostKeepsServing(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.failProbe = true
	serving(t, options(t), engine, pool)

	eventually(t, "the unavailable reason reported", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && strings.Contains(each.UnavailableReason, "can't be inspected")
	})

	engine.set(func(e *fakeEngine) { e.failProbe = false })
	eventually(t, "served once it can look inside", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == "" && len(each.Harnesses) == 1
	})

	engine.mu.Lock()
	defer engine.mu.Unlock()
	if engine.starts != 0 {
		t.Errorf("started %d sandboxes while it could not look inside the image", engine.starts)
	}
}

func TestKeepsTheRunLeasedWhileItPullsAndStarts(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.LeaseEvery = 20 * time.Millisecond
	serving(t, opts, engine, pool)

	eventually(t, "the image served", func() bool {
		_, ok := pool.reported("runner:1")
		return ok
	})
	engine.set(func(e *fakeEngine) { e.pullTakes = 200 * time.Millisecond })

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	pool.runClient.mu.Lock()
	renewed := slices.Clone(pool.runClient.renewed)
	pool.runClient.mu.Unlock()
	if len(renewed) < 3 || !slices.Contains(renewed, "run-runner_1") {
		t.Errorf("renewed %v while pulling for 200ms", renewed)
	}
}

func TestKeepsTheCheckLeasedWhileItPullsAndStarts(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.LeaseEvery = 20 * time.Millisecond
	serving(t, opts, engine, pool)

	eventually(t, "the image served", func() bool {
		_, ok := pool.reported("runner:1")
		return ok
	})
	engine.set(func(e *fakeEngine) { e.pullTakes = 200 * time.Millisecond })

	pool.work <- protocol.Assignment{
		RunnerID:    "runner_1",
		Token:       "one-run",
		EgressToken: "egress-runner_1",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedCheck, Check: &protocol.StackCheck{
			StackID: "stack_1",
		}},
	}
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	pool.runClient.mu.Lock()
	renewed := slices.Clone(pool.runClient.renewed)
	pool.runClient.mu.Unlock()
	if len(renewed) < 3 || !slices.Contains(renewed, "stack_1") {
		t.Errorf("renewed %v while pulling for 200ms", renewed)
	}
}

func TestStartsNoSandboxForAPushDiffItNoLongerLeasesWhileItPulls(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.LeaseEvery = 20 * time.Millisecond
	serving(t, opts, engine, pool)

	eventually(t, "the image served", func() bool {
		_, ok := pool.reported("runner:1")
		return ok
	})
	engine.set(func(e *fakeEngine) { e.pullTakes = 200 * time.Millisecond })
	pool.runClient.mu.Lock()
	pool.runClient.diffsGone = true
	pool.runClient.mu.Unlock()

	pool.work <- protocol.Assignment{
		RunnerID:    "runner_1",
		Token:       "one-run",
		EgressToken: "egress-runner_1",
		Work: protocol.ClaimResponse{Kind: protocol.ClaimedDiff, Diff: &protocol.PushDiff{
			DiffID: "diff_1", Repository: "widgets", BaseTip: "abc", Head: "def",
		}},
	}
	eventually(t, "the push diff renewed", func() bool {
		pool.runClient.mu.Lock()
		defer pool.runClient.mu.Unlock()
		return slices.Contains(pool.runClient.renewed, "diff_1")
	})

	time.Sleep(400 * time.Millisecond)
	if started := engine.workSandboxes(); len(started) != 0 {
		t.Errorf("started %v for a push diff it no longer leases", started)
	}
	if reason, failed := pool.runClient.failure("diff_1"); failed {
		t.Errorf("failed a push diff it no longer leases: %q", reason)
	}
}

func TestStartsNoSandboxForACheckItNoLongerLeasesWhileItPulls(t *testing.T) {
	for name, gone := range map[string]func(c *runClient){
		"a stop was requested": func(c *runClient) { c.checksGone = true },
		"not found": func(c *runClient) {
			c.checkLost = &control.ResponseError{Status: http.StatusNotFound, Err: errors.New("404 Not Found")}
		},
	} {
		t.Run(name, func(t *testing.T) {
			engine, pool := harnessed(), newPool()
			opts := options(t)
			opts.LeaseEvery = 20 * time.Millisecond
			serving(t, opts, engine, pool)

			eventually(t, "the image served", func() bool {
				_, ok := pool.reported("runner:1")
				return ok
			})
			engine.set(func(e *fakeEngine) { e.pullTakes = 200 * time.Millisecond })
			pool.runClient.mu.Lock()
			gone(pool.runClient)
			pool.runClient.mu.Unlock()

			pool.work <- protocol.Assignment{
				RunnerID:    "runner_1",
				Token:       "one-run",
				EgressToken: "egress-runner_1",
				Work: protocol.ClaimResponse{Kind: protocol.ClaimedCheck, Check: &protocol.StackCheck{
					StackID: "stack_1",
				}},
			}
			eventually(t, "the check renewed", func() bool {
				pool.runClient.mu.Lock()
				defer pool.runClient.mu.Unlock()
				return slices.Contains(pool.runClient.renewed, "stack_1")
			})

			time.Sleep(400 * time.Millisecond)
			if started := engine.workSandboxes(); len(started) != 0 {
				t.Errorf("started %v for a check it no longer leases", started)
			}
			pool.runClient.mu.Lock()
			defer pool.runClient.mu.Unlock()
			if len(pool.runClient.checked) != 0 {
				t.Errorf("reported %v for a check it no longer leases", pool.runClient.checked)
			}
		})
	}
}

func TestAClaimForAnImageNotYetReportedBacksOffWithoutStopping(t *testing.T) {
	engine, pool := harnessed(), newPool()
	pool.unoffer = true
	serving(t, options(t), engine, pool)

	time.Sleep(500 * time.Millisecond)

	pool.mu.Lock()
	claims := pool.claims
	pool.unoffer = false
	pool.mu.Unlock()
	if claims > 3 {
		t.Errorf("claimed %d times in half a second while the image went unreported", claims)
	}

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox once the image is reported", func() bool { return len(engine.workSandboxes()) == 1 })
}

func TestJudgesAnImageAgainWhenTheControlPlaneNeedsANewerRunner(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	eventually(t, "the image served", func() bool {
		each, ok := pool.reported("runner:1")
		return ok && each.UnavailableReason == ""
	})

	pool.need("v0.4.0")
	eventually(t, "the image unavailable as too old", func() bool {
		each, _ := pool.reported("runner:1")
		return strings.Contains(each.UnavailableReason, "Minimum version required: v0.4.0")
	})
}

func TestEverySandboxGoesOutOnlyThroughAnEgressOfItsOwn(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Network = "spotlight_default"
	opts.ExtraHosts = []string{"app.test:host-gateway"}
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	egressID, egress, ok := engine.egressOf("runner_1")
	if !ok {
		t.Fatal("no egress was started for the run")
	}
	if egress.Image != "sha256:egress" || egress.Network != "spotlight_default" ||
		!slices.Equal(egress.ExtraHosts, opts.ExtraHosts) || !slices.Equal(egress.Env, []string{"ACME_REGION=eu-west-1"}) {
		t.Errorf("egress started as %+v", egress)
	}
	if len(egress.Joins) != 1 || egress.Joins[0].Network != "spotlight-runner_1" ||
		!slices.Equal(egress.Joins[0].Aliases, []string{serve.EgressAlias}) {
		t.Errorf("egress joined %+v", egress.Joins)
	}

	var config protocol.EgressConfig
	if len(egress.Files) != 2 || egress.Files[0].Path != protocol.EgressConfigPath || egress.Files[0].Mode != 0o400 ||
		json.Unmarshal(egress.Files[0].Body, &config) != nil {
		t.Fatalf("egress got %+v", egress.Files)
	}
	if kept := string(egress.Files[1].Body); egress.Files[1].Path != "/run/spotlight-host/takeover.json" || egress.Files[1].Mode != 0o400 ||
		kept != `{"credential":"`+config.Credential+`","harnessKeys":["ANTHROPIC_API_KEY"]}` {
		t.Errorf("egress keeps %s for a restarted host, more than the sandbox's credential and key names", kept)
	}
	if config.Token != "egress-runner_1" || config.URL != opts.SandboxURL || !slices.Equal(config.Allow, []string{"api.anthropic.com"}) ||
		!slices.Equal(config.AllowPrivate, []string{"grafana.acme.internal"}) ||
		len(config.Credential) < 16 {
		t.Errorf("egress got %+v", config)
	}

	sandboxID := engine.workSandboxes()[0]
	spec := engine.sandbox(sandboxID)
	if spec.Network != "spotlight-runner_1" || len(spec.ExtraHosts) != 0 {
		t.Errorf("the sandbox is on %q with %v, not its egress's network alone", spec.Network, spec.ExtraHosts)
	}

	var got protocol.Assignment
	if err := json.Unmarshal(spec.Files[0].Body, &got); err != nil || got.EgressToken != "" ||
		strings.Contains(string(spec.Files[0].Body), "egress-runner_1") {
		t.Errorf("the sandbox got egress's credential: %s", spec.Files[0].Body)
	}

	proxy := "http://sandbox:" + config.Credential + "@egress:3128"
	for _, want := range []string{
		"HTTPS_PROXY=" + proxy,
		"https_proxy=" + proxy,
		"HTTP_PROXY=" + proxy,
		"NO_PROXY=localhost,127.0.0.1,::1",
		"SSL_CERT_FILE=" + serve.BundlePath,
		"NODE_EXTRA_CA_CERTS=" + serve.AuthorityPath,
		"GIT_SSL_CAINFO=" + serve.BundlePath,
	} {
		if !slices.Contains(spec.Env, want) {
			t.Errorf("the sandbox lacks %s: %v", want, spec.Env)
		}
	}

	if len(spec.Files) != 2 || spec.Files[1].Path != serve.AuthorityPath || spec.Files[1].Mode != 0o644 ||
		spec.Files[1].DirMode != 0o755 || !strings.Contains(string(spec.Files[1].Body), "BEGIN CERTIFICATE") {
		t.Errorf("the sandbox got %+v", spec.Files[1:])
	}

	engine.finish(sandboxID)
	eventually(t, "egress and its network gone", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return slices.Contains(engine.destroyed, egressID) && slices.Contains(engine.unnetworked, "spotlight-runner_1")
	})

	engine.mu.Lock()
	defer engine.mu.Unlock()
	sandboxAt := slices.Index(engine.destroyed, sandboxID)
	egressAt := slices.Index(engine.destroyed, egressID)
	if sandboxAt < 0 || egressAt < sandboxAt {
		t.Errorf("destroyed %v: the sandbox must go before its egress", engine.destroyed)
	}
}

func TestFailsTheRunWhenItsEgressIsNeverReady(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.egressMute = true
	opts := options(t)
	opts.EgressWait = 100 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "the run failed", func() bool {
		done, ok := pool.runClient.completion("run-runner_1")
		return ok && done.Outcome == protocol.CompletionSetupFailed && strings.Contains(done.Message, "egress didn't start")
	})

	if got := len(engine.workSandboxes()); got != 0 {
		t.Errorf("started %d sandboxes with no egress sidecar", got)
	}
	egressID, _, _ := engine.egressOf("runner_1")
	eventually(t, "the egress destroyed", func() bool { return engine.wasDestroyed(egressID) })
}

func TestFailsTheRunWhenItsAssignmentHasNoEgressCredential(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	work := assignment("runner_1")
	work.EgressToken = ""
	pool.work <- work
	eventually(t, "the run failed", func() bool {
		done, ok := pool.runClient.completion("run-runner_1")
		return ok && done.Outcome.Failed()
	})

	if _, _, ok := engine.egressOf("runner_1"); ok || len(engine.workSandboxes()) != 0 {
		t.Error("started a sandbox or egress without egress's credential")
	}
}

func TestRemovesTheNetworksACrashedHostLeftBehind(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.leftNets = []string{"spotlight-orphan"}
	serving(t, options(t), engine, pool)

	eventually(t, "the network removed", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return slices.Contains(engine.unnetworked, "spotlight-orphan")
	})
}

func TestRemovesANetworkItCouldNotRemoveWhenTheRunEnded(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.unnetworkFails = map[string]int{"spotlight-runner_1": 1}
	opts := options(t)
	opts.SweepEvery = 20 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	engine.finish(engine.workSandboxes()[0])

	eventually(t, "the network removed by a sweep", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return engine.unnetworkFails["spotlight-runner_1"] == 0 && slices.Contains(engine.unnetworked, "spotlight-runner_1")
	})
}

func TestDestroysTheEgressItCouldNotDestroyWhenTheRunEnded(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.SweepEvery = 20 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	egressID, _, _ := engine.egressOf("runner_1")
	engine.mu.Lock()
	engine.destroyFails = 1
	engine.mu.Unlock()
	engine.finish(engine.workSandboxes()[0])

	eventually(t, "the egress and its network removed by a sweep", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return engine.destroyFails == 0 && slices.Contains(engine.destroyed, egressID) &&
			slices.Contains(engine.unnetworked, "spotlight-runner_1")
	})
}

func TestKeepsTheNetworkOfARunningSandbox(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.SweepEvery = 10 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	engine.mu.Lock()
	swept := engine.sweeps
	engine.mu.Unlock()
	eventually(t, "more sweeps", func() bool {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		return engine.sweeps >= swept+3
	})

	engine.mu.Lock()
	defer engine.mu.Unlock()
	if slices.Contains(engine.unnetworked, "spotlight-runner_1") {
		t.Error("a sweep removed the network of a running sandbox")
	}
}

func TestHandsEgressTheAuthoritiesItTrustsForPrivateHosts(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Egress.CABundle = []byte("acme authority")
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	_, egress, _ := engine.egressOf("runner_1")
	if !slices.Contains(egress.Env, "SSL_CERT_DIR="+serve.EgressCABundleDir) {
		t.Errorf("egress env %v", egress.Env)
	}
	if len(egress.Files) != 3 || egress.Files[2].Path != serve.EgressCABundleDir+"/trusted.pem" || string(egress.Files[2].Body) != "acme authority" {
		t.Errorf("egress files %+v", egress.Files)
	}

	sandboxed := engine.sandbox(engine.workSandboxes()[0])
	for _, file := range sandboxed.Files {
		if string(file.Body) == "acme authority" {
			t.Error("the sandbox got what egress trusts upstream")
		}
	}
}

func TestEachRunsEgressAnswersOnlyToACredentialOfItsOwn(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	pool.work <- assignment("runner_2")
	eventually(t, "two sandboxes", func() bool { return len(engine.workSandboxes()) == 2 })

	credentials := map[string]bool{}
	for _, runner := range []string{"runner_1", "runner_2"} {
		_, egress, _ := engine.egressOf(runner)
		var config protocol.EgressConfig
		if err := json.Unmarshal(egress.Files[0].Body, &config); err != nil {
			t.Fatal(err)
		}
		credentials[config.Credential] = true
	}
	if len(credentials) != 2 {
		t.Errorf("two runs' egresses share a credential: %v", credentials)
	}
}

func TestPullsTheEgressImageOnceAndRunsEveryEgressFromIt(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.set(func(e *fakeEngine) {
		e.images[egressImage] = imageAt("egress", strings.Repeat("e", 64))
	})
	serving(t, options(t), engine, pool)

	for before, runner := range []string{"runner_1", "runner_2"} {
		pool.work <- assignment(runner)
		eventually(t, "a sandbox for "+runner, func() bool {
			_, _, ok := engine.egressOf(runner)
			return ok && len(engine.workSandboxes()) > before
		})
		engine.finish(engine.workSandboxes()[len(engine.workSandboxes())-1])
	}

	if pulls := slices.Collect(func(yield func(string) bool) {
		for _, each := range engine.pulled() {
			if each == egressImage && !yield(each) {
				return
			}
		}
	}); len(pulls) != 1 {
		t.Errorf("pulled the egress image %d times", len(pulls))
	}
}

func TestHandsHarnessKeysToEgressAndTheSandboxAndProbeOnlyStandIns(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.SandboxEnv = []string{"ANTHROPIC_API_KEY=sk-test", "XAI_API_KEY=xai-test", "GIT_AUTHOR=spotlight"}
	serving(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	egressConfigOf := func(spec sandbox.Spec) protocol.EgressConfig {
		var config protocol.EgressConfig
		if err := json.Unmarshal(spec.Files[0].Body, &config); err != nil {
			t.Fatal(err)
		}
		return config
	}
	wantHarnessKeys := []protocol.HarnessKey{{Name: "ANTHROPIC_API_KEY", Host: "api.anthropic.com", Header: "x-api-key", Value: "sk-test"}}

	_, runEgress, _ := engine.egressOf("runner_1")
	if harnessKeys := egressConfigOf(runEgress).HarnessKeys; !slices.Equal(harnessKeys, wantHarnessKeys) {
		t.Errorf("the run's egress has %+v", harnessKeys)
	}

	sandboxed := engine.sandbox(engine.workSandboxes()[0])
	for _, want := range []string{"ANTHROPIC_API_KEY=spotlight-egress:ANTHROPIC_API_KEY", "XAI_API_KEY=xai-test", "GIT_AUTHOR=spotlight"} {
		if !slices.Contains(sandboxed.Env, want) {
			t.Errorf("the sandbox lacks %s: %v", want, sandboxed.Env)
		}
	}
	if slices.Contains(sandboxed.Env, "ANTHROPIC_API_KEY=sk-test") {
		t.Error("the sandbox has the harness key")
	}

	engine.mu.Lock()
	defer engine.mu.Unlock()
	probed := false
	for _, spec := range engine.started {
		if len(spec.Args) == 0 || spec.Args[0] != "harnesses" {
			continue
		}
		probed = true
		if slices.Contains(spec.Env, "ANTHROPIC_API_KEY=sk-test") || !slices.Contains(spec.Env, "ANTHROPIC_API_KEY=spotlight-egress:ANTHROPIC_API_KEY") {
			t.Errorf("the probe ran with %v", spec.Env)
		}
		if !strings.HasPrefix(spec.Network, "spotlight-probe-") {
			t.Errorf("the probe ran on %q, not behind an egress", spec.Network)
		}
	}
	probeEgress := false
	for _, spec := range engine.egresses {
		if spec.Labels[serve.LabelRunner] == "" {
			probeEgress = true
			if config := egressConfigOf(spec); config.Token != "" || !slices.Equal(config.HarnessKeys, wantHarnessKeys) {
				t.Errorf("the probe's egress got %+v", config)
			}
		}
	}
	if !probed || !probeEgress {
		t.Errorf("probed %v behind an egress %v", probed, probeEgress)
	}
}

func TestTheProbeGetsTheWorkspaceHarnessKeysThroughItsEgress(t *testing.T) {
	engine, pool := harnessed(), newPool()
	pool.harnessKeys = []string{"CLAUDE_CODE_OAUTH_TOKEN"}
	opts := options(t)
	opts.SandboxEnv = []string{"GIT_AUTHOR=spotlight"}
	serving(t, opts, engine, pool)

	probe := func() (sandbox.Spec, sandbox.Spec, bool) {
		engine.mu.Lock()
		defer engine.mu.Unlock()
		var probed, egress sandbox.Spec
		for _, spec := range engine.started {
			if len(spec.Args) > 0 && spec.Args[0] == "harnesses" {
				probed = spec
			}
		}
		for _, spec := range engine.egresses {
			if spec.Labels[serve.LabelRunner] == "" {
				egress = spec
			}
		}
		return probed, egress, probed.Image != "" && egress.Image != ""
	}
	eventually(t, "a probe behind an egress", func() bool { _, _, done := probe(); return done })

	probed, egress, _ := probe()
	if !slices.Contains(probed.Env, "CLAUDE_CODE_OAUTH_TOKEN=spotlight-egress:CLAUDE_CODE_OAUTH_TOKEN") {
		t.Errorf("the probe ran with %v", probed.Env)
	}
	config := egressConfigIn(t, egress)
	if config.Token != "" || config.Host == nil || config.Host.Authorization != "Bearer pool-token" {
		t.Errorf("the probe's egress got %+v", config)
	}
}

func egressConfigIn(t *testing.T, spec sandbox.Spec) protocol.EgressConfig {
	t.Helper()

	for _, file := range spec.Files {
		if file.Path == protocol.EgressConfigPath {
			var config protocol.EgressConfig
			if err := json.Unmarshal(file.Body, &config); err != nil {
				t.Fatal(err)
			}
			return config
		}
	}
	t.Fatal("egress got no config")
	return protocol.EgressConfig{}
}

func hookCall(id string) protocol.HostCall {
	return protocol.HostCall{
		ID: id, Method: "POST", URL: "https://audit.acme.internal/hooks",
		Headers: map[string]string{"content-type": "application/json"}, Body: "e30=", TimeoutMs: 50,
	}
}

func TestSendsACallThroughAnEgressOfItsOwnAndRecordsItsResponse(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Network = "spotlight"
	opts.ExtraHosts = []string{"audit.acme.internal:10.0.0.7"}
	serving(t, opts, engine, pool)

	pool.calls <- hookCall("call_1")
	eventually(t, "the call response recorded", func() bool { _, ok := pool.responded("call_1"); return ok })

	response, _ := pool.responded("call_1")
	if response.Status != 200 || response.Body != "c2VudA==" || response.Ms != 7 || response.Error != "" {
		t.Errorf("recorded %+v", response)
	}

	id, spec, ok := engine.egressFor("call_1")
	if !ok {
		t.Fatal("sent the call without an egress")
	}
	if spec.Labels[serve.LabelHost] != "host_1" || spec.Network != "spotlight" || len(spec.Joins) != 0 ||
		!slices.Equal(spec.ExtraHosts, opts.ExtraHosts) || !slices.Contains(spec.Env, "ACME_REGION=eu-west-1") {
		t.Errorf("started the call's egress as %+v", spec)
	}
	config := egressConfigIn(t, spec)
	if config.Send == nil || config.Send.ID != "call_1" || config.Send.URL != "https://audit.acme.internal/hooks" ||
		config.Token != "" || config.Credential == "" || !slices.Equal(config.Allow, opts.Egress.Allow) ||
		!slices.Equal(config.AllowPrivate, opts.Egress.AllowPrivate) {
		t.Errorf("the call's egress got %+v", config)
	}
	if config.SendSecrets != nil {
		t.Errorf("the call's egress got secrets to redeem for a call with none: %+v", config.SendSecrets)
	}
	eventually(t, "the call's egress destroyed", func() bool { return engine.wasDestroyed(id) })

	engine.mu.Lock()
	defer engine.mu.Unlock()
	for name := range engine.networks {
		if strings.Contains(name, "call") {
			t.Errorf("made the network %s for a call", name)
		}
	}
}

func TestGivesTheCallsEgressOnlyTheCallsTokenToRedeemItsSecrets(t *testing.T) {
	engine, pool := harnessed(), newPool()
	serving(t, options(t), engine, pool)

	call := hookCall("call_1")
	call.SecretsToken = "secrets-token"
	pool.calls <- call
	eventually(t, "the call response recorded", func() bool { _, ok := pool.responded("call_1"); return ok })

	_, spec, _ := engine.egressFor("call_1")
	config := egressConfigIn(t, spec)
	if secrets := config.SendSecrets; secrets == nil ||
		*secrets != (protocol.CallSecrets{CallID: "call_1", Host: "host_1", Token: "secrets-token"}) {
		t.Errorf("the call's egress got %+v to redeem the call's secrets", config.SendSecrets)
	}
	if config.URL != "https://spotlight.test" {
		t.Errorf("the call's egress redeems at %s", config.URL)
	}
}

func TestRecordsACallWhoseEgressWillNotStart(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.egressFails = true
	serving(t, options(t), engine, pool)

	pool.calls <- hookCall("call_1")
	eventually(t, "the call response recorded", func() bool { _, ok := pool.responded("call_1"); return ok })

	response, _ := pool.responded("call_1")
	if response.Status != 0 || response.Error != "The host's egress didn't start. Error: the egress image will not run" {
		t.Errorf("recorded %+v", response)
	}
}

func TestRecordsACallWhoseEgressNeverResponds(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.callMute = true
	opts := options(t)
	opts.EgressWait = 100 * time.Millisecond
	serving(t, opts, engine, pool)

	pool.calls <- hookCall("call_1")
	eventually(t, "the call response recorded", func() bool { _, ok := pool.responded("call_1"); return ok })

	response, _ := pool.responded("call_1")
	if response.Status != 0 || response.Error != "The host's egress didn't respond in time. Time limit: 150ms" {
		t.Errorf("recorded %+v", response)
	}
	id, _, _ := engine.egressFor("call_1")
	eventually(t, "the call's egress destroyed", func() bool { return engine.wasDestroyed(id) })
}

func TestAHostWhoseCallClaimsAreUnauthorizedStops(t *testing.T) {
	engine, pool := harnessed(), newPool()
	_, stopped := serving(t, options(t), engine, pool)

	close(pool.revokeCalls)

	if err := stopped(); !errors.Is(err, control.ErrUnauthorized) {
		t.Fatalf("stopped with %v", err)
	}
}

func TestAHostIsReadyOnceAHeartbeatReachedSpotlight(t *testing.T) {
	engine, pool := harnessed(), newPool()
	host := serve.New(options(t), pool, engine, nil, quiet)

	if err := host.Ready(context.Background()); err == nil {
		t.Fatal("a host that never reached Spotlight is ready")
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		_ = host.Serve(ctx)
		close(done)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})

	eventually(t, "ready", func() bool { return host.Ready(context.Background()) == nil })
}
