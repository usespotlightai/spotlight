package session

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
)

const maxJournalledDiff = 1_000_000

func (o Options) journalDiff(
	ctx context.Context, run protocol.Run, dir string, journal *journalWriter, log *slog.Logger,
) {
	checking := stackcheck.Options{Dir: dir, As: account.OwnerOf(o.AgentUser), Log: log, Env: o.ProxyEnv}
	diffed := protocol.WorkingCopyDiff{Checkouts: make([]protocol.CheckoutDiff, 0, len(run.Spec.Checkouts))}
	left := maxJournalledDiff

	for _, checkout := range run.Spec.Checkouts {
		diffing := checking.Changes
		if checkout.DiffOf == protocol.DiffOfCommits {
			diffing = checking.CommittedChanges
		}

		diff, err := diffing(ctx, filepath.Join(dir, checkout.Path))
		if err != nil {
			log.Warn("could not diff a checkout for the journal", "path", checkout.Path, "error", err)
			diffed = protocol.WorkingCopyDiff{Failed: fmt.Sprintf("could not diff %s: %v", checkout.Path, err)}
			break
		}

		kept := cutDiff(diff, left)
		left -= len(kept)
		diffed.Checkouts = append(diffed.Checkouts, protocol.CheckoutDiff{
			Path:              checkout.Path,
			Diff:              kept,
			ChangedLines:      changedLinesIn(diff),
			Cut:               len(kept) < len(diff),
			ChangedSinceStart: changedSinceStart(ctx, checking, filepath.Join(dir, checkout.Path), run.ID, log),
		})
	}

	data, err := json.Marshal(diffed)
	if err != nil {
		return
	}
	journal.record(ctx, protocol.Event{Type: protocol.EventWorkingCopyDiff, Data: data})
}

func changedSinceStart(
	ctx context.Context, checking stackcheck.Options, checkout, runID string, log *slog.Logger,
) *bool {
	changed, err := checking.ChangedSinceStart(ctx, checkout, runID)
	if err != nil {
		log.Warn("could not tell whether the run changed a checkout", "checkout", checkout, "error", err)
		return nil
	}

	return &changed
}

// cutDiff keeps whole files and hunks: it cuts before the last one that would pass the limit.
func cutDiff(diff string, limit int) string {
	if len(diff) <= limit {
		return diff
	}

	kept := diff[:max(limit, 0)]
	for end := len(kept); end > 0; {
		at := strings.LastIndex(kept[:end], "\n")
		if at < 0 {
			break
		}
		next := diff[at+1:]
		if strings.HasPrefix(next, "diff --git ") || strings.HasPrefix(next, "@@ ") {
			return diff[:at]
		}
		end = at
	}

	return ""
}

func changedLinesIn(diff string) int {
	changed := 0
	inHunk := false

	for line := range strings.SplitSeq(diff, "\n") {
		switch {
		case strings.HasPrefix(line, "diff --git "):
			inHunk = false
		case strings.HasPrefix(line, "@@ "):
			inHunk = true
		case inHunk && (strings.HasPrefix(line, "+") || strings.HasPrefix(line, "-")):
			changed++
		}
	}

	return changed
}
