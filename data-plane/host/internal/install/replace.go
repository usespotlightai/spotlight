package install

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

func write(path, body string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return replace(path, strings.NewReader(body))
}

// replace puts a whole new file in the place of an old one, which stays as it is when anything fails. A link stays a
// link, and the new file has the mode and the owner of the old one.
func replace(path string, body io.Reader) error {
	target, old, err := replaced(path)
	if err != nil {
		return err
	}

	temp, err := os.CreateTemp(filepath.Dir(target), ".spotlight-host-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())

	_, err = io.Copy(temp, body)
	if err := errors.Join(err, takeAfter(temp, old), temp.Sync(), temp.Close()); err != nil {
		return fmt.Errorf("write %s: %w", target, err)
	}
	return os.Rename(temp.Name(), target)
}

// replaced finds the file that a path names through any links, and what is there now: nil for nothing.
func replaced(path string) (string, os.FileInfo, error) {
	if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
		return path, nil, nil
	}
	target, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", nil, err
	}
	old, err := os.Stat(target)
	if err != nil {
		return "", nil, err
	}
	// systemctl mask links a unit to /dev/null, which a rename would replace for the whole computer.
	if !old.Mode().IsRegular() {
		return "", nil, fmt.Errorf("%s is %s, which is not a file", path, target)
	}
	return target, old, nil
}

func takeAfter(file *os.File, old os.FileInfo) error {
	if old == nil {
		return file.Chmod(0o644)
	}

	made, err := file.Stat()
	if err != nil {
		return err
	}
	is, known := made.Sys().(*syscall.Stat_t)
	was, wasKnown := old.Sys().(*syscall.Stat_t)
	if known && wasKnown && (is.Uid != was.Uid || is.Gid != was.Gid) {
		if err := file.Chown(int(was.Uid), int(was.Gid)); err != nil {
			return err
		}
	}
	return file.Chmod(old.Mode())
}
