package serve

import (
	"io"
	"log/slog"
	"sync"
	"testing"
)

func TestTheHostTakesOnlyItsEvents(t *testing.T) {
	legal := map[hostPhase]map[hostEvent]hostPhase{
		hostServing:     {claimingEnded: hostStopping, restartAsked: hostRestarting, handedOver: hostHandingOver, refused: hostAbandoned},
		hostStopping:    {restartAsked: hostRestarting, handedOver: hostHandingOver, refused: hostAbandoned},
		hostRestarting:  {handedOver: hostHandingOver, refused: hostAbandoned},
		hostHandingOver: {refused: hostAbandoned},
	}

	for _, from := range []hostPhase{hostServing, hostStopping, hostRestarting, hostHandingOver, hostAbandoned} {
		for _, event := range []hostEvent{claimingEnded, restartAsked, handedOver, refused} {
			next, err := nextHost(from, event)
			want, ok := legal[from][event]
			switch {
			case ok && (err != nil || next != want):
				t.Errorf("%s while %s went to %s (%v), want %s", event, from, next, err, want)
			case !ok && (err == nil || next != from):
				t.Errorf("%s while %s went to %s, want it refused", event, from, next)
			}
		}
	}
}

func TestWhatEachHostPhaseMeans(t *testing.T) {
	for phase, want := range map[hostPhase][4]bool{
		hostServing:     {true, false, false, false},
		hostStopping:    {false, false, false, true},
		hostRestarting:  {false, true, false, true},
		hostHandingOver: {false, true, true, false},
		hostAbandoned:   {false, false, false, true},
	} {
		got := [4]bool{phase.claims(), phase.restarts(), phase.handsOver(), phase.stops()}
		if got != want {
			t.Errorf("%s claims, restarts, hands over, stops: %v, want %v", phase, got, want)
		}
	}
}

func TestAHeldSandboxTakesOnlyItsEvents(t *testing.T) {
	legal := map[heldPhase]map[heldEvent]heldPhase{
		heldStarting: {placing: heldPlaced, draining: heldDrained, releasing: heldReleased},
		heldPlaced:   {draining: heldDrained, releasing: heldReleased},
		heldDrained:  {releasing: heldReleased},
	}

	for _, from := range []heldPhase{heldStarting, heldPlaced, heldDrained, heldReleased} {
		for _, event := range []heldEvent{placing, draining, releasing} {
			next, err := nextHeld(from, event)
			want, ok := legal[from][event]
			switch {
			case ok && (err != nil || next != want):
				t.Errorf("%s while %s went to %s (%v), want %s", event, from, next, err, want)
			case !ok && (err == nil || next != from):
				t.Errorf("%s while %s went to %s, want it refused", event, from, next)
			}
		}
	}
}

func bare() *Host {
	return New(Options{}, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func closed(c <-chan struct{}) bool {
	select {
	case <-c:
		return true
	default:
		return false
	}
}

func TestASandboxHeldAgainDrainsTheEarlierAndKeepsTheLater(t *testing.T) {
	h := bare()
	earlier := h.hold("sandbox_1")
	h.placed(earlier, "container_1")

	later := h.hold("sandbox_1")
	if !closed(earlier.draining()) || closed(later.draining()) {
		t.Fatal("the earlier container was not drained, or the later one was")
	}

	h.release(earlier)
	h.placed(later, "container_2")
	if container, ok := h.containerOf("sandbox_1"); !ok || container != "container_2" {
		t.Errorf("releasing the earlier container left %q, %t", container, ok)
	}
	if beat := h.heartbeat(); len(beat.Sandboxes) != 1 {
		t.Errorf("the heartbeat holds %+v", beat.Sandboxes)
	}

	h.release(later)
	if _, ok := h.containerOf("sandbox_1"); ok {
		t.Error("a released sandbox is still held")
	}
}

func TestADrainedSandboxIsNeitherPlacedNorReachable(t *testing.T) {
	h := bare()
	each := h.hold("sandbox_1")
	h.drainAll([]string{"sandbox_1"})
	h.drainAll([]string{"sandbox_1"})
	h.placed(each, "container_1")

	if _, ok := h.containerOf("sandbox_1"); ok {
		t.Error("a drained sandbox can be reached")
	}
	h.release(each)
}

func TestAHostThatIsRefusedDrainsEverySandboxAndEachLaterOne(t *testing.T) {
	h := bare()
	before := h.hold("sandbox_1")
	h.drainEvery()
	after := h.hold("sandbox_2")

	if !closed(before.draining()) || !closed(after.draining()) {
		t.Error("a refused host kept a sandbox running")
	}
	if !h.heartbeat().Stopping {
		t.Error("a refused host does not say it stops")
	}
}

func TestAHostHandsOverOnce(t *testing.T) {
	h := bare()
	h.handOver("updated")
	h.handOver("updated again")
	h.Restart()

	if !closed(h.handover) || h.current() != hostHandingOver || h.heartbeat().Stopping {
		t.Errorf("the host is %s", h.current())
	}
}

func TestHoldingAndReleasingOneSandboxRaceSafely(t *testing.T) {
	h := bare()
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			each := h.hold("sandbox_1")
			h.placed(each, "container")
			h.drainAll([]string{"sandbox_1"})
			h.release(each)
		})
	}
	wg.Wait()

	if len(h.held) != 0 {
		t.Errorf("%d sandboxes are still held", len(h.held))
	}
}
