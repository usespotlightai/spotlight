package ports

import (
	"cmp"
	"context"
	"log/slog"
	"slices"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

const (
	every   = 2 * time.Second
	refresh = 5 * time.Minute
)

type Watcher struct {
	Scan   func() ([]protocol.SandboxPort, error)
	Report func(ctx context.Context, ports []protocol.SandboxPort) error
	Log    *slog.Logger

	Every   time.Duration
	Refresh time.Duration
}

func (w Watcher) Run(ctx context.Context) {
	tick := time.NewTicker(cmp.Or(w.Every, every))
	defer tick.Stop()

	var sent []protocol.SandboxPort
	var sentAt time.Time
	reported := false

	for {
		if found, err := w.Scan(); err != nil {
			w.Log.Debug("could not read the sandbox's listening ports", "error", err)
		} else if !reported || !same(found, sent) || time.Since(sentAt) >= cmp.Or(w.Refresh, refresh) {
			if err := w.Report(ctx, found); err != nil {
				if ctx.Err() != nil {
					return
				}
				w.Log.Warn("could not report the sandbox's listening ports; trying again", "error", err)
			} else {
				sent, sentAt, reported = found, time.Now(), true
			}
		}

		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func same(a, b []protocol.SandboxPort) bool {
	return slices.EqualFunc(a, b, func(x, y protocol.SandboxPort) bool {
		return x.Port == y.Port && x.Address == y.Address && x.Process == y.Process &&
			x.Cwd == y.Cwd && x.Title == y.Title && slices.Equal(x.Command, y.Command)
	})
}
