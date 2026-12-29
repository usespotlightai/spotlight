package session

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"usespotlight.ai/data-plane/egresskit/inject"
	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/acp"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
	"usespotlight.ai/data-plane/runner/internal/otel"
	"usespotlight.ai/data-plane/runner/internal/prepare"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
	"usespotlight.ai/data-plane/runner/internal/workspace"
	"usespotlight.ai/data-plane/telemetry"
)

type Journal interface {
	AppendEvents(ctx context.Context, runID string, events []protocol.Event) error
	RenewLease(ctx context.Context, runID string) (bool, error)
	Complete(ctx context.Context, runID string, done protocol.Completion) error
	UseTool(ctx context.Context, runID, name string, input json.RawMessage) (json.RawMessage, error)
	GenerateChangeStack(ctx context.Context, runID string, request protocol.ChangeStackGenerationRequest) error
	ReplyToReviewComment(ctx context.Context, runID string, reply protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error)
	Trace(ctx context.Context, runID, taskID string) (json.RawMessage, error)
	History(ctx context.Context, runID string, request protocol.HistoryRequest) (json.RawMessage, error)
	SearchView(ctx context.Context, runID string) (json.RawMessage, error)
	RecallMemories(ctx context.Context, runID, words string) (json.RawMessage, error)
	RecallMemory(ctx context.Context, runID, key string) (json.RawMessage, error)
	Remember(ctx context.Context, runID string, remembered protocol.RememberRequest) (json.RawMessage, error)
	Forget(ctx context.Context, runID string, forgotten protocol.ForgetRequest) (json.RawMessage, error)
	DeliveredMemories(ctx context.Context, runID string, keys []string) error
	ProposeCandidate(ctx context.Context, runID string, proposal protocol.CandidateProposal) (json.RawMessage, error)
	RecordCause(ctx context.Context, runID string, record protocol.CauseRecord) (json.RawMessage, error)
	SubmitAssistResult(ctx context.Context, runID string, result json.RawMessage) (json.RawMessage, error)
	ProposeDecisions(ctx context.Context, runID string, decisions []protocol.ProposedDecision) (json.RawMessage, error)
	MaintenanceCorrections(ctx context.Context, runID string) (json.RawMessage, error)
	RecordMaintenanceCheck(ctx context.Context, runID string, check protocol.MaintenanceCheck) (json.RawMessage, error)
	MemoryFiles(ctx context.Context, runID string) ([]protocol.MemoryFile, error)
	Messages(ctx context.Context, runID string) ([]protocol.Message, error)
	AckMessages(ctx context.Context, runID string, upTo int) error
	Attachment(ctx context.Context, runID, attachmentID string, into io.Writer) error
	AskPermission(ctx context.Context, runID string, asked protocol.PermissionRequest) (protocol.PermissionResponse, error)
	WorkingCopyArchive(ctx context.Context, runID string) (*protocol.StoredArchive, error)
	GrantArchive(ctx context.Context, runID string, request protocol.ArchiveRequest) (protocol.ArchiveGrant, error)
	GrantAttachment(ctx context.Context, runID string, request protocol.AttachmentRequest) (protocol.AttachmentGrant, error)
	PublishArtifact(ctx context.Context, runID string, publication protocol.ArtifactPublication) (json.RawMessage, error)
	CompleteArchive(ctx context.Context, runID, archiveID string) error
	RecordStartingPoint(ctx context.Context, runID string, point protocol.StartingPoint) error
	RevealSandboxEnv(ctx context.Context, runID string, attempt int) (protocol.SandboxEnv, error)
}

const (
	prepareStep = "prepare"
	setupStep   = "setup"
	branchStep  = "branch"
)

const (
	flushEvery = 200 * time.Millisecond
	heartbeat  = 2 * time.Second
)

type Options struct {
	Workspace      string
	Journal        Journal
	Log            *slog.Logger
	AgentUser      *account.User
	Author         prepare.Author
	Mirrors        string
	ControlPlane   string
	Token          string
	SetupTimeout   time.Duration
	Heartbeat      time.Duration
	Transport      http.RoundTripper
	ProxyEnv       map[string]string
	Enforced       func(ctx context.Context) bool
	Unready        error
	BackgroundWait time.Duration
	HarnessFrames  bool
	SettleQuiet    time.Duration
	Sandbox        ArchivingSandbox
	WorkingCopy    *HostWorkingCopy
	Servers        ServerShower
}

type ServerShower interface {
	Show(ctx context.Context, asked protocol.ShowRequest) (protocol.KeptServer, error)
	Kept(ctx context.Context) []KeptServer
}

type KeptServer struct {
	protocol.KeptServer
	Listening bool
}

type Sandbox struct {
	space        *workspace.Workspace
	kept         *kept
	runVariables []string
	// id tells the setups this sandbox ran from those a restored working copy brought.
	id sandboxID
}

// NewSandbox gives the sandbox a runner works in for as long as it lives.
func NewSandbox() *Sandbox {
	return &Sandbox{id: newSandboxID()}
}

func (s *Sandbox) RunVariables() []string {
	return s.runVariables
}

func Execute(ctx context.Context, run protocol.Run, opts Options) error {
	return NewSandbox().Execute(ctx, run, opts)
}

