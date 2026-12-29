package prepare

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"syscall"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

var dependencyFiles = []string{
	".node-version", ".nvmrc", ".python-version", ".ruby-version", ".tool-versions",
	"bun.lock", "bun.lockb", "Cargo.lock", "Cargo.toml", "composer.json", "composer.lock",
	"Gemfile", "Gemfile.lock", "go.mod", "go.sum", "go.work", "go.work.sum", "mix.exs", "mix.lock",
	"npm-shrinkwrap.json", "package-lock.json", "package.json", "Pipfile", "Pipfile.lock",
	"pnpm-lock.yaml", "pnpm-workspace.yaml", "poetry.lock", "pyproject.toml", "uv.lock", "yarn.lock",
}

func dependencyFile(name string) bool {
	base := path.Base(name)
	if slices.Contains(dependencyFiles, base) {
		return true
	}
	return strings.HasPrefix(base, "requirements") && strings.HasSuffix(base, ".txt")
}

func SetupInputs(ctx context.Context, as account.Owner, tree, command string) (string, error) {
	listed, err := shell.Git(ctx, tree, as, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
	if err != nil {
		return "", fmt.Errorf("list the files of %s: %w: %s", tree, err, shell.Tail(listed))
	}

	names := slices.DeleteFunc(strings.Split(listed, "\x00"), func(name string) bool { return !dependencyFile(name) })
	slices.Sort(names)
	names = slices.Compact(names)

	files, err := os.OpenRoot(tree)
	if err != nil {
		return "", fmt.Errorf("open %s: %w", tree, err)
	}
	defer files.Close()

	hash := sha256.New()
	fmt.Fprintf(hash, "command %d\n%s\n", len(command), command)
	for _, name := range names {
		content, err := readInside(files, tree, name)
		if link, linked := files.Readlink(filepath.FromSlash(name)); os.IsNotExist(err) && linked == nil {
			// It leads nowhere yet, so where it leads is all there is to depend on.
			content, err = []byte(link), nil
		}
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return "", fmt.Errorf("read %s: %w", name, err)
		}
		fmt.Fprintf(hash, "file %d %s %d\n", len(name), name, len(content))
		hash.Write(content)
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

const largestInput = 256 << 20

// readInside reads a plain file of the checkout at tree, which files has open. It waits for no pipe, and it fails for
// a file that a link leads to outside the checkout. A link to a whole path is followed when that path is inside.
func readInside(files *os.Root, tree, name string) ([]byte, error) {
	content, err := readPlain(files, filepath.FromSlash(name))
	if err == nil {
		return content, nil
	}
	whole, linked := filepath.EvalSymlinks(filepath.Join(tree, filepath.FromSlash(name)))
	if linked != nil {
		return nil, linked
	}
	root, linked := filepath.EvalSymlinks(tree)
	if linked != nil {
		return nil, linked
	}
	within, outside := filepath.Rel(root, whole)
	if outside != nil || !filepath.IsLocal(within) {
		return nil, err
	}
	return readPlain(files, within)
}

func readPlain(files *os.Root, name string) ([]byte, error) {
	file, err := files.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > largestInput {
		return nil, fmt.Errorf("%s is no file a setup can depend on", name)
	}
	return io.ReadAll(io.LimitReader(file, largestInput))
}

func readIn(dir, name string) ([]byte, error) {
	files, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer files.Close()
	return readInside(files, dir, name)
}
