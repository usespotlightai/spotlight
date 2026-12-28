package gitproxy

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// Teams are told these three. Change both, or neither.
func TestThePushLimitsAreTheOnesPeopleAreTold(t *testing.T) {
	if told := (limits{commits: 100_000, commit: 64 * 1024 * 1024, time: 30 * time.Second}); pushLimits != told {
		t.Errorf("the limits are %+v, people are told %+v", pushLimits, told)
	}
}

// manyCommits makes a repository with a straight history, and gives its first and last commit.
func manyCommits(t *testing.T, commits int) (dir, first, last string) {
	t.Helper()
	dir = aRepo(t)
	var stream strings.Builder
	for at := range commits {
		fmt.Fprintf(&stream, "commit refs/heads/many\nmark :%d\ncommitter a <a@b.c> %d +0000\ndata 1\nx\n", at+1, 1_700_000_000+at)
	}
	importing := exec.Command("git", "-C", dir, "fast-import", "--quiet")
	importing.Stdin = strings.NewReader(stream.String())
	if out, err := importing.CombinedOutput(); err != nil {
		t.Fatalf("fast-import: %v: %s", err, out)
	}
	out, err := exec.Command("git", "-C", dir, "rev-list", "--reverse", "refs/heads/many").Output()
	if err != nil {
		t.Fatal(err)
	}
	ids := strings.Fields(string(out))
	return dir, ids[0], ids[len(ids)-1]
}

// The listing is larger than a pipe holds, so git stands still until it is ended.
func TestAListingOverTheLimitEndsAtOnce(t *testing.T) {
	dir, first, last := manyCommits(t, 8000)
	began := time.Now()
	if chain := chainTo(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, first, last, 5); chain != nil {
		t.Errorf("a chain of %d commits, with a limit of 5", len(chain))
	}
	if took := time.Since(began); took > 5*time.Second {
		t.Errorf("it took %s", took)
	}
}

func TestBranchesCheckedBeforeTheTimeRanOutCount(t *testing.T) {
	dir, first, last := manyCommits(t, 3)
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	// Git works for the first branch, and hangs from then on.
	bin := t.TempDir()
	script := `#!/bin/sh
case "$*" in *rev-list*)
  if [ -e '` + bin + `/once' ]; then exec sleep 60; fi
  : > '` + bin + `/once' ;;
esac
exec '` + real + `' "$@"
`
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	updates := make([]update, 3)
	for at := range updates {
		updates[at] = update{from: first, to: last, ref: fmt.Sprintf("refs/heads/%d", at)}
	}
	within := pushLimits
	within.time = 5 * time.Second
	verified, err := within.fastForwards(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, updates)
	if err != nil || len(verified) != 1 {
		t.Errorf("verified %q, %v, want the first branch alone", verified, err)
	}
}
