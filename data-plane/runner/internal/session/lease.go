package session

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"time"
)

type leasePhase int

const (
	leaseHeld leasePhase = iota
	leaseStopRequested
	leaseReporting
	leaseReportingRefused
	leaseEnded
	leaseReleased
	leaseLost
)

type leaseEvent int

const (
	stopAsked leaseEvent = iota
	reportStarted
	reportSent
	reportFailed
	reportFailedAfterStop
	renewalRefused
	released
)

var leaseTransitions = map[leasePhase]map[leaseEvent]leasePhase{
	leaseHeld: {
		stopAsked:      leaseStopRequested,
		reportStarted:  leaseReporting,
		renewalRefused: leaseLost,
		released:       leaseReleased,
	},
	leaseStopRequested: {
		reportStarted:  leaseReporting,
		renewalRefused: leaseLost,
		released:       leaseReleased,
	},
	leaseReporting: {
		reportSent:            leaseEnded,
		reportFailed:          leaseHeld,
		reportFailedAfterStop: leaseStopRequested,
		renewalRefused:        leaseReportingRefused,
		released:              leaseReleased,
	},
	leaseReportingRefused: {
		reportSent:            leaseEnded,
		reportFailed:          leaseLost,
		reportFailedAfterStop: leaseLost,
		released:              leaseReleased,
	},
}

func nextLease(from leasePhase, event leaseEvent) (leasePhase, error) {
	to, ok := leaseTransitions[from][event]
	if !ok {
		return from, fmt.Errorf("a lease cannot be %s while %s", event, from)
	}
	return to, nil
}

type LeaseLostError struct {
	cause error
}

func (e *LeaseLostError) Error() string {
	return "the run is no longer leased by this runner: " + e.cause.Error()
}

func (e *LeaseLostError) Unwrap() error { return e.cause }

func (*LeaseLostError) RunNoLongerLeased() bool { return true }

type lostRun interface {
	RunNoLongerLeased() bool
}

func RunLost(err error) bool {
	if lost, ok := err.(lostRun); ok && lost.RunNoLongerLeased() {
		return true
	}
	switch wrapped := err.(type) {
	case interface{ Unwrap() error }:
		return RunLost(wrapped.Unwrap())
	case interface{ Unwrap() []error }:
		for _, each := range wrapped.Unwrap() {
			if RunLost(each) {
				return true
			}
		}
	}
	return false
}

type lease struct {
	mu            sync.Mutex
	phase         leasePhase
	stopRequested chan struct{}
	lostSignal    chan struct{}
	refusal       error
	lostBecause   *LeaseLostError
	lose          context.CancelCauseFunc
	stopRenewing  context.CancelFunc
	renewed       chan struct{}
}

func holdLease(ctx context.Context, renewer Journal, runID string, every time.Duration, log *slog.Logger) (context.Context, *lease) {
	run, lose := context.WithCancelCause(ctx)
	renewing, stopRenewing := context.WithCancel(context.WithoutCancel(ctx))
	held := &lease{
		stopRequested: make(chan struct{}),
		lostSignal:    make(chan struct{}),
		lose:          lose,
		stopRenewing:  stopRenewing,
		renewed:       make(chan struct{}),
	}

	go func() {
		defer close(held.renewed)
		ticker := time.NewTicker(every)
		defer ticker.Stop()

		for {
			select {
			case <-renewing.Done():
				return
			case <-ticker.C:
			}

			stop, err := renewer.RenewLease(renewing, runID)
			switch {
			case RunLost(err):
				if held.refused(err) {
					log.Info("the run is no longer leased by this runner", "error", err)
				}
				return
			case err != nil:
				if renewing.Err() == nil {
					log.Warn("could not renew lease", "error", err)
				}
			case stop:
				if held.askStop() {
					log.Info("a person requested a stop")
				}
			}
		}
	}()

	return run, held
}

func (l *lease) advance(event leaseEvent) error {
	next, err := nextLease(l.phase, event)
	if err != nil {
		return err
	}
	l.phase = next
	if next == leaseLost {
		l.lostBecause = &LeaseLostError{cause: l.refusal}
		close(l.lostSignal)
		l.lose(l.lostBecause)
	}
	return nil
}

func (l *lease) askStop() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := l.advance(stopAsked); err != nil {
		return false
	}
	close(l.stopRequested)
	return true
}

func (l *lease) refused(cause error) bool {
	if l == nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, err := nextLease(l.phase, renewalRefused); err != nil {
		return false
	}
	l.refusal = cause
	return l.advance(renewalRefused) == nil
}

func (l *lease) reporting() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.advance(reportStarted)
}

func (l *lease) reported() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.advance(reportSent)
}

func (l *lease) reportRefused() error {
	if l == nil {
		return nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.wasStopped() {
		return l.advance(reportFailedAfterStop)
	}
	return l.advance(reportFailed)
}

func (l *lease) lost() (*LeaseLostError, bool) {
	if l == nil {
		return nil, false
	}
	select {
	case <-l.lostSignal:
		return l.lostBecause, true
	default:
		return nil, false
	}
}

func (l *lease) bound(ctx context.Context) (context.Context, context.CancelFunc) {
	bounded, cancel := context.WithCancelCause(ctx)
	if l == nil {
		return bounded, func() { cancel(nil) }
	}
	done := make(chan struct{})
	go func() {
		select {
		case <-l.lostSignal:
			cancel(l.lostBecause)
		case <-done:
		}
	}()
	return bounded, func() {
		close(done)
		cancel(nil)
	}
}

func (l *lease) release() {
	l.mu.Lock()
	_ = l.advance(released)
	l.mu.Unlock()

	l.stopRenewing()
	<-l.renewed
}

func (l *lease) end() {
	l.release()
	l.lose(context.Canceled)
}

func (l *lease) stopping() <-chan struct{} {
	if l == nil {
		return nil
	}
	return l.stopRequested
}

func (l *lease) wasStopped() bool {
	if l == nil {
		return false
	}
	select {
	case <-l.stopRequested:
		return true
	default:
		return false
	}
}

func (p leasePhase) String() string {
	switch p {
	case leaseHeld:
		return "held"
	case leaseStopRequested:
		return "stop requested"
	case leaseReporting:
		return "reporting"
	case leaseReportingRefused:
		return "reporting after a refused renewal"
	case leaseEnded:
		return "ended"
	case leaseReleased:
		return "released"
	case leaseLost:
		return "lost"
	}
	return "unknown"
}

func (e leaseEvent) String() string {
	switch e {
	case stopAsked:
		return "asked to stop"
	case reportStarted:
		return "reporting"
	case reportSent:
		return "reported"
	case reportFailed, reportFailedAfterStop:
		return "not reported"
	case renewalRefused:
		return "refused a renewal"
	case released:
		return "released"
	}
	return "unknown"
}
