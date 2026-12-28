package prepare

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

// Past has a replay's checkouts work against their remote as it was when the replayed run started: a local bare
// copy that the run fetches from and pushes to, while the real remote never sees the replay.
type Past struct {
	// At is when the replayed run started, by the control plane's clock. When zero, the commit a checkout starts from
	// tells.
	At time.Time
	// Bases holds, by checkout path, the commit the replayed run's base branch was at when it started. Where one is
	// known, the base branch is served at exactly that commit and the other branches are put back by git's commit
	// times, so a control plane whose clock runs ahead of git's does not serve commits the run never saw.
	Bases map[string]string
	// Root holds the copies, outside the workspace.
	Root string
	// Via is the remote of the git proxy. Only checkouts fetched through it get a copy.
	Via string
	// Serve has the proxy answer the checkout at path from the copy at bare.
	Serve func(path, bare string)
}

func (p *Past) covers(checkout protocol.Checkout) bool {
	return p != nil && p.Via != "" && strings.HasPrefix(checkout.Remote, p.Via+"/")
}

const kept = "refs/spotlight/kept/"

// copyPast clones the remote as it is now into a bare copy, puts its branches and tags back where they were at
// Past.At, and has the proxy serve that copy as the checkout's remote.
func (o Options) copyPast(ctx context.Context, tree repository, checkout protocol.Checkout, restored bool, out *output) error {
	bare := filepath.Join(o.Past.Root, checkout.Path+".git")
	if err := os.MkdirAll(filepath.Dir(bare), 0o755); err != nil {
		return fmt.Errorf("make room for the remote of %s: %w", checkout.Path, err)
	}

	var extra []string
	if mirror := filepath.Join(o.Mirrors, checkout.Path+".git"); o.Mirrors != "" && exists(mirror) {
		extra = []string{"--reference-if-able", mirror, "--dissociate"}
	}
	args := append(append(cloning("--quiet", "--bare"), extra...), checkout.Remote, bare)
	if output, err := retried(ctx, "git clone "+checkout.Path, out, func() (string, error) {
		return shell.Run(ctx, shell.Command{As: account.TheRunner(), Most: mostCloneSays, Env: map[string]string{"GIT_TERMINAL_PROMPT": "0"}, Name: "git", Args: args})
	}); err != nil {
		return fmt.Errorf("copy the remote of %s: %w: %s", checkout.Path, err, shell.Tail(output))
	}

	past := repository{ctx: ctx, as: account.TheRunner(), tree: bare, path: checkout.Path, out: out}
	if checkout.Ref != "" && !past.has(checkout.Ref+"^{commit}") && !(restored && tree.has(checkout.Ref+"^{commit}")) {
		if err := past.git("fetch", "--quiet", checkout.Remote, checkout.Ref); err != nil {
			return fmt.Errorf("the remote of %s does not have %s, the commit the replay starts from: %w", checkout.Path, checkout.Ref, err)
		}
	}
	if restored {
		if err := takeKept(past, tree); err != nil {
			return err
		}
	}

	base := o.Past.Bases[checkout.Path]
	if base != "" && !past.has(base+"^{commit}") {
		if err := past.git("fetch", "--quiet", checkout.Remote, base); err != nil {
			out.tell("The remote of %s no longer has %s, where its base branch was, so it is put back by time.", checkout.Path, base)
			base = ""
		}
	}

	at := o.Past.At
	if base != "" {
		at = time.Unix(max(committed(past, base), committed(past, checkout.Ref)), 0)
	} else if at.IsZero() {
		started, err := tree.output("log", "-1", "--format=%cI", checkout.Ref)
		if err != nil {
			started, err = past.output("log", "-1", "--format=%cI", checkout.Ref)
		}
		if err != nil {
			return fmt.Errorf("tell when the replayed run of %s started: %w", checkout.Path, err)
		}
		if at, err = time.Parse(time.RFC3339, started); err != nil {
			return fmt.Errorf("tell when the replayed run of %s started: %w", checkout.Path, err)
		}
	}

	pinned := ""
	if base != "" {
		pinned = checkout.Base
		if pinned == "" {
			pinned, _ = past.output("symbolic-ref", "--quiet", "--short", "HEAD")
		}
	}

	head, err := rewind(past, at, pinned, base)
	if err != nil {
		return err
	}
	// A commit named by its sha still comes from the copy, as maintenance check fetches a correction.
	if err := past.git("config", "uploadpack.allowAnySHA1InWant", "true"); err != nil {
		return err
	}

	o.Past.Serve(checkout.Path, bare)
	out.add("serving the remote of %s as it was at %s, %s", checkout.Path, at.UTC().Format(time.RFC3339), head)
	return nil
}

// mostKept is how large the commits of a restored checkout may be, as large as a workspace may be.
const mostKept = 8 << 30

