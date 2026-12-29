package serve

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"sync"
	"time"

	"usespotlight.ai/data-plane/host/internal/sandbox"
	"usespotlight.ai/data-plane/protocol"
)

func (h *Host) handOver(why string) {
	h.mu.Lock()
	err := h.advance(handedOver)
	if err == nil {
		close(h.handover)
	}
	stop := h.stopClaiming
	running := len(h.running)
	h.mu.Unlock()

	if err != nil {
		h.log.Warn(why+"; the host does not hand over", "error", err)
		return
	}

	h.log.Info(why+"; it restarts now, and the restarted host takes over its running sandboxes", "running", running)
	if stop != nil {
		stop()
	}
}

// departure has a handover let all sandboxes go at once, so that until then a stop finds every one still supervised.
type departure struct {
	mu      sync.Mutex
	held    int
	ready   int
	changed *sync.Cond
	// decided closes once the sandboxes were let go, or never will be.
	decided  chan struct{}
	deciding sync.Once
}

func newDeparture() *departure {
	d := &departure{decided: make(chan struct{})}
	d.changed = sync.NewCond(&d.mu)
	return d
}

func (d *departure) count(held, ready int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.held, d.ready = d.held+held, d.ready+ready
	d.changed.Broadcast()
}

// allReady waits until every sandbox can be let go, or ctx ends.
func (d *departure) allReady(ctx context.Context) {
	defer context.AfterFunc(ctx, func() { d.count(0, 0) })()
	d.mu.Lock()
	defer d.mu.Unlock()
	for d.ready < d.held && ctx.Err() == nil {
		d.changed.Wait()
	}
}

func (h *Host) holdSandbox(run func()) {
	h.departure.count(1, 0)
	h.sandboxes.Go(func() {
		defer h.departure.count(-1, 0)
		run()
	})
}

// letGo settles a handover: it lets the sandboxes go, unless the host was told to stop.
func (h *Host) letGo(ctx context.Context) {
	h.stopIfAsked(ctx)
	h.mu.Lock()
	_ = h.advance(sandboxesLetGo)
	h.mu.Unlock()
	h.departure.deciding.Do(func() { close(h.departure.decided) })
}

func (h *Host) stopIfAsked(ctx context.Context) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ctx.Err() != nil {
		_ = h.advance(stopAsked)
	}
}

type taken struct {
	live    liveSandbox
	holding *held
}

type leftBehind struct {
	taken []taken
	other []string
	bases []string
}

// takeOver must run before the first heartbeat. If not, Spotlight counts the sandboxes as lost.
func (h *Host) takeOver(ctx context.Context) leftBehind {
	containers, err := h.engine.Labelled(ctx, LabelHost, h.opts.HostID)
	if err != nil {
		h.log.Warn("could not look for sandboxes left behind", "error", err)
		return leftBehind{}
	}

	networks, err := h.engine.Networks(ctx, LabelHost, h.opts.HostID)
	if err != nil {
		h.log.Warn("could not look for the networks of sandboxes left behind", "error", err)
	}

	egresses := map[string]sandbox.Container{}
	for _, each := range containers {
		if name := each.Labels[LabelEgress]; name != "" && each.Running {
			egresses[name] = each
		}
	}

	kept := map[string]bool{}
	var left leftBehind
	for _, each := range containers {
		if each.Labels[LabelImage] == "" || !each.Running {
			continue
		}
		if base := each.Labels[LabelBase]; base != "" {
			h.log.Warn("a base build does not outlive its host, so its sandbox is destroyed", "sandbox", each.ID, "base", base)
			left.bases = append(left.bases, each.Labels[LabelSandbox])
			continue
		}

		live, err := h.adopted(ctx, each, egresses, networks)
		if err != nil {
			h.log.Warn("could not take over a sandbox left behind, so it is destroyed", "sandbox", each.ID, "error", err)
			continue
		}

		kept[live.id], kept[live.sidecar.container] = true, true
		h.holdNetwork(live.sidecar.networkName)
		h.slots.occupy()
		holding := h.hold(live.sandboxID)
		h.placed(holding, live.id)
		if live.runnerID != "" {
			h.track(live.id, live.runnerID)
		}
		left.taken = append(left.taken, taken{live: live, holding: holding})
		h.log.Info("took over a running sandbox", "sandbox", live.id, "sandboxId", live.sandboxID, "runner", live.runnerID)
	}

	for _, each := range containers {
		if !kept[each.ID] {
			left.other = append(left.other, each.ID)
		}
	}

	return left
}

