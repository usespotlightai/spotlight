package session

import (
	"context"
	"fmt"
	"log/slog"
	"path/filepath"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
)

const startStep = "start"

type startingPoints interface {
	RecordStartingPoint(ctx context.Context, runID string, point protocol.StartingPoint) error
}

func (a *archiver) started(ctx context.Context) {
	if !a.run.Spec.StartingPoint {
		return
	}

	if err := recordStart(ctx, a.owner, a.control, a.run, a.space.Dir, a.restoredFrom, a.log); err != nil {
		a.noted(startStep, true, "Where the run started was not recorded: %v", err)
	}
}

func (a *archiver) heads(ctx context.Context) []protocol.CheckoutHead {
	if !a.run.Spec.StartingPoint {
		return nil
	}

	ended, err := heads(ctx, a.owner, a.space.Dir, a.run.Spec.Checkouts)
	if err != nil {
		a.log.Warn("the commits the turn ended at were not read", "err", err)
		return nil
	}

	return ended
}

func recordStart(ctx context.Context, as account.Owner, to startingPoints, run protocol.Run, dir, restoredFrom string, log *slog.Logger) error {
	checkouts, err := heads(ctx, as, dir, run.Spec.Checkouts)
	if err != nil {
		return err
	}
	for at, checkout := range run.Spec.Checkouts {
		base, err := gitIn(ctx, as, filepath.Join(dir, checkout.Path))("rev-parse", "--verify", "--quiet", baseBranchOf(checkout)+"^{commit}")
		if err != nil {
			log.Warn("the commit the base branch was at was not read, so a replay rewinds by time", "checkout", checkout.Path, "base", baseBranchOf(checkout), "err", err)
			continue
		}
		checkouts[at].Base = base
	}

	point := protocol.StartingPoint{Attempt: run.Attempt, Checkouts: checkouts}
	if restoredFrom != "" {
		point.ArchiveID = &restoredFrom
	}

	return to.RecordStartingPoint(ctx, run.ID, point)
}

func heads(ctx context.Context, as account.Owner, dir string, checkouts []protocol.Checkout) ([]protocol.CheckoutHead, error) {
	started := make([]protocol.CheckoutHead, 0, len(checkouts))

	for _, checkout := range checkouts {
		commit, err := gitIn(ctx, as, filepath.Join(dir, checkout.Path))("rev-parse", "--verify", "HEAD")
		if err != nil {
			return nil, fmt.Errorf("read the commit %s is at: %w: %s", checkout.Path, err, commit)
		}

		started = append(started, protocol.CheckoutHead{Path: checkout.Path, Commit: commit})
	}

	return started, nil
}