func (s *Sandbox) Execute(ctx context.Context, run protocol.Run, opts Options) (err error) {
	log := opts.Log.With("run", run.ID)
	journal := &journalWriter{runID: run.ID, journal: opts.Journal}
	defer func() { err = journal.redactedError(err) }()

	if searches(run) {
		run.Spec.Checkouts = nil
		run.Spec.Skills = nil
		run.Spec.SettingFiles = nil
		run.Spec.HarnessSetup.Files = nil
	}

	if assists(run) {
		run.Spec.Skills = nil
		run.Spec.SettingFiles = nil
		run.Spec.HarnessSetup.Files = nil
	}

	lifecycle := &progress{state: Start()}

	if opts.Unready != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, opts.Unready)
	}

	secrets, err := opts.sandboxEnv(ctx, run)
	setupEnv := maps.Clone(opts.ProxyEnv)
	if setupEnv == nil {
		setupEnv = map[string]string{}
	}
	maps.Copy(setupEnv, secrets.values)
	s.runVariables = runVariables(setupEnv, os.Getenv)
	if RunLost(err) {
		log.Info("the run is no longer leased by this runner, so it does not start", "error", err)
		return errors.Join(err, lifecycle.advance(LostLease(err)))
	}
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	if secrets.redactor != nil {
		journal.useRedactor(secrets.redactor)
		opts.Journal = redactingJournal{Journal: opts.Journal, redactor: secrets.redactor}
	}

	if s.space == nil {
		space, err := workspace.Open(opts.Workspace)
		if err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
		s.space = space
	}
	space := s.space

	owner := account.OwnerOf(opts.AgentUser)
	archiver := newArchiver(owner, run, space, journal, opts.Journal, opts.Transport, log, opts.WorkingCopy)
	ctx, held := holdLease(ctx, opts.Journal, run.ID, opts.heartbeat(), log)
	defer held.end()
	defer func() {
		if lost, ok := held.lost(); ok && !RunLost(err) {
			err = errors.Join(err, lost)
		}
	}()
	lifecycle.lease = held
	archiver.lease = held
	before := s.kept
	defer func() {
		kept := archiver.keep()
		if archiver.replays() && before != nil {
			// A replay tells its agent nothing of the sandbox's workspace, so the sandbox keeps what is still untold.
			kept.unrestored = untold(before.unrestored)
		}
		s.kept = &kept
	}()
	if s.kept == nil || archiver.replays() {
		if err := archiver.restore(ctx); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	} else {
		archiver.carry(*s.kept)
	}

	if err := space.Remove(workspace.HandoverPath); err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, fmt.Errorf("clear an earlier run's outcome: %w", err))
	}

	var serving *gitproxy.Serving
	if len(run.Spec.Checkouts) > 0 {
		serving, err = gitproxy.Serve(opts.ControlPlane, opts.Token, run.ID, space.Dir, repositoriesOf(run), account.OwnerOf(opts.AgentUser), replays(run), opts.Transport)
		if err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
		defer func() {
			if err := serving.Close(); err != nil {
				log.Warn("could not stop serving git", "error", err)
			}
		}()

		run.Spec.Checkouts = viaGitProxy(run.Spec.Checkouts, serving.Remote)
	}

	var joined []string
	if archiver.leftByEarlierRun {
		joined = missingCheckouts(space.Dir, run.Spec.Checkouts)
	}

	// Prepare works in the checkouts as their owner, so what a restore wrote as the runner goes to the agent first.
	if err := opts.handOver(space); err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	past, err := pastOf(run, serving)
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	if past != nil {
		defer func() {
			_ = serving.Close()
			_ = os.RemoveAll(past.Root)
		}()
	}

	archiver.prepared = true
	checkoutNotes, err := opts.prepare(ctx, space.Dir, run, journal, past, archiver.leftByEarlierRun)
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	if replays(run) {
		serving.Freeze()
	}

	bases := markBases(ctx, owner, space.Dir, run.Spec.Checkouts, log)
	archiver.started(ctx)

	cwd := space.Dir

	for _, attachment := range run.Spec.Attachments {
		if err := fetch(ctx, opts.Journal, run.ID, space, nil, attachment); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	}

	for home, written := range skillHomes(run.Spec.SkillHomes, run.Spec.Skills) {
		if err := space.Prune(home, written); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, fmt.Errorf("clear skills from %s: %w", home, err))
		}
	}

	for _, skill := range run.Spec.Skills {
		if err := writeSkill(space, skill); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	}

	var memoryFiles []protocol.MemoryFile
	if searches(run) || assists(run) {
		if err := space.Remove(memoryFolder); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, fmt.Errorf("clear the team's memory: %w", err))
		}
	} else {
		memoryFiles = writeMemoryFiles(ctx, opts.Journal, run.ID, space, log)
	}

	if assists(run) {
		if err := writeAssistFiles(space, run.Spec.Assist.Files); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	}

	state, err := space.State()
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}

	for _, path := range run.Spec.SettingFiles {
		if err := unset(space, path, run.Spec.HarnessSetup.Files); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	}

	for _, file := range run.Spec.HarnessSetup.Files {
		if err := setUp(space, file); err != nil {
			return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
		}
	}

	if err := opts.handOver(space); err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	markStarts(ctx, space.Dir, run.ID, run.Spec.Checkouts,
		stackcheck.Options{Dir: space.Dir, As: account.OwnerOf(opts.AgentUser), Log: log, Env: opts.ProxyEnv}, log)

	unready := opts.setUp(ctx, space, s.id, run.Spec.Checkouts, secrets, journal, log)

	if err := lifecycle.advance(Prepared()); err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	if held.wasStopped() {
		return haltedBeforeStart(ctx, run.ID, journal, lifecycle, archiver, opts.Journal, log)
	}
	journal.record(ctx, protocol.Event{Type: protocol.EventWorkingCopyReady, Message: space.Dir})
	archiver.recordBaseline()

	channel, err := agentapi.Serve(
		slices.Concat(run.Spec.Handover.Options, run.Spec.Handover.ResumeOptions),
		run.Spec.Handover.NoteLimit,
		func(ctx context.Context, reply protocol.ReviewCommentReply) (protocol.ReviewCommentReplied, error) {
			if replays(run) {
				return protocol.ReviewCommentReplied{}, notAllowedInReplay("reply to a review comment")
			}
			if searches(run) {
				return protocol.ReviewCommentReplied{}, notAllowedInSearch("reply to a review comment")
			}
			if assists(run) {
				return protocol.ReviewCommentReplied{}, notAllowedInAssist("reply to a review comment")
			}
			return opts.Journal.ReplyToReviewComment(ctx, run.ID, reply)
		},
	)
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	defer channel.Close()

	stoodIn, standingIn := stoodInTools(run), newStandIns(run)
	channel.Tools(toolNames(run.Spec.Manifest), func(ctx context.Context, name string, input json.RawMessage) (json.RawMessage, error) {
		if slices.Contains(stoodIn, name) {
			return standingIn.answer(name, input)
		}
		return opts.Journal.UseTool(ctx, run.ID, name, input)
	})
	channel.Manifest(run.Spec.Manifest)
	if owesPullRequest(run) {
		channel.OwePullRequest()
	}
	if asked := run.Spec.Resume.Asked; asked != nil && run.Spec.Resume.ResumeSession && !replays(run) && !searches(run) && !assists(run) {
		channel.Answered(*asked)
	}

	if !replays(run) && !searches(run) && !assists(run) {
		channel.Attachments(attaching(opts.Journal, opts.Transport, run.ID))
		channel.Artifacts(func(ctx context.Context, publication protocol.ArtifactPublication) (json.RawMessage, error) {
			return opts.Journal.PublishArtifact(ctx, run.ID, publication)
		})
	}

	if opts.Servers != nil && !replays(run) && !searches(run) && !assists(run) {
		channel.Servers(func(ctx context.Context, asked protocol.ShowRequest) (json.RawMessage, error) {
			shown, err := opts.Servers.Show(ctx, asked)
			if err != nil {
				return nil, err
			}
			return json.Marshal(shown)
		})
	}

	channel.Traces(func(ctx context.Context, taskID string) (json.RawMessage, error) {
		return opts.Journal.Trace(ctx, run.ID, taskID)
	})

	channel.Histories(func(ctx context.Context, request protocol.HistoryRequest) (json.RawMessage, error) {
		return history(ctx, opts.Journal, run, request)
	})

	channel.Memories(
		func(ctx context.Context, request protocol.RecallRequest) (json.RawMessage, error) {
			if searches(run) {
				return nil, notAllowedInSearch("recall what the team remembers")
			}
			if assists(run) {
				return nil, notAllowedInAssist("recall what the team remembers")
			}

			from := time.Now()
			request = standingKey(request, memoryFiles)
			answer, request, err := recall(ctx, opts.Journal, run.ID, request)
			journal.append(protocol.Event{Type: protocol.EventSpan, Data: recalled(request, from, time.Now(), answer, err)})
			return answer, err
		},
		func(ctx context.Context, remembered protocol.RememberRequest) (json.RawMessage, error) {
			if replays(run) {
				return nil, notAllowedInReplay("remember")
			}
			if searches(run) {
				return nil, notAllowedInSearch("propose a memory")
			}
			if assists(run) {
				return nil, notAllowedInAssist("propose a memory")
			}

			within, err := rememberedPaths(space.Dir, remembered.Cwd, run.Spec.Checkouts, remembered.Paths)
			if err != nil {
				return nil, err
			}
			remembered.Paths, remembered.Cwd = within, ""

			journal.flush(ctx)
			return opts.Journal.Remember(ctx, run.ID, remembered)
		},
	)

	channel.Forgetting(func(ctx context.Context, forgotten protocol.ForgetRequest) (json.RawMessage, error) {
		if replays(run) {
			return nil, notAllowedInReplay("forget")
		}
		if searches(run) {
			return nil, notAllowedInSearch("propose to forget a memory")
		}

		journal.flush(ctx)
		return opts.Journal.Forget(ctx, run.ID, forgotten)
	})

	var touches *pathMemories
	if !replays(run) && !searches(run) {
		touches = newPathMemories(space.Dir, run.Spec.Checkouts, memoryFiles, func(ctx context.Context, keys, paths []string) error {
			from := time.Now()
			err := opts.Journal.DeliveredMemories(ctx, run.ID, keys)
			journal.append(protocol.Event{Type: protocol.EventSpan, Data: deliveredSpan(keys, paths, from, time.Now(), err)})
			if err != nil {
				log.Warn("could not record the memories shown for paths the agent used; they are sent again with the next delivery", "error", err)
			}
			return err
		})
		touches.dropped = func(keys []string) {
			log.Warn("could not record the memories shown for paths the agent used, and too many wait, so these are not recorded", "keys", keys)
		}
		channel.Touches(touches.touched)
	}

	if searches(run) {
		channel.Candidates(func(ctx context.Context, proposal protocol.CandidateProposal) (json.RawMessage, error) {
			journal.flush(ctx)
			from := time.Now()
			answer, err := opts.Journal.ProposeCandidate(ctx, run.ID, proposal)
			journal.append(protocol.Event{Type: protocol.EventSpan, Data: proposedSpan(proposal, from, time.Now(), answer, err)})
			return answer, err
		})
		channel.Causes(func(ctx context.Context, record protocol.CauseRecord) (json.RawMessage, error) {
			journal.flush(ctx)
			return opts.Journal.RecordCause(ctx, run.ID, record)
		})
	}

	if assists(run) {
		channel.RefuseHandover(notAllowedInAssist("hand over"))
		channel.Candidates(func(context.Context, protocol.CandidateProposal) (json.RawMessage, error) {
			return nil, notAllowedInAssist("propose a candidate")
		})
		channel.Causes(func(context.Context, protocol.CauseRecord) (json.RawMessage, error) {
			return nil, notAllowedInAssist("record a cause")
		})
		channel.Submits(func(ctx context.Context, result json.RawMessage) (json.RawMessage, error) {
			journal.flush(ctx)
			return opts.Journal.SubmitAssistResult(ctx, run.ID, result)
		})
	}

	channel.Decisions(func(ctx context.Context, decision protocol.ProposedDecision) (json.RawMessage, error) {
		switch {
		case replays(run):
			return nil, notAllowedInReplay("record a decision")
		case searches(run):
			return nil, notAllowedInSearch("record a decision")
		case assists(run):
			return nil, notAllowedInAssist("record a decision")
		}

		within, err := checkedOutPaths(space.Dir, run.Spec.Checkouts, decision.Paths)
		if err != nil {
			return nil, err
		}
		decision.Paths = within

		journal.flush(ctx)
		return opts.Journal.ProposeDecisions(ctx, run.ID, []protocol.ProposedDecision{decision})
	})

	channel.Maintenance(
		func(ctx context.Context) (json.RawMessage, error) {
			switch {
			case searches(run):
				return nil, notAllowedInSearch("get the corrections of a maintenance task")
			case assists(run):
				return nil, notAllowedInAssist("get the corrections of a maintenance task")
			}

			return opts.Journal.MaintenanceCorrections(ctx, run.ID)
		},
		func(ctx context.Context, check protocol.MaintenanceCheck) (json.RawMessage, error) {
			switch {
			case searches(run):
				return nil, notAllowedInSearch("record a maintenance check")
			case assists(run):
				return nil, notAllowedInAssist("record a maintenance check")
			}

			journal.flush(ctx)
			return opts.Journal.RecordMaintenanceCheck(ctx, run.ID, check)
		},
	)

	telemetry, err := otel.Serve(func(span json.RawMessage) {
		journal.append(protocol.Event{Type: protocol.EventSpan, Data: span})
	})
	if err != nil {
		return setupFailed(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	defer func() {
		if err := telemetry.Close(); err != nil {
			log.Warn("could not stop taking telemetry", "error", err)
		}
	}()

	var escalated atomic.Bool

	opts.checkEgress(ctx, journal)

	env := secrets.overlay(granted(protocol.WithoutShadowedHarnessKeys(run.Spec.Command.Env, os.Getenv), channel, state, telemetry.URL))
	maps.Copy(env, opts.ProxyEnv)
	s.runVariables = runVariables(env, os.Getenv)

	harness, err := startHarness(ctx, run.Spec.Command.Protocol, acp.Options{
		Executable:  run.Spec.Command.Executable,
		Args:        run.Spec.Command.Args,
		Env:         env,
		Root:        cwd,
		As:          account.OwnerOf(opts.AgentUser),
		Answer:      answerPermissions(run, opts.Journal, journal, &escalated, log),
		Session:     run.Spec.HarnessSetup.Session,
		McpServers:  serversOf(run.Spec.HarnessSetup.McpServers),
		SettleQuiet: opts.SettleQuiet,
		Frames:      opts.HarnessFrames,
	})
	if err != nil {
		return finish(ctx, run.ID, journal, lifecycle, opts.Journal, log, fmt.Errorf("start agent: %w", err))
	}
	defer harness.Close()

	leave := func() {
		_ = harness.Close()
		archiver.archive(ctx)
	}

	if err := lifecycle.advance(Started()); err != nil {
		leave()
		return finish(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	log.Info("agent started", "executable", run.Spec.Command.Executable, "cwd", cwd)

	sessionID, err := open(ctx, harness, run.Spec.Resume.SessionID, log)
	if err != nil {
		leave()
		return unopened(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}
	if err := configure(ctx, harness, run.Spec.Command.SessionOptions, log); err != nil {
		leave()
		return finish(ctx, run.ID, journal, lifecycle, opts.Journal, log, err)
	}

	prices := pricesFor(ctx, run.Spec.Command.PriceProbe, env, opts.AgentUser, log)
	defer prices.stop()

	talk := &conversation{
		run:        run,
		harness:    harness,
		sessionID:  sessionID,
		joined:     joined,
		checkouts:  checkoutNotes,
		unrestored: archiver.unrestored,
		unready:    unready,
		touches:    touches,
		journal:    journal,
		control:    opts.Journal,
		archiver:   archiver,
		sandbox:    opts.Sandbox,
		lifecycle:  lifecycle,
		lease:      held,
		takeHandover: func() *protocol.Handover {
			if handover := channel.TakeHandover(); handover != nil {
				return handover
			}
			return space.TakeHandover()
		},
		attached: func(ctx context.Context, attachment protocol.Attachment) error {
			return fetch(ctx, opts.Journal, run.ID, space, opts.AgentUser, attachment)
		},
		escalated: &escalated,
		handOver: func(ctx context.Context) {
			checkBranches(ctx, owner, space.Dir, run.Spec.Checkouts, journal)
			opts.journalDiff(ctx, run, space.Dir, journal, log)
			opts.generateStacks(ctx, run, space.Dir, bases, secrets.holds, log)
		},
		heartbeat: opts.heartbeat(),
		waitLimit: opts.BackgroundWait,
		keepLost: func(tasks []workspace.LostTask) {
			if err := space.KeepLostBackground(tasks); err != nil {
				log.Warn("could not keep the list of background tasks that stopped", "error", err)
			}
		},
		lost:    space.TakeLostBackground(),
		servers: keptFor(ctx, run, opts.Servers),
		prices:  prices,
		log:     log,
	}
	journal.record(ctx, protocol.HarnessEvent(protocol.EventHarnessConnected, protocol.HarnessConnected{
		Protocol: harness.Protocol(),
		Events:   protocol.HarnessEventsVersion,
		Session:  sessionID,
		Reports:  harness.Reports(),
	}))

	err = talk.work(ctx)
	_ = harness.Close()
	log.Info("run finished", "state", lifecycle.state)
	return err
}

// A replay owes the pull request as the run it replays did only where its runner stands in for the pull-request tool:
// otherwise its call cannot succeed.
func owesPullRequest(run protocol.Run) bool {
	if !run.Spec.Handover.OwesPullRequest || searches(run) || assists(run) {
		return false
	}
	if replays(run) {
		return slices.Contains(stoodInTools(run), protocol.PullRequestTool)
	}
	return slices.Contains(toolNames(run.Spec.Manifest), protocol.PullRequestTool)
}

func replays(run protocol.Run) bool {
	return run.Spec.Replay != nil
}

func notAllowedInReplay(what string) error {
	return &agentapi.Error{Because: "a replay may not " + what + ": it has no effect outside Spotlight"}
}

func searches(run protocol.Run) bool {
	return run.Spec.Search != nil
}

func notAllowedInSearch(what string) error {
	return &agentapi.Error{Because: "a search may not " + what + ": it studies the station's history and proposes station configs, nothing more"}
}

func assists(run protocol.Run) bool {
	return run.Spec.Assist != nil
}

func notAllowedInAssist(what string) error {
	return &agentapi.Error{Because: "an assist session may not " + what + ": it reads the files in " + protocol.AssistFolder + " and submits one result with spotlight submit, nothing more"}
}

func writeAssistFiles(space *workspace.Workspace, files map[string]string) error {
	if err := space.Remove(protocol.AssistFolder); err != nil {
		return fmt.Errorf("clear the assist folder: %w", err)
	}

	for _, name := range slices.Sorted(maps.Keys(files)) {
		within, err := assistPath(name)
		if err != nil {
			return err
		}
		if err := space.Replace(within, nil, writing(files[name])); err != nil {
			return fmt.Errorf("write assist file %s: %w", name, err)
		}
	}

	return nil
}

func assistPath(name string) (string, error) {
	cleaned := filepath.Clean(filepath.FromSlash(name))
	if !filepath.IsLocal(cleaned) || cleaned == "." {
		return "", fmt.Errorf("assist file %q escapes %s", name, protocol.AssistFolder)
	}

	return filepath.Join(filepath.FromSlash(protocol.AssistFolder), cleaned), nil
}

func (o Options) heartbeat() time.Duration {
	if o.Heartbeat > 0 {
		return o.Heartbeat
	}
	return heartbeat
}

// maxHandedDiff is over every diff Spotlight stacks: it takes 6 MiB of UTF-16 units, each at most 3 bytes in UTF-8.
const maxHandedDiff = 3 * 6 << 20

func (o Options) generateStacks(
	ctx context.Context, run protocol.Run, dir string, bases map[string]string, holdsSecret func(string) bool, log *slog.Logger,
) {
	if !run.Spec.Diffs {
		return
	}

	checking := stackcheck.Options{Dir: dir, As: account.OwnerOf(o.AgentUser), Log: log, Env: o.ProxyEnv, HoldsSecret: holdsSecret}

	for _, checkout := range run.Spec.Checkouts {
		diffing := checking.Diff
		if checkout.DiffOf == protocol.DiffOfCommits {
			diffing = checking.Committed
		}

		diff, err := diffing(ctx, filepath.Join(dir, checkout.Path))
		if err != nil {
			log.Warn("could not diff a checkout for its change stack", "path", checkout.Path, "error", err)
			continue
		}
		if diff == "" {
			continue
		}

		handed := protocol.ChangeStackGenerationRequest{
			Attempt: run.Attempt, Repository: checkout.Path, Base: bases[checkout.Path],
		}
		if len(diff) <= maxHandedDiff {
			handed.Diff = &diff
		}

		if err := o.Journal.GenerateChangeStack(ctx, run.ID, handed); err != nil {
			log.Warn("could not hand over what a run changed", "path", checkout.Path, "error", err)
			continue
		}

		log.Info("generating a change stack", "path", checkout.Path)
	}
}

func open(ctx context.Context, harness Harness, previous string, log *slog.Logger) (string, error) {
	if previous != "" {
		err := harness.Resume(ctx, previous)
		if err == nil {
			log.Info("resumed", "session", previous)
			return previous, nil
		}
		if !acp.IsSessionNotFound(err) {
			return "", fmt.Errorf("resume the session: %w", err)
		}
		log.Warn("the harness no longer has that session", "session", previous)
	}

	sessionID, err := harness.NewSession(ctx)
	if err != nil {
		return "", fmt.Errorf("open a session: %w", err)
	}

	return sessionID, nil
}

func configure(
	ctx context.Context, harness Harness, options []protocol.SessionOption, log *slog.Logger,
) error {
	for _, option := range options {
		err := harness.SetConfigOption(ctx, option.ID, option.Value)
		if err == nil {
			continue
		}
		if option.Optional && ctx.Err() == nil {
			log.Warn("the harness refused an optional setting, so it runs without it",
				"option", option.ID, "value", option.Value, "error", err)
			continue
		}
		return fmt.Errorf("set the harness's %s to %s: %w", option.ID, option.Value, err)
	}
	return nil
}

func answerPermissions(
	run protocol.Run, lease Journal, journal *journalWriter, escalated *atomic.Bool, log *slog.Logger,
) acp.Permission {
	askKinds := run.Spec.HarnessSetup.AskKinds

	return func(ctx context.Context, asked acp.Asked) acp.Verdict {
		verdict := decide(ctx, run, askKinds, lease, escalated, log, asked)
		if verdict != acp.Allow && asked.ToolCallID != "" {
			journal.append(protocol.Event{Type: protocol.EventToolRefused, Data: refusedCall(asked.ToolCallID)})
		}
		return verdict
	}
}

func refusedCall(toolCallID string) []byte {
	data, _ := json.Marshal(struct {
		ToolCallID string `json:"toolCallId"`
	}{toolCallID})
	return data
}

func decide(
	ctx context.Context, run protocol.Run, askKinds []string, lease Journal, escalated *atomic.Bool, log *slog.Logger, asked acp.Asked,
) acp.Verdict {
	if !slices.Contains(askKinds, asked.Kind) {
		return acp.Allow
	}

	if escalated.Load() {
		return acp.Cancel
	}

	answer, err := lease.AskPermission(ctx, run.ID, protocol.PermissionRequest{
		SessionID: asked.SessionID,
		Kind:      asked.Kind,
		Title:     asked.Title,
		Input:     asked.Input,
	})
	if err != nil {
		log.Warn("could not ask for permission; refusing", "tool", asked.Title, "error", err)
		return acp.Reject
	}

	switch answer.Decision {
	case protocol.PermissionAllow:
		return acp.Allow
	case protocol.PermissionPending:
		escalated.Store(true)
		return acp.Cancel
	default:
		return acp.Reject
	}
}

func serversOf(configured []protocol.McpServer) []acp.McpServer {
	servers := make([]acp.McpServer, 0, len(configured))
	for _, server := range configured {
		env := make([]acp.EnvVariable, 0, len(server.Env))
		for _, variable := range server.Env {
			env = append(env, acp.EnvVariable{Name: variable.Name, Value: variable.Value})
		}
		servers = append(servers, acp.McpServer{
			Name: server.Name, Command: server.Command, Args: server.Args, Env: env,
		})
	}
	return servers
}

func fetch(
	ctx context.Context,
	journal Journal,
	runID string,
	space *workspace.Workspace,
	owner *account.User,
	attachment protocol.Attachment,
) error {
	err := space.Receive(attachment.Path, owner, func(into io.Writer) error {
		return journal.Attachment(ctx, runID, attachment.ID, into)
	})
	if err != nil {
		return fmt.Errorf("fetch attachment %s: %w", attachment.ID, err)
	}

	return nil
}

const memoryFolder = ".spotlight/memory"

const unreadMemory = "The team's memory could not be read for this run, so nothing is written here.\n"

func writeMemoryFiles(ctx context.Context, journal Journal, runID string, space *workspace.Workspace, log *slog.Logger) []protocol.MemoryFile {
	files, err := journal.MemoryFiles(ctx, runID)
	if err != nil {
		log.Warn("could not read what the team remembers", "error", err)
		files = []protocol.MemoryFile{{Path: memoryFolder + "/README.md", Body: unreadMemory}}
	}

	written := make([]string, 0, len(files))
	for _, file := range files {
		if strings.HasPrefix(filepath.Clean(file.Path), memoryFolder+string(filepath.Separator)) {
			written = append(written, filepath.Clean(file.Path))
		} else {
			log.Warn("left out a memory file outside the memory folder", "path", file.Path)
		}
	}

	if err := space.Prune(memoryFolder, written); err != nil {
		if err := space.Remove(memoryFolder); err != nil {
			log.Warn("could not clear the memory folder", "error", err)
			return nil
		}
	}

	kept := make([]protocol.MemoryFile, 0, len(files))
	for _, file := range files {
		if !slices.Contains(written, filepath.Clean(file.Path)) {
			continue
		}
		if err := space.Replace(file.Path, nil, writing(file.Body)); err != nil {
			log.Warn("could not write a memory file", "path", file.Path, "error", err)
			continue
		}
		kept = append(kept, file)
	}

	return kept
}

const skillFile = "SKILL.md"

func skillHomes(named []string, skills []protocol.SkillFile) map[string][]string {
	candidates := make([]string, 0, len(named)+len(skills))
	for _, home := range named {
		candidates = append(candidates, filepath.Clean(home))
	}
	for _, skill := range skills {
		path := filepath.Clean(skill.Path)
		if filepath.Base(path) == skillFile {
			candidates = append(candidates, filepath.Dir(filepath.Dir(path)))
		}
	}
	slices.SortFunc(candidates, func(a, b string) int { return cmp.Compare(len(a), len(b)) })

	homes := map[string][]string{}
	for _, candidate := range candidates {
		if candidate == "." || homeOf(homes, candidate) != "" {
			continue
		}
		homes[candidate] = nil
	}

	for _, skill := range skills {
		if home := homeOf(homes, filepath.Clean(skill.Path)); home != "" {
			homes[home] = append(homes[home], skill.Path)
		}
	}

	return homes
}

func homeOf(homes map[string][]string, path string) string {
	for home := range homes {
		if path == home || strings.HasPrefix(path, home+string(filepath.Separator)) {
			return home
		}
	}

	return ""
}

func writeSkill(space *workspace.Workspace, skill protocol.SkillFile) error {
	if err := space.Replace(skill.Path, nil, writing(skill.Text)); err != nil {
		return fmt.Errorf("write skill %s: %w", skill.Path, err)
	}

	return nil
}

func setUp(space *workspace.Workspace, file protocol.SetupFile) error {
	if !filepath.IsLocal(file.Path) {
		return fmt.Errorf("harness file %q escapes the state directory", file.Path)
	}

	if err := space.Replace(filepath.Join(workspace.StatePath, file.Path), nil, writing(file.Text)); err != nil {
		return fmt.Errorf("write harness file %s: %w", file.Path, err)
	}

	return nil
}

func unset(space *workspace.Workspace, path string, files []protocol.SetupFile) error {
	if !filepath.IsLocal(path) {
		return fmt.Errorf("harness file %q escapes the state directory", path)
	}

	if slices.ContainsFunc(files, func(file protocol.SetupFile) bool {
		return filepath.Clean(file.Path) == filepath.Clean(path)
	}) {
		return nil
	}

	if err := space.Remove(filepath.Join(workspace.StatePath, path)); err != nil {
		return fmt.Errorf("clear harness file %s: %w", path, err)
	}

	return nil
}

func writing(text string) func(io.Writer) error {
	return func(into io.Writer) error {
		_, err := io.WriteString(into, text)
		return err
	}
}

func haltedBeforeStart(
	ctx context.Context,
	runID string,
	journal *journalWriter,
	lifecycle *progress,
	archiver *archiver,
	reporter Journal,
	log *slog.Logger,
) error {
	if left, err := lifecycle.left(ctx); left {
		return errors.Join(context.Cause(ctx), err)
	}
	if err := lifecycle.advance(HaltedBeforeStart()); err != nil {
		return err
	}
	log.Info("a person requested a stop before the agent started")
	journal.record(ctx, protocol.Event{Type: protocol.EventAgentStopped})
	archiver.archive(ctx)
	journal.drain(ctx)
	return lifecycle.report(ctx, reporter, runID, turnReport{})
}

func setupFailed(
	ctx context.Context,
	runID string,
	journal *journalWriter,
	lifecycle *progress,
	reporter Journal,
	log *slog.Logger,
	cause error,
) error {
	return failed(ctx, runID, journal, lifecycle, reporter, log, cause, NotPrepared, preparing(cause))
}

func unopened(
	ctx context.Context,
	runID string,
	journal *journalWriter,
	lifecycle *progress,
	reporter Journal,
	log *slog.Logger,
	cause error,
) error {
	return failed(ctx, runID, journal, lifecycle, reporter, log, cause, NotPrepared, starting(cause))
}

func finish(
	ctx context.Context,
	runID string,
	journal *journalWriter,
	lifecycle *progress,
	reporter Journal,
	log *slog.Logger,
	cause error,
) error {
	return failed(ctx, runID, journal, lifecycle, reporter, log, cause, AgentFailed, starting(cause))
}

func failed(
	ctx context.Context,
	runID string,
	journal *journalWriter,
	lifecycle *progress,
	reporter Journal,
	log *slog.Logger,
	cause error,
	ending func(string) Ending,
	message string,
) error {
	if left, err := lifecycle.left(ctx); left {
		if lost, ok := lifecycle.lease.lost(); ok {
			return errors.Join(cause, lost, err)
		}
		return errors.Join(cause, context.Cause(ctx), err)
	}

	cause = journal.redactedError(cause)
	if lifecycle.lease.wasStopped() {
		if err := lifecycle.advance(FailedRun(Stopped(protocol.NotRun))); err != nil {
			return errors.Join(cause, err)
		}
		log.Info("a person requested a stop before the run could start", "error", cause)
		journal.append(protocol.Event{Type: protocol.EventAgentStopped})
	} else {
		message = journal.redactor().Text(message)
		if err := lifecycle.advance(FailedRun(ending(message))); err != nil {
			return errors.Join(cause, err)
		}
		journal.append(protocol.Event{
			Type:    protocol.EventFailed,
			Message: message,
		})
	}
	telemetry.Report(cause, telemetry.Tags{"run": runID})
	journal.drain(ctx)

	if err := lifecycle.report(ctx, reporter, runID, turnReport{}); err != nil {
		log.Warn("could not report the failure", "error", err)
		return errors.Join(cause, err)
	}

	return cause
}

func preparing(cause error) string {
	return "The runner couldn't prepare the run. Error: " + cause.Error()
}

func starting(cause error) string {
	return "The runner couldn't start the agent. Error: " + cause.Error()
}

type progress struct {
	state State
	lease *lease
}

func (p *progress) advance(trigger Trigger) error {
	next, err := Next(p.state, trigger)
	if err != nil {
		return err
	}
	p.state = next
	return nil
}

func (p *progress) left(ctx context.Context) (bool, error) {
	if ctx.Err() == nil {
		return false, nil
	}
	if lost, ok := p.lease.lost(); ok {
		return true, p.advance(LostLease(lost))
	}
	return true, p.advance(Stopping())
}

type turnReport struct {
	handover  *protocol.Handover
	sessionID string
	heads     []protocol.CheckoutHead
}

func (p *progress) report(ctx context.Context, reporter Journal, runID string, report turnReport) error {
	ending, ok := p.state.Ending()
	if !ok || p.state.Phase() != Reporting {
		return fmt.Errorf("a run cannot report while %s", p.state)
	}

	if lost, ok := p.lease.lost(); ok {
		return errors.Join(lost, p.advance(LostLease(lost)))
	}
	if err := p.lease.reporting(); err != nil {
		if lost, ok := p.lease.lost(); ok {
			return errors.Join(lost, p.advance(LostLease(lost)))
		}
		return errors.Join(err, p.advance(Refused(err)))
	}
	completion := ending.completion()
	completion.Handover, completion.SessionID, completion.Heads = report.handover, report.sessionID, report.heads
	if err := reporter.Complete(ctx, runID, completion); err != nil {
		isTaken := RunLost(err)
		if isTaken {
			p.lease.refused(err)
		}
		refusedLease := p.lease.reportRefused()
		if lost, ok := p.lease.lost(); ok {
			return errors.Join(lost, p.advance(LostLease(lost)))
		}
		if isTaken {
			return errors.Join(err, refusedLease, p.advance(LostLease(err)))
		}
		return errors.Join(err, refusedLease, p.advance(Refused(err)))
	}
	return errors.Join(p.lease.reported(), p.advance(Sent()))
}

var fullCommit = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)

// pastOf has a replay fetch from and push to a local copy of its remotes as they were when the replayed run started.
func pastOf(run protocol.Run, serving *gitproxy.Serving) (*prepare.Past, error) {
	if !replays(run) || serving == nil {
		return nil, nil
	}

	var bases map[string]string
	for _, checkout := range run.Spec.Replay.Checkouts {
		if checkout.Base == "" {
			continue
		}
		if !fullCommit.MatchString(checkout.Base) {
			return nil, fmt.Errorf("the replay names the base commit of %s as %q, not a full SHA", checkout.Path, checkout.Base)
		}
		if bases == nil {
			bases = map[string]string{}
		}
		bases[checkout.Path] = checkout.Base
	}

	root, err := os.MkdirTemp("", "spotlight-past-remotes-")
	if err != nil {
		return nil, fmt.Errorf("make room for the replay's remotes: %w", err)
	}

	past := &prepare.Past{Root: root, Via: serving.Remote, Serve: serving.ServeLocally}
	if run.Spec.Replay.AsOf != nil {
		past.At = *run.Spec.Replay.AsOf
	}
	past.Bases = bases
	return past, nil
}

// handOver gives the agent what the runner wrote in the workspace.
func (o Options) handOver(space *workspace.Workspace) error {
	if o.AgentUser == nil {
		return nil
	}
	if err := space.ChownAll(o.AgentUser.UID, o.AgentUser.GID); err != nil {
		return fmt.Errorf("hand over workspace: %w", err)
	}
	return nil
}

// prepare readies the run's checkouts; leftByEarlierRun says an earlier run of this work left the workspace.
func (o Options) prepare(
	ctx context.Context, dir string, run protocol.Run, journal *journalWriter, past *prepare.Past, leftByEarlierRun bool,
) ([]string, error) {
	if len(run.Spec.Checkouts) == 0 {
		return nil, nil
	}

	preparing := journal.begin(ctx, prepareStep)
	prepared, err := prepare.Checkouts(ctx, account.OwnerOf(o.AgentUser), run.Spec.Checkouts, prepare.Options{
		Dir:              dir,
		Mirrors:          o.Mirrors,
		Author:           o.Author,
		Frozen:           replays(run),
		Past:             past,
		LeftByEarlierRun: leftByEarlierRun,
	})
	output := prepared.Output
	if err != nil {
		output = strings.TrimSpace(fmt.Sprintf("%s\n\nPrepare failed. Error: %v", output, err))
	}
	preparing.end(ctx, err != nil, output)
	if err != nil {
		return nil, fmt.Errorf("prepare: %w", err)
	}

	return prepared.Notes, nil
}

func (o Options) checkEgress(ctx context.Context, journal *journalWriter) {
	if o.Enforced == nil {
		return
	}

	checked, err := json.Marshal(protocol.EgressCheckResult{Enforced: o.Enforced(ctx)})
	if err != nil {
		return
	}
	journal.append(protocol.Event{Type: protocol.EventEgressChecked, Data: checked})
}

const parallelSetups = 4

func (o Options) setUp(
	ctx context.Context, space *workspace.Workspace, sandbox sandboxID, checkouts []protocol.Checkout, secrets sandboxEnv,
	journal *journalWriter, log *slog.Logger,
) []setupFailure {
	dir := space.Dir
	env := secrets.overlay(o.ProxyEnv)
	setups := withDetectedSetups(ctx, account.OwnerOf(o.AgentUser), dir, checkouts, env, journal, log)
	if len(setups) == 0 {
		return nil
	}

	fingerprint := secrets.fingerprint()
	now := sandboxNow{
		sandbox:       sandbox,
		toolchain:     sync.OnceValue(func() toolchainID { return toolchainOf(ctx, dir, o.AgentUser, env, log) }),
		pythonTravels: func(s setup) bool { return o.pythonTravels(dir, s, log) },
	}
	last := readSetupRecord(space, log)
	done := last.without(setUpCheckouts(checkouts, setups))
	var missed []setup
	for _, each := range setups {
		digest, err := digestOf(ctx, account.OwnerOf(o.AgentUser), filepath.Join(dir, each.path), each, fingerprint)
		if err != nil {
			log.Warn("could not compare the setup inputs; setting up again", "path", each.path, "error", err)
		}
		if err == nil && last.holds(each, digest, now) {
			done[each.key()] = last[each.key()]
			journal.note(setupStep, false, fmt.Sprintf("Skipped setup for %s: nothing it depends on changed since it last ran.", each.path))
			continue
		}
		missed = append(missed, each)
	}
	// Keep only what is done before any setup starts, so one cut short leaves no record that it was done.
	done.keep(space, o.AgentUser, log)
	if len(missed) == 0 {
		return nil
	}

	failed := make([]*setupFailure, len(missed))
	slots := make(chan struct{}, parallelSetups)
	var installing sync.WaitGroup
	for i, each := range missed {
		installing.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			settingUp := journal.begin(ctx, setupStep)
			output, err := prepare.Setup(ctx, filepath.Join(dir, each.path), each.command, account.OwnerOf(o.AgentUser), o.SetupTimeout, env)
			if err != nil {
				log.Warn("could not set up a checkout", "path", each.path, "error", err)
				failed[i] = &setupFailure{path: each.path, command: each.command, err: err, output: output}
				output = strings.TrimSpace(fmt.Sprintf("%s\n\nSetup failed for %s. Error: %v", output, each.path, err))
			}
			settingUp.end(ctx, err != nil, output)
		})
	}
	installing.Wait()

	var failures []setupFailure
	for i, each := range missed {
		if failed[i] != nil {
			failures = append(failures, *failed[i])
			continue
		}
		digest, err := digestOf(ctx, account.OwnerOf(o.AgentUser), filepath.Join(dir, each.path), each, fingerprint)
		if err != nil {
			log.Warn("could not record the setup inputs; the next run sets up again", "path", each.path, "error", err)
			continue
		}
		recorded := recordedSetup{digest: digest, sandbox: sandbox, staysInTree: each.staysInTree && now.pythonTravels(each)}
		if recorded.staysInTree {
			recorded.toolchain = now.toolchain()
		}
		done[each.key()] = recorded
	}
	done.keep(space, o.AgentUser, log)
	return failures
}

// withDetectedSetups gives the setups of the checkouts, to run with env: each one's own where the line names one,
// else one per lockfile that Spotlight finds in it. A detected step runs in its own directory, so the steps of a
// monorepo set up apart and at once. A checkout with neither is left out.
func withDetectedSetups(
	ctx context.Context, as account.Owner, dir string, checkouts []protocol.Checkout, env map[string]string, journal *journalWriter, log *slog.Logger,
) []setup {
	var setUp []setup
	add := func(path, command string) {
		staysInTree := prepare.InstallsInTree(filepath.Join(dir, filepath.FromSlash(path)), command, env)
		setUp = append(setUp, setup{path: path, command: command, staysInTree: staysInTree})
	}
	for _, checkout := range checkouts {
		if checkout.Setup != "" {
			add(checkout.Path, checkout.Setup)
			continue
		}

		steps, err := prepare.DetectSetup(ctx, as, filepath.Join(dir, checkout.Path))
		if err != nil {
			log.Warn("could not look for a setup; the checkout is not set up", "path", checkout.Path, "error", err)
			journal.note(setupStep, false, fmt.Sprintf("Could not look for a setup in %s, so it was not set up: %v", checkout.Path, err))
			continue
		}
		if len(steps) == 0 {
			continue
		}

		journal.note(setupStep, false, fmt.Sprintf(
			"The line names no setup for %s. Spotlight found %s.", checkout.Path, prepare.Describe(steps),
		))
		for _, step := range steps {
			add(filepath.ToSlash(filepath.Join(checkout.Path, step.Dir)), step.Command)
		}
	}
	return setUp
}

type eventSink interface {
	AppendEvents(ctx context.Context, runID string, events []protocol.Event) error
}

type journalWriter struct {
	runID   string
	journal eventSink
	mu      sync.Mutex
	sending sync.Mutex
	seq     int
	pending []protocol.Event
	failed  int
	streams *streamRedaction
}

const (
	flushTries   = 5
	flushBackoff = 200 * time.Millisecond
)

func (j *journalWriter) append(event protocol.Event) {
	j.mu.Lock()
	defer j.mu.Unlock()

	for _, each := range j.streams.events(event) {
		j.add(each)
	}
}

func (j *journalWriter) add(event protocol.Event) {
	j.seq++
	event.Seq = j.seq
	event.At = time.Now().UTC()
	j.pending = append(j.pending, event)
}

func (j *journalWriter) releaseHeld() {
	j.mu.Lock()
	defer j.mu.Unlock()

	for _, each := range j.streams.rest() {
		j.add(each)
	}
}

func (j *journalWriter) useRedactor(redactor *inject.Redactor) {
	j.mu.Lock()
	defer j.mu.Unlock()

	j.streams = redactingStreams(redactor)
}

func (j *journalWriter) redactor() *inject.Redactor {
	j.mu.Lock()
	defer j.mu.Unlock()

	if j.streams == nil {
		return nil
	}
	return j.streams.redactor
}

func (j *journalWriter) redactedError(err error) error {
	return redactedError(j.redactor(), err)
}

func (j *journalWriter) through(sink eventSink) {
	j.sending.Lock()
	defer j.sending.Unlock()

	j.journal = sink
	j.failed = 0
}

func (j *journalWriter) record(ctx context.Context, event protocol.Event) {
	j.append(event)
	j.flush(ctx)
}

func (j *journalWriter) drain(ctx context.Context) {
	j.releaseHeld()
	for try := 1; !j.flush(ctx) && try < flushTries; try++ {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(try) * flushBackoff):
		}
	}
}

