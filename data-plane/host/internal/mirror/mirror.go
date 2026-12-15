package mirror

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

var plainName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

type Mirrors struct {
	root string

	mu    sync.Mutex
	locks map[string]chan struct{}
}

func At(root string) *Mirrors {
	return &Mirrors{root: root, locks: map[string]chan struct{}{}}
}

type Fetch struct {
	Workspace  string
	Repository string
	Remote     string
	Headers    []string
}

func (m *Mirrors) Dir(workspace, repository string) (string, bool) {
	if !plainName.MatchString(workspace) || !plainName.MatchString(repository) {
		return "", false
	}

	dir := filepath.Join(m.root, workspace, repository+".git")
	if _, err := os.Stat(filepath.Join(dir, "objects")); err != nil {
		return dir, false
	}

	return dir, true
}

func (m *Mirrors) Refresh(ctx context.Context, fetch Fetch) (string, error) {
	if !plainName.MatchString(fetch.Workspace) || !plainName.MatchString(fetch.Repository) {
		return "", fmt.Errorf("mirror %s/%s: not a name a mirror can be stored under", fetch.Workspace, fetch.Repository)
	}

	key := fetch.Workspace + "/" + fetch.Repository
	lock := m.lock(key)
	select {
	case lock <- struct{}{}:
	case <-ctx.Done():
		return "", fmt.Errorf("mirror %s: wait for another refresh: %w", key, ctx.Err())
	}
	defer func() { <-lock }()

	dir := filepath.Join(m.root, fetch.Workspace, fetch.Repository+".git")
	if _, err := os.Stat(filepath.Join(dir, "objects")); err == nil {
		return dir, m.fetch(ctx, dir, fetch)
	}

	if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
		return "", fmt.Errorf("mirror %s: %w", key, err)
	}

	// Clone into a temporary directory first. Then move the clone into place, so no sandbox mounts half a mirror.
	staging, err := os.MkdirTemp(filepath.Dir(dir), "."+fetch.Repository+"-")
	if err != nil {
		return "", fmt.Errorf("mirror %s: %w", key, err)
	}
	defer os.RemoveAll(staging)

	if out, err := git(ctx, nil, "init", "--bare", "--quiet", staging); err != nil {
		return "", fmt.Errorf("mirror %s: git init: %w: %s", key, err, out)
	}
	if err := m.fetch(ctx, staging, fetch); err != nil {
		return "", err
	}
	if err := os.Chmod(staging, 0o755); err != nil {
		return "", fmt.Errorf("mirror %s: %w", key, err)
	}
	if err := os.Rename(staging, dir); err != nil {
		return "", fmt.Errorf("mirror %s: %w", key, err)
	}

	return dir, nil
}

func (m *Mirrors) fetch(ctx context.Context, dir string, fetch Fetch) error {
	// Put the credential in the environment, not in argv. Any process can read argv.
	env := []string{"GIT_CONFIG_COUNT=" + strconv.Itoa(len(fetch.Headers))}
	for at, header := range fetch.Headers {
		env = append(env, fmt.Sprintf("GIT_CONFIG_KEY_%d=http.extraHeader", at), fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", at, header))
	}

	// Drop a graph an older host's gc wrote, even when the fetch then fails. The fetch's own gc runs to its end here and
	// writes none, and dropCommitGraph runs again after it (R11-P3-63).
	if err := dropCommitGraph(dir); err != nil {
		return fmt.Errorf("mirror %s/%s: %w", fetch.Workspace, fetch.Repository, err)
	}
	out, err := git(ctx, env, "-c", "gc.writeCommitGraph=false", "-c", "fetch.writeCommitGraph=false", "-c", "gc.autoDetach=false",
		"--git-dir", dir, "fetch", "--quiet", "--prune", "--no-tags", fetch.Remote, "+refs/heads/*:refs/heads/*")
	if err != nil {
		return fmt.Errorf("mirror %s/%s: git fetch: %w: %s", fetch.Workspace, fetch.Repository, err, out)
	}
	if err := dropCommitGraph(dir); err != nil {
		return fmt.Errorf("mirror %s/%s: %w", fetch.Workspace, fetch.Repository, err)
	}

	head, err := defaultBranch(ctx, env, dir, fetch.Remote)
	if err != nil {
		if _, unborn := git(ctx, nil, "--git-dir", dir, "rev-parse", "--verify", "--quiet", "HEAD"); unborn != nil {
			return fmt.Errorf("mirror %s/%s: find the default branch: %w", fetch.Workspace, fetch.Repository, err)
		}
		return nil
	}
	if head != "" {
		if out, err := git(ctx, nil, "--git-dir", dir, "symbolic-ref", "HEAD", head); err != nil {
			return fmt.Errorf("mirror %s/%s: point HEAD at %s: %w: %s", fetch.Workspace, fetch.Repository, head, err, out)
		}
	}

	return nil
}

// dropCommitGraph removes the mirror's commit-graph. A checkout cloned with --reference to a mirror whose commit-graph
// holds the branch it checks out, then --dissociate, fails with "unable to parse commit" (R11-P3-63).
func dropCommitGraph(dir string) error {
	for _, graph := range []string{"commit-graph", "commit-graphs"} {
		if err := os.RemoveAll(filepath.Join(dir, "objects", "info", graph)); err != nil {
			return fmt.Errorf("remove the commit-graph: %w", err)
		}
	}
	return nil
}

func defaultBranch(ctx context.Context, env []string, dir, remote string) (string, error) {
	out, err := git(ctx, env, "--git-dir", dir, "ls-remote", "--symref", remote, "HEAD")
	if err != nil {
		return "", fmt.Errorf("git ls-remote: %w: %s", err, out)
	}

	for line := range strings.Lines(out) {
		target, found := strings.CutPrefix(line, "ref: ")
		if !found {
			continue
		}
		head, name, found := strings.Cut(strings.TrimSpace(target), "\t")
		if found && name == "HEAD" && strings.HasPrefix(head, "refs/heads/") {
			return head, nil
		}
	}

	return "", nil
}

// Prune must run only when no host serves from the mirrors. A git process that still runs will lose its locks.
func (m *Mirrors) Prune() error {
	workspaces, err := os.ReadDir(m.root)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}

	var problems []error
	for _, workspace := range workspaces {
		dir := filepath.Join(m.root, workspace.Name())
		entries, err := os.ReadDir(dir)
		if err != nil {
			problems = append(problems, err)
			continue
		}

		for _, each := range entries {
			path := filepath.Join(dir, each.Name())
			if strings.HasPrefix(each.Name(), ".") {
				problems = append(problems, os.RemoveAll(path))
				continue
			}

			problems = append(problems, filepath.WalkDir(path, func(file string, entry os.DirEntry, err error) error {
				if err == nil && !entry.IsDir() && strings.HasSuffix(file, ".lock") {
					return os.Remove(file)
				}
				return err
			}))
		}
	}

	return errors.Join(problems...)
}

func (m *Mirrors) lock(key string) chan struct{} {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.locks[key] == nil {
		m.locks[key] = make(chan struct{}, 1)
	}

	return m.locks[key]
}

func git(ctx context.Context, env []string, args ...string) (string, error) {
	command := exec.CommandContext(ctx, "git", args...)
	command.Cancel = func() error { return command.Process.Signal(syscall.SIGTERM) }
	command.WaitDelay = 10 * time.Second
	command.Env = append(os.Environ(), append([]string{"GIT_TERMINAL_PROMPT=0"}, env...)...)

	out, err := command.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}
