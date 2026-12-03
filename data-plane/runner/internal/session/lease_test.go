package session

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"
)

func TestTheLeaseTakesOnlyItsEvents(t *testing.T) {
	legal := map[leasePhase]map[leaseEvent]leasePhase{
		leaseHeld:          {stopAsked: leaseStopRequested, reportStarted: leaseReporting, renewalRefused: leaseLost, released: leaseReleased},
		leaseStopRequested: {reportStarted: leaseReporting, renewalRefused: leaseLost, released: leaseReleased},
		leaseReporting: {
			reportSent: leaseEnded, reportFailed: leaseHeld, reportFailedAfterStop: leaseStopRequested,
			renewalRefused: leaseReportingRefused, released: leaseReleased,
		},
		leaseReportingRefused: {
			reportSent: leaseEnded, reportFailed: leaseLost, reportFailedAfterStop: leaseLost, released: leaseReleased,
		},
	}

	phases := []leasePhase{leaseHeld, leaseStopRequested, leaseReporting, leaseReportingRefused, leaseEnded, leaseReleased, leaseLost}
	for _, from := range phases {
		for _, event := range []leaseEvent{stopAsked, reportStarted, reportSent, reportFailed, reportFailedAfterStop, renewalRefused, released} {
			next, err := nextLease(from, event)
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

type renewals struct {
	Journal
	mu    sync.Mutex
	count int
	stop  int
	lose  int
}

func (r *renewals) RenewLease(context.Context, string) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.count++
	if r.lose > 0 && r.count >= r.lose {
		return false, &LeaseLostError{cause: errors.New("taken")}
	}
	return r.stop > 0 && r.count >= r.stop, nil
}

func (r *renewals) counted() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.count
}

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func TestALeaseAskedToStopKeepsRenewing(t *testing.T) {
	renewer := &renewals{stop: 1}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()

	select {
	case <-held.stopping():
	case <-time.After(5 * time.Second):
		t.Fatal("no stop came")
	}
	for renewer.counted() < 5 {
		time.Sleep(time.Millisecond)
	}
	if run.Err() != nil || !held.wasStopped() {
		t.Errorf("a stop ended the run's context: %v", run.Err())
	}
}

func TestALostLeaseEndsTheRunsContextWithWhy(t *testing.T) {
	renewer := &renewals{lose: 2}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()

	<-run.Done()
	lost, ok := held.lost()
	var cause *LeaseLostError
	if !ok || !lost.RunNoLongerLeased() || !errors.As(context.Cause(run), &cause) {
		t.Fatalf("the run ended with %v", context.Cause(run))
	}

	at := renewer.counted()
	time.Sleep(20 * time.Millisecond)
	if renewer.counted() != at {
		t.Error("a lost lease was renewed again")
	}
}

func TestAReleasedLeaseIsNeverRenewedAgainNorLost(t *testing.T) {
	renewer := &renewals{lose: 1_000_000}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	for renewer.counted() < 3 {
		time.Sleep(time.Millisecond)
	}

	held.release()
	at := renewer.counted()
	time.Sleep(20 * time.Millisecond)
	if renewer.counted() != at {
		t.Error("a released lease was renewed")
	}
	if run.Err() != nil {
		t.Errorf("releasing the lease ended the run's context: %v", context.Cause(run))
	}
	held.release()
	held.end()
}

func TestALeaseOutlivesTheHostStoppingUntilReleased(t *testing.T) {
	host, stop := context.WithCancel(context.Background())
	renewer := &renewals{}
	run, held := holdLease(host, renewer, "run_1", time.Millisecond, quiet)
	defer held.end()

	stop()
	<-run.Done()
	at := renewer.counted()
	for renewer.counted() < at+3 {
		time.Sleep(time.Millisecond)
	}
	if _, lost := held.lost(); lost {
		t.Error("a host that stops lost the lease")
	}
}

func TestARenewalRefusedWhileTheRunReportsDoesNotLoseTheRun(t *testing.T) {
	renewer := &renewals{lose: 3}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()
	if err := held.reporting(); err != nil {
		t.Fatal(err)
	}

	for renewer.counted() < 3 {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	if run.Err() != nil || renewer.counted() != 3 {
		t.Errorf("the run ended with %v after %d renewals", context.Cause(run), renewer.counted())
	}
}

func lostLease() *lease {
	gone := &lease{phase: leaseLost, lostSignal: make(chan struct{}), lostBecause: &LeaseLostError{cause: errors.New("taken")}}
	close(gone.lostSignal)
	return gone
}

func TestAFailedReportHoldsTheLeaseAgainSoALaterLossStillCounts(t *testing.T) {
	renewer := &renewals{}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()
	if err := held.reporting(); err != nil {
		t.Fatal(err)
	}
	if err := held.reportRefused(); err != nil {
		t.Fatal(err)
	}

	renewer.mu.Lock()
	renewer.lose = renewer.count + 1
	renewer.mu.Unlock()
	<-run.Done()
	if _, lost := held.lost(); !lost {
		t.Errorf("a loss after a failed report ended the run with %v", context.Cause(run))
	}
}

func TestAFailedReportAfterAStopKeepsTheStop(t *testing.T) {
	renewer := &renewals{stop: 1}
	_, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()
	<-held.stopping()
	if err := held.reporting(); err != nil {
		t.Fatal(err)
	}
	if err := held.reportRefused(); err != nil {
		t.Fatal(err)
	}

	held.mu.Lock()
	phase := held.phase
	held.mu.Unlock()
	if phase != leaseStopRequested || held.askStop() {
		t.Errorf("a failed report after a stop left the lease %s", phase)
	}
}

func TestWorkBoundToTheLeaseEndsWhenItIsLostEvenAfterTheRunEnded(t *testing.T) {
	host, stop := context.WithCancel(context.Background())
	renewer := &renewals{}
	_, held := holdLease(host, renewer, "run_1", time.Millisecond, quiet)
	defer held.end()
	stop()

	archiving, unbind := held.bound(context.WithoutCancel(host))
	defer unbind()
	renewer.mu.Lock()
	renewer.lose = renewer.count + 1
	renewer.mu.Unlock()

	<-archiving.Done()
	var lost *LeaseLostError
	if !errors.As(context.Cause(archiving), &lost) {
		t.Errorf("archiving ended with %v", context.Cause(archiving))
	}
}

func refusedWhileReporting(t *testing.T) (context.Context, *lease) {
	t.Helper()
	renewer := &renewals{lose: 3}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	t.Cleanup(held.end)
	if err := held.reporting(); err != nil {
		t.Fatal(err)
	}
	for {
		held.mu.Lock()
		phase := held.phase
		held.mu.Unlock()
		if phase == leaseReportingRefused {
			return run, held
		}
		time.Sleep(time.Millisecond)
	}
}

func TestARenewalRefusedWhileReportingIsALossIfTheReportFails(t *testing.T) {
	run, held := refusedWhileReporting(t)
	if run.Err() != nil {
		t.Fatalf("the run ended before its report failed: %v", context.Cause(run))
	}

	if err := held.reportRefused(); err != nil {
		t.Fatal(err)
	}
	var lost *LeaseLostError
	if _, ok := held.lost(); !ok || !errors.As(context.Cause(run), &lost) || lost.Unwrap() == nil {
		t.Errorf("a failed report after a refused renewal ended the run with %v", context.Cause(run))
	}
}

func TestARenewalRefusedWhileReportingEndsTheLeaseIfTheReportIsSent(t *testing.T) {
	run, held := refusedWhileReporting(t)

	if err := held.reported(); err != nil {
		t.Fatal(err)
	}
	if _, ok := held.lost(); ok || run.Err() != nil {
		t.Errorf("a sent report after a refused renewal lost the run: %v", context.Cause(run))
	}
	if held.refused(errors.New("taken")) {
		t.Error("an ended lease took a refusal")
	}
}

type notLeased bool

func (n notLeased) Error() string           { return "answered" }
func (n notLeased) RunNoLongerLeased() bool { return bool(n) }

func TestARunIsLostIfAnyErrorItEndedWithSaysSo(t *testing.T) {
	for _, c := range []struct {
		name string
		err  error
		want bool
	}{
		{"nothing", nil, false},
		{"another failure", errors.New("down"), false},
		{"lost", &LeaseLostError{cause: errors.New("taken")}, true},
		{"wrapped", fmt.Errorf("leave: %w", notLeased(true)), true},
		{"after a failure that is not a loss", errors.Join(notLeased(false), notLeased(true)), true},
		{"deep in a join", errors.Join(errors.New("setup"), fmt.Errorf("report: %w", errors.Join(notLeased(false), notLeased(true)))), true},
		{"only answers that are not losses", errors.Join(notLeased(false), errors.New("down")), false},
	} {
		if got := RunLost(c.err); got != c.want {
			t.Errorf("%s: lost %t, want %t", c.name, got, c.want)
		}
	}
}
