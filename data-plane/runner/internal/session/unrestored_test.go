package session_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/session"
)

const (
	notOpened          = "the host could not open the working copy from snapshot spotlight-archive_1"
	unrestoredFromBase = "The last run's workspace could not be restored, so this run starts from the base r2-base-v2 and its unpushed work is gone."
)

// snapshotted leaves an archive of the last run as a snapshot in the store.
func snapshotted(t *testing.T) *archives {
	t.Helper()

	archives := newArchives(t)
	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "halfway"); output = "wrote";`, "end_turn"),
		inStore(archives, t.TempDir(), &session.HostWorkingCopy{Store: store, Host: &hostSnapshots{}}))
	return archives
}

func TestASandboxOpenedFromTheBaseInsteadOfTheLastRunsSnapshotSaysSo(t *testing.T) {
	archives := snapshotted(t)
	root := t.TempDir()
	fallback := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, fallback)

	first := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, fallback))
	next := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, fallback))

	if got := step(t, first, "restore"); got != "Started afresh from the base r2-base-v2: "+notOpened {
		t.Errorf("the first run said %q about restoring", got)
	}
	if got := agentOutput(t, first); !strings.HasPrefix(got, unrestoredFromBase+"\n\n") {
		t.Errorf("the first agent heard %q", got)
	}
	if got := step(t, next, "restore"); strings.HasPrefix(got, "Started afresh") {
		t.Errorf("the next run said %q about restoring", got)
	}
	if got := agentOutput(t, next); strings.Contains(got, "could not be restored") {
		t.Errorf("the next agent heard %q", got)
	}
}

func TestAColdRunOpenedFromTheBaseInsteadOfTheLastRunsSnapshotSaysSo(t *testing.T) {
	archives := snapshotted(t)

	written := run(t, harness(t, echoPrompt, "end_turn"),
		inStore(archives, t.TempDir(), &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}))

	if got := step(t, written, "restore"); got != "Started afresh from the base r2-base-v2: "+notOpened {
		t.Errorf("the run said %q about restoring", got)
	}
	if got := agentOutput(t, written); !strings.HasPrefix(got, unrestoredFromBase+"\n\n") {
		t.Errorf("the agent heard %q", got)
	}
}

// tarred leaves an archive of the last run as a tar that no longer fetches whole.
func tarred(t *testing.T) *archives {
	t.Helper()

	archives := newArchives(t)
	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "halfway"); output = "wrote";`, "end_turn"),
		func(o *runOptions) {
			o.archives = archives
			o.resume = protocol.Resume{Key: resumeKey}
		})
	archives.spoil = true
	return archives
}

func TestARunWhoseArchiveDoesNotFetchHearsItStartsFromAFreshWorkspace(t *testing.T) {
	archives := tarred(t)

	written := run(t, harness(t, echoPrompt, "end_turn"), func(o *runOptions) {
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	})

	if got := step(t, written, "restore"); !strings.HasPrefix(got, "Started afresh: fetch the workspace: ") {
		t.Errorf("the run said %q about restoring", got)
	}
	want := "The last run's workspace could not be restored, so this run starts from a fresh workspace and its unpushed work is gone.\n\n"
	if got := agentOutput(t, written); !strings.HasPrefix(got, want) {
		t.Errorf("the agent heard %q", got)
	}
}

func TestARunWhoseArchiveDoesNotFetchIntoTheHostsBaseHearsItStartsFromThatBase(t *testing.T) {
	archives := tarred(t)

	written := run(t, harness(t, echoPrompt, "end_turn"),
		inStore(archives, t.TempDir(), &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}))

	if got := step(t, written, "restore"); !strings.HasPrefix(got, "Started afresh from the base r2-base-v2: fetch the workspace: ") {
		t.Errorf("the run said %q about restoring", got)
	}
	if got := agentOutput(t, written); !strings.HasPrefix(got, unrestoredFromBase+"\n\n") {
		t.Errorf("the agent heard %q", got)
	}
}

func TestATasksFirstRunFromABaseHearsNothingOfARestore(t *testing.T) {
	root := t.TempDir()
	archives := newArchives(t)
	base := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, base)

	opened := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, base))
	cold := run(t, harness(t, echoPrompt, "end_turn"), inStore(newArchives(t), t.TempDir(), base))

	for _, written := range []*journal{opened, cold} {
		if got := step(t, written, "restore"); got != "" {
			t.Errorf("a first run said %q about restoring", got)
		}
		if got := agentOutput(t, written); strings.Contains(got, "could not be restored") {
			t.Errorf("a first run's agent heard %q", got)
		}
	}
}

