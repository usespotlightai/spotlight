package serve

import "fmt"

type hostPhase int

const (
	hostServing hostPhase = iota
	hostStopping
	hostRestarting
	hostHandingOver
	// hostHandedOver has let its sandboxes go to the restarted host.
	hostHandedOver
	// hostEnding was told to stop, so it neither restarts nor hands over any more.
	hostEnding
	hostAbandoned
)

type hostEvent int

const (
	claimingEnded hostEvent = iota
	restartAsked
	handedOver
	sandboxesLetGo
	stopAsked
	refused
)

var hostTransitions = map[hostPhase]map[hostEvent]hostPhase{
	hostServing: {
		claimingEnded: hostStopping,
		restartAsked:  hostRestarting,
		handedOver:    hostHandingOver,
		stopAsked:     hostEnding,
		refused:       hostAbandoned,
	},
	hostStopping: {
		restartAsked: hostRestarting,
		handedOver:   hostHandingOver,
		stopAsked:    hostEnding,
		refused:      hostAbandoned,
	},
	hostRestarting: {
		handedOver: hostHandingOver,
		stopAsked:  hostEnding,
		refused:    hostAbandoned,
	},
	hostHandingOver: {
		sandboxesLetGo: hostHandedOver,
		stopAsked:      hostEnding,
		refused:        hostAbandoned,
	},
	hostEnding: {
		refused: hostAbandoned,
	},
}

func nextHost(from hostPhase, event hostEvent) (hostPhase, error) {
	to, ok := hostTransitions[from][event]
	if !ok {
		return from, fmt.Errorf("a host cannot be %s while %s", event, from)
	}
	return to, nil
}

func (p hostPhase) claims() bool { return p == hostServing }

func (p hostPhase) restarts() bool { return p == hostRestarting || p.handsOver() }

func (p hostPhase) handsOver() bool { return p == hostHandingOver || p == hostHandedOver }

func (p hostPhase) stops() bool {
	return p == hostStopping || p == hostRestarting || p == hostEnding || p == hostAbandoned
}

func (p hostPhase) String() string {
	switch p {
	case hostServing:
		return "serving"
	case hostStopping:
		return "stopping"
	case hostRestarting:
		return "restarting"
	case hostHandingOver:
		return "handing over"
	case hostHandedOver:
		return "handed over"
	case hostEnding:
		return "ending"
	case hostAbandoned:
		return "abandoned"
	}
	return "unknown"
}

func (e hostEvent) String() string {
	switch e {
	case claimingEnded:
		return "done claiming"
	case restartAsked:
		return "asked to restart"
	case handedOver:
		return "handed over"
	case sandboxesLetGo:
		return "done with its sandboxes"
	case stopAsked:
		return "asked to stop"
	case refused:
		return "refused"
	}
	return "unknown"
}

type heldPhase int

const (
	heldStarting heldPhase = iota
	heldPlaced
	heldDrained
	heldReleased
)

type heldEvent int

const (
	placing heldEvent = iota
	draining
	releasing
)

var heldTransitions = map[heldPhase]map[heldEvent]heldPhase{
	heldStarting: {placing: heldPlaced, draining: heldDrained, releasing: heldReleased},
	heldPlaced:   {draining: heldDrained, releasing: heldReleased},
	heldDrained:  {releasing: heldReleased},
}

func nextHeld(from heldPhase, event heldEvent) (heldPhase, error) {
	to, ok := heldTransitions[from][event]
	if !ok {
		return from, fmt.Errorf("a held sandbox cannot be %s while %s", event, from)
	}
	return to, nil
}

func (p heldPhase) String() string {
	switch p {
	case heldStarting:
		return "starting"
	case heldPlaced:
		return "placed"
	case heldDrained:
		return "drained"
	case heldReleased:
		return "released"
	}
	return "unknown"
}

func (e heldEvent) String() string {
	switch e {
	case placing:
		return "placed"
	case draining:
		return "drained"
	case releasing:
		return "released"
	}
	return "unknown"
}
