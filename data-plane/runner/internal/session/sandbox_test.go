package session_test

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/session"
)

func TestATurnArchivesTheWorkspaceThenReportsAndTheRunIsOver(t *testing.T) {
	written := run(t, harness(t, `output = "asked";`, "end_turn"), func(o *runOptions) {
		o.archives = newArchives(t)
		o.resume = protocol.Resume{Key: resumeKey}
		o.handover = []string{"review"}
	})

	if !slices.Equal(written.calls, []string{"archive", "complete"}) {
		t.Errorf("the turn end went %v", written.calls)
	}
	if len(written.completions) != 1 {
		t.Errorf("completions %+v", written.completions)
	}
}

func TestALaterRunInTheSameSandboxKeepsTheWorkspaceAndRestoresNothing(t *testing.T) {
	archives := newArchives(t)
	root := t.TempDir()
	sandbox := session.NewSandbox()
	inSandbox := func(o *runOptions) {
		o.root = root
		o.sandbox = sandbox
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	}

	first := run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "asked"); output = "asked";`, "end_turn"), inSandbox)
	if first.restores != 1 {
		t.Fatalf("the first run looked for an archive %d times", first.restores)
	}
	if err := os.WriteFile(filepath.Join(root, "left.txt"), []byte("left by a dev server"), 0o644); err != nil {
		t.Fatal(err)
	}

	second := run(t, harness(t, `const fs = require("node:fs");
output = fs.readFileSync("notes.md", "utf8") + " | " + fs.readFileSync("left.txt", "utf8") + " | " + msg.params.prompt[0].text;`, "end_turn"),
		inSandbox, func(o *runOptions) {
			o.runID = "run_1"
			o.resume = protocol.Resume{Key: resumeKey, SessionID: "session_known", ResumeSession: true}
			o.messages = [][]protocol.Message{{{Position: 3, Body: "go ahead"}}}
		})

	if second.restores != 0 {
		t.Errorf("the later run looked for an archive %d times", second.restores)
	}
	if got := agentOutput(t, second); got != "asked | left by a dev server | go ahead" {
		t.Errorf("the answered run found %q", got)
	}
	if got := step(t, second, "restore"); !strings.HasPrefix(got, "Kept the workspace") {
		t.Errorf("the later run said %q about its workspace", got)
	}
}

func TestALaterRunSaysItStartedFromTheArchiveTheLastRunLeft(t *testing.T) {
	archives := newArchives(t)
	root := t.TempDir()
	sandbox := session.NewSandbox()
	inSandbox := func(o *runOptions) {
		o.root = root
		o.sandbox = sandbox
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
		o.starting = true
	}

	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "first"); output = "first";`, "end_turn"), inSandbox)
	left := archives.newest()
	if left == nil {
		t.Fatal("the first run left no archive")
	}

	second := run(t, harness(t, `output = "second";`, "end_turn"), inSandbox, func(o *runOptions) { o.runID = "run_2" })

	if len(second.starts) != 1 || second.starts[0].ArchiveID == nil || *second.starts[0].ArchiveID != left.ID {
		t.Errorf("the later run said it started from %+v, wanted archive %s", second.starts, left.ID)
	}
}

type sandboxArchives struct {
	archives *archives
	restores int
	grants   int
	// within is how long the last grant's caller would still wait.
	within time.Duration
}

func (s *sandboxArchives) WorkingCopyArchive(context.Context) (*protocol.StoredArchive, error) {
	s.restores++
	return s.archives.newest(), nil
}

func (s *sandboxArchives) GrantArchive(ctx context.Context, request protocol.ArchiveRequest) (protocol.ArchiveGrant, error) {
	s.grants++
	if deadline, ok := ctx.Deadline(); ok {
		s.within = time.Until(deadline)
	}
	return s.archives.grant(request), nil
}

func (s *sandboxArchives) CompleteArchive(_ context.Context, archiveID string) error {
	return s.archives.complete(archiveID)
}

