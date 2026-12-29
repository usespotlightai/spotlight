package stackcheck_test

import (
	"context"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/stackcheck"
)

var oddChanges = []struct {
	name   string
	before map[string]string
	after  func(t *testing.T, dir string)
}{
	{
		"an edit above a blank last line",
		map[string]string{"z.md": "one\ntwo\n\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "z.md"), "ONE\ntwo\n\n") },
	},
	{
		"a last line that ends in spaces",
		map[string]string{"z.md": "one\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "z.md"), "one\ntwo  \n") },
	},
	{
		"CRLF line ends",
		map[string]string{"z.cs": "one\r\ntwo\r\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "z.cs"), "ONE\r\ntwo\r\n") },
	},
	{
		"a blank line between edits",
		map[string]string{"z.md": "one\n\ntwo\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "z.md"), "ONE\n\nTWO\n") },
	},
	{
		"a path outside ASCII",
		map[string]string{"docs/café.md": "one\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "docs/café.md"), "two\n") },
	},
	{
		"a new executable file",
		nil,
		func(t *testing.T, dir string) {
			write(t, filepath.Join(dir, "run.sh"), "#!/bin/sh\n")
			if err := os.Chmod(filepath.Join(dir, "run.sh"), 0o755); err != nil {
				t.Fatal(err)
			}
		},
	},
	{
		"a new binary file",
		nil,
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "a.png"), "\x00\x01\xff\x00") },
	},
	{
		"a deleted binary file",
		map[string]string{"a.png": "\x00\x01\xff\x00"},
		func(t *testing.T, dir string) {
			if err := os.Remove(filepath.Join(dir, "a.png")); err != nil {
				t.Fatal(err)
			}
		},
	},
	{
		"text whose attributes hide its diff",
		map[string]string{".gitattributes": "*.lock -diff\n", "x.lock": "one\n"},
		func(t *testing.T, dir string) { write(t, filepath.Join(dir, "x.lock"), "two\n") },
	},
	{
		"text that is not UTF-8, next to text that is",
		map[string]string{".gitattributes": "*.txt text diff\n", "a.md": "one\n", "l.txt": "caf\xe9\ntwo\n", "z.md": "one\n"},
		func(t *testing.T, dir string) {
			write(t, filepath.Join(dir, "a.md"), "caf\u00e9\n")
			write(t, filepath.Join(dir, "l.txt"), "caf\xe9\nTWO\n")
			write(t, filepath.Join(dir, "z.md"), "two\n")
		},
	},
	{
		"text with a zero byte far into it",
		map[string]string{"z.txt": strings.Repeat("line\n", 4000) + "\x00\n"},
		func(t *testing.T, dir string) {
			write(t, filepath.Join(dir, "z.txt"), "first\n"+strings.Repeat("line\n", 4000)+"\x00\n")
		},
	},
	{
		"a rename whose line ends change, next to text that is not UTF-8",
		map[string]string{"a.txt": strings.Repeat("a line\r\n", 300), "l.txt": "caf\xe9\n"},
		func(t *testing.T, dir string) {
			if err := os.Remove(filepath.Join(dir, "a.txt")); err != nil {
				t.Fatal(err)
			}
			write(t, filepath.Join(dir, "b.txt"), strings.Repeat("a line\n", 300))
			write(t, filepath.Join(dir, "l.txt"), "caf\xe9 \xe9\n")
		},
	},
	{
		"binary files of many sizes",
		map[string]string{"3.bin": "\x00old"},
		func(t *testing.T, dir string) {
			for _, size := range []int{1, 2, 3, 4, 5, 26, 27, 52, 53, 400, 5000} {
				write(t, filepath.Join(dir, strconv.Itoa(size)+".bin"), noise(size))
			}
		},
	},
}

var gitSettings = map[string][][2]string{
	"plain settings": nil,
	"settings that change how a diff looks": {
		{"diff.noprefix", "true"},
		{"diff.external", "echo"},
		{"diff.suppressBlankEmpty", "true"},
		{"diff.renames", "false"},
		{"diff.orderFile", "missing"},
		{"core.quotePath", "false"},
		{"color.ui", "always"},
		{"color.diff", "always"},
	},
	"other prefixes": {{"diff.mnemonicPrefix", "true"}},
}

func TestEveryDiffGivesTheSameFilesWhenGitAppliesIt(t *testing.T) {
	for settings, pairs := range gitSettings {
		for _, change := range oddChanges {
			t.Run(settings+"/"+change.name, func(t *testing.T) {
				t.Parallel()
				r := setUp(t)
				origin := filepath.Join(r.origin, "widgets")
				for path, body := range change.before {
					write(t, filepath.Join(origin, path), body)
				}
				write(t, filepath.Join(origin, "kept.txt"), "kept\n")
				git(t, origin, "add", "--all")
				git(t, origin, "commit", "--quiet", "--message", "base")
				base := git(t, origin, "rev-parse", "HEAD")
				git(t, origin, "update-ref", stackcheck.BaseRef, base)
				for _, pair := range pairs {
					git(t, origin, "config", pair[0], pair[1])
				}

				change.after(t, origin)
				worktree, err := r.options().Diff(context.Background(), origin)
				if err != nil {
					t.Fatal(err)
				}

				git(t, origin, "add", "--all")
				git(t, origin, "-c", "diff.orderFile=/dev/null", "commit", "--quiet", "--message", "change")
				head := git(t, origin, "rev-parse", "HEAD")
				want := git(t, origin, "rev-parse", "HEAD^{tree}")
				committed, err := r.options().Committed(context.Background(), origin)
				if err != nil {
					t.Fatal(err)
				}

				pushed := &differ{}
				if pairs == nil {
					stackcheck.PerformDiff(context.Background(), pushed, protocol.PushDiff{
						DiffID: "pd_1", Repository: "widgets", BaseTip: base, Head: head,
					}, r.options())
					if len(pushed.diffs) != 1 {
						t.Fatalf("diffs %q, failures %q", pushed.diffs, pushed.failures)
					}
				}

				for _, diff := range append([]string{worktree, committed}, pushed.diffs...) {
					if !strings.HasPrefix(strings.Replace(diff, `"`, "", 1), "diff --git a/") {
						t.Fatalf("diff does not name its files with a/ and b/:\n%s", diff)
					}
					if !utf8.ValidString(diff) || strings.Contains(diff, "\x00") {
						t.Errorf("diff is not text: %q", diff)
					}
					git(t, origin, "read-tree", base)
					apply := exec.Command("git", "-C", origin, "apply", "--cached", "--whitespace=nowarn", "-")
					apply.Stdin = strings.NewReader(diff)
					if output, err := apply.CombinedOutput(); err != nil {
						t.Fatalf("git apply: %v\n%s\n%q", err, output, diff)
					}
					if got := git(t, origin, "write-tree"); got != want {
						t.Errorf("gives tree %s, want %s:\n%q", got, want, diff)
					}
				}
			})
		}
	}
}

func TestDiffLeavesOutTheContentOfABinaryFileThatHoldsASecret(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	git(t, origin, "update-ref", stackcheck.BaseRef, "HEAD")
	write(t, filepath.Join(origin, "key.bin"), "\x00hunter2-secret")
	write(t, filepath.Join(origin, "open.bin"), "\x00nothing to hide")
	options := r.options()
	options.HoldsSecret = func(text string) bool { return strings.Contains(text, "hunter2-secret") }

	diff, err := options.Diff(context.Background(), origin)
	if err != nil {
		t.Fatal(err)
	}

	secret, open, _ := strings.Cut(diff, "diff --git a/open.bin")
	if !strings.Contains(secret, "new file mode") || !strings.Contains(secret, "Binary files differ") ||
		strings.Contains(secret, "GIT binary patch") {
		t.Errorf("the file with the secret reads %q", secret)
	}
	if !strings.Contains(open, "GIT binary patch") {
		t.Errorf("the other file reads %q", open)
	}
}

func noise(size int) string {
	content := make([]byte, size)
	source := rand.New(rand.NewPCG(1, 2))
	for at := range content {
		content[at] = byte(source.Uint32())
	}
	content[0] = 0

	return string(content)
}

func TestDiffLeavesOutBinaryFilesTooLargeToHandOver(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	git(t, origin, "update-ref", stackcheck.BaseRef, "HEAD")
	write(t, filepath.Join(origin, "a-video.bin"), noise(6*1024*1024))
	write(t, filepath.Join(origin, "b-video.bin"), noise(4*1024*1024+500_000))
	write(t, filepath.Join(origin, "small.bin"), noise(100))
	write(t, filepath.Join(origin, "app.txt"), "changed\n")

	diff, err := r.options().Diff(context.Background(), origin)
	if err != nil {
		t.Fatal(err)
	}

	if len(diff) > 2048 || !strings.Contains(diff, "+changed") ||
		strings.Count(diff, "Binary files differ") != 2 || strings.Count(diff, "GIT binary patch") != 1 {
		t.Errorf("diff of %d bytes: %.300q", len(diff), diff)
	}
}

func TestDiffIsEmptyWhereTheRunChangedNothing(t *testing.T) {
	r := setUp(t)
	origin := filepath.Join(r.origin, "widgets")
	git(t, origin, "update-ref", stackcheck.BaseRef, "HEAD")

	diff, err := r.options().Diff(context.Background(), origin)

	if err != nil || diff != "" {
		t.Errorf("diff %q (%v), want none", diff, err)
	}
}
