package gitproxy

import (
	"bytes"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// A random history, with merges and several roots, in which every commit has a time of its own, also one before its
// parents'.
func historyOf(t testing.TB, commits int, random *rand.Rand) (string, []string) {
	t.Helper()

	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	dir := t.TempDir()
	if output, err := exec.Command("git", "init", "--quiet", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}

	var stream strings.Builder
	for at := 1; at <= commits; at++ {
		fmt.Fprintf(&stream, "commit refs/heads/c%d\nmark :%d\ncommitter A <a@b.c> %d +0000\ndata 0\n", at, at, 1_700_000_000+random.IntN(5000))
		if at > 1 && random.IntN(12) > 0 {
			parents := map[int]bool{}
			for range 1 + random.IntN(3) {
				parents[max(1, at-1-random.IntN(6))] = true
			}
			first := "from"
			for parent := range parents {
				fmt.Fprintf(&stream, "%s :%d\n", first, parent)
				first = "merge"
			}
		}
		stream.WriteString("\n")
	}
	load := exec.Command("git", "-C", dir, "fast-import", "--quiet", "--force")
	load.Stdin = strings.NewReader(stream.String())
	if output, err := load.CombinedOutput(); err != nil {
		t.Fatalf("git fast-import: %v: %s", err, output)
	}
	listed, err := exec.Command("git", "-C", dir, "for-each-ref", "--format=%(objectname)", "refs/heads").Output()
	if err != nil {
		t.Fatal(err)
	}

	return dir, strings.Fields(string(listed))
}

func TestAnswersAsGitDoesOnATrueHistory(t *testing.T) {
	random := rand.New(rand.NewPCG(7, 11))
	dir, ids := historyOf(t, 40, random)
	yes, no := 0, 0

	for range 60 {
		ancestor, descendant := ids[random.IntN(len(ids))], ids[random.IntN(len(ids))]
		want := exec.Command("git", "-C", dir, "merge-base", "--is-ancestor", ancestor, descendant).Run() == nil
		got, err := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ancestor, descendant)
		if err != nil || got != want {
			t.Fatalf("contains(%s, %s) = %v, %v, want %v", ancestor, descendant, got, err, want)
		}
		if want {
			yes++
		} else {
			no++
		}
	}
	if yes < 10 || no < 10 {
		t.Fatalf("%d pairs are related and %d are not, too few to tell anything", yes, no)
	}
}

func gitRun(t testing.TB, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func aRepo(t testing.TB) string {
	t.Helper()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	dir := t.TempDir()
	if out, err := exec.Command("git", "init", "--quiet", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, out)
	}
	gitRun(t, dir, "config", "user.email", "a@b.c")
	gitRun(t, dir, "config", "user.name", "A")
	return dir
}

// parentsIn reads the parents from a commit's header, and nothing that only reads like one.
func TestParentsInReadsOnlyTheHeaderParents(t *testing.T) {
	tree := strings.Repeat("0", 40)
	p1, p2 := strings.Repeat("a", 40), strings.Repeat("b", 40)
	header := "tree " + tree + "\n"
	who := "author A <a@b.c> 1 +0000\ncommitter A <a@b.c> 1 +0000\n"

	for name, c := range map[string]struct {
		commit string
		want   []string
	}{
		"no parent":                  {header + who + "\nmessage\n", nil},
		"one parent":                 {header + "parent " + p1 + "\n" + who + "\nmessage\n", []string{p1}},
		"a second parent too":        {header + "parent " + p1 + "\nparent " + p2 + "\n" + who + "\nmerge\n", []string{p1, p2}},
		"a parent only in the body":  {header + who + "\nparent " + p1 + " is in the message\n", nil},
		"a parent in the signature":  {header + "parent " + p1 + "\n" + who + "gpgsig -----BEGIN-----\n parent " + p2 + "\n -----END-----\n\nsigned\n", []string{p1}},
		"no tree line, so no commit": {"parent " + p1 + "\nparent " + p2 + "\n" + who, nil},
	} {
		t.Run(name, func(t *testing.T) {
			if got := parentsIn([]byte(c.commit)); !slices.Equal(got, c.want) {
				t.Errorf("parentsIn = %v, want %v", got, c.want)
			}
		})
	}
}

// next reads an object only as the kind it was asked for: a blob or a tag whose bytes read like a commit is a false
// object, not a commit.
func TestNextRejectsABlobOrTagThatReadsLikeACommit(t *testing.T) {
	dir := aRepo(t)
	gitRun(t, dir, "commit", "--quiet", "--allow-empty", "-m", "one")

	raw, err := exec.Command("git", "-C", dir, "cat-file", "commit", "HEAD").Output()
	if err != nil {
		t.Fatal(err)
	}

	blob := exec.Command("git", "-C", dir, "hash-object", "-w", "-t", "blob", "--stdin")
	blob.Stdin = bytes.NewReader(raw)
	blobOut, err := blob.Output()
	if err != nil {
		t.Fatal(err)
	}
	blobID := strings.TrimSpace(string(blobOut))

	gitRun(t, dir, "tag", "-a", "v1", "-m", "a tag", "HEAD")
	tagID := gitRun(t, dir, "rev-parse", "v1")

	for name, id := range map[string]string{"a blob": blobID, "a tag": tagID} {
		t.Run(name, func(t *testing.T) {
			objects, err := openObjects(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)})
			if err != nil {
				t.Fatal(err)
			}
			defer objects.close()
			go objects.ask(id)

			_, err = objects.next(id, "commit", pushLimits.commit)
			if wrong := (*falseObjectError)(nil); !errors.As(err, &wrong) {
				t.Errorf("next(%s) = %v, want a false object", name, err)
			}
		})
	}
}

