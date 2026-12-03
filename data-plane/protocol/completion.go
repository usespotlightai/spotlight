package protocol

import (
	"errors"
	"fmt"
	"slices"
)

type CompletionOutcome string

const (
	CompletionEnded       CompletionOutcome = "ended"
	CompletionFailed      CompletionOutcome = "failed"
	CompletionSetupFailed CompletionOutcome = "setup-failed"
	CompletionTimedOut    CompletionOutcome = "timed-out"
	CompletionStopped     CompletionOutcome = "stopped"
)

var CompletionOutcomes = []CompletionOutcome{
	CompletionEnded, CompletionFailed, CompletionSetupFailed, CompletionTimedOut, CompletionStopped,
}

const NotRun = -1

type Completion struct {
	Outcome   CompletionOutcome `json:"outcome"`
	ExitCode  int               `json:"exitCode"`
	Message   string            `json:"message,omitempty"`
	Handover  *Handover         `json:"handover,omitempty"`
	SessionID string            `json:"sessionId,omitempty"`
	Heads     []CheckoutHead    `json:"heads,omitempty"`
}

func (c Completion) Validate() error {
	if !slices.Contains(CompletionOutcomes, c.Outcome) {
		return fmt.Errorf("a turn cannot end %q", c.Outcome)
	}

	switch c.Outcome {
	case CompletionEnded:
		if c.ExitCode != 0 {
			return fmt.Errorf("a turn that ended has exit code 0, not %d", c.ExitCode)
		}
	case CompletionFailed:
		if c.ExitCode == 0 {
			return errors.New("a failed turn has an exit code other than 0")
		}
	case CompletionSetupFailed, CompletionTimedOut:
		if c.ExitCode != NotRun {
			return fmt.Errorf("a turn that %s has exit code %d, not %d", c.Outcome, NotRun, c.ExitCode)
		}
		if c.Handover != nil || c.SessionID != "" || len(c.Heads) > 0 {
			return fmt.Errorf("a turn that %s has no handover, session or heads", c.Outcome)
		}
	}

	if c.Message != "" && !c.Outcome.Failed() {
		return fmt.Errorf("a turn that %s has no message", c.Outcome)
	}
	return nil
}

func (o CompletionOutcome) Failed() bool {
	return o == CompletionFailed || o == CompletionSetupFailed || o == CompletionTimedOut
}
