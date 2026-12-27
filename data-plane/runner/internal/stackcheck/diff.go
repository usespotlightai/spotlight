package stackcheck

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/runner/internal/shell"
)

const (
	wholeContext = "--unified=100000"
	someContext  = "--unified=3"
	maxDiff      = 5 * 1024 * 1024
)

// Diff diffs the checkout's working tree, uncommitted changes included, against the point where the run started, with whole files as context.
func (o Options) Diff(ctx context.Context, checkout string) (string, error) {
	return o.worktreeDiff(ctx, checkout, BaseRef, wholeContext)
}

// Changes is the run's own change with git's usual three lines of context: like Diff, but from where the run last
// branched off its base branch when it rebased onto it or merged it in.
func (o Options) Changes(ctx context.Context, checkout string) (string, error) {
	return o.worktreeDiff(ctx, checkout, o.changesBase(ctx, checkout), someContext)
}

func (o Options) worktreeDiff(ctx context.Context, checkout, from, unified string) (string, error) {
	if _, err := o.git(ctx, checkout, "", "rev-parse", "--verify", "--quiet", BaseRef); err != nil {
		return "", fmt.Errorf("the checkout has no record of where the run began")
	}

	staged, done, err := o.stagedWorktree(ctx, checkout)
	if err != nil {
		return "", err
	}
	defer done()

	tree, err := o.gitWith(ctx, checkout, staged, "write-tree", "--missing-ok")
	if err != nil {
		return "", fmt.Errorf("record the checkout's tree: %w: %s", err, tree)
	}

	return o.between(ctx, checkout, from, strings.TrimSpace(tree), unified)
}

// plainDiff keeps a diff in the one form Spotlight reads, whatever the git settings of the checkout or its user say.
var plainDiff = []string{
	"-c", "core.quotePath=true", "-c", "diff.suppressBlankEmpty=false",
	"diff", "-M", "-O/dev/null", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative",
	"--src-prefix=a/", "--dst-prefix=b/", "--submodule=short", "--ignore-submodules=none",
}

// diff is git's own output, not trimmed: a diff can end in a blank line or in spaces that belong to a file.
func (o Options) diff(ctx context.Context, dir string, args ...string) (string, error) {
	return shell.Output(ctx, o.command(dir, "", map[string]string{"GIT_TERMINAL_PROMPT": "0"}, "git",
		slices.Concat([]string{"-c", "safe.directory=*", "-C", dir}, plainDiff, args)...))
}

// stagedWorktree stages the checkout's working tree, untracked files included, in an index of its own, so a diff or a
// tree of it leaves the run's index as it was. Call done once finished with it.
func (o Options) stagedWorktree(ctx context.Context, checkout string) (map[string]string, func(), error) {
	gitDir, err := o.git(ctx, checkout, "", "rev-parse", "--absolute-git-dir")
	if err != nil {
		return nil, nil, fmt.Errorf("find the git directory: %w", err)
	}

	index := filepath.Join(gitDir, "spotlight-stack-index")
	done := func() { _ = os.Remove(index) }

	realIndex := filepath.Join(gitDir, "index")
	if real, err := os.ReadFile(realIndex); err == nil {
		written, err := os.Stat(realIndex)
		if err != nil {
			return nil, nil, err
		}
		if err := os.WriteFile(index, real, 0o600); err != nil {
			done()
			return nil, nil, err
		}
		// Keep the index's mtime: git trusts entries older than it, so a fresh one hides same-size edits.
		if err := os.Chtimes(index, written.ModTime(), written.ModTime()); err != nil {
			done()
			return nil, nil, err
		}
		if err := o.own(index); err != nil {
			done()
			return nil, nil, err
		}
	}

	staged := map[string]string{"GIT_INDEX_FILE": index, "GIT_TERMINAL_PROMPT": "0"}

	if output, err := o.gitWith(ctx, checkout, staged, "add", "--all"); err != nil {
		done()
		return nil, nil, fmt.Errorf("gather what changed: %w: %s", err, output)
	}

	return staged, done, nil
}

// MarkStart keeps the tree the run found the checkout in, uncommitted work an earlier run left included, so
// ChangedSinceStart reads the run's own change. A later attempt of the run keeps the mark its first attempt made.
// Earlier runs' marks go: each keeps its tree's untracked files, which would grow the working copy run by run.
func (o Options) MarkStart(ctx context.Context, checkout, runID string) error {
	start := StartRef(runID)
	defer o.dropStartsBut(ctx, checkout, start)

	if _, err := o.git(ctx, checkout, "", "rev-parse", "--verify", "--quiet", start); err == nil {
		return nil
	}

	staged, done, err := o.stagedWorktree(ctx, checkout)
	if err != nil {
		return err
	}
	defer done()

	tree, err := o.gitWith(ctx, checkout, staged, "write-tree")
	if err != nil {
		return fmt.Errorf("record the tree the run began on: %w: %s", err, tree)
	}
	if output, err := o.git(ctx, checkout, "", "update-ref", start, strings.TrimSpace(tree)); err != nil {
		return fmt.Errorf("mark the tree the run began on: %w: %s", err, output)
	}

	return nil
}

