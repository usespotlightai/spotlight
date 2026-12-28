package gitproxy

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
)

func changedIn(t *testing.T, dir string, within listLimits, base, head string) ([]string, bool, error) {
	t.Helper()
	reading, err := changesIn(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, within)
	if err != nil {
		t.Fatal(err)
	}
	defer reading.close()
	return reading.files(base, head)
}

// stored writes an object as it is given, also one git would not make.
func stored(t *testing.T, dir, kind, content string) string {
	t.Helper()
	command := exec.Command("git", "-C", dir, "hash-object", "-w", "-t", kind, "--literally", "--stdin")
	command.Stdin = strings.NewReader(content)
	out, err := command.Output()
	if err != nil {
		t.Fatalf("hash-object: %v", err)
	}
	return strings.TrimSpace(string(out))
}

// asGitLists is what a true git answers, against each commit where the branch left.
func asGitLists(t *testing.T, dir, base, head string) []string {
	t.Helper()
	out, _ := exec.Command("git", "-C", dir, "merge-base", "--all", base, head).Output()
	left := strings.Fields(string(out))
	if len(left) == 0 {
		left = []string{stored(t, dir, "tree", "")}
	}
	names := map[string]bool{}
	for _, each := range left {
		for name := range strings.SplitSeq(gitRun(t, dir, "diff-tree", "-r", "-z", "--no-renames", "--name-only", each, head), "\x00") {
			if name != "" {
				names[name] = true
			}
		}
	}
	listed := []string{}
	for name := range names {
		listed = append(listed, name)
	}
	slices.Sort(listed)
	return listed
}

// treeOf writes a random tree with folders, files that become folders, modes and links.
func treeOf(t *testing.T, dir string, random *rand.Rand, depth int) string {
	t.Helper()
	var lines strings.Builder
	for _, name := range []string{"a", "a.b", "a-b", "b", "ö ü"} {
		file := func(mode string) {
			fmt.Fprintf(&lines, "%s blob %s\t%s\n", mode, stored(t, dir, "blob", fmt.Sprint(random.IntN(2))), name)
		}
		switch pick := random.IntN(5); {
		case pick == 0 && depth < 3:
			fmt.Fprintf(&lines, "040000 tree %s\t%s\n", treeOf(t, dir, random, depth+1), name)
		case pick == 1:
			file("100755")
		case pick == 2:
			file("120000")
		case pick == 3:
			file("100644")
		}
	}
	command := exec.Command("git", "-C", dir, "mktree")
	command.Stdin = strings.NewReader(lines.String())
	out, err := command.Output()
	if err != nil {
		t.Fatalf("mktree: %v", err)
	}
	return strings.TrimSpace(string(out))
}

func TestListsTheFilesOfABranchAsGitDoes(t *testing.T) {
	random := rand.New(rand.NewPCG(3, 9))
	dir := aRepo(t)
	trees := make([]string, 6)
	for at := range trees {
		trees[at] = treeOf(t, dir, random, 0)
	}
	var ids []string
	for at := range 40 {
		args := []string{"commit-tree", trees[random.IntN(len(trees))], "-m", fmt.Sprint(at)}
		if at > 0 {
			for range random.IntN(3) {
				if parent := ids[random.IntN(len(ids))]; !slices.Contains(args, parent) {
					args = append(args, "-p", parent)
				}
			}
		}
		// Times go up and down, so a parent can seem later than its child.
		t.Setenv("GIT_COMMITTER_DATE", fmt.Sprintf("%d +0000", 1_700_000_000+random.IntN(1000)))
		ids = append(ids, gitRun(t, dir, args...))
	}
	seen := [3]bool{}
	for range 80 {
		base, head := ids[random.IntN(len(ids))], ids[random.IntN(len(ids))]
		got, clear, err := changedIn(t, dir, changeLimits, base, head)
		out, _ := exec.Command("git", "-C", dir, "merge-base", "--all", base, head).Output()
		left := len(strings.Fields(string(out)))
		seen[min(left, 2)] = true
		if clear != (left == 1) {
			t.Fatalf("%.8s to %.8s: clear %v, though git names %d merge bases", base, head, clear, left)
		}
		if err != nil {
			t.Fatal(err)
		}
		if want := asGitLists(t, dir, base, head); !slices.Equal(got, want) {
			t.Fatalf("%.8s to %.8s: %q, git says %q", base, head, got, want)
		}
	}
	if seen != [3]bool{true, true, true} {
		t.Errorf("tried none, one and several merge bases: %v", seen)
	}
}