func (h *Host) adopted(
	ctx context.Context, container sandbox.Container, egresses map[string]sandbox.Container, networks []sandbox.Network,
) (liveSandbox, error) {
	labels := container.Labels
	name := nameOf(protocol.Assignment{RunnerID: labels[LabelRunner], SandboxID: labels[LabelSandbox]})

	egress, ok := egresses[name]
	if !ok {
		return liveSandbox{}, errors.New("its egress is not running")
	}

	body, err := h.engine.Read(ctx, egress.ID, egressTakeoverPath)
	if err != nil {
		return liveSandbox{}, fmt.Errorf("read its egress settings: %w", err)
	}
	var kept egressTakeover
	if err := json.Unmarshal(body, &kept); err != nil {
		return liveSandbox{}, fmt.Errorf("read its egress settings: %w", err)
	}
	keys, err := h.harnessKeysNamed(kept.HarnessKeys)
	if err != nil {
		return liveSandbox{}, err
	}

	authority, err := h.engine.Read(ctx, egress.ID, protocol.EgressAuthority)
	if err != nil {
		return liveSandbox{}, fmt.Errorf("read its egress authority: %w", err)
	}

	networkName, network := "spotlight-"+name, ""
	for _, each := range networks {
		if each.Name == networkName {
			network = each.ID
		}
	}
	if network == "" {
		return liveSandbox{}, fmt.Errorf("its network %s is gone", networkName)
	}

	sidecarLabels := maps.Clone(egress.Labels)
	delete(sidecarLabels, LabelEgress)

	return liveSandbox{
		id:        container.ID,
		sandboxID: labels[LabelSandbox],
		runnerID:  egress.Labels[LabelRunner],
		image:     labels[LabelImage],
		digest:    labels[LabelDigest],
		started:   container.Created,
		sidecar: &egressSidecar{
			host:         h,
			name:         name,
			labels:       sidecarLabels,
			keys:         keys,
			wait:         egressWaitOr(h.opts.EgressWait),
			sandboxHosts: kept.SandboxHosts,
			networkName:  networkName,
			network:      network,
			container:    egress.ID,
			credential:   kept.Credential,
			authority:    authority,
		},
	}, nil
}

func (h *Host) harnessKeysNamed(names []string) ([]protocol.HarnessKey, error) {
	_, held := standInsFor(h.now().SandboxEnv)

	keys := make([]protocol.HarnessKey, 0, len(names))
	for _, name := range names {
		at := slices.IndexFunc(held, func(key protocol.HarnessKey) bool { return key.Name == name })
		if at < 0 {
			return nil, fmt.Errorf("its harness key %s is no longer in the host's sandbox-env", name)
		}
		keys = append(keys, held[at])
	}
	return keys, nil
}

func (h *Host) reap(ctx context.Context, left leftBehind) {
	for _, id := range left.other {
		if err := h.engine.Destroy(ctx, id); err != nil {
			h.log.Warn("could not destroy a sandbox left behind", "sandbox", id, "error", err)
			continue
		}
		h.log.Info("destroyed a sandbox left behind", "sandbox", id)
	}

	h.sweepNetworks(ctx)
}

func (h *Host) superviseTaken(claiming, serving context.Context, taken []taken) {
	since := time.Now()
	for _, each := range taken {
		log := h.log.With("runner", each.live.runnerID, "sandbox", each.live.id)
		if each.live.sandboxID != "" {
			log = log.With("sandboxId", each.live.sandboxID)
		}

		workingCopy := h.adoptWorkingCopy(each.live, log)
		live := each.live
		live.keepsWorkingCopy = workingCopy != nil
		h.holdSandbox(func() {
			defer h.slots.give()
			if ended := h.supervise(serving, claiming, live, each.holding, since, log); !ended.kept {
				each.live.sidecar.close()
				workingCopy.close(serving, log)
				h.release(each.holding)
			} else {
				workingCopy.stop()
			}
		})
	}
}
