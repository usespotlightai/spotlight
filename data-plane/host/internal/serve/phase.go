package serve

import "fmt"

type hostPhase int

const (
	hostServing hostPhase = iota
	hostStopping
	hostRestarting
	hostHandingOver
	hostAbandoned
)

type hostEvent int

const (
	claimingEnded hostEvent = iota
	restartAsked
	handedOver
	refused
)

var hostTransitions = map[hostPhase]map[hostEvent]hostPhase{
	hostServing: {
		claimingEnded: hostStopping,
		restartAsked:  hostRestarting,
		handedOver:    hostHandingOver,
		refused:       hostAbandoned,
	},
	hostStopping: {
		restartAsked: hostRestarting,
		handedOver:   hostHandingOver,
		refused:      hostAbandoned,
	},
	hostRestarting: {
		handedOver: hostHandingOver,
		refused:    hostAbandoned,
	},
	hostHandingOver: {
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

func (p hostPhase) restarts() bool { return p == hostRestarting || p == hostHandingOver }

func (p hostPhase) handsOver() bool { return p == hostHandingOver }

func (p hostPhase) stops() bool {
	return p == hostStopping || p == hostRestarting || p == hostAbandoned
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
