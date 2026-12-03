package session

import (
	"fmt"
	"log/slog"

	"usespotlight.ai/data-plane/protocol"
)

type Phase int

const (
	Preparing Phase = iota
	Ready
	Running
	Reporting
	Reported
	Unreported
	Left
	Lost
)

type TriggerKind int

const (
	WorkspaceReady TriggerKind = iota
	AgentStarted
	AgentExited
	Halted
	Errored
	ReportSent
	ReportRefused
	HostStopped
	LeaseLost
)

var transitions = map[Phase]map[TriggerKind]Phase{
	Preparing: {
		WorkspaceReady: Ready,
		Halted:         Reporting,
		Errored:        Reporting,
		HostStopped:    Left,
		LeaseLost:      Lost,
	},
	Ready: {
		AgentStarted: Running,
		Halted:       Reporting,
		Errored:      Reporting,
		HostStopped:  Left,
		LeaseLost:    Lost,
	},
	Running: {
		AgentExited: Reporting,
		Errored:     Reporting,
		HostStopped: Left,
		LeaseLost:   Lost,
	},
	Reporting: {
		ReportSent:    Reported,
		ReportRefused: Unreported,
		HostStopped:   Left,
		LeaseLost:     Lost,
	},
}

type Ending struct {
	outcome  protocol.CompletionOutcome
	exitCode int
	message  string
}

func Ended() Ending {
	return Ending{outcome: protocol.CompletionEnded}
}

func Stopped(exitCode int) Ending {
	return Ending{outcome: protocol.CompletionStopped, exitCode: exitCode}
}

func AgentFailed(message string) Ending {
	return Ending{outcome: protocol.CompletionFailed, exitCode: protocol.NotRun, message: message}
}

func FailedTurn(message string) Ending {
	return Ending{outcome: protocol.CompletionFailed, exitCode: 1, message: message}
}

func NotPrepared(message string) Ending {
	return Ending{outcome: protocol.CompletionSetupFailed, exitCode: protocol.NotRun, message: message}
}

func (e Ending) Outcome() protocol.CompletionOutcome {
	return e.outcome
}

func (e Ending) completion() protocol.Completion {
	return protocol.Completion{Outcome: e.outcome, ExitCode: e.exitCode, Message: e.message}
}

type Trigger struct {
	kind   TriggerKind
	ending Ending
	cause  error
}

func Prepared() Trigger { return Trigger{kind: WorkspaceReady} }

func Started() Trigger { return Trigger{kind: AgentStarted} }

func Exited(ending Ending) Trigger { return Trigger{kind: AgentExited, ending: ending} }

func HaltedBeforeStart() Trigger {
	return Trigger{kind: Halted, ending: Stopped(protocol.NotRun)}
}

func FailedRun(ending Ending) Trigger { return Trigger{kind: Errored, ending: ending} }

func Sent() Trigger { return Trigger{kind: ReportSent} }

func Refused(cause error) Trigger { return Trigger{kind: ReportRefused, cause: cause} }

func Stopping() Trigger { return Trigger{kind: HostStopped} }

func LostLease(cause error) Trigger { return Trigger{kind: LeaseLost, cause: cause} }

type State struct {
	phase  Phase
	ending Ending
	cause  error
}

func Start() State {
	return State{phase: Preparing}
}

func Next(from State, trigger Trigger) (State, error) {
	to, ok := transitions[from.phase][trigger.kind]
	if !ok {
		return from, fmt.Errorf("a run cannot be %s while %s", trigger.kind, from.phase)
	}

	switch to {
	case Reporting:
		if trigger.ending.outcome == "" {
			return from, fmt.Errorf("a run cannot be %s without how its turn ended", trigger.kind)
		}
		return State{phase: to, ending: trigger.ending}, nil
	case Reported:
		return State{phase: to, ending: from.ending}, nil
	case Unreported:
		if trigger.cause == nil {
			return from, fmt.Errorf("a run cannot be %s without why", trigger.kind)
		}
		return State{phase: to, ending: from.ending, cause: trigger.cause}, nil
	case Lost:
		if trigger.cause == nil {
			return from, fmt.Errorf("a run cannot be %s without why", trigger.kind)
		}
		return State{phase: to, cause: trigger.cause}, nil
	default:
		return State{phase: to}, nil
	}
}

func (s State) Phase() Phase { return s.phase }

func (s State) Ending() (Ending, bool) {
	switch s.phase {
	case Reporting, Reported, Unreported:
		return s.ending, true
	}
	return Ending{}, false
}

func (s State) Cause() error { return s.cause }

func (s State) String() string { return s.phase.String() }

func (s State) LogValue() slog.Value {
	if ending, ok := s.Ending(); ok {
		return slog.GroupValue(slog.String("phase", s.phase.String()), slog.String("outcome", string(ending.outcome)))
	}
	return slog.StringValue(s.phase.String())
}

func (p Phase) String() string {
	switch p {
	case Preparing:
		return "preparing"
	case Ready:
		return "ready"
	case Running:
		return "running"
	case Reporting:
		return "reporting"
	case Reported:
		return "reported"
	case Unreported:
		return "unreported"
	case Left:
		return "left"
	case Lost:
		return "lost"
	}
	return "unknown"
}

func (k TriggerKind) String() string {
	switch k {
	case WorkspaceReady:
		return "prepared"
	case AgentStarted:
		return "started"
	case AgentExited:
		return "exited"
	case Halted:
		return "halted"
	case Errored:
		return "failed"
	case ReportSent:
		return "reported"
	case ReportRefused:
		return "refused"
	case HostStopped:
		return "left"
	case LeaseLost:
		return "lost"
	}
	return "unknown"
}