func sandboxOptions(root string, archives *sandboxArchives) session.SandboxOptions {
	return session.SandboxOptions{
		Workspace: root,
		Archives:  archives,
		Log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
}

func TestASandboxRestoresTheNewestArchiveBeforeItsFirstRun(t *testing.T) {
	archives := newArchives(t)
	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "left"); output = "left";`, "end_turn"), func(o *runOptions) {
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	})
	if archives.newest() == nil {
		t.Fatal("the earlier run left no archive")
	}

	root := t.TempDir()
	sandbox := session.NewSandbox()
	own := &sandboxArchives{archives: archives}
	if err := sandbox.Open(context.Background(), sandboxOptions(root, own)); err != nil {
		t.Fatal(err)
	}
	if own.restores != 1 {
		t.Fatalf("the sandbox looked for an archive %d times", own.restores)
	}
	if body, err := os.ReadFile(filepath.Join(root, "notes.md")); err != nil || string(body) != "left" {
		t.Fatalf("the sandbox restored %q, %v", body, err)
	}

	first := run(t, harness(t, `output = require("node:fs").readFileSync("notes.md", "utf8");`, "end_turn"), func(o *runOptions) {
		o.root = root
		o.sandbox = sandbox
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	})

	if first.restores != 0 {
		t.Errorf("the first run looked for an archive %d times", first.restores)
	}
	if got := agentOutput(t, first); got != "left" {
		t.Errorf("the first run found %q", got)
	}
}

func TestASandboxWithNoRunStartsEmptyWhenNothingWasArchived(t *testing.T) {
	root := t.TempDir()
	own := &sandboxArchives{archives: newArchives(t)}
	sandbox := session.NewSandbox()

	if err := sandbox.Open(context.Background(), sandboxOptions(root, own)); err != nil {
		t.Fatal(err)
	}
	sandbox.Archive(context.Background(), sandboxOptions(root, own))

	if own.grants != 0 {
		t.Errorf("an unchanged empty workspace was archived %d times", own.grants)
	}
}

func TestASandboxArchivesEditsMadeBetweenRunsWithItsOwnToken(t *testing.T) {
	archives := newArchives(t)
	root := t.TempDir()
	own := &sandboxArchives{archives: archives}
	sandbox := session.NewSandbox()
	if err := sandbox.Open(context.Background(), sandboxOptions(root, own)); err != nil {
		t.Fatal(err)
	}

	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "run"); output = "run";`, "end_turn"), func(o *runOptions) {
		o.root = root
		o.sandbox = sandbox
		o.archives = archives
		o.resume = protocol.Resume{Key: resumeKey}
	})
	afterRun := archives.count()

	if err := sandbox.DiskFailed(); err != nil {
		t.Fatal(err)
	}
	sandbox.Archive(context.Background(), sandboxOptions(root, own))
	if own.grants != 0 {
		t.Fatalf("archived %d times though nothing changed since the run archived", own.grants)
	}

	if err := os.WriteFile(filepath.Join(root, "notes.md"), []byte("edited in the editor"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	sandbox.Archive(ctx, sandboxOptions(root, own))

	if own.grants != 1 || archives.count() != afterRun+1 {
		t.Fatalf("granted %d, completed %d archives", own.grants, archives.count()-afterRun)
	}

	fresh := t.TempDir()
	if err := session.NewSandbox().Open(context.Background(), sandboxOptions(fresh, &sandboxArchives{archives: archives})); err != nil {
		t.Fatal(err)
	}
	if body, err := os.ReadFile(filepath.Join(fresh, "notes.md")); err != nil || string(body) != "edited in the editor" {
		t.Errorf("the next sandbox restored %q, %v", body, err)
	}
}

func TestASandboxStoresNoWorkspaceItCannotReadOverTheLastOne(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads each folder")
	}
	host := &hostSnapshots{}
	root := t.TempDir()
	own := &sandboxArchives{archives: snapshotted(t)}
	options := sandboxOptions(root, own)
	options.WorkingCopy = &session.HostWorkingCopy{Store: store, Host: host}
	sandbox := session.NewSandbox()
	if err := sandbox.Open(context.Background(), options); err != nil {
		t.Fatal(err)
	}
	unreadable := filepath.Join(root, "broken")
	if err := os.Mkdir(unreadable, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(unreadable, 0o700) })

	sandbox.Archive(context.Background(), options)

	if own.grants != 0 || len(host.made) != 0 {
		t.Errorf("granted %d archives and made the snapshots %v", own.grants, host.made)
	}
}

