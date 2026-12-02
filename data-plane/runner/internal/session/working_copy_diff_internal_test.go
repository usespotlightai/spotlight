package session

import "testing"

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
