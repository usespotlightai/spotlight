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

// ReadFile reads a file as a user, so a link the agent made opens nothing the agent could not open itself.
func ReadFile(ctx context.Context, path string, largest int, as *account.User) ([]byte, error) {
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
func WriteFile(ctx context.Context, path, content string, as *account.User) error {
	_, err := onFile(ctx, "write", path, content, as, `mkdir -p "$2" && cat > "$1"`, path, filepath.Dir(path))
	return err
}

// RemoveFiles removes files as a user. Each name after dir can be a pattern. One that is not there is no error.
func RemoveFiles(ctx context.Context, dir string, as *account.User, patterns ...string) error {
	_, err := onFile(ctx, "remove", dir, "", as,
		`cd "$1" 2>/dev/null || exit 0; shift; IFS=; for each in "$@"; do rm -f -- $each; done`,
		append([]string{dir}, patterns...)...)
	return err
}

// CopyFile copies a file as a user, with its times, and replaces what is at the other path. It copies nothing when
// there is no file to copy.
func CopyFile(ctx context.Context, from, to string, as *account.User) error {
	_, err := onFile(ctx, "copy", from, "", as, `rm -f "$2" && if [ -f "$1" ]; then cp -p "$1" "$2"; fi`, from, to)
	return err
}

// onFile runs a script on whole paths, which no option can be taken for.
func onFile(ctx context.Context, op, path, stdin string, as *account.User, script string, args ...string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", &fs.PathError{Op: op, Path: path, Err: errors.New("not a whole path")}
	}
	running, stop := context.WithTimeout(ctx, fileTimeout)
	defer stop()

	output, err := Output(running, Command{
		Dir: "/", Stdin: stdin, Env: map[string]string{"LC_ALL": "C"}, RunAs: as, Bare: true,
		Name: "/bin/sh", Args: append([]string{"-c", script, "sh"}, args...),
	})
	switch {
	case err == nil:
		return output, nil
	case ctx.Err() == nil && running.Err() != nil:
		return "", &fs.PathError{Op: op, Path: path, Err: fmt.Errorf("not done in %s", fileTimeout)}
	}
	for _, known := range []syscall.Errno{syscall.ENOENT, syscall.EACCES, syscall.EISDIR, syscall.ENOTDIR} {
		if strings.Contains(strings.ToLower(err.Error()), known.Error()) {
			return "", &fs.PathError{Op: op, Path: path, Err: known}
		}
	}
	return "", &fs.PathError{Op: op, Path: path, Err: err}
}
