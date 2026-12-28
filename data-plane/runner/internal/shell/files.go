package shell

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"usespotlight.ai/data-plane/runner/internal/account"
)

// fileTimeout ends a read or a write that waits, as on a named pipe nobody else opened.
const fileTimeout = 10 * time.Second

// removeTimeout is for a folder as large as a checkout.
const removeTimeout = 5 * time.Minute

// ReadFile reads a file as a user, so a link the agent made opens nothing the agent could not open itself.
func ReadFile(ctx context.Context, path string, largest int, as account.Owner) ([]byte, error) {
	content, err := onFile(ctx, "open", path, "", as, `head -c "$2" "$1"`, path, strconv.Itoa(largest+1))
	if err != nil {
		return nil, err
	}
	if len(content) > largest {
		return nil, &fs.PathError{Op: "open", Path: path, Err: syscall.EFBIG}
	}
	return []byte(content), nil
}

// WriteFile writes a file as a user, and makes the folders it is in.
func WriteFile(ctx context.Context, path, content string, as account.Owner) error {
	_, err := onFile(ctx, "write", path, content, as, `mkdir -p "$2" && cat > "$1"`, path, filepath.Dir(path))
	return err
}

// RemoveFiles removes files as a user. Each name after dir can be a pattern. One that is not there is no error.
func RemoveFiles(ctx context.Context, dir string, as account.Owner, patterns ...string) error {
	_, err := onFile(ctx, "remove", dir, "", as,
		`cd "$1" 2>/dev/null || exit 0; shift; IFS=; for each in "$@"; do rm -f -- $each; done`,
		append([]string{dir}, patterns...)...)
	return err
}

// MakeFolder makes a folder, with those it is in.
func MakeFolder(ctx context.Context, dir string, as account.Owner) error {
	_, err := onFile(ctx, "make", dir, "", as, `mkdir -p "$1"`, dir)
	return err
}

// openFolders gives a user back the right to change its own folders. A module cache, for example, has folders that
// nobody may write to, and only root removes what is in them without that right. It follows no link.
const openFolders = `find "$each" -type d ! -perm -700 -exec chmod u+rwx {} \;`

// OpenFolders lets the owner of a folder change that folder and each folder in it.
func OpenFolders(ctx context.Context, dir string, as account.Owner) error {
	_, err := onPath(ctx, removeTimeout, "open the folders of", dir, "", as, `each=$1; `+openFolders, dir)
	return err
}

// OpeningFolders does something that changes a folder, and does it once more with its folders open when it failed.
func OpeningFolders(ctx context.Context, dir string, as account.Owner, do func() (string, error)) (string, error) {
	output, err := do()
	if err == nil || ctx.Err() != nil || OpenFolders(ctx, dir, as) != nil {
		return output, err
	}
	return do()
}

// RemoveAll removes files and folders with all they hold. One that is not there is no error.
func RemoveAll(ctx context.Context, as account.Owner, paths ...string) error {
	for _, path := range paths {
		if !filepath.IsAbs(path) {
			return &fs.PathError{Op: "remove", Path: path, Err: errNotWhole}
		}
	}
	if len(paths) == 0 {
		return nil
	}
	_, err := onPath(ctx, removeTimeout, "remove", paths[0], "", as,
		`rm -rf "$@" 2>/dev/null && exit 0; for each in "$@"; do `+openFolders+` 2>/dev/null; done; rm -rf "$@"`, paths...)
	return err
}

// Rename gives a file or a folder another name, which nothing has yet.
func Rename(ctx context.Context, from, to string, as account.Owner) error {
	_, err := onFile(ctx, "rename", from, "", as, `[ ! -e "$2" ] && mv "$1" "$2"`, from, to)
	return err
}

// CopyFile copies a file as a user, with its times, and replaces what is at the other path. It copies nothing when
// there is no file to copy.
func CopyFile(ctx context.Context, from, to string, as account.Owner) error {
	_, err := onFile(ctx, "copy", from, "", as, `rm -f "$2" && if [ -f "$1" ]; then cp -p "$1" "$2"; fi`, from, to)
	return err
}

var errNotWhole = errors.New("not a whole path")

// onFile runs a script on whole paths, which no option can be taken for.
func onFile(ctx context.Context, op, path, stdin string, as account.Owner, script string, args ...string) (string, error) {
	return onPath(ctx, fileTimeout, op, path, stdin, as, script, args...)
}

func onPath(
	ctx context.Context, limit time.Duration, op, path, stdin string, as account.Owner, script string, args ...string,
) (string, error) {
	if !filepath.IsAbs(path) {
		return "", &fs.PathError{Op: op, Path: path, Err: errNotWhole}
	}
	running, stop := context.WithTimeout(ctx, limit)
	defer stop()

	output, err := Output(running, Command{
		Dir: "/", Stdin: stdin, Env: map[string]string{"LC_ALL": "C"}, As: as, Bare: true,
		Name: "/bin/sh", Args: append([]string{"-c", script, "sh"}, args...),
	})
	switch {
	case err == nil:
		return output, nil
	case ctx.Err() == nil && running.Err() != nil:
		return "", &fs.PathError{Op: op, Path: path, Err: fmt.Errorf("not done in %s", limit)}
	}
	for _, known := range []syscall.Errno{syscall.ENOENT, syscall.EACCES, syscall.EISDIR, syscall.ENOTDIR} {
		if strings.Contains(strings.ToLower(err.Error()), known.Error()) {
			return "", &fs.PathError{Op: op, Path: path, Err: known}
		}
	}
	return "", &fs.PathError{Op: op, Path: path, Err: err}
}
