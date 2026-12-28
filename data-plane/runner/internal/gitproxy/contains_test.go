package gitproxy

import (
	"fmt"
	"math/rand/v2"
	"os/exec"
	"strings"
	"testing"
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
		got, err := contains(t.Context(), dir, ancestor, descendant)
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
