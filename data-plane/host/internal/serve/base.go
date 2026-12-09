package serve

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"time"
	"unicode/utf8"

	"usespotlight.ai/data-plane/host/internal/mirror"
	"usespotlight.ai/data-plane/protocol"
)

const (
	// The working copy closes and the report is sent within this margin before the control plane's window ends.
	baseMargin    = 5 * time.Minute
	baseCloseWait = 3 * time.Minute
	baseBudget    = protocol.BaseBuildWindow - baseMargin
	failureLimit  = 1000
	reasonLimit   = 2000
)

var (
	errNoStore      = errors.New("the pool or trust keeps no working copies in a store, so a base has no store to be kept in")
	errHostStopping = errors.New("the host stopped before the sandbox started")
)

type baseBuild struct {
	id       string
	base     protocol.WarmBase
	budget   time.Duration
	deadline time.Time
	clock    func() time.Time
	timings  protocol.BaseTimings
	err      error
	warm     bool
	built    bool
}

func (h *Host) baseBuildOf(assignment protocol.Assignment) *baseBuild {
	warm := assignment.Work.Warm
	if !assignment.StartsSandboxOnly() || warm == nil || warm.Base == nil {
		return nil
	}
	budget := h.opts.BaseBudget
	if budget <= 0 {
		budget = baseBudget
	}
	return &baseBuild{
		id: assignment.SandboxID, base: *warm.Base, budget: budget, deadline: h.clock().Add(budget), clock: h.clock,
	}
}

func (b *baseBuild) fail(err error) {
	if b != nil && b.err == nil {
		b.err = err
	}
}

func bounded(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	cut := limit - len("...")
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + "..."
}

func (b *baseBuild) since(started time.Time) int64 {
	return b.clock().Sub(started).Milliseconds()
}

func (b *baseBuild) warmed(ended ended, started time.Time) {
	if b == nil {
		return
	}
	b.timings.WarmMs = b.since(started)
	switch {
	case ended.exited && ended.code == 0:
		b.warm = true
	case ended.exited && ended.failure != "":
		b.fail(fmt.Errorf("the runner exited with code %d: %s", ended.code, bounded(ended.failure, failureLimit)))
	case ended.exited:
		b.fail(fmt.Errorf("the runner exited with code %d before the workspace was warm. The host's log has why: spotlight host logs", ended.code))
	default:
		b.fail(errors.New("the host stopped the sandbox before the workspace was warm"))
	}
}

func (b *baseBuild) reason() error {
	if !b.clock().Before(b.deadline) {
		return fmt.Errorf("the build did not finish within %s of its claim", b.budget)
	}
	if b.err != nil {
		return b.err
	}
	return errHostStopping
}

// openBase opens the working copy a base builds in from the base it names, else empty: never from the store's base.
func (h *Host) openBase(ctx context.Context, build *baseBuild, assignment protocol.Assignment, log *slog.Logger) (*sandboxCopy, error) {
	store := h.workingCopyStore()
	if store == nil {
		return nil, errNoStore
	}
	if h.opts.WorkingCopies == nil {
		return nil, errNoWorkingCopies
	}

	opening, cancel := context.WithTimeout(ctx, workingCopyWait)
	defer cancel()

	name, from := nameOf(assignment), build.base.From
	started := build.clock()
	opened, restored, err := h.opts.WorkingCopies.Open(opening, protocol.WorkingCopyStore{Store: store.Store}, name, from)
	build.timings.OpenMs = build.since(started)
	if err != nil {
		return nil, fmt.Errorf("open the working copy: %w", err)
	}

	copy := &sandboxCopy{copy: opened, name: name, store: store.Store}
	if from != "" {
		if !restored {
			copy.closeWithin(ctx, baseCloseWait, log)
			return nil, fmt.Errorf("the store %s holds no snapshot %s to build the base from", store.Store, from)
		}
		copy.base = &from
		log.Info("opened the working copy of the base from another base", "from", from)
	}
	return copy, nil
}

func (h *Host) refreshBaseMirrors(ctx context.Context, build *baseBuild, warm protocol.WarmSandbox) error {
	if h.mirrors == nil || h.workspace == "" {
		return errors.New("this host keeps no mirrors, so the base has nothing to clone from")
	}
	credential, err := h.pool.Credential()
	if err != nil {
		return fmt.Errorf("read the host's credential: %w", err)
	}
	headers := []string{"Authorization: " + credential.Authorization}
	if credential.Trust != "" {
		headers = append(headers, protocol.TrustHeader+": "+credential.Trust)
	}

	for _, checkout := range warm.Checkouts {
		remote, err := url.JoinPath(h.opts.ControlURL, "api", "hosts", "bases", build.id, "git", checkout.Path)
		if err != nil {
			return err
		}
		refreshing, cancel := context.WithTimeout(ctx, mirrorLongest)
		_, err = h.mirrors.Refresh(refreshing, mirror.Fetch{
			Workspace: h.workspace, Repository: checkout.Path, Remote: remote, Headers: headers,
		})
		cancel()
		if err != nil {
			return fmt.Errorf("bring the mirror of %s up to date: %w", checkout.Path, err)
		}
	}
	return nil
}

func (h *Host) finishBase(ctx context.Context, build *baseBuild, copy *sandboxCopy, log *slog.Logger) {
	if copy == nil {
		return
	}

	if build.err == nil && build.warm {
		started := build.clock()
		err := copy.copy.SnapshotBase(ctx, build.base.Name)
		build.timings.SnapshotMs = build.since(started)
		if err != nil {
			build.fail(err)
		} else {
			build.built = true
			log.Info("made the base", "took", build.clock().Sub(started).Round(time.Millisecond))
		}
	}

	started := build.clock()
	copy.closeWithin(ctx, baseCloseWait, log)
	build.timings.CloseMs = build.since(started)
}

func (h *Host) reportBase(ctx context.Context, build *baseBuild, log *slog.Logger) {
	report := protocol.BaseBuildReport{Outcome: protocol.BaseBuilt, Timings: build.timings}
	if !build.built {
		err := build.reason()
		report.Outcome, report.Error = protocol.BaseFailed, h.onHost(err)
		log.Warn("could not build the base", "error", err)
	}
	h.sendBaseReport(ctx, build.id, report, log)
}

// failLeftBases fails the builds whose sandboxes an earlier host process left: a base build does not outlive its host.
func (h *Host) failLeftBases(ctx context.Context, sandboxIDs []string) {
	for _, id := range sandboxIDs {
		report := protocol.BaseBuildReport{
			Outcome: protocol.BaseFailed, Error: h.onHost(errors.New("the host stopped while it built the base")),
		}
		h.sendBaseReport(ctx, id, report, h.log.With("sandboxId", id))
	}
}

func (h *Host) sendBaseReport(ctx context.Context, id string, report protocol.BaseBuildReport, log *slog.Logger) {
	telling, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Minute)
	defer cancel()
	if err := h.pool.ReportBaseBuild(telling, id, report); err != nil {
		log.Error("could not report the base build", "outcome", report.Outcome, "error", err)
	}
}

func (h *Host) onHost(err error) string {
	return bounded(fmt.Sprintf("Host %s: %v", h.now().Name, err), reasonLimit)
}

func (h *Host) clock() time.Time {
	if h.opts.Clock != nil {
		return h.opts.Clock()
	}
	return time.Now()
}