func (j *journalWriter) flush(ctx context.Context) bool {
	j.sending.Lock()
	defer j.sending.Unlock()

	if j.journal == nil {
		return true
	}

	j.mu.Lock()
	batch := j.pending
	j.pending = nil
	j.mu.Unlock()

	if len(batch) == 0 {
		return true
	}

	err := j.journal.AppendEvents(ctx, j.runID, batch)
	if err == nil {
		j.failed = 0
		return true
	}

	j.failed++
	if j.failed >= flushTries {
		slog.Warn("could not append events; they are lost", "run", j.runID, "count", len(batch), "error", err)
		j.failed = 0
		return true
	}

	slog.Warn("could not append events; they are sent again with the next ones", "run", j.runID, "count", len(batch), "error", err)
	j.mu.Lock()
	j.pending = append(batch, j.pending...)
	j.mu.Unlock()
	return false
}

type statusError interface {
	StatusCode() int
}

func recall(
	ctx context.Context, journal Journal, runID string, request protocol.RecallRequest,
) (json.RawMessage, protocol.RecallRequest, error) {
	if request.Key == "" {
		answer, err := journal.RecallMemories(ctx, runID, request.Words)
		return answer, request, err
	}

	answer, err := journal.RecallMemory(ctx, runID, request.Key)
	var answered statusError
	if errors.As(err, &answered) &&
		(answered.StatusCode() == http.StatusNotFound || answered.StatusCode() == http.StatusUnprocessableEntity) {
		searched := protocol.RecallRequest{Words: request.Key}
		answer, err = journal.RecallMemories(ctx, runID, searched.Words)
		return answer, searched, err
	}

	return answer, request, err
}

