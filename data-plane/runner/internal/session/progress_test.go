package session

import (
	"context"
	"errors"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

type completions struct {
	Journal
	sent []protocol.Completion
	err  error
}

func (c *completions) Complete(_ context.Context, _ string, done protocol.Completion) error {
	if err := done.Validate(); err != nil {
		return err
	}
	c.sent = append(c.sent, done)
	return c.err
}

func TestProgressReportsOnlyWhileReporting(t *testing.T) {
	lifecycle := &progress{state: Start()}
	sent := &completions{}

	if err := lifecycle.report(context.Background(), sent, "run_1", turnReport{}); err == nil || len(sent.sent) > 0 {
		t.Fatalf("a run that is preparing reported: %v", err)
	}

	for _, trigger := range []Trigger{Prepared(), Started(), Exited(Stopped(0))} {
		if err := lifecycle.advance(trigger); err != nil {
			t.Fatal(err)
		}
	}
	if err := lifecycle.report(context.Background(), sent, "run_1", turnReport{sessionID: "session_1"}); err != nil {
		t.Fatal(err)
	}
	if lifecycle.state.Phase() != Reported || len(sent.sent) != 1 || sent.sent[0].Outcome != protocol.CompletionStopped || sent.sent[0].SessionID != "session_1" {
		t.Errorf("reported %+v and is %s", sent.sent, lifecycle.state)
	}

	if err := lifecycle.report(context.Background(), sent, "run_1", turnReport{}); err == nil || len(sent.sent) != 1 {
		t.Errorf("a run reported twice: %v", err)
	}
}

func TestProgressThatCannotReportIsUnreported(t *testing.T) {
	lifecycle := &progress{state: Start()}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}

	err := lifecycle.report(context.Background(), &completions{err: errors.New("down")}, "run_1", turnReport{})
	if err == nil || lifecycle.state.Phase() != Unreported {
		t.Errorf("a refused report left the run %s: %v", lifecycle.state, err)
	}
}

func TestARunWhoseLeaseIsLostBeforeItReportsEndsLostAndSendsNothing(t *testing.T) {
	lifecycle := &progress{state: Start(), lease: lostLease()}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}
	sent := &completions{}

	err := lifecycle.report(context.Background(), sent, "run_1", turnReport{})
	var lost *LeaseLostError
	if !errors.As(err, &lost) || lifecycle.state.Phase() != Lost || len(sent.sent) > 0 {
		t.Errorf("a run with a lost lease is %s, sent %+v: %v", lifecycle.state, sent.sent, err)
	}
}

func TestProgressLeavesByWhyItsContextEnded(t *testing.T) {
	running, stop := context.WithCancel(context.Background())
	lifecycle := &progress{state: Start()}
	if left, err := lifecycle.left(running); left || err != nil {
		t.Fatalf("a live run left: %v", err)
	}

	stop()
	if left, err := lifecycle.left(running); !left || err != nil || lifecycle.state.Phase() != Left {
		t.Errorf("a stopped host left the run %s: %v", lifecycle.state, err)
	}

	taken, lose := context.WithCancel(context.Background())
	lose()
	lifecycle = &progress{state: Start(), lease: lostLease()}
	if left, err := lifecycle.left(taken); !left || err != nil || lifecycle.state.Phase() != Lost {
		t.Errorf("a lost lease left the run %s: %v", lifecycle.state, err)
	}
}

func TestEveryEndingIsAValidCompletion(t *testing.T) {
	for _, ending := range []Ending{
		Ended(), Stopped(0), Stopped(-1), AgentFailed("gone"), AgentFailed(""), FailedTurn("boom"), NotPrepared("no checkout"),
	} {
		if err := ending.completion().Validate(); err != nil {
			t.Errorf("%s: %v", ending.Outcome(), err)
		}
	}
}

func TestAReportRefusedBecauseTheRunIsTakenLosesTheRun(t *testing.T) {
	run, held := holdLease(context.Background(), &renewals{}, "run_1", time.Hour, quiet)
	defer held.end()
	lifecycle := &progress{state: Start(), lease: held}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}

	err := lifecycle.report(context.Background(), &completions{err: &LeaseLostError{cause: errors.New("taken")}}, "run_1", turnReport{})
	var lost *LeaseLostError
	if !errors.As(err, &lost) || lifecycle.state.Phase() != Lost || run.Err() == nil {
		t.Errorf("a report refused as taken left the run %s: %v", lifecycle.state, err)
	}
}

type refusedWhileSending struct {
	Journal
	held    *lease
	renewer *renewals
}

func (r refusedWhileSending) Complete(context.Context, string, protocol.Completion) error {
	r.renewer.mu.Lock()
	r.renewer.lose = r.renewer.count + 1
	r.renewer.mu.Unlock()
	for {
		r.held.mu.Lock()
		phase := r.held.phase
		r.held.mu.Unlock()
		if phase == leaseReportingRefused {
			return errors.New("down")
		}
		time.Sleep(time.Millisecond)
	}
}

func TestAReportThatFailsAfterARefusedRenewalLosesTheRun(t *testing.T) {
	renewer := &renewals{}
	run, held := holdLease(context.Background(), renewer, "run_1", time.Millisecond, quiet)
	defer held.end()
	lifecycle := &progress{state: Start(), lease: held}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}

	err := lifecycle.report(context.Background(), refusedWhileSending{held: held, renewer: renewer}, "run_1", turnReport{})
	var lost *LeaseLostError
	if !errors.As(err, &lost) || lifecycle.state.Phase() != Lost || run.Err() == nil {
		t.Errorf("a failed report after a refused renewal left the run %s: %v", lifecycle.state, err)
	}
}

func TestARunThatCannotTakeItsLeaseToReportingIsUnreported(t *testing.T) {
	_, held := holdLease(context.Background(), &renewals{}, "run_1", time.Hour, quiet)
	held.end()
	lifecycle := &progress{state: Start(), lease: held}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}
	sent := &completions{}

	err := lifecycle.report(context.Background(), sent, "run_1", turnReport{})
	if err == nil || lifecycle.state.Phase() != Unreported || len(sent.sent) > 0 {
		t.Errorf("a run whose lease was released is %s, sent %+v: %v", lifecycle.state, sent.sent, err)
	}
}

func TestAReportRefusedBecauseTheRunIsTakenLosesARunThatHeldNoLease(t *testing.T) {
	lifecycle := &progress{state: Start()}
	if err := lifecycle.advance(FailedRun(NotPrepared("no checkout"))); err != nil {
		t.Fatal(err)
	}

	err := lifecycle.report(context.Background(), &completions{err: &LeaseLostError{cause: errors.New("taken")}}, "run_1", turnReport{})
	if err == nil || lifecycle.state.Phase() != Lost {
		t.Errorf("a report refused as taken left the run %s: %v", lifecycle.state, err)
	}
}