func (o Options) dropStartsBut(ctx context.Context, checkout, kept string) {
	refs, err := o.git(ctx, checkout, "", "for-each-ref", "--format=%(refname)", startRefs)
	if err != nil {
		return
	}

	var deletes strings.Builder
	for ref := range strings.SplitSeq(strings.TrimSpace(refs), "\n") {
		if ref != "" && ref != kept {
			deletes.WriteString("delete " + ref + "\n")
		}
	}
	if deletes.Len() == 0 {
		return
	}

	if output, err := o.git(ctx, checkout, deletes.String(), "update-ref", "--stdin"); err != nil && o.Log != nil {
		o.Log.Warn("could not drop earlier runs' start marks", "checkout", checkout, "error", err, "output", shell.Tail(output))
	}
}

// ChangedSinceStart says whether the run left the checkout other than it found it: its working tree, uncommitted
// changes included, against the tree MarkStart kept when the run began, uncommitted work it found there included. A run that only rebased onto its base branch or
// merged it in changed nothing of its own: the change from where it last branched off is the branch's change it began on.
func (o Options) ChangedSinceStart(ctx context.Context, checkout, runID string) (bool, error) {
	start := StartRef(runID)
	if _, err := o.git(ctx, checkout, "", "rev-parse", "--verify", "--quiet", start); err != nil {
		return false, fmt.Errorf("the checkout has no record of the commit the run began on")
	}

	since, err := o.worktreeDiff(ctx, checkout, start, someContext)
	if err != nil || since == "" {
		return false, err
	}

	from := o.changesBase(ctx, checkout)
	if from == BaseRef {
		return true, nil
	}

	own, err := o.worktreeDiff(ctx, checkout, from, someContext)
	if err != nil {
		return false, err
	}
	began, err := o.between(ctx, checkout, BaseRef, start, someContext)
	if err != nil {
		return false, err
	}

	return changedLinesOf(own) != changedLinesOf(began), nil
}

// changedLinesOf keeps a diff's files and the lines it adds and removes, so the same change read from another base,
// where its hunks start on other lines, reads the same.
func changedLinesOf(diff string) string {
	var kept []string

	for line := range strings.SplitSeq(diff, "\n") {
		if strings.HasPrefix(line, "diff --git ") || strings.HasPrefix(line, "+") || strings.HasPrefix(line, "-") {
			kept = append(kept, line)
		}
	}

	return strings.Join(kept, "\n")
}

// Committed diffs what the checkout's HEAD contains against the point where the run started. It ignores the working tree.
func (o Options) Committed(ctx context.Context, checkout string) (string, error) {
	return o.committedDiff(ctx, checkout, BaseRef, wholeContext)
}

// CommittedChanges is Committed from where Changes diffs, with git's usual three lines of context.
func (o Options) CommittedChanges(ctx context.Context, checkout string) (string, error) {
	return o.committedDiff(ctx, checkout, o.changesBase(ctx, checkout), someContext)
}

func (o Options) committedDiff(ctx context.Context, checkout, from, unified string) (string, error) {
	if _, err := o.git(ctx, checkout, "", "rev-parse", "--verify", "--quiet", BaseRef); err != nil {
		return "", fmt.Errorf("the checkout has no record of where the run began")
	}

	return o.between(ctx, checkout, from, "HEAD", unified)
}

// changesBase is where the run began, or, once the run rebased onto its base branch or merged it in, where HEAD
// last branched off it: the base branch's newer commits are not the run's change.
func (o Options) changesBase(ctx context.Context, checkout string) string {
	if _, err := o.git(ctx, checkout, "", "rev-parse", "--verify", "--quiet", BaseBranchRef); err != nil {
		return BaseRef
	}

	fork, err := o.git(ctx, checkout, "", "merge-base", "HEAD", BaseBranchRef)
	fork = strings.TrimSpace(fork)
	if err != nil || fork == "" {
		o.Log.Warn("could not find where the run last branched off its base branch; diffing from where it began",
			"checkout", checkout, "error", err, "output", shell.Tail(fork))
		return BaseRef
	}
	// A base branch that already holds HEAD took the run's work in: the change still starts where the run began.
	if o.isAncestor(ctx, checkout, "HEAD", BaseBranchRef) {
		return BaseRef
	}
	if o.isAncestor(ctx, checkout, BaseRef, fork) || !o.isAncestor(ctx, checkout, BaseRef, "HEAD") {
		return fork
	}

	return BaseRef
}

func (o Options) isAncestor(ctx context.Context, checkout, ancestor, of string) bool {
	_, err := o.git(ctx, checkout, "", "merge-base", "--is-ancestor", ancestor, of)

	return err == nil
}

func (o Options) between(ctx context.Context, dir, from, to, unified string) (string, error) {
	var diff string
	var err error
	if unified == wholeContext {
		diff, err = o.wholeDiff(ctx, dir, from, to)
	} else {
		diff, err = o.diff(ctx, dir, unified, from, to)
	}
	if err != nil {
		return "", fmt.Errorf("git diff: %w", err)
	}

	return diff, nil
}

func (o Options) gitWith(ctx context.Context, dir string, env map[string]string, args ...string) (string, error) {
	return o.run(ctx, dir, "", env, "git", append([]string{"-c", "safe.directory=*", "-C", dir}, args...)...)
}