func standingKey(request protocol.RecallRequest, files []protocol.MemoryFile) protocol.RecallRequest {
	words := strings.TrimSpace(request.Words)
	if request.Key != "" || !protocol.IsMemoryKey(words) {
		return request
	}
	if slices.ContainsFunc(files, func(file protocol.MemoryFile) bool { return file.Key == words }) {
		return protocol.RecallRequest{Key: words}
	}

	return request
}

func checkedOutPaths(dir string, checkouts []protocol.Checkout, requested []string) ([]string, error) {
	roots := []string{filepath.Clean(dir)}
	if resolved, err := filepath.EvalSymlinks(dir); err == nil && resolved != roots[0] {
		roots = append(roots, resolved)
	}

	within := make([]string, 0, len(requested))
	for _, raw := range requested {
		found, ok := checkedOutPath(roots, checkouts, raw)
		if !ok {
			return nil, &agentapi.Error{Because: fmt.Sprintf(
				"%s is outside the repositories this run checked out; name a path inside %s",
				raw, checkoutDirs(dir, checkouts),
			)}
		}
		within = append(within, found)
	}

	return within, nil
}

func checkedOutPath(roots []string, checkouts []protocol.Checkout, raw string) (string, bool) {
	candidates := []string{filepath.Clean(raw)}
	if resolved, err := filepath.EvalSymlinks(raw); err == nil {
		candidates = append(candidates, resolved)
	}

	for _, root := range roots {
		for _, candidate := range candidates {
			relative, err := filepath.Rel(root, candidate)
			if err != nil {
				continue
			}
			relative = filepath.ToSlash(relative)

			for _, checkout := range checkouts {
				folder := filepath.ToSlash(filepath.Clean(checkout.Path))
				if relative == folder || strings.HasPrefix(relative, folder+"/") {
					return relative, true
				}
			}
		}
	}

	return "", false
}