func TestASandboxTheHostRebasedHearsNothingOfARestore(t *testing.T) {
	archives := snapshotted(t)
	root := t.TempDir()
	rebased := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Rebase: "archive_1", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, rebased)

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, rebased))

	if got := agentOutput(t, written); strings.Contains(got, "could not be restored") {
		t.Errorf("the agent heard %q", got)
	}
}

// openedFromBaseInstead is a sandbox the host opened from base r2-base-v2 instead of the last run's snapshot.
func openedFromBaseInstead(t *testing.T) (*session.Sandbox, func(*runOptions), *archives) {
	t.Helper()

	archives := snapshotted(t)
	root := t.TempDir()
	fallback := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, fallback)
	return sandbox, inSandbox(sandbox, root, archives, fallback), archives
}

func wantToldOfTheBase(t *testing.T, written *journal) {
	t.Helper()

	if got := step(t, written, "restore"); got != "Started afresh from the base r2-base-v2: "+notOpened {
		t.Errorf("the run said %q about restoring", got)
	}
	if got := agentOutput(t, written); !strings.HasPrefix(got, unrestoredFromBase+"\n\n") {
		t.Errorf("the agent heard %q", got)
	}
}

func TestTheRunAfterOneThatFailedBeforePrepareHearsTheWorkspaceWasNotRestored(t *testing.T) {
	origin := originOnMain(t)
	_, same, _ := openedFromBaseInstead(t)

	run(t, harness(t, echoPrompt, "end_turn"), same, onTaskBranch(origin), func(o *runOptions) {
		o.controlPlane = ""
		o.wantErr = true
	})
	written := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantToldOfTheBase(t, written)
}

func TestTheRunAfterOneThatFailedAfterPrepareHearsTheWorkspaceWasNotRestored(t *testing.T) {
	_, same, _ := openedFromBaseInstead(t)

	run(t, harness(t, echoPrompt, "end_turn"), same, func(o *runOptions) {
		o.attachments = []protocol.Attachment{{ID: "att_gone", Path: ".spotlight/attachments/att_gone/notes.txt"}}
		o.wantErr = true
	})
	written := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantToldOfTheBase(t, written)
}

func TestTheRunAfterAReplayInTheSandboxHearsTheWorkspaceWasNotRestored(t *testing.T) {
	_, same, _ := openedFromBaseInstead(t)

	replayed := run(t, harness(t, echoPrompt, "end_turn"), same, replaying(nil))
	written := run(t, harness(t, echoPrompt, "end_turn"), same)

	if got := agentOutput(t, replayed); strings.Contains(got, "could not be restored") {
		t.Errorf("the replay's agent heard %q", got)
	}
	wantToldOfTheBase(t, written)
}

func TestARunStoppedBeforeItsAgentHeardKeepsTheLastRunsArchiveForTheNext(t *testing.T) {
	archives := snapshotted(t)
	fallback := func() *session.HostWorkingCopy {
		return &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	}

	run(t, harness(t, echoPrompt, "end_turn"), inStore(archives, t.TempDir(), fallback()), func(o *runOptions) {
		o.stopAfter = 1
		o.heartbeat = 10 * time.Millisecond
		o.memoryTakes = 200 * time.Millisecond
	})
	if archives.count() != 1 {
		t.Fatalf("%d archives were completed: the stopped run archived a workspace no agent worked in", archives.count())
	}
	written := run(t, harness(t, echoPrompt, "end_turn"), inStore(archives, t.TempDir(), fallback()))

	wantToldOfTheBase(t, written)
}

func TestASandboxArchivesWhatAPersonChangedBetweenRunsAndStillTellsTheNextRun(t *testing.T) {
	archives := snapshotted(t)
	root := t.TempDir()
	fallback := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, fallback)
	own := &sandboxArchives{archives: archives}
	options := sandboxOptions(root, own)
	options.WorkingCopy = fallback

	sandbox.Archive(context.Background(), options)
	if own.grants != 0 {
		t.Errorf("the sandbox archived an untouched workspace %d times", own.grants)
	}

	if err := os.WriteFile(filepath.Join(root, "mine.md"), []byte("a person's edit"), 0o644); err != nil {
		t.Fatal(err)
	}
	sandbox.Archive(context.Background(), options)
	if own.grants != 1 {
		t.Errorf("the sandbox archived a person's edit %d times", own.grants)
	}

	written := run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, fallback))
	wantToldOfTheBase(t, written)
}