// A borrowed object store is read as strictly as the repository's own: a false commit kept in a lent store is caught.
func TestContainsRejectsAFalseCommitInALentStore(t *testing.T) {
	lent := aRepo(t)
	gitRun(t, lent, "commit", "--quiet", "--allow-empty", "-m", "start")
	start := gitRun(t, lent, "rev-parse", "HEAD")
	gitRun(t, lent, "commit", "--quiet", "--allow-empty", "-m", "middle")
	middle := gitRun(t, lent, "rev-parse", "HEAD")
	gitRun(t, lent, "commit", "--quiet", "--allow-empty", "-m", "last")
	last := gitRun(t, lent, "rev-parse", "HEAD")

	// A forged commit with the same tree as last but start as its parent, stored where middle is kept.
	forged := gitRun(t, lent, "commit-tree", last+"^{tree}", "-p", start, "-m", "forged")
	file := func(id string) string { return filepath.Join(lent, ".git", "objects", id[:2], id[2:]) }
	other, err := os.ReadFile(file(forged))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(file(middle)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file(middle), other, 0o444); err != nil {
		t.Fatal(err)
	}

	borrow := t.TempDir()
	if out, err := exec.Command("git", "clone", "--quiet", "--shared", "--no-checkout", lent, borrow).CombinedOutput(); err != nil {
		t.Fatalf("clone --shared: %v: %s", err, out)
	}
	if _, err := os.Stat(filepath.Join(borrow, ".git", "objects", "info", "alternates")); err != nil {
		t.Fatalf("the borrow does not lend its objects: %v", err)
	}

	got, err := pushLimits.contains(t.Context(), checkout{dir: borrow, as: account.OwnerOf(nil)}, start, last)
	if wrong := (*falseObjectError)(nil); got || !errors.As(err, &wrong) {
		t.Fatalf("contains = %v, %v, want a false object", got, err)
	}
}

// A commit whose object cannot be read whole is never read as a fast-forward.
func TestContainsSaysNoWhenACommitIsCutOff(t *testing.T) {
	dir := aRepo(t)
	gitRun(t, dir, "commit", "--quiet", "--allow-empty", "-m", "start")
	start := gitRun(t, dir, "rev-parse", "HEAD")
	gitRun(t, dir, "commit", "--quiet", "--allow-empty", "-m", "middle")
	middle := gitRun(t, dir, "rev-parse", "HEAD")
	gitRun(t, dir, "commit", "--quiet", "--allow-empty", "-m", "last")
	last := gitRun(t, dir, "rev-parse", "HEAD")

	if yes, err := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, start, last); !yes || err != nil {
		t.Fatalf("a whole history = %v, %v, want yes", yes, err)
	}

	// Cut the middle commit's object off part way.
	cut := filepath.Join(dir, ".git", "objects", middle[:2], middle[2:])
	if err := os.Remove(cut); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cut, []byte{0x78}, 0o444); err != nil {
		t.Fatal(err)
	}
	if yes, _ := pushLimits.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, start, last); yes {
		t.Fatal("a cut-off commit was read as a fast-forward")
	}
}

// inARow makes a branch of commits one after the other, and gives their ids, the oldest first.
func inARow(t *testing.T, dir string, messages ...string) []string {
	t.Helper()
	ids := make([]string, len(messages))
	for at, message := range messages {
		gitRun(t, dir, "commit", "--quiet", "--allow-empty", "-m", message)
		ids[at] = gitRun(t, dir, "rev-parse", "HEAD")
	}
	return ids
}

func TestAPushOfTooManyCommitsCountsAsARewrite(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1", "2", "3", "4", "5")
	for most, want := range map[int]bool{4: false, 5: true} {
		within := limits{commits: most, commit: pushLimits.commit}
		if got, err := within.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], ids[5]); err != nil || got != want {
			t.Errorf("five commits with a limit of %d: %v, %v, want %v", most, got, err, want)
		}
	}
}

func TestAPushOfTooLargeACommitCountsAsARewrite(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", strings.Repeat("x", 5000), "2")
	for most, want := range map[int]bool{5000: false, 6000: true} {
		within := limits{commits: pushLimits.commits, commit: most}
		if got, err := within.contains(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], ids[2]); err != nil || got != want {
			t.Errorf("a commit of over 5000 bytes with a limit of %d: %v, %v, want %v", most, got, err, want)
		}
	}
}

// With a git that takes half a second to start, one branch fits the time and ten do not.
func TestTheTimeIsForTheWholePush(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	slow := t.TempDir()
	script := "#!/bin/sh\nsleep 0.5\nexec '" + real + "' \"$@\"\n"
	if err := os.WriteFile(filepath.Join(slow, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", slow+string(os.PathListSeparator)+os.Getenv("PATH"))

	updates := make([]update, 10)
	for at := range updates {
		updates[at] = update{from: ids[0], to: ids[1], ref: fmt.Sprintf("refs/heads/%d", at)}
	}
	within := pushLimits
	within.time = 3 * time.Second
	verified, err := within.fastForwards(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, updates)
	if err != nil {
		t.Fatal(err)
	}
	if len(verified) == len(updates) {
		t.Error("each branch had the whole time for itself")
	}

	within.time = time.Minute
	if verified, err := within.fastForwards(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, updates[:1]); err != nil || len(verified) != 1 {
		t.Errorf("one branch with time enough: %v, %v", verified, err)
	}
}
