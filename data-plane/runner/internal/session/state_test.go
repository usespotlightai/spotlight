package session_test

import (
	"errors"
	"testing"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/session"
)

var everyTrigger = map[string]session.Trigger{
	"prepared": session.Prepared(),
	"started":  session.Started(),
	"exited":   session.Exited(session.Ended()),
	"halted":   session.HaltedBeforeStart(),
	"failed":   session.FailedRun(session.NotPrepared("no checkout")),
	"reported": session.Sent(),
	"refused":  session.Refused(errors.New("unreachable")),
	"left":     session.Stopping(),
	"lost":     session.LostLease(errors.New("taken")),
}

var reach = map[session.Phase][]session.Trigger{
	session.Preparing:  {},
	session.Ready:      {session.Prepared()},
	session.Running:    {session.Prepared(), session.Started()},
	session.Reporting:  {session.Prepared(), session.Started(), session.Exited(session.Ended())},
	session.Reported:   {session.Prepared(), session.Started(), session.Exited(session.Ended()), session.Sent()},
	session.Unreported: {session.Prepared(), session.Started(), session.Exited(session.Ended()), session.Refused(errors.New("down"))},
	session.Left:       {session.Stopping()},
	session.Lost:       {session.LostLease(errors.New("taken"))},
}

func reached(t *testing.T, phase session.Phase) session.State {
	t.Helper()
	state := session.Start()
	for _, trigger := range reach[phase] {
		next, err := session.Next(state, trigger)
		if err != nil {
			t.Fatalf("reaching %s: %v", phase, err)
		}
		state = next
	}
	if state.Phase() != phase {
		t.Fatalf("reached %s, not %s", state, phase)
	}
	return state
}

func TestEachPhaseTakesOnlyItsTriggers(t *testing.T) {
	legal := map[session.Phase]map[string]session.Phase{
		session.Preparing: {"prepared": session.Ready, "halted": session.Reporting, "failed": session.Reporting, "left": session.Left, "lost": session.Lost},
		session.Ready:     {"started": session.Running, "halted": session.Reporting, "failed": session.Reporting, "left": session.Left, "lost": session.Lost},
		session.Running:   {"exited": session.Reporting, "failed": session.Reporting, "left": session.Left, "lost": session.Lost},
		session.Reporting: {"reported": session.Reported, "refused": session.Unreported, "left": session.Left, "lost": session.Lost},
	}

	for phase := range reach {
		for name, trigger := range everyTrigger {
			from := reached(t, phase)
			next, err := session.Next(from, trigger)
			want, ok := legal[phase][name]
			switch {
			case ok && err != nil:
				t.Errorf("%s while %s was refused: %v", name, phase, err)
			case ok && next.Phase() != want:
				t.Errorf("%s while %s went to %s, want %s", name, phase, next, want)
			case !ok && err == nil:
				t.Errorf("%s while %s went to %s, want it refused", name, phase, next)
			case !ok && next != from:
				t.Errorf("a refused %s moved the run from %s to %s", name, phase, next)
			}
		}
	}
}

func TestARunReportsHowItsTurnEnded(t *testing.T) {
	state := reached(t, session.Running)
	state, err := session.Next(state, session.Exited(session.FailedTurn("boom")))
	if err != nil {
		t.Fatal(err)
	}
	state, err = session.Next(state, session.Sent())
	if err != nil {
		t.Fatal(err)
	}

	ending, ok := state.Ending()
	if !ok || ending.Outcome() != protocol.CompletionFailed {
		t.Errorf("a reported run holds %v, %t", ending.Outcome(), ok)
	}
}

func TestOnlyARunThatEndedItsTurnHasAnEnding(t *testing.T) {
	for _, phase := range []session.Phase{session.Preparing, session.Ready, session.Running, session.Left, session.Lost} {
		if _, ok := reached(t, phase).Ending(); ok {
			t.Errorf("a run %s has an ending", phase)
		}
	}
}

func TestARunCannotReportWithoutAnEnding(t *testing.T) {
	if _, err := session.Next(reached(t, session.Running), session.Exited(session.Ending{})); err == nil {
		t.Error("a turn that ended no way was taken")
	}
	if _, err := session.Next(reached(t, session.Preparing), session.FailedRun(session.Ending{})); err == nil {
		t.Error("a failure that ended no way was taken")
	}
}

func TestARunThatEndsWithoutAReportSaysWhy(t *testing.T) {
	if _, err := session.Next(reached(t, session.Reporting), session.Refused(nil)); err == nil {
		t.Error("a refused report without a reason was taken")
	}
	if _, err := session.Next(reached(t, session.Running), session.LostLease(nil)); err == nil {
		t.Error("a lost lease without a reason was taken")
	}

	lost, err := session.Next(reached(t, session.Running), session.LostLease(errors.New("taken")))
	if err != nil || lost.Cause() == nil {
		t.Errorf("a lost run keeps no cause: %v", err)
	}
}