// The branch turns a file back to what it was before the base changed it. Only against the commit where the branch
// left does that show.
func TestAFileTurnedBackShowsAsChanged(t *testing.T) {
	dir := aRepo(t)
	commit := func(content string) string {
		if err := os.WriteFile(filepath.Join(dir, "guarded"), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		gitRun(t, dir, "add", "guarded")
		gitRun(t, dir, "commit", "--quiet", "-m", content)
		return gitRun(t, dir, "rev-parse", "HEAD")
	}
	old, base, head := commit("old"), commit("new"), commit("old")

	// What git says of the history does not count.
	saying(t, `case "$*" in *cat-file*) exec "$GIT" "$@";; esac; echo `+old)
	if got, _, err := changedIn(t, dir, changeLimits, base, head); err != nil || !slices.Equal(got, []string{"guarded"}) {
		t.Errorf("listed %q, %v", got, err)
	}
}

func TestListsNothingItCannotReadWhole(t *testing.T) {
	dir := aRepo(t)
	random := rand.New(rand.NewPCG(1, 2))
	first := gitRun(t, dir, "commit-tree", treeOf(t, dir, random, 0), "-m", "first")
	second := gitRun(t, dir, "commit-tree", treeOf(t, dir, random, 0), "-m", "second", "-p", first)

	within := func(change func(*listLimits)) listLimits {
		few := changeLimits
		change(&few)
		return few
	}
	for name, few := range map[string]listLimits{
		"commits": within(func(l *listLimits) { l.commits = 1 }),
		"trees":   within(func(l *listLimits) { l.trees = 1 }),
		"files":   within(func(l *listLimits) { l.files = 0 }),
	} {
		if got, _, err := changedIn(t, dir, few, first, second); !errors.Is(err, errTooMuch) || got != nil {
			t.Errorf("over the limit of %s: %q, %v", name, got, err)
		}
	}

	one, two := strings.Repeat("1", 20), strings.Repeat("2", 20)
	for name, content := range map[string]string{
		"a name twice":            "100644 a\x00" + one + "100644 a\x00" + two,
		"a file and a folder":     "100644 a\x00" + one + "100644 a.b\x00" + one + "40000 a\x00" + two,
		"names out of order":      "100644 b\x00" + one + "100644 a\x00" + two,
		"a path for a name":       "100644 a/b\x00" + one,
		"the folder above":        "40000 ..\x00" + one,
		"no name":                 "100644 \x00" + one,
		"an unknown mode":         "100000 a\x00" + one,
		"a mode with a zero more": "040000 a\x00" + one,
		"cut off":                 "100644 a\x00" + one[:9],
	} {
		head := stored(t, dir, "commit", "tree "+stored(t, dir, "tree", content)+"\nparent "+first+
			"\nauthor a <a> 1 +0000\ncommitter a <a> 1 +0000\n\nx\n")
		if got, _, err := changedIn(t, dir, changeLimits, first, head); err == nil || !strings.Contains(err.Error(), "no tree that git writes") {
			t.Errorf("%s: listed %q, %v", name, got, err)
		}
	}

	if _, _, err := changedIn(t, dir, changeLimits, strings.Repeat("ab", 20), second); !errors.Is(err, errMissing) {
		t.Errorf("a base that is not there: %v", err)
	}
}
