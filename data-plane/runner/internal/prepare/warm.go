package prepare

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

func FromMirror(ctx context.Context, mirrors, dir string, checkout protocol.WarmCheckout) error {
	source, tree, err := mirrored(mirrors, dir, checkout)
	if err != nil || exists(filepath.Join(tree, ".git")) {
		return err
	}
	return cloneFromMirror(ctx, dir, source, tree, checkout)
}

// LatestFromMirror leaves the checkout at the head of the mirror's default branch. An existing checkout loses its
// changes and untracked files, but keeps what git ignores, such as installed dependencies.
func LatestFromMirror(ctx context.Context, mirrors, dir string, checkout protocol.WarmCheckout) error {
	source, tree, err := mirrored(mirrors, dir, checkout)
	if err != nil {
		return err
	}
	if !exists(filepath.Join(tree, ".git")) {
		return cloneFromMirror(ctx, dir, source, tree, checkout)
	}

	env, done, err := trustingEnv()
	if err != nil {
		return err
	}
	defer done()

	head, err := shell.GitWith(ctx, tree, env, nil, "--git-dir", source, "symbolic-ref", "HEAD")
	branch, onBranch := strings.CutPrefix(strings.TrimSpace(head), "refs/heads/")
	if err != nil || !onBranch {
		return fmt.Errorf("the mirror of %s names no default branch: %v: %s", checkout.Path, err, shell.Tail(head))
	}
	if err := endInProgress(ctx, tree, env); err != nil {
		return fmt.Errorf("end what is in progress in %s: %w", checkout.Path, err)
	}
	for _, args := range [][]string{
		{"fetch", "--quiet", "--no-tags", source, "refs/heads/" + branch},
		{"checkout", "--quiet", "--force", "-B", branch, "FETCH_HEAD"},
		{"clean", "--quiet", "-ffd"},
	} {
		if output, err := shell.GitWith(ctx, tree, env, nil, args...); err != nil {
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

func endInProgress(ctx context.Context, tree string, env map[string]string) error {
	gitDir, err := shell.GitWith(ctx, tree, env, nil, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return fmt.Errorf("find the git directory: %w: %s", err, shell.Tail(gitDir))
	}
	for _, state := range inProgress {
		if err := os.RemoveAll(filepath.Join(strings.TrimSpace(gitDir), state)); err != nil {
			return err
		}
	}
	return nil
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

func cloneFromMirror(ctx context.Context, dir, source, tree string, checkout protocol.WarmCheckout) error {
	env, done, err := trustingEnv()
	if err != nil {
		return err
	}
	defer done()

	if output, err := shell.GitWith(ctx, dir, env, nil, "clone", "--quiet", source, tree); err != nil {
		return fmt.Errorf("git clone %s from the mirror: %w: %s", checkout.Path, err, shell.Tail(output))
	}

	if _, err := shell.GitWith(ctx, tree, env, nil, "rev-parse", "--verify", "--quiet", "HEAD"); err != nil {
		if err := os.RemoveAll(tree); err != nil {
			return fmt.Errorf("remove the empty clone of %s: %w", checkout.Path, err)
		}
		return fmt.Errorf("the mirror of %s names no default branch", checkout.Path)
	}

	return nil
}

func trustingEnv() (map[string]string, func(), error) {
	trusting, err := configTrustingOtherOwners()
	if err != nil {
		return nil, nil, err
	}
	return map[string]string{"GIT_CONFIG_GLOBAL": trusting}, func() { os.Remove(trusting) }, nil
}

func configTrustingOtherOwners() (string, error) {
	file, err := os.CreateTemp("", "spotlight-mirror-*.gitconfig")
	if err != nil {
		return "", err
	}
	defer file.Close()
	if _, err := file.WriteString("[include]\n\tpath = ~/.config/git/config\n\tpath = ~/.gitconfig\n[safe]\n\tdirectory = *\n"); err != nil {
		os.Remove(file.Name())
		return "", err
	}
	return file.Name(), nil
}
