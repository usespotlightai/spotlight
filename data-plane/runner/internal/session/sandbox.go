package session

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/archive"
	"usespotlight.ai/data-plane/runner/internal/workspace"
)

type SandboxArchives interface {
	WorkingCopyArchive(ctx context.Context) (*protocol.StoredArchive, error)
	GrantArchive(ctx context.Context, request protocol.ArchiveRequest) (protocol.ArchiveGrant, error)
	CompleteArchive(ctx context.Context, archiveID string) error
}

type SandboxOptions struct {
	Workspace string
	Archives  SandboxArchives
	Transport http.RoundTripper
	AgentUser *account.User
	Log       *slog.Logger
	// WorkingCopy is set when the host keeps the workspace in a store of its working copy hook.
	WorkingCopy *HostWorkingCopy
}

func (s *Sandbox) Open(ctx context.Context, opts SandboxOptions) error {
	space, err := workspace.Open(opts.Workspace)
	if err != nil {
		return err
	}
	s.space = space

	stored, err := opts.Archives.WorkingCopyArchive(ctx)
	if err != nil {
		opts.Log.Warn("could not read the workspace to restore; the first run tries again", "error", err)
		return nil
	}

	restored := kept{archives: true}
	switch {
	case stored != nil && stored.Snapshot != nil:
		if ok, err := opts.WorkingCopy.restoredBy(*stored); !ok {
			opts.Log.Warn("the workspace starts afresh", "reason", err)
			if !errors.As(err, new(rebase)) {
				restored.unrestored = &unrestored{from: opts.WorkingCopy.startsFrom(), why: err}
			}
			break
		}
		restored.archive = stored.ID
		opts.Log.Info("the host restored the workspace", "archive", stored.ID, "snapshot", stored.Snapshot.Name)
	case stored != nil:
		if err := unpackInto(ctx, space, opts.Transport, *stored, nil, os.TempDir(), opts.Log); err != nil {
			opts.Log.Warn("could not restore the workspace; the first run tries again", "error", err)
			return nil
		}
		restored.archive = stored.ID
		restored.moving = opts.WorkingCopy != nil
		opts.Log.Info("restored the workspace", "archive", stored.ID, "size", sized(stored.Size))
	}

	restored.leftByEarlierRun = restored.archive != ""

	if restored.baseline, err = archive.Fingerprint(space.Dir, nil); err != nil {
		opts.Log.Warn("could not take the workspace's fingerprint", "error", err)
	}

	if opts.AgentUser != nil {
		if err := space.ChownAll(opts.AgentUser.UID, opts.AgentUser.GID); err != nil {
			return fmt.Errorf("hand over the restored workspace: %w", err)
		}
	}

	s.kept = &restored
	return nil
}

// DiskFailed returns the error of a disk that failed under the workspace, or nil. No later run can use that workspace.
func (s *Sandbox) DiskFailed() error {
	if s.space == nil {
		return nil
	}
	return s.space.DiskFailed()
}

// Call Archive only between runs. During a run, the run archives the workspace with its own lease.
func (s *Sandbox) Archive(ctx context.Context, opts SandboxOptions) {
	if s.space == nil || s.kept == nil || !s.kept.archives {
		return
	}

	// The control plane can assign the next run while this archives, so it always has a time limit.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), settlesFor(opts.WorkingCopy))
	defer cancel()

	now, err := archive.Fingerprint(s.space.Dir, s.kept.leftOut)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		opts.Log.Warn("could not read the workspace, so the last archive stays the newest", "error", err)
		return
	}
	if err != nil {
		opts.Log.Warn("could not take the workspace's fingerprint", "error", err)
	}
	if now != "" && now == s.kept.baseline && !s.kept.moving {
		opts.Log.Info("the workspace did not change since it was last restored or archived")
		return
	}

	stored, err := store(ctx, opts.WorkingCopy, s.space, opts.Transport, s.kept.leftOut, os.TempDir(), storeCalls{
		grant:    opts.Archives.GrantArchive,
		complete: opts.Archives.CompleteArchive,
	}, opts.Log)
	if err != nil {
		opts.Log.Warn("could not archive the workspace", "error", err)
		return
	}

	s.kept.archive, s.kept.baseline, s.kept.moving = stored.id, now, false
	opts.Log.Info("archived the workspace", "archive", stored.id, "stored", stored.described())
}