func TestASandboxDoesNotArchiveAfterARunThatKeepsNoWorkspace(t *testing.T) {
	archives := newArchives(t)
	root := t.TempDir()
	own := &sandboxArchives{archives: archives}
	sandbox := session.NewSandbox()
	if err := sandbox.Open(context.Background(), sandboxOptions(root, own)); err != nil {
		t.Fatal(err)
	}

	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "run"); output = "run";`, "end_turn"), func(o *runOptions) {
		o.root = root
		o.sandbox = sandbox
		o.archives = archives
	})
	sandbox.Archive(context.Background(), sandboxOptions(root, own))

	if own.grants != 0 {
		t.Errorf("archived %d times after a run with no resume key", own.grants)
	}
}

func TestARunThatOnlyRestoresItsWorkspaceKeepsNoneForALaterRun(t *testing.T) {
	archives := newArchives(t)
	run(t, harness(t, `require("node:fs").writeFileSync("notes.md", "halfway"); output = "wrote";`, "end_turn"),
		func(o *runOptions) {
			o.archives = archives
			o.resume = protocol.Resume{Key: resumeKey}
		})

	root := t.TempDir()
	own := &sandboxArchives{archives: archives}
	sandbox := session.NewSandbox()
	if err := sandbox.Open(context.Background(), sandboxOptions(root, own)); err != nil {
		t.Fatal(err)
	}
	held := &heldSandbox{archives: archives}

	written := run(t, harness(t, `const fs = require("node:fs"); output = fs.readFileSync("notes.md", "utf8"); fs.writeFileSync("notes.md", "judged");`, "end_turn"),
		func(o *runOptions) {
			o.root = root
			o.sandbox = sandbox
			o.archives = archives
			o.held = held
			o.resume = protocol.Resume{Key: resumeKey, RestoreOnly: true}
		})
	sandbox.Archive(context.Background(), sandboxOptions(root, own))

	if got := agentOutput(t, written); got != "halfway" {
		t.Errorf("the run started from %q, wanted the workspace the last run left", got)
	}
	if slices.Contains(written.calls, "hold") || slices.Contains(written.calls, "archive") || own.grants != 0 {
		t.Errorf("called %v and the sandbox archived %d times, wanted no archive", written.calls, own.grants)
	}
	if archives.count() != 1 {
		t.Errorf("%d archives stored, want only the first run's", archives.count())
	}
}

func TestASandboxThatEndsGivesASnapshotOfItsWorkingCopyMoreTimeThanATar(t *testing.T) {
	for _, tc := range []struct {
		name        string
		workingCopy *session.HostWorkingCopy
		atLeast     time.Duration
		atMost      time.Duration
	}{
		{name: "tar", atLeast: 20 * time.Second, atMost: 25 * time.Second},
		{
			name:        "snapshot",
			workingCopy: &session.HostWorkingCopy{Store: store, Host: &hostSnapshots{}},
			atLeast:     protocol.SnapshotSettle - 5*time.Second,
			atMost:      protocol.SnapshotSettle,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			own := &sandboxArchives{archives: newArchives(t)}
			opts := sandboxOptions(root, own)
			opts.WorkingCopy = tc.workingCopy
			sandbox := session.NewSandbox()
			if err := sandbox.Open(context.Background(), opts); err != nil {
				t.Fatal(err)
			}
			drained, drain := context.WithCancel(context.Background())
			drain()
			for ends, ctx := range map[string]context.Context{"drained": drained, "by itself": context.Background()} {
				if err := os.WriteFile(filepath.Join(root, "notes.md"), []byte("edited before it ended "+ends), 0o644); err != nil {
					t.Fatal(err)
				}
				own.grants, own.within = 0, 0

				sandbox.Archive(ctx, opts)

				if own.grants != 1 {
					t.Fatalf("%s: granted %d archives", ends, own.grants)
				}
				if own.within < tc.atLeast || own.within > tc.atMost {
					t.Errorf("%s: the archive had %s left to settle", ends, own.within)
				}
			}
		})
	}
}