// takeKept brings the remote's branches, as the restored checkout last fetched them, into the copy. The checkout's
// owner packs them, and the runner reads only the pack, so git never reads the checkout's settings as the runner.
func takeKept(past, tree repository) error {
	refs, err := tree.output("for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes/origin")
	if err != nil || refs == "" {
		return err
	}

	file, err := os.CreateTemp(filepath.Dir(past.tree), "kept-*.bundle")
	if err != nil {
		return fmt.Errorf("make room for the branches %s has: %w", tree.path, err)
	}
	defer os.Remove(file.Name())
	err = shell.OutputTo(tree.ctx, shell.Command{
		Dir: tree.tree, As: tree.as, Most: mostKept, Env: map[string]string{"GIT_TERMINAL_PROMPT": "0"},
		Name: "git", Args: []string{"-c", "safe.directory=*", "bundle", "create", "--quiet", "-", "--remotes=origin"},
	}, file)
	if closed := file.Close(); err == nil {
		err = closed
	}
	if err != nil {
		return fmt.Errorf("pack the branches %s has: %w", tree.path, err)
	}

	err = past.git("fetch", "--quiet", "--no-tags", file.Name(), "+refs/remotes/origin/*:"+kept+"*")
	if shallow, _ := tree.output("rev-parse", "--is-shallow-repository"); err != nil && shallow == "true" {
		past.out.add("putting the remote of %s back by time alone: the checkout does not have its whole history", tree.path)
		return nil
	}
	return err
}

// rewind puts each branch where it was at the time: the last commit its first-parent history had by then, or the
// branch as the restored checkout last fetched it, whichever came later. A branch holding nothing of its own then
// is left out, as is a tag made after. The pinned branch, when named, goes to exactly its commit.
func rewind(past repository, at time.Time, pinned, pinnedAt string) (string, error) {
	until := "--until=" + at.UTC().Format(time.RFC3339)
	asOf := func(ref string) string {
		commit, _ := past.output("rev-list", "-1", "--first-parent", until, ref)
		return commit
	}

	defaultBranch, _ := past.output("symbolic-ref", "--quiet", "--short", "HEAD")
	defaultAt := ""
	if defaultBranch != "" {
		defaultAt = asOf("refs/heads/" + defaultBranch)
	}
	if pinned != "" && pinned == defaultBranch {
		defaultAt = pinnedAt
	}

	listed, err := past.output("for-each-ref", "--format=%(refname)", "refs/heads", kept)
	if err != nil {
		return "", err
	}
	branches := map[string]bool{}
	for _, ref := range strings.Fields(listed) {
		if name, ok := strings.CutPrefix(ref, kept); ok && name != "HEAD" {
			branches[name] = true
		} else if name, ok := strings.CutPrefix(ref, "refs/heads/"); ok {
			branches[name] = true
		}
	}
	if pinned != "" {
		branches[pinned] = true
	}

	for name := range branches {
		then := ""
		if past.has("refs/heads/" + name) {
			then = asOf("refs/heads/" + name)
		}
		if then != "" && name != defaultBranch && defaultAt != "" && past.contains(then, defaultAt) {
			then = ""
		}
		if fetched, _ := past.output("rev-parse", "--verify", "--quiet", kept+name+"^{commit}"); fetched != "" {
			then = later(past, fetched, then)
		}
		if name == pinned {
			then = pinnedAt
		}

		if then == "" {
			err = past.git("update-ref", "-d", "refs/heads/"+name)
		} else {
			err = past.git("update-ref", "refs/heads/"+name, then)
		}
		if err != nil {
			return "", err
		}
	}

	fetched, err := past.output("for-each-ref", "--format=%(refname)", kept)
	if err != nil {
		return "", err
	}
	for _, ref := range strings.Fields(fetched) {
		if err := past.git("update-ref", "-d", ref); err != nil {
			return "", err
		}
	}

	tags, err := past.output("for-each-ref", "--format=%(refname) %(taggerdate:unix) %(committerdate:unix)", "refs/tags")
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(tags, "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		// A lightweight tag has no date of its own, so its commit's stands in.
		made := int64(-1)
		if len(fields) > 1 {
			made, _ = strconv.ParseInt(fields[1], 10, 64)
		}
		if made < 0 || made > at.Unix() {
			if err := past.git("update-ref", "-d", fields[0]); err != nil {
				return "", err
			}
		}
	}

	if defaultBranch == "" || !past.has("refs/heads/"+defaultBranch) {
		return "with no default branch", nil
	}
	short, _ := past.output("rev-parse", "--short", "refs/heads/"+defaultBranch)
	return fmt.Sprintf("%s at %s", defaultBranch, short), nil
}

func later(past repository, fetched, then string) string {
	switch {
	case then == "" || then == fetched || past.contains(then, fetched):
		return fetched
	case past.contains(fetched, then):
		return then
	}
	if committed(past, fetched) >= committed(past, then) {
		return fetched
	}
	return then
}

func committed(past repository, commit string) int64 {
	at, _ := past.output("log", "-1", "--format=%ct", commit)
	seconds, _ := strconv.ParseInt(at, 10, 64)
	return seconds
}