func checkoutDirs(dir string, checkouts []protocol.Checkout) string {
	if len(checkouts) == 0 {
		return "a checkout, and this run has none"
	}

	named := make([]string, len(checkouts))
	for at, checkout := range checkouts {
		named[at] = filepath.Join(dir, checkout.Path)
	}

	return "one of: " + strings.Join(named, ", ")
}

const StateVar = "SPOTLIGHT_STATE_DIR"

const TelemetryVar = "SPOTLIGHT_TELEMETRY_URL"

func runVariables(env map[string]string, inherited func(string) string) []string {
	var names []string
	for name, value := range env {
		if inherited(name) != value {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
}

func granted(
	env map[string]string, channel *agentapi.Server, state, telemetry string,
) map[string]string {
	places := map[string]string{StateVar: state, TelemetryVar: telemetry}

	granted := make(map[string]string, len(env)+3)
	for key, value := range env {
		granted[key] = os.Expand(value, func(name string) string { return places[name] })
	}

	granted[protocol.AgentAPIURLVar] = channel.URL()
	granted[protocol.AgentAPITokenVar] = channel.Token()
	granted[StateVar] = state

	return granted
}

func missingCheckouts(dir string, checkouts []protocol.Checkout) []string {
	var missing []string
	for _, checkout := range checkouts {
		if checkout.Path == "" {
			continue
		}
		if _, err := os.Stat(filepath.Join(dir, checkout.Path, ".git")); err != nil {
			missing = append(missing, checkout.Path)
		}
	}
	return missing
}

// repositoriesOf names the checkouts of a run whose git goes through the control plane.
func repositoriesOf(run protocol.Run) []string {
	var names []string
	for _, checkout := range run.Spec.Checkouts {
		if checkout.Remote == protocol.RemoteViaGitProxy {
			names = append(names, checkout.Path)
		}
	}
	return names
}

func viaGitProxy(checkouts []protocol.Checkout, remote string) []protocol.Checkout {
	resolved := make([]protocol.Checkout, len(checkouts))

	for at, checkout := range checkouts {
		resolved[at] = checkout
		if checkout.Remote == protocol.RemoteViaGitProxy {
			resolved[at].Remote = remote + "/" + checkout.Path
		}
	}

	return resolved
}

func toolNames(manifest []protocol.ToolManifest) []string {
	names := make([]string, 0, len(manifest))
	for _, tool := range manifest {
		names = append(names, tool.Name)
	}
	return names
}
