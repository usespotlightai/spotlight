package session

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

const twoFiles = "diff --git a/a.js b/a.js\n" +
	"--- a/a.js\n+++ b/a.js\n" +
	"@@ -1 +1 @@\n-old()\n+new()\n" +
	"diff --git a/b.js b/b.js\n" +
	"--- a/b.js\n+++ b/b.js\n" +
	"@@ -1,2 +1,2 @@\n keep()\n---x\n+++y"

func TestChangedLinesCountOnlyLinesInHunks(t *testing.T) {
	if got := changedLinesIn(twoFiles); got != 4 {
		t.Errorf("counted %d changed lines, want 4", got)
	}
}

func TestADiffIsCutBeforeTheHunkThatPassesTheLimit(t *testing.T) {
	second := len("diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-old()\n+new()")

	if got := cutDiff(twoFiles, len(twoFiles)); got != twoFiles {
		t.Errorf("cut a diff within the limit to %q", got)
	}
	if got := cutDiff(twoFiles, second+40); got != twoFiles[:second] {
		t.Errorf("cut to %q, want only the first file", got)
	}
	if got := cutDiff(twoFiles, 10); got != "" {
		t.Errorf("cut to %q, want nothing when no hunk fits", got)
	}
}

type sink struct{ events []protocol.Event }

func (s *sink) AppendEvents(_ context.Context, _ string, events []protocol.Event) error {
	s.events = append(s.events, events...)
	return nil
}

func TestAWorkingCopyThatCannotBeDiffedIsJournalledAsSuch(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "api"), 0o755); err != nil {
		t.Fatal(err)
	}
	written := &sink{}

	Options{}.journalDiff(context.Background(), protocol.Run{Spec: protocol.Spec{
		Checkouts: []protocol.Checkout{{Path: "api"}},
	}}, dir, &journalWriter{journal: written}, slog.New(slog.NewTextHandler(io.Discard, nil)))

	if len(written.events) != 1 || written.events[0].Type != protocol.EventWorkingCopyDiff {
		t.Fatalf("journalled %+v, want one working copy diff", written.events)
	}
	if got := string(written.events[0].Data); !strings.HasPrefix(got, `{"checkouts":null,"failed":"could not diff api:`) {
		t.Errorf("journalled %s, want no checkouts and why", got)
	}
}
