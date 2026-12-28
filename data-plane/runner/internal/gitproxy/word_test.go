package gitproxy

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// saying puts a git first in the path that runs a script. The real one is $GIT.
func saying(t *testing.T, script string) {
	t.Helper()
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	open(t, bin)
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte("#!/bin/sh\nGIT='"+real+"'\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func open(t *testing.T, dir string) {
	t.Helper()
	for at := dir; at != filepath.Clean(os.TempDir()) && at != "/"; at = filepath.Dir(at) {
		_ = os.Chmod(at, 0o755)
	}
}

// Git runs as the agent, so its answers are the agent's word. No lie makes a push that drops commits look like one that
// keeps them, and none holds the runner.
func TestNoAnswerOfGitVouchesForAPush(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	// Two commits side by side: neither has the other in its history.
	apart := gitRun(t, dir, "commit-tree", ids[0]+"^{tree}", "-m", "apart")
	claims := `case "$*" in *rev-list*) echo "` + apart + ` ` + ids[1] + `"; exit;; esac` + "\n"
	made := "tree " + gitRun(t, dir, "rev-parse", ids[0]+"^{tree}") + "\nparent " + ids[1] + "\n\n"

	for name, c := range map[string]struct {
		script  string
		damaged bool
	}{
		"the truth":                    {script: `exec "$GIT" "$@"`},
		"a parent it does not have":    {script: claims + `exec "$GIT" "$@"`},
		"a commit made up for it":      {script: claims + `printf '%s\n' "` + apart + ` commit ` + strconv.Itoa(len(made)) + `"; printf '` + strings.ReplaceAll(made, "\n", `\n`) + `\n'`, damaged: true},
		"the parent in its place":      {script: claims + `echo ` + ids[1] + ` | "$GIT" "$@"`, damaged: true},
		"a header without an end":      {script: claims + `exec tr '\0' x < /dev/zero`},
		"a size it cannot have":        {script: claims + `echo "` + apart + ` commit 99999999999999"`},
		"a size below nothing":         {script: claims + `echo "` + apart + ` commit -1"`},
		"commits without an end":       {script: `while :; do echo "$$ $$"; done`},
		"parents without an end":       {script: `long=$(head -c 900000 /dev/zero | tr '\0' ' '); while :; do echo "x $long x"; done`},
		"whole parents without an end": {script: `line=$(yes "` + apart + `" | head -c 900000 | tr '\n' ' '); while :; do echo "$line"; done`},
		"a line without an end":        {script: `exec tr '\0' x < /dev/zero`},
		"a circle":                     {script: `echo "` + apart + ` ` + apart + `"`},
		"nothing":                      {script: `exit 0`},
	} {
		t.Run(name, func(t *testing.T) {
			saying(t, c.script)
			within := pushLimits
			within.commits = 1000
			began := time.Now()
			verified, err := within.fastForwards(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)},
				[]update{{from: ids[1], to: apart, ref: "refs/heads/main"}})
			if len(verified) != 0 {
				t.Errorf("vouched for %q", verified)
			}
			if wrong := (*falseObjectError)(nil); errors.As(err, &wrong) != c.damaged {
				t.Errorf("got %v, damaged %v", err, c.damaged)
			}
			if took := time.Since(began); took > 20*time.Second {
				t.Errorf("held the runner for %s", took)
			}
		})
	}
}

// The list is longer than the runner holds, and the way is named only at its end.
func TestAListOfCommitsHasALargestSize(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	saying(t, `line=$(yes "`+ids[0]+`" | head -c 900000 | tr '\n' ' '); line=${line% *}
for at in $(seq "${LINES_FIRST}"); do echo "$line"; done; echo "`+ids[1]+` `+ids[0]+`"`)
	for lines, found := range map[string]bool{"2": true, "33": true, "40": false} {
		t.Setenv("LINES_FIRST", lines)
		if chain := chainTo(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], ids[1], 1000); (chain != nil) != found {
			t.Errorf("after %s long lines the chain is %q", lines, chain)
		}
	}
}