func TestASandboxDoesNotArchiveWhatARunThatFailedChangedBeforeItsAgentHeard(t *testing.T) {
	origin := originOnMain(t)
	archives := snapshotted(t)
	root := t.TempDir()
	cloneOnMain(t, origin, root)
	fallback := &session.HostWorkingCopy{Store: store, Base: "r2-base-v2", Host: &hostSnapshots{}}
	sandbox := openSandbox(t, root, archives, fallback)

	run(t, harness(t, echoPrompt, "end_turn"), inSandbox(sandbox, root, archives, fallback), onTaskBranch(origin),
		func(o *runOptions) {
			o.attachments = []protocol.Attachment{{ID: "att_gone", Path: ".spotlight/attachments/att_gone/notes.txt"}}
			o.wantErr = true
		})
	own := &sandboxArchives{archives: archives}
	options := sandboxOptions(root, own)
	options.WorkingCopy = fallback
	if err := sandbox.DiskFailed(); err != nil {
		t.Fatal(err)
	}
	sandbox.Archive(context.Background(), options)

	if own.grants != 0 {
		t.Errorf("the sandbox archived what the failed run changed %d times", own.grants)
	}
}

const writesWork = `require("node:fs").writeFileSync("work.md", "first turn");`

// wantWorkKeptAndNoticeHeard asserts that the first turn's work was archived and the next run is not told again.
func wantWorkKeptAndNoticeHeard(t *testing.T, archives *archives, next *journal) {
	t.Helper()

	if archives.count() != 2 {
		t.Errorf("%d archives were completed: the first turn's work was not archived", archives.count())
	}
	if got := step(t, next, "restore"); strings.HasPrefix(got, "Started afresh") {
		t.Errorf("the next run said %q about restoring", got)
	}
	if got := agentOutput(t, next); strings.Contains(got, "could not be restored") {
		t.Errorf("the next agent heard %q again", got)
	}
}

func TestARunStoppedDuringItsAgentsFirstTurnKeepsItsWorkAndTellsNoOneAgain(t *testing.T) {
	_, same, archives := openedFromBaseInstead(t)

	stopped := run(t, stallingAfter(t, writesWork), same, func(o *runOptions) { o.stopOnce = "work.md" })
	if len(stopped.typed(protocol.EventTurnStarted)) == 0 {
		t.Fatal("the stopped run never started its agent's turn")
	}
	next := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantWorkKeptAndNoticeHeard(t, archives, next)
}

func TestARunWhoseAgentDiedDuringItsFirstTurnKeepsItsWorkAndTellsNoOneAgain(t *testing.T) {
	_, same, archives := openedFromBaseInstead(t)

	run(t, harness(t, writesWork+` process.exit(3);`, "end_turn"), same, func(o *runOptions) { o.wantErr = true })
	next := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantWorkKeptAndNoticeHeard(t, archives, next)
}

func TestARunStoppedBeforeItsAgentsTurnLeavesTheNoticeForTheNext(t *testing.T) {
	_, same, archives := openedFromBaseInstead(t)

	stopped := run(t, harness(t, echoPrompt, "end_turn"), same, func(o *runOptions) {
		o.stopAfter = 1
		o.heartbeat = 10 * time.Millisecond
		o.memoryTakes = 200 * time.Millisecond
	})
	if len(stopped.typed(protocol.EventTurnStarted)) != 0 {
		t.Fatal("the stopped run started its agent's turn")
	}
	if archives.count() != 1 {
		t.Errorf("%d archives were completed: the stopped run archived over the last run's archive", archives.count())
	}
	written := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantToldOfTheBase(t, written)
}

func TestARunStoppedWhileItsOpeningIsBuiltLeavesTheNoticeForTheNext(t *testing.T) {
	_, same, archives := openedFromBaseInstead(t)

	stopped := run(t, harness(t, writesWork, "end_turn"), same, func(o *runOptions) {
		o.resume = protocol.Resume{Key: resumeKey, SessionID: "session_known", ResumeSession: true}
		o.heartbeat = 10 * time.Millisecond
		o.stopReading = time.Second
	})
	if len(stopped.typed(protocol.EventTurnStarted)) != 0 {
		t.Error("the stopped run started its agent's turn")
	}
	if archives.count() != 1 {
		t.Errorf("%d archives were completed: the stopped run archived over the last run's archive", archives.count())
	}
	written := run(t, harness(t, echoPrompt, "end_turn"), same)

	wantToldOfTheBase(t, written)
}
