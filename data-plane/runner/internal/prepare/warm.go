package prepare

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

func FromMirror(ctx context.Context, as account.Owner, mirrors, dir string, checkout protocol.WarmCheckout) error {
	source, tree, err := mirrored(mirrors, dir, checkout)
	if err != nil || exists(filepath.Join(tree, ".git")) {
		return err
	}
	return cloneFromMirror(ctx, as, dir, source, tree, checkout)
}

// LatestFromMirror leaves the checkout at the head of the mirror's default branch. An existing checkout loses its
// changes and untracked files, but keeps what git ignores, such as installed dependencies.
func LatestFromMirror(ctx context.Context, as account.Owner, mirrors, dir string, checkout protocol.WarmCheckout) error {
	source, tree, err := mirrored(mirrors, dir, checkout)
	if err != nil {
		return err
	}
	if !exists(filepath.Join(tree, ".git")) {
		return cloneFromMirror(ctx, as, dir, source, tree, checkout)
	}

	head, err := shell.Git(ctx, tree, as, "--git-dir", source, "symbolic-ref", "HEAD")
	branch, onBranch := strings.CutPrefix(strings.TrimSpace(head), "refs/heads/")
	if err != nil || !onBranch {
		return fmt.Errorf("the mirror of %s names no default branch: %v: %s", checkout.Path, err, shell.Tail(head))
	}
	if err := endInProgress(ctx, as, tree); err != nil {
		return fmt.Errorf("end what is in progress in %s: %w", checkout.Path, err)
	}
	for _, args := range [][]string{
		{"fetch", "--quiet", "--no-tags", fromAnyOwner, source, "refs/heads/" + branch},
		{"checkout", "--quiet", "--force", "-B", branch, "FETCH_HEAD"},
		{"clean", "--quiet", "-ffd"},
	} {
		output, err := shell.OpeningFolders(ctx, tree, as, func() (string, error) { return shell.Git(ctx, tree, as, args...) })
		if err != nil {
			return fmt.Errorf("git %s in %s: %w: %s", args[0], checkout.Path, err, shell.Tail(output))
		}
	}
	return nil
}

var inProgress = []string{
	"rebase-merge", "rebase-apply", "MERGE_HEAD", "MERGE_MSG", "MERGE_MODE", "MERGE_RR", "AUTO_MERGE",
	"CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer",
	"BISECT_LOG", "BISECT_START", "BISECT_TERMS", "BISECT_NAMES", "BISECT_EXPECTED_REV", "BISECT_ANCESTORS_OK", "BISECT_HEAD",
}

func endInProgress(ctx context.Context, as account.Owner, tree string) error {
	gitDir, err := shell.Git(ctx, tree, as, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return fmt.Errorf("find the git directory: %w: %s", err, shell.Tail(gitDir))
	}
	left := make([]string, len(inProgress))
	for i, state := range inProgress {
		left[i] = filepath.Join(gitDir, state)
	}
	return shell.RemoveAll(ctx, as, left...)
}

func mirrored(mirrors, dir string, checkout protocol.WarmCheckout) (string, string, error) {
	if !filepath.IsLocal(checkout.Path) || strings.ContainsAny(checkout.Path, `/\`) {
		return "", "", fmt.Errorf("%q is not a name a checkout can have", checkout.Path)
	}

	source := filepath.Join(mirrors, checkout.Path+".git")
	if mirrors == "" || !exists(source) {
		return "", "", fmt.Errorf("this host has no mirror of %s", checkout.Path)
	}
	return source, filepath.Join(dir, checkout.Path), nil
}

// cloneFromMirror copies the files of the mirror and links to none: what is in dir becomes its owner's, and other
// sandboxes read the mirror too.
func cloneFromMirror(ctx context.Context, as account.Owner, dir, source, tree string, checkout protocol.WarmCheckout) error {
	if output, err := shell.Git(ctx, dir, as, "clone", "--quiet", "--no-hardlinks", fromAnyOwner, source, tree); err != nil {
		return fmt.Errorf("git clone %s from the mirror: %w: %s", checkout.Path, err, shell.Tail(output))
	}

	if _, err := shell.Git(ctx, tree, as, "rev-parse", "--verify", "--quiet", "HEAD"); err != nil {
		if err := shell.RemoveAll(ctx, as, tree); err != nil {
			return fmt.Errorf("remove the empty clone of %s: %w", checkout.Path, err)
		}
		return fmt.Errorf("the mirror of %s names no default branch", checkout.Path)
	}

	return nil
}