func TestAGitThatNeverAnswersEndsWithTheTime(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	// What git starts holds its output, also once git is gone.
	for name, hangs := range map[string]string{
		"the list of commits": `sleep 60 & sleep 60`,
		"the commits":         `case "$*" in *cat-file*) sleep 60 & sleep 60;; esac; exec "$GIT" "$@"`,
	} {
		t.Run(name, func(t *testing.T) {
			saying(t, hangs)
			within := pushLimits
			within.time = 3 * time.Second
			began := time.Now()
			verified, err := within.fastForwards(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, []update{{from: ids[0], to: ids[1], ref: "a"}})
			if len(verified) != 0 || err != nil {
				t.Errorf("verified %q, %v", verified, err)
			}
			if took := time.Since(began); took > 20*time.Second {
				t.Errorf("held the runner for %s", took)
			}
		})
	}
}

func TestAListWithAnIdOfAnotherLengthIsNone(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	for extra, found := range map[string]bool{ids[0]: true, ids[0][:12]: false, ids[0] + ids[0]: false} {
		saying(t, `echo "`+ids[1]+` `+ids[0]+`"; echo "`+extra+`"`)
		if chain := chainTo(t.Context(), checkout{dir: dir, as: account.OwnerOf(nil)}, ids[0], ids[1], 1000); (chain != nil) != found {
			t.Errorf("with %s the chain is %q", extra, chain)
		}
	}
}

func TestNobodysCheckoutIsNotRead(t *testing.T) {
	dir := aRepo(t)
	ids := inARow(t, dir, "0", "1")
	if verified, _ := pushLimits.fastForwards(t.Context(), checkout{dir: dir}, []update{{from: ids[0], to: ids[1], ref: "a"}}); len(verified) != 0 {
		t.Errorf("vouched for %q", verified)
	}
}

// Runs as root with an agent user, as in the runner image.
func TestAPushIsCheckedWithTheAgentsRights(t *testing.T) {
	name := os.Getenv("SPOTLIGHT_AGENT_USER")
	if os.Getuid() != 0 || name == "" {
		t.Skip("needs root and an agent user")
	}
	agent, err := account.LookupUser(name)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("SPOTLIGHT_RUN_TOKEN", "made-up")
	t.Setenv("HTTPS_PROXY", "http://run:made-up@127.0.0.1:1")

	mine, private := aRepo(t), aRepo(t)
	push := func(dir string) []update {
		ids := inARow(t, dir, "0", "1")
		return []update{{from: ids[0], to: ids[1], ref: "main"}}
	}
	ofMine, ofPrivate := push(mine), push(private)
	open(t, mine)
	if err := os.Chmod(private, 0o700); err != nil {
		t.Fatal(err)
	}
	space := t.TempDir()
	open(t, space)
	said, linked := filepath.Join(space, "said"), filepath.Join(space, "linked")
	if err := errors.Join(os.Mkdir(linked, 0o755), os.Symlink(filepath.Join(private, ".git"), filepath.Join(linked, ".git"))); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("chown", "-R", name, mine, space).CombinedOutput(); err != nil {
		t.Fatalf("chown: %v: %s", err, out)
	}
	saying(t, `{ id -u; id -G; env | grep -e '^SPOTLIGHT_' -e made-up; } >> '`+said+`'; exec "$GIT" "$@"`)

	if verified, err := pushLimits.fastForwards(t.Context(), checkout{dir: mine, as: account.OwnerOf(agent)}, ofMine); err != nil || len(verified) != 1 {
		t.Errorf("a push from the agent's checkout: %q, %v", verified, err)
	}
	if verified, _ := pushLimits.fastForwards(t.Context(), checkout{dir: linked, as: account.OwnerOf(agent)}, ofPrivate); len(verified) != 0 {
		t.Error("read a repository of root for the agent")
	}
	ran, err := os.ReadFile(said)
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Fields(string(ran)) {
		if line != strconv.Itoa(int(agent.UID)) && line != strconv.Itoa(int(agent.GID)) {
			t.Fatalf("git ran with more than the agent has: %q", ran)
		}
	}
}
