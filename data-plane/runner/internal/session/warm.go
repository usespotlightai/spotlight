package session

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

type WarmOptions struct {
	Mirrors   string
	AgentUser *account.User
	ProxyEnv  map[string]string
	Log       *slog.Logger
}

func (s *Sandbox) Warm(ctx context.Context, warm protocol.WarmSandbox, opts WarmOptions) error {
	if s.space == nil {
		return errors.New("the sandbox has no open workspace")
	}

	checkOut := prepare.FromMirror
	if warm.Base != nil {
		checkOut = prepare.LatestFromMirror
	}
	checkouts := make([]protocol.Checkout, 0, len(warm.Checkouts))
	for _, each := range warm.Checkouts {
		if err := checkOut(ctx, opts.Mirrors, s.space.Dir, each); err != nil {
			return err
		}
		checkouts = append(checkouts, protocol.Checkout{Path: each.Path, Setup: each.Setup})
	}

	if opts.AgentUser != nil {
		if err := s.space.ChownAll(opts.AgentUser.UID, opts.AgentUser.GID); err != nil {
			return fmt.Errorf("hand over the warm workspace: %w", err)
		}
	}

	if s.kept == nil {
		s.kept = &kept{}
	}
	s.kept.archives = false
	if s.setUp == nil {
		s.setUp = setUps{}
	}
	setUp := Options{AgentUser: opts.AgentUser, ProxyEnv: opts.ProxyEnv}
	failures := setUp.setUp(ctx, s.space.Dir, checkouts, sandboxEnv{}, s.setUp, &journalWriter{}, opts.Log)
	if warm.Base != nil {
		return baseSetupFailed(failures)
	}
	for _, failure := range failures {
		opts.Log.Warn("a warm setup failed; the first run sets up again", "path", failure.path, "error", failure.err)
	}

	return nil
}

// baseSetupFailed fails a base on any failed setup: every run that starts from the base would inherit it.
func baseSetupFailed(failures []setupFailure) error {
	failed := make([]error, 0, len(failures))
	for _, failure := range failures {
		failed = append(failed, fmt.Errorf("setup failed for %s: %w", failure.path, failure.err))
	}
	return errors.Join(failed...)
}
